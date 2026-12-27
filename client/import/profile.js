// What stands in the profile of a Chromium: which profiles there are, its cookies and its passwords. Pure over an open database and a key; who opens them
// is reader.js.
//
// Before anybody has chosen something only names are read (`cookieHosts`, `loginRows`): no key is needed for that, and no value is touched.
//
// A value is `v10` + AES-128-CBC under the key of the keychain. In front of a cookie's value stands, since version 24 of the database, the SHA-256 of its host:
// it says that the value belongs to this row and that the key was the right one, so it is compared and never just cut off. Whatever does not come out exactly as
// it has to is "not readable". Nothing is guessed.
import crypto from "node:crypto";
import { ImportFault } from "./browsers.js";
import { hasColumns, versionOf } from "./database.js";
import { bareHost, GATEWAY_COOKIE, goesTo, isAccountSite, refusedOrigin, websiteOf } from "./website.js";
import { isLoopback, siteOf } from "../vault/entry.js";
import { LIMITS } from "../vault/sheet.js";

/** What one website may bring along (the backend refuses more). */
export const CAPS = Object.freeze({ bytes: 2 * 1024 * 1024, cookies: 300, cookie: 4_096, origins: 20, storage: 1024 * 1024, websites: 200 });
/** A cookie that ends with the browser gets a week: the agents' browsers keep none without an end. */
export const SESSION_DAYS = 7;
const COOKIES_KNOWN = 24, LOGINS_KNOWN = 43, HASHED_FROM = 24;

/** The profiles of a browser from its `Local State`: `[{ id, label }]`, the one used last first. */
export function profilesOf(state) {
  let profile = null;
  try { ({ profile } = JSON.parse(state)); } catch { throw new ImportFault("UNREADABLE"); }
  const cache = profile?.info_cache;
  if (!cache || typeof cache !== "object" || Array.isArray(cache)) throw new ImportFault("UNREADABLE");
  // The id is the name of a folder and nothing more: no way out of the browser's own.
  const list = Object.entries(cache).filter(([id]) => /^[^/\\\0]{1,100}$/.test(id) && !/^\.+$/.test(id)).map(([id, p]) => ({ id, label: String(p?.name || id).slice(0, 100), at: Number(p?.active_time) || 0 }));
  return list.sort((a, b) => b.at - a.at).map(({ id, label }) => ({ id, label }));
}

// ── Values ──
const IV = Buffer.alloc(16, " ");
const words = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** The bytes of a stored value, `null` = not readable. `hostKey`: the row it has to belong to, where the database says so. */
export function openValue(key, stored, hostKey = null) {
  const raw = Buffer.from(stored ?? []);
  if (raw.length < 19 || raw.length % 16 !== 3 || raw.toString("latin1", 0, 3) !== "v10") return null;
  let plain;
  try { const d = crypto.createDecipheriv("aes-128-cbc", key, IV); plain = Buffer.concat([d.update(raw.subarray(3)), d.final()]); } catch { return null; }
  if (hostKey === null) return plain;
  const hash = crypto.createHash("sha256").update(hostKey).digest();
  return plain.length >= 32 && crypto.timingSafeEqual(plain.subarray(0, 32), hash) ? plain.subarray(32) : null;
}
/** With another key a value comes out as noise now and then: letters nobody can write are no value. */
const textOf = (bytes, never = /\p{Cc}/u) => { try { const s = bytes === null ? null : words.decode(bytes); return s === null || never.test(s) ? null : s; } catch { return null; } };
const NOT_IN_A_NOTE = /[^\P{Cc}\t\r\n]/u, NOT_IN_A_COOKIE = /[^\P{Cc}\t]/u;

// ── Cookies ──
const COOKIE_COLUMNS = ["host_key", "top_frame_site_key", "name", "value", "encrypted_value", "path", "expires_utc", "is_secure", "is_httponly", "last_access_utc", "has_expires", "is_persistent", "priority", "samesite", "source_scheme", "source_port"];
const SAME_SITE = new Map([[-1, undefined], [0, "None"], [1, "Lax"], [2, "Strict"]]);
const PRIORITY = ["Low", "Medium", "High"], SCHEME = ["Unset", "NonSecure", "Secure"];
const topHost = (top) => { try { return top ? new URL(top).hostname : null; } catch { return null; } };
/** Whether a cookie may leave this Mac at all: never one of a provider's account, of the person's own server, or one that came over http from elsewhere. */
function mayGo(r, serverHost) {
  const host = bareHost(r.host_key), top = topHost(r.top_frame_site_key);
  if (r.name === GATEWAY_COOKIE || isAccountSite(host) || (top !== null && isAccountSite(top)) || goesTo(r.host_key, serverHost)) return false;
  return r.source_scheme === 2 || (r.source_scheme === 0 && r.is_secure === 1) || isLoopback(host);
}
const checked = (db) => { const version = versionOf(db, COOKIES_KNOWN); if (!hasColumns(db, "cookies", COOKIE_COLUMNS)) throw new ImportFault("UNREADABLE"); return version; };
/** The websites that have cookies, by name alone. A frame of another website counts for the page around it: by itself it is no place where somebody is signed in. */
export function cookieWebsites(db, serverHost) {
  checked(db);
  const sites = new Set();
  for (const r of db.prepare("SELECT DISTINCT host_key, top_frame_site_key, name, source_scheme, is_secure FROM cookies").all()) {
    if (!mayGo(r, serverHost)) continue;
    const top = topHost(r.top_frame_site_key), site = websiteOf(top ?? bareHost(r.host_key));
    if (site !== null && (!r.top_frame_site_key || top !== null)) sites.add(site);
  }
  return [...sites].sort();
}
/** The cookies of these websites in the form `Storage.getCookies` gives them and server/logins/stock.js keeps: `domain` with a dot in front for a whole domain. A cookie belongs to a website when its
 *  host lies there or the page around it. → site → `{ cookies, origins, left }`; `left` counts what stays behind: `unreadable`, `expired`, `large`, `many`. */
export function cookiesOf(db, key, sites, serverHost, now) {
  const version = checked(db), out = new Map(sites.map((s) => [s, { cookies: [], origins: new Set(), left: { unreadable: 0, expired: 0, large: 0, many: 0 } }]));
  const ancestor = hasColumns(db, "cookies", ["has_cross_site_ancestor"]);
  const rows = db.prepare(`SELECT host_key, top_frame_site_key, name, value, encrypted_value, path, CAST(expires_utc AS REAL) / 1000000 - 11644473600 AS expires, is_secure, is_httponly, has_expires, is_persistent, priority, samesite,
    source_scheme, source_port, ${ancestor ? "has_cross_site_ancestor" : "0"} AS ancestor FROM cookies ORDER BY last_access_utc DESC`);
  for (const r of rows.iterate()) {
    if (!mayGo(r, serverHost)) continue;
    const host = bareHost(r.host_key), top = topHost(r.top_frame_site_key), at = new Set([websiteOf(host), top === null ? null : websiteOf(top)].filter((s) => out.has(s)));
    if (!at.size) continue;
    const lasts = r.is_persistent === 1 && r.has_expires === 1;
    const add = (what) => { for (const s of at) out.get(s).left[what]++; };
    if (lasts && r.expires <= now / 1000) { add("expired"); continue; }
    // Before version 24 an empty value was kept as nothing at all. A value that stands there in the open is none of this browser's on a Mac.
    const stored = Buffer.from(r.encrypted_value ?? []);
    const value = r.value !== "" ? null : !stored.length && version < HASHED_FROM ? "" : textOf(openValue(key, stored, version >= HASHED_FROM ? r.host_key : null), NOT_IN_A_COOKIE);
    if (value === null || !SAME_SITE.has(r.samesite) || !PRIORITY[r.priority] || !SCHEME[r.source_scheme] || (r.top_frame_site_key && top === null)) { add("unreadable"); continue; }
    if (Buffer.byteLength(r.name) + Buffer.byteLength(value) > CAPS.cookie) { add("large"); continue; }
    const cookie = {
      name: r.name, value, domain: r.host_key, path: r.path, expires: lasts ? r.expires : now / 1000 + SESSION_DAYS * 86_400, httpOnly: r.is_httponly === 1, secure: r.is_secure === 1,
      ...(SAME_SITE.get(r.samesite) ? { sameSite: SAME_SITE.get(r.samesite) } : {}), priority: PRIORITY[r.priority], sourceScheme: SCHEME[r.source_scheme], sourcePort: r.source_port,
      ...(r.top_frame_site_key ? { partitionKey: { topLevelSite: r.top_frame_site_key, hasCrossSiteAncestor: r.ancestor === 1 } } : {}),
    };
    for (const s of at) {
      const o = out.get(s);
      if (o.cookies.length >= CAPS.cookies) { o.left.many++; continue; } // the ones used last are in
      o.cookies.push(cookie);
      if (websiteOf(host) !== s || top !== null) continue; // Local Storage of a frame lies elsewhere
      const plain = r.source_scheme === 1 && isLoopback(host), port = r.source_port > 0 && r.source_port !== (plain ? 80 : 443) ? `:${r.source_port}` : "";
      o.origins.add(`${plain ? "http" : "https"}://${host}${port}`);
    }
  }
  return out;
}

// ── Passwords ──
const LOGIN_COLUMNS = ["id", "origin_url", "signon_realm", "username_value", "password_value", "blacklisted_by_user", "scheme", "federation_url"];
const checkedLogins = (db) => { versionOf(db, LOGINS_KNOWN); if (!hasColumns(db, "logins", LOGIN_COLUMNS)) throw new ImportFault("UNREADABLE"); };
/** The logins that hold a password: `{ id, site, username, changed, why }`. `changed`: when its password was saved last, in ms, null = the browser does not say. `why` one cannot be taken: "app" ·
 *  "no-website" · "username" · "http" · "account" (of a provider) · "server" (the person's own). "Never save here" and a sign-in through another website (federation) are no logins. */
export function loginRows(db, server) {
  checkedLogins(db);
  const dated = hasColumns(db, "logins", ["date_password_modified"]) ? "CASE WHEN date_password_modified > 0 THEN CAST(date_password_modified AS REAL) / 1000 - 11644473600000 END" : "NULL";
  return db.prepare(`SELECT id, origin_url, signon_realm, username_value, federation_url, ${dated} AS changed FROM logins WHERE blacklisted_by_user = 0 AND LENGTH(password_value) > 0 ORDER BY id`).all().flatMap((r) => {
    const username = r.username_value ?? "", row = { id: r.id, site: null, username, changed: r.changed, why: null };
    if (r.federation_url) return [];
    if (/^android:/i.test(r.signon_realm) || /^android:/i.test(r.origin_url)) return [{ ...row, why: "app" }];
    const site = siteOf(r.origin_url);
    if (site === null) return [{ ...row, why: "no-website" }];
    if (username.length > LIMITS.username || /\p{Cc}/u.test(username) || !username.isWellFormed()) return [{ ...row, site, username: "", why: "username" }];
    return [{ ...row, site, why: refusedOrigin(site, server, false) }];
  });
}
/** id → `{ password, note, noteLost }` of these logins; `password` null = not readable. A person can have written a note to a login; it is a value like the password. */
export function passwordsOf(db, key, ids) {
  const out = new Map(), one = db.prepare("SELECT password_value FROM logins WHERE id = ?"), notes = hasColumns(db, "password_notes", ["parent_id", "key", "value"]) ? db.prepare("SELECT value FROM password_notes WHERE parent_id = ? AND key = ''") : null;
  for (const id of ids) {
    const stored = one.get(id)?.password_value, note = notes?.get(id)?.value;
    const text = note?.length ? textOf(openValue(key, note), NOT_IN_A_NOTE) : "";
    out.set(id, { password: stored?.length ? textOf(openValue(key, stored)) : null, note: text ?? "", noteLost: text === null });
  }
  return out;
}
