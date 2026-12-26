// Project files named in an answer, on iOS: COMPILED out of mobile/CbaseMobile/Chat (lib/swift-run.mjs). macOS only (xcrun; latch.json `onlyMacOS`).
//   (1) AnswerPaths.swift: what is a mention, what a link means, which file it can be, what a message names — the same cases and answers as
//       the web's twin (its `lib/answer-paths` and the test of that name)
//   (2) links: only a file that is there becomes one, in text, inline code and written links; a path on the machine that is no file here
//       keeps its label and is no link; a link leads back to its file and line; paths into the outputs go first
//   (3) AnswerFiles.swift: each folder is listed once, three at a time; an unread folder claims nothing; a file written during the run is
//       found at its end; another place starts anew
//   (4) the wiring: stage, tap, run's end, sheet
// Counter-tests: each sabotage (on a copy) is caught by its check.
//
// Run:  node --test web/test/answer-paths-ios.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const PATHS = read("Chat", "AnswerPaths.swift"), BOARD = read("Chat", "BoardLinks.swift"), OUTPUTS = read("Chat", "OutputPaths.swift"), FILES = read("Chat", "AnswerFiles.swift");
const PRINT = "print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)";

// ── (1) What is meant ──
const MENTIONS = {
  "see src/app.ts:42, then (lib/b.ts:7:3) and a.ts:1-9.": [["src/app.ts:42", "src/app.ts", 42], ["lib/b.ts:7:3", "lib/b.ts", 7], ["a.ts:1-9", "a.ts", 1]],
  "/w/p/app/[id]/(group)/page.tsx:3": [["/w/p/app/[id]/(group)/page.tsx:3", "/w/p/app/[id]/(group)/page.tsx", 3]],
  "[docs/r\u00e9sum\u00e9.md:12]": [["docs/r\u00e9sum\u00e9.md:12", "docs/r\u00e9sum\u00e9.md", 12]],
  "a \u{1F389} b.ts:0": [["b.ts:0", "b.ts", 1]],
};
for (const none of ["src/app.ts", "localhost:3000", "http://localhost:3000/a.ts:4", "127.0.0.1:80", "at 12:30", "v1.2:3x", "a.ts:12:3:4", "ratio 3.5:1", "user@host.example:22/x", ""]) MENTIONS[none] = [];
const LINKS = {
  "/Users/x/p/src/app.ts:42": ["/Users/x/p/src/app.ts", 42], "src/app.ts:42:7": ["src/app.ts", 42], "app.ts:3": ["app.ts", 3], "src/app.ts#L42-L50": ["src/app.ts", 42],
  "docs/a%20b.md#part": ["docs/a b.md", 0], "docs/50%.md": ["docs/50%.md", 0],
};
for (const address of ["https://example.com/a.ts:4", "http://localhost:3000", "mailto:a@example.com", "#part", "//example.com/a.ts", "/api/chats/1/log", "/workspaces/?chat=1", "/", "file:///etc/hosts"]) LINKS[address] = null;
const CANDIDATES = {
  "src/app.ts": ["src/app.ts"], "p/src/app.ts": ["p/src/app.ts", "src/app.ts"], "./a/../b.ts": ["b.ts"],
  "/etc/hosts": [], "/w/other/a.ts": [], "../a.ts": [], "/w/p": [],
};
const NAMED = {
  "`a.ts:1` and [b](/w/p/b.ts)\n```\nat c.ts:3\n```\nd.ts:4\n~~~\ne.ts:5": ["b.ts", "a.ts", "d.ts"],
  "no file here": [],
};
const RULES_EXPECTED = { mentions: MENTIONS, links: LINKS, candidates: CANDIDATES, named: NAMED, kept: true, many: 200, brackets: 1 };
const json = (x) => JSON.stringify(JSON.stringify(x)).replace(/\\u([0-9a-f]{4})/gi, "\\u{$1}");
const rulesRun = (paths) => runSwift({ "AnswerPaths.swift": paths, "OutputPaths.swift": OUTPUTS, "BoardLinks.swift": BOARD }, `import Foundation
func list(_ s: String) -> [String] { try! JSONDecoder().decode([String].self, from: Data(s.utf8)) }
var out: [String: Any] = [:]
out["mentions"] = Dictionary(uniqueKeysWithValues: list(${json(Object.keys(MENTIONS))}).map { t in (t, (AnswerPaths.mentions(t) ?? []).filter { $0.file != nil }.map { [$0.text, $0.file!.path, $0.file!.row ?? 0] as [Any] } as [Any]) })
out["links"] = Dictionary(uniqueKeysWithValues: list(${json(Object.keys(LINKS))}).map { t in (t, AnswerPaths.fileOfLink(t).map { [$0.path, $0.row ?? 0] as [Any] } as Any? ?? NSNull()) })
out["candidates"] = Dictionary(uniqueKeysWithValues: list(${json(Object.keys(CANDIDATES))}).map { ($0, AnswerPaths.candidates($0, root: "/w/p", cwd: "/w")) })
out["named"] = Dictionary(uniqueKeysWithValues: list(${json(Object.keys(NAMED))}).map { ($0, AnswerPaths.filesNamed($0, root: "/w/p", cwd: "/w")) })
let text = "x src/app.ts:42 y lib/b.ts:7 z"
out["kept"] = AnswerPaths.mentions(text)!.map(\\.text).joined() == text
out["many"] = AnswerPaths.filesNamed((0..<500).map { "f\\($0).ts:1" }.joined(separator: " "), root: "/w/p", cwd: "/w").count
// A long run of brackets without a line is read once, not again from each of them (then it would not end within the test's time).
out["brackets"] = AnswerPaths.mentions(String(repeating: "[a]", count: 35_000) + " x.ts:1")!.filter { $0.file != nil }.count
${PRINT}
`);
test("(1) what a text and a link mean, and which file that can be", () => assert.deepEqual(rulesRun(PATHS), RULES_EXPECTED));
test("(1) counter-tests: each sabotage is caught", () => caught(PATHS, RULES_EXPECTED, rulesRun, [
  ["(?<![\\\\p{L}\\\\p{N}_@+~$./:%#?=&\\\\-])/?", "/?"],
  ["(?![\\\\p{L}\\\\p{N}_/:\\\\-]|\\\\.\\\\d)", ""],
  ["name.contains(\"/\") || name.contains(\".\"), ", ""],
  ["[\"\\(root)/\\(path)\", \"\\(cwd)/\\(path)\"]", "[\"\\(cwd)/\\(path)\"]"],
  ["!hits(ownAddress, raw)", "true"],
  ["let text = fenced.stringByReplacingMatches(in: message, range: NSRange(location: 0, length: (message as NSString).length), withTemplate: \"\\n\")", "let text = message"],
]));

// ── (2) Links ──
const OUT = "/data/outputs/7e158315";
const MESSAGE = `Fixed in \`src/app.ts:2\`, see src/app.ts:3 and [the entry](/w/p/src/app.ts:4) and [readme](README.md). Not there: src/gone.ts:5, [gone](/w/p/src/gone.ts:6), [hosts](/etc/hosts), \`src/app.ts\`. Out: [site](https://example.com/a) ${OUT}/a.md:7`;
const LINKED_EXPECTED = {
  links: [["src/app.ts:2", "file src/app.ts 2"], ["src/app.ts:3", "file src/app.ts 3"], ["the entry", "file src/app.ts 4"], ["readme", "file README.md 0"], ["site", "https://example.com/a"], [`${OUT}/a.md:7`, "output a.md:7"]],
  text: MESSAGE.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`/g, ""),
  code: ["src/app.ts:2", "src/app.ts"], round: "a b/\u00e9&=?#%+.ts 9", narrowed: "README.md src/app.ts|nil", foreign: true, board: ["b1"], boardKeys: 3,
};
const linkedRun = (paths) => runSwift({ "AnswerPaths.swift": paths, "OutputPaths.swift": OUTPUTS, "BoardLinks.swift": BOARD }, `import Foundation
var out: [String: Any] = [:]
let message = ${JSON.stringify(MESSAGE)}
let all = ChatPaths(outputs: OutputPaths(roots: ["${OUT}"], files: ["a.md"]), files: AnswerPaths(root: "/w/p", cwd: "/w", files: ["README.md", "src/app.ts", "src/other.ts"]))
let drawn = all.linked(try AttributedString(markdown: message, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
out["links"] = drawn.runs.compactMap { r in r.link.map { url in [String(drawn[r.range].characters), AnswerPaths.file(of: url).map { "file \\($0.path) \\($0.row ?? 0)" } ?? OutputPaths.path(of: url).map { "output \\($0)" } ?? url.absoluteString] } }
out["text"] = String(drawn.characters)
out["code"] = drawn.runs.filter { $0.inlinePresentationIntent == .code }.map { String(drawn[$0.range].characters) }
out["round"] = AnswerPaths.file(of: AnswerPaths.url(.init(path: "a b/\\u{e9}&=?#%+.ts", row: 9))!).map { "\\($0.path) \\($0.row ?? 0)" } ?? "nil"
out["narrowed"] = all.narrowed(to: "src/app.ts:1 [x](README.md)")!.files!.files.sorted().joined(separator: " ") + "|" + (all.narrowed(to: "nothing") == nil ? "nil" : "some")
out["board"] = ChatPaths(onBoard: ["b1"]).linked(AttributedString("b1 and b2")).runs.compactMap { $0.link }.compactMap { BoardLinks.entry(of: $0) }
out["boardKeys"] = Set([ChatPaths(), ChatPaths(onBoard: ["b1"]), ChatPaths(onBoard: ["b1", "b2"])].map(\\.key)).count // drawn again when an entry comes
out["foreign"] = AnswerPaths.file(of: URL(string: "https://open?path=x")!) == nil
${PRINT}
`);
test("(2) only what is there becomes a link, and leads back to its line", () => assert.deepEqual(linkedRun(PATHS), LINKED_EXPECTED));
test("(2) counter-tests: each sabotage is caught", () => caught(PATHS, LINKED_EXPECTED, linkedRun, [
  [".first(where: files.contains)", ".first"],
  [" else if f.path.hasPrefix(\"/\") { piece.link = nil }", ""],
  ["return files?.linked(out) ?? out", "return files?.linked(source) ?? out"],
  ["files: files.intersection(named)", "files: files"],
  ["onBoard.map { BoardLinks.linked(source, onBoard: $0) } ?? ", ""],
  [" + (onBoard.map { \"\\non \" + $0.sorted().joined(separator: \" \") } ?? \"\")", ""],
]));

// Every listing that arrives asks for the links of each row, before and after it, on the main thread.
const READ_EXPECTED = { read: 40, right: "a7.ts" };
const readRun = (paths) => runSwift({ "AnswerPaths.swift": replaced(paths, ["        let links = message.contains(\"](\")\n", "        Count.read += 1\n        let links = message.contains(\"](\")\n"]) + "\nenum Count { nonisolated(unsafe) static var read = 0 }\n", "OutputPaths.swift": OUTPUTS, "BoardLinks.swift": BOARD }, `import Foundation
var out: [String: Any] = [:]
let messages = (0..<40).map { "Row \\($0): a\\($0).ts:1" }
for listing in 0..<25 { for m in messages {
    _ = AnswerPaths(root: "/w/p", cwd: "/w", files: ["a\\(listing).ts"]).narrowed(to: m); _ = AnswerPaths(root: "/w/p", cwd: "/w", files: ["a\\(listing + 1).ts"]).narrowed(to: m)
} }
out["read"] = Count.read
out["right"] = AnswerPaths(root: "/w/p", cwd: "/w", files: ["a7.ts", "a8.ts"]).narrowed(to: messages[7])!.files.joined()
${PRINT}
`);
test("(2) a message is read once, however many listings arrive", () => {
  assert.deepEqual(readRun(PATHS), READ_EXPECTED);
  assert.match(read("Chat", "ChatTimelineStage.swift"), /paths != pathsBefore && drawn\.contains\(\$0\) && /, "rows nobody has drawn yet are not read at all");
});
test("(2) counter-tests: without the memory, or with one for all messages", () => caught(PATHS, READ_EXPECTED, readRun, [
  ["let named = Self.named(in: message, root:", "let named = Self.filesNamed(message, root:"],
  ['"\\(root)\\n\\(cwd)\\n\\(message)" as NSString', '"\\(root)\\n\\(cwd)" as NSString'],
]));

// ── (3) Which are there ──
const STORE = cut(FILES, "@MainActor\nfinal class AnswerFiles", "\n/// A tapped file of the chat text");
const STORE_EXPECTED = {
  first: "3|", next: "4", each: "d0/a.ts d1/a.ts|4", known: "4", noFolder: "", again: "5|d1/new.ts", unread: "6|", unreadLater: "7", other: "8|copy|",
};
const storeRun = (store) => runSwift({ "Shims.swift": SHIMS, "AnswerPaths.swift": PATHS, "OutputPaths.swift": OUTPUTS, "BoardLinks.swift": BOARD, "Store.swift": `import Foundation
struct FileEntry { let path: String; var isDirectory = false }
struct DirListing { let entries: [FileEntry] }
struct APIError: Error { let status: Int }
enum CodeInstance { static func query(_ p: String?) -> [URLQueryItem] { p.map { [URLQueryItem(name: "instance", value: $0)] } ?? [] } }
@MainActor final class APIClient { let calls = Calls<DirListing>(); var asked: [String] = []
  func get(_ path: String, query: [URLQueryItem]) async throws -> DirListing { asked.append(path + query.map { "|\\($0.value ?? "")" }.joined()); return try await calls.next() } }
${store}
` }, `import Foundation
var out: [String: Any] = [:]
@MainActor func run() async {
    let c = APIClient(); var there: AnswerPaths?
    let s = AnswerFiles(client: c) { there = $0 }
    let p = AnswerFiles.Place(apiBase: "/api/projects/p", instance: nil, root: "/w/p", cwd: "/w")
    func files(_ prefix: String = "") -> String { (there?.files ?? []).filter { $0.hasPrefix(prefix) }.sorted().joined(separator: " ") }
    func give(_ paths: String...) async { await c.calls.answer(.success(DirListing(entries: paths.map { FileEntry(path: $0) } + [FileEntry(path: "d1/folder.ts", isDirectory: true)]))) }
    // d0 is the workspace's, too (\`/w/d0\`), but that lies outside of the project.
    s.look("d0/a.ts:1 d1/a.ts:1 d2/a.ts:1 d3/a.ts:1 d1/b.ts:1", at: p); s.look("d1/a.ts:9", at: p); await settle()
    out["first"] = "\\(c.asked.count)|" + files()
    let order = c.asked.map { String($0.split(separator: "|")[1]) }
    // Answered in the order they were asked; what is asked next is d0, the one that waited.
    for d in order { if d == "d1" { await give("d1/a.ts") } else { await c.calls.answer(.failure(APIError(status: 404))) } }
    out["next"] = "\\(c.asked.count)"
    await give("d0/a.ts")
    out["each"] = files() + "|" + "\\(c.asked.count)"
    s.look("d0/a.ts:3 and d2/a.ts:4", at: p); await settle()
    out["known"] = "\\(c.asked.count)"
    out["noFolder"] = files("d2")
    // Written while the run was going: its end asks again, and only for the folder it is missing from.
    s.look("d1/new.ts:1 d0/a.ts:1", at: p, again: true); await settle(); await give("d1/a.ts", "d1/new.ts")
    out["again"] = "\\(c.asked.count)|" + files("d1/new")
    // No answer is no "not there": the next one who names a file in it asks again.
    s.look("x/a.ts:1", at: p); await settle(); await c.calls.answer(.failure(APIError(status: 500)))
    out["unread"] = "\\(c.asked.count)|" + files("x")
    s.look("x/b.ts:1", at: p); await settle()
    out["unreadLater"] = "\\(c.asked.count)"
    // The chat moved into a copy: nothing of the other place counts there, not even its late answer.
    s.look("x/c.ts:1", at: .init(apiBase: "/api/projects/p", instance: "copy", root: "/w/p", cwd: "/w")); await settle()
    let last = c.asked.last ?? ""
    await give("x/b.ts")
    out["other"] = "\\(c.asked.count)|" + (last.split(separator: "|").last ?? "") + "|" + files()
}
await run()
${PRINT}
`);
test("(3) folders are listed once, a few at a time, and again when the run is over", () => assert.deepEqual(storeRun(STORE), STORE_EXPECTED));
test("(3) counter-tests: each sabotage is caught", () => caught(STORE, STORE_EXPECTED, storeRun, [
  ["private static let atOnce = 3", "private static let atOnce = 30"],
  ["if !listing.loading, again ||", "if again ||"],
  ["again || (first &&", "false || (first &&"],
  ["if place == self.place {", "do {"],
  ["            return nil\n", "            return []\n"],
]));

// ── (4) The wiring ──
const WIRES = {
  stage: read("Chat", "ChatTimelineStage.swift"), stream: read("Chat", "ChatViewModel+Stream.swift"), view: read("Chat", "ChatView.swift"), files: FILES,
};
const CHECKS = {
  asksWhenDrawn: (v) => /rowView\(_ row: ChatTimelineRowKind\)[^\n]*\n\s*let parent = self\.parent\n\s*if case \.item\(let item\) = row \{ let _ = parent\?\.model\.lookForFiles\(in: item\) \}/.test(v.stage),
  redrawnWhenThere: (v) => /ChatPaths\(outputs: \$0\.model\.outputPaths, files: \$0\.model\.answerPaths\)/.test(v.stage),
  tapOpens: (v) => /if let file = AnswerPaths\.file\(of: url\) \{\n\s*parent\?\.model\.fileJump = FileJump\(path: file\.path, row: file\.row\)\n\s*return \.handled/.test(v.stage),
  runEnd: (v) => /case "run_done", "run_aborted":(?:(?!\n {8}case )[\s\S])*lookForFiles\(in: answer, again: true\)/.test(v.stream),
  sheet: (v) => /\.sheet\(item: \$model\.fileJump\) \{ jump in\n[^\n]*model\.answerPlace \{\n\s*AnswerFileSheet\(client: model\.client, place: place, jump: jump\)/.test(v.view),
  notWhileWritten: (v) => /item\.role == \.assistant, !item\.streaming/.test(v.files),
  atItsLine: (v) => /\.onAppear \{ if let row \{ proxy\.scrollTo\(row - 1, anchor: \.center\) \} \}/.test(v.files),
};
const failing = (v) => Object.entries(CHECKS).filter(([, ok]) => !ok(v)).map(([k]) => k);
test("(4) stage, tap, the run's end and the sheet use it", () => {
  assert.deepEqual(failing(WIRES), []);
  assert.deepEqual(failing({ ...WIRES, stage: "", stream: "", view: "", files: "" }), Object.keys(CHECKS));
});
