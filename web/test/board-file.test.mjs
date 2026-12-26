// The board as a file: "Save as Markdown" in the menu of its list (chat/BoardSave.tsx), in the board's own page (fixtures/board-bench.mjs)
// against a small server with one file. The same before a chat is deleted with its board: board-fate.test.mjs. What stands in the file is
// the server's affair (server/backend/test/board-routes.test.js).
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   over a file that is there without a question · without its state (`base`) · written after a "no" · into another instance · a failure in
//   silence, or without the way to the computer of the person · the copy not named · asked although nothing differs · offered for an empty board
//
// Run:  node --test web/test/board-file.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { FIXTURE, VIEW, copy, downloads, none, page } from "./fixtures/board-bench.mjs";

const SAVE = "components/chat/BoardSave.tsx";
const MARKDOWN = "# Board: Shop relaunch\n", NAME = "board-shop-relaunch.md", AT = "/api/projects/p1/files", COPY = "instance=p1%2Fcopy-k1";
/** `disk`: the file as it is there, `null` = not there. */
const file = (disk, check, before = () => {}) => page(async (s, b, srv) => {
  let kept = disk, refused = "";
  b.on("GET", /^\/api\/chats\/chat-root\/board\/export$/, () => ({ name: NAME, markdown: MARKDOWN }));
  b.on("GET", /^\/api\/projects\/p1\/files\/read\?/, () => (kept ? copy(kept) : { status: 400, json: { error: "ENOENT: no such file or directory" } }));
  b.on("PUT", /^\/api\/projects\/p1\/files\/write/, (_, body) => { if (refused) return { status: 413, json: { error: refused } }; if (body.base && body.base !== (kept?.sha ?? "none")) return { status: 409, json: { error: "Changed.", code: "CHANGED" } }; kept = { content: body.content, sha: "1".repeat(64) }; return { ok: true }; });
  const refuse = (why) => { refused = why; };
  before(refuse);
  await s.menu("[data-board-list-more]", "[data-board-save-file]");
  await check(s, b, { srv, refuse, set: (v) => { kept = v; }, content: () => kept?.content, sent: () => b.calls.filter((c) => c.path.startsWith(AT) && c.method !== "GET").map((c) => [c.method, c.path.slice(AT.length), c.body]) });
});
const THERE = { content: "Mine.\n", sha: "a".repeat(64) };
cases(test, assert, {
  "the board becomes a file where the chat works, and it opens from there": [file(null, async (s, b, f) => {
    await s.says("[data-board-note]", /^Saved as board-shop-relaunch\.md in p1, copy k1/); // the project by its id: nothing here has read its name
    assert.deepEqual(f.sent(), [["PUT", `/write?${COPY}`, { path: NAME, content: MARKDOWN, base: "none" }]]);
    const opened = [];
    b.w.addEventListener(b.M.CHAT_TAB_EVENT, (e) => opened.push([e.detail.chatId, e.detail.path, e.detail.target.instance]));
    b.click(s.$("[data-board-saved-open]"));
    assert.deepEqual(opened, [["chat-root", NAME, "p1/copy-k1"]]);
  }), { [SAVE]: [["instancePath(`${target.apiBase}/files/${route}`, target.instance)", "instancePath(`${target.apiBase}/files/${route}`, null)"]] }],
  "a file that is there is replaced only after a yes, and only as it was read": [file(THERE, async (s, b, f) => {
    await s.says('[role="alertdialog"]', /“board-shop-relaunch\.md” is already there/);
    assert.equal(f.sent().length, 0);
    b.click(b.button("Replace"));
    await s.says("[data-board-note]", /Saved as/);
    assert.deepEqual(f.sent(), [["PUT", `/write?${COPY}`, { path: NAME, content: MARKDOWN, base: THERE.sha }]]);
  }), { [SAVE]: [["...(base ? { base } : {})", ""]] }],
  "after a no it stays": [file(THERE, async (s, b, f) => {
    await s.says('[role="alertdialog"]', /already there/);
    b.click(b.button("Cancel"));
    await b.until(() => !s.$('[role="alertdialog"]'), "the question gone");
    await b.settle();
    assert.deepEqual([f.content(), f.sent().length], [THERE.content, 0]);
    none(s.$("[data-board-note]"), "a note");
  }), { [SAVE]: [["if (there && !(await replace(path))) return null;", "if (there) await replace(path);"]] }],
  "one that changed since the question stays, and that is said": [file(THERE, async (s, b, f) => {
    await s.says('[role="alertdialog"]', /already there/);
    f.set({ content: "Newer.\n", sha: "b".repeat(64) });
    b.click(b.button("Replace"));
    await s.says("[data-board-note]", /Changed\./);
    assert.equal(f.content(), "Newer.\n");
  }), { [VIEW]: [["path = await save(chatId as string, target); }, (text) => setNote({ text, unsaved: true }))", "path = await save(chatId as string, target); }, () => {})"]] }],
  "what cannot be written there goes to the person's computer": [file(null, async (s, b, f) => {
    await s.says("[data-board-note]", /Body too large/);
    const got = downloads(b);
    await s.tap("[data-board-download]");
    await s.says("[data-board-note]", /^Downloaded as board-shop-relaunch\.md$/);
    assert.deepEqual([got.names, await got.text()], [[NAME], MARKDOWN]);
    assert.equal(f.content(), undefined, "nothing in the project");
  }, (refuse) => refuse("Body too large (more than 5 MB)")), { [VIEW]: [["{note.unsaved && ", "{false && "]] }],
  "the copy is named, for its project does not show the file": [file(null, async (s) => {
    await s.says("[data-board-note]", /, copy k1/);
  }), { [SAVE]: [["return copy ? ", "return false ? "]] }],
  "the same file again asks nothing": [file({ content: MARKDOWN, sha: THERE.sha }, async (s, b, f) => {
    await s.says("[data-board-note]", /Saved as/);
    assert.equal(f.sent().length, 0);
  }), { [SAVE]: [["if (there?.content === content) return path;", ""]] }],
  "an empty board has nothing to save": [page(async (s) => {
    await s.see("[data-board-empty]");
    none(s.$("[data-board-list-more]"), "a menu");
  }, { ready: null, before: (srv) => { srv.board = { ...copy(FIXTURE.board.none), trash: 0 }; } }), { [VIEW]: [["(tab && value.entries.length > 0)) && (", "tab) && ("]] }],
});
