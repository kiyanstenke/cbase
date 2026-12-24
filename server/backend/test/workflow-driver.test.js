// What the driver of a graph workflow (workflows/driver.js) promises while it advances. Real server, real driver, fake Claude.
//
// The promises, each with the way that breaks it (each shown red once):
//   (1) The step limit stops only what would COST a step: a run whose last allowed step is followed by a condition and the end is
//       "done", one with another step or a start message ahead fails (counter-test: the check without its second half => red).
//   (2) The step the run stands on is replaced in the editor: whether it runs, waits for an answer, holds at the completion gate,
//       was stopped or asks a question card, and whether the human answers or skips — the run ends "failed" and names the step,
//       never "done" with the rest left out (counter-tests: driver, gate, answer and skip without wf.stepGone => red each).
//   (3) The bell "step reached" rings once per visit, also when the driver compacts before the step, continues after the round cap
//       or judges a condition anew after the usage limit (counter-tests: without wf.reachedNoted, and with the mark not stored => red).

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { fakeClaude, json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { fireAutoContinue } from "../electron/server/runs/auto-continue.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { WORKFLOW_MAX_STEPS } from "../electron/server/workflows/run-state.js";

const claude = fakeClaude({
  main: `
  fs.appendFileSync(path.join(LOCATION, "turns.log"), String(text).replace(/\\s+/g, " ") + "\\n");
  const g = (String(text).match(/HALT:(\\w+)/) || [])[1];
  if (g) await gate(g);
  finished();
  // "FULL": the turn reports a context that makes the driver compact before the next step.
  if (/FULL/.test(text)) say({ type: "assistant", message: { usage: { input_tokens: 190000 }, content: [{ type: "text", text: "Done" }] } });
  say({ type: "result", result: "Done", session_id: "s-main" });`,
  // "limit-on" in the location: a verdict meets the usage limit (CLI wording, reset in an hour — only the test wakes it).
  oneshot: `
  if (fs.existsSync(path.join(LOCATION, "limit-on"))) {
    process.stderr.write("Claude usage limit reached · resets at " + new Date(Date.now() + 3600000).toISOString() + "\\n");
    process.exit(1);
  }
  respond(/condition/i.test(prompt) ? '{"yes": true, "note": "yes"}' : "Summary of the history");`,
});
const turns = (root) => { try { return fs.readFileSync(path.join(root, "turns.log"), "utf8"); } catch { return ""; } };

const START = { id: "s", type: "start", title: "Start" };
const END = { id: "e", type: "end", title: "End" };
const step = (id, text, extra = {}) => ({ id, type: "instruction", title: id.toUpperCase(), text, ...extra });
const chain = (...ids) => ids.slice(1).map((to, i) => ({ from: ids[i], to }));
function workflow(ws, name, nodes, edges, run = {}) {
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, projectId: null, name, createdAt: now, updatedAt: now, graph: { nodes, edges } });
  return store.updateWorkflow(w.id, { run: { doneAll: false, ...run }, lock: { scope: "off" } });
}
const start = (chat, w) => beginWorkflow(store.getChat(chat.id), store.getWorkflow(w.id), "go");
const runOf = (chat) => store.getWorkflowRun(chat.id);
const ended = async (chat) => { await waitForTruthy(() => !store.workflowOpen(runOf(chat)), "the run has ended"); return runOf(chat); };

test("(1) the step limit: behind the last allowed step a condition and the end still pass, a further step or start message does not", async () => {
  await withAgentsServer(async ({ ws, chat, root, gate, waitForIdle }) => {
    // The step at its gate becomes the last allowed one — sixty real turns would prove nothing more.
    const atTheLimit = async (name, rest, edges) => {
      start(chat, workflow(ws, name, [START, step("a", `HALT:${name}`), ...rest, END], edges));
      await gate.reached(name);
      store.updateWorkflowRun(chat.id, { step: WORKFLOW_MAX_STEPS });
      gate.open(name);
      const run = await ended(chat);
      await waitForIdle();
      return run;
    };
    const passed = await atTheLimit("end", [{ id: "c", type: "condition", title: "Clean?", text: "Is it clean?" }],
      [...chain("s", "a", "c"), { from: "c", to: "e", branch: "true" }, { from: "c", to: "a", branch: "false" }]);
    assert.deepEqual([passed.status, passed.note], ["done", ""]);
    assert.equal(passed.step, WORKFLOW_MAX_STEPS);

    const further = await atTheLimit("further", [step("b", "ONE-TOO-MANY")], chain("s", "a", "b", "e"));
    assert.equal(further.status, "failed");
    assert.match(further.note, new RegExp(String(WORKFLOW_MAX_STEPS)));

    // A start message is a turn of its own, also on a node that costs no step itself; `/clear` is none.
    const message = (command) => [{ id: "l", type: "loop", title: "Files", items: ["x"], command }];
    const loop = [...chain("s", "a", "l"), { from: "l", to: "a", branch: "each" }, { from: "l", to: "e", branch: "done" }];
    const command = await atTheLimit("command", message("MESSAGE-TOO-MANY"), loop);
    assert.equal(command.status, "failed");
    assert.ok(!/ONE-TOO-MANY|MESSAGE-TOO-MANY/.test(turns(root)), turns(root));
  }, { claude });
});

test("(2) a step replaced while the run stands on it: the run fails and names the step, in every way it can stand there", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, gate, waitForIdle }) => {
    const waiting = () => waitForTruthy(() => runOf(chat)?.status === "waiting", "the run waits");
    const say = (text) => json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text }) });
    const skip = () => json(`${base}/api/chats/${chat.id}/workflow/skip`, { method: "POST", body: "{}" });
    let n = 0;
    // `node` is the step the run stands on; `bring` brings it there, `on` is what happens after the edit.
    const replaced = async (label, node, bring, on, run = {}) => {
      const name = `W${++n}`;
      const graph = (id) => ({ nodes: [START, { ...node(id), title: "Build" }, step("d", `DEPLOY-${name}`), END],
        edges: [...chain("s", id, "d", "e"), ...(node(id).type === "review" ? [{ from: id, to: "d", branch: "issues" }] : [])] });
      const w = workflow(ws, name, graph("x").nodes, graph("x").edges, run);
      start(chat, w);
      await bring(name);
      const saved = await json(`${base}/api/workspaces/${ws.id}/workflows/${w.id}`, { method: "PUT", body: JSON.stringify({ graph: graph("y") }) });
      assert.equal(saved.graph.nodes.some((k) => k.id === "x"), false);
      await on(name);
      const end = await ended(chat);
      await waitForIdle();
      assert.equal(end.status, "failed", `${label}: ${end.status} "${end.note}"`);
      assert.match(end.note, /„Build“ steht nicht mehr im Graphen.*nicht gelaufen/, label);
      assert.ok(!turns(root).includes(`DEPLOY-${name}`), `${label}: the step after it did not run`);
    };
    const at = (id) => step(id, `HALT:h${n}`);
    await replaced("working", at, () => gate.reached(`h${n}`), () => gate.open(`h${n}`));
    await replaced("question node", (id) => ({ id, type: "ask", text: "Deploy?" }), waiting, () => say("Yes, deploy"));
    await replaced("question node, skipped", (id) => ({ id, type: "ask", text: "Deploy?" }), waiting, skip);
    // Held at the completion gate, stopped by the human, at a question card: the hold as the gate writes it.
    const held = (kind, extra = {}) => async () => {
      await gate.reached(`h${n}`);
      const run = runOf(chat);
      store.updateWorkflowRun(chat.id, { status: "waiting", question: "?", cursor: { ...run.cursor, pending: { kind, node: "x", ...extra } } });
      gate.open(`h${n}`);
      await waitForIdle();
    };
    for (const kind of ["done", "stopped", "agent_ask", "dyn_approval"]) {
      await replaced(kind, at, held(kind), () => say("continue"));
    }
    const review = (id) => ({ id, type: "review", text: `HALT:h${n}`, notify: true });
    const atTheReview = async () => { gate.open(`h${n}`); await waiting(); };
    const bell = () => getMonitorEvents(0).filter((k) => k.chatId === chat.id && k.kind === "review" && !k.resolved).length;
    await replaced("review, answered", review, atTheReview, () => { assert.equal(bell(), 1); return say("sieht gut aus"); });
    assert.equal(bell(), 0);
    await replaced("review, skipped", review, atTheReview, skip);
    assert.equal(bell(), 0, "nobody can give that review any more");

    // The run stands on a step that is still there, but its loop leads back to one that is gone.
    const graph = (body) => ({ nodes: [START, { id: "l", type: "loop", title: "Files", items: ["1", "2"] }, step(body, "first"), step("b", "HALT:loop"), END],
      edges: [...chain("s", "l"), { from: "l", to: body, branch: "each" }, ...chain(body, "b"), { from: "l", to: "e", branch: "done" }] });
    const w = workflow(ws, "Loop", graph("x").nodes, graph("x").edges);
    start(chat, w);
    await gate.reached("loop");
    await json(`${base}/api/workspaces/${ws.id}/workflows/${w.id}`, { method: "PUT", body: JSON.stringify({ graph: graph("y") }) });
    gate.open("loop");
    const end = await ended(chat);
    assert.deepEqual([end.status, /nächste Schritt steht nicht mehr im Graphen/.test(end.note)], ["failed", true], end.note);
    await waitForIdle();
  }, { claude });
});

test("(3) the bell of a step rings once per visit: compaction before it, \"continue\" at the round cap, a parked verdict", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, waitForIdle }) => {
    const bells = (title) => getMonitorEvents(0).filter((k) => k.chatId === chat.id && k.kind === "workflow" && k.title.endsWith(title)).length;
    for (const n of [1, 2, 3]) { store.addMessage(chat.id, "user", `question ${n}`); store.addMessage(chat.id, "assistant", `answer ${n}`); }
    start(chat, workflow(ws, "Full", [START, step("a", "FULL"), step("b", "second", { notify: true }), END], chain("s", "a", "b", "e"), { autocompact: 30 }));
    let run = await ended(chat);
    await waitForIdle();
    assert.equal(run.status, "done", run.note);
    assert.ok(store.listRunSteps(run.id).some((z) => z.kind === "command" && z.detail?.auto && z.nodeId === "b"), "the driver compacted before the step");
    assert.equal(bells(": B"), 1);

    // A round of two steps, one visit each allowed: "continue" enters the same visit of C again.
    start(chat, workflow(ws, "Round", [START, step("c", "third", { notify: true, maxVisits: 1 }), step("d", "fourth"), END], chain("s", "c", "d", "c")));
    await waitForTruthy(() => runOf(chat)?.status === "waiting", "the round cap asks");
    assert.equal(bells(": C"), 2, "two visits, the second one at the cap");
    await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "continue" }) });
    run = await waitForTruthy(() => { const r = runOf(chat); return r.status === "waiting" && r.step === 4 ? r : null; }, "the cap asks again");
    assert.equal(bells(": C"), 3, "the third visit, the second one did not ring again");
    await json(`${base}/api/chats/${chat.id}/workflow/cancel`, { method: "POST", body: "{}" });
    await waitForIdle();

    fs.writeFileSync(path.join(root, "limit-on"), "1");
    start(chat, workflow(ws, "Limit", [START, { id: "k", type: "condition", title: "Clean?", text: "Is it clean?", notify: true }, END],
      [...chain("s", "k"), { from: "k", to: "e", branch: "true" }, { from: "k", to: "s", branch: "false" }]));
    await waitForTruthy(() => store.getPendingResume(chat.id), "the verdict is parked");
    await waitForIdle();
    assert.equal(bells(": Clean?"), 1);
    fs.rmSync(path.join(root, "limit-on"));
    await fireAutoContinue(chat.id);
    assert.equal((await ended(chat)).status, "done");
    assert.equal(bells(": Clean?"), 1, "the same visit");
    await waitForIdle();
  }, { claude });
});
