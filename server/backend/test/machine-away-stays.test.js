// One chat stays in the folder here while the others go back (machines/away.js, home.js): that folder changes under no turn of it, neither when they go nor when they come once more.
//
// SABOTAGE (each seen red; the names are those of the tests): away.js onItsWay() answers null for a copy that is closed → "a message to a chat that stays …";
// home.js comeHome() without the look at who else works in the folder → "the first chat is put on the server …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { onTheMove } from "../electron/server/machines/away.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { BACK_MS, withAway } from "./machine-away-bench.mjs";
import { commit, git, write } from "./machine-code-bench.mjs";

const real = (p) => fs.realpathSync(p);

test("a message to a chat that stays, in the middle of the way back of the other one: its turn waits until the folder is free", () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  await b.place("server", other.id);
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  await b.comes();
  const orders = b.server.orders().length;
  const typed = waitForTruthy(() => onTheMove(b.copyId) && b.at() === null && git(b.dir, "rev-parse", "HEAD") === oid && b.say("In between", other.id), "typed in the middle");
  b.clock.pass(BACK_MS);
  await typed;
  assert.deepEqual([b.at(), running.has(other.id)], [null, false], "a turn has begun in a folder that is on its way");
  await b.back();
  await b.server.reached(orders + 1);
  b.server.open(orders + 1);
  await waitForTruthy(() => !store.getActiveRun(other.id), "it is over");
}));

test("the first chat is put on the server after the way back: the folder of the one that stayed there does not change under its turn", () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  await b.place("server", other.id);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  const n = b.server.orders().length + 1;
  await b.say("Work here", other.id);
  await b.server.reached(n);
  assert.equal(real(b.server.orders()[n - 1].cwd), real(home));
  const before = [git(home, "rev-parse", "HEAD"), git(home, "status", "--porcelain")];
  commit(b.dir, "there.txt", "of the first chat\n");
  write(b.dir, "a.txt", "open work of the first chat\n");
  await b.place("server");
  await waitForTruthy(() => b.at() === null, "it is on the server");
  assert.ok(store.getActiveRun(other.id), "the other one still works");
  assert.deepEqual([git(home, "rev-parse", "HEAD"), git(home, "status", "--porcelain")], before, "its folder changed under it");
  const { dir } = store.chatWorktree(b.here.id);
  assert.deepEqual([real(dir) === real(home), fs.readFileSync(path.join(dir, "a.txt"), "utf8")], [false, "open work of the first chat\n"]);
  b.server.open(n);
  await waitForTruthy(() => !store.getActiveRun(other.id), "it is over");
}));
