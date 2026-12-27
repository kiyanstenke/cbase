// The sign-ins of the agents' browsers, kept from one browser to the next: cookies per place, and what is still to be done to the Local Storage of a
// profile. A database of its own (`<dataDir>/logins/stock.db`, only this user reads it), because it holds SECRETS, readable ones: nothing of it goes into the main
// database, a log line, an error or an answer. The only one that opens it is this file; `store/login-lines.js` says whose a website is.
//
// A PLACE is `ws:<workspace id>` or `proj:<project id>` (`placeOf`). A project's place holds what the browsers of a project with a sign-in of its own have changed (apart.js).
//   cookies   one row per place and cookie, in the form `Storage.setCookies` takes. Cookies of a session are not kept, like in a browser that is closed.
//   gone      signed out: a cookie some browser had and has no more. 30 days, so that another browser does not bring it back.
//   cuts      a person removed or replaced a website, or signed in there anew: what a browser started before that still has of it is worth nothing
//   copies    of a project: the websites it has whole, as its browsers had them, although no login or import of its own is there. While one stands, nothing of that website comes from the workspace.
//             `by_hand`: somebody signed in there by hand in the project; `at`: last changed
//   chores    what is to be set or cleared in the Local Storage of every profile of a line, in this order; `profiles` says how far each one is, `swept` up to which one they were forgotten
//   places    whether a place was filled from the profiles of an older version
//   changed   when the cookies of a website last changed in a place, by a running number (`id`), and `profiles.seen` up to which one the Local Storage of a profile knows of them (-1: of nothing, a browser of a project runs there or has ended without a last reading): what is older than the cookies a
//             browser gets is cleared first (site-data.js outdated). `open`: the browser that changed them has not given its Local Storage back
//   imported  where a person's import has put Local Storage: found again when it is removed, also long after its chores and its cookies are gone
//
// Every change is ONE transaction: broken off, the state from before holds.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** How long a sign-out, a chore and a website that is no longer a project's own are remembered. */
export const KEEP_MS = 30 * 86_400_000;
/** Cookies of one place. Above it nothing new comes in; what is there is still replaced and deleted. A browser holds some 3,300. */
export const PLACE_MAX = 20_000;

let db = null;
export function openStock(dataDir) {
  closeStock();
  const folder = path.join(dataDir, "logins"), file = path.join(folder, "stock.db");
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.chmodSync(folder, 0o700);
  // Before SQLite makes it: the files beside it (`-wal`, `-shm`) take the rights of the database.
  fs.closeSync(fs.openSync(file, "a", 0o600));
  fs.chmodSync(file, 0o600);
  const opened = new DatabaseSync(file);
  // secure_delete: a cookie that was signed out does not stay in the free pages of the file.
  try { opened.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS cookies (place TEXT NOT NULL, key TEXT NOT NULL, host TEXT NOT NULL, top_site TEXT NOT NULL, data TEXT NOT NULL, expires REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place, key));
    CREATE TABLE IF NOT EXISTS gone (place TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place, key));
    CREATE TABLE IF NOT EXISTS cuts (place TEXT NOT NULL, site TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place, site));
    CREATE TABLE IF NOT EXISTS copies (place TEXT NOT NULL, site TEXT NOT NULL, by_hand INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place, site));
    CREATE TABLE IF NOT EXISTS chores (id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('set', 'clear')), origin TEXT NOT NULL, items TEXT, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS chores_line ON chores (line, id);
    CREATE TABLE IF NOT EXISTS profiles (profile TEXT PRIMARY KEY, line TEXT NOT NULL, chore INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS changed (id INTEGER PRIMARY KEY AUTOINCREMENT, place TEXT NOT NULL, site TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL, UNIQUE (place, site));
    CREATE TABLE IF NOT EXISTS places (place TEXT PRIMARY KEY, seeded_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS swept (line TEXT PRIMARY KEY, chore INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS imported (place TEXT NOT NULL, site TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY (place, site, origin));
  `); } catch (e) { opened.close(); throw e; }
  db = opened;
}
export function closeStock() { db?.close(); db = null; }
/** Whether it could be opened at the start. Without it a browser starts and ends as it is: nothing is known, and that is not "nothing is there". */
export const stockReady = () => db !== null;

function atOnce(fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { try { db.exec("ROLLBACK"); } catch { /* SQLite has already rolled back */ } throw e; }
}

/** The line of a profile nobody can say anything about (seed.js); no place has this name. */
export const NOBODY = "nobody";
export const placeOf = ({ kind, id }) => `${{ workspace: "ws", project: "proj" }[kind]}:${id}`;

// ── A cookie ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Every field of `Storage.setCookies` that a cookie of `Storage.getCookies` has; `size` and `session` are only told, never taken. */
const FIELDS = ["name", "value", "domain", "path", "expires", "httpOnly", "secure", "sameSite", "priority", "sourceScheme", "sourcePort", "partitionKey"];
/** A cookie as it is kept, and as `Storage.setCookies` takes it but for the way to say its host (rules.js). */
export const plainCookie = (c) => Object.fromEntries(FIELDS.filter((f) => c[f] !== undefined).map((f) => [f, c[f]]));
export const partitionOf = (c) => (typeof c.partitionKey === "string" ? { topLevelSite: c.partitionKey, hasCrossSiteAncestor: false } : c.partitionKey ?? null);
/** Which cookie it is, for a browser: two with the same key replace each other. The hash keeps names out of `gone`. `domain` with its leading dot, as the browser says
 *  it: for the host alone and for everything below it are two cookies. */
export function cookieKey(c) {
  const p = partitionOf(c);
  return crypto.createHash("sha256").update(JSON.stringify([c.domain, c.path, c.name, c.sourceScheme ?? "Unset", c.sourcePort ?? -1, p?.topLevelSite ?? null, !!p?.hasCrossSiteAncestor])).digest("base64url");
}
export const hostOf = (domain) => String(domain).replace(/^\./, "").toLowerCase();
const topOf = (c) => { const p = partitionOf(c); try { return p ? new URL(p.topLevelSite).hostname : ""; } catch { return ""; } };
/** A row belongs to a website (a registered name) when its host lies there, or the page around it: what a frame of another website keeps for this one. */
const UNDER = "(host = :site OR host LIKE :below ESCAPE '\\' OR top_site = :site OR top_site LIKE :below ESCAPE '\\')";
const under = (site) => ({ site, below: `%.${site.replace(/[\\%_]/g, "\\$&")}` });
/** The same question about a cookie that is not here yet. */
export const cookieIsUnder = (c, site) => [hostOf(c.domain), topOf(c)].some((h) => h === site || h.endsWith(`.${site}`));

// ── The cookies of a place ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Those that still count, the ones that changed last first: a browser holds fewer than a place may have. → `[{ key, at, cookie }]` */
export const cookiesOf = (place, now = Date.now()) => db.prepare("SELECT key, data, at FROM cookies WHERE place = ? AND expires > ? ORDER BY at DESC, key").all(place, now / 1000)
  .map((r) => ({ key: r.key, at: r.at, cookie: JSON.parse(r.data) }));

/** How many that are, without reading them. */
export const countOf = (place, now = Date.now()) => db.prepare("SELECT COUNT(*) AS n FROM cookies WHERE place = ? AND expires > ?").get(place, now / 1000).n;

/** The value a place has for this cookie now, null without one. */
export const valueAt = (place, key) => { const r = db.prepare("SELECT data FROM cookies WHERE place = ? AND key = ?").get(place, key); return r ? JSON.parse(r.data).value : null; };

function write(place, cookies, now) {
  let room = PLACE_MAX - db.prepare("SELECT COUNT(*) AS n FROM cookies WHERE place = ?").get(place).n, kept = 0, full = 0;
  const there = db.prepare("SELECT 1 FROM cookies WHERE place = ? AND key = ?"), back = db.prepare("DELETE FROM gone WHERE place = ? AND key = ?");
  const put = db.prepare("INSERT OR REPLACE INTO cookies (place, key, host, top_site, data, expires, at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const c of cookies) {
    if (!(c.expires > 0)) continue; // of a session
    const key = cookieKey(c);
    if (!there.get(place, key)) { if (room <= 0) { full++; continue; } room--; }
    put.run(place, key, hostOf(c.domain), topOf(c), JSON.stringify(plainCookie(c)), c.expires, now);
    back.run(place, key);
    kept++;
  }
  if (full) console.warn(`[logins] a place holds ${PLACE_MAX} cookies, ${full} new ones are not kept`);
  return kept;
}
/** What a browser has changed: `put` new or changed cookies, `gone` the keys of those that were signed out. → how many of `put` are kept. */
export const saveCookies = (place, { put = [], gone = [] }, now = Date.now()) => atOnce(() => { sayGone(place, gone, now); return write(place, put, now); });
/** key → when it was signed out. */
export const goneOf = (place) => new Map(db.prepare("SELECT key, at FROM gone WHERE place = ?").all(place).map((r) => [r.key, r.at]));
/** website → when a person last replaced or removed it. */
export const cutsOf = (place) => new Map(db.prepare("SELECT site, at FROM cuts WHERE place = ?").all(place).map((r) => [r.site, r.at]));

/** An import, or (`cookies` empty) its removal: everything of this website goes and these come, and no browser from before brings anything of it back. `chores`: what
 *  goes with it in the Local Storage, each for the line it names or that of the same place. → how many cookies are kept. */
export function replaceSite(place, site, cookies = [], chores = [], now = Date.now()) {
  const kept = atOnce(() => {
    db.prepare(`DELETE FROM cookies WHERE place = :place AND ${UNDER}`).run({ place, ...under(site) });
    db.prepare("INSERT OR REPLACE INTO cuts (place, site, at) VALUES (?, ?, ?)").run(place, site, now);
    db.prepare("DELETE FROM copies WHERE place = ? AND site = ?").run(place, site);
    addAll(place, chores, now);
    // Cookies and Local Storage come together here, in every line there are chores for.
    for (const line of new Set([place, ...chores.map((c) => c.line ?? place)])) forgetChange(line, site);
    db.prepare("DELETE FROM imported WHERE place = ? AND site = ?").run(place, site);
    const from = db.prepare("INSERT OR IGNORE INTO imported (place, site, origin) VALUES (?, ?, ?)");
    for (const c of chores) if (c.kind === "set") from.run(place, site, c.origin);
    return write(place, cookies.filter((c) => cookieIsUnder(c, site)), now);
  });
  emptyLog();
  return kept;
}
// ── What a project has of websites that are not its own ───────────────────────────────────────────────────────────────────────
/** website → `{ byHand }` */
export const copiesOf = (place) => new Map(db.prepare("SELECT site, by_hand FROM copies WHERE place = ?").all(place).map((r) => [r.site, { byHand: r.by_hand === 1 }]));
const sayGone = (place, keys, now) => {
  const drop = db.prepare("DELETE FROM cookies WHERE place = ? AND key = ?"), mark = db.prepare("INSERT OR REPLACE INTO gone (place, key, at) VALUES (?, ?, ?)");
  for (const key of keys) { drop.run(place, key); mark.run(place, key, now); }
};
const cut = (place, site, now) => db.prepare("INSERT OR REPLACE INTO cuts (place, site, at) VALUES (?, ?, ?)").run(place, site, now);
/** The website as ONE browser has it, `cookies`, replaces what the place had of it, `old` (keys): never one part from here and one from there. `copy`: `{ byHand }`, or null where it is the project's own.
 *  `anew`: somebody has just signed in there; what older browsers have of it is worth nothing from now on. */
export const putWhole = (place, site, { cookies, old, copy = null, anew = false }, now = Date.now()) => atOnce(() => {
  sayGone(place, old, now);
  if (anew) cut(place, site, now);
  if (copy) db.prepare("INSERT OR REPLACE INTO copies (place, site, by_hand, at) VALUES (?, ?, ?, ?)").run(place, site, copy.byHand ? 1 : 0, now); else db.prepare("DELETE FROM copies WHERE place = ? AND site = ?").run(place, site);
  return write(place, cookies, now);
});
/** The place has no copy of it any more. `old`: the keys of what goes; null: that stays, for the website is the project's own from now on. `anew`: as above. */
export const dropCopy = (place, site, old, { anew = false } = {}, now = Date.now()) => atOnce(() => {
  db.prepare("DELETE FROM copies WHERE place = ? AND site = ?").run(place, site);
  const drop = db.prepare("DELETE FROM cookies WHERE place = ? AND key = ?");
  for (const key of old ?? []) drop.run(place, key);
  if (anew) cut(place, site, now);
});
export const touchCopies = (place, sites, now = Date.now()) => { const touch = db.prepare("UPDATE copies SET at = ? WHERE place = ? AND site = ?"); for (const site of sites) touch.run(now, place, site); };

// ── What the Local Storage does not know of yet ──────────────────────────────────────────────────────────────────────────────
/** The cookies of these websites change in this place, or come from another one from now on. Before it is so: broken off in between, something is cleared that need not be. → website → its number */
export const noteChanged = (place, sites, now = Date.now()) => atOnce(() => new Map([...sites].map((site) => [site, Number(db.prepare("INSERT OR REPLACE INTO changed (place, site, at) VALUES (?, ?, ?)").run(place, site, now).lastInsertRowid)])));
/** The Local Storage of ONE browser is now what the stocks of this place have, all of it: `noted` (website → number) are the changes that are its own, and of the others it knows up to `seen`, when it began, but for the
 *  websites that were open already then (`unsure`). */
export const settleChanged = (place, { noted, seen, unsure }) => atOnce(() => {
  db.prepare("UPDATE changed SET open = 1 WHERE place = ? AND (id > ? OR site IN (SELECT value FROM json_each(?)))").run(place, seen, JSON.stringify(unsure));
  const settle = db.prepare("UPDATE changed SET open = 0 WHERE place = ? AND site = ? AND id = ?"); for (const [site, id] of noted) settle.run(place, site, id);
});
export const forgetChange = (place, site) => { db.prepare("DELETE FROM changed WHERE place = ? AND site = ?").run(place, site); };
/** `[{ site, id, open }]` after this number. */
export const changedAfter = (place, id) => db.prepare("SELECT site, id, open FROM changed WHERE place = ? AND id > ? ORDER BY id").all(place, id).map((r) => ({ site: r.site, id: r.id, open: r.open === 1 }));
export const lastChange = () => db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'changed'").get()?.seq ?? 0;
/** The websites whose Local Storage in the stocks of a place is older than its cookies: the browser that changed those has not given it back, or never does. */
export const openChanges = (place) => changedAfter(place, 0).filter((c) => c.open).map((c) => c.site);
export const seenOf = (profile) => db.prepare("SELECT seen FROM profiles WHERE profile = ?").get(profile)?.seen ?? 0;
export const setSeen = (profile, id) => { db.prepare("UPDATE profiles SET seen = ? WHERE profile = ?").run(id, profile); };

/** Where the last import of this website has put Local Storage. */
export const importedOrigins = (place, site) => db.prepare("SELECT origin FROM imported WHERE place = ? AND site = ? ORDER BY origin").all(place, site).map((r) => r.origin);
/** What a place has of a website goes, without a word to the browsers: it is no longer the project's own, and its time is over. */
export const dropSite = (place, site) => db.prepare(`DELETE FROM cookies WHERE place = :place AND ${UNDER}`).run({ place, ...under(site) }).changes;

// ── Local Storage ────────────────────────────────────────────────────────────────────────────────────────────────────────────
function addAll(place, chores, now) {
  const add = db.prepare("INSERT INTO chores (line, kind, origin, items, at) VALUES (?, ?, ?, ?, ?)"), over = db.prepare("DELETE FROM chores WHERE line = ? AND origin = ?");
  for (const { line = place, kind, origin, items = null } of chores) {
    // Whoever is behind clears it all the same; and a value a person has removed lies here no longer.
    if (kind === "clear") over.run(line, origin);
    add.run(line, kind, origin, kind === "set" ? JSON.stringify(items) : null, now);
  }
}
/** `line`: the place whose Local Storage a profile has. `chores`: `{ kind: "clear", origin }` or `{ kind: "set", origin, items: [[key, value]] }`, done in this order. */
export const addChores = (line, chores, now = Date.now()) => atOnce(() => addAll(line, chores, now));
/** The number of the last one: how far a profile is that just took over the whole state of a line. */
export const lastChore = (line) => db.prepare("SELECT MAX(id) AS id FROM chores WHERE line = ?").get(line).id ?? 0;
export const choresAfter = (line, id) => db.prepare("SELECT id, kind, origin, items FROM chores WHERE line = ? AND id > ? ORDER BY id").all(line, id).map((r) => ({ id: r.id, kind: r.kind, origin: r.origin, items: r.items === null ? null : JSON.parse(r.items) }));
/** `{ line, chore }`, null for a profile nobody has written down. */
export const profileOf = (profile) => { const r = db.prepare("SELECT line, chore FROM profiles WHERE profile = ?").get(profile); return r ? { line: r.line, chore: r.chore } : null; };
export const setProfile = (profile, line, chore) => { db.prepare("INSERT INTO profiles (profile, line, chore) VALUES (?, ?, ?) ON CONFLICT (profile) DO UPDATE SET line = excluded.line, chore = excluded.chore").run(profile, line, chore); };
/** `to` is a copy of `from`, or `from` under another name. Without a row for it nobody knows whose state it has, and it is worth nothing (site-data.js): also where one stood under that name before. */
export const copyProfileRow = (from, to) => { if (db) dropProfile(to); db?.prepare("INSERT OR REPLACE INTO profiles (profile, line, chore, seen) SELECT ?, line, chore, seen FROM profiles WHERE profile = ?").run(to, from); };
/** The last chore of a line that is not kept any more: who is further behind can never catch up. */
export const sweptUpTo = (line) => db.prepare("SELECT chore FROM swept WHERE line = ?").get(line)?.chore ?? 0;
/** Once per database: the profiles an older version left, `[[profile, line]]`. `profilesTaken()`: whether that was done. */
export const profilesTaken = () => db.prepare("PRAGMA user_version").get().user_version > 0;
export const takeProfiles = (rows) => atOnce(() => {
  const add = db.prepare("INSERT OR IGNORE INTO profiles (profile, line, chore) VALUES (?, ?, 0)");
  for (const [profile, line] of rows) add.run(profile, line);
  db.exec("PRAGMA user_version = 1");
});
/** Every profile written down, or those of one line. */
export const profilesHeld = (line = null) => db.prepare("SELECT profile FROM profiles WHERE ? IS NULL OR line = ?").all(line, line).map((r) => r.profile);
export const dropProfile = (profile) => { db.prepare("DELETE FROM profiles WHERE profile = ?").run(profile); };

// ── A place ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** When it was filled from the profiles of an older version, null = not yet. */
export const seededAt = (place) => db.prepare("SELECT seeded_at FROM places WHERE place = ?").get(place)?.seeded_at ?? null;
export const setSeeded = (place, now = Date.now()) => { db.prepare("INSERT OR IGNORE INTO places (place, seeded_at) VALUES (?, ?)").run(place, now); };
const PLACE_COLUMNS = Object.freeze({ cookies: "place", gone: "place", cuts: "place", copies: "place", changed: "place", places: "place", chores: "line", profiles: "line", swept: "line", imported: "place" });
/** Every place something is kept for. */
export const placesHeld = () => [...new Set(Object.entries(PLACE_COLUMNS).flatMap(([table, column]) => db.prepare(`SELECT DISTINCT ${column} AS place FROM ${table}`).all().map((r) => r.place)))].sort();
export function dropPlace(place) {
  atOnce(() => { for (const [table, column] of Object.entries(PLACE_COLUMNS)) db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(place); });
  emptyLog();
}
/** What was deleted is not in the file beside the database either. */
const emptyLog = () => { try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* it is written all the same */ } };

/** What is over. A chore stays beyond its time while one of `stocks` (the profiles a line begins with and goes on from) has not done it: from there it would come back into every other one. */
export const sweepStock = (now = Date.now(), stocks = []) => atOnce(() => {
  db.prepare("DELETE FROM cookies WHERE expires <= ?").run(now / 1000);
  db.prepare("DELETE FROM gone WHERE at <= ?").run(now - KEEP_MS);
  // A project was signed out there, or its time ran out: after that long the workspace's sign-in counts again.
  const left = db.prepare(`SELECT 1 FROM cookies WHERE place = :place AND ${UNDER} LIMIT 1`);
  for (const { place, site } of db.prepare("SELECT place, site FROM copies WHERE at <= ?").all(now - KEEP_MS)) if (!left.get({ place, ...under(site) })) {
    db.prepare("DELETE FROM copies WHERE place = ? AND site = ?").run(place, site);
    db.prepare("INSERT OR REPLACE INTO changed (place, site, at) VALUES (?, ?, ?)").run(place, site, now);
  }
  // Of a workspace: a website of which it has no cookie any more, so there is nothing its Local Storage could be too old for. Of a project: what every profile of it knows of.
  for (const { id, place, site } of db.prepare("SELECT id, place, site FROM changed WHERE at <= ?").all(now - KEEP_MS)) {
    const known = place.startsWith("ws:") ? !left.get({ place, ...under(site) }) : db.prepare("SELECT COUNT(*) AS n FROM profiles WHERE line = ? AND seen < ?").get(place, id).n === 0;
    if (known) db.prepare("DELETE FROM changed WHERE id = ?").run(id);
  }
  const done = new Map();
  for (const { line, chore } of stocks.map(profileOf).filter(Boolean)) done.set(line, Math.min(chore, done.get(line) ?? Infinity));
  for (const { line, id } of db.prepare("SELECT line, MAX(id) AS id FROM chores WHERE at <= ? GROUP BY line").all(now - KEEP_MS)) {
    const upTo = Math.min(id, done.get(line) ?? Infinity);
    if (db.prepare("DELETE FROM chores WHERE line = ? AND id <= ?").run(line, upTo).changes) db.prepare("INSERT OR REPLACE INTO swept (line, chore) VALUES (?, ?)").run(line, upTo);
  }
});
