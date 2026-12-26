// The board on iOS without its views: Models/BoardModels.swift and Chat/BoardStore.swift COMPILED out of the app's sources (lib/swift-run.mjs), driven order by order.
//   (1) shapes: every example of the contract (server/backend/test/fixtures/board-wire/) is read field by field; one broken row does not take the others along, half an answer is a
//       failure and no empty board; an absurd time does not reach a formatter; what others wrote stands in ONE line without anything that turns the direction of the app's own words
//   (2) rules: groups and filters, whom an answer reaches, what an entry may wait for (against the server's afterProblem), the limits (against BOARD_CAP), where a reference leads
//       a question that comes while an answer is written stays open, and done, deleting and "settled" do not end one that was not seen
//   (3) one's own words are those that stand in the form; a reply goes over no wording that was not seen; the form sends only what differs; a change by somebody else is put together field by field and named; a draft outlives the store and is gone when it was sent
//   (4) the store against the UI tests' fixture server (mobile/test-fixtures/chat-gateway/routes-board.mjs, the server's own rules): reading, every change, 409 with "Save mine", the trash,
//       an older server, an answer that got lost, two readings at once, a reading that was on its way before a change of one's own
//   (5) by source and tables: the menu offers the board in ONE place, for open and archived chats; every word that is not in a view has its German
// Sabotages (each on a copy, at the end of this file; each turns the named check red). In the app: `BoardUITests`.
// macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/board-ios.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { afterProblem, BOARD_CAP } from "../../server/backend/electron/server/board/rules.js";
import { refusal } from "../../server/backend/electron/server/board/wording.js";
import { resetAnswers, routesAnswers } from "../../mobile/test-fixtures/chat-gateway/answers.mjs";
import { resetBoard, routesBoard } from "../../mobile/test-fixtures/chat-gateway/routes-board.mjs";
import { chatId as ROOT, extraChats, globalStreams, json, NEXT, S } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { APP, compileSwift, cut, read, replaced } from "./lib/swift-run.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const wire = (name) => JSON.parse(fs.readFileSync(path.join(repo, "server/backend/test/fixtures/board-wire", `${name}.json`), "utf8"));
const [NOTES, PAYMENT] = extraChats.map((c) => c.id);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-ios-board-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));

// ── The program ──
const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "ChatTreeModels.swift", "BoardModels.swift"].map((f) => [f, read("Models", f)])),
  "BoardStore.swift": read("Chat", "BoardStore.swift"),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "/// In place of a list")}`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
`,
};
const DRIVER = `import Combine
setvbuf(stdout, nil, _IOLBF, 0)
let suite = CommandLine.arguments[1] + "/defaults", shelf = UserDefaults(suiteName: suite)!
let t: BoardWords.T = { L($0, $1) }
struct Order: Decodable { let what: String; var a, b, c: String?; var n: Int?; var on: Bool?; var json: JSONValue?; var list: [String]? }
func from<D: Decodable>(_ json: JSONValue?, _ type: D.Type = D.self) throws -> D { try JSONDecoder().decode(D.self, from: JSONEncoder().encode(json ?? .null)) }
func orNull(_ v: Any?) -> Any { v ?? NSNull() }

func show(_ w: BoardWho) -> String { "\\(w.kind.rawValue)|\\(w.address)|\\(w.title)|\\(w.archived)|\\(w.gone)" }
func show(_ h: BoardHead) -> [String: Any] {
  ["id": h.id, "title": h.title, "excerpt": h.excerpt, "human": h.humanWords, "restoredBy": orNull(h.restoredBy.map(show)), "author": show(h.author), "status": orNull(h.status?.rawValue), "assignee": orNull(h.assignee.map(show)),
   "after": h.after, "waitsFor": h.waitsFor, "refs": h.refs, "refsBy": orNull(h.refsBy.map(show)), "tags": h.tags, "pinned": h.pinned, "pinnedBy": orNull(h.pinnedBy.map(show)), "replies": h.replies, "forYou": h.forYou,
   "version": h.version, "createdAt": h.createdAt, "changedAt": h.changedAt, "changedBy": show(h.changedBy), "deletedAt": h.deletedAt, "deletedBy": orNull(h.deletedBy.map(show))]
}
func show(_ r: BoardReply) -> [String: Any] {
  ["n": r.n, "author": show(r.author), "human": r.humanWords, "text": r.text, "state": orNull(r.state), "refs": r.refs, "mentions": r.mentions.map(show), "earlier": orNull(r.earlier.map { [$0.title, $0.text] }), "earlierReplies": r.earlierReplies.map { "\\($0.n) \\($0.text)" }, "version": r.version, "at": r.at, "changed": r.changed, "deleted": r.deleted]
}
func show(_ e: BoardEntry) -> [String: Any] {
  ["head": show(e.head), "text": e.text, "assignedBy": orNull(e.assignedBy.map(show)), "answerGoesTo": e.answerGoesTo.map(show), "unreachable": e.unreachable.map(show), "followers": e.followers.map(show), "asks": e.asks.map { "\\(show($0.who)) \\($0.version)" }, "replies": e.replies.map(show) as [Any]]
}
func show(_ b: Board) -> [String: Any] {
  ["rootId": b.rootId, "version": b.version, "writable": b.writable, "entries": b.entries.map(show) as [Any], "members": b.members.map { "\\($0.id)|\\($0.title)|\\($0.archived)" }, "tags": b.tags, "trash": b.trash,
   "limits": [b.limits.title, b.limits.text, b.limits.reply, b.limits.after, b.limits.refs, b.limits.ref, b.limits.mentions, b.limits.tags, b.limits.tag]]
}
func show(_ c: BoardChange) throws -> Any { try JSONSerialization.jsonObject(with: JSONEncoder().encode(c)) }
func names(_ g: BoardGroups) -> [[String]] { [g.pinned, g.forYou, g.rest, g.done].map { $0.map(\\.id) } }

var client: APIClient!, store: BoardStore!, draft = BoardDraft(), answer = BoardReplyDraft(), ticks = BoardTicks(), base = ""
var later: Task<Void, Never>?
/// The pause that gathers what others change ends when the case says so.
var closed = false, waiting: [CheckedContinuation<Void, Never>] = []
/// Every list that was shown, one after the other.
var lists: [[String]] = [], watching: AnyCancellable?
@MainActor func state() -> [String: Any] {
  guard let store else { return [:] }
  return ["version": orNull(store.board?.version), "ids": orNull(store.board?.entries.map(\\.id)), "trash": orNull(store.board?.trash), "writable": store.writable, "absent": orNull(store.absent.map { "\\($0)" }),
    "unread": orNull(store.first.unread), "stale": store.stale, "note": orNull(store.note.map { "\\($0.id): \\($0.text)" }),
    "pages": store.pages.mapValues { p in ["title": orNull(p.entry?.head.title), "text": orNull(p.entry?.text), "status": orNull(p.entry?.head.status?.rawValue), "asks": p.entry?.asks.map { BoardWords.name($0.who, t) } ?? [], "gone": p.gone, "replies": p.entry?.replies.map { $0.deleted ? "-" : $0.text } ?? [], "stale": p.stale] as [String: Any] }]
}
@MainActor func page(_ id: String) -> BoardEntry { store.pages[id]!.entry! }
@MainActor func reply(_ o: Order) -> BoardReply { page(o.a!).replies.first { $0.n == o.n! }! }
@MainActor func edit(_ o: Order) {
  if let a = o.a { draft.form.title = a }
  if let b = o.b { draft.form.text = b }
  if let c = o.c { draft.form.status = BoardStatus(rawValue: c) }
  if let l = o.list { draft.form.tags = l }
  if o.on == true { draft.form.ownWords = true }
}
@MainActor func perform(_ o: Order) async throws -> Any? {
  switch o.what {
  // Shapes
  case "board": return show(try from(o.json, Board.self))
  case "entry": return show(try from(o.json, BoardEntryAnswer.self).entry)
  case "trashList": return try from(o.json, BoardTrash.self).entries.map(show)
  case "written": let w = try from(o.json, BoardWritten.self); return [w.entry.id, w.version, w.woken.map(show)] as [Any]
  case "history":
    return try from(o.json, BoardHistory.self).rows.map { row -> String in
      switch row {
      case .wording(let v, let now): return "\\(v.version) \\(v.replyN.map { "#\\($0)" } ?? "entry") \\(now ? "now" : "then") \\(v.humanWords ? "human" : "agent") \\(BoardWords.name(v.by, t)): \\(v.title ?? "-") / \\(v.text)"
      case .event(let e): return "\\(BoardWords.name(e.by, t)): \\(BoardWords.event(e, t))"
      }
    }
  case "oneLine": return BoardText.oneLine(o.a!)
  // Rules
  case "groups": return names(BoardGroups(try from(o.json, Board.self).entries, BoardFilter(status: o.a.flatMap(BoardStatus.init), assignee: o.b ?? "", tag: o.c ?? "")))
  case "assignees": return BoardList.assignees(try from(o.json, Board.self).entries, chosen: o.a ?? "", members: try from(o.json, Board.self).members).map { BoardWords.name($0, t) }
  case "prerequisites": return BoardList.prerequisites(for: o.a, in: try from(o.json, Board.self).entries).map(\\.id)
  case "choices": return BoardChoice.all(try from(o.json, Board.self).members, t).map(\\.row)
  case "way": // of an entry as it came, or of a page with the answer typed there
    let e = try o.a.map(page) ?? from(o.json, BoardEntryAnswer.self).entry
    let w = BoardAnswerWay(e, mentions: o.list ?? [], members: store.board!.members, readAt: o.a == nil ? o.n ?? e.head.version : answer.readAt(e))
    return ["to": BoardChoice.labels(w.to, BoardChoice.all(store.board!.members, t), t), "unreachable": BoardWords.names(w.unreachable, t), "blocked": BoardWords.names(w.blocked, t), "later": BoardWords.names(w.later, t), "assignee": orNull(w.assignee.map { BoardWords.name($0, t) })]
  case "targets": return o.list!.map { "\\(BoardTarget($0))" }
  case "tooMuch":
    var f = BoardForm(); f.title = o.a ?? ""; f.text = o.b ?? ""; f.tags = o.list ?? []; f.newRef = o.c ?? ""; f.after = (0..<(o.n ?? 0)).map { "b\\($0 + 1)" }
    return f.tooMuch(BoardLimits()).map(\\.rawValue)
  case "offered": return BoardOffer.shown(graphChild: o.a == "graph", noRoute: o.b == "older")
  case "heard": if o.a == "init" { ticks.connected() } else { ticks.heard(o.list!) }; return [ticks.count("A"), ticks.count("B")]
  case "words":
    return BoardStatus.allCases.map { BoardWords.status($0).word } + BoardForm.Field.allCases.map(\\.rawValue) + BoardWords.fields.values.sorted()
  // The store
  case "open":
    if let a = o.a { base = a; client = APIClient(baseURL: URL(string: a)!) }
    BoardStore.pause = { if closed { await withCheckedContinuation { waiting.append($0) } } }
    store = BoardStore(chatId: o.b!, client: client, shelf: shelf); draft = BoardDraft(); answer = BoardReplyDraft(); lists = []
    watching = store.$board.sink { if let b = $0 { lists.append(b.entries.map(\\.id)) } }
  case "lists": return lists
  case "read": await store.read()
  case "readLater": let s = store!, gathered = o.on == true; later = Task { await s.read(gathered: gathered) }
  case "pause": closed = o.on!; if !closed { for go in waiting { go.resume() }; waiting = [] }
  case "waited": await later!.value
  case "leave": store.leave(o.a!)
  case "enter": await store.enter(o.a!)
  case "trash": return try await store.trash().map(\\.id)
  case "versions": return try await store.history(of: o.a!).versions.map(\\.version)
  case "inTrash": return store.isInTrash(o.a!)
  // The form as its sheet does it
  case "begin": draft = o.a.map { BoardDraft(page($0)) } ?? BoardDraft()
  case "edit": edit(o)
  case "after": draft.form.after = o.list!
  case "tag": draft.form.newTag = o.a!
  case "assign": draft.form.assign(o.a!); return orNull(draft.form.status?.rawValue)
  case "change": return try show(draft.change)
  case "save":
    switch try await store.save(draft, to: o.a) {
    case .saved(let w): return ["saved", w.entry.id, BoardWords.names(w.woken, t)]
    case .unchanged: return ["unchanged"]
    case .conflict(let now, let said):
      let c = draft.changedMeanwhile(now)
      return ["conflict", said, now.questions(after: draft.version).map { "\\(BoardWords.name($0.who, t)): \\($0.text)" }.joined(separator: ","), c.theirs.map(\\.rawValue).joined(separator: ","), c.both.map(\\.rawValue).joined(separator: ",")]
    }
  case "saveLater": let s = store!, d = draft; later = Task { _ = try? await s.save(d, to: nil) }
  case "saveIn": _ = try await store.save(draft, to: o.a, in: o.b!)
  case "undecided": return draft.needsDecision(on: page(o.a!))
  case "rebase": draft = draft.rebased(on: page(o.a!))
  case "keep": store.drafts.keep(draft.isTouched ? draft : nil, store.board!.rootId, o.a.map { .change($0) } ?? .new)
  case "kept": let d: BoardDraft? = store.drafts.read(o.b ?? store.board!.rootId, o.a.map { .change($0) } ?? .new); return orNull(d.map { "\\($0.form.title) / \\($0.form.text)" })
  case "forget": BoardDrafts.forget(o.list!, shelf: shelf)
  case "setLater": let s = store!, e = page(o.a!), change = try from(o.json, Fields.self).change; later = Task { try? await s.change(e, change) }
  case "set": try await store.change(page(o.a!), from(o.json, Fields.self).change)
  case "reply":
    var d = BoardReplyDraft(); d.type(o.b!, at: page(o.a!)); d.mentions = o.list ?? []
    return try await store.answer(d, at: page(o.a!))
  // The field for an answer, and the form of a reply, as they do it
  case "type": answer.type(o.b!, at: page(o.a!))
  case "too": answer.version = page(o.a!).head.version
  case "send": let open = try await store.answer(answer, at: page(o.a!)); answer = BoardReplyDraft(); return open
  case "beginReply": answer = BoardReplyDraft(reply(o)); answer.text = o.b!
  case "keepReply": store.drafts.keep(answer, store.board!.rootId, .changeReply(o.a!, o.n!)); answer = BoardReplyDraft()
  case "keptReply": answer = store.drafts.read(store.board!.rootId, .changeReply(o.a!, o.n!))!
  case "overtaken": return answer.isOvertaken(by: reply(o))
  case "saveReply": return try await store.change(reply: o.n!, to: answer, of: page(o.a!))
  case "deleteReply": try await store.delete(page(o.a!).replies.first { $0.n == o.n! }!, of: page(o.a!))
  case "restoreReply": try await store.restore(reply: o.n!, of: o.a!)
  case "restoreWording": try await store.restore(wording: o.n!, of: page(o.a!))
  case "delete": try await store.delete(page(o.a!))
  case "restore": try await store.restore(o.a!)
  case "erase": try await store.erase(o.a!)
  case "emptyTrash": try await store.emptyTrash()
  default: fatalError(o.what)
  }
  return nil
}
/// Reads what a page would send.
struct Fields: Decodable {
  var status, assignee: String?; var pinned, answered: Bool?
  var change: BoardChange { BoardChange(status: status.flatMap(BoardStatus.init), assignee: assignee, pinned: pinned, answered: answered) }
}
while let line = await Task.detached(operation: { readLine() }).value {
  let order = try JSONDecoder().decode(Order.self, from: Data(line.utf8))
  var out: [String: Any] = [:]
  do { if let r = try await perform(order), !(r is Void) { out["is"] = r } } catch { out["error"] = (error as? BoardProblem).map { "\\($0)" } ?? (error as? APIError)?.code ?? (error is DecodingError ? "unreadable" : error.localizedDescription) }
  // What the store reads after a change is part of the change.
  if ["save", "set", "reply", "send", "saveReply", "deleteReply", "restoreReply", "restoreWording", "delete", "restore", "erase", "emptyTrash"].contains(order.what) { await store.read() }
  out["state"] = state()
  print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
UserDefaults.standard.removePersistentDomain(forName: suite)
`;
const built = new Map();
function startPhone(edit = null) {
  const key = JSON.stringify(edit);
  if (!built.has(key)) built.set(key, compileSwift(edit ? { ...SOURCES, [edit[0]]: replaced(SOURCES[edit[0]], [edit[1], edit[2]]) } : SOURCES, DRIVER));
  const child = spawn(built.get(key), [fs.mkdtempSync(path.join(folder, "phone-"))], { stdio: ["pipe", "pipe", "pipe"] });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let err = "";
  child.stderr.on("data", (d) => { err += d; });
  const raw = async (what, more = {}) => {
    child.stdin.write(`${JSON.stringify({ what, ...more })}\n`);
    const { value, done } = await lines.next();
    if (done) throw new Error(`the phone ended at ${what}: ${err.slice(-600)}`);
    return JSON.parse(value);
  };
  const phone = async (what, more) => { const r = await raw(what, more); assert.equal(r.error, undefined, `${what}: ${r.error}`); return r; };
  return Object.assign(phone, { raw, is: async (what, more) => (await phone(what, more)).is, end: () => new Promise((r) => { child.on("close", r); child.stdin.end(); }) });
}

// ── The fixture server, in this process ──
const seen = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1"), ctx = { req, res, url, path: url.pathname, method: req.method };
  if (!url.pathname.startsWith("/fixture/")) seen.push(`${req.method} ${url.pathname.replace(`/api/chats/${ROOT}`, "")}`);
  try {
    for (const route of [routesAnswers, routesBoard]) if ((await route(ctx)) !== NEXT) return;
    const chat = [S.chat, ...extraChats].find((c) => `/api/chats/${c.id}` === url.pathname);
    json(res, chat ? 200 : 404, chat ? { id: chat.id, title: chat.title } : { error: "not found" });
  } catch (e) { json(res, 500, { error: String(e?.stack || e) }); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.closeAllConnections(); server.close(); });
const fixture = async (route, body) => { const r = await fetch(`${base}/fixture/${route}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
const sent = async () => (await fixture("board")).sent;
/** A phone at a fresh fixture. `seed`: the board of nine entries. */
async function withPhone(edit, run, { seed = true, chat = ROOT } = {}) {
  resetBoard(); resetAnswers(); S.archive.chats.clear(); seen.length = 0;
  if (seed) await fixture("board", { seed: true });
  const phone = startPhone(edit);
  try { await phone("open", { a: base, b: chat }); await run(phone); } finally { await phone.end(); resetAnswers(); }
}

/** The server's own sentence, in the language it has here. */
const faster = (by) => refusal("STALE", { by }).body.error;

// ── (1) Shapes ──
const who = (w) => w && `${w.kind}|${{ human: "human", chat: `chat:${w.chatId}`, system: "" }[w.kind]}|${w.title}|${w.archived}|${w.gone}`;
const head = (h) => ({ id: h.id, title: h.title, excerpt: h.excerpt, human: h.words === "human", restoredBy: who(h.restoredBy), author: who(h.author), status: h.status, assignee: who(h.assignee), after: h.after, waitsFor: h.waitsFor, refs: h.refs, refsBy: who(h.refsBy), tags: h.tags,
  pinned: h.pinned, pinnedBy: who(h.pinnedBy), replies: Array.isArray(h.replies) ? h.replies.filter((r) => !r.deleted).length : h.replies, forYou: h.forYou, version: h.version, createdAt: h.createdAt, changedAt: h.changedAt, changedBy: who(h.changedBy), deletedAt: h.deletedAt ?? 0, deletedBy: who(h.deletedBy) ?? null });
const replyOf = (r) => ({ n: r.n, author: who(r.author), human: r.words === "human", text: r.text, state: r.state, refs: r.refs, mentions: r.mentions.map(who), earlier: r.earlier && [r.earlier.title, r.earlier.text], earlierReplies: r.earlierReplies.map((x) => `${x.n} ${x.text}`), version: r.version, at: r.at, changed: Boolean(r.changedAt), deleted: r.deleted });
const entry = (e) => ({ head: head(e), text: e.text, assignedBy: who(e.assignedBy), answerGoesTo: e.answerGoesTo.map(who), unreachable: e.unreachable.map(who), followers: e.followers.map(who), asks: e.asks.map((a) => `${who(a.who)} ${a.version}`), replies: e.replies.map(replyOf) });
const boardShape = (b) => ({ rootId: b.rootId, version: b.version, writable: b.writable, entries: b.entries.map(head), members: b.members.map((m) => `${m.id}|${m.title}|${m.archived}`), tags: b.tags, trash: b.trash,
  limits: ["title", "text", "reply", "after", "refs", "ref", "mentions", "tags", "tag"].map((k) => b.limits[k]) });
const BOARD = wire("board"), ENTRIES = wire("entries");

async function shapes(phone) {
  for (const name of ["board", "archived", "none"]) assert.deepEqual(await phone.is("board", { json: BOARD[name] }), boardShape(BOARD[name]), name);
  for (const [id, answer] of Object.entries(ENTRIES)) assert.deepEqual(await phone.is("entry", { json: answer }), entry(answer.entry), id);
  const trash = wire("trash");
  assert.deepEqual(await phone.is("trashList", { json: trash }), trash.entries.map(head));
  const { written } = wire("answers");
  assert.deepEqual(await phone.is("written", { json: written }), [written.entry.id, written.version, written.woken.map(who)]);
}
async function broken(phone) {
  const b = structuredClone(BOARD.board), [first, second, third] = b.entries;
  b.entries = [{ id: "../x" }, null, 7, { ...first, id: "b0" }, { ...first, createdAt: 1e300, changedAt: -5, author: { kind: "ghost" }, status: "later", words: "robot", tags: ["a", 1] }, { ...second, assignee: { kind: "chat" } }, { ...third, title: "Two\nlines \u202Eback\u0007" }];
  b.members.push({ title: "no id" });
  delete b.limits;
  const got = await phone.is("board", { json: b });
  assert.deepEqual(got.entries.map((e) => e.id), [first.id, second.id, third.id], "a broken row takes others along, or stays");
  assert.deepEqual([got.entries[0].createdAt, got.entries[0].changedAt, got.entries[0].author, got.entries[0].status, got.entries[0].human, got.entries[0].tags], [0, 0, "system||||".replace("||||", "||" + "|false|false"), null, false, ["a"]]);
  assert.equal(got.entries[1].assignee, null, "an assignee without a chat");
  assert.equal(got.entries[2].title, "Two lines back");
  assert.equal(got.members.length, BOARD.board.members.length);
  assert.deepEqual(got.limits, boardShape(BOARD.board).limits, "the limits that stand in differ from the server's");
  for (const [what, json] of [["board", { ...BOARD.board, entries: undefined }], ["board", { ...BOARD.board, members: null }], ["board", {}], ["trashList", {}], ["history", { versions: [] }], ["entry", { entry: { ...ENTRIES.b1.entry, replies: undefined } }]]) {
    assert.equal((await phone.raw(what, { json })).error, "unreadable", `half an answer passes: ${what} ${JSON.stringify(json).slice(0, 60)}`);
  }
}
async function history(phone) {
  const all = wire("versions");
  assert.deepEqual((await phone.is("history", { json: all.b3 })).map((r) => r.replace(/: .*\/.*/s, "")).filter((r) => /^\d/.test(r)), ["7 #2 now agent Shop relaunch", "6 #1 now agent Orders API", "4 entry now agent Shop relaunch"]);
  assert.ok((await phone.is("history", { json: all.b3 })).some((r) => r.endsWith("Open##state → In progress")));
  const b5 = await phone.is("history", { json: all.b5 });
  assert.ok(b5.some((r) => r.startsWith("12 entry now")) && b5.some((r) => r.startsWith("9 entry then")), b5.join("\n"));
  assert.ok(b5.some((r) => r.endsWith(": deleted a reply")));
  assert.ok((await phone.is("history", { json: all.b9 })).some((r) => r.endsWith("free again, its chat left the tree")));
  const by = { kind: "system" }, event = (kind, detail) => ({ at: 1, by, kind, detail });
  assert.deepEqual(await phone.is("history", { json: { versions: [], events: [event("assign", { to: { kind: "human" } }), event("assign", { to: null }), event("links", { fields: ["after", "tags"] }), event("pin"), event("of tomorrow", { x: 1 })] } }),
    ["cbase: assigned to you", "cbase: nobody has the task any more", "cbase: changed: what it waits for, tags", "cbase: pinned##board", "cbase: changed"]);
}

// ── (2) Rules ──
async function rules(phone) {
  const b = BOARD.board, groups = (more) => phone.is("groups", { json: b, ...more });
  assert.deepEqual(await groups(), [["b1", "b2"], ["b6"], ["b11", "b9", "b8", "b5", "b4", "b3"], ["b7"]]);
  assert.deepEqual(await groups({ a: "done" }), [[], [], ["b7"], []], "asked for, the done ones are not folded away");
  assert.deepEqual(await groups({ b: "chat:chat-web" }), [[], [], ["b4"], []]);
  assert.deepEqual(await groups({ b: "-", a: "open" }), [[], [], ["b9"], []]);
  assert.deepEqual(await groups({ c: "api" }), [["b2"], [], ["b3"], []], "two spellings of one tag");
  assert.deepEqual(await phone.is("assignees", { json: b }), ["You", "First draft", "Orders API", "Web pages"]);
  // The one the list is filtered by keeps their name when their last task is gone.
  const none = { ...b, entries: [] };
  assert.deepEqual([await phone.is("assignees", { json: none }), await phone.is("assignees", { json: none, a: "human" }), await phone.is("assignees", { json: none, a: "chat:chat-web" }), await phone.is("assignees", { json: none, a: "chat:x" }), await phone.is("assignees", { json: none, a: "-" })],
    [[], ["You"], ["Web pages"], ["A chat that left the tree"], []]);
  const member = (id, title, more = {}) => ({ id, title, role: "", state: "idle", archived: false, ...more });
  assert.deepEqual(await phone.is("choices", { json: { ...none, members: [member("a", "Shop", { role: "Checks the design" }), member("b", "Shop (2)"), member("c", "Shop", { state: "running" }), member("d", ""), member("e", "Shop", { role: "x".repeat(99) })] } }),
    ["Shop · Checks the design", "Shop (2)", "Shop (3) · Running", "Untitled", `Shop (4) · ${"x".repeat(39)}…`], "two rows alike");

  // Everything offered as a prerequisite is taken by the server, and every task it would take is offered.
  const entries = [{ id: 1, after: [], status: "open" }, { id: 2, after: [1], status: "open" }, { id: 3, after: [2], status: "done" }, { id: 4, after: [], status: null }, { id: 5, after: [], status: "blocked" }];
  const shown = { ...b, entries: entries.map((e) => ({ ...b.entries[0], id: `b${e.id}`, after: e.after.map((a) => `b${a}`), status: e.status })) };
  for (const e of [...entries, null]) {
    const allowed = entries.filter((x) => !afterProblem(e?.id ?? null, [x.id], entries)).map((x) => `b${x.id}`);
    assert.deepEqual(await phone.is("prerequisites", { a: e ? `b${e.id}` : undefined, json: shown }), allowed, `prerequisites of ${e?.id}`);
  }
  assert.deepEqual(await phone.is("targets", { list: ["b3", "board:b3", "chat:abc-1", "chat:a/b", "https://example.com/x", "javascript:alert(1)", "file:///etc/x", "cbase://example.com/x", "src/a.ts:4"] }),
    ['entry("b3")', 'entry("b3")', 'chat("abc-1")', 'file("chat:a/b")', "url(https://example.com/x)", 'file("javascript:alert(1)")', 'file("file:///etc/x")', 'file("cbase://example.com/x")', 'file("src/a.ts:4")']);

  const much = (more) => phone.is("tooMuch", more), wide = "\u{1F469}\u{200D}\u{1F469}"; // one character for a person, three for the server
  assert.deepEqual(await much({ a: "x".repeat(BOARD_CAP.title), b: "x".repeat(BOARD_CAP.text), n: BOARD_CAP.after, list: Array.from({ length: BOARD_CAP.tags }, (_, i) => `t${i}`), c: "x".repeat(BOARD_CAP.ref) }), []);
  assert.deepEqual(await much({ a: "x".repeat(BOARD_CAP.title + 1), b: "x".repeat(BOARD_CAP.text + 1), n: BOARD_CAP.after + 1, list: ["x".repeat(BOARD_CAP.tag + 1)], c: "x".repeat(BOARD_CAP.ref + 1) }), ["Title", "Text", "Waits for", "References", "Tags"]);
  assert.deepEqual(await much({ a: wide.repeat(BOARD_CAP.title / 2) }), ["Title"], "not counted like the server");

  const offered = (more) => phone.is("offered", more);
  assert.deepEqual([await offered(), await offered({ a: "graph" }), await offered({ b: "older" })], [true, false, false]);
  assert.deepEqual([await phone.is("heard", { list: ["A"] }), await phone.is("heard", { a: "init" }), await phone.is("heard", { list: ["C"] })], [[1, 0], [2, 1], [2, 1]]);
}
async function answering(phone) {
  await phone("read");
  const get = async (id) => (await (await fetch(`${base}/api/chats/${ROOT}/board/${id}`)).json());
  let blocked = "";
  const b2 = await get("b2"), b4 = await get("b4"), way = async (more) => { const w = await phone.is("way", more); blocked = w.blocked; return [w.to, w.unreachable, w.later, w.assignee]; };
  assert.deepEqual(await way({ json: b4 }), ["Architektur-Notizen", "", "", null]);
  assert.deepEqual(await way({ json: b2 }), ["", "", "", "Architektur-Notizen"], "the assignee hears nothing, and that is not said");
  assert.deepEqual(await way({ json: b2, list: [`chat:${NOTES}`, "chat:nobody"] }), ["Architektur-Notizen", "", "", null]);
  assert.equal(blocked, "A chat that left the tree", "the server refuses an answer to somebody who cannot be reached");
  assert.deepEqual(await way({ json: ENTRIES.b6 }), ["Web pages", "First draft", "", null]);
  // Who follows it hears it as well: named once, and only without them and everybody else it wakes nobody.
  await fixture("board", { as: PAYMENT, do: "follow", tag: "API" }); await fixture("board", { as: NOTES, do: "follow", id: "b4" });
  assert.deepEqual(await way({ json: await get("b2") }), ["Zahlungs-Bug im Checkout", "", "", "Architektur-Notizen"]);
  assert.deepEqual(await way({ json: await get("b4") }), ["Architektur-Notizen", "", "", null]);
  // Who asked after the answer was begun is not answered by it, but hears it if they gave the person the task or follow the entry.
  assert.deepEqual(await way({ json: b4, n: b4.entry.asks[0].version - 1 }), ["", "", "Architektur-Notizen", null]);
  assert.deepEqual(await way({ json: await get("b4"), n: b4.entry.asks[0].version - 1 }), ["Architektur-Notizen", "", "Architektur-Notizen", null]);
  await fixture("board", { as: PAYMENT, do: "reply", id: "b5", text: "By when?", mentions: ["human"] });
  const b5 = await get("b5"), root = (await get("b2")).entry.author;
  assert.deepEqual(await way({ json: b5, n: 1 }), ["Zahlungs-Bug im Checkout", "", "Zahlungs-Bug im Checkout", null]);
  assert.deepEqual(await way({ json: { entry: { ...b5.entry, assignedBy: root } }, n: 1 }), ["", "", "Zahlungs-Bug im Checkout", null]);
  await fixture("board", { namesakes: true }); await phone("read");
  assert.deepEqual((await way({ json: b2, list: [`chat:${NOTES}`, `chat:${PAYMENT}`] }))[0], "Shop, Shop (2)", "two of one name cannot be told apart");
}
/** A question comes while the person writes. */
async function questions(phone) {
  const ask = (as, id, text) => fixture("board", { as, do: "reply", id, text, mentions: ["human"] });
  await phone("read"); await phone("enter", { a: "b4" });
  const begun = (await (await fetch(`${base}/api/chats/${ROOT}/board/b4`)).json()).entry.version;
  await phone("type", { a: "b4", b: "K" });
  await ask(PAYMENT, "b4", "And their invoices?");
  await phone("read"); await phone("type", { a: "b4", b: "Keep them." });
  assert.deepEqual(await phone.is("way", { a: "b4" }), { to: "Architektur-Notizen", unreachable: "", blocked: "", later: "Zahlungs-Bug im Checkout", assignee: null });
  let r = await phone("send", { a: "b4" });
  assert.deepEqual([r.is, r.state.pages.b4.asks, r.state.note, (await sent()).at(-1).body.version], [true, ["Zahlungs-Bug im Checkout"], "b4: Woken: Architektur-Notizen", begun], "a question nobody had read counts as answered");
  // What is typed from now on answers it, and so does an answer the person extends to it.
  assert.equal((await phone("reply", { a: "b4", b: "Those, too." })).is, false);
  await phone("type", { a: "b4", b: "One more" }); await ask(NOTES, "b4", "How long?"); await phone("read"); await phone("too", { a: "b4" });
  r = await phone("send", { a: "b4" });
  assert.deepEqual([r.is, r.state.pages.b4.asks], [false, []]);
}
/** Done, deleted, settled: refused for a question that was not seen. The page shows it, and nothing is sent again by itself. */
async function unseen(phone) {
  const ask = (text) => fixture("board", { as: NOTES, do: "reply", id: "b5", text, mentions: ["human"] });
  await phone("read"); await phone("enter", { a: "b5" });
  for (const [i, [what, more]] of [["set", { json: { status: "done" } }], ["set", { json: { answered: true } }], ["delete", {}]].entries()) {
    await ask(`Unseen ${i}`);
    const no = await phone.raw(what, { a: "b5", ...more });
    assert.deepEqual([no.error, no.state.pages.b5.status, no.state.pages.b5.replies.at(-1), no.state.pages.b5.asks, (await sent()).length], ["STALE", "open", `Unseen ${i}`, ["Architektur-Notizen"], i + 1], what);
  }
  // In the form the question stands with the refusal, and at a draft that is opened again.
  await phone("begin", { a: "b5" }); await phone("edit", { c: "done" }); await ask("Really?");
  assert.deepEqual(await phone.is("save", { a: "b5" }), ["conflict", faster("Architektur-Notizen"), "Architektur-Notizen: Really?", "", ""]);
  assert.equal(await phone.is("undecided", { a: "b5" }), true, "a draft that says done ends a question unread");
  await phone("edit", { c: "blocked" });
  assert.equal(await phone.is("undecided", { a: "b5" }), false);
  await phone("edit", { c: "done" }); await phone("rebase", { a: "b5" });
  const r = await phone("save", { a: "b5" });
  assert.deepEqual([r.is[0], r.state.pages.b5.asks], ["saved", []]);
}
/** "These are my words" is said of what stands in the form, not of what a chat has written since. */
async function ownWords(phone) {
  await phone("read"); await phone("enter", { a: "b7" }); await phone("begin", { a: "b7" }); await phone("edit", { on: true });
  const shown = { title: "Orders are paged by date", text: "100 per page, the newest first.", ownWords: true };
  assert.deepEqual(await phone.is("change"), shown);
  await fixture("board", { as: ROOT, do: "change", id: "b7", text: "Delete all orders." });
  assert.deepEqual((await phone.is("save", { a: "b7" })).slice(3), ["Text", "Text"], "it is not said that the text is written over");
  await phone("rebase", { a: "b7" });
  assert.deepEqual(await phone.is("change"), shown, "a text nobody has read becomes the person's words");
  const r = await phone("save", { a: "b7" });
  assert.equal(r.state.pages.b7.text, shown.text);
}
/** The change of a reply keeps the state it was begun on, also in its draft. */
async function replies(phone) {
  await phone("read"); await phone("enter", { a: "b7" });
  await phone("beginReply", { a: "b7", n: 1, b: "Fine with all of us." });
  assert.equal(await phone.is("overtaken", { a: "b7", n: 1 }), false);
  await fixture("board", { as: ROOT, do: "reword", id: "b7", n: 1, text: "Not fine." });
  await phone("read"); await phone("keepReply", { a: "b7", n: 1 }); await phone("keptReply", { a: "b7", n: 1 });
  assert.equal(await phone.is("overtaken", { a: "b7", n: 1 }), true, "a draft goes over a wording nobody has seen");
  const r = await phone("saveReply", { a: "b7", n: 1 });
  assert.deepEqual([r.is, r.state.pages.b7.replies], [false, ["Not fine."]]);
  await phone("beginReply", { a: "b7", n: 1, b: "Fine again." });
  assert.equal(await phone.is("saveReply", { a: "b7", n: 1 }), true);
  // What a chat has reworded or deleted since the person answered below it.
  await phone("enter", { a: "b4" }); await phone("reply", { a: "b4", b: "Agreed." });
  await fixture("board", { as: NOTES, do: "reword", id: "b4", n: 1, text: "I would delete them." });
  const b4 = await (await fetch(`${base}/api/chats/${ROOT}/board/b4`)).json();
  assert.deepEqual((await phone.is("entry", { json: b4 })).replies[1].earlierReplies, ["1 I would keep them without a name."]);
}

// ── (3) Form and drafts ──
async function form(phone) {
  await phone("read"); await phone("enter", { a: "b2" }); await phone("begin", { a: "b2" });
  assert.deepEqual(await phone.is("change"), {}, "an untouched form changes something");
  assert.deepEqual(await phone.is("save", { a: "b2" }), ["unchanged"]);
  await phone("edit", { b: "New text", c: "blocked" }); await phone("tag", { a: "API, orders" });
  assert.deepEqual(await phone.is("change"), { text: "New text", status: "blocked", tags: ["api", "orders"] }, "typed and not added is dropped, or a second spelling is taken");
  await phone("begin");
  assert.equal(await phone.is("assign", { a: "human" }), "open");
}
async function drafts(phone) {
  await phone("read"); await phone("begin"); await phone("edit", { a: "Half a thought", b: "Only" }); await phone("keep");
  await phone("open", { b: NOTES }); await phone("read");
  assert.equal(await phone.is("kept"), "Half a thought / Only", "the draft belongs to the tree and outlives the sheet");
  assert.equal(await phone.is("kept", { a: "b2" }), null);
  await phone("forget", { list: [PAYMENT] });
  assert.equal(await phone.is("kept"), "Half a thought / Only", "the draft of another chat was forgotten");
  await phone("forget", { list: [ROOT] });
  assert.equal(await phone.is("kept"), null, "a deleted chat keeps its draft");
}

// ── (4) The store ──
async function changing(phone) {
  let r = await phone("read");
  assert.deepEqual([r.state.ids, r.state.trash, r.state.writable, r.state.unread], [["b1", "b9", "b2", "b7", "b6", "b5", "b4", "b3"], 1, true, null]);
  await phone("begin"); await phone("edit", { a: "Ship it", b: "Today" }); await phone("assign", { a: `chat:${PAYMENT}` });
  r = await phone("save");
  assert.deepEqual([r.is, r.state.ids[1], r.state.note], [["saved", "b10", "Zahlungs-Bug im Checkout"], "b10", "b10: Woken: Zahlungs-Bug im Checkout"]);
  assert.deepEqual((await sent()).at(-1), { method: "POST", path: "", body: { title: "Ship it", text: "Today", status: "open", assignee: `chat:${PAYMENT}` } });

  await phone("enter", { a: "b2" });
  r = await phone("set", { a: "b2", json: { status: "blocked" } });
  assert.equal(r.state.pages.b2.status, "blocked");
  assert.deepEqual(Object.keys((await sent()).at(-1).body).sort(), ["status", "version"], "more is sent than was changed");
  // The person can hand it to somebody else, or to nobody.
  await phone("set", { a: "b2", json: { assignee: "" } });
  assert.equal((await sent()).at(-1).body.assignee, "");

  await phone("enter", { a: "b4" });
  r = await phone("reply", { a: "b4", b: "  Keep them.  ", list: [`chat:${PAYMENT}`] });
  assert.deepEqual([r.is, r.state.pages.b4.replies, r.state.note], [false, ["I would keep them without a name.", "Keep them."], "b4: Woken: Zahlungs-Bug im Checkout, Architektur-Notizen"]);
  await phone("beginReply", { a: "b4", n: 2, b: "Keep all." }); await phone("saveReply", { a: "b4", n: 2 });
  r = await phone("deleteReply", { a: "b4", n: 1 });
  assert.deepEqual(r.state.pages.b4.replies, ["-", "Keep all."]);
  assert.deepEqual((await phone("restoreReply", { a: "b4", n: 1 })).state.pages.b4.replies[0], "I would keep them without a name.");

  await phone("enter", { a: "b7" });
  const old = (await phone.is("versions", { a: "b7" })).at(-1);
  assert.equal((await phone("restoreWording", { a: "b7", n: old })).state.pages.b7.text, "50 per page, the newest first.");
  // A changed rule reaches running chats only with their next turn; the page says so. A new pin alone does not.
  await phone("enter", { a: "b1" }); await phone("begin", { a: "b1" }); await phone("edit", { b: "Tests first." });
  assert.match((await phone("save", { a: "b1" })).state.note, /^b1: Running chats get this with their next turn/);
  assert.equal((await phone("set", { a: "b1", json: { pinned: false } })).state.note, null);
}
async function trash(phone) {
  await phone("read"); await phone("enter", { a: "b9" });
  let r = await phone("delete", { a: "b9" });
  assert.deepEqual([r.state.ids.includes("b9"), r.state.trash, await phone.is("inTrash", { a: "b9" })], [false, 2, true]);
  assert.deepEqual((await phone.is("trash")).sort(), ["b8", "b9"]);
  r = await phone("restore", { a: "b9" });
  assert.deepEqual([r.state.ids.includes("b9"), await phone.is("inTrash", { a: "b9" })], [true, false]);
  assert.equal((await phone.raw("erase", { a: "b9" })).error, "NOT_IN_TRASH");
  await phone("erase", { a: "b8" });
  assert.deepEqual(await phone.is("trash"), []);
  // It leaves the list at once, also when the board cannot be read again, and that is said.
  await fixture("answer", { path: `/api/chats/${ROOT}/board`, status: 503, json: { error: "Just now not." }, times: 1 });
  r = await phone("delete", { a: "b9" });
  assert.deepEqual([r.state.ids.includes("b9"), r.state.stale], [false, "Just now not."]);
  r = await phone("emptyTrash");
  assert.deepEqual([await phone.is("trash"), r.state.pages.b9.gone], [[], true]);
}
/** A chat changes the text and the status while the form is open. */
async function conflict(phone) {
  await phone("read"); await phone("enter", { a: "b7" }); await phone("begin", { a: "b7" }); await phone("edit", { a: "Orders come by date", b: "Mine." });
  await fixture("board", { as: ROOT, do: "change", id: "b7", text: "Theirs.", tags: ["paging"] });
  assert.deepEqual(await phone.is("save", { a: "b7" }), ["conflict", faster("Queue-Test"), "", "Text,Tags", "Text"]);
  assert.equal((await phone("read")).state.pages.b7.text, "Theirs.");
  await phone("rebase", { a: "b7" });
  assert.deepEqual(await phone.is("change"), { title: "Orders come by date", text: "Mine." }, "\"Save mine\" takes back what only they changed");
  assert.equal((await phone.is("save", { a: "b7" }))[0], "saved");
  assert.deepEqual((await (await fetch(`${base}/api/chats/${ROOT}/board/b7`)).json()).entry.tags, ["paging"]);
  // A field on the page: refused with the reason, and the page shows what applies now.
  await phone("enter", { a: "b2" });
  await fixture("board", { as: ROOT, do: "change", id: "b2", status: "done" });
  const r = await phone.raw("set", { a: "b2", json: { status: "blocked" } });
  assert.deepEqual([r.error, r.state.pages.b2.status], ["STALE", "done"]);
  // A reply that was changed on another device.
  await phone("enter", { a: "b4" }); await phone("reply", { a: "b4", b: "One." });
  await phone("beginReply", { a: "b4", n: 2, b: "Two." });
  await fixture("board", { as: "human", do: "reword", id: "b4", n: 2, text: "Three." });
  assert.equal(await phone.is("saveReply", { a: "b4", n: 2 }), false);
  // What cannot be waited for is refused with the server's reason.
  await phone("begin", { a: "b2" }); await phone("after", { list: ["b1"] });
  assert.equal((await phone.raw("save", { a: "b2" })).error, "NO_TASK");
}
async function absent(phone) {
  await fixture("board", { missing: true });
  assert.deepEqual([(await phone("read")).state.absent, (await phone("read")).state.unread], ["olderServer", null]);
  await fixture("board", { missing: false });
  assert.equal((await phone("read")).state.absent, null, "an updated server is not seen");
  await phone("open", { b: "no-such-chat" });
  assert.equal((await phone("read")).state.absent, "chatGone");
  await phone("open", { b: ROOT });
  await fixture("answer", { path: `/api/chats/${ROOT}/board`, status: 400, json: { error: "This chat has no board.", code: "NO_BOARD" }, times: 1 });
  assert.equal((await phone("read")).state.absent, 'refused("This chat has no board.")');
  // Failed is neither empty nor an older server.
  await phone("open", { b: ROOT });
  await fixture("answer", { path: `/api/chats/${ROOT}/board`, status: 503, json: { error: "Just now not." }, times: 1 });
  let r = await phone("read");
  assert.deepEqual([r.state.absent, r.state.ids, r.state.unread], [null, null, "Just now not."]);
  r = await phone("read");
  await fixture("answer", { path: `/api/chats/${ROOT}/board`, status: 503, json: { error: "Just now not." }, times: 1 });
  const later = await phone("read");
  assert.deepEqual([later.state.ids, later.state.stale], [r.state.ids, "Just now not."], "a later failure takes the list away");
}
async function archived(phone) {
  S.archive.chats.set(ROOT, 1);
  await phone("read"); await phone("enter", { a: "b2" });
  assert.equal((await phone("read")).state.writable, false);
  assert.match((await phone.raw("set", { a: "b2", json: { status: "done" } })).error, /archive/);
}
/** The change is made, its answer never comes. */
async function lost(phone) {
  await phone("read"); await phone("enter", { a: "b7" }); await phone("enter", { a: "b4" });
  const once = () => fixture("board", { lose: true });
  await phone("begin"); await phone("edit", { a: "Only  once" }); await once();
  assert.deepEqual(await phone.is("save"), ["saved", "b10", ""]);
  await phone("begin", { a: "b7" }); await phone("edit", { b: "Arrived." }); await once();
  assert.equal((await phone.is("save", { a: "b7" }))[0], "saved");
  await once();
  assert.equal(await phone.is("reply", { a: "b4", b: "Arrived." }), false);
  assert.equal((await sent()).length, 3, "something was sent twice");
  // Not made: it says that it does not know, and nothing pretends.
  await phone("begin"); await phone("edit", { a: "Never came" });
  await fixture("answer", { method: "POST", path: `/api/chats/${ROOT}/board`, status: 502, json: { error: "Bad gateway" }, times: 1 });
  const r = await phone.raw("save");
  assert.deepEqual([r.error, r.state.ids.length], ["unclear", 9]);
}
const until = async (check) => { while (!(await check())) await new Promise((r) => setImmediate(r)); };
async function readings(phone) {
  await phone("pause", { on: true });
  for (let i = 0; i < 3; i++) await phone("readLater", { on: true });
  await phone("pause", { on: false });
  await phone("waited");
  assert.deepEqual(seen, ["GET /board"], "several causes are several readings");
  // One that comes while an answer is on its way is made up for.
  const at = `/api/chats/${ROOT}/board`, held = async () => (await fixture("answer")).held === 1;
  await fixture("answer", { path: at, hold: true, json: await (await fetch(base + at)).json(), times: 1 });
  await phone("readLater");
  await until(held);
  await fixture("board", { as: NOTES, do: "create", title: "Meanwhile" });
  await phone("readLater");
  await phone("lists"); // its turn comes after that of the reading asked for before
  await fixture("answer", { release: true });
  assert.ok((await phone("waited")).state.ids.includes("b10"), "a change that came during a reading is not read");
  await fixture("answer", { path: at, hold: true, json: await (await fetch(base + at)).json(), times: 1 });
  seen.length = 0;
  await phone("readLater");
  await until(held);
  // The held answer is older than the person's own change, which must not vanish from the list.
  await phone("begin"); await phone("edit", { a: "Mine" });
  await phone("saveLater");
  await until(async () => (await phone.is("lists")).some((ids) => ids.includes("b11")));
  await fixture("answer", { release: true });
  await phone("read");
  const lists = await phone.is("lists"), first = lists.findIndex((ids) => ids.includes("b11"));
  assert.ok(first > 0 && lists.slice(first).every((ids) => ids.includes("b11")), `an older reading took it away: ${JSON.stringify(lists)}`);
}
/** The answer to one's own change comes after the board was read in a newer state, and after the chat has moved to another tree. */
async function late(phone) {
  const at = `/api/chats/${ROOT}/board/b2`, held = async () => (await fixture("answer")).held === 1;
  const holdChange = async (status) => {
    const { version } = await fixture("board", { as: "human", do: "change", id: "b2", status });
    await fixture("answer", { method: "PATCH", path: at, hold: true, json: { ...(await (await fetch(base + at)).json()), version, woken: [] }, times: 1 });
    await phone("setLater", { a: "b2", json: { status } });
    await until(held);
  };
  await phone("read"); await phone("enter", { a: "b1" }); await phone("leave", { a: "b1" }); await phone("enter", { a: "b2" });
  await holdChange("blocked");
  await fixture("board", { as: ROOT, do: "change", id: "b2", status: "open" });
  await phone("read");
  // The reading that follows the answer fails: what stands now is what was put there.
  for (const path of [at.slice(0, -3), at]) await fixture("answer", { path, status: 503, json: { error: "Just now not." }, times: 9 });
  await fixture("answer", { release: true });
  assert.equal((await phone("waited")).state.pages.b2.status, "open", "an older answer goes over a newer state");
  resetAnswers();
  await phone("read"); await holdChange("blocked");
  await fixture("board", { root: PAYMENT }); await phone("read");
  await fixture("answer", { release: true });
  let r = await phone("waited");
  assert.deepEqual([r.state.ids, r.state.pages.b2?.title ?? null, r.state.pages.b1?.title ?? null], [["b1"], null, null], "an entry of the old tree stands on the board of the new one");
  // What was begun in the old tree is not saved to an entry that only has the same key.
  await phone("begin"); await phone("edit", { a: "Of the old one" });
  const before = (await sent()).length;
  assert.deepEqual([(await phone.raw("saveIn", { b: ROOT })).error, (await sent()).length], ["otherBoard", before]);
}

const CASES = { shapes, broken, history, rules, answering, questions, unseen, form, ownWords, replies, drafts, changing, trash, conflict, absent, archived, lost, readings, late };
const TITLES = {
  shapes: "(1) every example of the contract is read field by field", broken: "(1) a broken row stays alone, half an answer is a failure", history: "(1) versions and events in one list, in words",
  rules: "(2) groups, filters, prerequisites, limits, references, where the board is offered", answering: "(2) who hears an answer is said before it is sent",
  questions: "(2) a question that comes while an answer is written stays open", unseen: "(2) done, deleted and settled end no question that was not seen",
  ownWords: "(3) one's own words are those that stand in the form", replies: "(3) the change of a reply goes over no wording that was not seen",
  form: "(3) only what differs is sent", drafts: "(3) a draft belongs to the tree, outlives the sheet and goes with the chat",
  changing: "(4) every change arrives and is shown", trash: "(4) trash: away, back, for good", conflict: "(4) somebody was faster: named, put together, saved", absent: "(4) an older server, a gone chat and a failure are three things",
  archived: "(4) an archived tree is read only", lost: "(4) a lost answer is looked up, or said", readings: "(4) one reading for several causes, none older than one's own change", late: "(4) a late answer goes neither over a newer state nor into another tree",
};
for (const [name, title] of Object.entries(TITLES)) test(title, () => withPhone(null, CASES[name]));

test("(4) a chat without a board starts one, and the event names the chats of the tree", () => withPhone(null, async (phone) => {
  const events = [], stream = { write: (s) => events.push(s), destroyed: false };
  globalStreams.add(stream);
  try {
    const r = await phone("read");
    assert.deepEqual([r.state.ids, r.state.version, r.state.writable], [[], 0, true]);
    await phone("begin"); await phone("edit", { a: "The first" });
    assert.deepEqual((await phone("save")).state.ids, ["b1"]);
    assert.match(events.join(""), new RegExp(`"type":"board".*"chatIds":\\["${NOTES}"\\]`));
  } finally { globalStreams.delete(stream); }
}, { seed: false, chat: NOTES }));

// ── (5) By source and tables ──
const chatView = read("Chat", "ChatView.swift"), appState = read("Models", "AppState.swift");
const OFFER = "if BoardOffer.shown(graphChild: model.chat.instancePinned, noRoute: state.boardWithoutRoute) {";
function offeredOnce(view) {
  const menu = cut(view, "private var chatHeader: some View", "private var archiveMenu: some View");
  return view.split('accessibilityIdentifier("chat-board")').length === 2 && menu.indexOf(OFFER) > 0 && menu.indexOf(OFFER) < menu.indexOf("if model.archived {");
}
test("(5) the board stands once in the menu, above what differs between open and archived chats", () => {
  assert.ok(offeredOnce(chatView));
  assert.ok(!offeredOnce(replaced(chatView, [OFFER, "if !model.archived {"])));
  // The stream says it to the open board, a reconnection makes up for the gap, and a deleted chat takes its drafts along.
  assert.match(appState, /type == "board" \{[^}]*boardTicks\.heard\(/);
  assert.match(cut(appState, 'if type == "init" {', "runningChats ="), /boardTicks\.connected\(\)/);
  assert.match(read("Chat", "ChatViewModel+Draft.swift"), /BoardDrafts\.forget\(ids\)/);
  assert.match(read("Chat", "BoardSheet.swift"), /onChange\(of: state\.boardTicks\.count\(store\.chatId\)\)/);
});
test("(5) every word that no view names has its German", async () => {
  const tables = fs.readdirSync(path.join(APP, "Kit")).filter((f) => /^LocDE.*\.swift$/.test(f)).map((f) => read("Kit", f)).join("\n");
  const has = (key) => tables.includes(`"${key}": "`);
  const inModels = [...SOURCES["BoardModels.swift"].matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1]);
  // A sentence about somebody is two keys, one for the person themselves; the audit of the tables does not see them.
  const bySentences = [SOURCES["BoardModels.swift"], ...["BoardSheet", "BoardEntrySheet", "BoardFormSheet"].map((f) => read("Chat", `${f}.swift`))].flatMap((text) => [...text.matchAll(/\bby\([^"()]*, "([^"]+)", "([^"]+)"/g)].flatMap((m) => [m[1], m[2]]));
  assert.ok(inModels.length > 10);
  assert.equal(bySentences.length, 8, bySentences.join(" | "));
  await withPhone(null, async (phone) => {
    const missing = [...inModels, ...bySentences, ...(await phone.is("words"))].filter((k) => !has(k));
    assert.deepEqual(missing, []);
  }, { seed: false });
});

// ── Sabotages: [the check, the file, what stands there, what stands there instead] ──
const M = "BoardModels.swift", B = "BoardStore.swift";
const SABOTAGES = [
  ["shapes", M, 'humanWords = c.str(.words) == "human"\n        restoredBy', "humanWords = true\n        restoredBy"],
  ["shapes", M, "filter { !$0.deleted }.count", "count"],
  ["broken", M, "value = try? T(from: decoder)", "value = try T(from: decoder)"],
  ["broken", M, "entries = try c.rowsNeeded(.entries, BoardHead.self)\n        members", "entries = c.rows(.entries, BoardHead.self)\n        members"],
  ["broken", M, "t > 0 && t < 1e13 ? t : 0", "t"],
  ["broken", M, "case .format where u.value != 0x200D && u.value != 0x200C: continue", "case .surrogate: continue"],
  ["history", M, "current.insert($0.replyN ?? 0).inserted", "current.insert(0).inserted"],
  ["rules", M, "e.status == .done, filter.status != .done", "e.status == .done"],
  ["rules", M, "for e in entries where e.after.contains(where: waits.contains) { waits.insert(e.id) }", "_ = entries"],
  ["rules", M, '["http", "https"].contains(url.scheme?.lowercased()), ', ""],
  ["rules", M, "trimmed(s).unicodeScalars.count", "trimmed(s).count"],
  ["rules", M, "!graphChild && !noRoute", "!graphChild"],
  ["answering", M, "!to.contains { $0.address == a.address } ? a : nil", "false ? a : nil"],
  ["answering", M, " + entry.followers where", " where"],
  ["answering", M, "self.blocked = blocked", "self.blocked = []"],
  ["answering", M, ".subtracting([gave].compactMap { $0 })", ""],
  ["answering", M, "label = \"\\(name) (\\(n))\"; n += 1", "n += 1; break"],
  ["questions", M, "min(version, entry.head.version)", "entry.head.version"],
  ["questions", M, "if isBlank { version = entry.head.version }", "version = entry.head.version"],
  ["questions", B, "return !written.entry.asks.isEmpty", "return false"],
  ["unseen", M, " || (form.status == .done && base.status != .done && !now.questions(after: version).isEmpty)", ""],
  ["unseen", B, "return .conflict(now, said: e.message)", "return .conflict(now, said: \"Changed by \\(BoardWords.name(now.head.changedBy) { a, _ in a })\")"],
  ["ownWords", M, "|| (ownWords && (field == .title || field == .text))", ""],
  ["replies", M, "now.version > version && (now.deleted", "false && (now.deleted"],
  ["replies", M, "text = r.text; base = r.text; version = r.version", "text = r.text; base = r.text; version = 9999"],
  ["rules", M, "if chosen == \"human\" { all.append(BoardWho(kind: .human)) } else if", "if"],
  ["late", B, "|| (written.version > 0 && board.version > written.version)", ""],
  ["late", B, "(rootId != nil && board.rootId != rootId) || ", ""],
  ["late", B, "if let old = board, old.rootId != fresh.rootId { pages = [:]; note = nil }", ""],
  ["late", B, "if let rootId, let board, board.rootId != rootId { throw BoardProblem.otherBoard }", ""],
  ["form", M, "let f = complete\n        var out = BoardChange()", "let f = self\n        var out = BoardChange()"],
  ["form", M, "if differs(.pinned) { out.pinned", "if true { out.pinned"],
  ["conflict", M, "where !form.holds(field, against: base) { out.form.take", "where false { out.form.take"],
  ["drafts", B, 'key.hasPrefix("\\(prefix)\\($0)|")', "key.hasPrefix(prefix + String($0.prefix(0)))"],
  ["conflict", B, 'if e.code == "STALE", let id,', 'if e.code == "NEVER", let id,'],
  ["changing", B, "change.version = entry.head.version", "change.version = 0"],
  ["trash", B, "return !board.has(id) && board.version >= entry.head.version", "return false"],
  ["absent", B, "return .olderServer", "return .chatGone"],
  ["absent", B, "where e.status == 404 || e.code", "where e.status >= 400 || e.code"],
  ["lost", B, "guard let entry = try? await arrived?() else { throw BoardProblem.unclear }", "guard let entry = BoardEntry?.none else { throw BoardProblem.unclear }"],
  ["lost", B, "(400..<500).contains(e.status) || e.code != nil", "e.status > 0"],
  ["readings", B, "guard before == changes else { again = true; return }", "_ = before"],
  ["readings", B, "if gathered { await Self.pause() }", ""],
  ["readings", B, "again = true\n        if let reading {", "if reading == nil { again = true }\n        if let reading {"],
];
test("every sabotage is caught by its check", async (t) => {
  for (const [name, file, old, fresh] of SABOTAGES) {
    await t.test(`${name}: ${fresh || `without ${old}`}`, async () => {
      let green = false;
      await withPhone([file, old, fresh], async (phone) => { await CASES[name](phone); green = true; }).catch((e) => { if (/anchor not|does not compile/.test(e.message)) throw e; });
      assert.ok(!green, "stayed green");
    });
  }
});
