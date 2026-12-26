// EVERY beginning of a turn carries the digest of the chat's tree (runs/tree.js digestOfTurn): a new run, and inside the running process
// the queue at a result, an entry in the wait phase, a subagent's report and a wakeup. A turn that begins without it hears nothing of
// what changed, and nobody notices. Real server and real runs; the provider and the source of the digest are played, so each turn shows
// its own number. That a chat without news keeps its input byte for byte: golden-runs.test.js and chat-tree.test.js (9).
//
// Sabotages, each seen red:
//   do-run.js injectPendingAgents without digestOfNextTurn                      => (2)
//   do-run.js injectWakeup without digestOfNextTurn                             => (3)
//   queue.js injectEntry / injectNextRunInput without it                        => (1)
//   do-run.js injectPendingAgents, injectWakeup: `carried` not called           => (2), (3)
//   queue.js digestOfNextTurn: digestSeen not called before                     => (1), (2), (3)
//   do-run.js doRun: `resumed` not handed over                                  => (1), (4)
//   do-run.js doRun: `resumed` false because of an open compaction hint         => (4)
//   runs/tree.js digestOfTurn: `resumed` missing counts as false                => (1)
//   runs/tree.js digestOfTurn: `accepted` not taken back                        => (5)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { earmarkCompaction } from "../electron/server/runs/hints.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { runWaiting, running } from "../electron/server/runs/state.js";
import { digestOfTurn, digestSeen, inputAccepted, setTreeSource } from "../electron/server/runs/tree.js";
import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";

// What a turn does stands in its text: BASH a command without an end · AGENT a background agent · WAKE a wakeup · GATE:x waits there.
const claude = fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify(text) + "\\n");
  if (text.includes("BASH")) backgroundBash("b1", "npm run dev");
  if (text.includes("AGENT")) {
    const input = { description: "Helper", prompt: "Look it up", run_in_background: true };
    say({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__cbase__cbase_agent", id: "toolu_a", input }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_a", content: textOf(await mcpCall("cbase_agent", input)) }] } });
  }
  if (text.includes("WAKE")) {
    say({ type: "assistant", message: { content: [{ type: "tool_use", name: "ScheduleWakeup", id: "toolu_w", input: { delaySeconds: 1, prompt: "Check the build", reason: "it runs" } }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_w", content: "Wakeup scheduled." }] } });
  }
  const at = text.match(/GATE:(\\w+)/);
  if (at) await gate(at[1]);
  say({ type: "assistant", message: { content: [{ type: "text", text: "noted" }] } });
  finished();
  say({ type: "result", result: "noted", session_id: "main-" + process.pid });
`, sub: `
  await gate("agent");
  say({ type: "assistant", message: { content: [{ type: "text", text: "FINDING" }] } });
  finished();
  say({ type: "result", result: "FINDING", session_id: "sub-" + process.pid });
` });

/** `log`: "ask 1", "carried 1", "seen", in their order; `resumed`: what each asking was told. */
const scene = (fn) => withAgentsServer(async (ctx) => {
  const { base, chat, root, waitForTruthy } = ctx;
  const log = [], resumed = [];
  setTreeSource({
    prompt: () => "",
    digest: (c, toolset, options) => {
      if (c.id !== chat.id) return null;
      const n = resumed.push(options.resumed);
      log.push(`ask ${n}`);
      return { text: `<digest ${n}>`, carried: () => log.push(`carried ${n}`) };
    },
    seen: (id) => { if (id === chat.id) log.push("seen"); },
  });
  const turns = () => { try { return fs.readFileSync(path.join(root, "turns.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const post = (p, body = {}, method = "POST") => json(`${base}/api${p}`, { method, body: JSON.stringify(body) });
  await fn({ ...ctx, id: chat.id, log, resumed, turns, post, say: (text) => post(`/chats/${chat.id}/message`, { text }),
    turn: (n) => waitForTruthy(() => turns().length >= n, `turn ${n}`), waits: () => waitForTruthy(() => runWaiting.has(chat.id), "the wait phase"),
    over: () => waitForTruthy(() => !running.has(chat.id), "the run is over") });
}, { claude });
/** Turn n begins with digest n, once, in front of what the turn is about. */
function carries(turns, about) {
  assert.equal(turns.length, about.length, JSON.stringify(turns));
  about.forEach((what, i) => {
    assert.equal(turns[i].indexOf(`<digest ${i + 1}>\n\n---\n\n`), 0, turns[i]);
    assert.equal(turns[i].match(/<digest/g).length, 1, turns[i]);
    assert.ok(turns[i].includes(what), turns[i]);
  });
}
/** In one process: what a turn carried counts as read before the next one asks, and the last one's at the end. */
const inOrder = (n) => Array.from({ length: n }, (_, i) => [...(i ? ["seen"] : []), `ask ${i + 1}`, `carried ${i + 1}`]).flat();

test("(1) a new run, the queue at the result, and an entry in the wait phase", () => scene(async (s) => {
  await s.say("first BASH GATE:one");
  await s.gate.reached("one");
  await s.say("second");
  s.gate.open("one");
  await s.turn(2);
  await s.waits();
  deliverUserPrompt(store.getChat(s.id), { prompt: "a notice", display: "a notice", cause: "agent" });
  await s.turn(3);
  await s.waits();
  carries(s.turns(), ["first", "second", "a notice"]);
  assert.deepEqual(s.log, inOrder(3));
  assert.deepEqual(s.resumed, [false, true, true], "inside a process nothing was forgotten");
  await s.post(`/chats/${s.id}/stop`);
  await s.over();
  assert.equal(s.log.at(-1), "seen");
}));

test("(2) a subagent's report that its turn waited for", () => scene(async (s) => {
  const ws = `/workspaces/${s.ws.id}/workflows`;
  const flow = await s.post(ws, { name: "W" });
  const nodes = [{ id: "s", type: "start", title: "Start" }, { id: "n", type: "instruction", title: "N", text: "the step AGENT" }, { id: "e", type: "end", title: "End" }];
  await s.post(`${ws}/${flow.id}`, { run: { doneAll: false }, graph: { nodes, edges: [{ from: "s", to: "n" }, { from: "n", to: "e" }] } }, "PUT");
  await s.post(`/chats/${s.id}/workflow`, { workflowId: flow.id });
  await s.gate.reached("agent");
  await s.waits();
  s.gate.open("agent");
  await s.turn(2);
  await s.waitForIdle();
  carries(s.turns(), ["the step", "FINDING"]);
  assert.deepEqual(s.log.slice(0, 5), inOrder(2));
}));

test("(3) a wakeup inside the running process", async () => {
  const clock = { CBASE_WAKEUP_ROUND_MS: "1000", CBASE_WAKEUP_SELF_DELAY_MS: "200" }; // else it comes at the next full minute
  const before = Object.fromEntries(Object.keys(clock).map((k) => [k, process.env[k]]));
  Object.assign(process.env, clock);
  try {
    await scene(async (s) => {
      await s.say("first WAKE");
      await s.turn(2);
      await s.waitForIdle();
      carries(s.turns(), ["first", "Check the build"]);
      assert.deepEqual(s.log.slice(0, 5), inOrder(2));
    });
  } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

test("(4) a new run says whether the context still carries what earlier turns were told", () => scene(async (s) => {
  for (const [i, text] of ["one", "two", "three", "four"].entries()) {
    if (i === 2) earmarkCompaction(s.id);
    if (i === 3) store.updateChat(s.id, { claudeSessionId: null });
    await s.say(text);
    await s.turn(i + 1);
    await s.waitForIdle();
  }
  assert.deepEqual(s.resumed, [false, true, true, false], "a fresh session, a resumed one, a compacted one (runs/tree.js treeForgotten says so), a lost one");
}));

test("(5) that the model had an input counts for this one turn, and for this one attempt at it", () => {
  const seen = [];
  setTreeSource({ digest: () => null, seen: (id, { accepted }) => { seen.push([id, accepted]); } });
  const turn = (id, ...steps) => { for (const step of steps) step(id); digestSeen(id); return seen.at(-1); };
  const asks = (id) => { digestOfTurn({ id }); };
  assert.deepEqual(turn("a", asks), ["a", false]);
  assert.deepEqual(turn("a", asks, inputAccepted, inputAccepted), ["a", true]);
  assert.deepEqual(turn("a", asks), ["a", false], "the turn before does not speak for this one");
  // The attempt to resume a lost session is made again without one: what became of the first input says nothing (do-run.js deleteInputs).
  assert.deepEqual(turn("a", asks, inputAccepted, asks), ["a", false]);
  inputAccepted("b");
  assert.deepEqual(turn("a", asks), ["a", false], "nor does another chat");
});
