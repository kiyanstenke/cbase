// A sign-in and everything that happens in between: while the page is measured, while a value is on its way, before a restart. On the bench of
// login-agents.mjs.
//   (1) whoever is stopped, ends or falls with its chat while its page is being measured leaves no request behind — also when the chat is in
//       its next turn by then
//  (1b) stopped or sent on with "send now" a turn ends at once although its call is still open, so does an agent in the background whose chat is
//       deleted, and the tool server goes with it
//   (2) answered in the middle of a turn that accepts nothing, and the credit gate is closed at its end: the agent parks with the answer
//   (3) answered while its agent waits for the usage limit, then a restart: a subagent and an agent of a dynamic workflow read the answer,
//       with every provider
//   (4) an answer that stands behind the running turn starts nothing after a stop; the next turn learns it from a silent hint
//   (5) what a person typed before the no does not lift it, however late it is delivered
//   (6) a no holds in a chat that works on another chat's message, and there alone
//   (7) an answer that only somebody else's call heard wakes the agent all the same; so does one that came after its turn
//   (8) the agenda is kept up again once the work goes on without the sign-in
//   (9) a scheduled run whose agent waits for a sign-in stays open over a restart
//  (10) answered in its open turn an agent of a workflow works on in it and never comes to the closed gate; a test that waits for something
//       that cannot come any more says so instead of hanging
//  (11) an agent that reports before the call that started it has its result line: with every provider that call ends with the report, not "running"
//
// Sabotages, each seen red: the engine without `signal` for its MCP servers ⇒ (1)(1b) [openrouter] hang; askLogin without gone() after the look, turnOf without the stop, without the number or the identifier of the turn ⇒ (1);
// the agent ends at the closed gate, turnEnd without the question whether it is parked, no `atGate`, the look for an answer before the gate is asked ⇒ (2); onImage without the number of answers ⇒ (3);
// endLoginWait without the queue, without the hint ⇒ (4); no `typedAt`, personWrote without it ⇒ (5); inCall
// booking the answer for every call, or without gone() ⇒ (7); upkeep.js with waitsForPerson ⇒ (8); tick.js asking only for a date ⇒ (9);
// the bench without its look at a server that stands still ⇒ (10) hangs; an addendum that does not wait for the result line ⇒ (11).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { upkeepQuietReason } from "../electron/server/agenda/upkeep.js";
import { memberState } from "../electron/server/chats/tree.js";
import { createAgentRuntime } from "../electron/server/providers/agent-runtime.js";
import { wakeParkedNow } from "../electron/server/runs/agents.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { nextOccurrence, cadenceOff } from "../electron/server/scheduled/cadence.js";
import { startRun } from "../electron/server/scheduled/run.js";
import { scheduledAtStart } from "../electron/server/scheduled/tick.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { stopChat } from "../electron/server/workflows/stop-chat.js";
import { json } from "./agent-harness.mjs";
import { AGENT, DO, LOGIN, WF, ask, bench, forEachProvider, journal, runOver, ultracode } from "./login-agents.mjs";
import { MODELS } from "./login-providers.mjs";

const POST = (b, path, body = {}) => json(`${b.base}/api/chats/${b.chat.id}${path}`, { method: "POST", body: JSON.stringify(body) });

forEachProvider("(1) whoever is gone when the page is measured leaves no request behind", async (b) => {
  const seen = b.half.seen;
  /** The next look at a page is held; `go()` lets it end and waits until its call is through. */
  const slow = () => {
    let go, hit;
    const reached = new Promise((r) => { hit = r; });
    b.half.seen = (t) => { b.half.seen = seen; hit(); return new Promise((r) => { go = () => r(seen(t)); }); };
    return { reached, async go() { go(); for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); } };
  };
  const nothing = (what) => {
    assert.deepEqual([store.openLogins().length, getMonitorEvents().filter((e) => e.kind === "login").length], [0, 0], what);
    assert.equal(store.messagesOf(b.chat.id, ["login"]).length, 0, `${what}: no card`);
  };
  let look = slow();
  await b.say(DO(LOGIN("one")));
  await look.reached;
  await POST(b, "/stop");
  await b.turnsOver();
  await look.go();
  nothing("the main agent was stopped");
  assert.equal(memberState(store.getChat(b.chat.id)), "idle");

  // From here on the caller never hangs up: a tool server can outlive the turn it was started for.
  const asks = (chatId, ofProfile) => json(`${b.base}/api/chats/${chatId}/login`, { method: "POST", body: JSON.stringify({ reason: "r", ...(ofProfile ? { ofProfile } : {}) }) });
  const late = async (call, what) => { await look.go(); assert.equal((await call).status, "withdrawn", what); nothing(what); };

  look = slow();
  await b.say(DO({ gate: "one" }));
  await b.hold.reached("one");
  let call = asks(b.chat.id);
  await look.reached;
  stopChat(store.getChat(b.chat.id));
  assert.equal(running.has(b.chat.id), true, "its process still stands");
  await late(call, "a stop is under way");
  await b.turnsOver();

  look = slow();
  await b.say(DO({ gate: "two" }));
  await b.hold.reached("two");
  call = asks(b.chat.id);
  await look.reached;
  b.hold.open("two");
  await b.turnsOver();
  await b.say(DO({ gate: "next" }));
  await b.hold.reached("next");
  await late(call, "its chat is in another turn");
  b.hold.open("next");
  await b.turnsOver();

  look = slow();
  await b.say(DO(AGENT("a", [{ gate: "sub" }])));
  await b.hold.reached("sub");
  const { agentId } = store.subagentsOf(b.chat.id).at(-1);
  call = asks(b.chat.id, `${b.chat.id}-agent-${agentId}`);
  await look.reached;
  await POST(b, "/agent/stop", { agentId, from: "human" });
  await late(call, "the subagent was stopped");
  await b.turnsOver();

  const other = await json(`${b.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: b.ws.id, permissionMode: "bypassPermissions", ...MODELS[b.provider] }) });
  look = slow();
  await b.say(DO({ gate: "three" }), other.id);
  await b.hold.reached("three");
  call = asks(other.id);
  await look.reached;
  await json(`${b.base}/api/chats/${other.id}/stop`, { method: "POST", body: "{}" });
  await b.turnsOver();
  assert.equal((await fetch(`${b.base}/api/chats/${other.id}`, { method: "DELETE" })).status, 200);
  await late(call, "the chat was deleted");
  assert.deepEqual(await b.gate.waiting(), []);
});

forEachProvider("(1b) a turn ends at once although its call is still open", async (b) => {
  const seen = b.half.seen;
  // The loop engine starts the tool servers itself: they are children of this process.
  const toolServers = () => execFileSync("ps", ["-A", "-o", "ppid=,command="], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\n").filter((l) => Number.parseInt(l, 10) === process.pid && l.includes("cbase-mcp"));
  const ways = {
    stop: (id) => json(`${b.base}/api/chats/${id}/stop`, { method: "POST", body: "{}" }),
    "send now": async (id) => { await b.say("Something else", id); await json(`${b.base}/api/chats/${id}/control`, { method: "POST", body: "{}" }); },
    delete: async (id) => assert.equal((await fetch(`${b.base}/api/chats/${id}`, { method: "DELETE" })).status, 200),
  };
  for (const [how, end] of Object.entries(ways)) {
    const chat = await json(`${b.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: b.ws.id, permissionMode: "bypassPermissions", ...MODELS[b.provider] }) });
    let go, hit;
    const reached = new Promise((r) => { hit = r; });
    b.half.seen = (t) => { b.half.seen = seen; hit(); return new Promise((r) => { go = () => r(seen(t)); }); };
    await b.say(how === "delete" ? DO(AGENT("a", [LOGIN("one")])) : DO(LOGIN("one")), chat.id);
    await reached;
    if (how === "delete") await b.turnsOver(); // a chat with a running turn is not deleted: 409
    if (b.provider === "openrouter") assert.ok(toolServers().length, "its tool server runs");
    await end(chat.id);
    if (how === "send now") await b.waitForTruthy(() => b.inputs("main").some((i) => i.text.includes("Something else")), "the next message is read");
    await b.turnsOver();
    await b.waitForTruthy(async () => !(await b.active()).agents.length, "no agent works");
    await b.waitForTruthy(() => !toolServers().length, `${how}: no tool server is left`);
    go(); // only now does the call get its answer
  }
});

test("(2) answered in a turn that accepts nothing, and the gate is closed at its end", async () => {
  for (const closed of [false, true]) {
    let pending = true, over, gate = false, alarm = null;
    const inputs = [], ends = [], states = [];
    const rt = createAgentRuntime({
      chatId: "c", cwd: process.cwd(), parentProvider: "codex", resolveRef: () => ({ connector: {}, providerId: "codex", model: "" }), buildSpec: (s) => ({ input: s.input }),
      runChat: async ({ spec, onSpawn }) => {
        inputs.push(spec.input);
        onSpawn({ kill() {} });
        if (inputs.length === 1) await new Promise((r) => { over = r; });
        return { code: 0, sessionId: "s1", resultText: "" };
      },
      startGate: async ({ times }) => (!gate ? null : times ? { text: "closed", resetsAt: Date.now() + 3_600_000 } : "closed"),
      waitsForLogin: () => pending, wakeup: (ms, fn) => { alarm = fn; return () => { alarm = null; }; },
      deposit: (image) => states.push(image), onFinish: (rec, info) => ends.push([rec.status, info.undelivered.length]),
    });
    const tick = async (ready) => { for (let i = 0; i < 1000 && !ready(); i++) await new Promise((r) => setImmediate(r)); assert.ok(ready()); };
    const { agentId } = await rt.start({ prompt: "p", run_in_background: true });
    await tick(() => over);
    assert.equal(await rt.answer(agentId, "SIGNED IN"), "after_end");
    pending = false;
    gate = closed;
    over();
    if (closed) {
      await tick(() => alarm);
      const now = rt.get(agentId);
      assert.deepEqual([now.status, now.parkedUntil > Date.now(), now.waitsFor, ends.length], ["parked", true, undefined, 0], "work with a date, no person is needed");
      assert.equal(rt.origin(agentId).settled, false);
      gate = false;
      alarm();
    }
    await tick(() => ends.length);
    assert.deepEqual([ends, inputs.length, inputs[1]], [[["completed", 0]], 2, "SIGNED IN"], `gate ${closed ? "closed" : "open"}`);
    rt.close();
  }
});

test("(2b) the answer comes while the gate is being asked for another message", async () => {
  let pending = true, over, reply, alarm = null, closed = true;
  const inputs = [], ends = [];
  const rt = createAgentRuntime({
    chatId: "c", cwd: process.cwd(), parentProvider: "codex", resolveRef: () => ({ connector: {}, providerId: "codex", model: "" }), buildSpec: (s) => ({ input: s.input }),
    runChat: async ({ spec, onSpawn }) => {
      inputs.push(spec.input);
      onSpawn({ kill() {} });
      if (inputs.length === 1) await new Promise((r) => { over = r; });
      return { code: 0, sessionId: "s1", resultText: "" };
    },
    startGate: () => (!inputs.length || !closed ? null : new Promise((r) => { reply = () => r({ text: "closed", resetsAt: Date.now() + 3_600_000 }); })),
    waitsForLogin: () => pending, wakeup: (ms, fn) => { alarm = fn; return () => { alarm = null; }; },
    onFinish: (rec, info) => ends.push([rec.status, info.undelivered.length]),
  });
  const tick = async (ready) => { for (let i = 0; i < 1000 && !ready(); i++) await new Promise((r) => setImmediate(r)); assert.ok(ready()); };
  const { agentId } = await rt.start({ prompt: "p", run_in_background: true });
  await tick(() => over);
  assert.equal(await rt.control(agentId, "another message"), "after_end");
  over();
  await tick(() => reply);
  assert.equal(await rt.answer(agentId, "SIGNED IN"), "after_end");
  pending = false;
  reply();
  await tick(() => alarm || ends.length);
  assert.deepEqual([rt.get(agentId).status, ends], ["parked", []]);
  closed = false;
  alarm();
  await tick(() => ends.length);
  assert.deepEqual([ends, inputs.slice(1)], [[["completed", 0]], ["SIGNED IN", "another message"]], "it goes on with the answer, and the message is not lost either");
  rt.close();
});

forEachProvider("(3) answered while it waits for the usage limit, then a restart", async (b) => {
  await ultracode(b);
  await b.say(DO(AGENT("a", [LOGIN("a"), { limit: true }]), WF("wf", `return await ${ask("w1", [LOGIN("w1"), { limit: true }])};`)));
  const { runId } = JSON.parse(await b.result("wf"));
  const rows = await b.waitForTruthy(() => { const l = store.openLogins(b.chat.id); return l.length === 2 ? l : null; }, "both ask");
  await b.parked(rows.find((r) => !r.dynRun));
  await b.waitForTruthy(() => journal(runId, 1).some((e) => e.kind === "waiting" && e.reason === "limit"), "at the limit");
  await b.turnsOver();
  for (const row of rows) { await b.gate.approve(row.id); await b.waitForTruthy(() => store.loginRequest(row.id).wake === "done", "told"); }
  assert.equal(b.inputs("sub").length, 2, "the limit still stands");
  await b.again();
  await b.waitForTruthy(() => journal(runId, 1).filter((e) => e.kind === "launched").length === 2 && journal(runId, 1).at(-1).kind !== "launched", "picked up");
  wakeParkedNow();
  assert.equal((await runOver(b, runId)).returnValue, "sub heard signed_in in sub-w1");
  assert.deepEqual((await b.heard("sub", "signed_in", 2)).map((i) => i.session).sort(), ["sub-a", "sub-w1"]);
  await b.turnsOver();
});

test("(4) an answer behind the running turn starts nothing after a stop", async () => {
  let release, held = false;
  const heard = [];
  const engine = { round: async (r) => {
    const last = JSON.stringify(r.messages.at(-1));
    heard.push(last);
    if (/ENGINE-GO/.test(last)) return { toolCalls: [{ id: "c1", name: "mcp__cbase__cbase_login", arguments: { reason: "to read the invoice" } }] };
    if (r.messages.at(-1).role === "tool" && !held) { held = true; await new Promise((x) => { release = x; }); return { text: "turn over" }; }
    return { text: "worked on" };
  } };
  await bench(async (b) => {
    await b.say("ENGINE-GO");
    const row = await b.open();
    await b.waitForTruthy(() => held, "in its turn");
    await b.gate.approve(row.id);
    await b.waitForTruthy(() => (pendingRunInputs.get(b.chat.id) || []).some((e) => e.cause === "login"), "it waits behind the turn");
    const rounds = heard.length;
    await POST(b, "/stop");
    assert.equal(pendingRunInputs.get(b.chat.id), undefined);
    release();
    await b.waitForIdle();
    assert.equal(heard.length, rounds, "nothing began again");
    await b.say("what now?");
    await b.seen("worked on");
    assert.match(heard.at(-1), /cbase-hint.*source=\\+"login\\+".*signed_in.*what now\?/s);
    await b.waitForIdle();
  }, { engine, model: { provider: "openrouter", model: "m1" } });
});

/** The main agent stands at a gate, and what a person typed meanwhile waits behind it; then the sign-in of its subagent is declined. */
async function noBehind(b, tag, typed) {
  await b.say(DO(AGENT(tag, [LOGIN(tag)]), { gate: `main-${tag}` }));
  const row = await b.open((l) => l.agentId);
  await b.parked(row);
  await b.hold.reached(`main-${tag}`);
  assert.equal((await b.say(typed)).queued, true);
  await b.waitForTruthy(() => Date.now() > pendingRunInputs.get(b.chat.id).at(-1).typedAt, "a moment later");
  await b.gate.decline(row.id);
  await b.ended(row.id);
  b.hold.open(`main-${tag}`);
}
test("(5) typed before the no, delivered after it", () => bench(async (b) => {
  await noBehind(b, "a", `and tidy the readme ${DO(LOGIN("later"))}`);
  assert.equal(JSON.parse(await b.result("later")).status, "declined");
  await b.turnsOver();
  await b.say(`try the shop again ${DO(LOGIN("typed"))}`);
  assert.equal(JSON.parse(await b.result("typed")).status, "waiting", "written since");
  await b.turnsOver();
}));

test("(6) a no holds in the chat that works on another one's message", () => bench(async (b) => {
  const other = await json(`${b.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: b.ws.id, permissionMode: "bypassPermissions", provider: "claude", model: b.chat.model }) });
  await b.say(`before ${DO(LOGIN("before"))}`, other.id);
  assert.equal(JSON.parse(await b.result("before")).status, "waiting", "a chat of its own");
  await b.waitForTruthy(() => store.openLogins(other.id)[0], "open");
  await POST({ ...b, chat: other }, "/stop");
  await b.turnsOver();
  await noBehind(b, "a", `pass it on ${DO({ w: "cbase_agent_send", tag: "sent", args: { to: `chat:${other.id}`, message: DO(LOGIN("passed")) } })}`);
  assert.equal(JSON.parse(await b.result("passed")).status, "declined", "it asks for the one that was told no");
  await b.turnsOver();
  await b.say(`now for me ${DO(LOGIN("mine"))}`, other.id);
  assert.equal(JSON.parse(await b.result("mine")).status, "waiting", "a person began this turn");
  await b.turnsOver();
}));

test("(7) an answer only somebody else's call heard, or that came after the turn, still wakes the agent", () => bench(async (b) => {
  await b.say(DO(LOGIN("m")));
  const row = await b.open();
  await b.turnsOver();
  await b.say(DO({ gate: "turn" }));
  await b.hold.reached("turn");
  process.env.CBASE_LOGIN_GRACE_MS = "3600000";
  process.env.CBASE_LOGIN_CALL_MS = "3600000";
  try {
    const measured = b.half.measured.length;
    const stranger = POST(b, "/login", { reason: "r" });
    await b.waitForTruthy(() => b.half.measured.length > measured, "it asks");
    await b.gate.approve(row.id);
    assert.equal((await stranger).status, "signed_in");
    b.hold.open("turn");
    await b.heard("main", "signed_in");
    await b.turnsOver();

    // The call that asked is still open when the turn it belongs to ends: nobody reads what it returns.
    await b.say(DO(AGENT("a", [{ gate: "sub-turn" }])));
    await b.hold.reached("sub-turn");
    const { agentId } = store.subagentsOf(b.chat.id)[0];
    const own = POST(b, "/login", { reason: "r", ofProfile: `${b.chat.id}-agent-${agentId}` });
    const sub = await b.open((l) => l.agentId === agentId);
    b.hold.open("sub-turn");
    await b.parked(sub);
    await b.gate.decline(sub.id);
    assert.equal((await own).status, "declined");
    await b.heard("sub", "declined");
    await b.turnsOver();
  } finally {
    process.env.CBASE_LOGIN_GRACE_MS = "0";
    delete process.env.CBASE_LOGIN_CALL_MS;
  }
}));

test("(8) the agenda is kept up again once the work goes on without the sign-in", () => bench(async (b) => {
  await b.say(DO(LOGIN("one")));
  const row = await b.open();
  await b.waitForIdle();
  assert.equal(upkeepQuietReason(b.chat.id), "question", "its turn ended for it");
  await b.say("write the report without it");
  await b.seen("main turn over");
  await b.waitForIdle();
  assert.deepEqual([upkeepQuietReason(b.chat.id), store.loginRequest(row.id).state], [null, "waiting"]);
}));

test("(9) a scheduled run whose agent waits stays open over a restart", () => bench(async (b) => {
  const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
  const raw = { id: crypto.randomUUID(), workspaceId: b.ws.id, instructions: `Read. ${DO(AGENT("d", [LOGIN("d")]))}`, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: Date.now() };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
  store.updateChat(b.chat.id, { jobId: raw.id, title: "Invoice", titled: 1 });
  const { run } = startRun(store.getScheduledJob(raw.id), "hand");
  const row = await b.open();
  await b.parked(row);
  await b.turnsOver();
  await b.restart({ withBackground: true, stopNothing: true });
  scheduledAtStart();
  await fireHooks("restartGrace", {});
  assert.deepEqual([store.getScheduledRun(run.id).status, store.loginRequest(row.id).state], ["open", "waiting"]);
  await b.gate.approve(row.id);
  await b.heard("sub", "signed_in");
  await b.waitForTruthy(() => store.getScheduledRun(run.id).status === "ok", "over with its agent");
  await b.turnsOver();
}));

test("(10) answered in its open turn a workflow's agent never comes to the gate, and a hopeless wait says so", () => bench(async (b) => {
  await ultracode(b);
  await b.say(DO(WF("wf", `return await ${ask("w1", [LOGIN("w1"), { gate: "w1" }])};`)));
  const row = await b.open();
  await b.hold.reached("w1");
  await b.turnsOver();
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  store.setSetting("usage_cache_v1", JSON.stringify({ fiveHour: { utilization: 100, resetsAt }, sevenDay: { utilization: 4, resetsAt: null }, limits: [{ kind: "session", group: "session", percent: 100, resets_at: resetsAt }], at: Date.now() }));
  await json(`${b.base}/api/credit-gate`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
  await b.gate.approve(row.id);
  await b.ended(row.id);
  b.hold.open("w1");
  assert.match((await runOver(b, row.dynRun)).returnValue, /heard signed_in/);
  await assert.rejects(b.waitForTruthy(() => store.readDynJournal(row.dynRun).some((e) => e.reason === "limit"), "at the limit"), /cannot come any more.*at the limit/);
  await json(`${b.base}/api/credit-gate`, { method: "PUT", body: JSON.stringify({ enabled: false }) });
}));

forEachProvider("(11) a report that is there before the result line of its call is written behind it", async (b) => {
  await b.say(DO({ ...AGENT("a", []), line: "line" }));
  await b.hold.reached("line");
  await b.waitForTruthy(() => store.readSubagent(b.chat.id, store.subagentsOf(b.chat.id)[0]?.agentId)?.state === "finished", "reported");
  b.hold.open("line");
  const rows = () => store.messagesOf(b.chat.id, ["tool_result"]).map((m) => /"status": ?"(\w+)"/.exec(JSON.parse(m.text).result)?.[1]).filter(Boolean);
  await b.waitForTruthy(() => rows().length === 2, "both rows");
  await b.turnsOver();
  assert.deepEqual(rows(), ["running", "completed"]);
});
