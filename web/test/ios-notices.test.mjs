// iOS: which notice stays silent and what counts as read. The rules are COMPILED out of the app's sources and driven.
//   (1) Models/AppState.swift `chatOnScreen`: a chosen chat is in front of the person only while the shell shows a conversation; on another
//       tab, in another category or on an overview its banner comes and its answer is marked unread, until the chat is on screen again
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
}`;
const HOST = `${SHIMS}
enum HomeTab { case workspaces, apps, me }
enum WorkspaceCategory { case chats, code }
@MainActor final class AppState {
    var tab = HomeTab.workspaces, activeWorkspaceId: String? = "w", category = WorkspaceCategory.chats, showingChatOverview = false, showingCodingOverview = false
    var selectedChatId: String? = "A", unreadChats: Set<String> = []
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
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const EXPECTED = { screen: ["A", "-", "-", "-", "-", "-", "-"], unread: ["", "A", "A", "A", "A", "A", "A"], seen: ["2", "B"] };
const go = (rules) => runSwift({ "JSONValue.swift": read("Models", "JSONValue.swift"), "Host.swift": HOST, "Rules.swift": rules }, DRIVER);

test("(1) only the chat in front of the person is silent and read at once", () => {
  assert.deepEqual(go(RULES), EXPECTED);
  const push = read("Shell", "PushNotifications.swift"), shell = read("Shell", "AppShell.swift");
  assert.match(cut(push, "willPresent notification", "didReceive response"), /chatId == PushNotifications\.chatOnScreen\(\)\n\s*completionHandler\(ownChat \? \[\] : \[\.banner, \.sound\]\)/, "the banner asks another question");
  assert.match(cut(state, "func attach(", "startEventStream()"), /PushNotifications\.chatOnScreen = \{ \[weak self\] in self\?\.chatOnScreen \}/, "nobody answers it");
  assert.match(shell, /\.onChange\(of: state\.chatOnScreen\) \{ _, id in state\.sawChat\(id\) \}/, "a chat that comes back on screen keeps its dot");
});
test("counter-tests (1): the chosen chat as it was is caught", () => {
  caught(RULES, EXPECTED, go, [
    ["conversationOnScreen ? selectedChatId : nil", "selectedChatId"],
    ["id != chatOnScreen {", "id != selectedChatId {"],
    ["tab == .workspaces && ", ""],
    [" && !showingCodingOverview", ""],
    ["if let id, unreadChats.contains(id) { unreadChats.remove(id) }", ""],
  ]);
});
