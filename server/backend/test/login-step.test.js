// A step of a graph workflow whose subagents or dynamic workflow wait for a sign-in: nobody holds a turn, a process or `busy` for a person,
// and the step still ends only with the last of them. The step whose MAIN agent waits: login-waiting-work.test.js (6). Bench: login-agents.mjs.
// Every case runs in a chat of each provider. (11), the answer that comes before the agent is back after a restart, is login-step-back.test.js.
//   (1) two subagents: the turn ends, the run waits like at a question; whoever is answered works on without a turn; both reports are
//       processed in turns of the step, and only then the next one runs; typed text answers nothing
//   (2) an agent that is stopped — while it waits, or while it works without a turn — starts no turn: the step goes on all the same
//   (3) a dynamic workflow of the step: held only while ALL its open agents wait
//   (4) stopping the idle chat halts the step, skipping and cancelling leave it: its agents end with it, their sign-ins are withdrawn
//   (5) a restart while they wait: picked up, answered, on to the next step
//   (6) an agent of an earlier step that this one continues belongs to this one: held for it, and its sign-in falls with a cancel. A finished
//       agent keeps no core open behind the turn of a step
//   (7) a dynamic workflow of the step whose agents all wait ends with the step, however that ends; its answer comes too late for everybody
//   (8) the server falls while an answered agent works: its step runs again and hears of it, also when another one was still waiting
//   (9) a server that falls again and again: the step is given up after as many attempts as any other turn
//   (10) the condition after the step judges the answer of its LAST turn, not the first word before the sign-in
//
// Sabotages, each seen red: heldByWork counts liveCount again ⇒ (1); its background rows without `!h.waitsFor` ⇒ (1)(3); closeAgents without
// agentsStay ⇒ (1); the gate looks at the main agent alone, or does not wait for `alive` ⇒ (1); stepWithoutTurn not called ⇒ (1)(2);
// no agentsChange at the end without a turn ⇒ (2); `waitsFor` of the workflow row with `some` ⇒ (3), dropped ⇒ (3); stopStep without the
// agents ⇒ (4); /stop without the held step ⇒ (4); `step` by the first start of an agent, closeAgents of a holding turn
// without `onlyLiving` ⇒ (6); setIdle without closing
// behind the last living one ⇒ (6) "its core closes"; stopStep without the workflow ⇒ (7); workflowRunsHook straight into the
// gate, stepWorkLost always false ⇒ (8); repeatStep without the job ⇒ (8).
// repeatStep without the cap, without counting ⇒ (9); closeRunStep without the later answer ⇒ (10).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { memberState } from "../electron/server/chats/tree.js";
import { coreWithAgent, idleCount } from "../electron/server/runs/agents.js";
import { resumeInterruptedWork } from "../electron/server/runs/resume.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { json } from "./agent-harness.mjs";
import { AGENT, DO, LOGIN, WF, ask, forEachProvider, journal, step, steps, twoSteps, ultracode } from "./login-agents.mjs";

/** The open requests in the order of their agents: two that begin at once do not always ask in that order. */
const byName = (b) => store.openLogins(b.chat.id).sort((x, y) => x.agentName.localeCompare(y.agentName));
const post = (b, path, body = {}) => json(`${b.base}/api/chats/${b.chat.id}${path}`, { method: "POST", body: JSON.stringify(body) });
const alive = async (b, id) => (await b.agents()).some((a) => a.agentId === id && (a.status === "running" || a.status === "parked"));

forEachProvider("(1) two subagents of a step wait: no turn, no process, not busy; the step ends with the last report", async (b) => {
  const g = twoSteps(b, AGENT("a", [LOGIN("a")]), AGENT("b", [LOGIN("b")]));
  await b.waitForTruthy(() => store.openLogins(b.chat.id).length === 2, "both ask");
  await b.turnsOver();
  const [first, second] = store.openLogins(b.chat.id);
  for (const row of [first, second]) await b.parked(row);
  await g.held(first);
  const s = await b.active();
  assert.deepEqual([s.busy, s.quiet, s.runs, s.agents.length], [false, true, 0, 0]);
  assert.equal(memberState(store.getChat(b.chat.id)), "waiting_for_human");
  assert.equal(g.run().question, "Anmeldung: shop.example.com");

  await post(b, "/message", { text: "does it have to be this shop?" });
  await b.waitForTruthy(() => g.inputs().some((t) => t.includes("this shop")), "the question is answered");
  await b.turnsOver();
  await g.held(first);

  await b.gate.approve(second.id); // not the one the run names: it goes on by itself, the run still waits for the first
  await b.heard("sub", "signed_in");
  await b.waitForTruthy(async () => !(await b.agents()).some((a) => a.agentId === second.agentId && a.status === "parked"), "it works again");
  await g.held(first);
  await b.gate.decline(first.id);
  await b.heard("sub", "declined");
  await b.waitForTruthy(() => g.inputs().filter((t) => t.includes("<task-notification>")).length >= 2, "both reports are read");
  assert.equal(await g.done(), "done");
  const order = g.inputs().map((t) => (t.includes("SECOND") ? "second" : t.includes("<task-notification>") ? "report" : "")).filter(Boolean);
  assert.deepEqual(order, ["report", "report", "second"]);
});

forEachProvider("(2) an agent that is stopped starts no turn: the step goes on without it", async (b) => {
  const waiting = twoSteps(b, AGENT("a", [LOGIN("a")]));
  const row = await b.open();
  await waiting.held(row);
  await post(b, "/agent/stop", { agentId: row.agentId, from: "human" });
  assert.equal(await b.ended(row.id), "withdrawn");
  assert.equal(await waiting.done(), "done");
  assert.equal(waiting.second(), true);

  const working = twoSteps(b, AGENT("w", [LOGIN("w")]), AGENT("x", [LOGIN("x")]));
  await b.waitForTruthy(() => store.openLogins(b.chat.id).length === 2, "both ask");
  const [w, x] = store.openLogins(b.chat.id);
  await working.held(w);
  await b.turnsOver();
  for (const r of [w, x]) await post(b, "/agent/stop", { agentId: r.agentId, from: "human" });
  assert.equal(await working.done(), "done");

  const mixed = twoSteps(b, AGENT("p", [LOGIN("p")]), AGENT("qheld", [LOGIN("q")]));
  await b.waitForTruthy(() => store.openLogins(b.chat.id).length === 2, "both ask");
  await b.turnsOver();
  const [p, q] = byName(b);
  await mixed.held();
  await b.gate.approve(q.id);
  await b.hold.reached("sub-qheld");
  await post(b, "/agent/stop", { agentId: p.agentId, from: "human" });
  await b.waitForTruthy(() => mixed.run().status !== "waiting", "nobody is asked any more");
  await b.turnsOver();
  assert.deepEqual([mixed.run().status, mixed.second()], ["running", false], "the other one still works for the step, without a turn");
  assert.equal((await b.active()).busy, true);
  await post(b, "/agent/stop", { agentId: q.agentId, from: "human" });
  assert.equal(await mixed.done(), "done");
});

forEachProvider("(3) a dynamic workflow of the step holds the turn until all its open agents wait", async (b) => {
  await ultracode(b);
  const g = twoSteps(b, WF("wf", `return await Promise.all([${ask("w1", [LOGIN("w1")])}, ${ask("w2", [{ gate: "w2" }])}]);`));
  const { runId } = JSON.parse(await b.result("wf"));
  const row = await b.open();
  await b.waitForTruthy(() => journal(runId, 1).some((e) => e.reason === "login"), "the first one waits");
  await b.hold.reached("w2");
  assert.equal((await b.active()).runs, 1, "the other one works");
  b.hold.open("w2");
  await g.held(row);
  await b.turnsOver();
  assert.equal((await b.active()).busy, false);
  await b.gate.approve(row.id);
  assert.equal(await g.done(), "done");
  assert.equal(store.readDynRun(runId).status, "finished");
  const order = g.inputs().map((t) => (t.includes("SECOND") ? "second" : t.includes("<task-notification>") ? "report" : "")).filter(Boolean);
  assert.deepEqual(order, ["report", "second"]);
});

forEachProvider("(4) stopping, skipping and cancelling the held step take its agents along", async (b) => {
  for (const [how, path] of [["stop", "/stop"], ["skip", "/workflow/skip"], ["cancel", "/workflow/cancel"]]) {
    const g = twoSteps(b, AGENT(how, [LOGIN(how)]));
    const row = await b.open();
    await g.held(row);
    await b.turnsOver();
    const r = await post(b, path);
    assert.equal(await b.ended(row.id), "withdrawn", how);
    assert.equal(await alive(b, row.agentId), false, `${how}: the agent is stopped`);
    if (how === "stop") {
      assert.equal(r.ok, true);
      assert.deepEqual([g.run().status, g.pending().kind], ["waiting", "stopped"]);
      await post(b, "/workflow/cancel");
    }
    await g.done();
    assert.equal(g.run().status, how === "skip" ? "done" : "cancelled");
    assert.equal(g.second(), how === "skip");
  }
});

forEachProvider("(5) a restart while the step waits", async (b) => {
  const g = twoSteps(b, AGENT("a", [LOGIN("a")]));
  const row = await b.open();
  await g.held(row);
  await b.parked(row);
  await b.turnsOver();
  await b.again();
  assert.equal(g.run().status, "waiting");
  assert.equal(store.loginRequest(row.id).state, "waiting");
  await b.gate.approve(row.id);
  assert.equal(await g.done(), "done");
  assert.equal(g.second(), true);
});

forEachProvider("(6) an agent of an earlier step belongs to the one that continues it", async (b) => {
  const MORE = (tag, ...ops) => ({ w: "cbase_agent_send", tag: "sent", args: { to: "agent-1", message: `{TAG:${tag}} ${DO(...ops)}` } });
  const g = steps(b, `FIRST ${DO(AGENT("k", []))}`, `SECOND ${DO(MORE("k", LOGIN("k")))}`, "THIRD");
  const row = await b.open();
  await b.parked(row);
  await g.held(row);
  await b.turnsOver();
  assert.equal(g.inputs().some((t) => t.includes("THIRD")), false);
  await b.gate.approve(row.id);
  assert.equal(await g.done(), "done");
  const order = g.inputs().map((t) => /THIRD|SECOND|signed_in in/.exec(t)?.[0]).filter(Boolean);
  assert.deepEqual(order, ["SECOND", "signed_in in", "THIRD"], "its report is read in the step that asked for it");
  await b.waitForTruthy(() => idleCount() === 0 && !coreWithAgent(b.chat.id, row.agentId), "no core stays open for it");

  const second = steps(b, `FIRST ${DO(AGENT("n", []))}`, `SECOND ${DO(MORE("n", LOGIN("n")))}`, "THIRD");
  const open = await b.open();
  await second.held(open);
  await post(b, "/workflow/cancel");
  assert.equal(await b.ended(open.id), "withdrawn");
  assert.equal(await alive(b, open.agentId), false);
  await second.done();
  await b.waitForTruthy(() => !coreWithAgent(b.chat.id, open.agentId), "its core closes with it, no turn follows");

  const third = steps(b, `FIRST ${DO(AGENT("f", []))}`, `SECOND ${DO({ gate: "second" })}`);
  await b.hold.reached("second");
  const { agentId } = store.subagentsOf(b.chat.id).at(-1);
  assert.deepEqual([idleCount(), coreWithAgent(b.chat.id, agentId)], [0, null], "a finished agent keeps none open behind its step");
  b.hold.open("second");
  await third.done();
});

forEachProvider("(7) a dynamic workflow that waits for a person ends with its step", async (b) => {
  await ultracode(b);
  for (const [how, path] of [["stop", "/stop"], ["skip", "/workflow/skip"], ["cancel", "/workflow/cancel"]]) {
    const g = twoSteps(b, WF(`wf${how}`, `return await ${ask("w1", [LOGIN("w1")])};`));
    const { runId } = JSON.parse(await b.result(`wf${how}`));
    const row = await b.open();
    await g.held(row);
    await b.turnsOver();
    await post(b, path);
    assert.equal(await b.ended(row.id), "withdrawn", how);
    assert.deepEqual([store.readDynRun(runId).status, store.readDynRun(runId).stoppedOf], ["stopped", "agent"], how);
    if (how === "stop") {
      assert.deepEqual([g.run().status, g.pending().kind], ["waiting", "stopped"]);
      await post(b, "/workflow/cancel");
    }
    await g.done();
    assert.equal(g.inputs().some((t) => t.includes("<task-notification>")), false, `${how}: no turn for something nobody waits for`);
    assert.equal(g.second(), how === "skip");
  }
});

forEachProvider("(8) the server falls while an answered agent works for its step", async (b) => {
  const fall = async () => { await b.restart({ withBackground: true, stopNothing: true }); resumeInterruptedWork(); };
  const g = twoSteps(b, AGENT("aheld", [LOGIN("a")]));
  const row = await b.open();
  await g.held(row);
  await b.turnsOver();
  await b.gate.approve(row.id);
  await b.hold.reached("sub-aheld");
  assert.equal(g.run().status, "running");
  await fall();
  const again = await b.waitForTruthy(() => (g.inputs().filter((t) => t.includes("FIRST")).length === 2 ? g.inputs().find((t) => t.includes("orphaned:")) : null), "the step runs again");
  assert.ok(again.includes(row.agentId) && again.includes("FIRST"), "the same job, and what became of its agent");
  assert.equal(g.second(), false);
  assert.equal(store.listRunSteps(g.run().id).filter((s) => s.kind === "step").length, 1, "the same visit of the step");
  const fresh = await b.open();
  await g.held(fresh);
  b.hold.open("sub-aheld");
  await b.gate.approve(fresh.id);
  assert.equal(await g.done(), "done");
  assert.equal(g.second(), true);

  // One was at work, another one still waited: the step stays held, and when that one is through without a turn it is not judged either.
  const two = twoSteps(b, AGENT("p", [LOGIN("p")]), AGENT("qheld", [LOGIN("q")]));
  const [p, q] = await b.waitForTruthy(() => { const l = byName(b); return l.length === 2 ? l : null; }, "both ask");
  await two.held();
  await b.turnsOver();
  await b.gate.approve(q.id);
  await b.hold.reached("sub-qheld");
  await fall();
  assert.deepEqual([two.run().status, two.inputs().length], ["waiting", 1]);
  await post(b, "/agent/stop", { agentId: p.agentId, from: "human" });
  await b.waitForTruthy(() => two.inputs().filter((t) => t.includes("FIRST")).length === 2, "again");
  assert.equal(two.second(), false);
  await post(b, "/workflow/cancel");
  await two.done();
});

forEachProvider("(9) the server falls again and again: the step is given up like any other turn", async (b) => {
  const g = twoSteps(b, AGENT("aheld", [LOGIN("a")]));
  const firsts = () => g.inputs().filter((t) => t.includes("FIRST")).length;
  for (let n = 1; n <= 3; n++) {
    const row = await b.open();
    await b.parked(row);
    await b.turnsOver();
    await b.gate.approve(row.id);
    await b.heard("sub", "signed_in", n);
    await b.restart({ withBackground: true, stopNothing: true });
    resumeInterruptedWork();
    if (n < 3) await b.waitForTruthy(() => firsts() === n + 1, `attempt ${n + 1}`);
  }
  assert.equal(await g.done(), "failed");
  assert.deepEqual([firsts(), g.second()], [3, false]);
  assert.equal(g.run().note, T`Gave up after ${2} attempts — the step could not be resumed.`);
});

forEachProvider("(10) what follows the step judges its last answer", async (b) => {
  const nodes = [{ id: "s", type: "start", title: "Start" }, step("a", `FIRST ${DO(AGENT("a", [LOGIN("a")]))}`), { id: "c", type: "condition", title: "C", text: "Is the sum known?" }, { id: "end", type: "end", title: "End" }];
  const edges = [{ from: "s", to: "a" }, { from: "a", to: "c" }, ...["yes", "no"].map((k) => ({ from: "c", to: "end", label: k, kind: k, branch: k }))];
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: b.ws.id, projectId: null, name: "Judged", createdAt: now, updatedAt: now, graph: { nodes, edges } });
  store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
  beginWorkflow(store.getChat(b.chat.id), store.getWorkflow(w.id), "go");
  const row = await b.open();
  await b.parked(row);
  await b.turnsOver();
  const rows = (kind) => store.listRunSteps(store.getWorkflowRun(b.chat.id).id).filter((s) => s.kind === kind);
  await b.waitForTruthy(() => rows("step")[0]?.detail.ok, "its first turn is over");
  assert.match(rows("step")[0].detail.output, /FIRST-WORD/);
  await b.gate.approve(row.id);
  const verdict = await b.waitForTruthy(() => rows("decision")[0], "judged");
  assert.match(rows("step")[0].detail.output, /LAST-WORD/);
  assert.match(verdict.detail.prompt, /LAST-WORD/);
  assert.equal(rows("step").length, 1);
}, { words: true });
