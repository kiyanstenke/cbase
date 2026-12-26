// The promises of a tree of chats at every provider: parent and child run at Claude, then at Codex, then at OpenRouter (a real Codex-like
// process, a real endpoint; every report goes through the real MCP server, chat-tree-harness.mjs). What chat-tree-reports.test.js holds
// in depth for Claude stands here once per provider, and what differs between them:
//
//   (1) an agent starts a child with a role; its last report of the turn arrives at the turn's end, with references, and wakes the parent
//   (2) wake: `all` is held back and comes as one message, `never` wakes nobody and stands once in front of the parent's next turn
//   (3) the net: a silent child is heard once, with its last answer; one that wrote a message instead is not heard twice
//   (4) role and report rule stand before the model in EVERY turn — also in one that begins in the same run right after the provider
//       compacted; an unchanged Codex thread does not get them twice
//   (5) after such a compaction the digest says again who is in the tree and what they reported, once
//   (6) a failed turn: the parent reads the reason
//   (7) a turn that was stopped — by the parent, by a person, for a message — is told to the next one, once
//   (8) OpenRouter: a child has the tool it must report with at hand, every other chat has to load it
//
// Counter-tests (sabotage ⇒ red):
//   codex.js startTurn: codexInput only for the first process of a run                       => (4) codex
//   do-run.js: treeForgotten not called / chats/tree.js digestForgotten empty                => (5) all three
//   chats/tree.js digestForgotten: `carried` kept                                            => (5) all three
//   do-run.js: the reason only from stderr                                                   => (6) claude
//   do-run.js: the reason of an earlier turn not dropped once a new one runs                  => (6) claude
//   engine.js: no `turnOpen`                                                                  => (7) openrouter
//   do-run.js: `promptedTools` left out                                                      => (8)
//   engine.js: cbase_child_chat in ALWAYS_ON for everybody                                   => (8)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { STOPPED_TURN } from "../electron/server/runs/hints.js";
import { running } from "../electron/server/runs/state.js";
import { T } from "../electron/server/i18n.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const blockOf = (text) => /<cbase-tree>\n([\s\S]*?)\n<\/cbase-tree>/.exec(text)?.[1] ?? null;
const count = (text, part) => text.split(part).length - 1;
const RULE = "action 'report'";

for (const p of PROVIDERS) {
  test(`(1) ${p}: started by an agent, the child reports at its turn's end and wakes the parent`, async () => {
    await withProviders(async ({ chatAt, write, reports, gate, calls, turns, waitForQuiet }) => {
      const lead = await chatAt(p);
      const task = plan([["report", "working", "FIRST"], ["report", "done", "THE-RESULT", ["out/a.md"]], ["gate", "kid"], ["say", "bye"]]);
      await write(lead.id, [["tool", "cbase_child_chat", { action: "start", title: "Anna", task, role: "ROLE-X: only review", model: MODEL[p] }], ["say", "started"]]);
      await gate.reached("kid");
      assert.deepEqual(calls().filter((c) => c.error), [], JSON.stringify(calls()));
      const [kid] = store.childChatIds(lead.id);
      assert.deepEqual([store.getChat(kid).provider, store.familyOf(kid).role], [p, "ROLE-X: only review"]);
      await settled();
      assert.deepEqual(await reports(lead.id), [], "nothing in the middle of the turn");
      gate.open("kid");
      await waitForQuiet();
      const got = await reports(lead.id);
      assert.deepEqual(got.map((m) => [m.address, m.state, m.text]), [[`chat:${kid}`, "done", `THE-RESULT\n${T("References")}: out/a.md`]]);
      const read = turns().filter((t) => t.text.includes(`address="chat:${kid}" state="done"`));
      assert.deepEqual(read.map((t) => t.p), [p], "the parent ran one turn for it");
      assert.equal(store.familyOf(kid).owes, false);
    });
  });

  test(`(2) ${p}: wake all is held back, never stands in front of the next turn`, async () => {
    await withProviders(async ({ chatAt, kid, write, reports, messages, gate, turns, waitForTruthy, waitForQuiet }) => {
      const lead = await chatAt(p), model = MODEL[p];
      const quiet = await kid(lead.id, "Quiet", [["report", "done", "QUIET-RESULT"], ["say", "q"]], { model, wake: "never" });
      await waitForQuiet();
      await settled();
      assert.deepEqual(await messages(lead.id), [], "never: nothing was delivered");
      await write(lead.id, [["say", "one"]]);
      await waitForQuiet();
      await write(lead.id, [["say", "two"]]);
      await waitForQuiet();
      const [one, two] = turns().slice(-2).map((t) => blockOf(t.text));
      assert.ok(one?.includes(`"Quiet" (chat:${quiet.id}) — done: QUIET-RESULT`), String(one));
      assert.equal(two, null, "once");

      const a = await kid(lead.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { model, wake: "all" });
      const b = await kid(lead.id, "Bert", [["gate", "b"], ["report", "done", "RESULT-B"], ["say", "b"]], { model, wake: "all" });
      await gate.reached("b");
      await waitForTruthy(() => store.dueReports(a.id).length && !running.has(a.id), "Anna is done");
      await settled();
      assert.deepEqual(await reports(lead.id), [], "Anna's result waits for Bert");
      gate.open("b");
      await waitForQuiet();
      const got = await reports(lead.id);
      assert.equal(got.length, 1, "one message with both");
      assert.deepEqual(got[0].text.split("\n").sort(), [`- "Anna" (chat:${a.id}) — done: RESULT-A`, `- "Bert" (chat:${b.id}) — done: RESULT-B`]);
    });
  });

  test(`(3) ${p}: the net hears a silent child once, and nobody twice`, async () => {
    await withProviders(async ({ chatAt, kid, messages, reports, waitForQuiet }) => {
      const lead = await chatAt(p), model = MODEL[p];
      const a = await kid(lead.id, "Anna", [["say", "LAST-ANSWER"]], { model });
      await waitForQuiet();
      await settled();
      await waitForQuiet();
      const [net, ...more] = await reports(lead.id);
      assert.deepEqual([net.address, net.state, more.length], [`chat:${a.id}`, undefined, 0], "its silence, once");
      assert.ok(net.text.includes(T("It has stopped working.")) && net.text.includes("LAST-ANSWER"), net.text);
      await kid(lead.id, "Bert", [["send", `chat:${lead.id}`, "HALFWAY-THERE"], ["say", "bye"]], { model });
      await waitForQuiet();
      await settled();
      await waitForQuiet();
      assert.deepEqual((await messages(lead.id)).slice(1).map((m) => [m.kind, m.text]), [["agent", "HALFWAY-THERE"]], "a message, and no net behind it");
    });
  });

  test(`(4) ${p}: role and report rule stand in every turn, also after a compaction in the same run`, async () => {
    await withProviders(async ({ chatAt, kid, write, gate, turns, waitForQuiet }) => {
      const lead = await chatAt(p);
      const a = await kid(lead.id, "Anna", [["gate", "a"], ["say", "TURN-1"]], { model: MODEL[p], role: "ROLE-ONE", wake: "never" });
      await gate.reached("a");
      await write(a.id, [["gate", "b"], ["compact"], ["say", "TURN-2"]]);
      gate.open("a");
      await gate.reached("b");
      await write(a.id, [["say", "TURN-3"]]);
      gate.open("b");
      await waitForQuiet();
      await write(a.id, [["say", "TURN-4"]]);
      await waitForQuiet();
      const four = turns().filter((t) => t.text.includes("PLAN="));
      assert.deepEqual(four.map((t) => [t.p, count(t.sees, "ROLE-ONE"), t.sees.includes(RULE)]), Array(4).fill([p, 1, true]), "once, and never missing");
      if (p === "codex") {
        assert.deepEqual(four.map((t) => t.text.startsWith("[SYSTEM-DEFAULTS")), [true, false, true, false], "sent anew only where the thread lost it");
        assert.equal(new Set(four.slice(1).map((t) => t.resume)).size, 1, "one thread");
      }
    });
  });

  test(`(5) ${p}: after a compaction the digest says the tree again, once`, async () => {
    await withProviders(async ({ chatAt, kid, write, gate, turns, waitForQuiet }) => {
      const lead = await chatAt(p), model = MODEL[p];
      const a = await kid(lead.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { model });
      const b = await kid(lead.id, "Bert", [["say", "b"]], { model, wake: "never", role: "ROLE-B" });
      await waitForQuiet();
      await write(lead.id, [["say", "before"]]);
      await waitForQuiet();
      assert.equal(blockOf(turns().at(-1).text), null, "the parent knows all of it: Anna's report came as a message");
      await write(lead.id, [["gate", "g"], ["compact"], ["say", "x"]]);
      await gate.reached("g");
      await write(lead.id, [["say", "after"]]);
      gate.open("g");
      await waitForQuiet();
      const block = blockOf(turns().at(-1).text);
      assert.ok(turns().at(-1).text.includes(plan([["say", "after"]])), "the turn handed over in the same run");
      assert.deepEqual(block?.split("\n"), [`- "Anna" (chat:${a.id}) — done: RESULT-A`, `- "Bert" (chat:${b.id}) — no report yet — role: ROLE-B`], String(block));
      await write(lead.id, [["say", "later"]]);
      await waitForQuiet();
      assert.equal(blockOf(turns().at(-1).text), null, "once");
      // The compaction in the last turn of a run: the next run says it.
      await write(a.id, [["compact"], ["say", "x"]]);
      await waitForQuiet();
      await write(a.id, [["say", "child"]]);
      await waitForQuiet();
      assert.ok(blockOf(turns().at(-1).text)?.startsWith(`- "Lead" (chat:${lead.id}) — the chat that started this one\n- "Bert"`), turns().at(-1).text.slice(0, 600));
    });
  });

  test(`(6) ${p}: the parent reads why a turn failed`, async () => {
    await withProviders(async ({ chatAt, kid, write, reports, gate, waitForQuiet }) => {
      const lead = await chatAt(p);
      const a = await kid(lead.id, "Anna", [["report", "working", "HALF-DONE"], ["fail", "BOOM-REASON"]], { model: MODEL[p] });
      await waitForQuiet();
      const [r] = await reports(lead.id);
      assert.equal(r.state, "error");
      assert.match(r.text, /BOOM-REASON/);
      assert.match(r.text, /HALF-DONE/, "with what it had reported before");
      assert.doesNotMatch(r.text, /no stderr/);
      if (p !== "claude") return;
      // Two turns of one process: the first ends with an error, the second dies without a word — its reason is not the first one's.
      await write(a.id, [["gate", "a"], ["failstay", "OLD-REASON"]]);
      await gate.reached("a");
      await write(a.id, [["report", "working", "SECOND-TURN"], ["die"]]);
      store.setOwes(a.id);
      gate.open("a");
      await waitForQuiet();
      const last = (await reports(lead.id)).at(-1);
      assert.match(last.text, /SECOND-TURN/);
      assert.doesNotMatch(last.text, /OLD-REASON/, last.text);
    });
  });

  test(`(7) ${p}: the next turn learns that the last one was stopped`, async () => {
    await withProviders(async ({ chatAt, kid, write, call, gate, turns, waitForTruthy, waitForQuiet }) => {
      const lead = await chatAt(p);
      const a = await kid(lead.id, "Anna", [["report", "working", "HALF"], ["gate", "a"], ["say", "a"]], { model: MODEL[p] });
      const next = async (word) => { await write(a.id, [["say", word]]); await waitForQuiet(); return turns().at(-1).text; };
      await gate.reached("a");
      assert.equal((await call("POST", `/api/chats/${lead.id}/child-chats/${a.id}/stop`, {})).body.stopped, true);
      await waitForTruthy(() => !running.has(a.id), "stopped");
      assert.deepEqual([store.lastReport(a.id).state, store.lastReport(a.id).text, store.familyOf(a.id).owes], ["stopped", "HALF", false]);
      assert.equal(count(await next("by-parent"), STOPPED_TURN.parent), 1);
      assert.equal(count(await next("clean"), "stopped your last turn"), 0, "once");

      await write(a.id, [["gate", "b"], ["say", "b"]]);
      await gate.reached("b");
      assert.equal((await call("POST", `/api/chats/${a.id}/stop`, {})).status, 200);
      await waitForTruthy(() => !running.has(a.id), "stopped");
      assert.equal(count(await next("by-person"), STOPPED_TURN.human), 1);

      await write(a.id, [["gate", "c"], ["say", "c"]]);
      await gate.reached("c");
      await write(a.id, [["say", "steered"]]);
      assert.equal((await call("POST", `/api/chats/${a.id}/control`, {})).status, 200);
      await waitForQuiet();
      assert.equal(count(turns().at(-1).text, STOPPED_TURN.steer), 1);
    });
  });
}

test("(8) openrouter: a child is offered its report tool, any other chat loads it", async () => {
  await withProviders(async ({ chatAt, kid, write, turns, waitForQuiet }) => {
    const lead = await chatAt("openrouter");
    await write(lead.id, [["say", "x"]]);
    await waitForQuiet();
    await kid(lead.id, "Anna", [["say", "a"]], { model: MODEL.openrouter, wake: "never" });
    await waitForQuiet();
    const [alone, child] = turns();
    const TOOL = "mcp__cbase__cbase_child_chat";
    assert.ok(alone.tools.includes("ToolSearch"), "the catalog is deferred in this run");
    assert.deepEqual([alone.tools.includes(TOOL), child.tools.includes(TOOL)], [false, true]);
    assert.deepEqual(child.tools.filter((n) => !alone.tools.includes(n)), [TOOL], "nothing else changes");
    assert.deepEqual([alone.system.includes(`- ${TOOL}: `), child.system.includes(`- ${TOOL}: `)], [true, false], "and it stands in one list only");
  });
});
