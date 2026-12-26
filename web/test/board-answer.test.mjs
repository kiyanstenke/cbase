// The replies of an entry of the board and the field to answer in: who hears it, which question it answers, what a chat changed meanwhile. The
// REAL components in jsdom against a small server (fixtures/board-bench.mjs). The entry itself: board-entry.test.mjs. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   an answer     @ sends no address · nobody hears it and it is not said · the server refused and the text is gone · a draft gone with the tab ·
//                 a text half written taken for one begun now, after the list or a reload · somebody in the archive still named as reached · a refusal said at the top only ·
//                 a follower not named · a question that came meanwhile closed unseen, or never to be answered · "settled" sends nothing · the field of a changed reply stays · two chats of one name alike in the list
//   a reply       a chat's new wording overwritten unseen · the conflict under the wrong name · a draft of last week saved as if begun today ·
//                 typed on while it is saved
//   a rule        nothing said about running chats
//
// Run:  node --test web/test/board-answer.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { held } from "./fixtures/component-bench.mjs";
import { API, ENTRY, FIXTURE, LIB, NEXT, PARTS, answerField, chatAsks, chatRewords, moved, none, page } from "./fixtures/board-bench.mjs";

const WEB = { ...API, chatId: "chat-web", title: "Web pages" };
const REPLY = '[data-board-reply="2"]', moreOf = (n) => `[data-board-reply="${n}"] [aria-label="Reply: more"]`;
cases(test, assert, {
  // ── An answer ──
  "who will hear it stands there before it is sent, and @ reaches one more": [page(async (s, b, srv) => {
    srv.woken = [API];
    await s.open("b6");
    await s.says("[data-board-way]", /Goes to: Web pages\. In the archive: First draft\./);
    const field = await answerField(s);
    s.write(field, "See @or");
    await s.see("[data-board-mentions]");
    b.key(field, "Enter");
    await b.until(() => field.value === "See @Orders API ", "the name in the text");
    await s.says("[data-board-way]", /Goes to: Web pages, Orders API\./);
    b.key(field, "Enter", { metaKey: true });
    await s.says("[data-board-note]", /Woken: Orders API/);
    assert.deepEqual(s.writes(), [["POST", "/b6/replies", { text: "See @Orders API", mentions: ["chat:chat-api"], version: FIXTURE.entries.b6.entry.version }]]);
    await b.until(() => field.value === "", "the field empty again");
  }), { [ENTRY]: [["mentions.map((m) => m.address), readAt)", "[], readAt)"]] }],
  "where nobody would hear it, that stands there, and one click reaches who has the task": [page(async (s, b) => {
    await s.open("b3");
    await s.says("[data-board-way]", /^Wakes nobody\.$/);
    await s.tap("[data-board-wake-assignee]");
    await s.says("[data-board-way]", /Goes to: Orders API/);
    assert.equal((await answerField(s)).value, "@Orders API ");
  }), { [ENTRY]: [[`: t("Wakes nobody.")`, `: ""`]] }],
  "who only follows the entry is named, too": [page(async (s) => {
    await s.open("b5");
    await s.says("[data-board-way]", /^Goes to: Web pages\.$/);
  }), { [LIB]: [[", ...entry.followers]", "]"]] }],
  "a question that comes while I write is not answered by it, and that is said before and after": [page(async (s, b, srv) => {
    const { version } = FIXTURE.entries.b3.entry;
    await s.open("b3");
    const field = await answerField(s);
    s.write(field, "Yes");
    none(s.$("[data-board-asks]"), "an open question");
    chatAsks(srv, b, "b3", API, "May I drop the table?");
    await s.says("[data-board-later]", /a question from Orders API/);
    assert.equal(s.$("[data-board-way]").textContent, "Wakes nobody.");
    await s.tap("[data-board-send]");
    await s.says("[data-board-asks]", /^Still open is what Orders API asked/);
    assert.deepEqual(s.writes(), [["POST", "/b3/replies", { text: "Yes", mentions: [], version }]]);
    await s.says("[data-board-way]", /^Goes to: Orders API\.$/);
    s.write(field, "No, leave it");
    await s.says("[data-board-asks]", /^A chat waits for your answer/);
    await s.tap("[data-board-send]");
    await b.until(() => !s.$("[data-board-asks]"), "answered");
    assert.equal(s.writes()[1][2].version, NEXT + 1);
  }), { [ENTRY]: [["draft.text.trim() ? draft.version || 1 : e.version", "e.version"]] }],
  "or it is answered with the same words, once I say so": [page(async (s, b, srv) => {
    await s.open("b3");
    s.write(await answerField(s), "Yes, both");
    chatAsks(srv, b, "b3", API, "And the index?");
    await s.tap("[data-board-answer-later]");
    await s.says("[data-board-way]", /^Goes to: Orders API\.$/);
    none(s.$("[data-board-later]"), "the question named as open");
    await s.tap("[data-board-send]");
    await b.until(() => s.writes().length, "sent");
    assert.equal(s.writes()[0][2].version, NEXT);
  }), { [ENTRY]: [["onClick={() => change(draft.text, draft.mentions, e.version)}", "onClick={() => {}}"]] }],
  "an answer half written still answers only what had been asked when it was begun, after the list and after a reload": [page(async (s, b, srv) => {
    const { version } = FIXTURE.entries.b5.entry;
    await s.open("b5");
    s.write(await answerField(s), "Yes, go ahead.");
    await s.back();
    chatAsks(srv, b, "b5", WEB, "And may I delete the old table?");
    await s.see("[data-board-list]");
    await s.open("b5");
    await s.says("[data-board-later]", /a question from Web pages/);
    s.show({ visible: false });
    await b.until(() => !s.$("[data-board]"), "the board gone");
    s.show();
    await s.open("b5");
    assert.equal((await answerField(s)).value, "Yes, go ahead.");
    await s.says("[data-board-later]", /Your answer leaves it open/);
    b.type(await answerField(s), "Yes, go ahead!");
    await s.tap("[data-board-send]");
    await s.says("[data-board-asks]", /^Still open is what Web pages asked/);
    assert.deepEqual(s.writes(), [["POST", "/b5/replies", { text: "Yes, go ahead!", mentions: [], version }]]);
  }), { [ENTRY]: [["(text: string, mentions: Mention[], version = readAt)", "(text: string, mentions: Mention[], version = e.version)"]] }],
  "words of nobody knows when answer nothing that is open": [page(async (s, b) => {
    await s.open("b6");
    assert.equal((await answerField(s)).value, "Yes");
    await s.says("[data-board-later]", /a question from First draft/);
  }, { before: (_, b) => b.w.localStorage.setItem("cbase-board-draft:chat-root|b6/reply", JSON.stringify({ text: "Yes", mentions: [], version: 0 })) }), { [ENTRY]: [["draft.version || 1", "draft.version || e.version"]] }],
  "named with an @ and in the archive meanwhile: said, and not sent": [page(async (s, b, srv) => {
    await s.open("b5");
    s.write(await answerField(s), "@Orders API please look at this.");
    none(s.$("[data-board-blocked]"), "somebody who cannot be reached");
    await s.tap("[data-board-answer] textarea");
    srv.board = { ...srv.board, version: NEXT, members: srv.board.members.map((m) => (m.id === "chat-api" ? { ...m, archived: true } : m)) };
    moved(b, NEXT);
    await s.says("[data-board-blocked]", /^Cannot be reached: Orders API\. Take the @ out to send\.$/);
    assert.doesNotMatch(s.$("[data-board-way]").textContent, /Orders API/);
    assert.equal(s.$("[data-board-send]").disabled, true);
    b.type(await answerField(s), "Please look at this.");
    await b.until(() => !s.$("[data-board-send]").disabled, "without it, it can go");
  }, { before: (_, b) => b.w.localStorage.setItem("cbase-board-draft:chat-root|b5/reply", JSON.stringify({ text: "@Orders API", mentions: [{ address: "chat:chat-api", label: "Orders API" }], version: 12 })) }), { [ENTRY]: [["!way.blocked.length && ", ""]] }],
  "of two chats called the same the one chosen is woken": [page(async (s, b, srv) => {
    await s.open("b4");
    const field = await answerField(s);
    s.write(field, "See @orders");
    const list = await s.see("[data-board-mentions]");
    assert.deepEqual([...list.querySelectorAll('[role="option"]')].map((x) => x.textContent), ["Orders APIOwns the backend", "Orders API (2)Idle"]);
    b.key(field, "ArrowDown");
    await b.until(() => list.querySelectorAll('[aria-selected="true"]')[0] === list.children[1], "the second one marked");
    b.key(field, "Enter");
    await b.until(() => field.value === "See @Orders API (2) ", "a name only this one has");
    await s.says("[data-board-way]", /Goes to: Orders API \(2\)\./);
    await s.tap("[data-board-send]");
    await b.until(() => s.writes().length, "sent");
    assert.deepEqual(s.writes(), [["POST", "/b4/replies", { text: "See @Orders API (2)", mentions: ["chat:chat-web"], version: FIXTURE.entries.b4.entry.version }]]);
  }, { before: (srv) => { srv.board.members.find((m) => m.id === "chat-web").title = "Orders API"; } }), { [PARTS]: [["<Which of={m} />", ""]] }],
  "an answer that did not arrive stays in the field": [page(async (s, b, srv) => {
    await s.open("b5");
    const field = await answerField(s);
    s.write(field, "Keep them");
    srv.fail = { status: 500, json: { error: "The disk is full." } };
    await s.tap("[data-board-send]");
    await s.says("[data-board-answer]", /The disk is full/);
    assert.equal(field.value, "Keep them");
  }), { [ENTRY]: [[`said, ANSWER).then((ok) => { if (ok) {`, `said, ANSWER).then(() => { {`]] }],
  "what became of it is said where it was done: at the field, at the reply": [page(async (s, b, srv) => {
    const refuse = () => { srv.fail = { status: 500, json: { error: "The disk is full." } }; };
    const only = async (place) => { await s.says(place, /The disk is full/); assert.equal(s.all("[data-board-told]").length, 1, place); };
    await s.open("b5");
    refuse();
    await s.tap("[data-board-answered]");
    await only("[data-board-answer]");
    refuse();
    await s.menu(moreOf(2), '[data-board-reply-delete="2"]');
    await only(REPLY);
    refuse();
    b.click(s.$('[data-board-reply="3"] button'));
    await only('[data-board-reply="3"]');
    refuse();
    await s.menu("[data-board-more]", "[data-board-pin]");
    await only('[data-board-told=""]');
  }, { before: (srv) => { Object.assign(srv.entries.b5, { forYou: true, asks: [{ who: API, version: 11 }] }); } }), { [ENTRY]: [["actAt(work, said, here)", "actAt(work, said)"]] }],
  "an answer half written is there again after leaving": [page(async (s) => {
    await s.open("b5");
    s.write(await answerField(s), "Half a sen");
    s.show({ visible: false });
    await s.b.until(() => !s.$("[data-board]"), "the board gone");
    s.show();
    await s.open("b5");
    assert.equal((await answerField(s)).value, "Half a sen");
  }), { [ENTRY]: [["writeBoardDraft(board.rootId, place, text.trim() ? next : null);", ""]] }],
  "a question can be settled without an answer": [page(async (s, b, srv) => {
    await s.open("b5");
    await s.tap("[data-board-answered]");
    await b.until(() => !s.$("[data-board-asks]"), "the question settled");
    assert.deepEqual(s.writes(), [["PATCH", "/b5", { answered: true, version: 12 }]]);
  }, { before: (srv) => { Object.assign(srv.entries.b5, { forYou: true, asks: [{ who: API, version: 11 }] }); } }), { [ENTRY]: [["{ answered: true }", "{}"]] }],
  "an own mistake: a reply changed, deleted, brought back": [page(async (s, b) => {
    await s.open("b5");
    await s.menu(moreOf(2), '[data-board-reply-edit="2"]');
    b.type(await s.see('[data-board-reply="2"] textarea'), "No, delete them.");
    await b.until(() => b.button("Save") && !b.button("Save").disabled, "Save");
    b.click(b.button("Save"));
    await s.says('[data-board-reply="2"]', /No, delete them/);
    await b.until(() => !s.$('[data-board-reply="2"] textarea'), "the field closed");
    await s.menu(moreOf(2), '[data-board-reply-delete="2"]');
    await s.says('[data-board-reply="2"]', /Deleted reply of you/);
    b.click(s.$('[data-board-reply="3"] button'));
    await s.says('[data-board-reply="3"]', /Wrong entry/);
    assert.deepEqual(s.writes(), [["PATCH", "/b5/replies/2", { text: "No, delete them.", version: 11 }], ["DELETE", `/b5/replies/2?version=${NEXT}`, undefined], ["POST", "/b5/replies/3/restore", {}]]);
  }), { [ENTRY]: [["if (ok) change(null); });", "});"]] }],
  "a reply a chat changed meanwhile stands beside mine before mine goes over it": [page(async (s, b, srv) => {
    await s.open("b5");
    await s.menu(moreOf(2), '[data-board-reply-edit="2"]');
    b.type(await s.see(`${REPLY} textarea`), "Mine");
    chatRewords(srv, "b5", 2, "Written by a chat");
    moved(b, NEXT);
    await s.says(REPLY, /Written by a chat/);
    assert.equal(s.$(`${REPLY} textarea`).value, "Mine");
    assert.equal(s.$("[data-board-reply-save]").disabled, true, "first the conflict");
    await s.tap(`${REPLY} [data-board-save-mine]`);
    await b.until(() => !s.$(`${REPLY} textarea`), "the field closed");
    assert.deepEqual(s.writes(), [["PATCH", "/b5/replies/2", { text: "Mine", version: NEXT }]]);
  }), { [ENTRY]: [["r.version > draft.version;", "false;"]] }],
  "a reply that turns out changed when it is saved: who it was, how it reads, and the new one can be taken": [page(async (s, b, srv) => {
    await s.open("b5");
    await s.menu(moreOf(2), '[data-board-reply-edit="2"]');
    b.type(await s.see(`${REPLY} textarea`), "Mine");
    chatRewords(srv, "b5", 2, "Written by a chat");
    srv.by = "Web pages";
    await s.tap("[data-board-reply-save]");
    await s.says(REPLY, /Changed in the meantime by Web pages/);
    await s.says(REPLY, /Written by a chat/);
    await s.tap(`${REPLY} [data-board-load-new]`);
    await b.until(() => s.$(`${REPLY} textarea`).value === "Written by a chat", "the new wording in the field");
    b.type(s.$(`${REPLY} textarea`), "Written by a chat, and me");
    await s.tap("[data-board-reply-save]");
    await b.until(() => !s.$(`${REPLY} textarea`), "the field closed");
    assert.deepEqual(s.writes().map((w) => w[2]), [{ text: "Mine", version: 11 }, { text: "Written by a chat, and me", version: NEXT }]);
  }), { [ENTRY]: [["text: `${r.said} ", "text: `Changed in the meantime by ${whoName(e!.changedBy, t, \"by\")}. "]] }],
  "a changed reply not sent keeps the state it was begun on": [page(async (s, b, srv) => {
    await s.open("b5");
    await s.menu(moreOf(2), '[data-board-reply-edit="2"]');
    b.type(await s.see(`${REPLY} textarea`), "Mine, of last week");
    s.show({ visible: false });
    await b.until(() => !s.$("[data-board]"), "the board gone");
    chatRewords(srv, "b5", 2, "Written by a chat");
    s.show();
    await s.open("b5");
    assert.equal((await s.see(`${REPLY} textarea`)).value, "Mine, of last week");
    await s.says(REPLY, /Written by a chat/);
  }), { [ENTRY]: [["useState<ReplyDraft | null>(() => readReplyDraft(board.rootId, place))", "useState<ReplyDraft | null>(() => { const d = readReplyDraft(board.rootId, place); return d && { ...d, version: r.version }; })"]] }],
  "while a changed reply is saved its field is locked": [page(async (s, b) => {
    const wait = held();
    await s.open("b5");
    await s.menu(moreOf(2), '[data-board-reply-edit="2"]');
    b.type(await s.see(`${REPLY} textarea`), "First half");
    b.on("PATCH", /\/replies\/2$/, async () => { await wait.promise; return { status: 500, json: { error: "The disk is full." } }; });
    await s.tap("[data-board-reply-save]");
    await b.until(() => s.writes().length, "sent");
    assert.equal(s.$(`${REPLY} textarea`).readOnly, true);
    wait.give();
    await b.until(() => !s.$(`${REPLY} textarea`).readOnly, "open again");
  }), { [ENTRY]: [["autoFocus readOnly={busy}", "autoFocus"]] }],
  "a rule changed: said that running chats get it later": [page(async (s) => {
    await s.open("b3");
    await s.menu("[data-board-more]", "[data-board-pin]");
    await s.says("[data-board-note]", /with their next turn/);
    assert.deepEqual(s.writes(), [["PATCH", "/b3", { pinned: true, version: 5 }]]);
  }), { [ENTRY]: [["(made) => pinNote(made, t))", "() => \"\")"]] }],
});
