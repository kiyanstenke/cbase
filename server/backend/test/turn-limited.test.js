// A turn the usage limit cut off goes on with the same input in the same session. The agent is told so — otherwise it reads as if the
// person had asked a second time, and it repeats a commit or a message (runs/hints.js LIMITED_TURN). Real server, faked providers
// (chat-tree-harness.mjs).
//
//   (1) every provider: the model had begun (a tool call), the limit strikes, the continuation carries the notice — once: the turn after
//       it does not; the row says `begun`
//   (2) a limit before the model's first word: no notice; also not for the second turn of a run whose first one was answered
//   (3) parked again before a word: the row stays begun, and the next continuation carries ONE notice
//   (4) the row is discarded: the next message carries none
//   (5) a second begun turn behind a parked one is queued (limit-gate.js parkOrQueue): its input carries the notice, its row in the queue not
//   (6) a scheduled turn reads it, unlike the notice of a stopped turn
//
// Counter-tests (sabotage ⇒ red):
//   do-run.js: earmarkLimited out                                       => (1), (3)
//   do-run.js: `begun` for every limited turn / per run, not per turn   => (2)
//   do-run.js: turnsBegun begins empty at a continuation                => (3)
//   auto-continue.js cancelAutoContinue: withdrawHints out              => (4)
//   limit-gate.js parkOrQueue: the prompt without the fence             => (5)
import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { LIMITED_TURN, LIMITED_TURN_SOURCE, earmarkLimited, hintPreamble } from "../electron/server/runs/hints.js";
import { parkOrQueue, waitPayload } from "../electron/server/runs/limit-gate.js";
import { pendingRunInputs } from "../electron/server/runs/state.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

const LIMIT = {
  claude: ["fail", "You've hit your session limit. Try again in 2 hours."],
  codex: ["fail", "You've hit your usage limit. Try again in 2 hours."],
  openrouter: ["fail", "You've hit your usage limit. Try again in 2 hours."],
};
const count = (text, part) => text.split(part).length - 1;
const MARK = `source="${LIMITED_TURN_SOURCE}"`;
const words = (ctx, id, text, steps) => ctx.call("POST", `/api/chats/${id}/message`, { text: `${text} ${plan(steps)}` });
const turnsOf = (ctx, word) => ctx.turns().filter((t) => t.text.includes(word));
const TOOL = ["tool", "cbase_agenda", {}];
/** The run has ended and its row waits. */
const parked = (ctx, id) => ctx.waitForTruthy(async () => { const r = store.getPendingResume(id); return r && !store.listActiveRuns().some((a) => a.chatId === id) ? r : null; }, "the wait row");
const goOn = async (ctx, id, word) => {
  const n = turnsOf(ctx, word).length;
  await ctx.call("POST", `/api/chats/${id}/auto-continue/now`, {});
  await ctx.waitForTruthy(() => turnsOf(ctx, word).length > n, "the continuation");
  return turnsOf(ctx, word).at(-1);
};
// The fake Claude calls its tools without an event: a finished text stands for the work it had begun.
const begun = (p) => (p === "claude" ? [["text", "working"]] : [TOOL]);

for (const p of PROVIDERS) {
  test(`(1) (2) ${p}: the continuation says that the turn had begun`, async () => {
    await withProviders(async (ctx) => {
      const { chatAt, waitForQuiet } = ctx;
      const chat = await chatAt(p);
      await words(ctx, chat.id, "BIG-TASK", [...begun(p), LIMIT[p]]);
      assert.equal((await parked(ctx, chat.id)).payload?.begun, true);
      assert.deepEqual(store.openHints(chat.id), [], "deposited only when the turn begins");
      const t = await goOn(ctx, chat.id, "BIG-TASK");
      assert.equal(count(t.text, MARK), 1, t.text.slice(-600));
      assert.ok(t.text.indexOf(MARK) < t.text.indexOf("BIG-TASK"));
      // (3) The same limit again.
      const again = await parked(ctx, chat.id);
      assert.equal(again.payload?.begun, true);
      assert.equal(count((await goOn(ctx, chat.id, "BIG-TASK")).text, MARK), 1, "one notice");
      await parked(ctx, chat.id);
      await ctx.call("DELETE", `/api/chats/${chat.id}/auto-continue`);
      await words(ctx, chat.id, "SOMETHING-ELSE", [["say", "ok"]]);
      await waitForQuiet();
      assert.equal(count(turnsOf(ctx, "SOMETHING-ELSE").at(-1).text, MARK), 0);

      const early = await chatAt(p);
      await words(ctx, early.id, "NOT-BEGUN", [LIMIT[p]]);
      assert.equal((await parked(ctx, early.id)).payload?.begun, undefined);
      assert.equal(count((await goOn(ctx, early.id, "NOT-BEGUN")).text, MARK), 0);
      await parked(ctx, early.id);
      await ctx.call("DELETE", `/api/chats/${early.id}/auto-continue`);
    });
  });
}

test("(2) (3) (4) begun counts per turn, is kept while nothing was said, and goes with the row", async () => {
  await withProviders(async (ctx) => {
    const { chatAt, gate } = ctx;
    // The first turn of the run is answered, the second one strikes the limit at once.
    const two = await chatAt("codex");
    await words(ctx, two.id, "TURN-ONE", [["gate", "g"], ["say", "ok"]]);
    await gate.reached("g");
    await words(ctx, two.id, "TURN-TWO", [LIMIT.codex]);
    gate.open("g");
    const row = await parked(ctx, two.id);
    assert.ok(row.prompt.includes("TURN-TWO"));
    assert.equal(row.payload?.begun, undefined);
    await ctx.call("DELETE", `/api/chats/${two.id}/auto-continue`);

    // Begun earlier, now parked again before a word.
    const chat = await chatAt("codex");
    await words(ctx, chat.id, "BIG-TASK", [LIMIT.codex]);
    const first = await parked(ctx, chat.id);
    store.setPendingResume(chat.id, { ...first, payload: { ...first.payload, begun: true } });
    assert.equal(count((await goOn(ctx, chat.id, "BIG-TASK")).text, MARK), 1);
    assert.equal((await parked(ctx, chat.id)).payload?.begun, true, "still begun");
    assert.deepEqual(store.openHints(chat.id).map((h) => h.source), [LIMITED_TURN_SOURCE], "nobody has answered to it yet");
    assert.equal(count((await goOn(ctx, chat.id, "BIG-TASK")).text, MARK), 1);
    await parked(ctx, chat.id);
    await ctx.call("DELETE", `/api/chats/${chat.id}/auto-continue`);
    assert.deepEqual(store.openHints(chat.id), []);
  });
});

test("(5) (6) behind a foreign row the input carries it itself; a scheduled turn reads it", async () => {
  await withProviders(async ({ chatAt }) => {
    const chat = await chatAt("codex");
    const now = Date.now();
    const row = (prompt, begunNow) => ({ kind: "run", payload: waitPayload("user", [], { begun: begunNow }), prompt, provider: "codex", dueAt: now + 3_600_000, now });
    assert.equal(parkOrQueue(chat, row("FOREIGN", false)), true);
    assert.equal(parkOrQueue(chat, row("MINE\nmore", true)), false);
    assert.equal(parkOrQueue(chat, row("NOT-BEGUN", false)), false);
    const [mine, other] = pendingRunInputs.get(chat.id);
    assert.deepEqual([count(mine.prompt, LIMITED_TURN), mine.prompt.endsWith("MINE\nmore"), mine.display], [1, true, "MINE"]);
    assert.equal(other.prompt, "NOT-BEGUN");
    pendingRunInputs.delete(chat.id);
    store.clearRunInputs(chat.id);
    store.clearPendingResume(chat.id);
    earmarkLimited(chat.id);
    earmarkLimited(chat.id);
    assert.equal(count(hintPreamble(chat.id, { cause: "schedule" }).preamble, MARK), 1);
  });
});
