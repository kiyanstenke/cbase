// A scheduled occurrence whose work outlives its turn: the graph workflow its instructions name, and work a restart continues.
// Main seam: real server, real cbase MCP server, fake Claude (agent-harness.mjs). The occurrence starts the workflow of its chat
// and says "Started."; a step waits at gate "step" and answers "STEP DONE". No time window.
//
//   (1) foreground: the run stays open while the workflow works and closes `ok` with the workflow's last answer
//   (2) foreground: a cancelled workflow closes the run `aborted`, a failed one `error` with its reason, without a retry
//   (3) restart with the workflow in the background: the run stays open and closes with the answer to the completion notice
//   (4) restart, unit of scheduledAtStart: what goes on stays open, what does not ends "Server restarted" or with its workflow
//   (5) background: a stopped workflow closes the run `aborted`, one that never ran `error` with its reason, also after a restart;
//       one the agent stopped itself in the occurrence's turn leaves the agent's answer, one of a later turn does not count
//   (6) a standing watch (persistent monitor) holds no run open: neither a plain one nor one that waited for a workflow
//   (7) restart, each kind of surviving work alone keeps the run open, and a workflow that ended meanwhile closes it
//   (8) restart with two begun runs: the interrupted turn belongs to the one that began last, the other waits for its work
//
// Counter-tests (each run once):
//   scheduled/run.js scheduledEndHook without `startOpen(ownStart(run))`               => (1) and (2) red (closed as "Started.")
//   server.js: observers without scheduledWorkflowSeen                                  => (1) and (2) red (stays open)
//   scheduled/run.js workflowOutcome always `{ resultText }`                            => (2) red (ok)
//   scheduled/tick.js: without workGoesOn                                               => (3) and (4) red ("Server restarted")
//   scheduled/tick.js: `continue` without waitForWork                                   => (3) and (4) red (stays open)
//   scheduled/run.js outcomeOf without the background starts                             => (5) red (ok)
//   scheduled/run.js: backgroundWork instead of endingWork                               => (6) red (stays open)
//   server.js: without scheduledTurnEnd / without scheduledWorkEmpty                     => (6) red (stays open)
//   scheduled/tick.js workGoesOn: one line less / without closeWithWorkflow              => (7) red ("Server restarted")
//   scheduled/tick.js: without `last.get(…) === l` / run.js runOfTheTurns without `!waiting(l)`  => (8) red (the wrong run closes)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { startMonitor, stopMonitor } from "../electron/server/runs/monitors.js";
import { createOutputLocation } from "../electron/server/runs/outputs.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { scheduledEndHook, scheduledWorkEnd, startRun } from "../electron/server/scheduled/run.js";
import { scheduledAtStart } from "../electron/server/scheduled/tick.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { stopGraphStart } from "../electron/server/workflows/graph-start.js";

const claude = fakeClaude({ main: `
  const say2 = (t) => { say({ type: "assistant", message: { id: "m-" + turn, content: [{ type: "text", text: t }] } }); finished(); say({ type: "result", result: t, session_id: "main" }); };
  if (text.startsWith("<task-notification>")) return say2("Evaluated");
  if (/^\\[cbase workflow /m.test(text)) { await gate("step"); return say2("STEP DONE"); }
  const args = { workflow: "nightly", input: "go", background: String(arg("--append-system-prompt")).includes("BACKGROUND") };
  say({ type: "assistant", message: { id: "a-" + turn, content: [{ type: "tool_use", id: "toolu_" + turn, name: "mcp__cbase__cbase_workflow_start", input: args }] } });
  let t = "";
  try { t = textOf(await mcpCall("cbase_workflow_start", args)); } catch (e) { t = "ERROR " + (e && e.message ? e.message : String(e)); }
  say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_" + turn, content: t }] } });
  say2("Started.");` });

function newWorkflow(ws, name = "Nightly") {
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name, createdAt: now, updatedAt: now, graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "n1", type: "instruction", title: "Step", text: "WORK" }, { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "n1" }, { from: "n1", to: "e" }],
  } });
  return store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
}
function jobAt(chat, instructions = "/workflow:nightly") {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const now = Date.now();
  const raw = { id: crypto.randomUUID(), workspaceId: chat.workspaceId, instructions, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: now };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, now) });
  store.updateChat(chat.id, { jobId: raw.id, title: "Nightly", titled: 1 });
  return store.getScheduledJob(raw.id);
}
const run = (id) => store.getScheduledRun(id);
const cancel = (base, chatId) => json(`${base}/api/chats/${chatId}/workflow/cancel`, { method: "POST", body: "{}" });

test("(1) foreground: the run lasts as long as the workflow and carries its last answer", async () => {
  await withAgentsServer(async ({ ws, chat, gate, waitForQuiet }) => {
    newWorkflow(ws);
    const l = startRun(jobAt(chat), "hand").run;
    await gate.reached("step");
    assert.equal(run(l.id).status, "open", `closed while the workflow works: ${JSON.stringify(run(l.id))}`);
    gate.open("step");
    await waitForQuiet();
    const end = run(l.id);
    assert.equal(end.status, "ok", JSON.stringify(end));
    assert.equal(end.short, "STEP DONE");
  }, { claude });
});

test("(2) foreground: cancelled => aborted, failed => error with the reason, no retry", async () => {
  await withAgentsServer(async ({ base, ws, chat, gate, waitForQuiet }) => {
    const w = newWorkflow(ws);
    const job = jobAt(chat);
    const a = startRun(job, "hand").run;
    await gate.reached("step");
    await cancel(base, chat.id);
    await waitForQuiet();
    assert.equal(run(a.id).status, "aborted");
    // The workflow is deleted while its step works: the driver ends the run as failed.
    const b = startRun(store.getScheduledJob(job.id), "hand").run;
    await waitForTruthy(() => store.openForegroundStart(chat.id) === null && store.workflowOpen(store.getWorkflowRun(chat.id)), "the second workflow works");
    assert.equal(run(b.id).status, "open");
    store.deleteWorkflow(w.id);
    gate.open("step");
    await waitForQuiet();
    const end = run(b.id);
    assert.equal(end.status, "error", JSON.stringify(end));
    assert.equal(end.error, store.getWorkflowRun(chat.id).note);
    assert.equal(store.getScheduledJob(job.id).retryAt, 0, "no retry: the occurrence had its effect");
  }, { claude });
});

test("(3) restart: the run waits for the background workflow the restart continues, then closes with the answer to its notice", async () => {
  await withAgentsServer(async ({ base, ws, chat, gate, crash, db }) => {
    // Over the routes: the server is a process of its own.
    const flow = await json(`${base}/api/workspaces/${ws.id}/workflows`, { method: "POST", body: JSON.stringify({ name: "Nightly" }) });
    await json(`${base}/api/workspaces/${ws.id}/workflows/${flow.id}`, { method: "PUT", body: JSON.stringify({ run: { doneAll: false }, graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "n1", type: "instruction", title: "Step", text: "WORK" }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "n1" }, { from: "n1", to: "e" }],
    } }) });
    const job = await json(`${base}/api/workspaces/${ws.id}/scheduled`, { method: "POST", body: JSON.stringify({
      name: "Nightly", instructions: "/workflow:nightly BACKGROUND", cadence: "daily", plan: { clockTime: "22:00" }, timeZone: "Europe/Berlin", provider: "claude", model: chat.model, permissionMode: "bypassPermissions" }) });
    const id = job.id || job.job?.id;
    await json(`${base}/api/workspaces/${ws.id}/scheduled/${id}/run`, { method: "POST", body: "{}" });
    await gate.reached("step");
    const read = db();
    const row = () => read.prepare("SELECT status, error, short FROM scheduled_runs WHERE job_id = ?").get(id);
    try {
      await waitForTruthy(async () => read.prepare("SELECT COUNT(*) AS n FROM active_runs WHERE kind = 'chat:schedule'").get().n === 0, "the occurrence turn is over");
      assert.equal(row().status, "open");
      await crash();
      assert.equal(row().status, "open", JSON.stringify(row()));
      gate.open("step");
      await waitForTruthy(() => read.prepare("SELECT status FROM workflow_runs").get()?.status === "done", "the workflow is done");
      await waitForTruthy(async () => (await json(`${base}/api/runs/active`)).quiet, "its notice is evaluated");
      assert.equal(row().status, "ok", JSON.stringify(row()));
      assert.equal(row().short, "Evaluated");
    } finally { read.close(); }
  }, { claude, childProcess: true });
});

test("(4) cleanup at the start: open work keeps the run, ended work closes it with its outcome, nothing left is \"Server restarted\"", async () => {
  await withAgentsServer(async ({ ws, chat }) => {
    const w = newWorkflow(ws);
    const job = jobAt(chat);
    const openRun = () => store.createScheduledRun({ jobId: job.id, workspaceId: ws.id, chatId: chat.id, startedAt: Date.now() - 1000, queuedAt: Date.now() - 1000 });
    const start = (fields) => store.createGraphStart({ id: `gs-${crypto.randomUUID()}`, chatId: chat.id, workflowId: w.id, workflowName: w.name, shortName: "nightly", ...fields });

    const none = openRun();
    scheduledAtStart();
    assert.equal(run(none.id).error, "Server neu gestartet");

    const z = start({ background: true, childChatId: null, status: "waiting_storage" });
    const background = openRun();
    scheduledAtStart();
    assert.equal(run(background.id).status, "open");
    scheduledWorkEnd({ chat, lastResponse: "Report" });
    assert.equal(run(background.id).short, "Report", "rebuilt: the end of work closes it");
    store.changeGraphStart(z.id, { status: "stopped", stoppedOf: "erase" });

    const lock = openRun();
    const y = start({ status: "waiting_lock" });
    scheduledAtStart();
    scheduledWorkEnd({ chat, lastResponse: "Started." });
    assert.equal(run(lock.id).status, "open", "its workflow is still to begin");
    store.changeGraphStart(y.id, { status: "dismissed", reason: "gone" });
    scheduledWorkEnd({ chat, lastResponse: "Started." });
    assert.equal(run(lock.id).error, "gone");
  }, { claude });
});

const START_TEXT = "/workflow:nightly BACKGROUND";
// Rows as an occurrence leaves them; `next` ends its turn (the next input of the chat), so that the following case stands alone.
const openRunIn = (ws, chat, job, ago = 0) => store.createScheduledRun({ jobId: job.id, workspaceId: ws.id, chatId: chat.id, startedAt: Date.now() - ago, queuedAt: Date.now() - ago });
const startIn = (chat, w, fields) => store.createGraphStart({ id: `gs-${crypto.randomUUID()}`, chatId: chat.id, workflowId: w.id, workflowName: w.name, shortName: "nightly", ...fields });
async function next(chat) {
  const t = Date.now();
  await waitForTruthy(() => Date.now() > t, "a new millisecond");
  store.addMessage(chat.id, "user", "next", Date.now());
  await waitForTruthy(() => Date.now() > t + 1, "a new millisecond");
}

test("(5) background: stopped by the human => aborted, never started => error with the reason; the agent's own stop leaves its answer", async () => {
  await withAgentsServer(async ({ ws, chat, gate, waitForQuiet }) => {
    const w = newWorkflow(ws);
    const job = jobAt(chat, START_TEXT);
    const l = startRun(job, "hand").run;
    await gate.reached("step");
    await waitForTruthy(() => !running.has(chat.id), "the occurrence's turn is over");
    assert.equal(run(l.id).status, "open");
    await stopGraphStart(store.getChat(chat.id), store.graphStartsOf(chat.id)[0].id, { from: "human" });
    await waitForQuiet();
    assert.equal(run(l.id).status, "aborted", JSON.stringify(run(l.id)));

    // Dismissed while it waited: nothing evaluates it, the end of work has only the interim text.
    const end = (id, resultText = "Started.") => scheduledEndHook({ chat: store.getChat(chat.id), cause: "schedule", inputs: [{ cause: "schedule", scheduledRun: id }], resultText });
    await next(chat);
    const a = openRunIn(ws, chat, job);
    const z = startIn(chat, w, { background: true, status: "waiting_lock" });
    end(a.id);
    assert.equal(run(a.id).status, "open");
    store.changeGraphStart(z.id, { status: "dismissed", reason: "gone" });
    scheduledWorkEnd({ chat, lastResponse: "Started." });
    assert.equal(run(a.id).status, "error", JSON.stringify(run(a.id)));
    assert.equal(run(a.id).error, "gone");
    assert.equal(store.getScheduledJob(job.id).retryAt, 0);

    await next(chat);
    const b = openRunIn(ws, chat, job);
    startIn(chat, w, { background: true, status: "stopped", stoppedOf: "agent" });
    const own = store.graphStartsOf(chat.id)[0];
    store.changeGraphStart(own.id, { stoppedOf: "agent" });
    end(b.id, "Not needed today.");
    assert.equal(run(b.id).status, "ok", JSON.stringify(run(b.id)));
    assert.equal(run(b.id).short, "Not needed today.");

    // After a restart the row says it; a workflow of a later turn is not this run's.
    await next(chat);
    const c = openRunIn(ws, chat, job);
    startIn(chat, w, { background: true, status: "dismissed", reason: "gone too" });
    await next(chat);
    const d = openRunIn(ws, chat, job);
    await next(chat);
    startIn(chat, w, { background: true, status: "dismissed", reason: "a later turn's" });
    scheduledAtStart();
    assert.equal(run(c.id).error, "gone too");
    assert.equal(run(d.id).error, "Server neu gestartet");
  }, { claude });
});

test("(6) a standing watch in the chat holds no run open, whether its work ends with a turn or without one", async () => {
  await withAgentsServer(async ({ ws, chat, gate, root }) => {
    newWorkflow(ws);
    const turnOver = () => waitForTruthy(() => !running.has(chat.id) && !pendingRunInputs.get(chat.id)?.length, "no turn runs");
    // The watch never becomes quiet, so the test waits for the run's own end - or for the turn after which it had to be there.
    const watch = startMonitor(chat.id, { command: "sleep 600", description: "watch", persistent: true },
      { cwd: root, env: process.env, instance: null, meta: {}, outputLocation: createOutputLocation(chat.id), deliver: () => {} });
    try {
      const job = jobAt(chat, START_TEXT);
      const a = startRun(job, "hand").run;
      await gate.reached("step");
      await turnOver();
      assert.equal(run(a.id).status, "open", "its workflow works");
      gate.open("step");
      await waitForTruthy(() => store.listMessages(chat.id).some((m) => m.role === "assistant" && m.text === "Evaluated"), "the notice is evaluated");
      await turnOver();
      assert.equal(run(a.id).status, "ok", JSON.stringify(run(a.id)));
      assert.equal(run(a.id).short, "Evaluated");

      // Work that ends without a turn: a workflow that waits and is stopped by the agent brings no notice.
      await next(chat);
      const b = openRunIn(ws, chat, job);
      const z = startIn(chat, { id: "wf", name: "Nightly" }, { background: true, status: "waiting_lock" });
      scheduledEndHook({ chat: store.getChat(chat.id), cause: "schedule", inputs: [{ cause: "schedule", scheduledRun: b.id }], resultText: "Started." });
      assert.equal(run(b.id).status, "open");
      await stopGraphStart(store.getChat(chat.id), z.id, { from: "agent" });
      await new Promise((r) => setImmediate(r)); // behind the microtask of the end of work
      assert.equal(run(b.id).status, "aborted", JSON.stringify(run(b.id)));

      const plain = openRunIn(ws, chat, job);
      scheduledEndHook({ chat: store.getChat(chat.id), cause: "schedule", inputs: [{ cause: "schedule", scheduledRun: plain.id }], resultText: "Looked." });
      assert.equal(run(plain.id).short, "Looked.", "nothing else is open");
    } finally { stopMonitor(chat.id, watch.taskId, { through: "human" }); }
  }, { claude });
});

test("(7) restart: every kind of work that goes on keeps the run open by itself, a workflow that ended meanwhile closes it", async () => {
  await withAgentsServer(async ({ ws, chat }) => {
    const w = newWorkflow(ws);
    const job = jobAt(chat);
    const WORK = {
      "a parked subagent": () => {
        store.rememberSubagent(chat.id, { agentId: "a1", state: "parked", parkedUntil: Date.now() + 3_600_000 });
        return () => store.deleteSubagents(chat.id);
      },
      "a dynamic workflow": () => {
        store.createDynRun({ runId: "wf_abcdef", taskId: "wabc", chatId: chat.id, name: "x", meta: {}, scriptPath: "", outputPath: "" });
        return () => store.deleteDynRuns(chat.id);
      },
      "a notice in the queue": () => {
        pendingRunInputs.set(chat.id, [{ id: "e1", prompt: "n", display: "n", cause: "agent" }]);
        return () => pendingRunInputs.delete(chat.id);
      },
      "the owed notice of a dynamic workflow": () => {
        store.createDynRun({ runId: "wf_abcdeg", taskId: "wabd", chatId: chat.id, name: "x", meta: {}, scriptPath: "", outputPath: "" });
        store.endDynRun("wf_abcdeg", { status: "finished", noticeOwed: true });
        return () => store.deleteDynRuns(chat.id);
      },
      "the owed notice of a background workflow": () => {
        const child = store.createChat({ id: crypto.randomUUID(), workspaceId: ws.id, createdAt: Date.now(), updatedAt: Date.now() });
        const flow = store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: child.id, workflowId: w.id, workflowName: w.name, workspaceId: ws.id });
        const z = startIn(chat, w, { background: true, childChatId: child.id, status: "started" });
        store.changeGraphStart(z.id, { runId: flow.id });
        store.updateWorkflowRun(child.id, { status: "done" });
        return () => store.changeGraphStart(z.id, { stoppedOf: "erase" });
      },
    };
    for (const [what, begin] of Object.entries(WORK)) {
      await next(chat);
      const l = openRunIn(ws, chat, job);
      const remove = begin();
      scheduledAtStart();
      const then = run(l.id);
      remove(); // before the assertion: nothing after it would ever see quiet otherwise
      assert.equal(then.status, "open", `${what}: ${JSON.stringify(then)}`);
      scheduledWorkEnd({ chat, lastResponse: "Report" });
      assert.equal(run(l.id).short, "Report", what);
    }
    for (const [status, expected] of [["done", { status: "ok", error: "" }], ["failed", { status: "error", error: "broke" }], ["cancelled", { status: "aborted", error: "" }]]) {
      await next(chat);
      const l = openRunIn(ws, chat, job);
      const flow = store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: chat.id, workflowId: w.id, workflowName: w.name, workspaceId: ws.id });
      startIn(chat, w, { status: "started" });
      store.changeGraphStart(store.graphStartsOf(chat.id)[0].id, { runId: flow.id });
      store.updateWorkflowRun(chat.id, { status, note: status === "failed" ? "broke" : "" });
      scheduledAtStart();
      const { status: is, error } = run(l.id);
      assert.deepEqual({ status: is, error }, expected, status);
    }
  }, { claude });
});

test("(8) restart with two begun runs: the interrupted turn is that of the run that began last, the earlier one waits for its work", async () => {
  await withAgentsServer(async ({ ws, chat }) => {
    const job = jobAt(chat);
    const first = openRunIn(ws, chat, job, 2000);
    const second = openRunIn(ws, chat, job, 1000);
    store.setActiveRun(chat.id, { kind: "chat:schedule", prompt: "go" });
    scheduledAtStart();
    assert.deepEqual([run(first.id).status, run(second.id).status], ["open", "open"]);
    store.clearActiveRun(chat.id);
    scheduledEndHook({ chat: store.getChat(chat.id), cause: "schedule", inputs: [], resultText: "Second" }); // the resumed turn carries no inputs
    assert.equal(run(second.id).short, "Second", JSON.stringify([run(first.id), run(second.id)]));
    assert.equal(run(first.id).status, "open");
    scheduledWorkEnd({ chat, lastResponse: "First" });
    assert.equal(run(first.id).short, "First");
  }, { claude });
});
