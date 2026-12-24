// iOS: small rules COMPILED out of the app's sources and driven with cases (lib/swift-run.mjs).
//   (2) Kit/Told.swift: a change that went through takes back only a reason said before it was sent
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-models.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { caught, cut, read, replaced, runSwift, SHIMS, toldSource } from "./lib/swift-run.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRINT = "print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)";
const main = (body, before = "") => `import Foundation\nvar out: [String: String] = [:]\n${before}\n@MainActor func run() async throws {\n${body}\n}\ntry await run()\n${PRINT}\n`;

// ── (2) Told ──
const TOLD = toldSource();
const TOLD_EXPECTED = { refused: "A is refused", latePass: "A is refused", nextPass: "", earlierPass: "B is refused", cancelled: "" };
const toldRun = (told) => runSwift({ "Shims.swift": SHIMS, "Told.swift": told }, main(`
    let calls = Calls<Void>()
    func change(_ t: Told) -> Task<Bool, Never> { Task { await t.send { try await calls.next() } } }
    // Two at once: the second goes through after the first was refused, its reason stays.
    var t = Told(); _ = change(t); await settle(); _ = change(t); await settle()
    await calls.answer(.failure(Refused(text: "A is refused"))); out["refused"] = t.reason
    await calls.answer(.success(())); out["latePass"] = t.reason
    // The next change goes through: it was sent with the reason in view.
    _ = change(t); await settle(); await calls.answer(.success(())); out["nextPass"] = t.reason
    // The other way round.
    t = Told(); _ = change(t); await settle(); _ = change(t); await settle()
    await calls.answer(.success(())); await calls.answer(.failure(Refused(text: "B is refused"))); out["earlierPass"] = t.reason
    t = Told(); _ = change(t); await settle(); await calls.answer(.failure(CancellationError())); out["cancelled"] = t.reason`));
test("(2) Told: another change's success does not take a reason away", () => assert.deepEqual(toldRun(TOLD), TOLD_EXPECTED));
test("(2) counter-tests: each sabotage is caught", () => caught(TOLD, TOLD_EXPECTED, toldRun, [
  ["if said == before { say(\"\") }", "say(\"\")"],
  ["            if said == before { say(\"\") }\n", ""],
]));

