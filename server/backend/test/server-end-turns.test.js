// An end of the server is not a finished run — and what a restart runs again is the turn that was running, not the first one of its
// process (runs/active-turn.js, the server-end branch of runs/do-run.js).
//   (1) Crash in the SECOND turn of a process (the message was handed over at the result): the restart runs the second message in
//       the session, the first one's answer stays and is not made again.
//   (2) Server end in the second turn with a third message waiting: the row names the second turn, the third stays in the queue,
//       nothing is reported as an end (hooks, push), a message arriving now waits too. After the restart: second, then third.
//   (3) Codex killed after its first text: it closes with a `result` event all the same — the turn is unfinished. The same in a second
//       turn, after a first that was completed.
//   (4) A child chat interrupted by the server's end reports nothing to its parent; its report comes once, after the restart.
//   (5) An input picked up in the middle of the turn is added to the row; a row of the old shape (no `turn_after`) reads as before.
//   (6) A turn that is through, its process standing only for a background command: killed at the server's end it is a clean end, not
//       an error (a scheduled run would be repeated). A turn whose last result was an error stays one.
//   (7) A notice that arrives while the process waits begins a turn: the row names it, and it is what the restart runs again.
//   (8) A graph step that waits for its subagent is not through: the row stays.
//   (9) The interrupted turn pushes no "answer ready", and the silent hint it carried is carried again by the repetition.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { startChildChat } from "../electron/server/chats/child-chats.js";
import { runInputsRestartGrace } from "../electron/server/runs/auto-continue.js";
import { setTurnCompletion } from "../electron/server/runs/do-run.js";
import { observeHooks } from "../electron/server/runs/hooks.js";
import { handOver } from "../electron/server/runs/active-turn.js";
import { depositHint } from "../electron/server/runs/hints.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { runWaiting } from "../electron/server/runs/state.js";
import { resumeInterruptedWork } from "../electron/server/runs/resume.js";
import { serverEndMarkerForTest } from "../electron/server/runs/server-end.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

// GATE:x holds the turn at gate x after its first text. BACKGROUND starts a command that outlives the turn, SUBAGENT a background
// agent (it stands at its gate), FAILS ends the turn with an error result.
const MAIN = `
  const sid = arg("--resume") || "s-" + process.pid;
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ pid: process.pid, resume: arg("--resume"), text }) + "\\n");
  say({ type: "system", subtype: "init", session_id: sid });
  const name = (text.match(/GATE:(\\w+)/) || [])[1];
  if (name) { say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "working " + name }] } }); await gate(name); }
  if (text.includes("BACKGROUND")) {
    say({ type: "assistant", session_id: sid, message: { content: [{ type: "tool_use", name: "Bash", id: "toolu_sh", input: { command: "npm run dev", run_in_background: true } }] } });
    say({ type: "system", subtype: "task_started", task_id: "sh-1", tool_use_id: "toolu_sh" });
  }
  if (text.includes("SUBAGENT")) await mcpCall("cbase_agent", { description: "aside", prompt: "look", run_in_background: true }, { "claudecode/toolUseId": "toolu_bg" });
  finished();
  if (text.includes("FAILS")) { say({ type: "result", subtype: "success", is_error: true, result: "API Error: 500", session_id: sid }); return; }
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "ANSWER " + text.trim().split("\\n").at(-1) }] } });
  say({ type: "result", result: "ok", session_id: sid });`;
const claude = fakeClaude({ main: MAIN, sub: `await gate("sub"); finished(); say({ type: "result", result: "FINDING", session_id: "sub-session" });`, oneshot: `respond('{"done": true, "yes": true, "note": "ok"}');` });

const send = (base, chatId, text) => json(`${base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text }) });
const last = (t) => t.text.trim().split("\n").at(-1);
const answers = (rows) => rows.filter((m) => m.role === "assistant").map((m) => m.text);

test("(1) crash in the second turn of a process: the restart repeats the second message, not the first", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const turns = () => readJsonl(path.join(root, "turns.jsonl"));
    await send(base, chat.id, "FIRST GATE:one");
    await ctx.gate.reached("one");
    assert.equal((await send(base, chat.id, "SECOND GATE:two")).queued, true);
    ctx.gate.open("one");
    await ctx.gate.reached("two");
    assert.equal(turns()[0].pid, turns()[1].pid, "one process, two turns");
    await ctx.crash();
    ctx.gate.open("two");
    await ctx.waitForLog(chat.id, (log) => answers(log).includes("ANSWER SECOND GATE:two"));
    await ctx.waitForQuiet();
    assert.deepEqual(turns().slice(2).map((t) => [t.resume, last(t)]), [[`s-${turns()[0].pid}`, "SECOND GATE:two"]]);
    const log = await json(`${base}/api/chats/${chat.id}/log`);
    assert.deepEqual(answers(log), ["working one", "ANSWER FIRST GATE:one", "working two", "ANSWER SECOND GATE:two"], "the first answer stays, the partial output of the second is gone");
  }, { claude, childProcess: true });
});

test("(2) server end in the second turn with a third message waiting: nothing ends, nothing is lost", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const turns = () => readJsonl(path.join(root, "turns.jsonl"));
    const queued = () => store.listRunInputs().filter((x) => x.chatId === chat.id).flatMap((x) => x.entries.map((e) => e.prompt));
    await send(base, chat.id, "FIRST GATE:one");
    await ctx.gate.reached("one");
    await send(base, chat.id, "SECOND GATE:two");
    ctx.gate.open("one");
    await ctx.gate.reached("two");
    await send(base, chat.id, "THIRD");
    const fired = [];
    setTurnCompletion(() => { fired.push("turnCompletion"); return null; }); // it dismisses an earmarked graph start after a failed turn
    const stop = observeHooks((e) => fired.push(e?.kind || e));
    try {
      serverEndMarkerForTest(true);
      process.kill(turns()[0].pid, "SIGKILL");
      await ctx.waitForTruthy(() => store.listMessages(chat.id).some((m) => m.role === "hint"), "the hint line");
      await ctx.waitForTruthy(async () => !(await json(`${base}/api/runs/active`)).runs, "run end");
      const row = store.listActiveRuns().find((r) => r.chatId === chat.id);
      assert.equal(row?.prompt, "SECOND GATE:two", "the row names the interrupted turn");
      assert.deepEqual(queued(), ["THIRD"], "the queue is not started into the ending process");
      assert.deepEqual(fired.filter((k) => ["end", "turnEnd", "beforeRunBroadcast", "afterRun", "afterRunFailed", "turnCompletion"].includes(k)), [], "no end is reported");
      const late = await send(base, chat.id, "FOURTH");
      assert.equal(late.queued, true, "a message arriving now does not replace the interrupted turn");
      assert.equal(store.listActiveRuns().find((r) => r.chatId === chat.id)?.prompt, "SECOND GATE:two");
    } finally {
      stop?.();
      serverEndMarkerForTest(false);
    }
    ctx.gate.open("two");
    resumeInterruptedWork();
    runInputsRestartGrace();
    await ctx.waitForQuiet();
    assert.deepEqual(turns().slice(2).map(last), ["SECOND GATE:two", "FOURTH"], "the interrupted turn first, then the queue as one bundle");
    assert.match(turns().at(-1).text, /THIRD/);
    assert.equal(answers(store.listMessages(chat.id)).filter((t) => t === "ANSWER FIRST GATE:one").length, 1);
  }, { claude });
});

const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(LOCATION)};
const argv = process.argv.slice(2), say = (o) => console.log(JSON.stringify(o));
if (!argv.includes("--json")) process.exit(0);
say({ type: "thread.started", thread_id: "thread-1" });
const complete = argv.at(-1).includes("COMPLETE");
if (!complete) say({ type: "item.completed", item: { type: "agent_message", text: "half of it" } });
fs.writeFileSync(path.join(LOCATION, "gates", complete ? "first.waiting" : "codex.waiting"), String(process.pid));
const t = setInterval(() => {
  if (!complete || !fs.existsSync(path.join(LOCATION, "gates", "first"))) return;
  clearInterval(t);
  say({ type: "item.completed", item: { type: "agent_message", text: "all of it" } });
  say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
}, 20);
`;

for (const second of [false, true]) test(`(3) Codex killed at the server's end after the first text of its ${second ? "second" : "first"} turn: the turn is unfinished`, async () => {
  await withAgentsServer(async (ctx) => {
    const { base, ws, root } = ctx;
    const c = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" }) });
    await json(`${base}/api/chats/${c.id}`, { method: "PATCH", body: JSON.stringify({ title: "Codex" }) });
    if (second) {
      await send(base, c.id, "COMPLETE this");
      await ctx.gate.reached("first");
    }
    await send(base, c.id, "long job");
    if (second) ctx.gate.open("first");
    await ctx.gate.reached("codex");
    await ctx.waitForTruthy(() => answers(store.listMessages(c.id)).includes("half of it"), "the first text");
    try {
      serverEndMarkerForTest(true);
      const { readFileSync } = await import("node:fs");
      process.kill(Number(readFileSync(path.join(root, "gates", "codex.waiting"), "utf8")), "SIGKILL");
      await ctx.waitForTruthy(async () => !(await json(`${base}/api/runs/active`)).runs, "run end");
      assert.equal(store.listActiveRuns().find((r) => r.chatId === c.id)?.prompt, "long job");
      assert.equal(store.getChat(c.id).claudeSessionId, "thread-1");
    } finally {
      serverEndMarkerForTest(false);
      store.clearActiveRun(c.id);
    }
  }, { claude, codex: CODEX });
});

test("(4) a child chat interrupted by the server's end reports to its parent once — after the restart", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat, root } = ctx;
    const turns = () => readJsonl(path.join(root, "turns.jsonl"));
    const parentRows = () => store.listMessages(chat.id).filter((m) => m.role === "user").map((m) => m.text);
    const r = await startChildChat(store.getChat(chat.id), { task: "long child job GATE:kid", title: "kid" });
    const kid = r.body.chat.id;
    await ctx.gate.reached("kid");
    try {
      serverEndMarkerForTest(true);
      process.kill(turns()[0].pid, "SIGKILL");
      await ctx.waitForTruthy(() => store.listMessages(kid).some((m) => m.role === "hint"), "the hint line");
      await ctx.waitForQuiet();
      assert.deepEqual(parentRows(), [], "an interrupted turn is no answer");
    } finally { serverEndMarkerForTest(false); }
    ctx.gate.open("kid");
    resumeInterruptedWork();
    await ctx.waitForTruthy(() => parentRows().length > 0, "the report");
    await ctx.waitForQuiet();
    assert.equal(parentRows().length, 1);
    assert.match(parentRows()[0], /ANSWER/);
  }, { claude });
});

test("(5) an input picked up mid-turn is added to the row; a row without `turn_after` reads as the run's first turn", async () => {
  await withAgentsServer(async (ctx) => {
    const id = ctx.chat.id;
    const picksUp = (picks) => assert.equal(handOver(id, { cbaseInject: (_text, { first }) => { first({}); return true; } }, "x", { picks }), true);
    picksUp({ prompt: "nobody runs" });
    assert.equal(store.listActiveRuns().length, 0, "no row is created");
    store.addMessage(id, "assistant", "earlier");
    store.setActiveRun(id, { kind: "chat:schedule", prompt: "task", goalDepth: 2, attachments: [{ file: "a" }], startedAt: 5 });
    assert.equal(store.listActiveRuns()[0].turnAfter, 0);
    picksUp({ prompt: "and this", attachments: [{ file: "b" }] });
    const row = store.listActiveRuns()[0];
    assert.deepEqual([row.prompt, row.attachments.map((a) => a.file), row.startedAt, row.turnAfter], ["task\n\nand this", ["a", "b"], 5, 0]);
    store.setActiveRunTurn(id, { prompt: "next" });
    const next = store.listActiveRuns()[0];
    assert.deepEqual([next.prompt, next.attachments, next.startedAt], ["next", null, 5], "the start of the process stays for the late booking");
    assert.deepEqual([next.kind, next.goalDepth], ["chat:schedule", 2], "what concludes the run after the restart is its own cause, not that of its last turn");
    assert.ok(next.turnAfter > 0);
    store.addMessage(id, "assistant", "partial");
    store.deleteMessagesAfter(id, next.turnAfter);
    assert.deepEqual(answers(store.listMessages(id)), ["earlier"]);
    store.clearActiveRun(id);
  }, { claude });
});

// Kills the CLI of the last turn while the server is ending; afterwards the marker is off again. Returns what the hooks heard.
async function killedAtTheEnd(ctx, check = () => {}) {
  const heard = [];
  const stop = observeHooks((e, payload) => heard.push({ kind: e?.kind || e, error: payload?.error }));
  try {
    serverEndMarkerForTest(true);
    process.kill(readJsonl(path.join(ctx.root, "turns.jsonl")).at(-1).pid, "SIGKILL");
    await ctx.waitForTruthy(async () => !(await json(`${ctx.base}/api/runs/active`)).runs, "run end");
    await check();
  } finally {
    stop?.();
    serverEndMarkerForTest(false);
  }
  return heard;
}
const rowOf = (chatId) => store.listActiveRuns().find((r) => r.chatId === chatId);
const hintLines = (chatId) => store.listMessages(chatId).filter((m) => m.role === "hint").length;

test("(6) a turn that is through and only waits for a background command ends cleanly at the server's end", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat } = ctx;
    const ended = (heard) => [...new Set(heard.filter((h) => h.kind === "beforeRunBroadcast").map((h) => h.error))];
    deliverUserPrompt(store.getChat(chat.id), { prompt: "BACKGROUND job", display: "job", cause: "schedule", human: "job" });
    await ctx.waitForTruthy(() => runWaiting.has(chat.id), "the wait phase");
    const heard = await killedAtTheEnd(ctx);
    assert.deepEqual(ended(heard), [""], "the run went through");
    assert.ok(heard.some((h) => h.kind === "afterRun"));
    assert.deepEqual([rowOf(chat.id), hintLines(chat.id)], [undefined, 0], "nothing is left to repeat");

    await send(ctx.base, chat.id, "BACKGROUND and FAILS");
    await ctx.waitForTruthy(() => runWaiting.has(chat.id), "the wait phase");
    assert.match(ended(await killedAtTheEnd(ctx)).join(), /^Exit/, "a failed turn stays failed");
  }, { claude });
});

test("(7) a notice that begins a turn in the wait phase is the turn the restart repeats", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat } = ctx;
    await send(ctx.base, chat.id, "BACKGROUND job");
    await ctx.waitForTruthy(() => runWaiting.has(chat.id), "the wait phase");
    assert.equal(deliverUserPrompt(store.getChat(chat.id), { prompt: "NOTICE GATE:n", display: "notice", cause: "agent" }).injected, true);
    await ctx.gate.reached("n");
    await killedAtTheEnd(ctx);
    assert.equal(rowOf(chat.id)?.prompt, "NOTICE GATE:n");
    ctx.gate.open("n");
    resumeInterruptedWork();
    await ctx.waitForQuiet();
    assert.deepEqual(readJsonl(path.join(ctx.root, "turns.jsonl")).map(last), ["BACKGROUND job", "NOTICE GATE:n", "NOTICE GATE:n"]);
  }, { claude });
});

test("(8) a graph step that waits for its subagent at the server's end is not through", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat } = ctx;
    const flow = await json(`${base}/api/workspaces/${ctx.ws.id}/workflows`, { method: "POST", body: JSON.stringify({ name: "Hold", graph: {
      nodes: [{ id: "s0", type: "start", title: "Start", x: 0, y: 0 }, { id: "n1", type: "instruction", title: "One", text: "STEP with SUBAGENT", x: 1, y: 0 }, { id: "e0", type: "end", title: "End", x: 2, y: 0 }],
      edges: [{ from: "s0", to: "n1" }, { from: "n1", to: "e0" }],
    } }) });
    await json(`${base}/api/chats/${chat.id}/workflow`, { method: "POST", body: JSON.stringify({ workflowId: flow.id, input: "go" }) });
    await ctx.gate.reached("sub");
    await ctx.waitForTruthy(() => runWaiting.has(chat.id), "the wait phase");
    await killedAtTheEnd(ctx, () => {
      assert.match(rowOf(chat.id)?.prompt || "", /STEP with SUBAGENT/, "the step is repeated, not judged");
      assert.equal(store.getWorkflowRun(chat.id).status, "running");
    });
    ctx.gate.open("sub");
    store.clearActiveRun(chat.id);
  }, { claude });
});

test("(9) the interrupted turn pushes no answer, and its silent hint comes again with the repetition", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat } = ctx;
    await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ notify: { finished: "on" } }) });
    depositHint(chat.id, "HINT-MARK", { source: "test" });
    const ends = [];
    const events = new AbortController();
    const reading = (async () => {
      const res = await fetch(`${base}/api/events`, { signal: events.signal, headers: { Connection: "close" } });
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for await (const part of res.body) {
          buf += decoder.decode(part, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const l of lines) if (l.startsWith("data: ")) { const e = JSON.parse(l.slice(6)); if (e.type === "init") ends.ready = true; if (e.type === "run" && e.running === false) ends.push(e.push); }
        }
      } catch { /* aborted */ }
    })();
    await ctx.waitForTruthy(() => ends.ready, "the event stream");
    await send(base, chat.id, "JOB GATE:one");
    await ctx.gate.reached("one");
    await killedAtTheEnd(ctx);
    ctx.gate.open("one");
    resumeInterruptedWork();
    await ctx.waitForTruthy(() => ends.length === 2, "both ends");
    await ctx.waitForQuiet();
    events.abort();
    await reading;
    assert.deepEqual([...ends], [false, true], "only the repetition has an answer to announce");
    const texts = readJsonl(path.join(ctx.root, "turns.jsonl")).map((t) => t.text);
    assert.deepEqual(texts.map((t) => t.includes("HINT-MARK")), [true, true]);
  }, { claude });
});
