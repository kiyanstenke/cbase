// The board when chats come and go (server/board/wakes.js freeLeavers, chats/child-reports.js, change.js freeTasksOf).
//
//   (1) a chat that is moved out of the tree or deleted: its unfinished tasks are free, its questions and what it followed are over, who
//       could take the task hears of it once; what it had held back for its parent goes out with its report; a done task keeps its name
//   (2) a whole branch leaves with it; a chat that only goes to the archive keeps everything, and nobody is woken
//   (3) a done task whose assignee left is free when it is opened again, and so is one that comes back from the trash; told once
//   (4) the server starts again: what a chat held back whose turn nobody repeats goes out, once; a target whose turn was cut off waits
//       until that is taken up again; a row whose reason is over falls and nobody is woken
//   (5) the automatic archive leaves a chat alone that has an unfinished task or an open question to the person
//   (6) a person's fork stands in no tree: it is told that the board of its history is not its own; a fork without a board hears nothing
//   (7) a row of a chat outside of the tree, or of one in the archive, reaches nobody
//   (8) a project that is removed leaves its chats, their tree and their board; a workspace takes them with it, and nothing of a board is left
//
// Sabotages, each seen red:
//   child-reports.js settleSoon: freeLeavers left out                                               => (1), (2)
//   change.js freeTasksOf: questions and what was followed stay                                     => (1)
//   child-reports.js leavesFamily: only the report                                                  => (1)
//   child-reports.js reportsRestartGrace: boardWakesHeldBy not asked / settleChat: `interrupted` not asked => (4)
//   store/chats.js AUTO_ARCHIVE_SQL: without the tasks / without the questions                      => (5)
//   fork.js forkChat: nothing remembered for a person's fork / what the original had not heard yet   => (6)
//   wakes.js holds: the tree not looked at                                                          => (7)
//   store/workspaces.js deleteProject: its chats deleted / store/board.js board_gone: not made      => (8)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { reportsAtServerStart, reportsRestartGrace, settleSoon } from "../electron/server/chats/child-reports.js";
import { LEFT_TREE } from "../electron/server/board/digest.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { PROVIDERS, withProviders } from "./chat-tree-harness.mjs";
import { makeProject } from "./server-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const at = (chat) => `chat:${chat.id}`;
const board = (args) => ["tool", "cbase_board", args];

const withBoard = (run, opts) => withProviders(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const quiet = async () => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
  const heard = async (chat) => (await ctx.messages(chat.id)).filter((m) => m.kind === "board").map((m) => m.text);
  const kid = async (parent, title) => { const c = await ctx.kid(parent.id, title, [["say", "ready"]], { wake: "never" }); await quiet(); store.clearOwes(c.id); return c; };
  const tool = async (chat, args) => { const r = await ctx.call("POST", `/api/chats/${chat.id}/agent-board`, args); assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  const human = async (method, rest, body) => { const r = await ctx.call(method, `/api/chats/${lead.id}/board${rest}`, body); assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  await run({ ...ctx, lead, quiet, heard, kid, tool, human });
}, opts);
const taskOf = (n) => { const e = store.boardEntry(n); return [e.assignee, e.status]; };

test("(1) moved away or deleted: tasks free, questions over, who can take it hears once", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  for (const way of ["moved", "deleted"]) {
    const anna = await ctx.kid(lead, `Anna ${way}`);
    const n = store.boardEntries(lead.id).length;
    const key = (i) => `b${n + i}`;
    await tool(lead, { action: "create", title: "Work", assignee: at(anna), status: "in_progress" });
    await tool(lead, { action: "create", title: "Finished", assignee: at(anna), status: "done" });
    await ctx.quiet();
    await tool(anna, { action: "create", title: "Blue?", mention: ["human"] });
    await tool(anna, { action: "follow", id: key(1) });
    await ctx.quiet();
    const before = (await ctx.heard(lead)).length;
    store.setWakeMode(anna.id, "each");
    // A word to her parent and a report, both held until the end of her turn; moved in the middle of it, that comes too late.
    await ctx.write(anna.id, [board({ action: "reply", id: key(3), text: "LAST-WORD", mention: [at(lead)] }), ["report", "blocked", "CANNOT"], ["gate", way], ["say", "x"]]);
    await ctx.gate.reached(way);
    assert.equal((await ctx.heard(lead)).length, before);
    if (way === "moved") {
      const folder = (await ctx.call("POST", "/api/chat-folders", { workspaceId: ctx.ws.id, name: "Elsewhere" })).body;
      assert.equal((await ctx.call("PATCH", `/api/chats/${anna.id}`, { folderId: folder.id })).status, 200);
      ctx.gate.open(way);
    } else { // a chat at work is not deleted
      ctx.gate.open(way);
      await ctx.quiet();
      assert.equal((await ctx.call("DELETE", `/api/chats/${anna.id}`)).status, 200);
    }
    await ctx.quiet();
    assert.deepEqual([taskOf(n + 1)[0], taskOf(n + 2)], [null, [anna.id, "done"]], way);
    assert.deepEqual([store.boardAsks(lead.id), store.boardFollowers(lead.id).filter((f) => f.chatId === anna.id)], [[], []], way);
    const said = (await ctx.heard(lead)).slice(before).join("\n");
    assert.deepEqual([said.split("LAST-WORD").length, said.split("CANNOT").length, said.split(`[${key(1)}] free`).length], [2, 2, 2], `${way}: ${said}`);
    assert.equal(store.boardLog(n + 1).filter((r) => r.kind === "freed").length, 1);
  }
}));

test("(2) a branch leaves with its chat; the archive frees nothing and wakes nobody", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  const anna = await ctx.kid(lead, "Anna"), below = await ctx.kid(anna, "Below"), bert = await ctx.kid(lead, "Bert");
  await tool(lead, { action: "create", title: "Deep", assignee: at(below), status: "in_progress" });
  await tool(lead, { action: "create", title: "Bert's", assignee: at(bert), status: "in_progress" });
  await ctx.quiet();
  const before = (await ctx.heard(lead)).length;
  assert.equal((await ctx.call("PUT", `/api/chats/${bert.id}/archive`, { archived: true })).status, 200);
  await ctx.quiet();
  assert.deepEqual([taskOf(2), (await ctx.heard(lead)).length], [[bert.id, "in_progress"], before]);
  store.updateChat(anna.id, { parentChatId: null });
  await ctx.quiet();
  assert.deepEqual([taskOf(1), (await ctx.heard(lead)).slice(before).length], [[null, "open"], 1]);
}));

test("(3) opened again or fetched from the trash: whoever left does not have it", () => withBoard(async (ctx) => {
  const { lead, tool, human } = ctx;
  const anna = await ctx.kid(lead, "Anna");
  await tool(lead, { action: "create", title: "Was done", assignee: at(anna), status: "done" });
  await tool(lead, { action: "create", title: "In the trash", assignee: at(anna), status: "in_progress" });
  await human("DELETE", "/b2?version=2");
  store.updateChat(anna.id, { parentChatId: null });
  await ctx.quiet();
  assert.deepEqual([taskOf(1), taskOf(2)[0]], [[anna.id, "done"], anna.id]);
  await human("PATCH", "/b1", { version: 1, status: "open" });
  await human("POST", "/b2/restore", {});
  await ctx.quiet();
  assert.deepEqual([taskOf(1), taskOf(2)], [[null, "open"], [null, "open"]]);
  const said = (await ctx.heard(lead)).join("\n");
  assert.deepEqual([said.split("[b1] free").length, said.split("[b2] free").length], [2, 2], said);
}));

for (const p of PROVIDERS) {
  test(`(4) ${p}: after a restart nothing stays held, and a target that was cut off waits`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p, { title: "Boss" });
    const quiet = async () => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
    const model = lead.model ? `${p}::${lead.model}` : undefined;
    const [anna, bert] = [await ctx.kid(lead, "Anna"), await ctx.kid(lead, "Bert")];
    await ctx.tool(lead, { action: "create", title: "Told", status: "open" });
    await ctx.tool(lead, { action: "create", title: "Over", status: "open" });
    await quiet();
    // What a server leaves that died in the middle of the lead's turn.
    const now = Date.now();
    const row = (entryId, target) => {
      store.changeBoardEntry(entryId, { assignee: target, assignedBy: lead.id }, { version: store.nextBoardVersion(lead.id), by: lead.id, name: "Boss", at: now });
      const logId = store.boardLog(entryId)[0].id;
      store.addBoardWake({ rootId: lead.id, target, entryId, logId, reason: "assigned", actor: lead.id, held: true, at: now });
    };
    row(1, anna.id); row(2, bert.id);
    store.changeBoardEntry(2, { status: "done" }, { version: store.nextBoardVersion(lead.id), by: lead.id, name: "Boss", at: now });
    await settled();
    assert.deepEqual([await ctx.heard(anna), await ctx.heard(bert)], [[], []], "held");
    store.setActiveRun(anna.id, { kind: "chat", prompt: "x", startedAt: now });
    reportsAtServerStart();
    reportsRestartGrace();
    await settled();
    assert.deepEqual([await ctx.heard(anna), store.openBoardWakes({ target: anna.id, held: false }).length], [[], 1], "her own turn first");
    store.clearActiveRun(anna.id);
    await quiet();
    assert.deepEqual([(await ctx.heard(anna)).length, (await ctx.heard(bert)).length, store.boardTargetsDue()], [1, 0, []], String(model));
    reportsRestartGrace();
    await quiet();
    assert.equal((await ctx.heard(anna)).length, 1, "once");
  }));
}

test("(5) the automatic archive", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  const [task, ask, done, none] = [await ctx.kid(lead, "Task"), await ctx.kid(lead, "Ask"), await ctx.kid(lead, "Done"), await ctx.kid(lead, "None")];
  await tool(lead, { action: "create", title: "A", assignee: at(task), status: "blocked" });
  await tool(ask, { action: "create", title: "B?", mention: ["human"] });
  await tool(lead, { action: "create", title: "C", assignee: at(done), status: "done" });
  await ctx.quiet();
  const names = () => store.autoArchiveCandidates(Date.now() + 1e9).map((id) => store.getChat(id.id ?? id).title).filter((t) => t !== "Lead").sort();
  assert.deepEqual(names(), ["Done", "None"]);
  await ctx.human("POST", "/b2/replies", { text: "Yes." });
  await ctx.human("PATCH", "/b1", { version: 1, status: "done" });
  await ctx.quiet();
  assert.deepEqual(names(), ["Ask", "Done", "None", "Task"]);
}));

test("(6) a fork of a chat with a board", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  await ctx.write(lead.id, [["say", "one"]]);
  await ctx.quiet();
  const fork = async () => { const r = await ctx.call("POST", `/api/chats/${lead.id}/fork`, {}); assert.ok(r.status < 300, JSON.stringify(r)); return r.body.chat || r.body; };
  const says = (text) => text.split(LEFT_TREE).length - 1;
  const first = async (chat) => { await ctx.write(chat.id, [["say", "x"]]); await ctx.quiet(); return ctx.turns().at(-1).text; };
  assert.equal(says(await first(await fork())), 0);
  await tool(lead, { action: "create", title: "Rule", text: "R" });
  const forked = await fork();
  assert.equal(says(await first(forked)), 1);
  assert.equal(says(await first(forked)), 0, "once");
  // The fork of a fork that has not taken a turn yet has the same history; one that has a board of its own by then hears both.
  const [again, own] = [await fork(), await fork()];
  const twice = await ctx.call("POST", `/api/chats/${again.id}/fork`, {});
  assert.equal(says(await first(twice.body.chat || twice.body)), 1);
  await tool(own, { action: "create", title: "OF-ITS-OWN" });
  assert.equal(says(await first(own)), 1);
}));

test("(7) nobody outside of the tree, nobody in the archive", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  const [anna, bert] = [await ctx.kid(lead, "Anna"), await ctx.kid(lead, "Bert")];
  await ctx.write(lead.id, [
    board({ action: "create", title: "For Anna", assignee: at(anna) }), board({ action: "create", title: "For Bert", assignee: at(bert) }), ["gate", "g"], ["say", "x"],
  ]);
  await ctx.gate.reached("g");
  store.updateChat(anna.id, { parentChatId: null });
  store.archiveChat(bert.id);
  ctx.gate.open("g");
  await ctx.quiet();
  assert.deepEqual([await ctx.heard(anna), await ctx.heard(bert)], [[], []]);
  assert.deepEqual([store.getChat(bert.id).archivedAt > 0, store.boardTargetsDue().filter((t) => t !== lead.id)], [true, []], "and none of them is waited for");
  // A mention that waits for the end of a cut-off turn, and before that comes she is moved.
  const cora = await ctx.kid(lead, "Cora");
  store.setActiveRun(cora.id, { kind: "chat", prompt: "x", startedAt: Date.now() });
  await tool(lead, { action: "create", title: "Look", mention: [at(cora)] });
  await settled();
  assert.equal(store.openBoardWakes({ target: cora.id }).length, 1);
  store.updateChat(cora.id, { parentChatId: null });
  store.clearActiveRun(cora.id);
  await ctx.quiet();
  assert.deepEqual([await ctx.heard(cora), store.openBoardWakes({ target: cora.id })], [[], []]);
}));

test("(8) a project and a workspace that go", () => withBoard(async (ctx) => {
  const { lead, tool } = ctx;
  const folder = path.join(ctx.root, "project");
  fs.mkdirSync(folder);
  const project = await makeProject(ctx.base, ctx.ws.id, folder);
  store.updateChat(lead.id, { projectId: project.id });
  const anna = await ctx.kid(lead, "Anna");
  await tool(lead, { action: "create", title: "Build it", assignee: at(anna), status: "blocked" });
  await tool(lead, { action: "create", title: "Ask", mention: ["human"] });
  await ctx.quiet();
  assert.equal(store.deleteProject(ctx.ws.id, project.id), true);
  await ctx.quiet();
  const { entries, members } = await ctx.human("GET", "");
  assert.deepEqual([store.getChat(anna.id).projectId, entries.map((e) => e.id).sort(), members.map((m) => m.id).sort()], [null, ["b1", "b2"], [lead.id, anna.id].sort()]);
  assert.deepEqual(taskOf(1), [anna.id, "blocked"]);
  store.deleteWorkspace(ctx.ws.id);
  const left = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'board%'").all().map(({ name }) => [name, db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n]);
  assert.ok(left.length >= 8, String(left.length));
  assert.deepEqual(left.filter(([, n]) => n), []);
}));
