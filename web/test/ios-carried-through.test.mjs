// iOS: what the app carries through unchanged, and what it holds on to. COMPILED out of the app's sources (macOS only: xcrun, latch.json
// `onlyMacOS`):
//   (1) Models/WorkflowModels.swift: a graph the server stored comes back from the app with every edge as it was, `id` and `label`
//       included (the label names a parallel branch in the agents' prompt), normalized by the server's own rule on both sides
//   (2) Models/APIClient.swift `segment` + `makeURL`: a workflow's name is ONE segment whatever it contains, and the server decodes it to
//       the same name as from the web's encodeURIComponent
//   (3) Chat/ChatViewModel+Window.swift `older`: after a /clear an older page is dimmed and its questions closed, also if the /clear was
//       sent from here and is only in the timeline
//   (4) Chat/NoPreview.swift `FetchedFile`: a file fetched for sharing counts only for the state it was fetched in; the three file views
//       share by it, offer another try after an error, and say "Share"
//   (5) Code/BranchSwitch.swift: with more open files than listed the button does not promise the switch
//   (6) Chat/ChatViewModel+Artifacts.swift `uploadArtifacts`: a file that fails keeps no other back, the message names each one that is missing, and a typed
//       text that was not stored stays in its sheet, also when the second try fails with the same words
// Counter-tests: each sabotage (on a copy) is caught by its check.
//
// Run:  node --test web/test/ios-carried-through.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeGraph } from "../../server/backend/electron/server/workflows.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.resolve(here, "..", "..", "mobile", "CbaseMobile");
const read = (...p) => fs.readFileSync(path.join(ios, ...p), "utf8");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-carried-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
function runSwift(sources, driver, input = "") {
  const dir = path.join(tmp, String(++n));
  fs.mkdirSync(dir);
  const files = [...Object.entries(sources), ["main.swift", driver]].map(([name, text]) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; });
  try { execFileSync("xcrun", ["swiftc", "-Onone", ...files, "-o", path.join(dir, "run")], { stdio: "pipe" }); }
  catch (e) { throw new Error(`does not compile: ${String(e.stderr).split("\n").filter((l) => l.includes("error:")).slice(0, 5).join("\n")}`); }
  return JSON.parse(execFileSync(path.join(dir, "run"), [], { timeout: 60_000, encoding: "utf8", input }));
}
function replaced(text, [old, fresh]) {
  assert.equal(text.split(old).length, 2, `anchor not exactly once: ${old}`);
  return text.replace(old, () => fresh);
}
const L = "import Foundation\nfunc L(_ s: String, _ p: [String: Any] = [:]) -> String { s }\n";

// ── (1) The edges of a graph ──
const MODELS = read("Models", "WorkflowModels.swift");
const GRAPH = normalizeGraph({
  nodes: [{ id: "p", type: "parallel", title: "P" }, { id: "a", type: "instruction", title: "A", text: "x" }, { id: "b", type: "instruction", title: "B", text: "y" }, { id: "c", type: "condition", title: "C", text: "z" }],
  edges: [
    { id: "edge-own-id", from: "p", to: "a", label: "Backend" }, { from: "p", to: "b", label: "Frontend / UI", fromSide: "right", toSide: "left" },
    { from: "a", to: "c" }, { id: "yes", from: "c", to: "b", branch: "true" },
  ],
});
const graphRun = (models) => normalizeGraph(runSwift({
  "WorkflowModels.swift": models, "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"),
  "WorkflowRules.swift": read("Workflows", "WorkflowRules.swift"),
  "Shims.swift": `${L}struct Project: Codable, Hashable, Sendable {}\nstruct ContextCategory: Codable, Hashable, Sendable {}\n`,
}, `import Foundation
let graph = try JSONDecoder().decode(WorkflowGraph.self, from: FileHandle.standardInput.readDataToEndOfFile())
print(String(data: try JSONEncoder().encode(graph), encoding: .utf8)!)
`, JSON.stringify(GRAPH))).edges;

test("(1) saving from the phone leaves every edge as it was", () => {
  assert.deepEqual(GRAPH.edges.map((e) => [e.id, e.label]), [["edge-own-id", "Backend"], ["p>b:", "Frontend / UI"], ["a>c:", ""], ["yes", ""]], "the seed no longer carries what is checked");
  assert.deepEqual(graphRun(MODELS), GRAPH.edges);
});
test("(1) counter-tests: a field that is not sent is caught", () => {
  for (const field of ["label", "serverId"]) assert.notDeepEqual(graphRun(replaced(MODELS, [`        try c.encodeIfPresent(${field}, forKey: .${field})\n`, ""])), GRAPH.edges, field);
});

// ── (2) A name as one segment of a path ──
const API = read("Models", "APIClient.swift");
const NAMES = ["CI/CD", "Prepare release 100%", "a%2Fb", "x/y/z ?#&+", "Café 東京", "/", "plain"];
const urlRun = (api) => {
  const a = api.indexOf("    /// Stands for a slash INSIDE"), b = api.indexOf("\n}\n", a);
  assert.ok(a > 0 && b > a, "segment/makeURL not found");
  return runSwift({ "Client.swift": `${L}struct APIError: Error { let status: Int; let message: String }
struct APIClient { let baseURL = URL(string: "https://cbase.example")!
${api.slice(a, b).replace("private func makeURL", "func makeURL")}
}
` }, `import Foundation
let names = try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())
let urls = try names.map { try APIClient().makeURL("/api/projects/p 1/workspace-workflows/\\(APIClient.segment($0))/enabled").absoluteString }
print(String(data: try JSONEncoder().encode(urls), encoding: .utf8)!)
`, JSON.stringify(NAMES));
};
/** As the server does: the path as it came, one segment, decoded. */
const namesOf = (urls) => urls.map((u) => { const m = new URL(u).pathname.match(/^\/api\/projects\/p%201\/workspace-workflows\/([^/]+)\/enabled$/); return m && decodeURIComponent(m[1]); });

test("(2) a workflow's name arrives whole, with a slash too", () => assert.deepEqual(namesOf(urlRun(API)), NAMES));
test("(2) counter-test: a slash that is not kept inside the segment is caught", () =>
  assert.notDeepEqual(namesOf(urlRun(replaced(API, ['text.replacingOccurrences(of: "/", with: innerSlash)', "text"]))), NAMES));
test("(2) the adoption of a workflow uses it", () => assert.match(read("Workflows", "WorkflowsPane.swift"), /workspace-workflows\/\\\(APIClient\.segment\(flow\.name\)\)\/enabled/));

// ── (3) An older page after a /clear ──
const WINDOW = read("Chat", "ChatViewModel+Window.swift");
const OLDER = WINDOW.slice(WINDOW.indexOf("extension TimelineItem {"));
const olderRun = (rule) => runSwift({ "Rule.swift": `import Foundation
struct Ask { var answerable = true }
struct Login { let id: String } // its place is measured in ios-login-card.test.mjs
struct TimelineItem { enum Role { case user, assistant, ask, clear }
    let id: String; let role: Role; var blocks: [String] = []; var streaming = false; var liveFrom = 0; var summary = ""; var dimmed = false; var ask: Ask?; var login: Login? }
${rule}` }, `import Foundation
let page = [TimelineItem(id: "1", role: .user), TimelineItem(id: "2", role: .ask, ask: Ask()), TimelineItem(id: "3", role: .assistant, blocks: ["a", "b"])]
func show(_ t: [TimelineItem]) -> String { t.map { $0.id + ($0.dimmed ? "d" : "") + ($0.ask?.answerable == true ? "?" : "") + ($0.blocks.isEmpty ? "" : "[" + $0.blocks.joined() + "]") }.joined(separator: " ") }
let rest = TimelineItem(id: "4", role: .assistant, blocks: ["B"], dimmed: true)
let out = [
    "cleared": show(TimelineItem.older(page, own: 1, before: [rest, TimelineItem(id: "5", role: .clear), TimelineItem(id: "6", role: .user)])),
    "open": show(TimelineItem.older(page, own: 2, before: [TimelineItem(id: "6", role: .user)])),
]
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
const OLDER_EXPECTED = { cleared: "1d 2d 3d[aB] 5 6", open: "1 2? 3[ab] 6" };

test("(3) an older page before a /clear is dimmed, its questions closed", () => assert.deepEqual(olderRun(OLDER), OLDER_EXPECTED));
test("(3) counter-tests: each sabotage is caught", () => {
  for (const edit of [["                page[index].dimmed = true\n", ""], ["                page[index].ask?.answerable = false\n", ""], ["if timeline.contains(where: { $0.role == .clear })", "if true"]])
    assert.notDeepEqual(olderRun(replaced(OLDER, edit)), OLDER_EXPECTED, `stayed green: ${edit[0]}`);
});

// ── (4) The file views, (5) the branch sheet ──
const VIEWS = {
  artifact: read("Chat", "ChatArtifactSheets.swift"), folder: read("Chat", "FolderContentSheet.swift"), output: read("Chat", "ChatOutputs.swift"),
  rule: read("Chat", "NoPreview.swift"), links: read("Shell", "PreviewLinks.swift"), branch: read("Code", "BranchSwitch.swift"),
};
const CHECKS = {
  fetchedState: (v) => /func url\(for current: Version\) -> URL\? \{ state == current \? url : nil \}/.test(v.rule),
  // ONE download for all of them (`FileDownload`): the state from before the fetch, "Share" only for the shown one, a failure in its own line.
  sharesState: (v) => /if let url = fetched\?\.url\(for: state\) \{\n\s*ShareLink/.test(v.rule) && /let mine = state\n[\s\S]*fetched = FetchedFile\(state: mine, url: try await fetch\(\)\)/.test(v.rule),
  downloadSays: (v) => /\.toldAbove\(told\)/.test(v.rule) && /await told\.send\(words: \{ L\("Download failed: \{msg\}"/.test(v.rule),
  artifactShares: (v) => v.artifact.includes("FileDownload(state: artifact.sha256) { try await model.downloadArtifact(artifact) }"),
  folderShares: (v) => v.folder.includes("FileDownload(state: currentFile.sha256) { try await model.download(file) }"),
  // An output's state comes from the list as it is now: every page of the outputs follows it while it is open.
  outputShares: (v) => v.output.includes("FileDownload(state: state) { try await model.loadOutputDown(entry) }") && /FileDownload\(state: entries,/.test(v.output)
    && /private var entry: OutputEntry \{ feed\.entry\(path\) \?\?/.test(v.output) && /private var state: OutputState \{ feed\.entry\(path\)\.map\(OutputState\.listed\) \?\? \.unlisted \}/.test(v.output)
    && v.output.match(/\.task \{ await feed\.follow\(model\) \}/g)?.length === 2,
  again: (v) => /if !error\.isEmpty \{\n\s*PillButton\(title: L\("Try again"\)[^\n]*action: again\)/.test(v.rule)
    && [v.artifact, v.folder].every((t) => /NoPreview\([^\n]*error: error\) \{\n\s*Task \{ await loadPreview\(\) \}/.test(t)) && /NoPreview\([^\n]*error: error\) \{ Task \{ await load\(kind\) \} \}/.test(v.output),
  share: (v) => [v.rule, v.links].every((t) => t.includes('L("Share")')) && [v.artifact, v.folder, v.output, v.rule, v.links].every((t) => !t.includes('L("Split")')),
  onlyListed: (v) => /Button\(o\.count > o\.files\.count \? L\("Discard the \{n\} listed", \["n": o\.files\.count\]\) : L\("Discard and switch"\), role: \.destructive\)/.test(v.branch),
  // `dismiss` is the sheet's own (`@Environment`): a function of that name lost against it, the question closed the sheet and discarded nothing.
  discards: (v) => /Button\(L\("Discard"\), role: \.destructive\) \{ Task \{ await discard\(\) \} \}/.test(v.branch) && !/func dismiss\(/.test(v.branch),
};
const failing = (v) => Object.entries(CHECKS).filter(([, ok]) => !ok(v)).map(([k]) => k);

test("(4) (5) the views use the rules", () => assert.deepEqual(failing(VIEWS), []));
test("(4) (5) counter-tests: each sabotage is caught", () => {
  for (const [check, view, edit] of [
    ["fetchedState", "rule", ["state == current ? url : nil", "url"]],
    ["sharesState", "rule", ["fetched?.url(for: state)", "fetched?.url"]],
    ["sharesState", "rule", ["let mine = state\n", "let mine = state, unused = 0\n"]],
    ["downloadSays", "rule", ["            .toldAbove(told)\n", ""]],
    ["artifactShares", "artifact", ["FileDownload(state: artifact.sha256)", "FileDownload(state: fallback.sha256)"]],
    ["folderShares", "folder", ["FileDownload(state: currentFile.sha256)", "FileDownload(state: file.artifact.sha256)"]],
    ["outputShares", "output", ["FileDownload(state: state)", "FileDownload(state: path)"]],
    // A state that changes with every reading of the list takes "Share" away again.
    ["outputShares", "output", ["map(OutputState.listed) ?? .unlisted }", "map(OutputState.listed) ?? .unlisted(round: feed.round) }"]],
    ["outputShares", "output", ["        .task { await feed.follow(model) }\n        .task(id: entry)", "        .task(id: entry)"]],
    ["again", "folder", ["Task { await loadPreview() }", ""]],
    ["share", "links", ['L("Share")', 'L("Split")']],
    ["onlyListed", "branch", ['o.count > o.files.count ? L("Discard the {n} listed", ["n": o.files.count]) : ', ""]],
    ["discards", "branch", ["await discard()", "await dismiss()"]],
  ]) assert.deepEqual(failing({ ...VIEWS, [view]: replaced(VIEWS[view], edit) }), [check]);
});

// ── (6) Uploads into the artifacts ──
const ARTIFACTS = read("Chat", "ChatViewModel+Artifacts.swift");
const uploadRun = (model, sheet) => {
  const a = model.indexOf("    @discardableResult\n    func uploadArtifacts("), b = model.indexOf("\n    }\n", a) + 7;
  const c = sheet.indexOf("            let end = await model.uploadArtifacts("), d = sheet.indexOf("\n        }\n", c);
  assert.ok(a > 0 && b > a && c > 0 && d > c, "uploadArtifacts or the sheet's save not found");
  return runSwift({ "Upload.swift": `import Foundation
func L(_ s: String, _ p: [String: Any] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: "\\($1.value)") } }
struct PendingArtifactUpload: Sendable { let name: String; let data: Data }
struct APIError: Error, LocalizedError { let status: Int; let message: String; var errorDescription: String? { message } }
struct Client { func uploadArtifact(chatId: String, path: String, data: Data, overwrite: Bool) async throws {
    if path.hasPrefix("large") { throw APIError(status: 413, message: "too large") }
    if path.hasPrefix("there") && !overwrite { throw APIError(status: 409, message: "exists") } } }
struct Chat { let id = "c" }
@MainActor final class ChatViewModel {
    var isDraft = false, error = "", artifactUploading = false; let client = Client(), chat = Chat()
    func loadArtifacts() async {}
}
extension ChatViewModel {
${model.slice(a, b)}
}
@MainActor func save(_ model: ChatViewModel, _ name: String, overwrite: Bool = false) async -> String {
    let pending = PendingArtifactUpload(name: name, data: Data())
    var conflict = false, closed = false
    func dismiss() { closed = true }
    func go() async {
        let before = model.error; _ = before
${sheet.slice(c, d)}
    }
    await go()
    return conflict ? "asks" : closed ? "closed" : "open"
}
` }, `import Foundation
let m = ChatViewModel()
var out: [String: String] = [:]
let files = ["a.txt", "large.bin", "there.md", "large too", "z.txt"].map { PendingArtifactUpload(name: $0, data: Data()) }
let r = await m.uploadArtifacts(files)
out["several"] = "\\(r.conflicts.map(\\.name)) \\(r.stored) \\(m.error)"
m.error = "something else"
out["stored"] = await save(m, "note.md")
out["there"] = await save(m, "there.md")
out["overwritten"] = await save(m, "there.md", overwrite: true)
out["failed"] = await save(m, "large.md")
out["again"] = await save(m, "large.md")
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
};
const UPLOAD_EXPECTED = { several: '["there.md"] false Upload failed: large.bin (too large), large too (too large)', stored: "closed", there: "asks", overwritten: "closed", failed: "open", again: "open" };

test("(6) an upload that fails is named, and the typed text stays", () => assert.deepEqual(uploadRun(ARTIFACTS, VIEWS.artifact), UPLOAD_EXPECTED));
test("(6) counter-tests: each sabotage is caught", () => {
  const caught = (model, sheet) => assert.notDeepEqual(uploadRun(model, sheet), UPLOAD_EXPECTED);
  caught(replaced(ARTIFACTS, ["conflicts.isEmpty && failed.isEmpty", "conflicts.isEmpty"]), VIEWS.artifact);
  // As it was: whether the text was stored is read off the words of the error, and the second time they are the same.
  caught(ARTIFACTS, replaced(VIEWS.artifact, ["if end.stored {", "if model.error == before {"]));
});
