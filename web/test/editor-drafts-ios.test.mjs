// Unsaved text in the iOS editors. The Foundation-only rules are COMPILED and driven, the views are held to them by source:
//   (1) mobile/CbaseMobile/Code/CodeEditing.swift with a disk whose answers come when the case says so: a late answer never lands under
//       another file; text survives a change of file, instance and a restart; saving names the state it started from, "changed" and "gone"
//       become a choice; what is typed during a save stays unsaved; rename, delete and a new layout take the texts along
//   (2) mobile/CbaseMobile/Workflows/WorkflowSaving.swift gives the same answers as web/src/lib/workflow-save.ts on the same cases;
//       the step as the sheet hands it over
//   (1b) a file that is not UTF-8 is locked: nothing typed counts, a remembered text becomes the choice; the pane says why
//   (2b) mixed line endings: what the app and what the web send for the same typing become the same file on the server, with every
//       untouched line as it was (server runtime/text-bytes.js)
//   (3) the views use them: CodePane.swift, CodeInstanceChoice.swift, WorkflowCanvasEditor.swift, HooksExtras.swift
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/editor-drafts-ios.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const ios = path.resolve(webDir, "..", "mobile", "CbaseMobile");
const read = (...p) => fs.readFileSync(path.join(ios, ...p), "utf8");
const EDITING = read("Code", "CodeEditing.swift");
const FILE_TEXT = read("Kit", "FileText.swift");
const SAVING = read("Workflows", "WorkflowSaving.swift");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-editor-drafts-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
function runSwift(sources, driver, input = "") {
  const dir = path.join(tmp, String(++n));
  fs.mkdirSync(dir);
  const files = [...Object.entries(sources), ["main.swift", driver]].map(([name, text]) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; });
  execFileSync("xcrun", ["swiftc", "-Onone", ...files, "-o", path.join(dir, "run")], { stdio: "pipe" });
  return execFileSync(path.join(dir, "run"), [dir], { timeout: 60_000, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}
function replaced(text, [old, fresh]) {
  assert.equal(text.split(old).length, 2, `anchor not exactly once: ${old}`);
  return text.replace(old, () => fresh);
}

// ── (1) The open file ──
const CODE_DRIVER = String.raw`
import Foundation
struct Offline: Error {}
/// A disk. A held call reports its arrival and waits until it is let go; what it does to the disk happens then.
@MainActor final class Disk {
    var files: [String: String] = [:]
    var bases: [String] = []
    var held: Set<String> = []
    var lossy: Set<String> = []
    var offline = false
    private var waiting: [String: CheckedContinuation<Void, Never>] = [:]
    private var arrivals: [String: CheckedContinuation<Void, Never>] = [:]
    func pass(_ call: String) async {
        guard held.contains(call) else { return }
        await withCheckedContinuation { waiting[call] = $0; arrivals.removeValue(forKey: call)?.resume() }
    }
    func arrived(_ call: String) async { if waiting[call] == nil { await withCheckedContinuation { arrivals[call] = $0 } } }
    /// The work is over: nobody waits any longer for a call it did not make.
    func over() { let all = arrivals.values; arrivals = [:]; all.forEach { $0.resume() } }
    func letGo(_ call: String) { held.remove(call); waiting.removeValue(forKey: call)?.resume() }
    func sha(_ text: String) -> String { "sha:" + text }
    func editing(_ drafts: CodeDrafts, instance: String? = nil) -> CodeEditing {
        CodeEditing(
            scope: .init(server: "s", apiBase: "/p", instance: instance), drafts: drafts,
            read: { path in
                await self.pass("read " + path)
                if self.offline { throw Offline() }
                guard let text = self.files[path] else { return .missing }
                return .text(text, sha: self.sha(text), notUtf8: self.lossy.contains(path))
            },
            write: { path, content, base in
                await self.pass("write " + path)
                self.bases.append(base ?? "-")
                if let base, self.files[path].map({ Array(self.sha($0).utf8) }) != Array(base.utf8) { throw CodeEditing.Changed() }
                self.files[path] = content
                return self.sha(content)
            })
    }
}
var out: [String: String] = [:]
@MainActor func q(_ e: CodeEditing) -> String {
    switch e.status.file?.inquiry { case .changed(let t, _, _, _): return "changed:" + t; case .deleted: return "deleted"; case nil: return "-" }
}
@MainActor func show(_ e: CodeEditing) -> String { [e.status.path ?? "-", e.status.file?.text ?? "-", e.status.file?.dirty == true ? "dirty" : "clean", q(e)].joined(separator: "|") }

@MainActor func run() async throws {
    let store = URL(fileURLWithPath: CommandLine.arguments[1]).appending(path: "sub/drafts.json")
    let disk = Disk()
    let drafts = CodeDrafts(file: store)
    let e = disk.editing(drafts)
    disk.files = ["a": "A", "b": "B", "d/x": "X", "w": "one\r\ntwo\r\n"]

    // Two openings, the first answer comes last.
    disk.held = ["read a"]
    let first = Task { defer { disk.over() }; return try await e.open("a") }
    await disk.arrived("read a")
    try await e.open("b")
    disk.letGo("read a")
    out["lateFirst"] = "\(try await first.value)"
    out["late"] = show(e)
    // The last keystroke of the editor that is going.
    e.type("from a", in: "a")
    out["foreignKeystroke"] = show(e)

    // Text stays with its file: over a change of file and instance, and a restart.
    e.type("B1", in: "b")
    try await e.open("a")
    out["other"] = show(e)
    out["unsaved"] = e.status.unsaved.sorted().joined(separator: ",")
    let copy = disk.editing(drafts, instance: "k1")
    try await copy.open("b")
    out["copy"] = show(copy)
    drafts.write()
    let again = CodeDrafts(file: store)
    let e2 = disk.editing(again)
    try await e2.open("b")
    out["restart"] = show(e2)
    try await e.open("b")
    out["back"] = show(e)

    // Typing while a save is on its way; then changing the file while one is.
    disk.held = ["write b"]
    let saving = Task { defer { disk.over() }; try await e.save() }
    await disk.arrived("write b")
    e.type("B2", in: "b")
    disk.letGo("write b")
    try await saving.value
    out["typedWhileSaving"] = show(e) + "|" + (disk.files["b"] ?? "-")
    disk.held = ["write b"]
    let leaving = Task { defer { disk.over() }; try await e.save() }
    await disk.arrived("write b")
    try await e.open("a")
    disk.letGo("write b")
    try await leaving.value
    out["leftWhileSaving"] = show(e) + "|" + (disk.files["b"] ?? "-") + "|" + e.status.unsaved.joined(separator: ",")
    out["bases"] = disk.bases.joined(separator: ",")

    // Changed elsewhere: nothing is written, the human chooses.
    e.type("mine", in: "a")
    disk.files["a"] = "theirs"
    try await e.save()
    out["conflict"] = show(e) + "|" + (disk.files["a"] ?? "-")
    try await e.save()
    out["noSaveBeforeChoice"] = (disk.files["a"] ?? "-")
    try await e.open("b")
    try await e.open("a")
    out["conflictStays"] = show(e)
    e.keepMine()
    disk.files["a"] = "newer"
    try await e.save()
    out["newerAsksAgain"] = show(e) + "|" + (disk.files["a"] ?? "-")
    e.keepMine()
    try await e.save()
    out["kept"] = show(e) + "|" + (disk.files["a"] ?? "-")
    e.type("mine 2", in: "a")
    disk.files["a"] = "theirs 2"
    try await e.save()
    e.revert()
    out["taken"] = show(e) + "|" + e.status.unsaved.joined(separator: ",")
    // Gone elsewhere.
    e.type("last copy", in: "a")
    disk.files["a"] = nil
    try await e.save()
    out["gone"] = show(e)
    try await e.open("b")
    try await e.open("a")
    out["goneStays"] = show(e)
    e.keepMine()
    try await e.save()
    out["recreated"] = show(e) + "|" + (disk.files["a"] ?? "-")

    // Line endings.
    try await e.open("w")
    out["norm"] = show(e)
    e.type("one\ntwo\nthree\n", in: "w")
    try await e.save()
    out["crlf"] = (disk.files["w"] ?? "-")

    // Not UTF-8: shown, never changed. A text remembered for it stands as the choice.
    disk.files["l"] = "M?ller"; disk.lossy = ["l"]
    try await e.open("l")
    e.type("typed", in: "l")
    try await e.save()
    out["locked"] = "\(e.status.file!.locked)|" + show(e) + "|" + (disk.files["l"] ?? "-")
    disk.lossy = []
    try await e.open("l")
    e.type("mine", in: "l")
    disk.lossy = ["l"]
    try await e.open("l")
    out["lockedDraft"] = "\(e.status.file!.locked)|" + show(e)
    e.revert()
    out["lockedTaken"] = "\(e.status.file!.locked)|" + show(e)

    // One "ü" is another than the other: "u" with two dots of its own replaced by the one character is a change.
    let decomposed = "gru\u{308}n", composed = "gr\u{fc}n"
    disk.files["u"] = decomposed
    try await e.open("u")
    var told = 0
    e.willChange = { told += 1 }
    e.type(composed, in: "u")
    out["letter"] = "\(told > 0)|\(e.status.file?.dirty == true)|" + e.status.unsaved.joined(separator: ",")
    e.willChange = {}
    try await e.save()
    out["letterSaved"] = "\(disk.files["u"]!.utf8.count)|\(e.status.file?.dirty == true)"
    disk.files["u"] = decomposed + "!"
    e.type(composed + "!", in: "u")
    try await e.save()
    out["letterConflict"] = q(e) == "-" ? "none" : "choice"
    e.revert()
    e.type(composed + "!", in: "u")
    out["letterDraft"] = "\(drafts[.init(server: "s", apiBase: "/p", instance: nil), "u"]?.content.utf8.count ?? 0)"
    e.revert()

    // Rename and delete by hand, the folder included; a layout that swaps two files and drops one.
    try await e.open("d/x")
    e.type("X1", in: "d/x")
    disk.files["n/x"] = disk.files.removeValue(forKey: "d/x")
    try await e.open(e.renamed(from: "d", to: "n") ?? "none")
    out["renamed"] = show(e) + "|" + e.status.unsaved.joined(separator: ",")
    e.moved { $0 == "n/x" ? "m/x" : $0 }
    out["layout"] = show(e) + "|" + e.status.unsaved.joined(separator: ",")
    e.moved { $0 == "m/x" ? nil : $0 }
    disk.files["m/x"] = nil
    try await e.save()
    out["layoutGone"] = "\(e.status.deleted)|" + (disk.files["m/x"] ?? "-") + "|" + (e.status.file?.text ?? "-")
    e.removed("m")
    out["removed"] = show(e) + "|" + e.status.unsaved.joined(separator: ",")

    // Not loaded is not empty: there is nothing to type into or to save.
    disk.offline = true
    do { try await e.open("b"); out["offline"] = "opened" } catch { out["offline"] = "error" }
    e.type("", in: "b")
    try await e.save()
    out["offlineDisk"] = (disk.files["b"] ?? "-")
    out["missing"] = "\(CodeEditing.isMissing(status: 400, message: "ENOENT: no such file"))\(CodeEditing.isMissing(status: 404, message: "ENOENT"))\(CodeEditing.isMissing(status: 400, message: "outside"))"
}
try await run()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
const CODE_EXPECTED = {
  lateFirst: "false", late: "b|B|clean|-", foreignKeystroke: "b|B|clean|-",
  other: "a|A|clean|-", unsaved: "b", copy: "b|B|clean|-", restart: "b|B1|dirty|-", back: "b|B1|dirty|-",
  typedWhileSaving: "b|B2|dirty|-|B1", leftWhileSaving: "a|A|clean|-|B2|", bases: "sha:B,sha:B1",
  conflict: "a|mine|dirty|changed:theirs|theirs", noSaveBeforeChoice: "theirs", conflictStays: "a|mine|dirty|changed:theirs",
  newerAsksAgain: "a|mine|dirty|changed:newer|newer", kept: "a|mine|clean|-|mine", taken: "a|theirs 2|clean|-|",
  gone: "a|last copy|dirty|deleted", goneStays: "a|last copy|dirty|deleted", recreated: "a|last copy|clean|-|last copy",
  letter: "true|true|u", letterSaved: "5|false", letterConflict: "choice", letterDraft: "6",
  norm: "w|one\ntwo\n|clean|-", crlf: "one\r\ntwo\r\nthree\r\n",
  locked: "true|l|M?ller|clean|-|M?ller", lockedDraft: "false|l|mine|dirty|changed:M?ller", lockedTaken: "true|l|M?ller|clean|-",
  renamed: "n/x|X1|dirty|-|n/x", layout: "m/x|X1|dirty|-|m/x", layoutGone: "true|-|X1", removed: "-|-|clean|-|",
  offline: "error", offlineDisk: "B2", missing: "truefalsefalse",
};
const codeRun = (source, fileText = FILE_TEXT) => JSON.parse(runSwift({ "CodeEditing.swift": source, "FileText.swift": fileText }, CODE_DRIVER));

test("(1) the open file and its unsaved text", () => assert.deepEqual(codeRun(EDITING), CODE_EXPECTED));

test("(1) counter-tests: each sabotage is caught", () => {
  for (const [name, caught, ...edits] of [
    ["a late answer counts", "late", ["            guard mine == opening else { return false }\n            switch reading", "            switch reading"]],
    ["the keystroke of another file counts", "foreignKeystroke", ["let f = status.file, f.path == path, !f.locked", "let f = status.file, !f.locked"]],
    ["typing is not remembered", "back", ["        status.file?.text = text\n        remember()", "        status.file?.text = text"]],
    ["one drawer for all instances", "copy", ["[server, apiBase, instance ?? \"\", \"\"]", "[server, apiBase, \"\"]"]],
    ["nothing on disk", "restart", ["if (try? data.write(to: file, options: options)) != nil { unwritten = false }", "_ = (data, options)"]],
    ["no base", "conflict", ["try await write(f.path, f.outgoing, f.sha)", "try await write(f.path, f.outgoing, nil)"]],
    ["a save answers for the text on screen", "typedWhileSaving", ["status.file?.wrote(f.text, sha: sha)", "status.file?.wrote(status.file!.text, sha: sha)"]],
    ["a save of a left file stays unsaved", "leftWhileSaving", ["                drafts.wrote(scope, f.path, sent: f.text, sha: sha)\n", ""]],
    ["saving without the choice", "noSaveBeforeChoice", ["f.dirty, f.inquiry == nil, !status.saving", "f.dirty, !status.saving"], ["try await write(f.path, f.outgoing, f.sha)", "try await write(f.path, f.outgoing, f.inquiry == nil ? f.sha : nil)"]],
    ["keep mine without a base", "newerAsksAgain", ["            saved = theirs\n            self.sha = sha\n            self.crlf = crlf\n        case .deleted", "            saved = theirs\n            self.sha = nil\n            self.crlf = crlf\n        case .deleted"]],
    ["a draft on an older state is simply unsaved", "conflictStays", ["!draft.base.sameText(as: disk) || notUtf8 {", "false || notUtf8 {"]],
    ["line endings lost", "crlf", ["crlf = Self.hasCRLF(content)\n        text", "crlf = false\n        text"]],
    ["a locked file is typed into", "locked", ["f.path == path, !f.locked, ", "f.path == path, "]],
    ["a draft is locked in", "lockedDraft", ["!draft.base.sameText(as: disk) || notUtf8 {", "!draft.base.sameText(as: disk) {"]],
    ["reload forgets the lock", "lockedTaken", ["        self.locked = locked\n", ""]],
    ["the letter counts as unchanged", "letter", ["var dirty: Bool { !text.sameText(as: saved) }", "var dirty: Bool { text != saved }"]],
    ["the other letter found is no question", "letterConflict", ["if disk.sameText(as: text) { saved", "if disk == text { saved"]],
    ["the letter is not taken from the editor", "letter", ["!f.text.sameText(as: text) else", "f.text != text else"]],
    ["the view is not told", "letter", ["&& a.text.sameText(as: b.text) && a.saved", "&& a.text == b.text && a.saved"], ["        status.unsaved = drafts.paths(scope)\n    }\n\n    /// Open a file.", "    }\n\n    /// Open a file."]],
    ["rename leaves the texts behind", "renamed", ["drafts.move(scope) { p in CodeDrafts.covers(from, p) ? to + p.dropFirst(from.count) : nil }", ""]],
    ["saving recreates what a layout deleted", "layoutGone", ["!status.saving, !status.deleted else", "!status.saving else"], ["try await write(f.path, f.outgoing, f.sha)", "try await write(f.path, f.outgoing, status.deleted ? nil : f.sha)"]],
  ]) {
    const got = codeRun(edits.reduce(replaced, EDITING));
    assert.notEqual(got[caught], CODE_EXPECTED[caught], `stayed green: ${name}`);
  }
});

// ── (2b) Mixed line endings ──
const ENDS_DRIVER = String.raw`
import Foundation
struct Case: Decodable { let disk: String; let typed: String }
let cases = try JSONDecoder().decode([Case].self, from: FileHandle.standardInput.readDataToEndOfFile())
print(String(data: try JSONEncoder().encode(cases.map { c in var f = EditedFile(path: "x", content: c.disk, sha: nil, draft: nil); f.text = c.typed; return f.outgoing }), encoding: .utf8)!)
`;
test("(2b) mixed line endings: app and web save the same file, untouched lines keep their ending", async () => {
  const cases = [
    { disk: "one\r\ntwo\nthree\r\n", typed: "one\ntwo\nTHREE\nfour\n", saved: "one\r\ntwo\nTHREE\r\nfour\r\n" }, // mostly CRLF
    { disk: "one\ntwo\r\nthree\n", typed: "zero\none\ntwo\nthree\n", saved: "zero\none\ntwo\r\nthree\n" }, // mostly LF
    { disk: "one\r\ntwo\n", typed: "one\ntwo!\n", saved: "one\r\ntwo!\r\n" }, // a tie
    { disk: "one\rtwo\r", typed: "one\ntwo\nthree\n", saved: "one\rtwo\rthree\r" }, // only CR
    { disk: "one\r\ntwo\r\n", typed: "one\ntwo!\n", saved: "one\r\ntwo!\r\n" }, // not mixed
  ];
  const app = JSON.parse(runSwift({ "CodeEditing.swift": EDITING, "FileText.swift": FILE_TEXT }, ENDS_DRIVER, JSON.stringify(cases.map(({ disk, typed }) => ({ disk, typed })))));
  const file = path.join(tmp, "file-status.mjs");
  fs.writeFileSync(file, transformSync(fs.readFileSync(path.join(webDir, "src", "lib", "file-status.ts"), "utf8"), { loader: "ts" }).code);
  const { fromReading, writeBody } = await import(pathToFileURL(file).href);
  const { keepLineEndings } = await import(pathToFileURL(path.resolve(webDir, "..", "server", "backend", "electron", "server", "runtime", "text-bytes.js")).href);
  cases.forEach(({ disk, typed, saved }, i) => {
    const page = writeBody("x", typed, fromReading({ content: disk }).lineEnding, null).content;
    for (const [who, sent] of [["app", app[i]], ["web", page]]) assert.equal(keepLineEndings(Buffer.from(disk), Buffer.from(sent)).toString(), saved, `${who}: ${JSON.stringify(disk)}`);
  });
});

// The artifact's draft (Chat/ChatFolderViews.swift `ArtifactDraft`), taken out of its file.
const ARTIFACT = read("Chat", "ChatFolderViews.swift").match(/@MainActor\nfinal class ArtifactDraft: ObservableObject \{[\s\S]*?\n\}\n/)[0];
const ARTIFACT_DRIVER = String.raw`
import Foundation
let decomposed = "gru\u{308}n", composed = "gr\u{fc}n"
@MainActor func run() async {
    let d = ArtifactDraft()
    d.takeOver(ChatArtifactContent(content: decomposed, sha256: "1"))
    d.text = composed
    let dirty = d.dirty
    // The agent writes the other letter: that is not the text standing here.
    d.takeOver(ChatArtifactContent(content: decomposed + " ", sha256: "2"))
    d.text = composed + " "
    d.takeOver(ChatArtifactContent(content: decomposed + " ", sha256: "3"))
    let stale = d.stale
    var sent = 0
    let e = ArtifactDraft()
    e.takeOver(ChatArtifactContent(content: decomposed, sha256: "1"))
    e.text = composed
    _ = await e.save { text, _ in sent = text.utf8.count; return "2" }
    print("\(dirty)|\(stale)|\(sent)|\(e.dirty)")
}
await run()
`;
const artifactRun = (source) => runSwift({ "FileText.swift": FILE_TEXT, "Draft.swift": `import Foundation\nimport Combine\nstruct ChatArtifactContent { let content: String; let sha256: String; var encoding = "utf8"; var truncated = false }\n${source}` }, ARTIFACT_DRIVER).trim();

test("(1) an artifact's text is compared by its bytes too", () => {
  assert.equal(artifactRun(ARTIFACT), "true|true|5|false");
  for (const edit of [
    ["!text.sameText(as: base) }", "text != base }"],
    ["if content.content.sameText(as: text) {", "if content.content == text {"],
    ["if pending.sameText(as: base) {", "if pending == base {"],
  ]) assert.notEqual(artifactRun(replaced(ARTIFACT, edit)), "true|true|5|false", `stayed green: ${edit[1]}`);
});

// ── (2) Saving a workflow ──
const MODELS = {
  "WorkflowModels.swift": read("Models", "WorkflowModels.swift"), "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"),
  "WorkflowRules.swift": read("Workflows", "WorkflowRules.swift"),
  // What the models name and these cases do not need.
  "Shims.swift": "import Foundation\nfunc L(_ s: String, _ p: [String: Any] = [:]) -> String { s }\nstruct Project: Codable, Hashable, Sendable {}\nstruct ContextCategory: Codable, Hashable, Sendable {}\n",
};
const FLOW_DRIVER = String.raw`
import Foundation
struct Case: Decodable { let before: WorkflowGraph; let theirs: WorkflowGraph }
struct Input: Decodable { let steps: [Case]; let after: [[Int]]; let bodies: [Body]; struct Body: Decodable { let code: String?; let body: [String: JSONValue]? } }
struct Output: Encodable { let steps: [[String]]; let after: [Int]; let bodies: [String?]; let handed: [String]; let base: Int? }
let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
var node = input.steps[0].before.nodes[0]
node.command = "/clear "
let handed = WorkflowSaving.handedOver(node, itemsText: " one \n\ntwo")
let theirs = input.bodies.map { WorkflowSaving.savedElsewhere(code: $0.code, body: $0.body) }
print(String(data: try JSONEncoder().encode(Output(
    steps: input.steps.map { WorkflowSaving.stepsChanged(before: $0.before, theirs: $0.theirs) },
    after: input.after.map { WorkflowSaving.after(sent: $0[0], now: $0[1], saved: $0[2]) },
    bodies: theirs.map { $0?.name },
    handed: handed.items + [handed.command],
    base: theirs[0]?.updatedAt)), encoding: .utf8)!)
`;
const step = (id, more) => ({ id, type: "instruction", title: `Step ${id}`, text: "do", x: 0, y: 0, ...more });
const graph = (...nodes) => ({ nodes, edges: [] });
const stored = { id: "w", name: "Theirs", graph: graph(step("a")), updatedAt: 1766500000123 };
const INPUT = {
  steps: [
    { before: graph(step("a"), step("b")), theirs: graph(step("a"), step("b")) },
    { before: graph(step("a"), step("b"), step("c")), theirs: graph(step("n", { title: "" }), step("b", { text: "other" }), step("a", { x: 90, y: 40 })) },
    { before: graph(), theirs: graph(step("a")) },
  ],
  after: [[1, 1, 3], [1, 2, 3]],
  bodies: [{ code: "CHANGED", body: { current: stored } }, { code: "LOCKED", body: { current: stored } }, { code: "CHANGED", body: {} }, { code: null, body: null }],
};
const flowRun = (source) => JSON.parse(runSwift({ ...MODELS, "WorkflowSaving.swift": source }, FLOW_DRIVER, JSON.stringify(INPUT)));
let web = null;
async function webRun() {
  if (!web) {
    const file = path.join(tmp, "workflow-save.mjs");
    fs.writeFileSync(file, transformSync(fs.readFileSync(path.join(webDir, "src", "lib", "workflow-save.ts"), "utf8"), { loader: "ts" }).code);
    web = await import(pathToFileURL(file).href);
  }
  return {
    steps: INPUT.steps.map((c) => web.stepsChanged(c.before, c.theirs)),
    after: INPUT.after.map(([sent, now, saved]) => web.afterSaving(sent, now, saved)),
    bodies: INPUT.bodies.map((b) => web.savedElsewhere({ code: b.code, ...b.body })?.name ?? null),
  };
}

test("(2) saving a workflow: the same rules as on the web", async () => {
  const { handed, base, ...same } = flowRun(SAVING);
  const expected = await webRun();
  assert.deepEqual(expected, { steps: [[], ["n", "Step b", "Step c"], ["Step a"]], after: [3, 2], bodies: ["Theirs", null, null, null] });
  assert.deepEqual({ ...same, bodies: INPUT.bodies.map((_, i) => same.bodies[i] ?? null) }, expected);
  assert.equal(base, stored.updatedAt, "the stored version names its state");
  assert.deepEqual(handed, ["one", "two", "/clear"]);
});

test("(2) counter-tests: each sabotage is caught", async () => {
  const expected = await webRun();
  for (const edit of [
    ["now == sent ? saved : now", "saved"],
    ["n.x = 0; n.y = 0; return n", "return n"],
    [" + before.nodes.filter { !there.contains($0.id) }", ""],
  ]) {
    const got = flowRun(replaced(SAVING, edit));
    assert.notDeepEqual({ steps: got.steps, after: got.after }, { steps: expected.steps, after: expected.after }, `stayed green: ${edit[0]}`);
  }
});

// ── (3) The views ──
const VIEWS = {
  code: read("Code", "CodePane.swift"), choice: read("Code", "CodeInstanceChoice.swift"), instances: read("Code", "ProjectInstances.swift"),
  flow: read("Workflows", "WorkflowCanvasEditor.swift"), shell: read("Shell", "AppShell.swift"), hooks: read("Settings", "HooksExtras.swift"),
  state: read("Models", "AppState.swift"), viewer: read("Kit", "FileViewer.swift"),
};
const CHECKS = {
  typedIntoItsFile: (v) => (v.code.match(/model\.type\(\$0, in: path\)/g) || []).length === 2 && !/content = \$0|\$model\.content/.test(v.code) && /set: \{ model\.type\(\$0, in: path\) \}\), readOnly: model\.locked\)\n\s+\.id\(path\)/.test(v.code),
  codeBase: (v) => /body: Body\(path: path, content: content, base: base\)/.test(v.code) && /where e\.code == "CHANGED" \{\n\s+throw CodeEditing\.Changed\(\)/.test(v.code),
  codeChoice: (v) => /if let inquiry = model\.inquiry/.test(v.code) && /model\.editing\.keepMine\(\)/.test(v.code) && /disabled: [^\n]*model\.inquiry != nil/.test(v.code),
  lockedSays: (v) => /if model\.locked \{\n\s+Label\(L\("This file is not UTF-8 — /.test(v.code) && /onEdit: model\.locked \? nil : \{ model\.type/.test(v.code) && /readOnly: model\.locked\)/.test(v.code) && /notUtf8: file\.notUtf8\)/.test(v.code),
  deleteAsks: (v) => (v.code.match(/model\.delete\(path:/g) || []).length === 1 && /presenting: deleting\n\s+\) \{ entry in\n\s+Button\(L\("Delete"\), role: \.destructive\) \{ Task \{ await model\.delete\(path: entry\.path\) \} \}/.test(v.code),
  switchKeeps: (v) => !/earmarked/.test(v.choice) && !/codeModel\?\.dirty/.test(v.instances),
  writtenInBackground: (v) => /guard scenePhase == \.active else \{ state\.codeDrafts\.write\(\); return \}/.test(v.shell),
  flowBase: (v) => /active: activate, base: startedFrom\.at\)/.test(v.flow) && /dirty = changedSince/.test(v.flow) && /WorkflowSaving\.after\(sent: sent\.graph, now: graph, saved: saved\.graph\)/.test(v.flow),
  flowChoice: (v) => /if let conflict \{ conflictBanner\(conflict\.theirs\) \}/.test(v.flow) && /Task \{ await save\(active: c\.active\) \}/.test(v.flow),
  sheetHandsOver: (v) => /\.onChange\(of: WorkflowSaving\.handedOver\(node, itemsText: itemsText\)\) \{ _, fresh in onChange\(fresh\) \}/.test(v.flow),
  // Signed in again as somebody else on the same connection: everything is built anew, under the new name.
  otherAccount: (v) => /guard self\.client !== client \|\| self\.account != account else \{ return \}\n\s+if self\.client != nil \{ detach\(\) \}\n\s+self\.client = client\n\s+self\.account = account\n/.test(v.state)
    && /func detach\(\) \{(?:(?!\n    \}\n)[\s\S])*codeModel = nil(?:(?!\n    \}\n)[\s\S])*scopeToken = ""/.test(v.state),
  viewerSeesLetters: (v) => /\.onChange\(of: FileText\(text\)\) \{ _, t in if trail\.isEmpty && t != model\.echo\.map\(FileText\.init\)/.test(v.viewer),
  rulesBase: (v) => /PermissionRulesBody\(rules: next, base: rules\)/.test(v.hooks) && /if await write\(rules \+ \[trimmed\]\) \{ draft = "" \}/.test(v.hooks),
};
const failing = (v) => Object.entries(CHECKS).filter(([, ok]) => !ok(v)).map(([name]) => name);

test("(3) the views use the rules", () => assert.deepEqual(failing(VIEWS), []));

test("(3) counter-tests: each sabotage is caught", () => {
  for (const [name, view, ...edit] of [
    ["typedIntoItsFile", "code", "onEdit: model.locked ? nil : { model.type($0, in: path) })", "onEdit: model.locked ? nil : { model.type($0, in: model.openPath ?? \"\") })"],
    ["codeBase", "code", "body: Body(path: path, content: content, base: base)", "body: Body(path: path, content: content, base: nil)"],
    ["codeChoice", "code", " || model.inquiry != nil", ""],
    ["lockedSays", "code", "sha: file.sha, notUtf8: file.notUtf8)", "sha: file.sha)"],
    ["deleteAsks", "code", "role: .destructive) { deleting = entry }", "role: .destructive) { Task { await model.delete(path: entry.path) } }"],
    ["switchKeeps", "instances", "{ choice.select(identifier) }\n", "{ if codeModel?.dirty == true { return nil }; choice.select(identifier) }\n"],
    ["writtenInBackground", "shell", "else { state.codeDrafts.write(); return }", "else { return }"],
    ["flowBase", "flow", "dirty = changedSince", "dirty = false"],
    ["flowChoice", "flow", "Task { await save(active: c.active) }", "Task { await save() }"],
    ["sheetHandsOver", "flow", "{ _, fresh in onChange(fresh) }\n", "{ _, _ in }\n"],
    ["otherAccount", "state", "self.client !== client || self.account != account else", "self.client !== client else"],
    ["otherAccount", "state", "        scopeToken = \"\"\n    }\n", "    }\n"],
    ["viewerSeesLetters", "viewer", ".onChange(of: FileText(text))", ".onChange(of: text)"],
    ["rulesBase", "hooks", "PermissionRulesBody(rules: next, base: rules)", "PermissionRulesBody(rules: next, base: next)"],
  ]) assert.deepEqual(failing({ ...VIEWS, [view]: replaced(VIEWS[view], edit) }), [name], `${name}: not caught`);
});
