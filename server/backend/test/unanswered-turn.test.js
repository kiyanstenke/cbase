// A message nobody answered is not lost for the model. The turn failed at the provider before the model said a word: the message stands
// in the history, so the agent must know it in its next turn — unless the provider refused the message itself, then it is told that
// one is missing (runs/turn-session.js withoutAnswer, providers/input-refused.js). Real server, faked providers (chat-tree-harness.mjs).
//
//   (1) every provider: the first turn of a chat fails with an overload — the next message goes into the same session, or with the
//       conversation as text; also the message that was queued meanwhile
//   (2) every provider: the same for the first message after a compaction (the summary still once) and in a fork
//   (3) the process dies without a word: after a compaction the next turn has summary and message; a session from before goes on with
//       the notice that a message may be missing — also where a later turn of the same process died
//   (4) refused (400) in a chat without a session (one that had answers: turn-refused-session.test.js): the new session goes, the notice comes once, and the refused text is not sent again — also not as text of a
//       fork's history or of a session the CLI no longer has
//   (5) a Codex chat forked while its message is still unanswered: the fork knows it; a message is dropped only as part of the input
//       itself, however many it is made of
//   (6) what the providers' wordings mean
//   (7) stopped, or stopped for the next message, before the CLI has named its session; a fork stopped before its first word
//   (8) every provider: the start itself throws (a project out of order: project-lock.test.js (7))
//   (9) what else stood in front of a lost input (runs/hints.js) comes again, but not what spoke of that input; a second refusal in a row
//       drops it, and says itself again
//   (10) a Claude chat without a session is forked: the fork gets the conversation as text
//
// Counter-tests (sabotage ⇒ red):
//   turn-session.js withoutAnswer: withdraw for every failure                         => (1), (2)
//   turn-session.js withoutAnswer: `keep(true)` out / `forkPending: 1` out     => (2) / (3)
//   turn-session.js withoutAnswer: earmarkLostInput out                               => (3), (4)
//   do-run.js: inputLost for a later turn out                                   => (3)
//   turn-session.js refused: no marker / transcript.js: marker not read         => (4)
//   transcript.js rowsOfTheInput: `from` ignored                                => (3), (5)
//   queue.js: inputFrom not handed on                                           => (3), (5)
//   do-run.js endAborted / the catch: inputLost out                             => (7), (10) / (8)
//   do-run.js finally: the hints always consumed                                => (8), (9)
//   hints.js earmarkLostInput: none while one is open                           => (9)
//   input-lost.js: withdrawHints out / do-run.js endAborted: withdrawHints out   => (9) / (7)
//   turn-session.js withoutAnswer: the hints kept after every refusal                 => (9)
//   fork.js: `parent.forkPending` out                                           => (10)
//   input-refused.js: content_filter out of FILTER / the server's wordings out of SOUND / SETTING not asked => (6)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { inputRefusedStated, isInputRefused } from "../electron/server/providers/input-refused.js";
import { buildTranscript } from "../electron/server/providers/transcript.js";
import { summaryMessage } from "../electron/server/runs/compaction-baseline.js";
import { depositHint, earmarkRestart } from "../electron/server/runs/hints.js";
import { registerRunKind, runKindDefault } from "../electron/server/runs/hooks.js";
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
    const { chatAt, gate, waitForQuiet } = ctx;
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

      await words(ctx, chat.id, `ANSWERED-${p}`, [["gate", p], ["say", "ok"]]);
      await gate.reached(p);
      await words(ctx, chat.id, `LATER-${p}`, [["die"]]);
      gate.open(p);
      await waitForQuiet();
      await words(ctx, chat.id, `THEN-${p}`, [["say", "ok"]]);
      await waitForQuiet();
      assert.equal(count(turnOf(ctx, `THEN-${p}`).text, 'source="turn-lost"'), 1);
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
    "Error: turn/start failed: Input exceeds the maximum length of 1048576 characters.", "API Error: 413 Request too large", "400 Bad Request", "API Error: 400 This model does not support image input.", "something nobody has ever read",
    "stream disconnected before completion: Incomplete response returned, reason: content_filter",
    'HTTP 403 Forbidden — {"error":{"code":403,"message":"Provider returned error","metadata":{"reasons":["violence"],"flagged_input":"..."}}}', 'HTTP 403 Forbidden — {"error":{"message":"No","metadata":{"error_type":"content_policy_violation"}}}', "HTTP 403 Forbidden — Request blocked: prompt injection patterns detected"]) assert.equal(isInputRefused(t), true, t);
  for (const t of ["", OVERLOAD, 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', "API Error: Connection error.", "Invalid API key · Please run /login",
    "stream disconnected before completion: error sending request", "exceeded retry limit, last status: 429 Too Many Requests", "unexpected status 503 Service Unavailable", "Failed to authenticate. API Error: 401",
    'unexpected status 400 Bad Request: {"detail":"The \'gpt-x\' model is not supported when using Codex with a ChatGPT account."}', "We're currently experiencing high demand", "Reconnecting... 2/5",
    "HTTP 403 Forbidden — {\"error\":{\"message\":\"Key has no access\"}}", "API Error: 400 This organization has been disabled.", "503 upstream gone", 'API Error: 400 {"error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the API."}}', "Quota exceeded. Check your plan and billing details.", "API Error: Request was aborted.", "The 'gpt-x' model requires a newer version of Codex.",
    "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.", "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.",
    "Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again.", "API Error: 400 This model does not support the effort parameter.", "No space left on device (os error 28)",
    "No conversation found with session ID: 1", "thread/resume failed: no rollout found for thread id 1 (code -32600)", "required MCP servers failed to initialize: cbase", "Reached maximum budget ($5)", "Unknown error",
    "The server had an error while processing your request. Sorry about that!", "A server error occurred. Please try again.", "Service temporarily unavailable, please try again", "Claude Code is temporarily unavailable. Please try again later.",
    "terminated", "other side closed", "Provider disconnected unexpectedly", "API Error: Response stalled mid-stream", "Your account does not have access to Claude Code. Please contact your administrator.", "User not found.",
    'unexpected status 400 Bad Request: {"error":{"message":"Unsupported parameter: \'reasoning.summary\' is not supported","code":"unsupported_parameter"}}',
    '{"error":{"message":"Unsupported value: \'xhigh\' is not supported. Supported values are: low","type":"invalid_request_error","code":"unsupported_value"}}']) assert.equal(isInputRefused(t), false, t);
  // What the provider says, and what is only taken for a refusal because nobody knows the words: such a failure may pass, so it gives nothing up for good.
  for (const t of [REFUSED, "Prompt is too long", '{"type":"error","status":400,"error":{"message":"Invalid value"}}', "API Error: 413 Request too large", "400 Bad Request", '{"error":{"type":"invalid_request_error","message":"No"}}',
    "API Error: Claude Code is unable to respond to this request, which appears to violate our Usage Policy", "HTTP 403 Forbidden — Request blocked: prompt injection patterns detected", 'HTTP 400 Bad Request — {"error":{"message":"Unsupported value: \'input_image\'","code":"unsupported_value"}}',
    'HTTP 400 Bad Request — {"error":{"message":"Provider returned error","code":400,"metadata":{"raw":"messages.3: invalid content"}}}']) assert.equal(inputRefusedStated(t), true, t);
  for (const t of ["", OVERLOAD, "something nobody has ever read", "API Error: The response was empty.", 'HTTP 400 Bad Request — {"error":{"message":"Provider returned error"}}', 'HTTP 400 Bad Request — {"error":{"message":"Provider returned error","code":400,"metadata":{"raw":""}}}']) assert.equal(inputRefusedStated(t), false, t);
});

const LOST = 'source="turn-lost"';
/** A message whose CLI stands before its first word. */
const held = async (ctx, id, text) => {
  const hold = path.join(ctx.root, "hold-start");
  for (const f of ["start", "start.waiting"]) fs.rmSync(path.join(ctx.root, "gates", f), { force: true });
  fs.writeFileSync(hold, "");
  await words(ctx, id, text, [["say", "ok"]]);
  await ctx.gate.reached("start");
  fs.rmSync(hold);
};

for (const p of ["claude", "codex"]) {
  test(`(7) ${p}: a turn stopped before its session is known`, async () => {
    await withProviders(async (ctx) => {
      const { call, chatAt, waitForQuiet } = ctx;
      for (const how of ["stop", "control"]) {
        const chat = await chatAt(p);
        for (const [message, next] of [[`EARLY-${how}`, `NEXT-${how}`], [`LATER-${how}`, `LAST-${how}`]]) {
          await held(ctx, chat.id, message);
          if (how === "control") await words(ctx, chat.id, next, [["say", "ok"]]);
          assert.equal((await call("POST", `/api/chats/${chat.id}/${how}`, {})).status, 200);
          await waitForQuiet();
          if (how === "stop") await words(ctx, chat.id, next, [["say", "ok"]]);
          await waitForQuiet();
          const t = turnOf(ctx, next);
          assert.equal(count(t.text, 'source="turn-stopped"'), 1);
          if (message.startsWith("EARLY")) assert.deepEqual([t.resume, count(t.sees, message), t.text.includes(LOST)], [null, 1, false], t.sees.slice(-900));
          else assert.deepEqual([Boolean(t.resume), t.text.includes(LOST)], [true, true], t.text.slice(-900));
        }
      }
      const twice = await chatAt(p);
      for (const w of ["ONE", "TWO"]) {
        await held(ctx, twice.id, `${w}-STOPPED`);
        await call("POST", `/api/chats/${twice.id}/stop`, {});
        await waitForQuiet();
      }
      await words(ctx, twice.id, "THEN", [["say", "ok"]]);
      await waitForQuiet();
      const then = turnOf(ctx, "THEN");
      assert.deepEqual(["ONE-STOPPED", "TWO-STOPPED", 'source="turn-stopped"'].map((w) => count(then.sees, w)), [1, 1, 1]);
      // Once the session is there, it has the message: nothing is said to be missing. A fork begins again at its source, without it.
      const chat = await chatAt(p);
      await words(ctx, chat.id, "ZERO", [["say", "ok"]]);
      await waitForQuiet();
      const fork = (await call("POST", `/api/chats/${chat.id}/fork`, {})).body;
      for (const [id, missing] of [[chat.id, false], [fork.id, p === "claude"]]) {
        await words(ctx, id, `HALF-${missing}`, [["gate", id]]);
        await ctx.gate.reached(id);
        await call("POST", `/api/chats/${id}/stop`, {});
        await waitForQuiet();
        await words(ctx, id, `ON-${id}`, [["say", "ok"]]);
        await waitForQuiet();
        const t = turnOf(ctx, `ON-${id}`);
        assert.equal(t.text.includes(LOST), missing);
        if (p === "codex") assert.ok(t.sees.includes(`HALF-${missing}`));
      }
    });
  });
}

for (const p of PROVIDERS) {
  test(`(8) ${p}: a turn that never started`, async () => {
    await withProviders(async (ctx) => {
      const { chatAt, waitForQuiet } = ctx;
      const chat = await chatAt(p);
      let full = true;
      registerRunKind(`test-full-${chat.id}`, (c) => { if (full) throw new Error("no space left on device"); return runKindDefault(c); }, { detects: (c) => c.id === chat.id });
      depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
      for (const [message, next] of [["FIRST-WORD", "SECOND-WORD"], ["THIRD-WORD", "FOURTH-WORD"]]) {
        full = true;
        await words(ctx, chat.id, message, [["say", "ok"]]);
        await waitForQuiet();
        assert.ok(!turnOf(ctx, message), "nothing reached the model");
        full = false;
        await words(ctx, chat.id, next, [["say", "ok"]]);
        await waitForQuiet();
        const t = turnOf(ctx, next);
        const known = message === "FIRST-WORD" || p === "openrouter"; // as text, or in the look-back
        assert.deepEqual([t.sees.includes(message), t.text.includes(LOST)], [known, !known], t.text.slice(-900));
        assert.equal(t.text.includes("WORTH-KNOWING"), message === "FIRST-WORD", "read once, by the first turn that ran");
      }
    });
  });
}

test("(9) what stood in front of a lost input comes again", async () => {
  await withProviders(async (ctx) => {
    const { chatAt, waitForQuiet } = ctx;
    const next = async (id, text, steps) => { await words(ctx, id, text, steps); await waitForQuiet(); const t = turnOf(ctx, text).text; return [count(t, LOST), t.includes("WORTH-KNOWING")]; };
    for (const p of ["claude", "codex"]) {
      const chat = await chatAt(p);
      depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
      assert.deepEqual(await next(chat.id, `ONE-${p}`, [["fail", REFUSED]]), [0, true]);
      assert.deepEqual(await next(chat.id, `TWO-${p}`, [["fail", REFUSED]]), [1, true]);
      assert.deepEqual(await next(chat.id, `THREE-${p}`, [["say", "ok"]]), [1, false], "it may be what was refused; that messages are missing is still said");
      assert.deepEqual(await next(chat.id, `FOUR-${p}`, [["die"]]), [0, false]);
      depositHint(chat.id, "WORTH-KNOWING", { source: "monitor" });
      earmarkRestart(chat.id);
      assert.deepEqual(await next(chat.id, `FIVE-${p}`, [["die"]]), [1, true]);
      assert.deepEqual(await next(chat.id, `SIX-${p}`, [["say", "ok"]]), [1, true]);
      assert.deepEqual(["FIVE", "SIX"].map((w) => turnOf(ctx, `${w}-${p}`).text.includes('source="turn-restarted"')), [true, false], "that spoke of the lost input");
      assert.deepEqual(store.openHints(chat.id), []);
    }
  });
});

test("(10) a Claude chat without a session is forked", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, waitForQuiet } = ctx;
    const chat = await chatAt("claude");
    await held(ctx, chat.id, "ONLY-IN-THE-CHAT");
    await call("POST", `/api/chats/${chat.id}/stop`, {});
    await waitForQuiet();
    const fork = (await call("POST", `/api/chats/${chat.id}/fork`, {})).body;
    await words(ctx, fork.id, "IN-THE-FORK", [["say", "ok"]]);
    await waitForQuiet();
    assert.equal(count(turnOf(ctx, "IN-THE-FORK").sees, "ONLY-IN-THE-CHAT"), 1);
  });
});
