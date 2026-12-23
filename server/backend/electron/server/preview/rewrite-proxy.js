// The rewrite proxy of a preview link.
//
// Why: a project that names `http://localhost:<port>` in the visitor's browser (a client that calls
// `http://localhost:3000/api/…`; NextAuth redirecting to `NEXTAUTH_URL=http://localhost:3000` after login) points to the
// VISITOR's machine through the link; a Vite server rejects the foreign Host header. A link to the frontend port should
// still be enough — without changing the project's code or .env. For that this proxy sits between ngrok listener and
// service:
//
//   ngrok edge ── listener (listenAndForward) ──> http://127.0.0.1:<proxy> (this leaf, in the backend) ──> http://<instance-ip>:<port>
//
// To the service: `Host: localhost:<port>`, Origin/Referer of the public origin ⇒ `http://localhost:<port>`,
// X-Forwarded-For, `Accept-Encoding: identity` (otherwise nothing could be rewritten). Method, path and body unchanged,
// streamed. NO X-Forwarded-Host/-Proto with the public address: Next.js prefers X-Forwarded-Host over Host and aborts
// every Server Action if it does not match the (rewritten) Origin — the service should see itself as "local" throughout.
// For whoever needs it, the public address is in `X-cbase-Public-Host`/`-Proto`.
// The whole application through ONE link: a frontend often calls further local services straight from the browser (a
// login that posts to its auth server at `http://127.0.0.1:54321`), which on the visitor's machine is nobody. So every OTHER port of
// the same instance is reachable under the link too, as a path: `https://<link>/__cbase_port/<port>/…` goes to
// `http://<instance>:<port>/…` (`routeOf`). A page served under such a path asks for its own root-relative files (`/assets/x.js`)
// without the prefix — those follow the Referer to the same port. The link exposes the instance as a whole; which port is
// not a service is the caller's decision (`refusal`).
// To the visitor: in text bodies and in the headers with addresses every spelling of a local origin `localhost:<port>` ⇒ the
// public one — the link's own port to the bare public origin, every other port to its `/__cbase_port/<port>` path
// (`rewriter`); a root-relative `Location` of a response from another port keeps its prefix; `Set-Cookie` loses `Domain=localhost`; if the visitor accepts gzip, text bodies go out
// gzip-compressed (the Free plan has 1 GB a month), with a flush per chunk (every text response can be a stream — chat,
// NDJSON, Suspense HTML). NEVER compressed: an event stream (text/event-stream) and every response with
// `Cache-Control: no-transform` — with gzip the last event of a stream went missing between ngrok edge and browser, and
// `no-transform` forbids every intermediary to re-encode (RFC 9110 §7.7). An event stream gets its headers at once.
// A partial response (206/Content-Range) passes raw: its body must match Content-Range. WebSocket upgrades (HMR) pass
// raw, only their headers are rewritten. The public address comes from the `Host` of the ngrok request — the proxy does
// not need to know it beforehand (a dev address is only known AFTER opening).
//
// Idle connections — two races:
//   - ngrok → proxy: Node closed an idle connection after 5 s (+1 s buffer) — in the SAME millisecond ngrok sent the next
//     request on it and got a reset. ngrok silently retries a GET but not a POST ⇒ ERR_NGROK_3004 for the visitor. So the
//     proxy closes idle connections only after `QUIET_VISITOR_MS` — ngrok does not hold them that long, ngrok closes
//     first. Only the side that reuses can avoid the race.
//   - proxy → service: the keep-alive agent reused an idle connection that Next closed at the same moment after ITS
//     5 s + 1 s ⇒ ECONNRESET ⇒ 502 "not responding". Node shortens the idle time after the service's
//     `Keep-Alive: timeout=` hint (to hint − 1 s) only if the agent itself has a timeout. It has one
//     (`QUIET_SERVICE_MS`): an idle socket to the service closes after at most 2 s, long before Next (5 s) or another
//     common service closes it. The timeout applies only to IDLE sockets — a running response with long pauses (SSE, a
//     thinking agent) is not aborted by it. NOT `Connection: close`: if the service answers early to a large upload (401
//     from middleware, 413 above the limit), it then closes with an unread body — an RST that cut off the response at
//     the visitor; with keep-alive it silently reads off the rest.
//   - An unread request body: if the response to the visitor ends before the visitor's body has fully arrived (early
//     response, dead service, unusable response), the proxy reads off the rest and discards it — otherwise the
//     connection's parser would stand at the old body, and the NEXT request from ngrok on it would hang until the idle
//     timeout (10 min). Node does the same itself when nobody reads.
//
// What is logged: an abort of the response BY THE SERVICE (crash, restart) — one line. Not: a visitor who leaves; a write
// error of the upload after the service has already answered; a response the proxy itself discards (unusable status
// line — that has its own line); `close()`.
//
// Only node:* and the leaf inspector-ask.js. Caller: preview/ngrok-session.js (`open` starts it before the listener, `close`/`sessionClosed`
// close it along).
//
// startRewriteProxy({ target, refusal, log, stoppedText, quietServiceMs, askMs })  → { url, port, target, close() } — `target` =
//     `http://<host>:<port>` of the service (the link's own port; the other ports of `<host>` go through PORT_PREFIX); `quietServiceMs` only for the test (default `QUIET_SERVICE_MS`);
//     `stoppedText()` asks BEFORE every request and every upgrade whether the instance is stopped: a text means yes — 502
//     with exactly that text, nothing goes to the service; null/empty means continue as usual. Without the question a
//     stopped service would only answer "not responding — is it running?", and the visitor would read an error where a
//     user stopped on purpose. If it throws, "running" applies (the service then answers itself as it can).
//     `refusal({ host, port })` (required) decides for EVERY request and upgrade whether the proxy may connect there — asked
//     with the resolved port, whether it came from the path, a Referer or the link itself: `""` means yes, a text is the 403
//     for the visitor and nothing is connected. If it throws, the answer is no. `admit` is the only way to a target.
//     The control port of a browser or debugger is refused the same way: `admit` asks the port itself (inspector-ask.js) before a
//     request that could read its list of targets and before every upgrade. `askMs` = `{ request, upgrade }`, how long it may take
//     to answer: afterwards a request is refused, an upgrade goes on (an app that is silent or busy compiling keeps its WebSockets;
//     the id a control port wants stays unknown without the list).
// One admitted request is ONE request at the service — otherwise a second one could follow it unasked: a body keeps its framing
// (`Transfer-Encoding` is set anew, node sends a GET body without it as bare bytes), and an upgrade is spliced only once the service
// has answered 101; every other answer is passed on and the connection closed.
// rewriter(port, pub)                 → { replace(text), Stream() } — the replacement, also for the test
// routeOf(url, referer, port, pub)     → { port, path } | null — which port a request goes to (null: an impossible port)
// cookiesToService / cookieToVisitor   the Supabase cookie names between public and local label (see LOCAL_LABELS)
// proxyTarget(url)                    the target of the open proxy under `url`, else null (test, diagnosis)
// openProxies()                       how many are listening right now (the test holds them against the open listeners)
import http from "node:http";
import { Transform, pipeline } from "node:stream";
import zlib from "node:zlib";

import { isControlPort, namesDiscovery } from "./inspector-ask.js";

const open = new Map(); // url → target

// How long an idle connection from ngrok stays open (see header: ngrok should close first). Finite so a forgotten
// connection does not hang forever.
const QUIET_VISITOR_MS = 10 * 60 * 1000;
// How long an idle socket to the service stays open (see header: the proxy should close first). The service's
// `Keep-Alive` hint shortens it further.
const QUIET_SERVICE_MS = 2000;
// How long a port may take to say whether it is a control port (see header, `askMs`). A request may wait as long as a dev server
// compiles a page for the first time — it would have waited for its own page as well.
const ASK_MS = { request: 10_000, upgrade: 2000 };
const MAX_EARLY = 64 * 1024; // what is held of a visitor before the service has accepted an upgrade — a WebSocket sends none

export const proxyTarget = (url) => open.get(url) ?? null;
/** The path under which the link reaches another port of the same instance. */
export const PORT_PREFIX = "/__cbase_port/";
const validPort = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;

// Supabase's session cookie (`@supabase/ssr`, supabase-js) is named after the FIRST LABEL of the auth server's host name:
// `sb-<label>-auth-token`, chunked as `.0`, `.1`, …. Through the link the browser's client knows the server as the public host
// (`sb-abc-auth-token` for `abc.ngrok.app`), the app's server code as the local one (`sb-127-auth-token`) — the login succeeded and the
// server saw no session. So the proxy translates these names: to the service a `sb-<public label>-…` cookie also goes as
// `sb-<local label>-…` (for every local spelling the rewriter has met in this link's bodies; none yet ⇒ 127 and localhost),
// to the visitor a `Set-Cookie: sb-<local label>-…` comes back as `sb-<public label>-…`.
const LOCAL_LABELS = ["127", "localhost", "0", "[::1]"];
// How much of the text already sent the lookbehinds need: one character before a scheme, or a scheme character and ":" before "//".
const BEFORE_CONTEXT = 2;
/** The first label of the local host a matched address names ("127.0.0.1" ⇒ "127"). */
function localLabel(address) {
  const a = address.toLowerCase();
  if (a.includes("localhost")) return "localhost";
  if (a.includes("127.0.0.1")) return "127";
  if (a.includes("0.0.0.0")) return "0";
  return "[::1]";
}
const publicLabel = (pub) => pub.host.replace(/:[0-9]+$/, "").split(".")[0].toLowerCase();
const escLabel = (l) => l.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** The Cookie header to the service: each `sb-<public label>-…` also under the local labels (an existing one is not doubled). */
export function cookiesToService(value, pub, labels) {
  const pl = publicLabel(pub);
  const own = new RegExp(`^sb-${escLabel(pl)}-(.+)$`);
  const parts = String(value).split(/;\s*/).filter(Boolean);
  const names = new Set(parts.map((c) => c.split("=")[0]));
  const extra = [];
  for (const c of parts) {
    const i = c.indexOf("=");
    const m = own.exec(i < 0 ? c : c.slice(0, i));
    if (!m) continue;
    for (const l of labels.size ? labels : ["127", "localhost"]) {
      if (l === pl) continue;
      const name = `sb-${l}-${m[1]}`;
      if (!names.has(name)) { names.add(name); extra.push(`${name}${i < 0 ? "" : c.slice(i)}`); }
    }
  }
  return extra.length ? [...parts, ...extra].join("; ") : value;
}
/** A Set-Cookie line to the visitor: `sb-<local label>-…` ⇒ `sb-<public label>-…`. */
export function cookieToVisitor(line, pub) {
  const m = /^(\s*)sb-([^-=;\s]+)-/.exec(line);
  if (!m || !LOCAL_LABELS.includes(m[2].toLowerCase())) return line;
  return `${m[1]}sb-${publicLabel(pub)}-${line.slice(m[0].length)}`;
}
export const openProxies = () => open.size;

// The spellings of the service origin. Case-insensitive (host names and hex digits of the URL encoding).
const HOSTS = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"];
const SCHEMATA = ["http:", "https:", "ws:", "wss:", ""];
const SEPARATOR = ["//", "\\/\\/"]; // raw and JSON/JS-escaped
const ENCODED_HOST = (h) => h.replace(/\[/g, "%5b").replace(/\]/g, "%5d").replace(/:/g, "%3a");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * The replacement for the public address `{ host, schema }` (`schema` "https" or "http"): `http://localhost:<port>` (the link's
 * own port) ⇒ the public origin, `http://localhost:<other>` ⇒ the public origin plus `/__cbase_port/<other>`, a number that is
 * no port stays as it is. A protocol-relative `//localhost:…` only where no other scheme stands before it
 * (`postgres://localhost:5432` stays). `replace(text)` replaces everything in a finished text (headers). `Stream()` is a
 * transform for bodies: at the end of every chunk it holds back only what COULD be the start of a pattern (the carry: a prefix
 * of a pattern up to its colon; a whole match at the end waits in `parts`, its port may still grow by a digit) — a pattern
 * split over two chunks is hit, and an event stream whose chunk does not end in the middle of a pattern passes on at once.
 * Read as latin1: every byte is a character, bytes outside the patterns go out unchanged, whatever the ASCII-compatible
 * encoding.
 */
export function rewriter(port, { host, schema = "https", seenHosts = null }) {
  const own = Number(port);
  const safe = schema === "http" ? "http" : "https";
  const wsSafe = safe === "https" ? "wss" : "ws";
  // Literals up to the colon before the port (lower case) for the carry.
  const literals = [];
  for (const h of HOSTS) {
    for (const s of SCHEMATA) for (const t of SEPARATOR) literals.push(`${s}${t}${h}:`);
    for (const s of ["http", "https", "ws", "wss"]) literals.push(`${s}%3a%2f%2f${ENCODED_HOST(h)}%3a`);
  }
  const longest = Math.max(...literals.map((l) => l.length));
  const hostAlternation = HOSTS.map(esc).join("|");
  const hostEncodedAlternation = HOSTS.map((h) => esc(ENCODED_HOST(h))).join("|");
  const pattern = new RegExp(
    `(?:(?:(?<![a-z0-9+.\\-])(https?:|wss?:)|(?<![a-z0-9+.\\-]:))(\\/\\/|\\\\\\/\\\\\\/)(?:${hostAlternation}):([0-9]{1,5})`
    + `|(?<![a-z0-9+.\\-])(https?|wss?)(%3a%2f%2f)(?:${hostEncodedAlternation})%3a([0-9]{1,5}))(?![0-9])`,
    "gi",
  );
  const fallback = (m) => {
    const encoded = m[4] !== undefined;
    const n = Number(encoded ? m[6] : m[3]);
    if (!validPort(n)) return m[0];
    // Only another port's address says how the app names that server (the Supabase cookie, see LOCAL_LABELS).
    if (n !== own) seenHosts?.add(localLabel(m[0]));
    if (encoded) {
      const s = m[4].toLowerCase().startsWith("ws") ? wsSafe : safe;
      const slash = m[5].slice(3, 6); // "%2f" or "%2F", as the text writes it
      return `${s}${m[5]}${host}${n === own ? "" : `${slash}__cbase_port${slash}${n}`}`;
    }
    const s = m[1] === undefined ? "" : `${m[1].toLowerCase().startsWith("ws") ? wsSafe : safe}:`;
    const slash = m[2].length === 2 ? "/" : "\\/"; // raw or JSON/JS-escaped, as the text writes it
    return `${s}${m[2]}${host}${n === own ? "" : `${slash}__cbase_port${slash}${n}`}`;
  };
  const mayStart = (rest) => literals.some((l) => l.startsWith(rest));
  // Replaces in `text` up to the cut — matches are searched on the WHOLE text (the lookahead "no digit" sees the
  // character after it). `finished`: nothing more is coming (otherwise a match right at the end stays in the carry — the
  // digit may still come). `before`: the last characters already sent — the lookbehinds ("no other scheme before it")
  // must see across the chunk boundary (`postgres:` in one chunk, `//localhost:5432` in the next).
  function parts(text, finished, before = "") {
    let cut = text.length;
    if (!finished) {
      const small = text.slice(-longest).toLowerCase();
      for (let k = Math.min(longest, small.length); k > 0; k -= 1) {
        if (mayStart(small.slice(small.length - k))) { cut = text.length - k; break; }
      }
    }
    let out = "";
    let pos = 0;
    const b = before.length;
    for (const m of (before + text).matchAll(pattern)) {
      if (m.index < b) continue; // starts in what is already out (cannot: a match begins with a scheme or "/")
      const at = m.index - b;
      const end = at + m[0].length;
      if (!finished && end === text.length) { cut = Math.min(cut, at); break; }
      if (at >= cut) break;
      if (end > cut) cut = end;
      out += text.slice(pos, at) + fallback(m);
      pos = end;
    }
    return { output: out + text.slice(pos, cut), rest: text.slice(cut) };
  }
  return {
    replace: (text) => parts(String(text), true).output,
    Stream: () => {
      let rest = "";
      let before = ""; // the tail of what went out (for the lookbehinds)
      return new Transform({
        transform(chunk, _enc, cb) {
          const t = parts(rest + chunk.toString("latin1"), false, before);
          rest = t.rest;
          before = (before + t.output).slice(-BEFORE_CONTEXT);
          cb(null, t.output ? Buffer.from(t.output, "latin1") : undefined);
        },
        flush(cb) {
          const t = parts(rest, true, before);
          rest = "";
          cb(null, t.output ? Buffer.from(t.output, "latin1") : undefined);
        },
      });
    },
  };
}

/**
 * Which port a request of the visitor goes to, and with which path. `/__cbase_port/<n>/rest` ⇒ port n, path `/rest`; a
 * request without the prefix whose Referer is a page under `/__cbase_port/<n>/` (on the public origin) ⇒ port n, path as it
 * is (a page of another port asking for `/assets/x.js`); everything else ⇒ the link's own port. NOT for a navigation
 * (`Sec-Fetch-Mode: navigate`): a link on such a page to `https://<link>/home` is the frontend's — its address was the own
 * port's, rewritten to the bare origin. null: the prefix names no port.
 */
export function routeOf(url, referer, port, pub, { mode = "" } = {}) {
  const own = Number(port);
  const m = /^\/__cbase_port\/([0-9]{1,5})(?=[/?#]|$)(.*)$/i.exec(String(url || ""));
  if (m) {
    const n = Number(m[1]);
    if (!validPort(n)) return null;
    const rest = m[2] || "/";
    return { port: n, path: rest.startsWith("/") ? rest : `/${rest}`, prefixed: true };
  }
  const r = String(mode).toLowerCase() === "navigate" ? null : refererPort(referer, pub);
  return { port: r && r !== own ? r : own, path: String(url || "/"), prefixed: false };
}
/** The port of a Referer under `/__cbase_port/<n>/` on the public origin, else null. */
function refererPort(referer, pub) {
  if (!referer || !pub) return null;
  let u;
  try { u = new URL(String(referer)); } catch { return null; }
  if (u.host.toLowerCase() !== pub.host.toLowerCase()) return null;
  const m = /^\/__cbase_port\/([0-9]{1,5})(?=[/?#]|$)/i.exec(u.pathname);
  const n = m ? Number(m[1]) : null;
  return validPort(n) ? n : null;
}

const TEXT_TYPE = /^(text\/|application\/(javascript|ecmascript|json|xml|x-www-form-urlencoded|x-javascript|manifest\+json)|[^;]*\+(json|xml)|image\/svg\+xml)/i;
// React Flight (RSC navigation) writes long strings with a byte-length prefix (`id:T<hex>,…`) — a replacement inside
// would shift the whole stream. It stays unchanged, including the address in it.
const NEVER_REWRITE = /^text\/x-component\b/i;
export const isText = (type) => { const t = String(type || "").trim(); return TEXT_TYPE.test(t) && !NEVER_REWRITE.test(t); };

// Headers that concern only one connection — never pass on (node sets its own).
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate"]);
const ADDRESS_HEADERS = new Set(["location", "content-location", "refresh", "link", "access-control-allow-origin", "content-security-policy", "content-security-policy-report-only"]);
const COOKIE_DOMAIN = /;\s*domain\s*=\s*\.?(?:localhost|127\.0\.0\.1|0\.0\.0\.0)\s*(?=;|$)/gi;

/** Does the visitor accept gzip (and not with q=0)? */
function takesGzip(acceptEncoding) {
  for (const part of String(acceptEncoding || "").split(",")) {
    const [name, ...param] = part.trim().split(";");
    if (name.trim().toLowerCase() !== "gzip") continue;
    const q = param.map((x) => x.trim()).find((x) => x.startsWith("q="));
    return !q || Number(q.slice(2)) > 0;
  }
  return false;
}

/** The public address of an ngrok request: host from `Host`, schema from `X-Forwarded-Proto` (default https). */
function publicOf(req) {
  const host = String(req.headers.host || "").trim();
  if (!host) return null;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return { host, schema: proto === "http" ? "http" : "https" };
}

/** The headers to the service — from the RAW ones (order and repetitions stay), rewritten. */
// `port` the port the request goes to (its Host), `own` the link's own port: an Origin carries no path, so it is the page of
// the link's own port (the frontend that calls the other services); a Referer under `/__cbase_port/<n>/` becomes that port's page.
function headersToService(req, port, pub, { upgrade = false, own = port, labels = new Set() } = {}) {
  const service = `http://localhost:${own}`;
  const pubOrigin = new RegExp(`^(?:https?|wss?)://${esc(pub.host)}(?=/|$)`, "i");
  const pubPrefixed = new RegExp(`^(?:https?|wss?)://${esc(pub.host)}/__cbase_port/([0-9]{1,5})(?=[/?#]|$)`, "i");
  const raw = req.rawHeaders;
  const out = [];
  let xff = "";
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i];
    const k = name.toLowerCase();
    let value = raw[i + 1];
    if (k === "host" || k === "x-forwarded-host" || k === "x-forwarded-proto" || k === "x-forwarded-port" || k === "forwarded"
      || k === "x-cbase-public-host" || k === "x-cbase-public-proto" || k === "accept-encoding") continue;
    if (k === "x-forwarded-for") { xff = xff ? `${xff}, ${value}` : value; continue; }
    if (HOP.has(k) && !(upgrade && (k === "connection" || k === "upgrade"))) continue;
    if (k === "cookie") value = cookiesToService(value, pub, labels);
    else if (k === "referer" && pubPrefixed.test(value)) value = value.replace(pubPrefixed, (_m, n) => `http://localhost:${Number(n)}`);
    else if (k === "origin" || k === "referer") value = value.replace(pubOrigin, service);
    out.push([name, value]);
  }
  const from = req.socket.remoteAddress || "";
  out.unshift(["Host", `localhost:${port}`]);
  out.push(["X-Forwarded-For", from ? (xff ? `${xff}, ${from}` : from) : xff], ["X-cbase-Public-Host", pub.host], ["X-cbase-Public-Proto", pub.schema]);
  if (!upgrade) out.push(["Accept-Encoding", "identity"]);
  if (!upgrade && req.headers["transfer-encoding"] !== undefined) out.push(["Transfer-Encoding", "chunked"]);
  return out.filter(([, w]) => w !== "");
}

/** The headers of the response, rewritten (addresses, Set-Cookie). `text`: the body is rewritten. */
function headersToVisitor(upRes, u, { text, gzip, prefix = "", pub = null }) {
  const out = {};
  for (const [k, w] of Object.entries(upRes.headers)) {
    if (HOP.has(k)) continue;
    if (text && (k === "content-length" || k === "content-encoding" || k === "accept-ranges")) continue;
    if (k === "set-cookie") out[k] = [].concat(w).map((c) => { const d = c.replace(COOKIE_DOMAIN, ""); return pub ? cookieToVisitor(d, pub) : d; });
    else if (ADDRESS_HEADERS.has(k)) out[k] = Array.isArray(w) ? w.map(u.replace) : u.replace(w);
    else out[k] = w;
    // A root-relative address of another port's response stays under its prefix.
    if (prefix && (k === "location" || k === "content-location") && typeof out[k] === "string" && /^\/(?!\/)/.test(out[k])) out[k] = prefix + out[k];
  }
  if (gzip) {
    out["content-encoding"] = "gzip";
    out.vary = out.vary ? `${out.vary}, Accept-Encoding` : "Accept-Encoding";
  }
  return out;
}

const UNPACKER = { gzip: () => zlib.createGunzip(), "x-gzip": () => zlib.createGunzip(), deflate: () => zlib.createInflate(), br: () => zlib.createBrotliDecompress() };

/** A proxy to `target` (`http://<host>:<port>`), listening on 127.0.0.1 on a free port. */
export async function startRewriteProxy({ target, refusal, log = () => {}, stoppedText = null, quietServiceMs = QUIET_SERVICE_MS, askMs = ASK_MS }) {
  if (typeof refusal !== "function") throw new TypeError("startRewriteProxy: refusal is missing");
  const z = new URL(target);
  const targetHost = z.hostname.replace(/^\[|\]$/g, "");
  const port = Number(z.port || 80);
  // Keep-alive to the service with its own idle timeout (see header, second race). Shared so `close()` also ends
  // running requests to the service.
  const agent = new http.Agent({ keepAlive: true, timeout: quietServiceMs });
  // `close()` is running: whatever aborts now was aborted by the proxy itself — not an error of the service.
  let closing = false;
  const rawSocket = new Set();
  // The local host spellings the rewriter met in this link's bodies (for the Supabase cookie names, see LOCAL_LABELS).
  const seenHosts = new Set();
  const notReachable = (n) => `The service on port ${n} is not responding — is it running?`;
  const noPort = "The path names no port (/__cbase_port/<1-65535>/…).";
  // A dead service is logged ONCE until it answers again (otherwise one line per visitor request).
  let reported = false;
  const reportTot = (what, e) => { if (!reported) { reported = true; log(what, e?.code || e?.message || e); } };
  // If the instance is stopped, the text for it — else null (see header).
  const stands = () => {
    if (typeof stoppedText !== "function") return null;
    try { const t = stoppedText(); return t ? String(t) : null; } catch { return null; }
  };

  // The ONE decision before a target, for requests and upgrades: `{ pub, route }` or `{ status, text }`.
  const unknown = "The target of this link cannot be checked right now.";
  const admit = async (req, { upgrade = false } = {}) => {
    const pub = publicOf(req);
    if (!pub) return { status: 400, text: "The request names no host — the preview link cannot determine the public address." };
    const stopped = stands();
    if (stopped) return { status: 502, text: stopped };
    const route = routeOf(req.url, req.headers.referer, port, pub, { mode: req.headers["sec-fetch-mode"] });
    if (!route) return { status: 400, text: noPort };
    let no;
    try { no = refusal({ host: z.hostname, port: route.port }); } catch (e) { log("refusal", e?.message || e); no = unknown; }
    if (no) return { status: 403, text: String(no) };
    if (upgrade || namesDiscovery(route.path)) {
      const control = await isControlPort({ host: targetHost, port: route.port, ms: upgrade ? askMs.upgrade : askMs.request });
      if (control) return { status: 403, text: `Port ${route.port} belongs to a browser or debugger of the instance — it is not reachable through the link.` };
      if (control === null && !upgrade) return { status: 403, text: unknown };
    }
    return { pub, route };
  };

  const server = http.createServer({ requireHostHeader: false, requestTimeout: 0 }, async (req, res) => {
    const { pub, route, status, text: reason } = await admit(req);
    if (res.destroyed) return; // the visitor left while the port was asked
    if (status) {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end(reason);
      req.resume();
      return;
    }
    const to = route.port;
    const target2 = `http://${z.host.replace(/:[0-9]+$/, "")}:${to}`;
    const u = rewriter(port, { ...pub, seenHosts });
    const headers = headersToService(req, to, pub, { own: port, labels: seenHosts });
    const upReq = http.request({ host: targetHost, port: to, method: req.method, path: route.path, headers: arrayToHeaders(headers), agent, setHost: false });
    let answered = false;
    // Who aborted a started response first: "visitor" (they left — no error) or "service" (crash, restart — one log
    // line; the visitor sees an abort, via ngrok ERR_NGROK_3004). Not readable from the `pipeline` callback: on an error
    // it first destroys EVERY link, including `res`.
    let abort = "";
    const serviceBrach = (e) => {
      if (abort || closing) return;
      abort = "service";
      log(`service ${target2}: response aborted midway (${req.method} ${route.path.split("?")[0]})`, e?.code || e?.message || e || "aborted");
    };
    upReq.on("response", (upRes) => {
      answered = true;
      reported = false;
      // Registered BEFORE the chain: if the service aborts, this listener hears it first.
      upRes.on("aborted", () => serviceBrach());
      upRes.on("error", serviceBrach);
      const type = upRes.headers["content-type"];
      const encoding = String(upRes.headers["content-encoding"] || "identity").trim().toLowerCase();
      const withoutBody = req.method === "HEAD" || upRes.statusCode === 204 || upRes.statusCode === 304;
      // A partial response stays byte-identical: a rewritten or compressed body would no longer match Content-Range.
      const part = upRes.statusCode === 206 || upRes.headers["content-range"] !== undefined;
      const text = isText(type) && !withoutBody && !part && (encoding === "identity" || Object.hasOwn(UNPACKER, encoding));
      const sse = /^text\/event-stream/i.test(String(type || ""));
      // No gzip for event streams and `no-transform` (see header: via ngrok the last event went missing).
      const noTransformation = /(?:^|,)\s*no-transform\s*(?:,|$)/i.test([].concat(upRes.headers["cache-control"] ?? []).join(","));
      const gzip = text && !sse && !noTransformation && takesGzip(req.headers["accept-encoding"]);
      // A service with a broken status line (control characters in the reason, invalid code) would make writeHead THROW —
      // uncaught, and the visitor would wait until ngrok's timeout. Instead 502.
      try {
        res.writeHead(upRes.statusCode, upRes.statusMessage, headersToVisitor(upRes, u, { text, gzip, prefix: route.prefixed ? `${PORT_PREFIX}${to}` : "", pub }));
      } catch (e) {
        abort = "unusable"; // the destroy below is not an abort by the service — the line here says what happened
        upRes.destroy();
        log(`service ${target2}: unusable response`, e?.code || e?.message || e);
        if (!res.headersSent) {
          // The reason explicitly: the failed call has already stored the broken one in `res.statusMessage`.
          res.writeHead(502, "Bad Gateway", { "content-type": "text/plain; charset=utf-8" });
          res.end(`The service on port ${to} sent an unusable response.`);
        } else res.destroy();
        return;
      }
      const afterChain = (e) => { if (e && !res.destroyed) res.destroy(); };
      if (withoutBody) { upRes.resume(); res.end(); return; }
      if (!text) { pipeline(upRes, res, afterChain); return; }
      const chain = [upRes];
      if (encoding !== "identity") chain.push(UNPACKER[encoding]());
      chain.push(u.Stream());
      // Flush per chunk for EVERY text response, not only SSE: a streamed text (chat answer as text/plain, NDJSON,
      // Suspense HTML) would otherwise stay in the deflate buffer until the service ends — and browsers always send gzip.
      if (gzip) chain.push(zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH }));
      if (sse) res.flushHeaders();
      pipeline(...chain, res, afterChain);
    });
    upReq.on("error", (e) => {
      // After the response has started this is a write error of the upload (the service answered early and no longer
      // reads) — NOT an abort of the response: it runs to its end, or it aborts itself, then the listener on `upRes`
      // reports it. Just stop passing on the body (`finish` takes over the reading off).
      if (answered) { req.unpipe(upReq); return; }
      if (res.destroyed) return;
      reportTot(`service ${target2} not reachable`, e);
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(notReachable(to));
    });
    // The response is fully out but the visitor's body has not fully arrived yet (see header): read off and discard, end
    // the request to the service — otherwise the next request on this connection would hang.
    res.on("finish", () => {
      if (req.complete) return;
      req.unpipe(upReq);
      req.resume();
      upReq.destroy();
    });
    // If the visitor aborts (socket closed before the response is done), the request to the service aborts with it.
    res.on("close", () => {
      if (res.writableFinished) return;
      if (!abort) abort = "visitor";
      upReq.destroy();
    });
    req.on("error", () => upReq.destroy());
    req.pipe(upReq);
  });

  server.on("upgrade", async (req, plinth, header) => {
    rawSocket.add(plinth);
    plinth.on("close", () => rawSocket.delete(plinth));
    plinth.on("error", () => {});
    // Until the service has accepted, what the visitor sends is only held: read, so that their leaving is noticed, never passed on.
    let answered = false;
    const early = header?.length ? [header] : [];
    let held = 0;
    const hold = (d) => { early.push(d); held += d.length; if (held > MAX_EARLY) plinth.destroy(); };
    plinth.on("data", hold);
    plinth.on("end", () => { if (!answered) plinth.destroy(); });
    const { pub, route, status, text: reason } = await admit(req, { upgrade: true });
    if (plinth.destroyed) return; // the visitor left while the port was asked
    const refuse = (code, text) => plinth.end(`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
    if (status) { refuse(status, reason); return; }
    const to = route.port;
    const headers = headersToService(req, to, pub, { upgrade: true, own: port, labels: seenHosts });
    const upReq = http.request({ host: targetHost, port: to, method: req.method, path: route.path, headers: arrayToHeaders(headers), agent: false, setHost: false });
    // The answer's head as the service wrote it — for a refused upgrade without the headers of one connection.
    const head = (upRes, keep) => {
      const lines = [];
      for (let i = 0; i < upRes.rawHeaders.length; i += 2) if (keep(upRes.rawHeaders[i].toLowerCase())) lines.push(`${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}\r\n`);
      return `HTTP/1.1 ${upRes.statusCode} ${upRes.statusMessage}\r\n${lines.join("")}`;
    };
    upReq.on("socket", (service) => {
      rawSocket.add(service);
      service.on("close", () => rawSocket.delete(service));
      plinth.on("close", () => service.destroy());
    });
    upReq.on("upgrade", (upRes, service, first) => {
      answered = true;
      service.on("error", () => {});
      service.on("close", () => plinth.destroy());
      plinth.write(`${head(upRes, () => true)}\r\n`, "latin1");
      if (first.length) plinth.write(first);
      plinth.off("data", hold);
      for (const d of early) service.write(d);
      plinth.pipe(service);
      service.pipe(plinth);
    });
    upReq.on("response", (upRes) => {
      answered = true;
      plinth.write(`${head(upRes, (k) => !HOP.has(k))}Connection: close\r\n\r\n`, "latin1");
      pipeline(upRes, plinth, () => {});
    });
    upReq.on("error", (e) => {
      if (answered) { plinth.destroy(); return; }
      if (plinth.destroyed) return;
      reportTot(`service ${target} not reachable (WebSocket, port ${to})`, e);
      refuse(502, notReachable(to));
    });
    upReq.end();
  });
  server.on("clientError", (_e, plinth) => { if (plinth.writable) plinth.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); else plinth.destroy(); });
  // See header, first race: ngrok should close an idle connection first.
  server.keepAliveTimeout = QUIET_VISITOR_MS;

  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", () => { server.off("error", no); ok(); }); });
  // A listening proxy does not keep the process alive (the cbase server does): a forgotten one would otherwise be a hang
  // on exit — in the test a run that never ends instead of a red line.
  server.unref();
  const ownPort = server.address().port;
  const url = `http://127.0.0.1:${ownPort}`;
  open.set(url, target);
  let closed = null;
  return {
    url, port: ownPort, target,
    close() {
      if (closed) return closed;
      open.delete(url);
      closing = true;
      closed = new Promise((r) => {
        server.close(() => r());
        server.closeAllConnections();
        for (const s of rawSocket) s.destroy();
        agent.destroy();
      });
      return closed;
    },
  };
}

/** Header pairs as an object for http.request — repetitions become arrays (node writes them one by one). */
function arrayToHeaders(pairs) {
  const o = {};
  for (const [k, w] of pairs) {
    if (o[k] === undefined) o[k] = w;
    else o[k] = [].concat(o[k], w);
  }
  return o;
}
