// The machine goes away in the middle of a turn, the chat goes on on the server, and goes back with what it did here (machines/away.js, code-again.js).
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/away.js   the order not handed on (`order`) → the first two; the time not counted (dueIn 0) → "a short drop …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { commit, git, read, write } from "./machine-code-bench.mjs";

for (const provider of ["claude", "codex"]) test(`${provider}: a cut off turn goes on on the server with the state fetched last, and back in the same copy with what was done here`, () => withAway(async (b) => {
  await b.say("First");
  await b.reached(1);
  commit(b.dir, "b.txt", "there\n");
  write(b.dir, "a.txt", "1\nopen\n");
  write(b.dir, "installed/pkg.js", "kept");
  b.open(1);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "the first turn is fetched");
  await b.say("Second, please");
  await b.reached(2);
  await waitForTruthy(() => store.listMessages(b.here.id).some((m) => m.text === "part 2.1"), "its first word is here");
  await b.goes();
  b.clock.pass(AWAY_MS - 1);
  assert.equal(b.now().instance, `machine-${b.copyId}`, "a short while means nothing");
  b.clock.pass(1);
  const home = await b.onServer();
  await b.server.reached(1);
  const [order] = b.server.orders();
  assert.equal(fs.realpathSync(order.cwd), fs.realpathSync(home), "it works in the folder with its state");
  for (const said of ["Second, please", "part 2.1", "was cut off", home, "cbase_task_list"]) assert.ok(order.text.includes(said), `${said}\n${order.text}`);
  assert.deepEqual([read(home, "b.txt"), read(home, "a.txt")], ["there\n", "1\nopen\n"]);
  assert.ok(b.lines().some((t) => /ist weg.*zuletzt geholt/.test(t)), b.lines().join("\n"));
  assert.equal((await b.shown()).onServerSince > 0, true);

  git(home, "commit", "-qam", "on the server");
  write(home, "c.txt", "open here\n");
  await b.comes();
  b.clock.pass(BACK_MS);
  assert.equal(b.now().instance ?? null, null, "the turn here goes on");
  b.server.open(1);
  await b.back();
  assert.deepEqual([read(b.dir, "a.txt"), read(b.dir, "c.txt"), read(b.dir, "installed/pkg.js")], ["1\nopen\n", "open here\n", "kept"]);
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), git(b.dir, "symbolic-ref", "--short", "HEAD")], [git(home, "rev-parse", "HEAD"), "main"]);
  assert.equal(git(b.dir, "status", "--porcelain"), "?? c.txt");
  assert.ok(b.lines().some((t) => /ist wieder verbunden. Der Chat macht dort weiter/.test(t)), b.lines().join("\n"));
  assert.equal((await b.shown()).onServerSince, null);
  assert.equal(b.orders().length, 2, "nothing begins there by itself when nothing was left");
  await b.say("Third");
  await b.reached(3);
  assert.ok(b.orders()[2].text.includes("copy you worked in before"), b.orders()[2].text);
  b.open(3);
  await b.over();
}, { provider }));

test("a short drop of the line changes nothing, and neither does a long one while nothing is to be done; the next message is what makes the chat move, and it is answered here", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  b.clock.pass(AWAY_MS - 1);
  await b.quiet();
  assert.deepEqual([b.now().instance, b.copy().about.away], [`machine-${b.copyId}`, undefined], "not a moment before its time");
  await b.comes();
  b.clock.pass(AWAY_MS * 3);
  b.open(1);
  await b.over();
  assert.equal(b.now().instance, `machine-${b.copyId}`);
  await waitForTruthy(() => !b.copy().dirty, "it is fetched");
  await b.goes();
  b.clock.pass(AWAY_MS * 3);
  assert.deepEqual([b.now().instance, b.copy().about.away], [`machine-${b.copyId}`, undefined]);
  await b.say("And now this");
  await b.onServer();
  await b.server.reached(1);
  const [order] = b.server.orders();
  assert.ok(order.text.includes("And now this") && order.text.includes("is not connected"), order.text);
  assert.ok(!order.text.includes("was cut off"), "no turn was open");
  b.server.open(1);
  await b.over();
  assert.equal(b.server.orders().length, 1);
}));

test("who has chosen to wait stays on the machine, however long it is away", () => withAway(async (b) => {
  assert.equal((await b.shown()).whenAway, "wait");
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  b.clock.pass(AWAY_MS * 3);
  await b.quiet();
  assert.deepEqual([b.now().instance, b.copy().about.away, b.server.orders().length], [`machine-${b.copyId}`, undefined, 0]);
  await b.comes();
  b.open(1);
  await b.over();
  assert.equal(b.orders().length, 1, "it is the same turn");
}, { choose: null }));
