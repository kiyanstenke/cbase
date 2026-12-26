// What the attempts at a refused turn (runs/refused-attempts.js, turn-session.js "REFUSED FOR GOOD") may not cost the chat: something ends them before an answer, a
// failure passes while they run, or what the provider refuses stands beside something sound. Real server, faked providers (chat-tree-harness.mjs, `atRequest`). The
// attempts themselves: turn-refused-attempts.test.js.
//
//   (1) an attempt is stopped, fails for a passing reason or stands at a usage limit that is given up: the message it was for stays marked, so the next one is answered with
//       the history. A message that was only refused beside another one is still told (turn-refused-session.test.js (5))
//   (2) the refused words stand in the agenda: the history, or the summary of a compaction, stays
//   (3) a failure with words nobody knows, over while the attempts run: nothing is given up, no message, no notice, no history
//   (4) a crash of the server in the attempt that is being answered: the repeated turn goes on without the history, and the person and later texts still know it
//   (5) a wakeup that is refused has no row: the message of the person before it was not refused
//   (6) cbase's own note that a message is missing is never held back; the agent is told how many notices are, and one beside refused words of the board comes again
//   (7) an attempt that stands at a usage limit goes on after it: the message is answered, and no later text says that it was refused
//   (9) a step of a graph workflow has no row of the person either: refused in its middle, all of it is left out
//   (8) an agenda with the refused words behind /clear; what a refusal nobody stated says against a notice and a rule: nothing
//
// Counter-tests (sabotage ⇒ red):
//   turn-session.js again: the marker deleted                                                => (1)
//   refused-attempts.js: no `doubtful`                                                       => turn-refused-session.test.js (5)
//   refused-attempts.js: `bare` before `none`                                                => (2)
//   refused-attempts.js nextAttempt: `stated` not asked / input-refused.js: PASSED_ON out    => (3) / (3) openrouter
//   turn-session.js refused: the hints of a refusal nobody stated remembered, or its words held against the board => (8)
//   turn-session.js refused, answered: a marker of the same input from an earlier try not known as its own => (7)
//   turn-session.js: the beginning of an input nobody knows asked at the refusal, not when the turn begins => (9)
//   turn-session.js refused: `agenda` not asked                                              => (8)
//   turn-session.js goesOnWithout: settleActiveRun out / chats.js: the wording of the input stays as well => (4) / (4) openrouter
//   queue.js inputBegin: 0 for every silent entry                                            => (5) codex, openrouter
//   hints.js ownWords: never / refused-attempts.js attemptNote: nothing about hints          => (6)
//   turn-session.js goesOnWithout: `heldWords` not asked                                     => (6)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { REFUSED_NOTE, REFUSED_TURN_NOTE } from "../electron/server/providers/transcript.js";
import { lostHistoryNote } from "../electron/server/runs/fork-history.js";
import { REFUSED_INPUT, depositHint } from "../electron/server/runs/hints.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { historyRefusedText, sessionGivenUpText, turnGivenUpText } from "../electron/server/runs/turn-session.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const BAD = "NOT-THIS-WORD", REFUSE = ["refuse", BAD], LIMIT = "You've hit your session limit. Try again in 2 hours.";
const CLIS = PROVIDERS.filter((p) => p !== "openrouter");
const OVERLOAD = { claude: "API Error: 529 Overloaded", codex: "unexpected status 529 Overloaded", openrouter: "API Error: 404 No endpoints available" };
const UNKNOWN = { claude: "API Error: something nobody has ever read", codex: "something nobody has ever read", openrouter: "Provider returned error" };
const say = (word) => [["say", word]];
const count = (text, part) => text.split(part).length - 1;
const rows = (id, role) => store.listMessages(id).filter((r) => r.role === role).map((r) => r.text);
const answered = (id, word) => rows(id, "assistant").includes(word);
const told = (id) => [sessionGivenUpText(), historyRefusedText()].map((said) => rows(id, "hint").filter((x) => x === said).length);
/** What the request of a turn holds: Claude's session, Codex's thread, every message for OpenRouter. */
const request = (t) => (t.p === "claude" ? t.session.join("\n") : t.sees);
const has = (t, ...words) => words.map((w) => count(request(t), w) > 0);

const scene = (fn, opts) => withProviders(async (ctx) => {
  const write = (id, words, steps) => ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
  const send = async (id, words, steps) => {
    const n = ctx.turns().length;
    await write(id, words, steps);
    await ctx.waitForQuiet();
    return ctx.turns().slice(n);
  };
  /** From here on the provider takes no request with this word in it. */
  const refuses = (word) => fs.appendFileSync(path.join(ctx.root, "refused-words.jsonl"), `${JSON.stringify(["refuse", word])}\n`);
  await fn({ ...ctx, write, send, refuses });
}, opts);

for (const p of PROVIDERS) {
  for (const how of ["stop", "overload", ...(p === "openrouter" ? [] : ["limit"])]) test(`(1) ${p}: two refused messages, the attempt at the second ends with: ${how}`, () => scene(async (ctx) => {
    const { chatAt, call, write, send, atRequest, gate, waitForQuiet, waitForIdle, waitForTruthy } = ctx;
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await send(chat.id, `${BAD} LOST-ONE`, [REFUSE]);
    atRequest({ 2: [{ stop: ["gate", "g"], overload: ["reject", OVERLOAD[p]], limit: ["fail", LIMIT] }[how]] });
    await write(chat.id, `${BAD} LOST-TWO`, [REFUSE]);
    if (how === "stop") { await gate.reached("g"); await call("POST", `/api/chats/${chat.id}/stop`, {}); gate.open("g"); }
    if (how === "limit") { await waitForIdle(); await waitForTruthy(() => store.getPendingResume(chat.id), "parked"); await call("DELETE", `/api/chats/${chat.id}/auto-continue`); }
    await waitForQuiet();
    const made = await send(chat.id, "HARMLESS", say("ANSWER"));
    assert.deepEqual([made.length, answered(chat.id, "ANSWER"), told(chat.id)], [3, true, [1, 0]], "as it was, with the second message, then without both");
    assert.deepEqual([...has(made[2], "OPENING", "FIRST-ANSWER", "HARMLESS", "LOST-ONE", "LOST-TWO"), count(request(made[2]), REFUSED_NOTE)], [true, true, true, false, false, 2], request(made[2]).slice(-2000));
    const [t, ...more] = await send(chat.id, "ON", say("x"));
    assert.deepEqual([more.length, ...has(t, "OPENING", "HARMLESS", "LOST-TWO")], [0, true, true, false]);
  }));

  test(`(2) ${p}: the agenda holds the refused words, behind a compaction`, () => scene(async ({ chatAt, call, send, refuses, waitForQuiet }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    assert.equal((await call("PUT", `/api/chats/${chat.id}/agenda`, { title: "Plan", steps: [{ op: "fresh", text: "WORD-OF-THE-AGENDA" }] })).status, 200);
    assert.equal((await call("POST", `/api/chats/${chat.id}/compact`, {})).status, 200);
    await waitForQuiet();
    refuses("WORD-OF-THE-AGENDA");
    const [one] = await send(chat.id, "HARMLESS-ONE", say("x"));
    assert.deepEqual(has(one, "SUMMARY", "WORD-OF-THE-AGENDA"), [true, true]);
    const t = (await send(chat.id, "HARMLESS-TWO", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), told(chat.id)[1], ...has(t, "SUMMARY", "WORD-OF-THE-AGENDA", "your agenda, open notices", lostHistoryNote(chat.id))], [true, 0, true, false, true, false], request(t).slice(-2000));
    assert.equal((await send(chat.id, "ON", say("x"))).length, 1);
  }));

  test(`(3) ${p}: a failure nobody knows passes while the attempts run`, () => scene(async ({ chatAt, send, atRequest }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
    const fails = [["reject", UNKNOWN[p]]];
    atRequest({ 1: fails, 2: fails, 3: fails });
    await send(chat.id, "MESSAGE-ONE", say("x"));
    assert.equal((await send(chat.id, "MESSAGE-TWO", say("x"))).length, 2, "without the first message, and no further");
    const [t, ...more] = await send(chat.id, "MESSAGE-THREE", say("ANSWER"));
    assert.deepEqual([more.length, answered(chat.id, "ANSWER"), told(chat.id), ...has(t, "OPENING", "FIRST-ANSWER", "MESSAGE-ONE", "MESSAGE-TWO")], [0, true, [0, 0], true, true, true, true]);
    assert.deepEqual([count(t.text, "WORTH-KNOWING"), rows(chat.id, "hint").filter((x) => x.includes("WORTH-KNOWING"))], [1, []]);
  }));

  test(`(4) ${p}: a crash of the server while the attempt without the history is answered`, () => scene(async ({ chatAt, write, send, refuses, gate, crash, db, turns, waitForTruthy, waitForIdle }) => {
    const chat = await chatAt(p);
    const history = (role) => { const d = db(); try { return d.prepare("SELECT text FROM messages WHERE chat_id = ? AND role = ? ORDER BY id").all(chat.id, role).map((r) => r.text); } finally { d.close(); } };
    await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
    refuses("OLD-WORD");
    await send(chat.id, "HARMLESS-ONE", say("x"));
    await write(chat.id, "HARMLESS-TWO", [["text", "BEGUN"], ["tool", "cbase_agents_list", {}], ["gate", "g"], ...say("ANSWER")]);
    await gate.reached("g");
    await waitForTruthy(() => history("assistant").includes("BEGUN"), "it is being answered");
    const n = turns().length;
    await crash();
    gate.open("g");
    await waitForTruthy(() => turns().length > n, "the repeated turn");
    await waitForIdle();
    const [again, ...more] = turns().slice(n);
    assert.deepEqual([more.length, history("assistant").at(-1), ...has(again, "OLD-WORD", "HARMLESS-TWO")], [0, "ANSWER", false, true]);
    if (p === "openrouter") assert.equal(count(again.sees, "HARMLESS-TWO"), 1, "its wording stands there once");
    assert.deepEqual([history("input").filter((x) => x.startsWith('{"lost":')), history("hint").filter((x) => x === historyRefusedText()).length], [['{"lost":1}'], 1], "what the repetition goes on without stays");
    assert.deepEqual([(await send(chat.id, "ON", say("x"))).map((t) => has(t, "OLD-WORD", "HARMLESS-TWO"))], [[[false, true]]]);
  }, { childProcess: true }));

  test(`(5) ${p}: a wakeup is refused behind a message that failed for another reason`, () => scene(async ({ chatAt, send, atRequest, waitForQuiet }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    atRequest({ 1: [["reject", OVERLOAD[p]]] });
    await send(chat.id, "SOUND-QUESTION", say("x"));
    deliverUserPrompt(store.getChat(chat.id), { prompt: `${BAD} WAKEUP ${plan([REFUSE])}`, display: "", cause: "wakeup", silent: true });
    await waitForQuiet();
    assert.deepEqual(store.openRefusals(chat.id).map((r) => r.refused), [0], "no message of the person");
    const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), ...has(t, "OPENING", "SOUND-QUESTION", "WAKEUP", REFUSED_NOTE)], [true, true, true, false, false], request(t).slice(-2000));
  }));

  test(`(6) ${p}: a harmless notice beside a rule the provider refuses`, () => scene(async ({ chatAt, call, send }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
    assert.equal((await call("POST", `/api/chats/${chat.id}/board`, { title: "Rule", text: BAD, pinned: true })).status, 201);
    await send(chat.id, "HARMLESS-ONE", [REFUSE]);
    const t = (await send(chat.id, "HARMLESS-TWO", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), ...["WORTH-KNOWING", "a notice of cbase for you is left out here", "It comes again with your next turn"].map((w) => count(t.text, w))], [true, 0, 1, 1], t.text.slice(-2000));
    const [next, ...more] = await send(chat.id, "ON", say("x"));
    assert.deepEqual([more.length, count(next.text, "WORTH-KNOWING"), store.openHints(chat.id)], [0, 1, []]);
  }));
}

for (const p of CLIS) {
  test(`(2) ${p}: the agenda holds what a tool brought in, and the turn is refused for it`, () => scene(async ({ chatAt, call, send }) => {
    const other = await chatAt(p, { title: "Other" });
    await send(other.id, `${BAD} in another chat`, say("noted"));
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await call("PUT", `/api/chats/${chat.id}/agenda`, { title: "Plan", steps: [{ op: "fresh", text: `look into ${BAD}` }] });
    await send(chat.id, "MID-MESSAGE", [["tool", "cbase_agents_list", { view: "chat", chatId: other.id }], REFUSE]);
    const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), told(chat.id)[1], ...has(t, "OPENING", "FIRST-ANSWER", BAD)], [true, 0, true, true, false], request(t).slice(-2000));
  }));

  test(`(6) ${p}: a refused notice beside the note that a message is missing`, () => scene(async ({ chatAt, call, send, waitForQuiet }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    assert.equal((await call("POST", `/api/chats/${chat.id}/compact`, {})).status, 200);
    await waitForQuiet();
    await send(chat.id, `${BAD} LOST-QUESTION`, [REFUSE]);
    depositHint(chat.id, `${BAD} HELD-NOTICE`, { source: "monitor" });
    const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), ...has(t, "SUMMARY", "LOST-QUESTION", "HELD-NOTICE"), ...[REFUSED_INPUT, "a notice of cbase for you is left out here", "The human reads which"].map((w) => count(t.text, w))], [true, true, false, false, 1, 1, 1], t.text.slice(-2500));
    const names = rows(chat.id, "hint").filter((x) => x.includes(`"${BAD} HELD-NOTICE"`));
    assert.deepEqual([names.length, names.some((x) => x.includes(REFUSED_INPUT.slice(0, 40))), store.openHints(chat.id)], [1, false, []], "the person reads which, and nothing of cbase's own words");
  }));

  test(`(7) ${p}: the attempt at the message itself stands at a usage limit, and goes on after it`, () => scene(async ({ chatAt, call, write, send, refuses, atRequest, waitForQuiet, waitForIdle, waitForTruthy, providerRelents }) => {
    const parked = async (chat, words, n, steps) => {
      atRequest({ [n]: [["fail", LIMIT]] });
      await write(chat.id, words, steps);
      await waitForIdle();
      await waitForTruthy(() => store.getPendingResume(chat.id), "parked");
    };
    const goesOn = async (chat) => {
      assert.equal((await call("POST", `/api/chats/${chat.id}/auto-continue/now`, {})).status, 200);
      await waitForQuiet();
      assert.deepEqual([answered(chat.id, "ANSWER"), store.openRefusals(chat.id)], [true, []]);
      store.updateChat(chat.id, { claudeSessionId: null, forkPending: 1 });
      return (await send(chat.id, "AS-TEXT", say("x")))[0].text;
    };
    // The history is the reason: refused in it, then without the first message, and the limit strikes when nothing but the message goes out.
    const chat = await chatAt(p);
    await send(chat.id, "OLD-WORD", say("FIRST-ANSWER"));
    refuses("OLD-WORD");
    await send(chat.id, "HARMLESS-ONE", say("x"));
    await parked(chat, "HARMLESS-TWO", 3, say("ANSWER"));
    const one = await goesOn(chat);
    assert.deepEqual(["OLD-WORD", "HARMLESS-TWO", REFUSED_NOTE].map((w) => count(one, w)), [0, 1, 0], one.slice(-2000));
    // Behind a compaction, where each try begins a session of its own: the provider takes the message after all.
    const other = await chatAt(p);
    await send(other.id, "OPENING", say("FIRST-ANSWER"));
    assert.equal((await call("POST", `/api/chats/${other.id}/compact`, {})).status, 200);
    await waitForQuiet();
    await send(other.id, `${BAD} LOST-ONE`, [REFUSE]);
    await parked(other, `${BAD} KEPT-TWO`, 2, say("ANSWER"));
    providerRelents();
    const two = await goesOn(other);
    assert.deepEqual(["LOST-ONE", "KEPT-TWO", REFUSED_NOTE].map((w) => count(two, w)), [0, 1, 1], two.slice(-2000));
  }));

  test(`(9) ${p}: a step of a graph workflow is refused in its middle`, () => scene(async ({ chatAt, call, ws, send, waitForQuiet, waitForTruthy }) => {
    const other = await chatAt(p, { title: "Other" });
    await send(other.id, `${BAD} in another chat`, say("noted"));
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    const steps = [["text", "BEGUN-WORK"], ["tool", "cbase_agents_list", { view: "chat", chatId: other.id }], REFUSE];
    const nodes = [{ id: "s", type: "start", title: "Start" }, { id: "n", type: "instruction", title: "A", text: `STEP-ONE ${plan(steps)}` }, { id: "e", type: "end", title: "End" }];
    const flow = (await call("POST", `/api/workspaces/${ws.id}/workflows`, { name: "Flow" })).body;
    await call("PUT", `/api/workspaces/${ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, graph: { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) } });
    await call("POST", `/api/chats/${chat.id}/workflow`, { workflowId: flow.id, input: "" });
    await waitForTruthy(() => (store.getWorkflowRun(chat.id)?.status || "running") !== "running", "the workflow");
    await waitForQuiet();
    await call("DELETE", `/api/chats/${chat.id}/workflow`);
    await waitForQuiet();
    assert.deepEqual(store.openRefusals(chat.id).map((r) => [r.refused, r.begun]), [[0, true]]);
    const t = (await send(chat.id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answered(chat.id, "ANSWER"), told(chat.id), rows(chat.id, "hint").filter((x) => x === turnGivenUpText()).length, ...has(t, "OPENING", REFUSED_TURN_NOTE, "BEGUN-WORK", BAD)], [true, [0, 0], 1, true, true, false, false], request(t).slice(-2000));
  }));

  test(`(8) ${p}: the agenda holds the refused words, behind /clear`, () => scene(async ({ chatAt, call, send, refuses, waitForQuiet }) => {
    const chat = await chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    await call("PUT", `/api/chats/${chat.id}/agenda`, { title: "Plan", steps: [{ op: "fresh", text: "WORD-OF-THE-AGENDA" }] });
    await call("POST", `/api/chats/${chat.id}/clear`, {});
    await waitForQuiet();
    refuses("WORD-OF-THE-AGENDA");
    await send(chat.id, "HARMLESS-ONE", say("x"));
    const made = await send(chat.id, "HARMLESS-TWO", say("ANSWER"));
    assert.deepEqual([made.map((t) => has(t, "WORD-OF-THE-AGENDA")[0]), answered(chat.id, "ANSWER"), told(chat.id)], [[true, false], true, [0, 0]]);
  }));

  test(`(8) ${p}: a refusal nobody stated says nothing against a notice or a rule`, () => scene(async ({ chatAt, call, send }) => {
    const fails = [["reject", UNKNOWN[p]]];
    const chat = await chatAt(p);
    depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
    await send(chat.id, "MESSAGE-ONE", fails);
    await send(chat.id, `${BAD} LOST-TWO`, [REFUSE]); // stated, but the first says nothing
    const [t] = await send(chat.id, "MESSAGE-THREE", say("ANSWER"));
    assert.deepEqual([count(t.text, "WORTH-KNOWING"), store.openHints(chat.id)], [1, []]);
    const other = await chatAt(p);
    assert.equal((await call("POST", `/api/chats/${other.id}/board`, { title: "Rule", text: "THE-RULE", pinned: true })).status, 201);
    for (const w of ["ONE", "TWO"]) await send(other.id, `MESSAGE-${w}`, fails);
    assert.equal(count((await send(other.id, "MESSAGE-THREE", say("ANSWER")))[0].text, "\nTHE-RULE\n"), 1);
  }));
}
