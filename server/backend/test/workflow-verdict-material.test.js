// What a condition or a loop list judges after the human stepped in. The workflow continues there without a turn of its own: from
// an answered question node, an approved review, a skipped step. The verdict must still see the result of the last step that ran —
// not "(no previous step)" —, and after a skip its prompt must say that the step before it has no result.
//
// Real server, fake CLI (agent-harness.mjs): the step answers "FINDING-7", the verdicts answer fixed JSON. What a verdict was
// asked stands in the run's step history (`detail.prompt`).
//
// Counter-tests (each run once):
//   workflows/driver.js: `given ?? ""`                                  => all three red ("(no previous step)")
//   workflows/run-state.js stepSkipped always false                     => "skipped" red
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { answerWorkflow } from "../electron/server/workflows/gates.js";

const claude = fakeClaude({
  main: `
  const t = String(text).includes("WORK") ? "FINDING-7" : "Please look.";
  say({ type: "assistant", message: { id: "m-" + turn, content: [{ type: "text", text: t }] } });
  finished();
  say({ type: "result", result: t, session_id: "main" });`,
  oneshot: `
  respond(prompt.includes("JSON array") ? '["one"]' : prompt.includes('"approval"') ? '{"approval": true, "note": "ok"}' : '{"yes": true, "note": "ok"}');`,
});

// s → n1 (step) → the human's node → condition → loop over a produced list (one empty round) → end
function newWorkflow(ws, human) {
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name: "Material", createdAt: now, updatedAt: now, graph: {
    nodes: [
      { id: "s", type: "start", title: "Start" }, { id: "n1", type: "instruction", title: "Step", text: "WORK" }, human,
      { id: "c1", type: "condition", title: "Found?", text: "Is there a finding?" },
      { id: "l1", type: "loop", title: "Per finding", text: "every finding", maxIterations: 1 },
      { id: "n2", type: "instruction", title: "Fix", text: "FIX" }, { id: "e", type: "end", title: "End" },
    ],
    edges: [
      { from: "s", to: "n1" }, { from: "n1", to: human.id }, { from: human.id, to: "c1", ...(human.type === "review" ? { branch: "ok" } : {}) },
      { from: "c1", to: "l1", branch: "true" }, { from: "c1", to: "e", branch: "false" },
      { from: "l1", to: "n2", branch: "body" }, { from: "n2", to: "l1" }, { from: "l1", to: "e", branch: "done" },
    ],
  } });
  return store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
}
const ASK = { id: "h", type: "ask", title: "Go?", text: "Shall I go on?" };
const REVIEW = { id: "h", type: "review", title: "Look", text: "Have a look" };

async function materialOf({ ws, chat }, human, stepIn) {
  const { run } = beginWorkflow(store.getChat(chat.id), newWorkflow(ws, human), "go");
  await waitForTruthy(() => store.getWorkflowRunById(run.id).status === "waiting", "the run waits for the human");
  await stepIn();
  const end = await waitForTruthy(() => { const r = store.getWorkflowRunById(run.id); return store.workflowOpen(r) ? null : r; }, "the run ends");
  assert.equal(end.status, "done", end.note);
  const prompts = store.listRunSteps(run.id).map((r) => r.detail?.prompt).filter(Boolean);
  return { condition: prompts.find((p) => p.includes("Is there a finding?")), list: prompts.find((p) => p.includes("every finding")) };
}

test("answered question node: condition and list judge the last step's result", async () => {
  await withAgentsServer(async (ctx) => {
    const { condition, list } = await materialOf(ctx, ASK, () => answerWorkflow(store.getChat(ctx.chat.id), "yes, go on"));
    for (const p of [condition, list]) assert.match(p, /Result of the step executed last:\n+FINDING-7/);
  }, { claude });
});

test("approved review: the condition judges the last result, never nothing", async () => {
  await withAgentsServer(async (ctx) => {
    const { condition } = await materialOf(ctx, REVIEW, () => answerWorkflow(store.getChat(ctx.chat.id), "looks good"));
    assert.ok(!condition.includes("(no previous step)"), condition);
  }, { claude });
});

test("skipped: the condition sees the last result that exists and is told that the step before it was skipped", async () => {
  await withAgentsServer(async (ctx) => {
    const { condition, list } = await materialOf(ctx, ASK, () => json(`${ctx.base}/api/chats/${ctx.chat.id}/workflow/skip`, { method: "POST", body: "{}" }));
    for (const p of [condition, list]) assert.match(p, /The human SKIPPED the step before this point, it has no result\. Result of the last step that did run:\n+FINDING-7/);
  }, { claude });
});
