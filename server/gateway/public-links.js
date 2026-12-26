// Public file links (ops spec 2026-12-20, O1/O2): a signed-in user shares ONE file of a chat (artifact, output) or of a chat folder's
// context with anyone who has the link — always the current state (read from the owner's container on every request), until the
// link expires or is revoked. The address is `/s/<token>`: a small page of its own (share.html of the web build, made by
// web/tools/viewer-app.mjs) without the app and without a sign-in, which reads
//   GET /gw/public/<token>               { name, path, text, truncated, expiresAt, version } — text null for media (image, audio, video, pdf…);
//                                        with ?have=<version> (an open page asking for news) { unchanged: true } while nothing is new
//   GET /gw/public/<token>/file?path=…   the bytes of the file itself, or of an IMAGE its Markdown draws (markdown-images.js), nothing else;
//                                        &download=1 as an attachment. Whole or in parts (Range, If-Range over the ETag)
// What a link can never reach: another file of the chat (no listing, no linked documents), the chat, the container's API. A locked or
// deleted owner takes every link with them (`isActive`). Every answer is `no-store` (Cloudflare caches what it may: the memory
// "cloudflare-cache-auth-leak"), file answers carry a `sandbox` CSP and `nosniff` — an SVG opened directly runs no script on this
// origin.
//
// A link may carry a PASSWORD (kept as a salted scrypt hash, users.js; never returned, the lists only say `protected`). Without it every
// address above answers 401 { error: "password" } and nothing about the file; /s/<token> serves the same page as a password form. An
// unknown, expired or revoked link stays a 404: that a link is protected may be known to whoever has its address (192 random bits), and
// the page has to ask for something.
//   POST /gw/public/<token>/unlock { password }   from this origin only → the link's cookie; 401 wrong, 429 { retryAfter } (seconds)
// The cookie (HttpOnly, SameSite=Lax, Path=/s/<token>) opens the page. The page's own requests do not carry it: it runs in an opaque
// origin (PAGE_CSP `sandbox`), where browsers send no SameSite cookie with images, media and fetches (measured in Chromium). The page is
// given a key instead, `k` in the addresses under /gw/public/<token>. Both are the time they end plus an HMAC over the token and that
// time, keyed with the password's hash — nothing to store, and a changed or removed password ends them at once, like a revoked link.
//
// The signed-in side (under the session):
//   GET    /gw/links[?source=<json>]   the user's live links (optionally of one file)
//   POST   /gw/links { source, expires: "1d"|"7d"|"30d"|"never", password? }   → { link }
//   PUT    /gw/links/<id>/password { password: "…"|null }   sets, changes or removes it, the address stays → { link }
//   DELETE /gw/links/<id>              revokes
//
// Pure parts (source check, the images of a document, expiry, the brake) are exported for tests; `publicLinks(deps)` binds them to the
// store (users.js) and the backend (a port per user).
import crypto from "node:crypto";
import http from "node:http";
import { drawnImages } from "./markdown-images.js";
import { addressKey, checkSlots, loginBrake, parseCookies } from "./outerShell.js";
import { newPassword, passwordMatches, PASSWORD_MIN } from "./users.js";

export const EXPIRY = Object.freeze({ "1d": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, never: null });
export const TEXT_LIMIT = 1024 * 1024;
/** The largest file a link gives out — for the sake of the server's line: nothing is held here, every file is streamed. Audio and video
 *  have no limit, neither played in parts nor downloaded: what the page plays it must be able to give. */
export const FILE_LIMIT = 20 * 1024 * 1024;
/** How long the right password opens a link before it is asked again (never beyond the link's own end). */
export const UNLOCK_MS = 12 * 3600_000;
const COOKIE = "cbase_link";
const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

// ── The source: the same rules as web/src/lib/viewer/source.ts `checkSource` (web/test/public-links… binds both) ──
const id = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const relPath = (v) =>
  typeof v === "string" && v.length > 0 && v.length <= 4096 && !v.startsWith("/") && !/[\u0000-\u001f]/.test(v) && !v.split("/").includes("..");

export function checkSource(v) {
  if (!v || typeof v !== "object") return null;
  if (!relPath(v.path)) return null;
  if (v.type === "output" && id(v.chatId)) return { type: "output", chatId: v.chatId, path: v.path };
  if (v.type === "artifact" && id(v.chatId)) {
    if (v.from !== undefined && !id(v.from)) return null;
    return v.from ? { type: "artifact", chatId: v.chatId, path: v.path, from: v.from } : { type: "artifact", chatId: v.chatId, path: v.path };
  }
  if (v.type === "context" && id(v.folderId)) return { type: "context", folderId: v.folderId, path: v.path };
  return null;
}

export const sourceName = (s) => s.path.split("/").filter(Boolean).pop() ?? s.path;
export const sameSource = (a, b) => JSON.stringify(checkSource(a)) === JSON.stringify(checkSource(b));

/** The backend's routes for a file of the source (the web viewer's: web/src/components/viewer/viewer-file.ts). */
export function backendRoutes(s, path) {
  const q = `path=${encodeURIComponent(path)}`;
  if (s.type === "output") {
    const raw = `/api/chats/${s.chatId}/outputs/file?${q}&inline=1`;
    return { text: null, raw };
  }
  if (s.type === "context") {
    return { text: `/api/chat-folders/${s.folderId}/context/file?${q}&maxBytes=${TEXT_LIMIT}`, raw: `/api/chat-folders/${s.folderId}/context/download?${q}&inline=1` };
  }
  const from = s.from && s.from !== s.chatId ? `&chatId=${encodeURIComponent(s.from)}` : "";
  return {
    text: `/api/chats/${s.chatId}/artifacts/file?${q}&maxBytes=${TEXT_LIMIT}${from}`,
    raw: `/api/chats/${s.chatId}/artifacts/download?${q}&inline=1${from}`,
  };
}

// ── What a file may show next to it ──
// The kinds the page draws from the file's ADDRESS (or not at all): their text is never read. Everything else is text or not by its
// CONTENT, a `.key` too (a Keynote document or a private key). A copy of the non-text kinds of the table
// server/backend/electron/server/runtime/file-kinds.js — the gateway is rolled out on its own and imports nothing of the backend;
// web/test/file-kinds.test.mjs binds the two.
export const DRAWN_FROM_ADDRESS = new Set(("png jpg jpeg gif webp avif bmp ico svg mp3 wav ogg oga m4a aac flac opus weba mp4 m4v webm mov ogv pdf "
  + "docx doc pptx ppt pps ppsx xlsx xls odt odp ods rtf "
  + "zip gz tgz bz2 xz 7z rar tar jar war apk ipa dmg iso exe dll so dylib bin o a class wasm pyc sqlite sqlite3 db "
  + "woff woff2 ttf otf eot psd ai sketch fig heic heif apng tif tiff mkv avi wmv mpg mpeg epub numbers pages").split(" "));
const MARKDOWN_EXT = new Set(["md", "markdown", "mdown", "mkd", "mdx"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"]);
const ext = (p) => { const n = p.split("/").pop() ?? ""; const i = n.lastIndexOf("."); return i > 0 ? n.slice(i + 1).toLowerCase() : n.toLowerCase(); };
export const maybeText = (p) => !DRAWN_FROM_ADDRESS.has(ext(p));
/** An output's bytes as text, or null: UTF-16 by its byte order mark, otherwise no NUL byte (runtime/file-kinds.js `textBytes`). */
function outputText(bytes) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  if (!utf16) return bytes.includes(0) ? null : bytes.toString("utf8");
  const text = new TextDecoder(utf16).decode(bytes);
  return text.includes("\0") ? null : text;
}
export const isImagePath = (p) => IMAGE_EXT.has(ext(p));

/** A reference of `file` resolved to a path from the source root, as the web does (web/src/lib/md-preview.ts `resolveReference`). */
export function resolveRef(file, href) {
  const h = String(href ?? "").trim();
  if (!h || h.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//")) return null;
  const cut = h.search(/[?#]/);
  let raw = cut >= 0 ? h.slice(0, cut) : h;
  try { raw = decodeURI(raw); } catch { return null; }
  const i = file.lastIndexOf("/");
  const out = raw.startsWith("/") ? [] : (i > 0 ? file.slice(0, i) : "").split("/").filter(Boolean);
  for (const s of raw.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") { if (!out.length) return null; out.pop(); continue; }
    out.push(s);
  }
  return out.length ? out.join("/") : null;
}

/** The images the page draws next to the shared file (paths from the source root): those of a Markdown document (markdown-images.js). An
 *  HTML file is drawn in a frame without an address, its relative images never load (web/src/components/viewer/HtmlView.tsx), and every
 *  other text stands as text — nothing next to them is given out. */
export function shownImages(source, text) {
  const paths = new Set();
  if (text === null || !MARKDOWN_EXT.has(ext(source.path))) return paths;
  for (const href of drawnImages(text)) { const p = resolveRef(source.path, href); if (p && isImagePath(p)) paths.add(p); }
  return paths;
}

/** Whether `requested` may be served for the link: the file itself, or an image drawn next to it (`images`, from `shownImages`). */
export const fileAllowed = (source, images, requested) => requested === source.path || (relPath(requested) && images.has(requested));

export const newToken = () => crypto.randomBytes(24).toString("base64url");
export const newId = () => crypto.randomBytes(9).toString("base64url");

/** Expiry from the choice: a time, null for never — or undefined for an unknown choice. */
export function expiryFrom(choice, now) {
  if (!Object.hasOwn(EXPIRY, choice)) return undefined;
  return EXPIRY[choice] === null ? null : now + EXPIRY[choice];
}

/** A link row as the signed-in side sees it. */
export const linkView = (row) => ({
  id: row.id, url: `/s/${row.token}`, source: JSON.parse(row.source), name: row.name, createdAt: row.created_at, expiresAt: row.expires_at,
  protected: !!row.pass_hash,
});

/** What the right password earns: `use` is "page" (the cookie) or "file" (the key in the page's addresses) — one does not pass for the other. */
export function grant(row, use, until) {
  const mac = crypto.createHmac("sha256", row.pass_hash).update(`${use}\n${row.token}\n${until}`).digest("base64url");
  return `${until}.${mac}`;
}
/** Until when a presented grant opens the link — 0 when it does not. */
export function grantedUntil(row, use, value, now) {
  const until = Number(/^(\d{1,16})\./.exec(String(value ?? ""))?.[1] ?? 0);
  if (until <= now) return 0;
  const want = Buffer.from(grant(row, use, until)), got = Buffer.from(String(value));
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? until : 0;
}

/** Why a password for a link is refused — null when it is fine, or none is wanted (null, missing). */
const passwordProblem = (p) => (p == null || (typeof p === "string" && p.length >= PASSWORD_MIN) ? null : `Password: at least ${PASSWORD_MIN} characters`);

/** Requests per address and minute — a public page cannot be made to hammer a container. Pages, news, passwords, and whatever does not
 *  open a link; the files of an open one: `fileBrake`. */
export function brake({ perMinute = 120, maxEntries = 10_000, clock = Date.now } = {}) {
  const seen = new Map();
  return (address) => {
    const now = clock();
    const list = (seen.get(address) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= perMinute) { seen.set(address, list); return false; }
    list.push(now);
    seen.delete(address); seen.set(address, list);
    while (seen.size > maxEntries) seen.delete(seen.keys().next().value);
    return true;
  };
}
/** The pictures and media of a page that was opened: a document may have hundreds, and a whole office may stand behind one address. Fewer
 *  addresses are remembered, each with more. */
export const fileBrake = ({ clock = Date.now } = {}) => brake({ perMinute: 1_500, maxEntries: 1_000, clock });

const PUBLIC_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};
// The share page runs in an opaque origin (CSP `sandbox`, PAGE_CSP): a stranger's document never runs next to the visitor's session
// cookie. Its data answers therefore allow any origin — without credentials, they carry nothing of the visitor's.
const CORS = { "access-control-allow-origin": "*" };
const FILE_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'";
// The share page: its script and styles are inline (one file), data from this origin only (it asks for news of its own link), HTML files
// in a sandboxed frame.
export const PAGE_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src 'self' data: blob: https:; "
  + "font-src 'self' data:; connect-src 'self'; frame-src about: data:; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// The same page as a password form: nothing of the stranger's file is in it, so it runs on this origin — its request then counts as the
// app's own (a foreign page's guesses are refused), and the browser's password manager offers its help only on a real origin.
export const LOCK_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; "
  + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const json = (res, code, body, more = {}) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", ...PUBLIC_HEADERS, ...CORS, ...more });
  res.end(JSON.stringify(body));
};

/** `inline` (or `attachment`) with the name: an ASCII fallback and the exact name as RFC 5987 — a raw "Bericht – Q4.md" or "报告.md" in a header
 *  makes Node throw (ERR_INVALID_CHAR) in a response callback, which would end the gateway. */
export function disposition(name, how = "inline") {
  const n = String(name || "file");
  const ascii = n.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${how}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(n)}`;
}

/** The question for a part, as the backend gets it. `If-Range` goes along: the backend answers with the whole file when it is another state
 *  than the visitor's first part. One it would not understand (a date, a weak tag) means the whole file as well — never a part of
 *  a state nobody compared. */
function partAsked({ range, "if-range": only }) {
  if (typeof range !== "string" || !/^bytes=\d*-\d*$/.test(range)) return {};
  if (only === undefined) return { range };
  return /^"[\x21\x23-\x7e]{1,200}"$/.test(only) ? { range, "if-range": only } : {};
}

/** Streams `path` from the backend, whole or the part asked for (media players need 206). A file over FILE_LIMIT is refused, a part of it
 *  too. */
function pipeFromBackend(port, path, req, res, { filename, how } = {}) {
  return new Promise((resolve) => {
    if (res.destroyed) return resolve(); // the visitor left while the container was started or the text read
    const up = http.get({ host: "127.0.0.1", port, path, agent: false, headers: partAsked(req.headers) }, (ur) => {
      const status = ur.statusCode || 502;
      const length = Number(ur.headers["content-length"] || 0);
      const parts = {};
      for (const h of ["accept-ranges", "etag", "content-range"]) if (/^[\x20-\x7e]{1,300}$/.test(ur.headers[h] ?? "") && !(status === 200 && h === "content-range")) parts[h] = ur.headers[h];
      if (status === 416) { ur.resume(); json(res, 416, { error: "no such part" }, parts); return resolve(); }
      if (status !== 200 && status !== 206) { ur.resume(); json(res, status === 404 ? 404 : 502, { error: status === 404 ? "not found" : "unavailable" }); return resolve(); }
      const type = String(ur.headers["content-type"] || "application/octet-stream");
      const limit = /^(?:audio|video)\//.test(type) ? Infinity : FILE_LIMIT;
      const whole = status === 200 ? length : Number(/\/(\d+)$/.exec(parts["content-range"] ?? "")?.[1] ?? Infinity);
      if (whole > limit) { ur.destroy(); json(res, 413, { error: "too large" }); return resolve(); }
      try {
        res.writeHead(status, {
          ...PUBLIC_HEADERS, ...CORS, "content-type": type, "content-security-policy": FILE_CSP,
          "content-disposition": disposition(filename, how),
          ...parts,
          ...(length ? { "content-length": length } : {}),
        });
      } catch {
        ur.destroy(); res.destroy(); return resolve();
      }
      let size = 0;
      ur.on("data", (c) => { size += c.length; if (size > limit) { ur.destroy(); res.destroy(); } });
      ur.pipe(res);
      ur.on("end", resolve); ur.on("close", resolve); ur.on("error", () => { res.destroy(); resolve(); });
    });
    res.on("close", () => up.destroy());
    up.setTimeout(30_000, () => up.destroy(new Error("deadline")));
    up.on("error", () => { if (!res.headersSent) json(res, 502, { error: "unavailable" }); else res.destroy(); resolve(); });
  });
}

/** The head of a backend answer (the body is not read): its status, 0 when the backend does not answer, and the state of the file — its
 *  ETag (runtime/http.js supplyFile), the length where an older backend sends none. */
function headOf(port, path) {
  return new Promise((resolve) => {
    const up = http.get({ host: "127.0.0.1", port, path, agent: false }, (ur) => {
      resolve({ status: ur.statusCode || 0, etag: ur.headers.etag ?? null, length: ur.headers["content-length"] ?? "" });
      ur.destroy();
    });
    up.setTimeout(15_000, () => up.destroy(new Error("deadline")));
    up.on("error", () => resolve({ status: 0 }));
  });
}
const digest = (s) => crypto.createHash("sha256").update(s).digest("base64url").slice(0, 22);

/**
 * Binds the routes. deps: { store: { create, list, get, byToken, remove }, isActive(userId), backend(userId) → { port }, fetchJson(port, path, opts),
 * fetchRaw(port, path, opts) → { status, body } | { error }, sharePage() → Buffer|null, isAwake(userId) → whether the owner's container
 * runs, fromElsewhere(req) → whether another page asks, readBody(req), secure (the cookie only over https), clock?, brake?, fileBrake?, images? }
 */
export function publicLinks(deps) {
  const clock = deps.clock ?? Date.now;
  const allow = deps.brake ?? brake();
  const allowFile = deps.fileBrake ?? fileBrake();
  const imagesOf = deps.images ?? shownImages;
  // Guesses at a password: the rules of the sign-in's brake (outerShell.js) with its own counts — per address, and per link over all
  // addresses except those that already opened it. One check at a time: the count is exact however many attempts arrive at once, and
  // the sign-in keeps its own places in the thread pool.
  const guesses = loginBrake();
  // The link's count belongs to its password: the salt is new with every one that is set, so the count starts anew — and a check that is
  // still running at that moment books to the old one.
  const countOf = (row) => `${row.id} ${row.pass_salt}`;
  const checks = checkSlots(1);
  // The images next to the shared file, per link: a document with many of them asks once per image (`fileAllowed`). Asked anew after a
  // few seconds, worked out anew only for a new state of the text. The text itself is not kept.
  const recent = new Map();

  /** The live row of a token — or null (unknown, expired, owner locked or deleted). */
  function live(token) {
    if (!TOKEN.test(token)) return null;
    const row = deps.store.byToken(token);
    if (!row) return null;
    if (row.expires_at != null && row.expires_at <= clock()) return null;
    if (!deps.isActive(row.user_id)) return null;
    const source = checkSource(JSON.parse(row.source));
    return source ? { row, source } : null;
  }

  /** The port of the owner's backend — null when their container cannot be reached; why is in the gateway's log, never in the answer. */
  const portOf = (row) => deps.backend(row.user_id).then((b) => b.port, () => null);

  /** The current text of the shared file (null for a file that is not text), read from the owner's container. The backend decides over an
   *  artifact's content; an output comes raw, and the same rule is applied here (`outputText`). */
  async function currentText(port, source) {
    if (!maybeText(source.path)) return { text: null, truncated: false };
    const routes = backendRoutes(source, source.path);
    if (routes.text) {
      const r = await deps.fetchJson(port, routes.text, { deadlineMs: 15_000, capBytes: TEXT_LIMIT * 6 + 64 * 1024 });
      if (r.error) return { error: r.status === 404 ? 404 : 502 };
      if (r.json?.encoding !== "utf8") return { text: null, truncated: false };
      return { text: String(r.json.content ?? ""), truncated: !!r.json.truncated };
    }
    const r = await deps.fetchRaw(port, routes.raw, { deadlineMs: 15_000, capBytes: TEXT_LIMIT });
    if (r.error === "too-big") return { text: null, truncated: true, tooBig: true };
    if (r.error || r.status !== 200) return { error: r.status === 404 ? 404 : 502 };
    return { text: outputText(r.body), truncated: false };
  }

  /** Whether the link is what it was before a wait (a container may take a while to start): neither ended nor given another password. */
  const still = (row) => { const now = live(row.token); return !!now && (now.row.pass_hash ?? null) === (row.pass_hash ?? null); };
  /** Why a link shows nothing: it is protected, or there is none. */
  const refusal = (token) => (live(token) ? { code: 401, body: { error: "password" } } : { code: 404, body: { error: "gone" } });

  /** What the page and `/gw/public/<token>` answer: the shared file's current text and name, or why there is none. `have`: the version
   *  an open page shows — then only what is new, and a sleeping container (nothing changes a file in it) is not woken to be asked. */
  async function pageData({ row, source }, have = null) {
    const same = { code: 200, body: { unchanged: true } };
    if (have !== null && !(await deps.isAwake(row.user_id).catch(() => true))) return same;
    const port = await portOf(row);
    if (!port) return { code: 502, body: { error: "unavailable" } };
    // The version BEFORE the text: a write between the two is found by the next question, never missed.
    const head = await headOf(port, backendRoutes(source, source.path).raw);
    if (head.status !== 200) return head.status === 404 ? { code: 404, body: { error: "gone" } } : { code: 502, body: { error: "unavailable" } };
    if (head.etag && digest(head.etag) === have) return same;
    const t = await currentText(port, source);
    if (t.error) return { code: t.error, body: { error: t.error === 404 ? "gone" : "unavailable" } };
    const version = digest(head.etag ?? t.text ?? head.length);
    if (version === have) return same;
    if (!still(row)) return refusal(row.token);
    remember(row, source, t.text);
    return { code: 200, body: { name: sourceName(source), path: source.path, text: t.text, truncated: t.truncated, tooBig: !!t.tooBig, expiresAt: row.expires_at, version } };
  }
  function remember(row, source, text) {
    const known = recent.get(row.token), state = digest(`${row.source}\n${text}`);
    const images = known?.state === state ? known.images : imagesOf(source, text);
    recent.delete(row.token);
    recent.set(row.token, { at: clock(), state, images });
    if (recent.size > 1_000) recent.delete(recent.keys().next().value);
    return images;
  }

  /** POST …/unlock: the password of a protected link against its cookie. */
  async function unlock(req, res, token, address) {
    if (deps.fromElsewhere(req)) return json(res, 403, { error: "request from another origin" });
    const body = await deps.readBody(req).catch(() => null);
    const found = live(token);
    if (!found) return json(res, 404, { error: "gone" });
    const { row } = found;
    if (!row.pass_hash) return json(res, 200, { ok: true }); // no longer protected
    if (typeof body?.password !== "string" || !body.password) return json(res, 400, { error: "password: text" });
    const until = guesses.lockedUntil(address, countOf(row), clock());
    if (until) return tooMany(res, Math.ceil((until - clock()) / 1000));
    if (!checks.proofs()) return tooMany(res, 1);
    let right = false;
    try { right = await passwordMatches(body.password, row.pass_hash, row.pass_salt); } finally { checks.gib(); }
    if (!right) { guesses.failure(address, countOf(row), clock()); return json(res, 401, { error: "wrong password" }); }
    guesses.success(address, countOf(row), clock());
    const now = clock();
    const end = Math.min(now + UNLOCK_MS, row.expires_at ?? Infinity);
    // Signed with the hash that was checked: changed or revoked meanwhile, the cookie opens nothing.
    res.setHeader("set-cookie", [`${COOKIE}=${grant(row, "page", end)}`, `Path=/s/${token}`, "HttpOnly", "SameSite=Lax",
      `Max-Age=${Math.floor((end - now) / 1000)}`, ...(deps.secure ? ["Secure"] : [])].join("; "));
    return json(res, 200, { ok: true });
  }
  function tooMany(res, seconds) {
    res.setHeader("retry-after", String(seconds));
    json(res, 429, { error: "too many attempts", retryAfter: seconds });
  }

  /** The public side. Returns true when it answered. */
  async function handlePublic(req, res, p, m, address) {
    const page = /^\/s\/([A-Za-z0-9_-]+)\/?$/.exec(p);
    const data = /^\/gw\/public\/([A-Za-z0-9_-]+)(\/file)?$/.exec(p);
    const door = /^\/gw\/public\/([A-Za-z0-9_-]+)\/unlock$/.exec(p);
    if (!page && !data && !door) return false;
    if (door && m === "POST") {
      if (!allow(addressKey(address))) tooMany(res, 60);
      else await unlock(req, res, door[1], address);
      return true;
    }
    if (door || m !== "GET" && m !== "HEAD") { json(res, 405, { error: "method not allowed" }); return true; }
    const url = new URL(req.url, "http://x");
    const found = live((page ?? data)[1]);
    const locked = !!found?.row.pass_hash;
    const shown = found && data && (!locked || grantedUntil(found.row, "file", url.searchParams.get("k"), clock()));
    const file = shown && data[2];
    if (!(file ? allowFile : allow)(addressKey(address))) { json(res, 429, { error: "too many requests" }); return true; }
    if (page) {
      // The file's data goes INTO the page (`<!--cbase-share-->`): the first view needs no further request; the page asks only for the
      // images its document shows and, while it is open, for news.
      const html = deps.sharePage();
      if (!html) { json(res, 404, { error: "not found" }); return true; }
      const until = locked ? grantedUntil(found.row, "page", parseCookies(req.headers.cookie)[COOKIE], clock()) : 0;
      const open = found && (!locked || until);
      const { code, body } = open ? await pageData(found) : refusal(page[1]);
      if (until && code !== 401) body.key = grant(found.row, "file", until);
      const embedded = `<script type="application/json" id="cbase-share">${JSON.stringify(body).replace(/</g, "\\u003c")}</script>`;
      const out = Buffer.from(html.toString("utf8").replace("<!--cbase-share-->", () => embedded));
      res.writeHead(code, { ...PUBLIC_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": code === 401 ? LOCK_CSP : PAGE_CSP, "content-length": out.length });
      res.end(m === "HEAD" ? undefined : out);
      return true;
    }
    if (!found) { json(res, 404, { error: "gone" }); return true; }
    const { row, source } = found;
    if (!shown) { json(res, 401, { error: "password" }); return true; }
    if (!data[2]) {
      const { code, body } = await pageData(found, url.searchParams.get("have"));
      json(res, code, body);
      return true;
    }
    const port = await portOf(row);
    if (!port) { json(res, 502, { error: "unavailable" }); return true; }
    const requested = url.searchParams.get("path") ?? "";
    let images = null;
    if (requested !== source.path) {
      const hit = recent.get(row.token);
      if (!isImagePath(requested) || !MARKDOWN_EXT.has(ext(source.path))) { json(res, 404, { error: "not found" }); return true; }
      if (hit && clock() - hit.at <= 5_000) images = hit.images;
      else {
        const t = await currentText(port, source);
        if (t.error) { json(res, t.error, { error: "unavailable" }); return true; }
        images = remember(row, source, t.text);
      }
    }
    if (!still(row)) { const r = refusal(row.token); json(res, r.code, r.body); return true; }
    if (!fileAllowed(source, images, requested)) { json(res, 404, { error: "not found" }); return true; }
    await pipeFromBackend(port, backendRoutes(source, requested).raw, req, res, {
      filename: requested.split("/").pop(), how: url.searchParams.get("download") === "1" ? "attachment" : "inline",
    });
    return true;
  }

  /** The signed-in side under /gw/links. Returns true when it answered. */
  async function handleOwn(req, res, p, m, userId, readBody) {
    if (p !== "/gw/links" && !p.startsWith("/gw/links/")) return false;
    const now = clock();
    if (p === "/gw/links" && m === "GET") {
      const url = new URL(req.url, "http://x");
      let only = null;
      if (url.searchParams.has("source")) {
        try { only = checkSource(JSON.parse(url.searchParams.get("source"))); } catch { only = null; }
        if (!only) { json(res, 400, { error: "invalid source" }); return true; }
      }
      const links = deps.store.list(userId)
        .filter((r) => r.expires_at == null || r.expires_at > now)
        .filter((r) => !only || sameSource(JSON.parse(r.source), only))
        .map(linkView);
      json(res, 200, { links });
      return true;
    }
    if (p === "/gw/links" && m === "POST") {
      const b = await readBody(req);
      const source = checkSource(b?.source);
      if (!source) { json(res, 400, { error: "invalid source" }); return true; }
      const expiresAt = expiryFrom(b?.expires, now);
      if (expiresAt === undefined) { json(res, 400, { error: "expires: 1d, 7d, 30d or never" }); return true; }
      const wrong = passwordProblem(b.password);
      if (wrong) { json(res, 400, { error: wrong }); return true; }
      // The file must exist and belong to the user: read it through the user's own container before the link exists.
      const { port } = await deps.backend(userId);
      const routes = backendRoutes(source, source.path);
      // The answer's status decides — a refusal or a 404 body is not "present" (a size cap would hide its status).
      const { status } = await headOf(port, routes.text ? routes.text.replace(`maxBytes=${TEXT_LIMIT}`, "maxBytes=1") : routes.raw);
      if (status !== 200) { json(res, 404, { error: "file not found" }); return true; }
      const pw = b.password == null ? null : await newPassword(b.password);
      const row = { id: newId(), token: newToken(), user_id: userId, source: JSON.stringify(source), name: sourceName(source), created_at: now, expires_at: expiresAt, pass_hash: pw?.hash ?? null, pass_salt: pw?.salt ?? null };
      deps.store.create(row);
      json(res, 200, { link: linkView(row) });
      return true;
    }
    const lock = /^\/gw\/links\/([A-Za-z0-9_-]{1,32})\/password$/.exec(p);
    if (lock && m === "PUT") {
      const b = await readBody(req);
      const wrong = b?.password === undefined ? "password: text or null" : passwordProblem(b.password);
      if (wrong) { json(res, 400, { error: wrong }); return true; }
      const pw = b.password === null ? null : await newPassword(b.password);
      const row = deps.store.setPassword(userId, lock[1], pw) ? deps.store.list(userId).find((r) => r.id === lock[1]) : null;
      json(res, row ? 200 : 404, row ? { link: linkView(row) } : { error: "unknown link" });
      return true;
    }
    const one = /^\/gw\/links\/([A-Za-z0-9_-]{1,32})$/.exec(p);
    if (one && m === "DELETE") {
      const removed = deps.store.remove(userId, one[1]);
      json(res, removed ? 200 : 404, removed ? { ok: true } : { error: "unknown link" });
      return true;
    }
    json(res, 404, { error: "unknown link endpoint" });
    return true;
  }

  return { handlePublic, handleOwn, live, sweep: () => guesses.sweep(clock()) };
}
