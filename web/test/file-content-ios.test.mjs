// The iOS app decides over a file's content by the server's rule. The functions are taken out of the Swift sources, compiled with
// `xcrun swiftc` and run on the same samples as server/backend/electron/server/runtime/file-kinds.js:
//   (1) `readableText` (Chat/ChatOutputs.swift) — which bytes are a text, and which text, as `textBytes`;
//   (2) `isText` (Models/Models.swift) — an artifact is loaded as text for the types of the server's text kinds, never for a document's;
//   (3) the wiring of the output sheet: a `.key` the server refuses to convert is read as text, bytes say that they are.
// macOS only (xcrun; latch.json `onlyMacOS`).
// Counter-tests: ChatOutputs.swift `readableText` without `data.contains(0)` or without the byte order marks => (1) red; Models.swift `isText`
// with `mime.contains("xml")` => (2) red.
//
// Run:  node --test web/test/file-content-ios.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const swift = (...p) => fs.readFileSync(path.join(repo, "mobile", "CbaseMobile", ...p), "utf8");
const server = await import(pathToFileURL(path.join(repo, "server", "backend", "electron", "server", "runtime", "file-kinds.js")).href);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-file-content-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OUTPUTS = swift("Chat", "ChatOutputs.swift");
const readable = /private (func readableText\(_ data: Data\) -> String\? \{\n[\s\S]*?\n\})/.exec(OUTPUTS)?.[1];
const isText = /( {4}var isText: Bool \{\n[\s\S]*?\n {4}\})/.exec(swift("Models", "Models.swift"))?.[1];
const utf16 = Buffer.from("\ufeffwords \u00e4\n", "utf16le");
const SAMPLES = [Buffer.from("words \u00e4\n"), Buffer.alloc(0), Buffer.from("a\0b"), Buffer.from("PK\x03\x04\0\0"), utf16, Buffer.from(utf16).swap16(),
  Buffer.from([0xff, 0xfe, 0, 0, 0x41, 0, 0, 0]), Buffer.from([0x4d, 0xfc, 0x6c]), Buffer.from("{}\0")];
const TYPES = server.FILE_EXTENSIONS.map((e) => server.fileType(`a.${e}`));

let answer;
function run() {
  assert.ok(readable, "readableText (declaration)");
  assert.ok(isText, "isText (declaration)");
  if (answer) return answer;
  const file = path.join(tmp, "main.swift"), bin = path.join(tmp, "check");
  fs.writeFileSync(file, `import Foundation\n${readable}\nstruct A { let mime: String\n${isText}\n}
let input = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [String: [String]]
let texts: [Any] = input["samples"]!.map { readableText(Data(base64Encoded: $0)!) ?? NSNull() as Any }
let kinds: [Bool] = input["types"]!.map { A(mime: $0).isText }
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ["texts": texts, "kinds": kinds]))
`);
  execFileSync("xcrun", ["swiftc", file, "-o", bin], { stdio: "pipe" });
  answer = JSON.parse(execFileSync(bin, { input: JSON.stringify({ samples: SAMPLES.map((b) => b.toString("base64")), types: TYPES }) }).toString());
  return answer;
}

test("(1) the app reads the same bytes as text as the server", () => {
  const { texts } = run();
  SAMPLES.forEach((bytes, i) => assert.equal(texts[i], server.textBytes("a.log", bytes)?.toString("utf8") ?? null, JSON.stringify(bytes.toString("latin1"))));
});
test("(2) the app loads an artifact as text for the server's text types, and no document", () => {
  const { kinds } = run();
  const text = new Set(["markdown", "table", "tree", "html", "code"]);
  server.FILE_EXTENSIONS.forEach((e, i) => assert.equal(kinds[i], text.has(server.fileKind(`a.${e}`)) || e === "svg", `.${e} ${TYPES[i]}`));
});
test("(3) a .key without a document in it is read as text, and bytes say that they are", () => {
  assert.match(OUTPUTS, /catch let refused as APIError where refused\.status == 415 && entry\.name\.lowercased\(\)\.hasSuffix\("\.key"\)/);
  assert.match(OUTPUTS, /else if let read = readableText\(data\) \{ text = read \}\n\s*else \{ error = L\("This file holds binary data/);
});
