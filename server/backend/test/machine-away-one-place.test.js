// At most one place of a copy is worked in at any time, and it is the one its chats belong to (machines/away.js, "AT MOST ONE PLACE"). What a random order of events
// does to that is in machine-away-any-order.test.js, whose word counts in machine-away-word.test.js, one that stays in the folder in machine-away-stays.test.js.
//
// SABOTAGE of machines/away.js (each seen red; the names are those of the tests): `chatsThere` without the archive and `onItsWay` without `join` → "taken out of the archive …";
// quiet() without `busy` → "nothing goes back while …"; onItsWay() without the look at the folder, or cannotGoBack() without it → "the folder of the departure is gone …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AGAIN_MS } from "../electron/server/machines/away.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { BACK_MS, said, stillHere, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, stateOf, write } from "./machine-code-bench.mjs";

const real = (p) => fs.realpathSync(p);

test("taken out of the archive while the others are on the server: it works where they do, and goes back with them", () => withAway(async (b) => {
  const other = await b.beside();
  await b.archive(other.id, true);
  const home = await b.cutOff();
  assert.deepEqual([b.at(other.id), store.chatWorktree(other.id)?.dir], [null, home]);
  await b.archive(other.id, false);
  commit(home, "here.txt", "1\n");
  await b.comes();
  await b.say("Work", other.id);
  await b.server.reached(2);
  assert.equal(real(b.server.orders()[1].cwd), real(home));
  b.server.open(1); b.server.open(2);
  b.clock.pass(BACK_MS);
  await Promise.all([b.back(), b.back(other.id)]);
}));

test("a chat that is bound to the copy all the same goes to the others before its turn begins", () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  store.updateChat(other.id, { instance: `machine-${b.copyId}` });
  await b.say("Work", other.id);
  await b.server.reached(2);
  assert.equal(real(b.server.orders()[1].cwd), real(home));
  assert.ok(b.server.orders()[1].text.includes("is not connected"), b.server.orders()[1].text);
  await b.comes();
  b.server.open(1); b.server.open(2);
  b.clock.pass(BACK_MS);
  await Promise.all([b.back(), b.back(other.id)]);
  assert.equal(b.orders().length, 2);
}));

test("nothing goes back while anybody works, and a message to the one that is idle is answered at once", () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  const before = stateOf(b.dir);
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.say("Please answer", other.id);
  await b.server.reached(2);
  assert.equal((await b.shown(other.id)).goingBack, false);
  b.server.open(1);
  await waitForTruthy(() => !store.getActiveRun(b.here.id), "the first one is done");
  b.clock.pass(AGAIN_MS * 3);
  assert.deepEqual([b.at(), stateOf(b.dir) === before], [null, true], "the other still works here");
  const oid = commit(home, "late.txt", "1\n");
  b.server.open(2);
  await Promise.all([b.back(), b.back(other.id)]);
  assert.deepEqual([b.server.orders().length, git(b.dir, "rev-parse", "HEAD")], [2, oid]);
}));

test("put on the server and then on its machine again, while the others are still here: it goes back with them", () => withAway(async (b) => {
  const other = await b.beside();
  await b.cutOff();
  await b.place("server", other.id);
  await b.finish();
  await b.comes();
  await b.place(MACHINE, other.id);
  await Promise.all([b.back(other.id), b.back()]);
  assert.equal(store.chatWorktree(other.id).stays, undefined);
}));

test("the folder of the departure is gone: nothing else goes to the machine in its stead, no turn begins in the project folder, and both are said", () => withAway(async (b) => {
  const home = await b.cutOff();
  await b.finish();
  write(b.project, "a.txt", "open work of the person\n");
  const before = stateOf(b.dir);
  fs.rmSync(home, { recursive: true });
  await b.say("Go on");
  await waitForTruthy(() => store.listMessages(b.here.id).some((m) => /auf dem Server gearbeitet hat, ist weg/.test(m.text)), "the turn says why it does not begin");
  await b.comes();
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => said(b, /in dem er gearbeitet hat, ist weg/) === 1, "it is said");
  b.clock.pass(AGAIN_MS * 3);
  await stillHere(b);
  assert.deepEqual([said(b, /in dem er gearbeitet hat, ist weg/), b.server.orders().length, stateOf(b.dir) === before, store.listMachineCopies({ machineId: MACHINE }).filter((c) => c.kind === "copy").length], [1, 1, true, 1]);
  // The word of the person that it is to go on here is one for the project folder.
  await b.place("server");
  await b.say("Then here");
  await b.server.reached(2);
  assert.equal(real(b.server.orders()[1].cwd), real(path.dirname(b.project)), "where every chat of a project works that has no folder of its own");
  b.server.open(2);
  await b.over();
}));
