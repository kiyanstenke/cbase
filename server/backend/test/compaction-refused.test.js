// cbase's own compaction leaves out what the provider refused: sent along, it would be refused again, and the chat could never be compacted (runs/post-run.js
// compactChatContext). In its place stands the line every other history that goes out as text has there (providers/transcript.js refusedRows).
// Real server; the providers take no request that holds a refused word anywhere, a compaction included (chat-tree-harness.mjs).
//
//   (1) /compact behind a refused message; the next refusal is the first of a row again
//   (2) a turn refused in its middle: nothing of it in the request, in the transcript file, or beside the summary (its task list, its files)
//   (3) the automatic compaction, behind the turn that was answered without the refused message
//   (4) the change to another provider: the old one writes the summary
//   (6) /clear behind a refused message: the next refusal is the first of a row again, and nothing of the conversation before is told of
//   (5) a history the provider refused as a whole: the summary knows that something is missing
//
// Counter-tests (sabotage => red):
//   post-run.js: the section read without its markers                      => (1) to (4)
//   post-run.js: `withoutRefused` not passed                               => (1), (2), (4) openrouter
//   post-run.js: the open markers not closed                               => (1)
//   post-run.js clearChatContext: the open markers not closed              => (6)
//   post-run.js: files of the refused turn kept                            => (2)
//   after-compaction.js: the task list of the refused turn kept            => (2)
//   post-run.js: without `lostBefore`                                      => (5)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { REFUSED_NOTE, REFUSED_TURN_NOTE } from "../electron/server/providers/transcript.js";
import { lostHistoryNote } from "../electron/server/runs/fork-history.js";
import { compactChatContext } from "../electron/server/runs/post-run.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const BAD = "NOT-THIS-WORD", REFUSE = ["refuse", BAD];
const say = (word) => [["say", word]];
const counts = (text, ...parts) => parts.map((part) => text.split(part).length - 1);
const answers = (id) => store.listMessages(id).filter((r) => r.role === "assistant").map((r) => r.text);
const markOf = (id) => store.messagesOf(id, ["meta"]).map((r) => JSON.parse(r.text)).findLast((m) => m.compacted);

const scene = (fn) => withProviders(async (ctx) => {
  const send = async (id, words, steps) => {
    const n = ctx.turns().length;
    await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
    await ctx.waitForQuiet();
    return ctx.turns().slice(n);
  };
  const compact = async (id) => {
    const r = await ctx.call("POST", `/api/chats/${id}/compact`, {});
    assert.deepEqual([r.status, r.body.ok], [200, true], JSON.stringify(r.body));
  };
  /** A chat with an answered turn and a message the provider refused behind it. */
  const refusedOnce = async (p) => {
    const { id } = await ctx.chatAt(p);
    await send(id, "OPENING", say("FIRST-ANSWER"));
    await send(id, `${BAD} LOST-MESSAGE`, [REFUSE]);
    return id;
  };
  await fn({ ...ctx, send, compact, refusedOnce });
});

for (const p of PROVIDERS) {
  test(`(1) ${p}: /compact behind a message the provider refused`, () => scene(async ({ send, compact, compactions, refusedOnce }) => {
    const id = await refusedOnce(p);
    await compact(id);
    const asked = compactions();
    assert.deepEqual(asked.map((c) => c.p), [p]);
    // The kept round is not in the request; both together are the conversation.
    const { keep = "", transcript } = markOf(id);
    for (const all of [asked[0].text + keep, fs.readFileSync(transcript, "utf8")]) {
      assert.deepEqual(counts(all, "OPENING", "FIRST-ANSWER", REFUSED_NOTE, "LOST-MESSAGE", "API Error"), [1, 1, 1, 0, 0], all.slice(-2500));
    }
    assert.equal((await send(id, `${BAD} ALSO-LOST`, [REFUSE])).length, 1, "the row ended with the session that had the first one");
    const t = (await send(id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answers(id).at(-1), ...counts(t.sees, "SUMMARY", "LOST-MESSAGE")], ["ANSWER", 1, 0], t.sees.slice(-2500));
  }));

  test(`(2) ${p}: /compact behind a turn that was refused in its middle`, () => scene(async ({ chatAt, root, gate, call, send, compact, compactions, waitForQuiet }) => {
    const { id } = await chatAt(p);
    await send(id, "OPENING", say("FIRST-ANSWER"));
    await call("POST", `/api/chats/${id}/message`, { text: `MID-MESSAGE ${plan([["text", "BEGUN-WORK"], ["tool", "cbase_agents_list", {}], ["gate", "g"], ["reject", "400 content rejected"]])}` });
    await gate.reached("g");
    // Calls the fakes do not make, or do not report, as the turn would have stored them.
    for (const [call, name, input] of [["f", "Read", { file_path: `/w/${BAD}.md` }], ["l", "mcp__cbase__cbase_task_list", { tasks: [{ content: `STEP ${BAD}`, status: "in_progress" }] }]]) {
      store.addMessage(id, "tool", JSON.stringify({ id: call, name, input }));
      store.addMessage(id, "tool_result", JSON.stringify({ id: call, result: BAD }));
    }
    gate.open("g");
    await waitForQuiet();
    assert.deepEqual(store.openRefusals(id).map((r) => r.begun), [true]);
    fs.appendFileSync(path.join(root, "refused-words.jsonl"), `${JSON.stringify(REFUSE)}\n`);
    await compact(id);
    const { keep = "", transcript, attachments } = markOf(id);
    for (const all of [compactions()[0].text + keep, fs.readFileSync(transcript, "utf8")]) {
      assert.deepEqual(counts(all, "OPENING", REFUSED_TURN_NOTE, "MID-MESSAGE", "BEGUN-WORK", BAD), [1, 1, 0, 0, 0], all.slice(-2500));
    }
    assert.deepEqual(attachments.files, []);
    const made = await send(id, "HARMLESS", say("ANSWER"));
    assert.deepEqual([made.length, answers(id).at(-1), ...counts(made[0].sees, "SUMMARY", BAD)], [1, "ANSWER", 1, 0], made[0].sees.slice(-2500));
  }));

  test(`(3) ${p}: the automatic compaction`, () => scene(async ({ call, send, compactions, refusedOnce }) => {
    const id = await refusedOnce(p);
    // The fakes of Codex and OpenRouter report a small context of their own: there it is asked for.
    if (p === "claude") {
      await call("PATCH", `/api/chats/${id}`, { autocompact: 50 });
      store.updateChat(id, { contextTokens: 9_000_000 });
    }
    await send(id, "HARMLESS", say("ANSWER"));
    assert.equal(answers(id).at(-1), "ANSWER");
    if (p !== "claude") await compactChatContext(store.getChat(id), { auto: true, percent: 50 });
    assert.equal(markOf(id)?.auto, true, "compacted");
    assert.deepEqual(counts(compactions().at(-1).text, "OPENING", "HARMLESS", REFUSED_NOTE, "LOST-MESSAGE"), [1, 1, 1, 0]);
  }));

  test(`(4) ${p}: the summary at a provider switch`, () => scene(async ({ call, send, compactions, refusedOnce }) => {
    const id = await refusedOnce(p), other = p === "codex" ? "claude" : "codex";
    const r = await call("POST", `/api/chats/${id}/provider-switch`, { provider: other, model: MODEL[other].split("::")[1] });
    assert.deepEqual([r.status, r.body.compacted, store.getChat(id).provider], [200, true, other], JSON.stringify(r.body));
    assert.deepEqual(compactions().map((c) => c.p), [p], "the old provider could write it");
    const [t, ...more] = await send(id, "HARMLESS", say("ANSWER"));
    assert.deepEqual([t.p, more.length, answers(id).at(-1), ...counts(t.sees, "SUMMARY", "LOST-MESSAGE")], [other, 0, "ANSWER", 1, 0], t.sees.slice(-2500));
  }));

  test(`(6) ${p}: /clear behind a message the provider refused`, () => scene(async ({ call, send, refusedOnce }) => {
    const id = await refusedOnce(p), notices = () => store.messagesOf(id, ["hint"]).map((r) => r.text);
    assert.deepEqual([store.openRefusals(id).length, (await call("POST", `/api/chats/${id}/clear`, {})).body.ok, store.openRefusals(id).length], [1, true, 0]);
    const before = notices().length, n = (await send(id, `${BAD} ALSO-LOST`, [REFUSE])).length;
    assert.deepEqual([n, notices().slice(before).map((t) => t.includes("content rejected"))], [1, [true]], "one request, and only its refusal is told: nothing is given up");
    const t = (await send(id, "HARMLESS", say("ANSWER"))).at(-1);
    assert.deepEqual([answers(id).at(-1), ...counts(t.sees, "OPENING", "LOST-MESSAGE")], ["ANSWER", 0, 0], t.sees.slice(-2500));
  }));

  test(`(5) ${p}: /compact where the history before was refused as a whole`, () => scene(async ({ chatAt, root, send, compact, compactions }) => {
    const { id } = await chatAt(p);
    await send(id, "OLD-WORD", say("FIRST-ANSWER"));
    fs.appendFileSync(path.join(root, "refused-words.jsonl"), `${JSON.stringify(["refuse", "OLD-WORD"])}\n`);
    await send(id, "HARMLESS-ONE", say("x"));
    await send(id, "HARMLESS-TWO", say("ANSWER-TWO"));
    await send(id, "HARMLESS-THREE", say("ANSWER-THREE"));
    assert.equal(answers(id).at(-1), "ANSWER-THREE");
    await compact(id);
    assert.deepEqual(counts(compactions()[0].text, lostHistoryNote(id), "HARMLESS-TWO", "OLD-WORD"), [1, 1, 0], compactions()[0].text.slice(-2500));
  }));
}
