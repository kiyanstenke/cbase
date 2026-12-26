// iOS: what a person typed or picked is there until it has arrived. The rules are COMPILED out of the app's sources and driven with a
// client that answers what the case says.
//   (1) Chat/ChatArtifactSheets.swift, the text sheet: only a stored text closes it; a refusal stands in the sheet, however often it says the
//       same words, and whatever the chat's own error line holds (ChatViewModel+Artifacts.swift `uploadArtifacts`)
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-typed-text.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, runSwift, SHIMS } from "./lib/swift-run.mjs";

// ── (1) The text sheet ──
const sheets = read("Chat", "ChatArtifactSheets.swift");
const TEXT_SHEET = sheets.slice(sheets.indexOf("private struct ArtifactTextDraftSheet"));
const ARTIFACT_RULES = `import Foundation
extension ChatViewModel {
${cut(read("Chat", "ChatViewModel+Artifacts.swift"), "    func uploadArtifacts(", "    /// Shared artifacts (chat folder)")}
}
extension Sheet {
${cut(TEXT_SHEET, "    private func save(", "\n}\n").replace("private func", "func").replace("        Task {", "        task = Task {")}
}`;
const ARTIFACT_HOST = `${SHIMS}
struct APIError: LocalizedError { let status: Int; let message: String; var errorDescription: String? { message } }
struct PendingArtifactUpload { let name: String; let data: Data }
@MainActor final class Client {
    /// What the next uploads answer: "" stored, "409" there already, anything else is the reason of a refusal.
    var answers: [String] = []
    func uploadArtifact(chatId: String, path: String, data: Data, overwrite: Bool) async throws -> Int {
        let a = answers.removeFirst()
        if a == "409" { throw APIError(status: 409, message: "exists") }
        if !a.isEmpty { throw APIError(status: 0, message: a) }
        return 1
    }
}
@MainActor final class ChatViewModel {
    struct Chat { let id = "A" }
    let chat = Chat(), client = Client()
    var isDraft = false, artifactUploading = false, error = ""
    /// The list read afterwards says its own failure in the chat.
    var listFails = ""
    func loadArtifacts() async { if !listFails.isEmpty { error = listFails } }
}
@MainActor final class Sheet {
    let model = ChatViewModel(), fileName = "a.md", text = "typed"
    var error = "", conflict = false, closed = false, task: Task<Void, Never>?
    func dismiss() { closed = true }
    func tap(_ answer: String, overwrite: Bool = false) async -> String {
        model.client.answers = [answer]; save(overwrite: overwrite); await task?.value
        return closed ? "closed" : conflict ? "asks" : error
    }
}`;
const ARTIFACT_DRIVER = `
@MainActor func main() async throws {
    let s = Sheet(); s.model.listFails = "no network"
    let first = await s.tap("no network"), second = await s.tap("no network"), stored = await s.tap("")
    let known = Sheet(); known.model.error = "no network"
    let atOnce = await known.tap("no network")
    let there = Sheet(), asked = await there.tap("409"); there.conflict = false
    let refused = await there.tap("too large", overwrite: true), over = await there.tap("", overwrite: true)
    let draft = Sheet(); draft.model.isDraft = true
    let none = await draft.tap("")
    print(String(decoding: try JSONEncoder().encode([first, second, stored, atOnce, asked, refused, over, none]), as: UTF8.self))
}
try await main()
`;
const ARTIFACTS = ["no network", "no network", "closed", "no network", "asks", "too large", "closed", "Artifacts exist only once the chat does — send a message first."];
const artifacts = (rules) => runSwift({ "Host.swift": ARTIFACT_HOST, "Rules.swift": rules }, ARTIFACT_DRIVER);

test("(1) a text that was not stored stays in its sheet, with the reason", () => { assert.deepEqual(artifacts(ARTIFACT_RULES), ARTIFACTS); });
test("counter-tests (1): the comparison with the chat's error is caught", () => {
  caught(ARTIFACT_RULES, ARTIFACTS, artifacts, [
    ["            let result = await model.uploadArtifacts([pending], overwrite: overwrite)\n            error = result.failure",
      "            let errorBefore = model.error; let result = await model.uploadArtifacts([pending], overwrite: overwrite); if !result.failure.isEmpty { model.error = result.failure }\n            error = model.error == errorBefore ? \"\" : model.error"],
    ["failure = error.localizedDescription", "_ = error"],
    ["else if error.isEmpty { dismiss() }", "else { dismiss() }"],
  ]);
});
