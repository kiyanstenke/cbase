// The tab "Board": its list, how the board is read, and its place among the views of a chat. The REAL components in jsdom against a small
// server (fixtures/board-bench.mjs), the tab itself inside the whole ChatPane (fixtures/chat-bench.mjs). The page of one entry, the form and
// the trash: board-entry.test.mjs; the arithmetic alone: board.test.mjs. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   the list      a new entry hidden by the filter, or among the done ones · the filter of a chat that is there called gone · the done ones never unfolded · a filter that hits nothing without a way out · its place lost behind an entry · "not read",
//                 "none" and "empty" mixed up · an archived board that can be written on · an entry that can only be read without its reason · a way to a board that can only be read as well
//   the reading   a late answer written into the board of another tree · a request for a chat without a board · read again for what is known · the gap not noticed · another chat of the tree starts
//                 from nothing · a new chat list not noticed · the board of others kept by a chat that was moved out, itself or with the chat above it
//   the tab       a wish for one chat taken by the next · not in front · opened from outside only for the chat in front · offered by a server that has none · the drafts stay after
//                 deleting the chat
//
// Run:  node --test web/test/board-view.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench, held } from "./fixtures/component-bench.mjs";
import { cases, run } from "./fixtures/chat-bench.mjs";
import { BAR, CHATS, ENTRY, FIXTURE, NEXT, NOW, PARTS, READER, TABS, VIEW, answerField, chatRow, copy, moved, none, page } from "./fixtures/board-bench.mjs";

cases(test, assert, {
  // ── The list ──
  "the groups, and what is done behind a line": [page(async (s) => {
    assert.deepEqual(s.all("[data-board-group]").map((g) => g.dataset.boardGroup), ["pinned", "forYou", "rest", "done"]);
    assert.equal(s.rows().includes("b7"), false);
    await s.tap("[data-board-done]");
    await s.b.until(() => s.rows().includes("b7"), "the done entry");
    assert.match(s.$('[data-board-row="b8"]').textContent, /First draft \(Archived\)/);
    assert.match(s.$('[data-board-row="b4"]').textContent, /waits for b3/);
  }), { [VIEW]: [["{doneOpen && groups.done.map(", "{false && groups.done.map("]] }],
  "a filter that hits nothing says so and can be taken back": [page(async (s, b) => {
    await s.menu("[data-board-filter-tag]", '[data-board-tag="web"]');
    await b.until(() => s.rows().join() === "b4", "only what has the tag");
    await s.tap('[data-board-filter-status="blocked"]');
    await s.see("[data-board-no-match]");
    await s.tap("[data-board-no-match] button");
    await b.until(() => s.rows().length === 9, "everything again");
  }), { [VIEW]: [["{isFiltered(filter) && <button", "{false && <button"]] }],
  "the list keeps its filter and its place behind an entry": [page(async (s, b) => {
    await s.menu("[data-board-filter-assignee]", '[data-board-of="-"]');
    await b.until(() => s.rows().join() === "b9", "the free tasks");
    const box = s.$("[data-board-list]").closest(".cb-scroll");
    box.scrollTop = 120;
    box.dispatchEvent(new b.w.Event("scroll", { bubbles: true }));
    await s.open("b9");
    box.scrollTop = 0; // a browser drops it with the box
    await s.back();
    await b.until(() => !s.$("[data-board-entry]"), "the list again");
    assert.deepEqual([box.scrollTop, s.rows().join(), b.doc.activeElement.dataset.boardRow], [120, "b9", "b9"]);
  }), { [VIEW]: [["list.current.scrollTop = scrolled.current;", ""]] }],
  "a filter whose last entry went keeps its name": [page(async (s, b, srv) => {
    for (const [address, id, name] of [["chat:chat-api", "b3", "Orders API"], ["human", "b6", "You"]]) {
      await s.menu("[data-board-filter-assignee]", `[data-board-of="${address}"]`);
      await b.until(() => s.rows().join() === id, `only ${id}`);
      srv.board = { ...srv.board, version: srv.board.version + 1, entries: srv.board.entries.map((e) => (e.id === id ? { ...e, assignee: null } : e)) };
      moved(b, srv.board.version);
      await s.see("[data-board-no-match]");
      assert.equal(s.$("[data-board-filter-assignee]").textContent, name);
    }
  }), { [VIEW]: [[`nameOf(filter.assignee) || (chosen`, "(chosen"]] }],
  "a new entry stands in the list, also where the filter would hide it": [page(async (s, b) => {
    await s.tap('[data-board-filter-status="open"]');
    await b.until(() => !s.rows().includes("b1"), "filtered");
    await s.tap("[data-board-new]");
    b.type(await s.see("[data-board-title-input]"), "We ship on Mondays");
    await s.tap("[data-board-save]");
    await s.see('[data-board-row="b12"]');
  }), { [VIEW]: [["if (!fits(made.entry, filter)) setFilter(NO_FILTER);", ""]] }],
  "a new entry that is done already does not hide behind the line": [page(async (s, b) => {
    await s.tap("[data-board-new]");
    b.type(await s.see("[data-board-title-input]"), "Moved the domain");
    await s.tap('[data-board-form-status="done"]');
    await s.tap("[data-board-save]");
    await s.see('[data-board-row="b12"]');
  }), { [VIEW]: [[`if (made.entry.status === "done") setDoneOpen(true);`, ""]] }],
  "not read is not empty, and can be tried again": [page(async (s, b, srv) => {
    await s.says("[data-board]", /The disk is full/);
    none(s.$("[data-board-empty]"), "the sentence of an empty board");
    b.on("GET", /^\/api\/chats\/[\w-]+\/board$/, () => copy(srv.board));
    b.click(b.button("Try again"));
    await s.see("[data-board-list]");
  }, { ready: null, before: (_, b) => b.on("GET", /\/board$/, () => ({ status: 500, json: { error: "The disk is full." } })) }), { [VIEW]: [[": board.reason ? <div", ": false ? <div"]] }],
  "an empty board says what it is for": [page(async (s, b) => {
    b.click((await s.see("[data-board-empty]")).querySelector("[data-board-new]"));
    await s.see("[data-board-form]");
  }, { ready: null, before: (srv) => { srv.board = copy(FIXTURE.board.none); } }), { [VIEW]: [["{value.entries.length === 0 ? (", "{false ? ("]] }],
  "a chat without a board, and one that is not begun yet": [page(async (s, b) => {
    await s.says("[data-board]", /This chat has no board/);
    s.show({ chatId: null });
    await s.says("[data-board]", /first message/);
  }, { ready: null, before: (_, b) => b.on("GET", /\/board$/, () => ({ status: 404, json: { error: "not found" } })) }), { [READER]: [["none: Boolean(read.value && !read.value.board)", "none: false"]] }],
  "the board of an archived tree can only be read": [page(async (s) => {
    await s.see("[data-board-locked]");
    none(s.$("[data-board-new]"), "New entry");
    await s.open("b3");
    none(s.$("[data-board-answer]"), "the field for an answer");
    none(s.$("[data-board-set-status]"), "the menu of the status");
    await s.tap("[data-board-more]");
    await s.see("[data-board-versions]");
    none(s.$("[data-board-edit]"), "Edit");
  }, { before: (srv) => { srv.board = copy(FIXTURE.board.archived); } }), { [ENTRY]: [["const writable = board.writable && !trashed;", "const writable = !trashed;"]] }],
  "an entry that can only be read says why, and where only this chat is in the archive the way to where it can be answered": [page(async (s, b) => {
    const opened = [];
    b.w.addEventListener("cbase-open-chat", (e) => opened.push(e.detail));
    const line = await s.see('[data-board-entry="b6"] [data-board-locked]');
    assert.match(line.textContent, /its chat is in the archive/);
    none(s.$("[data-board-answer]"), "the field for an answer");
    b.click(line.querySelector("[data-board-elsewhere]"));
    assert.deepEqual([opened, b.M.takeWaitingBoard("chat-root")], [["chat-root"], "b6"]);
  }, { props: { chatId: "chat-old", chats: [...CHATS, chatRow("chat-old")], wish: { seq: 1, entry: "b6" } }, ready: "[data-board-back]", before: (srv) => { srv.board = { ...copy(FIXTURE.board.board), writable: false }; } }),
  { [ENTRY]: [["{!board.writable && <BoardLocked entry={id} />}", ""]] }],
  "of a tree in the archive no way leads elsewhere": [page(async (s) => {
    none((await s.see("[data-board-locked]")).querySelector("button"), "a way to a board that can only be read as well");
  }, { props: { chatId: "chat-api" }, before: (srv) => { srv.board = { ...copy(FIXTURE.board.archived), members: FIXTURE.board.board.members.map((m) => ({ ...m, archived: true })) }; } }), { [PARTS]: [["&& root?.archived === false", ""]] }],
  "nor one that moved along with the chat above it": [page(async (s, b, srv) => {
    const chats = (parentChatId) => [...CHATS.map((c) => (c.id === "chat-api" ? { ...c, parentChatId: "chat-mid" } : c)), { ...chatRow("chat-mid"), parentChatId, board: true }];
    s.show({ visible: false, chats: chats("chat-root") });
    await b.until(() => !s.$("[data-board]"), "the tab behind another");
    const before = s.reads();
    srv.board = { ...copy(FIXTURE.board.none), rootId: "chat-mid", rootTitle: "Middle" };
    s.show({ visible: false, chats: chats(null) });
    await b.until(() => s.reads() === before + 1, "read again");
  }, { props: { chatId: "chat-api", chats: [...CHATS.map((c) => (c.id === "chat-api" ? { ...c, parentChatId: "chat-mid" } : c)), { ...chatRow("chat-mid"), parentChatId: "chat-root", board: true }] } }), { [READER]: [["top = listed ? chatTop(chats, chatId) : \"\"", "top = listed ? chat.parentChatId ?? \"\" : \"\""]] }],
  "a chat moved out of the tree does not go on showing the board of others": [page(async (s, b, srv) => {
    const chats = (more) => CHATS.map((c) => (c.id === "chat-api" ? { ...c, ...more } : c));
    s.show({ visible: false, chats: chats({ parentChatId: "chat-root" }) });
    await b.until(() => !s.$("[data-board]"), "the tab behind another");
    const before = s.reads();
    srv.board = { ...copy(FIXTURE.board.none), rootId: "chat-api", rootTitle: "Orders API" };
    s.show({ visible: false, chats: chats({ parentChatId: null, board: false }) });
    await b.until(() => s.reads() === before + 1, "read again, although no event names this chat any more");
    s.show({ visible: false, chats: chats({ parentChatId: null, board: false, title: "Renamed" }) });
    await s.never(() => s.reads() > before + 1, "read for every change of the list");
  }, { props: { chatId: "chat-api", chats: CHATS.map((c) => (c.id === "chat-api" ? { ...c, parentChatId: "chat-root" } : c)) } }), { [READER]: [["if (now.current.place) reload.nudge();", ""]] }],

  // ── The reading ──
  "a chat whose tree has no board costs no request, until one is heard of": [page(async (s, b) => {
    await b.until(() => b.stream("/api/events"), "the event stream");
    await b.settle();
    assert.equal(s.reads(), 0);
    b.stream("/api/events").emit({ type: "board", rootId: "x", version: 1, chatIds: ["another"] });
    await b.settle();
    assert.equal(s.reads(), 0, "a foreign tree");
    b.stream("/api/events").emit({ type: "board", rootId: "chat-root", version: 1, chatIds: ["chat-root"] });
    await b.until(() => s.reads() === 1, "read");
  }, { props: { chats: [chatRow("chat-root", { board: undefined })], views: [], visible: false }, ready: null }), { [READER]: [["((chat?.id === chatId && chat.board) || heard === chatId || tabs.status.views.includes(BOARD))", "true"]] }],
  "an event makes it read again, one about what stands here does not": [page(async (s, b, srv) => {
    const one = s.reads(), event = (version) => b.stream("/api/events").emit({ type: "board", rootId: "chat-root", version, chatIds: ["chat-root", "chat-api"] });
    event(NOW);
    await s.never(() => s.reads() > one, "read for nothing new");
    srv.entries.b3.title = "Renamed";
    srv.board = { ...srv.board, version: NEXT, entries: srv.board.entries.map((e) => (e.id === "b3" ? { ...e, title: "Renamed" } : e)) };
    event(NEXT);
    await s.says('[data-board-row="b3"]', /Renamed/);
    assert.equal(s.reads(), one + 1);
  }), { [READER]: [["|| n.board.version < told.version", "|| n.board.version <= told.version"]] }],
  "after a gap of the stream it is read again": [page(async (s, b) => {
    const one = s.reads();
    b.stream("/api/events").emit({ type: "init" });
    await b.until(() => s.reads() === one + 1, "read after the gap");
  }), { [READER]: [["if (!replayed && n.place) reload.nudge();", ""]] }],
  "another chat of the same tree starts with the same board, a foreign one with nothing": [page(async (s, b, srv) => {
    const wait = held();
    b.on("GET", /^\/api\/chats\/[\w-]+\/board$/, async () => { await wait.promise; return copy(srv.board); });
    s.show({ chatId: "chat-api" });
    await b.until(() => b.calls.some((c) => /chat-api\/board$/.test(c.path)), "asked for the other chat");
    await b.settle();
    assert.equal(s.rows().length, 9, "the board stands while it is read");
    s.show({ chatId: "elsewhere", chats: [...CHATS, chatRow("elsewhere")] });
    await b.until(() => b.calls.some((c) => /elsewhere\/board$/.test(c.path)), "asked for the foreign chat");
    await b.settle();
    assert.equal(s.rows().length, 0, "not the board of another tree");
    wait.give();
  }), { [READER]: [["read.old?.board?.members.some((m) => m.id === chatId) ? read.old.board : null", "null"]] }],
  "an answer that comes after a switch does not write into the board of another tree": [page(async (s, b, srv) => {
    const wait = held(), other = { ...copy(FIXTURE.board.board), rootId: "other", version: 7, entries: [{ ...copy(FIXTURE.board.board.entries[3]), id: "b50" }], members: [{ id: "other", title: "Other", role: "", state: "idle", archived: false }] };
    b.on("GET", /chats\/other\/board$/, () => copy(other));
    b.on("PATCH", /\/board\/b3$/, async () => { await wait.promise; return { entry: { ...copy(srv.entries.b3), version: NEXT }, version: NEXT, woken: [] }; });
    await s.open("b3");
    await s.menu("[data-board-set-status]", '[data-board-status-to="blocked"]');
    await b.until(() => s.writes().length, "sent");
    s.show({ chatId: "other", chats: [...CHATS, chatRow("other")] });
    await b.until(() => s.rows().join() === "b50", "the other tree");
    b.on("GET", /chats\/other\/board$/, () => ({ status: 502, json: { error: "container is starting" } }));
    wait.give();
    await b.settle();
    assert.deepEqual([s.rows().join(), s.$("[data-board]").dataset.board], ["b50", "7"]);
  }), { [READER]: [["if (shown && shown.rootId !== rootId) return;", ""], ["old.board?.rootId === rootId ?", "old.board ?"]] }],
  "a chat renamed or added is read while the board is in front": [page(async (s, b, srv) => {
    srv.board.members.push({ id: "chat-new", title: "Shop search", role: "", state: "idle", archived: false });
    s.show({ chats: [...CHATS, chatRow("chat-new")] });
    await s.open("b3");
    const field = await answerField(s);
    await b.until(() => { s.write(field, "@sear"); return s.$("[data-board-mentions]"); }, "the new chat in the list");
  }), { [READER]: [["if (tabs.boardVisible && now.current.board) reload.nudge();", ""]] }],
});

// ── The tab in the chat ─────────────────────────────────────────────────────────────────────────────────────────────────
const inTree = (v) => JSON.parse(JSON.stringify(v).replace(/chat-root/g, "A").replace(/chat-api/g, "B"));
const view = (b) => b.doc.querySelector('[data-chat-view="board"]');
const withBoard = (check, answer) => run(async (s, b) => {
  // jsdom lays nothing out; the bar asks whether it has a surface before it takes what is asked for from outside.
  b.w.Element.prototype.getClientRects = () => [{ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 }];
  b.on("GET", /^\/api\/chats\/\w+\/board$/, answer ?? (() => inTree(FIXTURE.board.board)));
  b.on("GET", /^\/api\/chats\/\w+\/board\/(b\d+)$/, (m) => inTree(FIXTURE.entries[m[1]]));
  await s.go("A");
  await check(s, b);
});
/** The entry "Board" of the bar's + menu, once that is open. */
const inMenu = async (b) => {
  b.click(await b.until(() => b.doc.querySelector("[data-chat-tab-more]"), "the + of the bar"));
  await b.until(() => b.doc.querySelector('[data-chat-view-open="files"]'), "the open menu");
  return b.doc.querySelector('[data-chat-view-open="board"]');
};
cases(test, assert, {
  "the board is a view of the bar": [withBoard(async (s, b) => {
    b.click(await inMenu(b));
    await b.until(() => view(b)?.querySelector("[data-board-list]"), "the board in the middle");
    assert.equal(view(b).classList.contains("hidden"), false);
    assert.ok([...b.doc.querySelectorAll('[role="tab"]')].some((x) => /Board/.test(x.textContent)));
  }), { [TABS]: [["const boardVisible = state.active === BOARD;", "const boardVisible = false;"]] }],
  "opened from outside at an entry, also for a chat that is only being opened": [withBoard(async (s, b) => {
    b.M.openBoardTab("B", "b3");
    await b.settle();
    none(view(b), "the board in the wrong chat");
    await s.go("B");
    await b.until(() => view(b)?.querySelector('[data-board-entry="b3"]'), "the entry in chat B");
    b.M.openBoardTab("B");
    await b.until(() => !view(b).querySelector("[data-board-entry]") && view(b).querySelector("[data-board-list]"), "the list");
  }), { [TABS]: [["    take(); // asked for before this bar stood\n", ""]] }],
  "a wish is for its chat alone": [withBoard(async (s, b) => {
    const at = () => view(b)?.querySelector("[data-board-entry]")?.dataset.boardEntry ?? (view(b)?.querySelector("[data-board-list]") ? "list" : "");
    await s.go("B");
    b.M.openBoardTab("B");
    await b.until(() => at() === "list", "the list in B");
    await s.go("A");
    b.M.openBoardTab("A", "b3");
    await b.until(() => at() === "b3", "the entry in A");
    b.click(view(b).querySelector("[data-board-back] button"));
    await b.until(() => at() === "list", "the list in A");
    await s.go("B");
    await b.settle();
    assert.equal(at(), "list", "nobody asked for it in B");
    await s.go("A");
    b.M.openBoardTab("A", "b3");
    await b.until(() => at() === "b3", "the entry in A");
    b.M.openBoardTab("B", "b4");
    await s.go("B");
    await b.until(() => at() === "b4", "what was asked for in B");
  }), { [TABS]: [["boardWish?.k === chatKey ? boardWish.wish : null", "boardWish?.wish ?? null"]] }],
  "a server without boards does not offer it": [withBoard(async (s, b) => {
    b.M.openBoardTab("A");
    await b.until(() => /This chat has no board/.test(view(b)?.textContent ?? ""), "said so");
    none(await inMenu(b), "the entry in the menu");
  }, () => ({ status: 404, json: { error: "not found" } })), { [BAR]: [["a !== BOARD || !noBoard", "true"]] }],
});

test("with its chat the drafts of a board go", async () => {
  const check = async (replace) => {
    const b = await bench({ entry: `export { chatDeleted } from "@/components/chat/chatTabs"; export { writeBoardDraft } from "@/lib/board-draft";`, replace });
    try {
      b.M.writeBoardDraft("A", "new", { text: "x", mentions: [], version: 0 });
      b.M.chatDeleted("A");
      assert.deepEqual(Object.keys(b.w.localStorage).filter((k) => /board-draft/.test(k)), []);
    } finally { await b.close(); }
  };
  await check();
  await assert.rejects(check({ [TABS]: [["  forgetBoardDrafts(chatId);\n", ""]] }), (e) => e.code === "ERR_ASSERTION");
});
