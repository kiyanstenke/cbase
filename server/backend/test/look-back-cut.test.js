// The loop engine's memory is a look-back of limited length (providers/transcript.js transcriptBudgetChars). What no longer fits drops out at
// the front — the model must be told, must know where the rest is, and must not lose what the whole conversation stands on.
//
//   (1) the note about the cut stands there whatever message the rest begins with, never without a cut
//   (2) the cut moves in steps: between two of them every request begins with the bytes of the one before (prompt cache)
//   (3) a long chat after a compaction: the summary and the way to the full transcript stay in front, once; the note names how many messages
//       are missing and how to read them; the next turn continues the same prefix
//   (4) without a compaction, and for a subagent of the type "fork"
//   (5) a subagent with a long history of its own keeps its task
//
// Counter-tests (sabotage ⇒ red):
//   transcript.js: the note only if the rest begins with an answer             => (1) (5)
//   transcript.js: the step is 1 / the step also with a budget of its own      => (2)
//   transcript.js: keepFirst ignored                                           => (5)
//   fork-history.js lookBack: no summary / always the summary                  => (3)
//   fork-history.js lookBack: no note                                          => (3) (4)
//   do-run.js: buildEngineTranscript instead of lookBack                       => (3) (4)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { CONTINUATION_ROW, buildTranscript, transcriptBudgetChars } from "../electron/server/providers/transcript.js";
import { summaryMessage } from "../electron/server/runs/compaction-baseline.js";
import { MODEL, plan, withProviders } from "./chat-tree-harness.mjs";

const count = (text, part) => text.split(part).length - 1;
const say = (word) => [["say", word]];
const MISSING = /\[cbase — the (\d+) oldest messages of this conversation do not fit/;
/** `n` rounds of question and answer, 20,000 characters each. */
const talk = (n) => Array.from({ length: n }, (_, i) => [{ role: "user", text: `question ${i} ${"q".repeat(10_000)}` }, { role: "assistant", text: `answer ${i} ${"a".repeat(10_000)}` }]).flat();
const fill = (chatId, n) => { for (const r of talk(n)) store.addMessage(chatId, r.role, r.text); };

test("(1) the note stands there after every cut, and only then", () => {
  const build = (rows) => buildTranscript(rows, { contextWindow: 1000, dropTrailingUser: false });
  const seen = new Set();
  for (const n of [10, 11, 12, 13]) for (const rows of [talk(n), talk(n).slice(0, -1)]) {
    const out = build(rows);
    assert.ok(out.omitted > 0);
    assert.equal(out[0].content, CONTINUATION_ROW);
    assert.equal(out.filter((m) => m.content === CONTINUATION_ROW).length, 1);
    seen.add(out[1].role);
  }
  assert.ok(seen.has("user"), "also before a message of the person");
  assert.deepEqual([build(talk(2)).omitted, build(talk(2))[0].content.slice(0, 10)], [0, "question 0"]);
});

test("(2) between two steps the cut stays where it is", () => {
  const rows = talk(60);
  const budget = transcriptBudgetChars(0);
  const cuts = [];
  for (let n = 24; n <= rows.length; n += 2) {
    const out = buildTranscript(rows.slice(0, n), { dropTrailingUser: false });
    const size = out.reduce((k, m) => k + m.content.length, 0);
    assert.ok(size <= budget + CONTINUATION_ROW.length && size > budget * 0.65, `${n} rows: ${size} of ${budget}`);
    cuts.push(out.omitted);
  }
  assert.ok(new Set(cuts).size <= cuts.length / 2, `moves rarely: ${cuts}`);
  // For a budget of its own (a fork, one input) every character counts.
  const own = buildTranscript(rows, { budgetChars: budget, dropTrailingUser: false });
  assert.ok(own.reduce((k, m) => k + m.content.length, 0) > budget * 0.9);
});

test("(3) a long chat after a compaction keeps the summary in front, and says what is missing", async () => {
  await withProviders(async ({ chatAt, write, turns, waitForQuiet }) => {
    const c = await chatAt("openrouter");
    const mark = { summary: "THE-SUMMARY", transcript: "/x/compactions/1.txt" };
    store.recordCompaction(c.id, { contextSummary: summaryMessage(mark.summary, { transcript: mark.transcript }), claudeSessionId: null, contextTokens: 0 }, { compacted: true, at: Date.now(), ...mark });
    const turn = async (word) => { await write(c.id, say(word)); await waitForQuiet(); return turns().at(-1); };
    const said = (t) => ["THE-SUMMARY", "/x/compactions/1.txt"].map((w) => count(t.sees, w));
    assert.deepEqual(said(await turn("FIRST")), [1, 1]);
    const short = await turn("SHORT");
    assert.deepEqual([said(short), MISSING.test(short.sees)], [[1, 1], false], "in the look-back, once");

    fill(c.id, 14);
    const long = await turn("LONG");
    assert.deepEqual(said(long), [1, 1]);
    assert.ok(long.sees.includes("answer 13") && !long.sees.includes("question 0 "));
    const n = MISSING.exec(long.sees);
    assert.ok(Number(n?.[1]) > 4, String(n?.[0]));
    assert.match(long.sees, new RegExp(`cbase_agents_list, view 'chat', chatId "${c.id}"`));
    assert.ok(long.sees.indexOf("THE-SUMMARY") < n.index && n.index < long.sees.indexOf("answer 13"), "in front of the rest");
    const next = await turn("NEXT");
    assert.ok(next.sees.startsWith(long.sees), "the next turn goes on with the same prefix");
    assert.deepEqual(said(next), [1, 1]);
  });
});

test("(4) without a compaction, and for a subagent that inherits the conversation", async () => {
  await withProviders(async ({ chatAt, write, turns, waitForQuiet }) => {
    const c = await chatAt("openrouter");
    fill(c.id, 14);
    await write(c.id, [["tool", "cbase_agent", { description: "look", prompt: "SUB-TASK", subagent_type: "fork", model: MODEL.openrouter, run_in_background: false }], ["say", "x"]]);
    await waitForQuiet();
    const sub = turns().find((t) => t.sub), main = turns().find((t) => !t.sub);
    for (const t of [main, sub]) {
      assert.match(t.sees, MISSING);
      assert.equal(count(t.sees, CONTINUATION_ROW), 0, "said once");
      assert.match(t.sees, new RegExp(`chatId "${c.id}"`));
    }
  });
});

test("(5) a subagent with a long history of its own keeps its task", async () => {
  await withProviders(async ({ chatAt, write, turns, calls, waitForQuiet }) => {
    const c = await chatAt("claude");
    await write(c.id, [["tool", "cbase_agent", { description: "look", name: "long", prompt: "SUB-TASK", model: MODEL.openrouter, run_in_background: false }], ["say", "x"]]);
    await waitForQuiet();
    for (let i = 0; i < 7; i++) {
      await write(c.id, [["send", "long", `more ${i} ${"m".repeat(39_000)}`], ["say", "x"]]);
      await waitForQuiet();
      assert.equal(calls().at(-1).error, false, calls().at(-1).text.slice(0, 300));
    }
    const last = turns().filter((t) => t.sub).at(-1);
    assert.ok(last.text.includes("more 6") && !last.sees.includes("more 0 "), "its beginning was cut");
    assert.deepEqual([count(last.sees, "SUB-TASK"), count(last.sees, CONTINUATION_ROW)], [1, 1]);
    assert.ok(last.sees.indexOf("SUB-TASK") < last.sees.indexOf(CONTINUATION_ROW));
  });
});
