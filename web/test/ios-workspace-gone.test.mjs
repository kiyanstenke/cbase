// iOS: a workspace was deleted, here, on another device or in a browser. The rules of `AppState` (Models/AppState.swift), the drafts of the chats (Chat/ChatViewModel+Draft.swift) and of the
// Code tab (Code/CodeEditing.swift) are COMPILED out of the app's sources (lib/swift-run.mjs) and driven with a client whose answers come when the case says so.
//   (1) whoever had it open stands in another one, or before the invitation to create one, and is told once; where it was deleted from the notice goes by itself, elsewhere it stays; the
//       event, the answer to the own request and the list may come in any order; a list from before the deletion does not bring it back
//   (2) nobody told: the list tells it, but a workspace that a failed or an overtaken reading did not name is not taken for deleted
//   (3) what this device remembered for it, its projects, chats and folders is forgotten, for all others kept; a late keystroke writes nothing back
//   (4) a notification or a link into it opens nothing and says so; without an answer of the server nothing is claimed
//   (6) a project gets another name, here, elsewhere or while nobody listened: the list, the overview, the entered project and what the next start remembers follow;
//       the sheet sends the trimmed name and nothing that is empty, too long or the same (Code/ProjectRename.swift)
//   (5) by source: the event of the stream and the list after every new connection
// The settings and the question: ios-workspace-settings.test.mjs. In the app: `WorkspaceUITests`. Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-workspace-gone.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { cut, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const RAW = { state: read("Models", "AppState.swift"), draft: read("Chat", "ChatViewModel+Draft.swift"), editing: read("Code", "CodeEditing.swift"), rules: read("Models", "WorkspaceDeletion.swift") };
const HOST = `${replaced(SHIMS, ["{ s }", "{ p.reduce(s) { $0.replacingOccurrences(of: \"{\\($1.key)}\", with: \"\\($1.value)\") } }"])}
struct APIError: LocalizedError { let status: Int; let message: String; let body: JSONValue? = nil; var isUnauthorized: Bool { status == 401 }; var errorDescription: String? { message } }
struct Project { let id: String; var name = "P" }
struct Workspace: Sendable { let id: String; var name: String; var projects: [Project] = [] }
extension Project: Sendable {}
struct EnteredProject { let id, name: String }
struct Overview { var projects: [Project] }
@MainActor final class GitModel { var scopeName = "" }
struct Row { let id: String }
enum HomeTab: String { case workspaces, profile }
enum WorkspaceCategory: String { case chats, code, workflows; static let legacyDynworkflows = "dynworkflows" }
enum WorkflowKind: String { case graph, dynamic }
enum AgentKind: String { case subagents, others }
enum VarsKind: String { case values, logins }
struct LoginCard { static let role = "login" }
struct LoginJump { let chatId: String }
struct BoardJump { static func entry(_ s: String) -> Int? { nil } }
enum BoardDrafts { nonisolated(unsafe) static var forgotten: [String] = []; static func forget(_ ids: [String]) { forgotten += ids } }
enum HTTPMethod { case delete }
@MainActor final class APIClient {
    let lists = Calls<[Workspace]>()
    func get(_ path: String) async throws -> [Workspace] { try await lists.next() }
    /// Only for the sheet's model, which is not driven here.
    func get<T: Decodable>(_ path: String, timeout: Double = 0) async throws -> T { throw Refused(text: "not here") }
    func send(_ path: String, method: HTTPMethod, body: some Encodable, timeout: Double) async throws -> Data { Data() }
}
@MainActor final class ChatList { let chats: [Row], folders: [Row]; init(_ ws: String) { chats = [Row(id: "chat-\\(ws)")]; folders = [Row(id: "folder-\\(ws)")] } }
@MainActor final class ChatViewModel {
    var chat: Row, input = "", quotes: [String] = [], attachments: [Attachment] = [], pendingUploads: [String: String] = [:], pastedPreviews: [String: String] = [:], draftKey: String
    var draftTask: Task<Void, Never>?
    static var quoteDeposit: [String: [String]] = [:], fileDeposit: [String: [Attachment]] = [:]
    init(_ key: String) { draftKey = key; chat = Row(id: key) }
    static func joinedDraft(_ a: String, _ b: String) -> String { a + b }
    func addError(_ s: String) {}
}
struct Attachment { let file: String }
`;
const stateOf = (s) => `import Foundation
import Combine
@MainActor final class AppState {
    var workspaces: [Workspace] = [], activeWorkspaceId: String?, enteredProject: EnteredProject?, overview: Overview?, gitModel: GitModel?, loadingWorkspaces = false, workspaceError = ""
    var workspaceSettings: Workspace?, deletedWorkspaces: Set<String> = [], notices: [String] = []
    var workspaceNotice: WorkspaceNotice? { didSet { if let n = workspaceNotice { notices.append("\\(n.title)|\\(n.text)|\\(n.passing)\\(n.left ? "|left" : "")") } } }
    var runningChats: Set<String> = [], unreadChats: Set<String> = [], workflowChats: [String: Int] = [:], collapsedChats: Set<String> = [], openChatFolders: Set<String> = [], appsSelectedProject: String?
    var selectedChatId: String?, showingChatOverview = false, showNotifications = false, showingCodingOverview = false, tab = HomeTab.workspaces, category = WorkspaceCategory.chats, workflowKind = WorkflowKind.graph, agentKind = AgentKind.subagents, varsKind = VarsKind.values
    var loginJump: LoginJump?, chatList: ChatList?, opened: [String] = [], overviews: [String] = []
    let codeDrafts = CodeDrafts(file: nil)
    let defaults = UserDefaults(suiteName: "cbase-test-\\(ProcessInfo.processInfo.processIdentifier)")!
    var client: APIClient? = APIClient()
    private var signedOut = 0, listAsked = 0, listRead = 0, deletingHere: Set<String> = [], remembered = RememberedPlaces(), scopeToken = "", opening = 0, placeRestored = false
    var pendingPushPayload: [AnyHashable: Any]?
    private var waitingForPlace: [CheckedContinuation<Bool, Never>] = []
    var activeWorkspace: Workspace? { workspaces.first { $0.id == activeWorkspaceId } }
    func leaveDraft() {}
    var drawersClosed = 0
    func closeDrawersAfterChoice() { drawersClosed += 1 }
    func reloadOverview() async { overviews.append(activeWorkspaceId ?? "-") }
    func openChat(_ id: String) { opened.append("\\(activeWorkspaceId ?? "-")/\\(id)"); selectedChatId = id }
    func openBoard(of: String, entry: Int) {}
    func openSettings(_ page: String) {}
    func enterProject(_ p: Project) { enteredProject = EnteredProject(id: p.id, name: p.name) }
    func leaveProject() { enteredProject = nil }
    private func rebuildScopeModels() {
        guard let w = activeWorkspace else { chatList = nil; scopeToken = ""; return }
        scopeToken = w.id; chatList = ChatList(w.id)
    }
${cut(s, "    /// Something is opened from outside", "    func detach()")}
${cut(s, "    private func persistScope()", "    /// Reloads the workspaces (including")}
${cut(s, "    /// False if the list could not be read.", "    /// The user enters a workspace.")}
${cut(s, "    /// Into a workspace; `restore`", "    func enterProject(")}
    func event(_ type: String, _ event: JSONValue) {
        if false {
${cut(s, '        } else if type == "workspace_deleted"', '        } else if type == "skills"')}
        }
    }
${cut(s, "    /// Open the target of a native notification.", "extension AppState {")}`;
const sources = (raw = RAW) => ({
  "Host.swift": HOST, "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"), "FileText.swift": read("Kit", "FileText.swift"),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "/// In place of a list")}`,
  "Rules.swift": raw.rules, "Editing.swift": raw.editing, "Draft.swift": raw.draft, "State.swift": stateOf(raw.state),
});
const DRIVER = String.raw`
var out: [String: Any] = [:]
func ws(_ id: String, _ name: String = "") -> Workspace { Workspace(id: id, name: name.isEmpty ? id.uppercased() : name, projects: [Project(id: "proj-" + id)]) }
func json(_ s: String) -> JSONValue { try! JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) }
let gone = json(#"{"type":"workspace_deleted","workspaceId":"a","name":"Shop","projectIds":["proj-a"],"chatIds":["chat-a","old-a"],"folderIds":["folder-a"]}"#)
@MainActor func list(_ s: AppState, _ answer: Result<[Workspace], Error>, at i: Int = 0) async { await s.client!.lists.answer(answer, at: i) }
@MainActor func read(_ s: AppState, _ answer: Result<[Workspace], Error>) async { let t = Task { await s.loadWorkspaces() }; await settle(); await list(s, answer); _ = await t.value; await settle() }
/// Signed in, with "a" open as the last visit left it.
@MainActor func fresh(_ all: [Workspace] = [ws("a", "Shop"), ws("b"), ws("c")]) async -> AppState {
    let s = AppState()
    s.defaults.removePersistentDomain(forName: "cbase-test-\(ProcessInfo.processInfo.processIdentifier)")
    s.activeWorkspaceId = "a"
    await read(s, .success(all))
    return s
}
@MainActor func at(_ s: AppState) -> String { "\(s.activeWorkspaceId ?? "-")|\(s.workspaces.map(\.id).joined())|\(s.enteredProject?.id ?? "-")|\(s.selectedChatId ?? "-")|\(s.chatList?.chats.first?.id ?? "-")|\(s.defaults.string(forKey: "cbase.mobile.ws") ?? "-")" }
@MainActor func main() async {
    // (1)
    var s = await fresh()
    out["start"] = [at(s), s.notices.joined()]
    s.enterProject(Project(id: "proj-a")); s.openChat("chat-a")
    s.event("workspace_deleted", gone); await settle()
    out["elsewhere"] = [at(s), s.notices.joined(separator: ";"), "\(s.showingChatOverview)", s.overviews.last ?? ""]
    // The event again, the list from before and the list from after.
    s.event("workspace_deleted", gone)
    await read(s, .success([ws("a", "Shop"), ws("b"), ws("c")]))
    out["listFromBefore"] = [at(s)]
    await read(s, .success([ws("b"), ws("c")]))
    out["once"] = [at(s), "\(s.notices.count)"]

    s = await fresh()
    s.workspaceSettings = ws("a", "Shop")
    s.deletesHere("a", true)
    s.event("workspace_deleted", gone); s.workspaceDeleted(s.gone(ws("a", "Shop")))
    out["here"] = [at(s), s.notices.joined(separator: ";")]
    // What stayed on the server only the event knows, and it may come after the answer: said all the same, and until it is closed.
    let stayed = json(#"{"type":"workspace_deleted","workspaceId":"a","name":"Shop","leftBehind":["/srv/a/x","/srv/a/y"]}"#)
    s = await fresh()
    s.deletesHere("a", true); s.workspaceDeleted(s.gone(s.workspaces[0])); s.event("workspace_deleted", stayed)
    out["left"] = [at(s), s.notices.joined(separator: ";")]
    s = await fresh()
    s.event("workspace_deleted", stayed); s.event("workspace_deleted", stayed)
    out["leftElsewhere"] = s.notices
    // The same with what stays on the machines.
    let there = json(#"{"type":"workspace_deleted","workspaceId":"a","name":"Shop","onMachines":[{"machine":"MacBook","root":"/m/a","unfetched":true}]}"#)
    s = await fresh()
    s.deletesHere("a", true); s.workspaceDeleted(s.gone(s.workspaces[0])); s.event("workspace_deleted", there)
    out["machines"] = [s.notices.joined(separator: ";")]
    s = await fresh()
    s.deletesHere("a", true); s.workspaceDeleted(s.gone(s.workspaces[0], onMachines: LeftOnMachine.all(there["onMachines"])))
    out["machinesFromTheAnswer"] = s.notices
    s = await fresh()
    s.deletesHere("a", true); s.workspaceDeleted(s.gone(s.workspaces[0])); s.event("workspace_deleted", gone)
    out["hereAnswerFirst"] = [at(s), s.notices.joined(separator: ";")]
    s = await fresh()
    s.deletesHere("a", true); s.deletesHere("a", false); s.event("workspace_deleted", gone)
    out["refusedThenElsewhere"] = s.notices
    // Another than the open one: nobody has to be told, but whoever has its settings open.
    s = await fresh(); s.openChat("chat-a")
    s.event("workspace_deleted", json(#"{"workspaceId":"b","name":"B"}"#))
    out["other"] = [at(s), s.notices.joined()]
    s.workspaceSettings = ws("c")
    s.event("workspace_deleted", json(#"{"workspaceId":"c","name":"C"}"#))
    out["otherSettings"] = [at(s), s.notices.joined()]
    s = await fresh([ws("a", "Shop")])
    s.openChat("chat-a")
    s.event("workspace_deleted", gone)
    out["last"] = [at(s), s.notices.joined(), "\(s.overview == nil)", "\(s.drawersClosed)"]
    // A new one after the last: it opens like a first one.
    await read(s, .success([ws("n")]))
    out["afterLast"] = [at(s)]
    s = await fresh()
    s.event("workspace_renamed", json(#"{"workspaceId":"b","name":"Bakery"}"#)); s.event("workspace_renamed", json(#"{"workspaceId":"x","name":"X"}"#))
    out["renamed"] = s.workspaces.map(\.name)

    // (6)
    s = await fresh(); s.enterProject(Project(id: "proj-a", name: "P")); s.overview = Overview(projects: [Project(id: "proj-a"), Project(id: "other")]); s.gitModel = GitModel()
    func named() -> [String] { [s.workspaces.flatMap(\.projects).map(\.name).joined(separator: ","), s.overview?.projects.map(\.name).joined(separator: ",") ?? "-", s.enteredProject?.name ?? "-", s.gitModel?.scopeName ?? "-", (s.defaults.stringArray(forKey: "cbase.mobile.proj:a") ?? []).joined(separator: ",")] }
    s.event("project_renamed", json(#"{"workspaceId":"b","projectId":"proj-b","name":"Beans"}"#))
    out["otherProject"] = named()
    s.event("project_renamed", json(#"{"workspaceId":"a","projectId":"proj-a","name":"source code"}"#))
    out["projectRenamed"] = named()
    await read(s, .success([Workspace(id: "a", name: "Shop", projects: [Project(id: "proj-a", name: "later")])]))
    out["projectRenamedUnheard"] = named()

    // (2)
    s = await fresh(); s.openChat("chat-a")
    await read(s, .success([ws("b"), ws("c")]))
    out["slept"] = [at(s), s.notices.joined()]
    s = await fresh()
    await read(s, .failure(Refused(text: "down")))
    out["failedList"] = [at(s), s.notices.joined(), s.workspaceError]
    // Two questions: the second answer names a new workspace, the first one, which comes after it, does not know it yet.
    s = await fresh()
    let one = Task { await s.loadWorkspaces() }; await settle()
    let two = Task { await s.loadWorkspaces() }; await settle()
    await list(s, .success([ws("a", "Shop"), ws("b"), ws("c"), ws("n")]), at: 1)
    await list(s, .success([ws("a", "Shop"), ws("b"), ws("c")]))
    out["overtaken"] = [at(s), "\(await one.value)\(await two.value)", s.notices.joined()]
    s = AppState(); s.activeWorkspaceId = "z"; s.defaults.set("z", forKey: "cbase.mobile.ws")
    await read(s, .success([ws("b")]))
    out["rememberedGone"] = [at(s), s.notices.joined()]
    s = AppState(); s.activeWorkspaceId = "z"; s.defaults.set("z", forKey: "cbase.mobile.ws")
    await read(s, .success([]))
    out["rememberedAndNone"] = [at(s), s.notices.joined()]

    // (3)
    s = await fresh()
    let theirs = ["cbase.mobile.varskind:a", "cbase.mobile.cat:a", "cbase.mobile.proj:a", "cbase.mobile.terms:ws:a", "cbase.mobile.terms:proj:proj-a@copy-1", "cbase-code-instance:proj-a", "cbase-agenda-fold:old-a", "cbase.mobile.board-draft:chat-a|note|x", "cbase.mobile.creation-mapping.proj-a.3"]
    let kept = ["cbase.mobile.cat:b", "cbase.mobile.terms:proj:proj-b", "cbase-agenda-fold:chat-b", "cbase.mobile.cat:aa", "cbase.mobile.tab", "other:a"]
    for k in theirs + kept { s.defaults.set("x", forKey: k) }
    s.runningChats = ["chat-a", "chat-b"]; s.unreadChats = ["old-a", "chat-b"]; s.workflowChats = ["chat-a": 1, "chat-b": 1]; s.collapsedChats = ["old-a", "chat-b"]; s.openChatFolders = ["folder-a", "folder-b"]
    let workspaceScope = CodeDrafts.Scope(server: "s", apiBase: "/api/workspaces/a", instance: nil), projectScope = CodeDrafts.Scope(server: "s", apiBase: "/api/projects/proj-a", instance: "copy-1"), otherScope = CodeDrafts.Scope(server: "s", apiBase: "/api/projects/proj-b", instance: nil)
    for scope in [workspaceScope, projectScope, otherScope] { s.codeDrafts[scope, "f"] = CodeDraft(content: "x", base: "", sha: nil) }
    let mine = ChatViewModel(ChatViewModel.draftKey(chatId: "chat-a")), new = ChatViewModel("cbase.mobile.draft:new:a:ws:"), others = ChatViewModel("cbase.mobile.draft:new:d:ws:")
    for m in [mine, new, others] { m.input = "typed"; m.flushDraft(); ChatViewModel.quoteDeposit[m.draftKey] = ["q"] }
    s.event("workspace_deleted", gone)
    out["forgotten"] = (theirs + kept).filter { s.defaults.object(forKey: $0) != nil }
    out["sets"] = [s.runningChats.sorted(), s.unreadChats.sorted(), s.workflowChats.keys.sorted(), s.collapsedChats.sorted(), s.openChatFolders.sorted()].map { $0.joined(separator: ",") }
    func texts() -> [String] { [workspaceScope, projectScope, otherScope].map { s.codeDrafts[$0, "f"]?.content ?? "-" } + [mine, new, others].map { UserDefaults.standard.string(forKey: $0.draftKey) ?? "-" } }
    out["texts"] = texts() + ["\(ChatViewModel.quoteDeposit.keys.sorted())"] + BoardDrafts.forgotten.sorted()
    // The pages that go write once more.
    for scope in [workspaceScope, projectScope, otherScope] { s.codeDrafts[scope, "f"] = CodeDraft(content: "later", base: "", sha: nil) }
    for m in [mine, new, others] { m.input = "later"; m.flushDraft() }
    out["textsLater"] = texts()
    s.defaults.set("x", forKey: "cbase.mobile.cat:a")
    await read(s, .success([ws("b"), ws("c")]))
    out["sweptAgain"] = [s.defaults.string(forKey: "cbase.mobile.cat:a") ?? "-", s.defaults.string(forKey: "cbase.mobile.cat:aa") ?? "-"]
    for m in [mine, new, others] { UserDefaults.standard.removeObject(forKey: m.draftKey) }

    // (4)
    let push: (String) -> [AnyHashable: Any] = { ["workspaceId": $0, "chatId": "chat-" + $0] }
    s = await fresh(); s.openChat("chat-a"); s.showNotifications = true
    var t = Task { await s.openPushPayload(push("z")) }; await settle()
    await list(s, .success([ws("a", "Shop"), ws("b"), ws("c")])); await t.value
    out["pushGone"] = [at(s), s.opened.joined(separator: ","), s.notices.joined(), "\(s.showNotifications)"]
    s = await fresh()
    t = Task { await s.openPushPayload(push("n")) }; await settle()
    await list(s, .success([ws("a", "Shop"), ws("n")])); await t.value
    out["pushNew"] = [s.opened.joined(separator: ",")]
    s = await fresh()
    t = Task { await s.openPushPayload(push("z")) }; await settle()
    await list(s, .failure(Refused(text: "down"))); await t.value
    out["pushNobodyKnows"] = [s.notices.joined()]
    // The notification waits for the list, the open workspace goes meanwhile: it still opens.
    s = await fresh()
    t = Task { await s.openPushPayload(push("n")) }; await settle()
    s.event("workspace_deleted", gone)
    await list(s, .success([ws("b"), ws("n")])); await t.value
    out["pushMeanwhile"] = [s.opened.joined(separator: ",")]
    s.defaults.removePersistentDomain(forName: "cbase-test-\(ProcessInfo.processInfo.processIdentifier)")
}
await main()
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;
const NOTICE = "Shop|The workspace was deleted.|";
const EXPECTED = {
  start: ["a|abc|-|-|chat-a|a", ""],
  elsewhere: ["b|bc|-|-|chat-b|b", `${NOTICE}false`, "true", "b"],
  listFromBefore: ["b|bc|-|-|chat-b|b"],
  once: ["b|bc|-|-|chat-b|b", "1"],
  here: ["b|bc|-|-|chat-b|b", `${NOTICE}true`],
  left: ["b|bc|-|-|chat-b|b", `${NOTICE}true;Shop|The workspace was deleted. Left on the server: /srv/a/x, /srv/a/y|false|left`],
  leftElsewhere: ["Shop|The workspace was deleted. Left on the server: /srv/a/x, /srv/a/y|false|left"],
  machines: [`${NOTICE}true;Shop|The workspace was deleted.\nStill on MacBook: /m/a (with work that is not on the server)|false|left`],
  machinesFromTheAnswer: ["Shop|The workspace was deleted.\nStill on MacBook: /m/a (with work that is not on the server)|false|left"],
  hereAnswerFirst: ["b|bc|-|-|chat-b|b", `${NOTICE}true`],
  refusedThenElsewhere: [`${NOTICE}false`],
  other: ["a|ac|-|chat-a|chat-a|a", ""],
  otherSettings: ["a|a|-|chat-a|chat-a|a", "C|The workspace was deleted.|false"],
  last: ["-||-|-|-|-", `${NOTICE}false`, "true", "1"],
  afterLast: ["n|n|-|-|chat-n|n"],
  renamed: ["Shop", "Bakery", "C"],
  otherProject: ["P,Beans,P", "P,P", "P", "", ""],
  projectRenamed: ["source code,Beans,P", "source code,P", "source code", "source code", "proj-a,source code"],
  projectRenamedUnheard: ["later", "source code,P", "later", "later", "proj-a,later"],
  slept: ["b|bc|-|-|chat-b|b", `${NOTICE}false`],
  failedList: ["a|abc|-|-|chat-a|a", "", "down"],
  overtaken: ["a|abcn|-|-|chat-a|a", "truetrue", ""],
  rememberedGone: ["b|b|-|-|chat-b|b", ""],
  rememberedAndNone: ["-||-|-|-|-", ""],
  forgotten: ["cbase.mobile.cat:b", "cbase.mobile.terms:proj:proj-b", "cbase-agenda-fold:chat-b", "cbase.mobile.cat:aa", "cbase.mobile.tab", "other:a"],
  sets: ["chat-b", "chat-b", "chat-b", "chat-b", "folder-b"],
  texts: ["-", "-", "x", "-", "-", "typed", '["cbase.mobile.draft:new:d:ws:"]', "chat-a", "old-a"],
  textsLater: ["-", "-", "later", "-", "-", "later"],
  sweptAgain: ["-", "x"],
  pushGone: ["a|abc|-|chat-a|chat-a|a", "a/chat-a", "This workspace no longer exists||false", "false"],
  pushNew: ["n/chat-n"],
  pushNobodyKnows: [""],
  pushMeanwhile: ["n/chat-n"],
};
/** BoardDrafts of the shim collect over the whole run: only what the case (3) named counts, once each. */
const run = (raw) => { const got = runSwift(sources(raw), DRIVER); return { ...got, texts: [...new Set(got.texts)].length === got.texts.length ? got.texts : got.texts.filter((v, i, all) => i < 7 || all.indexOf(v) === i) }; };
test("(1)–(4) leaving a deleted workspace, and what is forgotten with it", () => assert.deepEqual(run(RAW), EXPECTED));

const SABOTAGES = {
  state: [
    ["guard mine > listRead else { return true }", ""],
    ["answer.filter { !deletedWorkspaces.contains($0.id) }", "answer"],
    ["            for one in missing { workspaceDeleted(gone(one)) }\n", ""],
    ["            remembered.sweep(defaults)\n", ""],
    ["} else if known == nil, activeWorkspaceId != nil {", "} else if known == nil, activeWorkspaceId == nil {"],
    ["guard deletedWorkspaces.insert(id).inserted || left else { return }", "deletedWorkspaces.insert(id)"], [".inserted || left else", ".inserted else"], ["passing: here && !left, left", "passing: here, left"], ["left: left)", "left: false)"],
    [" || !gone.onMachines.isEmpty", ""], [" + LeftOnMachine.sentences(gone.onMachines)", ""], ["leftBehind: leftBehind, onMachines: onMachines)", "leftBehind: leftBehind)"],
    ["if open || here || workspaceSettings?.id == id {", "if open || here {"],
    ["if open || here || workspaceSettings?.id == id {", "do {"],
    ["passing: here && !left, left", "passing: true, left"],
    ["        if open { leaveWorkspace() }\n", ""],
    ["if on { deletingHere.insert(id) } else { deletingHere.remove(id) }", "deletingHere.insert(id)"],
    ['        defaults.removeObject(forKey: "cbase.mobile.ws")\n', ""],
    ["hide the invitation.\n        closeDrawersAfterChoice()", ""],
    ["        codeDrafts.forget([", "        _ = ([ "],
    ["        remembered.forget(gone, in: defaults)\n", ""],
    ["{ runningChats.subtract(chats) }", "{ }"],
    ["{ openChatFolders.subtract(gone.folderIds) }", "{ }"],
    ["            if read, !listed() {", "            if !listed() {"],
    ["            if read, !listed() {", "            if false {"],
    ["            workspaceDeleted(gone)\n        } else if type == \"workspace_renamed\"", "            _ = gone\n        } else if type == \"workspace_renamed\""],
    ["        workspaces[i].name = name\n", ""],
    ["{ workspaces[w].projects[p].name = name }", "{ }"], ["{ overview?.projects[p].name = name }", "{ }"], ["        nameEnteredProject()\n    }\n", "    }\n"], ["            nameEnteredProject()\n            // Not after", "            // Not after"],
    ["        gitModel?.scopeName = now\n        persistScope()\n", "        gitModel?.scopeName = now\n"], ["            projectRenamed(id, to: name)\n", "            _ = id + name\n"],
  ],
  draft: [
    ["deletedDrafts.contains(where: key.hasPrefix)", "false"],
    ["deleted.contains(key) || deletedDrafts", "deletedDrafts"],
    ["        quoteDeposit = quoteDeposit.filter { !$0.key.hasPrefix(new) }\n", ""],
    ["):\\(workspace):\"", "):\""],
  ],
  editing: [
    ["newValue == nil || !gone.contains(scope.apiBase)", "true"],
    ["        for key in old { drafts[key] = nil }\n", ""],
  ],
  rules: [
    ["key.hasPrefix(\"cbase\") && ", ""],
    ["[gone.workspaceId] + gone.projectIds + gone.chatIds + gone.folderIds", "[gone.workspaceId]"],
    ["\":@|/.\"", "\":\""],
  ],
};
test("(1)–(4) counter-tests: each rule taken out is caught", () => {
  const green = [];
  for (const [file, edits] of Object.entries(SABOTAGES)) for (const edit of edits) {
    let got;
    try { got = run({ ...RAW, [file]: replaced(RAW[file], edit) }); } catch (e) { if (/does not compile|anchor/.test(e.message)) throw new Error(`${edit[0]}: ${e.message}`); got = "did not finish"; }
    if (isDeepStrictEqual(got, EXPECTED)) green.push(edit);
  }
  assert.deepEqual(green, [], "stayed green");
});

const inStream = (s) => /if type == "init" \{\n(?:[^\n}]*\n){0,4}\s+Task \{ await loadWorkspaces\(\) \}/.test(s) && /else if type == "workspace_deleted", let gone = WorkspaceGone\(event: event\) \{\n\s+workspaceDeleted\(gone\)/.test(s);
test("(5) the stream reports it, and after a gap the list is read", () => {
  assert.ok(inStream(RAW.state));
  assert.ok(!inStream(replaced(RAW.state, ["            // Whatever happened to a workspace while nobody listened stands in the list.\n            Task { await loadWorkspaces() }\n", ""])));
  const signedOut = cut(RAW.state, "    func detach()", "    private func restorePersisted()");
  for (const v of ["workspaceSettings = nil", "workspaceNotice = nil", "deletedWorkspaces = []", "deletingHere = []"]) assert.ok(signedOut.includes(v), `${v} on signing out`);
});

const RENAME = read("Code", "ProjectRename.swift");
const sheet = (source) => runSwift({
  "Host.swift": `${SHIMS}enum HTTPMethod { case patch }
@MainActor final class APIClient {
    var sent: [String] = [], refuse = false
    func send(_ path: String, method: HTTPMethod, body: some Encodable) async throws { sent.append("\\(method) \\(path) \\(String(data: try JSONEncoder().encode(body), encoding: .utf8)!)"); if refuse { throw Refused(text: "no") } }
}
@MainActor final class Told { var said = ""; func send(_ change: () async throws -> Void) async -> Bool { do { try await change(); return true } catch { said = error.localizedDescription; return false } } }
@MainActor final class AppState { var named: [String] = []; func projectRenamed(_ id: String, to name: String) { named.append("\\(id)=\\(name)") } }
struct Project { let id, name: String }\n`,
  "Sheet.swift": `import Foundation\n@MainActor final class Sheet {\n    static let most = ${/static let most = (\d+)/.exec(source)[1]}\n    let client = APIClient(), state = AppState(), told = Told(), project = Project(id: "p1", name: "shop"); var name = "shop", saving = false, dismissed = false\n    func dismiss() { dismissed = true }
${cut(source, "    private var next: String", "    var body: some View {")}${source.slice(source.indexOf("    private struct Body: Encodable")).replace("private func save", "func save")}`,
}, `import Foundation
var out: [[String]] = []
@MainActor func main() async {
  for (name, refuse) in [("  source code \\n", false), ("   ", false), ("shop ", false), (String(repeating: "x", count: 121), false), ("again", true)] {
    let s = Sheet(); s.name = name; s.client.refuse = refuse
    await s.save()
    out.append([s.client.sent.joined(), s.state.named.joined(), "\\(s.dismissed)", s.told.said, "\\(s.saving)"])
  }
}
await main()
print(String(data: try! JSONEncoder().encode(out), encoding: .utf8)!)
`);
const SENT = [['patch /api/projects/p1 {"name":"source code"}', "p1=source code", "true", "", "false"], ["", "", "false", "", "false"], ["", "", "false", "", "false"], ["", "", "false", "", "false"], ['patch /api/projects/p1 {"name":"again"}', "", "false", "no", "false"]];
test("(6) the sheet sends the trimmed name, and nothing else", () => {
  const paths = (rows) => rows.map(([sent, ...rest]) => [sent.replaceAll("\\/", "/"), ...rest]);
  assert.deepEqual(paths(sheet(RENAME)), SENT);
  for (const [old, fresh] of [["body: Body(name: wanted)", "body: Body(name: name)"], ["guard !wanted.isEmpty, !long, wanted != project.name, !saving", "guard !saving"], ["        state.projectRenamed(project.id, to: wanted)\n", ""]]) {
    assert.notDeepEqual(paths(sheet(replaced(RENAME, [old, fresh]))), SENT, `stayed green: ${old}`);
  }
});
