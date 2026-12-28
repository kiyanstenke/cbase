// An upload into a project folder on iOS asks before it overwrites. COMPILED out of the app (lib/swift-run.mjs). macOS only (xcrun; latch.json
// `onlyMacOS`).
//   (1) Code/UploadPresent.swift with a server that is older than `POST /files/present`: from the lists of the folders that exist, each read once; what they
//       hide (`.git`) counts as present where its folder exists; a folder that cannot be read is no "nothing there"
//   (2) the uploads of Code/CodePane.swift against a small file server: nothing is sent before the answer; Overwrite, Skip and Cancel; new names ask
//       nothing; the server's own answer counts, hidden files with it, and only a server without the route is read from its lists; unread sends nothing;
//       photos go the same way; one upload at a time; whoever leaves the place ends the question and the check
//   (3) the page asks: only its buttons answer; every entry is locked while an upload is under way
//   (4) a file below a chosen folder keeps its place in it, however iOS names the two
// Counter-tests: each sabotage (on a copy) is caught by its check.
//
// Run:  node --test web/test/upload-present-ios.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const RULE = read("Code", "UploadPresent.swift"), PANE = read("Code", "CodePane.swift");

// ── (1) What is there ──
const DISK = { "": ["a.txt", "src/", "notes/"], src: ["app.ts", "deep/"], "src/deep": ["x.ts"], notes: ["a.txt"] };
const CASES = [
  ["", ["a.txt", "b.txt"]], ["src", ["app.ts", "a.txt"]], ["", ["src/app.ts", "src/new.ts", "src/deep/x.ts", "gone/x.ts"]],
  ["", ["src", "a.txt/b.txt"]], ["src/deep", ["x.ts"]], ["", ["b/a.txt", "c.txt"]], ["", []],
  ["", ["src/.git/HEAD", "gone/.git/HEAD", ".git/config", "src/.gitignore"]],
];
const THERE = [
  { there: ["a.txt"], read: [""] }, { there: ["app.ts"], read: ["src"] }, { there: ["src/app.ts", "src/deep/x.ts"], read: ["", "src", "src/deep"] }, { there: [], read: [""] },
  { there: ["x.ts"], read: ["src/deep"] }, { there: [], read: [""] }, { there: [], read: [] }, { there: ["src/.git/HEAD", ".git/config"], read: ["", "src"] },
];
const lit = (x) => JSON.stringify(JSON.stringify(x));
const ruleRun = (rule) => runSwift({ "UploadPresent.swift": rule }, `import Foundation
struct Refused: Error {}
let disk = try JSONDecoder().decode([String: [String]].self, from: Data(${lit(DISK)}.utf8))
let cases = try JSONSerialization.jsonObject(with: Data(${lit(CASES)}.utf8)) as! [[Any]]
@MainActor func run() async throws {
    var out: [[String: [String]]] = []
    for c in cases {
        var read: [String] = []
        let there = try await UploadPresent.files(in: c[0] as! String, c[1] as! [String]) { dir in
            read.append(dir)
            guard let names = disk[dir] else { throw Refused() }
            return names.map { .init(name: $0.hasSuffix("/") ? String($0.dropLast()) : $0, isFolder: $0.hasSuffix("/")) }
        }
        out.append(["there": there, "read": read])
    }
    print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
}
try await run()
`);
test("(1) what an older server's lists say, and what they hide", () => assert.deepEqual(ruleRun(RULE), THERE));
test("(1) counter-tests: each sabotage is caught", () => caught(RULE, THERE, ruleRun, [
  ["let there = try await entry(name, in: at), !there.isFolder {", "try await entry(name, in: at) != nil {"],
  ["if part == \".git\" { hidden = true; break }", ""],
  ["if read[folder] == nil { read[folder]", "do { read[folder]"],
  ["?.isFolder == true else", " != nil else"],
  ["folder.isEmpty ? part : \"\\(folder)/\\(part)\"", "part"],
]));

// ── (2) The uploads ──
const UPLOADS = cut(PANE, "    /// Upload files and folders", "    func rename(from: String");
const QUESTION = cut(PANE, "    /// Files of an upload that are there already", "    /// Image preview of the open file");
const uploadRun = (uploads) => runSwift({ "UploadPresent.swift": RULE, "Shims.swift": SHIMS, "Browser.swift": `import Foundation
struct FileEntry { let name: String; let isDirectory: Bool }
struct DirListing { let entries: [FileEntry] }
struct APIError: LocalizedError { let status: Int; var code: String? = nil; var errorDescription: String? { "status \\(status)" } }
@MainActor final class Server {
    var files: [String: String] = [:]
    var closed = false, older = false, gone = false, held = false
    var waiting: CheckedContinuation<Void, Never>?
    func post<T: Decodable>(_ path: String, query: [URLQueryItem], body: some Encodable) async throws -> T {
        let b = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as! [String: Any], dir = b["dir"] as! String
        if held { await withCheckedContinuation { waiting = $0 } }
        if older { throw APIError(status: 404) }
        if gone { throw APIError(status: 404, code: "UNKNOWN_INSTANCE") }
        guard !closed else { throw Refused(text: "no permission") }
        let there = (b["paths"] as! [String]).filter { files[(dir.isEmpty ? "" : dir + "/") + $0] != nil }
        return try JSONDecoder().decode(T.self, from: JSONEncoder().encode(["present": there]))
    }
    var sent: [String] = []
    func get(_ path: String, query: [URLQueryItem]) async throws -> DirListing {
        guard !closed else { throw Refused(text: "no permission") }
        let dir = query.first { $0.name == "path" }!.value!, under = dir.isEmpty ? "" : dir + "/"
        var seen: [String: Bool] = [:]
        for f in files.keys where f.hasPrefix(under) { let rest = f.dropFirst(under.count).split(separator: "/"); seen[String(rest[0])] = rest.count > 1 }
        seen[".git"] = nil
        return DirListing(entries: seen.map { .init(name: $0.key, isDirectory: $0.value) })
    }
    func send(_ path: String, query: [URLQueryItem], body: some Encodable) async throws {
        let b = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as! [String: Any], dir = b["dir"] as! String
        for f in b["files"] as! [[String: Any]] {
            let at = (dir.isEmpty ? "" : dir + "/") + (f["path"] as! String), text = String(decoding: Data(base64Encoded: f["dataB64"] as! String)!, as: UTF8.self)
            sent.append(at)
            files[at] = f["append"] as? Bool == true ? files[at]! + text : text
        }
    }
}
@MainActor final class Browser {
    let client = Server(), apiBase = "/p", instanceQuery: [URLQueryItem] = []
    var uploading = false, uploadDone = 0, uploadTotal = 0, error = "", expanded: Set<String> = []
${QUESTION.replace("@Published ", "")}
    func error(_ e: Error) { error = e.localizedDescription }
    func load(path: String) async {}
${uploads}
}
` }, `import Foundation
let from = URL(fileURLWithPath: String(cString: realpath(NSTemporaryDirectory(), nil))).appending(path: "upload-" + UUID().uuidString)
try FileManager.default.createDirectory(at: from.appending(path: "pack/.git"), withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: from) }
let urls = try ["a.txt", "b.txt", "pack/c.txt", "pack/.git/HEAD"].map { name in let u = from.appending(path: name); try Data("new".utf8).write(to: u); return u }
var out: [String: [String]] = [:]
@MainActor func scene(_ name: String, there: [String], answer: UploadPresent.Answer?, closed: Bool = false, older: Bool = false, gone: Bool = false, _ act: @escaping @MainActor (Browser) async -> Void) async {
    let b = Browser()
    for f in there { b.client.files[f] = "old" }
    (b.client.closed, b.client.older, b.client.gone) = (closed, older, gone)
    var over = false
    let work = Task { await act(b); over = true }
    while !over, b.present.isEmpty { await Task.yield() }
    let asked = b.present.sorted(), before = b.client.sent.count
    if !over { b.answerPresent(answer ?? .cancel) }
    await work.value
    out[name] = ["asked " + asked.joined(separator: ","), "before \\(before)"] + b.client.files.sorted { $0.key < $1.key }.map { $0.key + "=" + $0.value } + [b.error, "\\(b.uploading) \\(b.uploadDone)/\\(b.uploadTotal)"]
}
let two = Array(urls.prefix(2)), pack = [from.appending(path: "pack")]
await scene("new", there: [], answer: nil) { await $0.upload(two, into: "d") }
await scene("overwrite", there: ["d/a.txt"], answer: .overwrite) { await $0.upload(two, into: "d") }
await scene("skip", there: ["d/a.txt"], answer: .skip) { await $0.upload(two, into: "d") }
await scene("cancel", there: ["d/a.txt"], answer: .cancel) { await $0.upload(two, into: "d") }
await scene("elsewhere", there: ["a.txt"], answer: nil) { await $0.upload(two, into: "d") }
await scene("folder", there: ["pack/c.txt"], answer: .skip) { await $0.upload(pack) }
await scene("unread", there: ["a.txt"], answer: nil, closed: true) { await $0.upload(two) }
await scene("hidden", there: ["pack/c.txt", "pack/.git/HEAD"], answer: .skip) { await $0.upload(pack) }
await scene("older", there: ["pack/c.txt", "pack/.git/HEAD"], answer: .skip, older: true) { await $0.upload(pack) }
await scene("gone", there: ["a.txt"], answer: nil, gone: true) { await $0.upload(two) }
await scene("photos", there: ["p/1.jpg"], answer: .skip) { await $0.uploadPhotos([("1.jpg", Data("new".utf8)), ("2.jpg", Data("new".utf8))], into: "p") }
await scene("photosUnread", there: ["1.jpg"], answer: nil, closed: true) { await $0.uploadPhotos([("1.jpg", Data("new".utf8))], into: "") }
/// Until it is so, or for good: what is held back never comes then.
@MainActor func until(_ done: () -> Bool) async { for _ in 0..<100_000 where !done() { await Task.yield() } }
@MainActor func second() async {
    let b = Browser()
    b.client.files["a.txt"] = "old"
    let one = Task { await b.upload([urls[0]]) }
    await until { !b.present.isEmpty }
    var over = false
    let two = Task { await b.upload([urls[1]]); await b.uploadPhotos([("1.jpg", Data("new".utf8))], into: ""); over = true }
    await until { over }
    let asked = b.present.joined()
    b.answerPresent(.overwrite)
    await one.value
    if over { await two.value }
    out["second"] = [asked, "\\(over)", b.client.sent.joined(separator: ",")]
}
@MainActor func leaving(_ name: String, there: [String], held: Bool) async {
    let b = Browser()
    for f in there { b.client.files[f] = "old" }
    b.client.held = held
    var over = false
    let work = Task { await b.upload([urls[0]]); over = true }
    await until { held ? b.client.waiting != nil : !b.present.isEmpty }
    b.leave()
    b.client.waiting?.resume()
    await until { over }
    out[name] = ["\\(over)", b.present.joined(), b.client.sent.joined(), "\\(b.uploading)"]
    if over { await work.value }
}
await second()
await leaving("leftAtTheQuestion", there: ["a.txt"], held: false)
await leaving("leftAtTheCheck", there: ["a.txt"], held: true)
await leaving("leftWithNothingThere", there: [], held: true)
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
const UPLOADED = {
  new: ["asked ", "before 0", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  overwrite: ["asked a.txt", "before 0", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  skip: ["asked a.txt", "before 0", "d/a.txt=old", "d/b.txt=new", "", "false 1/1"],
  cancel: ["asked a.txt", "before 0", "d/a.txt=old", "", "false 0/0"],
  elsewhere: ["asked ", "before 0", "a.txt=old", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  folder: ["asked pack/c.txt", "before 0", "pack/.git/HEAD=new", "pack/c.txt=old", "", "false 1/1"],
  hidden: ["asked pack/.git/HEAD,pack/c.txt", "before 0", "pack/.git/HEAD=old", "pack/c.txt=old", "", "false 0/0"],
  older: ["asked pack/.git/HEAD,pack/c.txt", "before 0", "pack/.git/HEAD=old", "pack/c.txt=old", "", "false 0/0"],
  gone: ["asked ", "before 0", "a.txt=old", "status 404", "false 0/0"],
  second: ["a.txt", "true", "a.txt"],
  leftAtTheQuestion: ["true", "", "", "false"], leftAtTheCheck: ["true", "", "", "false"], leftWithNothingThere: ["true", "", "", "false"],
  unread: ["asked ", "before 0", "a.txt=old", "no permission", "false 0/0"],
  photos: ["asked 1.jpg", "before 0", "p/1.jpg=old", "p/2.jpg=new", "", "false 1/1"],
  photosUnread: ["asked ", "before 0", "1.jpg=old", "no permission", "false 0/0"],
};
// "before" counts what was sent when the question stood; without a question it is the whole upload.
const settled = (got) => Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v[0] === "asked " ? [v[0], "before 0", ...v.slice(2)] : v]));
test("(2) nothing is sent before the answer, and the answer holds", () => assert.deepEqual(settled(uploadRun(UPLOADS)), UPLOADED));
test("(2) counter-tests: each sabotage is caught", () => caught(UPLOADS, UPLOADED, (s) => settled(uploadRun(s)), [
  ["        jobs.removeAll { !allowed.contains($0.relative) }\n", "        _ = allowed\n"],
  ["guard let allowed = await allowed(jobs.map(\\.relative), into: dir) else { return }", "let allowed = await allowed(jobs.map(\\.relative), into: dir) ?? Set(jobs.map(\\.relative))"],
  ["guard let allowed = await allowed(photos.map(\\.name), into: dir) else { return }", "let allowed = Set(photos.map(\\.name))"],
  ["URLQueryItem(name: \"path\", value: folder)", "URLQueryItem(name: \"path\", value: \"\")"],
  ["where e.status == 404 && e.code == nil { return nil }", "where e.status == 404 { return nil }"],
  ["return there.present", "_ = there; return nil"],
  ["        guard !uploading else { return }\n", ""],
  ["guard !photos.isEmpty, !uploading else", "guard !photos.isEmpty else"],
  ["        left = true\n        answerPresent(.cancel)\n", "        left = true\n"],
  ["guard !self.left else { return .cancel }\n", "\n"],
  ["return left ? nil : allowed", "return allowed"],
]));

// ── (3) The page ──
const asks = (pane) => /\.alert\(L\("Overwrite files\?"\), isPresented: Binding\(get: \{ !model\.present\.isEmpty \}, set: \{ _ in \}\)\) \{/.test(pane)
  && pane.split(".disabled(model.uploadLocked)").length === 4 && /model\.fetchingPhotos = true\n\s+Task \{/.test(pane) && /model\.fetchingPhotos = false\n\s+await model\.uploadPhotos/.test(pane)
  && ["overwrite", "skip", "cancel"].every((a) => pane.split(`model.answerPresent(.${a})`).length === 2);
test("(3) the page asks, and only its buttons answer", () => {
  assert.ok(asks(PANE));
  assert.ok(!asks(replaced(PANE, ["set: { _ in }))", "set: { _ in model.answerPresent(.overwrite) }))"])));
  assert.ok(!asks(replaced(PANE, ["{ model.answerPresent(.cancel) }", "{}"])));
  assert.ok(!asks(replaced(PANE, ["            model.fetchingPhotos = true\n", ""])));
  const left = /var codeModel: CodeBrowserModel\? \{ didSet \{ if oldValue !== codeModel \{ oldValue\?\.leave\(\) \} \} \}/;
  assert.match(read("Models", "AppState.swift"), left, "whatever replaces the model or takes it away ends its question");
});

// ── (4) Where a file lies in its folder ──
const placeRun = (rule) => runSwift({ "UploadPresent.swift": rule }, `import Foundation
let short = URL(fileURLWithPath: NSTemporaryDirectory()).appending(path: "place-" + UUID().uuidString + "/Folder"), long = URL(fileURLWithPath: "/private" + short.path)
try FileManager.default.createDirectory(at: short.appending(path: "Folder"), withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: short.deletingLastPathComponent()) }
for f in ["a.txt", "Folder/b.txt"] { try Data().write(to: short.appending(path: f)) }
var out: [String] = []
for (folder, files) in [(short, short), (short, long), (long, short), (long, long)] {
    for f in ["a.txt", "Folder/b.txt"] { out.append(UploadPresent.relative(files.appending(path: f), below: folder) ?? "nil") }
}
out.append(UploadPresent.relative(short.deletingLastPathComponent().appending(path: "Folder2/c.txt"), below: short) ?? "nil")
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
const PLACES = [...Array(4).fill(["a.txt", "Folder/b.txt"]).flat(), "nil"];
test("(4) a file keeps its place in the folder, however the two are named", () => assert.deepEqual(placeRun(RULE), PLACES));
test("(4) counter-tests: each sabotage is caught", () => caught(RULE, PLACES, placeRun, [
  ["let top = folder.resolvingSymlinksInPath().pathComponents", "let top = folder.pathComponents"],
  ["child.resolvingSymlinksInPath().pathComponents", "child.pathComponents"],
  ["Array(all.prefix(top.count)) == top else", "!top.isEmpty else"],
]));
