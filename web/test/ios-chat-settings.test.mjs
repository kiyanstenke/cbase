// iOS: a chat's settings are written one by one. Another client may have changed the chat since this phone read it, and no event says so:
// whoever sends the whole set along puts its old permissions, model and provider back. The rules are COMPILED out of the app's sources and
// driven with a client that keeps what was sent. The web PATCHes single fields as well (ChatPane, chatModelChoice).
//   (1) Chat/ChatViewModel+Slash.swift `/effort`, `/mode`, `/model` through ChatViewModel+Actions.swift `updateSettings`
//   (2) Chat/ChatSheets.swift `save`: only what differs from what the sheet showed; the level only if it was chosen
//   (3) ChatViewModel+Stream.swift `chat_settings`: what a workflow set on the chat arrives here too
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-chat-settings.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, runSwift, SHIMS } from "./lib/swift-run.mjs";

const actions = read("Chat", "ChatViewModel+Actions.swift"), slash = read("Chat", "ChatViewModel+Slash.swift");
const stream = read("Chat", "ChatViewModel+Stream.swift"), sheet = read("Chat", "ChatSheets.swift");
const RULES = `import Foundation
extension ChatViewModel {
${cut(actions, "    func updateSettings(", "    func setGoal(")}
${cut(stream, "    private func takeOverRunFields(", "    private func handleHarness(").replace("private ", "")}
    func effort(_ value: String) async throws -> SlashResult {
        if value == EffortLevels.ultracode {
${cut(slash, "                let enabled = !chat.ultracode", "            let without = EffortLevels")}
${cut(slash, "            try await updateSettings(effort: value", '        case "mode":')}
    }
    func mode(_ value: String) async throws -> SlashResult {
${cut(slash, "            try await updateSettings(permissionMode: value", '        case "browser":')}
    }
    func pick(_ provider: Provider, _ model: Model) async throws -> SlashResult {
${cut(slash, "            try await updateSettings(provider: provider.id, model: model.id)\n            // A provider", "        default:")}
    }
}
extension Sheet {
${cut(sheet, "    private struct Shown {", "    /// The binding of the effort selection")}
${cut(sheet, "    private func syncSelections()", "struct GoalSheet").replace(/\n\}\s*$/, "\n")}
}`.replaceAll("private func", "func").replace("private struct", "struct");
const HOST = `${SHIMS}
enum SlashResult { case handled }
enum EffortLevels {
    static let ultracode = "ultracode"
}
struct Model { let id: String; var label: String { id } }
struct Provider { let id: String; var defaultModel: String?; var models: [Model]; var label: String { id } }
struct Chat: Codable {
    var id = "A", provider = "claude", model = "m1", permissionMode = "bypassPermissions", effort = "low", ultracode = false, contextTokens = 7
}
struct ProviderSwitchResponse: Decodable { let pending: Bool?; let chat: Chat? }
@MainActor final class Client {
    var said: [String] = [], switching = ""
    func text(_ body: some Encodable) throws -> String { let e = JSONEncoder(); e.outputFormatting = .sortedKeys; return String(decoding: try e.encode(body), as: UTF8.self) }
    func patch(_ path: String, body: some Encodable) async throws -> Chat { said.append(try text(body)); return Chat() }
    func post(_ path: String, body: [String: String], timeout: TimeInterval) async throws -> ProviderSwitchResponse {
        said.append("switch " + (try text(body))); return try JSONDecoder().decode(ProviderSwitchResponse.self, from: Data(switching.utf8))
    }
}
@MainActor final class ChatViewModel {
    static let summaryTimeout: TimeInterval = 1
    let client = Client()
    var chat = Chat(), isDraft = false, contextTokens = 0, compacting = false, compactPending = false, providers: [Provider] = []
    func waitForCreation() async {}
    func onChanged() {}
    func pushInfo(title: String, body: String) {}
}
@MainActor final class Sheet {
    let model = ChatViewModel()
    var provider = "", selectedModel = "", permission = "", effort = "", ultracode = false, levelSelected = false, busy = false, error = "", shown = Shown()
    let defaultLevel = "high"
    func dismiss() {}
}`;
const DRIVER = `
@MainActor func main() async throws {
    var out: [String: [String]] = [:]
    func command(_ run: (ChatViewModel) async throws -> SlashResult) async throws -> String { let m = ChatViewModel(); _ = try await run(m); return m.client.said.joined(separator: " ") }
    let other = Provider(id: "codex", defaultModel: "g1", models: [Model(id: "g1")]), same = Provider(id: "claude", defaultModel: "m1", models: [Model(id: "m2")])
    out["slash"] = [
        try await command { try await $0.effort("high") }, try await command { try await $0.effort("ultracode") }, try await command { try await $0.mode("plan") },
        try await command { try await $0.pick(same, same.models[0]) },
        try await command { $0.client.switching = "{\\"pending\\":true}"; return try await $0.pick(other, other.models[0]) },
    ]
    let draft = ChatViewModel(); draft.isDraft = true; _ = try await draft.mode("plan"); _ = try await draft.pick(other, other.models[0])
    out["draft"] = [draft.client.said.joined(), draft.chat.permissionMode, draft.chat.provider, draft.chat.model, draft.chat.effort]
    func saved(_ prepare: (Sheet) -> Void = { _ in }, _ touch: (Sheet) -> Void) async -> String {
        let s = Sheet(); prepare(s); s.syncSelections(); touch(s); await s.save(); return s.error + s.model.client.said.joined(separator: " ")
    }
    func bare(_ s: Sheet) { s.model.chat.model = ""; s.model.chat.permissionMode = ""; s.model.chat.effort = ""; s.model.providers = [same] }
    out["sheet"] = [
        await saved { _ in }, await saved(bare) { _ in }, await saved { $0.permission = "plan" }, await saved { $0.ultracode = true },
        await saved { $0.selectedModel = "m2" }, await saved { $0.levelSelected = true },
        // The list of the providers came after the sheet had opened.
        await saved({ s in s.model.chat.model = ""; s.syncSelections(); s.model.providers = [same] }) { $0.permission = "plan" },
    ]
    let m = ChatViewModel()
    m.takeOverRunFields(.object(["instance": .null])); let untouched = "\\(m.chat)" == "\\(Chat())"
    m.takeOverRunFields(.object(["provider": .string("codex"), "model": .string("g1"), "permissionMode": .string("plan"), "effort": .string("high"), "ultracode": .number(1)]))
    out["event"] = ["\\(untouched)", m.chat.provider, m.chat.model, m.chat.permissionMode, m.chat.effort, "\\(m.chat.ultracode)"]
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const EXPECTED = {
  slash: ['{"effort":"high","effortChoice":true}', '{"effortChoice":true,"ultracode":true}', '{"permissionMode":"plan"}', '{"model":"m2","provider":"claude"}',
    'switch {"model":"g1","provider":"codex"}'],
  draft: ["", "plan", "codex", "g1", "low"],
  sheet: ["", "", '{"permissionMode":"plan"}', '{"ultracode":true}', '{"model":"m2","provider":"claude"}', '{"effort":"low","effortChoice":true}', '{"permissionMode":"plan"}'],
  event: ["true", "codex", "g1", "plan", "high", "true"],
};
const go = (rules) => runSwift({ "JSONValue.swift": read("Models", "JSONValue.swift"), "Host.swift": HOST, "Rules.swift": rules }, DRIVER);

test("(1)–(3) only what was changed goes out, and what a workflow set comes in", () => {
  assert.deepEqual(go(RULES), EXPECTED);
  const settings = stream.slice(stream.indexOf('case "chat_settings":'));
  assert.ok(settings.indexOf("takeOverRunFields(event)") > 0 && settings.indexOf("takeOverRunFields(event)") < settings.indexOf("else { break }"), "read before the event is left for naming no instance");
});
test("counter-tests: the whole set as it was is caught", () => {
  caught(RULES, EXPECTED, go, [
    ["try await updateSettings(effort: value,", "try await updateSettings(provider: chat.provider, model: chat.model, permissionMode: chat.permissionMode, effort: value,"],
    ["try await updateSettings(permissionMode: value)", "try await updateSettings(permissionMode: value, effort: chat.effort)"],
    ["permissionMode: permission != shown.permission ? permission : nil,", "permissionMode: permission,"],
    ["ultracode: ultracode != shown.ultracode ? ultracode : nil,", "ultracode: ultracode,"],
    ["effort: levelSelected ? effort : nil,", "effort: effort,"],
    ["model: otherModel ? selectedModel : nil,", "model: selectedModel,"],
    ["if provider == shown.provider { shown.model = selectedModel }", ""],
    ["if permissionMode == nil, level == nil, ultracode == nil,", "if permissionMode == nil, level == nil, ultracode == nil, false,"],
    ['if let mode = event["permissionMode"]?.stringValue { chat.permissionMode = mode }', ""],
    ['?? event["ultracode"]?.intValue.map({ $0 != 0 })', ""],
  ]);
});
