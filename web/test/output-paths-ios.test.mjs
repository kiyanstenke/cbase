// Paths into a chat's output location in the chat text: web/src/lib/outputs.ts (`pathContext`, `outputPathParts`, `targetOf`) and
// mobile/CbaseMobile/Chat/OutputPaths.swift (iOS) run on the SAME cases — tsc and `xcrun swiftc` — and must find the same paths with
// the same targets. Plus the iOS side alone: the link of a path leads back to it, a written link keeps its target, inline code and
// running text are linked alike; and the wiring (stage, tap, sheet). macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/output-paths-ios.test.mjs
// Counter-test (each ONE place):
//   OutputPaths.swift `rootEnd` empty (prefix of a longer name becomes a link)                          => binding red
//   OutputPaths.swift the lookbehind before the folders struck                                          => binding red
//   OutputPaths.swift the loop that takes the punctuation off struck                                    => binding red
//   OutputPaths.swift `linked` without `run.link == nil`                                                => links red
//   ChatTextMarker.swift `handleTap` back to `UIApplication.shared.open(url)`                           => wiring red
//   ChatTimelineStage.swift `|| paths != pathsBefore` struck from the guard (the list arrives after the text) => wiring red
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.resolve(webDir, "..", "mobile", "CbaseMobile");
const swift = (...p) => fs.readFileSync(path.join(app, ...p), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-output-paths-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const W = "/home/agent/cbase/data/projects/e0ebc946/outputs/7e158315";
const OLD = "/home/agent/cbase/data/outputs/7e158315";
const FILES = ["review-31.md", "screens/qa31-a.png", "screens/qa43-b.png", "qa-20-21/x/y.txt", "a+b (1).md", "agents/a1.output"];
const TEXTS = [
  `Report: ${W}/review-31.md.`, `${W}/review-31.md`, W, `${W}/`, `${W}.`, `${W}, then`, `${W}/screens`, `${W}/screens/`, `${W}/screens/qa31-*`,
  `${W}/screens/qa31-?.png!`, `${OLD}/old.md and ${W}/qa-20-21/x/y.txt`, `${W}x/review.md`, `${W}-2/review.md`, "/etc/passwd", "see src/app.ts",
  "/tmp/screens/a.png", "are under screens/qa31-* and screens/qa43-*", "screens/ and qa-20-21/x/y.txt: both", "my-screens/a.png ~screens/a.png",
  `(${W}/review-31.md)`, `"${W}/review-31.md"`, `Größe 🎉 ${W}/übersicht-ä.md…`, `${W}//review-31.md`, `line\n${W}/a.md\n${W}/b.md`, "", "nothing",
];
const CASES = [];
for (const roots of [[W, OLD], [OLD, W], []]) for (const files of [FILES, []]) for (const text of TEXTS) {
  // Once as the whole message, once in one that names a root elsewhere (relative paths count only there).
  CASES.push({ roots, files, text, message: text }, { roots, files, text, message: `${text}\n${W}` });
}

execFileSync(process.execPath, [path.join(webDir, "node_modules", "typescript", "bin", "tsc"), path.join(webDir, "src", "lib", "outputs.ts"),
  "--outDir", tmp, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--skipLibCheck"], { stdio: "pipe" });
fs.renameSync(path.join(tmp, "outputs.js"), path.join(tmp, "outputs.mjs"));
const A = await import(pathToFileURL(path.join(tmp, "outputs.mjs")).href);

const DRIVER = `
import Foundation
struct Case: Decodable { let roots: [String]; let files: [String]; let text: String; let message: String }
func shown(_ t: OutputPaths.Target) -> [String: Any] {
    switch t {
    case .file(let p): return ["kind": "file", "path": p]
    case .folder(let p, let pattern): return ["kind": "folder", "path": p, "pattern": pattern ?? NSNull()]
    }
}
@main struct Driver {
    static func links(_ markdown: String, _ paths: OutputPaths) -> [[String]] {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        let source = try! AttributedString(markdown: markdown, options: options)
        return paths.linked(source).runs.map { r in
            let text = String(paths.linked(source).characters[r.range])
            return [text, r.link.map { OutputPaths.path(of: $0) ?? "foreign \\($0.absoluteString)" } ?? "-", (r.inlinePresentationIntent ?? []).contains(.code) ? "code" : ""]
        }
    }
    static func main() throws {
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
        let results: [Any] = cases.map { c in
            let k = OutputPaths(roots: c.roots, files: c.files)
            guard k.named(in: c.message), let parts = k.parts(c.text) else { return NSNull() }
            return parts.map { p -> [String: Any] in
                p.path.map { ["text": p.text, "target": shown(OutputPaths.target($0, files: Set(c.files)))] } ?? ["text": p.text]
            }
        }
        let k = OutputPaths(roots: ["${W}"], files: ["screens/a.png"])
        let out: [String: Any] = [
            "results": results,
            "round": ["", "a b/ü&=?#%+.md", "screens/qa31-*"].map { OutputPaths.path(of: OutputPaths.url($0)!) ?? "nil" },
            "foreign": OutputPaths.path(of: URL(string: "https://example.org/?path=x")!) ?? "nil",
            "links": links("See \`${W}/review_a_b.md\`, **${W}/bold.md** and [written](https://example.org${W}/x.md).", k),
            "written": links("[${W}/x.md](https://example.org/)", k),
        ]
        print(String(decoding: try JSONSerialization.data(withJSONObject: out), as: UTF8.self))
    }
}
`;
let ios = null;
function runIos() {
  if (ios) return ios;
  const file = path.join(tmp, "cases.json");
  fs.writeFileSync(file, JSON.stringify(CASES));
  const driver = path.join(tmp, "Driver.swift");
  fs.writeFileSync(driver, DRIVER);
  const bin = path.join(tmp, "driver");
  execFileSync("xcrun", ["swiftc", "-parse-as-library", path.join(app, "Chat", "OutputPaths.swift"), driver, "-o", bin], { stdio: "pipe" });
  ios = JSON.parse(execFileSync(bin, [file], { encoding: "utf8", maxBuffer: 1 << 26 }));
  return ios;
}

test("binding: web and iOS find the same paths with the same targets", () => {
  const web = CASES.map((c) => {
    const k = A.pathContext({ roots: c.roots, entries: c.files.map((p) => ({ path: p })) }, c.message);
    // Without a root in the message the web finds nothing either — iOS decides that per message (`named`).
    return A.outputPathParts(c.text, k);
  });
  assert.ok(web.filter(Boolean).length > 40 && web.filter((x) => !x).length > 40, "the cases hit both sides");
  const kinds = new Set(web.flat().filter((p) => p?.target).map((p) => `${p.target.kind}${p.target.pattern ? "*" : ""}`));
  assert.deepEqual([...kinds].sort(), ["file", "folder", "folder*"]);
  const got = runIos().results;
  CASES.forEach((c, i) => assert.deepEqual(got[i], web[i], JSON.stringify(c)));
});

test("links: a path's link leads back to it, inline code and running text alike; a written link and a foreign URL stay", () => {
  const r = runIos();
  assert.deepEqual(r.round, ["", "a b/ü&=?#%+.md", "screens/qa31-*"]);
  assert.equal(r.foreign, "nil");
  assert.deepEqual(r.links.filter((l) => l[1] !== "-"), [
    [`${W}/review_a_b.md`, "review_a_b.md", "code"], [`${W}/bold.md`, "bold.md", ""], ["written", `foreign https://example.org${W}/x.md`, ""],
  ]);
  assert.deepEqual(r.written, [[`${W}/x.md`, "foreign https://example.org/", ""]]);
});

test("wiring: the stage hands the paths to the answers and answers the tap; the sheet opens at the file", () => {
  const stage = swift("Chat", "ChatTimelineStage.swift");
  assert.match(stage, /\.environment\(\\\.chatOutputPaths, Self\.outputPaths\(outputPaths, for: row\)\)/);
  assert.match(stage, /guard let path = OutputPaths\.path\(of: url\) else \{ return \.systemAction \}\s*parent\?\.model\.outputJump = OutputJump\(path: path\)/);
  assert.match(stage, /!stateSwitch\.isEmpty \|\| paths != pathsBefore else \{ return \}/, "the list may arrive after the text");
  const marker = swift("Chat", "ChatTextMarker.swift");
  assert.match(marker, /if let url \{ onLink\?\(url\) \}/);
  assert.match(marker, /onLink: \{ openURL\(\$0\) \}/);
  assert.match(marker, /\\\(outputPaths\?\.key \?\? ""\)\|\\\(source\)"/, "the paths are part of the drawn text's key");
  assert.match(swift("Kit", "Markdown.swift"), /Text\(markdown: text, paths: outputPaths\)/, "tables too");
  const view = swift("Chat", "ChatView.swift");
  assert.match(view, /\.sheet\(item: \$model\.outputJump\) \{ jump in\s*ArtifactBrowserSheet\(model: model, jump: jump\)/);
  assert.match(view, /\.task\(id: model\.chat\.id\) \{ await model\.loadOutputPaths\(\) \}/);
  assert.match(swift("Chat", "ChatArtifactSheets.swift"), /\.navigationDestination\(item: \$jump\) \{ OutputJumpView\(model: model, path: \$0\.path\) \}/);
});
