// What ARRIVES in a chat while its graph workflow waits for the human: an occurrence of a scheduled job, a completion notice, a
// wake call, an event, a message. It starts nothing next to the gate, it waits in the queue and runs after the human's answer, in
// the order of arrival. (What already stands in the queue when the wait begins: workflow-gate-human-only.test.js.)
//
//   (1) the question of an ask node: the answer advances the workflow, the step behind it runs once, the arrivals after it
//   (2) a step that holds at its question card: a scheduled job that comes due leaves card and notice open
//
// Counter-test: runs/queue.js deliverUserPrompt queues at the gate only `cause === "message"`  => both red (a turn next to the gate)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import test from "node:test";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";
import * as store from "../electron/server/store.js";
import { openAskOf } from "../electron/server/runs/ask.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { startRun } from "../electron/server/scheduled/run.js";
import { getMonitorEvents } from "../electron/server/services.js";

const claude = fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "prompts.jsonl"), JSON.stringify({ text }) + "\\n");
  const say2 = (t) => { say({ type: "assistant", message: { id: "m-" + turn, content: [{ type: "text", text: t }] } }); finished(); say({ type: "result", result: t, session_id: "main" }); };
  if (/^\\[cbase workflow /m.test(text) && text.includes("ASK FIRST")) {
    await mcpCall("cbase_ask", { questions: [{ header: "Color", question: "Which color?", options: [{ label: "blue" }, { label: "red" }] }] });
    return say2("Asked.");
  }
  say2(/^\\[cbase workflow /m.test(text) ? "STEP DONE" : "MACHINE RESULT");` });

function newWorkflow(ws, nodes) {
  const now = Date.now();
  const all = [{ id: "s", type: "start", title: "Start" }, ...nodes, { id: "e", type: "end", title: "End" }];
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name: "Nightly", createdAt: now, updatedAt: now, graph: {
    nodes: all, edges: all.slice(1).map((n, i) => ({ from: all[i].id, to: n.id })) } });
  return store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
}
function jobAt(chat) {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const now = Date.now();
  const raw = { id: crypto.randomUUID(), workspaceId: chat.workspaceId, instructions: "look around", cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: now };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, now) });
  store.updateChat(chat.id, { jobId: raw.id, title: "Nightly", titled: 1 });
  return store.getScheduledJob(raw.id);
}
const post = (base, chatId, sub, body) => json(`${base}/api/chats/${chatId}/${sub}`, { method: "POST", body: JSON.stringify(body) });
const prompts = (root) => readJsonl(path.join(root, "prompts.jsonl")).map((x) => x.text);

test("(1) an ask node waits: no arrival starts a turn, the step behind it runs once, the arrivals after it in their order", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, waitForQuiet }) => {
    const w = newWorkflow(ws, [{ id: "a1", type: "ask", title: "Color", text: "Which color?" }, { id: "n1", type: "instruction", title: "Step", text: "WORK" }]);
    const job = jobAt(store.getChat(chat.id));
    await post(base, chat.id, "workflow", { workflowId: w.id, text: "go", input: "go" });
    await waitForTruthy(() => store.getWorkflowRun(chat.id)?.status === "waiting", "the workflow waits");
    await waitForQuiet();
    const arrive = (cause) => deliverUserPrompt(store.getChat(chat.id), { prompt: `MACHINE-${cause}`, display: `MACHINE-${cause}`, cause });
    const order = ["message", "schedule", "wakeup", "event", "agent"];
    let l = null;
    for (const cause of order) {
      if (cause === "schedule") l = startRun(job, "hand").run;
      else assert.equal(arrive(cause).afterGate, true, `${cause}: waits for the human`);
      assert.equal(running.has(chat.id), false, `${cause}: a turn next to the gate`);
    }
    assert.deepEqual((pendingRunInputs.get(chat.id) || []).map((e) => e.cause), order);
    assert.equal(store.getWorkflowRun(chat.id).status, "waiting");
    await post(base, chat.id, "message", { text: "blue" });
    await waitForQuiet();
    const after = store.getWorkflowRun(chat.id);
    assert.equal(after.status, "done", after.note);
    const turns = prompts(root).map((t) => (/^\[cbase workflow /m.test(t) ? "step" : /MACHINE-(\w+)/.exec(t)?.[1] || "schedule")); // the occurrence's text is the job's own
    assert.deepEqual(turns, ["step", ...order], "the step first and once, then the arrivals in their order");
    assert.equal(store.getScheduledRun(l.id).status, "ok");
  }, { claude });
});

test("(2) a step holds at its question card: a job that comes due leaves card and notice open, the answer continues the step", async () => {
  await withAgentsServer(async ({ base, ws, chat, waitForQuiet }) => {
    const w = newWorkflow(ws, [{ id: "n1", type: "instruction", title: "Step", text: "ASK FIRST" }]);
    const job = jobAt(store.getChat(chat.id));
    await post(base, chat.id, "workflow", { workflowId: w.id, text: "go", input: "go" });
    await waitForTruthy(() => store.getWorkflowRun(chat.id)?.status === "waiting", "the step waits at its card");
    await waitForQuiet();
    const card = openAskOf(chat.id);
    assert.ok(card?.requestId, "the card is open");
    const bells = () => getMonitorEvents(0).filter((n) => n.chatId === chat.id && n.kind === "question" && !n.resolved).map((n) => n.requestId);
    assert.deepEqual(bells(), [card.requestId]);
    const l = startRun(job, "hand").run;
    await waitForQuiet();
    assert.equal(openAskOf(chat.id)?.requestId, card.requestId, "the card stays open");
    assert.deepEqual(bells(), [card.requestId], "and its notice");
    assert.equal(store.getScheduledRun(l.id).status, "open", "the occurrence waits");
    await post(base, chat.id, "ask-answer", { requestId: card.requestId, answers: [{ question: "Which color?", selected: ["blue"] }] });
    await waitForQuiet();
    assert.equal(store.getWorkflowRun(chat.id).status, "done", store.getWorkflowRun(chat.id).note);
    assert.equal(store.getScheduledRun(l.id).status, "ok", "then the occurrence ran");
  }, { claude });
});
