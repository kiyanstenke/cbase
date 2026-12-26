// The page of one entry of the board: what it shows and changes, the versions, the trash. The REAL components in jsdom against a small server
// (fixtures/board-bench.mjs). Its replies and the answer: board-answer.test.mjs, the list and the tab: board-view.test.mjs, the form:
// board-form.test.mjs. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   an entry      a link in the text that leads nowhere · a chat that is gone offered to open · more sent with a status than the status · a conflict that shows the old state ·
//                 whose words not marked · an answer without the replies it was given to · not read again when the board moved · an overtaken answer puts the old state back · the focus stays in the list
//   versions      the present one offered to bring back · the wrong route for a reply
//   the trash     a deleted entry still listed, or the failed reading not said · no way back after deleting · gone for good without a question · an entry in it that can be changed · one that is gone taken for unread
//
// Run:  node --test web/test/board-entry.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { held } from "./fixtures/component-bench.mjs";
import { ENTRY, FIXTURE, NEXT, PARTS, READER, VIEW, answerField, copy, moved, none, page } from "./fixtures/board-bench.mjs";

cases(test, assert, {
  // ── An entry ──
  "what a text names opens: an entry, a file": [page(async (s, b) => {
    const files = [];
    b.w.addEventListener(b.M.CHAT_TAB_EVENT, (e) => files.push(e.detail));
    await s.open("b3");
    b.click([...s.$("[data-board-refs]").querySelectorAll("button")].find((x) => x.textContent === "docs/orders.md"));
    assert.equal(files.length, 1);
    assert.match(JSON.stringify(files[0]), /docs\/orders\.md/);
    const link = await b.until(() => [...s.$("[data-board-text]").querySelectorAll("button, a")].find((x) => x.textContent === "b2"), "b2 in the text");
    b.click(link);
    await s.see('[data-board-entry="b2"]');
  }), { [PARTS]: [[`if (x.kind === "entry") openEntry(x.id); else`, ""]] }],
  "a name opens its chat, one that is gone opens nothing": [page(async (s, b) => {
    const opened = [];
    b.w.addEventListener("cbase-open-chat", (e) => opened.push(e.detail));
    await s.open("b3");
    b.click([...s.$("[data-board-entry] header").querySelectorAll("button")].find((x) => x.textContent === "Shop relaunch"));
    assert.deepEqual(opened, ["chat-root"]);
    await s.back();
    await s.tap("[data-board-done]");
    await s.open("b7");
    assert.match(s.$("[data-board-entry] header").textContent, /Old checkout/);
    none([...s.$("[data-board-entry] header").querySelectorAll("button")].find((x) => /Old checkout/.test(x.textContent)), "a chat that is gone as a button");
  }), { [PARTS]: [[`who.kind !== "chat" || who.gone`, `who.kind !== "chat"`]] }],
  "a status is changed alone": [page(async (s, b, srv) => {
    await s.open("b3");
    await s.menu("[data-board-set-status]", '[data-board-status-to="blocked"]');
    await s.says("[data-board-set-status]", /Blocked/);
    assert.deepEqual(s.writes(), [["PATCH", "/b3", { status: "blocked", version: 5 }]]);
    await s.back();
    await s.says('[data-board-row="b3"]', /Blocked/);
  }), { [ENTRY]: [["if (s !== e.status) patch({ status: s });", "patch({ status: s, title: e.title });"]] }],
  "a conflict shows how it stands now, and nothing is overwritten": [page(async (s, b, srv) => {
    await s.open("b3");
    Object.assign(srv.entries.b3, { status: "done", version: 40, title: "Endpoint built" });
    await s.menu("[data-board-set-status]", '[data-board-status-to="blocked"]');
    await s.says("[data-board-entry]", /Changed in the meantime by Orders API/);
    assert.match(s.$("[data-board-entry]").textContent, /Endpoint built/);
    await s.says("[data-board-set-status]", /Done/);
    assert.equal(srv.entries.b3.status, "done");
  }), { [ENTRY]: [["if (r.conflict) put({ entry: r.conflict });\n    void load();", ""]] }],
  "an answer overtaken by a newer state does not bring the older one back": [page(async (s, b, srv) => {
    const wait = held();
    await s.open("b3");
    b.on("PATCH", /\/board\/b3$/, async () => {
      const e = srv.entries.b3, answer = { entry: { ...copy(e), status: "blocked", version: NEXT }, version: NEXT, woken: [] };
      Object.assign(e, { status: "done", version: NEXT + 1 });
      e.replies.push({ ...copy(e.replies[0]), n: 3, text: "Built and tested" });
      srv.board = { ...srv.board, version: NEXT + 1, entries: srv.board.entries.map((x) => (x.id === "b3" ? { ...x, status: "done", version: NEXT + 1 } : x)) };
      await wait.promise;
      return answer;
    });
    await s.menu("[data-board-set-status]", '[data-board-status-to="blocked"]');
    await b.until(() => s.writes().length, "sent");
    moved(b, NEXT + 1);
    await s.says("[data-board-entry]", /Built and tested/);
    wait.give();
    await b.until(() => !s.$("[data-board-send]") || s.$("[data-board-answer] textarea").readOnly === false, "answered");
    await b.settle();
    await s.says("[data-board-entry]", /Built and tested/);
    assert.match(s.$("[data-board-set-status]").textContent, /Done/);
  }), { [ENTRY]: [["if (seen.current > made.version) void load(); else {", "{"]] }],
  "an entry opened takes the focus, so that the keys scroll it": [page(async (s, b) => {
    s.$('[data-board-row="b3"]').focus();
    await s.open("b3");
    await b.settle();
    assert.equal(b.doc.activeElement.hasAttribute("data-board-page"), true);
  }), { [ENTRY]: [["[history, here]", "[history]"]] }],
  "whose words, who brought it back, and what an answer was given to": [page(async (s, b) => {
    await s.open("b11");
    await s.says("[data-board-entry]", /brought back by Shop relaunch/);
    await s.says("[data-board-words]", /no longer your own words/);
    await s.back();
    await s.open("b5");
    b.click((await s.see('[data-board-reply="2"] [data-board-earlier]')).querySelector("button"));
    await s.says('[data-board-reply="2"] [data-board-earlier]', /Should they stay in the list\?/);
  }), { [ENTRY]: [[`return own === (who.kind === "human") ? null`, "return true ? null"]] }],
  "beside an answer stands how a reply read then that a chat has reworded since": [page(async (s, b) => {
    await s.open("b5");
    const then = (await s.see('[data-board-reply="2"]')).querySelector('[data-board-earlier-reply="1"]');
    assert.equal(then?.textContent, "Reply 1 read then: I would keep them without a name.");
    b.click(then.querySelector("button"));
    await b.until(() => then.querySelector("p")?.textContent === "I would keep them without a name.", "all of it");
    assert.equal(s.all("[data-board-earlier-reply]").length, 1, "only at the answer");
  }), { [ENTRY]: [["{r.earlierReplies.map((x) => <ReplyThen key={x.n} n={x.n} text={x.text} />)}", ""]] }],
  "an entry in the page is read again when the board moved": [page(async (s, b, srv) => {
    await s.open("b3");
    Object.assign(srv.entries.b3, { title: "Renamed by a chat", version: NEXT });
    srv.board.version = NEXT;
    b.stream("/api/events").emit({ type: "board", rootId: "chat-root", version: NEXT, chatIds: ["chat-root"] });
    await s.says("[data-board-entry]", /Renamed by a chat/);
  }), { [ENTRY]: [["seen.current = board.version; void load();", ""]] }],

  // ── The versions ──
  "an earlier wording comes back, the present one cannot": [page(async (s, b) => {
    await s.open("b5");
    await s.menu("[data-board-more]", "[data-board-versions]");
    const show = async (v) => { b.click((await s.see(`[data-board-version="${v}"]`)).querySelector("button")); await s.see(`[data-board-version="${v}"] [data-board-text]`); };
    await show(12);
    none(s.$("[data-board-bring-back]"), "bringing back what applies now");
    await show(9);
    await s.tap('[data-board-version="9"] [data-board-bring-back]');
    await s.says("[data-board-note]", /new version/);
    assert.deepEqual(s.writes(), [["POST", "/b5/versions/9/restore", { version: 12 }]]);
    await s.back();
    await s.see("[data-board-replies]");
  }), { [ENTRY]: [["{writable && !row.now && ", "{writable && "]] }],
  "an earlier wording of a reply comes back at the reply": [page(async (s, b) => {
    await s.open("b5");
    await s.menu("[data-board-more]", "[data-board-versions]");
    b.click((await s.see('[data-board-version="8"]')).querySelector("button"));
    await s.tap("[data-board-bring-back]");
    await b.until(() => s.writes().length, "sent");
    assert.deepEqual(s.writes(), [["POST", "/b5/replies/2/restore", { toVersion: 8 }]]);
  }, { before: (_, b) => b.on("GET", /\/board\/b5\/versions$/, () => ({ ...FIXTURE.versions.b5, versions: [...FIXTURE.versions.b5.versions, { ...FIXTURE.versions.b5.versions.find((v) => v.replyN === 2), version: 8, text: "Yes" }] })) }),
  { [ENTRY]: [["(v.replyN ? done(", "(false ? done("]] }],

  // ── The trash ──
  "deleting has a way back": [page(async (s, b) => {
    await s.open("b3");
    await s.menu("[data-board-more]", "[data-board-delete]");
    await s.says("[data-board-note]", /“Build the endpoint for orders” is in the trash/);
    await b.until(() => !s.rows().includes("b3"), "gone from the list");
    await s.tap("[data-board-note] button");
    await b.until(() => s.rows().includes("b3"), "back in the list");
    assert.deepEqual(s.writes(), [["DELETE", "/b3?version=5", undefined], ["POST", "/b3/restore", {}]]);
  }), { [VIEW]: [["{ title: e.title }), undo: e.id }", "{ title: e.title }) }"]] }],
  "a deleted entry leaves the list also when that cannot be read again, and this is said": [page(async (s, b) => {
    await s.open("b3");
    b.on("GET", /\/board$/, () => ({ status: 502, json: { error: "container is starting" } }));
    await s.menu("[data-board-more]", "[data-board-delete]");
    await s.says("[data-board-note]", /is in the trash/);
    await s.says("[data-board]", /container is starting/);
    assert.equal(s.rows().includes("b3"), false);
    assert.equal(s.rows().includes("b4"), true, "the others stay");
  }), { [READER]: [["void again();\n  }, [change", "void now.current.load();\n  }, [change"]] }],
  "gone for good only after a question": [page(async (s, b) => {
    await s.menu("[data-board-list-more]", "[data-board-trash]");
    const row = await s.see('[data-board-trashed-row="b10"]');
    b.click(row.querySelector('[aria-label="More"]'));
    await s.tap('[data-board-erase="b10"]');
    await b.until(() => /cannot be undone/.test(b.doc.body.textContent), "the question");
    b.click(b.button("Cancel"));
    await b.settle();
    assert.deepEqual(s.writes(), []);
    await s.tap("[data-board-empty-trash]");
    await b.until(() => /1 entry is deleted for good/.test(b.doc.body.textContent), "the question");
    b.click([...b.doc.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button, [aria-modal="true"] button')].find((x) => x.textContent === "Empty trash"));
    await s.says("[data-board-trash-page]", /The trash is empty/);
    assert.deepEqual(s.writes(), [["DELETE", "/trash", undefined]]);
  }), { [VIEW]: [[`ok: t("Delete permanently"), danger: true })) await run`, `ok: t("Delete permanently"), danger: true }) || true) await run`]] }],
  "an entry in the trash can be read and brought back, not changed": [page(async (s, b) => {
    await s.menu("[data-board-list-more]", "[data-board-trash]");
    b.click((await s.see('[data-board-trashed-row="b10"]')).querySelector("button"));
    const line = await s.see("[data-board-trashed]");
    none(s.$("[data-board-answer]"), "the field for an answer");
    b.click(line.querySelector("button"));
    await b.until(() => !s.$("[data-board-trashed]"), "no longer in the trash");
    await answerField(s);
    assert.deepEqual(s.writes(), [["POST", "/b10/restore", {}]]);
  }), { [ENTRY]: [["const writable = board.writable && !trashed;", "const writable = board.writable;"]] }],
  "an entry that is gone says so": [page(async (s) => {
    await s.says("[data-board]", /This entry is gone/);
    await s.back();
    await s.see("[data-board-list]");
  }, { props: { wish: { seq: 1, entry: "b99" } }, ready: "[data-board-back]" }), { [ENTRY]: [["if (isNoEntry(e)) return { entry: null };", ""]] }],
});
