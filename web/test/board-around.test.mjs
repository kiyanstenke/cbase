// The board where the chat is, outside of its tab: the line in the right bar, the sign in the chat list, the way from a notice.
// The REAL components in jsdom, inside the whole ChatPane (fixtures/chat-bench.mjs).
// The card of a message: board-message.test.mjs; what the questions before deleting say: board-fate.test.mjs, the board as a file: board-file.test.mjs. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   the bar    a line without an entry · none where the board could not be read, or one where there is none · done tasks counted as open · nothing on the button · the line missing over the child chats · it opens nothing ·
//              no tab that gives way to the board's
//   the list   a sign on every chat of the tree · nothing in the tooltip · the first entry not noticed
//   a notice   only the chat opens, from the bell or a toast · an entry that is none believed · lost while the page shows something else · lost on the way into another workspace
//
// Run:  node --test web/test/board-around.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PANE, cases, down, run } from "./fixtures/chat-bench.mjs";
import { BAR, FIXTURE, TABS, moved, none } from "./fixtures/board-bench.mjs";

const LINE = "components/chat/BoardSummary.tsx", RIGHT = "components/chat/ChatRightSidebar.tsx", ROWS = "components/chat/ChatListRows.tsx", TIP = "components/chat/ChatTooltip.tsx",
  BELL = "components/NotificationBell.tsx", TOASTS = "components/ServiceToasts.tsx", LIB = "lib/board.ts", JUMP = "lib/chat-jump.ts", LINKS = "lib/chat-tabs.ts";
const inTree = (v) => JSON.parse(JSON.stringify(v).replace(/chat-root/g, "A").replace(/chat-api/g, "B"));
const row = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude",
  contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, board: true, ...more });
const member = (id, parentChatId = null) => ({ id, title: `Chat ${id}`, parentChatId, state: "idle", report: null, role: "", archived: false });
/** The chats A and, below it, B, whose tree has the board of the fixtures; `change(board)`. */
const around = (check, { board = (b) => b, list = [row("A"), row("B", { parentChatId: "A" })] } = {}) => run(async (s, b) => {
  // jsdom lays nothing out: `s.shown` says whether the page is in front.
  s.shown = true;
  b.w.Element.prototype.getClientRects = () => (s.shown ? [{ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 }] : []);
  s.list = list;
  s.at = () => { const v = b.doc.querySelector('[data-chat-view="board"]'); return !v || v.classList.contains("hidden") ? "" : v.querySelector("[data-board-entry]")?.dataset.boardEntry ?? (v.querySelector("[data-board-list]") ? "list" : "?"); };
  b.on("GET", /^\/api\/chats\?/, () => s.list);
  b.on("GET", /^\/api\/chats\/\w+\/tree$/, () => ({ members: [member("A"), member("B", "A")] }));
  b.on("GET", /^\/api\/chats\/\w+\/board$/, () => board(inTree(FIXTURE.board.board)));
  b.on("GET", /^\/api\/chats\/\w+\/board\/(b\d+)$/, (m) => inTree(FIXTURE.entries[m[1]]));
  await b.until(() => b.stream("/api/events"), "the event stream");
  s.again = () => b.stream("/api/events").emit({ type: "chat_meta", chatId: "A" });
  s.again();
  await b.until(() => b.doc.querySelector('[data-tooltip-row="B"][data-tree-depth="1"]'), "the list of the server");
  await check(s, b);
});
/** Once everything on its way has arrived. Like `until` for what no timer holds up, and a counter-test does not wait for a thing that never comes. */
const soon = async (b, condition, what) => { for (let i = 0; i < 5 && !condition(); i++) await b.settle(); assert.ok(condition(), what); };
const line = (b) => b.doc.querySelector("[data-board-summary]");
const button = (b, section) => b.doc.querySelector(`[data-bar-section="${section}"]`);
const bar = async (s, b, section) => { if (s.b.doc.querySelector("[data-chat-bar]").dataset.chatBarSection !== section || s.b.doc.querySelector("[data-chat-bar]").dataset.chatBarOpen !== "1") b.click(await b.until(() => button(b, section), `the button ${section}`)); };
const entries = (...ids) => (x) => ({ ...x, entries: x.entries.filter((e) => ids.includes(e.id)) });

cases(test, assert, {
  // ── The bar ──
  "the line counts what is open and what waits for the person, and opens the board": [around(async (s, b) => {
    await s.go("A");
    await bar(s, b, "agenda");
    await b.until(() => line(b), "the line");
    assert.equal(line(b).textContent, "Board5 unfinished · 1 for you");
    b.click(line(b));
    await b.until(() => s.at() === "list", "the board in the middle");
  }), { [LIB]: [[`e.status !== null && e.status !== "done").length, forYou`, "e.status !== null).length, forYou"]] }],
  "its click leads to the list": [around(async (s, b) => {
    await s.go("A");
    await bar(s, b, "agenda");
    b.click(await b.until(() => line(b), "the line"));
    await soon(b, () => s.at() === "list", "the board in the middle");
  }), { [LINE]: [["onClick={() => openBoardTab(chatId, null)}", ""]] }],
  "without an entry there is no line": [around(async (s, b) => {
    await s.go("A");
    await bar(s, b, "agenda");
    await b.until(() => b.calls.some((c) => /\/A\/board$/.test(c.path)), "the board read");
    await b.settle();
    none(line(b), "a line for an empty board");
    none(b.doc.querySelector('[data-bar-badge="agenda"]'), "a number");
  }, { board: entries() }), { [LINE]: [["!value?.entries.length", "!value"]] }],
  "a board without open tasks says how much stands there": [around(async (s, b) => {
    await s.go("A");
    await bar(s, b, "agenda");
    await b.until(() => line(b)?.textContent === "Board2 entries", "the number of entries");
    none(b.doc.querySelector('[data-bar-badge="agenda"]'), "a number on the button");
  }, { board: entries("b1", "b7") }), { [LINE]: [["{ n: entries })", "{ n: unfinished })"]] }],
  "a board that could not be read is not none": [around(async (s, b) => {
    const back = [];
    b.on("GET", /^\/api\/chats\/\w+\/board$/, () => back[0] ?? down);
    await s.go("A");
    await bar(s, b, "agenda");
    await soon(b, () => line(b), "a line");
    assert.equal(line(b).textContent, "Boardcould not be loaded");
    b.click(line(b));
    const again = await b.until(() => b.doc.querySelector('[data-unread="board"] button'), "the reason in the tab");
    back.push(inTree(FIXTURE.board.board));
    b.click(again);
    await b.until(() => /5 unfinished/.test(line(b)?.textContent ?? ""), "the numbers");
  }), { [LINE]: [['has && !value && reason !== ""', "false"]] }],
  "a chat that has none, as far as its row knows, gets no line for a failed reading": [around(async (s, b) => {
    b.on("GET", /^\/api\/chats\/\w+\/board$/, () => down);
    await s.go("A");
    await bar(s, b, "agenda");
    b.M.openBoardTab("A");
    await b.until(() => b.doc.querySelector('[data-unread="board"]'), "the reason in the tab");
    none(line(b), "a line");
  }, { list: [row("A", { board: false }), row("B", { parentChatId: "A", board: false })] }), { [LINE]: [["has && !value", "!value"]] }],
  "it stands over the child chats too": [around(async (s, b) => {
    await s.go("B");
    await bar(s, b, "children");
    await b.until(() => b.doc.querySelectorAll("[data-tree-member]").length === 2, "the child chats");
    await soon(b, () => line(b), "the line above them");
  }), { [RIGHT]: [['<Header title={t("Child chats")} />\n              {activeId && <BoardSummary chatId={activeId} board={board} has={activeChat?.board === true} />}', '<Header title={t("Child chats")} />']] }],
  "the number on the button is what waits for the person, and says so": [around(async (s, b) => {
    await s.go("A");
    await soon(b, () => b.doc.querySelector('[data-bar-badge="agenda"]')?.textContent === "1", "the number");
    assert.match(button(b, "agenda").getAttribute("aria-label"), /Board: for you.*1$/);
  }), { [RIGHT]: [["icon: AgendaIcon, badge: forYou", "icon: AgendaIcon, badge: 0"]] }],
  "on a board that can only be read nothing waits": [around(async (s, b) => {
    await s.go("A");
    await bar(s, b, "agenda");
    await b.until(() => line(b), "the line");
    assert.equal(line(b).textContent, "Board5 unfinished");
    none(b.doc.querySelector('[data-bar-badge="agenda"]'), "a number on the button");
  }, { board: (x) => ({ ...x, writable: false }) }), { [LIB]: [["forYou: writable ? ", "forYou: true ? "]] }],
  "in a narrow bar of tabs the name of the chat gives way, not the board's": [around(async (s, b) => {
    // The layout itself is the browser's; here: who may shrink, and by whose width.
    await s.go("A");
    b.M.openBoardTab("A");
    await soon(b, () => s.at() === "list", "the board");
    const chat = b.doc.querySelector('[data-chat-tab="chat"]');
    assert.ok(chat.closest("[class~='@container/tabs']"), "the width of the bar, not of the window");
    assert.match(chat.className, /@max-\[\d+px\]\/tabs:shrink-\[999\]/);
    assert.match(b.doc.querySelector('[data-chat-tab-wrapper="board"]').className, /\bshrink-0\b/);
  }), { [BAR]: [[" @max-[560px]/tabs:shrink-[999]", ""]] }],

  // ── The list ──
  "the topmost chat of the tree carries the sign": [around(async (s, b) => {
    const signs = () => [...b.doc.querySelectorAll("[data-row-board]")].map((x) => x.closest("[data-tooltip-row]").dataset.tooltipRow);
    await b.until(() => signs().length, "the sign");
    assert.deepEqual([...new Set(signs())], ["A"]);
  }, { list: [row("A"), row("B", { parentChatId: "A" }), row("C", { board: false })] }), { [ROWS]: [["{chat.board && !chat.parentChatId && (", "{chat.board && ("]] }],
  "its tooltip says what the sign means": [around(async (s, b) => {
    const at = await b.until(() => b.doc.querySelector("[data-row-board]")?.closest("[data-tooltip-row]"), "the sign");
    at.dispatchEvent(new b.w.MouseEvent("pointerover", { bubbles: true }));
    await b.until(() => /Has a board/.test(b.doc.querySelector("[data-tooltip-board]")?.textContent ?? ""), "the line of the tooltip");
  }), { [TIP]: [["{data.board && (", "{false && ("]] }],
  "the first entry puts it there": [around(async (s, b) => {
    none(b.doc.querySelector("[data-row-board]"), "a sign without a board");
    s.list = [row("A"), row("B", { parentChatId: "A" })];
    moved(b, 1, "A", ["A", "B"]);
    await b.until(() => b.doc.querySelector("[data-row-board]"), "the sign");
  }, { list: [row("A", { board: false }), row("B", { parentChatId: "A", board: false })] }), { [PANE]: [["c.id === id && !c.board", "c.id === id && c.board"]] }],

  // ── A notice ──
  "a notice opens the entry it is about": [around(async (s, b) => {
    const notice = (id, more) => ({ id, at: 1, kind: "question", title: `Notice ${id}`, body: "", chatId: "A", ...more });
    b.on("GET", /^\/api\/services\/events/, () => ({ events: [notice(1, { boardEntry: "b3" }), notice(2, { boardEntry: "../b3" }), notice(3)] }));
    const el = b.doc.createElement("div");
    b.doc.body.append(el);
    const bell = b.M.createRoot(el);
    bell.render(b.h(b.M.NotificationBell));
    try {
      const open = async (id) => {
        if (!b.button("Clear all")) b.click(await b.until(() => b.doc.querySelector('button[title="Notifications"]'), "the bell"));
        return b.until(() => [...b.doc.querySelectorAll("[data-overlay] .cursor-pointer")].find((x) => x.textContent.includes(`Notice ${id}`)), `notice ${id}`);
      };
      await s.go("B");
      for (const id of [2, 3]) assert.match((await open(id)).textContent, /Open chat →/);
      const first = await open(1);
      assert.match(first.textContent, /Open on the board →/);
      b.click(first);
      await b.until(() => b.stream("/api/chats/A/stream"), "the chat");
      s.connected("A");
      await soon(b, () => s.at() === "b3", "the entry");
    } finally { bell.unmount(); } // its clock would keep this process alive
  }), { [BELL]: [["if (entry) openBoardTab(e.chatId, entry);", ""]] }],
  "a toast leads there too": [around(async (s, b) => {
    // Shown is what comes after the first answer, and asked again is when the page comes to the front.
    b.on("GET", /^\/api\/services\/events\?since=0$/, () => ({ events: [{ id: 1, at: 1, kind: "up", title: "Before", body: "", workspaceId: "w1", native: false }] }));
    b.on("GET", /^\/api\/services\/events\?since=1$/, () => ({ events: [{ id: 2, at: 2, kind: "question", title: "Question", body: "", chatId: "A", workspaceId: "w1", boardEntry: "b3", native: false }] }));
    const el = b.doc.createElement("div");
    b.doc.body.append(el);
    const toasts = b.M.createRoot(el);
    toasts.render(b.h(b.M.ServiceToasts));
    try {
      await s.go("B");
      b.M.rememberWorkspace("w1");
      await b.until(() => b.calls.some((c) => c.path.endsWith("since=0")), "the first answer");
      await b.settle();
      b.doc.dispatchEvent(new b.w.Event("visibilitychange"));
      b.click(await b.until(() => b.doc.querySelector("[data-over-modal] .cursor-pointer"), "the toast"));
      await soon(b, () => b.stream("/api/chats/A/stream"), "the chat");
      s.connected("A");
      await soon(b, () => s.at() === "b3", "the entry");
    } finally { toasts.unmount(); }
  }), { [TOASTS]: [[", { board: boardEntryOf(e.boardEntry) }", ""]] }],
  "what is no entry is none": [around(async (_s, b) => {
    b.on("GET", /^\/api\/services\/events/, () => ({ events: [{ id: 1, at: 1, kind: "question", title: "N", body: "", chatId: "A", boardEntry: "../b3" }] }));
    b.render(b.h(b.M.NotificationBell));
    b.click(await b.until(() => b.doc.querySelector('button[title="Notifications"]'), "the bell"));
    const at = await b.until(() => b.doc.querySelector("[data-overlay] .cursor-pointer"), "the notice");
    assert.match(at.textContent, /Open chat →/);
  }), { [LINKS]: [["/^b[1-9]\\d*$/.test(raw)", "/b[1-9]\\d*$/.test(raw)"]] }],
  "asked for while the page shows something else, it opens when the chat is seen again": [around(async (s, b) => {
    const seen = [];
    b.render(b.h("div"));
    await b.until(() => !b.doc.querySelector("[data-chat-bar]"), "the page gone");
    globalThis.ResizeObserver = b.w.ResizeObserver = class { constructor(f) { this.f = f; } observe(el) { seen.push([el, this.f]); } unobserve() {} disconnect() {} };
    const moved = () => { for (const [el, f] of seen) if (el.isConnected && el.hasAttribute("data-chat-tab-list")) f([{ target: el, contentRect: { width: 0, height: 0 } }], null); };
    await s.mount();
    await s.go("A");
    moved();
    s.shown = false;
    moved();
    b.M.openBoardTab("A", "b3");
    await b.settle();
    assert.equal(s.at(), "", "nothing opens where nobody looks");
    s.shown = true;
    moved();
    await soon(b, () => s.at() === "b3", "the entry");
  }), { [TABS]: [["takeBoardRef.current(); // asked", "// asked"]] }],
  "the way into another workspace keeps the entry": [around(async (s, b) => {
    const url = new URL(b.M.codingChatAddress("B", "w1", "b3"), "http://localhost");
    b.render(b.h("div"));
    await b.until(() => !b.doc.querySelector("[data-chat-bar]"), "the page gone");
    b.w.history.replaceState({}, "", url.href);
    await s.mount();
    await b.until(() => b.stream("/api/chats/B/stream"), "the chat");
    s.connected("B");
    await soon(b, () => s.at() === "b3", "the entry");
    assert.equal(b.w.location.search, "?ws=w1", "a reload does not jump again");
  }), { [JUMP]: [["${board ? `&board=${encodeURIComponent(board)}` : \"\"}", ""]] }],
});
