// Profiles of a Chromium for the tests of the import, made here: the tables as Chromium 151 writes them, the values locked with a key of the test's own
// (Chromium does the same with the password "placeholder" and its key of the keychain). No profile, no keychain and no browser of this Mac is touched.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { browserReader } from "../import/reader.js";

export const keyOf = (password) => crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
export const KEY = keyOf("placeholder");
export const NOW = Date.UTC(2026, 11, 26), DAY = 86_400_000;
/** Microseconds since 1601, as SQLite text: too large for a number of JavaScript. */
const chromeTime = (ms) => BigInt(Math.round(ms)) * 1000n + 11_644_473_600_000_000n;
export function locked(value, { host = null, key = KEY, prefix = "v10" } = {}) {
  const c = crypto.createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  return Buffer.concat([Buffer.from(prefix), c.update(host === null ? "" : crypto.createHash("sha256").update(host).digest()), c.update(value), c.final()]);
}

const COOKIES = `CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
CREATE TABLE cookies(creation_utc INTEGER NOT NULL,host_key TEXT NOT NULL,top_frame_site_key TEXT NOT NULL,name TEXT NOT NULL,value TEXT NOT NULL,encrypted_value BLOB NOT NULL,path TEXT NOT NULL,expires_utc INTEGER NOT NULL,is_secure INTEGER NOT NULL,is_httponly INTEGER NOT NULL,last_access_utc INTEGER NOT NULL,has_expires INTEGER NOT NULL,is_persistent INTEGER NOT NULL,priority INTEGER NOT NULL,samesite INTEGER NOT NULL,source_scheme INTEGER NOT NULL,source_port INTEGER NOT NULL,last_update_utc INTEGER NOT NULL,source_type INTEGER NOT NULL,has_cross_site_ancestor INTEGER NOT NULL);`;
const LOGINS = `CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
CREATE TABLE logins (origin_url VARCHAR NOT NULL, action_url VARCHAR, username_element VARCHAR, username_value VARCHAR, password_element VARCHAR, password_value BLOB, submit_element VARCHAR, signon_realm VARCHAR NOT NULL, date_created INTEGER NOT NULL, blacklisted_by_user INTEGER NOT NULL, scheme INTEGER NOT NULL, federation_url VARCHAR, date_password_modified INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY AUTOINCREMENT);
CREATE TABLE password_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER NOT NULL REFERENCES logins, key VARCHAR NOT NULL, value BLOB, date_created INTEGER NOT NULL, confidential INTEGER);`;
const meta = (db, version, compatible = version) => { const put = db.prepare("INSERT INTO meta VALUES (?, ?)"); put.run("version", String(version)); put.run("last_compatible_version", String(compatible)); };

/** `host` with a dot in front for a whole domain. `raw`: the stored bytes, instead of `value` under the key. */
export function addCookie(db, { host = "www.example.com", top = "", name = "sid", value = "placeholder", raw, plain = "", path: at = "/", expires = NOW + 30 * DAY, secure = 1, httpOnly = 0, used = NOW, priority = 1, sameSite = -1, scheme = 2, port = 443, ancestor = 1, version = 24 }) {
  const stored = raw ?? locked(value, { host: version >= 24 ? host : null });
  db.prepare("INSERT INTO cookies VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)")
    .run(host, top, name, plain, stored, at, expires === null ? 0n : chromeTime(expires), secure, httpOnly, chromeTime(used), expires === null ? 0 : 1, expires === null ? 0 : 1, priority, sameSite, scheme, port, ancestor);
}
export function cookieDb(file, cookies, { version = 24, compatible = version } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(COOKIES);
  meta(db, version, compatible);
  for (const c of cookies) addCookie(db, { version, ...c });
  db.close();
}
export function loginDb(file, logins, { version = 43, compatible = 40 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(LOGINS);
  meta(db, version, compatible);
  for (const { url = "https://shop.example.com/login", realm = url, username = "ada", password = "placeholder-1", raw, never = 0, scheme = 0, federation = "", changed = null, note } of logins) {
    const { lastInsertRowid } = db.prepare("INSERT INTO logins (origin_url, username_value, password_value, signon_realm, date_created, blacklisted_by_user, scheme, federation_url, date_password_modified) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)")
      .run(url, username, raw ?? (password === "" ? Buffer.alloc(0) : locked(password)), realm, never, scheme, federation, changed === null ? 0n : chromeTime(changed));
    if (note !== undefined) db.prepare("INSERT INTO password_notes (parent_id, key, value, date_created) VALUES (?, '', ?, 0)").run(lastInsertRowid, Buffer.isBuffer(note) ? note : locked(note));
  }
  db.close();
}

/** A person's folder with one browser in it, and a reader over it. `asked`: every question for a key. */
export function mac(t, { browser = "Google/Chrome", profiles = { Default: { name: "Ada", active_time: 1 } }, server = "https://cbase.example.org", ...more } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-import-"));
  const home = path.join(root, "home"), folder = path.join(home, "Library", "Application Support", browser), work = path.join(root, "work"), asked = [], chosen = [];
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "Local State"), JSON.stringify({ profile: { info_cache: profiles } }));
  const m = {
    root, home, folder, work, asked, chosen, profile: path.join(folder, "Default"), key: KEY, answer: null, readLevelDb: async () => { throw new Error("nobody asked for a folder"); },
    write: (cookies, options) => cookieDb(path.join(m.profile, "Cookies"), cookies, options),
    logins: (logins, options, file = "Login Data") => loginDb(path.join(m.profile, file), logins, options),
    /** What lies in the folder for copies. */
    left: () => (fs.existsSync(work) ? fs.readdirSync(work) : []),
    cookies: (...sites) => m.reader.cookies({ browser: "chrome", profile: "Default", sites }),
  };
  m.reader = browserReader({
    home, work, server: new URL(server), now: () => NOW, readLevelDb: (...a) => m.readLevelDb(...a), chooseFolder: async (at) => { chosen.push(at); return m.choice ?? null; },
    helper: { async browserKey(q) { asked.push(q); return m.answer ? m.answer(q) : { key: m.key.toString("base64url") }; } }, ...more,
  });
  t.after(() => { spawnOpen(root); fs.rmSync(root, { recursive: true, force: true }); });
  return m;
}
/** What a test has shut is opened again, or nobody could delete it. */
function spawnOpen(at) {
  const s = fs.lstatSync(at);
  if (!s.isDirectory()) return;
  fs.chmodSync(at, 0o700);
  for (const f of fs.readdirSync(at)) spawnOpen(path.join(at, f));
}
