// The board on iOS OUTSIDE its sheet, without the views: Models/BoardFate.swift, `BoardSummary`, Chat/BoardSave.swift, `BoardJump` and the reloading of the chat list, COMPILED out of
// the app's sources (lib/swift-run.mjs). What a message of the board says in the history: agents-message-binding.test.mjs. In the app: `BoardAroundUITests`.
//   (1) what happens to a board when a chat is deleted, archived or moved out: numbers and sentences are those of the web (lib/board-fate.ts), for every place in a tree, also for what was not read
//   (2) the line in the tasks sheet counts like the web (lib/board.ts `boardSummary`)
//   (3) saving against the UI tests' fixture server, whose writing is the server's rule: ONE write; never over a file without a question, and never over one that changed or came into being since;
//       into the copy the chat works in; refused, the reason stands there and the board is a file of the device; two boards of one name get two files
//   (4) which notification leads to an entry, and which banner comes over the open chat
//   (5) the first word on a board reads the chat list again, once per tree and only if a chat of it is listed without the sign; a load that failed does not count
//   (7) what a text and a reference on the board name, and which chat stands on top of a tree, is what the web says (lib/board.ts `namedIn`, lib/chat-tree.ts `chatTop`); whom an answer cannot
//       reach, and where a board that can only be read goes on; by source: who moved to another tree reads its board, a page of the board opens what its texts name
//   (6) by source: the three ways to delete, the two to archive and the three to move ask; bell, push and banner use (4)
// Sabotages, each on a copy in the test behind its part: (1) done tasks counted, the root taken from the row alone, a number that is not known as 0, nothing said when not read;
// (2) "for you" on a board that can only be read, blocked tasks left out; (3) a new file and an old one written without `base`, no question, a refusal passed over, the copy forgotten,
// one name twice, no file of the device; (4) any key, no banner over the open chat; (5) the sign not looked at, asked every time, a failed load counted; (6) one per wire;
// (7) an entry that is not there linked, an address taken apart, a raw id shown, the top only one step up, a mention of the archive that would be sent, a locked board without a way, one per wire.
// macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/board-ios-around.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetBoard, routesBoard } from "../../mobile/test-fixtures/chat-gateway/routes-board.mjs";
import { routesFixture } from "../../mobile/test-fixtures/chat-gateway/routes-fixture.mjs";
import { chatId as ROOT, fileByPath, fixtureFiles, json, NEXT, projectId, resetFiles, workspaceId } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { bundle } from "./fixtures/component-bench.mjs";
import { compileSwift, cut, read, replaced, runSwift } from "./lib/swift-run.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const wire = (name) => JSON.parse(fs.readFileSync(path.join(repo, "server/backend/test/fixtures/board-wire", `${name}.json`), "utf8"));
const loadWeb = async (entry) => {
  const { outfile, dir } = await bundle(entry);
  try { return createRequire(import.meta.url)(outfile); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const MODELS = Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "ChatTreeModels.swift", "BoardModels.swift", "BoardFate.swift"].map((f) => [f, read("Models", f)]));
const SOURCES = {
  ...MODELS,
  "ChatTree.swift": read("Chat", "ChatTree.swift"),
  "BoardLinks.swift": read("Chat", "BoardLinks.swift"),
  "BoardSave.swift": read("Chat", "BoardSave.swift"),
  "Jump.swift": `import Foundation\n${cut(read("Chat", "AgentJump.swift"), "struct AgentJump", "extension ChatViewModel")}`,
  "List.swift": `import Foundation\n@MainActor final class ListModel {\n    var chats: [Chat] = [], loads = 0, asked = 0, works = true, fresh: [Chat] = []\n    func load() async { asked += 1; if works { chats = fresh; loads += 1 } }\n    ${cut(read("Chat", "WorkspaceViews.swift"), "func boardHeard(", "\n    func applyTitle(")}\n}\n`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
struct Chat { let id: String; var parentChatId: String? = nil; var board = false }
extension ChatTreeMember: ChatTreeNode {}
`,
};
const START = `setvbuf(stdout, nil, _IOLBF, 0)
let t: BoardWords.T = { L($0, $1) }
func orNull(_ v: Any?) -> Any { v ?? NSNull() }
func say(_ out: Any) { print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.fragmentsAllowed]), encoding: .utf8)!) }
func literal<D: Decodable>(_ s: String, _: D.Type = D.self) -> D { try! JSONDecoder().decode(D.self, from: Data(s.utf8)) }
`;
const lit = (v) => `${JSON.stringify(JSON.stringify(v)).replace(/\\u([0-9a-f]{4})/gi, "\\u{$1}")}`;
/** Every sabotage changes the answer; an anchor that is not there, or a program that does not compile, is no proof. */
async function caught(expected, run, edits) {
  for (const [file, old, fresh] of edits) {
    const sources = { ...SOURCES, [file]: replaced(SOURCES[file], [old, fresh]) };
    let got;
    try { got = await run(sources); } catch (e) { if (/does not compile/.test(e.message)) throw e; got = "did not finish"; }
    assert.notDeepEqual(got, expected, `stayed green: ${fresh || `without ${old}`}`);
  }
}

// ── (1) What happens to the board ──
const who = (id) => id && (id === "human" ? { kind: "human" } : { kind: "chat", chatId: id, title: id });
const board = (...tasks) => ({ rootId: "R", version: 1, writable: true, members: [], entries: tasks.map(([assignee, status = "open"], i) => ({ id: `b${i + 1}`, title: "T", words: "agent", author: who("R"), changedBy: who("R"), status, assignee: who(assignee) ?? null, replies: 0 })) });
const member = (id, parentChatId = null) => ({ id, title: id, parentChatId, state: "idle", report: null, role: "", archived: false });
const TREE = [member("R"), member("K", "R"), member("G", "K"), member("H", "G"), member("L", "R")];
const BOARDS = [
  { is: "unread" }, { is: "none" }, { is: "board", board: board() }, { is: "board", board: board([null, null]) }, { is: "board", board: board(["K"]) },
  { is: "board", board: board(["K"], ["K", "blocked"], ["K", "done"], ["G", "in_progress"], ["H"], ["L"], ["R"], ["human"], [null], [null, null]) }, { is: "board", board: board(["G"], ["K", "done"], ["L"]) },
];
const FATES = [["R", null], ["K", "R"], ["G", "K"], ["L", "R"], ["K", ""]].flatMap(([id, parent]) => BOARDS.flatMap((b) => [null, TREE, [member("R")], [member("R"), member("K", "R")]].map((tree) => ({ id, parent, ...b, tree }))));
const FOLDERS = [null, 0, 1, 3];
const fateRun = async (sources) => runSwift(sources, `${START}
struct Case: Decodable { let id: String; let parent: String?; let \`is\`: String; let board: Board?; let tree: [ChatTreeMember]? }
let fates = literal(${lit(FATES)}, [Case].self).map { c -> Any in
  let reading: BoardReading = c.is == "board" ? .board(c.board!) : c.is == "none" ? .none : .unread
  guard let f = BoardFate(chatId: c.id, parentChatId: c.parent, board: reading, tree: c.tree) else { return NSNull() }
  return ["root": f.root, "entries": orNull(f.entries), "own": orNull(f.own), "below": orNull(f.below), "children": orNull(f.children), "delete": f.onDelete(t), "archive": f.onArchive(t), "move": f.onMove(t)]
}
let folders = literal(${lit(FOLDERS)}, [Int?].self).map { n -> Any in
  let boards = n.map { (0..<$0).map { FolderBoard(chatId: "\\($0)", title: "", projectId: nil, instance: nil) } }
  return [boards.map { orNull(BoardFate.onDelete(folder: $0, t)) } ?? NSNull(), BoardFate.onArchive(folder: boards, t)]
}
say([fates, folders])`);
const en = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (_, k) => String(p[k])) : s);
let fateExpected;
async function fates() {
  if (fateExpected) return fateExpected;
  const M = await loadWeb(`export * from "@/lib/board-fate";`);
  fateExpected = [
    FATES.map((c) => {
      const f = M.boardFate({ id: c.id, parentChatId: c.parent }, c.is === "unread" ? undefined : c.is === "none" ? null : c.board, c.tree ?? undefined);
      return f && { ...f, delete: M.deleteSentence(f, en), archive: M.archiveSentence(f, en), move: M.moveSentence(f, en) };
    }),
    FOLDERS.map((n) => { const b = n === null ? null : Array(n).fill({}); return [b && M.folderDeleteSentence(b, en), M.folderArchiveSentence(b, en)]; }),
  ];
  return fateExpected;
}
test("(1) the sentences before a chat goes are those of the web, for every place in the tree", async () => {
  const expected = await fates();
  assert.ok(new Set(expected[0].flatMap((f) => (f ? [f.delete, f.archive, f.move] : []))).size > 20, "the cases say too little");
  assert.deepEqual(await fateRun(SOURCES), expected);
});
test("(1) SABOTAGE", async () => caught(await fates(), fateRun, [
  ["BoardFate.swift", "e.status != .done && ", ""],
  ["BoardFate.swift", "board.map { $0.rootId == chatId } ?? (parentChatId ?? \"\").isEmpty", "(parentChatId ?? \"\").isEmpty"],
  ["BoardFate.swift", "guard let n else { return t(unread, [:]) }", "let n = n ?? 0"],
  ["BoardFate.swift", "case .unread: break", "case .unread: return nil"],
  ["BoardFate.swift", "t.contains { $0.id == chatId } ? Set(ChatTree.descendants(t, of: chatId)) : nil", "Set(ChatTree.descendants(t, of: chatId))"],
  ["BoardFate.swift", "below.map { a + $0 }", "below.map { _ in a }"],
]));

// ── (2) The line in the tasks sheet ──
const { board: FULL, archived: LOCKED, none: EMPTY } = wire("board");
const without = (b, keep) => ({ ...b, entries: b.entries.filter(keep) });
const SUMMARIES = [FULL, LOCKED, EMPTY, without(FULL, (e) => !e.status), without(FULL, (e) => e.forYou), { ...FULL, entries: FULL.entries.filter((e) => !e.status).slice(0, 2).map((e) => ({ ...e, forYou: true })) }, without(FULL, (e) => e.status === "done"), without(FULL, (e) => e.id === "b2")];
const summaryRun = async (sources) => runSwift(sources, `${START}
say(literal(${lit(SUMMARIES)}, [Board].self).map { b -> Any in let s = BoardSummary(b); return ["entries": s.entries, "unfinished": s.unfinished, "forYou": s.forYou, "text": s.count(t)] })`);
async function summaries() {
  const M = await loadWeb(`export { boardSummary } from "@/lib/board";`);
  return SUMMARIES.map((b) => {
    const s = M.boardSummary(b);
    // The words of chat/BoardSummary.tsx.
    return { ...s, text: s.unfinished ? `${s.unfinished} unfinished` : s.forYou ? "" : s.entries === 1 ? "1 entry" : `${s.entries} entries` };
  });
}
test("(2) the line counts like the web", async () => {
  const expected = await summaries();
  assert.ok(expected[0].forYou > 0 && expected[0].unfinished > expected[0].forYou, "the example says too little");
  assert.deepEqual(expected[1].forYou, 0, "nothing waits on a board that can only be read");
  assert.deepEqual(await summaryRun(SOURCES), expected);
});
test("(2) SABOTAGE", async () => caught(await summaries(), summaryRun, [
  ["BoardModels.swift", "forYou = board.writable ? board.entries.filter(\\.forYou).count : 0", "forYou = board.entries.filter(\\.forYou).count"],
  ["BoardModels.swift", "unfinished = board.entries.filter { $0.status != nil && $0.status != .done }.count", "unfinished = board.entries.filter { $0.status == .open }.count"],
  ["BoardModels.swift", "if forYou > 0 { return \"\" }", ""],
]));

// ── (3) As a file ──
const seen = [];
/** Done once, before the next request of this kind reaches its route. */
let before = null;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1"), ctx = { req, res, url, path: url.pathname, method: req.method };
  if (!url.pathname.startsWith("/fixture/")) seen.push(`${req.method} ${req.url}`);
  if (before?.method === req.method) { const { work } = before; before = null; if (work(res) === true) return; }
  try { for (const route of [routesBoard, routesFixture]) if ((await route(ctx)) !== NEXT) return; json(res, 404, { error: "not found" }); } catch (e) { json(res, 500, { error: String(e?.stack || e) }); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.closeAllConnections(); server.close(); });
const DRIVER = `import Combine
${START}
struct Case: Decodable { let chat: String; let workspace: String; let project: String?; let binding: String?; let answers: [Bool]; let meanwhile: [String?]; let taken: [String] }
let arguments = CommandLine.arguments, c = literal(arguments[2], Case.self), client = APIClient(baseURL: URL(string: arguments[1])!)
struct Ok: Decodable {}
struct Write: Encodable { let path, content: String }
let saving = BoardSaving()
var asked: [String] = []
let watching = saving.$asked.sink { name in
  guard let name else { return }
  let i = asked.count
  asked.append(name)
  Task { @MainActor in
    // Somebody else writes while the question stands there.
    if i < c.meanwhile.count, let text = c.meanwhile[i] { let _: Ok = try! await client.post("/fixture/file", body: Write(path: name, content: text)) }
    saving.reply(c.answers[i])
  }
}
await saving.run(c.chat, in: BoardPlace(workspaceId: c.workspace, projectId: c.project, binding: c.binding, name: c.project == nil ? "Shop" : "Till"), client) { BoardFile.free($0, taken: c.taken) }
say(["saved": saving.saved, "error": saving.error, "asked": asked, "file": orNull(saving.file.map { [$0.lastPathComponent, try! String(contentsOf: $0, encoding: .utf8)] }), "busy": saving.busy])`;
const programs = new Map();
async function save(sources, more = {}, prepare = () => {}) {
  resetBoard(); resetFiles(); before = null;
  await (await fetch(`${base}/fixture/board`, { method: "POST", body: JSON.stringify({ seed: true }) })).json();
  const { name, markdown } = await (await fetch(`${base}/api/chats/${ROOT}/board/export`)).json();
  prepare({ name, markdown });
  seen.length = 0;
  if (!programs.has(sources)) programs.set(sources, compileSwift(sources, DRIVER));
  const answer = await new Promise((done, fail) => execFile(programs.get(sources), [base, JSON.stringify({ chat: ROOT, workspace: workspaceId, project: projectId, binding: null, answers: [], meanwhile: [], taken: [], ...more })], { timeout: 60_000 }, (e, out) => (e ? fail(e) : done(JSON.parse(out)))));
  return { ...answer, file: answer.file && [answer.file[0] === name, answer.file[1] === markdown], there: fileByPath(name)?.content === markdown ? "the board" : fileByPath(name)?.content ?? null,
    requests: seen.map((r) => decodeURIComponent(r).replaceAll(name, "<file>").replace(ROOT, "<chat>").replaceAll(projectId, "<project>").replace(workspaceId, "<workspace>")), name };
}
const fileOf = (name, content) => { fixtureFiles.push({ path: name, name, type: "file", content }); };
const put = (content) => ({ name }) => fileOf(name, content);
const CASES = {
  "a new file is written once, against 'there is none'": [{}],
  "the same content is not written again": [{}, ({ name, markdown }) => fileOf(name, markdown)],
  "another file is replaced only after a yes": [{ answers: [true] }, put("old")],
  "a no leaves it": [{ answers: [false] }, put("old")],
  "changed while the question stood there: asked again": [{ answers: [true, true], meanwhile: ["newer"] }, put("old")],
  "changed, and then a no": [{ answers: [true, false], meanwhile: ["newer"] }, put("old")],
  "came into being just before the write": [{ answers: [false] }, ({ name }) => { before = { method: "PUT", work: () => fileOf(name, "theirs") }; }],
  "into the copy of the chat": [{ binding: "copy-k1" }],
  "into the workspace": [{ project: null }],
  "two of one name": [{ taken: ["<name>"] }],
  "refused: the reason, and the board as a file of the device": [{}, () => { before = { method: "PUT", work: (res) => { json(res, 413, { error: "The file is too large." }); return true; } }; }],
  "a stubborn 409 ends": [{}, () => { const refuse = (res) => { before = { method: "PUT", work: refuse }; json(res, 409, { code: "CHANGED", error: "The file has changed." }); return true; }; before = { method: "PUT", work: refuse }; }],
  "no export: the reason alone": [{ chat: "20000000-0000-4000-8000-0000000000ff" }],
};
async function saving(sources) {
  const out = {};
  for (const [name, [more, prepare]] of Object.entries(CASES)) {
    const first = more.taken ? { ...more, taken: [(await (await fetch(`${base}/api/chats/${ROOT}/board/export`)).json()).name] } : more;
    out[name] = await save(sources, first, prepare);
  }
  return out;
}
const READ = "GET /api/projects/<project>/files/read?path=<file>", WRITE = "PUT /api/projects/<project>/files/write", EXPORT = "GET /api/chats/<chat>/board/export";
test("(3) saving: one write, never over a file that nobody was asked about", async () => {
  const got = await saving(SOURCES), name = got["a new file is written once, against 'there is none'"].name;
  assert.match(name, /^board-[^/]+\.md$/);
  const is = (requests, more = {}) => ({ saved: `Saved as ${name} in Till`, error: "", asked: [], file: null, busy: false, there: "the board", requests: [EXPORT, ...requests], name, ...more });
  assert.deepEqual(got, {
    "a new file is written once, against 'there is none'": is([READ, WRITE]),
    "the same content is not written again": is([READ]),
    "another file is replaced only after a yes": is([READ, WRITE], { asked: [name] }),
    "a no leaves it": is([READ], { saved: "", asked: [name], there: "old" }),
    "changed while the question stood there: asked again": is([READ, WRITE, READ, WRITE], { asked: [name, name] }),
    "changed, and then a no": is([READ, WRITE, READ], { saved: "", asked: [name, name], there: "newer" }),
    "came into being just before the write": is([READ, WRITE, READ], { saved: "", asked: [name], there: "theirs" }),
    "into the copy of the chat": is([`${READ}&instance=<project>/copy-k1`, `${WRITE}?instance=<project>/copy-k1`], { saved: `Saved as ${name} in Till, copy k1` }),
    "into the workspace": is([READ, WRITE].map((r) => r.replace("projects/<project>", "workspaces/<workspace>")), { saved: `Saved as ${name} in Shop` }),
    "two of one name": is([READ, WRITE].map((r) => r.replace("<file>", name.replace(".md", "-2.md"))), { saved: `Saved as ${name.replace(".md", "-2.md")} in Till`, there: null }),
    "refused: the reason, and the board as a file of the device": is([READ, WRITE], { saved: "", error: "The file is too large.", file: [true, true], there: null }),
    "a stubborn 409 ends": is([READ, WRITE, READ, WRITE], { saved: "", error: "The file has changed.", file: [true, true], there: null }),
    "no export: the reason alone": is([], { saved: "", error: "chat not found", there: null, requests: ["GET /api/chats/20000000-0000-4000-8000-0000000000ff/board/export"] }),
  });
});
test("(3) SABOTAGE", async () => caught(await saving(SOURCES), saving, [
  ["BoardSave.swift", "?? noFile", "?? nil"],
  ["BoardSave.swift", "base: there.map(\\.sha) ?? noFile", "base: there == nil ? noFile : nil"],
  ["BoardSave.swift", "if there.content == text { return true }", ""],
  ["BoardSave.swift", "guard await replace() else { return false }", "_ = await replace()"],
  ["BoardSave.swift", "(there != nil || !appeared)", "there != nil"],
  ["BoardSave.swift", "query: place.query, body", "body"],
  ["BoardSave.swift", "guard taken.contains(name) else { return name }", "return name"],
  ["BoardSave.swift", "file = export.flatMap { Self.local($0.markdown, path) }", "_ = export"],
]));

// ── (4) Which notification leads where ──
const ENTRIES = { b1: "b1", b12: "b12", b0: null, b01: null, "": null, b: null, B1: null, "b1 ": null, "board:b1": null, 3: null, "../b1": null };
const jumpRun = async (sources) => runSwift(sources, `${START}
say(["entries": Dictionary(uniqueKeysWithValues: literal(${lit(Object.keys(ENTRIES))}, [String].self).map { ($0, orNull(BoardJump.entry($0))) }), "missing": orNull(BoardJump.entry(nil)),
  "banner": [("a", "a", nil), ("a", "b", nil), ("a", nil, nil), ("", "", nil), ("a", "a", "b3"), ("a", "a", "x")].map { (c: String, o: String?, e: String?) in BoardJump.banner(chatId: c, openChat: o, boardEntry: e) }] as [String: Any])`);
const JUMPS = { entries: ENTRIES, missing: null, banner: [false, true, true, true, true, false] };
test("(4) only a key of an entry leads to one, and its banner comes over the open chat, too", async () => assert.deepEqual(await jumpRun(SOURCES), JUMPS));
test("(4) SABOTAGE", async () => caught(JUMPS, jumpRun, [
  ["Jump.swift", "BoardText.isKey($0) ? $0 : nil", "$0"],
  ["Jump.swift", " || entry(boardEntry) != nil", ""],
  ["Jump.swift", "chatId.isEmpty || ", ""],
]));

// ── (5) The chat list ──
const listRun = async (sources) => runSwift(sources, `${START}
let m = ListModel()
var out: [Int] = []
@MainActor func heard(_ root: String, _ ids: [String]) async { await m.boardHeard(rootId: root, chatIds: ids); out.append(m.asked) }
m.chats = [Chat(id: "R"), Chat(id: "K", parentChatId: "R"), Chat(id: "X"), Chat(id: "Y", board: true)]
m.fresh = m.chats
await heard("Y", ["Y"])          // has its sign
await heard("Z", ["Z"])          // not in this list
m.works = false
await heard("R", ["R", "K"])     // the load fails
m.works = true
await heard("R", ["R", "K"])     // so once more
await heard("R", ["R", "K"])     // still without the sign (an older server): not again
await heard("X", ["X"])          // another tree
say(out)`);
const LISTS = [0, 0, 1, 2, 2, 3];
test("(5) the first word on a board reads the chat list again, once", async () => assert.deepEqual(await listRun(SOURCES), LISTS));
test("(5) SABOTAGE", async () => caught(LISTS, listRun, [
  ["List.swift", "!$0.board && ", ""],
  ["List.swift", ", boardsAsked.insert(rootId).inserted", ""],
  ["List.swift", "if loads == before { boardsAsked.remove(rootId) }", ""],
]));

// ── (7) What is named, and who stands on top ──
const TEXTS = ["As decided in b1 and b2.", "b99 is not there, board:b1 neither", "(b1), b1/x, /b1, b1.md, b1. b1-2", "ask chat:chat-api or chat:elsewhere!", "https://example.com/b1#b2 @b1", "nothing here", "\u00fcb1 b1\u00fc chat:", "b1"];
const REFS = ["b1", "b99", "chat:chat-api", "chat:elsewhere", "https://example.com/a/very/long?way=b1", "docs/a.md:3"];
const LISTS_OF = { A: null, B: "A", C: "B", D: "gone", E: "F", F: "E", G: "G" };
const chatsOf = Object.entries(LISTS_OF).map(([id, parentChatId]) => ({ id, parentChatId }));
const MENTIONED = ["chat:chat-api", "chat:chat-old", "chat:elsewhere", "human"];
const locked = { ...FULL, writable: false };
const namedRun = async (sources) => runSwift(sources, `${START}
struct Node: Decodable, ChatTreeNode { let id: String; let parentChatId: String? }
let board = literal(${lit(FULL)}, Board.self), chats = literal(${lit(chatsOf)}, [Node].self)
let entry = literal(${lit(wire("entries").b3)}, BoardEntryAnswer.self).entry
say([
  "texts": literal(${lit(TEXTS)}, [String].self).map { s -> Any in orNull(BoardLinks.named(s, onBoard: board.keys)?.map { [$0.text, $0.entry.map { "entry " + $0 } ?? $0.chat.map { "chat " + $0 } ?? ""] }) },
  "links": BoardLinks.linked(AttributedString("b1, chat:x-1 and b99"), onBoard: board.keys).runs.compactMap { $0.link }.map { [orNull(BoardLinks.entry(of: $0)), orNull(BoardLinks.chat(of: $0))] },
  "refs": literal(${lit(REFS)}, [String].self).map { board.label(of: $0, t) },
  "tops": chats.map { ChatTree.top(chats, of: $0.id) } + [ChatTree.top(chats, of: "unknown")],
  "blocked": BoardAnswerWay(entry, mentions: literal(${lit(MENTIONED)}, [String].self), members: board.members, readAt: entry.head.version).blocked.map { [$0.address, $0.archived, $0.gone] as [Any] },
  "elsewhere": ["chat-old", "chat-root"].map { orNull(literal(${lit(locked)}, Board.self).elsewhere(than: $0)?.id) } + [orNull(literal(${lit({ ...LOCKED, rootId: "chat-old" })}, Board.self).elsewhere(than: "chat-api")?.id)],
] as [String: Any])`);
async function namedExpected() {
  const M = await loadWeb(`export { namedIn, targetOf, answerWay } from "@/lib/board"; export { chatTop } from "@/lib/chat-tree";`);
  const entries = new Map(FULL.entries.map((e) => [e.id, e.title])), title = (id) => FULL.members.find((m) => m.id === id)?.title || "Open chat", on = (id) => entries.has(id);
  return {
    texts: TEXTS.map((s) => M.namedIn(s, on)?.map((p) => [p.text, p.target ? `${p.target.kind} ${p.target.id}` : ""]) ?? null),
    links: [["b1", null], [null, "x-1"]],
    // The words of chat/BoardParts.tsx `References`.
    refs: REFS.map((r) => { const x = M.targetOf(r); return x.kind === "chat" ? title(x.id) : x.kind === "entry" && on(x.id) ? `${r} \u00b7 ${entries.get(x.id)}` : r; }),
    tops: [...chatsOf.map((c) => M.chatTop(chatsOf, c.id)), M.chatTop(chatsOf, "unknown")],
    blocked: M.answerWay(wire("entries").b3.entry, MENTIONED.map((address) => ({ address, label: "x" })), FULL.members, 1e6).blocked.map((w) => [`chat:${w.chatId}`, w.archived, w.gone]),
    elsewhere: ["chat-root", null, null],
  };
}
test("(7) what is named, who cannot be reached, and which tree a chat is in: as the web says", async () => {
  const expected = await namedExpected();
  assert.deepEqual(expected.tops, ["A", "A", "A", "gone", "E", "F", "G", "unknown"]);
  assert.deepEqual(expected.blocked, [["chat:chat-old", true, false], ["chat:elsewhere", false, true]]);
  assert.ok(expected.texts.some((x) => x === null) && expected.refs[2] === "Orders API", "the examples say too little");
  assert.deepEqual(await namedRun(SOURCES), expected);
});
test("(7) SABOTAGE", async () => caught(await namedExpected(), namedRun, [
  ["BoardLinks.swift", "guard chat != nil || entries.contains(said) else { continue }", ""],
  ["BoardLinks.swift", "(?<![\\\\p{L}\\\\p{N}_:/.#@-])(?:b[1-9]", "(?:b[1-9]"],
  ["BoardLinks.swift", " ?? part.chat.flatMap { url(chat: $0) }", ""],
  ["ChatTree.swift", "while seen.insert(at).inserted, let up", "if seen.insert(at).inserted, let up"],
  ["BoardModels.swift", "return title.isEmpty ? t(\"Open chat\", [:]) : title", "return ref"],
  ["BoardModels.swift", "if member?.archived != false {", "if member == nil {"],
  ["BoardModels.swift", "$0.id == rootId && !$0.archived }", "$0.id == rootId }"],
]));

// ── (6) The wiring ──
const TEXT = { lists: read("Chat", "ChatsOverviewPane.swift"), chat: read("Chat", "ChatView.swift"), archive: read("Chat", "ArchiveList.swift"), row: read("Chat", "WorkspaceViews.swift"), bell: read("Shell", "NotificationsView.swift"), push: read("Shell", "PushNotifications.swift"), state: read("Models", "AppState.swift"), sheet: read("Chat", "BoardSheet.swift"), reader: read("Chat", "BoardSummaryRow.swift"), entry: read("Chat", "BoardEntrySheet.swift") };
const count = (text, s) => text.split(s).length - 1;
const WIRING = {
  "every way to delete asks about the board": (x) => [count(x.lists, "ChildDeleteAsk.about(board, children: below, client)"), count(x.chat, "ChildDeleteAsk.about(boardChat, children: below, model.client)"), count(x.archive, "ChildDeleteAsk.about(board, children: false, client)"), count(x.archive, "askDelete(c)\n"), count(x.archive, "boards: counts.boards.map { BoardChat($0, workspaceId: workspaceId) }")].join() === "1,1,1,2,1",
  "and keeps the board when the server asks about the child chats": (x) => ["lists", "chat", "archive"].every((f) => count(x[f], "count: n, after: asked)") === 1),
  "every way to archive": (x) => count(x.lists, "board: BoardChat(chat)) { dismiss in") === 1 && count(x.chat, "board: boardChat) { dismiss in") === 1 && x.archive.includes("|| !h.board.isEmpty { dialog = .shells("),
  "every way to move": (x) => count(x.lists, "await BoardMoveAsk.move(chat, stays: folderId == chat.folderId,") === 2 && count(x.lists, ".boardMoveQuestion($boardMove)") === 2 && x.chat.includes("await BoardMoveAsk.move(chat, stays: projectId == model.chat.projectId,"),
  "the sign stands at the topmost chat alone": (x) => x.row.includes("if chat.board && (chat.parentChatId ?? \"\").isEmpty {"),
  "the bell": (x) => /if let entry = BoardJump\.entry\(event\.boardEntry\) \{\s*state\.openBoard\(of: chatId, entry: entry\)[\s\S]*?openCodingChat\(chatId, workspaceId: event\.workspaceId, projectId: event\.projectId\)[\s\S]*?\} else \{[^{}]*if event\.kind == LoginCard\.role/.test(x.bell),
  "the push": (x) => x.state.includes("if let entry = BoardJump.entry(string(\"boardEntry\")) { openBoard(of: chatId, entry: entry) }"),
  "the banner": (x) => x.push.includes("completionHandler(BoardJump.banner(chatId: chatId, openChat: PushNotifications.chatOnScreen(), boardEntry: boardEntry) ? [.banner, .sound] : [])"),
  "the event reaches the list": (x) => /type == "board" \{[\s\S]{0,300}chatList\?\.boardHeard\(rootId:/.test(x.state),
  "the board takes the jump itself": (x) => /\.task\(id: state\.boardJump\?\.id\) \{\s*guard let jump = state\.boardJump, jump\.chatId == store\.chatId/.test(x.sheet) && x.chat.includes("if boardSheet { return }"),
  "who is in another tree reads its board": (x) => x.reader.includes("top: ChatTree.top(list.chats, of: chat.id), ticks:") && x.reader.includes("if has || store.board != nil { await store.read("),
  "the chat's row in the list says whether there is a board": (x) => x.reader.includes("(chatList?.chats.first { $0.id == chat.id } ?? chat).board"),
  "a page of the board links what its texts name": (x) => x.sheet.includes(".environment(\\.chatOutputPaths, ChatPaths(onBoard: store.board?.keys ?? []))"),
  "and opens it": (x) => /guard let target = BoardLinks\.entry\(of: url\)\.map\(BoardTarget\.entry\) \?\? BoardLinks\.chat\(of: url\)\.map\(BoardTarget\.chat\) else \{ return \.systemAction \}\s*open\(target\)/.test(x.sheet),
  "a reference shows what it leads to": (x) => x.entry.includes("Text(board?.label(of: ref, boardL) ?? ref)"),
  "an answer to somebody who cannot be reached is not sent": (x) => x.entry.includes("|| !way.blocked.isEmpty }") && x.entry.includes(".disabled(locked)"),
  "a locked board leads to where it goes on, at the same entry": (x) => /state\.openBoard\(of: rootId, entry: entry\)\s*open\(\.chat\(rootId\)\)/.test(x.sheet) && x.entry.includes("BoardLocked(board: board, chatId: store.chatId, entry: id, actions: actions)"),
};
test("(6) every way asks, and every notification uses the rule", () => { for (const [name, holds] of Object.entries(WIRING)) assert.ok(holds(TEXT), name); });
test("(6) SABOTAGE", () => {
  const edits = {
    "every way to delete asks about the board": ["archive", "boards: counts.boards.map { BoardChat($0, workspaceId: workspaceId) }", "boards: []"],
    "and keeps the board when the server asks about the child chats": ["chat", "count: n, after: asked)", "count: n)"],
    "every way to archive": ["lists", ", board: BoardChat(chat)) { dismiss in", ") { dismiss in"],
    "every way to move": ["chat", "await BoardMoveAsk.move(chat, stays: projectId == model.chat.projectId,", "await go("],
    "the sign stands at the topmost chat alone": ["row", "if chat.board && (chat.parentChatId ?? \"\").isEmpty {", "if chat.board {"],
    "the bell": ["bell", "state.openBoard(of: chatId, entry: entry)", ""],
    "the push": ["state", "{ openBoard(of: chatId, entry: entry) }", "{ _ = entry }"],
    "the banner": ["push", "boardEntry: boardEntry) ?", "boardEntry: nil) ?"],
    "the event reaches the list": ["state", "Task { await chatList?.boardHeard(rootId:", "Task { await chatList?.other(rootId:"],
    "the board takes the jump itself": ["chat", "if boardSheet { return }", ""],
    "who is in another tree reads its board": ["reader", "if has || store.board != nil {", "if has {"],
    "the chat's row in the list says whether there is a board": ["reader", "(chatList?.chats.first { $0.id == chat.id } ?? chat).board", "chat.board"],
    "a page of the board links what its texts name": ["sheet", "ChatPaths(onBoard: store.board?.keys ?? [])", "nil"],
    "and opens it": ["sheet", "                        open(target)\n", ""],
    "a reference shows what it leads to": ["entry", "board?.label(of: ref, boardL) ?? ref", "ref"],
    "an answer to somebody who cannot be reached is not sent": ["entry", " || !way.blocked.isEmpty }", " }"],
    "a locked board leads to where it goes on, at the same entry": ["entry", "chatId: store.chatId, entry: id,", "chatId: store.chatId, entry: nil,"],
  };
  assert.deepEqual(Object.keys(edits), Object.keys(WIRING));
  for (const [name, [file, old, fresh]] of Object.entries(edits)) assert.ok(!WIRING[name]({ ...TEXT, [file]: replaced(TEXT[file], [old, fresh]) }), `stayed green: ${name}`);
});
