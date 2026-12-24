// The track of a gap-free agent (outerloop/track.js). Failure mode: the timeline agent of a main chat failed on its track
// (step cap of the loop engine), the watermark stood still and every next run read the same track — about 1.3 M tokens per
// attempt, without end.
//   (1) The rule from the rows: none => 0, `error` with work => +1, `finished` => -1, `error` without work (no output, no
//       logged call) does not count, an agent that is not gap-free always reads in full; `capOnStage` halves per stage, never below 1
//   (2) The input on stage s is shorter, starts at the same place and carries at least one line — also on STAGE_MAX
//   (3) Over the real run: after a failed run on stage 1 the next one starts on stage 2 and reads exactly the track of stage 2;
//       the follow-up runs grow back stage by stage (2, 1, 0, ...) and read the whole track
//   (4) If STAGE_MAX failed too, the smallest track is skipped — visibly (a `finished` row with a reason, the watermark right
//       behind that track), then it continues on stage STAGE_MAX - 1; counter-check: a failure without work on STAGE_MAX
//       skips nothing
//   (5) A real stop by the brake on a metered provider: the run is stopped mid-turn, its exact consumption comes only after its end —
//       the failure counts for the track all the same, the late sum stands in the row, and usage_events carries it once
//   (6) Who ended the run decides, over real runs of all three providers that each called a tool before: an end from OUTSIDE (the
//       stall watchdog, a request the provider did not answer) leaves the stage as it is, an end through the run's own work (step
//       cap, a crash of the CLI, a track refused as too long) halves the track — the last one also when the very first request failed on it
//   (7) A model whose window does not even hold the text around the smallest track: ONE track is skipped, then the run that fails
//       says so and nothing starts any more; a changed agent tries the smallest track again and reads everything that is left
// Counter-tests to (7): run.js without the return "too-long" => red (a second skip); track.js nextStage without `updatedAt` => red
// (nothing starts after the change); run.js runEnd without `stops` => red (the row is silent).
// Counter-test: without `stage` on the row and `nextStage`, (1) to (4) turn red. store outerLoopLastTrackRun with `input > 0` instead of
// output or calls => (1) red; outerloop/run.js without `atLateConsumption` => (5) red (input 0 in the row).
// outerLoopLastTrackRun without `outside_cause = ''` => (1) and (6) red; agent-runtime.js stallAbort without `outsideCause` => (6 stall) red;
// engine.js, codex.js or claude.js without `providerError` => their case of (6) red; engine.js with `providerError` also at the step
// cap => (6 step cap) red; claude.js claudeProviderError without OWN_REQUEST => (6 too long) red;
// engine.js, codex.js or claude.js without `tooLong` => "too long" or "too long at once" of that provider red; the store query without
// `context` => every "too long at once" red; isRequestTooLong without the status => "a foreign status" red
// (without RATE: compaction-baseline.test.js).
//
// Run (alone): CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_SWEEP_MS=2000 CBASE_AGENT_STALL_MS=3600000
// CBASE_MAIN_AGENT_WAIT_MS=3600000 CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/outerloop-track.test.js

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { timelineAgentId } from "../electron/server/outerloop/seed.js";
import { FRAME_IDENTIFIER_LINE, buildInput } from "../electron/server/outerloop/input.js";
import { STAGE_MAX, capOnStage, nextStage } from "../electron/server/outerloop/track.js";
import { TIMELINE_SAME_FAIL } from "../electron/server/outerloop/calls.js";
import { db } from "../electron/server/store/db.js"; // a live binding — read only after the server has started
import { outerLoopCoreCount, startOuterLoopRun } from "../electron/server/outerloop/run.js";
import { advanceStallClock } from "../electron/server/runs/agents.js";
import { agentStallDeadline } from "../electron/server/providers/agent-runtime.js";
import { LOCATION, fakeClaude, withAgentsServer } from "./agent-harness.mjs";

const MODEL = "claude-haiku-4-5-20251001";
const OL_BODY = `
if (joined.includes(${JSON.stringify(FRAME_IDENTIFIER_LINE)})) { finished(); say({ type: "result", result: "Nothing to add.", session_id: "ol" }); return; }
finished(); say({ type: "result", result: "fertig", session_id: "main-session" });
`;

async function newProject(ctx, name) {
  const filePath = path.join(ctx.root, `project-${name}-${crypto.randomUUID().slice(0, 8)}`);
  fs.mkdirSync(filePath, { recursive: true });
  const r = await fetch(`${ctx.base}/api/workspaces/${ctx.ws.id}/projects`, { method: "POST", headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify({ path: filePath, name }) });
  const b = await r.json();
  assert.ok(r.status < 400, JSON.stringify(b));
  return b;
}
const newChat = (wid, fields = {}) => {
  const at = Date.now();
  return store.createChat({ id: crypto.randomUUID(), workspaceId: wid, kind: "normal", title: "Project chat", createdAt: at, updatedAt: at, ...fields });
};
function longTrack(chatId, n = 40, t0 = 10_000) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    store.addMessage(chatId, i % 2 ? "assistant" : "user", `Line ${i}: ${"x".repeat(1500)}`, t0 + i);
    ids.push(store.messageStats(chatId).lastId);
  }
  return ids;
}
const seenIn = (text) => [...text.matchAll(/ · row (\d+)\] /g)].map((m) => Number(m[1]));
// A finished run row without a process: as run.js writes it at the end.
function row(agentId, chatId, { state, stage, input = 0, output = 0, calls = [], until = 0, from: start = 0, outsideCause }) {
  const id = crypto.randomUUID();
  store.createOuterLoopRun({ id, agentId, chatId, trigger: "quiet", fromMessageId: start, stage });
  assert.ok(store.outerLoopRunEnd(id, { state, input, output, calls, outsideCause, ...(state === "finished" ? { untilMessageId: until } : {}), error: state === "error" ? "Step cap of the loop engine reached" : "" }));
  return store.outerLoopRun(id);
}
function effective(ws, chat) {
  const a = store.changeOuterLoopAgent(timelineAgentId(ws.id), { provider: "claude", model: MODEL });
  store.setOuterLoopActive(a.id, chat.id, true, 0);
  return store.outerLoopAgent(a.id);
}

// ── (1) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(1) the rule from the rows: error with work +1, finished -1, error without work does not count, gap-free agent only", async () => {
  await withAgentsServer(async (ctx) => {
    const proj = await newProject(ctx, "Rule");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    const tla = store.outerLoopTimelineAgent(ctx.ws.id);
    assert.equal(nextStage(tla, c), 0, "without a run: full track");
    row(tla.id, c.id, { state: "error", stage: 0, input: 900_000, output: 700 });
    assert.equal(nextStage(tla, c), 1, "failed after work: half track");
    row(tla.id, c.id, { state: "error", stage: 1, input: 0 });
    assert.equal(nextStage(tla, c), 1, "a failure without work (gate, spawn, provider) says nothing about the track");
    row(tla.id, c.id, { state: "error", stage: 1, input: 900 });
    assert.equal(nextStage(tla, c), 1, "an answer that never came (input only) likewise");
    row(tla.id, c.id, { state: "aborted", stage: 3 });
    assert.equal(nextStage(tla, c), 1, "an aborted run likewise");
    row(tla.id, c.id, { state: "error", stage: 1, calls: [{ tool: "cbase_timeline_write", ok: false, error: "400 KIND" }] });
    assert.equal(nextStage(tla, c), 2, "a logged call is work, even without a known consumption");
    for (const outsideCause of ["stall", "provider"]) row(tla.id, c.id, { state: "error", stage: 2, output: 700, outsideCause });
    assert.equal(nextStage(tla, c), 2, "ended from outside in the middle of the work: neither halved nor grown");
    row(tla.id, c.id, { state: "finished", stage: 2, until: 1 });
    assert.equal(nextStage(tla, c), 1, "after a finished one a stage larger — not straight back to full");
    row(tla.id, c.id, { state: "finished", stage: 0, until: 1 });
    assert.equal(nextStage(tla, c), 0, "never below 0");
    row(tla.id, c.id, { state: "error", stage: STAGE_MAX, output: 5 });
    assert.equal(nextStage(tla, c), STAGE_MAX + 1, "beyond STAGE_MAX means skip");
    // Only the gap-free agent has a track — the summarizer always reads in full, even after a failure.
    const summarizer = store.outerLoopSummarizer(ctx.ws.id);
    row(summarizer.id, c.id, { state: "error", stage: 0, output: 5 });
    assert.equal(nextStage(summarizer, c), 0);
    assert.deepEqual([0, 1, 2, 3, 4, 9].map((s) => capOnStage(12_000, s)), [12_000, 6_000, 3_000, 1_500, 750, 750], "halved per stage, capped at STAGE_MAX");
    assert.equal(capOnStage(1, STAGE_MAX), 1, "never below 1");
  });
});

// ── (2) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(2) the input on stage s: shorter, same first line, at least one line — also on STAGE_MAX", async (t) => {
  await withAgentsServer(async (ctx) => {
    const proj = await newProject(ctx, "Input");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    const ids = longTrack(c.id);
    const tla = store.outerLoopTimelineAgent(ctx.ws.id);
    const byKey = Array.from({ length: STAGE_MAX + 1 }, (_, s) => buildInput({ agent: tla, chat: c, fromId: 0, since: 0, trigger: "quiet", stage: s }));
    const seen = byKey.map((e) => seenIn(e.text));
    for (let s = 0; s <= STAGE_MAX; s++) {
      assert.ok(seen[s].length >= 1, `stage ${s}: at least one line`);
      assert.equal(seen[s][0], ids[0], `stage ${s}: from the start`);
      assert.equal(byKey[s].untilId, seen[s].at(-1), `stage ${s}: the watermark on the last seen line`);
      assert.equal(byKey[s].rest, true, `stage ${s}: the rest follows`);
      if (s) assert.ok(seen[s].length <= seen[s - 1].length, `stage ${s} reads no more than stage ${s - 1}`);
    }
    assert.ok(seen[STAGE_MAX].length < seen[0].length, `the smallest track is really smaller: ${seen.map((g) => g.length).join("/")}`);
    // An agent without a track ignores the stage.
    const summarizer = store.outerLoopSummarizer(ctx.ws.id);
    assert.equal(buildInput({ agent: summarizer, chat: c, fromId: 0, since: 0, trigger: "quiet", stage: 3 }).text,
      buildInput({ agent: summarizer, chat: c, fromId: 0, since: 0, trigger: "quiet" }).text);
    t.diagnostic(`lines per stage: ${seen.map((g) => g.length).join("/")}`);
  });
});

// ── (3) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(3) over the real run: after a failure on stage 1 the next one reads the track of stage 2, the follow-up runs grow back", async (t) => {
  await withAgentsServer(async (ctx) => {
    const { waitForTruthy } = ctx;
    const proj = await newProject(ctx, "Run");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    const ids = longTrack(c.id);
    const a = effective(ctx.ws, c);
    row(a.id, c.id, { state: "error", stage: 1, input: 1_300_000, output: 900 });
    // What each stage would read from a watermark — the expectation, computed like the run.
    const expected = [];
    for (let start = 0, s = 2; start < ids.at(-1);) {
      const e = buildInput({ agent: a, chat: store.getChat(c.id), fromId: start, since: 0, trigger: "quiet", stage: s });
      expected.push({ stage: s, from: start, until: e.untilId });
      start = e.untilId;
      s = Math.max(0, s - 1);
    }
    const r = await startOuterLoopRun({ agent: a, chat: store.getChat(c.id), trigger: "quiet" });
    assert.equal(r.started, true, JSON.stringify(r));
    await waitForTruthy(() => {
      const l = store.outerLoopLastFinishedRun(a.id, c.id);
      return l && l.untilMessageId === ids.at(-1) && outerLoopCoreCount() === 0 && store.outerLoopRunsOpen().length === 0;
    }, "the whole track read");
    const runs = store.outerLoopRunsOfAgent(a.id, { limit: 500 }).items.filter((l) => l.chatId === c.id && l.state === "finished")
      .sort((x, y) => x.fromMessageId - y.fromMessageId);
    assert.deepEqual(runs.map((l) => ({ stage: l.stage, from: l.fromMessageId, until: l.untilMessageId })), expected,
      "stage 2 first, then larger step by step — each with exactly the track of its stage");
    assert.equal(runs[0].stage, 2);
    t.diagnostic(runs.map((l) => `s${l.stage}:${l.fromMessageId}→${l.untilMessageId}`).join(" "));
  }, { claude: fakeClaude({ main: OL_BODY }) });
});

// ── (4) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(4) if STAGE_MAX failed too, the smallest track is skipped visibly — a failure without work skips nothing", async (t) => {
  await withAgentsServer(async (ctx) => {
    const { waitForTruthy } = ctx;
    const proj = await newProject(ctx, "Jump");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    const ids = longTrack(c.id);
    const a = effective(ctx.ws, c);
    const small = buildInput({ agent: a, chat: store.getChat(c.id), fromId: 0, since: 0, trigger: "quiet", stage: STAGE_MAX });

    // Counter-check first: the last failure on STAGE_MAX had NO work — before it one with work on STAGE_MAX - 1.
    row(a.id, c.id, { state: "error", stage: STAGE_MAX - 1, output: 5 });
    row(a.id, c.id, { state: "error", stage: STAGE_MAX, input: 0 });
    assert.equal(nextStage(a, c), STAGE_MAX, "the stage is computed from the one with work — no skipping");

    row(a.id, c.id, { state: "error", stage: STAGE_MAX, output: 5 });
    const r = await startOuterLoopRun({ agent: a, chat: store.getChat(c.id), trigger: "quiet" });
    assert.equal(r.reason, "skipped", JSON.stringify(r));
    const jump = store.outerLoopRun(r.runId);
    assert.deepEqual([jump.state, jump.stage, jump.fromMessageId, jump.untilMessageId, jump.input], ["finished", STAGE_MAX, 0, small.untilId, 0],
      "one finished row, the watermark right behind the smallest track, no consumption");
    assert.match(jump.error, new RegExp(`^Strecke übersprungen: Verlaufszeilen 1–${small.untilId} nicht ausgewertet`), "the reason is in the row");
    // Then on, one stage larger, until the track is read (follow-up runs without a trigger).
    await waitForTruthy(() => {
      const l = store.outerLoopLastFinishedRun(a.id, c.id);
      return l && l.untilMessageId === ids.at(-1) && outerLoopCoreCount() === 0 && store.outerLoopRunsOpen().length === 0;
    }, "the rest read");
    const afterwards = store.outerLoopRunsOfAgent(a.id, { limit: 500 }).items.filter((l) => l.chatId === c.id && l.state === "finished" && l.id !== jump.id)
      .sort((x, y) => x.fromMessageId - y.fromMessageId);
    assert.equal(afterwards[0].fromMessageId, small.untilId, "the next one continues behind the skipped track");
    assert.equal(afterwards[0].stage, STAGE_MAX - 1, "one stage larger");
    assert.equal(afterwards.filter((l) => /übersprungen/.test(l.error)).length, 0, "only the one track is skipped");
    t.diagnostic(`skipped 1–${small.untilId}; then
${afterwards.map((l) => `s${l.stage}`).join(" ")}`);
  }, { claude: fakeClaude({ main: OL_BODY }) });
});

// ── (5) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The agent on OpenRouter sends the same rejected call again and again, through the real tool.
let rounds = 0;
const REPEATS = { round: () => ({ toolCalls: [{ id: `call_tl_${++rounds}`, name: "mcp__cbase__cbase_timeline_write", arguments: { action: "enter", kind: "feature", title: "Checkout" } }] }) };
test("(5) stopped by the brake on a metered provider: the failure counts for the track, the late sum stands in the row and is booked once", async (t) => {
  await withAgentsServer(async (ctx) => {
    const proj = await newProject(ctx, "Brake");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    longTrack(c.id, 4);
    const id = timelineAgentId(ctx.ws.id);
    store.changeOuterLoopAgent(id, { provider: "openrouter", model: "m1" });
    store.setOuterLoopActive(id, c.id, true, 0);
    const a = store.outerLoopAgent(id);
    const r = await startOuterLoopRun({ agent: a, chat: store.getChat(c.id), trigger: "quiet" });
    assert.equal(r.started, true, JSON.stringify(r));
    await ctx.waitForTruthy(() => store.outerLoopRun(r.runId)?.state !== "running", "run ended");
    assert.equal(nextStage(a, c), 1, "half the track next time, from the moment the run has ended");
    await ctx.waitForTruthy(() => db.prepare("SELECT 1 FROM usage_events WHERE agent_id = ?").get(a.id), "the sum booked");
    await ctx.waitForQuiet();
    const run = store.outerLoopRun(r.runId);
    t.diagnostic(`${run.error} · ${run.calls.length} calls, ${run.input}/${run.output}`);
    assert.equal(run.state, "error");
    assert.equal(run.calls.length, TIMELINE_SAME_FAIL);
    // Every round reports 13 input and 6 output tokens and its amount (agent-harness.mjs harnessUsage).
    const sum = { billing: "metered", input: 13 * TIMELINE_SAME_FAIL, output: 6 * TIMELINE_SAME_FAIL };
    assert.deepEqual({ billing: run.billing, input: run.input, output: run.output }, sum);
    assert.ok(Math.abs(run.cost - 0.00042 * TIMELINE_SAME_FAIL) < 1e-9, `the reported amount: ${run.cost}`);
    assert.deepEqual(db.prepare("SELECT billing, input, output FROM usage_events WHERE agent_id = ?").all(a.id).map((z) => ({ ...z })), [sum], "booked once");
  }, { engine: REPEATS });
});

// ── (6) ────────────────────────────────────────────────────────────────────────
// Every run calls a tool first (its work), then ends the way the case says. The CLIs read the case from <LOCATION>/end.
const CLAUDE_ENDS = {
  "request failed": { subtype: "success", is_error: true, result: "API Error: 503 upstream unavailable", terminal_reason: "api_error" },
  "too long": { subtype: "success", is_error: true, result: "Prompt is too long", terminal_reason: "prompt_too_long" },
  "too long at once": { subtype: "success", is_error: true, result: "Prompt is too long", terminal_reason: "prompt_too_long" },
  "own error": { subtype: "error_during_execution", is_error: true, errors: ["something broke"] },
};
const ENDING_CLAUDE = `
  say({ type: "system", subtype: "init", session_id: "ol" });
  const end = fs.readFileSync(path.join(LOCATION, "end"), "utf8");
  if (!end.endsWith("at once")) say({ type: "assistant", message: { id: "w1", usage: { input_tokens: 30, output_tokens: 7 }, content: [{ type: "text", text: "Reading." }] } });
  finished(); say({ type: "result", session_id: "ol", ...(${JSON.stringify(CLAUDE_ENDS)})[end] });`;
const ENDING_CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const say = (o) => console.log(JSON.stringify(o));
say({ type: "thread.started", thread_id: "ol-codex" }); say({ type: "turn.started" });
const end = fs.readFileSync(path.join(${JSON.stringify(LOCATION)}, "end"), "utf8");
const FAILS = { "request failed": "stream disconnected before completion",
  "too long": "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying." };
const call = { id: "c1", type: "mcp_tool_call", server: "cbase", tool: "cbase_timeline", arguments: {} };
if (!end.endsWith("at once")) say({ type: "item.started", item: { ...call, status: "in_progress" } });
if (!end.endsWith("at once")) say({ type: "item.completed", item: { ...call, status: "completed", result: { content: [{ type: "text", text: "{}" }] } } });
const message = FAILS[end.replace(" at once", "")];
if (message) say({ type: "turn.failed", error: { message } });
process.exitCode = 1;`;
let engineRound = null;
const READ = (n) => ({ toolCalls: [{ id: `call_read_${n}`, name: "mcp__cbase__cbase_chat_analysis", arguments: { action: "history" } }] });

test("(6) ended from outside in the middle of the work: the stage stays; through the run's own work: half the track", async (t) => {
  await withAgentsServer(async (ctx) => {
    const proj = await newProject(ctx, "Ends");
    const id = timelineAgentId(ctx.ws.id);
    const MODELS = { openrouter: "m1", codex: "gpt-5.6-sol", claude: MODEL };
    const failed = async (provider, how, expected, { during } = {}) => {
      const c = newChat(ctx.ws.id, { projectId: proj.id });
      longTrack(c.id, 4);
      fs.writeFileSync(path.join(ctx.root, "end"), how);
      const a = store.changeOuterLoopAgent(id, { provider, model: MODELS[provider] });
      store.setOuterLoopActive(id, c.id, true, 0);
      const r = await startOuterLoopRun({ agent: a, chat: store.getChat(c.id), trigger: "quiet" });
      assert.equal(r.started, true, JSON.stringify(r));
      if (during) await during();
      await ctx.waitForTruthy(() => store.outerLoopRun(r.runId)?.state !== "running", `run ended (${provider}, ${how})`);
      const run = store.outerLoopRun(r.runId);
      t.diagnostic(`${provider}, ${how}: ${run.calls.length} calls, output ${run.output}, ${run.error.split("\n")[0].slice(0, 80)}`);
      assert.equal(run.state, "error", `${provider}, ${how}`);
      assert.equal(run.calls.length > 0 || run.output > 0, !how.endsWith("at once"), `${provider}, ${how}: it worked before it ended`);
      assert.equal(nextStage(a, c), expected, `${provider}, ${how}: ${run.error}`);
    };

    let n = 0;
    engineRound = () => (++n === 1 ? READ(n) : { status: 400, body: { error: { message: "upstream provider unavailable" } } });
    await failed("openrouter", "request failed", 0);
    let stands;
    const reached = new Promise((r) => { stands = r; });
    n = 0;
    engineRound = () => { if (++n === 1) return READ(n); stands(); return new Promise(() => {}); };
    await failed("openrouter", "stall", 0, { during: async () => { await reached; advanceStallClock(agentStallDeadline() + 1); } });
    n = 0;
    engineRound = () => READ(++n);
    await failed("openrouter", "step cap", 1);
    await failed("codex", "request failed", 0);
    await failed("codex", "crash", 1);
    // The request does not fit into the window — each provider says it its own way.
    const FULL = { status: 400, body: { error: { message: "This endpoint's maximum context length is 32768 tokens. However, you requested about 41210 tokens.", code: 400 } } };
    n = 0;
    engineRound = () => (++n === 1 ? READ(n) : FULL);
    await failed("openrouter", "too long", 1);
    engineRound = () => FULL;
    await failed("openrouter", "too long at once", 1);
    await failed("codex", "too long", 1);
    await failed("codex", "too long at once", 1);
    await failed("claude", "too long at once", 1);
    // Another status that quotes the wording is an error like any other.
    n = 0;
    engineRound = () => (++n === 1 ? READ(n) : { status: 422, body: { error: { message: "upstream said: maximum context length" } } });
    await failed("openrouter", "a foreign status", 0);
    await failed("claude", "request failed", 0);
    await failed("claude", "too long", 1);
    await failed("claude", "own error", 1);
  }, { claude: fakeClaude({ main: ENDING_CLAUDE }), codex: ENDING_CODEX, engine: { round: () => engineRound() } });
});

// ── (7) ────────────────────────────────────────────────────────────────────────
test("(7) if the model refuses the next smallest track as too long too, nothing more is skipped until the agent is changed", async () => {
  await withAgentsServer(async (ctx) => {
    const proj = await newProject(ctx, "Window");
    const c = newChat(ctx.ws.id, { projectId: proj.id });
    const ids = longTrack(c.id);
    const id = timelineAgentId(ctx.ws.id);
    store.changeOuterLoopAgent(id, { provider: "openrouter", model: "m1" });
    store.setOuterLoopActive(id, c.id, true, 0);
    engineRound = () => ({ status: 400, body: { error: { message: "This endpoint's maximum context length is 32768 tokens. However, you requested about 41210 tokens.", code: 400 } } });
    const quiet = () => ctx.waitForTruthy(() => outerLoopCoreCount() === 0 && store.outerLoopRunsOpen().length === 0, "runs ended");
    const start = async () => { const r = await startOuterLoopRun({ agent: id, chat: c.id, trigger: "quiet" }); await quiet(); return r; };
    const all = () => store.outerLoopRunsOfAgent(id, { limit: 500 }).items.filter((l) => l.chatId === c.id);
    let r;
    for (let i = 0; i < 12 && (r = await start()).reason !== "too-long"; i++);
    assert.equal(r.reason, "too-long");
    const skips = all().filter((l) => l.state === "finished");
    assert.equal(skips.length, 1, "one track is given up, not one after the other");
    const [newest] = all().sort((x, y) => y.startedAt - x.startedAt);
    assert.deepEqual([newest.state, newest.stage], ["error", STAGE_MAX]);
    assert.match(newest.error, /^Angehalten: Nach einer übersprungenen Strecke/);
    const count = all().length;
    assert.equal((await start()).reason, "too-long");
    assert.equal(all().length, count, "said once, no row per trigger");

    engineRound = () => ({ text: "Nothing to add." });
    store.changeOuterLoopAgent(id, { model: "m2", at: newest.startedAt + 1 });
    assert.equal(nextStage(store.outerLoopAgent(id), c), STAGE_MAX);
    assert.equal((await startOuterLoopRun({ agent: id, chat: c.id, trigger: "quiet" })).started, true);
    await ctx.waitForTruthy(() => store.outerLoopLastFinishedRun(id, c.id).untilMessageId === ids.at(-1), "the rest read");
    await quiet();
    const read = all().filter((l) => l.state === "finished").sort((x, y) => x.fromMessageId - y.fromMessageId);
    assert.deepEqual([read[1].fromMessageId, read[1].stage], [skips[0].untilMessageId, STAGE_MAX], "right behind the skipped track");
  }, { engine: { round: () => engineRound() } });
});
