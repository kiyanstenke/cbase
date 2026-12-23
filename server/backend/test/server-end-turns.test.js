// An end of the server is not a finished run — and what a restart runs again is the turn that was running, not the first one of its
// process (runs/active-turn.js, the server-end branch of runs/do-run.js).
//   (1) Crash in the SECOND turn of a process (the message was handed over at the result): the restart runs the second message in
//       the session, the first one's answer stays and is not made again.
//   (2) Server end in the second turn with a third message waiting: the row names the second turn, the third stays in the queue,
//       nothing is reported as an end (hooks, push), a message arriving now waits too. After the restart: second, then third.
//   (3) Codex killed after its first text: it closes with a `result` event all the same — the turn is unfinished.
//   (4) A child chat interrupted by the server's end reports nothing to its parent; its report comes once, after the restart.
//   (5) An input picked up in the middle of the turn is added to the row; a row of the old shape (no `turn_after`) reads as before.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { startChildChat } from "../electron/server/chats/child-chats.js";
import { runInputsRestartGrace } from "../electron/server/runs/auto-continue.js";
import { setTurnCompletion } from "../electron/server/runs/do-run.js";
import { observeHooks } from "../electron/server/runs/hooks.js";
import { turnPicksUp } from "../electron/server/runs/active-turn.js";
import { resumeInterruptedWork } from "../electron/server/runs/resume.js";
import { serverEndMarkerForTest } from "../electron/server/runs/server-end.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

// GATE:x holds the turn at gate x after its first text.
const MAIN = `
  const sid = arg("--resume") || "s-" + process.pid;
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ pid: process.pid, resume: arg("--resume"), text }) + "\\n");
  say({ type: "system", subtype: "init", session_id: sid });
  const name = (text.match(/GATE:(\\w+)/) || [])[1];
  if (name) { say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "working " + name }] } }); await gate(name); }
  finished();
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "ANSWER " + text.trim().split("\\n").at(-1) }] } });
  say({ type: "result", result: "ok", session_id: sid });`;
const claude = fakeClaude({ main: MAIN });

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
say({ type: "item.completed", item: { type: "agent_message", text: "half of it" } });
fs.writeFileSync(path.join(LOCATION, "gates", "codex.waiting"), String(process.pid));
setInterval(() => {}, 1000);
`;

test("(3) Codex killed at the server's end after its first text: the turn is unfinished", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, ws, root } = ctx;
    const c = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" }) });
    await json(`${base}/api/chats/${c.id}`, { method: "PATCH", body: JSON.stringify({ title: "Codex" }) });
    await send(base, c.id, "long job");
    await ctx.gate.reached("codex");
    await ctx.waitForTruthy(() => answers(store.listMessages(c.id)).length === 1, "the first text");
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
    turnPicksUp(id, { prompt: "nobody runs" });
    assert.equal(store.listActiveRuns().length, 0, "no row is created");
    store.addMessage(id, "assistant", "earlier");
    store.setActiveRun(id, { kind: "chat:schedule", prompt: "task", goalDepth: 2, attachments: [{ file: "a" }], startedAt: 5 });
    assert.equal(store.listActiveRuns()[0].turnAfter, 0);
    turnPicksUp(id, { prompt: "and this", attachments: [{ file: "b" }] });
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
