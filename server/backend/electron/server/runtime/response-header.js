// Response headers of an instance — a leaf with no imports.
//
// Whatever B passes on to the user's browser lives under the cbase origin. The DevTools UI of a project browser comes from B
// (projectbox/devtools-ui.js); only the WebSocket comes out of the project container — and its response (101 or an error) is the
// one header block the container still writes. A browser accepts cookies from a WebSocket handshake response too. So every
// response that comes from an instance, or is served for an instance session, loses the headers with which a response SETS or
// triggers something on the user's side:
//   set-cookie, set-cookie2      overwrite the session (fixation) or plant a cookie under the cbase origin
//   clear-site-data              sign the user out, clear cbase's storage and cache
//   refresh                      a redirect the page itself does not contain
//   link                         preloading foreign addresses, `rel=serviceworker`
//   service-worker-allowed       widen a service worker's scope beyond its folder
// The gateway in front passes only an allowlist on (server/gateway/proxy.js ANSWER_HEADERS); this list also holds without it.

export const FORBIDDEN_RESPONSE_HEADERS = Object.freeze(["set-cookie", "set-cookie2", "clear-site-data", "refresh", "link", "service-worker-allowed"]);
const FORBIDDEN = new Set(FORBIDDEN_RESPONSE_HEADERS);

/** A header object (`res.headers` of http) without the forbidden lines — case-insensitive, the original is left untouched. */
export function withoutForbiddenHeaders(header) {
  const h = {};
  for (const [k, v] of Object.entries(header || {})) if (!FORBIDDEN.has(String(k).toLowerCase())) h[k] = v;
  return h;
}

/** The head for the user from an instance's (status line and header lines, without the blank line), or null if that is not exactly a
 *  WebSocket's 101. Written anew instead of filtered: a browser takes a bare CR or LF for a line end, so a line that looked harmless
 *  here carried a cookie there. The same function is in the gateway (server/gateway/proxy.js); proxy.test.js keeps the two equal. */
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

// A header that has not ended after 16 KiB, or not in time, is not a header.
export const UPGRADE_HEADER_CAP = 16 * 1024;
export const UPGRADE_DEADLINE_MS = 15_000;

/** Connects `socket` (the user) with `up` (the instance, the upgrade request already written) once its head is a 101; anything else
 *  is a 502 of our own, and both end. Until then nothing of the user goes to the instance. `head`: what the user sent right behind
 *  the request. */
export function bridgeUpgrade(up, socket, { head = null, cap = UPGRADE_HEADER_CAP, deadlineMs = UPGRADE_DEADLINE_MS } = {}) {
  let buffer = Buffer.alloc(0);
  let state = "waiting"; // → "connected" | "refused"
  const refuse = () => {
    if (state !== "waiting") return;
    state = "refused";
    clearTimeout(clock);
    up.off("data", read);
    up.destroy();
    if (socket.destroyed) return;
    socket.resume();
    socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () => socket.destroy());
  };
  const read = (d) => {
    buffer = Buffer.concat([buffer, d]);
    const end = buffer.indexOf("\r\n\r\n");
    if ((end < 0 ? buffer.length : end) > cap) return refuse();
    if (end < 0) return;
    const answer = switchingHead(buffer.subarray(0, end).toString("latin1"));
    if (!answer) return refuse();
    state = "connected";
    clearTimeout(clock);
    up.off("data", read);
    up.pause();
    socket.write(answer, "latin1");
    if (buffer.length > end + 4) socket.write(buffer.subarray(end + 4));
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  };
  const clock = setTimeout(refuse, deadlineMs);
  up.on("data", read);
  up.on("error", refuse);
  up.on("close", () => { if (state === "connected") socket.destroy(); else refuse(); });
  socket.on("close", () => { clearTimeout(clock); up.destroy(); });
}
