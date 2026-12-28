// The second refusal in a row: the turn begins once more at once, each time without another part of the request that may be the reason, until the model answers
// (runs/refused-attempts.js, turn-session.js "REFUSED FOR GOOD"). Real server; the providers take no request that holds a refused word anywhere
// (chat-tree-harness.mjs). The plain case, one bad message in a session: turn-refused-session.test.js; the words of the board: board-refused.test.js.
//
//   (1) refused in the middle of a turn, for what a tool brought in: that whole turn is left out, and the next message is answered
//   (2) the reason stands in the history itself: the chat goes on without it, agent and person know it, and no later text has it again
//   (3) a new rule of the board beside a bad message reaches the agent in full
//   (4) a history that goes out as text says where a refused message stood, also after one refusal; that row ends with an answer. The attempt without the
//       history is stopped: nothing is given up for it
//   (5) a sign-in that is over, and a failure nobody knows: the session and every message stay
//   (6) a harmless hint beside a bad message is told; one that is refused itself goes, and the person reads which
//   (7) Claude: the answers behind a message stay when its continuation at the usage limit is refused
//   (8) two messages in one input; a silent input in the process of an answered turn; Claude: a fork whose own first message is refused
//   (9) the history and a rule are both refused
//   (10) OpenRouter: a refusal that passes; the second message is bad as well
//   (14) refused in the last attempt as well: the person reads once per row of refusals that /clear begins anew, behind the reason of the failure; not for a
//       first refusal, nor for what is none: a sign-in that is over, a certificate, a name that is not found, a line that breaks, words nobody knows
//   (11) (12) (13) without a server: the order of the attempts, what a marker takes out of the history, where a history begins whose older part is lost
//
// Counter-tests (sabotage ⇒ red):
//   turn-session.js refused: no marker for a turn that had begun                             => (1)
//   transcript.js: a question card of such a turn stays                                      => (12)
//   refused-attempts.js: never `bare` / the extras left in it                                => (2), (9), (11) / (9), (11)
//   turn-session.js goesOnWithout: no `{ lost }`                                             => (2)
//   turn-session.js refused: a refusal behind another one says something about the board      => (3)
//   refused-attempts.js: the words left out in the first attempt already                     => (3), (6)
//   turn-session.js again: the session given up before an answer                             => (5), turn-refused-session.test.js (4), (5)
//   transcript.js: no line in the place of what is left out                                  => (4), (7)
//   turn-session.js withoutAnswer: every hint gone after a safety stop                       => (6)
//   turn-session.js refused: every answer counted as the CLI's error                         => (7)
//   turn-session.js refused: one row, however many the input has                             => (8)
//   turn-session.js answered: `apart` not asked / the unread markers left open               => (8) / (4)
//   turn-session.js aborted: an attempt like any turn                                        => (4)
//   turn-session.js withoutAnswer: the hint also where a text says it                        => (4)
//   turn-session.js refusedInput: the hints left in the stored input                         => (6) openrouter
//   turn-session.js again: `stated` not asked / `told` not written, or not taken along by the next input / do-run.js: before the failure's row => (14)
//   do-run.js: `withoutRefused` not passed / transcript.js: it never matters                 => (1), (10) / (10) openrouter
//   do-run.js: the input of an unanswered attempt deleted, or left as it was sent            => (5) openrouter
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { LOOK_BACK, REFUSED_AGAIN_NOTE, REFUSED_NOTE, REFUSED_TURN_NOTE, buildTranscript } from "../electron/server/providers/transcript.js";
import { lostHistoryNote } from "../electron/server/runs/fork-history.js";
import { REFUSED_INPUT, depositHint } from "../electron/server/runs/hints.js";
import { historyBoundary } from "../electron/server/runs/history-boundary.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { nextAttempt } from "../electron/server/runs/refused-attempts.js";
import { historyRefusedText, keepsRefusingText, sessionGivenUpText, turnGivenUpText } from "../electron/server/runs/turn-session.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const BAD = "NOT-THIS-WORD", LIMIT = "You've hit your session limit. Try again in 2 hours.";
const SIGN_IN = "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.";
const REFUSE = ["refuse", BAD];
const NO_REFUSAL = ["API Error: SSL certificate verification failed. Check your proxy or corporate SSL certificates", "unable to get local issuer certificate",
  "dns error: failed to lookup address information", "Premature close", "something nobody has ever read"];
const CLIS = PROVIDERS.filter((p) => p !== "openrouter");
const say = (word) => [["say", word]];
const count = (text, part) => text.split(part).length - 1;
const rows = (id, role) => store.listMessages(id).filter((r) => r.role === role).map((r) => r.text);
const answered = (id, word) => rows(id, "assistant").includes(word);
const sessionOf = (id) => store.getChat(id).claudeSessionId;
/** What the request of a turn holds: Claude's session, Codex's thread, every message for OpenRouter. */
const request = (t) => (t.p === "claude" ? t.session.join("\n") : t.sees);

const scene = (fn, opts) => withProviders(async (ctx) => {
  const send = async (id, words, steps) => {
    const n = ctx.turns().length;
    await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
    await ctx.waitForQuiet();
    return ctx.turns().slice(n);
  };
  const board = async (id, body) => assert.equal((await ctx.call("POST", `/api/chats/${id}/board`, body)).status, 201);
  /** From here on the provider takes no request with this word in it. */
  const refuses = (word) => fs.appendFileSync(path.join(ctx.root, "refused-words.jsonl"), `${JSON.stringify(["refuse", word])}\n`);
  await fn({ ...ctx, send, board, refuses });
}, opts);

for (const p of PROVIDERS) {
  test(`(1) ${p}: refused in the middle of a turn, for what a tool brought in`, () => scene(async ({ chatAt, send }) => {
    const other = await chatAt(p, { title: "Other" });
    await send(other.id, `${BAD} in another chat`, say("noted"));
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    const bad = await send(chat.id, "MID-MESSAGE", [["text", "BEGUN-WORK"], ["tool", "cbase_agents_list", { view: "chat", chatId: other.id }], REFUSE]);
    assert.equal(bad.length, 1);
    const made = await send(chat.id, "HARMLESS-ONE", say("ANSWER-ONE"));
    assert.deepEqual([made.length, count(made[1].sees, REFUSED_TURN_NOTE), ...[turnGivenUpText(), sessionGivenUpText()].map((said) => rows(chat.id, "hint").filter((x) => x === said).length)], [2, 1, 1, 0], "refused with it in front, then answered without the whole turn, and the person reads that");
    const [t, ...more] = await send(chat.id, "HARMLESS-TWO", say("ANSWER-TWO"));
    assert.deepEqual([answered(chat.id, "ANSWER-ONE"), answered(chat.id, "ANSWER-TWO"), more.length], [true, true, 0]);
    assert.deepEqual(["OPENING", "HARMLESS-ONE", "MID-MESSAGE", "BEGUN-WORK", BAD].map((w) => request(t).includes(w)), [true, true, false, false, false], request(t).slice(-2500));
  }));

  test(`(2) ${p}: the provider refuses words it once took`, () => scene(async ({ chatAt, send, refuses }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
    await send(chat.id, "SECOND", say("SECOND-ANSWER"));
    refuses("OLD-WORD");
    await send(chat.id, "HARMLESS-ONE", say("ANSWER-ONE"));
    await send(chat.id, "HARMLESS-TWO", say("ANSWER-TWO"));
    const [t, ...more] = await send(chat.id, "HARMLESS-THREE", say("ANSWER-THREE"));
    assert.deepEqual([answered(chat.id, "ANSWER-TWO"), answered(chat.id, "ANSWER-THREE"), more.length], [true, true, 0]);
    assert.ok(request(t).includes("HARMLESS-TWO"));
    assert.deepEqual([count(request(t), lostHistoryNote(chat.id)), rows(chat.id, "hint").filter((x) => x === historyRefusedText()).length], [1, 1], "the agent and the person know it");
    // For good: no text of this chat has them again, and what was said since is in it.
    if (p !== "openrouter") store.updateChat(chat.id, { claudeSessionId: null, forkPending: 1 });
    const [text, ...none] = await send(chat.id, "AS-TEXT", say("x"));
    assert.deepEqual([none.length, ...["OLD-WORD", "SECOND-ANSWER", "HARMLESS-TWO", "ANSWER-THREE", lostHistoryNote(chat.id)].map((w) => count(text.sees, w))], [0, 0, 0, 1, 1, 1], text.sees.slice(-2500));
  }));

  test(`(3) ${p}: a new rule beside a message the provider refuses`, () => scene(async ({ chatAt, send, board }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await board(chat.id, { title: "Rule", text: "THE-RULE", pinned: true });
    await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    const made = await send(chat.id, "HARMLESS", say("ANSWER"));
    assert.ok(answered(chat.id, "ANSWER"));
    assert.deepEqual([count(made.at(-1).text, "\nTHE-RULE\n"), made.at(-1).text.includes("words left out")], [1, false], made.at(-1).text.slice(-2500));
    assert.deepEqual(rows(chat.id, "hint").filter((t) => t.includes("Rule")), []);
  }));

  test(`(5) ${p}: a sign-in that is over, and a failure nobody knows`, () => scene(async ({ chatAt, send }) => {
    for (const [i, words] of [SIGN_IN, "something nobody has ever read"].entries()) {
      const chat = await chatAt(p);
      await send(chat.id, "OPENING", say("FIRST-ANSWER"));
      const session = sessionOf(chat.id);
      for (const w of ["ONE", "TWO"]) await send(chat.id, `MESSAGE-${w}`, [["fail", words]]);
      if (p !== "openrouter") assert.equal(sessionOf(chat.id), session);
      const [t, ...more] = await send(chat.id, "THREE", say("ANSWER"));
      assert.deepEqual([more.length, ...["OPENING", "MESSAGE-ONE", "MESSAGE-TWO"].map((w) => request(t).includes(w)), request(t).includes('source="turn-lost"') || request(t).includes(lostHistoryNote(chat.id))], [0, true, true, true, false], `${i}: ${request(t).slice(-2000)}`);
      assert.equal(rows(chat.id, "hint").filter((x) => [sessionGivenUpText(), historyRefusedText()].includes(x)).length, 0);
    }
  }));
}

test("(4) codex: a message refused once, and the history as text", () => scene(async ({ chatAt, call, send }) => {
  const chat = await chatAt("codex");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
  const fork = (await call("POST", `/api/chats/${chat.id}/fork`, {})).body;
  store.updateChat(chat.id, { claudeSessionId: "gone-0000" });
  for (const id of [fork.id, chat.id]) {
    const t = (await send(id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([count(t.text, "OPENING"), count(t.text, "LOST-MESSAGE"), count(t.text, REFUSED_NOTE)], [1, 0, 1], t.text.slice(-2000));
    // That row is over with the answer: the next refusal is a first one again.
    store.updateChat(id, { claudeSessionId: null, forkPending: 1 });
    assert.equal((await send(id, `${BAD} LATER`, [REFUSE])).length, 1);
    const [next] = await send(id, "ON", say("x"));
    assert.deepEqual([count(next.text, "LATER"), count(next.text, REFUSED_NOTE), next.text.includes('source="turn-lost"')], [0, 2, false], "said where it stood, and not a second time");
  }
}));

for (const p of CLIS) test(`(4) ${p}: the attempt without the history is stopped before an answer`, () => scene(async ({ chatAt, call, gate, send, refuses, waitForQuiet }) => {
  const chat = await chatAt(p);
  await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
  const session = sessionOf(chat.id);
  refuses("OLD-WORD");
  await send(chat.id, "HARMLESS-ONE", say("x"));
  await call("POST", `/api/chats/${chat.id}/message`, { text: `HARMLESS-TWO ${plan([["gate", "g"]])}` });
  await gate.reached("g");
  await call("POST", `/api/chats/${chat.id}/stop`, {});
  await waitForQuiet();
  assert.deepEqual([sessionOf(chat.id), rows(chat.id, "hint").filter((x) => x === historyRefusedText()).length], [session, 0], "nothing is given up for it");
  await send(chat.id, "HARMLESS-THREE", say("ANSWER"));
  assert.ok(answered(chat.id, "ANSWER"));
}));

for (const p of PROVIDERS) test(`(6) ${p}: a harmless hint beside a message the provider refuses`, () => scene(async ({ chatAt, send }) => {
  const chat = await chatAt(p);
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
  await send(chat.id, `${BAD} LOST-MESSAGE`, [REFUSE]);
  const made = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([answered(chat.id, "ANSWER"), count(made.at(-1).text, "WORTH-KNOWING"), store.openHints(chat.id)], [true, 1, []]);
  if (p === "openrouter") assert.equal(count(made[0].sees, "WORTH-KNOWING"), 1, "it comes again, so the look-back does not have it as well");
}));

test("(6) claude: a hint beside a message that a safety stop takes out", () => scene(async ({ chatAt, send }) => {
  const chat = await chatAt("claude");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
  await send(chat.id, `${BAD} LOST-MESSAGE`, [["safety", BAD]]);
  const [t] = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([count(t.text, "WORTH-KNOWING"), store.openHints(chat.id)], [1, []]);
  depositHint(chat.id, "SECOND-HINT", { source: "monitor" });
  for (const w of ["TWO", "THREE"]) await send(chat.id, `${BAD} ${w}`, [["safety", BAD]]);
  assert.equal(count((await send(chat.id, "ON", say("ANSWER")))[0].text, "SECOND-HINT"), 1, "also beside two of them");
  // Now it is the hint itself.
  depositHint(chat.id, `${BAD} HINT`, { source: "monitor" });
  await send(chat.id, "HARMLESS-ONE", say("x"));
  await send(chat.id, "HARMLESS-TWO", say("ANSWER-TWO"));
  assert.deepEqual([answered(chat.id, "ANSWER-TWO"), store.openHints(chat.id), rows(chat.id, "hint").filter((x) => x.includes(`"${BAD} HINT"`)).length], [true, [], 1], "the person reads what the agent was not told");
}));

test("(7) claude: what was done for a message stays when its continuation behind a usage limit is refused", () => scene(async ({ chatAt, call, send, refuses, waitForQuiet, waitForIdle, waitForTruthy }) => {
  const chat = await chatAt("claude");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  await call("POST", `/api/chats/${chat.id}/message`, { text: `THE-JOB ${plan([["text", "PARTIAL-ANSWER"], ["fail", LIMIT]])}` });
  await waitForIdle();
  await waitForTruthy(() => store.getPendingResume(chat.id), "parked");
  refuses("THE-JOB");
  assert.equal((await call("POST", `/api/chats/${chat.id}/auto-continue/now`, {})).status, 200);
  await waitForQuiet();
  const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
  assert.deepEqual([answered(chat.id, "ANSWER"), ...["OPENING", "PARTIAL-ANSWER", "THE-JOB", "API Error", REFUSED_AGAIN_NOTE].map((w) => count(t.text, w))], [true, 1, 1, 0, 0, 1], t.text.slice(-2500));
}));

for (const p of CLIS) test(`(8) ${p}: two messages that waited go out as one input`, () => scene(async ({ chatAt, call, gate, send, waitForQuiet }) => {
  const chat = await chatAt(p);
  const write = (words, steps) => call("POST", `/api/chats/${chat.id}/message`, { text: `${words} ${plan(steps)}` });
  await write("OPENING", [["gate", "g"], ...say("FIRST-ANSWER")]);
  await gate.reached("g");
  await write(`${BAD} BUNDLE-ONE`, []);
  await write("BUNDLE-TWO", [REFUSE]);
  gate.open("g");
  await waitForQuiet();
  const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
  assert.deepEqual([answered(chat.id, "ANSWER"), ...["OPENING", "BUNDLE-ONE", "BUNDLE-TWO"].map((w) => count(t.text, w))], [true, 1, 0, 0], t.text.slice(-2500));
}));

test("(8) claude: what is refused behind an answered turn of the same process has no row of the person", () => scene(async ({ chatAt, call, gate, send, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await call("POST", `/api/chats/${chat.id}/message`, { text: `OPENING ${plan([["gate", "g"], ...say("FIRST-ANSWER")])}` });
  await gate.reached("g");
  deliverUserPrompt(store.getChat(chat.id), { prompt: `${BAD} WAKEUP ${plan([REFUSE])}`, display: "", cause: "wakeup", silent: true });
  gate.open("g");
  await waitForQuiet();
  const made = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([made.length, ...["OPENING", "FIRST-ANSWER", "WAKEUP", "API Error"].map((w) => count(made.at(-1).text, w))], [2, 1, 1, 0, 0], made.at(-1).text.slice(-2000));
}));

test("(8) claude: a fork whose own first message is refused", () => scene(async ({ chatAt, call, send }) => {
  const chat = await chatAt("claude");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  const { id } = (await call("POST", `/api/chats/${chat.id}/fork`, {})).body;
  await send(id, `${BAD} LOST-MESSAGE`, [REFUSE]);
  const [t, ...more] = await send(id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([t.fork, more.length, request(t).includes("LOST-MESSAGE"), count(t.text, REFUSED_INPUT)], [true, 0, false, 1], "it branches off once more, without that message");
  store.updateChat(id, { claudeSessionId: null, forkPending: 1 });
  const [text, ...none] = await send(id, "AS-TEXT", say("x"));
  assert.deepEqual([none.length, count(text.text, "LOST-MESSAGE"), count(text.text, REFUSED_NOTE)], [0, 0, 1], "nobody has read it, so no text has it");
}));

for (const p of PROVIDERS) test(`(9) ${p}: the history and a rule are both what the provider refuses`, () => scene(async ({ chatAt, send, board, refuses }) => {
  const chat = await chatAt(p);
  await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
  await board(chat.id, { title: "Rule", text: BAD, pinned: true });
  refuses("OLD-WORD");
  refuses(BAD);
  const made = [];
  for (let i = 0; i < 6; i++) made.push([(await send(chat.id, `HARMLESS-${i}`, say(`ANSWER-${i}`))).length, answered(chat.id, `ANSWER-${i}`)]);
  // With both; without either and both; then the rule alone, told anew: after two refusals it is only named, and nothing is left that could be refused.
  assert.deepEqual(made, [[1, false], [5, true], [1, false], [3, true], [1, true], [1, true]]);
  assert.equal(rows(chat.id, "hint").filter((x) => x.includes('b1 "Rule"')).length, 1);
}));

test("(10) openrouter: a refusal that passes, and a second message that is bad as well", () => scene(async ({ chatAt, send, providerRelents }) => {
  const chat = await chatAt("openrouter");
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  await send(chat.id, `${BAD} PASSING`, [REFUSE]);
  providerRelents();
  const [t, ...more] = await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.deepEqual([more.length, count(t.sees, "PASSING")], [0, 1], "once is not enough");
  await send(chat.id, "BAD-TWO LOST-ONE", [["refuse", "BAD-TWO"]]);
  const made = await send(chat.id, "BAD-TWO LOST-TWO", say("ANSWER"));
  assert.deepEqual(made.map((x) => ["OPENING", "LOST-ONE", "LOST-TWO"].map((w) => count(x.sees, w))), [[1, 1, 1], [1, 0, 1], [0, 0, 1]]);
  assert.equal(rows(chat.id, "hint").filter((x) => [sessionGivenUpText(), historyRefusedText()].includes(x)).length, 0);
  const last = await send(chat.id, "HARMLESS-AGAIN", say("ANSWER-AGAIN"));
  assert.deepEqual([last.length, ...["OPENING", "PASSING", "LOST-ONE", "LOST-TWO", REFUSED_NOTE].map((w) => count(last[1].sees, w))], [2, 1, 1, 0, 0, 2]);
  assert.equal((await send(chat.id, "ON", say("x"))).length, 1);
}));

for (const p of PROVIDERS) test(`(14) ${p}: the provider refuses whatever is left out`, () => scene(async ({ chatAt, send }) => {
  const chat = await chatAt(p), told = () => rows(chat.id, "hint").filter((t) => t === keepsRefusingText()).length;
  const refused = async (words, steps = [REFUSE]) => { await send(chat.id, words, steps); return told(); };
  await send(chat.id, "OPENING", say("FIRST-ANSWER"));
  assert.deepEqual([await refused(`${BAD} ONE`), await refused(`${BAD} TWO`)], [0, 1], "not for the first");
  assert.equal(rows(chat.id, "hint").at(-1), keepsRefusingText(), "behind the reason of the failure");
  assert.deepEqual([await refused(`${BAD} THREE`), await refused(`${BAD} FOUR`)], [1, 1], "once per row");
  await send(chat.id, "HARMLESS", say("ANSWER"));
  assert.ok(answered(chat.id, "ANSWER"));
  assert.deepEqual([await refused(`${BAD} FIVE`), await refused(`${BAD} SIX`)], [1, 2], "an answer ends the row");
  for (const words of NO_REFUSAL) {
    const { id } = await chatAt(p);
    await send(id, "OPENING", say("FIRST-ANSWER"));
    for (const w of ["ONE", "TWO", "THREE"]) await send(id, w, [["broken", words]]);
    assert.deepEqual(rows(id, "hint").filter((t) => t === keepsRefusingText()), [], words);
  }
  const over = await chatAt(p);
  await send(over.id, "OPENING", say("FIRST-ANSWER"));
  for (const w of ["ONE", "TWO", "THREE"]) await send(over.id, w, [["fail", p === "openrouter" ? `API Error: 401 ${SIGN_IN}` : SIGN_IN]]);
  assert.ok(!rows(over.id, "hint").includes(keepsRefusingText()), "a sign-in that is over is no reason to give the conversation up");
}));

test("(11) the order of the attempts", () => {
  const had = (text, holdable, extras) => ({ text, holdable, extras });
  const all = (h, o = {}) => { const out = []; for (let a = nextAttempt(null, { ...o, had: h }); a; a = nextAttempt(a, { ...o, had: h })) out.push(a.step); return out; };
  assert.deepEqual(all(had(true, true, true), { again: true, doubtful: true }), ["doubtful", "all", "held", "none", "bare"]);
  assert.deepEqual(all(had(true, true, true), { again: true }), ["all", "held", "none", "bare"]);
  assert.deepEqual(all(had(true, true, true)), ["held", "none", "bare"]);
  assert.deepEqual(all(had(true, false, false), { again: true }), ["all", "bare"]);
  assert.deepEqual(all(had(true, false, true), { again: true }), ["all", "none", "bare"], "an agenda has no words that could be held, and goes before the conversation");
  assert.deepEqual(all(had(false, true, true), { again: true }), ["all", "held", "none"]);
  assert.deepEqual(all(had(false, false, false), { again: true }), ["all"]);
  assert.deepEqual([all(had(true, true, true), { again: true, doubtful: true, stated: false }), all(had(true, true, true), { stated: false })], [["doubtful", "all"], []], "words nobody knows cost nothing but the refused inputs");
});

test("(12) what a marker takes out of the history", () => {
  const rowsOf = (...list) => list.map(([role, text], i) => ({ id: i + 1, role, text: typeof text === "string" ? text : JSON.stringify(text) }));
  const texts = (list, o = {}) => buildTranscript(rowsOf(["user", "A"], ["assistant", "a"], ...list), { dropTrailingUser: false, ...o }).slice(2).map((m) => m.content);
  const turn = [["user", "B"], ["input", { text: "B as sent" }], ["assistant", "b"], ["tool", { id: "t", name: "T", input: {} }], ["ask", { questions: [{ question: "WHICH" }] }],
    ["ask_answer", { answers: [{ header: "h", question: "WHICH", selected: ["ONE"], text: "" }] }], ["tool_result", { id: "t", result: "r" }]];
  const begun = ["input", { refused: 1, answers: 2, begun: true }];
  assert.deepEqual(texts([...turn, begun, ["user", "C"]]), [`${REFUSED_TURN_NOTE}`, "C"]);
  assert.deepEqual(texts([["assistant", "b"], ["input", { refused: 0, answers: 1, begun: true }], ["user", "C"]]), [REFUSED_TURN_NOTE, "C"], "a turn without a message of the person");
  const open = ["input", { refused: 1, answers: 0, open: true, session: LOOK_BACK }];
  const sent = [["user", "B"], ["input", { text: "B as sent" }], open, ["user", "C"], ["input", { text: "C as sent" }]];
  assert.deepEqual([texts(sent), texts(sent, { withoutRefused: true })], [["B as sent", "C as sent"], [REFUSED_NOTE, "C as sent"]]);
  assert.deepEqual(texts([["user", "B"], ["assistant", "error"], ["input", { refused: 1, answers: 1 }], ["user", "C"]]), [REFUSED_NOTE, "C"]);
  assert.deepEqual(texts([["user", "B"], ["assistant", "b"], ["assistant", "error"], ["input", { refused: 1, answers: 1 }], ["user", "C"]]), [REFUSED_AGAIN_NOTE, "b", "C"]);
  // Behind { lost } only the input that was answered stands: its rows, or its wording alone.
  const all = (list) => buildTranscript(rowsOf(["user", "A"], ["assistant", "a"], ...list), { dropTrailingUser: false }).map((m) => m.content);
  assert.deepEqual(all([["user", "B"], ["user", "C"], ["input", { lost: 2 }], ["assistant", "c"]]), ["B", "C", "c"]);
  assert.deepEqual(all([["input", { text: "SILENT" }], ["input", { lost: 0 }], ["assistant", "c"]]), ["SILENT", "c"]);
});

test("(13) where a history begins whose older part is lost", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-lost-history-"));
  try {
    store.initStore(dir);
    store.createWorkspace({ id: "ws", name: "W", path: "/w", createdAt: 1 });
    store.createChat({ id: "c", workspaceId: "ws", kind: "normal", title: "C", provider: "openrouter", model: "m", createdAt: 1, updatedAt: 1 });
    const add = (role, text) => store.addMessage("c", role, typeof text === "string" ? text : JSON.stringify(text));
    add("user", "A");
    add("assistant", "a");
    const two = add("user", "B");
    add("user", "C");
    add("input", { lost: 2 });
    assert.deepEqual(historyBoundary("c"), { id: two - 1, role: "lost" });
    add("assistant", "c");
    const silent = add("input", { text: "SILENT" });
    add("input", { lost: 0 });
    assert.deepEqual(historyBoundary("c"), { id: silent - 1, role: "lost" });
    const cleared = add("clear", "");
    assert.equal(historyBoundary("c").id, cleared, "what the person cleared since is what counts");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
