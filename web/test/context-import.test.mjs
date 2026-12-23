// The import of PROJECT_INFORMATION names what it left out: src/lib/context-import.ts (web) and ContextPanes.swift importFolders (iOS)
// show the first lines of `skipped` and the rest as a number — both the same amount.
// COUNTER-TESTS (each shown red, then restored): `rest > 0` -> `rest > 1` => red; the cap in ContextPanes.swift changed => red; the
// pane without `skippedLines` => red.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-context-import-"));
test.after(() => fs.rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(web, "node_modules", "typescript", "bin", "tsc"), path.join(web, "src", "lib", "context-import.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const { SKIPPED_SHOWN, skippedLines } = await import(pathToFileURL(path.join(out, "context-import.js")).href);
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const names = (n) => Array.from({ length: n }, (_, i) => `f${i}.md (too large)`);
const more = (n) => `+${n}`;

test("up to the cap every skipped entry, above it the rest as a number", () => {
  assert.deepEqual(skippedLines([], more), []);
  assert.deepEqual(skippedLines(names(SKIPPED_SHOWN), more), names(SKIPPED_SHOWN));
  assert.deepEqual(skippedLines(names(SKIPPED_SHOWN + 1), more), [...names(SKIPPED_SHOWN), "+1"]);
});

test("web and iOS show the reasons, the same number of them", () => {
  assert.match(read("../src/components/ProjectContextPane.tsx"), /skipped: skippedLines\(r\.skipped, /);
  const swift = read("../../mobile/CbaseMobile/Code/ContextPanes.swift");
  const cap = /let skippedShown = (\d+)/.exec(swift);
  assert.ok(cap, "ContextPanes.swift: the cap is not found");
  assert.equal(Number(cap[1]), SKIPPED_SHOWN);
  assert.match(swift, /lines \+= skipped\.prefix\(skippedShown\)/);
});
