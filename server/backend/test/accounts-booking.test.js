// Consumption belongs to the account a turn RAN with, not to the one its workspace has chosen when it is booked (runs/booking.js, lateBooking.js,
// providers/agent-runtime.js). Real server, three fakes, accounts (accounts-harness.mjs).
//   (1) a turn that began before the choice is booked to its account, the one after it to the new one; a subagent likewise, per turn
//   (2) a server that dies in the first turn on the new account, or in the first after a change: what is booked afterwards from the session files
//       names the account the turn ran with — chat and subagent
//   (3) an agent that waits at a limit and goes on with another account: what it had used before it waited stays with the old one
//   (5) a turn that is begun again — its CLI has lost the session — stays with the account it began with, whatever was chosen meanwhile
//   (4) with first accounts nothing but today's rows: account "" in every table and no such field in the image of an agent
//
// Counter-tests, each seen red:
//   do-run.js: bookTurn with accountFor(…) of that moment; agents.js bookConsumption: likewise          => (1)
//   do-run.js: rememberTurnSession without the account; lateBooking.js: resolved there                  => (2)
//   agent-runtime.js onAccount: without `create(rec)`; agent-image.js: without the field                 => (2), the agent
//   agent-runtime.js onAccount: only `rec.account = account`                                             => (3)
//   agent-image.js: the field also of a first account                                                    => (4)
//   agent-runtime.js buildSpecValue without the account / agents.js buildAgentSpec: `account ||` left out  => (5), one each
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { createAgentRuntime } from "../electron/server/providers/agent-runtime.js";
import { lateBookingRestartGrace } from "../electron/server/runs/lateBooking.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { agent, withAccounts } from "./accounts-harness.mjs";
import { MODEL, plan } from "./chat-tree-harness.mjs";

const say = (word) => [["say", word]];
const booked = (chatId, where = "") => db.prepare(`SELECT kind, source, provider, account FROM usage_events WHERE chat_id = ? ${where} ORDER BY id`).all(chatId)
  .map((r) => [r.source || r.kind, r.provider, r.account]);
const agentOf = (chatId) => db.prepare("SELECT agent_id AS id FROM subagents WHERE chat_id = ?").get(chatId).id;
const only = (list, what, provider) => list.filter((r) => r[0] === what && r[1] === provider).map((r) => r[2] || provider);

// The fake Codex reports the same total of its thread after every turn: there the turns of a new chat and a new agent stand for the next ones.
for (const [p, leadAt] of [["openrouter", "codex"], ["codex", "openrouter"]]) {
  test(`(1) ${p}: each turn is booked to the account it began with`, () => withAccounts(async ({ chatAt, write, gate, waitForQuiet, further, choose, calls }) => {
    const work = further(p);
    const chat = await chatAt(p), lead = await chatAt(leadAt);
    await write(chat.id, [["gate", "main"], ["say", "x"]]);
    await write(lead.id, [agent(MODEL[p], "Look. {GATE:agent}"), ["say", "started"]]);
    await gate.reached("main");
    await gate.reached("agent");
    await choose(p, work);
    gate.open("main");
    gate.open("agent");
    await waitForQuiet();
    const distinct = (list) => [...new Set(list)];
    assert.deepEqual(distinct(only(booked(chat.id), "main", p)), [p]);
    assert.deepEqual(distinct(only(booked(lead.id), "sub", p)), [p]);
    const next = p === "codex" ? await chatAt(p) : chat;
    await write(next.id, say("x"));
    await write(lead.id, [p === "codex" ? agent(MODEL[p]) : ["tool", "cbase_agent_send", { agentId: agentOf(lead.id), message: "Again." }], ["say", "sent"]]);
    await waitForQuiet();
    assert.deepEqual(distinct([...only(booked(chat.id), "main", p), ...only(booked(next.id), "main", p)]), [p, work]);
    assert.deepEqual(distinct(only(booked(lead.id), "sub", p)), [p, work], JSON.stringify(calls().map((c) => c.text)));
    assert.deepEqual(distinct(only(booked(lead.id), "main", leadAt)), [leadAt], "the chat itself: its own provider's");
  }));
}

for (const [name, first] of [["the first turn of a chat", true], ["the first after a change", false]]) {
  test(`(2) the server dies in ${name}: booked afterwards to the account it ran with`, () => withAccounts(async ({ chatAt, write, gate, waitForQuiet, waitForTruthy, further, choose }) => {
    const work = further("codex");
    const chat = await chatAt("codex"), lead = await chatAt("openrouter");
    if (!first) {
      await write(chat.id, say("x"));
      await write(lead.id, [agent(MODEL.codex), ["say", "started"]]);
      await waitForQuiet();
    }
    await choose("codex", work);
    await write(chat.id, [["gate", "main"], ["say", "x"]]);
    await write(lead.id, [first ? agent(MODEL.codex, "Look. {GATE:agent}") : ["tool", "cbase_agent_send", { agentId: agentOf(lead.id), message: `Again. ${plan([["gate", "agent"], ["say", "x"]])}` }], ["say", "x"]]);
    await gate.reached("main");
    await gate.reached("agent");
    await waitForTruthy(() => store.listActiveRuns().find((r) => r.chatId === chat.id)?.session, "its session is known");
    await waitForTruthy(() => db.prepare("SELECT session FROM subagents WHERE chat_id = ? AND state = 'running'").get(lead.id)?.session, "the agent's too");
    // Chosen again since, and the process gone: the next start reads what the last one left.
    await choose("codex", "codex");
    const seen = Date.now();
    running.delete(chat.id);
    const made = lateBookingRestartGrace({ consumption: () => ({ input: 5, output: 3, cached: 0, cacheRead: 0, cacheWrite: 0, untilMs: seen }) });
    running.add(chat.id);
    assert.ok(made.turns === 1 && made.agents === 1, JSON.stringify(made));
    assert.deepEqual(only(booked(chat.id, "AND input = 5"), "main", "codex"), [work]);
    assert.deepEqual(only(booked(lead.id, "AND input = 5"), "sub", "codex"), [work]);
    gate.open("main");
    gate.open("agent");
    await waitForQuiet();
  }));
}

test("(3) an agent that waited at a limit: what it had used before stays with the old account", async () => {
  const late = [], done = [], parks = [];
  let account = "codex", next = null;
  const parked = new Promise((r) => { next = r; });
  const finished = new Promise((r) => { done.push = (x) => { Array.prototype.push.call(done, x); r(); }; });
  let turn = 0;
  const rt = createAgentRuntime({
    chatId: "c-account", cwd: process.cwd(), parentProvider: "codex",
    resolveRef: () => ({ connector: {}, providerId: "codex", model: "gpt-6-sol" }),
    buildSpec: () => ({ account }),
    runChat: async ({ onEvent }) => {
      turn += 1;
      onEvent({ type: "assistant", message: { id: `m${turn}`, usage: { input_tokens: 10 * turn, output_tokens: turn }, content: [{ type: "text", text: "x" }] } });
      return turn === 1 ? { code: 1, stderr: "usage limit", sessionId: "s1" } : { code: 0, resultText: "done", sessionId: "s1" };
    },
    atLimit: async (_a, _text, o) => { assert.equal(o.account, "codex"); return { dueAt: Date.now() + 3_600_000 }; },
    wakeup: (_ms, fn, _limit, owner) => { parks.push({ fn, owner }); next(); return () => {}; },
    atLateConsumption: (_a, o) => late.push([o.account, o.increase.input]),
    onFinish: (_a, o) => done.push([o.account, o.increase?.input]),
  });
  await rt.start({ prompt: "Do something", run_in_background: true });
  await parked;
  assert.deepEqual(parks[0].owner, { chatId: "c-account", provider: "codex", identifier: null }, "it runs in the backend");
  account = "codex-0000000c";
  parks[0].fn({ account: true });
  await finished;
  assert.deepEqual([late, [...done]], [[["codex", 10]], [["codex-0000000c", 20]]]);
  rt.close();
});

test("(4) one account: nothing in any row says so", () => withAccounts(async ({ chatAt, write, gate, waitForQuiet, waitForTruthy }) => {
  const lead = await chatAt("codex");
  await write(lead.id, [agent(MODEL.codex, "Look. {GATE:agent}"), ["gate", "main"], ["say", "x"]]);
  await gate.reached("agent");
  await gate.reached("main");
  const image = await waitForTruthy(() => db.prepare("SELECT * FROM subagents WHERE chat_id = ?").get(lead.id), "the image");
  assert.ok(!JSON.stringify(image).includes("account"), JSON.stringify(image));
  assert.deepEqual(db.prepare("SELECT DISTINCT account FROM active_runs").all().map((r) => r.account).filter((a) => a && a !== "codex"), []);
  gate.open("agent");
  gate.open("main");
  await waitForQuiet();
  assert.deepEqual(booked(lead.id).map((r) => r[2]).filter((a) => a && a !== "codex"), []);
  assert.equal(db.prepare("SELECT count(*) AS n FROM session_accounts").get().n, 0);
}));

test("(5) a turn begun again stays with its account", async () => {
  const [B, C, D] = ["b", "c", "d"].map((x) => `codex-0000000${x}`), runs = [], done = [];
  let chosen = B, ended;
  const next = () => new Promise((r) => { ended = r; });
  const rt = createAgentRuntime({
    chatId: "c-again", cwd: process.cwd(), parentProvider: "codex",
    resolveRef: () => ({ connector: {}, providerId: "codex", model: "gpt-6-sol" }),
    buildSpec: ({ account }) => ({ account: account || chosen }),
    runChat: async ({ spec, onEvent }) => {
      runs.push(spec.account);
      const used = (input) => onEvent({ type: "assistant", message: { id: `m${runs.length}`, usage: { input_tokens: input, output_tokens: 1 }, content: [{ type: "text", text: "x" }] } });
      if (runs.length === 1) { used(10); return { code: 0, resultText: "first", sessionId: "s1" }; }
      if (runs.length === 2) { chosen = D; return { code: 1, sessionMissing: true, stderr: "no such session" }; }
      used(700);
      return { code: 0, resultText: "done", sessionId: "s2" };
    },
    onFinish: (_a, o) => { done.push([o.account, o.increase?.input]); ended(); },
  });
  let end = next();
  await rt.start({ prompt: "Do", run_in_background: true });
  await end;
  const again = async () => { end = next(); await rt.send({ agentId: rt.list()[0].agentId, message: "Again" }); await end; };
  chosen = C;
  await again();
  assert.deepEqual([runs, done], [[B, C, C], [[B, 10], [C, 700]]]);
  await again();
  assert.equal(runs.at(-1), D, "the next turn takes the choice");
  rt.close();
});

test("(5) the same on the server, with the choice made while the session is being refused", () => withAccounts(async ({ chatAt, write, gate, waitForQuiet, further, choose, agentRefused, starts }) => {
  const [work, other] = [further("codex"), further("codex", "Other")];
  const lead = await chatAt("claude");
  await write(lead.id, [agent(MODEL.codex, "Look."), ["say", "started"]]);
  await waitForQuiet();
  await choose("codex", work);
  starts.length = 0;
  agentRefused("codex", "Again.", "unexpected status 400 Bad Request: invalid_request_error: encrypted content could not be verified");
  starts.push = (s) => { // the refused attempt begins: now somebody chooses once more
    if (s.provider === "codex" && !s.once) store.setWorkspaceAccount(lead.workspaceId, "codex", other);
    return Array.prototype.push.call(starts, s);
  };
  await write(lead.id, [["tool", "cbase_agent_send", { agentId: agentOf(lead.id), message: "Again." }], ["say", "sent"]]);
  await waitForQuiet();
  assert.deepEqual(starts.filter((s) => s.provider === "codex" && !s.once).map((s) => s.account), [work, work]);
}));
