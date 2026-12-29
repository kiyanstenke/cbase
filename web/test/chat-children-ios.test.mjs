// Child chats on iOS: the rules without the views, COMPILED out of the app's sources (lib/swift-run.mjs); the shapes and words against the web.
//   (1) Models/ChatTreeModels.swift: a report, a tree, the sign of a row and the word of a member are what lib/api/chat-tree.ts and
//       lib/chat-report.ts make of the same JSON; Models/Models.swift `Chat`: an older server and unknown values leave the chat readable
//   (2) Chat/ChatFamily.swift: which chat is asked for its tree; not read is not "none"; an older server has no section; rows stay when a
//       later reading fails; several causes at once are one reading
//   (3) Settings/TreeWakeNoticeSection.swift: only 0 to 500 is sent, the last number arrives last, a refused one goes back
//   (4) by source: the chat lists show the sign and are read again when the server says so, a tap on a member closes the sheet first, a
//       refused role leaves the form open; every word has its German, the same as on the web
//   (1b) the team of a chat: the answer is read, and "take out" sends `parentId: null` (an encoder leaves a nil out by itself, and the server refuses a change without the field)
// Counter-tests: each sabotage (on a copy) is caught by its check. In the app: `ChildChatsUITests`. The cards: agents-message-binding.test.mjs.
// macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/chat-children-ios.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bundle } from "./fixtures/component-bench.mjs";
import { caught, cut, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JSON_FILES = { "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift") };
const MODELS = read("Models", "ChatTreeModels.swift");
const CHAT = `import Foundation\nstruct ChatJob: Codable, Hashable, Sendable {}\n${cut(read("Models", "Models.swift"), "struct Chat: Codable", "\n}\n")}\n}\n`;
const main = (body) => `import Foundation\nvar out: [String: String] = [:]\n@MainActor func run() async throws {\n${body}\n}\ntry await run()\nprint(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)\n`;
const swiftText = (v) => JSON.stringify(typeof v === "string" ? v : JSON.stringify(v)).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}");

// ── (1) Shapes and words ──
const REPORTS = [
  ...["working", "done", "blocked", "question", "error", "stopped"].map((state) => ({ state, text: `T ${state}`, refs: ["a.md", "b"], at: 5 })),
  { state: "of tomorrow", text: "x" }, { text: "no state" }, { state: 7 }, null, "done", { state: "done" }, { state: "done", text: 7, refs: ["a", 1, "", null, "b"], at: "soon" }, { state: "done", refs: "a", at: 1.5 },
];
const M = (id, more = {}) => ({ id, title: `Chat ${id}`, parentChatId: null, depth: 0, state: "idle", report: null, role: "", archived: false, ...more });
const TREES = [
  { rootId: "A", members: [M("A", { state: "running", report: REPORTS[1] }), M("B", { parentChatId: "A", state: "waiting_for_human" }), M("C", { parentChatId: "B", state: "parked", report: REPORTS[1] }),
    ...REPORTS.map((report, i) => M(`R${i}`, { report })), M("D", { archived: true, state: "running" }), M("E", { state: "of tomorrow", report: REPORTS[2] })] },
  { members: [null, {}, { id: "" }, { id: 7 }, "x", { id: "only" }, { id: "b", title: 7, parentChatId: "", state: null, role: null, archived: 1 }] },
  { members: [] }, { members: null }, { rootId: "A" }, [], { members: {} },
];
const ROWS = [["A", 1, false], ["A", 1, true], ["", 1, false], [null, 1, false], ["A", null, false], ...REPORTS.map((_, i) => ["A", i, false])];
const swiftWords = (models) => runSwift({ ...JSON_FILES, "Models.swift": models }, main(`
    func show(_ r: ChatReport?) -> String { r.map { "\\($0.state.rawValue)|\\($0.text)|\\($0.refs.joined(separator: ","))|\\($0.at)" } ?? "none" }
    func show(_ w: StateWord?) -> String { w.map { "\\($0.word)/\\($0.tone)" } ?? "none" }
    func report(_ json: String) -> ChatReport? { try? JSONDecoder().decode(ChatReport.self, from: Data(json.utf8)) }
    let reports: [String] = [${REPORTS.map((r) => swiftText(JSON.stringify(r))).join(", ")}]
    for (i, r) in reports.enumerated() { out["report \\(i)"] = show(report(r)) }
    for (i, t) in ([${TREES.map((t) => swiftText(JSON.stringify(t))).join(", ")}] as [String]).enumerated() {
        do {
            for (j, m) in try JSONDecoder().decode(ChatTreeAnswer.self, from: Data(t.utf8)).members.enumerated() {
                out["tree \\(i).\\(j)"] = [m.id, m.title, m.parentChatId ?? "nil", m.state?.rawValue ?? "nil", show(m.report), m.role, "\\(m.archived)", show(ReportWords.member(m))].joined(separator: "; ")
            }
        } catch { out["tree \\(i)"] = "throws" }
    }
    for (i, (parent, r, running)) in ([${ROWS.map(([p, r, run]) => `(${p === null ? "nil" : JSON.stringify(p)}, ${r === null ? "nil" : r}, ${run})`).join(", ")}] as [(String?, Int?, Bool)]).enumerated() {
        out["row \\(i)"] = show(ReportWords.rowReport(parent: parent, report: r.flatMap { report(reports[$0]) }, running: running))
    }
    for s in ["working", "done", "blocked", "question", "error", "stopped", "silent", "started", "constructor", ""] { out["word \\(s)"] = show(ReportWords.word(raw: s)) }
    out["word"] = show(ReportWords.word(raw: nil))
    out["max"] = "\\(ReportWords.roleMax)"`));

const { outfile, dir } = await bundle('export { normReport, normChatTree, CHAT_ROLE_MAX, TREE_WAKE_NOTICE } from "@/lib/api"; export { rowReport, memberWord, reportWord } from "@/lib/chat-report"; export { DE } from "@/lib/i18n-de";');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const WEB = createRequire(import.meta.url)(outfile);
function webWords() {
  const out = {}, TONE = { "text-dim": "quiet", "text-accent": "accent", "text-warn": "warning", "text-danger": "error" };
  const at = (n) => (Number.isInteger(n) ? `${n}.0` : String(n));
  const show = (r) => (r ? [r.state, r.text, r.refs.join(","), at(r.at)].join("|") : "none"), word = (w) => (w ? `${w.word}/${TONE[w.tone]}` : "none");
  REPORTS.forEach((r, i) => { out[`report ${i}`] = show(WEB.normReport(r)); });
  TREES.forEach((t, i) => {
    let members;
    try { members = WEB.normChatTree(t); } catch { out[`tree ${i}`] = "throws"; return; }
    members.forEach((m, j) => { out[`tree ${i}.${j}`] = [m.id, m.title, m.parentChatId ?? "nil", m.state ?? "nil", show(m.report), m.role, String(m.archived), word(WEB.memberWord(m))].join("; "); });
  });
  ROWS.forEach(([parentChatId, r, running], i) => { out[`row ${i}`] = show(WEB.rowReport({ parentChatId, report: r === null ? null : REPORTS[r] }, running)); });
  for (const s of ["working", "done", "blocked", "question", "error", "stopped", "silent", "started", "constructor", ""]) out[`word ${s}`] = word(WEB.reportWord(s));
  out.word = word(WEB.reportWord(undefined));
  out.max = String(WEB.CHAT_ROLE_MAX);
  return out;
}
const WORDS = webWords();
test("(1) reports, trees, signs and words: iOS makes of the server's JSON what the web makes of it", () => assert.deepEqual(swiftWords(MODELS), WORDS));
test("(1) counter-tests: each sabotage is caught", () => caught(MODELS, WORDS, swiftWords, [
  ["state = try c.decode(ReportState.self, forKey: .state)", "state = (try? c.decode(ReportState.self, forKey: .state)) ?? .done"],
  ["guard !running, let parent", "guard let parent"],
  ["report.state != .working, report.state != .stopped", "report.state != .working"],
  ["        if m.archived { return StateWord(word: \"Archived\", tone: .quiet) }\n", ""],
  ["case waitingForHuman = \"waiting_for_human\"", "case waitingForHuman"],
  ["init(from decoder: Decoder) throws { member = try? ChatTreeMember(from: decoder) }", "init(from decoder: Decoder) throws { member = try ChatTreeMember(from: decoder) }"],
  ["container(keyedBy: CodingKeys.self).decode([Row].self, forKey: .members)", "container(keyedBy: CodingKeys.self).list(.members, Row.self)"],
  ["static let roleMax = 2000", "static let roleMax = 200"],
  ["case \"silent\": return", "case \"quiet\": return"],
  ["case \"started\": return", "case \"begun\": return"],
]));

const TEAM_EXPECTED = { out: '{"parentId":null}', put: '{"parentId":"p","role":"","wake":"all"}', team: "nil|never|R|true||a:p1,b:nil" };
const teamRun = (models) => runSwift({ ...JSON_FILES, "Models.swift": models }, main(`
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    out["out"] = String(data: try encoder.encode(ChatTeamChange(parentId: nil)), encoding: .utf8)
    out["put"] = String(data: try encoder.encode(ChatTeamChange(parentId: "p", role: "", wake: .all)), encoding: .utf8)
    let t = try JSONDecoder().decode(ChatTeam.self, from: Data(#"{"parentId":null,"wake":"never","role":"R","ownBoard":true,"refusal":"","chats":[{"id":"a","title":"A","projectId":"p1","updatedAt":2},{"id":"b","title":"","projectId":null,"updatedAt":1}]}"#.utf8))
    out["team"] = [t.parentId ?? "nil", t.wake.rawValue, t.role, "\\(t.ownBoard)", t.refusal, t.chats.map { "\\($0.id):\\($0.projectId ?? "nil")" }.joined(separator: ",")].joined(separator: "|")`));
test("(1b) the team of a chat: read, and sent with its parent, null too", () => assert.deepEqual(teamRun(MODELS), TEAM_EXPECTED));
test("(1b) counter-test: a nil left out", () => caught(MODELS, TEAM_EXPECTED, teamRun, [["try c.encode(parentId, forKey: .parentId)", "try c.encodeIfPresent(parentId, forKey: .parentId)"]]));

const CHAT_EXPECTED = { full: "done|You review.|all|c", older: "nil||nil|c", unknown: "nil||nil|c", null: "nil||nil|c", again: "done|You review.|all|c" };
const chatRun = (chat) => runSwift({ ...JSON_FILES, "Models.swift": MODELS, "Chat.swift": chat }, main(`
    func chat(_ more: String) throws -> Chat { try JSONDecoder().decode(Chat.self, from: Data("{\\"id\\":\\"c\\",\\"workspaceId\\":\\"w\\"\\(more)}".utf8)) }
    func show(_ c: Chat) -> String { "\\(c.report?.state.rawValue ?? "nil")|\\(c.role)|\\(c.wakeMode?.rawValue ?? "nil")|\\(c.id)" }
    for (name, more) in ["full": #","report":{"state":"done"},"role":"You review.","wakeMode":"all""#, "older": "", "unknown": #","report":{"state":"later"},"role":7,"wakeMode":"later""#, "null": #","report":null,"role":null,"wakeMode":null"#] {
        do { out[name] = show(try chat(more)) } catch { out[name] = "unreadable" }
    }
    let c = try chat(#","report":{"state":"done","text":"x","refs":["a"],"at":1},"role":"You review.","wakeMode":"all""#)
    out["again"] = show(try JSONDecoder().decode(Chat.self, from: JSONEncoder().encode(c)))`));
test("(1) a chat stays readable with an older server and with values of a newer one", () => assert.deepEqual(chatRun(CHAT), CHAT_EXPECTED));
test("(1) counter-tests, the chat: each sabotage is caught", () => caught(CHAT, CHAT_EXPECTED, chatRun, [
  ["report = (try? c.decodeIfPresent(ChatReport.self, forKey: .report)) ?? nil", "report = try c.decodeIfPresent(ChatReport.self, forKey: .report)"],
  ["wakeMode = (try? c.decodeIfPresent(ChatWakeMode.self, forKey: .wakeMode)) ?? nil", "wakeMode = try c.decode(ChatWakeMode.self, forKey: .wakeMode)"],
  ["        role = c.str(.role)\n", ""],
]));

// ── (2) The tree of the open chat ──
const FAMILY = read("Chat", "ChatFamily.swift");
const FAMILY_EXPECTED = {
  has: "child: true, graph child: false, graph child with one: true, parent: true, alone: false, empty: false, left: false",
  alone: "0 calls, section false", loading: "section true, unread '', rows 0", failed: "section true, unread 'down', rows 0", read: "section true, unread nil, rows 2",
  later: "section true, unread nil, rows 2, says 'gone'", healed: "says ''", role: "You review.", one: "section false", older: "section false, unread nil", bundled: "2 calls", left: "section false",
};
const familyRun = (family) => runSwift({
  ...JSON_FILES, "Shims.swift": SHIMS, "Models.swift": MODELS, "Chat.swift": CHAT, "ChatTree.swift": read("Chat", "ChatTree.swift"),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "\n/// In place of a list")}`,
  "Client.swift": `import Foundation
struct APIError: LocalizedError { let status: Int; var errorDescription: String? { "status \\(status)" } }
@MainActor final class APIClient {
    let calls = Calls<ChatTreeAnswer>()
    func get(_ path: String) async throws -> ChatTreeAnswer { try await calls.next() }
}`,
  "Family.swift": `import Combine\n${family}`,
}, main(`
    func chat(_ id: String, parent: String? = nil, pinned: Bool = false) -> Chat { var c = Chat(id: id, workspaceId: "w"); c.parentChatId = parent; c.instancePinned = pinned; return c }
    func answer(_ ids: String...) -> Result<ChatTreeAnswer, Error> {
        let rows = ids.map { "{\\"id\\":\\"\\($0)\\"" + ($0 == ids[0] ? "}" : ",\\"parentChatId\\":\\"\\(ids[0])\\"}") }.joined(separator: ",")
        return .success(try! JSONDecoder().decode(ChatTreeAnswer.self, from: Data("{\\"members\\":[\\(rows)]}".utf8)))
    }
    out["has"] = [("child", chat("a", parent: "p"), []), ("graph child", chat("a", parent: "p", pinned: true), [chat("p")]), ("graph child with one", chat("a", parent: "p", pinned: true), [chat("b", parent: "a")]),
        ("parent", chat("a"), [chat("a"), chat("b", parent: "a")]), ("alone", chat("a"), [chat("a"), chat("b", parent: "c")]), ("empty", chat("a", parent: ""), []), ("left", chat("a", parent: "p"), [chat("a")])]
        .map { "\\($0.0): \\(ChatFamily.has($0.1, in: $0.2))" }.joined(separator: ", ")

    let client = APIClient(), f = ChatFamily()
    func ask(_ f: ChatFamily, _ family: Bool = true) async { Task { await f.read("a", family: family, client: client) }; await settle() }
    func says(_ f: ChatFamily) -> String { "section \\(f.shown), unread \\(f.first.unread.map { "'\\($0)'" } ?? "nil"), rows \\(f.members.count)" }
    await ask(f, false); out["alone"] = "\\(client.calls.count) calls, section \\(f.shown)"
    await ask(f); out["loading"] = says(f)
    await client.calls.answer(.failure(Refused(text: "down"))); out["failed"] = says(f)
    await ask(f); await client.calls.answer(answer("a", "b")); out["read"] = says(f)
    await ask(f); await client.calls.answer(.failure(Refused(text: "gone"))); out["later"] = says(f) + ", says '\\(f.stale)'"
    await ask(f); await client.calls.answer(answer("a", "b")); out["healed"] = "says '\\(f.stale)'"
    f.tookRole("You review.", of: "a"); out["role"] = f.members[0].role
    let before = client.calls.count
    await ask(f); await ask(f); await ask(f)
    await client.calls.answer(answer("a", "b"))
    if client.calls.count == before + 2 { await client.calls.answer(answer("a", "b")) }
    out["bundled"] = "\\(client.calls.count - before) calls"
    await ask(f, false); out["left"] = "section \\(f.shown)"
    let one = ChatFamily(); await ask(one); await client.calls.answer(answer("a")); out["one"] = "section \\(one.shown)"
    let older = ChatFamily(); await ask(older); await client.calls.answer(.failure(APIError(status: 404))); out["older"] = "section \\(older.shown), unread \\(older.first.unread ?? "nil")"`));
test("(2) the tree is read for a chat with a family, and says what is not read", () => assert.deepEqual(familyRun(FAMILY), FAMILY_EXPECTED));
test("(2) counter-tests: each sabotage is caught", () => caught(FAMILY, FAMILY_EXPECTED, familyRun, [
  ["        guard family else { return }\n", ""],
  [" && !own.instancePinned", ""],
  [" || chats.contains { $0.parentChatId == chat.id }", ""],
  ["let own = chats.first { $0.id == chat.id } ?? chat", "let own = chat"],
  ["(first.unread != nil || members.count > 1)", "members.count > 1"],
  ["members.count > 1)", "members.count > 0)"],
  ["catch let e as APIError where e.status == 404 {", "catch let e as APIError where e.status == 405 {"],
  ["stale = first.failed(error) ?? \"\"", "first.failed(error)"],
  ["        first.read()\n        stale = \"\"\n", "        first.read()\n"],
  ["        if let inFlight { return await inFlight.value }\n", ""],
  ["                again = false\n", "                again = false\n                defer { again = false }\n"],
]));

// ── (3) The setting ──
const NOTICE = read("Settings", "TreeWakeNoticeSection.swift");
const NOTICE_RULE = cut(NOTICE, "    private func load() async {", "\n}\n");
const NOTICE_EXPECTED = {
  unread: "down|nil", read: "30|30", refused: "Please enter a whole number from 0 to 500.|[]", same: "|[]", off: "0|0||[0]", order: "[0, 12, 14]", last: "14|14", back: "14|14|offline", older: "true",
};
const noticeRun = (rule) => runSwift({ ...JSON_FILES, "Shims.swift": SHIMS, "Section.swift": `import Foundation
struct APIError: LocalizedError { let status: Int; var message = ""; var errorDescription: String? { "status \\(status)" } }
${cut(NOTICE, "struct TreeWakeNoticeDoc", "\nstruct TreeWakeNoticeSection")}
@MainActor final class Client {
    let calls = Calls<TreeWakeNoticeDoc>()
    var sent: [Int] = []
    func get(_ path: String) async throws -> TreeWakeNoticeDoc { try await calls.next() }
    func put(_ path: String, body: TreeWakeNoticeDoc) async throws -> TreeWakeNoticeDoc { sent.append(body.treeWakeNotice); return try await calls.next() }
}
@MainActor final class Section {
    let client = Client()
    var session: (client: Client?, name: String) { (client, "") }
    var saved: Int?, absent = false, loading = false, unread = "", error = "", text = "", focus = false, round = 0
    var inFlight: Task<Void, Never>?
${rule.replaceAll("private func", "func")}
}
` }, main(`
    func doc(_ n: Int) -> Result<TreeWakeNoticeDoc, Error> { .success(TreeWakeNoticeDoc(treeWakeNotice: n)) }
    let s = Section(), c = s.client
    func load(_ s: Section, _ r: Result<TreeWakeNoticeDoc, Error>) async { Task { await s.load() }; await settle(); await s.client.calls.answer(r) }
    func enter(_ t: String) async { s.text = t; s.takeOver(); await settle() }
    await load(s, .failure(Refused(text: "down"))); out["unread"] = "\\(s.unread)|\\(s.saved.map(String.init) ?? "nil")"
    await load(s, doc(30)); out["read"] = "\\(s.saved!)|\\(s.text)"
    for t in ["501", "-1", "2.5", ""] { await enter(t) }
    out["refused"] = "\\(s.error)|\\(c.sent)"
    await enter("030"); out["same"] = "\\(s.error)|\\(c.sent)"
    await enter("0"); await c.calls.answer(doc(0)); out["off"] = "\\(s.saved!)|\\(s.text)|\\(s.error)|\\(c.sent)"
    await enter("12"); await enter("13"); await enter("14")
    await c.calls.answer(doc(12))
    out["order"] = "\\(c.sent)"
    guard c.sent.count == 3 else { return }
    await c.calls.answer(doc(14)); out["last"] = "\\(s.saved!)|\\(s.text)"
    await enter("20"); await c.calls.answer(.failure(Refused(text: "offline"))); out["back"] = "\\(s.saved!)|\\(s.text)|\\(s.error)"
    let older = Section(); await load(older, .failure(APIError(status: 404))); out["older"] = "\\(older.absent)"`));
test("(3) the notice: 0 to 500, the last number arrives last, a refused one goes back", () => {
  assert.deepEqual(noticeRun(NOTICE_RULE), NOTICE_EXPECTED);
  assert.ok(NOTICE.includes(`static let range = ${WEB.TREE_WAKE_NOTICE.min}...${WEB.TREE_WAKE_NOTICE.max}`), "another range than the web");
});
test("(3) counter-tests: each sabotage is caught", () => caught(NOTICE_RULE, NOTICE_EXPECTED, noticeRun, [
  [", TreeWakeNoticeDoc.range.contains(n)", ""],
  ["            await prior?.value\n", ""],
  ["guard my == round, n != saved else { return }", "guard my == round else { return }"],
  ["if !focus, let saved { text = String(saved) }", ""],
  ["catch let e as APIError where e.status == 404 {", "catch let e as APIError where e.status == 405 {"],
]));

// ── (4) Wiring ──
const TEXT = {
  state: read("Models", "AppState.swift"), row: read("Chat", "WorkspaceViews.swift"), lists: read("Chat", "ChatsOverviewPane.swift"), view: read("Chat", "ChatView.swift"),
  sheet: read("Chat", "AgendaSheet.swift"), section: read("Chat", "ChatTreeSection.swift"), page: read("Settings", "ChatSettings.swift"), notice: NOTICE,
};
const count = (t, part) => t.split(part).length - 1;
const CHECKS = {
  listFollowsTheServer: (t) => /type == "chat_meta" \|\| type == "chat_created" \{\n(?:\s*\/\/[^\n]*\n)*\s*Task \{ await chatList\?\.load\(\) \}/.test(t.state),
  rowSign: (t) => /if let report = ReportWords\.rowReport\(parent: chat\.parentChatId, report: chat\.report, running: running\) \{\n\s*ReportSign\(report: report\)/.test(t.row)
    && count(t.lists, "running: state.chatWorking(chat.id),") === 2,
  readWithTheList: (t) => /loaded = true\n\s*loads \+= 1\n/.test(t.row) && /\.task\(id: Cause\(family: has, loads: list\.loads\)\) \{ await family\.read\(/.test(t.section),
  readWithARun: (t) => /\.onChange\(of: state\.runningChats\) \{ before, now in\n\s*guard family\.members\.contains\(where: \{ before\.symmetricDifference\(now\)\.contains\(\$0\.id\) \}\)/.test(t.section),
  sheetClosesFirst: (t) => /\.sheet\(isPresented: \$agendaSheet, onDismiss: openRememberedChat\) \{\n\s*AgendaSheet\(model: model, onOpenChat: \{ openAfterSheet = \$0 \}\)/.test(t.view)
    && /if id != model\.chat\.id \{ onOpenChat\(id\) \}\n\s*dismiss\(\)/.test(t.sheet),
  bothForms: (t) => (t.sheet.match(/^ +childChats$/gm) ?? []).length === 2,
  archivedRoleIsRead: (t) => t.sheet.includes("locked: model.archived") && /if !locked \{\n\s*Button\(role\.isEmpty \? L\("Add role"\) : L\("Edit"\), action: onRole\)/.test(t.section),
  refusedRoleStays: (t) => /try await save\(text\)\n\s*dismiss\(\)\n\s*\} catch \{\n\s*self\.error = error\.localizedDescription\n\s*\}/.test(t.section) && t.section.includes(".disabled(busy || tooLong)"),
  oneDone: (t) => count(t.page, "placement: .keyboard") === 1 && !t.notice.includes(".keyboard)") && t.page.includes("TreeWakeNoticeSection()"),
};
const SABOTAGES = {
  listFollowsTheServer: ["state", 'type == "chat_meta" || type == "chat_created"', 'type == "chat_created"'],
  rowSign: ["row", "report: chat.report, running: running)", "report: chat.report, running: false)"],
  readWithTheList: ["row", "            loads += 1\n", ""],
  readWithARun: ["section", "before.symmetricDifference(now)", "now"],
  sheetClosesFirst: ["view", "AgendaSheet(model: model, onOpenChat: { openAfterSheet = $0 })", "AgendaSheet(model: model, onOpenChat: { state.openChat($0) })"],
  bothForms: ["sheet", "                        childChats\n", ""],
  archivedRoleIsRead: ["sheet", "locked: model.archived", "locked: false"],
  refusedRoleStays: ["section", "            self.error = error.localizedDescription\n", "            dismiss()\n"],
  oneDone: ["notice", "                .task { if saved", "                .toolbar { ToolbarItemGroup(placement: .keyboard) {} }\n                .task { if saved"],
};
test("(4) lists, sheet and settings are wired, each check with its sabotage", () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    assert.ok(check(TEXT), name);
    const [file, ...edit] = SABOTAGES[name];
    assert.ok(!check({ ...TEXT, [file]: replaced(TEXT[file], edit) }), `sabotage stayed green: ${name}`);
  }
});

test("(4) every word has its German, the same as on the web", () => {
  const kit = fs.readdirSync(path.join(web, "..", "mobile", "CbaseMobile", "Kit")).filter((f) => f.startsWith("LocDE")).map((f) => read("Kit", f)).join("\n");
  const german = new Map([...kit.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/gm)].map((m) => [m[1], m[2]]));
  const words = [...MODELS.matchAll(/StateWord\(word: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(words.includes("No report") && new Set(words).size >= 12, `only ${words.length} words found`);
  const keys = [...TEXT.section.matchAll(/\bL\("([^"]+)"/g), ...NOTICE.matchAll(/\bL\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(keys.includes("Child chats") && keys.includes("Add role"));
  const OWN = ["{n} of {max} characters", "Saving…", "Please enter a whole number from 0 to 500.", "No connection to the server — the setting was not saved."]; // said by the app only
  for (const key of new Set([...words, ...keys])) {
    assert.ok(german.has(key), `without German: ${key}`);
    if (!OWN.includes(key)) assert.equal(german.get(key), WEB.DE[key], `"${key}" is not the web's`);
  }
});
