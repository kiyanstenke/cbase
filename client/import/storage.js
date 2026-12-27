// The Local Storage of a profile, read from a copy. Chromium keeps it in one of two ways, and which one a profile has is looked at first: asked the wrong way,
// the answer would be "empty", which is not true and nobody would notice.
//
//   `Local Storage/leveldb`   the older one, a format only Chromium reads. So the Chromium of this app does: a window nobody sees, on a session whose folder is the
//                             copy, and every request it makes is answered here with an empty page. Nothing goes to the network.
//   `LocalStorage`            the newer one, a database. Its words are taken as far as their form is known.
//
// Where both lie side by side the one written last counts. IndexedDB and Session Storage are not read.
import fs from "node:fs/promises";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { copyAtOnce, hasColumns, inFolder, withDatabase } from "./database.js";
import { faultOf, ImportFault } from "./browsers.js";
import { CAPS } from "./profile.js";

const sizeOf = (items) => items.reduce((n, [k, v]) => n + Buffer.byteLength(k) + Buffer.byteLength(v), 0);
const stamp = async (file) => { try { return (await fs.stat(file)).mtimeMs; } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
const newest = async (folder) => { let last = await stamp(folder); if (last !== null) for (const f of await fs.readdir(folder)) last = Math.max(last, await stamp(path.join(folder, f)) ?? 0); return last; };

// ── The database ──
const STORAGE_KNOWN = 1;
/** One byte that says how the letters are kept, then the letters. `null` = some other form. */
function lettersOf(raw) {
  const b = Buffer.from(raw ?? []);
  if (b[0] === 1) return b.toString("latin1", 1);
  return b[0] === 0 && b.length % 2 === 1 ? b.toString("utf16le", 1) : null;
}
/** A long value is packed, and unpacked it has the same form. `null` = not readable; more than may go anyway is not unpacked to its end. */
function valueOf(packed, raw) {
  if (packed === 0) return lettersOf(raw);
  if (packed !== 1) return null;
  try { return lettersOf(zstdDecompressSync(raw, { maxOutputLength: 2 * CAPS.storage + 1 })); } catch (e) { if (e.code === "ERR_BUFFER_TOO_LARGE") throw new ImportFault("LARGE"); return null; }
}
const fromDatabase = (file, work, origins) => withDatabase(file, work, (db) => {
  const version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value);
  if (version !== STORAGE_KNOWN || !hasColumns(db, "maps", ["row_id", "storage_key"]) || !hasColumns(db, "map_entries", ["map_id", "value_compression_type", "key", "value"])) throw new ImportFault("UNREADABLE");
  const rows = db.prepare("SELECT e.value_compression_type AS packed, e.key, e.value FROM map_entries e JOIN maps m ON m.row_id = e.map_id WHERE CAST(m.storage_key AS BLOB) = ?"); // kept as bytes: a comparison with a text finds nothing
  return origins.map((origin) => {
    try {
      const items = rows.all(Buffer.from(`${origin}/`)).map((r) => [lettersOf(r.key), valueOf(r.packed, r.value)]);
      return items.some((x) => x.includes(null)) ? { origin, why: "unreadable" } : { origin, items };
    } catch (e) { if (e.code !== "LARGE") throw e; return { origin, why: "large" }; }
  });
});

// ── The folder ──
const BLANK = "<!doctype html><title>.</title>";
/** Runs in the empty page: everything it has, or nothing when that is more than may go. Asked by number, with the functions of the prototype: an entry may be called "key" or "length", which
 *  `Object.entries` leaves out without a word and which `localStorage.key` could stand for. */
const ALL = (most) => `(() => {
  const { key, getItem } = Storage.prototype, count = Object.getOwnPropertyDescriptor(Storage.prototype, "length").get.call(localStorage), all = Array.from({ length: count }, (_, i) => { const k = key.call(localStorage, i); return [k, getItem.call(localStorage, k)]; });
  return all.reduce((n, [k, v]) => n + k.length + v.length, 0) > ${most} ? null : all;
})()`;
/** `BrowserWindow` and `session` of Electron. → `read(folder, origins)` over a copy that holds `Local Storage/leveldb`. */
export function levelDbReader({ BrowserWindow, session }) {
  return async (folder, origins) => {
    const ses = session.fromPath(folder, { cache: false });
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    for (const scheme of ["https", "http"]) ses.protocol.handle(scheme, () => new Response(BLANK, { headers: { "content-type": "text/html", "content-security-policy": "default-src 'none'" } }));
    const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false } });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    try {
      const out = [];
      for (const origin of origins) {
        await w.loadURL(`${origin}/`);
        const items = await w.webContents.executeJavaScript(ALL(CAPS.storage));
        out.push(items === null ? { origin, why: "large" } : { origin, items });
      }
      return out;
    } finally { w.destroy(); }
  };
}
async function fromFolder(folder, work, origins, readLevelDb) {
  return inFolder(work, async (copy) => {
    const to = path.join(copy, "Local Storage", "leveldb");
    await fs.mkdir(to, { recursive: true, mode: 0o700 });
    // Its files come and go while the browser runs. Which ones there are has to be the same before and after, too.
    for (let i = 0; i < 5; i++) {
      const names = async () => (await fs.readdir(folder)).filter((f) => f !== "LOCK" && !f.startsWith("LOG")).sort();
      const before = await names();
      await copyAtOnce(before.map((f) => [path.join(folder, f), path.join(to, f)]));
      if (JSON.stringify(await names()) === JSON.stringify(before)) return readLevelDb(copy, origins);
      await fs.rm(to, { recursive: true, force: true });
      await fs.mkdir(to, { mode: 0o700 });
    }
    throw new ImportFault("BUSY");
  });
}

/** `[{ origin, items: [[key, value]] }]`, or with `why` ("large" · "unreadable") instead of `items`; an origin that has nothing is left out. */
export async function localStorageOf({ profile, work, origins, readLevelDb }) {
  if (!origins.length) return [];
  try {
    const database = path.join(profile, "LocalStorage"), folder = path.join(profile, "Local Storage", "leveldb"), [d, f] = [await stamp(database), await newest(folder)];
    if (d === null && f === null) return [];
    const read = d !== null && (f === null || d >= f) ? await fromDatabase(database, work, origins) : await fromFolder(folder, work, origins, readLevelDb);
    return read.filter((r) => r.why || r.items.length).map((r) => (r.items && sizeOf(r.items) > CAPS.storage ? { origin: r.origin, why: "large" } : r));
  } catch (e) { throw faultOf(e); }
}
