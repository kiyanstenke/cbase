// iOS: answers that come late, and views that are gone by then. The rules are COMPILED out of the app's sources and driven with a
// client whose answers come when the case says so; what a view has to do with them is held by source.
//   (1) Code/BrowserPane.swift, the model: a pane left during the start opens no stream; a chosen agent browser stays chosen when the own
//       one answers after it; a start under way does not block the next choice; an agent's browser is never "started anew"; one that is
//       gone is fetched again when the pane comes back, and a restart shows the spinner, or says why it was refused
//   (2) Chat/ChatViewModel+DynTree.swift `loadDynTranscript`: an overtaken fetch is no error, a failed repeat leaves the rows
//   (3) Settings/WorkflowCapSection.swift: every tap counts from the one before, the last one arrives last, a failure goes back
//   (4) the views and AppState: one browser pane per model, the sign-in poll ends with the page, a failed change stays readable after the
//       reload, whatever opens a chat waits for the place of the last visit and gives way to what is opened after it, no stream in the background
// Counter-tests: each sabotage (on a copy) is caught by its check. The same in the app: `testBrowserFollowsTheScope`,
// `testDynamicWorkflowsCapCountsEveryTap`, `testRefusedChangesSayWhy`, `testNotificationOpensItsChatAtAColdStart`.
// macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-late-answers.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.resolve(here, "..", "..", "mobile", "CbaseMobile");
const read = (...p) => fs.readFileSync(path.join(ios, ...p), "utf8");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-late-answers-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
function runSwift(sources, driver) {
  const dir = path.join(tmp, String(++n));
  fs.mkdirSync(dir);
  const files = [...Object.entries(sources), ["main.swift", driver]].map(([name, text]) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; });
  try { execFileSync("xcrun", ["swiftc", "-Onone", ...files, "-o", path.join(dir, "run")], { stdio: "pipe" }); }
  catch (e) { throw new Error(`does not compile: ${String(e.stderr).split("\n").filter((l) => l.includes("error:")).slice(0, 5).join("\n")}`); }
  return JSON.parse(execFileSync(path.join(dir, "run"), [], { timeout: 60_000, encoding: "utf8" }));
}
function cut(text, from, to) {
  const a = text.indexOf(from), b = text.indexOf(to, a + 1);
  assert.ok(a >= 0 && b > a, `not found: ${from} … ${to}`);
  return text.slice(a, b);
}
function replaced(text, [old, fresh]) {
  assert.equal(text.split(old).length, 2, `anchor not exactly once: ${old}`);
  return text.replace(old, () => fresh);
}
/** Every sabotage has to change what the run says. */
function caught(source, expected, run, edits) {
  for (const edit of edits) {
    let got;
    try { got = run(replaced(source, edit)); } catch (e) { if (/anchor not|does not compile/.test(e.message)) throw e; got = "did not finish"; }
    assert.notDeepEqual(got, expected, `stayed green: ${edit[1] || `without ${edit[0]}`}`);
  }
}
const SHIMS = `import Foundation
func L(_ s: String, _ p: [String: Any] = [:]) -> String { s }
struct Refused: LocalizedError { let text: String; var errorDescription: String? { text } }
/// Everything that is ready to run on the main actor has run.
@MainActor func settle() async { for _ in 0..<200 { await Task.yield() } }
/// Calls that wait until the case answers them, in the order they came.
@MainActor final class Calls<Answer> {
    private var waiting: [CheckedContinuation<Answer, Error>] = []
    private(set) var count = 0
    func next() async throws -> Answer { count += 1; return try await withCheckedThrowingContinuation { waiting.append($0) } }
    func answer(_ r: Result<Answer, Error>, at index: Int = 0) async { waiting.remove(at: index).resume(with: r); await settle() }
}
`;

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
    func resume() { open = true }
    func cancel(with: URLSessionWebSocketTask.CloseCode, reason: Data?) { open = false; drop() }
    func send(_ m: Message, completionHandler: @escaping (Error?) -> Void) {}
    func receive() async throws -> Message { try await withCheckedThrowingContinuation { waiting = $0 } }
    /// The line breaks, or the server no longer knows the browser.
    func drop() { waiting?.resume(throwing: CancellationError()); waiting = nil }
}
struct BrowserEnsureResponse { var id: String?; var error: String? }
struct AgentBrowserInfo { let id: String; var kind = "agent"; var profile: String }
struct AgentBrowsersResponse { var browsers: [AgentBrowserInfo] }
struct BrowserInput { var message: [String: JSONValue] = [:] }
@MainActor final class BrowserVideoRenderer {
    var onNeedKeyFrame: () -> Void = {}
    func clear() {}
    func reset() {}
    func render(_ f: BrowserVideoFrame) {}
}
enum Method { case delete }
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
}
await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const BROWSER_EXPECTED = {
  started: "own?w=390&h=700|false", left: "|0", back: "own?w=390&h=700|1", backDuring: "1", backDuringThen: "own?w=390&h=700",
  agent: "agent-7|true|agent-7?w=390&h=700", agentLateError: "agent-7|", ownAgain: "2", ownAgainThen: "second|false|false|second?w=390&h=700",
  restart: "/api/browsers/second|third?w=390&h=700", restartAgent: "1|agent-7",
  backToADeadOne: "false", backToADeadOneThen: "new?w=390&h=700", refused: "true|new|busy", restarting: "false|true|",
};
const browserRun = (model) => runSwift({
  "Shims.swift": SHIMS + BROWSER_SHIMS, "Told.swift": `import Foundation\nimport Combine\n${cut(read("Kit", "Told.swift"), "@MainActor\nfinal class Told", "\n/// The reason, where")}`,
  "JSONValue.swift": read("Models", "JSONValue.swift"), "BrowserVideoFrame.swift": read("Code", "BrowserVideoFrame.swift"),
  "Model.swift": `import Foundation\nimport Combine\n${model.replaceAll("URLSessionWebSocketTask", "FakeSocket")}`,
}, BROWSER_DRIVER);

test("(1) the browser's model: late answers and a pane that went", () => assert.deepEqual(browserRun(MODEL), BROWSER_EXPECTED));
test("(1) counter-tests: each sabotage is caught", () => caught(MODEL, BROWSER_EXPECTED, browserRun, [
  ["guard shown, !browserId.isEmpty", "guard !browserId.isEmpty"],
  ["post(\"\\(apiBase)/browser/ensure\")\n            guard mine == choice else { return }", "post(\"\\(apiBase)/browser/ensure\")"],
  ["        } catch {\n            guard mine == choice else { return }\n", "        } catch {\n"],
  ["        choice += 1\n        starting = false\n", "        choice += 1\n"],
  ["!browserId.isEmpty, !watchingAgent else", "!browserId.isEmpty else"],
  ["stays \"closed\".\n        ensuredForIncident = false\n", "stays \"closed\".\n"],
  ["        error = \"\"\n        gone = false\n", "        error = \"\"\n"],
  ["guard await told.send({ _ = try await client.send(\"/api/browsers/\\(id)\", method: .delete) }), mine == choice", "_ = try? await client.send(\"/api/browsers/\\(id)\", method: .delete)\n        guard mine == choice"],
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
  pollEndsWithPage: (v) => /\.task\(id: connecting\) \{\n\s*while let id = connecting \{\n\s*do \{ try await Task\.sleep\(nanoseconds: 2_500_000_000\) \} catch \{ return \}/.test(v.provider) && !/onChange\(of: connecting\)/.test(v.provider),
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
    ["noSilentSave", "provider", ["await change { _ = try await client.send(\"/api/provider\"", "_ = try? await client.send(\"/api/provider\""]],
    ["reasonSurvivesReload", "notify", ["error = failure", "error = \"\""]],
    ["reasonSurvivesReload", "agents", ["await load(after: error.localizedDescription)", "await load()"]],
    ["signOutReadsOk", "provider", ["if r.ok == false {", "if false {"]],
  ]) assert.deepEqual(failing({ ...VIEWS, [view]: replaced(VIEWS[view], edit) }), [check]);
});
