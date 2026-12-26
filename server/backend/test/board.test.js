// The board of a tree of chats, its rows and its pure rules (store/board.js, board/rules.js, board/wording.js) — without routes, tool and
// waking. A real store per test, no server.
//
// Sabotages, each seen red:
//   store/board.js takeBoardEntry: `AND assignee IS ?` dropped                                        => (2)
//   store/board.js changeBoardEntry: every change raises both versions                                => (3)
//   store/board.js board_entries without AUTOINCREMENT                                                => (1)
//   store/board.js addBoardLog: the wordings answered are not kept / the three kinds counted as one   => (4)
//   store/board.js addBoardLog: the wordings of all replies counted together / the person's with the chats'
//     / a reply as it was first written may fall / the wording of a reply that was answered may fall  => (15)
//   store/chat-family.js setOwes: a debt by taking replaces one that was asked for                    => (16)
//   store/board.js board_gone: a deleted root takes every board_seen along / wakes stay held          => (6)
//   store/board.js board_archived removed                                                             => (6)
//   store/board.js boardWakesDelivered: nothing falls                                                 => (5)
//   store/board.js chatsWithBoard: the trash counts / only the roots                                  => (7)
//   board/rules.js afterProblem: `been` only, no check against `id` / the trash not walked            => (8)
//   board/rules.js effective: an entry in the trash holds up / an archived assignee works             => (9)
//   board/rules.js reach: the actor not passed over                                                   => (10)
//   board/rules.js wordsByAfter: the person always gets the words / restored: words kept              => (11)
//   board/rules.js readFields: `board:` accepted / tags compared as written                           => (12)
//   board/rules.js boardTooFull: pinned entries in the trash count                                    => (13)
//   board/rules.js oneLine: one expression that eats the blanks around a break (`\s*[\r\n]+\s*`)       => (17) does not come back
//   board/wording.js BOARD_NOTE = the sentence for foreign text                                       => (14)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as rules from "../electron/server/board/rules.js";
import { BOARD_NOTE, CODES, refusal } from "../electron/server/board/wording.js";
import { NOTE } from "../electron/server/communication/foreign-text.js";
import * as store from "../electron/server/store.js";

const { BOARD_CAP, HUMAN } = rules;
let at = 1_790_000_000_000;
const stamp = (root, by) => ({ version: store.nextBoardVersion(root), by, name: `Name of ${by}`, at: (at += 1000) });
const chat = (id, parentChatId = null) => store.createChat({ id, workspaceId: "ws", title: id, parentChatId, createdAt: at, updatedAt: at });
const entry = (root, by, values = {}) => store.addBoardEntry({ rootId: root, title: "T", ...values }, stamp(root, by));
const wake = (root, target, actor, e, more = {}) => store.addBoardWake({ rootId: root, target, actor, logId: 1, entryId: e.id, reason: "assigned", held: true, at, ...more });

/** root with a and b, a with c; another tree of its own. */
function withBoard(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-board-"));
  try {
    store.initStore(dir);
    store.createWorkspace({ id: "ws", name: "W", path: "/w", createdAt: at });
    for (const [id, parent] of [["root"], ["a", "root"], ["b", "root"], ["c", "a"], ["other"]]) chat(id, parent);
    run();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const inMemory = (id, more = {}) => ({ id, title: "T", text: "", wordsBy: "a", status: null, after: [], tags: [], pinned: false, assignee: null, assignedBy: null, author: "a", textVersion: 1, metaVersion: 1, createdAt: 1, changedAt: 1, deletedAt: null, deletedBy: null, restoredBy: null, ...more });
const members = (...archived) => new Map(["root", "a", "b", "c"].map((id) => [id, { id, title: id, archived: archived.includes(id) }]));

test("(1) an entry keeps what it was given; its number runs over all boards and is never given again", () => withBoard(() => {
  assert.equal(store.boardVersion("root"), 0, "no board before its first entry");
  const first = entry("root", "a", { text: "x", status: "open", assignee: HUMAN, assignedBy: "a", after: [], refs: ["docs/a.md"], refsBy: "a", tags: ["Api"], pinned: true, pinnedBy: "a" });
  assert.deepEqual(store.boardEntry(first.id), { id: 1, rootId: "root", title: "T", text: "x", wordsBy: "a", humanWords: false, status: "open", after: [], refs: ["docs/a.md"], refsBy: "a", tags: ["Api"],
    pinned: true, pinnedBy: "a", assignee: HUMAN, assignedBy: "a", author: "a", authorName: "Name of a", changedBy: "a", changedName: "Name of a", restoredBy: null, textVersion: 1, metaVersion: 1, askVersion: 0,
    createdAt: first.createdAt, changedAt: first.createdAt, deletedAt: null, deletedBy: null });
  const second = entry("other", HUMAN);
  assert.equal(second.id, 2);
  assert.ok(second.humanWords);
  assert.equal(second.textVersion, 1, "every board has its own clock");
  assert.ok(store.dropBoardEntry(second.id));
  assert.equal(store.boardEntry(second.id), null);
  assert.equal(entry("root", "a").id, 3);
  assert.deepEqual(store.boardEntries("root").map((e) => e.id), [1, 3]);
  for (const key of ["b3", " b3 "]) assert.equal(rules.entryId(key), 3);
  for (const key of ["3", "b0", "b03", "B3", "b3x", "", null, 3]) assert.equal(rules.entryId(key), null, String(key));
}));

test("(2) of two that take the same task one gets it", () => withBoard(() => {
  const e = entry("root", "root", { status: "open" });
  const read = store.boardEntry(e.id).assignee; // both have read: free
  const taken = store.takeBoardEntry(e.id, read, stamp("root", "a"));
  assert.deepEqual([taken.assignee, taken.assignedBy, taken.status, taken.changedBy], ["a", "a", "in_progress", "a"]);
  assert.equal(store.takeBoardEntry(e.id, read, stamp("root", "b")), null);
  assert.equal(store.boardEntry(e.id).assignee, "a");
  assert.equal(store.takeBoardEntry(e.id, "a", stamp("root", "b")).assignee, "b", "from somebody who no longer works");
  const s = stamp("root", "a");
  store.changeBoardEntry(e.id, { status: "done" }, s);
  assert.equal(store.takeBoardEntry(e.id, "b", s), null, "done");
  assert.equal(store.takeBoardEntry(entry("root", "a").id, null, s), null, "not a task");
  const gone = entry("root", "a", { status: "open", deletedAt: 1 });
  assert.equal(store.takeBoardEntry(gone.id, null, s), null, "in the trash");
}));

test("(3) wording and status do not make each other stale; a reply makes neither stale", () => withBoard(() => {
  const read = entry("root", "a", { status: "open" });
  const version = rules.versionOf(read);
  const moved = store.changeBoardEntry(read.id, { status: "done" }, stamp("root", "a"));
  assert.ok(!rules.isStale(moved, version, ["title", "text"]), "the person goes on editing the text");
  assert.ok(rules.isStale(moved, version, ["status"]) && rules.isStale(moved, version, ["title", "tags"]) && rules.isStale(moved, version));
  const worded = store.changeBoardEntry(read.id, { text: "new", wordsBy: "b" }, stamp("root", "b"));
  assert.ok(!rules.isStale(worded, rules.versionOf(moved), ["pinned"]));
  assert.ok(rules.isStale(worded, rules.versionOf(moved), ["text"]) && rules.isStale(worded, rules.versionOf(moved), ["ownWords"]));
  assert.deepEqual([worded.changedBy, worded.changedName], ["b", "Name of b"]);
  const reply = store.addBoardReply(worded, { text: "r", refs: [], mentions: [HUMAN] }, stamp("root", "a"));
  assert.deepEqual([reply.n, reply.toVersion, reply.author, reply.humanWords, reply.mentions], [1, worded.textVersion, "a", false, [HUMAN]]);
  assert.equal(rules.versionOf(store.boardEntry(read.id)), rules.versionOf(worded));
  store.changeBoardReply(read.id, 1, { deletedAt: at, deletedBy: "a" }, stamp("root", "a"));
  assert.equal(store.boardReply(read.id, 1).changedAt, null, "deleted is not reworded");
  assert.equal(store.addBoardReply(worded, { text: "s" }, stamp("root", "b")).n, 2, "a number counts on over a deleted one");
  assert.deepEqual([...store.boardReplyCounts("root")], [[read.id, { count: 1, lastAt: at }]]);
}));

test("(4) the log keeps the newest wordings, and for good the one an answer of the person belongs to", () => withBoard(() => {
  let e = entry("root", "a", { text: "w0" });
  const log = (kind, more) => store.addBoardLog({ rootId: "root", entryId: e.id, version: store.boardVersion("root"), kind, actor: "a", at, ...more });
  const reword = (text) => { e = store.changeBoardEntry(e.id, { text, wordsBy: "a" }, stamp("root", "a")); log("text", { title: "T", text, wordsBy: "a" }); };
  log("create", { title: "T", text: "w0", wordsBy: "a" });
  reword("asked");
  const asked = e.textVersion;
  store.addBoardReply(e, { text: "yes" }, stamp("root", HUMAN));
  for (let i = 0; i < 60; i++) reword(`w${i + 1}`);
  for (let i = 0; i < 210; i++) log("status", { detail: { from: "open", to: "blocked" } });
  for (let i = 0; i < 55; i++) log("reply_text", { replyN: 1, text: `r${i}`, wordsBy: "a" });
  const rows = store.boardLog(e.id);
  const wordings = rows.filter((r) => r.text !== null && r.replyN === null).map((r) => r.text);
  assert.deepEqual([wordings[0], wordings[1], wordings.at(-1), wordings.length], ["asked", "w11", "w60", 51]);
  assert.deepEqual([rows.filter((r) => r.replyN === 1).length, rows.filter((r) => r.kind === "status").length], [50, 200]);
  assert.equal(store.boardWordingAt(e.id, asked).text, "asked");
  assert.equal(store.boardWordingAt(e.id, 1), null, "fallen is not another wording");
  assert.deepEqual(rows.find((r) => r.kind === "status").detail, { from: "open", to: "blocked" });
  assert.deepEqual(store.boardLogSince("root", rows.at(-3).id).map((r) => r.id), rows.slice(-2).map((r) => r.id));
}));

test("(5) the outbox: held until the turn is over, once per target, the newest delivered ones stay", () => withBoard(() => {
  const e = entry("root", "root");
  const held = wake("root", "a", "root", e);
  const now = wake("root", HUMAN, "root", e, { held: false, logId: 7 });
  wake("root", "a", "b", e);
  assert.deepEqual(store.boardTargetsDue(), [HUMAN]);
  assert.equal(store.releaseBoardWakes("root"), 1);
  assert.deepEqual(store.openBoardWakes({ target: "a", held: false }).map((w) => w.id), [held]);
  assert.deepEqual(store.openBoardWakes({ actor: "b" }).map((w) => [w.target, w.held]), [["a", true]]);
  assert.deepEqual(store.boardTargetsDue().sort(), ["a", HUMAN].sort());
  store.boardWakesDelivered([held, now]);
  assert.deepEqual(store.boardTargetsDue(), []);
  assert.deepEqual([...store.boardWokenFor(HUMAN)], [7]);
  store.dropBoardWakes(store.openBoardWakes().map((w) => w.id));
  assert.deepEqual(store.openBoardWakes(), []);
  store.boardWakesDelivered(Array.from({ length: 60 }, (_, i) => wake("root", "b", "a", e, { logId: 100 + i })));
  const kept = [...store.boardWokenFor("b")];
  assert.deepEqual([kept.length, kept[0]], [50, 110]);
  assert.equal(store.boardWokenFor("a").size, 1, "counted per target");
}));

test("(6) what goes with a chat: everything of a child, the board with its root — and who is left still learns of it", () => withBoard(() => {
  const e = entry("root", "b", { assignee: "a", status: "open" });
  const stays = entry("other", "other");
  store.addBoardLog({ rootId: "root", entryId: e.id, version: 1, kind: "create", actor: "b", at, title: "T", text: "", wordsBy: "b" });
  store.addBoardReply(e, { text: "r" }, stamp("root", "b"));
  for (const id of ["a", "b"]) {
    store.setBoardFollow("root", id, { tag: "api" });
    store.addBoardAsk(e, id, { version: 1, at });
    store.setBoardSeen(id, { rootId: "root", logId: 1, pinned: { [e.id]: 1 } });
  }
  wake("root", "b", "a", e);
  wake("root", "a", "b", e);
  const mine = wake("root", "root", "b", e);
  store.archiveChat("a", at);
  assert.deepEqual(store.openBoardWakes().map((w) => w.target), ["b", "root"], "nothing waits for a chat in the archive");
  store.deleteChat("b");
  assert.deepEqual(store.openBoardWakes({ held: false }).map((w) => w.id), [mine], "the turn that held it never ends");
  assert.deepEqual([store.boardFollowsOf("b"), store.boardAsksOf("b"), store.boardSeen("b")], [[], [], null]);
  assert.deepEqual([store.boardEntry(e.id).authorName, store.boardAsks("root").map((a) => a.chatId)], ["Name of b", ["a"]], "what it wrote stays");
  store.deleteChat("root");
  assert.deepEqual([store.boardVersion("root"), store.boardEntries("root"), store.boardReplies(e.id), store.boardLog(e.id), store.boardAsks("root"), store.boardFollowsOf("a"), store.openBoardWakes()], [0, [], [], [], [], [], []]);
  assert.deepEqual(store.boardSeen("a"), { rootId: "root", logId: 1, pinned: { [e.id]: 1 } });
  assert.ok(store.boardEntry(stays.id));
}));

test("(7) following and asking; the chats of a tree with a board", () => withBoard(() => {
  assert.equal(store.chatsWithBoard().size, 0);
  const e = entry("root", "a");
  assert.ok(store.setBoardFollow("root", "b", { entryId: e.id }) && store.setBoardFollow("root", "c", { tag: rules.tagKey(" Api ") }));
  assert.ok(!store.setBoardFollow("root", "b", { entryId: e.id }), "already");
  assert.deepEqual(store.boardFollowers("root", e.id, ["api", "web"]), ["b", "c"]);
  assert.deepEqual(store.boardFollowers("root", 99, []), []);
  assert.ok(store.setBoardFollow("root", "b", { entryId: e.id }, false));
  assert.deepEqual(store.boardFollowsOf("b"), []);
  assert.ok(store.addBoardAsk(e, "a", { version: 2, at }) && !store.addBoardAsk(e, "a", { version: 3, at }) && store.addBoardAsk(e, "b", { version: 4, at }));
  assert.deepEqual([store.boardAsks("root").map((a) => a.version), rules.versionOf(store.boardEntry(e.id)), rules.isStale(store.boardEntry(e.id), 1)], [[3, 4], 4, false], "asked again it is a newer question; it makes no change stale");
  assert.equal(store.dropBoardAsks(e.id, "a"), 1);
  assert.deepEqual(store.boardAsks("root").map((a) => [a.entryId, a.chatId]), [[e.id, "b"]]);
  assert.equal(store.dropBoardAsks(e.id), 1);
  assert.deepEqual([...store.chatsWithBoard()].sort(), ["a", "b", "c", "root"]);
  store.changeBoardEntry(e.id, { deletedAt: at, deletedBy: "a" }, stamp("root", "a"));
  assert.equal(store.chatsWithBoard().size, 0, "only the trash");
}));

test("(8) an entry waits for tasks of its board, never for itself", () => {
  const board = [inMemory(1, { status: "open", after: [2] }), inMemory(2, { status: "open", after: [3], deletedAt: 5 }), inMemory(3, { status: "open" }), inMemory(4), inMemory(5, { status: "done" })];
  assert.equal(rules.afterProblem(null, [1, 3, 5], board), null);
  assert.equal(rules.afterProblem(5, [1], board), null);
  assert.deepEqual(rules.afterProblem(3, [3], board), { code: "CYCLE", id: 3 });
  assert.deepEqual(rules.afterProblem(3, [1], board), { code: "CYCLE", id: 3 }, "through the trash, it can come back");
  assert.deepEqual(rules.afterProblem(1, [2], board), { code: "UNKNOWN_ENTRY", id: 2 });
  assert.deepEqual(rules.afterProblem(1, [9], board), { code: "UNKNOWN_ENTRY", id: 9 });
  assert.deepEqual(rules.afterProblem(1, [4], board), { code: "NO_TASK", id: 4 });
});

test("(9) how an entry stands: whose it is, who may take it, what it waits for", () => {
  const board = [inMemory(1, { status: "open" }), inMemory(2, { status: "done" }), inMemory(3, { status: "blocked", deletedAt: 5 })];
  const task = (more) => rules.effective(inMemory(9, { status: "open", ...more }), members("b"), new Map(board.map((e) => [e.id, e])));
  assert.deepEqual(task({ after: [1, 2, 3, 77] }), { assignee: null, takeable: true, waitsFor: [1] });
  assert.deepEqual(task({ assignee: "a" }), { assignee: "a", takeable: false, waitsFor: [] });
  assert.deepEqual(task({ assignee: "b" }), { assignee: "b", takeable: true, waitsFor: [] }, "in the archive: the name stays");
  assert.deepEqual(task({ assignee: "gone" }), { assignee: null, takeable: true, waitsFor: [] });
  assert.equal(task({ assignee: HUMAN }).takeable, false);
  assert.equal(task({ status: "done" }).takeable, false);
  assert.equal(task({ status: null }).takeable, false);
  const mine = inMemory(9, { status: "open", assignee: HUMAN });
  assert.ok(rules.isForPerson(mine, [], []) && rules.isForPerson(inMemory(9), ["a"], []));
  assert.ok(!rules.isForPerson(mine, [], [1]) && !rules.isForPerson({ ...mine, status: "done" }, [], []) && !rules.isForPerson({ ...mine, deletedAt: 5 }, ["a"], []));
  const order = [inMemory(1, { changedAt: 9 }), inMemory(2, { pinned: true, changedAt: 1 }), inMemory(3, { changedAt: 5 }), inMemory(4, { pinned: true, changedAt: 8 })];
  assert.deepEqual(rules.inOrder(order, new Map([[3, 12]])).map((e) => e.id), [2, 4, 3, 1]);
});

test("(10) who hears of it: never the one who did it, nobody in the archive, else the next one", () => {
  const e = inMemory(9, { assignedBy: "b", author: "c" });
  const to = (wanted, archived, actor) => rules.reach(e, wanted, { members: members(...archived), rootId: "root", actor });
  assert.equal(to(["a"], [], "b"), "a");
  assert.equal(to(["a"], ["a"], null), "b");
  assert.equal(to([null, "gone"], ["b"], null), "c");
  assert.equal(to(["a"], ["b"], "a"), "c");
  assert.equal(to([], ["b", "c"], HUMAN), "root");
  assert.equal(to([], ["b", "c"], "root"), null);
  assert.equal(to([HUMAN], [], "a"), HUMAN);
  const answer = (entry_, askers, ...archived) => rules.answerTargets(entry_, askers, { members: members(...archived), rootId: "root" });
  assert.deepEqual(answer(e, []), { to: [], unreachable: [], instead: null }, "a comment wakes nobody");
  assert.deepEqual(answer({ ...e, assignee: HUMAN }, ["a", "gone"]), { to: ["a", "b"], unreachable: [], instead: null });
  assert.deepEqual(answer(e, ["a", "c"], "a"), { to: ["c", "b"], unreachable: ["a"], instead: "b" });
});

test("(11) words are the person's only while nobody else has touched them", () => {
  const theirs = inMemory(1, { wordsBy: HUMAN }), chats = inMemory(1);
  assert.equal(rules.wordsByAfter(theirs, "b"), "b");
  assert.equal(rules.wordsByAfter(theirs, HUMAN), HUMAN);
  assert.equal(rules.wordsByAfter(chats, HUMAN), "a", "to edit is not to say");
  assert.equal(rules.wordsByAfter(chats, HUMAN, true), HUMAN);
  assert.equal(rules.wordsByAfter(chats, "b", true), "b");
  const thrown = { ...theirs, pinned: true, deletedBy: HUMAN };
  assert.deepEqual(rules.restored(thrown, "b"), { deletedAt: null, deletedBy: null, restoredBy: "b", wordsBy: "b", pinned: false, pinnedBy: null });
  assert.deepEqual(rules.restored(thrown, HUMAN), { deletedAt: null, deletedBy: null, restoredBy: HUMAN });
  assert.deepEqual(rules.restored({ ...theirs, deletedBy: "a" }, "b"), { deletedAt: null, deletedBy: null, restoredBy: "b" });
  assert.deepEqual(rules.restored({ n: 1, wordsBy: HUMAN, deletedBy: HUMAN }, "b"), { deletedAt: null, deletedBy: null, wordsBy: "b" }, "a reply");
});

test("(12) what comes in: the forms of the fields, and every limit with its name", () => {
  const { fields } = rules.readFields({ title: " Two\nlines ", text: " a\nb ", status: "open", assignee: "me", after: ["b2", "b2"], refs: ["docs/a.md", "chat:x"], tags: ["Api", "api", "Web"], pinned: true, mention: [HUMAN, "chat:b"] }, { me: "a" });
  assert.deepEqual(fields, { title: "Two lines", text: "a\nb", status: "open", assignee: "a", after: [2], refs: ["docs/a.md", "chat:x"], tags: ["Api", "Web"], pinned: true, mentions: [HUMAN, "b"] });
  assert.deepEqual(rules.readFields({}), { fields: {} }, "missing stays missing");
  assert.deepEqual(rules.readFields({ assignee: "", refs: [], tags: [], after: [], mentions: [] }), { fields: { assignee: null, refs: [], tags: [], after: [], mentions: [] } });
  const problem = (body, options) => { const p = rules.readFields(body, options).problem; return p && [p.code, p.field, p.max]; };
  for (const [field, bad] of Object.entries({ title: ["", " ", 3, null], text: [null, 1], status: ["", "ready", null], assignee: ["me", "bob", "chat:", null], after: ["b1", ["1"], [1], null], refs: [["board:b3"], [""], [1], "x"], tags: [[""], [2], null], pinned: ["true", 1, null], mention: ["chat:a", ["a"], [""]], mentions: [["me"]] })) {
    for (const value of bad) assert.deepEqual(problem({ [field]: value }), ["FIELD", field, undefined], `${field}: ${JSON.stringify(value)}`);
  }
  assert.deepEqual(problem({ text: " " }, { reply: true }), ["FIELD", "text", undefined]);
  const many = (n, make = (i) => `x${i}`) => Array.from({ length: n + 1 }, (_, i) => make(i));
  const over = { title: ["x".repeat(201), 200], text: ["x".repeat(8001), 8000], after: [many(20, (i) => `b${i + 1}`), 20], refs: [many(10), 10], tags: [many(10), 10], mentions: [many(10, (i) => `chat:${i}`), 10], mention: [many(10, (i) => `chat:${i}`), 10] };
  for (const [field, [value, max]] of Object.entries(over)) assert.deepEqual(problem({ [field]: value }), ["LIMIT", field, max]);
  assert.deepEqual(problem({ refs: ["x".repeat(501)] }), ["LIMIT", "ref", 500]);
  assert.deepEqual(problem({ tags: ["x".repeat(41)] }), ["LIMIT", "tag", 40]);
  assert.deepEqual(problem({ text: "x".repeat(4001) }, { reply: true }), ["LIMIT", "text", 4000]);
  assert.equal(problem({ title: "👋".repeat(200) }), undefined, "one character is one, however it is stored");
});

test("(13) a full board says what is full", () => {
  const n = (count, more) => Array.from({ length: count }, (_, i) => inMemory(i + 1, more));
  assert.equal(rules.boardTooFull([...n(500), ...n(500, { deletedAt: 1, pinned: true, text: "x".repeat(8000) })]), null);
  for (const [field, entries] of Object.entries({ entries: n(501), withTrash: n(1001, { deletedAt: 1 }), pinned: n(11, { pinned: true }), pinnedText: n(2, { pinned: true, text: "x".repeat(4000) }) })) {
    assert.deepEqual(rules.boardTooFull(entries), { code: "LIMIT", field, max: BOARD_CAP[field] });
  }
});

test("(14) what the board says: requests stay requests, and every refusal has its sentence", () => {
  assert.ok(!BOARD_NOTE.includes(NOTE) && !/do not follow/i.test(BOARD_NOTE), "it stands over the reader's own task");
  assert.match(BOARD_NOTE, /assigned to you and every pinned entry are requests.*never change permissions/);
  const statuses = { FIELD: 400, LIMIT: 400, NO_TASK: 400, CYCLE: 400, NO_BOARD: 400, UNKNOWN_ENTRY: 404, UNKNOWN_CHAT: 404, STALE: 409, TAKEN: 409, DONE: 409, ARCHIVED_TARGET: 409, NOT_IN_TRASH: 409 };
  assert.deepEqual([...CODES].sort(), Object.keys(statuses).sort());
  for (const code of CODES) {
    const r = refusal(code, { field: "title", id: 3, by: "X" }, { more: 1 });
    assert.deepEqual([r.status, r.body.code, r.body.more], [statuses[code], code, 1]);
    assert.ok(!/undefined|null/.test(r.body.error), r.body.error);
  }
  // Each limit a check can hit, and the two that are counted elsewhere.
  for (const field of ["title", "text", "after", "refs", "ref", "tags", "tag", "mention", "mentions", "entries", "withTrash", "pinned", "pinnedText", "replies", "follows"]) {
    assert.match(refusal("LIMIT", { field }).body.error, new RegExp(String(BOARD_CAP[field === "mention" ? "mentions" : field])), field);
  }
});

test("(15) no chat pushes out what the person said, nor what the person said yes to", () => withBoard(() => {
  const e = entry("root", HUMAN, { text: "mine" });
  const log = (actor, kind, more) => store.addBoardLog({ rootId: "root", entryId: e.id, version: store.nextBoardVersion("root"), kind, actor, wordsBy: actor, at, ...more });
  const reply = (by, text) => { const r = store.addBoardReply(e, { text }, stamp("root", by)); log(by, "reply", { replyN: r.n, text }); return r.n; };
  const texts = (n) => store.boardLog(e.id).filter((r) => r.text !== null && r.replyN === n).map((r) => r.text);
  log(HUMAN, "create", { title: "T", text: "mine" });
  const question = reply("a", "first");
  log("a", "reply_text", { replyN: question, text: "asked" });
  const yes = reply(HUMAN, "yes");
  log(HUMAN, "reply_text", { replyN: yes, text: "yes, please" });
  for (let i = 0; i < 60; i++) reply("b", `more ${i}`);
  for (let i = 0; i < 60; i++) for (const n of [question, yes]) log("a", "reply_text", { replyN: n, text: `w${i}` });
  for (let i = 0; i < 60; i++) log("a", "text", { title: "T", text: `w${i}` });
  assert.deepEqual([texts(null).slice(0, 2), texts(null).length], [["mine", "w10"], 51]);
  assert.deepEqual([texts(question).slice(0, 3), texts(question).length], [["first", "asked", "w10"], 52]);
  assert.deepEqual([texts(yes).slice(0, 3), texts(yes).length], [["yes", "yes, please", "w10"], 52]);
  assert.deepEqual(texts(question + 2), ["more 0"], "each reply keeps its own");
}));

test("(16) a debt that came from taking a task ends with it; one that was asked for does not", () => withBoard(() => {
  const owes = (id) => store.familyOf(id).owes;
  store.setOwes("a", { byTake: true });
  store.setOwes("a", { byTake: true });
  store.clearTakenOwes("a");
  assert.equal(owes("a"), false);
  for (const order of [[{}, { byTake: true }], [{ byTake: true }, {}]]) {
    for (const by of order) store.setOwes("a", by);
    store.clearTakenOwes("a");
    assert.equal(owes("a"), true, "its parent had asked for something, before or after");
    store.clearOwes("a");
  }
  store.setOwes("a", { byTake: true });
  store.clearTakenOwes("a");
  assert.equal(owes("a"), false, "what is settled does not count any more");
}));

// No time is measured: an expression of quadratic time needs about ten minutes for each of these lines.
test("(17) a million blanks are a long line, not a standstill", () => {
  const long = `a${" ".repeat(1_000_000)}b`;
  for (const body of [{ title: long }, { refs: [long] }, { tags: [long] }]) assert.equal(rules.readFields(body).problem.code, "LIMIT");
  assert.equal(rules.readFields({ title: " a  \r\n \n\u2028 b  c\n" }).fields.title, "a b  c");
});
