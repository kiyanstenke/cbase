// A database a released version has written, opened by today's store (fixtures/backend-0.15.1.sql): it gets every table and column a new one
// has, nothing in it is lost, and what a child owes its parent since then is not taken for a task it took by itself.
//
// Sabotages, each seen red:
//   store/chat-family.js: `owed_by_take` only in CREATE TABLE, without its ALTER TABLE                 => (1), (2)
//   store/chat-family.js: the column comes with DEFAULT 1                                              => (2)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";

const RELEASED = fs.readFileSync(new URL("./fixtures/backend-0.15.1.sql", import.meta.url), "utf8");
function withFolder(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-update-"));
  try { return run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const released = (run) => withFolder((dir) => {
  const old = new DatabaseSync(path.join(dir, "automater.db"));
  try { old.exec(RELEASED); } finally { old.close(); }
  store.initStore(dir);
  return run(dir);
});
/** `table.column` of everything in the open database. */
const columns = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().flatMap((t) => db.prepare(`PRAGMA table_info("${t.name}")`).all().map((c) => `${t.name}.${c.name}`));

test("(1) after the update nothing is missing that a new database has", () => {
  const fresh = withFolder((dir) => { store.initStore(dir); return columns(); });
  released(() => {
    const now = new Set(columns());
    assert.deepEqual(fresh.filter((c) => !now.has(c)), []);
  });
});

test("(2) what a child owed before the update it still owes; what it takes and gives back since then it does not", () => released((dir) => {
  const owes = (id) => store.familyOf(id).owes;
  assert.deepEqual([store.getChat("a").parentChatId, store.familyOf("a").role, store.familyOf("b").wakeMode, owes("a"), owes("b")], ["root", "Owns the backend", "all", true, false]);
  for (const id of ["a", "b"]) store.setOwes(id, { byTake: true });
  store.initStore(dir); // the next start finds the column there
  assert.deepEqual([owes("a"), owes("b")], [true, true]);
  for (const id of ["a", "b"]) store.clearTakenOwes(id);
  assert.deepEqual([owes("a"), owes("b")], [true, false]);
  const task = store.addBoardEntry({ rootId: "root", title: "T", text: "", status: "open" }, { version: store.nextBoardVersion("root"), by: "a", name: "", at: 1 });
  assert.equal(store.boardEntry(task.id).title, "T", "it has a board now");
}));
