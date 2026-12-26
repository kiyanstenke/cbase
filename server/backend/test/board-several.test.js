// A child with several tasks of the board, and what of its doings there is the result its parent waits for (chats/child-reports.js closeTurn,
// meant and reportOnBoard, chats/report-states.js reportsThatCount, board/change.js reportOf, board/wakes.js tasksOwed). At Claude, Codex
// and OpenRouter where a promise is about what an agent does; one report for one task: board-report.test.js.
//
//   (1) blocked on one task and done with another in ONE turn: the parent hears both in one message, whether reported or set on the board
//   (2) who frees the own next task is told so in the answer; who stops there owes it, and the parent hears which one lies unfinished
//   (3) done and taken back in the same turn: nobody hears of a "done", the result is still due
//   (4) a step a child wrote down for itself is not its result; a task it took is, where nothing else makes the debt
//   (5) a report without a name: on a task given and taken, on one the child had blocked with its own question, and beside a status it set in
//       the same turn — one report with its text, not two
//   (6) held back for a sibling, a result is not lost behind the next one of the same child, and is taken back when it goes on after all
//   (7) a turn that fails, and a chat that leaves, bring all of it
//
// Sabotages, each seen red:
//   report-states.js reportsThatCount: only the last report                                         => (1), (6), (7)
//   report-message.js messageOf: the newest in front, whatever needs an answer                      => (1)
//   change.js settle: no debt for what it freed itself / child-reports.js reportOnBoard: `freed` not passed on => (2)
//   child-reports.js closeTurn: a report on one entry settles everything                            => (2) "two free tasks"
//   change.js reportOf: going on writes no report / closeTurn: no new debt for it                   => (3) / (6)
//   change.js reportOf: any own task / a taken one never                                            => (4)
//   change.js takeEntry: the own open task stays open / child-reports.js meant: without the ones it blocked, without the ones it named => (5)
//   change.js report: the text of the report before it not looked at                                => (5)
//   child-reports.js leavesFamily, closeTurn (error): only the last one                             => (7)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { HINTS } from "../electron/server/board/wording.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { T } from "../electron/server/i18n.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const at = (chat) => `chat:${chat.id}`;
const board = (args) => ["tool", "cbase_board", args];
const report = (state, text, entry) => ["tool", "cbase_child_chat", { action: "report", state, text, ...(entry ? { entry } : {}) }];
const versionOf = (n) => { const e = store.boardEntry(n); return Math.max(e.textVersion, e.metaVersion, e.askVersion || 0); };
const statusOf = (n) => store.boardEntry(n).status;
const unfinished = (...keys) => T`Unfinished on the board: ${keys.join(", ")}.`;

/** A lead and `Anna`, at rest and owing nothing. `give(fields)`: a task of the lead for her, whose own turn for it is over; `heard()`: what the lead has got since the last call. */
const withAnna = (provider, run, { wake = "each" } = {}) => withProviders(async (ctx) => {
  const lead = await ctx.chatAt(provider);
  const quiet = async () => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
  const kid = async (title) => { const c = await ctx.kid(lead.id, title, [["say", "ready"]], { model: MODEL[provider], wake: "never" }); await quiet(); store.clearOwes(c.id); store.setWakeMode(c.id, wake); return c; };
  const anna = await kid("Anna");
  const tool = async (chat, args) => { const r = await ctx.call("POST", `/api/chats/${chat.id}/agent-board`, args); assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  let seen = 0;
  const heard = async () => { const all = await ctx.messages(lead.id); const now = all.slice(seen); seen = all.length; return now; };
  // Both rest without a word, so what the lead hears of that is passed over, and the debt is made anew.
  const give = async (fields, chat = anna) => { const { id } = await tool(lead, { action: "create", assignee: at(chat), status: "in_progress", ...fields }); await quiet(); await heard(); store.setOwes(chat.id); return Number(id.slice(1)); };
  const answers = (n) => ctx.calls().slice(-n).map((c) => { assert.equal(c.error, false, c.text); return JSON.parse(c.text); });
  await run({ ...ctx, lead, anna, quiet, kid, tool, give, heard, answers });
});

for (const p of PROVIDERS) {
  test(`(1) ${p}: blocked here and done there, in one turn`, () => withAnna(p, async (ctx) => {
    const { anna, give, heard } = ctx;
    for (const how of ["reported", "set"]) {
      const [billing, docs] = [await give({ title: "Billing" }), await give({ title: "Docs" })];
      await ctx.write(anna.id, how === "reported"
        ? [report("blocked", "NEEDS-THE-KEY", `b${billing}`), report("done", "DOCS-DONE", `b${docs}`), ["say", "bye"]]
        : [board({ action: "reply", id: `b${billing}`, text: "NEEDS-THE-KEY" }), board({ action: "change", id: `b${billing}`, version: versionOf(billing), status: "blocked" }),
          board({ action: "reply", id: `b${docs}`, text: "DOCS-DONE" }), board({ action: "change", id: `b${docs}`, version: versionOf(docs), status: "done" }), ["say", "bye"]]);
      await ctx.quiet();
      ctx.answers(2);
      const [got, ...more] = await heard();
      assert.deepEqual([more, got.state, got.address], [[], "blocked", at(anna)], `${how}: one message, and what needs an answer in front`);
      assert.deepEqual(got.text.split("\n"), ["NEEDS-THE-KEY", `${T("References")}: board:b${billing}`, "", T`Also reported (${"done"}): ${"DOCS-DONE"}`, `${T("References")}: board:b${docs}`], how);
      assert.deepEqual([statusOf(billing), statusOf(docs), ctx.owes(anna.id), store.openBoardWakes()], ["blocked", "done", false, []], how);
    }
  }));

  test(`(2) ${p}: the own next task`, () => withAnna(p, async (ctx) => {
    const { anna, give, heard } = ctx;
    const [first, second] = [await give({ title: "First" }), await give({ title: "Second", status: "open", after: ["b1"] })];
    await ctx.write(anna.id, [report("done", "FIRST-DONE", "b1"), ["say", "bye"]]);
    await ctx.quiet();
    const [r] = ctx.answers(1);
    assert.deepEqual([r.entry, r.freed, r.hint.startsWith(HINTS.freed([second]))], [{ id: "b1", status: "done" }, ["b2"], true], JSON.stringify(r));
    const [got, ...more] = await heard();
    assert.deepEqual([more, got.text.includes(unfinished("b2")), got.text.includes("FIRST-DONE")], [[], true, true], got.text);
    assert.deepEqual([statusOf(first), statusOf(second), ctx.owes(anna.id)], ["done", "open", false], "said once");
    // Who goes on with it is not said to have stopped.
    await ctx.write(anna.id, [board({ action: "change", id: "b1", version: versionOf(1), status: "in_progress" }), report("done", "AGAIN", "b1"), board({ action: "take", id: "b2" }), report("done", "SECOND-DONE"), ["say", "bye"]]);
    await ctx.quiet();
    assert.deepEqual(ctx.answers(1)[0].entry, { id: "b2", status: "done" });
    const [both, ...none] = await heard();
    assert.deepEqual([none, both.state, both.text.includes("SECOND-DONE"), both.text.includes("AGAIN"), both.text.includes(T("It has stopped working."))], [[], "done", true, true, false], both.text);
    assert.equal(ctx.owes(anna.id), false);
  }));

  test(`(3) ${p}: done, and in the same turn taken back`, () => withAnna(p, async (ctx) => {
    const { anna, give, heard } = ctx;
    await give({ title: "Build" });
    await ctx.write(anna.id, [board({ action: "change", id: "b1", version: versionOf(1), status: "done" }), board({ action: "change", id: "b1", version: versionOf(1) + 1, status: "in_progress" }), ["gate", "g"], ["say", "found a bug"]]);
    await ctx.gate.reached("g");
    ctx.answers(2);
    assert.equal(ctx.owes(anna.id), true);
    ctx.gate.open("g");
    await ctx.quiet();
    const [got, ...more] = await heard();
    assert.deepEqual([more, got.state, got.text.includes(unfinished("b1")), got.text.includes("done")], [[], undefined, true, false], got.text);
  }));

  test(`(5) ${p}: a report that names no entry`, () => withAnna(p, async (ctx) => {
    const { anna, give, heard } = ctx;
    await give({ title: "Given", status: "open" });
    await ctx.write(anna.id, [board({ action: "take", id: "b1" }), report("question", "WHICH-COLOUR?"), ["say", "x"]]);
    await ctx.quiet();
    assert.deepEqual([ctx.answers(2).map((a) => a.status ?? a.entry), (await heard()).map((m) => m.state)], [["in_progress", { id: "b1", status: "blocked" }], ["question"]]);
    await ctx.write(anna.id, [report("done", "BLUE-IT-IS"), ["say", "x"]]);
    await ctx.quiet();
    assert.deepEqual([ctx.answers(1)[0].entry, statusOf(1), (await heard()).length], [{ id: "b1", status: "done" }, "done", 1]);
    // The status and the report, in either order: one word to the parent, and it is the child's own.
    for (const order of ["status first", "report first"]) {
      const n = await give({ title: order });
      const both = [board({ action: "change", id: `b${n}`, version: versionOf(n), status: "done" }), report("done", "WITH-PAGING", order === "status first" ? undefined : "none")];
      await ctx.write(anna.id, [...(order === "status first" ? both : both.reverse()), ["say", "x"]]);
      await ctx.quiet();
      const [got, ...more] = await heard();
      assert.deepEqual([more, got.state, got.text], [[], "done", `WITH-PAGING\n${T("References")}: board:b${n}`], order);
    }
  }));
}

test("(2) two free tasks, one done: the other is still owed; one that waits for others is not", () => withAnna("claude", async (ctx) => {
  const { anna, lead, give, heard, tool } = ctx;
  await give({ title: "One" });
  await give({ title: "Two", status: "open" });
  await ctx.write(anna.id, [report("done", "ONE-DONE", "b1"), ["say", "bye"]]);
  await ctx.quiet();
  const [got, ...more] = await heard();
  assert.deepEqual([more, got.text.includes("ONE-DONE"), got.text.includes(unfinished("b2"))], [[], true, true], got.text);
  await tool(lead, { action: "create", title: "Elsewhere", status: "open" });
  await tool(lead, { action: "change", id: "b2", version: versionOf(2), after: ["b3"] });
  const three = await give({ title: "Three" });
  await ctx.write(anna.id, [report("done", "THREE-DONE", `b${three}`), ["say", "bye"]]);
  await ctx.quiet();
  assert.deepEqual((await heard()).map((m) => [m.state, m.text.includes(T("It has stopped working."))]), [["done", false]]);
  // Set on the board the answer says the same.
  await tool(lead, { action: "change", id: "b1", version: versionOf(1), status: "in_progress" });
  await tool(lead, { action: "change", id: "b2", version: versionOf(2), after: ["b1"] });
  await ctx.quiet();
  await heard();
  assert.equal(ctx.owes(anna.id), false);
  const r = await tool(anna, { action: "change", id: "b1", version: versionOf(1), status: "done" });
  assert.deepEqual([r.freed, r.hint.includes(HINTS.freed([2]))], [["b2"], true]);
  // Her parent waited for nothing any more; with the task she set free it does again, so nobody's silence is missed.
  await ctx.quiet();
  assert.deepEqual((await heard()).map((m) => m.text.includes(unfinished("b2"))), [true]);
}));

test("(4) steps of its own, and what it took", () => withAnna("claude", async (ctx) => {
  const { anna, lead, tool, heard } = ctx;
  await tool(lead, { action: "create", title: "Free", status: "open" });
  await tool(lead, { action: "create", title: "Free too", status: "open" });
  const steps = plan([
    board({ action: "create", title: "Read the code", assignee: "me", status: "in_progress" }), board({ action: "change", id: "b3", version: 3, status: "done" }),
    board({ action: "take", id: "b1" }), board({ action: "change", id: "b1", version: 5, status: "done" }), ["gate", "g"], ["say", "next I write it"],
  ]);
  await ctx.write(lead.id, [["tool", "cbase_agent_send", { to: at(anna), message: `Build the shop ${steps}` }], ["say", "x"]]);
  await ctx.gate.reached("g");
  await ctx.waitForTruthy(() => !running.has(lead.id), "the lead rests");
  assert.deepEqual(ctx.answers(4).map((r) => [r.status, r.hint]), [["in_progress", undefined], ["done", undefined], ["in_progress", undefined], ["done", undefined]], "neither is what the lead asked for");
  assert.deepEqual([ctx.owes(anna.id), store.lastReport(anna.id)], [true, null]);
  ctx.gate.open("g");
  await ctx.quiet();
  const [net, ...more] = await heard();
  assert.deepEqual([more, net.state, net.text.includes(T("It has stopped working."))], [[], undefined, true], "the net");
  // Nobody asked: the debt is that of the task it took, and ends with it.
  await ctx.write(anna.id, [board({ action: "take", id: "b2" }), ["gate", "taken"], board({ action: "change", id: "b2", version: 7, status: "done" }), ["say", "x"]]);
  await ctx.gate.reached("taken");
  assert.equal(ctx.owes(anna.id), true);
  ctx.gate.open("taken");
  await ctx.quiet();
  assert.equal(ctx.answers(1)[0].hint, HINTS.ownStatus());
  assert.deepEqual([(await heard()).map((m) => m.state), ctx.owes(anna.id)], [["done"], false]);
}));

test("(6) held back for a sibling: nothing falls behind the next result, and what is taken back is due again", () => withAnna("claude", async (ctx) => {
  const { anna, give, heard } = ctx;
  const bert = await ctx.kid("Bert");
  const [one, two] = [await give({ title: "One" }), await give({ title: "Two" })];
  store.setOwes(bert.id);
  await ctx.write(bert.id, [["gate", "b"], ["report", "done", "BERT-DONE"], ["say", "x"]]);
  await ctx.gate.reached("b");
  const turn = async (...steps) => { const n = ctx.calls().length; await ctx.write(anna.id, [...steps, ["say", "x"]]); await ctx.waitForTruthy(() => ctx.calls().length === n + steps.length && !running.has(anna.id), "Anna's turn"); await settled(); };
  await turn(report("done", "ONE-DONE", `b${one}`));
  assert.equal(ctx.owes(anna.id), true, "the second task");
  await turn(report("done", "TWO-DONE", `b${two}`));
  assert.deepEqual([store.dueReports(anna.id).map((r) => r.text), ctx.owes(anna.id), await heard()], [["ONE-DONE", "TWO-DONE"], false, []]);
  await turn(board({ action: "change", id: `b${two}`, version: versionOf(two), status: "in_progress" }));
  assert.deepEqual([store.dueReports(anna.id).map((r) => r.text), ctx.owes(anna.id)], [["ONE-DONE"], true]);
  await turn(report("done", "TWO-AT-LAST", `b${two}`));
  ctx.gate.open("b");
  await ctx.quiet();
  const [got, ...more] = await heard();
  assert.deepEqual([more, got.text.split("\n").map((l) => /— done: ([A-Z-]+)/.exec(l)?.[1])], [[], ["ONE-DONE", "TWO-AT-LAST", "BERT-DONE"]], got.text);
}, { wake: "all" }));

test("(7) a turn that fails, and a chat that leaves in the middle of one", () => withAnna("claude", async (ctx) => {
  const { anna, give, heard } = ctx;
  await give({ title: "One" });
  await give({ title: "Two" });
  const both = (more) => [report("blocked", "NO-KEY", "b1"), report("done", "TWO-DONE", "b2"), ...more];
  await ctx.write(anna.id, both([["fail", "BROKEN"]]));
  await ctx.quiet();
  const [got, ...more] = await heard();
  assert.deepEqual([more, got.state, ["BROKEN", "NO-KEY", "TWO-DONE", "board:b1", "board:b2"].filter((w) => !got.text.includes(w)), ctx.owes(anna.id)], [[], "error", [], false], got.text);
  await ctx.write(anna.id, both([["gate", "g"], ["say", "x"]]));
  await ctx.gate.reached("g");
  const folder = (await ctx.call("POST", "/api/chat-folders", { workspaceId: ctx.ws.id, name: "Elsewhere" })).body;
  assert.equal((await ctx.call("PATCH", `/api/chats/${anna.id}`, { folderId: folder.id })).status, 200);
  ctx.gate.open("g");
  await ctx.quiet();
  const text = (await heard()).map((m) => m.text).join("\n");
  assert.deepEqual([text.split("NO-KEY").length, text.split("TWO-DONE").length], [2, 2], text);
}));
