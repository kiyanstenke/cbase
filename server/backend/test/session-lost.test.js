// The provider no longer has the session of a chat (an old one cleaned up, a home restored from a backup, a moved folder): the turn goes on
// without it — with the conversation as text in its input, as in a fork (runs/fork-history.js), and the person is told.
//
//   (1) the turn that finds it gone carries what was said and done, once, its own message behind it; a row says so; the next turn goes on in
//       the new session without the text. The chat's child chats and the pinned rules of its board are told again, once: digests are no rows
//   (2) after a compaction the summary comes along
//   (3) the repeated turn ends before any answer (a crash, a usage limit): the one after it still begins with the conversation
//   (4) a subagent whose own session is gone: its follow-up runs, with its own task and report as text
//   (5) a subagent of the loop engine has no session: a follow-up replays its first input byte-equal, its date line included
//
// Counter-tests (sabotage in runs/do-run.js ⇒ red):
//   the retry without `forkPending`                                    => (1) (2) (3)
//   `forkPending: 1` only in the retry, not on the chat                => (3)
//   no `summaryBefore`                                                 => (2)
//   the row only in the project container                              => (1)
//   the retry without `treeForgotten`                                  => (1)
//   agent-runtime.js: no second attempt after `sessionMissing`; agents.js: the text not in front of the input  => (4)
//   engine.js: `cbase_input` only at depth 0; agent-runtime.js: `sentAs` not read                             => (5)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { sessionLostText } from "../electron/server/runs/session-location.js";
import { MODEL, plan, withProviders } from "./chat-tree-harness.mjs";

const count = (text, part) => text.split(part).length - 1;
const FENCE = "<cbase-history>";
const say = (word) => [["say", word]];
const LIMIT = "You've hit your session limit. Try again in 2 hours.";

/** The CLIs keep their sessions in the test's folder; `forget()` deletes every one of them. */
const withSessions = (fn) => withProviders(async (ctx) => {
  const prior = process.env.CLAUDE_CONFIG_DIR;
  const claude = path.join(ctx.root, "claude-home");
  process.env.CLAUDE_CONFIG_DIR = claude;
  const forget = (sid = "") => {
    const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f)).filter((f) => f.includes(sid)) : []);
    const all = [...files(path.join(claude, "projects")), ...files(path.join(process.env.CODEX_HOME, "sessions"))];
    assert.ok(all.length, "there was a session");
    for (const f of all) fs.rmSync(f);
  };
  try { await fn({ ...ctx, forget }); }
  finally { if (prior === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prior; }
});
const hints = (id) => store.listMessages(id).filter((m) => m.role === "hint").map((m) => m.text);

for (const p of ["claude", "codex"]) {
  test(`(1) ${p}: the conversation comes along as text, once, and the person is told`, async () => {
    await withSessions(async ({ call, chatAt, kid, write, turns, waitForQuiet, forget }) => {
      const c = await chatAt(p);
      assert.equal((await call("POST", `/api/chats/${c.id}/board`, { title: "Rule", text: "BOARD-RULE", pinned: true })).status, 201);
      const child = await kid(c.id, "Kid", say("k"));
      await write(c.id, [["tool", "cbase_agenda", {}], ["say", "ANSWER-ONE"]]);
      await waitForQuiet();
      const gone = store.getChat(c.id).claudeSessionId;
      forget();
      await write(c.id, say("TWO"));
      await waitForQuiet();
      const t = turns().at(-1);
      assert.deepEqual([t.resume, count(t.text, FENCE), count(t.text, "ANSWER-ONE") > 0], [null, 1, true], t.text.slice(-1200));
      assert.ok(t.text.slice(t.text.lastIndexOf("</cbase-history>")).includes(child.id), "its child chat");
      assert.deepEqual(["<cbase-tree>", "<cbase-board>", "\nBOARD-RULE\n"].map((w) => count(t.text, w)), [1, 1, 1], "tree and board, once");
      if (p === "codex") assert.ok(t.text.includes("cbase_agenda"), "what was done"); // the fake Claude calls its tools without an event
      assert.equal(count(t.text, plan(say("TWO"))), 1, "its own message once");
      assert.ok(t.text.lastIndexOf(plan(say("TWO"))) > t.text.lastIndexOf("</cbase-history>"), "and behind it");
      assert.deepEqual(hints(c.id), [sessionLostText(gone)]);
      const own = store.getChat(c.id);
      assert.deepEqual([own.forkPending, Boolean(own.claudeSessionId), own.claudeSessionId === gone], [false, true, false]);
      await write(c.id, say("THREE"));
      await waitForQuiet();
      assert.deepEqual([turns().at(-1).resume, ...[FENCE, "<cbase-tree>", "<cbase-board>"].map((w) => count(turns().at(-1).text, w))], [own.claudeSessionId, 0, 0, 0]);
    });
  });

  test(`(2) ${p}: after a compaction the summary comes along`, async () => {
    await withSessions(async ({ chatAt, write, turns, waitForQuiet, forget }) => {
      const c = await chatAt(p);
      for (const w of ["OLD-ONE", "OLD-TWO"]) { await write(c.id, say(w)); await waitForQuiet(); }
      store.recordCompaction(c.id, { contextSummary: "Summary:\nTHE-SUMMARY", claudeSessionId: null, contextTokens: 0 }, { compacted: true, at: Date.now(), summary: "THE-SUMMARY", transcript: "/x/compactions/1.txt" });
      await write(c.id, say("NEW-ONE"));
      await waitForQuiet();
      assert.equal(store.getChat(c.id).contextSummary, "", "only the session has it now");
      forget();
      await write(c.id, say("TWO"));
      await waitForQuiet();
      const t = turns().at(-1);
      assert.deepEqual(["THE-SUMMARY", "/x/compactions/1.txt", FENCE, "OLD-ONE"].map((w) => count(t.text, w)), [1, 1, 1, 0], t.text.slice(-1500));
      assert.ok(t.text.includes("NEW-ONE"));
    });
  });

  test(`(3) ${p}: the repeated turn dies or stands at the limit before an answer — the next one still knows the conversation`, async () => {
    await withSessions(async ({ chatAt, call, write, turns, waitForQuiet, waitForTruthy, waitForIdle, forget }) => {
      const c = await chatAt(p);
      await write(c.id, say("ANSWER-ONE"));
      await waitForQuiet();
      forget();
      await write(c.id, [["die"]]);
      await waitForQuiet();
      assert.equal(count(turns().at(-1).text, FENCE), 1);
      await write(c.id, [["fail", LIMIT]]);
      await waitForIdle();
      await waitForTruthy(() => store.getPendingResume(c.id), "parked");
      assert.equal(count(turns().at(-1).text, FENCE), 1);
      await call("DELETE", `/api/chats/${c.id}/auto-continue`);
      await write(c.id, say("TWO"));
      await waitForQuiet();
      const t = turns().at(-1);
      assert.deepEqual([t.resume, count(t.text, FENCE), t.text.includes("ANSWER-ONE")], [null, 1, true], t.text.slice(-1200));
    });
  });
}

const subagent = async (ctx, lead, p) => {
  await ctx.write(lead.id, [["tool", "cbase_agent", { description: "look", prompt: "SUB-TASK", subagent_type: "general-purpose", model: MODEL[p], run_in_background: false }], ["say", "x"]]);
  await ctx.waitForQuiet();
  return store.subagentsOf(lead.id).at(-1);
};
const follow = (lead, sub) => [["tool", "cbase_agent_send", { agentId: sub.agentId, message: "FOLLOW-UP", run_in_background: false }], ["say", "y"]];

for (const p of ["claude", "codex"]) {
  test(`(4) ${p}: a subagent whose session is gone goes on with its own history as text`, async () => {
    await withSessions(async (ctx) => {
      const lead = await ctx.chatAt(p);
      const sub = await subagent(ctx, lead, p);
      ctx.forget(store.readSubagent(lead.id, sub.agentId).sessionId);
      await ctx.write(lead.id, follow(lead, sub));
      await ctx.waitForQuiet();
      const t = ctx.turns().filter((x) => x.text.includes("FOLLOW-UP") && !x.text.includes("PLAN=")).at(-1);
      assert.deepEqual([t.resume, ...[FENCE, "SUB-TASK", "FINDING"].map((w) => count(t.text, w))], [null, 1, 1, 1], t.text.slice(-1500));
      assert.ok(t.text.lastIndexOf("FOLLOW-UP") > t.text.lastIndexOf("</cbase-history>"));
      const now = store.readSubagent(lead.id, sub.agentId);
      assert.deepEqual([now.state, Boolean(now.sessionId), now.sessionId === sub.sessionId], ["finished", true, false]);
      await ctx.write(lead.id, follow(lead, sub));
      await ctx.waitForQuiet();
      const next = ctx.turns().filter((x) => x.text.includes("FOLLOW-UP") && !x.text.includes("PLAN=")).at(-1);
      assert.deepEqual([Boolean(next.resume), count(next.text, FENCE)], [true, 0], "its new session");
    });
  });
}

test("(5) openrouter: a follow-up to a subagent repeats its first input as it was sent", async () => {
  await withSessions(async (ctx) => {
    const lead = await ctx.chatAt("codex");
    const sub = await subagent(ctx, lead, "openrouter");
    await ctx.write(lead.id, follow(lead, sub));
    await ctx.waitForQuiet();
    const [first, second] = ctx.turns().filter((x) => x.p === "openrouter");
    assert.match(first.text, /^\[Today is [\d-]+\.\]/);
    assert.equal(second.text, "FOLLOW-UP", "the date stands in the history already");
    assert.ok(second.sees.includes(first.text), second.sees.slice(-600));
  });
});
