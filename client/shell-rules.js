// Pure rules of the client shell at its outer boundaries.
//
// Like browser-rules.js and forwarding-rules.js: runs without Electron and is tested
// (client/test/shell-client.test.mjs). main.js measures (which window, which frame, which URL) and asks here; browser.js
// receives the finished checks from main.js (`senderMay`, `openExternally`) — so every decision lives in exactly one
// place, and `shell.openExternal` has exactly ONE caller in the client.
//
// Three boundaries (and `securedServerUrl`: the server URL follows its gateway to https; `vaultPageRequest`, `vaultSenderAllowed`: the
// two doors of the vault window):
//  • outward: what the shell hands to the operating system to open;
//  • the OAuth relay: which paths from 127.0.0.1:1455 are passed on with the gateway session;
//  • inward: which sender may use an IPC channel of the shell.

// ── Opening externally ───────────────────────────────────────────────────────
// `shell.openExternal` hands a URL to the operating system, and macOS starts the program of its scheme: `smb://host/x`
// makes Finder mount a foreign server; `ssh://`, `x-…://` and URI handlers of other programs start their app with data
// from the URL. Whatever a page names as a target — a click, a `window.open`, agent output inside it — is untrusted text.
// Allowed is what a browser itself opens (http, https, mailto) and the one desktop link cbase builds itself:
// `vscode://vscode-remote/<authority>/…` — and ONLY with the two authorities web/src/lib/vscode-tunnel.ts builds:
// `tunnel+<name>` and `attached-container+<hex>@tunnel+<name>`. The authority selects the remote resolver in VS Code,
// and the others connect elsewhere: `ssh-remote+<host>` opens an SSH connection to an arbitrary host,
// `dev-container+…`/`attached-container+…` without a tunnel reach the local Docker, likewise `wsl+`, `codespaces+` and
// resolvers of third-party extensions. Checked is the first segment of the PARSED path — `tunnel+x/../ssh-remote+h/`
// reads `/ssh-remote+h/` after parsing and is rejected. Other `vscode://` targets are rejected as well.
// Returned is the PARSED form: what was checked is what gets opened. The parser strips a control character before the
// scheme (`\u0001smb://…`) — with the raw string the operating system would decide a second time, and differently.
export const EXTERN_SCHEMATA = Object.freeze(["http:", "https:", "mailto:"]);
export const VSCODE_AUTHORITY = /^\/(?:tunnel\+[a-z0-9][a-z0-9-]{0,19}|attached-container\+(?:[0-9a-f]{2})+@tunnel\+[a-z0-9][a-z0-9-]{0,19})(?:\/|$)/;

export function externalTarget(url) {
  if (typeof url !== "string" || !url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (EXTERN_SCHEMATA.includes(u.protocol)) return u.href;
  if (u.protocol === "vscode:" && u.host === "vscode-remote" && VSCODE_AUTHORITY.test(u.pathname)) return u.href;
  return null;
}

// What may be logged about a rejected target: only the scheme. The URL itself can carry credentials (`?token=…`, an
// OAuth callback) and does not belong in a console that someone copies into a ticket.
export function schemaOf(url) {
  try { return new URL(String(url)).protocol || "?"; } catch { return "unreadable"; }
}

// ── The server moves its page to https ───────────────────────────────────────
// A gateway behind TLS (GW_SECURE=1) redirects a page asked for over http to https and refuses every other http request. The
// server URL a user typed without a scheme is stored as http: the page would then run on another origin than the stored one — no
// bridge, no tunnel. So the redirect of the main frame updates the stored URL, and only this one: http ⇒ https on the SAME host name.
/** The https form of the stored server URL if `target` (a redirect of the main frame) is its https address, else null. */
export function securedServerUrl(serverUrl, target) {
  let from, to;
  try { from = new URL(String(serverUrl || "")); to = new URL(String(target || "")); } catch { return null; }
  if (from.protocol !== "http:" || to.protocol !== "https:" || from.hostname !== to.hostname) return null;
  return `${to.origin}${from.pathname}`.replace(/\/+$/, "");
}

/** Whether two addresses lead to the same server: the same host and port, or its http and its https address (see above). */
export function sameServer(one, other) {
  try { return new URL(one).host === new URL(other).host || Boolean(securedServerUrl(one, other) || securedServerUrl(other, one)); } catch { return false; }
}

// ── OAuth relay ──────────────────────────────────────────────────────────────
// After a Codex login the relay listens on 127.0.0.1:1455 for ten minutes and passes every request on WITH the gateway
// session. Meant is only `/api/codex-oauth/…` (the callback from OpenAI, `/auth/callback?code=…&state=…`). If the raw
// request path were appended to the gateway URL, `net.request` would normalize it: `GET /../../api/runs/active` or
// `/%2e%2e/…` from any process on this machine would reach the gateway as `GET /api/runs/active` with the session
// cookie, and the answer would go back to the asker. Hence two checks:
//  (1) BEFORE building: the path (without search) must not carry a dot segment (".", ".."), a backslash or a
//      control/space character at any decoding stage — `%2e%2e` is ".." to the URL parser, `\` is "/", and a double
//      encoding (`%252e%252e`) is decoded until stable (at most DECODE_STAGES times, otherwise rejected). A broken escape
//      (`%zz`) is a no as well.
//  (2) AFTER normalization: the final target is on the origin of the gateway URL and under its prefix.
// The search (`?code=…`) stays as it is — it does not change the path. Only origin-form paths (`/…`); the absolute form
// (`GET http://other/…`) and `*` are not callbacks.
export const OAUTH_PREFIX = "/api/codex-oauth";
export const DECODE_STAGES = 4;
const CONTROL_OR_EMPTY = /[\u0000- \u007f]/;

export function oauthRelayTarget(serverUrl, reqUrl) {
  if (typeof reqUrl !== "string" || !reqUrl.startsWith("/") || CONTROL_OR_EMPTY.test(reqUrl) || reqUrl.includes("#")) return null;
  let base;
  try { base = new URL(String(serverUrl || "")); } catch { return null; }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;
  const question = reqUrl.indexOf("?");
  let stage = question < 0 ? reqUrl : reqUrl.slice(0, question);
  for (let i = 0; ; i++) {
    if (stage.includes("\\") || CONTROL_OR_EMPTY.test(stage)) return null;
    if (stage.split("/").some((seg) => seg === "." || seg === "..")) return null;
    let next;
    try { next = decodeURIComponent(stage); } catch { return null; }
    if (next === stage) break;
    if (i >= DECODE_STAGES) return null;
    stage = next;
  }
  const prefix = base.pathname.replace(/\/+$/, "") + OAUTH_PREFIX;
  let target;
  try { target = new URL(`${base.origin}${prefix}${reqUrl}`); } catch { return null; }
  if (target.origin !== base.origin) return null;
  if (target.pathname !== prefix && !target.pathname.startsWith(`${prefix}/`)) return null;
  return target.href;
}

// ── Who may address the shell via IPC ────────────────────────────────────────
// The preload exposes the bridge only to the server origin, and `contextIsolation` keeps `ipcRenderer` away from the
// page — but a promise that hangs on one place in the renderer breaks with the first page that looks different there.
// So the main process checks every channel, with ONE rule:
//  • the sender is the cbase window itself (not a child window, not a browser view) — `fromTheWindow`;
//  • its main frame speaks, not an embedded one (`frame.parent` is null);
//  • and the frame's origin matches the surface: "server" = the origin of the stored server URL (the UI), "connect" =
//    the connect page (`file:`, connect.html), "window" = any page in the window's main frame — only for the preload's
//    one question whether its page is the server origin (`cbase:get-server-sync`): it arrives BEFORE the bridge is
//    exposed, and `location.origin` decides there.
// `frame` is Electron's `senderFrame` (WebFrameMain: `url`, `parent`); null means "already navigated away" — then no.
export const IPC_SURFACES = Object.freeze(["server", "connect", "window"]);

export function ipcSenderAllowed({ fromTheWindow, frame } = {}, surface, serverUrl) {
  if (fromTheWindow !== true || !frame || typeof frame !== "object" || frame.parent != null) return false;
  if (surface === "window") return true;
  let u;
  try { u = new URL(String(frame.url ?? "")); } catch { return false; }
  if (surface === "connect") return u.protocol === "file:";
  if (surface !== "server") return false;
  let s;
  try { s = new URL(String(serverUrl || "")); } catch { return false; }
  return (s.protocol === "http:" || s.protocol === "https:") && u.origin === s.origin;
}

// ── What the packed app is not started with ──────────────────────────────────
// Switches of Chromium with which another program on this Mac could start the signed app and read along or redirect what it sends: a log of
// all requests, the keys of the TLS connections, other addresses, a proxy, no check of certificates, a program of its own around the
// processes. Refused, not removed: some take effect before main.js runs. The working tree may have them.
export const REFUSED_SWITCHES = Object.freeze([
  "log-net-log", "net-log-capture-mode", "ssl-key-log-file", "host-resolver-rules", "host-rules", "ignore-certificate-errors", "ignore-certificate-errors-spki-list",
  "proxy-server", "proxy-pac-url", "disable-web-security", "renderer-cmd-prefix", "utility-cmd-prefix", "gpu-launcher",
]);
/** What a page of the server may use without a question: everything, as Electron has it, but the clipboard as long as something from the vault may
 *  stand there. Pasting with ⌘V is not reading and works as ever. */
export const CLIPBOARD_READ = Object.freeze(["clipboard-read", "deprecated-sync-clipboard-read"]);
export const clipboardRefused = (permission, vaultHolds) => vaultHolds && CLIPBOARD_READ.includes(permission);
/** What reaches the person or their machine beyond the page. The default session grants it without a question, which is meant for the own
 *  UI alone: a page of another origin (`own` false) in one of its windows or frames does not get it. */
const DEVICES = Object.freeze(["media", "geolocation", "notifications", "display-capture", "midi", "midiSysex", "hid", "serial", "usb"]);
export const deviceRefused = (permission, own) => !own && DEVICES.includes(permission);

// ── The vault window ─────────────────────────────────────────────────────────
// What the server's page may ask for: one of these pages, and what it is about: ids in a fixed form. Nothing else is taken over from it, above
// all no name, no website and no text to show: the page could be somebody else's by now, and the window reads them from the gateway.
const VAULT_REQUEST = /^[A-Za-z0-9_-]{16,64}$/, VAULT_ENTRY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/; // REQUEST_ID_FORM, ID_FORM of server/gateway/vault-contract.js
const PLACE_ID = /^[\w.:-]{1,128}$/;
const matching = (form) => (v) => (typeof v === "string" && form.test(v) ? v : null);
/** The name of a website as an import knows it: a registered name or a host of this machine. Whether this Mac ever took it from there is not decided here (vault/signins.js). */
const SITE_NAME = /^(?=.{1,253}$)([a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*|\[::1\])$/;
const placeForm = (v) => (v && typeof v === "object" && ["workspace", "project"].includes(v.kind) && matching(PLACE_ID)(v.id) ? { kind: v.kind, id: v.id } : null);
/** page → the fields it knows, each with its check (the value in the agreed form, or null). At most one of them is given, unless the page takes them `together`; `one`: it has to be; `all`: every one of them. */
const VAULT_ASKS = Object.freeze({
  "sign-in": {}, setup: {},
  // One login, or the logins of a workspace or a project; without either the whole list.
  logins: { entryId: matching(VAULT_ENTRY), place: placeForm },
  // Sign-ins of another browser for a place; with a website it is about taking that one over once more.
  import: { together: true, place: placeForm, site: matching(SITE_NAME) },
  confirm: { one: true, requestId: matching(VAULT_REQUEST) },
  password: {}, "delete-account": {},
  // An offer to save of a streamed browser, by both its ids; what it is about the app asks the server.
  keep: { all: true, browserId: matching(PLACE_ID), offerId: matching(VAULT_REQUEST) },
});
const VAULT_FIELDS = ["requestId", "entryId", "place", "site", "browserId", "offerId"];
export const VAULT_PAGES = Object.freeze(Object.keys(VAULT_ASKS));
/** `{ page, requestId }` and what it is about, in the agreed form (`requestId` null where the page has none); `null` for anything else. */
export function vaultPageRequest(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.page !== "string" || !Object.hasOwn(VAULT_ASKS, raw.page)) return null;
  const { one = false, all = false, together = false, ...forms } = VAULT_ASKS[raw.page], given = VAULT_FIELDS.filter((k) => raw[k] !== undefined && raw[k] !== null);
  if (all ? given.length !== Object.keys(forms).length : (given.length > 1 && !together) || (one && !given.length)) return null;
  const values = given.map((k) => [k, Object.hasOwn(forms, k) ? forms[k](raw[k]) : null]);
  if (values.some(([, v]) => v === null)) return null;
  return { page: raw.page, requestId: null, ...Object.fromEntries(values) };
}
/** The page of the server brings the window up, or turns it to another page, at most this often. */
export const VAULT_OPEN_EVERY_MS = 2_000;
/** Who may speak for the vault window: `ours` = its own webContents, its main frame, and exactly its file — not another local page. */
export function vaultSenderAllowed({ ours, frame } = {}, pageUrl) {
  return ours === true && !!frame && typeof frame === "object" && frame.parent == null && !!pageUrl && frame.url === pageUrl;
}
