// Another account chosen for a workspace: what waits at the limit of the old one goes on at once, what runs stays where it began. Real server,
// real route, the three fakes behind a registry that knows accounts (accounts-harness.mjs).
//   (1) one choice lets go on all that waits for this provider in this workspace: a turn, a verdict of Claude in a Codex chat, a compaction, a
//       subagent, a workflow agent, an outer-loop run. Nothing in another workspace, at another provider, or waiting for its container
//   (2) the wait names the other accounts, and the same choice again touches nothing
//   (3) the limit of the old account met AFTER the choice, or with the choice falling into the reading of the windows, makes nobody wait: turn,
//       verdict, agent. One line, attempts from the beginning
//   (4) a timer that is just asking the old account loses nothing
//   (5) a running turn ends on its account; the message written meanwhile starts a new process, at every provider
//   (6) an agent whose reset is unknown is woken by the choice, by a measurement neither before nor after
//   (7) the route: fields, codes, the event, the field in the answers of a workspace
//
// Counter-tests, each seen red:
//   account-switch.js: rows with `(row.kind || "run") !== "run"` left out; providerForChat(chat) instead of the row's provider  => (1)
//   account-switch.js: without the look at isLockReason; without the provider; `ours` always true                              => (1)
//   agents.js: no owner at the park of an agent / parking.js, gate-wakeup.js: none for workflow agents / outerloop/run.js: none   => (1)
//   accounts-routes.js: without the look at the choice that already stands / at the sign-in                                    => (2), (7) / (7)
//   auto-continue.js maybeAutoContinue: `moved` always false                                         => (3)
//   agents.js agentLimitChoice: `moved` always false                                                  => (3)
//   account-switch.js: nothing at "in-flight"                                                                                  => (4), it never comes to rest
//   turn-settings.js: the account not among the settings                                                                       => (5)
//   agents.js: the owner put into `limit`                                                                                      => (6)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { setCodexLimitsReader } from "../electron/server/providers/connectors/codex-limits.js";
import { fireAutoContinue } from "../electron/server/runs/auto-continue.js";
import { autoContinueFiring } from "../electron/server/runs/limit-gate.js";
import { wakeParkedIfFree } from "../electron/server/runs/park-early.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { CLAUDE_LIMIT, CODEX_LIMIT, HOUR, agent, everythingWaits, parkedAgent, withAccounts } from "./accounts-harness.mjs";
import { MODEL } from "./chat-tree-harness.mjs";

const say = (word) => [["say", word]];
const answered = (chatId, word) => store.listMessages(chatId).some((m) => m.role === "assistant" && m.text.includes(word));
function promise() { let open; const p = new Promise((r) => { open = r; }); return Object.assign(p, { open }); }
const row = (chatId) => { const r = store.getPendingResume(chatId); return r && [r.kind, r.reason, r.provider, r.dueAt, r.updatedAt]; };

test("(1) one choice wakes every kind of waiting work of its workspace and provider, and nothing else", () => withAccounts(async (ctx) => {
  const { chatAt, write, waitForTruthy, further, choose, claudeUsage, limited, starts, workspace } = ctx;
  const work = further("claude");
  claudeUsage(work, { percent: 3 });
  const elsewhere = await workspace("elsewhere");
  limited.set("claude", CLAUDE_LIMIT);
  const neighbourAgent = await chatAt("codex", { title: "Neighbour's agent", workspaceId: elsewhere.id });
  await write(neighbourAgent.id, [agent(MODEL.claude), ["say", "started"]]);
  await waitForTruthy(() => parkedAgent(neighbourAgent.id), "the neighbour's agent parked");
  limited.clear();
  // An agent of the same workspace that waits at another provider.
  limited.set("codex", CODEX_LIMIT);
  const codexAgent = await chatAt("openrouter", { title: "Codex agent" });
  await write(codexAgent.id, [agent(MODEL.codex), ["say", "started"]]);
  await waitForTruthy(() => parkedAgent(codexAgent.id), "the Codex agent parked");
  limited.clear();
  const { turn, judged, long, withAgent, flow, loop, waits } = await everythingWaits(ctx);

  // What must not move: the same in another workspace, a chat at the limit of Codex, one that waits for its container.
  const neighbour = await chatAt("claude", { title: "Neighbour", workspaceId: elsewhere.id });
  await write(neighbour.id, say("x"));
  await waits(neighbour.id, "run");
  limited.set("codex", CODEX_LIMIT);
  const codex = await chatAt("codex", { title: "Codex" });
  await write(codex.id, say("x"));
  await waitForTruthy(() => store.getPendingResume(codex.id), "Codex waits");
  const container = await chatAt("claude", { title: "Container" });
  store.setPendingResume(container.id, { dueAt: Date.now() + HOUR, reason: "project", provider: "claude", prompt: "x" });
  limited.delete("codex");
  const still = [neighbour, codex, container].map((c) => row(c.id));

  starts.length = 0;
  const r = await choose("claude", work);
  assert.deepEqual([r.status, r.body.continued], [200, 6], JSON.stringify(r.body));
  await waitForTruthy(() => answered(turn.id, "TURN-DONE"), "the turn");
  await waitForTruthy(() => store.listMessages(judged.id).some((m) => m.role === "goal"), "the verdict");
  await waitForTruthy(() => store.getChat(long.id).contextSummary, "the compaction");
  await waitForTruthy(() => !parkedAgent(withAgent.id) && store.readDynRun(flow).status === "finished", "agent and workflow");
  await waitForTruthy(() => ["finished", "error"].includes(store.outerLoopRun(loop.runId).state), "the outer loop");
  assert.equal(store.outerLoopRun(loop.runId).state, "finished");
  const claude = starts.filter((s) => s.provider === "claude");
  assert.deepEqual([...new Set(claude.map((s) => s.account))], [work], "all of it with the account chosen now");
  assert.ok(claude.filter((s) => !s.once).length >= 4 && claude.filter((s) => s.once).length >= 2, JSON.stringify(claude));
  assert.deepEqual([neighbour, codex, container].map((c) => row(c.id)), still, "these wait as before");
  assert.ok(parkedAgent(neighbourAgent.id) && parkedAgent(codexAgent.id), "and so do these agents");
  assert.equal((await choose("claude", work, elsewhere.id)).body.continued, 2, "until its own workspace chooses");
  assert.equal((await choose("codex", further("codex"))).body.continued, 2, "or another account of Codex is chosen");
}));

for (const [p, words] of [["codex", CODEX_LIMIT], ["claude", CLAUDE_LIMIT]]) {
  test(`(2) ${p}: the wait names who else could be chosen; the choice continues the chat, the same choice again touches nothing`, () => withAccounts(async ({ call, chatAt, write, waitForTruthy, waitForQuiet, further, choose, limited, starts, limitRows }) => {
    const work = further(p, "Work");
    limited.set(p, words);
    limited.set(work, words);
    const chat = await chatAt(p);
    await write(chat.id, say("DONE"));
    await waitForTruthy(() => store.getPendingResume(chat.id), "waits");
    // The row stands a moment before its turn has ended; until then nobody is shown a wait.
    const view = () => waitForTruthy(async () => (await call("GET", `/api/chats/${chat.id}/auto-continue`)).body.wait, "the wait is shown");
    assert.deepEqual((await view()).others, [{ id: work, label: "Work" }]);

    // The other one is at its limit too: the chat waits for that one now.
    assert.equal((await choose(p, work)).body.continued, 1);
    await waitForTruthy(() => starts.at(-1).account === work && store.getPendingResume(chat.id)?.dueAt > Date.now() + HOUR / 2, "waits for the second");
    assert.deepEqual((await view()).others.map((o) => o.id), [p]);
    const before = [row(chat.id), starts.length, limitRows(chat.id).length];
    assert.deepEqual((await choose(p, work)).body.continued, 0);
    assert.deepEqual([row(chat.id), starts.length, limitRows(chat.id).length], before);

    limited.delete(p);
    assert.equal((await choose(p, p)).body.continued, 1);
    await waitForTruthy(() => answered(chat.id, "DONE"), "goes on");
    await waitForQuiet();
    assert.equal(store.getPendingResume(chat.id), null);
    assert.deepEqual(limitRows(chat.id).filter((l) => l.kind === "retry").map((l) => l.attempts), [1, 1], "each limit counts its own attempts");
    assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), [p, work, p]);
  }));
}

// Where the choice falls: into the call itself, or into the reading of the windows after it (only Codex has a reader to hold here).
for (const during of ["the call", "the reading of the windows"]) {
  test(`(3) the choice falls into ${during}: turn, verdict and agent go on at once with the new account`, () => withAccounts(async ({ appAgent, call, chatAt, write, waitForTruthy, waitForQuiet, further, choose, limited, held, starts, limitRows, workspace }) => {
    const work = further("codex");
    await appAgent("goal", MODEL.codex);
    const hold = async (label, begin, workspaceId, chatId) => {
      const wait = promise();
      let reading = false;
      starts.length = 0;
      if (during === "the call") held.set("codex", wait);
      else setCodexLimitsReader(async () => { reading = true; await wait; throw new Error("nothing to read"); });
      limited.set("codex", CODEX_LIMIT);
      await begin();
      await waitForTruthy(() => (during === "the call" ? starts.some((s) => s.account === "codex") : reading), `${label}: ${during}`);
      assert.equal((await choose("codex", work, workspaceId)).body.continued, 0, "nothing waits yet");
      wait.open();
      const waitsLong = () => [store.getPendingResume(chatId)?.dueAt, parkedAgent(chatId)?.parkedUntil].some((t) => t > Date.now() + HOUR / 4);
      assert.equal(await waitForTruthy(() => (starts.some((s) => s.account === work) ? "goes on" : waitsLong() ? "waits" : null), label), "goes on", label);
      await waitForQuiet();
      assert.deepEqual([store.getPendingResume(chatId), limitRows(chatId).filter((l) => l.kind === "park" || /⏸|wait/.test(l.kind || ""))], [null, []], `${label}: it waited for nothing`);
      limited.clear(); held.clear(); setCodexLimitsReader(async () => { throw new Error("no limits to read here"); });
      return starts.map((s) => s.account);
    };
    const own = async (name) => (await workspace(name.replace(/\W/g, "") + (during === "the call" ? "1" : "2"))).id;
    const one = await own("turn");
    const chat = await chatAt("codex", { workspaceId: one });
    assert.deepEqual(await hold("turn", () => write(chat.id, say("TURN-DONE")), one, chat.id), ["codex", work]);
    assert.ok(answered(chat.id, "TURN-DONE"));
    assert.deepEqual(limitRows(chat.id).map((l) => [l.kind, l.attempts]), [["retry", 1]], "one line: it goes on, the first attempt");

    const two = await own("verdict");
    const judged = await chatAt("claude", { workspaceId: two });
    await call("PATCH", `/api/chats/${judged.id}`, { goal: "All done" });
    await hold("verdict", () => write(judged.id, say("WORKED")), two, judged.id);
    assert.equal(store.listMessages(judged.id).filter((m) => m.role === "goal").length, 1);

    const three = await own("agent");
    const lead = await chatAt("claude", { workspaceId: three });
    assert.deepEqual((await hold("agent", () => write(lead.id, [agent(MODEL.codex), ["say", "started"]]), three, lead.id)).filter((a) => a !== "claude"), ["codex", work]);
    assert.equal(parkedAgent(lead.id), undefined);
  }));
}

test("(4) a timer that is just asking the old account loses nothing", () => withAccounts(async ({ chatAt, write, waitForTruthy, further, choose, limited, starts }) => {
  const work = further("codex");
  limited.set("codex", CODEX_LIMIT);
  const chat = await chatAt("codex");
  await write(chat.id, say("DONE"));
  await waitForTruthy(() => store.getPendingResume(chat.id), "waits");
  const wait = promise();
  let reading = false;
  setCodexLimitsReader(async () => { reading = true; await wait; throw new Error("nothing to read"); });
  const timer = fireAutoContinue(chat.id);
  await waitForTruthy(() => reading, "the timer asks");
  assert.equal((await choose("codex", work)).body.continued, 1);
  assert.ok(autoContinueFiring.has(chat.id), "it is still asking");
  wait.open();
  assert.equal((await timer).reason, "gone");
  await waitForTruthy(() => answered(chat.id, "DONE"), "goes on");
  assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), ["codex", work]);
}));

for (const p of ["claude", "codex", "openrouter"]) {
  test(`(5) ${p}: a running turn ends on its account, what is written meanwhile starts anew on the other`, () => withAccounts(async ({ chatAt, write, gate, waitForQuiet, further, choose, starts, turns, waitForTruthy }) => {
    const work = further(p);
    const chat = await chatAt(p);
    // Claude: a command without an end keeps the process open after the turn.
    await write(chat.id, [...(p === "claude" ? [["background", "b1"]] : []), ["gate", "g"], ["say", "FIRST"]]);
    await gate.reached("g");
    assert.equal((await choose(p, work)).body.continued, 0);
    await write(chat.id, say("SECOND"));
    gate.open("g");
    await waitForTruthy(() => answered(chat.id, "FIRST") && answered(chat.id, "SECOND"), "both answered");
    if (p !== "claude") await waitForQuiet();
    if (p === "openrouter") {
      const booked = db.prepare("SELECT account FROM usage_events WHERE chat_id = ? ORDER BY id").all(chat.id).map((e) => e.account || p);
      assert.deepEqual([...new Set(booked)], [p, work]);
    } else {
      assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), [p, work]);
      const main = turns().filter((t) => !t.sub);
      assert.equal(new Set(main.map((t) => t.pid)).size, main.length, "a process of its own");
    }
  }));
}

test("(6) an agent whose reset nobody knows: woken by the choice, never by a measurement", () => withAccounts(async ({ chatAt, write, waitForTruthy, waitForQuiet, further, choose, limited, starts }) => {
  const work = further("codex");
  limited.set("codex", "You've hit your usage limit.");
  const free = { limitId: "codex", primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: Math.floor((Date.now() + HOUR) / 1000) } };
  const chat = await chatAt("claude");
  await write(chat.id, [agent(MODEL.codex), ["say", "started"]]);
  await waitForTruthy(() => parkedAgent(chat.id), "parked");
  setCodexLimitsReader(async () => ({ ordinaryUsageAllowed: true, rateLimits: free, rateLimitsByLimitId: { codex: free } }));
  assert.equal(await wakeParkedIfFree(), 0, "a measurement");
  assert.equal((await choose("codex", work)).body.continued, 1);
  await waitForQuiet();
  assert.deepEqual(starts.filter((s) => s.provider === "codex").map((s) => s.account), ["codex", work]);
  assert.equal(await wakeParkedIfFree(), 0);
}));

test("(7) the route: fields, codes, event, and the choice in the answers of a workspace", () => withAccounts(async ({ base, call, ws, chat, further, choose, waitForTruthy }) => {
  const work = further("claude"), key = further("openrouter");
  const put = (body, id = ws.id) => call("PUT", `/api/workspaces/${id}/accounts`, body);
  const first = { claude: "claude", codex: "codex", openrouter: "openrouter" };
  assert.deepEqual((await call("GET", `/api/workspaces/${ws.id}`)).body.accounts, first);
  for (const body of [{}, { provider: "claude" }, { account: work }, { provider: "gemini", account: work }, { provider: "claude", account: "" }]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body));
  }
  for (const account of ["claude-ffffffff", key, "codex"]) {
    const r = await put({ provider: "claude", account });
    assert.deepEqual([r.status, r.body.code], [400, "UNKNOWN_ACCOUNT"], account);
  }
  assert.equal((await put({ provider: "claude", account: work }, "nowhere")).status, 404);
  const out = store.addProviderAccount({ id: "openrouter-0000000a", name: "Old key", apiKey: "" }).id;
  const refused = await put({ provider: "openrouter", account: out });
  assert.deepEqual([refused.status, refused.body.code, refused.body.error.includes("Old key")], [409, "SIGNED_OUT", true]);
  assert.deepEqual((await call("GET", `/api/workspaces/${ws.id}`)).body.accounts, first, "nothing of it was stored");

  const events = [], stop = new AbortController();
  const stream = await fetch(`${base}/api/events`, { signal: stop.signal });
  const pump = (async () => { let buf = ""; try { for await (const c of stream.body) { buf += Buffer.from(c).toString(); for (const l of buf.split("\n")) if (l.startsWith("data: ") && l.endsWith("}")) events.push(l); buf = buf.slice(buf.lastIndexOf("\n") + 1); } } catch { /* closed */ } })();
  try {
    const now = { ...first, claude: work };
    assert.deepEqual((await choose("claude", work)).body, { accounts: now, continued: 0 });
    assert.deepEqual((await choose("claude", work)).body, { accounts: now, continued: 0 }, "the same again");
    await choose("openrouter", key);
    const mine = () => [...new Set(events)].map((l) => JSON.parse(l.slice(6))).filter((e) => e.type === "workspace_accounts");
    await waitForTruthy(() => mine().length >= 2, "events");
    assert.deepEqual(mine().map((e) => [e.workspaceId, e.accounts]), [[ws.id, now], [ws.id, { ...now, openrouter: key }]], "one per change");
    assert.deepEqual((await call("GET", "/api/workspaces")).body.find((w) => w.id === ws.id).accounts, { ...now, openrouter: key });
    assert.deepEqual((await call("PATCH", `/api/workspaces/${ws.id}`, { name: "Renamed" })).body.accounts, { ...now, openrouter: key });
    assert.ok(chat);
  } finally { stop.abort(); await pump; }
}));
