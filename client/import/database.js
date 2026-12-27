// A database of another browser, read from a copy: the browser may be running, and nothing of it is ever written.
//
// The copy lies in a folder of its own that only this user can enter, with the files beside it that belong to it (`-journal`, `-wal`), and is opened for
// writing: only then does SQLite put a database right that was left in the middle of a change. After that it is read only. The folder goes in any case, also
// when something throws; what a crash leaves behind goes at the next start of the app (`sweep`).
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { faultOf, ImportFault } from "./browsers.js";

const BESIDE = ["", "-journal", "-wal"]; // "-shm" is made anew from the "-wal"
const TRIES = 5;

export async function sweep(work) { await fs.rm(work, { recursive: true, force: true }); }

/** Runs `use(folder)` with an empty folder below `work` that is gone afterwards. */
export async function inFolder(work, use) {
  await fs.mkdir(work, { recursive: true, mode: 0o700 });
  await fs.chmod(work, 0o700);
  const folder = await fs.mkdtemp(path.join(work, "read-"));
  try { return await use(folder); } finally { await fs.rm(folder, { recursive: true, force: true }); }
}

const printOf = async (file) => { try { const s = await fs.stat(file); return `${s.ino} ${s.size} ${s.mtimeMs}`; } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
/** Copies `files` (`[from, to]`) as they stood at one moment: when one of them changed meanwhile, all are copied once more. */
export async function copyAtOnce(files, tries = TRIES) {
  const prints = () => Promise.all(files.map(([from]) => printOf(from)));
  for (let i = 0; i < tries; i++) {
    const before = await prints();
    let whole = true;
    for (const [n, [from, to]] of files.entries()) {
      await fs.rm(to, { force: true });
      if (before[n] === null) continue;
      try { await fs.copyFile(from, to, constants.COPYFILE_FICLONE); await fs.chmod(to, 0o600); } catch (e) { if (e.code !== "ENOENT") throw e; whole = false; }
    }
    if (whole && JSON.stringify(await prints()) === JSON.stringify(before)) return before;
  }
  throw new ImportFault("BUSY");
}

/** `use(db)` runs without waiting for anything: with the last line of it the database is closed and the copy gone. */
export async function withDatabase(file, work, use) {
  try {
    return await inFolder(work, async (folder) => {
      const copy = path.join(folder, "copy.db");
      const [there] = await copyAtOnce(BESIDE.map((end) => [file + end, copy + end]));
      if (there === null) throw new ImportFault("NO_DATA");
      const db = new DatabaseSync(copy);
      try {
        db.prepare("SELECT COUNT(*) FROM sqlite_schema").get(); // this is where a change that was broken off is taken back
        db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;");
        if (Object.values(db.prepare("PRAGMA quick_check(1)").get())[0] !== "ok") throw new ImportFault("UNREADABLE");
        return use(db);
      } finally { db.close(); }
    });
  } catch (e) { throw faultOf(e); }
}

/** The version a database names, when it can be read by who knows version `known`: a later one that has changed the meaning of something is not guessed at. */
export function versionOf(db, known) {
  const of = (key) => Number(db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value);
  const version = of("version"), oldest = of("last_compatible_version");
  if (!Number.isInteger(version) || version < 1 || !(oldest <= known)) throw new ImportFault("UNREADABLE");
  return version;
}
/** Whether a table has all of these columns. */
export const hasColumns = (db, table, columns) => { const there = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); return columns.every((c) => there.includes(c)); };
