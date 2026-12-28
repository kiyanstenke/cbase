// iOS: what a person typed or picked is there until it has arrived. The rules are COMPILED out of the app's sources and driven with a
// client that answers what the case says.
//   (1) Chat/ChatArtifactSheets.swift, the text sheet: only a stored text closes it; a refusal stands in the sheet, however often it says the
//       same words, and whatever the chat's own error line holds (ChatViewModel+Artifacts.swift `uploadArtifacts`)
//   (2) Chat/ChatViewModel+Assignments.swift `attach`: what was chosen holds Send until the last file is there, whatever it takes to fetch it
//       (a photo from iCloud); a file that cannot be read or is empty is named, as is one of an upload into the project (Code/CodePane.swift);
//       a photo that could not be fetched stays named there too, after the rest is up and the folder read anew
//   (3) Kit/PlainTyping.swift: where code is written the keyboard replaces nothing (`--`, `"`), corrects nothing and capitalizes nothing.
//       Text reading; on the keyboard itself: LateAnswersUITests/testCodeIsKeptAsTyped
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-typed-text.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    ["failed.append(files.count == 1", "_ = (files.count == 1"],
    ["else if error.isEmpty { dismiss() }", "else { dismiss() }"],
  ]);
});

// ── (2) What was chosen ──
const assignments = read("Chat", "ChatViewModel+Assignments.swift"), code = read("Code", "CodePane.swift");
const FILE_RULES = `import Foundation
extension ChatViewModel {
${cut(assignments, "    func attach<Choice>(", "    /// An image as an attachment")}
    var uploading: Bool { attaching > 0 }
}
extension CodeBrowserModel {
${cut(code, "    func upload(_ urls: [URL], into dir", "    /// What of an upload may be sent").replace("private func", "func")}
}
@MainActor func pickPhotos(_ selected: [Photo], _ target: String, _ model: CodeBrowserModel) async {
    await Task { @MainActor in
${cut(code, "                var items: [(name: String, data: Data)] = []", "\n            }\n        }\n")}
    }.value
}`;
const FILE_HOST = `${SHIMS}
struct Attachment { let name: String; var file = "", mime = "", size = 0 }
struct Photo {
    struct Kind { let preferredFilenameExtension: String? }
    let bytes: String?, supportedContentTypes = [Kind(preferredFilenameExtension: "heic")]
    func loadTransferable(type: Data.Type) async throws -> Data? { guard let bytes else { throw Refused(text: "offline") }; return Data(bytes.utf8) }
}
struct Read: Decodable { struct Item: Decodable { let path: String }; let files: [Item] }
enum PastedText { static func matches(name: String) -> Bool { false } }
@MainActor final class Client {
    var sent: [String] = []
    func upload(_ path: String, name: String, data: Data, asArtifact: Bool) async throws -> Attachment { Attachment(name: name) }
    func send(_ path: String, query: [String], body: some Encodable) async throws {
        sent += try JSONDecoder().decode(Read.self, from: JSONEncoder().encode(body)).files.map(\\.path)
    }
}
@MainActor final class ChatViewModel {
    struct Chat { let id = "A" }
    let chat = Chat(), client = Client()
    var attaching = 0, isDraft = false, firstMessagePending = false, pendingUploads: [String: (String, Data)] = [:], attachments: [Attachment] = [], said: [String] = []
    var openField: ChatViewModel { self }
    static func localMimeType(for: String) -> String { "" }
    func addErrorAtField(_ s: String) { said.append(s) }
}
func L(_ s: String, _ p: [String: String]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value) } }
@MainActor final class CodeBrowserModel {
    let client = Client(), apiBase = "/p", instanceQuery: [String] = []
    var uploading = false, uploadDone = 0, uploadTotal = 0, error = "", fetchingPhotos = false
    func error(_ e: Error) { error = e.localizedDescription }
    func reloadUploadTarget(_ dir: String) async { error = "" }
    /// Nothing is in the way (upload-present-ios.test.mjs).
    func allowed(_ rels: [String], into dir: String) async -> Set<String>? { Set(rels) }
}`;
const FILE_DRIVER = (dir) => `
@MainActor func main() async throws {
    var out: [String: [String]] = [:]
    let photos = Calls<String>(), m = ChatViewModel()
    m.attach(["one", "two"]) { _, name in
        guard let data = try? await photos.next() else { m.addErrorAtField("no " + name); return }
        await m.upload(name: name, data: Data(data.utf8))
    }
    func state() -> String { "\\(m.uploading) \\(m.attachments.map(\\.name).joined(separator: ","))" }
    let chosen = state(); await settle()
    await photos.answer(.success("x")); let half = state()
    await photos.answer(.failure(Refused(text: "")))
    out["photo"] = [chosen, half, state(), m.said.joined()]
    for draft in [false, true] {
        let f = ChatViewModel(); f.isDraft = draft
        let dir = URL(fileURLWithPath: ${JSON.stringify(dir)})
        f.attachFiles(["a.txt", "empty.txt", "closed.txt", "gone.txt", "b.txt"].map { dir.appendingPathComponent($0) })
        while f.uploading { await Task.yield() }
        out[draft ? "draft" : "files"] = [f.attachments.map(\\.name).joined(separator: ",")] + f.said
    }
    let c = CodeBrowserModel()
    await c.upload([URL(fileURLWithPath: ${JSON.stringify(dir)})])
    out["folder"] = c.client.sent.map { $0.split(separator: "/").dropFirst().joined(separator: "/") }.sorted() + c.error.components(separatedBy: "\\n").sorted()
    func photosInto(_ bytes: [String?]) async -> String {
        let c = CodeBrowserModel(); c.error = "older"
        await pickPhotos(bytes.map { Photo(bytes: $0) }, "", c)
        return "\\(c.client.sent.count) \\(c.error)"
    }
    out["photos"] = [await photosInto(["a", nil, "b"]), await photosInto([nil]), await photosInto(["a"])]
    print(String(decoding: try JSONEncoder().encode(out), as: UTF8.self))
}
try await main()
`;
const LEFT_OUT = ["a.txt,b.txt", "\"empty.txt\" is empty and was left out.", "\"closed.txt\" could not be read.", "\"gone.txt\" could not be read."];
const FILES = {
  photo: ["true ", "true one", "false one", "no two"], files: LEFT_OUT, draft: LEFT_OUT,
  folder: ["a.txt", "b.txt", "empty.txt", "\"closed.txt\" could not be read.", "\"locked\" could not be read."],
  photos: ["2 Could not load photo (is it only in iCloud?).", "0 Could not load photo (is it only in iCloud?).", "1 "],
};
/** Real files: two texts, an empty one, one nobody may read, and a folder nobody may enter. */
function files(rules) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "cbase-chosen-")), locked = path.join(dir, "locked");
  try {
    for (const [name, text] of [["a.txt", "a"], ["b.txt", "b"], ["empty.txt", ""], ["closed.txt", "c"]]) fs.writeFileSync(path.join(dir, name), text);
    fs.chmodSync(path.join(dir, "closed.txt"), 0);
    fs.mkdirSync(locked);
    fs.chmodSync(locked, 0);
    return runSwift({ "Host.swift": FILE_HOST, "UploadPresent.swift": read("Code", "UploadPresent.swift"), "Rules.swift": rules }, FILE_DRIVER(dir));
  } finally {
    fs.chmodSync(locked, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("(2) the message waits for what was chosen, and what could not be read is named", () => {
  assert.deepEqual(files(FILE_RULES), FILES);
  const composer = read("Chat", "ChatComposer.swift"), view = read("Chat", "ChatView.swift");
  assert.match(composer, /model\.attach\(selected\) \{ index, item in\s+guard let data = try\? await item\.loadTransferable/, "photos are fetched outside of it");
  assert.match(composer, /\.disabled\(model\.stopping \|\| \(model\.canSend \? model\.uploading : !model\.busy\)\)/, "Send waits, Stop does not");
  assert.match(view, /case \.success\(let urls\): model\.attachFiles\(urls\)/, "the file picker goes its own way");
});
test("counter-tests (2): the silent ways are caught", () => {
  caught(FILE_RULES, FILES, files, [
    ["        attaching += chosen.count\n", ""],
    ["            addErrorAtField(L(\"\\\"{name}\\\" is empty and was left out.\", [\"name\": name]))\n", ""],
    ["                self.addErrorAtField(L(\"\\\"{name}\\\" could not be read.\", [\"name\": url.lastPathComponent]))\n", ""],
    ["else { unread.append(job.url.lastPathComponent); continue }", "else { continue }"],
    ["                        unread.append(place.lastPathComponent)\n", "                        _ = place\n"],
    ["            say(unread: unread)\n", ""],
    ["                if items.count < selected.count, model.error.isEmpty { model.error = missing }", ""],
  ]);
});

// ── (3) Code on the keyboard ──
/** The fields whose text is run or parsed: file, binding, and the end of the field's own lines. */
const CODE_FIELDS = [
  ["Code/McpPane.swift", "TextField(\"npx\", text: $draft.command)", "}"], ["Code/McpPane.swift", "TextEditor(text: $draft.argsText)", "}"],
  ["Code/McpPane.swift", "TextEditor(text: $draft.envText)", "}"], ["Code/VarsPane.swift", "TextEditor(text: $draft.value)", "}"],
  ["Code/CodePane.swift", "TextEditor(text: $text)", "}"], ["Code/TerminalPane.swift", "TextField(L(\"Enter command…\"), text: $command)", "Button"],
  ["Chat/ApprovalCard.swift", "TextField(key, text: textBinding(key), axis: .vertical)", "default:"], ["Chat/ApprovalCard.swift", "TextEditor(text: textBinding(key))", "}"],
  ["Chat/ChatFolderViews.swift", "TextEditor(text: $draft.text)", "// A `TextEditor`"], ["Settings/AgentHooksSettings.swift", "TextField(L(\"Shell command\"), text: $hook.command, axis: .vertical)", "Button"],
];
const source = (file) => read(...file.split("/"));
function codeFields(sources = source) {
  const error = [], typing = sources("Kit/PlainTyping.swift");
  for (const [file, start, end] of CODE_FIELDS) {
    const field = cut(sources(file), start, end);
    for (const off of [".textInputAutocapitalization(.never)", ".autocorrectionDisabled()"]) if (!field.includes(off)) error.push(`${file}: ${start} without ${off}`);
  }
  if (!sources("Shell/CbaseMobileApp.swift").includes("        PlainTyping.install()\n")) error.push("nobody switches the substitutions off");
  for (const type of ["UITextField", "UITextView"]) {
    if (!typing.includes(`${type}.textDidBeginEditingNotification`)) error.push(`${type} is not asked`);
    const branch = cut(typing, `if let field = field as? ${type},`, "\n        }");
    for (const off of ["smartDashesType = .no", "smartQuotesType = .no", "smartInsertDeleteType = .no", "reloadInputViews()"]) if (!branch.includes(`field.${off}`)) error.push(`${type}: ${off}`);
  }
  if (!typing.includes("correction == .no || font.map(monospaced) == true")) error.push("what counts as code");
  return error;
}

test("(3) the keyboard changes nothing where code is written", () => { assert.deepEqual(codeFields(), []); });
test("counter-tests (3): each missing switch is named", () => {
  const without = (file, text, to = "") => {
    assert.ok(source(file).includes(text), `sabotage not found: ${text}`);
    return codeFields((f) => (f === file ? source(f).replaceAll(text, to) : source(f)));
  };
  assert.equal(without("Code/McpPane.swift", ".autocorrectionDisabled()").length, 3);
  assert.equal(without("Chat/ApprovalCard.swift", ".textInputAutocapitalization(.never)").length, 2);
  assert.deepEqual(without("Shell/CbaseMobileApp.swift", "PlainTyping.install()"), ["nobody switches the substitutions off"]);
  assert.deepEqual(without("Kit/PlainTyping.swift", "field.reloadInputViews()"), ["UITextField: reloadInputViews()", "UITextView: reloadInputViews()"]);
});
