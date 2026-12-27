// iOS: answers that come late, and views that are gone by then. The rules are COMPILED out of the app's sources and driven with a
// client whose answers come when the case says so; what a view has to do with them is held by source.
//   (1) Code/BrowserPane.swift, the model: a pane left during the start opens no stream; a chosen agent browser stays chosen when the own
//       one answers after it; a start under way does not block the next choice; an agent's browser is never "started anew"; one that is
//       gone is fetched again when the pane comes back, and a restart shows the spinner, or says why it was refused; a line that no longer
//       answers a ping is over, and a server that is not there is asked again
//   (2) Chat/ChatViewModel+DynTree.swift `loadDynTranscript`: an overtaken fetch is no error, a failed repeat leaves the rows
//   (3) Settings/WorkflowCapSection.swift: every tap counts from the one before, the last one arrives last, a failure goes back
//   (4) the views and AppState: one browser pane per model, the sign-in poll ends with the page, a failed change stays readable after the
//       reload, whatever opens a chat waits for the place of the last visit and gives way to what is opened after it, no stream in the background
// Counter-tests: each sabotage (on a copy) is caught by its check. The same in the app: `testBrowserFollowsTheScope`,
// `testDynamicWorkflowsCapCountsEveryTap`, `testRefusedChangesSayWhy`, `testNotificationOpensItsChatAtAColdStart`.
// macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-late-answers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, replaced, runSwift, SHIMS, toldSource } from "./lib/swift-run.mjs";

// ── (1) The browser's model ──
const PANE = read("Code", "BrowserPane.swift");
const MODEL = cut(PANE, "@MainActor\nfinal class BrowserSessionModel", "\nstruct BrowserPane: View");
const BROWSER_SHIMS = `import Combine
import CoreGraphics
final class FakeSocket {
    typealias Message = URLSessionWebSocketTask.Message
    var maximumMessageSize = 0
    private(set) var open = false
    private var waiting: CheckedContinuation<Message, Error>?
    private(set) var resumed = false
    func resume() { open = true; resumed = true }
    func cancel(with: URLSessionWebSocketTask.CloseCode, reason: Data?) { open = false; drop() }
    private(set) var pings = 0
    func send(_ m: Message, completionHandler: @escaping (Error?) -> Void) { pings += 1 }
    /// The server says something; what nobody waits for yet is there when somebody does.
    private var said: [String] = []
    func say(_ text: String = "{\\"type\\":\\"pong\\"}") { if let w = waiting { waiting = nil; w.resume(returning: .string(text)) } else { said.append(text) } }
    /// On the main actor like the model: off it, an answer would come when a thread is free, on a loaded machine only after three pings.
    @MainActor func receive() async throws -> Message {
        if !said.isEmpty { return .string(said.removeFirst()) }
        return try await withCheckedThrowingContinuation { waiting = $0 }
    }
    /// The line breaks, or the server no longer knows the browser.
    func drop() { waiting?.resume(throwing: CancellationError()); waiting = nil }
}
struct BrowserEnsureResponse { var id: String?; var error: String? }
struct AgentBrowserInfo { let id: String; var kind = "agent"; var profile: String }
struct AgentBrowsersResponse { var browsers: [AgentBrowserInfo] }
enum BrowserInput { case text(String, paste: Bool = false); static let textMax = 3; var message: [String: JSONValue] { [:] } }
@MainActor final class BrowserVideoRenderer {
    var onNeedKeyFrame: () -> Void = {}
    func clear() {}
    func reset() {}
    func render(_ f: BrowserVideoFrame) {}
}
/// What stands beside the picture (web/test/ios-browser-logins.test.mjs).
@MainActor final class BrowserLogins {
    private(set) var locked = false, shown = ""
    init(client: APIClient) {}
    func shows(_ id: String) { if id != shown { (shown, locked) = (id, false) } }
    func heard(_ event: String, _ data: JSONValue) { if event == "hello" || event == "locked" { locked = data["locked"]?.boolValue ?? false } }
}
enum Method { case delete }
struct APIError: LocalizedError { let status: Int; var errorDescription: String? { "status \(status)" } }
@MainActor final class APIClient {
    let ensures = Calls<BrowserEnsureResponse>()
    var sockets: [(path: String, query: String, socket: FakeSocket)] = []
    var deleted: [String] = []
    var refuse = ""
    func post(_ path: String) async throws -> BrowserEnsureResponse { try await ensures.next() }
    func get(_ path: String) async throws -> AgentBrowsersResponse { AgentBrowsersResponse(browsers: []) }
    func send(_ path: String, method: Method) async throws -> Data { if !refuse.isEmpty { throw Refused(text: refuse) }; deleted.append(path); return Data() }
    func webSocket(_ path: String, query: [URLQueryItem]) throws -> FakeSocket {
        let s = FakeSocket()
        sockets.append((path, query.map { "\\($0.name)=\\($0.value ?? "")" }.joined(separator: "&"), s))
        return s
    }
    var open: String { sockets.filter { $0.socket.open }.map { $0.path.split(separator: "/")[2] + "?" + $0.query }.joined(separator: ",") }
}
`;
const BROWSER_DRIVER = String.raw`
import Foundation
var out: [String: String] = [:]
@MainActor func fresh() -> (APIClient, BrowserSessionModel) {
    let client = APIClient()
    let model = BrowserSessionModel(client: client, apiBase: "/p")
    model.layout(box: CGSize(width: 390, height: 700))
    return (client, model)
}
@MainActor func run() async {
    let agent = AgentBrowserInfo(id: "agent-7", profile: "chat-1")
    func own(_ id: String) -> Result<BrowserEnsureResponse, Error> { .success(BrowserEnsureResponse(id: id, error: nil)) }

    var (c, m) = fresh()
    m.show(); await settle()
    await c.ensures.answer(own("own"))
    out["started"] = "\(c.open)|\(m.starting)"

    // While cbase signs in the pane says so: from the first word of the line, and in between; another browser is not locked by it.
    let line = c.sockets[0].socket
    var locks: [Bool] = []
    for text in [#"{"event":"hello","data":{"kind":"user","locked":true}}"#, #"{"event":"locked","data":{"locked":false}}"#, #"{"event":"locked","data":{"locked":true}}"#] {
        line.say(text); await settle()
        locks.append(m.logins.locked)
    }
    m.watch(agent: agent)
    out["locked"] = "\(locks)|\(m.logins.locked)"

    // Left during the start; back after it.
    (c, m) = fresh()
    m.show(); await settle()
    m.hide()
    await c.ensures.answer(own("own"))
    out["left"] = "\(c.open)|\(c.sockets.count)"
    m.show(); await settle()
    out["back"] = "\(c.open)|\(c.ensures.count)"

    // Left and back again while the start is still under way: one start, and its answer connects.
    (c, m) = fresh()
    m.show(); await settle()
    m.hide(); m.show(); await settle()
    out["backDuring"] = "\(c.ensures.count)"
    await c.ensures.answer(own("own"))
    out["backDuringThen"] = c.open

    // An agent's browser chosen while the own one starts; the late answer changes nothing, a late failure neither.
    (c, m) = fresh()
    m.show(); await settle()
    m.watch(agent: agent)
    await c.ensures.answer(own("own"))
    out["agent"] = "\(m.browserId)|\(m.watchingAgent)|\(c.open)"
    (c, m) = fresh()
    m.show(); await settle()
    m.watch(agent: agent)
    await c.ensures.answer(.failure(Refused(text: "late")))
    out["agentLateError"] = "\(m.browserId)|\(m.error)"

    // … and back to the own one before the first start answered: a second start, only its answer counts.
    (c, m) = fresh()
    m.show(); await settle()
    m.watch(agent: agent)
    m.stopWatching(); await settle()
    out["ownAgain"] = "\(c.ensures.count)"
    guard c.ensures.count == 2 else { return }
    await c.ensures.answer(own("second"), at: 1)
    await c.ensures.answer(own("first"))
    out["ownAgainThen"] = "\(m.browserId)|\(m.watchingAgent)|\(m.starting)|\(c.open)"

    // Starting anew: the own browser is ended and started, an agent's is left alone.
    let again = Task { await m.restart() }
    await settle()
    await c.ensures.answer(own("third"))
    await again.value
    out["restart"] = c.deleted.joined(separator: ",") + "|" + c.open
    m.watch(agent: agent)
    await m.restart()
    out["restartAgent"] = "\(c.deleted.count)|\(m.browserId)"

    // The stream breaks, the pane is left before it is fetched again; back, the browser is gone: fetched again, not "closed" for good.
    (c, m) = fresh()
    m.show(); await settle()
    await c.ensures.answer(own("own"))
    c.sockets[0].socket.drop(); await settle()
    m.hide(); m.show(); await settle()
    c.sockets[1].socket.drop(); await settle()
    out["backToADeadOne"] = "\(m.gone)"
    guard !m.gone else { return }
    while c.ensures.count < 2 { await Task.yield() }
    await c.ensures.answer(own("new"))
    out["backToADeadOneThen"] = c.open

    // It breaks again before it was up: closed. Restarting refused: it stays, with the reason. Restarting: no longer "closed".
    c.sockets[2].socket.drop(); await settle()
    c.refuse = "busy"
    await m.restart()
    out["refused"] = "\(m.gone)|\(m.browserId)|\(m.told.reason)"
    c.refuse = ""
    let last = Task { await m.restart() }
    await settle()
    out["restarting"] = "\(m.gone)|\(m.starting)|\(m.told.reason)"
    await c.ensures.answer(own("last"))
    await last.value

    // A reason belongs to the pane that was left, and to the browser that was meant.
    c.refuse = "busy"
    await m.restart()
    m.hide()
    out["reasonLeft"] = m.told.reason
    m.show(); await settle()
    await m.restart()
    m.watch(agent: agent)
    out["reasonOther"] = m.told.reason
}
await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const BROWSER_EXPECTED = {
  started: "own?w=390&h=700|false", locked: "[true, false, true]|false", left: "|0", back: "own?w=390&h=700|1", backDuring: "1", backDuringThen: "own?w=390&h=700",
  agent: "agent-7|true|agent-7?w=390&h=700", agentLateError: "agent-7|", ownAgain: "2", ownAgainThen: "second|false|false|second?w=390&h=700",
  restart: "/api/browsers/second|third?w=390&h=700", restartAgent: "1|agent-7",
  backToADeadOne: "false", backToADeadOneThen: "new?w=390&h=700", refused: "true|new|busy", reasonLeft: "", reasonOther: "", restarting: "false|true|",
};
const browserRun = (model, driver = BROWSER_DRIVER) => runSwift({
  "Shims.swift": SHIMS + BROWSER_SHIMS, "Told.swift": toldSource(),
  "JSONValue.swift": read("Models", "JSONValue.swift"), "BrowserVideoFrame.swift": read("Code", "BrowserVideoFrame.swift"),
  "Model.swift": `import Foundation\nimport Combine\n${model.replaceAll("URLSessionWebSocketTask", "FakeSocket")}`,
}, driver);

test("(1) the browser's model: late answers and a pane that went", () => assert.deepEqual(browserRun(MODEL), BROWSER_EXPECTED));
test("(1) counter-tests: each sabotage is caught", () => caught(MODEL, BROWSER_EXPECTED, browserRun, [
  ["guard shown, !browserId.isEmpty", "guard !browserId.isEmpty"],
  ["        logins.heard(event, payload)\n", ""],
  ["        logins.shows(\"\")\n", ""],
  ["post(\"\\(apiBase)/browser/ensure\")\n            guard mine == choice else { return }", "post(\"\\(apiBase)/browser/ensure\")"],
  ["        } catch {\n            guard mine == choice else { return }\n", "        } catch {\n"],
  ["        starting = false\n        ", "        "],
  ["        shown = false\n        told.say(\"\")\n", "        shown = false\n"],
  ["        choice += 1\n        told.say(\"\")\n", "        choice += 1\n"],
  ["!browserId.isEmpty, !watchingAgent else", "!browserId.isEmpty else"],
  ["stays \"closed\".\n        ensuredForIncident = false\n", "stays \"closed\".\n"],
  ["        error = \"\"\n        gone = false\n", "        error = \"\"\n"],
  ["guard await told.send({ _ = try await client.send(\"/api/browsers/\\(id)\", method: .delete) }), mine == choice", "_ = try? await client.send(\"/api/browsers/\\(id)\", method: .delete)\n        guard mine == choice"],
]));

// A line that is dead without saying so, and a server that is not there: the same model on a clock that only the case moves, from one
// deadline to the next. (On a real clock, however fast, a machine that stands still for a moment misses three pings.)
const LINE_DRIVER = String.raw`
import Foundation
var out: [String: String] = [:]
/// Whoever sleeps in the model waits here until the case has moved the time to its deadline.
@MainActor enum Clock {
    private static var now: UInt64 = 0
    private static var waiting: [(due: UInt64, go: CheckedContinuation<Void, Never>)] = []
    static func sleep(nanoseconds: UInt64) async throws { await withCheckedContinuation { waiting.append((now + nanoseconds, $0)) } }
    static func next() async {
        guard let i = waiting.indices.min(by: { waiting[$0].due < waiting[$1].due }) else { return }
        let w = waiting.remove(at: i)
        now = w.due
        w.go.resume()
        await settle()
    }
}
/// Gives up after some deadlines, so a sabotage ends as well.
@MainActor func until(_ done: () -> Bool) async { var n = 0; while !done(), n < 200 { n += 1; await Clock.next() } }
@MainActor func run() async {
    let client = APIClient(), m = BrowserSessionModel(client: client, apiBase: "/p")
    let own: Result<BrowserEnsureResponse, Error> = .success(BrowserEnsureResponse(id: "own", error: nil))
    m.layout(box: CGSize(width: 390, height: 700))

    // The server is not there: asked again by itself, the reason stays until a start has gone through.
    m.show(); await settle()
    await client.ensures.answer(.failure(URLError(.cannotConnectToHost)))
    out["down"] = "\(m.error.isEmpty)"
    await until { client.ensures.count == 2 }
    out["asksAgain"] = "\(m.error.isEmpty)|\(m.starting)"
    await client.ensures.answer(.failure(APIError(status: 502)))
    await until { client.ensures.count == 3 }
    await client.ensures.answer(own)
    out["up"] = "\(m.error)|\(client.sockets.count)"

    // Every ping answered: the line stays, however long.
    let first = client.sockets[0].socket
    var answered = 0
    for _ in 0..<8 { await until { first.pings > answered || !first.open }; answered = first.pings; first.say(); await settle() }
    out["alive"] = "\(client.sockets.count)|\(first.open)"
    // No answer any more: after three pings the line is over and the browser is fetched again.
    await until { client.ensures.count == 4 }
    out["dead"] = "\(first.open)|\(first.pings >= answered + 3)"
    await client.ensures.answer(own)
    out["new"] = "\(client.sockets.count)|\(client.sockets[1].socket.resumed)"

    // A paste the server would drop is said and not sent; the next one that goes takes the words away.
    let line = client.sockets[1].socket
    out["paste"] = [BrowserInput.text("four", paste: true), .text("abc", paste: true), .text("typed")].map { input in
        let before = line.pings
        m.send(input)
        return "\(line.pings - before) \(m.told.reason.prefix(18))"
    }.joined(separator: "|")

    // A refusal is not repeated, and a pane that went asks no more.
    let refused = APIClient(), r = BrowserSessionModel(client: refused, apiBase: "/p")
    r.show(); await settle()
    await refused.ensures.answer(.failure(APIError(status: 403)))
    let gone = APIClient(), g = BrowserSessionModel(client: gone, apiBase: "/p")
    g.show(); await settle()
    await gone.ensures.answer(.failure(URLError(.timedOut)))
    g.hide()
    let before = gone.ensures.count
    // The clock: a line of its own, whose first three pings come in any case.
    let clock = APIClient(), c = BrowserSessionModel(client: clock, apiBase: "/p")
    c.show(); await settle()
    await clock.ensures.answer(own)
    await until { clock.sockets[0].socket.pings == 3 }
    out["quiet"] = "\(refused.ensures.count)|\(gone.ensures.count - before)"
}
await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const LINE_EXPECTED = { down: "false", asksAgain: "false|true", up: "|1", alive: "1|true", dead: "false|true", new: "2|true", paste: "0 Nothing was pasted|1 |1 ", quiet: "1|0" };
const lineRun = (model) => browserRun(model.replaceAll("Task.sleep(", "Clock.sleep("), LINE_DRIVER);
test("(1) the browser's model: a dead line is noticed, an unreachable server is asked again", () => assert.deepEqual(lineRun(MODEL), LINE_EXPECTED));
test("(1) counter-tests: each sabotage of the line is caught", () => caught(MODEL, LINE_EXPECTED, lineRun, [
  ["                guard self.unanswered < 3 else { self.socketEnded(id: id); return }\n", ""],
  ["                self.unanswered = 0\n", ""],
  ["            if n > BrowserInput.textMax { return }\n", ""],
  ["{ tryAgain() }", "{ }"],
  ["        if !again {\n            error = \"\"\n            pause = 0\n        }\n", "        error = \"\"\n"],
  ["if error is URLError || (error as? APIError).map({ $0.status >= 500 }) == true { tryAgain() }", "tryAgain()"],
]));

// ── (2) The transcript of a workflow agent ──
const TREE = read("Chat", "ChatViewModel+DynTree.swift");
const TRANSCRIPT = TREE.slice(TREE.indexOf("    func loadDynTranscript("), TREE.lastIndexOf("}"));
const TRANSCRIPT_DRIVER = String.raw`
import Foundation
var out: [String: String] = [:]
@MainActor func run() async {
    let m = Model()
    func show() -> String { switch m.dynTranscripts["r:1"] { case nil: return "-"; case .loading?: return "loading"; case .rows(let r)?: return r.joined(); case .error(let e)?: return "error " + e } }
    func fetch(_ r: Result<DynTranscript.Response, Error>) async { let t = Task { await m.loadDynTranscript(runId: "r", n: 1) }; await settle(); await m.client.calls.answer(r); await t.value }
    await fetch(.failure(Refused(text: "offline")))
    out["first"] = show()
    await fetch(.success(.init(rows: ["a"])))
    out["rows"] = show()
    await fetch(.failure(CancellationError()))
    out["overtaken"] = show()
    await fetch(.failure(Refused(text: "offline")))
    out["repeatFailed"] = show()
    m.dynTranscripts = [:]
    await fetch(.failure(CancellationError()))
    out["overtakenFirst"] = show()
}
await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const TRANSCRIPT_EXPECTED = { first: "error offline", rows: "a", overtaken: "a", repeatFailed: "a", overtakenFirst: "loading" };
const transcriptRun = (body) => runSwift({ "Shims.swift": SHIMS, "Model.swift": `import Foundation
enum DynTranscript { case loading, rows([String]), error(String)
    struct Response { let rows: [String] }
    static func key(runId: String, n: Int) -> String { "\\(runId):\\(n)" } }
@MainActor final class Client { let calls = Calls<DynTranscript.Response>(); func get(_ path: String) async throws -> DynTranscript.Response { try await calls.next() } }
@MainActor final class Model {
    let client = Client(), isDraft = false, chat = (id: "c", title: "")
    var dynTranscripts: [String: DynTranscript] = [:]
${body}
}
` }, TRANSCRIPT_DRIVER);
test("(2) a workflow agent's transcript: an overtaken fetch is no error, a failed repeat keeps the rows", () => assert.deepEqual(transcriptRun(TRANSCRIPT), TRANSCRIPT_EXPECTED));
test("(2) counter-tests: each sabotage is caught", () => caught(TRANSCRIPT, TRANSCRIPT_EXPECTED, transcriptRun, [
  ["catch is CancellationError {", "catch is DecodingError {"],
  ["            if case .rows = dynTranscripts[key] { return }\n", ""],
]));

// ── (3) The stepper of the concurrency cap ──
const CAP = read("Settings", "WorkflowCapSection.swift");
const CAP_RULE = cut(CAP, "    private func change(_ fresh: Int)", "\n}\n\nextension WorkflowCapDoc");
const CAP_DOC = cut(CAP, "struct WorkflowCapDoc", "\nstruct WorkflowCapSection") + CAP.slice(CAP.indexOf("extension WorkflowCapDoc"));
const CAP_DRIVER = String.raw`
import Foundation
var out: [String: String] = [:]
@MainActor func run() async {
    let s = Section()
    func doc(_ cap: Int) -> Result<WorkflowCapDoc, Error> { .success(WorkflowCapDoc(cap: cap, preset: 8, max: 0, runCap: 8)) }
    func plus() { s.change(s.snapshot!.cap + 1) }
    // The first save is under way when the next two taps come.
    plus(); await settle()
    plus(); await settle()
    out["shown"] = "\(s.snapshot!.cap)|\(s.client.sent)"
    plus(); await settle()
    await s.client.calls.answer(doc(9))
    out["next"] = "\(s.snapshot!.cap)|\(s.client.sent)"
    guard s.client.sent.count == 2 else { return }
    await s.client.calls.answer(doc(11))
    out["done"] = "\(s.snapshot!.cap)|\(s.snapshot!.max)|\(s.client.sent)"
    plus(); await settle()
    await s.client.calls.answer(.failure(Refused(text: "offline")))
    out["failed"] = "\(s.snapshot!.cap)|\(s.error)"
}
await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const CAP_EXPECTED = { shown: "10|[9]", next: "11|[9, 11]", done: "11|64|[9, 11]", failed: "11|offline" };
const capRun = (rule) => runSwift({ "Shims.swift": SHIMS, "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"), "JSONValue.swift": read("Models", "JSONValue.swift"), "Section.swift": `import Foundation
${CAP_DOC}
@MainActor final class Client {
    let calls = Calls<WorkflowCapDoc>()
    var sent: [Int] = []
    func put<B: Encodable>(_ path: String, body: B) async throws -> WorkflowCapDoc {
        sent.append((try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as! [String: Int])["cap"]!)
        return try await calls.next()
    }
}
@MainActor final class Section {
    let client = Client()
    var session: (client: Client?, name: String) { (client, "") }
    var snapshot: WorkflowCapDoc? = WorkflowCapDoc(cap: 8, preset: 8, max: 64, runCap: 8)
    lazy var saved = snapshot
    var error = "", round = 0
    var inFlight: Task<Void, Never>?
${rule.replaceAll("private func", "func")}
}
` }, CAP_DRIVER);
test("(3) every tap on the stepper counts, and the last one arrives last", () => assert.deepEqual(capRun(CAP_RULE), CAP_EXPECTED));
test("(3) counter-tests: each sabotage is caught", () => caught(CAP_RULE, CAP_EXPECTED, capRun, [
  ["        snapshot = WorkflowCapDoc(cap: fresh, preset: now.preset, max: now.max, runCap: now.runCap)\n", ""],
  ["            await prior?.value\n", ""],
  ["            guard my == round else { return }\n            snapshot = saved\n", "            guard my == round else { return }\n"],
]));

// ── (4) The views and AppState ──
const VIEWS = {
  content: read("Shell", "CategoryContent.swift"), pane: PANE, state: read("Models", "AppState.swift"),
  provider: read("Settings", "ProviderSettings.swift"), notify: read("Settings", "NotifySettings.swift"), agents: read("Settings", "AgentModelSettings.swift"),
};
const CHECKS = {
  onePanePerModel: (v) => /BrowserPane\(model: browserModel, active: visible\(\.browser\)\)\n(?:\s*\/\/.*\n)*\s*\.id\(ObjectIdentifier\(browserModel\)\)/.test(v.content),
  oldModelLetsGo: (v) => /var browserModel: BrowserSessionModel\? \{\n\s*didSet \{ if oldValue !== browserModel \{ oldValue\?\.hide\(\) \} \}/.test(v.state),
  paneGoneNoStream: (v) => /\.onDisappear \{ model\.hide\(\) \}/.test(v.pane),
  noRestartForAgents: (v) => /if !model\.watchingAgent \{\n\s*Divider\(\)[^\n]*\n\s*PillButton\(title: L\("Restart browser"\)\)/.test(v.pane),
  chatWaitsForPlace: (v) => /func openCodingChat\([^\n]*\n\s*guard let mine = await startOpening\(\), await reach\([^\n]*for: mine\) else \{ return \}/.test(v.state)
    && /func openViewLink\((?:(?!openChat)[\s\S])*guard let mine = await startOpening\(\), await reach\([^\n]*for: mine\) else \{ return false \}/.test(v.state)
    && /if !placeRestored \{\n\s*guard client != nil, await withCheckedContinuation/.test(v.state),
  // The server may still be starting: the list is asked for until it came once, and the FIRST one restores the place.
  listUntilItCame: (v) => /while !placeRestored \{\n[^\n]*Task\.sleep[^\n]*\n\s*await loadWorkspaces\(\)/.test(v.state) && /if scopeToken\.isEmpty, let last = known \?\? list\.first \{\n\s*place\(/.test(v.state),
  lateOverview: (v) => /let fresh: WorkspaceOverview = [^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*guard id == activeWorkspaceId else \{ return \}/.test(v.state),
  noStreamInBackground: (v) => /var onScreen: Bool \{ active && scenePhase != \.background \}/.test(v.pane) && /\.onChange\(of: onScreen\)/.test(v.pane),
  pollEndsWithPage: (v) => /\.task\(id: connecting\) \{\n(?:(?!while|\n {8}\})[\s\S])*let round = login\.start\([^\n]*\n\s*defer \{ login\.end\(round\) \}\n\s*while connecting == open \{\n\s*do \{ try await Task\.sleep\(nanoseconds: 2_500_000_000\) \} catch \{ return \}/.test(v.provider) && !/onChange\(of: connecting\)/.test(v.provider),
  noSilentSave: (v) => !/try\? await client\.(send|put|patch|delete)/.test(v.provider + v.notify + v.agents),
  reasonSurvivesReload: (v) => /await load\(after: failure\)/.test(v.provider) && /await loadOpenRouter\(after: error\.localizedDescription\)/.test(v.provider)
    && /catch \{ await load\(after: error\.localizedDescription\) \}/.test(v.notify) && /await load\(after: error\.localizedDescription\)/.test(v.agents)
    && [v.provider, v.notify, v.agents].every((t) => /\n\s*error = failure\n/.test(t)),
  signOutReadsOk: (v) => /if r\.ok == false \{/.test(v.provider),
};
const failing = (v) => Object.entries(CHECKS).filter(([, ok]) => !ok(v)).map(([k]) => k);

test("(4) the views and AppState use the rules", () => assert.deepEqual(failing(VIEWS), []));
test("(4) counter-tests: each sabotage is caught", () => {
  for (const [check, view, edit] of [
    ["onePanePerModel", "content", [".id(ObjectIdentifier(browserModel))", ""]],
    ["oldModelLetsGo", "state", ["oldValue?.hide()", ""]],
    ["paneGoneNoStream", "pane", [".onDisappear { model.hide() }", ""]],
    ["noRestartForAgents", "pane", ["if !model.watchingAgent {\n                    Divider", "do {\n                    Divider"]],
    ["chatWaitsForPlace", "state", ["        guard let mine = await startOpening(), await reach(workspaceId: workspaceId, for: mine) else { return }\n", ""]],
    ["chatWaitsForPlace", "state", ["        guard let mine = await startOpening(), await reach(workspaceId: workspaceId, for: mine) else { return false }\n", ""]],
    ["listUntilItCame", "state", ["            while !placeRestored {", "            if !placeRestored {"]],
    ["lateOverview", "state", ["            guard id == activeWorkspaceId else { return }\n            overview = fresh", "            overview = fresh"]],
    ["noStreamInBackground", "pane", ["active && scenePhase != .background", "active"]],
    ["pollEndsWithPage", "provider", [".task(id: connecting) {", ".onChange(of: connecting) {"]],
    ["pollEndsWithPage", "provider", ["            defer { login.end(round) }\n", ""]],
    ["noSilentSave", "provider", ["await change { _ = try await client.send(\"/api/provider\"", "_ = try? await client.send(\"/api/provider\""]],
    ["reasonSurvivesReload", "notify", ["error = failure", "error = \"\""]],
    ["reasonSurvivesReload", "agents", ["await load(after: error.localizedDescription)", "await load()"]],
    ["signOutReadsOk", "provider", ["if r.ok == false {", "if false {"]],
  ]) assert.deepEqual(failing({ ...VIEWS, [view]: replaced(VIEWS[view], edit) }), [check]);
});
