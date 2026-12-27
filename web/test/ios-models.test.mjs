// iOS: small rules COMPILED out of the app's sources and driven with cases (lib/swift-run.mjs).
//   (1) Models/JSONValue.swift, Models/DecodeHelpers.swift: a number no `Int` can hold does not end the app
//   (2) Kit/Told.swift: a change that went through takes back only a reason said before it was sent
//   (3) breakpoints of a running program: refused changes go back to what it knows — the SAME cases on Code/DebugPane.swift and on the web's
//       src/lib/breakpoint-sync.ts
//   (4) Chat/ChatViewModel+Questions.swift `answerAsk`: two taps send once, a failed send leaves the card usable; the card itself
//       remembers nothing
//   (5) Models/AppState.swift: a draft left while it was being created opens nothing
//   (6) Settings/ProviderSettings.swift `LoginConsole`: a sign-in ends with its page, also one the server was still starting
//   (7) Models/AccountModels.swift: hooks changed on both sides keep both changes; Settings/HooksExtras.swift: a key counts only for its provider
//   (8) Kit/ModelSelection.swift `gone`: a set model that is not in the list is named
//   (9) Kit/FirstLoad.swift: a list that was not read is not empty, one that was read keeps standing; and no load of the app turns a
//       failure into an empty list
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-models.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { swiftSources } from "./lib/silent-writes-swift.mjs";
import { caught, cut, read, replaced, runSwift, SHIMS, toldSource } from "./lib/swift-run.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRINT = "print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)";
const main = (body, before = "") => `import Foundation\nvar out: [String: String] = [:]\n${before}\n@MainActor func run() async throws {\n${body}\n}\ntry await run()\n${PRINT}\n`;

// ── (1) Numbers ──
const JSONV = read("Models", "JSONValue.swift"), HELPERS = read("Models", "DecodeHelpers.swift");
const NUMBERS_EXPECTED = { "7": "7|7|7|7", "-2.9": "-2.9|-2|-2|-2", "1e300": "1e+300|nil|0|nil", "-1e19": "-1e+19|nil|0|nil", "18446744073709551615": "1.8446744073709552e+19|nil|0|nil" };
const numbersRun = (json) => runSwift({ "JSONValue.swift": json, "DecodeHelpers.swift": HELPERS, "Row.swift": `import Foundation
struct Row: Decodable { let i: Int; let o: Int?; enum Keys: String, CodingKey { case n }
  init(from d: Decoder) throws { let c = try d.container(keyedBy: Keys.self); i = c.int(.n); o = c.intOpt(.n) } }
` }, main(`
    for n in ${JSON.stringify(Object.keys(NUMBERS_EXPECTED))} {
        let data = Data("{\\"n\\":\\(n)}".utf8)
        let v = try JSONDecoder().decode(JSONValue.self, from: data)["n"]!, r = try JSONDecoder().decode(Row.self, from: data)
        out[n] = "\\(v.stringValue ?? "nil")|\\(v.intValue.map(String.init) ?? "nil")|\\(r.i)|\\(r.o.map(String.init) ?? "nil")"
    }`));
test("(1) a number outside Int is a number without an Int, not a crash", () => assert.deepEqual(numbersRun(JSONV), NUMBERS_EXPECTED));
test("(1) counter-tests: each sabotage is caught", () => caught(JSONV, NUMBERS_EXPECTED, numbersRun, [
  ["return Int(exactly: value).map { String($0) } ?? String(value)", "return value.rounded() == value ? String(Int(value)) : String(value)"],
  ["init?(truncated value: Double) { self.init(exactly: value.rounded(.towardZero)) }", "init?(truncated value: Double) { self.init(value) }"],
]));

// ── (2) Told ──
const TOLD = toldSource();
const TOLD_EXPECTED = { refused: "A is refused", latePass: "A is refused", nextPass: "", earlierPass: "B is refused", cancelled: "" };
const toldRun = (told) => runSwift({ "Shims.swift": SHIMS, "Told.swift": told }, main(`
    let calls = Calls<Void>()
    func change(_ t: Told) -> Task<Bool, Never> { Task { await t.send { try await calls.next() } } }
    // Two at once: the second goes through after the first was refused, its reason stays.
    var t = Told(); _ = change(t); await settle(); _ = change(t); await settle()
    await calls.answer(.failure(Refused(text: "A is refused"))); out["refused"] = t.reason
    await calls.answer(.success(())); out["latePass"] = t.reason
    // The next change goes through: it was sent with the reason in view.
    _ = change(t); await settle(); await calls.answer(.success(())); out["nextPass"] = t.reason
    // The other way round.
    t = Told(); _ = change(t); await settle(); _ = change(t); await settle()
    await calls.answer(.success(())); await calls.answer(.failure(Refused(text: "B is refused"))); out["earlierPass"] = t.reason
    t = Told(); _ = change(t); await settle(); await calls.answer(.failure(CancellationError())); out["cancelled"] = t.reason`));
test("(2) Told: another change's success does not take a reason away", () => assert.deepEqual(toldRun(TOLD), TOLD_EXPECTED));
test("(2) counter-tests: each sabotage is caught", () => caught(TOLD, TOLD_EXPECTED, toldRun, [
  ["if said == before { say(\"\") }", "say(\"\")"],
  ["            if said == before { say(\"\") }\n", ""],
]));

// ── (3) Breakpoints ──
// What the program knows at the start, the taps, the answers (true = taken) → what the margin shows after each answer, and what was sent.
const TAPS = [
  { known: [1], taps: [3, 5], answers: [false, false] }, // both refused: back to [1], not to [1, 3]
  { known: [1], taps: [3, 5], answers: [true, false] },
  { known: [1], taps: [3, 5], answers: [false, true] },
  { known: [], taps: [2], answers: [false] },
  { known: [1], taps: [1], answers: [false] },
];
const TAPS_EXPECTED = ["1,3,5|1,3,5|1", "1,3,5|1,3,5|1,3", "1,3,5|1,3,5|1,3,5", "2|", "|1"];
const DEBUG = read("Code", "DebugPane.swift");
const TOGGLE = cut(DEBUG, "    func toggleBreakpoint(", "\n    func launch(");
const debugRun = (toggle) => {
  const out = runSwift({ "Shims.swift": SHIMS, "Told.swift": TOLD, "Model.swift": `import Foundation
@MainActor final class Client { let calls = Calls<Void>(); func send<B: Encodable>(_ path: String, body: B) async throws { try await calls.next() } }
@MainActor final class Model { let client = Client(), told = Told(); var sessionId: String? = "s"; var breakpoints: [String: Set<Int>] = [:]; var known: [String: Set<Int>] = [:]; var sending: Task<Void, Never>?
${toggle}
}
` }, main(TAPS.map((c, i) => `
    do {
        let m = Model(); m.known = ["a": [${c.known}]]; m.breakpoints = m.known
        func shown() -> String { (m.breakpoints["a"] ?? []).sorted().map(String.init).joined(separator: ",") }
        ${c.taps.map((l) => `m.toggleBreakpoint(file: "a", line: ${l}); await settle()`).join("\n        ")}
        var said = [shown()]
        ${c.answers.map((ok) => `await m.client.calls.answer(${ok ? ".success(())" : '.failure(Refused(text: "no"))'}); said.append(shown())`).join("\n        ")}
        out["${i}"] = said.joined(separator: "|")
    }`).join("\n")));
  return TAPS.map((_, i) => out[i]);
};
const SYNC = fs.readFileSync(path.join(web, "src", "lib", "breakpoint-sync.ts"), "utf8");
const syncRun = async (source) => {
  const ts = createRequire(path.join(web, "package.json"))("typescript");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { BreakpointSync } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
  const settle = async () => { for (let i = 0; i < 50; i++) await null; };
  const out = [];
  for (const c of TAPS) {
    const sync = new BreakpointSync(), waiting = [];
    let shown = c.known;
    sync.started({ a: c.known });
    // As in CodePane.tsx `toggleBreakpoint`.
    for (const l of c.taps) {
      const next = shown.includes(l) ? shown.filter((x) => x !== l) : [...shown, l].sort((a, b) => a - b);
      shown = next;
      void sync.change("a", next, () => new Promise((go) => waiting.push(go))).then((known) => { if (known && shown === next) shown = known; });
      await settle();
    }
    const said = [shown.join(",")];
    for (const ok of c.answers) { waiting.shift()?.(ok); await settle(); said.push(shown.join(",")); }
    out.push(said.join("|"));
  }
  return out;
};
test("(3) breakpoints: refused ones go back to what the program knows, on both clients", async () => {
  assert.deepEqual(debugRun(TOGGLE), TAPS_EXPECTED);
  assert.deepEqual(await syncRun(SYNC), TAPS_EXPECTED);
  const pane = fs.readFileSync(path.join(web, "src", "components", "CodePane.tsx"), "utf8");
  assert.match(pane, /breakpointSync\.current\.started\(breakpoints\);\n[^\n]*setDebugStatus\("running"\)/);
  assert.match(pane, /breakpointSync\.current\.change\(file, next, told\([^\n]*\n\s*\.then\(\(known\) => \{ if \(known\) setBreakpoints\(\(prev\) => \(prev\[file\] === next \? \{ \.\.\.prev, \[file\]: known \} : prev\)\); \}\);/);
  assert.match(DEBUG, /sessionId = response\.id\n\s*known = started\n/);
});
test("(3) counter-tests: each sabotage is caught", async () => {
  caught(TOGGLE, TAPS_EXPECTED, debugRun, [
    ["breakpoints[file] = known[file] }", "breakpoints[file] = lines.symmetricDifference([line]) }"],
    ["if sent { known[file] = lines } else", "if sent {} else"],
  ]);
  for (const edit of [["return this.known[file] ?? [];", "return null;"], ["      this.known[file] = lines;\n", ""]]) {
    assert.notDeepEqual(await syncRun(replaced(SYNC, edit)), TAPS_EXPECTED, `stayed green: ${edit[1] || edit[0]}`);
  }
});

// ── (4) The answer of a question card ──
const QUESTIONS = read("Chat", "ChatViewModel+Questions.swift");
const ASK = cut(QUESTIONS, "    func markAskAnswered(", "    /// On a rejection `reason` goes");
const MODELS = read("Models", "Models.swift");
const ASK_EXPECTED = { tapped: "1|false|1", failed: "1|true|0|offline", again: "2|false|1", arrived: "2|false|1", closed: "1|false|1" };
const askRun = (body) => runSwift({ "Shims.swift": SHIMS, "JSONValue.swift": JSONV,
  "Ask.swift": `import Foundation\n${cut(MODELS, "struct AskOption: Identifiable", "// ── Approval of a tool that carries an approval mark")}`,
  "Model.swift": `import Foundation
struct APIMessageResponse {}
struct APIError: Error { let status: Int }
struct Item { var ask: AskCardState? }
@MainActor final class Client { let calls = Calls<APIMessageResponse>(); func post<B: Encodable>(_ p: String, body: B) async throws -> APIMessageResponse { try await calls.next() } }
@MainActor final class Model { var timeline: [Item]; let client = Client(), chat = (id: "c", title: ""); var errors: [String] = []; func addError(_ e: String) { errors.append(e) }
  init(_ a: AskCardState) { timeline = [Item(ask: a)] }
${body}
}
` }, main(`
    var m = Model(AskCardState(requestId: "r", questions: [], answers: nil, answerable: true))
    func show() -> String { "\\(m.client.calls.count)|\\(m.timeline[0].ask!.answerable)|\\(m.timeline[0].ask!.answers?.count ?? 0)" }
    let answer = [AskAnswer(selected: ["Yes"], text: "")]
    // Two taps before anything is drawn again.
    m.answerAsk(requestId: "r", answers: answer); m.answerAsk(requestId: "r", answers: answer); await settle()
    out["tapped"] = show()
    await m.client.calls.answer(.failure(Refused(text: "offline")))
    out["failed"] = show() + "|" + m.errors.joined()
    m.answerAsk(requestId: "r", answers: answer); await settle()
    out["again"] = show()
    // The answer arrived, only the answer to the sending is lost.
    m.markAskAnswered(requestId: "r", answers: answer, resolved: true)
    await m.client.calls.answer(.failure(Refused(text: "bad gateway")))
    out["arrived"] = show()
    // The question is no longer open.
    m = Model(AskCardState(requestId: "r", questions: [], answers: nil, answerable: true))
    m.answerAsk(requestId: "r", answers: answer); await settle()
    await m.client.calls.answer(.failure(APIError(status: 409)))
    out["closed"] = show()`));
test("(4) a question card sends once and is usable again after a failed send", () => {
  assert.deepEqual(askRun(ASK), ASK_EXPECTED);
  const card = cut(read("Chat", "ChatCards.swift"), "struct AskCardView: View {", "\n}\n");
  assert.doesNotMatch(card, /\bsent\b/, "the card itself remembers nothing: what it kept, a failed send could not give back");
});
test("(4) counter-tests: each sabotage is caught", () => {
  const guard = /        guard [^\n]*answerable[^\n]*\n/.exec(ASK)?.[0];
  assert.ok(guard, "the guard of answerAsk is not where this test looks for it");
  caught(ASK, ASK_EXPECTED, askRun, [[guard, ""], [" && timeline[index].ask?.resolved != true", ""], ["if (error as? APIError)?.status != 409 {", "if true {"]]);
  // Both ways the server says it: at once, and in the history read again meanwhile.
  assert.match(read("Chat", "ChatViewModel+Stream.swift"), /case "ask_resolved":[\s\S]{0,300}markAskAnswered\([^\n]*, resolved: true\)/);
  assert.match(read("Chat", "ChatViewModel+Timeline.swift"), /case "ask_answer":[\s\S]{0,500}ask\?\.resolved = true/);
});

// ── (5) A draft that was left while it was being created ──
const STATE = read("Models", "AppState.swift");
const DRAFT = cut(STATE, "    /// Something else is open from now on: a draft still being created", "    /// Open the chat and an agent in it") + cut(STATE, "    func draftCreated(", "    func showChatOverview()");
const DRAFT_EXPECTED = { stays: "c1|c1", left: "other|-", leftForNothing: "-|-" };
const draftRun = (body) => runSwift({ "State.swift": `import Foundation
struct Chat { let id: String }
@MainActor final class State { var createdDraft: Chat?, selectedChatId: String?, chatDraftIdentifier = UUID()
${body.replace("private func leaveDraft", "func leaveDraft")}
}
` }, main(`
    func show(_ s: State) -> String { "\\(s.selectedChatId ?? "-")|\\(s.createdDraft?.id ?? "-")" }
    var s = State(), draft = s.chatDraftIdentifier
    s.draftCreated(Chat(id: "c1"), from: draft); out["stays"] = show(s)
    s = State(); draft = s.chatDraftIdentifier
    s.leaveDraft(); s.selectedChatId = "other"
    s.draftCreated(Chat(id: "c1"), from: draft); out["left"] = show(s)
    // Into another workspace: nothing is selected there, and the chat of the one before must not open in it.
    s = State(); draft = s.chatDraftIdentifier
    s.leaveDraft()
    s.draftCreated(Chat(id: "c1"), from: draft); out["leftForNothing"] = show(s)`));
const leaves = (state) => ["    func openChat(_ id: String) {", "    func enterProject(", "    func leaveProject()", "    private func place(workspaceId"]
  .filter((from) => !/\bleaveDraft\(\)/.test(cut(state, from, "\n    }\n")));
test("(5) a draft left while the server creates it opens nothing", () => {
  assert.deepEqual(draftRun(DRAFT), DRAFT_EXPECTED);
  assert.deepEqual(leaves(STATE), [], "each of these opens something else");
  assert.match(read("Chat", "ChatView.swift"), /let draft = state\.chatDraftIdentifier[\s\S]{0,400}atCreation = \{[^}\n]*appState\.draftCreated\([^\n]*from: draft\)/);
  // The view's going ends the stream, also one that would only start with the creation.
  assert.match(read("Chat", "ChatViewModel+Lifecycle.swift"), /func startListening\(\)[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*guard onScreen,/);
  assert.match(read("Chat", "ChatView.swift"), /\.onDisappear \{[^\n]*model\.leaveScreen\(\) \}/);
});
test("(5) counter-tests: each sabotage is caught", () => {
  caught(DRAFT, DRAFT_EXPECTED, draftRun, [["guard draft == chatDraftIdentifier else { return }", ""], ["        chatDraftIdentifier = UUID()\n", ""]]);
  assert.deepEqual(leaves(replaced(STATE, ["        enteredProject = nil\n        selectedChatId = nil\n        leaveDraft()\n", "        enteredProject = nil\n        selectedChatId = nil\n"])), ["    func leaveProject()"]);
});

// ── (6) The terminal of a sign-in ──
const PROVIDER = read("Settings", "ProviderSettings.swift");
const LOGIN = cut(PROVIDER, "@MainActor\nfinal class LoginConsole", "\n/// Login console for");
const LOGIN_EXPECTED = { running: "t1|t1", ended: "-|t1", late: "-|t1,t2", next: "t4|t1,t2,t3|", refused: "-|not allowed", asked: '/x{} /x{} /x{} /y{"account":"a-2"} /x{}' };
const loginRun = (model) => runSwift({ "Shims.swift": SHIMS, "Model.swift": `import Foundation
import Combine
struct TerminalSessionResponse { var id: String; var available = true; var error: String? }
@MainActor final class APIClient { let calls = Calls<TerminalSessionResponse>(); var killed: [String] = []; var asked: [String] = []
  func post(_ p: String, body: some Encodable) async throws -> TerminalSessionResponse { asked.append(p + String(decoding: try JSONEncoder().encode(body), as: UTF8.self)); return try await calls.next() } }
@MainActor final class TerminalSession { let termId: String; let client: APIClient; init(id: String, title: String, termId: String, client: APIClient, apiBase: String) { self.termId = termId; self.client = client }
  func start() async {}; func kill() async throws { client.killed.append(termId) } }
${model}
` }, main(`
    let c = APIClient(), m = LoginConsole()
    var r = 0
    func show() -> String { m.terminal?.termId ?? "-" }
    func answer(_ id: String, at i: Int = 0) async { await c.calls.answer(.success(TerminalSessionResponse(id: id)), at: i) }
    r = m.start("/x", account: nil, code: false, client: c); await settle(); await answer("t1")
    out["running"] = show() + "|" + show()
    m.end(r); await settle(); out["ended"] = show() + "|" + c.killed.joined(separator: ",")
    // Ended while the server was still starting it: ended there, too.
    r = m.start("/x", account: nil, code: false, client: c); await settle(); m.end(r); await answer("t2")
    out["late"] = show() + "|" + c.killed.joined(separator: ",")
    // Another one meanwhile: the older answer does not take its place.
    r = m.start("/x", account: nil, code: false, client: c); await settle(); r = m.start("/y", account: "a-2", code: false, client: c); await settle()
    await answer("t4", at: 1); await answer("t3")
    out["next"] = show() + "|" + c.killed.joined(separator: ",") + "|" + m.error
    m.end(r); r = m.start("/x", account: nil, code: false, client: c); await settle()
    await c.calls.answer(.success(TerminalSessionResponse(id: "", available: false, error: "not allowed")))
    out["refused"] = show() + "|" + m.error; out["asked"] = c.asked.joined(separator: " ")`));
test("(6) a sign-in ends with its page, and the row it is drawn in does not decide about it", () => {
  assert.deepEqual(loginRun(LOGIN), LOGIN_EXPECTED);
  assert.doesNotMatch(PROVIDER.slice(PROVIDER.indexOf("struct AuthLoginConsoleView")), /onDisappear/);
});
test("(6) counter-tests: each sabotage is caught", () => caught(LOGIN, LOGIN_EXPECTED, loginRun, [
  ["                guard mine == round else { return leave(created) }\n", ""],
  ["guard mine == round else { return leave(created) }", "guard mine == round else { return }"],
  ["        if let terminal { leave(terminal) }\n", ""],
  ["Body(account: account,", "Body(account: nil,"], // a second account would sign the first one in again
]));

// ── (7) Hooks and search keys ──
const ACCOUNT = read("Models", "AccountModels.swift");
const HOOKS = cut(ACCOUNT, "struct AgentHook: Codable", "struct AgentHooksResponse: Codable");
const EXTRAS = read("Settings", "HooksExtras.swift");
const SEARCH = cut(EXTRAS, "struct WebSearchDoc: Decodable", "\n}\n") + "\n}\n";
const HOOKS_EXPECTED = { both: "theirs,mine", removed: "theirs", same: "a,both", unread: "nil", fresh: "brave=true tavily=false", old: "tavily=true" };
const hooksRun = (hooks) => runSwift({ "JSONValue.swift": JSONV, "DecodeHelpers.swift": HELPERS, "Hooks.swift": `import Foundation\n${hooks}\n${SEARCH}` }, main(`
    func h(_ c: String) -> AgentHook { AgentHook(event: "PreToolUse", matcher: "*", command: c) }
    func merged(_ stored: [AgentHook], _ base: [AgentHook], _ own: [AgentHook]) -> String { AgentHook.withOwnChanges(stored: stored, base: base, own: own).map(\\.command).joined(separator: ",") }
    out["both"] = merged([h("theirs")], [], [h("mine")])
    out["removed"] = merged([h("a"), h("theirs")], [h("a")], [])
    out["same"] = merged([h("a"), h("both")], [h("a")], [h("a"), h("both")])
    out["unread"] = AgentHook.list(nil).map { "\\($0.count)" } ?? "nil"
    func keys(_ s: String) throws -> String { try JSONDecoder().decode(WebSearchDoc.self, from: Data(s.utf8)).hasKeys.sorted { $0.key < $1.key }.map { "\\($0.key)=\\($0.value)" }.joined(separator: " ") }
    out["fresh"] = try keys("{\\"provider\\":\\"brave\\",\\"hasKey\\":true,\\"hasKeys\\":{\\"brave\\":true,\\"tavily\\":false}}")
    out["old"] = try keys("{\\"provider\\":\\"tavily\\",\\"hasKey\\":true}")`));
test("(7) hooks changed on both sides keep both changes; a search key counts for its provider", () => assert.deepEqual(hooksRun(HOOKS), HOOKS_EXPECTED));
test("(7) counter-tests: each sabotage is caught", () => caught(HOOKS, HOOKS_EXPECTED, hooksRun, [
  ["return stored.filter { h in !gone.contains { $0.same(h) } } + added", "return stored + added"],
  ["return stored.filter { h in !gone.contains { $0.same(h) } } + added", "return own"],
  ["!(base + stored).contains", "!base.contains"],
]));

// ── (8) A model that is gone ──
const GONE = cut(read("Kit", "ModelSelection.swift"), "    static func gone(", "\n    /// Does the search hit");
const GONE_EXPECTED = { gone: "Codex · old · unavailable=codex|old", there: "", none: "", unread: "" };
const goneRun = (rule) => runSwift({ "Shims.swift": SHIMS, "Model.swift": `import Foundation
struct ProviderModel { let id: String }
struct ModelGroup { let id: String; let models: [ProviderModel] }
struct ModelExtra { let title: String; let value: String }
enum ModelSelection {
${rule}
}
` }, main(`
    let groups = [ModelGroup(id: "codex", models: [ProviderModel(id: "new")])]
    func show(_ s: String, _ g: [ModelGroup]) -> String { ModelSelection.gone(s, name: "Codex · old", in: g, value: { $0.id + "|" + $1.id }).map { $0.title + "=" + $0.value }.joined() }
    out["gone"] = show("codex|old", groups)
    out["there"] = show("codex|new", groups)
    out["none"] = show("", groups)
    out["unread"] = show("codex|old", [])`));
test("(8) a set model that the list no longer carries is named", () => {
  assert.deepEqual(goneRun(GONE), GONE_EXPECTED);
  // Every model picker offers it: the menu shows only entries it has.
  const pickers = { "Settings/AgentModelSettings.swift": 1, "Workflows/WorkflowSettings.swift": 2 };
  for (const [file, n] of Object.entries(pickers)) {
    const t = read(...file.split("/"));
    assert.equal(t.split("rear: gone)").length - 1, n, file);
    assert.equal(t.split("ForEach(gone) { Text($0.title).tag($0.value) }").length - 1, n, file);
  }
});
test("(8) counter-tests: each sabotage is caught", () => caught(GONE, GONE_EXPECTED, goneRun, [["!groups.isEmpty, ", ""], ["value(g, $0) == selection", "$0.id == selection"]]));

// ── (9) Not read is not empty ──
const FIRST = "import Foundation\n" + cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "\n/// In place of a list");
const FIRST_EXPECTED = { start: "|", failed: "down|", again: "|", cancelled: "down|", read: "nil|", later: "nil|gone", laterCancelled: "nil|", words: "ours|", wordsLater: "nil|ours" };
const firstRun = (source) => runSwift({ "Shims.swift": SHIMS, "FirstLoad.swift": source }, main(`
    // What stands in the list's place, and what is left for the page to say.
    func says(_ l: FirstLoad, _ rest: String? = nil) -> String { "\\(l.unread ?? "nil")|\\(rest ?? "")" }
    var l = FirstLoad(); l.begin(); out["start"] = says(l)
    var rest = l.failed(Refused(text: "down")); out["failed"] = says(l, rest)
    l.begin(); out["again"] = says(l)
    rest = l.failed(CancellationError()); out["cancelled"] = says(l, rest)
    l.begin(); l.read(); out["read"] = says(l)
    l.begin(); rest = l.failed(Refused(text: "gone")); out["later"] = says(l, rest)
    rest = l.failed(CancellationError()); out["laterCancelled"] = says(l, rest)
    var w = FirstLoad(); rest = w.failed(Refused(text: "down"), says: "ours"); out["words"] = says(w, rest)
    w.read(); rest = w.failed(Refused(text: "down"), says: "ours"); out["wordsLater"] = says(w, rest)`));
test("(9) a list that was not read says so until it was", () => assert.deepEqual(firstRun(FIRST), FIRST_EXPECTED));
test("(9) counter-tests: each sabotage is caught", () => caught(FIRST, FIRST_EXPECTED, firstRun, [
  ['private(set) var unread: String? = ""', "private(set) var unread: String? = nil"],
  ["guard unread != nil else { return cancelled ? nil : says ?? error.localizedDescription }", "guard unread != nil else { return nil }"],
  ["unread = cancelled ? before : says ?? error.localizedDescription", "unread = says ?? error.localizedDescription"],
  ["        before = unread\n", ""],
]));

// `(try? await client.get(…)) ?? []`, or `let r = try? await client.get(…)` and then `r?.rows ?? []`: the failure is gone, "none" stands there.
// Allowed only where nothing is said about an empty list.
const IN_TWO = /(?<!guard |if )let (\w+)[^=\n]*=\s*try\?\s*await\s+[\w.]*client\??\.(?:get|loadProviders)\([^\n]*\n(?:[^\n]*\n){0,4}?[^\n]*\b\1\??\.\w+ \?\? \[\]/g;
const SWALLOWED = /\(\s*try\?\s*await\s+[\w.]*client\??\.(?:get|loadProviders)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\)\s*\?\?\s*\[\]/g;
const count = (text) => [...text.matchAll(SWALLOWED), ...text.matchAll(IN_TWO)].length;
const MAY = {
  "Code/AgentsSkillsPanes.swift": 1, // names in the short lines and a button to choose from: without them the model is typed
  "Shell/AppsPage.swift": 1, // the drawer's list falls back to the projects with services; the page beside it says why
};
const swallowed = (files) => Object.entries(files).flatMap(([file, text]) => {
  const n = count(text);
  return n > (MAY[file] ?? 0) ? [`${file}: ${n}`] : [];
});
test("(9) no load of the app turns a failure into an empty list", () => {
  const files = swiftSources(path.resolve(web, "..", "mobile", "CbaseMobile"));
  assert.deepEqual(swallowed(files), []);
  assert.deepEqual(Object.keys(MAY).filter((f) => !count(files[f])), [], "an exception nobody needs");
  const file = "Chat/ChatViewModel+Workflows.swift";
  for (const bug of ["        let r: ProvidersResponse? = try? await client.get(\"/api/providers\", timeout: 20)\n        providers = r?.providers ?? []\n",
    "        rows = (try? await client.get(\"/api/chats/\\(chat.id)/skills\")) ?? []\n",
    "        rows = (try? await self.client.get(\n            \"/api/x\",\n            query: [URLQueryItem(name: \"p\", value: chat.projectId ?? \"\")]\n        )) ?? []\n"])
    assert.deepEqual(swallowed({ ...files, [file]: files[file] + bug }), [`${file}: 1`], bug);
});
