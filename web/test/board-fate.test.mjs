// What a question says about the board before a chat is deleted, archived or moved out of its tree: the sentences (lib/board-fate.ts), and the
// real questions in the whole ChatPane (fixtures/chat-bench.mjs; chat/BoardFate.tsx), with the board saved as a file first. What the server
// then does with the board: server/backend/test/board-change.test.js. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   sentences  another chat's or a finished task counted · the tasks below forgotten · "not read" said as none · the board of a child said to go
//   deleting   nothing said · asked for where there is no board · "Delete" while the file is being written · the file of the wrong project
//   archiving  nothing said · a question where nothing changes
//   a folder   its boards not named, before deleting or archiving · its count failed and nothing said · no way to keep them · "Delete" on while
//              one of two files is being written · two boards of one name written over each other
//   moving     goes without a question · a question for the topmost chat, or where it goes nowhere
//
// Run:  node --test web/test/board-fate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { bundle, held } from "./fixtures/component-bench.mjs";
import { PANE, cases, down, run } from "./fixtures/chat-bench.mjs";
import { downloads, none, wire } from "./fixtures/board-bench.mjs";

const FATE = "lib/board-fate.ts", ASK = "components/chat/BoardFate.tsx", LIST = "components/chat/ChatListPane.tsx", ENTRY = "components/ArchiveEntry.tsx", SHEET = "components/Prompts.tsx", SAVE = "components/chat/BoardSave.tsx", ARCHIVE = "components/ArchiveView.tsx";
const BOARD = wire("board").board;

// ── The sentences ──
const pure = (check) => async (replace) => {
  const { outfile, dir } = await bundle(`export * from "@/lib/board-fate";`, { replace });
  const M = createRequire(import.meta.url)(outfile);
  fs.rmSync(dir, { recursive: true, force: true });
  check(M);
};
const t = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (_, k) => String(p[k])) : s);
const who = (id) => ({ kind: "chat", chatId: id, title: id, archived: false, gone: false });
const task = (assignee, status = "open") => ({ status, assignee: assignee && (assignee === "human" ? { kind: "human", chatId: null, title: "", archived: false, gone: false } : who(assignee)) });
const board = (...entries) => ({ rootId: "R", entries });
const member = (id, parentChatId = null) => ({ id, title: `Chat ${id}`, parentChatId, state: "idle", report: null, role: "", archived: false });
const TREE = [member("R"), member("K", "R"), member("G", "K"), member("H", "G"), member("L", "R")];
const K = { id: "K", parentChatId: "R" }, R = { id: "R", parentChatId: null };

cases(test, assert, {
  "the tasks of a chat and of those below it, without the finished ones and those of others": [pure((M) => {
    const f = M.boardFate(K, board(task("K"), task("K", "blocked"), task("K", "done"), task("G", "in_progress"), task("H"), task("L"), task("R"), task("human"), task(null), { status: null, assignee: null }), TREE);
    assert.deepEqual(f, { root: false, entries: 10, own: 2, below: 2, children: true });
    assert.deepEqual(M.boardFate({ id: "L", parentChatId: "R" }, board(task("K")), TREE), { root: false, entries: 1, own: 0, below: 0, children: false });
  }), { [FATE]: [[`e.status !== null && e.status !== "done" && `, ""]] }],
  "what was not read is not said as none": [pure((M) => {
    assert.deepEqual(M.boardFate(K, undefined, TREE), { root: false, entries: null, own: null, below: null, children: true });
    assert.deepEqual(M.boardFate(R, undefined, undefined), { root: true, entries: null, own: null, below: null, children: null });
    assert.match(M.deleteSentence(M.boardFate(K, undefined, undefined), t), /Its unfinished tasks on the board become free\. If its child chats are deleted too, so do theirs\./);
    assert.match(M.archiveSentence(M.boardFate(K, board(task("K")), undefined), t), /^Its unfinished tasks on the board stay with it/);
    assert.equal(M.deleteSentence(M.boardFate(R, undefined, undefined), t), "Its board is deleted with it. That also happens if you keep the child chats.");
  }), { [FATE]: [["(a === null || b === null ? null : a + b)", "(a ?? 0) + (b ?? 0)"]] }],
  "no board, or an empty one, is nothing to speak of": [pure((M) => {
    assert.equal(M.boardFate(R, null, TREE), null);
    assert.equal(M.boardFate(R, board(), TREE), null);
  }), { [FATE]: [["board === null || board?.entries.length === 0", "board === null"]] }],
  "deleting": [pure((M) => {
    const say = (chat, b, tree = TREE) => M.deleteSentence(M.boardFate(chat, b, tree), t);
    assert.equal(say(R, board(task("K"), task("K"))), "Its board with 2 entries is deleted with it. That also happens if you keep the child chats.");
    assert.equal(say(R, board(task("R")), [member("R")]), "Its board with 1 entry is deleted with it.");
    assert.equal(say(K, board(task("K"), task("G"), task("H"))), "The board stays, with what this chat wrote on it. 1 unfinished task on the board becomes free. If its child chats are deleted too, 2 tasks of theirs become free as well.");
    assert.equal(say({ id: "L", parentChatId: "R" }, board(task("K"))), "The board stays, with what this chat wrote on it.");
  }), { [FATE]: [["root: board ? board.rootId === chat.id", "root: board ? true"]] }],
  "archiving": [pure((M) => {
    const say = (chat, b) => M.archiveSentence(M.boardFate(chat, b, TREE), t);
    assert.equal(say(R, board(task(null))), "Its board can then only be read.");
    assert.equal(say(K, board(task("K"), task("G"))), "2 unfinished tasks on the board stay with it; other chats can take them over.");
    assert.equal(say(K, board(task("G"))), "1 unfinished task on the board stays with it; another chat can take it over.");
    assert.equal(say(K, board(task("L"), task("K", "done"))), "");
  }), { [FATE]: [["const n = sum(f.own, f.below);", "const n = f.own;"]] }],
  "moving out": [pure((M) => {
    assert.equal(M.moveSentence(M.boardFate(K, board(task("K"), task("G")), TREE), t), "It then leaves the tree it was started in, and with it the board. Its child chats go with it. 2 unfinished tasks on the board become free.");
    assert.equal(M.moveSentence(M.boardFate({ id: "L", parentChatId: "R" }, board(task("K")), TREE), t), "It then leaves the tree it was started in, and with it the board.");
  }), { [FATE]: [[`f.children ? t("Its child chats go with it.") : ""`, `""`]] }],
});

// ── The questions ──
const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude",
  contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, board: true, ...more });
const inTree = (v) => JSON.parse(JSON.stringify(v).replace(/chat-root/g, "A").replace(/chat-api/g, "B"));
/** Chat A with the board of the fixtures and its child B (who has b3 in work); C has no board. */
const asked = (check) => run(async (_s, b) => {
  const list = [chat("A", { projectId: "p1", instance: "copy-k1" }), chat("B", { projectId: "p1", parentChatId: "A" }), chat("C", { board: false })];
  b.on("GET", /^\/api\/chats\?/, () => list);
  b.on("GET", /^\/api\/chat-folders/, () => [{ id: "f1", name: "Later", workspaceId: "w1", projectId: "p1" }, { id: "f0", name: "Loose", workspaceId: "w1", projectId: null }]);
  b.on("GET", /^\/api\/chats\/\w+\/tree$/, () => ({ members: [member("A"), member("B", "A")] }));
  b.on("GET", /^\/api\/chats\/\w+\/board$/, () => inTree(BOARD));
  b.on("GET", /^\/api\/chats\/\w+\/archive$/, () => ({ archived: false, archivedAt: null, open: [], terminals: 0 }));
  b.on("PUT", /^\/api\/chats\/\w+\/archive$/, () => ({ ok: true }));
  b.on("PATCH", /^\/api\/chats\/\w+$/, () => ({ ok: true }));
  b.on("DELETE", /^\/api\/chats\/\w+/, () => ({ ok: true, deleted: [] }));
  await b.until(() => b.stream("/api/events"), "the event stream");
  b.stream("/api/events").emit({ type: "chat_meta", chatId: "A" });
  await b.until(() => b.doc.querySelector('[data-tooltip-row="C"]'), "the list of the server");
  const ask = () => b.doc.querySelector('[role="alertdialog"]');
  await check({
    ask, boards: () => b.calls.filter((c) => /\/board$/.test(c.path)).length,
    sent: () => b.calls.filter((c) => c.method !== "GET" && /^\/api\/chats\/\w+(\/archive)?(\?|$)/.test(c.path)).map((c) => `${c.method} ${c.path.slice("/api/chats/".length)}`),
    /** The entry of the menu of a row; the last one of that name (a project or a folder stands in a submenu). */
    menu: async (id, name) => {
      b.doc.querySelector(`[data-tooltip-row="${id}"]`).dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      b.click(await b.until(() => [...b.doc.querySelectorAll(".cb-pop button")].findLast((x) => x.textContent.trim().startsWith(name)), `${name} in the menu of ${id}`));
      await b.settle();
    },
    text: () => ask()?.querySelector("p").textContent ?? "",
    answer: async (label) => { const at = [...ask().querySelectorAll("button")].find((x) => x.textContent.trim() === label); assert.ok(at, `the button ${label}`); b.click(at); await b.settle(); },
  }, b);
});
const FILES = "/api/projects/p1/files";
cases(test, assert, {
  "deleting the topmost chat says that the board goes": [asked(async (s) => {
    await s.menu("A", "Delete");
    assert.match(s.text(), /^Delete chat\?[^]*\n\nIts board with 10 entries is deleted with it\. That also happens if you keep the child chats\.$/);
    assert.ok(s.ask().querySelector("[data-board-save-first] button"), "the way to keep it");
    await s.answer("Cancel");
    assert.deepEqual(s.sent(), []);
    await s.menu("A", "Delete");
    await s.answer("Delete");
    assert.deepEqual(s.sent(), ["DELETE A?children=detach"]);
  }), { [PANE]: [[`[text, board.text].filter(Boolean).join("\\n\\n")`, "text"]] }],
  "deleting a child says that the board stays, and what becomes of its tasks": [asked(async (s) => {
    await s.menu("B", "Delete");
    assert.match(s.text(), /The board stays, with what this chat wrote on it\. 1 unfinished task on the board becomes free\.$/);
    none(s.ask().querySelector("[data-board-save-first]"), "a file of a board that stays");
  }), { [ASK]: [["...(f.root ? { extra:", "...(true ? { extra:"]] }],
  "a chat without a board is asked about as ever, without a request": [asked(async (s) => {
    await s.menu("C", "Delete");
    assert.equal(s.text(), "Delete chat? History, attachments, and artifacts will be permanently removed.");
    await s.answer("Cancel");
    await s.menu("C", "Archive");
    assert.deepEqual(s.sent(), ["PUT C/archive"]);
    assert.equal(s.boards(), 0);
  }), { [ASK]: [["if (!chat.board) return null;", ""]] }],
  "a board that cannot be read is no reason to say nothing": [asked(async (s, b) => {
    b.on("GET", /^\/api\/chats\/\w+\/(board|tree)$/, () => down);
    await s.menu("A", "Delete");
    assert.match(s.text(), /Its board is deleted with it\./);
  }), { [ASK]: [["loadBoard(chat.id).catch(unread)", "loadBoard(chat.id).catch(() => null)"]] }],
  "the board is saved first, where the chat works, and nothing is deleted meanwhile": [asked(async (s, b) => {
    const wait = held();
    b.on("GET", /^\/api\/chats\/A\/board\/export$/, () => ({ name: "board-a.md", markdown: "# Board\n" }));
    b.on("GET", /^\/api\/projects\/p1\/files\/read\?/, () => ({ content: "Mine.\n", sha: "a".repeat(64) }));
    b.on("PUT", /^\/api\/projects\/p1\/files\/write/, async () => { await wait.promise; return { ok: true }; });
    await s.menu("A", "Delete");
    const first = s.ask();
    await s.answer("Save the board as a file first");
    const sheets = [...b.doc.querySelectorAll('[role="alertdialog"]')];
    assert.equal(sheets.length, 2, "the question about the file, over the one about the chat");
    b.click([...sheets.find((x) => x !== first).querySelectorAll("button")].find((x) => x.textContent === "Replace"));
    await b.until(() => b.calls.some((c) => c.method === "PUT"), "being written");
    const yes = () => [...first.querySelectorAll("button")].find((x) => x.textContent === "Delete");
    assert.equal(yes().disabled, true, "deleting before the file is there");
    wait.give();
    await b.until(() => /Saved as board-a\.md in p1, copy k1/.test(first.textContent), "saved");
    assert.equal(yes().disabled, false);
    assert.equal(b.calls.find((c) => c.method === "PUT").path, `${FILES}/write?instance=p1%2Fcopy-k1`);
  }), { [SHEET]: [["disabled={held}", "disabled={false}"]] }],
  "a file that cannot be written there can go to the person's computer": [asked(async (s, b) => {
    b.on("GET", /^\/api\/chats\/A\/board\/export$/, () => ({ name: "board-a.md", markdown: "# Board\n" }));
    b.on("GET", /^\/api\/projects\/p1\/files\/read\?/, () => ({ status: 409, json: { error: "The copy stands still." } }));
    await s.menu("A", "Delete");
    await s.answer("Save the board as a file first");
    assert.match(s.ask().querySelector('[role="alert"]')?.textContent ?? "", /stands still/);
    const got = downloads(b);
    await s.answer("Download instead");
    assert.match(s.ask().textContent, /Downloaded as board-a\.md/);
    assert.deepEqual([got.names, await got.text()], [["board-a.md"], "# Board\n"]);
  }), { [SAVE]: [["{state.error && <button", "{false && <button"]] }],
  "a file that cannot be written is said in the question": [asked(async (s, b) => {
    b.on("GET", /^\/api\/chats\/A\/board\/export$/, () => down);
    await s.menu("A", "Delete");
    await s.answer("Save the board as a file first");
    assert.match(s.ask().querySelector('[role="alert"]')?.textContent ?? "", /container is starting/);
    assert.ok(s.ask().querySelector("[data-board-save-first] button"), "to try again");
  }), { [SAVE]: [["{state.error && <span", "{false && <span"]] }],
  "archiving the topmost chat says that the board can only be read": [asked(async (s) => {
    await s.menu("A", "Archive");
    assert.equal(s.text(), "Archive? Its board can then only be read.");
    assert.deepEqual(s.sent(), []);
    await s.answer("Archive");
    assert.deepEqual(s.sent(), ["PUT A/archive"]);
  }), { [ENTRY]: [["() => boardFate(target) :", `async () => "" :`]] }],
  "archiving a child says who can take its tasks": [asked(async (s, b) => {
    await s.menu("B", "Archive");
    assert.equal(s.text(), "Archive? 1 unfinished task on the board stays with it; another chat can take it over.");
    await s.answer("Cancel");
    b.on("GET", /^\/api\/chats\/\w+\/board$/, () => ({ ...inTree(BOARD), entries: inTree(BOARD).entries.filter((e) => e.id !== "b3") }));
    await s.menu("B", "Archive");
    assert.deepEqual([s.text(), s.sent().join()], ["", "PUT B/archive"], "nothing changes, nothing is asked");
  }), { [FATE]: [[": n === 0 ? \"\" : n === 1 ? t(\"1 unfinished task on the board stays", ": n === 1 ? t(\"1 unfinished task on the board stays"]] }],
  "a child that leaves its tree is asked about before": [asked(async (s) => {
    await s.menu("B", "Later");
    assert.equal(s.text(), "Move “Chat B”? It then leaves the tree it was started in, and with it the board. 1 unfinished task on the board becomes free.");
    await s.answer("Cancel");
    assert.deepEqual(s.sent(), []);
    await s.menu("B", "Later");
    await s.answer("Move");
    assert.deepEqual(s.sent(), ["PATCH B"]);
  }), { [LIST]: [["if (!(await mayMove(chat, { folderId }))) return;", ""]] }],
  "into another project too": [asked(async (s) => {
    await s.menu("B", "No project");
    assert.match(s.text(), /^Move “Chat B”\?/);
    await s.answer("Cancel");
    assert.deepEqual(s.sent(), []);
  }), { [PANE]: [["if (!(await fate.mayMove(chat, { projectId }))) return;", ""]] }],
  "the topmost chat takes its board along, and one that stays is not asked about": [asked(async (s) => {
    await s.menu("A", "Later");
    assert.deepEqual([s.text(), s.sent().join()], ["", "PATCH A"]);
    await s.menu("B", "No folder");
    assert.deepEqual([s.text(), s.sent().join()], ["", "PATCH A,PATCH B"]);
  }), { [ASK]: [["if (stays || !chat.parentChatId) return true;", ""]] }],
});

// ── A folder ──
const gone = (chatId, title = "Shop", more = {}) => ({ chatId, title, projectId: "p1", instance: null, ...more });
/** The folder f1 with what the server counts on it; `archived`: the archive stands open, else the list. */
const folder = (boards, check, archived = true) => asked(async (s, b) => {
  const f = { id: "f1", name: "Later", workspaceId: "w1", projectId: null, archivedAt: archived ? 1 : null }, disk = new Map();
  b.on("GET", /^\/api\/chat-folders\?/, () => [f]);
  b.on("GET", /^\/api\/chat-folders\/f1\/archive$/, () => (boards ? { archived, archivedAt: f.archivedAt, chats: 2, contextFiles: 0, open: [], terminals: 0, ...boards } : down));
  b.on("PUT", /^\/api\/chat-folders\/f1\/archive$/, () => ({ ok: true, chatIds: [], terminalsEnded: 0 }));
  b.on("DELETE", /^\/api\/chat-folders\/f1/, () => ({ ok: true }));
  b.on("GET", /^\/api\/chats\/(\w+)\/board\/export$/, (m) => ({ name: "board-shop.md", markdown: `# ${m[1]}\n` }));
  b.on("GET", /^\/api\/projects\/p1\/files\/read\?path=([\w.-]+)/, (m) => (disk.has(m[1]) ? { content: disk.get(m[1]), sha: "a".repeat(64) } : { status: 400, json: { error: "ENOENT: no such file or directory" } }));
  b.on("PUT", /^\/api\/projects\/p1\/files\/write/, async (_, body) => { await s.writing?.(body); disk.set(body.path, body.content); return { ok: true }; });
  s.disk = disk;
  s.folders = () => b.calls.filter((c) => c.method !== "GET" && c.path.startsWith("/api/chat-folders/")).map((c) => `${c.method} ${c.path.slice("/api/chat-folders/".length)}`);
  s.choose = async () => {
    if (archived) {
      if (!b.doc.querySelector("[data-archive-view]")) b.click(b.doc.querySelector('[data-archive-open="normal"]'));
      b.click(await b.until(() => b.doc.querySelector('[data-archive-pop="f1"]'), "the folder in the archive"));
      b.click(await b.until(() => b.doc.querySelector('[data-archive-delete="f1"]'), "Delete permanently"));
    } else {
      b.stream("/api/events").emit({ type: "chat_meta", chatId: "A" });
      const at = await b.until(() => [...b.doc.querySelectorAll('[title^="Folder"]')].find((x) => /Later/.test(x.textContent)), "the folder in the list");
      at.dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      b.click(await b.until(() => b.doc.querySelector('[data-folder-archive="f1"]'), "Archive"));
    }
    await b.settle();
  };
  s.save = (id) => b.click(b.doc.querySelector(`[data-board-save-first="${id}"] button`));
  s.said = (id) => b.doc.querySelector(`[data-board-save-first="${id}"] [role="status"]`)?.textContent ?? "";
  await check(s, b);
});
cases(test, assert, {
  "deleting a folder for good says that its boards go, and one of them can be saved": [folder({ boards: [gone("A")] }, async (s, b) => {
    await s.choose();
    assert.equal(s.text(), 'Delete folder "Later" permanently? 2 chats will be lost.\n\n1 board is deleted with the folder.');
    s.save("A");
    await b.until(() => s.said("A"), "saved");
    assert.deepEqual([s.said("A"), [...s.disk]], ["Saved as board-shop.md in p1", [["board-shop.md", "# A\n"]]]);
    assert.deepEqual(s.folders(), []);
    await s.answer("Delete permanently");
    assert.deepEqual(s.folders(), ["DELETE f1?permanently=1"]);
  }), { [ARCHIVE]: [["[text, folderDeleteSentence(boards, t)]", "[text]"]] }],
  "the way to keep them stands there too": [folder({ boards: [gone("A"), gone("D", "")] }, async (s) => {
    await s.choose();
    assert.match(s.text(), /\n\n2 boards are deleted with the folder\.$/);
    assert.deepEqual([...s.ask().querySelectorAll("[data-board-save-first]")].map((x) => x.textContent), ["ShopSave the board", "UntitledSave the board"]);
  }), { [ARCHIVE]: [["extra: boards.length ?", "extra: false ?"]] }],
  "two boards of one name become two files": [folder({ boards: [gone("A"), gone("D")] }, async (s, b) => {
    await s.choose();
    for (const id of ["A", "D"]) { s.save(id); await b.until(() => s.said(id), `${id} saved`); }
    assert.deepEqual([...s.disk], [["board-shop.md", "# A\n"], ["board-shop-2.md", "# D\n"]]);
  }), { [SAVE]: [["(id === chatId ? [] : [n])", "([])"]] }],
  "nothing is deleted while one of them is being written": [folder({ boards: [gone("A"), gone("D")] }, async (s, b) => {
    const slow = held();
    s.writing = (body) => (body.content === "# D\n" ? slow.promise : null);
    await s.choose();
    s.save("D");
    await b.until(() => b.calls.some((c) => c.method === "PUT"), "D on its way");
    s.save("A");
    await b.until(() => s.said("A"), "A saved");
    const yes = () => [...s.ask().querySelectorAll("button")].find((x) => x.textContent === "Delete permanently");
    assert.equal(yes().disabled, true, "deleting before the other file is there");
    slow.give();
    await b.until(() => s.said("D"), "D saved");
    assert.equal(yes().disabled, false);
  }), { [SAVE]: [["hold(busy.current > 0)", "hold(on)"]] }],
  "a folder without a board is asked about as ever": [folder({ boards: [] }, async (s) => {
    await s.choose();
    assert.equal(s.text(), 'Delete folder "Later" permanently? 2 chats will be lost.');
    none(s.ask().querySelector("[data-board-save-first]"), "a file of no board");
  }), { [FATE]: [["boards.length === 0 ? \"\" : boards.length === 1 ? t(\"1 board is", "boards.length === 1 ? t(\"1 board is"]] }],
  "archiving a folder says that its boards can only be read": [folder({ boards: [gone("A"), gone("D")] }, async (s) => {
    await s.choose();
    assert.equal(s.text(), "Archive? 2 boards in it can then only be read.");
    assert.deepEqual(s.folders(), []);
    await s.answer("Archive");
    assert.deepEqual(s.folders(), ["PUT f1/archive"]);
  }, false), { [ENTRY]: [["return folderArchiveSentence(v && (v.boards ?? []), t);", `return "";`]] }],
  "a folder without one, or on a server that knows none, is archived as ever": [folder({}, async (s) => {
    await s.choose();
    assert.deepEqual([s.text(), s.folders()], ["", ["PUT f1/archive"]]);
  }, false), { [ENTRY]: [["(v.boards ?? [])", "(v.boards ?? null)"]] }],
  "a count that failed is not none": [folder(null, async (s) => {
    await s.choose();
    assert.match(s.text(), /Boards in it, if any, can then only be read\.$/);
  }, false), { [ENTRY]: [["v && (v.boards ?? [])", "v?.boards ?? []"]] }],
});
