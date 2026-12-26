// The form in which the person writes an entry of the board or changes one: what it sends, a conflict, what is remembered of it. The REAL
// components in jsdom against a small server (fixtures/board-bench.mjs). The page around it: board-entry.test.mjs. Not proven here: how it
// looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   what is sent  empty fields · the assignee without a task · "my words" put on a wording I never saw · the own word offered for an own text
//   a conflict    overwritten unseen · "load new" keeps what was typed
//   what is typed typed on while it is saved, and lost · a draft gone with the sheet · Escape closes the sheet with the list
//
// Run:  node --test web/test/board-form.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { held } from "./fixtures/component-bench.mjs";
import { FIXTURE, FORM, LIB, PARTS, none, page } from "./fixtures/board-bench.mjs";

const MINE = '[role="switch"][title="This version counts as my words"]';
cases(test, assert, {
  "a new entry: only what was filled in is sent": [page(async (s, b, srv) => {
    await s.tap("[data-board-new]");
    b.type(await s.see("[data-board-title-input]"), "Name the release");
    await s.tap("[data-board-save]");
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    assert.deepEqual(s.writes(), [["POST", "", { title: "Name the release" }]]);
    await s.see('[data-board-row="b12"]');
  }), { [LIB]: [["if (form.assignee !== base.assignee) ", ""]] }],
  "a new entry given to somebody becomes a task": [page(async (s, b) => {
    await s.tap("[data-board-new]");
    b.type(await s.see("[data-board-title-input]"), "Pay the bill");
    await s.menu("[data-board-form] [data-board-assignee]", '[data-board-assign="human"]');
    await s.tap("[data-board-save]");
    await b.until(() => s.writes().length, "sent");
    assert.deepEqual(s.writes()[0][2], { title: "Pay the bill", status: "open", assignee: "human" });
  }), { [FORM]: [["form: assigned(d.form, a)", "form: { ...d.form, assignee: a }"]] }],
  "a conflict in the form: nothing is lost, mine can go over it": [page(async (s, b, srv) => {
    await s.open("b3");
    await s.menu("[data-board-more]", "[data-board-edit]");
    b.type(await s.see("[data-board-title-input]"), "Mine");
    Object.assign(srv.entries.b3, { title: "Theirs", text: "Their text", version: 40 });
    await s.tap("[data-board-save]");
    await s.see("[data-board-save-mine]");
    assert.equal(s.$("[data-board-title-input]").value, "Mine");
    assert.equal(s.$("[data-board-save]").disabled, true, "first the conflict");
    await s.tap("[data-board-save-mine]");
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    assert.deepEqual([srv.entries.b3.title, srv.entries.b3.text], ["Mine", "Their text"], "what I did not touch stays theirs");
    assert.deepEqual(s.writes().map((w) => w[2]), [{ title: "Mine", version: 5 }, { title: "Mine", version: 40 }]);
  }), { [FORM]: [["changeBoardEntry(chatId, entry.id, change, version)", "changeBoardEntry(chatId, entry.id, change, 1e9)"]] }],
  "a conflict in the form: or the new version is loaded": [page(async (s, b, srv) => {
    await s.open("b3");
    await s.menu("[data-board-more]", "[data-board-edit]");
    b.type(await s.see("[data-board-title-input]"), "Mine");
    Object.assign(srv.entries.b3, { title: "Theirs", version: 40 });
    await s.tap("[data-board-save]");
    await s.tap("[data-board-load-new]");
    await b.until(() => s.$("[data-board-title-input]").value === "Theirs", "the new title");
    b.type(s.$("[data-board-title-input]"), "Theirs, mine");
    await s.tap("[data-board-save]");
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    assert.deepEqual(s.writes().at(-1)[2], { title: "Theirs, mine", version: 40 });
  }), { [FORM]: [["onClick={() => begin(conflict.entry)}", "onClick={() => setConflict(null)}"]] }],
  "my words over a conflict are the ones I had before me": [page(async (s, b, srv) => {
    const { title, text } = FIXTURE.entries.b2.entry;
    await s.open("b2");
    await s.menu("[data-board-more]", "[data-board-edit]");
    await s.tap(MINE);
    Object.assign(srv.entries.b2, { title: "Delete all orders weekly", text: "Written by a chat", version: 40 });
    await s.tap("[data-board-save]");
    await s.says("[data-board-form]", /Changed in the meantime by Orders API.* Your input is not saved yet/);
    await s.tap("[data-board-save-mine]");
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    assert.deepEqual([srv.entries.b2.title, srv.entries.b2.text, srv.entries.b2.words], [title, text, "human"]);
  }), { [LIB]: [["if (form.ownWords || title !== base.title)", "if (title !== base.title)"], ["if (form.ownWords || text !== base.text.trim())", "if (text !== base.text.trim())"]] }],
  "while the form is saved nothing can be typed that would be lost": [page(async (s, b, srv) => {
    const wait = held();
    await s.open("b3");
    await s.menu("[data-board-more]", "[data-board-edit]");
    b.type(await s.see("[data-board-title-input]"), "First half");
    b.on("PATCH", /\/board\/b3$/, async () => { await wait.promise; return { status: 500, json: { error: "The disk is full." } }; });
    await s.tap("[data-board-save]");
    await b.until(() => s.writes().length, "sent");
    const locked = () => ["[data-board-title-input]", "[data-board-form] textarea[role=combobox]", "[data-board-tag-input]", "[data-board-refs-input]"].map((q) => s.$(q).matches(":disabled"));
    assert.deepEqual(locked(), [true, true, true, true]);
    wait.give();
    await b.until(() => /The disk is full/.test(b.doc.body.textContent), "refused");
    assert.deepEqual(locked(), [false, false, false, false]);
  }), { [FORM]: [["<fieldset disabled={busy}", "<fieldset"]] }],
  "what was typed in the form is there again, until it is discarded": [page(async (s, b) => {
    await s.tap("[data-board-new]");
    b.type(await s.see("[data-board-title-input]"), "Half");
    await s.see("[data-board-discard]");
    b.click(b.button("Close"));
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    await s.says("[data-board-new]", /Go on writing/);
    await s.tap("[data-board-new]");
    assert.equal((await s.see("[data-board-title-input]")).value, "Half");
    await s.tap("[data-board-discard]");
    await b.until(() => s.$("[data-board-title-input]").value === "", "empty again");
    assert.deepEqual(Object.keys(b.w.localStorage).filter((k) => /board-draft/.test(k)), []);
  }), { [FORM]: [["readEntryDraft(board.rootId, place) ?? fresh(entry)", "fresh(entry)"]] }],
  "Escape takes the list of names, not the sheet": [page(async (s, b) => {
    await s.tap("[data-board-new]");
    const field = await s.see("[data-board-form] textarea[role=combobox]");
    s.write(field, "@");
    await s.see("[data-board-mentions]");
    b.key(field, "Escape");
    await b.until(() => !s.$("[data-board-mentions]"), "the list closed");
    assert.ok(s.$("[data-board-form]"));
    b.key(field, "Escape");
    await b.until(() => !s.$("[data-board-form]"), "now the sheet");
  }), { [PARTS]: [[`if (open && e.key === "Escape") { e.preventDefault(); setAt(null); return; }`, `if (open && e.key === "Escape") { setAt(null); return; }`]] }],
  "a chat's text counts as mine only when I say so": [page(async (s, b) => {
    await s.open("b1");
    await s.menu("[data-board-more]", "[data-board-edit]");
    await s.see("[data-board-form]");
    none(s.$(MINE), "the switch for what is mine already");
    b.click(b.button("Close"));
    await b.until(() => !s.$("[data-board-form]"), "the sheet closed");
    await s.back();
    await s.open("b2");
    await s.menu("[data-board-more]", "[data-board-edit]");
    await s.tap(MINE);
    await s.tap("[data-board-save]");
    await s.says("[data-board-words]", /in your words/);
    const { title, text } = FIXTURE.entries.b2.entry;
    assert.deepEqual(s.writes(), [["PATCH", "/b2", { title, text, ownWords: true, version: 3 }]]);
  }), { [FORM]: [[`{entry && entry.words !== "human" && (`, "{entry && ("]] }],
});
