// What a child chat gets of the code of a parent that works in a copy on a machine, whether both hear the truth about it, 
// (machines/child-place.js, machines/copies.js codeInto, machines/home.js `given`): repositories that came or went, submodules, what
// does not arrive. The rest of it: machine-child-unfinished.test.js, machine-child-further.test.js.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/child-place.js   `differs` without the notes → "… what is not in its folder …"; the refused not named → "more than cbase carries …"
//   machines/home.js          `left` only of what changed → "a submodule …"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CODE_LIMITS } from "../electron/server/machines/code-way.js";
import * as store from "../electron/server/store.js";
import { PROVIDERS, withParent } from "./machine-child-bench.mjs";
import { commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const start = async (b, body) => (await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Sort the notes", wake: "never", ...body })).body;

for (const provider of PROVIDERS) test(`${provider}: parent and child hear what is not in its folder: a repository made there, one that is gone here, one that was removed there`, () => withParent(provider, async (b) => {
  for (const n of ["api", "old", "web"]) newRepo(path.join(b.project, n), { "a.txt": `${n}\n` });
  await b.go();
  const { dir } = await b.ready();
  commit(path.join(dir, "api"), "a.txt", "api 2\n");
  newRepo(path.join(dir, "lib"), { "x.txt": "x\n" });
  fs.rmSync(path.join(dir, "web"), { recursive: true });
  fs.rmSync(path.join(b.project, "old"), { recursive: true });
  const said = await b.wants({ machine: "server" }, b), told = await b.told();
  const all = [/no such repository: lib;/, /no longer in the project on the server: old;/];
  for (const text of [said.text, told]) for (const x of all) assert.match(text, x);
  assert.match(said.text, /no longer in your folder, but in it as it was fetched last: web\./);
  assert.match(told, /no longer in the folder of that chat, but in it as it was fetched last: web\./);
  const own = store.chatWorktree(b.children()[0].id).dir;
  assert.deepEqual([fs.readdirSync(own).sort(), read(own, "api/a.txt"), read(own, "web/a.txt")], [["api", "web"], "api 2\n", "web\n"]);
  await b.rest();
}));

test("a submodule is named, for the folder of the child has none; its parent's commit in it is not lost", () => withProject(async (b) => {
  const lib = path.join(b.root, "lib");
  newRepo(lib, { "x.txt": "1\n" });
  newRepo(b.project, { "a.txt": "1\n" });
  for (const n of ["lib", "same"]) git(b.project, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, n);
  git(b.project, "commit", "-qm", "with lib");
  await b.go();
  const { dir } = await b.ready();
  const inner = commit(path.join(dir, "lib"), "x.txt", "2\n");
  write(dir, "open.txt", "open\n");
  const r = await start(b, { machine: "server" });
  assert.ok(/not in it: lib \(it has no folder of its own here\), same \(/.test(r.hint), JSON.stringify(r));
  const own = store.chatWorktree(r.chat.id);
  assert.deepEqual([fs.readdirSync(path.join(own.dir, "lib")), read(own.dir, "open.txt"), git(path.join(b.project, "lib"), "cat-file", "-t", inner)], [[], "open\n", "commit"]);
  await b.server.reached(1);
  assert.match(b.server.orders()[0].text, /not in it: lib/);
  b.server.open(1);
  await b.over();
}, { both: true }));

test("more than cbase carries is an error and leaves nothing; a branch that is refused is named, and the child begins", () => withProject(async (b) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  const { pack } = CODE_LIMITS, trees = git(b.project, "worktree", "list");
  CODE_LIMITS.pack = 1;
  try {
    const { code, chat } = await start(b, { machine: "server" });
    assert.deepEqual([code, chat, store.childChatIds(b.here.id), git(b.project, "worktree", "list")], ["CODE_TOO_LARGE", undefined, [], trees]);
  } finally { CODE_LIMITS.pack = pack; }
  // What git refuses to take: an entry `.git` in a tree.
  const mk = (line) => execFileSync("git", ["-C", dir, "mktree"], { input: `${line}\n`, encoding: "utf8" }).trim();
  const inner = mk(`100644 blob ${git(dir, "rev-parse", "HEAD:a.txt")}\tconfig`);
  git(dir, "update-ref", "refs/heads/bad", git(dir, "commit-tree", mk(`040000 tree ${inner}\t.git`), "-p", "HEAD", "-m", "bad"));
  const r = await start(b, { machine: "server" });
  assert.ok(/this stayed on the machine: bad \(/.test(r.hint), JSON.stringify(r));
  assert.equal(read(store.chatWorktree(r.chat.id).dir, "open.txt"), "open\n");
  await b.server.reached(1);
  b.server.open(1);
  await b.over();
}, { both: true }));
