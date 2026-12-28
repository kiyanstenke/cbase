// What a long turn does in a copy on a machine comes to the server before the turn ends (machines/backup.js): when, when not, and that the agent there does not notice.
//
// SABOTAGE of machines/backup.js (each seen red; the names are those of the tests): no first look → "commits and open changes …"; the mark not compared → "nothing changed …"; compared
// without the time of the last fetch → "back to an earlier state …";
// the pause not doubled → "a look that fails …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BACKUP_MS } from "../electron/server/machines/backup.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, withAway } from "./machine-away-bench.mjs";
import { commit, git, read, write } from "./machine-code-bench.mjs";

const cameHere = (b, name, text) => waitForTruthy(() => git(b.project, "for-each-ref", "--format=%(refname:short)", "refs/heads/machine", "refs/heads/machine-open").split("\n").filter(Boolean)
  .some((ref) => { try { return git(b.project, "show", `${ref}:${name}`) === text; } catch { return false; } }), `${name} is here`);
/** The next look has ended: a new one is planned. */
const looked = (b) => waitForTruthy(() => b.clock.waits().some((ms) => ms >= BACKUP_MS), "the next look is planned");
const looks = (b) => b.machine.frames().filter((f) => f.t === "start").length; // while its turn stands at the gate nothing else starts anything there

test("commits and open changes of a turn that still runs are fetched, without a trace in the folder there, and with them the chat goes on when the machine goes", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  commit(b.dir, "c.txt", "committed");
  write(b.dir, "a.txt", "open");
  write(b.dir, "new.txt", "untracked");
  // Git is at work there itself: its lock and its index stay what they are.
  fs.writeFileSync(`${b.dir}/.git/index.lock`, "");
  write(b.dir, ".git/hooks/reference-transaction", `#!/bin/sh\necho ran >> "${b.dir}/.git/hook-ran"\n`);
  fs.chmodSync(`${b.dir}/.git/hooks/reference-transaction`, 0o755);
  const index = fs.readFileSync(`${b.dir}/.git/index`), mtime = fs.statSync(`${b.dir}/.git/index`).mtimeMs;
  b.clock.pass(BACKUP_MS);
  await cameHere(b, "c.txt", "committed");
  await cameHere(b, "a.txt", "open");
  await cameHere(b, "new.txt", "untracked");
  await looked(b);
  assert.ok(index.equals(fs.readFileSync(`${b.dir}/.git/index`)) && fs.statSync(`${b.dir}/.git/index`).mtimeMs === mtime, "the index is untouched");
  assert.deepEqual([fs.existsSync(`${b.dir}/.git/index.lock`), fs.existsSync(`${b.dir}/.git/hook-ran`)], [true, false]);
  fs.rmSync(`${b.dir}/.git/index.lock`);
  await b.goes();
  b.clock.pass(AWAY_MS);
  const home = await b.onServer();
  assert.deepEqual([read(home, "c.txt"), read(home, "a.txt"), read(home, "new.txt")], ["committed", "open", "untracked"]);
  await b.server.reached(1);
  await b.finish();
}));

test("nothing changed: nothing is fetched. After the turn nobody looks any more", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  write(b.dir, "a.txt", "open");
  b.clock.pass(BACKUP_MS);
  await cameHere(b, "a.txt", "open");
  await looked(b);
  const at = b.copy().fetchedAt, before = looks(b);
  b.clock.pass(BACKUP_MS);
  await waitForTruthy(() => looks(b) > before, "it has looked");
  await looked(b);
  assert.equal(b.copy().fetchedAt, at);
  write(b.dir, "a.txt", "further");
  b.clock.pass(BACKUP_MS);
  await cameHere(b, "a.txt", "further");
  b.open(1);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "the end of the turn has fetched");
  b.clock.pass(BACKUP_MS * 30);
  await b.quiet();
  assert.deepEqual(b.clock.waits(), [], "no look is planned");
}));

test("back to an earlier state after another fetch in between: it is fetched again, although that look had seen it once", () => withAway(async (b) => {
  await b.say("First");
  await b.reached(1);
  write(b.dir, "a.txt", "good");
  b.clock.pass(BACKUP_MS);
  await cameHere(b, "a.txt", "good");
  await looked(b);
  write(b.dir, "a.txt", "bad");
  b.open(1);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "the end of the turn has fetched the other state");
  await b.say("Second");
  await b.reached(2);
  write(b.dir, "a.txt", "good");
  const before = b.copy().fetchedAt;
  await looked(b);
  b.clock.pass(BACKUP_MS);
  await waitForTruthy(() => b.copy().fetchedAt !== before, "it is fetched");
  await b.goes();
  b.clock.pass(AWAY_MS);
  assert.equal(read(await b.onServer(), "a.txt"), "good");
  await b.server.reached(1);
  await b.finish();
}));

test("a look that fails is tried again later and later", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  fs.renameSync(b.dir, `${b.dir}-gone`);
  for (const times of [2, 4, 8]) {
    b.clock.pass(b.clock.waits()[0]);
    await waitForTruthy(() => b.clock.waits()[0] === BACKUP_MS * times, `${times} times as long`);
  }
  fs.renameSync(`${b.dir}-gone`, b.dir);
  write(b.dir, "a.txt", "open");
  b.clock.pass(BACKUP_MS * 8);
  await cameHere(b, "a.txt", "open");
  await waitForTruthy(() => b.clock.waits()[0] === BACKUP_MS, "and then as usual");
  b.open(1);
  await b.over();
}));
