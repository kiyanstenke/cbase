// What else may happen on the two ways (machines/away.js): the computer sleeps or its service starts again, the clock jumps, a slow line with more than
// one copy. What a chat has running beside its turn: machine-away-work.test.js. The end of this server on the way back: machine-away-killed.test.js, machine-away-killed-late.test.js.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/away.js        `sinceOf` by time.now() → "the clock is set …"
//   machines/belongings.js  elsewhere() without the race → "the line breaks while the end of a turn comes home …"
//   machines/copies.js      letWaysGo() empty → "a computer that falls asleep in the middle …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { awayKnown, isClosed } from "../electron/server/machines/away.js";
import { elsewhere } from "../electron/server/machines/belongings.js";
import { endsThere, machineOnline } from "../electron/server/machines/channel.js";
import { withCopy } from "../electron/server/machines/copies.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, said, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, write } from "./machine-code-bench.mjs";

test("the computer sleeps in the middle of a turn: the chat goes on here, and when it wakes, the old agent ends before anything else", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  const { pid } = b.orders()[0];
  b.machine.sleeps();
  await b.goes();
  b.clock.pass(AWAY_MS);
  const home = await b.onServer();
  await b.server.reached(1);
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  b.machine.sleeps(false);
  await b.comes();
  await waitForTruthy(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, "the old agent has ended");
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
}));

test("a computer that falls asleep in the middle of the way back holds nobody: with the end of its line the chat is answered here", () => withAway(async (b) => {
  await b.cutOff();
  await b.finish();
  await b.comes();
  // What begins with its return is over: the next start is the first of the way back.
  await elsewhere(b.here.id);
  await withCopy(b.copyId, async () => {});
  await waitForTruthy(() => !endsThere(MACHINE, [b.here.id]), "nothing of the old turn is being ended there");
  const stands = b.machine.standsAt(1);
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => stands.reached() && isClosed(b.copyId), "it is on its way");
  await b.say("Are you there");
  await b.goes();
  await b.server.reached(2);
  assert.ok(b.server.orders()[1].text.includes("Are you there"));
  stands.on();
  b.server.open(2);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
}));

test("the service there starts again while the chat is here, and once more on the way back: it goes back once, and says so once", () => withAway(async (b) => {
  const home = await b.cutOff();
  await b.finish();
  const oid = commit(home, "here.txt", "1\n");
  await b.comes();
  await b.machine.restart();
  await waitForTruthy(() => machineOnline(MACHINE), "it is there");
  b.clock.pass(BACK_MS);
  await b.machine.restart();
  await waitForTruthy(() => machineOnline(MACHINE), "it is there again");
  await b.quiet();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), said(b, /ist wieder verbunden\. Der Chat macht dort weiter/)], [oid, 1]);
}));

test("the clock is set while the machine is away, or jumps when it wakes: only what has really passed counts, in both directions", () => withAway(async (b) => {
  await b.goes();
  b.clock.pass(AWAY_MS); // nothing is to be done yet
  await b.quiet();
  b.clock.jump(-48 * 3600_000);
  await b.say("Work");
  b.clock.pass(0);
  await b.onServer(); // it has been away long enough, whatever the clock says
  await b.server.reached(1);
  await b.finish();
  await b.comes();
  b.clock.jump(72 * 3600_000);
  awayKnown(MACHINE); // whoever asks now does not find it there for days
  b.clock.pass(BACK_MS / 2);
  await b.quiet();
  assert.equal(b.at(), null);
  b.clock.pass(BACK_MS / 2);
  await b.back();
}));

test("a rebase nobody finished there: the chat goes on here and hears of it, and goes back beside the old copy, which stays in the middle of it", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  git(b.dir, "checkout", "-qb", "side");
  commit(b.dir, "a.txt", "side\n");
  git(b.dir, "checkout", "-q", "main");
  commit(b.dir, "a.txt", "main\n");
  assert.throws(() => git(b.dir, "rebase", "side"));
  b.open(1);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "it is fetched");
  await b.goes();
  await b.say("Go on");
  b.clock.pass(AWAY_MS);
  const home = await b.onServer();
  await b.server.reached(1);
  assert.match(b.server.orders()[0].text, /A rebase was not finished there/);
  write(home, "a.txt", "settled here\n");
  git(home, "add", "-A");
  git(home, "commit", "-qm", "settled");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => b.at() && b.at() !== `machine-${b.copyId}`, "it works in a new copy");
  assert.equal(git(b.dirOf(store.getMachineCopy(b.at().slice("machine-".length))), "log", "-1", "--format=%s"), "settled");
  assert.ok(fs.existsSync(`${b.dir}/.git/rebase-merge`), "the old one is as it was");
}));

test("two copies on one line that breaks while both go back: each comes back with its own work, and nothing of the other", () => withAway(async (b) => {
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, projectId: "5a0b", provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  await b.go({}, other.id);
  const second = await waitForTruthy(() => b.at(other.id), "its copy stands");
  await b.choose("server", other.id);
  const row = () => store.getMachineCopy(second.slice("machine-".length));
  await b.goes();
  await b.say("One");
  await b.say("Two", other.id);
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await waitForTruthy(() => b.at(other.id) === null, "both are here");
  await b.server.reached(1);
  await b.server.reached(2);
  const homes = [b.home(), row().about.away.folder];
  const big = "x".repeat(3_000_000);
  const oids = homes.map((dir, i) => commit(dir, `big-${i}.txt`, `${i}${big}`));
  b.server.open(1); b.server.open(2);
  await b.over();
  await b.comes();
  const broken = b.wire.passed(1_000_000, () => b.wire.cut()); // the fakes' text packs well: whichever comes first, the bytes or the way
  b.clock.pass(BACK_MS);
  await Promise.race([broken, waitForTruthy(() => b.at() && b.at(other.id), "both were quicker")]);
  await b.goes();
  await b.quiet();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  await waitForTruthy(() => b.at(other.id) === second, "the other, too");
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), git(b.dirOf(row()), "rev-parse", "HEAD")], oids);
  assert.ok(!fs.existsSync(`${b.dir}/big-1.txt`) && !fs.existsSync(`${b.dirOf(row())}/big-0.txt`));
}));

test("a large file made here that Git does not carry stays, and is named", () => withAway(async (b) => {
  const home = await b.cutOff();
  fs.writeFileSync(`${home}/film.bin`, Buffer.alloc(0));
  fs.truncateSync(`${home}/film.bin`, 200 * 1024 * 1024);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.match(b.lines().at(-1), /nicht mitgekommen: film\.bin/);
  assert.ok(!fs.existsSync(`${b.dir}/film.bin`) && fs.existsSync(`${home}/film.bin`));
}));

test("the line breaks while the end of a turn comes home: the next turn here waits for nobody who has gone", () => withAway(async (b) => {
  await b.say("First");
  await b.reached(1);
  const stands = b.machine.standsAt(1);
  b.open(1);
  await b.over();
  await waitForTruthy(() => stands.reached(), "what belongs to the chat is on its way home");
  await b.goes();
  await b.say("Second");
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await b.server.reached(1);
  assert.match(b.server.orders()[0].text, /The end of your last turn on MacBook never reached the server/);
  stands.on();
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
}));
