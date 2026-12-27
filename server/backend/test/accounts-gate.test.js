// The gate and the measurements belong to one account (runs/limit-gate.js). Real server, three fakes, a second account (accounts-harness.mjs).
//   (1) a measurement of the other account wakes nothing that waits for this one — turn, verdict, compaction, subagent, workflow agent, outer-loop
//       run —, neither at the gate nor at a limit; one of its own account does
//   (2) the gate asks the account the workspace has chosen: the full one holds its workspace, the free one starts, at the same time
//   (3) a choice that falls into the question of the gate: the start waits for the new account, not for the old one
//   (4) a further account that does not answer holds a start for the time of CBASE_GATE_ASK_MS, then it starts; the first one is asked as ever
//   (5) the measurement of a waiting row is that of the account its workspace uses now
//
// Counter-tests, each seen red:
//   limit-gate.js gateFreeForAllByMeasurement, gateFreeByMeasurement: always `usageInMemory()`             => (1), the second; (5)
//   gate-wakeup.js / outerloop/run.js: the first account instead of the waiting one's                       => (1), the second
//   limit-gate.js limitFreeByMeasurement: without the account                                              => (1)
//   limit-gate.js gateVerdict: `account: providerId` / without the second look                               => (2), it never comes to rest / (3)
//   limit-gate.js inTime: returns the question itself; also for the first account                             => (4), the first never comes to rest
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { wakeGateWaitingIfFree } from "../electron/server/dynworkflows/gate-wakeup.js";
import { wakeOuterLoopAtGate } from "../electron/server/outerloop/run.js";
import { sweepAutoContinues } from "../electron/server/runs/auto-continue.js";
import { autoContinueFiring, gateFreeByMeasurement, gateFreeForAllByMeasurement, gateVerdictHook, inTime, limitFreeByMeasurement } from "../electron/server/runs/limit-gate.js";
import { wakeParkedIfFree } from "../electron/server/runs/park-early.js";
import * as store from "../electron/server/store.js";
import { HOUR, everythingWaits, parkedAgent, withAccounts } from "./accounts-harness.mjs";

const answered = (chatId, word) => store.listMessages(chatId).some((m) => m.role === "assistant" && m.text.includes(word));

for (const waiting of ["the first", "the second"]) {
  test(`(1) what waits for ${waiting} account is woken by a measurement of that one only`, () => withAccounts(async (ctx) => {
    const { ws, further, claudeUsage, waitForTruthy, choose, workspace } = ctx;
    const [mine, theirs] = waiting === "the first" ? ["claude", further("claude")] : [further("claude"), "claude"];
    // Another workspace uses the other account: that is where its measurements come from.
    await choose("claude", mine, ws.id);
    await choose("claude", theirs, (await workspace("other")).id);
    const { turn, judged, long, withAgent, flow, loop } = await everythingWaits(ctx, mine);
    const rows = [turn, judged, long].map((c) => c.id);
    const before = rows.map((id) => store.getPendingResume(id).updatedAt);
    const soon = Date.now() + 1000; // newer than every wait
    claudeUsage(theirs, { percent: 1, at: soon });
    sweepAutoContinues();
    assert.deepEqual(rows.filter((id) => autoContinueFiring.has(id)), []);
    assert.deepEqual([wakeGateWaitingIfFree(), wakeOuterLoopAtGate(), await wakeParkedIfFree()], [0, 0, 0]);
    assert.deepEqual(rows.map((id) => store.getPendingResume(id).updatedAt), before);
    assert.ok(parkedAgent(withAgent.id));
    const free = (account) => limitFreeByMeasurement({ provider: "claude", account, model: "claude-haiku-4-5-20251001", measured: true, since: Date.now() });
    assert.deepEqual([await free(mine), await free(theirs)], [false, true]);

    claudeUsage(mine, { percent: 1, at: soon });
    assert.deepEqual([wakeGateWaitingIfFree(), wakeOuterLoopAtGate()], [1, 1]);
    sweepAutoContinues();
    await waitForTruthy(() => answered(turn.id, "TURN-DONE") && store.getChat(long.id).contextSummary && store.listMessages(judged.id).some((m) => m.role === "goal"), "all three rows");
    await waitForTruthy(() => store.readDynRun(flow).status === "finished" && store.outerLoopRun(loop.runId).state === "finished", "workflow and outer loop");
    assert.equal((await choose("claude", theirs)).body.continued, 1, "the agent at its limit was left");
  }));
}

test("(2) two workspaces, two accounts: the full one holds, the free one starts — and the other way round", () => withAccounts(async ({ call, chatAt, write, further, claudeUsage, choose, workspace, waitForTruthy, starts }) => {
  const work = further("claude");
  const other = await workspace("other");
  await choose("claude", work, other.id);
  await call("PUT", "/api/credit-gate", { enabled: true });
  for (const [full, free, held] of [["claude", work, null], [work, "claude", other.id]]) {
    claudeUsage(full, { percent: 100, at: Date.now() });
    claudeUsage(free, { percent: 1, at: Date.now() });
    const [here, there] = [await chatAt("claude"), await chatAt("claude", { workspaceId: other.id })];
    const [waiting, going] = held ? [there, here] : [here, there];
    await write(waiting.id, [["say", "x"]]);
    await write(going.id, [["say", "GOES"]]);
    await waitForTruthy(() => answered(going.id, "GOES"), "the free one");
    await waitForTruthy(() => store.getPendingResume(waiting.id)?.reason === "credit", "the full one waits");
    assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), [free]);
    starts.length = 0;
    await call("DELETE", `/api/chats/${waiting.id}/auto-continue`);
  }
}));

test("(3) a choice while the gate is asking: the verdict is about the account chosen now", () => withAccounts(async ({ call, chat, ws, further, claudeUsage }) => {
  const work = further("claude");
  claudeUsage("claude", { percent: 100 });
  claudeUsage(work, { percent: 1 });
  await call("PUT", "/api/credit-gate", { enabled: true });
  const verdict = gateVerdictHook({ provider: "claude", chatId: chat.id, model: "claude-haiku-4-5-20251001" });
  store.setWorkspaceAccount(ws.id, "claude", work); // the question to the first one is under way
  assert.equal((await verdict).ok, true);
  assert.equal((await gateVerdictHook({ provider: "claude", account: "claude", model: "claude-haiku-4-5-20251001" })).ok, false, "whoever names the account gets that one's");
}));

test("(4) a further account that does not answer holds a start only so long", (t) => withAccounts(async ({ further }) => {
  const never = new Promise(() => {});
  process.env.CBASE_GATE_ASK_MS = "50"; // only here, where it has to pass: in the others a question under load must be answered in time
  t.after(() => { delete process.env.CBASE_GATE_ASK_MS; });
  await assert.rejects(inTime(never, further("claude")), /no answer/);
  // The first one: the question itself, whatever it takes.
  assert.equal(inTime(never, "claude"), never);
  delete process.env.CBASE_GATE_ASK_MS;
  assert.equal(await inTime(Promise.resolve(HOUR), further("claude", "Third")), HOUR);
}));

test("(5) the measurement of a row is the one of the account its workspace uses NOW", () => withAccounts(async ({ chat, ws, further, claudeUsage }) => {
  const work = further("claude"), since = Date.now();
  claudeUsage("claude", { percent: 1, at: since + 1 });
  claudeUsage(work, { percent: 100, at: since + 1 });
  const free = () => Boolean(gateFreeByMeasurement({ chat: store.getChat(chat.id), providerId: "claude", since }));
  assert.equal(free(), true);
  assert.deepEqual(["claude", work, "codex"].map((account) => gateFreeForAllByMeasurement({ account, since }) > 0), [true, false, false]);
  store.setWorkspaceAccount(ws.id, "claude", work);
  assert.equal(free(), false);
}));
