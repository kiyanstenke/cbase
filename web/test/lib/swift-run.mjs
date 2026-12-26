// Rules of the iOS app COMPILED out of its sources and run on the Mac: cut a piece out, put shims around it, drive it, compare what it says.
// macOS only (xcrun): every test file that uses it stands in latch.json `onlyMacOS`.
import { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** The app's sources. */
export const APP = path.resolve(here, "..", "..", "..", "mobile", "CbaseMobile");
export const read = (...p) => fs.readFileSync(path.join(APP, ...p), "utf8");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-swift-run-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
/** The time limit below ends with the test process: when that one is killed, the child has to go by itself, or a case that never ends spins on. */
const WITH_ITS_PARENT = `import Foundation
let parentGone = DispatchSource.makeProcessSource(identifier: getppid(), eventMask: .exit, queue: .global())
parentGone.setEventHandler { _exit(1) }
parentGone.resume()
if getppid() == 1 { _exit(1) }
`;
const rooms = new Map();
/**
 * The path of the program. Programs of the same files are built in one folder, one after the other: only the file that differs from the one before is compiled again, and what the
 * compiler finds to hang on it. So sabotages of one file belong next to each other.
 */
export function compileSwift(sources, driver) {
  const texts = { ...sources, "main.swift": WITH_ITS_PARENT + driver }, names = Object.keys(texts).sort(), key = names.join("\n");
  if (!rooms.has(key)) {
    const dir = path.join(tmp, `room-${rooms.size}`), base = (name) => path.basename(name, ".swift");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "outputs.json"), JSON.stringify({ "": { "swift-dependencies": "run.priors" }, ...Object.fromEntries(names.map((name) => [name, { object: `${base(name)}.o`, "swift-dependencies": `${base(name)}.swiftdeps` }])) }));
    rooms.set(key, { dir, written: {} });
  }
  const { dir, written } = rooms.get(key), changed = names.filter((name) => written[name] !== texts[name]);
  for (const name of changed) { fs.writeFileSync(path.join(dir, name), texts[name]); written[name] = texts[name]; }
  try { execFileSync("xcrun", ["swiftc", "-Onone", "-incremental", "-enable-batch-mode", "-module-name", "run", "-output-file-map", "outputs.json", ...names, "-o", "run"], { cwd: dir, stdio: "pipe" }); }
  catch (e) { throw new Error(`does not compile: ${String(e.stderr).split("\n").filter((l) => l.includes("error:")).slice(0, 5).join("\n")}`); }
  // A sabotage that is not in the program would be judged by the one before it.
  const time = (name) => fs.statSync(path.join(dir, name), { bigint: true }).mtimeNs;
  for (const name of changed) assert.ok(time(name.replace(/swift$/, "o")) > time(name), `${name} was not compiled again`);
  const program = path.join(tmp, String(++n), "run");
  fs.mkdirSync(path.dirname(program));
  fs.copyFileSync(path.join(dir, "run"), program, fs.constants.COPYFILE_FICLONE);
  return program;
}
export function runSwift(sources, driver) {
  return JSON.parse(execFileSync(compileSwift(sources, driver), [], { timeout: 60_000, encoding: "utf8" }));
}
export function cut(text, from, to) {
  const a = text.indexOf(from), b = text.indexOf(to, a + 1);
  assert.ok(a >= 0 && b > a, `not found: ${from} … ${to}`);
  return text.slice(a, b);
}
export function replaced(text, [old, fresh]) {
  assert.equal(text.split(old).length, 2, `anchor not exactly once: ${old}`);
  return text.replace(old, () => fresh);
}
/** Every sabotage has to change what the run says. */
export function caught(source, expected, run, edits) {
  for (const edit of edits) {
    let got;
    try { got = run(replaced(source, edit)); } catch (e) { if (/anchor not|does not compile/.test(e.message)) throw e; got = "did not finish"; }
    assert.notDeepEqual(got, expected, `stayed green: ${edit[1] || `without ${edit[0]}`}`);
  }
}
export const SHIMS = `import Foundation
func L(_ s: String, _ p: [String: Any] = [:]) -> String { s }
struct Refused: LocalizedError { let text: String; var errorDescription: String? { text } }
/// Everything that is ready to run on the main actor has run.
@MainActor func settle() async { for _ in 0..<200 { await Task.yield() } }
/// Calls that wait until the case answers them, in the order they came.
@MainActor final class Calls<Answer> {
    private var waiting: [CheckedContinuation<Answer, Error>] = []
    private(set) var count = 0
    func next() async throws -> Answer { count += 1; return try await withCheckedThrowingContinuation { waiting.append($0) } }
    func answer(_ r: Result<Answer, Error>, at index: Int = 0) async { waiting.remove(at: index).resume(with: r); await settle() }
}
`;

/** The app's `Told`, without the views that show it. */
export const toldSource = () => `import Foundation\nimport Combine\n${cut(read("Kit", "Told.swift"), "@MainActor\nfinal class Told", "\nextension View {").replace(/\n\/\/\/[^\n]*(\n\/\/\/[^\n]*)*$/, "")}`;
