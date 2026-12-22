// The call log of an outer loop run and the brake of the agenda keeper (outerloop/calls.js, wired in outerloop/run.js).
// Failure mode: a keeper run on a large agenda ended at the loop engine's step cap (60 rounds, 2.3 M input tokens) — the agenda
// read once, then about 59 small calls in a row — and nothing recorded which call it repeated.
//   (1) the watch: a call over `cap` stops once; `failStreak` failed results in a row stop once, a successful one resets the
//       streak; a result without a call of the run is no call; the log keeps the order, cuts failures to CALL_ERROR_MAX and
//       counts what is over CALL_LOG_MAX in `{ more }`; without a brake nothing ever stops
//   (1b) `sameFail` (timeline agent): the same failure stops at its fifth time also with successes in between; different ones do not
//   (2) through the real server: a keeper run whose agent keeps failing ends `error` with the brake's reason after
//       KEEPER_FAIL_STREAK failed calls — its log in the row, the watermark unmoved; another agent with the same agent body is not
//       braked, finishes and logs every call; the public run shape carries no `calls`
// COUNTER-TESTS: calls.js without the streak check => (1), (2); calls.js the key of a failure without its error => (1b); run.js `sink` back to `() => {}` => (2) (no log, no brake);
// run.js without the `k.stop` branch in runEnd => (2) (the run ends as "stopped" without the reason); run.js the watch with the
// brake for every agent => (2).
//
// Run (alone): CBASE_UI_LANG=de CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_SWEEP_MS=2000
// CBASE_AGENT_STALL_MS=3600000 CBASE_MAIN_AGENT_WAIT_MS=3600000 CBASE_EMBED_OFFLINE=1 node --test server/backend/test/outerloop-calls.test.js

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { FRAME_IDENTIFIER_LINE } from "../electron/server/outerloop/input.js";
import { agendaKeeperId } from "../electron/server/outerloop/seed.js";
import { startOuterLoopRun } from "../electron/server/outerloop/run.js";
import { publicRun } from "../electron/server/outerloop/publiclyVisible.js";
import { CALL_ERROR_MAX, CALL_LOG_MAX, KEEPER_FAIL_STREAK, TIMELINE_SAME_FAIL, createCallWatch } from "../electron/server/outerloop/calls.js";
import { fakeClaude, withAgentsServer } from "./agent-harness.mjs";

const MODEL = "claude-haiku-4-5-20251001";
const use = (id, name) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } });
const result = (id, ok, text = "") => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: !ok }] } });

test("(1) the watch: cap and fail streak stop once, success resets, foreign results are no call, the log is compact", () => {
  const capped = createCallWatch({ cap: 3 });
  const stops = [];
  for (let i = 1; i <= 6; i++) {
    stops.push(capped.observe(use(`c${i}`, "cbase_agenda")));
    stops.push(capped.observe(result(`c${i}`, true)));
  }
  assert.deepEqual(stops.filter(Boolean), [{ kind: "cap", count: 3 }], "the fourth call stops — once");

  const w = createCallWatch({ failStreak: 3 });
  const seen = [];
  const step = (i, ok) => { seen.push(w.observe(use(`s${i}`, "cbase_agenda_maintain"))); seen.push(w.observe(result(`s${i}`, ok, `409 CHAT_WORKING ${"x".repeat(300)}`))); };
  step(1, false); step(2, false); step(3, true); // reset
  step(4, false); step(5, false);
  assert.deepEqual(seen.filter(Boolean), [], "two failures, a success, two failures: no stop yet");
  assert.equal(w.observe(result("unknown", false, "not ours")), null, "a result without a call of this run counts for nothing");
  step(6, false);
  const stop = seen.filter(Boolean);
  assert.equal(stop.length, 1);
  assert.equal(stop[0].kind, "streak");
  assert.equal(stop[0].last.tool, "cbase_agenda_maintain");
  step(7, false);
  assert.equal(seen.filter(Boolean).length, 1, "it stops once");
  const log = w.log();
  assert.deepEqual(log.map((e) => e.ok), [false, false, true, false, false, false, false], "order kept, the foreign result not in it");
  assert.ok(log.filter((e) => !e.ok).every((e) => [...e.error].length === CALL_ERROR_MAX && e.error.startsWith("409 CHAT_WORKING")), "failures cut");

  const free = createCallWatch();
  for (let i = 0; i < CALL_LOG_MAX + 5; i++) {
    assert.equal(free.observe(use(`f${i}`, "cbase_chat_analysis")), null);
    assert.equal(free.observe(result(`f${i}`, false, "no")), null, "without a brake nothing stops");
  }
  const long = free.log();
  assert.equal(long.length, CALL_LOG_MAX + 1);
  assert.deepEqual(long.at(-1), { more: 5 });
});

test("(1b) the same failure again and again stops, different failures do not", () => {
  const w = createCallWatch({ sameFail: TIMELINE_SAME_FAIL });
  let n = 0;
  const step = (ok, text = "") => { n += 1; w.observe(use(`x${n}`, "cbase_timeline_write")); return w.observe(result(`x${n}`, ok, text)); };
  for (let i = 0; i < 20; i++) assert.equal(step(false, `409 DUPLICATE: already carries event tl_${i}`), null, "twenty different rejections are work");
  for (let i = 1; i < TIMELINE_SAME_FAIL; i++) {
    assert.equal(step(false, "400 KIND: kind is one of …"), null);
    assert.equal(step(true), null, "a success in between");
  }
  assert.deepEqual(step(false, "400 KIND: kind is one of …"),
    { kind: "same", count: TIMELINE_SAME_FAIL, last: { tool: "cbase_timeline_write", ok: false, error: "400 KIND: kind is one of …" } });
  assert.equal(step(false, "400 KIND: kind is one of …"), null, "once");
});

// The outer-loop agent in fake Claude: calls a tool that fails, again and again (more than the brake allows), then finishes with a
// note. The tool calls are stream-json events like a real CLI emits them — the run sees them through its core.
const FAILS = KEEPER_FAIL_STREAK + 3;
const OL_BODY = `
if (joined.includes(${JSON.stringify(FRAME_IDENTIFIER_LINE)})) {
  for (let i = 1; i <= ${FAILS}; i++) {
    say({ type: "assistant", message: { id: "ol-" + i, usage: { input_tokens: 10, output_tokens: 1 }, content: [{ type: "tool_use", id: "tu-" + i, name: "mcp__cbase__cbase_agenda_maintain", input: {} }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu-" + i, content: "409 CHAT_WORKING: the chat is working", is_error: true }] } });
  }
  say({ type: "assistant", message: { id: "ol-end", usage: { input_tokens: 10, output_tokens: 3 }, content: [{ type: "text", text: "Nothing changed." }] } });
  finished(); say({ type: "result", result: "Nothing changed.", session_id: "ol-session" });
  return;
}
finished(); say({ type: "result", result: "finished", session_id: "main-session" });
`;

const isClosed = (id) => ["finished", "error", "aborted"].includes(store.outerLoopRun(id)?.state);

test("(2) a keeper run that keeps failing is stopped with its log; another agent is not braked and logs every call", async () => {
  await withAgentsServer(async ({ ws, chat, waitForTruthy }) => {
    store.addMessage(chat.id, "user", "Please rebuild the checkout.", 1000);
    store.addMessage(chat.id, "assistant", "The checkout is rebuilt.", 1001);

    const keeper = store.changeOuterLoopAgent(agendaKeeperId(ws.id), { provider: "claude", model: MODEL });
    store.setOuterLoopActive(keeper.id, chat.id, true, 0);
    const k = await startOuterLoopRun({ agent: store.outerLoopAgent(keeper.id), chat, trigger: "quiet" });
    assert.equal(k.started, true, JSON.stringify(k));
    await waitForTruthy(() => isClosed(k.runId), "keeper run ended");
    const kr = store.outerLoopRun(k.runId);
    assert.equal(kr.state, "error", JSON.stringify(kr));
    assert.match(kr.error, new RegExp(`${KEEPER_FAIL_STREAK}`), kr.error);
    assert.match(kr.error, /cbase_agenda_maintain/, "the last failed call is named");
    assert.equal(kr.untilMessageId, 0, "the watermark does not move");
    assert.ok(kr.calls.length >= KEEPER_FAIL_STREAK && kr.calls.length < FAILS, `stopped midway: ${kr.calls.length} calls logged`);
    assert.ok(kr.calls.every((c) => c.ok === false && /CHAT_WORKING/.test(c.error)), JSON.stringify(kr.calls));
    assert.equal("calls" in publicRun(kr), false, "the run lists carry no call log");

    const other = store.createOuterLoopAgent({ id: "e0000000-0000-4000-8000-0000000000c1", workspaceId: ws.id, name: "Reviewer",
      trigger: [{ kind: "quiet", minutes: 5 }], provider: "claude", model: MODEL });
    store.setOuterLoopActive(other.id, chat.id, true, 0);
    const o = await startOuterLoopRun({ agent: store.outerLoopAgent(other.id), chat, trigger: "quiet" });
    assert.equal(o.started, true, JSON.stringify(o));
    await waitForTruthy(() => isClosed(o.runId), "other run ended");
    const or = store.outerLoopRun(o.runId);
    assert.equal(or.state, "finished", JSON.stringify(or));
    assert.equal(or.calls.length, FAILS, "every call logged");
  }, { claude: fakeClaude({ main: OL_BODY }) });
});
