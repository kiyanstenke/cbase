// The provider refuses the words of a message, and the CLI keeps them in its session: every later request sends them again, and no turn of the chat would
// ever be answered. After the second refusal in a row the session is given up, and the turn begins once more in a new one with the conversation as text
// (runs/turn-session.js, "REFUSED FOR GOOD"). Real server; the fakes keep their sessions as the real CLIs were measured, and their provider takes no
// request that holds a refused word anywhere (chat-tree-harness.mjs). The words of the board and of reports: board-refused.test.js.
//
//   (1) the harmless message behind a refused one is answered, in the same turn; what was said before comes along once, the refused message does not, the
//       agent knows that one is missing and the person reads what happened; child chats and board are told again once; the next turn goes on as always
//   (2) once is not enough: the provider takes the words after all, and the session goes on; what was refused before that does not count any more
//   (3) a stop, an overload, a usage limit and a dead process neither count nor end the row; nor does a restart of the server
//   (4) the second message is refused as well, whatever is left out: the chat keeps its session, and the message after it is answered without both
//   (5) the repetition is stopped, dies, stands at a limit or meets an overload before an answer: the session stays, and the turn after it goes the same way
//   (6) Claude: the refused messages wait in one process — the third of them, and a session nobody has answered in yet; a command in the background is named
//   (7) a scheduled job and a step of a graph workflow go on; the parent of a child chat hears of the first refusal and of the result
//   (8) Claude: a fork of a session that holds a refused message
//   (9) Claude: a safety stop, which the CLI takes out of its session itself, gives nothing up, and does not come along as text later; but one that is meant for the
//       words of the history gives them up
//   (10) a request that was too long: Codex shortens it and goes on by itself, Claude does not; what the CLI never took does not count
//   (11) a hint that stood in both refused inputs may be the reason and goes, a newer one stays
//
// Counter-tests (sabotage ⇒ red):
//   turn-session.js refused: `stuck` never set / at the first refusal                              => (1) and on / (2)
//   turn-session.js refused: `dropped` ignored                                                     => (9)
//   turn-session.js refused: a second safety stop in a row does not count                          => (9)
//   turn-session.js answered: the markers left in the history                                      => (2)
//   turn-session.js standsIn: without `from`                                                       => (8)
//   refused-attempts.js: no `doubtful` / turn-session.js goesOnWithout: what it had closed as refused => (5)
//   turn-session.js again: the error of the CLI left as an answer / treeForgotten out              => (1) claude / (1)
//   turn-session.js withoutAnswer: an unanswered attempt like any turn                             => (5)
//   turn-session.js hintSkipped, goesOnWithout: the compaction of the old session told             => (10)
//   refused-attempts.js: never without the words that stood in both                                => (11), board-refused.test.js (1)
//   do-run.js: refusedNow not called at the result / waitPhaseYield: `stuck` not asked             => (6)
//   do-run.js: the turn the process began with repeated instead of the running one                 => (6), it never comes to rest
//   do-run.js: a stop in an attempt, or its waiting row, like that of an input that is nowhere     => (5)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { REFUSED_NOTE } from "../electron/server/providers/transcript.js";
import { REFUSED_INPUT, depositHint } from "../electron/server/runs/hints.js";
import { runWaiting } from "../electron/server/runs/state.js";
import { sessionGivenUpText } from "../electron/server/runs/turn-session.js";
import { cadenceOff, nextOccurrence } from "../electron/server/scheduled/cadence.js";
import { startRun as startOccurrence } from "../electron/server/scheduled/run.js";
import { MODEL, plan, withProviders } from "./chat-tree-harness.mjs";

const BAD = "NOT-THIS-WORD", FENCE = "<cbase-history>", LIMIT = "You've hit your session limit. Try again in 2 hours.";
const REFUSE = ["refuse", BAD];
const say = (word) => [["say", word]];
const count = (text, part) => text.split(part).length - 1;
const rows = (id, role) => store.listMessages(id).filter((r) => r.role === role).map((r) => r.text);
const givenUp = (id) => rows(id, "hint").filter((t) => t === sessionGivenUpText()).length;
const sessionOf = (id) => store.getChat(id).claudeSessionId;
/** What the request of a turn holds: Claude's session, Codex's thread. */
const request = (t) => (t.p === "claude" ? t.session.join("\n") : t.sees);

const scene = (fn, opts) => withProviders(async (ctx) => {
  const send = async (id, words, steps) => {
    const n = ctx.turns().length;
    await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
    await ctx.waitForQuiet();
    return ctx.turns().slice(n);
  };
  /** A chat with an answered turn, whose session holds a refused message. */
  const poisoned = async (p, tag = "") => {
    const chat = await ctx.chatAt(p);
    await send(chat.id, `OPENING${tag}`, say(`FIRST-ANSWER${tag}`));
    const session = sessionOf(chat.id);
    const [t, ...more] = await send(chat.id, `${BAD} LOST-MESSAGE${tag}`, [REFUSE]);
    assert.deepEqual([t.resume, more.length, sessionOf(chat.id), givenUp(chat.id)], [session, 0, session, 0], "refused once: nothing changes");
    return { id: chat.id, session };
  };
  await fn({ ...ctx, send, poisoned });
}, opts);

for (const p of ["claude", "codex"]) {
  test(`(1) ${p}: the message behind a refused one is answered, in a new session`, () => scene(async ({ chatAt, kid, call, send }) => {
    const chat = await chatAt(p);
    assert.equal((await call("POST", `/api/chats/${chat.id}/board`, { title: "Rule", text: "BOARD-RULE", pinned: true })).status, 201);
    const child = await kid(chat.id, "Kid", [["report", "done", "KID-RESULT"], ["say", "k"]], { model: MODEL[p] });
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    const session = sessionOf(chat.id);
    await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    const made = await send(chat.id, "HARMLESS", say("SECOND-ANSWER"));
    assert.deepEqual(made.map((t) => [t.resume, request(t).includes(BAD)]), [[session, true], [null, false]], "sent with the refused words, then without");
    const { text } = made[1];
    const [history, now] = [text.slice(text.indexOf(FENCE), text.lastIndexOf("</cbase-history>")), text.slice(text.lastIndexOf("</cbase-history>"))];
    assert.deepEqual(["OPENING", "FIRST-ANSWER", "LOST-MESSAGE", "API Error", "HARMLESS", REFUSED_NOTE].map((w) => count(history, w)), [1, 1, 0, 0, 0, 1], history);
    assert.deepEqual([count(text, FENCE), count(now, "HARMLESS"), count(now, REFUSED_INPUT)], [1, 1, 0], now);
    assert.deepEqual([count(now, "<cbase-tree>"), count(now, `(chat:${child.id}) — done: KID-RESULT`), count(now, "<cbase-board>"), count(now, "\nBOARD-RULE\n")], [1, 1, 1, 1], now);
    assert.deepEqual([givenUp(chat.id), rows(chat.id, "assistant").filter((t) => t === "SECOND-ANSWER").length, rows(chat.id, "user").filter((t) => t.includes("HARMLESS")).length], [1, 1, 1]);
    assert.ok(!(await call("GET", `/api/chats/${chat.id}/log`)).body.some((r) => r.role === "input"), "the markers are nothing for the person");

    const fresh = sessionOf(chat.id);
    assert.ok(fresh && fresh !== session);
    const [next, ...none] = await send(chat.id, "LATER", say("THIRD-ANSWER"));
    assert.deepEqual([next.resume, none.length, ...[FENCE, "<cbase-tree>", "<cbase-board>", REFUSED_NOTE].map((w) => count(next.text, w))], [fresh, 0, 0, 0, 0, 0], "once");
    assert.deepEqual([store.getChat(chat.id).forkPending, givenUp(chat.id)], [false, 1]);
  }));

  test(`(2) ${p}: a refusal that passes gives nothing up`, () => scene(async ({ send, poisoned, providerRelents }) => {
    const { id, session } = await poisoned(p);
    providerRelents();
    const [t, ...more] = await send(id, "HARMLESS", say("ANSWER"));
    assert.deepEqual([t.resume, request(t).includes("LOST-MESSAGE"), more.length], [session, true, 0]);
    assert.equal((await send(id, "OTHER-WORD", [["refuse", "OTHER-WORD"]])).length, 1, "the first again");
    providerRelents();
    await send(id, "ON", say("ON"));
    assert.deepEqual([sessionOf(id), givenUp(id)], [session, 0]);
    // The model has read all of it: it belongs to the conversation, also as text.
    store.updateChat(id, { claudeSessionId: null, forkPending: 1 });
    const [text] = await send(id, "AS-TEXT", say("x"));
    assert.deepEqual(["LOST-MESSAGE", "OTHER-WORD"].map((w) => count(text.text, w)), [1, 1], text.text.slice(-1500));
  }));

  test(`(3) ${p}: what is no refusal neither counts nor ends the row`, () => scene(async ({ send, poisoned, call, gate, turns, waitForQuiet, waitForIdle, waitForTruthy, root }) => {
    const { id, session } = await poisoned(p);
    const word = (steps) => [...steps, REFUSE];
    // The provider does not get as far as looking at the words.
    fs.renameSync(path.join(root, "refused-words.jsonl"), path.join(root, "aside.jsonl"));
    for (const steps of [[["fail", "API Error: 529 Overloaded"]], [["die"]], [["fail", "API Error: 529 Overloaded"]]]) await send(id, "BETWEEN", steps);
    await call("POST", `/api/chats/${id}/message`, { text: plan([["gate", "g"]]) });
    await gate.reached("g");
    await call("POST", `/api/chats/${id}/stop`, {});
    await waitForQuiet();
    await call("POST", `/api/chats/${id}/message`, { text: plan([["fail", LIMIT]]) });
    await waitForIdle();
    await waitForTruthy(() => store.getPendingResume(id), "parked");
    await call("DELETE", `/api/chats/${id}/auto-continue`);
    await waitForQuiet();
    assert.deepEqual([sessionOf(id), givenUp(id), turns().filter((t) => t.resume !== session).length], [session, 0, 1], "all in the same session");
    fs.renameSync(path.join(root, "aside.jsonl"), path.join(root, "refused-words.jsonl"));
    const made = await send(id, "HARMLESS", word([]).concat(say("ANSWER")));
    assert.deepEqual([made.map((t) => t.resume), givenUp(id), rows(id, "assistant").at(-1)], [[session, null], 1, "ANSWER"]);
    assert.equal(count(made[1].text, "BETWEEN"), 3, "what failed for another reason stands in the text");
  }));

  test(`(3) ${p}: the first refusal is remembered over a crash of the server`, () => scene(async ({ chatAt, send, crash }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    await crash();
    const made = await send(chat.id, "HARMLESS", say("ANSWER"));
    assert.deepEqual(made.map((t) => [Boolean(t.resume), request(t).includes("LOST-MESSAGE"), request(t).includes("OPENING")]), [[true, true, true], [false, false, true]]);
  }, { childProcess: true }));

  test(`(4) ${p}: the second one is bad as well — the chat keeps its session, and the message after it is answered without both`, () => scene(async ({ send, poisoned }) => {
    const { id, session } = await poisoned(p);
    const made = await send(id, `${BAD} ALSO-LOST`, [REFUSE]);
    assert.deepEqual(made.map((t) => [t.resume, count(request(t), "ALSO-LOST"), count(request(t), "OPENING")]), [[session, 1, 1], [null, 1, 1], [null, 1, 0]], "with the conversation as text, then without");
    assert.deepEqual([sessionOf(id), givenUp(id), rows(id, "hint").length], [session, 0, 3], "nothing is given up for a message that is the reason itself; a row for each failure, and the advice");
    const [first, t, ...more] = await send(id, "HARMLESS", say("ANSWER"));
    assert.deepEqual([first.resume, t.resume, more.length, ...["OPENING", "LOST-MESSAGE", "ALSO-LOST", REFUSED_NOTE].map((w) => count(request(t), w))], [session, null, 0, 1, 0, 0, 2], t.text.slice(-1500));
    assert.deepEqual([rows(id, "assistant").at(-1), sessionOf(id) !== session, givenUp(id)], ["ANSWER", true, 1]);
  }));

  test(`(5) ${p}: the repetition ends before an answer`, () => scene(async ({ send, poisoned, call, gate, turns, waitForQuiet, waitForIdle, waitForTruthy }) => {
    for (const how of ["stop", "die", "limit", "overload"]) {
      const { id, session } = await poisoned(p, `-${how}`);
      const steps = { stop: [["gate", how]], die: [["die"]], limit: [["fail", LIMIT]], overload: [["fail", "API Error: 529 Overloaded"]] }[how];
      const before = turns().length;
      await call("POST", `/api/chats/${id}/message`, { text: `HARMLESS ${plan(steps)}` });
      await waitForTruthy(() => turns().length === before + 2, "the repetition");
      if (how === "stop") { await gate.reached(how); await call("POST", `/api/chats/${id}/stop`, {}); }
      if (how === "limit") { await waitForIdle(); await waitForTruthy(() => store.getPendingResume(id), "parked"); await call("DELETE", `/api/chats/${id}/auto-continue`); }
      await waitForQuiet();
      assert.deepEqual([sessionOf(id), givenUp(id)], [session, 0], "nobody has answered in the new one");
      const [first, t, ...more] = await send(id, "AFTER", say("ANSWER"));
      const all = request(t);
      assert.deepEqual([first.resume, more.length, all.includes(`OPENING-${how}`), all.includes("LOST-MESSAGE"), all.includes("HARMLESS"), count(all, REFUSED_NOTE), [first, t].some((x) => x.text.includes('source="turn-lost"'))], [session, 0, true, false, true, 1, false], `${how}: ${all.slice(-1500)}`);
      assert.equal(givenUp(id), 1);
      store.updateChat(id, { claudeSessionId: null, forkPending: 1 });
      const [text] = await send(id, "AS-TEXT", say("x"));
      assert.deepEqual([count(text.text, "HARMLESS"), count(text.text, REFUSED_NOTE)], [1, 1], "the model has read it now, so it belongs to the conversation");
    }
  }));

  test(`(7) ${p}: a scheduled job`, () => scene(async ({ chatAt, ws, send, turns, waitForQuiet, waitForTruthy }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "UTC" });
    const raw = { id: crypto.randomUUID(), workspaceId: ws.id, instructions: plan(say("OCCURRENCE")), cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "UTC", createdAt: Date.now() };
    store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
    store.updateChat(chat.id, { jobId: raw.id });
    const before = turns().length;
    startOccurrence(store.getScheduledJob(raw.id), "hand");
    await waitForTruthy(() => turns().length === before + 2, "the occurrence and its repetition");
    await waitForQuiet();
    assert.deepEqual([store.listScheduledRuns(raw.id, { limit: 5 }).map((x) => x.status), rows(chat.id, "assistant").at(-1)], [["ok"], "OCCURRENCE"]);
  }));

  test(`(7) ${p}: a step of a graph workflow`, () => scene(async ({ call, ws, turns, poisoned, waitForQuiet, waitForTruthy }) => {
    const { id } = await poisoned(p);
    const nodes = [{ id: "s", type: "start", title: "Start" }, { id: "n", type: "command", title: "C", command: `STEP-ONE ${plan(say("S1"))}` }, { id: "m", type: "command", title: "D", command: `STEP-TWO ${plan(say("S2"))}` }, { id: "e", type: "end", title: "End" }];
    const flow = (await call("POST", `/api/workspaces/${ws.id}/workflows`, { name: "Flow" })).body;
    await call("PUT", `/api/workspaces/${ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, graph: { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) } });
    await call("POST", `/api/chats/${id}/workflow`, { workflowId: flow.id, input: "" });
    await waitForTruthy(() => ["done", "failed"].includes(store.getWorkflowRun(id)?.status), "the workflow");
    await waitForQuiet();
    assert.equal(store.getWorkflowRun(id).status, "done");
    assert.deepEqual(["STEP-ONE", "STEP-TWO"].map((w) => turns().filter((t) => t.text.includes(w)).length), [2, 1]);
    const again = turns().filter((t) => t.text.includes("STEP-ONE"))[1].text;
    assert.deepEqual(["OPENING", "LOST-MESSAGE", "STEP-ONE"].map((w) => count(again, w)), [1, 0, 1], again.slice(-1500));
  }));

  test(`(7) ${p}: the parent of a child chat`, () => scene(async ({ chatAt, kid, send, reports, waitForQuiet }) => {
    const lead = await chatAt(p);
    const a = await kid(lead.id, "Anna", say("ready"), { model: MODEL[p] });
    await waitForQuiet();
    const before = (await reports(lead.id)).length;
    await send(a.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    await send(a.id, "HARMLESS", [["report", "done", "RESULT-A"], ["say", "x"]]);
    assert.deepEqual((await reports(lead.id)).slice(before).map((r) => r.state), ["error", "done"], "the repeated turn reports once, and no second failure");
  }));

  test(`(11) ${p}: the hints of refused inputs`, () => scene(async ({ chatAt, send }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    depositHint(chat.id, `OLD-HINT ${BAD}`, { source: "monitor" });
    await send(chat.id, "HARMLESS-ONE", [REFUSE]);
    depositHint(chat.id, "NEW-HINT", { source: "monitor" });
    const made = await send(chat.id, "HARMLESS-TWO", say("ANSWER"));
    assert.deepEqual(made.map((t) => [count(t.text, "OLD-HINT"), count(t.text, "NEW-HINT")]), [[1, 1], [1, 1], [0, 1]], "all of it once more in the new session, then without what stood in both");
    assert.deepEqual([rows(chat.id, "assistant").at(-1), store.openHints(chat.id)], ["ANSWER", []]);
  }));
}

test("(6) claude: refused messages that wait in one process", () => scene(async ({ chatAt, call, gate, turns, waitForQuiet, waitForTruthy, send }) => {
  for (const known of [true, false]) {
    const chat = await chatAt("claude");
    const write = (words, steps) => call("POST", `/api/chats/${chat.id}/message`, { text: `${words} ${plan(steps)}` });
    const from = turns().length + (known ? 1 : 0), g = `g-${known}`;
    if (known) {
      await write("OPENING", [["background", "bg"], ["gate", "opening"], ...say("FIRST-ANSWER")]);
      await gate.reached("opening");
    }
    await write(`BAD-${known} ONE`, [["gate", g], ["refuse", `BAD-${known}`]]);
    if (known) gate.open("opening");
    await gate.reached(g);
    await write("TWO", say("ANSWER-TWO"));
    gate.open(g);
    await waitForTruthy(() => turns().length >= from + 3 || runWaiting.has(chat.id), "the repetition");
    assert.ok(!runWaiting.has(chat.id), "the process does not stay for its command in the background");
    await waitForQuiet();
    const made = turns().slice(from);
    assert.deepEqual(made.map((t) => [t.pid === made[0].pid, request(t).includes("ONE"), request(t).includes("TWO")]), [[true, true, false], [true, true, true], [false, false, true]]);
    assert.deepEqual([givenUp(chat.id), rows(chat.id, "assistant").at(-1), count(made[2].text, "OPENING")], [1, "ANSWER-TWO", known ? 1 : 0]);
    assert.deepEqual([rows(chat.id, "hint").filter((t) => t.includes("npm run dev")).length, count(made[2].text, 'source="session-refused"')], known ? [1, 1] : [0, 0], "what went with the process");
    assert.equal((await send(chat.id, "THREE", say("ANSWER-THREE"))).length, 1);
  }
}));

test("(8) claude: a fork of a session that holds a refused message", () => scene(async ({ call, poisoned, send }) => {
  const { id, session } = await poisoned("claude");
  const fork = (await call("POST", `/api/chats/${id}/fork`, {})).body;
  const made = await send(fork.id, "IN-THE-FORK", say("ANSWER"));
  assert.deepEqual(made.map((t) => [t.resume, t.fork, request(t).includes("LOST-MESSAGE"), request(t).includes("OPENING")]), [[session, true, true, true], [null, false, false, true]]);
  assert.deepEqual([givenUp(fork.id), sessionOf(id)], [1, session], "the original is left alone");
}));

test("(9) claude: a safety stop, which the CLI takes out of its session", () => scene(async ({ chatAt, send }) => {
  const chat = await chatAt("claude");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  const session = sessionOf(chat.id);
  // One is no reason to try anything; behind it the history may be the reason, but nothing is given up for a message that is refused without it as well.
  for (let i = 0; i < 3; i++) assert.equal((await send(chat.id, `${BAD} LOST-${i}`, [["safety", BAD]])).length, i ? 3 : 1);
  const [t] = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([t.resume, request(t).includes(BAD), sessionOf(chat.id), givenUp(chat.id)], [session, false, session, 0]);
  store.updateChat(chat.id, { claudeSessionId: null, forkPending: 1 });
  const [text] = await send(chat.id, "AS-TEXT", say("ANSWER"));
  assert.deepEqual([text.text.includes("OPENING"), text.text.includes("LOST-"), rows(chat.id, "assistant").at(-1)], [true, false, "ANSWER"]);
}));

test("(9) claude: a safety stop for the words of the history", () => scene(async ({ chatAt, send, root }) => {
  const chat = await chatAt("claude");
  await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
  fs.appendFileSync(path.join(root, "refused-words.jsonl"), `${JSON.stringify(["safety", "OLD-WORD"])}\n`);
  await send(chat.id, "HARMLESS-ONE", say("x"));
  await send(chat.id, "HARMLESS-TWO", say("ANSWER-TWO"));
  const [t, ...more] = await send(chat.id, "HARMLESS-THREE", say("ANSWER-THREE"));
  assert.deepEqual([rows(chat.id, "assistant").includes("ANSWER-TWO"), rows(chat.id, "assistant").at(-1), more.length, request(t).includes("OLD-WORD")], [true, "ANSWER-THREE", 0, false]);
}));

test("(10) a request that was too long", () => scene(async ({ chatAt, send }) => {
  const LONG = `LONG-MESSAGE ${"x".repeat(150_000)}`, limit = ["toolong", 100_000];
  for (const p of ["claude", "codex"]) {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    const session = sessionOf(chat.id);
    assert.equal((await send(chat.id, LONG, [limit])).length, 1);
    const made = await send(chat.id, "HARMLESS", [limit, ...say("ANSWER")]);
    assert.deepEqual([made.map((t) => t.resume), givenUp(chat.id), rows(chat.id, "assistant").at(-1)], p === "codex" ? [[session], 0, "ANSWER"] : [[session, null], 1, "ANSWER"]);
    assert.equal(made.at(-1).text.includes('source="compaction"'), false, "of a session that is gone");
    if (p === "claude") assert.equal((await send(chat.id, "NEXT", say("x")))[0].text.includes('source="compaction"'), false);
  }
  // Codex turns an input over its limit away before it is in the thread.
  const chat = await chatAt("codex");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  const session = sessionOf(chat.id);
  for (let i = 0; i < 2; i++) assert.equal((await send(chat.id, "y".repeat(1_050_000), say("x"))).length, 0);
  const [t] = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([t.resume, givenUp(chat.id), count(t.text, REFUSED_INPUT)], [session, 0, 1]);
}));
