// iOS: small rules COMPILED out of the app's sources and driven with cases (lib/swift-run.mjs).
//   (1) Models/JSONValue.swift, Models/DecodeHelpers.swift: a number no `Int` can hold does not end the app
//   (2) Kit/Told.swift: a change that went through takes back only a reason said before it was sent
//   (4) Chat/ChatViewModel+Questions.swift `answerAsk`: two taps send once, a failed send leaves the card usable; the card itself
//       remembers nothing
//   (5) Models/AppState.swift: a draft left while it was being created opens nothing
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-models.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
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

// ── (4) The answer of a question card ──
const QUESTIONS = read("Chat", "ChatViewModel+Questions.swift");
const ASK = cut(QUESTIONS, "    func markAskAnswered(", "    /// On a rejection `reason` goes");
const MODELS = read("Models", "Models.swift");
const ASK_EXPECTED = { tapped: "1|false|1", failed: "1|true|0|offline", again: "2|false|1" };
const askRun = (body) => runSwift({ "Shims.swift": SHIMS, "JSONValue.swift": JSONV,
  "Ask.swift": `import Foundation\n${cut(MODELS, "struct AskOption: Identifiable", "// ── Approval of a tool that carries an approval mark")}`,
  "Model.swift": `import Foundation
struct APIMessageResponse {}
struct Item { var ask: AskCardState? }
@MainActor final class Client { let calls = Calls<APIMessageResponse>(); func post<B: Encodable>(_ p: String, body: B) async throws -> APIMessageResponse { try await calls.next() } }
@MainActor final class Model { var timeline: [Item]; let client = Client(), chat = (id: "c", title: ""); var errors: [String] = []; func addError(_ e: String) { errors.append(e) }
  init(_ a: AskCardState) { timeline = [Item(ask: a)] }
${body}
}
` }, main(`
    let m = Model(AskCardState(requestId: "r", questions: [], answers: nil, answerable: true))
    func show() -> String { "\\(m.client.calls.count)|\\(m.timeline[0].ask!.answerable)|\\(m.timeline[0].ask!.answers?.count ?? 0)" }
    let answer = [AskAnswer(selected: ["Yes"], text: "")]
    // Two taps before anything is drawn again.
    m.answerAsk(requestId: "r", answers: answer); m.answerAsk(requestId: "r", answers: answer); await settle()
    out["tapped"] = show()
    await m.client.calls.answer(.failure(Refused(text: "offline")))
    out["failed"] = show() + "|" + m.errors.joined()
    m.answerAsk(requestId: "r", answers: answer); await settle()
    out["again"] = show()`));
test("(4) a question card sends once and is usable again after a failed send", () => {
  assert.deepEqual(askRun(ASK), ASK_EXPECTED);
  const card = cut(read("Chat", "ChatCards.swift"), "struct AskCardView: View {", "\n}\n");
  assert.doesNotMatch(card, /\bsent\b/, "the card itself remembers nothing: what it kept, a failed send could not give back");
});
test("(4) counter-tests: each sabotage is caught", () => {
  const guard = /        guard [^\n]*answerable[^\n]*\n/.exec(ASK)?.[0];
  assert.ok(guard, "the guard of answerAsk is not where this test looks for it");
  caught(ASK, ASK_EXPECTED, askRun, [[guard, ""]]);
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

