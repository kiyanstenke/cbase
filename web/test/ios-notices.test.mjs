// iOS: which notice stays silent and what counts as read. The rules are COMPILED out of the app's sources and driven.
//   (1) Models/AppState.swift `chatOnScreen`: a chosen chat is in front of the person only while the shell shows a conversation; on another
//       tab, in another category or on an overview its banner comes and its answer is marked unread, until the chat is on screen again
//   (2) Models/AppState.swift, the number of the bell: the highest entry seen is kept per server and account, because each backend counts for
//       itself; a backend that counts anew (`seq` below it) hides nothing, and an answer to the account that went counts for nobody. The web's bell: bell-jump.test.mjs (5)
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-notices.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, runSwift, SHIMS } from "./lib/swift-run.mjs";

const state = read("Models", "AppState.swift");
const RULES = `import Foundation
extension AppState {
${cut(state, "    var conversationOnScreen: Bool", "    // There is no count behind each coding category")}
    func runEnded(_ event: [String: JSONValue], _ id: String) {
${cut(state, '                if event["answered"]?.boolValue == true', "                Task { await chatList?.load() }")}
    }
${cut(state, "    private func readSeenNotifications(", "    private func startNotificationPolling()").replaceAll("private ", "")}
${cut(state, "    private func startNotificationPolling()", "    // ── Global event stream").replaceAll("private ", "")}
}`;
const HOST = `${SHIMS}
enum HomeTab { case workspaces, apps, me }
enum WorkspaceCategory { case chats, code }
struct ServiceEvent { let id: Int }
struct ServiceEventsResponse { var events: [ServiceEvent]; var seq: Int? }
@MainActor final class Store {
    static var held: [String: Int] = [:]
    func object(forKey k: String) -> Any? { Self.held[k] }
    func integer(forKey k: String) -> Int { Self.held[k] ?? 0 }
    func set(_ v: Any, forKey k: String) { Self.held[k] = v as? Int }
    func removeObject(forKey k: String) { Self.held[k] = nil }
}
@MainActor final class Client {
    let calls = Calls<ServiceEventsResponse>()
    func get(_ path: String, query: [URLQueryItem]) async throws -> ServiceEventsResponse { try await calls.next() }
}
@MainActor final class AppState {
    var client: Client? = Client(), notificationsTask: Task<Void, Never>?
    var tab = HomeTab.workspaces, activeWorkspaceId: String? = "w", category = WorkspaceCategory.chats, showingChatOverview = false, showingCodingOverview = false
    var selectedChatId: String? = "A", unreadChats: Set<String> = []
    let defaults = Store()
    var account = "", unreadNotifications = 0, seenNotificationId = 0, seenNotificationKey = ""
}`;
const DRIVER = `
@MainActor func main() async throws {
    var out: [String: [String]] = [:]
    let elsewhere: [(AppState) -> Void] = [
        { _ in }, { $0.tab = .apps }, { $0.category = .code }, { $0.showingCodingOverview = true }, { $0.showingChatOverview = true }, { $0.activeWorkspaceId = nil }, { $0.selectedChatId = nil },
    ]
    out["screen"] = elsewhere.map { go in let s = AppState(); go(s); return s.chatOnScreen ?? "-" }
    out["unread"] = elsewhere.map { go in let s = AppState(); go(s); s.runEnded(["answered": .bool(true)], "A"); return s.unreadChats.sorted().joined() }
    let s = AppState(); s.unreadChats = ["A", "B"]; s.sawChat(nil); let still = s.unreadChats.count; s.sawChat("A")
    out["seen"] = ["\\(still)", s.unreadChats.sorted().joined()]
    func bell(_ account: String, _ ids: ClosedRange<Int>, seq: Int?, read: Bool = false, server: String = "https://a.example.com") -> String {
        let s = AppState(); s.account = account; s.readSeenNotifications(server: server)
        let answer = ServiceEventsResponse(events: ids.map(ServiceEvent.init(id:)), seq: seq)
        s.applyNotifications(answer); let badge = s.unreadNotifications
        if read { s.markNotificationsRead(answer); s.applyNotifications(answer) }
        return read ? "\\(badge) \\(s.unreadNotifications)" : "\\(badge)"
    }
    Store.held = ["cbase.mobile.notif-seen": 900]
    out["bell"] = [
        bell("ada", 899...902, seq: nil, read: true), bell("bob", 38...40, seq: nil, read: true), bell("ada", 899...903, seq: 903), bell("bob", 38...41, seq: 41),
        bell("ada", 899...903, seq: 903, server: "https://b.example.com"),
        bell("ada", 1...3, seq: 3), bell("ada", 1...3, seq: nil), bell("ada", 1...3, seq: 3, read: true), bell("ada", 1...4, seq: 4),
    ]
    let gone = AppState(); gone.seenNotificationId = 900; gone.startNotificationPolling(); await settle()
    gone.notificationsTask?.cancel(); await gone.client!.calls.answer(.success(ServiceEventsResponse(events: [ServiceEvent(id: 40)], seq: 40)))
    let here = AppState(); here.seenNotificationId = 39; here.startNotificationPolling(); await settle()
    await here.client!.calls.answer(.success(ServiceEventsResponse(events: [ServiceEvent(id: 40)], seq: 40))); here.notificationsTask?.cancel()
    out["late"] = ["\\(gone.unreadNotifications) \\(gone.seenNotificationId)", "\\(here.unreadNotifications)"]
    out["keys"] = ["\\(Store.held["cbase.mobile.notif-seen"] == nil)"]
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const EXPECTED = { screen: ["A", "-", "-", "-", "-", "-", "-"], unread: ["", "A", "A", "A", "A", "A", "A"], seen: ["2", "B"],
  bell: ["2 0", "3 0", "1", "1", "5", "3", "0", "3 0", "1"], late: ["0 900", "1"], keys: ["true"] };
const go = (rules) => runSwift({ "JSONValue.swift": read("Models", "JSONValue.swift"), "Host.swift": HOST, "Rules.swift": rules }, DRIVER);

test("(1), (2) only the chat in front of the person is silent and read at once, and the bell counts per account", () => {
  assert.deepEqual(go(RULES), EXPECTED);
  const push = read("Shell", "PushNotifications.swift"), shell = read("Shell", "AppShell.swift");
  assert.match(cut(push, "willPresent notification", "didReceive response"), /completionHandler\(BoardJump\.banner\(chatId: chatId, openChat: PushNotifications\.chatOnScreen\(\), boardEntry: boardEntry\) \? \[\.banner, \.sound\] : \[\]\)/, "the banner asks another question");
  assert.match(cut(state, "func attach(", "startEventStream()"), /PushNotifications\.chatOnScreen = \{ \[weak self\] in self\?\.chatOnScreen \}/, "nobody answers it");
  assert.match(cut(state, "func attach(", "startNotificationPolling()"), /readSeenNotifications\(server: client\.baseURL\.absoluteString\)/, "read before the first look");
  assert.match(cut(state, "func detach()", "private func restorePersisted"), /unreadNotifications = 0/, "the number of the account that goes stays");
  assert.match(shell, /\.onChange\(of: state\.chatOnScreen\) \{ _, id in state\.sawChat\(id\) \}/, "a chat that comes back on screen keeps its dot");
});
test("counter-tests (1), (2): the chosen chat and the one number for all, as they were, are caught", () => {
  caught(RULES, EXPECTED, go, [
    ["conversationOnScreen ? selectedChatId : nil", "selectedChatId"],
    ["id != chatOnScreen {", "id != selectedChatId {"],
    ["tab == .workspaces && ", ""],
    [" && !showingCodingOverview", ""],
    ["if let id, unreadChats.contains(id) { unreadChats.remove(id) }", ""],
    ["[old, server, account].joined", "[old, server].joined"],
    ["[old, server, account].joined", "[old, account].joined"],
    ["defaults.removeObject(forKey: old)", ""],
    [", !Task.isCancelled {", " {"],
    ["if let seq = response.seq, seq < seenNotificationId { seenNotificationId = 0 }", ""],
  ]);
});
