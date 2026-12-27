// A server that starts anew while a turn on a connected machine is more than a message and its answer: a continuation after the usage limit, a
// turn for a goal, one with a queue behind it, one whose commands may have outlived a crash there. The order is never given again beside or after
// a process that has it, and whoever waits behind the turn has its turn.
//
// SABOTAGE (each seen red; what waits for a turn that never comes hangs, see machine-adopt.test.js):
//   runs/resume.js drops the row of a parked run on a machine too → "during a continuation after the usage limit"; `resumption` left out → "the
//   limit again"; `giveUpTurn` keeps the wait row, or adopt.js without `drainQueue` behind it → "lost once too often"
//   runs/resume.js asks `goalTurnDropped` before `heldForMachine`, adopt.js never, or without `drainQueue` → "a goal that is gone by now"
//   runs/auto-continue.js `runInputsRestartGrace` without `followUpStarts` → "two things in the queue"
//   machines/run.js without `#waitsForEnd` → "what the turn had started may still live there"
import assert from "node:assert/strict";
import test from "node:test";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const hints = async (b) => (await b.messages()).filter((m) => m.role === "hint").map((m) => m.text);
/** The row a continuation after the usage limit keeps while it runs (runs/auto-continue.js): six hours ahead, with the order. */
const waitRow = (b, attempts = 1) => b.change(`INSERT INTO pending_resumes (chat_id, kind, prompt, provider, limit_group, reason, due_at, attempts, created_at, updated_at)
  SELECT id, 'run', 'Build it', provider, 'session', 'reset', ?, ?, 1, 1 FROM chats WHERE id = ?`, Date.now() + 6 * 3600_000, attempts, b.chat.id);
const waits = (b) => b.query("SELECT * FROM pending_resumes WHERE chat_id = ?", b.chat.id);

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a new server during a continuation after the usage limit goes on in its process, the order is not given again`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    waitRow(b);
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    b.wire.mend();
    b.open(1);
    await b.over();
    assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1", "part 1.2"], 1]);
    assert.deepEqual(waits(b), [], "it is through: nothing waits for the limit any more");
    await b.machine.forgotten();
  }));

  test(`${provider}: a new server during a turn for a goal that is gone by now: the process works to its end, a lost one is not replaced`, () => withChatThere(provider, async (b) => {
    for (const lost of [false, true]) {
      const n = lost ? 2 : 1;
      await b.send("Build it");
      await b.reached(n);
      await b.said(`part ${n}.1`);
      b.change("UPDATE active_runs SET goal_depth = 1 WHERE chat_id = ?", b.chat.id);
      b.wire.cut();
      await b.crash();
      await b.waitForTruthy(b.running, "the chat waits for its machine");
      if (lost) {
        await b.send("And then?");
        process.kill(b.orders()[1].pid, "SIGKILL");
        await b.machine.wiped();
      } else b.open(1);
      b.open(3);
      b.wire.mend();
      if (lost) await b.said("part 3.2"); // what was said meanwhile has its turn
      await b.over();
      await b.machine.forgotten();
    }
    assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1", "part 1.2", "part 2.1", "part 3.1", "part 3.2"], 3]);
    assert.ok(b.orders()[2].text.endsWith("And then?"));
    assert.ok((await hints(b)).some((t) => t.includes("Ziel")));
  }));
}

test("the limit again, after a restart during the continuation: it is the same wait, not a second task behind it", () => withChatThere("codex", async (b) => {
  await b.send("LIMITED Build it");
  await b.reached(1);
  waitRow(b, 3);
  await b.crash();
  b.open(1);
  await b.waitForTruthy(async () => !(await b.running()) && b.row() === undefined, "the turn is over");
  assert.deepEqual(waits(b).map((r) => [r.kind, r.attempts >= 3, r.due_at < Date.now() + 2 * 3600_000]), [["run", true, true]]);
  assert.equal(b.query("SELECT 1 FROM run_inputs WHERE chat_id = ?", b.chat.id).length, 0);
}));

test("two things in the queue of a turn that a restart closes: one after the other", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await b.said("part 1.1");
  for (const [n, cause] of ["user", "agent"].entries()) {
    b.change("INSERT INTO run_inputs (chat_id, seq, json) VALUES (?, ?, ?)", b.chat.id, n, JSON.stringify({ id: `entry-${n}`, prompt: `Entry ${n}`, display: `Entry ${n}`, attachments: [], cause, silent: false }));
  }
  b.change("UPDATE active_runs SET machine_stop = 'user' WHERE chat_id = ?", b.chat.id);
  await b.crash({ env: { CBASE_RESTART_GRACE_MS: "2500" } });
  for (const n of [2, 3]) { await b.reached(n); b.open(n); }
  await b.said("part 3.2");
  await b.over();
  assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1", "part 2.1", "part 2.2", "part 3.1", "part 3.2"], 3], "neither ends the other");
}));

test("a continuation after the usage limit is lost once too often: it is given up, its wait too, and the queue goes on", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await b.said("part 1.1");
  waitRow(b);
  b.change("UPDATE active_runs SET attempts = 2 WHERE chat_id = ?", b.chat.id);
  b.wire.cut();
  await b.crash();
  await b.waitForTruthy(b.running, "the chat waits for its machine");
  await b.send("And then?");
  process.kill(b.orders()[0].pid, "SIGKILL");
  await b.machine.wiped();
  b.wire.mend();
  await b.reached(2);
  assert.ok(b.orders()[1].text.endsWith("And then?"));
  assert.deepEqual(waits(b), [], "the old order is not given again hours later");
  b.open(2);
  await b.over();
}));

test("what the turn had started may still live there: the chat says so, waits, and goes on when it is gone", () => withChatThere("claude", async (b) => {
  await b.send("LEAVES Build it");
  await b.reached(1);
  await b.machine.noted(b.machine.frames().findLast((f) => f.t === "start").ch);
  b.open(1); // its command comes after the only look of the service at what belongs to it
  const left = await b.left();
  await b.machine.crash({ limits: { familyMs: 20 }, between: async () => { process.kill(b.orders()[0].pid, "SIGKILL"); await b.waitForTruthy(() => { try { process.kill(b.orders()[0].pid, 0); return false; } catch { return true; } }, "its process is gone"); } });
  await b.waitForTruthy(async () => (await hints(b)).some((t) => t.includes("Fake machine")), "the chat says what it waits for");
  assert.deepEqual([await b.running(), b.orders().length], [true, 1], "nothing begins beside it");
  process.kill(left, "SIGKILL");
  await b.reached(2);
  assert.ok(b.orders()[1].text.endsWith(GO_ON));
  b.open(2);
  await b.over();
  assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"]);
}, { limits: { familyMs: 1e6 } }));
