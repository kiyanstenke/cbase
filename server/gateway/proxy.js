// Streaming reverse proxy to the per-user container. Pure pass-through (request body and response are piped), so SSE streams,
// uploads and large responses work without buffering. Terminals/chats of the app run over SSE+POST (no WebSocket).
import http from "node:http";
import net from "node:net";
import { MACHINE_HEADER } from "./machine-contract.js";
import { ownHosts, requestUrl } from "./outerShell.js";
import { LOGINS_PATH, PUBLIC_HOST_HEADER, VAULT_HEADER } from "./vault-contract.js";

// Active connections per user (for the idle reaper: open SSE streams = active).
const active = new Map();
export const activeStreams = (userId) => active.get(userId) || 0;

// The open connections per user that can be CLOSED — upgrade sockets (port tunnel, browser stream) and running proxy
// responses (SSE, long downloads). Locking, deleting and a new password end the sessions (users.js); what a session had already
// opened would otherwise keep running until the client closed it — a locked user would keep their tunnel into the container and
// their event stream. `closeStreams` destroys them; the cleanups at the sockets (index.js teardown, proxyRequest
// `res.on("close")`) tear down the path to the backend with them.
const open = new Map(); // userId -> Set<{ destroy() }>
function remember(userId, ding) {
  if (!ding) return () => {};
  let s = open.get(userId);
  if (!s) open.set(userId, (s = new Set()));
  s.add(ding);
  return () => {
    const t = open.get(userId);
    if (!t) return;
    t.delete(ding);
    if (!t.size) open.delete(userId);
  };
}
/** A connection that goes with the others but does not count as use: the channel of a connected machine. Returns what ends the note. */
export const closable = (userId, ding) => remember(userId, ding);
/** How many closable connections this user currently has open (for the guard). */
export const openConnections = (userId) => open.get(userId)?.size || 0;
/** Destroy every open connection of this user. Returns how many there were. */
export function closeStreams(userId) {
  const s = open.get(userId);
  if (!s) return 0;
  open.delete(userId);
  for (const ding of s) { try { ding.destroy(); } catch { /* already closed */ } }
  return s.size;
}

// Take external connections (e.g. port tunnel) into the count — returns done(). `plinth`: the client socket that closeStreams
// may destroy.
export function trackStream(userId, plinth = null) {
  active.set(userId, (active.get(userId) || 0) + 1);
  const forget = remember(userId, plinth);
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    forget();
    const n = (active.get(userId) || 1) - 1;
    if (n <= 0) active.delete(userId); else active.set(userId, n);
  };
}

// WHAT THE CONTAINER GETS AND WHAT ITS ANSWER MAY DO. An agent runs as the same user as the backend and can take its port, so the
// container is not trusted with the user's session, neither way:
//   - no request and no upgrade carries a cookie or an Authorization into it (requestHeaders): with the session cookie it would be the
//     user at /gw/*, and what a proxy in front asks for (Basic) is none of its business. The backend reads neither. Nor the proof that
//     the password vault is open (VAULT_HEADER): with a session it changes the vault.
//   - its answers arrive on the gateway's origin, next to /gw/*. So the gateway, not the backend, says what they may do there
//     (answerStatus, answerHeaders): they carry the headers the clients need and no other, redirect nowhere, are not sniffed, and none
//     is a document with a script on this origin.
//   - an upgrade is connected through only once the container has really switched (bridgeUpgrade).
//   - nothing it sends may throw where nobody catches: the gateway is ONE process for all users.

// The headers of a container's answer the gateway passes on — everything the backend sets for a client, and nothing else: a cookie,
// a redirect, a password prompt (WWW-Authenticate), a policy that outlives the answer (HSTS, NEL, Alt-Svc) or the next such header a
// browser learns is dropped without being named here. A route that needs another one adds it; proxy.test.js reads the backend's
// sources and turns red for a header that would vanish here.
export const ANSWER_HEADERS = Object.freeze([
  "content-type", "content-length", "content-encoding", "content-disposition", "content-range", "accept-ranges", "etag", "cache-control", "vary", "allow",
  "content-security-policy",
]);

/** The status the user gets for the container's, or 0 for one the gateway does not pass on. A redirect is none: the client would repeat
 *  its request, method and session included, at whatever address the container names — /gw/* too. No route of the backend sends one. */
export const answerStatus = (status) => ((status >= 200 && status < 300) || status === 304 || (status >= 400 && status < 600) ? status : 0);

// Would a browser open this type as a document that can carry a script? HTML, XHTML, SVG and every other XML; a container of parts
// (multipart, message), each with a type of its own; and whatever is not exactly one readable type (missing, a wildcard, a list — a
// browser takes the last of it).
const ONE_TYPE = /^([a-z0-9!#$&^_.+-]+)\/([a-z0-9!#$&^_.+-]+)[ \t]*(?:;[^,]*)?$/;
export function isDocumentType(contentType) {
  const m = ONE_TYPE.exec(String(contentType ?? "").trim().toLowerCase());
  return !m || m[1] === "multipart" || m[1] === "message" || /(^|[.+-])(x?html|xml|xslt?|svg)($|[.+-])/.test(m[2]);
}

/** The headers of a container's /api/* answer as the gateway gives them to the user. The sandbox comes IN ADDITION to the policy the
 *  backend sends — a browser applies all of them, so neither loosens the other: an opaque origin without scripts, which is what the
 *  backend asks for its foreign files too (runtime/serving.js; nothing under /api/* shows a document with scripts). */
export function answerHeaders(headers, { status = 200 } = {}) {
  const h = {};
  for (const k of ANSWER_HEADERS) if (headers[k] !== undefined) h[k] = headers[k];
  h["x-content-type-options"] = "nosniff";
  if (status === 304) {
    // A 304 renews the headers of the answer the browser has stored: type and policy stay the ones checked back then.
    delete h["content-type"];
    delete h["content-security-policy"];
  } else if (isDocumentType(h["content-type"])) {
    h["content-security-policy"] = [h["content-security-policy"] ?? [], "sandbox"].flat();
  }
  return h;
}

// The DevTools interface of a streamed browser needs scripts on the gateway's origin, which nothing from a container gets. No client
// has opened it since 0.8.0; the gateway answers 404, on HTTP and for an upgrade (index.js).
const DEVTOOLS_PATH = /^\/api\/browsers\/[^/]+\/devtools(\/|$)/;
/** By the normalised pathname — the one that goes to the backend as well (backendPath). */
export const isDevtoolsPath = (pathname) => DEVTOOLS_PATH.test(pathname);

// The path as the gateway has read it goes to the backend, not as the client spelled it: the backend decides some upgrades by the raw
// path, and `/api/browsers/1/devtools/../stream` must not be one thing here and another there.
const backendPath = (url) => url.pathname + url.search;

// ── An upgrade ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Until the container has switched protocols, this is an ordinary HTTP exchange. With both sockets connected from the start, a
// container that answered 200 kept a connection on which a reverse proxy in front then sent the NEXT request, of any user, with its
// cookie. And whatever it writes as a head reaches a browser, which takes a bare CR or LF for a line end. So nothing of the client goes
// to the container before its complete head has been read strictly and says 101, and the client gets a head the gateway wrote.
export const UPGRADE_HEADER_CAP = 16 * 1024;
export const UPGRADE_DEADLINE_MS = 30_000;

/** The head for the client from the container's (status line and header lines, without the blank line), or null if that is not exactly
 *  a WebSocket's 101. The same function is in the backend (runtime/response-header.js); proxy.test.js keeps the two equal. */
export function switchingHead(text) {
  const [status, ...lines] = String(text).split("\r\n");
  if (!/^HTTP\/1\.1 101(?: [\t\x20-\x7e\x80-\xff]*)?$/.test(status)) return null;
  const header = new Map();
  for (const line of lines) {
    // A name, a colon, a value: no folded line, no bare CR or LF, no control character.
    const m = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):([\t\x20-\x7e\x80-\xff]*)$/.exec(line);
    if (!m) return null;
    const name = m[1].toLowerCase();
    if (!/^(?:upgrade|sec-websocket-(?:accept|protocol|extensions))$/.test(name)) continue;
    if (header.has(name)) return null;
    header.set(name, m[2].trim());
  }
  if (header.get("upgrade")?.toLowerCase() !== "websocket") return null;
  const out = ["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade"];
  for (const [name, label] of [["sec-websocket-accept", "Accept"], ["sec-websocket-protocol", "Protocol"], ["sec-websocket-extensions", "Extensions"]]) {
    if (header.has(name)) out.push(`Sec-WebSocket-${label}: ${header.get(name)}`);
  }
  return `${out.join("\r\n")}\r\n\r\n`;
}

/** The gateway's own answer to an upgrade that does not come about; the connection ends with it. */
export function refuseUpgrade(socket, status) {
  if (socket.destroyed) return;
  socket.resume(); // what the client has already sent is of no use to anyone
  socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
}

/** The upgrade request for the container — from what the gateway has read, not from what it says about its own connection. `path`, `headers`:
 *  where the channel of a machine goes, and what the gateway itself says about it. */
export function upgradeRequest(req, url, port, { path = backendPath(url), headers = {} } = {}) {
  const h = { ...requestHeaders(req, port), ...headers, connection: "Upgrade", upgrade: "websocket" };
  const lines = Object.entries(h).flatMap(([k, v]) => [v].flat().map((one) => `${k}: ${one}`));
  return Buffer.from(`GET ${path} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`, "latin1");
}

/** Connects `socket` (the client) with `up` (the container, the upgrade request already written) once the container's head is a 101,
 *  or refuses. From here on the two end together. `head`: what the client sent right behind its request. `refusal`: the one status every
 *  refusal of the container becomes; without it the client gets the container's. `onConnected`: right after the 101. */
export function bridgeUpgrade(up, socket, { head = null, refusal = 0, onConnected = null, cap = UPGRADE_HEADER_CAP, deadlineMs = UPGRADE_DEADLINE_MS } = {}) {
  let buffer = Buffer.alloc(0);
  let state = "waiting"; // → "connected" | "refused"
  const lookEnds = destroyWhenLeft(socket);
  const leaveWaiting = (next) => { state = next; clearTimeout(clock); lookEnds(); up.off("data", read); };
  const refuse = (status) => {
    if (state !== "waiting") return;
    leaveWaiting("refused");
    up.destroy();
    refuseUpgrade(socket, status);
  };
  const read = (d) => {
    buffer = Buffer.concat([buffer, d]);
    const end = buffer.indexOf("\r\n\r\n");
    if ((end < 0 ? buffer.length : end) > cap) return refuse(502);
    if (end < 0) return;
    const text = buffer.subarray(0, end).toString("latin1");
    const answer = switchingHead(text);
    // Of a refusal only the number is kept, if it is one.
    if (!answer) return refuse(refusal || (http.STATUS_CODES[/^HTTP\/1\.1 ([45]\d\d) /.exec(text)?.[1]] ? Number(text.slice(9, 12)) : 502));
    leaveWaiting("connected");
    up.pause();
    socket.write(answer, "latin1");
    if (buffer.length > end + 4) socket.write(buffer.subarray(end + 4));
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
    onConnected?.();
  };
  const clock = setTimeout(() => refuse(504), deadlineMs);
  up.on("data", read);
  up.on("error", () => refuse(502));
  up.on("close", () => { if (state === "connected") socket.destroy(); else refuse(502); });
  socket.on("close", () => { clearTimeout(clock); up.destroy(); });
}

// Nobody reads an upgrade's socket until it is connected through, so a client that leaves while we wait for the container would go
// unnoticed. This looks for its end without consuming what it may already have sent, and destroys the socket. Returns the function
// that ends the look — call it before the socket is piped.
export function destroyWhenLeft(socket) {
  const look = () => { if (socket.readableLength === 0) socket.read(); }; // nothing buffered: what is readable can only be the end
  const left = () => socket.destroy();
  socket.on("readable", look);
  socket.on("end", left);
  return () => { socket.off("readable", look); socket.off("end", left); };
}

// ── Whose container answers ──────────────────────────────────────────────────────────────────────────────────────────────────
// Host ports are handed out anew at every start of a container: the port that was one user's may be another's a moment later. The
// port is therefore looked up before it is used, and as a second safeguard the backend names its user in every answer
// (server/backend/electron/server/server.js; bound by server/backend/test/gateway-user-seam.test.js). It is only the container's
// word, and an older image says nothing: a missing name passes, another one does not.
export const USER_HEADER = "x-cbase-user";
export const namesAnother = (headers, userId) => !!headers[USER_HEADER] && headers[USER_HEADER] !== userId;

/**
 * A connection to `port` on which the container has just named exactly this user — or null. For the channel of a connected machine, where a look at
 * the port beforehand is not enough: the machine carries out what comes through, so another user's container, or one that says nothing, gets none
 * of it. What answered here answers on this connection too, whoever has the port by then. Asked with HEAD: an answer without a body, so
 * nothing of it can be left in front of what follows.
 */
export function connectTo(port, userId, { deadlineMs = UPGRADE_DEADLINE_MS, cap = UPGRADE_HEADER_CAP } = {}) {
  return new Promise((resolve) => {
    const up = net.connect({ host: "127.0.0.1", port });
    let buffer = Buffer.alloc(0);
    const end = (ok) => {
      clearTimeout(clock);
      up.off("data", read);
      up.off("close", gone);
      if (!ok) up.destroy();
      resolve(ok ? up : null);
    };
    const gone = () => end(false);
    const read = (d) => {
      buffer = Buffer.concat([buffer, d]);
      const at = buffer.indexOf("\r\n\r\n");
      if (at < 0) { if (buffer.length > cap) end(false); return; }
      const [status, ...lines] = buffer.subarray(0, at).toString("latin1").split("\r\n");
      const names = lines.map((l) => /^([^:\s]+):[ \t]*(.*?)[ \t]*$/.exec(l)).filter((m) => m?.[1].toLowerCase() === USER_HEADER).map((m) => m[2]);
      end(buffer.length === at + 4 && /^HTTP\/1\.1 [2-5]\d\d /.test(status) && names.length === 1 && names[0] === userId);
    };
    const clock = setTimeout(gone, deadlineMs);
    up.on("error", () => {}); // `close` follows, here and later
    up.on("close", gone);
    up.on("data", read);
    up.write(`HEAD /api/health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
  });
}

// ── A short question to the container, with cap and deadline ──────────────────────────────────────────────────────────────────
// The gateway reads an ANSWER from the user container itself in several places (busy, next schedule occurrence, notices to catch
// up). Collecting the body without a limit (`b += c`) with only http.get's `timeout` — an IDLE deadline of the socket — would let
// a backend that sends one byte every two seconds hold it open forever, and one that writes endlessly fill the memory of the ONE
// process that carries login, proxy, tunnel and push for ALL users. And the backend runs as `agent` — an agent in B can replace
// the listener on 7718.
// Hence ONE form: total deadline from the start (not idle), cap in bytes, and the result as a value instead of a throw —
// `{ status, body }` or `{ error }` ("deadline", "too-big" or the socket's message). What an error MEANS is decided by the
// caller (busy: busy, schedule: unknown) — an error is never "empty" here.
// `user`: whose container is meant — the answer of another one is an error ("foreign").
export function fetchFromBackend(port, path, { deadlineMs = 5000, capBytes = 1024 * 1024, user = null } = {}) {
  return new Promise((resolve) => {
    let finished = false;
    let clock = null;
    const end = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(clock);
      resolve(value);
    };
    const req = http.get({ host: "127.0.0.1", port, path: path, agent: false }, (res) => {
      if (user !== null && namesAnother(res.headers, user)) { end({ error: "foreign" }); req.destroy(); return; }
      const parts = [];
      let size = 0;
      res.on("data", (c) => {
        if (finished) return;
        size += c.length;
        if (size > capBytes) {
          end({ error: "too-big" });
          req.destroy();
          return;
        }
        parts.push(c);
      });
      res.on("end", () => end({ status: res.statusCode || 0, body: Buffer.concat(parts) }));
      res.on("error", (e) => end({ error: e?.message || String(e) }));
    });
    clock = setTimeout(() => { end({ error: "deadline" }); req.destroy(); }, deadlineMs);
    req.on("error", (e) => end({ error: e?.message || String(e) }));
  });
}

// The same with JSON parsing: `{ json }` or `{ error }` (also "no-json" and "status <n>").
export async function fetchJsonFromBackend(port, path, options) {
  const r = await fetchFromBackend(port, path, options);
  if (r.error) return { error: r.error };
  if (r.status !== 200) return { error: `status ${r.status}`, status: r.status };
  try { return { json: JSON.parse(r.body.toString("utf8")) }; } catch { return { error: "no-json" }; }
}

// The backend's response is over (`close`) — what does the client get? `ur.pipe(res)` ends the client's response only at a complete
// end; if the backend breaks off (crash, container swap, a failed archive) the client would wait on an open connection forever.
//  · complete: `pipe` has ended it or is still flushing to a slow client — nothing to do;
//  · broken off: the connection is torn down, so a half file can never pass for a whole one;
//  · broken off, but an event stream: ended cleanly. An event stream has no length that could be missing, its end always means
//    "reconnect", and over HTTP/2 a browser may take a reset for final instead of reconnecting.
function endAsBackend(ur, res) {
  if (ur.complete) return;
  if (/^text\/event-stream\b/i.test(String(ur.headers["content-type"] || ""))) res.end();
  else res.destroy();
}

// What only says how ONE connection is run ends at the gateway, both ways: it has a connection to the client and another to the
// backend. A client's `connection: close` passed on made the backend close in the middle of an upload it had refused — on Linux with a
// reset that took the answer along, and the client read "backend unreachable" instead of "too large". A `trailer` made Node throw, and
// nobody catches that. (`transfer-encoding` stays: it says that the request has a body, and Node frames it anew.)
const PER_CONNECTION = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "upgrade"]);
// What is between the client and the gateway alone, and what only the gateway itself may say (the name of a connected machine too).
const GATEWAY_ONLY = new Set(["cookie", "authorization", VAULT_HEADER, PUBLIC_HOST_HEADER, MACHINE_HEADER]);

/** The headers of a request as the container gets them. The session is the gateway's (already checked, sessionOf in index.js) — see
 *  "WHAT THE CONTAINER GETS". */
function requestHeaders(req, port) {
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) if (!PER_CONNECTION.has(k) && !GATEWAY_ONLY.has(k)) h[k] = v;
  h.host = `127.0.0.1:${port}`;
  return h;
}

export function proxyRequest(req, res, { port, userId, onActivity }) {
  // The client left while its request waited for the backend: `close` is already past, nobody would ever end what is opened or
  // counted from here on.
  if (res.destroyed) return;
  // The response is closable while it runs — `res.destroy()` destroys the client socket, `res.on("close")` below the path to the
  // backend.
  const done = trackStream(userId, res);
  let finished = false;
  const finish = () => { if (!finished) { finished = true; done(); onActivity?.(); } };

  let up = null;
  // The gateway's own answer, and the end of the way to the backend. Once the container's has begun, only the connection can end.
  const refuse = (status, error) => {
    if (up) { req.unpipe(up); up.destroy(); }
    req.resume();
    if (res.headersSent) { res.destroy(); return; }
    try {
      for (const k of ANSWER_HEADERS) res.removeHeader(k); // a writeHead that threw may have left some behind
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ error }));
    } catch { res.destroy(); }
  };
  // If the client aborts, take upstream down with it (otherwise the SSE stream leaks in the container).
  res.on("close", () => { up?.destroy(); finish(); });

  const url = requestUrl(req.url);
  if (!url) { refuse(400, "invalid request URL"); return; }
  const headers = requestHeaders(req, port);
  const hosts = url.pathname === LOGINS_PATH || url.pathname.startsWith(`${LOGINS_PATH}/`) ? ownHosts(req) : [];
  if (hosts.length) headers[PUBLIC_HOST_HEADER] = hosts.join(",");
  const fwd = req.socket.remoteAddress || "";
  headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${fwd}` : fwd;

  const answer = (ur) => {
    const status = answerStatus(ur.statusCode);
    if (!status) { refuse(502, "unusable answer of the backend"); return; }
    // This runs in a callback of the parser: what writeHead throws at would end the gateway for every user.
    try { res.writeHead(status, answerHeaders(ur.headers, { status })); } catch { refuse(502, "unusable answer of the backend"); return; }
    ur.pipe(res);
    ur.on("data", () => onActivity?.());
    ur.on("end", finish);
    ur.on("close", () => { endAsBackend(ur, res); finish(); });
  };
  try {
    up = http.request({ host: "127.0.0.1", port, path: backendPath(url), method: req.method, headers });
    up.on("response", answer);
    // After the response has begun, `ur` closes too and endAsBackend decides — an error of the request alone (the backend answered
    // and stopped reading the upload) says nothing about the response.
    up.on("error", () => { if (!res.headersSent) refuse(502, "backend unreachable"); finish(); });
    // Without an answer and without an error: the container switched protocols although nobody had asked.
    up.on("close", () => { if (!res.headersSent && !res.destroyed) refuse(502, "unusable answer of the backend"); });
    // The head goes out HERE, inside the try. Left to the end of the pipe, a header Node refuses would throw where nobody catches it.
    if (headers["content-length"] === undefined && headers["transfer-encoding"] === undefined) up.end(); // no body
    else { up.flushHeaders(); req.pipe(up); }
  } catch {
    refuse(400, "invalid request");
    return;
  }
  // No timeouts: SSE connections live arbitrarily long.
  up.setTimeout(0);
  req.socket.setTimeout?.(0);
  req.socket.setKeepAlive?.(true, 30_000);
  onActivity?.();
}
