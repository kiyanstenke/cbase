// What ends the waiting for a sign-in, what it holds back, and what it must not: on the bench of login-agents.mjs.
//   (1) a stop meant as one withdraws the sign-in: of a child chat by its parent, of a chat by a person, in its turn or at rest; steering does not
//   (2) the parent chat hears that its child waits for a person, also when a subagent or a workflow agent of the child asked
//   (3) answered while the credit gate is closed: parked at the limit like any other agent — work, with a date — and resumed with the answer
//   (4) answered before the restart has brought the agent back: it stays owed, and the agent reads the answer itself
//   (5) a form that is being filled in is work
//   (6) a later turn of a chat that waits is "finished" and its goal is judged; the one that asked is not
//   (7) a scheduled occurrence that goes on after a restart keeps the sign-in it asked for
//   (8) who may call: only an agent of this chat in its own turn and of the token's instance; no string of the caller reaches the browser half
//
// Sabotages, each seen red: stopRun without withdrawLogins, stopChat without the idle case, "steer" withdrawing ⇒ (1); workGoesOn without `waitsFor`,
// silentPart without loginOpen ⇒ (2); furtherAfterLogin with a timer of its own, resetsAt dropped, onImage without the change of reason ⇒ (3);
// wakeLogin false instead of a throw, pickUpParked without tellLogins ⇒ (4); `logins` out of `busy` or `open` ⇒ (5); waitsForPerson instead of
// turnWaitsForPerson in do-run.js or post-run.js ⇒ (6); questionClose without `since` ⇒ (7); whoCalls taking an unknown profile
// for the main agent, not asking inItsTurn, without the fence ⇒ (8).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { memberState } from "../electron/server/chats/tree.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { setLoginVerbs } from "../electron/server/runs/logins.js";
import { stopRun } from "../electron/server/runs/state.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { startRun } from "../electron/server/scheduled/run.js";
import { tellLogins, withdrawLogins } from "../electron/server/vault/requests.js";
import { loginRoutes } from "../electron/server/vault/routes.js";
import { busyFrom } from "../../gateway/containers.js";
import { json } from "./agent-harness.mjs";
import { waitForQuiet } from "./quiet.mjs";
import { openStream } from "./server-harness.mjs";
import { AGENT, DO, LOGIN, WF, ask, bench, forEachProvider, ultracode } from "./login-agents.mjs";

const POST = (url, body = {}) => json(url, { method: "POST", body: JSON.stringify(body) });
const child = async (b, task) => (await POST(`${b.base}/api/chats/${b.chat.id}/child-chats`, { task, title: "Kid" })).chat;
const openIn = (b, id) => b.waitForTruthy(() => store.openLogins(id)[0], `open request in ${id}`);

test("(1) whoever is stopped waits for no sign-in, in a turn or at rest", () => bench(async (b) => {
  const stopped = async (id, how) => { const row = await openIn(b, id); return { row, answer: await how() }; };
  const byParent = (id) => () => POST(`${b.base}/api/chats/${b.chat.id}/child-chats/${id}/stop`);
  const busy = await child(b, `{TAG:k1} ${DO(LOGIN("k1"), { gate: "k1" })}`);
  await b.hold.reached("k1");
  let r = await stopped(busy.id, byParent(busy.id));
  assert.deepEqual([r.answer.stopped, store.loginRequest(r.row.id).ended, r.answer.note], [true, "withdrawn", "The sign-in it waited for was withdrawn."], "the agent that stopped it reads English");
  const idle = await child(b, `{TAG:k2} ${DO(LOGIN("k2"))}`);
  await openIn(b, idle.id);
  await b.turnsOver();
  r = await stopped(idle.id, byParent(idle.id));
  assert.deepEqual([r.answer.stopped, store.loginRequest(r.row.id).ended, memberState(store.getChat(idle.id))], [false, "withdrawn", "idle"]);
  await b.turnsOver();
  await b.say(DO(LOGIN("one")));
  await b.open();
  await b.turnsOver();
  r = await stopped(b.chat.id, () => POST(`${b.base}/api/chats/${b.chat.id}/stop`));
  assert.deepEqual([r.answer.ok, store.loginRequest(r.row.id).ended], [true, "withdrawn"]);
  assert.equal((await POST(`${b.base}/api/chats/${b.chat.id}/stop`)).ok, false, "nothing left to stop");

  await b.say(DO(LOGIN("two"), { gate: "steer" }));
  const row = await b.open();
  await b.hold.reached("steer");
  stopRun(b.chat.id, { by: "steer" }); // runs/queue.js controlNow
  await b.turnsOver();
  assert.equal(store.loginRequest(row.id).state, "waiting", "the turn only made room for the next message");
}));

test("(2) the parent hears that its child waits for a person, whoever in it asked", () => bench(async (b) => {
  const heard = (n) => b.waitForTruthy(() => { const l = store.messagesOf(b.chat.id, ["user"]).filter((m) => /cbase-message/.test(m.text)); return l.length >= n ? l.at(-1).text : null; }, `report ${n}`);
  const sub = await child(b, `{TAG:c1} ${DO(AGENT("c1", [LOGIN("c1")]))}`);
  const row = await openIn(b, sub.id);
  assert.match(await heard(1), /Er wartet auf eine Antwort des Menschen/);
  await b.gate.decline(row.id);
  await b.turnsOver();
  const flow = await child(b, "hello");
  await b.turnsOver();
  await json(`${b.base}/api/chats/${flow.id}`, { method: "PATCH", body: JSON.stringify({ model: "claude-opus-5-5", ultracode: true }) });
  await b.waitForTruthy(() => !store.familyOf(flow.id).owes, "its first report");
  await b.turnsOver();
  store.setOwes(flow.id);
  const n = store.messagesOf(b.chat.id, ["user"]).filter((m) => /cbase-message/.test(m.text)).length;
  await b.say(DO(WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`)), flow.id);
  await openIn(b, flow.id);
  assert.match(await heard(n + 1), /Er wartet auf eine Antwort des Menschen/);
  await b.turnsOver();
}));

function fullSession(percent) {
  const now = Date.now(), resetsAt = new Date(now + 3_600_000).toISOString();
  store.setSetting("usage_cache_v1", JSON.stringify({ fiveHour: { utilization: percent, resetsAt }, sevenDay: { utilization: 4, resetsAt: null }, limits: [{ kind: "session", group: "session", percent, resets_at: resetsAt }, { kind: "weekly", group: "weekly", percent: 4, resets_at: null }], at: now }));
  return Date.parse(resetsAt);
}
test("(3) answered while the credit gate is closed", () => bench(async (b) => {
  await ultracode(b);
  await b.say(DO(AGENT("a", [LOGIN("a")]), WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`)));
  await b.waitForTruthy(() => store.openLogins(b.chat.id).length === 2, "both ask");
  await b.turnsOver();
  const sub = store.openLogins(b.chat.id).find((l) => !l.dynRun), wf = store.openLogins(b.chat.id).find((l) => l.dynRun);
  await b.parked(sub);
  await b.parked(wf); // the other order: login-late.test.js (10)
  const reset = fullSession(100);
  await json(`${b.base}/api/credit-gate`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
  for (const row of [sub, wf]) { await b.gate.approve(row.id); await b.ended(row.id); }
  const row = await b.waitForTruthy(async () => (await b.agents()).find((a) => a.agentId === sub.agentId && a.parkedUntil), "parked at the limit");
  assert.deepEqual([row.waitsFor, row.parkedUntil], [undefined, reset]);
  const s = await b.active();
  assert.deepEqual([s.busy, busyFrom(s), s.agents.map((a) => a.agentId)], [true, true, [sub.agentId]]);
  await b.waitForTruthy(() => store.readDynJournal(wf.dynRun).some((e) => e.kind === "waiting" && e.reason === "limit"), "the workflow's agent too, in its journal");
  assert.equal(b.inputs("sub").length, 2, "nobody began in spite of the gate");
  await b.again(); // the date and the answer are in the image
  await json(`${b.base}/api/credit-gate`, { method: "PUT", body: JSON.stringify({ enabled: false }) });
  const { wakeParkedNow } = await import("../electron/server/runs/agents.js");
  wakeParkedNow();
  const heard = await b.heard("sub", "signed_in", 2);
  assert.ok(heard.every((i) => i.resumed && !/usage limit/.test(i.text)), "it stopped for the sign-in, not in the middle of its work");
  await b.turnsOver();
}));

test("(4) answered before the restart has brought the agent back", () => bench(async (b) => {
  await ultracode(b);
  await b.say(DO(AGENT("a", [LOGIN("a")]), WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`)));
  await b.waitForTruthy(() => store.openLogins(b.chat.id).length === 2, "both ask");
  await b.turnsOver();
  const rows = store.openLogins(b.chat.id);
  for (const row of rows) await b.parked(row);
  await b.restart({ withBackground: true, stopNothing: true });
  for (const row of rows) await b.gate.decline(row.id);
  assert.deepEqual(rows.map((r) => store.loginRequest(r.id).wake), ["due", "due"]);
  // Whoever is picked up asks for what it is owed: a script can come to its agent later than the last hook of the start.
  const back = [];
  setLoginVerbs({ withdraw: withdrawLogins, tell: (chatId, agentId) => { back.push(agentId); tellLogins(chatId, agentId); } });
  await fireHooks("restartGrace", {});
  await b.waitForTruthy(() => back.length === 2, "both are back");
  assert.deepEqual(back.sort(), rows.map((r) => r.agentId).sort());
  const heard = await b.heard("sub", "declined", 2);
  assert.deepEqual(heard.map((i) => i.resumed), [true, true]);
  await b.waitForTruthy(() => rows.every((r) => store.loginRequest(r.id).wake === "done"), "told");
  assert.equal(b.inputs("sub").filter((i) => /"status":"declined"/.test(i.text)).length, 2, "each of them once");
  await b.turnsOver();
}));

test("(5) a form that is being filled in is work", () => bench(async (b) => {
  await b.say(DO(LOGIN("one")));
  const row = await b.open();
  await b.turnsOver();
  let go;
  b.half.outcome = () => new Promise((r) => { go = () => r({ status: "signed_in", domains: [] }); });
  await b.gate.approve(row.id);
  await b.waitForTruthy(() => go, "filling");
  const s = await b.active();
  assert.deepEqual([s.busy, s.quiet, s.runs], [true, false, 0]);
  go();
  await b.heard("main", "signed_in");
  await b.turnsOver();
}));

test("(6) a turn after the one that asked is finished like any other", () => bench(async (b) => {
  await json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ notify: { finished: "on" }, goal: "The report is written" }) });
  const goal = () => store.getChat(b.chat.id).goal;
  const events = await openStream(`${b.base}/api/events`);
  const ends = () => events.events.filter((e) => e.type === "run" && e.chatId === b.chat.id && e.running === false).map((e) => e.push);
  await b.say(DO(LOGIN("one")));
  await b.open();
  await b.waitForTruthy(() => ends().length === 1, "the first turn");
  await b.turnsOver();
  await waitForQuiet(b.base);
  assert.equal(goal(), "The report is written", "not judged: the agent stopped on purpose");
  await b.say("write the report without it");
  await b.waitForTruthy(() => ends().length === 2, "the second turn");
  await b.waitForTruthy(() => !goal(), "judged, and reached");
  await b.turnsOver();
  await b.say(`and now ${DO(LOGIN("again"))}`);
  await b.waitForTruthy(() => ends().length === 3, "the third one asks again");
  assert.deepEqual(ends(), [false, true, false]);

  // Typed while the first turn still runs: the second one follows it in the same run.
  await b.gate.decline(store.openLogins(b.chat.id)[0].id);
  await b.waitForTruthy(() => ends().length === 4, "it has heard the no");
  await b.turnsOver();
  await json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ goal: "The letter is written" }) });
  await b.say(`once more ${DO(LOGIN("queued"), { gate: "g" })}`);
  await b.open();
  await b.hold.reached("g");
  assert.equal((await b.say("write the letter without it")).queued, true);
  b.hold.open("g");
  await b.waitForTruthy(() => ends().length === 5, "both turns are over");
  assert.equal(ends().at(-1), true, "the run asked, its last turn did not end for it");
  await b.waitForTruthy(() => !goal(), "judged, and reached");
  await b.turnsOver();
  assert.equal(store.openLogins(b.chat.id).length, 1);
  await events.close();
}));

forEachProvider("(7) a scheduled occurrence that goes on after a restart keeps its sign-in", async (b) => {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const raw = { id: crypto.randomUUID(), workspaceId: b.ws.id, instructions: `Read. ${DO(LOGIN("job"), { limit: true })}`, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: Date.now() };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
  store.updateChat(b.chat.id, { jobId: raw.id, title: "Invoice", titled: 1 });
  const { run } = startRun(store.getScheduledJob(raw.id), "hand");
  const row = await b.open();
  await b.waitForTruthy(() => store.getPendingResume(b.chat.id), "parked at the limit");
  await b.turnsOver();
  // As the next server process sees the turn that goes on: nothing in memory (a fresh copy of the module), and no marker at its inputs.
  const turnStart = async (n, inputs) => (await import(`../electron/server/scheduled/run.js?process=${n}`)).scheduledTurnStart({ chat: store.getChat(b.chat.id), cause: "schedule", inputs });
  store.clearPendingResume(b.chat.id); // its turn begins
  await turnStart(1, []);
  assert.equal(store.loginRequest(row.id).state, "waiting");
  assert.equal(store.messagesOf(b.chat.id, ["hint"]).some((m) => /geplante Lauf beginnt/.test(m.text)), false);
  await turnStart(2, [{ scheduledRun: run.id }]);
  assert.equal(store.loginRequest(row.id).ended, "withdrawn", "an occurrence that begins does withdraw it");
});

test("(8) only an agent in its own turn asks, and none for another", () => bench(async (b) => {
  const call = async (ofProfile) => {
    const r = await fetch(`${b.base}/api/chats/${b.chat.id}/login`, { method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ reason: "r", ...(ofProfile === undefined ? {} : { ofProfile }) }) });
    return { status: r.status, body: await r.json() };
  };
  await b.say(DO(AGENT("a", [LOGIN("a")]), { gate: "main" }));
  const row = await b.open((l) => l.agentId);
  await b.parked(row);
  assert.equal(row.profile, `${b.chat.id}-agent-${row.agentId}`);
  await b.hold.reached("main");
  for (const [who, profile] of [["another chat", crypto.randomUUID()], ["an agent that is none", `${b.chat.id}-agent-nobody`], ["no string", 5], ["the parked one", row.profile]]) assert.equal((await call(profile)).status, 409, who);
  assert.equal(store.openLogins(b.chat.id).length, 1);
  // From a project network: the main agent works in the backend here, a token of a project does not reach it.
  const fenced = { status: 0 };
  const req = Object.assign(Readable.from([JSON.stringify({ reason: "r" })]), { headers: { "content-type": "application/json" }, method: "POST" });
  const res = { on() {}, writeHead(status) { fenced.status = status; return this; }, setHeader() {}, end() {} };
  await loginRoutes({ req, res, p: `/api/chats/${b.chat.id}/login`, m: "POST", fence: { identifier: "p1/main" } });
  assert.deepEqual([fenced.status, store.openLogins(b.chat.id, "").length], [403, 0]);

  assert.equal((await call()).body.status, "waiting", "the main agent itself");
  assert.deepEqual([store.openLogins(b.chat.id, "")[0].profile, b.half.measured.at(-1).profile], ["", ""]);
  b.hold.open("main");
  await b.turnsOver();
  await b.gate.approve(row.id);
  await b.heard("sub", "signed_in");
  await b.turnsOver();
}));
