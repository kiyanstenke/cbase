// The report of a subagent that has finished reaches its chat, also when the server dies between the end of the agent and the message about it, on this
// server and on a connected machine: the end and what is owed are one write (agent-runtime.js `create`), and whoever hands it on says so in the same commit.
//
// SABOTAGE (each seen red):
//   · agent-runtime.js that writes the end without the report: it is lost for ever
//   · agent-restart.js without `reportsOwed` · that does not take the mark off: it comes again with every restart
//   · agent-restart.js that starts a turn beside an interrupted one · that sends the step of a graph workflow a message
//   · agents.js whose turn does not begin with what is owed, or agent-restart.js that queues it for a step on a machine: the next step gets it
//   · agents.js onFinish without `told`, or do-run.js injectPendingAgents without it: a report the chat had comes a second time
//   · do-run.js injectPendingAgents without `tryAgain`: a report the database refused for a moment is never told, and the turn never ends
//   · agents.js `told` that answers with something to give again: what a process never took up is no report any more
//   · agent-restart.js that owes nothing for an agent it ended in a step on a machine: the next step hears of it
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";
import { systemOf, withEngineThere } from "./machine-openrouter-bench.mjs";
import { handOver, processBegins, processOver } from "../electron/server/runs/active-turn.js";
import { reportOrphaned } from "../electron/server/runs/agent-restart.js";
import { coreWithoutTurn } from "../electron/server/runs/do-run.js";
import { registerRunKind, registerSwitch, runKindDefault } from "../electron/server/runs/hooks.js";
import { changeRunInputs, pendingRunInputs, running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";

process.env.CBASE_AGAIN_MS = "50";

const FINISHED = { execArgv: ["--import", path.join(path.dirname(fileURLToPath(import.meta.url)), "dies-at-handover.mjs")], env: { CBASE_TEST_DIES_WRITTEN: 'INSERT INTO subagents [^]*"finished"' } };
const dead = (b) => waitForTruthy(async () => { try { await b.call("GET", "/api/health"); return false; } catch { return true; } }, "the server is dead");
const ofAgent = (r) => systemOf(r).includes("You are a SUBAGENT");
const delegates = { tools: [["mcp__cbase__cbase_agent", { description: "Look around", prompt: "Look" }]] };
const notices = async (b) => (await b.messages()).filter((m) => m.role === "user" && m.text.startsWith("<task-notification>"));

for (const place of ["server", "machine"]) {
  test(`a chat on the ${place} stands idle, its agent finishes, and the server dies: the report wakes the chat, once`, () => {
    const answer = Promise.withResolvers();
    let first = true;
    return withEngineThere((r) => { if (ofAgent(r)) return answer.promise; if (!first) return null; first = false; return delegates; }, async (b) => {
      if (place === "server") await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
      await b.crash(FINISHED);
      await b.send("Delegate");
      await waitForTruthy(async () => (await b.messages()).some((m) => m.text === "done"), "the turn is through");
      await waitForTruthy(() => b.seen.some(ofAgent), "the agent works");
      answer.resolve({ text: "REPORT-OF-THE-AGENT" });
      await dead(b);
      const asked = b.seen.length;
      await b.crash();
      await waitForTruthy(() => b.seen.slice(asked).some((r) => JSON.stringify(r.messages).includes("REPORT-OF-THE-AGENT")), "the model has it");
      await b.over();
      assert.equal((await notices(b)).length, 1);
      const had = b.seen.length;
      await b.crash();
      for (let i = 0; i < 50; i++) await b.call("GET", "/api/runs/active");
      assert.deepEqual([(await notices(b)).length, b.seen.length], [1, had], "not with the next restart again");
    });
  });
}

const holds = (chat) => registerRunKind(`test-hold-${chat.id}`, (c) => ({ ...runKindDefault(c), hold: true }), { detects: (c) => c.id === chat.id });
test("a turn that holds its agents has a report in memory: it stays owed until the turn has it", () => {
  const main = Promise.withResolvers();
  let n = 0;
  return withEngineThere((r) => (ofAgent(r) ? { text: "REPORT-OF-THE-AGENT" } : [() => delegates, () => main.promise][n++]?.() || null), async (b) => {
    holds(b.chat);
    await b.send("Delegate");
    await b.waitForTruthy(() => store.subagentsOwed().length === 1, "it is owed");
    assert.equal((await notices(b)).length, 0, "nothing in the history says it");
    main.resolve({ text: "done" });
    await b.waitForTruthy(() => b.seen.some((r) => !ofAgent(r) && JSON.stringify(r.messages).includes("REPORT-OF-THE-AGENT")), "the turn has it");
    assert.deepEqual(store.subagentsOwed(), []);
    await b.over();
  }, { inProcess: true });
});

test("… and when the database refuses it for a moment, the turn waits and has it then, once", () => {
  const main = Promise.withResolvers();
  let n = 0;
  return withEngineThere((r) => (ofAgent(r) ? { text: "REPORT-OF-THE-AGENT" } : [() => delegates, () => main.promise][n++]?.() || null), async (b) => {
    holds(b.chat);
    await b.send("Delegate");
    await b.waitForTruthy(() => store.subagentsOwed().length === 1, "it is owed");
    const real = console.error, said = [];
    console.error = (...a) => { said.push(a.join(" ")); };
    db.exec("CREATE TEMP TRIGGER no_report BEFORE UPDATE OF prompt ON active_runs WHEN NEW.prompt LIKE '%REPORT-OF-THE-AGENT%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    try {
      main.resolve({ text: "done" });
      await b.waitForTruthy(() => said.filter((l) => l.includes("the disk is full")).length > 2, "it is tried again");
      assert.equal(store.subagentsOwed().length, 1, "still owed");
    } finally { console.error = real; db.exec("DROP TRIGGER no_report"); }
    await b.over();
    const had = b.seen.filter((r) => !ofAgent(r) && JSON.stringify(r.messages.at(-1)).includes("REPORT-OF-THE-AGENT"));
    assert.equal(had.length, 1);
    assert.deepEqual(store.subagentsOwed(), []);
  }, { inProcess: true });
});

test("a report the process was given and never took up is given again as it was", () => withChatThere("openrouter", async (b) => {
  owing(b);
  const core = coreWithoutTurn(b.chat.id), hand = processBegins(b.chat.id, { prompt: "Delegate" });
  hand.works({ answers: true });
  hand.result();
  const child = { cbaseInject: (_text, { first }) => { first({}); return false; } };
  assert.equal(handOver(b.chat.id, child, "THE-REPORT", { begins: { prompt: "THE-REPORT" }, write: () => core.told([{ agentId: "a-1" }]) }), true);
  assert.deepEqual(hand.neverTaken.flatMap((p) => p.entries).map((e) => [e.prompt, e.cause]), [["THE-REPORT", "agent"]]);
  assert.deepEqual(store.subagentsOwed(), []);
  processOver(b.chat.id, hand);
}, { inProcess: true, engine: { round: () => ({ text: "done" }) } }));

test("a report that has woken its chat is owed no more", () => {
  let first = true;
  return withEngineThere((r) => { if (ofAgent(r)) return { text: "REPORT-OF-THE-AGENT" }; if (!first) return null; first = false; return delegates; }, async (b) => {
    await b.send("Delegate");
    await waitForTruthy(async () => (await notices(b)).length === 1, "it is in the history");
    await b.over();
    assert.deepEqual(store.subagentsOwed(), []);
  }, { inProcess: true });
});

const owing = (b) => store.rememberSubagent(b.chat.id, { agentId: "a-1", name: "Look", provider: "openrouter", state: "finished", parentToolUseId: "t-1", owed: { status: "completed", agentId: "a-1", description: "Look", report: "REPORT-OF-THE-AGENT" } });
test("after a restart it waits behind an interrupted turn, and the step of a graph workflow gets it as a hint", () => withChatThere("openrouter", async (b) => {
  await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
  owing(b);
  store.setActiveRun(b.chat.id, { prompt: "Interrupted" });
  reportOrphaned();
  assert.equal(running.has(b.chat.id), false, "the interrupted turn is the first to begin");
  assert.match(pendingRunInputs.get(b.chat.id)?.[0]?.prompt || "", /REPORT-OF-THE-AGENT/);
  assert.deepEqual(store.subagentsOwed(), []);
  changeRunInputs(b.chat.id, { queue: [] });
  let graph = true;
  registerSwitch("hold", ({ chat }) => (graph && chat.id === b.chat.id ? true : undefined), { name: "test-graph" });
  owing(b);
  reportOrphaned();
  graph = false;
  assert.equal(pendingRunInputs.has(b.chat.id), false);
  assert.match(store.openHints(b.chat.id).map((h) => h.text).join(), /REPORT-OF-THE-AGENT/);
  assert.deepEqual(store.subagentsOwed(), []);
  store.clearActiveRun(b.chat.id);
}, { inProcess: true, engine: { round: () => ({ text: "done" }) } }));

/** A graph workflow of two steps; the first one starts an agent. */
async function twoSteps(b, first) {
  const flow = await b.call("POST", `/api/workspaces/${b.ws.id}/workflows`, { name: "Two steps", graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: first }, { id: "two", type: "instruction", title: "Two", text: "STEP-TWO" }, { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "one" }, { from: "one", to: "two" }, { from: "two", to: "e" }] } });
  await b.call("PUT", `/api/workspaces/${b.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
  await b.call("POST", `/api/chats/${b.chat.id}/workflow`, { workflowId: flow.id, input: "START-INPUT" });
}
const owed = (b) => b.query("SELECT json_type(data, '$.owed') AS o FROM subagents WHERE chat_id = ?", b.chat.id)[0]?.o === "object";
const through = (b) => waitForTruthy(() => b.query("SELECT status FROM workflow_runs WHERE chat_id = ?", b.chat.id)[0].status === "done", "the workflow is through");
const START = { server: "cbase", tool: "cbase_agent", args: { description: "Look around", prompt: "LOOK-HERE", run_in_background: true } };
for (const provider of ["claude", "codex"]) {
  test(`${provider}: the step of a workflow on a machine holds the report of its agent, and the server starts anew: the step gets it, not the next one`, () => withChatThere(provider, async (b) => {
    const ofAgentThere = (o) => /[\\/]run[\\/]+agent-/.test(JSON.stringify(o.argv));
    await twoSteps(b, `STEP-ONE\nUSE-TOOLS ${JSON.stringify([START])}`);
    const it = await waitForTruthy(() => b.orders().find(ofAgentThere), "the agent works");
    const main = b.orders().find((o) => !ofAgentThere(o));
    await b.reached(main.n);
    b.open(it.n);
    await waitForTruthy(() => owed(b), "the server holds the report");
    await b.crash();
    for (let n = 1; n <= 9; n++) b.open(n);
    await through(b);
    await b.over();
    const said = b.orders().filter((o) => !ofAgentThere(o)).map((o) => (o.text.includes("STEP-ONE") ? "one" : o.text.includes("STEP-TWO") ? "two" : o.text.includes(`part ${it.n}.2`) ? "report" : o.text));
    assert.deepEqual(said, ["one", "report", "two"]);
  }));
}
for (const provider of ["claude", "codex"]) {
  test(`${provider}: the agent of a step on a machine is still at work when the server starts anew: that step hears that it was ended, not the next one`, () => withChatThere(provider, async (b) => {
    const ofAgentThere = (o) => /[\\/]run[\\/]+agent-/.test(JSON.stringify(o.argv));
    await twoSteps(b, `STEP-ONE\nUSE-TOOLS ${JSON.stringify([START])}`);
    const it = await waitForTruthy(() => b.orders().find(ofAgentThere), "the agent works");
    const main = b.orders().find((o) => !ofAgentThere(o));
    await b.reached(it.n);
    await b.reached(main.n);
    await b.crash();
    await waitForTruthy(() => owed(b), "it is owed like a report");
    for (let n = 1; n <= 9; n++) b.open(n);
    await through(b);
    await b.over();
    const said = b.orders().filter((o) => !ofAgentThere(o)).map((o) => (o.text.includes("STEP-ONE") ? "one" : o.text.includes("STEP-TWO") ? "two" : o.text.includes("cbase restarted in the middle of its work") ? "ended" : o.text));
    assert.deepEqual(said, ["one", "ended", "two"]);
    assert.equal(owed(b), false);
  }));
}
test("openrouter: the same: its agent is still at work when the server starts anew", () => {
  const main = Promise.withResolvers();
  const has = (r, word) => JSON.stringify(r.messages).includes(word), ENDED = "cbase restarted in the middle of its work";
  return withEngineThere((r) => {
    if (ofAgent(r)) return new Promise(() => {});
    if (has(r, "STEP-TWO") || r.messages.some((m) => m.role === "tool")) return main.promise;
    return delegates;
  }, async (b) => {
    await twoSteps(b, "STEP-ONE");
    await waitForTruthy(() => b.seen.some(ofAgent) && b.seen.filter((r) => !ofAgent(r)).length > 1, "both work");
    await b.crash();
    await waitForTruthy(() => owed(b), "it is owed like a report");
    main.resolve({ text: "done" });
    await through(b);
    await b.over();
    const asked = b.seen.filter((r) => !ofAgent(r));
    const had = asked.findIndex((r) => has(r, ENDED)), second = asked.findIndex((r) => has(r, "STEP-TWO"));
    assert.ok(had >= 0 && had < second, `the first step has it (${had}, ${second})`);
    assert.equal(owed(b), false);
  });
});
for (const place of ["machine", "server"]) {
  test(`openrouter: the same in a workflow on the ${place}`, () => {
    const main = Promise.withResolvers();
    const has = (r, word) => JSON.stringify(r.messages).includes(word);
    return withEngineThere((r) => {
      if (ofAgent(r)) return { text: "REPORT-OF-THE-AGENT" };
      if (has(r, "STEP-TWO") || r.messages.some((m) => m.role === "tool")) return main.promise;
      return delegates;
    }, async (b) => {
      if (place === "server") await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
      await twoSteps(b, "STEP-ONE");
      await waitForTruthy(() => owed(b), "the server holds the report");
      await b.crash();
      main.resolve({ text: "done" });
      await through(b);
      await b.over();
      const second = b.seen.filter((r) => !ofAgent(r)).findIndex((r) => has(r, "STEP-TWO"));
      const had = b.seen.filter((r) => !ofAgent(r)).findIndex((r) => has(r, "REPORT-OF-THE-AGENT"));
      assert.ok(had >= 0 && had < second, `the first step has it (${had}, ${second})`);
      assert.equal(owed(b), false);
    });
  });
}
