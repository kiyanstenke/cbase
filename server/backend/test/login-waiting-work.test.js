// Work that waits for a sign-in and is more than one turn, in a chat of each provider. The bench and the numbers go on from login-waiting.test.js.
//   (4) an agent of a dynamic workflow: parks in the journal with the reason `login`, holds no slot and no other agent, and the workflow
//       goes on with its answer
//   (5) a restart while they wait: subagent and workflow agent are picked up and go on in their session, or, where the provider has none (OpenRouter),
//       with their whole history, which is gone with them; whoever was in the middle of its turn begins anew and its request is withdrawn; an
//       answer that reached nobody is delivered
//   (5b) an agent of a workflow that has waited and then ends without a word is asked once more; an empty answer is never its result
//   (6) a step of a graph workflow: held (`agent_login`), typed text does not answer it, the answer lets it run on; skipping withdraws.
//       Meanwhile it does not count as busy, and is counted for the rollback lock (`loginWaiting`), by the deploy tool's reader too
//   (7) a scheduled run: "waiting", not "done"; the next occurrence withdraws the request. (7b) also when a turn followed for
//       its agent's report
//
// Sabotages, each seen red: onImage writes `limit`, park.parks for a login ⇒ (4); closeCore without depositHalt, parkInJournal without `login`,
// agent-restart without parkReason ⇒ (5); dropLogins at the start of a run dropped ⇒ (5); resumeLogins tells nobody ⇒ (5); gates.js without the hold,
// loginAnswered dropped, `pending` out of runHistoryView ⇒ (6); skip, start or end of the workflow without withdrawLogins ⇒ (6); scheduled/run.js reading only openAskOf ⇒ (7), only
// the last turn there or in notification.js ⇒ (7b); questionClose without withdrawLogins, or leaving the agents parked ⇒ (7); coreOf without `row`,
// pickUpParked without rowsFor ⇒ (5) [openrouter]; endDynRun and the end of agent() without dropDynAgentMemory ⇒ (5) [openrouter]; wordless always
// false ⇒ (5b).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { startRun } from "../electron/server/scheduled/run.js";
import { setLoginWake } from "../electron/server/vault/requests.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { json } from "./agent-harness.mjs";
import { COPIES_DB_VAR, LOGIN_WAITING_SCRIPT } from "../../../tools/deploy/lib/capabilities.mjs";
import { AGENT, DO, LOGIN, WF, ask, forEachProvider, journal, runOver, ultracode } from "./login-agents.mjs";

/** How much this server keeps of the agents of a run beyond the journal. */
const kept = (runId) => db.prepare("SELECT role FROM dyn_workflow_agent_memory WHERE run_id = ?").all(runId).length;

forEachProvider("(4) an agent of a dynamic workflow parks with the reason login and holds nobody", async (b) => {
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
});

forEachProvider("(5) a restart while they wait, and an answer that reached nobody", async (b) => {
  await ultracode(b);
  await b.say(DO(AGENT("a", [LOGIN("a")]), AGENT("m", [LOGIN("m"), { gate: "middle" }]), WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`)));
  const { runId } = JSON.parse(await b.result("wf"));
  const a = await b.open((l) => l.agentName === "Agent a"), m = await b.open((l) => l.agentName === "Agent m"), w = await b.open((l) => l.dynRun);
  await b.parked(a);
  await b.hold.reached("middle");
  await b.waitForTruthy(() => journal(runId, 1).some((e) => e.reason === "login"), "parked");
  assert.equal(kept(runId) > 0, b.provider === "openrouter", "the others have a session");
  await b.again();
  await b.waitForTruthy(() => journal(runId, 1).filter((e) => e.kind === "launched").length === 2 && journal(runId, 1).at(-1).kind !== "launched", "picked up");
  assert.deepEqual([store.loginRequest(a.id).state, store.loginRequest(w.id).state, store.loginRequest(m.id).ended], ["waiting", "waiting", "withdrawn"]);
  assert.deepEqual([journal(runId, 1).at(-1).reason, journal(runId, 1).at(-1).pickedUp], ["login", true]);
  await b.gate.approve(w.id);
  await b.gate.approve(a.id);
  assert.equal((await runOver(b, runId)).returnValue, "sub heard signed_in in sub-w1");
  assert.equal(kept(runId), 0, "gone with its agent");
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
  await b.parked(fresh);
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
});

forEachProvider("(5b) an agent that waited and then ends without a word has no result yet", async (b) => {
  await ultracode(b);
  await b.say(DO(WF("wf", `return await Promise.all([${ask("w1mute", [LOGIN("w1")])}, ${ask("w2silent", [LOGIN("w2")])}]);`)));
  const { runId } = JSON.parse(await b.result("wf"));
  const rows = await b.waitForTruthy(() => { const l = store.openLogins(b.chat.id); return l.length === 2 ? l : null; }, "both ask");
  for (const row of rows) { await b.parked(row); await b.gate.approve(row.id); }
  const end = await runOver(b, runId);
  assert.deepEqual(end.returnValue, ["sub turn over in sub-w1mute", null], "asked once more, and what still says nothing is no result");
  assert.match(journal(runId, 2).find((e) => e.kind === "failed").error, /without an answer/);
  assert.equal(b.inputs("sub").length, 6, "asked once, not again and again");
  assert.equal(kept(runId), 0);
});

forEachProvider("(6) a step of a graph workflow is held until the person has answered", async (b) => {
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
  // The lists of the runs say what is waited for: it is no question that a text answers.
  const [runs, active] = [await json(`${b.base}/api/workflow-runs?workspaceId=${b.ws.id}`), await json(`${b.base}/api/active-runs`)];
  assert.deepEqual([runs.runs[0].pending, active.items.find((i) => i.chatId === b.chat.id).workflow.pending], ["agent_login", "agent_login"]);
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
});

forEachProvider("(7) a scheduled run waits instead of being done, at most until the plan comes round again", async (b) => {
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
});

forEachProvider("(7b) an occurrence whose agent reports while its own sign-in is open is not reported as done", async (b) => {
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
});

