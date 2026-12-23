// A scheduled occurrence whose work outlives its turn: the graph workflow its instructions name, and work a restart continues.
// Main seam: real server, real cbase MCP server, fake Claude (agent-harness.mjs). The occurrence starts the workflow of its chat
// and says "Started."; a step waits at gate "step" and answers "STEP DONE". No time window.
//
//   (1) foreground: the run stays open while the workflow works and closes `ok` with the workflow's last answer
//   (2) foreground: a cancelled workflow closes the run `aborted`, a failed one `error` with its reason, without a retry
//   (3) restart with the workflow in the background: the run stays open and closes with the answer to the completion notice
//   (4) restart, unit of scheduledAtStart: what goes on stays open, what does not ends "Server restarted" or with its workflow
//
// Counter-tests (each run once):
//   scheduled/run.js scheduledEndHook without `startOpen(ownStart(run))`               => (1) and (2) red (closed as "Started.")
//   server.js: observers without scheduledWorkflowSeen                                  => (1) and (2) red (stays open)
//   scheduled/run.js workflowOutcome always `{ resultText }`                            => (2) red (ok)
//   scheduled/tick.js: without workGoesOn                                               => (3) and (4) red ("Server restarted")
//   scheduled/tick.js: `continue` without waitForWork                                   => (3) and (4) red (stays open)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { scheduledWorkEnd, startRun } from "../electron/server/scheduled/run.js";
import { scheduledAtStart } from "../electron/server/scheduled/tick.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";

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
