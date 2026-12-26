// A message nobody answered is not lost for the model. The turn failed at the provider before the model said a word: the message stands
// in the history, so the agent must know it in its next turn — unless the provider refused the message itself, then it is told that
// one is missing (runs/do-run.js withoutAnswer, providers/input-refused.js). Real server, faked providers (chat-tree-harness.mjs).
//
//   (1) every provider: the first turn of a chat fails with an overload — the next message goes into the same session, or with the
//       conversation as text; also the message that was queued meanwhile
//   (2) every provider: the same for the first message after a compaction (the summary still once) and in a fork
//   (3) the process dies without a word: after a compaction the next turn has summary and message; a session from before goes on with
//       the notice that a message may be missing
//   (4) refused (400): a CLI's session goes, the notice comes once, and the refused text is not sent again — also not as text of a
//       fork's history or of a session the CLI no longer has
//   (5) a Codex chat forked while its message is still unanswered: the fork knows it; a message is dropped only as part of the input
//       itself, however many it is made of
//   (6) what the providers' wordings mean
//
// Counter-tests (sabotage ⇒ red):
//   do-run.js withoutAnswer: withdraw for every failure                         => (1), (2)
//   do-run.js withoutAnswer: `keepSession(true)` out / `forkPending: 1` out     => (2) / (3)
//   do-run.js withoutAnswer: earmarkLostInput out                               => (3), (4)
//   do-run.js: no marker for a refused input / transcript.js: marker not read   => (4)
//   transcript.js rowsOfTheInput: `from` ignored                                => (3), (5)
//   queue.js: inputFrom not handed on                                           => (3), (5)
import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { isInputRefused } from "../electron/server/providers/input-refused.js";
import { buildTranscript } from "../electron/server/providers/transcript.js";
import { summaryMessage } from "../electron/server/runs/compaction-baseline.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const OVERLOAD = "API Error: 529 Overloaded";
const REFUSED = "API Error: 400 messages.0: content rejected";
const count = (text, part) => text.split(part).length - 1;
const words = (ctx, id, text, steps) => ctx.call("POST", `/api/chats/${id}/message`, { text: `${text} ${plan(steps)}` });
const turnOf = (ctx, word) => ctx.turns().findLast((t) => t.text.includes(word));
const row = (id) => { const c = store.getChat(id); return [Boolean(c.claudeSessionId), c.forkPending, c.contextSummary]; };
// The fake Claude knows only its own input; its session is the CLI's: resumed is known.
const knows = (ctx, t, word, session) => (t.p === "claude" && t.resume ? t.resume === session : t.sees.includes(word));

for (const p of PROVIDERS) {
  test(`(1) (2) ${p}: a message whose turn failed at the provider is still known in the next one`, async () => {
    await withProviders(async (ctx) => {
      const { call, chatAt, gate, waitForQuiet } = ctx;
      const failThenAsk = async (id, tag) => {
        await words(ctx, id, `TASK-${tag}`, [["fail", OVERLOAD]]);
        await waitForQuiet();
        const session = store.getChat(id).claudeSessionId;
        await words(ctx, id, `AGAIN-${tag}`, [["say", "ok"]]);
        await waitForQuiet();
        const t = turnOf(ctx, `AGAIN-${tag}`);
        assert.ok(knows(ctx, t, `TASK-${tag}`, session), `${tag}: ${t.text.slice(-400)}`);
        assert.ok(!t.text.includes('source="turn-lost"'), "nothing is missing");
        assert.deepEqual(row(id), [true, false, ""], tag);
        return t;
      };
      await failThenAsk((await chatAt(p)).id, "new");

      const queued = await chatAt(p);
      await words(ctx, queued.id, "TASK-queue", [["gate", "g"], [p === "claude" ? "failstay" : "fail", OVERLOAD]]); // the real Claude CLI stays, too
      await gate.reached("g");
      await words(ctx, queued.id, "AND-BLUE", [["say", "ok"]]);
      gate.open("g");
      await waitForQuiet();
      const t = turnOf(ctx, "AND-BLUE");
      assert.ok(p === "claude" ? t.pid === turnOf(ctx, "TASK-queue").pid : t.sees.includes("TASK-queue"), "the queued message follows in the same session");

      const compacted = await chatAt(p);
      store.addMessage(compacted.id, "user", "BEFORE-THE-MARK");
      store.addMessage(compacted.id, "meta", JSON.stringify({ compacted: true, at: Date.now(), summary: "SUMMARY-MARK" }));
      store.updateChat(compacted.id, { contextSummary: summaryMessage("SUMMARY-MARK") });
      const c = await failThenAsk(compacted.id, "compacted");
      if (p !== "claude") assert.equal(count(c.sees, "SUMMARY-MARK"), 1);

      const lead = await chatAt(p);
      await words(ctx, lead.id, "LEAD-WORD", [["say", "ok"]]);
      await waitForQuiet();
      const fork = (await call("POST", `/api/chats/${lead.id}/fork`, {})).body;
      const f = await failThenAsk(fork.id, "fork");
      if (p !== "claude") assert.ok(f.sees.includes("LEAD-WORD"));
    });
  });
}

test("(3) a process that dies without a word", async () => {
  await withProviders(async (ctx) => {
    const { chatAt, waitForQuiet } = ctx;
    for (const p of ["claude", "codex"]) {
      const chat = await chatAt(p);
      store.addMessage(chat.id, "meta", JSON.stringify({ compacted: true, at: Date.now(), summary: "SUMMARY-MARK" }));
      store.updateChat(chat.id, { contextSummary: summaryMessage("SUMMARY-MARK") });
      await words(ctx, chat.id, `DEAD-${p}`, [["die"]]);
      await waitForQuiet();
      await words(ctx, chat.id, `AFTER-${p}`, [["say", "ok"]]);
      await waitForQuiet();
      const t = turnOf(ctx, `AFTER-${p}`);
      assert.deepEqual([t.resume, count(t.sees, "SUMMARY-MARK"), count(t.sees, `DEAD-${p}`), count(t.sees, `AFTER-${p}`)], [null, 1, 1, 1], t.sees.slice(-600));

      const session = store.getChat(chat.id).claudeSessionId;
      await words(ctx, chat.id, `GONE-${p}`, [["die"]]);
      await waitForQuiet();
      await words(ctx, chat.id, `ON-${p}`, [["say", "ok"]]);
      await waitForQuiet();
      const on = turnOf(ctx, `ON-${p}`);
      assert.equal(on.resume, session);
      assert.match(on.text, /source="turn-lost"[\s\S]*may be missing here[\s\S]*cbase_agents_list/);
      await words(ctx, chat.id, `LAST-${p}`, [["say", "ok"]]);
      await waitForQuiet();
      assert.ok(!turnOf(ctx, `LAST-${p}`).text.includes('source="turn-lost"'), "once");
    }
  });
});

test("(4) an input the provider refused is not sent again, and the agent learns that it is missing", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, waitForQuiet } = ctx;
    for (const p of ["claude", "codex"]) {
      const chat = await chatAt(p);
      await words(ctx, chat.id, `POISON-${p}`, [["fail", REFUSED]]);
      await waitForQuiet();
      assert.deepEqual(row(chat.id), [false, false, ""]);
      await words(ctx, chat.id, `NEXT-${p}`, [["say", "ANSWER"]]);
      await waitForQuiet();
      const t = turnOf(ctx, `NEXT-${p}`);
      assert.deepEqual([t.resume, t.sees.includes(`POISON-${p}`)], [null, false]);
      assert.match(t.text, /source="turn-lost"[\s\S]*the provider refused it/);
      assert.ok(!(await call("GET", `/api/chats/${chat.id}/log`)).body.some((r) => r.role === "input"), "the marker is nothing for the person");

      // The history as text: a fork without a session, and its own first message refused.
      store.updateChat(chat.id, { claudeSessionId: null, forkPending: 1 });
      await words(ctx, chat.id, `SECOND-POISON-${p}`, [["fail", REFUSED]]);
      await waitForQuiet();
      await words(ctx, chat.id, `CLEAN-${p}`, [["say", "ok"]]);
      await waitForQuiet();
      const clean = turnOf(ctx, `CLEAN-${p}`);
      assert.deepEqual([clean.sees.includes("POISON"), clean.sees.includes(`NEXT-${p}`), clean.sees.includes("ANSWER")], [false, true, true]);
    }
  });
});

test("(5) a message that is still unanswered when the chat is forked", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, gate, waitForQuiet, waitForTruthy } = ctx;
    const lead = await chatAt("codex");
    await words(ctx, lead.id, "FIRST", [["say", "ok"]]);
    await waitForQuiet();
    await words(ctx, lead.id, "MAKE-IT-RED", [["gate", "g"], ["say", "ok"]]);
    await gate.reached("g");
    const fork = (await call("POST", `/api/chats/${lead.id}/fork`, {})).body;
    await words(ctx, fork.id, "WHICH-COLOUR", [["gate", "h"], ["fail", OVERLOAD]]);
    await gate.reached("h");
    const t = turnOf(ctx, "WHICH-COLOUR");
    assert.deepEqual([t.resume, count(t.sees, "FIRST"), count(t.sees, "MAKE-IT-RED"), count(t.sees, "WHICH-COLOUR")], [null, 1, 1, 1]);
    // Two messages in one input: neither stands in the history in front of it as well.
    store.updateChat(fork.id, { claudeSessionId: null });
    await words(ctx, fork.id, "BUNDLE-ONE", []);
    await words(ctx, fork.id, "BUNDLE-TWO", [["say", "ok"]]);
    gate.open("h");
    await waitForTruthy(() => turnOf(ctx, "BUNDLE-TWO"), "the bundle");
    gate.open("g");
    await waitForQuiet();
    const b = turnOf(ctx, "BUNDLE-TWO");
    assert.deepEqual([count(b.text, "BUNDLE-ONE"), count(b.text, "BUNDLE-TWO")], [1, 1]);
  });
  const rows = [{ id: 1, role: "user", text: "A" }, { id: 2, role: "user", text: "B" }, { id: 3, role: "user", text: "C" }];
  const texts = (o) => buildTranscript(rows, o).map((m) => m.content);
  assert.deepEqual([texts({}), texts({ inputFrom: 2 }), texts({ inputFrom: 9 })], [[], ["A"], ["A", "B", "C"]]);
});

test("(6) which wordings refuse the input", () => {
  for (const t of [REFUSED, "Prompt is too long", 'unexpected status 400 Bad Request: {"error":{"type":"invalid_request_error"}}', '{"type":"error","status":400,"error":{"message":"Invalid value"}}',
    "Error: turn/start failed: Input exceeds the maximum length of 1048576 characters.", "API Error: 413 Request too large", "something nobody has ever read"]) assert.equal(isInputRefused(t), true, t);
  for (const t of ["", OVERLOAD, 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', "API Error: Connection error.", "Invalid API key · Please run /login",
    "stream disconnected before completion: error sending request", "exceeded retry limit, last status: 429 Too Many Requests", "unexpected status 503 Service Unavailable", "Failed to authenticate. API Error: 401",
    'unexpected status 400 Bad Request: {"detail":"The \'gpt-x\' model is not supported when using Codex with a ChatGPT account."}', "We're currently experiencing high demand"]) assert.equal(isInputRefused(t), false, t);
});
