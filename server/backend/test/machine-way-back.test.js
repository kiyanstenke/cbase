// A running chat moves to a machine and back: with its session, its commits and its open changes. Back here it goes on in a working folder of its own, and
// the project folder stays as it was until somebody brings the work in.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/copies.js        the chat bound before its copy is ready → "… there and back …" (the turn that asks still runs, and has moved)
//   machines/place.js         without `by`, or no wake at the end → "… there and back …"; `failed` without a wake → "what cannot be done …"
//   machines/home.js          `open` left out → "… there and back …"; `from` not compared (code-program.js `advance`) → "a second way …"
//   machines/code-back.js     bringIn without `history` → "what two ways made …" (the first way is missing in the project folder)
//   workflows/worktree.js     without `bases` → "nothing was there …" (there is no commit here a folder could begin at)
//   runs/own-worktree.js      without the instance, without the project → "it holds work …"
//   machines/home.js          the base left at the commit it begins at → "it holds work …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ownTree } from "../electron/server/runs/own-worktree.js";
import * as store from "../electron/server/store.js";
import { removeGraphWorktree } from "../electron/server/workflows/worktree.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, git, newRepo, read, stateOf, withProject, write } from "./machine-code-bench.mjs";

const say = (b, text) => b.call("POST", `/api/chats/${b.here.id}/message`, { text });
const move = (args = {}) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_machine", args: { action: "move", ...args } }])}`;
const real = (p) => fs.realpathSync(p);
const status = (dir) => git(dir, "status", "--porcelain=v1").split("\n");
/** Away and back over the route of a person, with `work(dir)` between. */
async function trip(b, work) {
  assert.equal((await b.go()).status, 200);
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  await work(dir, copy);
  const r = await b.back();
  assert.deepEqual([r.status, r.body.state], [200, "now"], JSON.stringify(r.body));
  return { copy: store.getMachineCopy(copy.id), hint: store.openHints(b.here.id).at(-1).text, own: store.chatWorktree(b.here.id) };
}

for (const provider of ["claude", "codex"]) test(`${provider}: its agent moves a chat there and back, with the session and the open changes; the project folder stays as it was`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n", "b.txt": "1\n", "old.txt": "1\n" });
  write(b.project, "b.txt", "open here\n");
  const before = stateOf(b.project);
  await say(b, `Build the app on my MacBook\n${move({ machine: "macbook" })}`);
  const asked = await b.server.answered("cbase_machine");
  assert.equal(asked.isError, false, asked.text);
  assert.match(asked.text, /End it now: you are woken there/);
  await b.server.reached(1);
  assert.equal(b.now().instance ?? null, null, "the turn that asks ends where it began");
  b.server.open(1);
  await b.reached(1); // woken there
  const [there] = b.orders();
  const { copy, dir } = await b.ready();
  assert.equal(there.resume, provider === "claude" ? "session-one" : "thread-one", "the memory went along");
  assert.deepEqual([real(there.cwd), there.text.includes("as you asked"), there.text.includes("You moved this chat")], [real(dir), true, true], there.text);
  assert.equal(read(dir, "b.txt"), "open here\n");

  const made = commit(dir, "a.txt", "built there\n");
  write(dir, "staged.txt", "staged\n"); git(dir, "add", "staged.txt");
  write(dir, "new.txt", "new\n");
  fs.rmSync(path.join(dir, "old.txt"));
  b.open(1);
  await b.over();
  await say(b, `And back\n${move({ machine: "server" })}`);
  await b.reached(2);
  assert.equal(b.now().instance, `machine-${copy.id}`);
  b.open(2);
  await b.server.reached(2);
  const [, here] = b.server.orders();
  const own = store.chatWorktree(b.here.id);
  assert.equal(b.now().instance ?? null, null);
  assert.deepEqual([here.resume, real(here.cwd)], [there.resume, real(own.dir)], here.text);
  assert.ok(here.text.includes(own.branch) && here.text.includes(own.dir), here.text);
  assert.deepEqual([git(own.dir, "rev-parse", "HEAD"), git(own.dir, "branch", "--show-current")], [made, own.branch]);
  assert.deepEqual([read(own.dir, "a.txt"), read(own.dir, "b.txt"), status(own.dir)], ["built there\n", "open here\n", ["M b.txt", " D old.txt", "A  staged.txt", "?? new.txt"]]); // the first line is trimmed
  git(b.project, "update-index", "-q", "--refresh");
  const others = (s) => JSON.stringify([JSON.parse(s)[0], JSON.parse(s)[2], JSON.parse(s)[3]]); // without the branches: those of the work are new
  assert.equal(others(stateOf(b.project)), others(before));
  b.server.open(2);
  await b.over();
}, { provider, both: true }));

test("a second way goes on in the same folder; one that was changed here meanwhile is not written over", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const first = await trip(b, (dir) => { commit(dir, "a.txt", "2\n"); write(dir, "open.txt", "one\n"); });
  assert.deepEqual([read(first.own.dir, "a.txt"), read(first.own.dir, "open.txt")], ["2\n", "one\n"]);
  let oid;
  const second = await trip(b, (dir) => {
    assert.deepEqual([read(dir, "a.txt"), read(dir, "open.txt"), git(dir, "branch", "--show-current")], ["2\n", "one\n", first.own.branch], "from its own folder");
    fs.rmSync(path.join(dir, "open.txt"));
    oid = commit(dir, "a.txt", "3\n");
  });
  assert.deepEqual([second.own.dir, git(second.own.dir, "rev-parse", "HEAD"), git(second.own.dir, "status", "--porcelain")], [first.own.dir, oid, ""]);
  const third = await trip(b, (dir) => { commit(dir, "a.txt", "4\n"); write(first.own.dir, "a.txt", "somebody here\n"); });
  assert.deepEqual([read(first.own.dir, "a.txt"), git(first.own.dir, "rev-parse", "HEAD")], ["somebody here\n", oid]);
  assert.match(third.hint, /was changed meanwhile/);
  assert.match(third.hint, /machine\/macbook\//, "where its work stands");
  const nothing = await trip(b, () => {});
  assert.equal(nothing.own.dir, first.own.dir);
}));

test("what two ways made comes whole into the project folder, over open changes there; the folder of the chat is not touched", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n", "b.txt": "1\n", "c.txt": "1\n" });
  await trip(b, (dir) => commit(dir, "a.txt", "first way\n"));
  const { copy, own } = await trip(b, (dir) => { commit(dir, "b.txt", "second way\n"); write(dir, "new.txt", "open\n"); });
  write(b.project, "c.txt", "open here\n");
  const r = await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as: "commit" });
  assert.deepEqual(r.body.repos.map((x) => x.state), ["done"], JSON.stringify(r.body));
  assert.deepEqual(["a.txt", "b.txt", "c.txt", "new.txt"].map((n) => read(b.project, n)), ["first way\n", "second way\n", "open here\n", "open\n"]);
  assert.equal(git(b.project, "show", "HEAD:a.txt"), "first way");
  assert.deepEqual(status(b.project), ["M c.txt"]);
  assert.deepEqual(status(own.dir), ["?? new.txt"]);
}));

test("several repositories: each has its folder", () => withProject(async (b) => {
  for (const name of ["api", "web"]) newRepo(path.join(b.project, name), { "a.txt": "1\n" });
  let oid;
  const { own, hint } = await trip(b, (dir) => { oid = commit(path.join(dir, "web"), "a.txt", "there\n"); write(dir, "api/a.txt", "open\n"); });
  assert.deepEqual([git(path.join(own.dir, "web"), "rev-parse", "HEAD"), read(own.dir, "web/a.txt"), read(own.dir, "api/a.txt")], [oid, "there\n", "open\n"], hint);
  assert.deepEqual(["api", "web"].map((n) => read(b.project, `${n}/a.txt`)), ["1\n", "1\n"]);
}));

test("nothing was there when it went: its folder begins at the first commit made there", () => withProject(async (b) => {
  fs.mkdirSync(b.project, { recursive: true });
  git(b.project, "init", "-q", "-b", "main");
  let oid;
  const { own, hint } = await trip(b, (dir) => { oid = commit(dir, "main.txt", "begun there\n"); });
  assert.ok(own, hint);
  assert.deepEqual([git(own.dir, "rev-parse", "HEAD"), read(own.dir, "main.txt"), fs.readdirSync(b.project)], [oid, "begun there\n", [".git"]]);
}));

test("it holds work: it stays when its chat is deleted; in another instance or project it is not the folder of the chat", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  assert.equal((await removeGraphWorktree(own)).changed, true);
  assert.equal(git(own.dir, "branch", "--show-current"), own.branch);
  const chat = b.now();
  assert.equal(ownTree(chat)?.dir, own.dir);
  assert.equal(ownTree({ ...chat, instance: "copy-k1" }), null);
  assert.equal(ownTree({ ...chat, projectId: "another" }), null);
}));

test("what cannot be done after all wakes the agent where it is, with the reason", () => withProject(async (b) => {
  await say(b, `Build it there\n${move()}`); // no repository, nothing to copy
  assert.equal((await b.server.answered("cbase_machine")).isError, false);
  b.server.open(1);
  await b.server.reached(2);
  const [, woken] = b.server.orders();
  assert.ok(woken.text.includes("did not change its place") && woken.text.includes("could not be made"), woken.text);
  assert.equal(b.now().instance ?? null, null);
  b.server.open(2);
  await b.over();
}, { both: true }));
