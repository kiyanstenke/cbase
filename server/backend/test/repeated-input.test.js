// The loop engine keeps no session: its memory is the look-back from the database, and the input of the turn goes behind it. So a turn that is
// sent AGAIN must not stand in the look-back as well — whatever row the repetition or its surroundings wrote behind it.
//
//   (1) rows only: which rows behind the input say nothing, and which end it (nothing the model has not read may vanish)
//   (2) after a crash, with a monitor that ended with the server
//   (3) after a usage limit at the first request, continued twice
//   (4) a command step of a graph workflow
//
// Counter-tests (sabotage in providers/transcript.js rowsOfTheInput ⇒ red):
//   `resumed` not among the rows of a repetition      => (1) (2)
//   the `limit` row not among them                    => (1) (3)
//   do-run.js: the wording of an attempt nobody answered not deleted => (3)
//   the command row of a workflow not among them      => (1) (4)
//   do-run.js: the hints of a turn parked without an answer consumed => (3)
//   the rows of a repetition also skipped behind a found message => (1) "a message nobody answered stays"
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { depositHint } from "../electron/server/runs/hints.js";
import { buildTranscript } from "../electron/server/providers/transcript.js";
import { plan, withProviders } from "./chat-tree-harness.mjs";

const LIMIT = "You've hit your session limit. Try again in 2 hours.";
const times = (text, word) => text.split(word).length - 1;

test("(1) the rows behind an input that is sent again", () => {
  const row = (role, o) => ({ role, text: typeof o === "string" ? o : JSON.stringify(o) });
  const before = [row("user", "ONE"), row("assistant", "A1")];
  const texts = (...rows) => buildTranscript([...before, ...rows], {}).map((m) => m.content).slice(2);
  const resumed = row("meta", { resumed: true }), limit = row("limit", { kind: "wait" }), sent = row("input", { text: "[date]\n\nTWO" });
  const command = row("workflow", { kind: "command", native: false, command: "TWO" });

  assert.deepEqual(texts(row("user", "TWO"), resumed), [], "a restart");
  assert.deepEqual(texts(row("user", "TWO"), row("hint", "The monitor ended."), row("monitor", { event: "ended", taskId: "m" }), resumed, resumed), [], "a second one, with a monitor");
  assert.deepEqual(texts(row("user", "TWO"), limit, limit), [], "a usage limit");
  assert.deepEqual(texts(row("user", "TWO"), command), [], "a command step");
  assert.deepEqual(texts(row("user", "TWO"), command, limit, limit), [], "a command step at the limit");

  // A message nobody answered stays, whatever came after it.
  assert.deepEqual(texts(row("user", "TWO"), limit, row("user", "THREE")), ["TWO"], "the waiting turn was called off");
  assert.deepEqual(texts(row("user", "TWO"), sent, row("user", "THREE")), ["[date]\n\nTWO"], "the turn failed");
  assert.deepEqual(texts(row("user", "TWO"), sent, row("user", "THREE"), resumed), ["[date]\n\nTWO"], "the one after it was interrupted");
  assert.deepEqual(texts(row("user", "TWO"), row("meta", { interrupted: true, gaveUp: true }), row("user", "THREE")), ["TWO"], "given up after the restarts");
  assert.deepEqual(texts(row("user", "TWO"), row("workflow", { kind: "step" })), ["TWO"], "the first step of a workflow is not the message before it");
  // Work the turn has already done stays, with the input it began with.
  assert.deepEqual(texts(row("user", "TWO"), sent, row("assistant", "HALF"), limit, limit), ["[date]\n\nTWO", "HALF"]);
});

test("(2) a crash: the repeated turn stands in the request once, also with a monitor", async () => {
  await withProviders(async ({ chatAt, call, turns, gate, crash, waitForQuiet, waitForTruthy }) => {
    const c = await chatAt("openrouter");
    await call("POST", `/api/chats/${c.id}/message`, { text: `FIRST-MESSAGE ${plan([["tool", "cbase_monitor", { command: "sleep 600", description: "watch", report: "end" }], ["say", "A1"]])}` });
    await waitForTruthy(async () => (await call("GET", `/api/chats/${c.id}/log`)).body.some((r) => r.role === "assistant" && r.text === "A1"), "the first turn");
    await call("POST", `/api/chats/${c.id}/message`, { text: `CRASHES ${plan([["gate", "g"], ["say", "A2"]])}` });
    await gate.reached("g");
    await crash();
    gate.open("g");
    await waitForTruthy(() => turns().filter((t) => t.text.includes("CRASHES")).length === 2, "the repetition");
    await waitForQuiet();
    const again = turns().filter((t) => t.text.includes("CRASHES"))[1];
    assert.equal(times(again.sees, "CRASHES"), 1, again.sees.slice(-1500));
    assert.equal(times(again.sees, "FIRST-MESSAGE"), 1, "what was before it stands there");
  }, { childProcess: true });
});

test("(3) a usage limit at the first request: every continuation carries the input once", async () => {
  await withProviders(async ({ chatAt, call, turns, waitForTruthy, waitForIdle }) => {
    const c = await chatAt("openrouter");
    await call("POST", `/api/chats/${c.id}/message`, { text: `FIRST-MESSAGE ${plan([["say", "A1"]])}` });
    await waitForIdle();
    depositHint(c.id, "SILENT-HINT", { source: "test" });
    await call("POST", `/api/chats/${c.id}/message`, { text: `LIMITED ${plan([["fail", LIMIT]])}` });
    const at = () => turns().filter((t) => t.text.includes("LIMITED"));
    for (const n of [2, 3]) {
      await waitForIdle();
      await waitForTruthy(() => store.getPendingResume(c.id), "parked");
      await call("POST", `/api/chats/${c.id}/auto-continue/now`, { anyway: true });
      await waitForTruthy(() => at().length === n, "the continuation");
    }
    await waitForIdle();
    assert.deepEqual(at().map((t) => times(t.sees, "LIMITED")), [1, 1, 1]);
    assert.deepEqual(at().map((t) => times(t.sees, "FIRST-MESSAGE")), [1, 1, 1]);
    assert.deepEqual(at().map((t) => times(t.sees, "SILENT-HINT")), [1, 1, 1], "what stood in front of the failed input goes along");
    await call("DELETE", `/api/chats/${c.id}/auto-continue`);
    // Called off, the message was never answered: it stays in the history of the next one.
    await call("POST", `/api/chats/${c.id}/message`, { text: `NEXT ${plan([["say", "A3"]])}` });
    await waitForIdle();
    assert.equal(times(turns().find((t) => t.text.includes("NEXT")).sees, "LIMITED"), 1);
  });
});

test("(4) a command step of a workflow stands in the request once", async () => {
  await withProviders(async ({ chatAt, call, turns, ws, waitForTruthy, waitForQuiet }) => {
    const c = await chatAt("openrouter");
    const nodes = [{ id: "s", type: "start", title: "Start" }, { id: "n", type: "command", title: "C", command: `RUN-COMMAND ${plan([["say", "S1"]])}` }, { id: "e", type: "end", title: "End" }];
    const flow = (await call("POST", `/api/workspaces/${ws.id}/workflows`, { name: "Flow" })).body;
    await call("PUT", `/api/workspaces/${ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, graph: { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) } });
    await call("POST", `/api/chats/${c.id}/workflow`, { workflowId: flow.id, input: "" });
    await waitForTruthy(() => store.getWorkflowRun(c.id)?.status === "done", "the workflow");
    await waitForQuiet();
    assert.equal(times(turns().find((t) => t.text.includes("RUN-COMMAND")).sees, "RUN-COMMAND"), 1);
  });
});
