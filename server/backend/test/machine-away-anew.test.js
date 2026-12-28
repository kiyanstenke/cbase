// The old copy cannot take the state of here, so a new one is made for all chats of the folder (machines/away.js `anew`, copies.js `goersOf`): who goes is asked in the moment they are
// bound, and until then everybody's word, and everybody's open work, counts.
//
// SABOTAGE of machines/copies.js (each seen red; the names are those of the tests): staysHere() without the copy that is being made → "the second chat …", "the first chat …", "both …";
// `openWork` asked of the first one only → "a workflow of the second chat …"; goersOf() without the archive → "one in the archive …"; notMade() for the first one only → "it cannot be made …";
// goesBackInto() without madeFor() → "put on the server and then on its machine …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { T, inUiLanguage } from "../electron/server/i18n.js";
import { stepOf } from "../electron/server/machines/copies.js";
import { setGraphSource } from "../electron/server/runs/background.js";
import { graphRunsOpen } from "../electron/server/workflows/graph-start.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { BACK_MS, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, read } from "./machine-code-bench.mjs";

/** Two chats are here, and the new copy for both stands in the middle of its making, because the machine is away again. */
const inTheMiddle = (run) => () => withAway(async (b) => {
  const other = await b.beside();
  const home = await b.cutOff();
  commit(home, "here.txt", "1\n");
  git(b.dir, "checkout", "-qb", "side");
  commit(b.dir, "a.txt", "side\n");
  git(b.dir, "checkout", "-q", "main");
  commit(b.dir, "a.txt", "main\n");
  assert.throws(() => git(b.dir, "merge", "side"));
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  const { id } = await waitForTruthy(() => { const c = store.listMachineCopies().find((x) => x.id !== b.copyId && x.state === "building"); if (c) b.wire.cut(); return c; }, "a new copy is being made");
  await b.goes();
  await waitForTruthy(() => stepOf(id)?.waits, "it waits for the machine");
  const fresh = () => store.getMachineCopy(id), there = `machine-${id}`;
  await run({ ...b, other, home, fresh, there, stands: () => waitForTruthy(() => fresh().state === "ready", "the new copy stands"), last: (chat) => b.lines(chat).at(-1) });
});
const STAYS = inUiLanguage(() => T("The chat stays on the server."));

test("the second chat is put on the server meanwhile: it stays, and the first one goes", inTheMiddle(async (b) => {
  await b.place("server", b.other.id);
  assert.equal(b.last(b.other.id), STAYS);
  await b.comes();
  await b.stands();
  assert.deepEqual([b.at(), b.at(b.other.id)], [b.there, null]);
  assert.equal(b.last(b.other.id), STAYS);
}));

test("the first chat is put on the server meanwhile: it stays, and the second one goes all the same", inTheMiddle(async (b) => {
  await b.place("server");
  assert.equal(b.last(), STAYS);
  assert.equal(b.fresh().chatId, b.other.id);
  await b.comes();
  await b.stands();
  assert.deepEqual([b.at(), b.at(b.other.id)], [null, b.there]);
  assert.equal(read(b.dirOf(b.fresh()), "here.txt"), "1\n");
  assert.equal(b.last(), STAYS);
}));

test("both are put on the server meanwhile: nothing is made any more", inTheMiddle(async (b) => {
  await b.place("server");
  await b.place("server", b.other.id);
  assert.equal(b.fresh().state, "removed");
  assert.deepEqual([b.last(), b.last(b.other.id)], [STAYS, STAYS]);
  assert.deepEqual([b.at(), b.at(b.other.id)], [null, null]);
}));

test("put on the server and then on its machine again meanwhile: it goes with the others, into the same copy", inTheMiddle(async (b) => {
  await b.place("server", b.other.id);
  await b.comes();
  await b.place(MACHINE, b.other.id);
  await b.stands();
  assert.deepEqual([b.at(), b.at(b.other.id)], [b.there, b.there]);
  assert.equal(store.listMachineCopies().filter((c) => c.kind === "copy").length, 2, "none was made for it alone");
}));

test("a workflow of the second chat holds all of them until it is over", inTheMiddle(async (b) => {
  let asked = 0;
  setGraphSource(({ chatId }) => { if (chatId === b.other.id) asked++; return chatId && chatId !== b.other.id ? [] : [{ chatId: b.other.id, startId: "s", childChatId: "", runId: "r", name: "Flow", startedAt: 1 }]; });
  try {
    await b.comes();
    await waitForTruthy(() => !stepOf(b.fresh().id)?.waits, "it goes on with it");
    const n = b.server.orders().length + 1;
    await b.say("Still here", b.other.id);
    await b.server.reached(n);
    b.server.open(n);
    await waitForTruthy(() => !store.getActiveRun(b.other.id), "its turn is over");
    const before = asked;
    await waitForTruthy(() => asked > before + 30 || b.fresh().state !== "building", "nothing else holds it, and it asks again and again");
    assert.deepEqual([b.fresh().state, b.at(), b.at(b.other.id)], ["building", null, null]);
  } finally { setGraphSource(graphRunsOpen); }
  await b.stands();
  assert.deepEqual([b.at(), b.at(b.other.id)], [b.there, b.there]);
}));

test("one in the archive goes along, also when it is the first one", inTheMiddle(async (b) => {
  await b.archive(b.here.id, true);
  await b.comes();
  await b.stands();
  assert.deepEqual([b.at(), b.at(b.other.id)], [b.there, b.there]);
}));

test("it cannot be made: every chat hears that it stays, and why", inTheMiddle(async (b) => {
  fs.rmSync(b.home, { recursive: true });
  await b.comes();
  await waitForTruthy(() => b.fresh().state === "error", "it cannot be made");
  for (const id of [b.here.id, b.other.id]) assert.match(b.last(id), /bleibt hier\..*auf dem Server gearbeitet hat, ist weg/);
}));
