// Who waits for a sign-in and how it is woken, in a chat of each provider: real server, real routes, real cbase MCP server and agent core; the
// providers, the browser half and the person are played (login-providers.mjs, login-harness.mjs). The states of a request: login-requests.test.js;
// (4) to (7), the agent of a dynamic workflow, a restart, a graph workflow, a scheduled run: login-waiting-work.test.js.
//   (1) the main agent: its turn ends, nothing runs, the chat waits for a person like at a question; the answer starts a turn without a
//       line in the history; a message somebody types is an ordinary turn and closes nothing; stopping the chat ends the waiting
//   (2) two subagents at once: each parks without a process and is not counted as busy; each gets ITS answer in its own session; stopping one
//       withdraws its request alone
//   (3) the loop engine: the tool stands among the visible ones, also in the mode that asks before everything
//   (8) an outer-loop run is refused, and so is a call without a running turn
//
// Sabotages, each seen red: turnEnd without waitsForLogin ⇒ (2); park with an alarm for LOGIN ⇒ (2); `waitsFor` counted in /api/runs/active ⇒ (2); answer by
// chat instead of agent ⇒ (2); wakeLogin not silent, midTurn without `login` ⇒ (1); waitsForPerson dropped in the finished push ⇒ (1); chats/tree.js
// without loginOpen ⇒ (1); /stop without withdrawLogins ⇒ (1); onFinish without withdrawLogins ⇒ (2); ALWAYS_ON or READ_MCP without the tool ⇒ (3);
// whoCalls without asking for a running turn ⇒ (8). (The profile of an outer-loop run is refused twice, by isOuterLoopProfile and by callerOf.)
// The history of a resumed agent with the row of its own input (agent-runtime.js drive) ⇒ (2) [openrouter].
import assert from "node:assert/strict";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { memberState } from "../electron/server/chats/tree.js";
import { pendingRunInputs } from "../electron/server/runs/state.js";
import { json } from "./agent-harness.mjs";
import { openStream } from "./server-harness.mjs";
import { SECRET } from "./login-harness.mjs";
import { AGENT, DO, LOGIN, bench, forEachProvider } from "./login-agents.mjs";

forEachProvider("(1) the main agent ends its turn, waits without a process and is woken", async (b) => {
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
  // Only Claude reads in the middle of the main agent's turn; for the others it is the next turn.
  const behind = b.provider === "claude" ? 0 : 1;
  assert.equal((pendingRunInputs.get(b.chat.id) || []).length, behind, "the running turn has it, or it waits behind it");
  b.hold.open("busy");
  await b.heard("main", "declined");
  await b.turnsOver();

  await b.say(`once more, please ${DO(LOGIN("three"), { gate: "stopped" })}`);
  const third = await b.open();
  await b.hold.reached("stopped");
  await json(`${b.base}/api/chats/${b.chat.id}/stop`, { method: "POST", body: "{}" });
  assert.equal(store.loginRequest(third.id).ended, "withdrawn");
});

forEachProvider("(2) two subagents at once: each parks, each gets its own answer", async (b) => {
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
});

test("(3) in the strictest mode the loop engine offers the tool openly, and asking a person needs no approval first", async () => {
  const offered = [];
  const engine = { round: (r) => {
    offered.push((r.tools || []).map((t) => t.function?.name));
    if (r.messages.at(-1).role === "tool") return { text: "turn over" };
    if (/cbase_login is over/.test(JSON.stringify(r.messages.at(-1)))) return { text: "engine heard the answer" };
    if (/ENGINE-SIGN-IN/.test(JSON.stringify(r.messages.at(-1)))) return { toolCalls: [{ id: "c1", name: "mcp__cbase__cbase_login", arguments: { reason: "to read the invoice" } }] };
    return { text: "read" };
  } };
  await bench(async (b) => {
    await b.say("ENGINE-SIGN-IN");
    const row = await b.open();
    assert.ok(offered[0].includes("mcp__cbase__cbase_login"), "not behind a search");
    await b.turnsOver();
    await b.gate.approve(row.id);
    await b.seen("engine heard the answer");
    await b.turnsOver();
  }, { engine, model: { provider: "openrouter", model: "m1" } });
});

forEachProvider("(8) refused: an outer-loop run, a call without a turn", async (b) => {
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
});
