// The board in a page for board-view, board-entry, board-answer and board-form.test.mjs: the REAL components in jsdom (component-bench.mjs) and a small server
// that holds the board of server/backend/test/fixtures/board-wire/, does what a request asks and refuses a stale version.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bench } from "./component-bench.mjs";

export const wire = (name) => JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../server/backend/test/fixtures/board-wire", `${name}.json`), "utf8"));
export const FIXTURE = { board: wire("board"), entries: wire("entries"), versions: wire("versions"), trash: wire("trash") };
/** The version of that board: what a page has read, and the first one after it. */
export const NOW = FIXTURE.board.board.version, NEXT = NOW + 1;
export const VIEW = "components/chat/BoardView.tsx", ENTRY = "components/chat/BoardEntry.tsx", FORM = "components/chat/BoardForm.tsx", PARTS = "components/chat/BoardParts.tsx",
  READER = "components/chat/chatBoard.ts", TABS = "components/chat/chatTabs.ts", BAR = "components/chat/ChatTabBar.tsx", LIB = "lib/board.ts";
const PAGE = `
import { BoardView } from "@/components/chat/BoardView";
import { useChatBoard } from "@/components/chat/chatBoard";
import { FileTabContext } from "@/components/AssistantBlocks";
export { PromptProvider } from "@/components/Prompts";
export { CHAT_TAB_EVENT, takeWaitingBoard } from "@/lib/chat-tabs";
const TARGET = { apiBase: "/api/projects/p1", instance: "p1/copy-k1" };
export function Page({ chatId, chats, wish = null, visible = true, views = ["board"] }) {
  const board = useChatBoard(chatId, chats.find((c) => c.id === chatId), chats, { status: { views }, boardVisible: visible });
  return <FileTabContext.Provider value={{ chatKey: chatId, root: "/w", cwd: "/w", target: TARGET }}>{visible && <BoardView key={chatId ?? "draft"} chatId={chatId} chatKey={chatId ?? "draft"} board={board} wish={wish} />}</FileTabContext.Provider>;
}`;

export const copy = (v) => structuredClone(v);
const HUMAN = { kind: "human", chatId: null, title: "", archived: false, gone: false };
export const API = { kind: "chat", chatId: "chat-api", title: "Orders API", archived: false, gone: false };
/** The server: the board of the fixtures, changed by what is sent. `fail` = the next writing answers with it; `by`: who made a change that
 *  is refused as stale. */
function server(b, ids = /[\w-]+/.source) {
  const s = { board: copy(FIXTURE.board.board), entries: Object.fromEntries(Object.entries(FIXTURE.entries).map(([k, v]) => [k, copy(v.entry)])), trash: copy(FIXTURE.trash.entries), fail: null, woken: [], by: "Orders API" };
  const url = (rest) => new RegExp(`^/api/chats/(${ids})/board${rest}$`);
  const head = (e) => ({ ...e, replies: e.replies.filter((r) => !r.deleted).length });
  const wrote = (e) => {
    e.version = ++s.board.version;
    s.board.entries = s.board.entries.some((x) => x.id === e.id) ? s.board.entries.map((x) => (x.id === e.id ? head(e) : x)) : [head(e), ...s.board.entries];
    return { entry: copy(e), version: s.board.version, woken: s.woken };
  };
  const writing = (f) => (m, body) => { if (s.fail) { const r = s.fail; s.fail = null; return r; } return f(m, body); };
  const gone = { status: 404, json: { error: "b99 is not on the board of this chat.", code: "UNKNOWN_ENTRY" } };
  const stale = (e) => ({ status: 409, json: { error: `Changed in the meantime by ${s.by}. Read it again before you change it.`, code: "STALE", entry: copy(e) } });
  b.on("GET", url(""), () => copy(s.board));
  b.on("GET", url("/(b\\d+)"), (m) => (s.entries[m[2]] ? { entry: copy(s.entries[m[2]]) } : gone));
  b.on("GET", url("/(b\\d+)/versions"), (m) => copy(FIXTURE.versions[m[2]] ?? { versions: [], events: [] }));
  b.on("GET", url("/trash"), () => ({ entries: copy(s.trash) }));
  b.on("POST", url(""), writing((_, body) => {
    const e = { ...copy(FIXTURE.entries.b4.entry), id: "b12", after: [], waitsFor: [], tags: [], status: null, assignee: null, text: "", ...body, words: "human", author: HUMAN };
    s.entries.b12 = e;
    return wrote(e);
  }));
  b.on("PATCH", url("/(b\\d+)"), writing((m, { version, answered, ownWords, mentions, assignee, ...body }) => {
    const e = s.entries[m[2]];
    if (version < e.version) return stale(e);
    Object.assign(e, body, answered ? { forYou: false, asks: [] } : {}, ownWords ? { words: "human" } : {}, assignee === "human" ? { assignee: HUMAN } : assignee === "" ? { assignee: null } : {});
    return wrote(e);
  }));
  b.on("DELETE", url("/(b\\d+)\\?version=\\d+"), writing((m) => {
    s.trash = [{ ...head(s.entries[m[2]]), deletedAt: 1800002000000, deletedBy: HUMAN }, ...s.trash];
    s.board = { ...s.board, version: s.board.version + 1, trash: s.trash.length, entries: s.board.entries.filter((e) => e.id !== m[2]) };
    return { ok: true, version: s.board.version };
  }));
  b.on("POST", url("/(b\\d+)/restore"), writing((m) => { s.trash = s.trash.filter((e) => e.id !== m[2]); s.board.trash = s.trash.length; return wrote(s.entries[m[2]]); }));
  b.on("DELETE", url("/(b\\d+)\\?final=1"), writing((m) => { s.trash = s.trash.filter((e) => e.id !== m[2]); delete s.entries[m[2]]; s.board = { ...s.board, trash: s.trash.length }; return { ok: true }; }));
  b.on("DELETE", url("/trash"), writing(() => { s.trash = []; s.board = { ...s.board, trash: 0 }; return { ok: true }; }));
  b.on("POST", url("/(b\\d+)/versions/(\\d+)/restore"), writing((m) => wrote(s.entries[m[2]])));
  b.on("POST", url("/(b\\d+)/replies"), writing((m, body) => {
    const e = s.entries[m[2]];
    const left = body.version === undefined ? [] : e.asks.filter((a) => a.version > body.version);
    e.asks = left;
    e.forYou = left.length > 0;
    e.replies.push({ n: e.replies.length + 1, author: HUMAN, words: "human", text: body.text, state: null, refs: [], mentions: [], earlier: null, earlierReplies: [], version: s.board.version + 1, at: 1800002000000, changedAt: null, deleted: false });
    return wrote(e);
  }));
  const reply = (f) => writing((m, body) => { const e = s.entries[m[2]], r = e.replies.find((x) => x.n === Number(m[3])), version = body?.version ?? m[4];
    if (version && Number(version) < r.version) return stale(e);
    f(r, body);
    r.version = s.board.version + 1;
    return wrote(e);
  });
  b.on("PATCH", url("/(b\\d+)/replies/(\\d+)"), reply((r, body) => { r.text = body.text; }));
  b.on("DELETE", url("/(b\\d+)/replies/(\\d+)\\?version=(\\d+)"), reply((r) => { r.deleted = true; r.text = ""; }));
  b.on("POST", url("/(b\\d+)/replies/(\\d+)/restore"), reply((r) => { r.deleted = false; r.text = "Wrong entry."; }));
  return s;
}
export const chatRow = (id, more = {}) => ({ id, title: id, board: true, ...more });
export const CHATS = [chatRow("chat-root"), chatRow("chat-api"), chatRow("chat-web")];
/** The board of `chat-root` in the page; `check(s)`. */
export const page = (check, { props = {}, before = () => {}, ready = "[data-board-list]" } = {}) => async (replace) => {
  const b = await bench({ entry: PAGE, replace });
  try {
    const srv = server(b);
    before(srv, b);
    const s = {
      b, srv, $: (q) => b.doc.querySelector(q), all: (q) => [...b.doc.querySelectorAll(q)],
      show: (more = {}) => b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Page, { chatId: "chat-root", chats: CHATS, ...props, ...more }))),
      see: (q, what = q) => b.until(() => b.doc.querySelector(q), what),
      says: (q, re) => b.until(() => { const el = b.doc.querySelector(q); return el && re.test(el.textContent) && el; }, `${q} says ${re}`),
      tap: async (q) => { const el = await b.until(() => { const x = b.doc.querySelector(q); return x && !x.disabled && x; }, q); b.click(el); return el; },
      open: async (id) => { await s.tap(`[data-board-row="${id}"]`); return s.see(`[data-board-entry="${id}"]`); },
      back: async () => { b.click(await b.until(() => b.doc.querySelector("[data-board-back] button"), "the way back")); },
      menu: async (trigger, entry) => { await s.tap(trigger); await s.tap(entry); },
      writes: () => b.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path.replace(/^\/api\/chats\/[\w-]+\/board/, ""), c.body]),
      reads: () => b.calls.filter((c) => c.method === "GET" && /\/board$/.test(c.path)).length,
      rows: () => [...b.doc.querySelectorAll("[data-board-row]")].map((x) => x.dataset.boardRow),
      /** Nothing of the kind, also not after every timer the page had set. */
      never: (condition, what) => assert.rejects(b.until(condition, what), /^Error: never happened/, what),
      /** Into a text as a person types: the cursor behind it. */
      write: (el, text) => { el.focus(); b.type(el, text); },
    };
    s.show();
    if (ready) await s.see(ready);
    await check(s, b, srv);
  } finally { await b.close(); }
};
/** What goes to the computer of the person from now on: the names, and the text of the last one. */
export const downloads = (b) => {
  const names = [];
  let last = null;
  URL.createObjectURL = (blob) => { last = blob; return "blob:board"; };
  b.w.HTMLAnchorElement.prototype.click = function () { if (this.href === "blob:board") names.push(this.download); };
  return { names, text: () => last.text() };
};
/** A node never in an assertion itself: printing one walks the whole page. */
export const none = (node, what) => assert.ok(!node, `there is one: ${what}`);
/** The chat `who` asks the person at `id` while the page stands there. */
export const chatAsks = (srv, b, id, who, text) => {
  const e = srv.entries[id], version = srv.board.version + 1;
  e.replies.push({ ...copy(FIXTURE.entries.b5.entry.replies[0]), n: e.replies.length + 1, author: who, text, version });
  Object.assign(e, { version, forYou: true, asks: [...e.asks, { who, version }], answerGoesTo: [...e.answerGoesTo, who] });
  srv.board = { ...srv.board, version };
  moved(b, version);
};
/** A chat changes reply `n` of `id` while the page stands there. */
export const chatRewords = (srv, id, n, text, version = NEXT) => { Object.assign(srv.entries[id].replies.find((r) => r.n === n), { text, version, words: "agent" }); srv.board.version = version; };
export const moved = (b, version, rootId = "chat-root", chatIds = ["chat-root", "chat-api"]) => b.stream("/api/events").emit({ type: "board", rootId, version, chatIds });
export const answerField = (s) => s.see("[data-board-answer] textarea");
