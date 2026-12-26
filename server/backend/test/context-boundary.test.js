// What the first turn of a fresh session is told about the one before: after /clear nothing of the conversation that is gone, after cbase's own
// compaction again who stands in the chat's tree. Real server, faked providers (chat-tree-harness.mjs).
//
//   (1) every provider: a turn is stopped behind a compaction of the provider, /clear — the next input carries neither hint; a hint about a
//       state that still holds comes through
//   (2) every provider: after /compact the next input names the child chat with its report; so does the message queued meanwhile
//   (3) a compaction that fails leaves the tree's watermark alone; the provider's own compaction hint falls with cbase's
//   (4) Claude, Codex: compacted by the provider in two turns in a row — the turn after the second one carries the hint again
//
// Counter-tests (sabotage ⇒ red):
//   post-run.js clearChatContext: withdrawHints out / all hints withdrawn      => (1)
//   post-run.js compactChatContext: treeForgotten out / behind the finally     => (2)
//   post-run.js compactChatContext: treeForgotten also on a failure            => (3)
//   hints.js earmarkCompaction: none while one is open                         => (4)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { depositHint } from "../electron/server/runs/hints.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const words = (ctx, id, text, steps = [["say", "ok"]]) => ctx.call("POST", `/api/chats/${id}/message`, { text: `${text} ${plan(steps)}` });
const turnOf = (ctx, word) => ctx.turns().findLast((t) => t.text.includes(word));

for (const p of PROVIDERS) {
  test(`(1) ${p}: after /clear no hint speaks of the cleared conversation`, async () => {
    await withProviders(async (ctx) => {
      const { call, chatAt, gate, waitForQuiet } = ctx;
      const chat = await chatAt(p);
      await words(ctx, chat.id, "OLD-TOPIC", [["compact"], ["gate", "g"], ["say", "ok"]]);
      await gate.reached("g");
      await call("POST", `/api/chats/${chat.id}/stop`, {});
      await waitForQuiet();
      assert.ok(store.openHints(chat.id).some((h) => h.source === "turn-stopped"), "there was one");
      depositHint(chat.id, "STILL-HOLDS", { source: "instance-switch" });
      assert.equal((await call("POST", `/api/chats/${chat.id}/clear`, {})).status, 200);
      await words(ctx, chat.id, "NEW-TOPIC");
      await waitForQuiet();
      const t = turnOf(ctx, "NEW-TOPIC");
      assert.deepEqual([...t.text.matchAll(/<cbase-hint [^>]*source="([^"]+)"/g)].map((m) => m[1]), ["instance-switch"]);
      assert.ok(t.text.includes("STILL-HOLDS"));
    });
  });

  test(`(2) ${p}: after /compact the agent is told again which child chats exist`, async () => {
    await withProviders(async (ctx) => {
      const { call, chatAt, gate, kid, root, waitForQuiet } = ctx;
      const chat = await chatAt(p);
      await words(ctx, chat.id, "ONE");
      await waitForQuiet();
      const child = await kid(chat.id, "Kid-title", [["report", "done", "KID-REPORT", []], ["say", "k"]]);
      await waitForQuiet();
      await words(ctx, chat.id, "TWO");
      await waitForQuiet();
      assert.ok(!turnOf(ctx, "TWO").text.includes(child.id), "nothing new, nothing said");
      assert.equal((await call("POST", `/api/chats/${chat.id}/compact`, {})).body.ok, true);
      await words(ctx, chat.id, "THREE");
      await waitForQuiet();
      const t = turnOf(ctx, "THREE");
      for (const w of [child.id, "Kid-title", "KID-REPORT"]) assert.ok(t.text.includes(w), `${w}: ${t.text.slice(0, 900)}`);
      await words(ctx, chat.id, "FOUR");
      await waitForQuiet();
      assert.ok(!turnOf(ctx, "FOUR").text.includes(child.id), "said once");
      if (p !== "claude") return; // the held summary is the fake Claude's
      fs.writeFileSync(path.join(root, "hold-summary"), "");
      const compaction = call("POST", `/api/chats/${chat.id}/compact`, {});
      await gate.reached("summary");
      await words(ctx, chat.id, "QUEUED");
      gate.open("summary");
      await compaction;
      await waitForQuiet();
      assert.ok(turnOf(ctx, "QUEUED").text.includes(child.id), "the queue starts with it");
    });
  });
}

test("(3) a failed compaction changes nothing; the provider's own compaction is no news behind cbase's", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, gate, kid, root, waitForQuiet } = ctx;
    const chat = await chatAt("claude");
    await words(ctx, chat.id, "ONE");
    await waitForQuiet();
    await kid(chat.id, "Kid", [["report", "done", "KID-REPORT", []], ["say", "k"]]);
    await waitForQuiet();
    await words(ctx, chat.id, "TWO", [["compact"], ["say", "ok"]]);
    await waitForQuiet();
    await words(ctx, chat.id, "THREE");
    await waitForQuiet();
    const seen = store.familyOf(chat.id);
    fs.writeFileSync(path.join(root, "hold-summary"), "");
    const compaction = call("POST", `/api/chats/${chat.id}/compact`, {});
    await gate.reached("summary");
    process.kill(Number(fs.readFileSync(path.join(root, "gates", "summary.waiting"), "utf8")));
    assert.notEqual((await compaction).body?.ok, true);
    fs.rmSync(path.join(root, "hold-summary"));
    assert.deepEqual([store.familyOf(chat.id).seenReportId, seen.seenReportId > 0], [seen.seenReportId, true]);

    await words(ctx, chat.id, "FOUR", [["compact"], ["say", "ok"]]);
    await waitForQuiet();
    assert.deepEqual(store.openHints(chat.id).map((h) => h.source), ["compaction"]);
    assert.equal((await call("POST", `/api/chats/${chat.id}/compact`, {})).body.ok, true);
    assert.deepEqual(store.openHints(chat.id), []);
  });
});

test("(4) the turn that carries the hint of a compaction is compacted itself", async () => {
  await withProviders(async (ctx) => {
    for (const p of ["claude", "codex"]) {
      const chat = await ctx.chatAt(p);
      for (const [word, steps] of [["FIRST", [["compact"], ["say", "ok"]]], ["SECOND", [["compact"], ["say", "ok"]]], ["THIRD"], ["FOURTH"]]) {
        await words(ctx, chat.id, `${word}-${p}`, steps);
        await ctx.waitForQuiet();
      }
      const carries = ["FIRST", "SECOND", "THIRD", "FOURTH"].map((w) => turnOf(ctx, `${w}-${p}`).text.split('source="compaction"').length - 1);
      assert.deepEqual(carries, [0, 1, 1, 0], p);
    }
  });
});
