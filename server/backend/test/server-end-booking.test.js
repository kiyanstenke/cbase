// Guard: what a background agent consumed is booked EXACTLY ONCE across an orderly end of the server — whoever books at the end
// and whoever books after the restart must not both, and not neither. Real server, real cores; only the providers are fake.
//   (1) A subagent PARKED at the usage limit, orderly end, restart, continued to its end: the server end books the turn before
//       parking, the continuation only what comes after it — on the subscription (cache read and write apart) and metered.
//   (2) The same for an agent of a dynamic workflow (its park image is in the journal), both billings.
//   (3) A workflow agent that had already CONTINUED after its limit and stands in that turn at the server end: the journal still
//       holds the image from parking — the restart takes up its session, but not its amount.
//   (4) Booking and emptying the image are ONE write: if the second fails, the first is not there either.
//   (5) Codex ended MID-turn by the end of the server process: a workflow agent and an outer-loop run (their core is closed with
//       the server, nothing reads their session file later) — the process waits for the turn from the rollout, one row each.
//   (6) The same for a subagent of the chat, whose session file the next start does read: one row, before and after the restart.
//   (7) A metered outer-loop run mid-turn at the end of the process: its core is silenced, the process waits all the same.
//   (8) An outer-loop run PARKED at the server end: the restart starts it anew and takes no image up — the end books.
//   (9) A hard crash while parked books nothing: the image brings its amount into the continuation, with the cache split.
//
// COUNTER-TESTS (each seen red):
//   - store/subagents.js subagentBooked without the json_remove => (1) and (4) red (18/8 instead of 7/3).
//   - dynworkflows/run.js deposit without `booked` => (2) and (3) red.
//   - store/account.js addUsageEventWith without the transaction => (4) red.
//   - providers/agent-runtime.js settle with `late` only for metered => (5) red (no row), (6) stays green (the next start books).
//   - runs/agents.js onFinish `if (info.late && !silenced)` => (5, outer loop) and (7) red (no row).
//   - runs/agents.js bookConsumption without subagentBooked => (1) and (6) red (two rows).
//   - providers/agent-consumption.js openFromImage with `consumptionPlus` for both billings => (9) red (cache not split).
//   - runs/agents.js bookConsumption not booking a parked agent of an own core => (8) red.
//
// Run (alone): CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_AGENT_STALL_MS=3600000 CBASE_EMBED_OFFLINE=1
// node --test --test-reporter=tap server/backend/test/server-end-booking.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { LOCATION, fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import { fireHooks, registerRunKind, runKindDefault } from "../electron/server/runs/hooks.js";
import { liveAgents, wakeParkedNow } from "../electron/server/runs/agents.js";
import { reportOrphaned } from "../electron/server/runs/agent-restart.js";
import { FRAME_IDENTIFIER_LINE } from "../electron/server/outerloop/input.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js"; // a live binding — read only after the server has started

process.env.CBASE_DYNWF_STAGGER_MS = "0";
// The Codex home of this test (the rollouts lie there) — before the server.
const CODEX_SAVED = process.env.CODEX_HOME;
const CODEX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-server-end-codex-"));
process.env.CODEX_HOME = CODEX_HOME;
process.on("exit", () => {
  if (CODEX_SAVED === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = CODEX_SAVED;
  try { fs.rmSync(CODEX_HOME, { recursive: true, force: true }); } catch {}
});

const LIMIT_TEXT = () => `Claude usage limit reached · resets at ${new Date(Date.now() + 3_600_000).toISOString()}`;

// The main agent runs the calls from "OPS:[...]" and puts each answer into <LOCATION>/r-<tag>.
const MAIN = `
  const m0 = /OPS:(\\[.*\\])/s.exec(text);
  for (const op of m0 ? JSON.parse(m0[1]) : []) {
    const id = "toolu_" + op.tag;
    say({ type: "assistant", message: { id: "main-" + op.tag, content: [{ type: "tool_use", id, name: "mcp__cbase__" + op.w, input: op.args }] } });
    let t = "";
    try { t = textOf(await mcpCall(op.w, op.args)); } catch (e) { t = "ERROR " + e.message; }
    fs.writeFileSync(path.join(LOCATION, "r-" + op.tag), t);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: t }] } });
  }
  finished(); say({ type: "result", result: "finished", session_id: "main-session" });`;
// The side agent (Claude), by the number of its start: 1st hits the usage limit after one answer (11/5, cache 100 read + 20
// written) · 2nd one answer (7/3) and the end, or — with the file "hold-second" — the gate mid-turn · 3rd one answer (4/2) and the end.
const SIDE = `
  const counter = path.join(LOCATION, "starts");
  let n = 0; try { n = Number(fs.readFileSync(counter, "utf8")) || 0; } catch {}
  fs.writeFileSync(counter, String(n + 1));
  say({ type: "system", subtype: "init", session_id: "side-session" });
  const answer = (id, usage) => say({ type: "assistant", message: { id, usage, content: [{ type: "text", text: "Answer " + id }] } });
  if (n === 0) {
    answer("a1", { input_tokens: 11, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 });
    process.stderr.write(${JSON.stringify(LIMIT_TEXT())} + "\\n", () => process.exit(1));
    return;
  }
  if (n === 1) answer("a2", { input_tokens: 7, output_tokens: 3 }); else answer("a3", { input_tokens: 4, output_tokens: 2 });
  if (n === 1 && fs.existsSync(path.join(LOCATION, "hold-second"))) await gate("side");
  finished(); say({ type: "result", result: "Done", session_id: "side-session" });`;
const claude = fakeClaude({ sub: SIDE, main: `if (joined.includes(${JSON.stringify(FRAME_IDENTIFIER_LINE)})) { ${SIDE} return; }\n${MAIN}` });

// Codex: one model call in the rollout (300 input, of which 200 from cache, 40 output), then it stands — without turn.completed.
const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(LOCATION)};
try { fs.writeFileSync(path.join(LOCATION, "pids", String(process.pid)), "codex"); } catch {}
const thread = "server-end-" + path.basename(LOCATION);
const say = (o) => console.log(JSON.stringify(o));
say({ type: "thread.started", thread_id: thread }); say({ type: "turn.started" });
const dir = path.join(${JSON.stringify(CODEX_HOME)}, "sessions", "2026", "10", "16");
fs.mkdirSync(dir, { recursive: true });
const usage = { input_tokens: 300, cached_input_tokens: 200, output_tokens: 40 };
fs.appendFileSync(path.join(dir, "rollout-2026-10-16T00-00-00-" + thread + ".jsonl"),
  JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: usage, last_token_usage: usage } } }) + "\\n");
fs.writeFileSync(path.join(LOCATION, "gates", "codex.waiting"), String(process.pid));
setInterval(() => {}, 1 << 30);`;

// OpenRouter: every round is reported with 13/6 and 0.00042. `limitIn`: this round answers 429 with a reset; `standsIn`: it stands.
function metered({ limitIn = 0, standsIn = 0 } = {}) {
  let n = 0;
  let reached;
  const stands = new Promise((r) => { reached = r; });
  const round = () => {
    n += 1;
    if (n === limitIn) return { status: 429, body: { error: { message: LIMIT_TEXT(), type: "rate_limit_error" } } };
    if (n === standsIn) { reached(); return new Promise(() => {}); }
    return n === 1 ? { toolCalls: [{ id: "g1", name: "Glob", arguments: { pattern: "*.nothing" } }] } : { text: "Done" };
  };
  return { engine: { round }, stands };
}

const post = (url, body) => json(url, { method: "POST", body: JSON.stringify(body) });
const read = (root, file) => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch { return ""; } };
const say = (ctx, ops) => post(`${ctx.base}/api/chats/${ctx.chat.id}/message`, { text: `Go OPS:${JSON.stringify(ops)}` });
const answerOf = (ctx, tag) => ctx.waitForTruthy(() => read(ctx.root, `r-${tag}`) || null, `answer ${tag}`);
const AGENT = (further = {}) => ({ w: "cbase_agent", tag: "agent", args: { description: "Side", prompt: "Work.", run_in_background: true, ...further } });
async function startWorkflow(ctx, model = "") {
  await json(`${ctx.base}/api/chats/${ctx.chat.id}`, { method: "PATCH", body: JSON.stringify({ model: "claude-opus-5-5", ultracode: true }) });
  await say(ctx, [{ w: "cbase_dynamic_workflow", tag: "wf", args: { script: "export const meta = { name: 'booking', description: 'Booking', phases: [{ title: 'A' }] }\n"
    + `return await agent('Work', { label: 'a'${model ? `, model: '${model}'` : ""} })` } }]);
  const r = JSON.parse(await answerOf(ctx, "wf"));
  assert.equal(r.status, "started", JSON.stringify(r));
  return r.runId;
}
const SIDE_ROWS = "SELECT billing, input, output, cache_read AS read, cache_write AS write, cost_usd AS cost FROM usage_events WHERE kind = 'sub' ORDER BY id";
const rows = (from = db) => from.prepare(SIDE_ROWS).all().map((z) => ({ ...z }));
const fromFile = (ctx, fn) => { const d = ctx.db(); try { return fn(d); } finally { d.close(); } };
const sub = (input, output, cacheRead = 0, cacheWrite = 0) => ({ billing: "subscription", input, output, read: cacheRead, write: cacheWrite, cost: null });
const METERED = { billing: "metered", input: 13, output: 6, read: 0, write: 0, cost: 0.00042 };
const CODEX_ROW = sub(100, 40, 200);

const KINDS = [
  { name: "subscription", model: "", engine: false, before: [sub(11, 5, 100, 20)], after: [sub(7, 3)] },
  { name: "metered", model: "openrouter::m1", get engine() { return metered({ limitIn: 2 }).engine; }, before: [METERED], after: [METERED] },
];

for (const k of KINDS) {
  test(`(1) subagent parked at the limit, orderly server end, restart, continued => every turn once (${k.name})`, async () => {
    await withAgentsServer(async (ctx) => {
      const { chat, waitForTruthy } = ctx;
      registerRunKind(`test-server-end-${chat.id}`, (c) => ({ ...runKindDefault(c), hold: false }), { detects: (c) => c.id === chat.id });
      const parked = () => waitForTruthy(() => liveAgents().some((a) => a.chatId === chat.id && a.status === "parked"), "parked");
      await say(ctx, [AGENT(k.model ? { model: k.model } : {})]);
      const { agentId } = JSON.parse(await answerOf(ctx, "agent"));
      await parked();
      assert.deepEqual(rows(), [], "a parked agent is booked at its end");

      await ctx.restart({ withBackground: true });
      assert.deepEqual(rows(), k.before, "the server end books the turn before parking");
      reportOrphaned();
      await parked();
      assert.ok(wakeParkedNow() > 0);
      await waitForTruthy(() => store.subagentHeader(chat.id, agentId)?.state === "finished", "the continued agent ended");
      assert.deepEqual(rows(), [...k.before, ...k.after], "the continuation books only what came after it");
    }, { claude, engine: k.engine });
  });

  test(`(2) workflow agent parked at the limit, orderly server end, restart, continued => every turn once (${k.name})`, async () => {
    await withAgentsServer(async (ctx) => {
      const { waitForTruthy } = ctx;
      const runId = await startWorkflow(ctx, k.model);
      await waitForTruthy(() => store.readDynJournal(runId).some((e) => e.image), "parked in the journal");
      assert.deepEqual(rows(), []);

      await ctx.restart({ withBackground: true });
      assert.deepEqual(rows(), k.before, "the server end books the turn before parking");
      await fireHooks("restartGrace", {});
      await waitForTruthy(() => wakeParkedNow() > 0, "picked up parked");
      await waitForTruthy(() => store.readDynRun(runId)?.status !== "running", "run ended");
      assert.equal(store.readDynRun(runId).status, "finished");
      assert.deepEqual(rows(), [...k.before, ...k.after], "the continuation books only what came after it");
    }, { claude, engine: k.engine });
  });
}

test("(3) workflow agent that continued after its limit and stands mid-turn at the server end => its park image brings nothing back", async () => {
  await withAgentsServer(async (ctx) => {
    const { root, gate, waitForTruthy } = ctx;
    fs.writeFileSync(path.join(root, "hold-second"), "1");
    const runId = await startWorkflow(ctx);
    await waitForTruthy(() => store.readDynJournal(runId).some((e) => e.image), "parked in the journal");
    assert.ok(wakeParkedNow() > 0);
    await gate.reached("side");

    await ctx.restart({ withBackground: true });
    assert.deepEqual(rows(), [sub(18, 8, 100, 20)], "both turns at the server end");
    await fireHooks("restartGrace", {});
    await waitForTruthy(() => store.readDynRun(runId)?.status !== "running", "run ended");
    assert.equal(read(root, "starts"), "3", "it continued its session");
    assert.deepEqual(rows(), [sub(18, 8, 100, 20), sub(4, 2)]);
  }, { claude });
});

test("(4) booking and emptying the image are one write", async () => {
  await withAgentsServer(async ({ chat }) => {
    const image = { agentId: "agent-one-write", name: "x", provider: "claude", sessionId: "s", state: "parked", status: "parked", open: { input: 11, output: 5, cached: 0 } };
    store.rememberSubagent(chat.id, image);
    const event = { chatId: chat.id, agentId: image.agentId, provider: "claude", billing: "subscription", kind: "sub", input: 11, output: 5 };
    assert.throws(() => store.addUsageEventWith(event, () => { throw new Error("disk full"); }), /disk full/);
    assert.deepEqual(rows(), [], "without the second write no row — the restart books from the image");
    assert.deepEqual(store.subagentHeader(chat.id, image.agentId).open, image.open);

    store.addUsageEventWith(event, () => store.subagentBooked(chat.id, image.agentId, 5));
    const { open, ...rest } = store.subagentHeader(chat.id, image.agentId);
    assert.equal(open, undefined, "booked: nothing open any more");
    assert.deepEqual([rest.state, rest.status, rest.bookedUntil], ["parked", "parked", 5], "the rest of the image stands");
    assert.equal(rows().length, 1);
  });
});

test("(9) hard crash while parked: the image still carries its amount => booked once with the continuation, cache read and write apart", async () => {
  await withAgentsServer(async ({ chat, root, waitForTruthy }) => {
    registerRunKind(`test-server-end-${chat.id}`, (c) => ({ ...runKindDefault(c), hold: false }), { detects: (c) => c.id === chat.id });
    fs.writeFileSync(path.join(root, "starts"), "1"); // its next start is the one after the limit
    store.rememberSubagent(chat.id, { agentId: "agent-crashed", name: "side", type: "general-purpose", prompt: "Work.", provider: "claude", model: "claude-haiku-4-5-20251001",
      sessionId: "side-session", state: "parked", status: "parked", parkedUntil: 1, parkAttempts: 1, cwd: root, startedAt: 1, billing: "subscription",
      usage: { input: 11, output: 5, cached: 120, cacheRead: 100, cacheWrite: 20 }, open: { input: 11, output: 5, cached: 120, cacheRead: 100, cacheWrite: 20 } });
    reportOrphaned();
    await waitForTruthy(() => store.subagentHeader(chat.id, "agent-crashed")?.state === "finished", "the continued agent ended");
    assert.deepEqual(rows(), [sub(18, 8, 100, 20)]);
  }, { claude });
});

// An outer-loop agent on the chat that runs after every turn end — created through the routes (the server is its own process).
async function outerLoopOnChat(ctx, provider, model) {
  const { base, ws, chat } = ctx;
  const a = await post(`${base}/api/workspaces/${ws.id}/outer-loop`, { name: "Observer", job: "Observe.", trigger: [{ kind: "run_end" }], provider, model, defaultNew: false, tools: [], builtin: [], mcp: {}, enabled: true });
  const id = a.id || a.agent?.id;
  assert.ok(id, JSON.stringify(a));
  await json(`${base}/api/chats/${chat.id}/outer-loop/${id}/active`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
  await say(ctx, []);
}

test("(5) Codex workflow agent mid-turn at the end of the server process => the turn from the rollout, one row", async () => {
  await withAgentsServer(async (ctx) => {
    await startWorkflow(ctx, "codex::gpt-5.6-sol");
    await ctx.gate.reached("codex");
    assert.deepEqual(await ctx.signal("SIGTERM").ended, { code: 0, signal: null });
    assert.deepEqual(fromFile(ctx, rows), [CODEX_ROW]);
  }, { claude, codex: CODEX, childProcess: true });
});

test("(5) Codex outer-loop run mid-turn at the end of the server process => the turn from the rollout, one row", async () => {
  await withAgentsServer(async (ctx) => {
    await outerLoopOnChat(ctx, "codex", "gpt-5.6-sol");
    await ctx.gate.reached("codex");
    assert.deepEqual(await ctx.signal("SIGTERM").ended, { code: 0, signal: null });
    assert.deepEqual(fromFile(ctx, rows), [CODEX_ROW]);
    assert.equal(fromFile(ctx, (d) => d.prepare("SELECT source FROM usage_events WHERE kind = 'sub'").get().source), "outer_loop");
  }, { claude, codex: CODEX, childProcess: true });
});

test("(6) Codex subagent of the chat mid-turn at the end of the server process => one row, the next start adds none", async () => {
  await withAgentsServer(async (ctx) => {
    await say(ctx, [AGENT({ model: "codex::gpt-5.6-sol" })]);
    await ctx.gate.reached("codex");
    await ctx.restart({ withBackground: true }); // the late booking runs before the new process listens
    assert.deepEqual(fromFile(ctx, rows), [CODEX_ROW]);
  }, { claude, codex: CODEX, childProcess: true });
});

test("(7) metered outer-loop run mid-turn at the end of the server process => its exact sum, one row", async () => {
  const { engine, stands } = metered({ standsIn: 2 });
  await withAgentsServer(async (ctx) => {
    await outerLoopOnChat(ctx, "openrouter", "m1");
    await stands;
    assert.deepEqual(await ctx.signal("SIGTERM").ended, { code: 0, signal: null });
    assert.deepEqual(fromFile(ctx, rows), [METERED]);
  }, { claude, engine, childProcess: true });
});

test("(8) outer-loop run parked at the server end => booked there, the row stays parked", async () => {
  await withAgentsServer(async (ctx) => {
    await outerLoopOnChat(ctx, "claude", "claude-haiku-4-5-20251001");
    await ctx.waitForTruthy(() => store.outerLoopRunsParked().length === 1, "run parked");
    assert.deepEqual(rows(), []);
    await ctx.restart({ withBackground: true });
    assert.deepEqual(rows(), [sub(11, 5, 100, 20)]);
    assert.equal(store.outerLoopRunsParked().length, 1);
  }, { claude });
});
