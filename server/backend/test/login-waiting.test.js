// Who waits for a sign-in and how it is woken: real server, real routes, real cbase MCP server and agent core; the providers, the browser
// half and the person are played (agent-harness.mjs, login-harness.mjs). The states of a request: login-requests.test.js.
//   (1) the main agent: its turn ends, nothing runs, the chat waits for a person like at a question; the answer starts a turn without a
//       line in the history; a message somebody types is an ordinary turn and closes nothing; stopping the chat ends the waiting
//   (2) two subagents at once: each parks without a process and is not counted as busy; each gets ITS answer in its own session; stopping one
//       withdraws its request alone
//   (3) the loop engine: the tool stands among the visible ones, main agent and subagent wait and wake; Codex gets the same server
//   (4) an agent of a dynamic workflow: parks in the journal with the reason `login`, holds no slot and no other agent, and the workflow
//       goes on with its answer
//   (5) a restart while they wait: subagent and workflow agent are picked up and go on in their session; whoever was in the middle of its
//       turn begins anew and its request is withdrawn; an answer that reached nobody is delivered
//   (6) a step of a graph workflow: held (`agent_login`), typed text does not answer it, the answer lets it run on; skipping withdraws.
//       Meanwhile it does not count as busy, and is counted for the rollback lock (`loginWaiting`), by the deploy tool's reader too
//   (7) a scheduled run: "waiting", not "done"; the next occurrence withdraws the request. (7b) also when a turn followed for
//       its agent's report
//   (8) an outer-loop run is refused, and so is a call without a running turn
//
// Sabotages, each seen red: turnEnd without waitsForLogin ⇒ (2); park with an alarm for LOGIN ⇒ (2); `waitsFor` counted in /api/runs/active ⇒ (2); answer by
// chat instead of agent ⇒ (2); wakeLogin not silent, midTurn without `login` ⇒ (1); waitsForPerson dropped in the finished push ⇒ (1); chats/tree.js
// without loginOpen ⇒ (1); /stop without withdrawLogins ⇒ (1); onFinish without withdrawLogins ⇒ (2); ALWAYS_ON or READ_MCP without the tool ⇒ (3); onImage writes
// `limit`, park.parks for a login ⇒ (4); closeCore without depositHalt, parkInJournal without `login`, agent-restart without parkReason ⇒ (5);
// dropLogins at the start of a run dropped ⇒ (5); resumeLogins tells nobody ⇒ (5); gates.js without the hold, loginAnswered dropped ⇒ (6); skip,
// start or end of the workflow without withdrawLogins ⇒ (6); scheduled/run.js reading only openAskOf ⇒ (7), only the last turn there or in notification.js ⇒ (7b); questionClose without withdrawLogins, or leaving the agents parked ⇒ (7);
// whoCalls without asking for a running turn ⇒ (8). (The profile of an outer-loop run is refused twice, by isOuterLoopProfile and by callerOf.)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { memberState } from "../electron/server/chats/tree.js";
import { pendingRunInputs } from "../electron/server/runs/state.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { startRun } from "../electron/server/scheduled/run.js";
import { setLoginWake } from "../electron/server/vault/requests.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { LOCATION, json } from "./agent-harness.mjs";
import { openStream } from "./server-harness.mjs";
import { SECRET } from "./login-harness.mjs";
import { COPIES_DB_VAR, LOGIN_WAITING_SCRIPT } from "../../../tools/deploy/lib/capabilities.mjs";
import { AGENT, DO, LOGIN, WF, ask, bench, journal, runOver, ultracode } from "./login-agents.mjs";

test("(1) the main agent ends its turn, waits without a process and is woken", () => bench(async (b) => {
  await json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ notify: { finished: "on" } }) });
  const events = await openStream(`${b.base}/api/events`);
  const ends = () => events.events.filter((e) => e.type === "run" && e.chatId === b.chat.id && e.running === false).map((e) => e.push);
  await b.say(`sign in ${DO(LOGIN("one"))}`);
  assert.equal(JSON.parse(await b.result("one")).status, "waiting");
  const row = await b.open();
  assert.deepEqual([row.agentId, row.profile], ["", ""]);
  await b.turnsOver();
  const s = await b.active();
  assert.deepEqual([s.busy, s.quiet], [false, true], "nothing runs");
  const [item] = (await json(`${b.base}/api/active-runs`)).items.filter((i) => i.chatId === b.chat.id);
  assert.deepEqual([item.phase, item.question], ["ask", "Anmeldung: shop.example.com"]);
  assert.equal(memberState(store.getChat(b.chat.id)), "waiting_for_human");
  const mine = () => getMonitorEvents().filter((e) => e.chatId === b.chat.id);
  await b.waitForTruthy(() => ends().length, "end of the turn");
  assert.deepEqual(ends(), [false], "it is not finished, it waits");
  await b.waitForTruthy(() => mine().some((e) => e.kind === "login" && !e.resolved), "the person is called");

  await b.say("what is the weather");
  await b.seen("main turn over in main-main");
  await b.turnsOver();
  assert.equal(store.loginRequest(row.id).state, "waiting", "a typed message closes nothing");

  const before = store.messagesOf(b.chat.id, ["user"]).length;
  await b.gate.approve(row.id);
  const [woken] = await b.heard("main", "signed_in");
  assert.deepEqual([woken.resumed, woken.text.includes(SECRET)], [true, false], "in its own session");
  await b.seen("main heard signed_in");
  await b.turnsOver();
  await b.waitForTruthy(() => ends().at(-1) === true, "now it is finished");
  await events.close();
  assert.equal(store.messagesOf(b.chat.id, ["user"]).length, before, "the card says it, no line of its own");
  assert.ok(mine().every((e) => e.kind !== "login" || e.resolved));

  // The answer while a turn runs goes into that turn or behind it, it is not lost.
  await b.say(`again ${DO(LOGIN("two"), { gate: "busy" })}`);
  const second = await b.open();
  await b.hold.reached("busy");
  await b.gate.decline(second.id);
  await b.waitForTruthy(() => store.loginRequest(second.id).wake === "done", "told");
  assert.equal((pendingRunInputs.get(b.chat.id) || []).length, 0, "the running turn has it, it does not wait behind it");
  b.hold.open("busy");
  await b.heard("main", "declined");
  await b.turnsOver();

  await b.say(`once more, please ${DO(LOGIN("three"), { gate: "stopped" })}`);
  const third = await b.open();
  await b.hold.reached("stopped");
  await json(`${b.base}/api/chats/${b.chat.id}/stop`, { method: "POST", body: "{}" });
  assert.equal(store.loginRequest(third.id).ended, "withdrawn");
}));

test("(2) two subagents at once: each parks, each gets its own answer", () => bench(async (b) => {
  await b.say(`two ${DO(AGENT("a", [LOGIN("a")]), AGENT("b", [LOGIN("b")]), AGENT("c", [LOGIN("c")]))}`);
  const by = async (tag) => b.open((l) => l.agentName === `Agent ${tag}`);
  const [a, c, x] = [await by("a"), await by("b"), await by("c")];
  assert.equal(new Set([a.agentId, c.agentId, x.agentId, ""]).size, 4);
  for (const row of [a, c, x]) await b.parked(row);
  await b.turnsOver();
  assert.equal(memberState(store.getChat(b.chat.id)), "waiting_for_human", "whoever in the chat it is");
  const s = await b.active();
  assert.deepEqual([s.busy, s.agents.length], [false, 0], "they survive a restart, so nobody has to wait for them");
  const shown = (await b.agents()).filter((z) => z.status === "parked");
  assert.deepEqual([shown.length, shown[0].waitsFor, shown[0].parkedUntil], [3, "login", 0]);
  assert.deepEqual(store.messagesOf(b.chat.id, ["login"]).map((m) => JSON.parse(m.text).agentName).sort(), ["Agent a", "Agent b", "Agent c"]);
  assert.equal(b.inputs("sub").length, 3, "nobody went on");

  await json(`${b.base}/api/chats/${b.chat.id}/agent/stop`, { method: "POST", body: JSON.stringify({ from: "human", agentId: x.agentId }) });
  assert.equal(await b.ended(x.id), "withdrawn");
  assert.deepEqual([store.loginRequest(a.id).state, store.loginRequest(c.id).state], ["waiting", "waiting"]);

  await b.gate.approve(a.id);
  await b.gate.decline(c.id);
  const [yes] = await b.heard("sub", "signed_in"), [no] = await b.heard("sub", "declined");
  assert.deepEqual([yes.session, yes.resumed, no.session, no.resumed], ["sub-a", true, "sub-b", true]);
  await b.waitForTruthy(() => b.inputs("main").filter((i) => /sub heard (signed_in in sub-a|declined in sub-b)/.test(i.text)).length >= 1 && ["sub-a", "sub-b"].every((k) => b.inputs("main").some((i) => i.text.includes(`in ${k}`))), "both reports");
  assert.equal(b.inputs("sub").length, 5);

  // Answered while the subagent is still in its turn: it hears it there or right behind it, and does not park for nothing.
  await b.turnsOver();
  await b.say(DO(AGENT("d", [LOGIN("d"), { gate: "sub-turn" }])));
  const early = await b.open();
  await b.hold.reached("sub-turn");
  await b.gate.approve(early.id);
  await b.ended(early.id);
  b.hold.open("sub-turn");
  await b.waitForTruthy(() => b.inputs("main").some((i) => i.text.includes("Agent d") && i.text.includes("sub heard signed_in")), "its report");
  await b.turnsOver();
}));

test("(3) the loop engine offers the tool openly, waits and wakes; Codex gets the same server", async () => {
  const offered = [];
  const engine = { round: (r) => {
    offered.push((r.tools || []).map((t) => t.function?.name));
    const said = r.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))), last = said.at(-1);
    if (r.messages.at(-1).role === "tool") return { text: "turn over" };
    if (/cbase_login is over/.test(last)) return { text: `engine heard ${/\\?"status\\?":\\?"(\w+)/.exec(last)[1]}` };
    if (/ENGINE-SIGN-IN/.test(last)) return { toolCalls: [{ id: "c1", name: "mcp__cbase__cbase_login", arguments: { reason: "to read the invoice" } }] };
    if (/ENGINE-DELEGATE/.test(last)) return { toolCalls: [{ id: "c2", name: "mcp__cbase__cbase_agent", arguments: { description: "Agent e", prompt: "ENGINE-SIGN-IN", run_in_background: true } }] };
    return { text: "read" };
  } };
  const codex = `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(LOCATION)} + "/codex-argv", JSON.stringify(process.argv));
for (const o of [{ type: "thread.started", thread_id: "t" }, { type: "turn.started" }, { type: "item.completed", item: { id: "a", type: "agent_message", text: "codex over" } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]) console.log(JSON.stringify(o));`;
  await bench(async (b) => {
    // The strictest mode in which an agent still works: asking a person is no action that needs an approval first.
    await b.say("ENGINE-SIGN-IN");
    const row = await b.open();
    assert.ok(offered[0].includes("mcp__cbase__cbase_login"), "not behind a search");
    await b.turnsOver();
    await b.gate.approve(row.id);
    await b.seen("engine heard signed_in");
    await b.turnsOver();
    await json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ permissionMode: "bypassPermissions" }) });
    await b.say("ENGINE-DELEGATE");
    const sub = await b.open((l) => l.agentId);
    await b.parked(sub);
    await b.gate.decline(sub.id);
    await b.waitForTruthy(() => /engine heard declined/.test(JSON.stringify(store.messagesOf(b.chat.id, ["user", "assistant", "tool_result"]))), "the report of the subagent");
    await b.turnsOver();
    const chat = await json(`${b.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: b.ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" }) });
    await b.say("hello", chat.id);
    await b.waitForLog(chat.id, (l) => l.some((m) => /codex over/.test(m.text)));
    assert.match(fs.readFileSync(path.join(b.root, "codex-argv"), "utf8"), /CBASE_LOGIN/);
  }, { engine, codex, model: { provider: "openrouter", model: "m1" } });
});

test("(4) an agent of a dynamic workflow parks with the reason login and holds nobody", () => bench(async (b) => {
  await ultracode(b);
  await b.say(DO(WF("wf", `const x = ${ask("w1", [LOGIN("w1")])}; const y = await ${ask("w2", [{ gate: "w2" }])}; const z = await ${ask("w3", [])}; return [await x, y, z];`)));
  const { runId } = JSON.parse(await b.result("wf"));
  const row = await b.open();
  assert.equal(row.dynRun, runId);
  await b.waitForTruthy(() => journal(runId, 1).some((e) => e.kind === "waiting"), "waiting in the journal");
  const wait = journal(runId, 1).find((e) => e.kind === "waiting" && e.agentId);
  assert.deepEqual([wait.reason, wait.until, wait.image.parkReason], ["login", 0, "login"]);
  b.hold.open("w2"); // the third one starts next to an agent that is parked for certain
  await b.waitForTruthy(() => journal(runId, 3).some((e) => e.kind === "result"), "the others go on");
  const tree = (await json(`${b.base}/api/chats/${b.chat.id}/dyn-workflows/tree`)).runs.find((r) => r.runId === runId);
  assert.deepEqual([tree.agents[0].status, tree.agents[0].reason], ["waiting", "login"]);
  await b.gate.approve(row.id);
  const end = await runOver(b, runId);
  assert.deepEqual([end.status, end.returnValue], ["finished", ["sub heard signed_in in sub-w1", "sub turn over in sub-w2", "sub turn over in sub-w3"]]);

  await b.say(DO(WF("wg", `return await ${ask("w4", [LOGIN("w4")])};`)));
  const stopped = JSON.parse(await b.result("wg")).runId, second = await b.open();
  await b.waitForTruthy(() => journal(stopped, 1).some((e) => e.reason === "login"), "parked");
  await json(`${b.base}/api/chats/${b.chat.id}/dyn-workflows/stop`, { method: "POST", body: JSON.stringify({ taskId: store.readDynRun(stopped).taskId, from: "human" }) });
  assert.equal(await b.ended(second.id), "withdrawn");
}));

test("(5) a restart while they wait, and an answer that reached nobody", () => bench(async (b) => {
  await ultracode(b);
  await b.say(DO(AGENT("a", [LOGIN("a")]), AGENT("m", [LOGIN("m"), { gate: "middle" }]), WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`)));
  const { runId } = JSON.parse(await b.result("wf"));
  const a = await b.open((l) => l.agentName === "Agent a"), m = await b.open((l) => l.agentName === "Agent m"), w = await b.open((l) => l.dynRun);
  await b.parked(a);
  await b.hold.reached("middle");
  await b.waitForTruthy(() => journal(runId, 1).some((e) => e.reason === "login"), "parked");
  await b.again();
  await b.waitForTruthy(() => journal(runId, 1).filter((e) => e.kind === "launched").length === 2 && journal(runId, 1).at(-1).kind !== "launched", "picked up");
  assert.deepEqual([store.loginRequest(a.id).state, store.loginRequest(w.id).state, store.loginRequest(m.id).ended], ["waiting", "waiting", "withdrawn"]);
  assert.deepEqual([journal(runId, 1).at(-1).reason, journal(runId, 1).at(-1).pickedUp], ["login", true]);
  await b.gate.approve(w.id);
  await b.gate.approve(a.id);
  assert.equal((await runOver(b, runId)).returnValue, "sub heard signed_in in sub-w1");
  assert.deepEqual((await b.heard("sub", "signed_in", 2)).map((i) => [i.session, i.resumed]).sort(), [["sub-a", true], ["sub-w1", true]]);
  await b.waitForTruthy(() => b.inputs("main").some((i) => i.text.includes("sub heard signed_in in sub-a")), "report");
  await b.turnsOver();

  // A workflow agent in the middle of its turn begins anew, as another agent.
  await b.say(DO(WF("wm", `return await ${ask("w9", [LOGIN("w9"), { gate: "wm" }])};`)));
  const old = await b.open();
  await b.hold.reached("wm");
  await b.again();
  assert.equal(await b.ended(old.id), "withdrawn");
  const fresh = await b.open();
  assert.notEqual(fresh.agentId, old.agentId);
  b.hold.open("wm");
  await b.gate.decline(fresh.id);
  await b.heard("sub", "declined");
  await b.turnsOver();

  await b.say(`now you ${DO(LOGIN("main"))}`);
  const mine = await b.open();
  await b.turnsOver();
  setLoginWake(async () => { throw new Error("not now"); });
  await b.gate.approve(mine.id);
  await b.ended(mine.id);
  assert.equal(store.loginRequest(mine.id).wake, "due");
  await b.again();
  await b.heard("main", "signed_in");
  await b.waitForTruthy(() => store.loginRequest(mine.id).wake === "done", "told once");
}));

test("(6) a step of a graph workflow is held until the person has answered", () => bench(async (b) => {
  const step = (id, text) => ({ id, type: "instruction", title: id.toUpperCase(), text });
  const graph = { nodes: [{ id: "s", type: "start", title: "Start" }, step("a", `FIRST ${DO(LOGIN("step"))}`), step("b", "SECOND"), { id: "e", type: "end", title: "End" }], edges: [["s", "a"], ["a", "b"], ["b", "e"]].map(([from, to]) => ({ from, to })) };
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: b.ws.id, projectId: null, name: "W", createdAt: now, updatedAt: now, graph });
  store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
  const run = () => store.getWorkflowRun(b.chat.id);
  const held = () => b.waitForTruthy(() => run()?.status === "waiting" && run().cursor.pending?.kind === "agent_login", "held");
  beginWorkflow(store.getChat(b.chat.id), store.getWorkflow(w.id), "go");
  await held();
  const row = await b.open();
  await b.turnsOver();
  // An ordinary swap does not wait for it; a rollback to a release that does not know this state must.
  const counted = async () => [(await b.active()).busy, (await b.active()).loginWaiting,
    execFileSync(process.execPath, ["-e", LOGIN_WAITING_SCRIPT], { env: { ...process.env, [COPIES_DB_VAR]: path.join(b.dataRoot, "data", "automater.db") }, encoding: "utf8" }).trim()];
  assert.deepEqual(await counted(), [false, 1, "LOGIN_WAITING=1"]);
  assert.deepEqual([run().cursor.pending.node, run().cursor.pending.requestId, run().question], ["a", row.signIn, "Anmeldung: shop.example.com"]);
  await b.say("does it have to be this shop?");
  await b.waitForTruthy(() => b.inputs("main").some((i) => i.text.includes("this shop")), "the question is answered");
  await b.turnsOver();
  await held();
  assert.equal(store.loginRequest(row.id).state, "waiting");
  assert.equal(b.inputs("main").some((i) => i.text.includes("SECOND")), false);
  await b.gate.approve(row.id);
  await b.waitForTruthy(() => !store.workflowOpen(run()), "over");
  assert.equal(run().status, "done");
  await b.waitForIdle();
  assert.deepEqual(await counted(), [false, 0, "LOGIN_WAITING=0"]);
  const order = b.inputs("main").map((i) => (/"status":"signed_in"/.test(i.text) ? "answer" : /SECOND/.test(i.text) ? "second" : "")).filter(Boolean);
  assert.deepEqual(order, ["answer", "second"], "the step went on with the answer, and only then the next one");
  await b.waitForIdle();

  beginWorkflow(store.getChat(b.chat.id), store.getWorkflow(w.id), "go");
  await held();
  const second = await b.open();
  await json(`${b.base}/api/chats/${b.chat.id}/workflow/skip`, { method: "POST", body: "{}" });
  assert.equal(store.loginRequest(second.id).ended, "withdrawn");
  await b.waitForTruthy(() => !store.workflowOpen(run()), "over");
  await b.waitForIdle();

  // A sign-in from before the workflow does not hold its first step, and one of the workflow ends with it.
  await b.say(`before ${DO(LOGIN("before"))}`);
  const before = await b.open();
  await b.turnsOver();
  beginWorkflow(store.getChat(b.chat.id), store.getWorkflow(w.id), "go");
  assert.equal(store.loginRequest(before.id).ended, "withdrawn");
  await held();
  const last = await b.open();
  await json(`${b.base}/api/chats/${b.chat.id}/workflow/cancel`, { method: "POST", body: "{}" });
  assert.equal(store.loginRequest(last.id).ended, "withdrawn");
}));

test("(7) a scheduled run waits instead of being done, at most until the plan comes round again", () => bench(async (b) => {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const raw = { id: crypto.randomUUID(), workspaceId: b.ws.id, instructions: `Read the invoice. ${DO(LOGIN("job"))}`, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: Date.now() };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
  store.updateChat(b.chat.id, { jobId: raw.id, title: "Invoice", titled: 1 });
  const state = (id, s) => b.waitForTruthy(() => store.getScheduledRun(id).status === s, `run ${s}`);
  const first = startRun(store.getScheduledJob(raw.id), "hand").run;
  const row = await b.open();
  await state(first.id, "ok");
  assert.equal(store.getScheduledRun(first.id).question, true, "it is not done, a person is asked");
  await b.turnsOver();
  const next = startRun(store.getScheduledJob(raw.id), "hand").run;
  assert.equal(await b.ended(row.id), "withdrawn");
  const fresh = await b.open((l) => l.id !== row.id);
  await state(next.id, "ok");
  await b.gate.approve(fresh.id);
  await b.heard("main", "signed_in");
  await b.turnsOver();

  // Delegated: the run is open as long as its agent waits, and the agent waits until the next one begins.
  store.updateScheduledJob(raw.id, { instructions: `Read the invoice. ${DO(AGENT("d", [LOGIN("d")]))}` });
  const third = startRun(store.getScheduledJob(raw.id), "hand").run;
  const sub = await b.open();
  await b.parked(sub);
  await b.turnsOver();
  assert.equal(store.getScheduledRun(third.id).status, "open");
  store.updateScheduledJob(raw.id, { instructions: "Nothing more." });
  startRun(store.getScheduledJob(raw.id), "hand");
  assert.equal(await b.ended(sub.id), "withdrawn");
  await b.waitForTruthy(() => store.getScheduledRun(third.id).status !== "open", "the earlier run is closed");
  await b.turnsOver();
}));

test("(7b) an occurrence whose agent reports while its own sign-in is open is not reported as done", () => bench(async (b) => {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const raw = { id: crypto.randomUUID(), workspaceId: b.ws.id, instructions: `Read the invoice. ${DO(LOGIN("job"), AGENT("d", [{ gate: "d" }]))}`, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: Date.now() };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
  store.updateChat(b.chat.id, { jobId: raw.id, title: "Invoice", titled: 1 });
  const { id } = startRun(store.getScheduledJob(raw.id), "hand").run;
  const row = await b.open();
  await b.hold.reached("d");
  await b.turnsOver();
  assert.equal(store.getScheduledRun(id).status, "open", "its agent works");
  b.hold.open("d"); // its report begins another turn, and the main agent still waits for the person
  await b.waitForTruthy(() => store.getScheduledRun(id).status === "ok", "over");
  assert.deepEqual([store.getScheduledRun(id).question, store.loginRequest(row.id).state], [true, "waiting"]);
  assert.equal(getMonitorEvents().filter((n) => n.kind === "schedule" && n.chatId === b.chat.id).length, 0);
  await b.turnsOver();
}));

test("(8) refused: an outer-loop run, a call without a turn", () => bench(async (b) => {
  const call = async (ofProfile) => { const r = await fetch(`${b.base}/api/chats/${b.chat.id}/login`, { method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ reason: "x", ofProfile }) }); return [r.status, (await r.json()).status ?? ""]; };
  assert.deepEqual(await call(""), [409, ""], "no turn");
  await b.say(`hold ${DO({ gate: "turn" })}`);
  await b.hold.reached("turn");
  assert.deepEqual(await call(`${b.chat.id}-outerloop-a-run1`), [409, ""]);
  assert.deepEqual(await call(`${b.chat.id}-agent-unknown`), [409, ""]);
  assert.equal(store.openLogins(b.chat.id).length, 0);
  assert.deepEqual(await call(""), [200, "waiting"]);
  b.hold.open("turn");
  await b.turnsOver();
}));
