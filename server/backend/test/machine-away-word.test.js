// Whose word counts for the place of a chat whose machine is away (machines/away.js): what a person has chosen stands until the person chooses again, what an agent has asked for too, and
// after a few moves in a row the way into the old copy stays open.
//
// SABOTAGE of machines/away.js (each seen red; the names are those of the tests): goesBack() without `stays` → "one of two chats is put …"; `away.stays` not kept → "the agent of a chat had
// asked …"; kept after it was applied, and in goesBackInto() → "its machine chosen again …"; endAway() instead of `paused` → "after a few moves …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { MOST, awayAgain, watchAway } from "../electron/server/machines/away.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, said, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, write } from "./machine-code-bench.mjs";

test("one of two chats is put on the server by hand: that stands, also over the next time away, until its machine is chosen", () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  await b.place("server", other.id);
  assert.deepEqual([await b.shown(other.id), store.chatWorktree(other.id).stays], [null, "human"]);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([b.at(other.id), store.chatWorktree(other.id).dir], [null, home]);
  // It works on in that folder; the ones that leave once more get one of their own.
  await b.goes();
  await b.say("Third");
  b.clock.pass(AWAY_MS);
  const further = await b.onServer();
  await b.server.reached(2);
  assert.notEqual(further, home);
  b.server.open(2);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(b.at(other.id), null);
}));

test("the agent of a chat had asked for the server when the machine went: it stays there, the other one goes back", () => withAway(async (b) => {
  const other = await b.beside();
  await b.say("First");
  await b.reached(1);
  const { about } = b.copy();
  store.changeMachineCopy(b.copyId, { about: { ...about, leaving: { [other.id]: { by: "agent" } } } });
  await b.goes();
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await b.server.reached(1);
  await waitForTruthy(() => store.chatWorktree(other.id)?.stays === "agent", "its word stands with it");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(b.at(other.id), null);
}));

test("its machine chosen again after it had asked for the server: the next server does not take that back", () => withAway(async (b) => {
  const other = await b.beside();
  await b.say("Beside", other.id);
  await b.reached(1);
  assert.equal((await b.place("server", other.id)).state, "afterTurn");
  await b.say("First");
  await b.reached(2);
  await b.goes();
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await waitForTruthy(() => store.chatWorktree(other.id)?.stays === "human", "its word stands with it");
  await b.server.reached(2); // both were cut off there
  await b.quiet();
  await b.comes();
  await b.place(MACHINE, other.id);
  assert.equal(store.chatWorktree(other.id).stays, undefined);
  watchAway()();
  const end = watchAway();
  try {
    awayAgain();
    await b.goes(); // with its server
    for (const n of [1, 2]) b.server.open(n);
    await waitForTruthy(() => !store.listActiveRuns().length, "both turns are over");
    await b.comes();
    b.clock.pass(BACK_MS);
    await b.back();
    await b.back(other.id);
  } finally { end(); }
}));

test("after a few moves the chat stays, and its machine chosen by hand is the way into the copy it comes from", () => withAway(async (b) => {
  write(b.dir, "installed/pkg.js", "kept");
  for (let n = 1; n <= MOST; n++) {
    await b.goes();
    await b.say(`Message ${n}`);
    b.clock.pass(AWAY_MS);
    await b.onServer();
    await b.server.reached(n);
    b.server.open(n);
    await b.over();
    await b.comes();
    b.clock.pass(BACK_MS);
    if (n < MOST) await b.back();
  }
  await waitForTruthy(() => said(b, /kam und ging/) === 1, "it is said");
  assert.equal((await b.shown()).paused, true);
  const oid = commit(b.home(), "here.txt", "1\n");
  await b.place(MACHINE);
  await b.back();
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), fs.existsSync(`${b.dir}/installed/pkg.js`)], [oid, true]);
}));
