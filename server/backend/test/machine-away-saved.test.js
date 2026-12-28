// What changes in the folder here around the way back is what counts there (machines/away.js, code-again.js): taken back after a way that broke, or saved while it goes on.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-again.js  `given` not asked for a repository in which nothing was done here → "what the chat takes back …"
//   machines/away.js        no last look before the chats are bound → both of "a file saved …"; the files git could not read left out of it → "a changed file nobody can read …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { BACK_MS, withAway } from "./machine-away-bench.mjs";
import { commit, git, read, write } from "./machine-code-bench.mjs";

test("what the chat takes back here after a way back that broke is not there again afterwards, and it hears that its state came along", () => withAway(async (b) => {
  const home = await b.cutOff();
  write(home, "a.txt", "wrong\n");
  await b.finish();
  await b.comes();
  const taken = waitForTruthy(() => read(b.dir, "a.txt") === "wrong\n" && (b.wire.cut(), true), "the copy has the state of here");
  b.clock.pass(BACK_MS);
  await taken;
  await b.goes();
  await b.quiet();
  assert.equal(b.at(), null, "the line broke before the chat was bound there");
  write(home, "a.txt", "1\n");
  assert.equal(git(home, "status", "--porcelain"), "");
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(read(b.dir, "a.txt"), "1\n");
  await b.say("Go on");
  await b.reached(3);
  assert.match(b.orders()[2].text, /Your commits and open changes from the server are in it/);
  b.open(3);
  await b.over();
}));

/** `look()` between any two steps of this process until the chat is bound there: every look at a folder is a process of its own, so it comes in between any two of them. */
const meanwhile = async (b, look) => { while (b.at() === null) { look(); await new Promise((r) => setImmediate(r)); } };
/** In one go, as an editor does it: never half of it. */
const save = (home, text) => { fs.writeFileSync(`${home}/../saved`, text); fs.renameSync(`${home}/../saved`, `${home}/a.txt`); };
const stands = (b) => { try { return read(b.dir, ".git/refs/heads/main").trim(); } catch { return ""; } };

test("a file saved in the folder here in the middle of the way back goes along", () => withAway(async (b) => {
  const home = await b.cutOff();
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  await b.comes();
  let saved = false;
  const bound = meanwhile(b, () => { if (!saved && stands(b) === oid) { write(home, "a.txt", "saved by the person\n"); saved = true; } });
  b.clock.pass(BACK_MS);
  await bound;
  assert.deepEqual([saved, read(b.dir, "a.txt")], [true, "saved by the person\n"]);
  assert.ok(!b.lines().at(-1).includes("im letzten Moment"), b.lines().at(-1));
}));

test("a file saved in the folder here again and again does not hold the chat for good: it goes, and what stayed is named", () => withAway(async (b) => {
  const home = await b.cutOff();
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  await b.comes();
  let saved = 0;
  const bound = meanwhile(b, () => { if (saved || stands(b) === oid) save(home, `saved ${++saved}\n`); });
  b.clock.pass(BACK_MS);
  await bound;
  assert.notEqual(read(b.dir, "a.txt"), read(home, "a.txt"));
  assert.match(b.lines().at(-1), /was im letzten Moment in \. gespeichert wurde/);
  await b.say("Go on");
  await b.reached(3);
  assert.match(b.orders()[2].text, /what was saved in \. at the last moment/);
  b.open(3);
  await b.over();
}));

test("a changed file nobody can read here is named, and does not count as unchanged", () => withAway(async (b) => {
  const home = await b.cutOff();
  commit(home, "here.txt", "1\n");
  write(home, "a.txt", "changed, and longer than before\n");
  fs.chmodSync(`${home}/a.txt`, 0);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(read(b.dir, "a.txt"), "1\n");
  assert.match(b.lines().at(-1), /nicht mitgekommen: a\.txt\./);
  fs.chmodSync(`${home}/a.txt`, 0o600);
}));
