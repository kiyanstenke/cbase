// What web and iOS are told about a board (electron/server/board/wire.js) and its fixture (fixtures/board-wire/): both clients are built
// against the files, so the files must be what the code makes.
//
// Sabotages, each seen red:
//   a field more or less in a head, an entry, a reply; a file edited by hand                     => (1), (2)
//   wire.js replyOf: `earlier` never / always                                                    => (3)
//   wire.js replyOf: `earlierReplies` never                                                      => (3)
//   view.js followersOf: the tags left out, or one in the archive kept; wire.js entryOf: `asks` of every entry       => (3)
//   wire.js replyOf: a deleted reply keeps its text                                              => (3)
//   wire.js whoOf: a chat that left keeps no name / is not `gone`                                => (3)
//   wire.js boardOf: the trash among the entries; tags as often as they are written              => (4)
//   wire.js versionsOf: `from`, `to` as they stand in the row                                    => (5)
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { BOARD_CAP, LOG_KINDS, STATUSES } from "../electron/server/board/rules.js";
import { CODES } from "../electron/server/board/wording.js";
import { content } from "./fixtures/board-wire/write.mjs";

const made = content(); // what the code makes NOW: the rules below hold for it, whatever the files say
const { board, archived, none, event } = made["board.json"];
const entries = Object.values(made["entries.json"]).map((x) => x.entry);
const WHO = ["kind", "chatId", "title", "archived", "gone"];
const HEAD = ["id", "title", "excerpt", "words", "restoredBy", "author", "status", "assignee", "after", "waitsFor", "refs", "refsBy", "tags", "pinned", "pinnedBy", "replies", "forYou", "version", "createdAt", "changedAt", "changedBy"];
const REPLY = ["n", "author", "words", "text", "state", "refs", "mentions", "earlier", "earlierReplies", "version", "at", "changedAt", "deleted"];
const has = (object, keys, what) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort(), what);

test("(1) the files are what the code makes", () => {
  for (const [name, data] of Object.entries(made)) {
    assert.deepEqual(JSON.parse(fs.readFileSync(new URL(`./fixtures/board-wire/${name}`, import.meta.url), "utf8")), data, `${name}: run node server/backend/test/fixtures/board-wire/write.mjs`);
  }
});

test("(2) every form has exactly its fields", () => {
  has(board, ["rootId", "rootTitle", "version", "writable", "entries", "members", "tags", "trash", "limits"]);
  has(none, Object.keys(board));
  has(event, ["type", "rootId", "version", "chatIds"]);
  for (const m of board.members) has(m, ["id", "title", "role", "state", "archived"]);
  for (const h of board.entries) { has(h, HEAD, h.id); assert.equal(typeof h.replies, "number"); }
  for (const h of made["trash.json"].entries) has(h, [...HEAD, "deletedAt", "deletedBy"]);
  for (const e of entries) {
    has(e, [...HEAD, "text", "assignedBy", "answerGoesTo", "unreachable", "followers", "asks"], e.id);
    for (const a of e.asks) has(a, ["who", "version"], e.id);
    for (const r of e.replies) has(r, REPLY);
    for (const who of [e.author, e.changedBy, e.assignee, e.assignedBy, e.refsBy, e.pinnedBy, e.restoredBy, ...e.answerGoesTo, ...e.unreachable, ...e.followers, ...e.asks.map((a) => a.who), ...e.replies.flatMap((r) => [r.author, ...r.mentions])]) if (who) has(who, WHO, e.id);
    assert.ok(e.status === null || STATUSES.includes(e.status));
  }
  has(made["answers.json"].written, ["entry", "version", "woken"]);
  assert.deepEqual(made["answers.json"].refusals.map((r) => r.body.code), [...CODES]);
  assert.equal(made["answers.json"].refusals.find((r) => r.body.code === "STALE").body.entry.id, "b3");
});

test("(3) an entry says whose words, who is reachable, and what an answer was given to", () => {
  const e = made["entries.json"];
  const [first, answer, slip] = e.b5.entry.replies;
  assert.deepEqual(answer.earlier, { title: "Keep orders of deleted customers?", text: "Should they stay in the list?" });
  assert.equal(answer.words, "human");
  assert.deepEqual([first.earlierReplies, answer.earlierReplies, slip.earlierReplies], [[], [{ n: 1, text: "I would keep them without a name." }], []]);
  assert.deepEqual([slip.deleted, slip.text, slip.earlier], [true, "", null]);
  assert.equal(first.mentions[0].kind, "human");
  assert.ok(e.b3.entry.replies.every((r) => r.earlier === null), "the entry reads as it did");
  assert.deepEqual([e.b7.entry.author.gone, e.b7.entry.author.title], [true, "Old checkout"]);
  assert.deepEqual([e.b8.entry.assignee.archived, e.b9.entry.assignee], [true, null]);
  assert.deepEqual([e.b6.entry.forYou, e.b6.entry.answerGoesTo.map((w) => w.chatId), e.b6.entry.unreachable.map((w) => w.chatId)], [true, ["chat-web"], ["chat-old"]]);
  assert.deepEqual(["b1", "b2", "b5"].map((id) => e[id].entry.followers.map((w) => w.chatId)), [["chat-api"], [], ["chat-web"]], "by its tag, by itself; not one in the archive");
  assert.deepEqual([e.b5.entry.asks, e.b6.entry.asks.map((a) => [a.who.chatId, a.version === e.b6.entry.version])], [[], [["chat-old", true]]], "an answered question is none");
  assert.deepEqual([e.b1.entry.words, e.b11.entry.words, e.b11.entry.restoredBy.chatId, e.b11.entry.author.kind], ["human", "agent", "chat-root", "human"]);
  assert.deepEqual([e.b2.entry.words, e.b2.entry.pinnedBy.kind], ["agent", "human"]);
});

test("(4) the board: without its trash, in the order to show, each tag once", () => {
  assert.deepEqual(board.entries.slice(0, 2).map((h) => h.id), ["b1", "b2"], "pinned ones as they were written");
  assert.ok(!board.entries.some((h) => h.id === "b10"));
  assert.deepEqual([board.trash, made["trash.json"].entries.map((h) => h.id)], [1, ["b10"]]);
  assert.deepEqual(board.tags, ["API", "backend", "rules", "web"]);
  assert.deepEqual(board.entries.find((h) => h.id === "b4").waitsFor, ["b3"]);
  assert.deepEqual(board.limits, { ...BOARD_CAP });
  assert.deepEqual({ ...archived, writable: true }, board);
  assert.deepEqual([none.version, none.entries, none.writable, none.members.length], [0, [], true, 1]);
  assert.deepEqual(event.chatIds, board.members.map((m) => m.id));
});

test("(5) the history: wordings and events apart, the newest first", () => {
  const { b3, b5, b9 } = made["versions.json"];
  assert.deepEqual(b5.versions.filter((v) => !("replyN" in v)).map((v) => v.text), ["Should they stay in the list, and in the export?", "Should they stay in the list?"]);
  assert.deepEqual(b5.versions.filter((v) => "replyN" in v).map((v) => v.replyN), [3, 1, 2, 1]);
  assert.deepEqual(b3.events.map((x) => [x.kind, x.detail]), [["status", { from: "open", to: "in_progress" }]]);
  assert.deepEqual([b9.events[0].by.kind, b9.events[0].detail.from.kind, b9.events[0].detail.to], ["system", "chat", null]);
  for (const v of Object.values(made["versions.json"])) for (const x of v.events) assert.ok(LOG_KINDS.includes(x.kind));
});
