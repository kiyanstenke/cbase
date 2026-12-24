// Streaming reverse proxy to the per-user container. Pure pass-through (request body and response are piped), so SSE streams,
// uploads and large responses work without buffering. Terminals/chats of the app run over SSE+POST (no WebSocket).
import http from "node:http";

// Active connections per user (for the idle reaper: open SSE streams = active).
const active = new Map();
export const activeStreams = (userId) => active.get(userId) || 0;

// The open connections per user that can be CLOSED — upgrade sockets (port tunnel, DevTools WebSocket) and running proxy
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
//   - no request and no upgrade carries a cookie into it (proxyRequest, index.js upgrade): with the session cookie it would be the user
//     at /gw/*. The backend reads no cookie, and what it proxies itself (previews, tunnels, DevTools) reaches the browser on another
//     origin or needs none.
//   - its answers arrive on the gateway's origin, next to /gw/*. So the gateway, not the backend, says what they may do there
//     (answerHeaders): none SETS anything at the user, none is sniffed, and none is a document with a script on this origin.

// The headers with which a response SETS something on the user's side (overwrite or delete the session, redirect, widen a service
// worker): dropped from every /api/* answer, on HTTP and in the upgrade (index.js, passThroughUpgradeResponse). The backend strips the
// SAME list from what it passes on from a project container (server/backend/electron/server/runtime/response-header.js
// FORBIDDEN_RESPONSE_HEADERS); proxy.test.js keeps both equal.
export const DEVTOOLS_RESPONSE_FORBIDDEN = Object.freeze(["set-cookie", "set-cookie2", "clear-site-data", "refresh", "link", "service-worker-allowed"]);
const FORBIDDEN = new Set(DEVTOOLS_RESPONSE_FORBIDDEN);
export function withoutForbiddenHeaders(header) {
  const h = {};
  for (const [k, v] of Object.entries(header || {})) if (!FORBIDDEN.has(String(k).toLowerCase())) h[k] = v;
  return h;
}

// THE ONE EXCEPTION: the DevTools interface of a streamed browser (/api/browsers/<id>/devtools/*). It is made of module scripts and
// keeps its settings in localStorage; measured with `sandbox allow-scripts` it stays empty (a module loaded from an opaque origin is a
// cross-origin request nobody allows, and localStorage throws). So a document under this path still runs on the gateway's origin, and
// whoever controls the container can put one there: this path is NOT closed.
const DEVTOOLS_PATH = /^\/api\/browsers\/[^/]+\/devtools(\/|$)/;
/** By the normalised pathname; a URL that is none is no DevTools path (the exception is only for what surely is one). */
export function isDevtoolsPath(rawUrl) {
  try { return DEVTOOLS_PATH.test(new URL(String(rawUrl || "/"), "http://gateway").pathname); } catch { return false; }
}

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
 *  backend asks for its foreign files too (runtime/serving.js; nothing under /api/* but DevTools shows a document with scripts). */
export function answerHeaders(headers, { status = 200, devtools = false } = {}) {
  const h = withoutForbiddenHeaders(headers);
  h["x-content-type-options"] = "nosniff";
  if (devtools) return h;
  if (status === 304) {
    // A 304 renews the headers of the answer the browser has stored: type and policy stay the ones checked back then.
    delete h["content-type"];
    delete h["content-security-policy"];
  } else if (isDocumentType(h["content-type"])) {
    h["content-security-policy"] = [h["content-security-policy"] ?? [], "sandbox"].flat();
  }
  return h;
}

// A raw response head (status line + headers, no blank line) without the forbidden lines; a continuation line (obs-fold) drops
// with its line.
export function rawHeaderWithoutForbidden(text) {
  const rows = String(text).split("\r\n");
  const out = [rows[0]];
  let dropping = false;
  for (const z of rows.slice(1)) {
    if (/^[ \t]/.test(z)) { if (!dropping) out.push(z); continue; }
    const i = z.indexOf(":");
    dropping = FORBIDDEN.has((i < 0 ? z : z.slice(0, i)).trim().toLowerCase());
    if (!dropping) out.push(z);
  }
  return out.join("\r\n");
}
// An upgrade's response: collect the head up to the blank line (at most 64 KiB, otherwise the socket is dropped), write it
// without the forbidden lines, then pass the rest through raw. Replaces `up.pipe(socket)`.
export const UPGRADE_HEADER_CAP = 64 * 1024;
export function passThroughUpgradeResponse(up, socket, { cap = UPGRADE_HEADER_CAP } = {}) {
  let buffer = Buffer.alloc(0);
  const read = (d) => {
    buffer = Buffer.concat([buffer, d]);
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) {
      if (buffer.length > cap) {
        up.off("data", read);
        try { up.destroy(); } catch {}
        try { socket.destroy(); } catch {}
      }
      return;
    }
    up.off("data", read);
    up.pause();
    try {
      socket.write(Buffer.from(`${rawHeaderWithoutForbidden(buffer.subarray(0, end).toString("latin1"))}\r\n\r\n`, "latin1"));
      const rest = buffer.subarray(end + 4);
      if (rest.length) socket.write(rest);
    } catch { /* client gone — teardown comes via close/error */ }
    up.pipe(socket);
  };
  up.on("data", read);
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

// ── A short question to the container, with cap and deadline ──────────────────────────────────────────────────────────────────
// The gateway reads an ANSWER from the user container itself in several places (busy, next schedule occurrence, notices to catch
// up). Collecting the body without a limit (`b += c`) with only http.get's `timeout` — an IDLE deadline of the socket — would let
// a backend that sends one byte every two seconds hold it open forever, and one that writes endlessly fill the memory of the ONE
// process that carries login, proxy, tunnel and push for ALL users. And the backend runs as `agent` — an agent in B can replace
// the listener on 7718.
// Hence ONE form: total deadline from the start (not idle), cap in bytes, and the result as a value instead of a throw —
// `{ status, body }` or `{ error }` ("deadline", "too-big" or the socket's message). What an error MEANS is decided by the
// caller (busy: busy, schedule: unknown) — an error is never "empty" here.
export function fetchFromBackend(port, path, { deadlineMs = 5000, capBytes = 1024 * 1024 } = {}) {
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
// reset that took the answer along, and the client read "backend unreachable" instead of "too large".
const PER_CONNECTION = new Set(["connection", "keep-alive", "proxy-connection"]);
const withoutConnection = (headers) => Object.fromEntries(Object.entries(headers).filter(([k]) => !PER_CONNECTION.has(k)));

export function proxyRequest(req, res, { port, userId, onActivity }) {
  // The client left while its request waited for the backend: `close` is already past, nobody would ever end what is opened or
  // counted from here on.
  if (res.destroyed) return;
  // The response is closable while it runs — `res.destroy()` destroys the client socket, `res.on("close")` below the path to the
  // backend.
  const done = trackStream(userId, res);
  let finished = false;
  const finish = () => { if (!finished) { finished = true; done(); onActivity?.(); } };

  const headers = { ...withoutConnection(req.headers), host: `127.0.0.1:${port}` };
  // The session is the gateway's (already checked, sessionOf in index.js) — see "WHAT THE CONTAINER GETS".
  delete headers.cookie;
  const fwd = req.socket.remoteAddress || "";
  headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${fwd}` : fwd;

  const up = http.request(
    { host: "127.0.0.1", port, path: req.url, method: req.method, headers },
    (ur) => {
      // Three digits are all the parser asks for; writeHead throws below 100, and a throw here would end the gateway for every user.
      const status = ur.statusCode >= 200 ? ur.statusCode : 502;
      res.writeHead(status, answerHeaders(withoutConnection(ur.headers), { status, devtools: isDevtoolsPath(req.url) }));
      ur.pipe(res);
      ur.on("data", () => onActivity?.());
      ur.on("end", finish);
      ur.on("close", () => { endAsBackend(ur, res); finish(); });
    }
  );
  // No timeouts: SSE connections live arbitrarily long.
  up.setTimeout(0);
  req.socket.setTimeout?.(0);
  req.socket.setKeepAlive?.(true, 30_000);

  up.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "backend unreachable" }));
    }
    // After the response has begun, `ur` closes too and endAsBackend decides — an error of the request alone (the backend answered
    // and stopped reading the upload) says nothing about the response.
    finish();
  });
  // If the client aborts, take upstream down with it (otherwise the SSE stream leaks in the container).
  res.on("close", () => { try { up.destroy(); } catch {} finish(); });

  req.pipe(up);
  onActivity?.();
}
