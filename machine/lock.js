// One service per folder. A second one (started by hand beside the autostart, or by an update that does not wait) would take the
// processes of the first for leftovers of a crash and end them. So the folder is locked before anything in it is read, and whoever finds
// it locked touches nothing.
//
// The lock is that of an SQLite file, the one Node brings on every system: it falls with its process, however that ends, so a crash never
// locks the next start out — a file with a process number could.
//
// `holder` beside it says who has it: "<number of the process> <what it is>". It counts only while the folder is taken, because whoever takes it writes it first.
// The stop needs it: a service that hangs has the folder and answers nobody (stop.js).
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

export class Taken extends Error {
  constructor(dir) { super(`another service is running on ${dir}`); this.name = "Taken"; }
}

/** `what`: "service", "stop" or "command". → release(); throws Taken */
export function lockFolder(dir, what = "command") {
  const file = path.join(dir, "lock");
  fs.closeSync(fs.openSync(file, "a", 0o600));
  const db = new DatabaseSync(file);
  try { db.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE"); } catch (e) {
    db.close();
    throw /locked|busy/i.test(e.message) ? new Taken(dir) : e;
  }
  let held = true;
  // The one of somebody who crashed goes first: its number may be anybody's by now. Without room on the disk nobody knows who has the folder, and the stop says so.
  try { fs.rmSync(path.join(dir, "holder"), { force: true }); fs.writeFileSync(path.join(dir, "holder"), `${process.pid} ${what}`, { mode: 0o600 }); } catch { /* as said */ }
  return () => { if (held) { fs.rmSync(path.join(dir, "holder"), { force: true }); db.close(); } held = false; };
}

/** Who has the folder right now → { pid, what }, or null: nobody, or it could not be written. */
export function holderOf(dir) {
  try { const m = /^(\d+) (\w+)$/.exec(fs.readFileSync(path.join(dir, "holder"), "utf8")); return m && { pid: Number(m[1]), what: m[2] }; } catch { return null; }
}
