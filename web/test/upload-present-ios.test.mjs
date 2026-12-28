// An upload into a project folder on iOS asks before it overwrites. COMPILED out of the app (lib/swift-run.mjs). macOS only (xcrun; latch.json
// `onlyMacOS`).
//   (1) Code/UploadPresent.swift finds the same files as the web (web/src/lib/explorer-names.ts `existingFiles`), read from the same lists: only
//       folders that exist, each once; a folder that cannot be read is no "nothing there"
//   (2) the uploads of Code/CodePane.swift against a small file server: nothing is sent before the answer; Overwrite, Skip and Cancel; new names ask
//       nothing; an unread folder sends nothing; photos go the same way
//   (3) the page asks: only its buttons answer
// Counter-tests: each sabotage (on a copy) is caught by its check.
//
// Run:  node --test web/test/upload-present-ios.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { caught, cut, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const RULE = read("Code", "UploadPresent.swift"), PANE = read("Code", "CodePane.swift");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-upload-present-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// ── (1) What is there ──
const DISK = { "": ["a.txt", "src/", "notes/"], src: ["app.ts", "deep/"], "src/deep": ["x.ts"], notes: ["a.txt"] };
const CASES = [
  ["", ["a.txt", "b.txt"]], ["src", ["app.ts", "a.txt"]], ["", ["src/app.ts", "src/new.ts", "src/deep/x.ts", "gone/x.ts"]],
  ["", ["src", "a.txt/b.txt"]], ["src/deep", ["x.ts"]], ["", ["b/a.txt", "c.txt"]], ["", []],
];
const rows = (dir) => DISK[dir].map((n) => (n.endsWith("/") ? { name: n.slice(0, -1), type: "dir" } : { name: n, type: "file" }));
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
async function webRun() {
  const file = path.join(tmp, "explorer-names.mjs");
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "explorer-names.ts");
  fs.writeFileSync(file, transformSync(fs.readFileSync(source, "utf8"), { loader: "ts" }).code);
  const { existingFiles } = await import(pathToFileURL(file).href);
  const out = [];
  for (const [dir, rels] of CASES) {
    const list = [];
    const there = [...await existingFiles(dir, rels, async (d) => { list.push(d); return rows(d); })];
    out.push({ there, read: list });
  }
  return out;
}
test("(1) the app and the web find the same files, from the same folders", async () => {
  const web = await webRun();
  assert.deepEqual(web.map((r) => r.there), [["a.txt"], ["app.ts"], ["src/app.ts", "src/deep/x.ts"], [], ["x.ts"], [], []]);
  assert.deepEqual(ruleRun(RULE), web);
});
test("(1) counter-tests: each sabotage is caught", async () => caught(RULE, await webRun(), ruleRun, [
  ["let there = try await entry(name, in: at), !there.isFolder {", "try await entry(name, in: at) != nil {"],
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
@MainActor final class Server {
    var files: [String: String] = [:]
    var closed = false
    var sent: [String] = []
    func get(_ path: String, query: [URLQueryItem]) async throws -> DirListing {
        guard !closed else { throw Refused(text: "no permission") }
        let dir = query.first { $0.name == "path" }!.value!, under = dir.isEmpty ? "" : dir + "/"
        var seen: [String: Bool] = [:]
        for f in files.keys where f.hasPrefix(under) { let rest = f.dropFirst(under.count).split(separator: "/"); seen[String(rest[0])] = rest.count > 1 }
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
try FileManager.default.createDirectory(at: from.appending(path: "pack"), withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: from) }
let urls = try ["a.txt", "b.txt", "pack/c.txt"].map { name in let u = from.appending(path: name); try Data("new".utf8).write(to: u); return u }
var out: [String: [String]] = [:]
@MainActor func scene(_ name: String, there: [String], answer: UploadPresent.Answer?, closed: Bool = false, _ act: @escaping @MainActor (Browser) async -> Void) async {
    let b = Browser()
    for f in there { b.client.files[f] = "old" }
    b.client.closed = closed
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
await scene("photos", there: ["p/1.jpg"], answer: .skip) { await $0.uploadPhotos([("1.jpg", Data("new".utf8)), ("2.jpg", Data("new".utf8))], into: "p") }
await scene("photosUnread", there: ["1.jpg"], answer: nil, closed: true) { await $0.uploadPhotos([("1.jpg", Data("new".utf8))], into: "") }
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
const UPLOADED = {
  new: ["asked ", "before 0", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  overwrite: ["asked a.txt", "before 0", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  skip: ["asked a.txt", "before 0", "d/a.txt=old", "d/b.txt=new", "", "false 1/1"],
  cancel: ["asked a.txt", "before 0", "d/a.txt=old", "", "false 0/0"],
  elsewhere: ["asked ", "before 0", "a.txt=old", "d/a.txt=new", "d/b.txt=new", "", "false 2/2"],
  folder: ["asked pack/c.txt", "before 0", "pack/c.txt=old", "", "false 0/0"],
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
]));

// ── (3) The page ──
const asks = (pane) => /\.alert\(L\("Overwrite files\?"\), isPresented: Binding\(get: \{ !model\.present\.isEmpty \}, set: \{ _ in \}\)\) \{/.test(pane)
  && ["overwrite", "skip", "cancel"].every((a) => pane.split(`model.answerPresent(.${a})`).length === 2);
test("(3) the page asks, and only its buttons answer", () => {
  assert.ok(asks(PANE));
  assert.ok(!asks(replaced(PANE, ["set: { _ in }))", "set: { _ in model.answerPresent(.overwrite) }))"])));
  assert.ok(!asks(replaced(PANE, ["{ model.answerPresent(.cancel) }", "{}"])));
});
