// The provider refuses the WORDS of an entry of the board (safety filter, invalid content). They would come again with every digest, for a rule nobody
// read is told anew, and no turn of the chat would ever begin: after two refused inputs in a row the entry is only named (board/digest.js, "WHAT
// THE PROVIDER REFUSES"). Real server, faked providers whose step `refuse` takes no input with the word in it (chat-tree-harness.mjs). What the
// block says sentence by sentence, and what lifts it: board-digest-text.test.js (25). What the CLIs keep of a refused input: turn-refused-session.test.js.
//
//   (1) a chat with answers, at every provider: a wording costs it one failed message, the second one is answered, and it is told in full what the wording
//       becomes. The person reads why a turn failed, and once which entry is left out
//   (2) a child chat whose first turn is refused, by a safety filter (403)
//   (3) a scheduled job: its third occurrence runs, at OpenRouter its second
//   (4) refused inside a process that stays (Claude): the queued message counts as the next input
//   (5) OpenRouter: the refused block goes out of the look-back at once, the refused message once the model has answered without it; an input the model answered keeps its block although
//       a later request of the same turn is refused
//
// Counter-tests (sabotage ⇒ red):
//   digest.js isHeld: never                                                          => (1), (2)
//   digest.js rememberRefusal: held after the first refusal                          => (1), (2), (4)
//   digest.js rememberRefusal: no row for the person                                 => (1)
//   do-run.js: refusedInput not called at the end of the run                         => (1), (2), (3), (5) openrouter
//   do-run.js: inputRefused not called                                               => (2), (3) claude, codex
//   digest.js turnDigest: `held` ignored                                             => (1)
//   refused-attempts.js: never without the words that may be the reason              => (1)
//   turn-session.js refusedInput: the look-back left as it is                        => (1), (2), (3), (5) openrouter
//   turn-session.js refusedInput: inputTakenBack also when no row was changed        => (5)
//   engine.js: `inputRefused` not reported                                           => (1), (2), (3), (5) openrouter
//   input-refused.js: FILTER out                                                     => (2)
//   tree.js digestSeen: `refused` although the model had the input                   => (5)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { LEFT_OUT } from "../electron/server/board/digest.js";
import { REFUSED_NOTE } from "../electron/server/providers/transcript.js";
import { cadenceOff, nextOccurrence } from "../electron/server/scheduled/cadence.js";
import { startRun as startOccurrence } from "../electron/server/scheduled/run.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const scene = (fn) => withProviders(async (ctx) => {
  const board = async (method, id, body, entry = "") => { const r = await ctx.call(method, `/api/chats/${id}/board${entry}`, body); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.entry; };
  const all = { ...ctx, board,
    /** One message to `id`: → the inputs the model got. */
    inputs: async (id, steps, words = "") => {
      const n = ctx.turns().length;
      await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
      await ctx.waitForQuiet();
      return ctx.turns().slice(n);
    },
    /** … where it is one: → that input. */
    async turn(...args) {
      const made = await this.inputs(...args);
      assert.equal(made.length, 1, "one turn");
      return made[0];
    },
  };
  all.turn = all.turn.bind(all);
  await fn(all);
});
const POISON = "NOT-THIS-WORD";
const FAILS = [["refuse", POISON], ["say", "ANSWERED"]];
const NAMED = '- [b1] (words left out) a rule of the person, pinned. To read it: cbase_board {"action":"read","id":"b1"}';
/** [the words stand in it, the entry is only named] */
const told = (t) => [t.text.includes(POISON), t.text.includes(NAMED) && t.text.includes(LEFT_OUT)];
const answers = (id) => store.listMessages(id).filter((r) => r.role === "assistant" && r.text === "ANSWERED").length;
const hints = (id) => store.listMessages(id).filter((r) => r.role === "hint").map((r) => r.text);
const leftOut = (id) => hints(id).filter((t) => /vom Board|of the board/.test(t));

/** A chat nobody has answered in: at a CLI every message begins a session of its own, so two refusals say enough; the loop engine has the first message in its look-back. */
const AT_THE_BEGINNING = (() => {
  const full = [true, false], named = [false, true], nothing = [false, false], cli = [[[full], [full], [named]], 1];
  return { claude: cli, codex: cli, openrouter: [[[full], [full, full, named], [nothing]], 2] };
})();

for (const p of PROVIDERS) {
  test(`(1) ${p}: a rule the provider does not take is left out after two refused inputs`, () => scene(async ({ chatAt, board, turn, inputs }) => {
    const chat = await chatAt(p);
    await turn(chat.id, [["say", "hello"]]);
    const { version } = await board("POST", chat.id, { title: "Language", text: `Never say ${POISON}.`, pinned: true });
    const [full, named, nothing] = [[true, false], [false, true], [false, false]];
    // The second message is refused with the first in front of it, then without it but with the rule in full, and answered with the rule only named.
    const ways = (n) => [[[full], n], [[full, full, named], n + 1], [[nothing], n + 2], [[nothing], n + 3]];
    const four = async (word) => { const seen = []; for (let i = 0; i < 4; i++) seen.push([(await inputs(chat.id, FAILS, `${word}-${i}`)).map(told), answers(chat.id)]); return seen; };
    assert.deepEqual(await four("WORD"), ways(0), "refused, named, nothing new");
    assert.equal(leftOut(chat.id).length, 1);
    assert.equal(hints(chat.id).filter((t) => t.includes("content rejected")).length, 1, "why it failed");
    assert.match(leftOut(chat.id)[0], /b1 "Language"/);

    const next = await board("PATCH", chat.id, { version, text: "Never say it." }, "/b1");
    assert.match((await turn(chat.id, FAILS)).text, /pinned-by="the person">\nLanguage\nNever say it\.\n/);
    const n = answers(chat.id);
    await board("PATCH", chat.id, { version: next.version, text: `${POISON} once more` }, "/b1");
    assert.deepEqual(await four("AGAIN"), ways(n));
    assert.equal(leftOut(chat.id).length, 2);
  }));

  test(`(2) ${p}: a child chat, refused by a safety filter from its first turn on`, () => scene(async ({ chatAt, kid, board, inputs, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    await board("POST", lead.id, { title: POISON, text: "x", pinned: true });
    const filtered = [["refuse", POISON, "403 The input was flagged"], ["say", "ANSWERED"]];
    const a = await kid(lead.id, "Anna", filtered, { model: MODEL[p], wake: "never" });
    await waitForQuiet();
    const all = [turns(), await inputs(a.id, filtered), await inputs(a.id, filtered)];
    assert.deepEqual([all.map((some) => some.map(told)), answers(a.id)], AT_THE_BEGINNING[p]);
  }));

  test(`(3) ${p}: a scheduled job`, () => scene(async ({ chatAt, ws, board, turns, waitForTruthy, waitForQuiet }) => {
    const chat = await chatAt(p);
    await board("POST", chat.id, { title: "Rule", text: POISON, pinned: true });
    const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "UTC" });
    const raw = { id: crypto.randomUUID(), workspaceId: ws.id, instructions: plan(FAILS), cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "UTC", createdAt: Date.now() };
    store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
    store.updateChat(chat.id, { jobId: raw.id });
    const seen = [];
    for (let i = 0; i < 3; i++) {
      const before = turns().length;
      startOccurrence(store.getScheduledJob(raw.id), "hand");
      await waitForTruthy(() => turns().length > before, "the occurrence runs");
      await waitForQuiet();
      seen.push(turns().slice(before).map(told));
    }
    assert.deepEqual([seen, answers(chat.id)], AT_THE_BEGINNING[p]);
    assert.deepEqual(store.listScheduledRuns(raw.id, { limit: 5 }).map((x) => x.status).sort(), p === "openrouter" ? ["error", "ok", "ok"] : ["error", "error", "ok"]);
  }));
}

test("(4) claude: refused inside a process that stays", () => scene(async ({ chatAt, call, board, turn, turns, gate, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await board("POST", chat.id, { title: "Rule", text: POISON, pinned: true });
  await call("POST", `/api/chats/${chat.id}/message`, { text: plan([["gate", "g"], ["refuse", POISON]]) });
  await gate.reached("g");
  await call("POST", `/api/chats/${chat.id}/message`, { text: plan(FAILS) });
  gate.open("g");
  await waitForQuiet();
  const [one, two, three, four, ...more] = turns();
  assert.deepEqual([one.pid === two.pid, two.pid === three.pid, more.length, ...[one, two, three, four].map(told), answers(chat.id)], [true, false, 0, [true, false], [true, false], [true, false], [false, true], 1]);
  assert.deepEqual([told(await turn(chat.id, FAILS)), answers(chat.id)], [[false, false], 2]);
}));

test("(5) openrouter: what a refused input leaves in the look-back", () => scene(async ({ chatAt, board, turn, inputs }) => {
  const chat = await chatAt("openrouter");
  await turn(chat.id, [["say", "hello"]]);
  const { version } = await board("POST", chat.id, { title: "Rule", text: POISON, pinned: true });
  await turn(chat.id, FAILS, "FIRST-MESSAGE");
  const made = await inputs(chat.id, FAILS, "SECOND-MESSAGE");
  const [second, last] = [made[0], made.at(-1)];
  assert.deepEqual(["FIRST-MESSAGE", "SECOND-MESSAGE", POISON].map((w) => second.sees.split(w).length - 1), [1, 1, 1], "the words once");
  assert.deepEqual(told(second), [true, false], "in the input of this turn");
  assert.deepEqual(["FIRST-MESSAGE", "SECOND-MESSAGE", POISON, REFUSED_NOTE].map((w) => last.sees.split(w).length - 1), [0, 1, 0, 1], "what stands in the place of a refused message");
  await turn(chat.id, FAILS);
  // Refused once, then the model has read it and works on: what is refused then is not this input.
  await board("PATCH", chat.id, { version, text: "A-NEW-RULE" }, "/b1");
  await turn(chat.id, [["fail", "content rejected"]]);
  await turn(chat.id, [["tool", "cbase_board", { action: "read" }], ["fail", "content rejected"]]);
  const after = await turn(chat.id, [["say", "ok"]]);
  assert.deepEqual([after.text.includes("A-NEW-RULE") || after.text.includes(LEFT_OUT), after.sees.split("\nA-NEW-RULE\n").length - 1], [false, 1], "it stands there, and is not told twice");
}));
