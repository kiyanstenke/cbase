// Nothing wakes a chat twice (chats/child-reports.js given, notGiven): a report, a change of the board, the silence of a child is given once, even
// where the row that says so does not take the mark. Otherwise a chat would be woken by the end of the turn it was woken for, again and
// again, and every time a model runs. The database refuses the marks here (a trigger), as it does when the disk is full. At Claude,
// Codex and OpenRouter, and in a tree of all three.
//
//   (1) a report, a task and a word on the board, and the silence of a child arrive once; what is new still arrives; the mark is made up for as
//       soon as it can be, and nothing comes a second time by that
//   (2) a tree of all three, every one of them woken
//
// Sabotages, each seen red (a loop ends because the database takes the marks again once ROWS rows of messages are there):
//   child-reports.js given: `handed` never filled                               => (1), (2)
//   child-reports.js notGiven: the reports / the board / the silence let through => (1)
//   child-reports.js given: the marks not tried again                            => (1) "made up for"
//   wake.js wakeChat: count() throws on, and child-reports.js wakes with it      => (1)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import test from "node:test";

import { settleSoon } from "../electron/server/chats/child-reports.js";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { MODEL, PROVIDERS, withProviders } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const at = (chat) => `chat:${chat.id}`;
const board = (args) => ["tool", "cbase_board", args];
const ROWS = 400; // no test here gets near them

const MARKS = {
  reports: ["UPDATE OF delivered_at ON chat_reports", "1"], wakes: ["UPDATE OF delivered_at ON board_wakes", "1"],
  counted: ["INSERT ON chat_trees", "1"], debts: ["UPDATE OF owes ON chat_family", "NEW.owes = 0 AND OLD.owes = 1"],
};
const refuse = (...names) => { for (const n of names) db.exec(`CREATE TRIGGER refuse_${n} BEFORE ${MARKS[n][0]} WHEN ${MARKS[n][1]} AND (SELECT COUNT(*) FROM messages) < ${ROWS} BEGIN SELECT RAISE(ABORT, 'no room for ${n}'); END`); };
const allow = () => { for (const n of Object.keys(MARKS)) db.exec(`DROP TRIGGER IF EXISTS refuse_${n}`); };

const scene = (run) => withProviders(async (ctx) => {
  const quiet = async () => { for (let i = 0; i < 2; i++) { await ctx.waitForQuiet(); await settled(); } await ctx.waitForQuiet(); };
  const said = async (chat, word) => (await ctx.messages(chat.id)).reduce((n, m) => n + m.text.split(word).length - 1, 0);
  await run({ ...ctx, quiet, said });
  const rows = db.prepare("SELECT COUNT(*) AS n FROM messages").get().n;
  assert.ok(rows < ROWS / 2, `${rows} rows`);
});

for (const p of PROVIDERS) {
  test(`(1) ${p}: given once, although nothing can be marked`, () => scene(async (ctx) => {
    const { quiet, said } = ctx;
    const lead = await ctx.chatAt(p);
    const anna = await ctx.kid(lead.id, "Anna", [["say", "ready"]], { model: MODEL[p], wake: "never" });
    await quiet();
    store.setWakeMode(anna.id, "each");
    refuse("reports", "wakes", "counted");
    await ctx.write(anna.id, [["report", "done", "RESULT-ONE"], board({ action: "create", title: "WORD-ONE", mention: [at(lead)] }), ["say", "x"]]);
    await quiet();
    assert.deepEqual([await said(lead, "RESULT-ONE"), await said(lead, "WORD-ONE")], [1, 1], "the end of the turn it was woken for gives nothing again");
    await ctx.write(lead.id, [board({ action: "create", title: "TASK-ONE", assignee: at(anna) }), ["say", "x"]]);
    await quiet();
    assert.equal(await said(anna, "TASK-ONE"), 1);
    await ctx.write(anna.id, [["report", "done", "RESULT-TWO"], ["say", "x"]]);
    await quiet();
    assert.deepEqual([await said(lead, "RESULT-ONE"), await said(lead, "RESULT-TWO")], [1, 1], "what is new goes through");
    assert.deepEqual([store.dueReports(anna.id).map((r) => r.text), store.openBoardWakes().length], [["RESULT-TWO"], 2], "refused indeed");
    allow();
    await settled();
    assert.deepEqual([store.dueReports(anna.id), store.openBoardWakes()], [[], []], "made up for");
    await quiet();
    assert.deepEqual([await said(lead, "RESULT-ONE"), await said(lead, "RESULT-TWO"), await said(lead, "WORD-ONE"), await said(anna, "TASK-ONE")], [1, 1, 1, 1]);
    // The silence of a child, whose debt cannot be struck off.
    store.clearOwes(anna.id);
    const net = T("It has stopped working."), before = await said(lead, net);
    refuse("debts");
    store.setOwes(anna.id);
    await quiet();
    assert.equal(await said(lead, net), before + 1);
    allow();
    await quiet();
    assert.deepEqual([await said(lead, net), ctx.owes(anna.id)], [before + 1, false]);
  }));
}

test("(2) a tree of all three, everybody woken once", () => scene(async (ctx) => {
  const { quiet, said } = ctx;
  const lead = await ctx.chatAt("claude");
  const kids = [];
  for (const p of ["codex", "openrouter"]) kids.push(await ctx.kid(lead.id, p, [["say", "ready"]], { model: MODEL[p], wake: "never" }));
  await quiet();
  for (const k of kids) store.setWakeMode(k.id, "each");
  refuse("reports", "wakes", "counted");
  const [cody, ora] = kids;
  await ctx.write(cody.id, [["report", "done", "FROM-CODY"], board({ action: "create", title: "ACROSS", mention: [at(ora)] }), ["say", "x"]]);
  await ctx.write(ora.id, [["report", "blocked", "FROM-ORA"], board({ action: "create", title: "BACK", mention: [at(cody)] }), ["say", "x"]]);
  await quiet();
  assert.deepEqual([await said(lead, "FROM-CODY"), await said(lead, "FROM-ORA"), await said(ora, "ACROSS"), await said(cody, "BACK")], [1, 1, 1, 1]);
}));
