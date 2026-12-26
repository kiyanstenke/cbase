// Writing a board (board/change.js): what stands afterwards, and who is to hear of it — the rows of the outbox. A real store per test, no
// server; delivering is not part of it.
//
// Sabotages, each seen red:
//   change.js Board.wake: the actor not left out                                                       => (1), (5)
//   change.js Board.assigned: a row although the task still waits                                      => (1)
//   change.js settle: every free task counted, not only those that waited                              => (1)
//   change.js changeEntry: `returned` not called                                                       => (2)
//   change.js Board.wake: a second row instead of the strongest reason / `held` of the last one wins   => (3), (4)
//   change.js changeEntry: a pin or a tag wakes who follows                                            => (3)
//   change.js constructor: `inTurn` always false; a mention waits as well                               => (4)
//   change.js addReply: the questions not ended / Board.mentioned: a second question wakes again       => (5)
//   change.js sawAsks: not asked at all; the version of the ask not raised when asked again            => (12)
//   change.js deleteEntry: who asked is not woken / their questions stay open                          => (13)
//   change.js restoreEntry: neither `assigned` nor `returned`                                          => (14)
//   change.js changeEntry: `released` not called / released: other tasks not looked at                 => (15)
//   change.js addReply: `version` left out of `answered`, or out of `endAsks`                           => (17)
//   change.js changeEntry: `anew` not called when a finished task is opened / called also with a new assignee / without `returned` => (18)
//   change.js Board.read, freshReply, addReply: a version above the clock of the board passes          => (16)
//   view.js readBoard: questions of chats that left the tree                                           => (5)
//   change.js takeEntry: takeable not asked; setOwes dropped, or also with `never`                     => (6)
//   change.js changeEntry: stale by every field sent, not by those that differ                         => (7)
//   change.js boardChange: without the transaction                                                     => (8)
//   change.js boardChange: delivers inside the transaction; a throw of the delivery comes through      => (9)
//   change.js dropForGood: without `trash: true`                                                       => (10)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  addReply, boardChange, changeEntry, changeReply, closeQuestions, createEntry, deleteEntry, deleteReply, dropForGood, follow, restoreEntry, restoreReply, restoreWording, setBoardDelivery, takeEntry,
} from "../electron/server/board/change.js";
import { HUMAN, versionOf } from "../electron/server/board/rules.js";
import { readBoard } from "../electron/server/board/view.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";

const chat = (id, parentChatId = null) => store.createChat({ id, workspaceId: "ws", title: id.toUpperCase(), parentChatId, createdAt: 1, updatedAt: 1 });
/** root with a and b, a with c; another tree of its own. */
function withBoard(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-board-change-"));
  try {
    store.initStore(dir);
    store.createWorkspace({ id: "ws", name: "W", path: "/w", createdAt: 1 });
    for (const [id, parent] of [["root"], ["a", "root"], ["b", "root"], ["c", "a"], ["other"]]) chat(id, parent);
    run();
  } finally {
    setBoardDelivery(null);
    running.clear();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const act = (actor, compute) => {
  const r = boardChange(actor === HUMAN ? "root" : actor, actor, compute);
  if (r.refused) throw new Error(`refused: ${r.refused.code} ${JSON.stringify(r.refused.d)}`);
  return r;
};
const refused = (actor, compute, chatId = actor === HUMAN ? "root" : actor) => { const { refused: r } = boardChange(chatId, actor, compute); return r && [r.code, r.d.who ?? r.d.field ?? r.d.id]; };
const create = (actor, fields) => act(actor, (b) => createEntry(b, { title: "T", ...fields })).result;
const change = (actor, id, fields, version = null) => act(actor, (b) => changeEntry(b, id, fields, version));
const say = (actor, id, fields) => act(actor, (b) => addReply(b, id, { text: "r", ...fields }));
const told = (r) => r.wakes.map((w) => `${w.target} ${w.reason} b${w.entryId}`).sort();
const asks = () => store.boardAsks("root").map((a) => [a.entryId, a.chatId]);
const kinds = (id) => store.boardLog(id).map((r) => r.kind);

test("(1) an assignment wakes once nothing stands before the task, then as free; nobody hears of what it did itself", () => withBoard(() => {
  const first = act("root", (b) => createEntry(b, { title: "First", assignee: "a" }));
  assert.deepEqual([first.result.status, first.result.assignedBy, told(first)], ["open", "root", ["a assigned b1"]]);
  const second = act("root", (b) => createEntry(b, { title: "Second", assignee: "c", after: [1] }));
  assert.deepEqual([told(second), second.later], [[], [{ target: "c", entryId: 2 }]]);
  create("b", { title: "Mine next", assignee: "b", after: [2] });
  create("root", { title: "Free all along", status: "open" });
  const done = change("a", 1, { status: "done" });
  assert.deepEqual([told(done), done.freed], [["c free b2"], [2]]);
  assert.deepEqual(store.openBoardWakes({ target: "c" }).map((w) => [w.reason, w.actor, w.entryId, w.logId, w.held]), [["free", "a", 2, store.boardLog(1).at(-1).id, false]]);
  const mine = act("b", (b) => changeEntry(b, 2, { status: "done" }, null));
  assert.deepEqual([told(mine), mine.freed], [[], [3]], "who sets its own next task free reads it in the answer");
  assert.deepEqual(told(act("a", (b) => createEntry(b, { title: "Own", assignee: "a" }))), []);
  assert.deepEqual(told(change("root", 1, { assignee: "c" })), [], "a finished task calls nobody");
}));

test("(2) who comes next: a task given back, one without anybody, one whose assignee is in the archive", () => withBoard(() => {
  create("b", { title: "Given back", assignee: "a" });
  change("a", 1, { status: "in_progress" });
  const back = change("a", 1, { assignee: null });
  assert.deepEqual([told(back), back.result.status, back.result.assignedBy], [["b free b1"], "open", null]);
  create("c", { title: "Nobody's", status: "open", after: [1] });
  create("b", { title: "Archived", assignee: "c", after: [1] });
  store.archiveChat("c", 5);
  assert.deepEqual(told(change("a", 1, { status: "done" })), ["b free b3", "root free b2"], "its author is in the archive: the root; the other one: who assigned it");
  assert.deepEqual(told(change(HUMAN, 3, { assignee: HUMAN })), []);
  assert.deepEqual(told(change(HUMAN, 3, { assignee: null })), ["b free b3"]);
}));

test("(3) one row per target and entry, the strongest reason; who follows hears of changes, not of pins, tags and references", () => withBoard(() => {
  create("root", { title: "Followed", tags: ["Api"] });
  act("b", (b) => follow(b, { id: 1 }));
  act("c", (b) => follow(b, { tag: "API" }));
  assert.deepEqual(told(change("a", 1, { text: "new" })), ["b followed b1", "c followed b1"]);
  assert.deepEqual(told(change("a", 1, { pinned: true, refs: ["x"] })), []);
  assert.deepEqual(told(change("a", 1, { tags: [] })), []);
  assert.deepEqual(told(change("a", 1, { status: "open", tags: ["api"] })), ["b followed b1", "c followed b1"]);
  assert.deepEqual(told(change("a", 1, { assignee: "b", mentions: ["b", "c"] })), ["b assigned b1", "c mentioned b1"]);
  assert.deepEqual(told(act("a", (b) => createEntry(b, { title: "Another", tags: ["api"] }))), ["c followed b2"]);
  store.archiveChat("c", 5);
  assert.deepEqual(told(change("a", 1, { status: "done" })), ["b followed b1"]);
  act("b", (b) => follow(b, { id: 1, on: false }));
  assert.deepEqual(told(change("a", 1, { text: "newer" })), []);
}));

test("(4) in the middle of a turn everything waits for its end, except what is said to somebody other than the parent", () => withBoard(() => {
  create("root", {});
  const held = (r) => Object.fromEntries(r.wakes.map((w) => [w.target, w.held]));
  act("b", (b) => follow(b, { id: 1 })); // so b is told of every line twice: named, and as a follower
  running.add("a");
  assert.deepEqual(held(change("a", 1, { assignee: "b" })), { b: true });
  assert.deepEqual(held(say("a", 1, { mentions: ["b", "c", "root", HUMAN] })), { b: false, c: false, root: true, [HUMAN]: false });
  assert.deepEqual(held(act("a", (b) => createEntry(b, { title: "x", assignee: "b", mentions: ["b"] }))), { b: false }, "both at once: it goes at once");
  assert.deepEqual(held(change("b", 1, { assignee: "c" })), { c: false }, "no turn, nothing to wait for");
  running.add("root");
  assert.deepEqual(held(change(HUMAN, 1, { assignee: "a" })), { a: false, b: false }, "the person has no turn");
  assert.deepEqual(store.openBoardWakes({ held: true }).map((w) => [w.actor, w.target]), [["a", "b"], ["a", "root"]]);
}));

test("(5) a question to the person stays open until it is answered, dismissed or taken back; the answer wakes who asked", () => withBoard(() => {
  create("a", { title: "Keep them?" });
  assert.deepEqual(told(say("a", 1, { mentions: [HUMAN] })), [`${HUMAN} mentioned b1`]);
  assert.deepEqual(told(say("a", 1, { mentions: [HUMAN] })), [], "it is asked already");
  say("c", 1, { mentions: [HUMAN] });
  assert.deepEqual(asks(), [[1, "a"], [1, "c"]]);
  assert.deepEqual(told(say(HUMAN, 1, { text: "yes" })), ["a answer b1", "c answer b1"]);
  assert.deepEqual(asks(), []);
  assert.deepEqual(told(say(HUMAN, 1, { text: "by the way" })), [], "a comment wakes nobody");
  assert.deepEqual(told(say(HUMAN, 1, { mentions: ["b"] })), ["b mentioned b1"]);

  say("a", 1, { mentions: [HUMAN] });
  const closed = act(HUMAN, (b) => closeQuestions(b, 1, versionOf(store.boardEntry(1))));
  assert.deepEqual([told(closed), asks(), closed.unchanged], [[], [], false]);
  assert.equal(act(HUMAN, (b) => closeQuestions(b, 1, versionOf(store.boardEntry(1)))).unchanged, true);
  change("a", 1, { mentions: [HUMAN] });
  change("c", 1, { mentions: [] });
  assert.deepEqual(asks(), [[1, "a"]], "only its own");
  change("a", 1, { mentions: [] });
  assert.deepEqual(asks(), []);
  change("a", 1, { mentions: [HUMAN], status: "blocked" });
  change("b", 1, { status: "done" });
  assert.deepEqual(asks(), [[1, "a"]], "somebody else's done does not answer it");
  change("a", 1, { status: "open" });
  change("a", 1, { status: "done" });
  assert.deepEqual(asks(), []);

  // The task of the person: what they do with it is an answer to who gave it.
  create("b", { title: "Send the logo", assignee: HUMAN });
  assert.deepEqual(told(change(HUMAN, 2, { status: "in_progress" })), ["b answer b2"]);
  say("a", 2, { mentions: [HUMAN] });
  store.archiveChat("b", 5);
  assert.deepEqual(told(change(HUMAN, 2, { status: "done" })), ["a answer b2", "root answer b2"], "in the archive: the next one");
  assert.deepEqual(asks(), []);
  say("c", 2, { mentions: [HUMAN] });
  store.updateChat("c", { parentChatId: null });
  assert.deepEqual(readBoard("root").asks, [], "it left the tree, and its question with it");
}));

test("(6) taking: only what is free; a child that takes a task owes its parent the result", () => withBoard(() => {
  create("root", { title: "Free", status: "open", after: [] });
  create("root", { title: "Taken", assignee: "b" });
  create("root", { title: "Done", status: "done" });
  create("root", { title: "No task" });
  store.setWakeMode("c", "never");
  const mine = act("a", (b) => takeEntry(b, 1));
  assert.deepEqual([mine.result.assignee, mine.result.status, mine.result.assignedBy, kinds(1)], ["a", "in_progress", "a", ["create", "assign", "status"]]);
  assert.ok(store.familyOf("a").owes);
  assert.equal(act("a", (b) => takeEntry(b, 1)).unchanged, true, "mine already");
  assert.deepEqual([2, 3, 4, 9].map((id) => refused("a", (b) => takeEntry(b, id))), [["TAKEN", "b"], ["DONE", 3], ["NO_TASK", 4], ["UNKNOWN_ENTRY", 9]]);
  store.archiveChat("b", 5);
  assert.equal(act("c", (b) => takeEntry(b, 2)).result.assignee, "c");
  assert.ok(!store.familyOf("c").owes, "its parent does not want to be woken by it");
  store.clearOwes("a");
  const last = create("a", { title: "For the root", status: "open" }).id;
  act("root", (b) => takeEntry(b, last));
  assert.ok(!store.familyOf("root").owes, "it has no parent");
}));

test("(7) stale is only what somebody else changed too; what changes nothing writes nothing", () => withBoard(() => {
  const read = versionOf(create("a", { title: "T", text: "one", status: "open", tags: ["x"] }));
  change("b", 1, { text: "two" });
  assert.equal(change("a", 1, { status: "blocked" }, read).result.status, "blocked", "the text of somebody else is no conflict");
  assert.deepEqual(refused(HUMAN, (b) => changeEntry(b, 1, { text: "three", status: "blocked" }, read)), ["STALE", "b"], "who reworded it, not who moved the status since");
  assert.deepEqual(refused("b", (b) => changeEntry(b, 1, { status: "done" }, read)), ["STALE", "a"]);
  assert.deepEqual(refused("c", (b) => deleteEntry(b, 1, read)), ["STALE", "a"]);
  const before = [store.boardVersion("root"), kinds(1).length];
  assert.equal(change("c", 1, { title: "T", text: "two", status: "blocked", tags: ["x"], assignee: null }, read).unchanged, true, "everybody wants the same");
  assert.deepEqual([store.boardVersion("root"), kinds(1).length], before);

  const said = say("a", 1, { text: "r", refs: ["p"] }).result;
  assert.deepEqual(refused("b", (b) => changeReply(b, 1, 1, { text: "s" }, said.version - 1)), ["STALE", "a"]);
  assert.equal(act("b", (b) => changeReply(b, 1, 1, { text: "r", refs: ["p"] }, said.version)).unchanged, true);
  act("b", (b) => changeReply(b, 1, 1, { text: "s" }, said.version));
  assert.deepEqual(refused("a", (b) => deleteReply(b, 1, 1, said.version)), ["STALE", "b"]);
  assert.equal(versionOf(store.boardEntry(1)), before[0], "a reply does not make the entry stale");
}));

test("(8) all or nothing; who is not reachable cannot be given a task", () => withBoard(() => {
  create("a", { title: "x".repeat(10), text: "x".repeat(7000), pinned: true });
  const version = store.boardVersion("root");
  assert.deepEqual(refused("a", (b) => createEntry(b, { title: "T", text: "x".repeat(2000), pinned: true, mentions: ["b", HUMAN] })), ["LIMIT", "pinnedText"]);
  assert.deepEqual([store.boardVersion("root"), store.boardEntries("root").length, store.openBoardWakes().length, asks().length], [version, 1, 0, 0]);
  store.archiveChat("b", 5);
  assert.deepEqual(refused(HUMAN, (b) => changeEntry(b, 1, { assignee: "b" }, null)), ["ARCHIVED_TARGET", "b"]);
  assert.deepEqual(refused("a", (b) => addReply(b, 1, { text: "r", mentions: ["b"] })), ["ARCHIVED_TARGET", "b"]);
  assert.deepEqual(refused("a", (b) => createEntry(b, { title: "T", assignee: "other" })), ["UNKNOWN_CHAT", "other"]);
  assert.deepEqual(refused("other", (b) => changeEntry(b, 1, { title: "x" }, null)), ["UNKNOWN_ENTRY", 1], "another tree");
  assert.deepEqual(refused("b", (b) => createEntry(b, { title: "T" })), ["ARCHIVED", undefined]);
  assert.deepEqual(refused("nobody", (b) => createEntry(b, { title: "T" })), ["NO_CHAT", undefined]);
}));

test("(9) what brings the rows to their targets is called after every change, once it stands", () => withBoard(() => {
  const calls = [];
  setBoardDelivery(({ rootId }) => {
    db.exec("BEGIN"); // the queue of a chat opens a transaction of its own
    calls.push([rootId, store.openBoardWakes().length]);
    db.exec("COMMIT");
  });
  create("root", { assignee: "a" });
  assert.deepEqual(calls, [["root", 1]]);
  refused("a", (b) => createEntry(b, { title: "T", assignee: "other" }));
  change("a", 1, { title: "T" });
  assert.equal(calls.length, 1, "nothing was written");
  setBoardDelivery(() => { throw new Error("on purpose"); });
  assert.equal(create("a", { title: "stands" }).title, "stands");
}));

test("(10) the trash: it holds nothing up, gives back what it took, and only from there something goes for good", () => withBoard(() => {
  create("root", { title: "Before", status: "open" });
  create("root", { title: "After", assignee: "b", after: [1] });
  assert.deepEqual(told(act("a", (b) => deleteEntry(b, 1, versionOf(store.boardEntry(1))))), ["b free b2"]);
  assert.deepEqual(refused("a", (b) => addReply(b, 1, { text: "r" })), ["UNKNOWN_ENTRY", 1]);
  assert.deepEqual(refused("a", (b) => changeEntry(b, 2, { after: [1, 2] }, null)), ["CYCLE", 2]);
  assert.equal(change("a", 2, { after: [1], title: "A" }).result.title, "A", "what it waited for before may stay in the list");
  act("a", (b) => restoreEntry(b, 1));
  assert.deepEqual(refused("a", (b) => changeEntry(b, 1, { after: [2] }, null)), ["CYCLE", 1]);
  assert.deepEqual(refused("a", (b) => restoreEntry(b, 1)), ["NOT_IN_TRASH", 1]);
  assert.deepEqual(refused(HUMAN, (b) => dropForGood(b, 1)), ["NOT_IN_TRASH", 1]);

  const said = say("a", 1, {}).result;
  act("b", (b) => deleteReply(b, 1, said.n, said.version));
  assert.deepEqual(refused("a", (b) => changeReply(b, 1, said.n, { text: "x" }, store.boardVersion("root"))), ["UNKNOWN_ENTRY", "b1, reply 1"]);
  assert.equal(act("a", (b) => restoreReply(b, 1, said.n)).result.deletedAt, null);
  assert.deepEqual(refused("a", (b) => restoreReply(b, 1, said.n)), ["NOT_IN_TRASH", "b1, reply 1"]);

  for (const id of [1, 2]) act(HUMAN, (b) => deleteEntry(b, id, versionOf(store.boardEntry(id))));
  assert.equal(act(HUMAN, (b) => dropForGood(b)).result, 2);
  assert.deepEqual(store.boardEntries("root"), []);
  assert.equal(create("a", {}).id, 3, "a number is never given twice");
}));

test("(11) following: at most 50, and only in the tree the chat is in", () => withBoard(() => {
  create("root", {});
  for (let i = 0; i < 50; i++) act("c", (b) => follow(b, { tag: `t${i}` }));
  assert.deepEqual(refused("c", (b) => follow(b, { id: 1 })), ["LIMIT", "follows"]);
  assert.equal(act("c", (b) => follow(b, { tag: "T0" })).result.length, 50, "already");
  assert.deepEqual(refused("a", (b) => follow(b, { id: 7 })), ["UNKNOWN_ENTRY", 7]);
  store.updateChat("c", { parentChatId: null });
  assert.deepEqual(act("c", (b) => follow(b, { tag: "new" })).result.map((f) => f.tag), ["new"]);
  assert.equal(store.boardVersion("root"), 1, "following is no change of the board");
}));

test("(12) the person ends only questions they have seen", () => withBoard(() => {
  const read = () => versionOf(store.boardEntry(1));
  create("a", { title: "Keep them?", status: "open", mentions: [HUMAN] });
  const seen = read();
  say("b", 1, { text: "By the way, it is old." });
  assert.equal(read(), seen, "a reply alone is no question");
  say("c", 1, { text: "And may I drop the table?", mentions: [HUMAN] });
  for (const end of [(b) => closeQuestions(b, 1, seen), (b) => changeEntry(b, 1, { status: "done" }, seen), (b) => deleteEntry(b, 1, seen)]) assert.deepEqual(refused(HUMAN, end), ["STALE", "c"]);
  assert.deepEqual(asks(), [[1, "a"], [1, "c"]]);
  assert.equal(change("b", 1, { status: "blocked" }, seen).result.status, "blocked", "the change of a chat does not become stale by it");
  const both = read();
  change("a", 1, { mentions: [HUMAN] });
  assert.deepEqual(refused(HUMAN, (b) => closeQuestions(b, 1, both)), ["STALE", "a"], "the same chat with another question");
  act(HUMAN, (b) => closeQuestions(b, 1, read()));
  assert.deepEqual(asks(), []);
}));

test("(13) a chat whose question another chat throws away hears of it", () => withBoard(() => {
  create("a", { title: "Keep them?", mentions: [HUMAN] });
  say("b", 1, { mentions: [HUMAN] });
  assert.deepEqual([told(act("b", (b) => deleteEntry(b, 1, versionOf(store.boardEntry(1))))), asks()], [["a followed b1"], []]);
  create("a", { title: "And these?", mentions: [HUMAN] });
  assert.deepEqual([told(act(HUMAN, (b) => deleteEntry(b, 2, versionOf(store.boardEntry(2))))), asks()], [[], []], "the person has decided");
}));

test("(14) a task that comes out of the trash is news to who has it", () => withBoard(() => {
  create("root", { title: "Before", status: "open" });
  create("root", { title: "Hers", assignee: "c", after: [1] });
  create("b", { title: "Nobody's", status: "open", after: [1] });
  create("root", { title: "Never waited", status: "open" });
  const throwAway = (id) => act("a", (b) => deleteEntry(b, id, versionOf(store.boardEntry(id))));
  const back = (id) => act("a", (b) => restoreEntry(b, id));
  for (const id of [2, 3, 4]) throwAway(id);
  const waits = back(2);
  assert.deepEqual([told(waits), waits.later], [[], [{ target: "c", entryId: 2 }]]);
  throwAway(2);
  assert.deepEqual(told(change("a", 1, { status: "done" })), []);
  assert.deepEqual([2, 3, 4].map((id) => told(back(id))), [["c assigned b2"], ["b free b3"], []]);
  throwAway(2);
  store.archiveChat("c", 5);
  assert.deepEqual(told(back(2)), ["root free b2"], "in the archive: the next one");
}));

test("(15) what a child gives back it does not owe any more", () => withBoard(() => {
  const owes = () => store.familyOf("a").owes;
  for (const title of ["One", "Two"]) create("root", { title, status: "open" });
  for (const id of [1, 2]) act("a", (b) => takeEntry(b, id));
  change("a", 1, { assignee: null });
  assert.equal(owes(), true, "it still has the other one");
  change("a", 2, { assignee: "b" });
  assert.equal(owes(), false);
  store.setOwes("a"); // the parent asked for something
  act("a", (b) => takeEntry(b, 1));
  change("a", 1, { assignee: null });
  assert.equal(owes(), true);
}));

test("(16) a version the board has not reached was never read", () => withBoard(() => {
  const first = create("a", { title: "T", text: "one" });
  say("a", 1, {});
  const ahead = store.boardVersion("root") + 1;
  for (const compute of [(b) => changeEntry(b, 1, { title: "x" }, ahead), (b) => deleteEntry(b, 1, ahead), (b) => changeReply(b, 1, 1, { text: "x" }, ahead), (b) => deleteReply(b, 1, 1, ahead),
    (b) => closeQuestions(b, 1, ahead), (b) => addReply(b, 1, { text: "x" }, { version: ahead }), (b) => restoreWording(b, 1, first.textVersion, ahead)]) assert.deepEqual(refused("b", compute), ["STALE", "a"], String(compute));
  assert.equal(change("b", 1, { title: "x" }, ahead - 1).result.title, "x", "the one the whole board was read at is good");
}));

test("(17) a reply answers what the person had read when they wrote it; a question asked since stays open", () => withBoard(() => {
  const read = () => versionOf(store.boardEntry(1));
  const answer = (version, more = {}) => act(HUMAN, (b) => addReply(b, 1, { text: "yes", ...more }, { version }));
  create("a", { title: "Keep them?", mentions: [HUMAN] });
  const first = read();
  say("c", 1, { text: "And may I drop the table?", mentions: [HUMAN] });
  change("b", 1, { text: "Rewritten meanwhile" }); // no reason to refuse a reply
  assert.deepEqual([told(answer(first)), asks()], [["a answer b1"], [[1, "c"]]]);
  assert.deepEqual([told(answer(first)), asks()], [[], [[1, "c"]]], "still not seen");
  const second = read();
  say("c", 1, { text: "The whole table?", mentions: [HUMAN] });
  assert.deepEqual([told(answer(second, { mentions: ["c"] })), asks()], [["c mentioned b1"], [[1, "c"]]], "the same chat with another question");
  assert.deepEqual([told(answer(read())), asks()], [["c answer b1"], []]);
  for (const id of ["a", "c"]) say(id, 1, { mentions: [HUMAN] });
  assert.deepEqual([told(answer(null)), asks()], [["a answer b1", "c answer b1"], []], "without a version all of them");
}));

test("(18) a finished task that is opened again is news to who has it", () => withBoard(() => {
  create("root", { title: "Before", status: "open" });
  create("root", { title: "Hers", assignee: "c" });
  create("root", { title: "Nobody's", status: "done" });
  const status = (actor, id, to, more = {}) => change(actor, id, { status: to, ...more });
  for (const to of ["open", "in_progress", "blocked"]) {
    status("c", 2, "done");
    assert.deepEqual(told(status("a", 2, to)), ["c assigned b2"], to);
  }
  assert.deepEqual(told(status("a", 2, "open")), [], "it was not finished");
  status("c", 2, "done");
  assert.deepEqual(told(status("c", 2, "open")), [], "by who has it");
  assert.deepEqual(told(status("a", 3, "open")), [], "nobody has it");
  status("c", 2, "done", { after: [1] });
  const waits = status(HUMAN, 2, "open");
  assert.deepEqual([told(waits), waits.later], [[], [{ target: "c", entryId: 2 }]]);
  assert.deepEqual(told(status("a", 1, "done")), ["c free b2"]);
  status("c", 2, "done");
  const given = status("a", 2, "open", { assignee: "b", after: [3] });
  assert.deepEqual([told(given), given.later], [[], [{ target: "b", entryId: 2 }]], "somebody else gets it, and is told once");
  change("a", 2, { after: [] });
  status("b", 2, "done");
  store.archiveChat("b", 5);
  assert.deepEqual(told(status("c", 2, "open")), ["a free b2"], "in the archive: who gave it to them");
  change("a", 2, { status: "done", assignee: HUMAN });
  assert.deepEqual(told(status("c", 2, "open")), [`${HUMAN} assigned b2`]);
}));
