// The emergency stop from the desktop app (client/machine/desk.js): it comes to its end with a service that hangs, without its program, and while a question stands.
//
// SABOTAGE (each seen red): "NOTHING" said without a look, or `stopHere` left out → "the program of the service is gone"; `drop` waited for by the stop → "while a question
// stands"; `dropMs` left out (hangs) → the same.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { came } from "../../machine/test/bench.mjs";
import { onlyMac, withDesk } from "./machine-bench.mjs";

const at = (h, name) => path.join(h.m.home, name);

test("the emergency stop where the service hangs: it comes to an end, holds, and a press after it begins anew", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  process.kill(h.m.pid(), "SIGSTOP");
  const state = await h.desk.call("look");
  assert.deepEqual([state.hung, state.service, state.id], [true, false, h.m.state().id], "the window still offers the stop and the end");
  assert.equal((await h.desk.forPage()).state, "away");
  const stopped = await h.desk.halt();
  assert.deepEqual([stopped.left, stopped.ended, stopped.noted], [[], true, true]);
  await h.m.over;
  assert.ok(h.m.state().stopId);
  assert.deepEqual([(await h.desk.halt()).ended, h.commands().filter((c) => c.startsWith("stop")).length], [false, 2]);
}));

test("the emergency stop where the program of the service is gone, or never came from a package: it stops, and \"nothing\" is only said after a look", () => withDesk(async (h) => {
  await h.byHand();
  assert.ok(!fs.existsSync(path.join(h.m.paths.service, "current")));
  const one = await h.desk.halt();
  assert.deepEqual([one.error, one.left, Boolean(h.m.state().stopId)], [undefined, [], true]);
  // The same on a system for which there is no package at all, and with a service that hangs.
  // On a busy Mac the first stop may have ended a service that was too slow to answer: then there is another one now.
  if (one.ended) { await h.m.over; void h.m.run(); }
  while (!(await h.m.ask({ do: "start" }).catch(() => null))) await new Promise((r) => { setImmediate(r); }); // null: nobody listens yet
  h.platform = { packaged: () => null };
  process.kill(h.m.pid(), "SIGSTOP");
  const two = await h.desk.halt();
  assert.deepEqual([two.error, two.ended, two.left], [undefined, true, []]);
  await h.m.over;
  fs.rmSync(h.m.paths.service, { recursive: true });
  assert.equal((await h.desk.halt()).error.code, "NOTHING");
}));

test("while a question stands on the screen the stop goes through, and neither the window nor the app waits for the answer for ever", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  h.again({ dropMs: 300 });
  fs.writeFileSync(at(h, "confirm-waits"), "");
  const end = h.desk.call("disconnect");
  await came(() => fs.existsSync(at(h, "confirm-asked")));
  assert.deepEqual((await h.desk.halt()).left, []);
  assert.ok(h.m.state().stopId && h.m.state().id, "stopped, and the question still stands");
  await h.desk.drop();
  assert.equal(h.desk.busy(), false, "the app may quit");
  fs.rmSync(at(h, "confirm-waits")); // the yes comes after all: the program brings it to its end by itself
  assert.equal(await h.m.over, 4);
  assert.equal((await end).error, undefined);
}));
