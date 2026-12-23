// What a graph-workflow start promises must hold when something ends in between: a turn parked at the limit, a creation, the
// server itself. One start out of the storage wait per pass, no leftovers of a creation the server did not survive, every end and
// every dismissal reported exactly once, no bell that rings forever, no archived chat that comes back by itself.
//
// Seam: `withAgentsServer`; the rows are placed through the store in the state the interruption leaves behind, the restart is a
// real one (in-process; the wait bell in a server process of its own, because the memory of an in-process restart survives).
//
// Counter-tests (each run once):
//   - graph-background.js runEnds: hint only for a row that had been waiting                     => "dismissed after the call" red
//   - graph-start.js: `inCall` never set                                                         => "dismissed inside the call" red
//   - server.js: graphLimitCancelHook out of "workflow-end"                                      => "parked start turn" red
//   - chats/archive.js: without openForegroundStart                                               => "archive" red
//   - graph-start.js graphCandidates: `return redeem(z)`                                         => "one per pass" red
//   - graph-start.js worktreeCreateStart: `left` always null                                     => "half-created" red (dismissed)
//   - workflows/worktree.js: `--force` once                                                      => "half-created" red
//   - server.js: without graphEndsRestartGrace                                                   => "end without a notice" red
//   - graph-background.js noticeStands always false                                              => "notice without its file" red
//   - runs/queue.js noticeStands without the look into the queue                                 => "notice still in the queue" red (twice)
//   - graph-background.js endsUnreported without "dismissed"                                     => "ended around its worktree" red
//   - graph-start.js: without halfCreatedAway in graphStartsRestartGrace / in `change`           => "ended around its worktree" red
//   - runs/do-run.js: an await before setActiveRun (it stood behind the gate)                     => "in the same step" red
//   - server.js: without graphWaitsAtStart                                                       => "wait bell" red
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";
import { restartGraceCycles } from "../electron/server/server.js";
import * as store from "../electron/server/store.js";
import { cancelAutoContinue } from "../electron/server/runs/auto-continue.js";
import { archiveOpenWork } from "../electron/server/chats/archive.js";
import { isCompletionNotice } from "../electron/server/runs/completionNotice.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { pendingRunInputs } from "../electron/server/runs/state.js";
import { graphCompletionNotice } from "../electron/server/workflows/graph-background.js";
import { childChatCreate, wakeGraphStarts, worktreesBeingCreated } from "../electron/server/workflows/graph-start.js";
import { createGraphWorktree } from "../electron/server/workflows/worktree.js";
import { locationForProject, worktreeRoot } from "../electron/server/runs/runtime-location.js";

Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Test",
  GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "test@example.com",
  GIT_CONFIG_KEY_2: "init.defaultBranch", GIT_CONFIG_VALUE_2: "main",
});
const git = (args, cwd) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}: ${r.stderr}`);
  return r.stdout.trim();
};

const MAIN = `
  const step = /^\\[cbase workflow /m.test(String(text));
  const g = text.indexOf("GS[");
  if (g >= 0 && !step) {
    const gtag = text.slice(g + 3, text.indexOf("]:", g));
    const args = JSON.parse(text.slice(text.indexOf("]:", g) + 2, text.indexOf("§", g)));
    say({ type: "assistant", message: { id: "a-" + gtag + "-" + turn, content: [{ type: "tool_use", id: "toolu_" + gtag, name: "mcp__cbase__cbase_workflow_start", input: args }] } });
    let t = "";
    try { const r = await mcpCall("cbase_workflow_start", args); t = (r.result && r.result.isError ? "ERROR " : "") + textOf(r); }
    catch (e) { t = "ERROR " + (e && e.message ? e.message : String(e)); }
    fs.appendFileSync(path.join(LOCATION, "gs-" + gtag + ".jsonl"), JSON.stringify({ t }) + "\\n");
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_" + gtag, content: t }] } });
  }
  finished();
  say({ type: "result", result: step ? "STEP DONE" : "Started.", session_id: "s-main" });`;
const claude = fakeClaude({ main: MAIN });

const GRAPH = {
  nodes: [{ id: "s", type: "start", title: "Start" }, { id: "n1", type: "instruction", title: "Step", text: "WORK" }, { id: "e", type: "end", title: "End" }],
  edges: [{ from: "s", to: "n1" }, { from: "n1", to: "e" }],
};
function newWorkflow(ws, name, projectId = null) {
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, projectId, name, createdAt: now, updatedAt: now, graph: GRAPH });
  return store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
}
// A project whose folder is a repo — `commit: false`: initialised but without a commit, so every creation of a worktree fails.
async function projectChat(base, ws, root, { name = "Checkout", commit = true } = {}) {
  const projPath = path.join(root, "workspace", name.toLowerCase());
  const project = await json(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name, path: projPath }) });
  fs.mkdirSync(projPath, { recursive: true });
  fs.writeFileSync(path.join(projPath, "a.txt"), "one\n");
  git(["init", "-q"], projPath);
  if (commit) { git(["add", "-A"], projPath); git(["commit", "-qm", "start"], projPath); }
  const chat = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({
    workspaceId: ws.id, projectId: project.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions",
  }) });
  await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: `Project ${name}` }) });
  return { project, projPath, chat: store.getChat(chat.id) };
}
const row = (chat, w, fields) => store.createGraphStart({
  id: `gs-${crypto.randomUUID()}`, chatId: chat.id, workflowId: w.id, workflowName: w.name, shortName: "x", input: "go", ...fields });
const backgroundRow = (chat, w, fields) => row(chat, w, { background: true, childChatId: childChatCreate(chat, w).id, ...fields });
const inState = (id, status) => waitForTruthy(() => { const z = store.graphStart(id); return z?.status === status ? z : null; }, `row ${id} -> ${status}`);
const runFinished = (runId) => waitForTruthy(() => { const r = store.getWorkflowRunById(runId); return r && !store.workflowOpen(r) ? r : null; }, `run ${runId} finished`);
const graphHints = (chatId) => store.openHints(chatId).filter((h) => h.source === "graph-workflow").map((h) => h.text);
const notices = (chatId, startId) => store.listMessages(chatId).filter((m) => m.role === "user" && isCompletionNotice(m.text) && m.text.includes(`<task-id>${startId}</task-id>`));
// The restart including its grace pass (interrupted turns, queue, graph starts and ends have had their turn).
const restartNow = async (restart) => {
  process.env.CBASE_RESTART_GRACE_MS = "0";
  const before = restartGraceCycles();
  await restart();
  await waitForTruthy(() => restartGraceCycles() > before, "the restart's grace pass");
};

test("dismissed after the call: a start whose worktree cannot be created after a restart reaches the orchestrator as ONE hint; dismissed inside the call only the tool result says it", async () => {
  await withAgentsServer(async ({ base, ws, root, restart, waitForQuiet }) => {
    const { project, chat } = await projectChat(base, ws, root, { commit: false });
    const w = newWorkflow(ws, "No Commit", project.id);
    const text = `Go GS[a]:{"workflow":"no-commit","input":"one","background":true,"worktree":true}§`;
    deliverUserPrompt(chat, { prompt: text, display: text, cause: "user", announcement: { id: "ann", workflows: [{ workflowId: w.id, shortName: "no-commit", name: w.name }], attachments: [] } });
    const [{ t }] = await waitForTruthy(() => { const z = readJsonl(path.join(root, "gs-a.jsonl")); return z.length ? z : null; }, "tool result");
    assert.equal(JSON.parse(t).start.state, "dismissed", t);
    await waitForQuiet();
    assert.deepEqual(graphHints(chat.id), [], "dismissed inside the call: said by the tool result, not once more");

    const z = backgroundRow(chat, w, { worktree: true, status: "earmarked" });
    await restartNow(restart);
    await inState(z.id, "dismissed");
    await waitForQuiet();
    const hints = graphHints(chat.id);
    assert.equal(hints.length, 1, JSON.stringify(hints));
    assert.match(hints[0], /No Commit/);
  }, { claude });
});

test("parked start turn: discarding its continuation dismisses the workflow it had earmarked; the row of a compaction does not", async () => {
  await withAgentsServer(async ({ ws, chat }) => {
    const w = newWorkflow(ws, "Parked");
    const z = row(chat, w, { status: "earmarked" });
    store.setPendingResume(chat.id, { kind: "compact", dueAt: Date.now() + 3_600_000 });
    assert.equal(cancelAutoContinue(chat.id), true);
    assert.equal(store.graphStart(z.id).status, "earmarked", "a compaction is not the turn");
    store.setPendingResume(chat.id, { kind: "run", prompt: "go", dueAt: Date.now() + 3_600_000 });
    assert.equal(cancelAutoContinue(chat.id, { note: "cancelled" }), true);
    const after = store.graphStart(z.id);
    assert.equal(after.status, "dismissed");
    assert.match(after.reason, /Parked/);
    assert.equal(store.openForegroundStart(chat.id), null, "the chat is free for another workflow");
  }, { claude });
});

test("archive: a chat whose workflow is accepted but not begun is not archived", async () => {
  await withAgentsServer(async ({ base, ws, chat }) => {
    const z = row(chat, newWorkflow(ws, "Waits"), { status: "waiting_lock", reason: "waiting" });
    assert.deepEqual(archiveOpenWork(chat.id).map((o) => o.reason), ["workflow"]);
    const res = await fetch(`${base}/api/chats/${chat.id}/archive`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archived: true }) });
    assert.equal(res.status, 409);
    store.changeGraphStart(z.id, { status: "stopped", stoppedOf: "human" });
    assert.deepEqual(archiveOpenWork(chat.id), []);
  }, { claude });
});

test("one per pass: of two starts with a worktree waiting for storage only the oldest begins, the next pass takes the second", async () => {
  await withAgentsServer(async ({ base, ws, root }) => {
    const { project, chat } = await projectChat(base, ws, root);
    const w = newWorkflow(ws, "Two Trees", project.id);
    const [a, b] = [1, 2].map((n) => backgroundRow(chat, w, { worktree: true, status: "waiting_storage", createdAt: Date.now() + n }));
    wakeGraphStarts();
    assert.equal(store.graphStart(a.id).status, "earmarked", "the oldest creates its worktree");
    assert.equal(store.graphStart(b.id).status, "waiting_storage", "the second waits for the next pass");
    await runFinished((await inState(a.id, "started")).runId);
    const zb = await inState(b.id, "started"); // the end of the first run wakes the queue
    await runFinished(zb.runId);
  }, { claude });
});

test("half-created: folder, branch and registration of a creation the server did not survive go, the start begins with a fresh worktree", async () => {
  await withAgentsServer(async ({ base, ws, root, restart }) => {
    const { project, projPath, chat } = await projectChat(base, ws, root);
    const z = backgroundRow(chat, newWorkflow(ws, "Again", project.id), { worktree: true, status: "earmarked" });
    // The server ends after `git worktree add` and before the path is stored; a git killed with it leaves its lock behind.
    const info = await createGraphWorktree({ startId: z.id, project, root: worktreeRoot(locationForProject(project.id), undefined),
      plan: (p) => store.changeGraphStart(z.id, { worktreeInfo: JSON.stringify(p) }) });
    git(["worktree", "lock", "--reason", "initializing", info.dir], projPath);
    fs.writeFileSync(path.join(info.dir, "leftover.txt"), "half\n");
    await restartNow(restart);
    const started = await waitForTruthy(() => { const r = store.graphStart(z.id); return r.status === "earmarked" ? null : r; }, "the start is decided");
    assert.equal(started.status, "started", started.reason);
    assert.equal(started.worktreePath, info.dir);
    assert.ok(!fs.existsSync(path.join(info.dir, "leftover.txt")), "nothing of the half creation is left");
    assert.equal((await runFinished(started.runId)).status, "done");
    await waitForTruthy(() => store.graphStart(z.id).worktreePath === "", "the unchanged worktree is removed at the end");
    assert.deepEqual(git(["branch", "--format=%(refname:short)"], projPath).split("\n"), ["main"]);
  }, { claude });
});

test("ended around its worktree: a start that is dismissed or stopped while its worktree is created or checked leaves neither folder nor branch, and is told once", async () => {
  await withAgentsServer(async ({ base, ws, root, restart, waitForQuiet }) => {
    const { project, projPath, chat } = await projectChat(base, ws, root);
    const w = newWorkflow(ws, "Around", project.id);
    const create = (z, plan = null) => createGraphWorktree({ startId: z.id.slice(3), project, root: worktreeRoot(locationForProject(project.id), undefined), plan });
    const planned = (z) => create(z, (p) => store.changeGraphStart(z.id, { worktreeInfo: JSON.stringify(p) }));
    // The server fell while the worktree of the dismissed start was being checked.
    const dismissed = backgroundRow(chat, w, { worktree: true, status: "dismissed", reason: "gone" });
    const a = await create(dismissed);
    store.changeGraphStart(dismissed.id, { worktreePath: a.dir, worktreeInfo: JSON.stringify(a) });
    // The human stopped the start while its worktree was being created, then the server fell.
    const stopped = backgroundRow(chat, w, { worktree: true, status: "earmarked" });
    const b = await planned(stopped);
    store.changeGraphStart(stopped.id, { status: "stopped", stoppedOf: "human" });
    // The server fell in the middle of the creation, and the start cannot begin any more: its workflow is gone.
    const orphan = backgroundRow(chat, w, { worktree: true, status: "earmarked" });
    const c = await planned(orphan);
    store.deleteWorkflow(w.id);
    await restartNow(restart);
    await waitForQuiet();
    await waitForTruthy(() => worktreesBeingCreated(project.id) === 0, "what the creations left is being removed");
    assert.deepEqual([b, c].map((i) => fs.existsSync(i.dir)), [false, false], "nothing of the creations is left");
    await waitForTruthy(() => !fs.existsSync(a.dir), "the checked worktree goes");
    await waitForTruthy(() => graphHints(chat.id).some((h) => h.includes("gone")), "its hint");
    await restartNow(restart);
    await waitForQuiet();
    assert.equal(git(["branch", "--format=%(refname:short)"], projPath), "main", "no branch is left");
    assert.equal(graphHints(chat.id).filter((h) => h.includes("gone")).length, 1, JSON.stringify(graphHints(chat.id)));
    assert.equal(notices(chat.id, stopped.id).length, 1, "the stopped one is reported once");
    assert.equal(store.graphStart(orphan.id).status, "dismissed");
    assert.deepEqual([stopped, orphan].map((z) => store.graphStart(z.id).worktreeInfo), ["", ""], "the plans fall with what they named");
  }, { claude });
});

// A background run whose end the last server life did not report any more.
function endedRun(chat, w) {
  const z = backgroundRow(chat, w, { status: "earmarked" });
  const run = store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: z.childChatId, workflowId: w.id, workflowName: w.name, workspaceId: chat.workspaceId });
  store.changeGraphStart(z.id, { status: "started", runId: run.id });
  store.updateWorkflowRun(z.childChatId, { status: "done" });
  return store.graphStart(z.id);
}

test("end without a notice: a run that ended while the server fell is reported after the restart, exactly once over every further one; a notice without its file is not sent twice", async () => {
  await withAgentsServer(async ({ ws, chat, restart, waitForQuiet }) => {
    const orch = store.getChat(chat.id);
    const w = newWorkflow(ws, "Unreported");
    const lost = endedRun(orch, w);
    const told = endedRun(orch, w);
    store.addMessage(chat.id, "user", graphCompletionNotice(told, { status: "completed" }), Date.now(), null, "agent");
    await restartNow(restart);
    await waitForQuiet();
    assert.equal(notices(chat.id, lost.id).length, 1, "reported after the restart");
    await restartNow(restart);
    await waitForQuiet();
    assert.equal(notices(chat.id, lost.id).length, 1, "exactly once");
    assert.equal(notices(chat.id, told.id).length, 1, "notice without its file: not sent twice");
  }, { claude });
});

test("a notice in the history has its turn: the turn is marked for the restart in the same step, before any gate is asked", async () => {
  await withAgentsServer(async ({ chat, waitForQuiet }) => {
    deliverUserPrompt(store.getChat(chat.id), { prompt: "NOTICE", display: "NOTICE", cause: "agent" });
    const marked = store.listActiveRuns().find((r) => r.chatId === chat.id);
    assert.ok(store.listMessages(chat.id).some((m) => m.text === "NOTICE"));
    await waitForQuiet();
    assert.equal(marked?.prompt, "NOTICE");
    assert.equal(marked.kind, "chat:agent");
    assert.deepEqual(store.listActiveRuns(), []);
  }, { claude });
});

test("end without a notice, the notice still in the queue: it is not sent a second time", async () => {
  await withAgentsServer(async ({ ws, chat, restart }) => {
    const z = endedRun(store.getChat(chat.id), newWorkflow(ws, "Queued"));
    const text = graphCompletionNotice(z, { status: "completed" });
    store.replaceRunInputs(chat.id, [{ id: crypto.randomUUID(), prompt: text, display: text, attachments: [], cause: "agent", causeSpecified: "agent", silent: false }]);
    store.setPendingResume(chat.id, { kind: "run", prompt: "", dueAt: Date.now() + 3_600_000 }); // parked: the queue waits behind it
    await restartNow(restart);
    const queued = (pendingRunInputs.get(chat.id) || []).filter((e) => e.display.includes(z.id)).length;
    pendingRunInputs.delete(chat.id); // before the assertion: nothing after it would ever see quiet otherwise
    store.clearPendingResume(chat.id);
    assert.equal(queued, 1);
  }, { claude });
});

test("wait bell: after the server fell, the answer settles the bell of the question; it rang once", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, crash, db }) => {
    const flow = await json(`${base}/api/workspaces/${ws.id}/workflows`, { method: "POST", body: JSON.stringify({ name: "Color Choice" }) });
    await json(`${base}/api/workspaces/${ws.id}/workflows/${flow.id}`, { method: "PUT", body: JSON.stringify({ run: { doneAll: false }, graph: {
      nodes: [GRAPH.nodes[0], { id: "a1", type: "ask", title: "Color", text: "Which color?" }, GRAPH.nodes[1], GRAPH.nodes[2]],
      edges: [{ from: "s", to: "a1" }, { from: "a1", to: "n1" }, { from: "n1", to: "e" }],
    } }) });
    const send = (chatId, text) => json(`${base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text }) });
    await send(chat.id, `/workflow:color-choice GS[a]:{"workflow":"color-choice","input":"go","background":true}§`);
    const bells = async () => (await json(`${base}/api/services/events`)).events.filter((e) => String(e.requestId || "").startsWith("graph:"));
    const [bell] = await waitForTruthy(async () => { const b = await bells(); return b.length ? b : null; }, "the bell rings");
    assert.ok(!bell.resolved);
    await waitForTruthy(async () => (await json(`${base}/api/runs/active`)).quiet, "quiet before the crash");
    await crash();
    assert.ok(!(await bells())[0].resolved, "the question is still open");
    await send(bell.chatId, "blue");
    const read = db();
    try {
      await waitForTruthy(() => read.prepare("SELECT status FROM workflow_runs WHERE chat_id = ?").get(bell.chatId)?.status === "done", "run done");
    } finally { read.close(); }
    const after = await bells();
    assert.equal(after.length, 1, "no second bell for the same wait");
    assert.equal(after[0].resolved, true, "the answered question no longer rings");
    await waitForTruthy(async () => (await json(`${base}/api/runs/active`)).quiet, "quiet at the end");
  }, { claude, childProcess: true });
});
