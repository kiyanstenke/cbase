// iOS: what Stop, the queue, a waiting workflow, /compact and an open question card promise. The rules are COMPILED out of the app's
// sources and driven with a client that answers what the case says; the web's counterparts are chat-send.test.mjs and chat-cards.test.mjs.
//   (1) Chat/ChatViewModel+Assignments.swift `stopRun`: without a turn (`note`) the button is free again and the chat idle; a turn that
//       began meanwhile goes on; an ordinary stop waits for `run_aborted`
//   (2) `cancelQueued`: the attachments come back, and never their names as text; an older server's answer still gives the row's text
//   (3) ChatViewModel+Stream.swift, ChatViewModel+Lifecycle.swift: an answer to a workflow that begins no turn, a message that waits for
//       the project's container, and one whose start a gate held (`limit_wait`) leave the chat idle; the turn of a step does not end with it
//   (4) ChatViewModel+Questions.swift `takeOverOpenAsk`: the card the server names is open, no other one
//   (5) ChatViewModel+Slash.swift: /compact during a turn is refused with a reason (`send` keeps the command); the decimal sign
//   (6) ChatViewModel+Stream.swift `run_error`, ChatViewModel+Reconcile.swift `takeOverHistory`: an error whose reason the server has stored
//       (`rowId`) stands there once after a reload and after every reconcile; without its row it stays
//   (7) ChatViewModel+Lifecycle.swift `send`: a command that waits for the server goes out once, and what is typed or attached meanwhile stays
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/chat-send-ios.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, runSwift, SHIMS } from "./lib/swift-run.mjs";

const chat = (name) => read("Chat", `ChatViewModel+${name}.swift`);
const RULES = `extension ChatViewModel {
${cut(chat("Assignments"), "    func stopRun()", "    /// \"Steer\"")}
${cut(chat("Assignments"), "    func cancelQueued(", "    /// Takes what was chosen")}
${cut(chat("Questions"), "    func takeOverOpenAsk(", "    func pushAsk(")}
${cut(chat("Slash"), "    nonisolated static func decimalSign(", "    /// \"1M\"")}
    func workflowEvent(_ event: [String: WorkflowRunState]) {
${cut(chat("Stream"), "            workflowRun = decode(event[\"run\"]", "        case \"workflow_marker\"")}
    }
    func answered(_ response: Answered) {
${cut(chat("Lifecycle"), "            if response.parked == true ||", "            // It had arrived the first time")}
    }
    func limitEvent(_ event: [String: LimitWaitState]) {
${cut(chat("Stream"), '            limitWait = decode(event["wait"]', '        case "artifact_changed":')}
    }
    func compactCommand(_ argument: String) async throws {
${cut(chat("Slash"), "            guard !busy, !compacting else { throw", "            return .handled")}
    }
}`;
const HOST = `${SHIMS}
enum AppLang { case de, en }
enum Loc { nonisolated(unsafe) static var lang = AppLang.en }
struct APIError: LocalizedError { let status: Int; let message: String; var errorDescription: String? { message } }
struct OKResponse: Codable { let ok: Bool?; let note: String? }
struct QueuedMessage: Codable { let id: String; let text: String }
struct Attachment: Codable { let name: String }
struct WorkflowRunState { let status: String }
struct LimitWaitState { let reason: String }
struct Answered { var parked: Bool?; var locked: Bool? }
struct Ask { var requestId: String; var answers: [String]?; var answerable: Bool; var resolved = false }
struct Item { var ask: Ask? }
@MainActor final class Client {
    var answer = "{}"
    /// Runs while the answer is on its way.
    var meanwhile: () -> Void = {}
    func say<T: Decodable>() async throws -> T { meanwhile(); return try JSONDecoder().decode(T.self, from: Data(answer.utf8)) }
    func post<T: Decodable>(_ path: String) async throws -> T { try await say() }
    func delete<T: Decodable>(_ path: String) async throws -> T { try await say() }
}
@MainActor final class ChatViewModel {
    struct Chat { let id = "A" }
    let chat = Chat(), client = Client()
    var busy = false, stopping = false, startPending = false, compacting = false, streamingText = false
    var runStartedAt: Date?, workflowRun: WorkflowRunState?, limitWait: LimitWaitState?
    var queued: [QueuedMessage] = [], attachments: [Attachment] = [], input = "", timeline: [Item] = [], said: [String] = [], compacted: [String] = []
    func addError(_ s: String) { said.append("error: " + s) }
    func pushInfo(title: String, body: String) { said.append(body) }
    func decode(_ run: WorkflowRunState?, as: WorkflowRunState.Type) -> WorkflowRunState? { run }
    func decode(_ row: LimitWaitState?, as: LimitWaitState.Type) -> LimitWaitState? { row }
    func compact(instruction: String) async throws { compacted.append(instruction) }
}`;
const DRIVER = `
@MainActor func main() async throws {
    var out: [String: [String]] = [:]
    func state(_ m: ChatViewModel) -> String { "busy \\(m.busy) stopping \\(m.stopping)" }
    func sending() -> ChatViewModel { let m = ChatViewModel(); m.busy = true; m.startPending = true; return m }
    let nothing = "{\\"ok\\":false,\\"note\\":\\"no run is running\\"}"
    do {
        let none = sending(); none.client.answer = nothing; await none.stopRun()
        let began = sending(); began.client.answer = nothing; began.client.meanwhile = { began.startPending = false; began.runStartedAt = Date() }; await began.stopRun()
        let real = ChatViewModel(); real.busy = true; real.runStartedAt = Date(); real.client.answer = "{\\"ok\\":true}"; await real.stopRun()
        let halted = sending(); halted.client.answer = "{\\"ok\\":true,\\"note\\":\\"halts\\"}"; await halted.stopRun()
        out["stop"] = [state(none), none.said.joined(), state(began), state(real), state(halted), halted.said.joined()]
    }
    do {
        func back(_ answer: String, _ row: String) async -> String {
            let m = ChatViewModel(); m.queued = [QueuedMessage(id: "q", text: row)]; m.attachments = [Attachment(name: "own")]; m.client.answer = answer
            await m.cancelQueued(m.queued[0])
            return m.input + "|" + m.attachments.map(\\.name).joined(separator: ",") + m.said.joined()
        }
        let files = "\\"attachments\\":[{\\"name\\":\\"a.png\\"},{\\"name\\":\\"b.png\\"}]"
        out["queue"] = [await back("{\\"ok\\":true,\\"queue\\":[],\\"text\\":\\"\\",\\(files)}", "a.png, b.png"), await back("{\\"ok\\":true,\\"queue\\":[],\\"text\\":\\"look\\",\\(files)}", "look"),
                        await back("{\\"ok\\":true,\\"queue\\":[]}", "older")]
    }
    do {
        let asks = sending(); asks.workflowEvent(["run": WorkflowRunState(status: "running")]); let on = state(asks); asks.workflowEvent(["run": WorkflowRunState(status: "waiting")])
        let step = sending(); step.startPending = false; step.workflowEvent(["run": WorkflowRunState(status: "waiting")])
        let locked = sending(); locked.answered(Answered(locked: true))
        let begun = sending(); begun.startPending = false; begun.answered(Answered(locked: true))
        out["idle"] = [on, state(asks), state(step), state(locked), state(begun)]
        let held = sending(); held.limitEvent([:]); let toCome = state(held); held.limitEvent(["wait": LimitWaitState(reason: "credit")])
        let turn = sending(); turn.startPending = false; turn.limitEvent(["wait": LimitWaitState(reason: "reset")])
        out["gate"] = [toCome, state(held), state(turn)]
    }
    do {
        let m = ChatViewModel()
        m.timeline = [Item(ask: Ask(requestId: "old", answers: nil, answerable: true)), Item(ask: nil), Item(ask: Ask(requestId: "q1", answers: nil, answerable: false)), Item(ask: Ask(requestId: "sent", answers: ["a"], answerable: false))]
        func open() -> String { m.timeline.compactMap(\\.ask).filter(\\.answerable).map(\\.requestId).joined(separator: ",") }
        m.takeOverOpenAsk("q1"); let first = open(); m.takeOverOpenAsk("sent"); let answered = open(); m.takeOverOpenAsk("")
        out["ask"] = [first, answered, open()]
    }
    do {
        let m = ChatViewModel(); m.busy = true
        do { try await m.compactCommand("keep it"); out["compact"] = ["accepted"] } catch { out["compact"] = [error.localizedDescription] }
        m.busy = false; try await m.compactCommand("keep it"); out["compact"]! += m.compacted
        let en = ChatViewModel.decimalSign("1.2"); Loc.lang = .de; out["sign"] = [en, ChatViewModel.decimalSign("1.2")]
    }
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const EXPECTED = {
  stop: ["busy false stopping false", "no run is running", "busy true stopping false", "busy true stopping true", "busy false stopping false", ""],
  queue: ["|a.png,b.png,own", "look|a.png,b.png,own", "older|own"],
  idle: ["busy true stopping false", "busy false stopping false", "busy true stopping false", "busy false stopping false", "busy true stopping false"],
  gate: ["busy true stopping false", "busy false stopping false", "busy true stopping false"],
  ask: ["q1", "", ""],
  compact: ["The current run must finish before /compact.", "keep it"],
  sign: ["1.2", "1,2"],
};
const go = (rules) => runSwift({ "Host.swift": HOST, "Rules.swift": rules }, DRIVER);

test("(1)–(5) Stop, queue, waiting workflow, container, question card and /compact", () => { assert.deepEqual(go(`import Foundation\n${RULES}`), EXPECTED); });
test("counter-tests (1)–(5): the code as it was is caught", () => {
  caught(`import Foundation\n${RULES}`, EXPECTED, go, [
    ["if let note = response.note {", "if let note = response.note, note.isEmpty {"],
    ["if runStartedAt == turn {", "if true {"],
    ["input = response.text ?? item.text", "input = item.text"],
    ["attachments = (response.attachments ?? []) + attachments", ""],
    ["if startPending, let status = workflowRun?.status, status != \"running\" {", "if false {"],
    ["|| (response.locked == true && startPending)", ""],
    ["if startPending, limitWait != nil {", "if false {"],
    ["if startPending, limitWait != nil {", "if limitWait != nil {"],
    ["timeline[index].ask?.answerable = ask.requestId == open", ""],
    ["guard !busy, !compacting else { throw APIError(status: 0, message: L(\"The current run must finish before /compact.\")) }", "guard !busy, !compacting else { return }"],
  ]);
});

// ── (6), (7): the history's rows and the field ──
const FIELD_RULES = `import Foundation
extension ChatViewModel {
${cut(chat("Blocks"), "    func addError(_ text", "    func pushInfo(")}
${cut(chat("Reconcile"), "    func takeOverHistory(", "    /// The reconciliation of a `connected`")}
    func runError(_ event: JSONValue) {
${cut(chat("Stream"), '            let code = event["code"]', '        case "compacting":')}
    }
    func send() async {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines), selectedAttachments = attachments
        var text = trimmed, display: String?
${cut(chat("Lifecycle"), "        guard !commandRunning else { return }", "        // If a turn was already running, this message")}
        sent.append(display ?? text)
    }
${cut(chat("Lifecycle"), "    private func takeOut(", "    /// The text that comes back from a failed send, before")}
}`;
const FIELD_HOST = `${SHIMS}
enum TimelineRole { case user, assistant, info, hint }
enum BlockKind { case text, error }
struct ChatBlock { var kind: BlockKind; var text: String }
struct TimelineItem {
    var role: TimelineRole, blocks: [ChatBlock], storedRow = 0
    init(role: TimelineRole, blocks: [ChatBlock]) { self.role = role; self.blocks = blocks }
    var isError: Bool { role == .assistant && blocks.allSatisfy { $0.kind == .error } }
}
struct LogEntry { let id: Int; let role: TimelineRole; let text: String }
struct Attachment: Hashable { let name: String }
enum SlashResult { case handled, notCommand, send(actual: String, display: String) }
@MainActor final class ChatViewModel {
    var timeline: [TimelineItem] = [], logRows: [LogEntry] = [], logBeforeWindow = 0, logOlder = false, logLoaded = true
    var joinedMidRun = false, historyAfterRun = false, streamOpen = false, streamGotText = false, openBubble: Int?
    /// What the next reload brings; nil: it fails.
    var stored: [LogEntry]?
    func finishAssistant() {}
    func closeOpenBubble() {}
    func buildTimeline(_ rows: [LogEntry]) -> [TimelineItem] { rows.map { TimelineItem(role: $0.role, blocks: [ChatBlock(kind: .text, text: $0.text)]) } }
    func applyTimeline(_ items: [TimelineItem]) { timeline = items }
    func reloadChatAndLog() async { if let stored { takeOverHistory(stored) } }
    var shown: String { timeline.flatMap(\\.blocks).map(\\.text).joined(separator: "|") }

    var input = "", attachments: [Attachment] = [], quotes: [String] = [], commandRunning = false, sent: [String] = [], draft = "?"
    let commands = Calls<SlashResult>()
    func runSlash(_ text: String, attachments: [Attachment]) async throws -> SlashResult { try await commands.next() }
    func dismissDraft() { draft = "" }
    func flushDraft() { draft = input }
}`;
const FIELD_DRIVER = `
@MainActor func main() async throws {
    var out: [String: [String]] = [:]
    let question = LogEntry(id: 1, role: .user, text: "question"), reason = LogEntry(id: 2, role: .hint, text: "reason")
    let named = try JSONDecoder().decode(JSONValue.self, from: Data("{\\"code\\":1,\\"stderr\\":\\"x\\",\\"rowId\\":2}".utf8))
    let unnamed = try JSONDecoder().decode(JSONValue.self, from: Data("{\\"code\\":1,\\"stderr\\":\\"x\\"}".utf8))
    func chat(joined: Bool, _ stored: [LogEntry]?) -> ChatViewModel { let m = ChatViewModel(); m.takeOverHistory([question]); m.joinedMidRun = joined; m.stored = stored; return m }
    for (name, event) in [("named", named), ("unnamed", unnamed)] {
        let live = chat(joined: false, nil); live.runError(event); let first = live.shown
        live.takeOverHistory([question]); let before = live.shown
        live.takeOverHistory([question, reason])
        let joined = chat(joined: true, [question, reason]); joined.runError(event); await settle()
        let failed = chat(joined: true, nil); failed.runError(event); await settle()
        out[name] = [first, before, live.shown, joined.shown, failed.shown]
    }
    func command(_ answer: Result<SlashResult, Error>, meanwhile: (ChatViewModel) -> Void) async -> ChatViewModel {
        let m = ChatViewModel(); m.input = "/goal ship"; m.attachments = [Attachment(name: "a")]
        let first = Task { await m.send() }; await settle()
        let second = Task { await m.send() }; await settle()
        meanwhile(m)
        await m.commands.answer(answer); await settle()
        if m.commands.count > 1 { await m.commands.answer(answer) }
        await first.value; await second.value
        return m
    }
    func state(_ m: ChatViewModel) -> String { "\\(m.sent.joined(separator: ",")) \\(m.commands.count) [\\(m.input)] [\\(m.draft)] \\(m.attachments.map(\\.name).joined(separator: ",")) \\(m.commandRunning)" }
    let goal = Result<SlashResult, Error>.success(.send(actual: "ship", display: "/goal ship"))
    out["command"] = [
        state(await command(goal) { _ in }),
        state(await command(goal) { $0.input = "/goal ship\\nand the docs"; $0.attachments.append(Attachment(name: "b")) }),
        state(await command(goal) { $0.input = "/goal ships" }),
        state(await command(.success(.handled)) { $0.input = "" }),
        state(await command(.failure(Refused(text: "no"))) { _ in }),
    ]
    let plain = ChatViewModel(); plain.input = " hello "; plain.attachments = [Attachment(name: "a")]; await plain.send()
    out["plain"] = [state(plain)]
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const ERROR = "Error (exit {code}):\n{stderr}";
const FIELD_EXPECTED = {
  named: [`question|${ERROR}`, `question|${ERROR}`, "question|reason", "question|reason", `question|${ERROR}`],
  unnamed: [`question|${ERROR}`, `question|${ERROR}`, `question|reason|${ERROR}`, `question|reason|${ERROR}`, `question|${ERROR}`],
  command: ["/goal ship 1 [] []  false", "/goal ship 1 [and the docs] [and the docs] b false", "/goal ship 1 [/goal ships] [/goal ships]  false", " 1 [] [] a false", " 1 [/goal ship] [?] a false"],
  plain: ["hello 0 [] []  false"],
};
const field = (rules) => runSwift({ "JSONValue.swift": read("Models", "JSONValue.swift"), "FieldHost.swift": FIELD_HOST, "FieldRules.swift": rules }, FIELD_DRIVER);

test("(6)–(7) a stored reason stands there once, a command goes out once", () => { assert.deepEqual(field(FIELD_RULES), FIELD_EXPECTED); });
test("counter-tests (6)–(7): the code as it was is caught", () => {
  caught(FIELD_RULES, FIELD_EXPECTED, field, [
    ["(item.isError && !rows.contains { $0.id == item.storedRow })", "item.isError"],
    ["if !logRows.contains(where: { $0.id == row }) { addError(notice, row: row) }", "if row == 0 { addError(notice, row: row) }"],
    ["guard !commandRunning else { return }", ""],
    ["return String(rest.drop(while: \\.isWhitespace))", "return \"\""],
    ["guard rest.first?.isWhitespace ?? true else { return now }", ""],
    ["attachments.removeAll { selectedAttachments.contains($0) }", "attachments = []"],
  ]);
});
test("(3) the mark for a turn that has not begun", () => {
  assert.match(chat("Lifecycle"), /if !wasRunning \{ startPending = true \}\n\s*busy = true/, "set with `busy`, not behind a running turn");
  assert.match(cut(chat("Stream"), 'case "run_started":', 'case "run_done"'), /startPending = false/);
  assert.match(cut(chat("Stream"), "        busy = running\n", "        await reconcileHistory("), /if running \{ startPending = false \}/, "a begin that fell into a gap");
  assert.match(chat("Stream"), /await reconcileHistory\(event, running: running\)\n\s*if Task\.isCancelled \{ return \}\n\s*if let open = event\["openAsk"\]\?\.stringValue \{ takeOverOpenAsk\(open\) \}/, "behind the rows it is about");
});
