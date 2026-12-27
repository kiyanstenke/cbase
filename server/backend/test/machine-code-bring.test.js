// The work of a copy into the folder here: all of it or nothing, whatever stands in the way, and what a person had staged or open stays as it was.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `bring` without the lock of the index → "another git …"; without `undo` → "what fails in the middle …"; the folders above a new file not
//                             looked at → "a file where a folder …"; `read-tree` of the new commit alone → "what is staged here …", "a folder that is laid out …";
//                             `links` not named → "another commit of a repository inside …"
//   machines/copies.js        `chatsAtWork` empty → "while an agent works in the folder …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { PROJECT, commit, git, newRepo, read, stateOf, withProject, write } from "./machine-code-bench.mjs";

const bringer = (b, copy) => async (as, status = 200) => { const r = await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as }); assert.equal(r.status, status, JSON.stringify(r.body)); return status === 200 ? r.body.repos[0] : r.body; };
const whole = (dir) => JSON.stringify([stateOf(dir), git(dir, "rev-parse", "-q", "HEAD"), git(dir, "diff", "--cached")]);
const nothingLeft = (dir) => assert.deepEqual([fs.readdirSync(path.join(dir, ".git", "cbase-transfer")), fs.existsSync(path.join(dir, ".git", "index.lock"))], [[], false]);

test("another git holds the index: nothing is written, and its lock stays", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const bring = bringer(b, copy);
  commit(dir, "new.txt", "n\n");
  await b.fetchNow();
  const lock = path.join(b.project, ".git", "index.lock");
  const before = whole(b.project);
  fs.writeFileSync(lock, "");
  for (const as of ["commit", "open"]) { const r = await bring(as); assert.deepEqual([r.state, r.reason, r.text.length > 0], ["blocked", "locked", true]); }
  assert.equal(fs.existsSync(lock), true);
  fs.rmSync(lock);
  assert.equal(whole(b.project), before);
  assert.equal((await bring("commit")).state, "done");
  assert.equal(git(b.project, "status", "--porcelain"), "");
  nothingLeft(b.project);
}));

test("what fails in the middle is undone, byte for byte", { skip: process.getuid?.() === 0 && "root writes everywhere" }, () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n", "gone.txt": "g\n", "run.sh": "#!/bin/sh\n", "z/keep.txt": "k\n" });
  const bring = bringer(b, copy);
  write(b.project, "a.txt", "1\nopen here\n");
  write(b.project, "staged.txt", "s\n");
  git(b.project, "add", "staged.txt");
  fs.chmodSync(path.join(b.project, "run.sh"), 0o755);
  fs.rmSync(path.join(dir, "gone.txt"));
  for (const [name, text] of [["a.txt", "0\n1\n"], ["fresh/deep/x.txt", "x\n"], ["run.sh", "#!/bin/sh\ntrue\n"], ["z/new.txt", "n\n"]]) write(dir, name, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "all");
  await b.fetchNow();
  // Where `git apply --check` does not look: a folder nobody may write into.
  fs.chmodSync(path.join(b.project, "z"), 0o555);
  try {
    const before = whole(b.project);
    // A conflict-free change: the open line below, the new one above.
    for (const as of ["open", "commit"]) assert.equal((await bring(as, 409)).code, "CODE_FAILED");
    assert.equal(whole(b.project), before);
    assert.deepEqual([fs.existsSync(path.join(b.project, "fresh")), fs.statSync(path.join(b.project, "run.sh")).mode & 0o777], [false, 0o755]);
    nothingLeft(b.project);
  } finally { fs.chmodSync(path.join(b.project, "z"), 0o755); }
  assert.equal((await bring("commit")).state, "done");
  assert.deepEqual([read(b.project, "a.txt"), read(b.project, "fresh/deep/x.txt"), git(b.project, "status", "--porcelain")], ["0\n1\nopen here\n", "x\n", "M a.txt\n M run.sh\nA  staged.txt"]);
}));

test("a file where a folder has to be is in the way, unless it goes with this very change", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n", "turn": "a file\n", "back/x.txt": "x\n" });
  const bring = bringer(b, copy);
  fs.appendFileSync(path.join(b.project, ".git/info/exclude"), "/data\n");
  write(b.project, "data", "mine\n");
  write(dir, "a.txt", "2\n");
  write(dir, "data/x.txt", "x\n");
  fs.rmSync(path.join(dir, "turn"));
  write(dir, "turn/into.txt", "a folder\n");
  fs.rmSync(path.join(dir, "back"), { recursive: true });
  write(dir, "back", "a file\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "m");
  await b.fetchNow();
  const before = whole(b.project);
  for (const as of ["commit", "open"]) { const r = await bring(as); assert.deepEqual([r.state, r.reason, r.paths], ["blocked", "exists", ["data"]]); }
  assert.equal(whole(b.project), before);
  fs.rmSync(path.join(b.project, "data"));
  assert.equal((await bring("commit")).state, "done");
  assert.deepEqual([read(b.project, "turn/into.txt"), read(b.project, "back"), git(b.project, "status", "--porcelain")], ["a folder\n", "a file\n", ""]);
}));

test("what is staged here stays staged; a staged change of the same file is named, not overwritten", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n2\n3\n4\n5\n", "b.txt": "b\n" });
  const bring = bringer(b, copy);
  commit(dir, "new.txt", "n\n");
  await b.fetchNow();
  write(b.project, "b.txt", "STAGED ONLY\n");
  git(b.project, "add", "b.txt");
  write(b.project, "b.txt", "later\n");
  assert.equal((await bring("commit")).state, "done");
  assert.deepEqual([git(b.project, "status", "--porcelain"), git(b.project, "show", ":b.txt"), read(b.project, "b.txt")], ["MM b.txt", "STAGED ONLY", "later\n"]);

  commit(dir, "a.txt", "one\n2\n3\n4\n5\n");
  await b.fetchNow();
  write(b.project, "a.txt", "1\n2\n3\n4\nfive\n");
  git(b.project, "add", "a.txt");
  const before = whole(b.project);
  const r = await bring("commit");
  assert.deepEqual([r.state, r.reason, r.paths], ["blocked", "staged", ["a.txt"]]);
  assert.equal(whole(b.project), before);
  assert.equal((await bring("open")).state, "done");
  assert.deepEqual([read(b.project, "a.txt"), git(b.project, "show", ":a.txt")], ["one\n2\n3\n4\nfive\n", "1\n2\n3\n4\nfive"]);
}));

test("a folder that is laid out only in part stays so", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "in/a.txt": "1\n", "away/b.txt": "b\n" });
  commit(dir, "in/new.txt", "n\n");
  await b.fetchNow();
  git(b.project, "sparse-checkout", "set", "in");
  assert.equal(fs.existsSync(path.join(b.project, "away")), false);
  assert.equal((await bringer(b, copy)("commit")).state, "done");
  assert.deepEqual([git(b.project, "status", "--porcelain"), read(b.project, "in/new.txt"), fs.existsSync(path.join(b.project, "away"))], ["", "n\n", false]);
}));

test("another commit of a repository inside this one is named when only open changes are brought in", () => withProject(async (b) => {
  const lib = path.join(b.root, "lib");
  newRepo(lib, { "l.txt": "1\n" });
  newRepo(b.project, { "a.txt": "1\n" });
  git(b.project, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "sub");
  git(b.project, "commit", "-qm", "sub");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  const oid = commit(path.join(dir, "sub"), "l.txt", "2\n");
  git(dir, "add", "sub");
  git(dir, "commit", "-qm", "bump");
  await b.fetchNow();
  const r = await bringer(b, copy)("open");
  assert.deepEqual([r.state, r.reason, r.links], ["blocked", "submodule", [{ path: "sub", commit: oid }]]);
  assert.equal(read(b.project, "sub/l.txt"), "2\n");
  write(dir, "a.txt", "2\n");
  await b.fetchNow();
  const both = await bringer(b, copy)("open");
  assert.equal(both.state, "done");
  assert.deepEqual(both.paths, ["a.txt"]);
}));

test("while an agent works in the folder nothing is brought into it", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" });
  store.updateChat(other.id, { title: "Next door", projectId: PROJECT });
  commit(dir, "n.txt", "n\n");
  await b.fetchNow();
  running.add(other.id);
  try {
    const no = await bringer(b, copy)("commit", 409);
    assert.equal(no.code, "FOLDER_BUSY");
    assert.match(no.error, /Next door/);
    // One that works elsewhere is none of this folder's business.
    store.updateChat(other.id, { instance: `machine-${copy.id}` });
    assert.equal((await bringer(b, copy)("commit")).state, "done");
  } finally { running.delete(other.id); }
}));
