// When is a one-time job finished? ONE rule (scheduled/run.js settleOneTimeJob): as soon as nothing is still to come — no occurrence,
// no repetition, no open run. Real server, real routes, fake Claude; the tick is called directly.
//
// The promises, each with the way that breaks it (each shown red once):
//   (1) "Run now" does not use up the planned occurrence, and a new time given while the job runs is kept
//       (counter-test: the rule without `a.nextAt > 0` => red).
//   (2) A dismissed occurrence ends the job (counter-test: scheduledInputDismissed without settleOneTimeJob => red).
//   (3) A delivery that throws before the run has a row is booked as an error with the usual repetition, with and without a writable
//       row; the repetition that throws too ends the job (counter-test: tick.js start without occurrenceFailed => red).
//       A delivery that throws with its run row already closed is booked once (counter-test: startRun throws without `booked` => red).
//   (4) The occurrence that waits while another run of the job ends keeps the job active (counter-test: the rule without the open runs => red).
//   (5) A failed "Run now" on a paused or finished job says so at once and is not repeated (counter-test: jobAfterRun without
//       `a.status === "active"` => red).
//   (6) A job nothing more comes for is done after the next start; one with an occurrence still in the queue is not (counter-test:
//       scheduledAtStart without the last loop => red).

import assert from "node:assert/strict";
import test from "node:test";

import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { endRun, startRun } from "../electron/server/scheduled/run.js";
import { scheduledAtStart, scheduledTick } from "../electron/server/scheduled/tick.js";

const HOUR = 3_600_000;
const claude = fakeClaude({ main: `
  const tag = (String(text).match(/GATE:(\\w+)/) || [])[1];
  if (tag) await gate(tag);
  finished();
  say({ type: "result", result: "Done", session_id: "s-main" });` });

const send = (base, chatId, text) => json(`${base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text }) });
const state = (id) => { const a = store.getScheduledJob(id); return [a.status, a.nextAt, a.retryAt]; };
const causes = (id) => store.listScheduledRuns(id).reverse().map((l) => `${l.cause}:${l.status}`);
const due = (id) => { const at = Date.now() - 1000; store.updateScheduledJob(id, { oneTimeAt: at, nextAt: at, plan: { at } }); scheduledTick(); };
const withJobs = (fn) => withAgentsServer(async (ctx) => {
  const jobs = `${ctx.base}/api/workspaces/${ctx.ws.id}/scheduled`;
  const create = async (name) => (await json(jobs, { method: "POST", body: JSON.stringify({ name, instructions: "Write the report.", cadence: "oneTime", plan: { at: Date.now() + 5 * HOUR }, timeZone: "Europe/Berlin", provider: "claude", model: ctx.chat.model, permissionMode: "bypassPermissions" }) })).job;
  await fn({ ...ctx, jobs, create });
}, { claude });

test("(1) \"Run now\" leaves the planned occurrence standing, a new time given during the run is kept", async () => {
  await withJobs(async ({ jobs, create, gate, waitForIdle }) => {
    const a = await create("Early");
    await json(`${jobs}/${a.id}/run`, { method: "POST", body: "{}" });
    await waitForIdle();
    assert.deepEqual(causes(a.id), ["hand:ok"]);
    assert.deepEqual(state(a.id), ["active", a.nextAt, 0]);
    due(a.id);
    await waitForIdle();
    assert.deepEqual(causes(a.id), ["hand:ok", "tick:ok"]);
    assert.deepEqual(state(a.id), ["done", 0, 0], "after its planned occurrence it is done");

    const b = await create("Later GATE:b");
    due(b.id);
    await gate.reached("b");
    const at = Date.now() + 24 * HOUR;
    await json(`${jobs}/${b.id}`, { method: "PATCH", body: JSON.stringify({ cadence: "oneTime", plan: { at } }) });
    gate.open("b");
    await waitForIdle();
    assert.deepEqual(causes(b.id), ["tick:ok"]);
    assert.deepEqual(state(b.id), ["active", at, 0], "the new time stands");
  });
});

test("(2) dismissing the waiting occurrence ends the job; with a planned one still to come it goes on", async () => {
  await withJobs(async ({ base, jobs, create, gate, waitForIdle }) => {
    const a = await create("Dismissed");
    await send(base, a.chatId, "human GATE:c");
    await gate.reached("c");
    const dismiss = () => json(`${base}/api/chats/${a.chatId}/message/queue/${store.listScheduledRuns(a.id)[0].entryId}`, { method: "DELETE" });
    await json(`${jobs}/${a.id}/run`, { method: "POST", body: "{}" });
    await dismiss();
    assert.deepEqual(state(a.id), ["active", a.nextAt, 0], "only the run by hand was dismissed");
    due(a.id);
    assert.equal(state(a.id)[0], "active", "it waits in the queue");
    await dismiss();
    assert.deepEqual(state(a.id), ["done", 0, 0]);
    gate.open("c");
    await waitForIdle();
    assert.deepEqual(causes(a.id), ["hand:dismissed", "tick:dismissed"]);
  });
});

test("(3) a delivery that throws before the run has a row: an error, repeated once, then done", async () => {
  await withJobs(async ({ create, waitForIdle }) => {
    const full = (when, fn) => {
      db.exec(`CREATE TEMP TRIGGER full BEFORE ${when} BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`);
      try { fn(); } finally { db.exec("DROP TRIGGER full"); }
    };
    const again = (id) => { store.updateScheduledJob(id, { retryAt: Date.now() - 1 }); scheduledTick(); };

    const a = await create("No row");
    full("INSERT ON scheduled_runs", () => due(a.id));
    assert.deepEqual(causes(a.id), []);
    assert.equal(state(a.id)[0], "active");
    assert.ok(state(a.id)[2] > Date.now(), "the repetition is set");
    assert.match(store.getScheduledJob(a.id).lastError, /disk is full/);
    again(a.id);
    await waitForIdle();
    assert.deepEqual(causes(a.id), ["repetition:ok"]);
    assert.deepEqual(state(a.id), ["done", 0, 0]);

    // The job row is written first in startRun: its throw leaves the run row possible.
    const b = await create("Row possible");
    const lastRun = "UPDATE OF last_run_at ON scheduled_jobs";
    full(lastRun, () => due(b.id));
    assert.deepEqual(causes(b.id), ["tick:error"]);
    full(lastRun, () => again(b.id));
    assert.deepEqual(causes(b.id), ["tick:error", "repetition:error"]);
    assert.deepEqual(state(b.id), ["done", 0, 0], "the repetition is not repeated");

    const c = await create("Row closed");
    full("INSERT ON messages", () => due(c.id));
    assert.deepEqual(causes(c.id), ["tick:error"]);
  });
});

test("(4) the end of one run does not finish the job while another of its runs is open", async () => {
  await withJobs(async ({ base, create, gate, waitForIdle }) => {
    const a = await create("Two");
    await send(base, a.chatId, "human GATE:d");
    await gate.reached("d");
    const first = store.createScheduledRun({ jobId: a.id, workspaceId: a.workspaceId, chatId: a.chatId, cause: "hand", startedAt: Date.now() });
    store.updateScheduledJob(a.id, { nextAt: 0 });
    const second = startRun(store.getScheduledJob(a.id), "tick").run;
    endRun(first.id, { resultText: "First" });
    assert.equal(state(a.id)[0], "active", "the second one still waits");
    gate.open("d");
    await waitForIdle();
    assert.equal(store.getScheduledRun(second.id).status, "ok");
    assert.equal(state(a.id)[0], "done");
  });
});

test("(5) a failed \"Run now\" on a paused or finished job says so and is not repeated", async () => {
  await withJobs(async ({ create }) => {
    for (const status of ["active", "paused", "done"]) {
      const a = await create(`Now ${status}`);
      store.updateScheduledJob(a.id, { status, ...(status === "done" ? { nextAt: 0 } : {}) });
      const run = store.createScheduledRun({ jobId: a.id, workspaceId: a.workspaceId, chatId: a.chatId, cause: "hand", startedAt: Date.now() });
      endRun(run.id, { error: "broke" });
      const notices = getMonitorEvents(0).filter((n) => n.chatId === a.chatId && n.kind === "schedule").length;
      const { retryAt, status: after } = store.getScheduledJob(a.id);
      assert.deepEqual([after, retryAt > 0, notices], [status, status === "active", status === "active" ? 0 : 1], status);
    }
  });
});

test("(6) the start finishes a job nothing more comes for", async () => {
  await withJobs(async ({ base, create, gate, waitForIdle }) => {
    const stuck = await create("Stuck");
    const planned = await create("Planned");
    const queued = await create("Queued");
    await send(base, queued.chatId, "human GATE:e");
    await gate.reached("e");
    due(queued.id);
    store.updateScheduledJob(stuck.id, { nextAt: 0 });
    scheduledAtStart();
    assert.deepEqual([stuck, planned, queued].map((a) => state(a.id)[0]), ["done", "active", "active"]);
    gate.open("e");
    await waitForIdle();
  });
});
