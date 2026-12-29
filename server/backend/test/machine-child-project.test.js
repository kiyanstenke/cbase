// A child chat in another project (cbase_child_chat, `project`) and the connected machines: which machine it may work on says ITS project, and it gets the code of
// that project, never that of the chat that starts it.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   chats/child-chats.js      placeOfChild(parent, …) instead of `base` → "which machine is allowed …"
//   machines/child-place.js   `begins` with `from` for every parent and copies.js without the question for its project → "… gets nothing of its folder"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROVIDERS, knows, machineRow, real, withParent } from "./machine-child-bench.mjs";
import { newRepo, read, write } from "./machine-code-bench.mjs";

const BOOKS = "b00c5000";
function books(b) {
  const at = path.join(b.root, "workspace", "books");
  fs.mkdirSync(at, { recursive: true });
  newRepo(at, { "book.txt": "book\n" });
  store.addProject(b.ws.id, { id: BOOKS, name: "Books", path: at, createdAt: 2 });
  return at;
}
const start = async (b, body) => b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Sort the notes", wake: "never", ...body });

for (const p of PROVIDERS) test(`${p}: a chat that works on a machine starts one in another project, here and there; it gets nothing of its folder`, () => withParent(p, async (b) => {
  const at = books(b);
  const { dir } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  const here = await b.wants({ project: "Books" }, b);
  assert.ok(!here.isError && here.text.includes("Nothing of your folder"), here.text);
  const [first] = b.children();
  assert.deepEqual([first.projectId, first.instance, store.chatWorktree(first.id)], [BOOKS, null, null]);
  await b.rest();
  const there = await b.wants({ project: "Books", machine: "MacBook" }, b);
  assert.ok(!there.isError && there.text.includes("MacBook"), there.text);
  const child = await waitForTruthy(() => b.children().find((c) => c.id !== first.id && c.instance), "its copy stands"), copy = b.copyOf(child);
  const its = b.machine.local(copy.root);
  assert.deepEqual([copy.projectId, copy.kind, read(its, "book.txt"), fs.existsSync(path.join(its, "a.txt")), fs.existsSync(path.join(its, "open.txt"))], [BOOKS, "copy", "book\n", false, false]);
  assert.notEqual(real(its), real(dir));
  assert.ok(fs.existsSync(at));
  await b.rest();
}));

test("which machine is allowed says the project of the child, not that of the chat that starts it", () => withParent("claude", async (b) => {
  books(b);
  newRepo(b.project, { "a.txt": "1\n" });
  const { folder } = b.notes();
  const only = (ref) => knows(b, machineRow(b, MACHINE, "MacBook", { grants: [{ grant: "g", kind: "project", ref, name: "p", confirmed: true, approved: false }] }));
  await only(b.now().projectId);
  for (const body of [{ machine: "MacBook" }, { machine: "MacBook", folder }]) {
    const r = await start(b, { project: "Books", ...body });
    assert.deepEqual([r.status, r.body.code], [409, "MACHINE_NOT_ALLOWED"], JSON.stringify(r.body));
  }
  await only(BOOKS);
  assert.equal((await start(b, { machine: "MacBook" })).body.code, "MACHINE_NOT_ALLOWED");
  assert.deepEqual(b.children(), []);
  const r = await start(b, { project: "Books", machine: "MacBook" }); // allowed there, not here: the person is asked (machine-team.test.js), and without a turn nobody can be
  assert.deepEqual([r.body.code, b.children()], ["MACHINE_REFUSED", []], JSON.stringify(r.body));
  await only(b.now().projectId);
  assert.equal((await start(b, { machine: "MacBook" })).status, 201);
  await b.rest();
}));
