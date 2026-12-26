// A step of a graph workflow that waits with cbase_wakeup or cbase_monitor: it ends its turn, as both tools say, and is through only when what
// it waited for has come and was answered. Real server, real cbase MCP server, played providers (chat-tree-harness.mjs). The wakeup stands an
// hour ahead and is fired by the seam wakeupNow; the monitor waits for a file.
//   (1) a wakeup, (2) a monitor, in a chat of each provider: the next step begins after the turn they start, and what that one answered is the
//       step's result; the completion check judges once, then
//   (3) stopped by the human the wait is over, and the step goes on; skip, cancel and stop take wakeup and monitor along,
//       and the chat's next turn is told that neither will wake it
//   (4) a restart: the wakeup still holds its step; a monitor with a time limit is lost, so the step runs again and hears of it
//   (5) a wakeup that fires while the turn is ending waits in the queue: its turn is of this step. So does the end of a monitor
//   (6) what is not the step's holds nobody: a wakeup from before the workflow, a persistent monitor
//
// Sabotages, each seen red: `alive` in step-work.js without the wakeup ⇒ (1)(3)(4), without the monitors ⇒ (2); no observeWakeup in
// gates.js ⇒ (3); stopStep without them ⇒ (3); stepWorkLost without the monitors ⇒ (4); the gate without the queue ⇒ (5), without the notice of a monitor ⇒ (5) the
// second; no hint in stopStep ⇒ (3); wakesOfStep
// without `since`, with the persistent ones ⇒ (6).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import * as wf from "../electron/server/workflows.js";
import { observeHooks } from "../electron/server/runs/hooks.js";
import { monitorNotice } from "../electron/server/runs/monitor-notice.js";
import { liveMonitors } from "../electron/server/runs/monitors.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { wakeupNow, wakeupOf } from "../electron/server/runs/wakeup.js";
import { restartGraceCycles } from "../electron/server/server.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { inARow, newFlow, start, step } from "./flow-steps.mjs";

const WAKEUP = ["tool", "cbase_wakeup", { delaySeconds: 3600, prompt: `LOOK-AT-CI ${plan([["say", "CI-GREEN"]])}`, reason: "ci" }];
const monitor = (ctx, more = {}) => ["tool", "cbase_monitor", { command: `while [ ! -e '${path.join(ctx.root, "gates", "ci")}' ]; do sleep 0.05; done; echo CI-GREEN`, description: "ci", report: "end", timeout_ms: 600_000, ...more }];
const waiting = (...ops) => inARow(step("n1", "WAIT", "I-WAIT", ops), step("n2", "DEPLOY", "DEPLOYED"));

/** The turn of the first step is over: does the step wait, or did the run go on? */
async function held(g) {
  await waitForTruthy(() => wf.agentsLeft(g.run().cursor) || g.told("n2").length, "held or on");
  assert.deepEqual([g.run().status, g.told("n2").length], ["running", 0], "the step waits");
}
const turnsOver = (ctx) => waitForTruthy(async () => (await ctx.call("GET", "/api/runs/active")).body.runs === 0, "no turn runs");
const order = (ctx) => ctx.turns().map((t) => /DEPLOY|LOOK-AT-CI|<task-notification>|WAIT/.exec(t.text.split("[END SYSTEM-DEFAULTS]").at(-1))?.[0]);

for (const provider of PROVIDERS) {
  test(`(1) ${provider}: a wakeup`, () => withProviders(async (ctx) => {
    const chat = await ctx.chatAt(provider);
    ctx.verdicts([["I-WAIT", '{"done": false, "note": "not green yet"}'], ["whether a work step is DONE", '{"done": true, "note": ""}']]);
    const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(WAKEUP), { doneAll: true }));
    await held(g);
    await turnsOver(ctx);
    assert.equal(wakeupNow(chat.id), true);
    assert.equal(await g.over(), "done");
    assert.deepEqual(order(ctx), ["WAIT", "LOOK-AT-CI", "DEPLOY"]);
    assert.deepEqual(g.rows("step").map((r) => r.detail.output), ["CI-GREEN", "DEPLOYED"]);
    assert.equal(g.rows("gate").length, 2);
  }));

  test(`(2) ${provider}: a monitor`, () => withProviders(async (ctx) => {
    const chat = await ctx.chatAt(provider);
    const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(monitor(ctx))));
    await held(g);
    await turnsOver(ctx);
    ctx.gate.open("ci");
    assert.equal(await g.over(), "done");
    assert.deepEqual(order(ctx), ["WAIT", "<task-notification>", "DEPLOY"]);
    assert.deepEqual(g.rows("step").map((r) => r.detail.output), ["noted", "DEPLOYED"]);
  }));
}

test("(3) the human ends the wait", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  const post = (sub, body = {}) => ctx.call("POST", `/api/chats/${chat.id}${sub}`, body);
  const one = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(WAKEUP)));
  await held(one);
  await turnsOver(ctx);
  await post("/wakeup/stop", { from: "human" });
  assert.equal(await one.over(), "done");
  assert.equal(one.told("n2").length, 1);
  for (const [path_, status, deployed] of [["/workflow/skip", "done", 1], ["/workflow/cancel", "cancelled", 0], ["/stop", "waiting", 0]]) {
    const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(WAKEUP, monitor(ctx))));
    await held(g);
    await turnsOver(ctx);
    assert.deepEqual([Boolean(wakeupOf(chat.id)), liveMonitors(chat.id).length], [true, 1]);
    await post(path_);
    if (status !== "waiting") await g.over();
    await turnsOver(ctx);
    assert.deepEqual([g.run().status, g.told("n2").length, wakeupOf(chat.id), liveMonitors(chat.id).length], [status, deployed, null, 0], path_);
    if (status !== "done") await post("/message", { text: "AND-NOW" }); // stopped: a job for the same step; cancelled: the chat goes on
    await waitForTruthy(() => ctx.turns().at(-1).text.includes(status === "done" ? "DEPLOY" : "AND-NOW"), "the turn after it");
    assert.match(ctx.turns().at(-1).text, /was ended or stopped before it came: your wakeup, the monitor "ci" \(monitor_\w+\)\. Nothing of it will wake you/, path_);
    await turnsOver(ctx); // the next workflow needs the chat free
  }
}));

test("(4) a restart", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  process.env.CBASE_RESTART_GRACE_MS = "0"; // the harness puts it back
  const fall = async () => { const n = restartGraceCycles(); await ctx.restart({ withBackground: true, stopNothing: true }); await waitForTruthy(() => restartGraceCycles() > n, "after the start"); };
  const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(WAKEUP)));
  await held(g);
  await turnsOver(ctx);
  await fall();
  await held(g);
  assert.equal(order(ctx).length, 1, "nothing ran again");
  assert.equal(wakeupNow(chat.id), true);
  assert.equal(await g.over(), "done");

  const lost = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(monitor(ctx))));
  await held(lost);
  await turnsOver(ctx);
  await fall();
  await waitForTruthy(() => order(ctx).slice(3).length > 1, "a turn after the restart");
  assert.deepEqual(order(ctx).slice(3), ["WAIT", "WAIT"], "the step runs again");
  assert.match(ctx.turns().at(-1).text, /monitor "ci" \(monitor_\w+, report: end\) was running when the server restarted/);
  await held(lost);
  ctx.gate.open("ci");
  assert.equal(await lost.over(), "done");
}));

test("(5) a wakeup that fires while the turn is ending", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  let fired = 0;
  // The last moment before the gate looks: the turn has given its result, and the chat still counts as running.
  observeHooks((hook) => { if (hook.name === "workflow-gate" && wakeupOf(chat.id)) fired += Number(wakeupNow(chat.id)); });
  try {
    const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(WAKEUP)));
    assert.equal(await g.over(), "done");
  } finally { observeHooks(null); }
  assert.equal(fired, 1);
  assert.deepEqual(order(ctx), ["WAIT", "LOOK-AT-CI", "DEPLOY"]);
}));

test("(5) a monitor that ends while the turn is ending", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  const notice = monitorNotice({ task: { taskId: "monitor_x", description: "ci", report: "end" }, event: { status: "completed", output: "CI-GREEN", end: "exit 0" }, logFile: "ci.log", end: true });
  let came = false;
  observeHooks((hook) => { if (hook.name === "workflow-gate" && !came) came = deliverUserPrompt(store.getChat(chat.id), { prompt: notice, display: notice, cause: "agent" }).queued; });
  try {
    const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting()));
    assert.equal(await g.over(), "done");
  } finally { observeHooks(null); }
  assert.equal(came, true);
  assert.deepEqual(order(ctx), ["WAIT", "<task-notification>", "DEPLOY"]);
}));

test("(6) what does not belong to the step holds nobody", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  await ctx.write(chat.id, [WAKEUP, ["say", "set"]]);
  await waitForTruthy(() => wakeupOf(chat.id), "the wakeup is set");
  await turnsOver(ctx);
  const g = await start(ctx, chat, newFlow(ctx.ws, "Ci", waiting(monitor(ctx, { persistent: true }))));
  assert.equal(await g.over(), "done");
  assert.deepEqual([Boolean(wakeupOf(chat.id)), liveMonitors(chat.id).length], [true, 1]);
  ctx.gate.open("ci");
  await ctx.call("POST", `/api/chats/${chat.id}/wakeup/stop`, { from: "human" });
}));
