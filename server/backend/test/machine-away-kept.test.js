// Nothing is lost on the two ways, and what is not where the chat goes on is named (machines/code-again.js "NOTHING LEAVES THE COPY …", home.js, away.js `onlyHere`).
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-again.js    a repository that is not in `began` goes along all the same → "a repository that could not follow …"; `given` empty → "the line breaks right after …"
//   machines/code-program.js  takeUp without `apart` → "the copy went on …"; standing() without `same` → "an ignored file with the same content …"
//   machines/home.js          the old folder used whatever stands in it → "a file outside Git in the folder here …"
//   machines/away.js          onlyHere() → [] → "what does not travel is named …", or without the look at the copy or at `beside` → the same
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";

const branches = (dir) => git(dir, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");
/** Away and here once more, up to the turn at its gate → the folder here */
async function again(b, n, text = "Once more") {
  await b.goes();
  await b.say(text);
  b.clock.pass(AWAY_MS);
  const home = await b.onServer();
  await b.server.reached(n);
  return home;
}
async function backAgain(b, n) {
  b.server.open(n);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
}
async function told(b, n) {
  await b.say("What do you know");
  await b.reached(n);
  b.open(n);
  await b.over();
  return b.orders()[n - 1].text;
}
/** A turn in the copy that changes something, fetched when it is over. */
async function thereToo(b, n, change) {
  await b.say("Work there");
  await b.reached(n);
  change();
  b.open(n);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "it is fetched");
}

test("a repository that could not follow to the server: nothing of it goes back, nothing in the copy is touched, and the agent hears it on both ways", () => withAway(async (b) => {
  const web = `${b.dir}/web`;
  // Its branch is taken by somebody else: no folder here can stand on the commit the copy is at.
  await thereToo(b, 1, () => { commit(web, "w.txt", "1\n"); write(web, "a.txt", "open there\n"); write(web, "new.txt", "untracked there\n"); });
  // Its objects are not here any more: the server has lost what it fetched.
  const { repos } = b.copy();
  store.changeMachineCopy(b.copyId, { repos: repos.map((e) => (e.rel === "web" ? { ...e, head: "1".repeat(40), open: null } : e)) });
  const home = await again(b, 1);
  assert.match(b.server.orders()[0].text, /Not brought here: web/);
  commit(`${home}/web`, "s.txt", "made here\n");
  commit(`${home}/api`, "s.txt", "made here\n");
  const before = [git(web, "rev-parse", "HEAD"), git(web, "status", "--porcelain"), read(web, "a.txt")];
  await backAgain(b, 1);
  assert.deepEqual([git(web, "rev-parse", "HEAD"), git(web, "status", "--porcelain"), read(web, "a.txt")], before);
  assert.equal(git(`${b.dir}/api`, "rev-parse", "HEAD"), git(`${home}/api`, "rev-parse", "HEAD"));
  assert.match(await told(b, 2), /Not brought here: web \(its state had not come here/);
}, { files: null, before: (b) => { for (const n of ["api", "web"]) newRepo(`${b.project}/${n}`, { "a.txt": `${n}\n` }); } }));

test("the copy went on from a commit the chat here has thrown away: it stands on its branch there, and is named", () => withAway(async (b) => {
  const home = await b.cutOff();
  const fetched = git(home, "rev-parse", "HEAD");
  git(home, "reset", "-q", "--hard", "HEAD^");
  const ours = commit(home, "a.txt", "another way\n");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), ours);
  assert.equal(git(b.dir, "rev-parse", "main"), fetched);
  assert.match(b.lines().at(-1), /steht daneben: main/);
  assert.match(await told(b, 3), /main: commits this chat went on without/);
}));

test("a file outside Git in the folder here: the next time away the chats get a further folder, and the one with the file stays", () => withAway(async (b) => {
  const home = await b.cutOff();
  await backAgain(b, 1);
  write(home, "server.log", "written later");
  const oid = await (async () => { let made; await thereToo(b, 3, () => { made = commit(b.dir, "c.txt", "there\n"); }); return made; })();
  const further = await again(b, 2);
  assert.notEqual(further, home);
  assert.deepEqual([git(further, "rev-parse", "HEAD"), read(home, "server.log")], [oid, "written later"]);
  assert.deepEqual(store.chatWorktree(b.here.id).earlier.map((x) => x.dir), [home]);
  const ours = commit(further, "d.txt", "here\n");
  await backAgain(b, 2);
  assert.equal(git(b.dir, "rev-parse", "HEAD"), ours);
  // With the chat both folders go, as far as nobody has left anything in them.
  assert.equal((await b.ask("DELETE", `/api/chats/${b.here.id}`)).status, 200);
  await waitForTruthy(() => !fs.existsSync(further) || !fs.existsSync(home) || store.chatWorktree(b.here.id) === null, "the row is gone");
  assert.equal(read(home, "server.log"), "written later");
}));

test("an ignored file with the same content as one that comes is not in the way", () => withAway(async (b) => {
  const home = await b.cutOff();
  await backAgain(b, 1);
  write(home, "installed/tool.js", "same\n");
  await thereToo(b, 3, () => { write(b.dir, "installed/tool.js", "same\n"); git(b.dir, "add", "-f", "installed/tool.js"); git(b.dir, "commit", "-qm", "tool"); });
  assert.equal(await again(b, 2), home);
  assert.deepEqual([git(home, "rev-parse", "HEAD"), git(home, "status", "--porcelain")], [git(b.dir, "rev-parse", "HEAD"), ""]);
  await backAgain(b, 2);
}));

test("the line breaks right after the copy has taken up the state: the next way back takes no work of the chat for that of somebody else", () => withAway(async (b) => {
  const home = await b.cutOff();
  const ours = commit(home, "here.txt", "1\n");
  write(home, "a.txt", "open here\n");
  await b.finish();
  await b.comes();
  const stands = () => { try { return read(b.dir, ".git/refs/heads/main").trim(); } catch { return ""; } };
  const taken = waitForTruthy(() => stands() === ours && (b.wire.cut(), true), "the copy stands at the state of here");
  b.clock.pass(BACK_MS);
  await taken;
  await b.goes();
  await b.quiet();
  if (b.at() === null) {
    write(home, "a.txt", "and more\n");
    await b.comes();
    b.clock.pass(BACK_MS);
    await b.back();
    assert.equal(read(b.dir, "a.txt"), "and more\n");
  }
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), branches(b.dir).filter((n) => n.includes("unfetched"))], [ours, []]);
}));

test("what does not travel is named, in the history and to the agent, and never its content", () => withAway(async (b) => {
  write(b.dir, "both.log", "same in both\n");
  const home = await b.cutOff();
  git(b.project, "stash", "list");
  write(b.project, "a.txt", "of the person\n");
  git(b.project, "stash");
  write(home, "a.txt", "set aside here\n");
  git(home, "stash", "push", "-m", "half an idea");
  write(home, ".env", "KEY=secret-word\n");
  write(home, "installed/made.txt", "secret-word\n");
  write(home, "both.log", "same in both\n");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  const line = b.lines().at(-1), text = await told(b, 3);
  for (const t of [line, text]) {
    assert.ok(t.includes(".env") && t.includes("installed/") && t.includes("half an idea"), t);
    assert.ok(!t.includes("secret-word") && !t.includes("WIP on main") && !t.includes("both.log"), t);
  }
  assert.ok(text.includes(home), "and where it is");
  // Named once: the next time it is nothing new.
  await again(b, 2);
  await backAgain(b, 2);
  assert.ok(!b.lines().at(-1).includes(".env"), b.lines().at(-1));
}, { files: { "a.txt": "1\n", ".gitignore": "installed/\n.env\n*.log\n" } }));

test("nothing made on the server beside Git: nothing is named, not even what lay there from the beginning", () => withAway(async (b) => {
  await b.cutOff();
  await backAgain(b, 1);
  assert.ok(!/nicht mitgekommen/.test(b.lines().at(-1)), b.lines().at(-1));
}));
