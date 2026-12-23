// What a reconnected event stream backfills (src/lib/stream.ts) — the missing beginning (joined in the middle) and the missing end
// (the stream was down in the middle). The one promise: afterwards the text is there EXACTLY ONCE.
//
// Counter-test map: `streamedText` set to `return server` (the naive "just take the server's") turns "A client AHEAD …" and "If
// nothing fits …" red; `return have` (nothing backfilled at all) turns "Joining mid-turn …" red; only the `endsWith` half (as it was)
// turns "Holding only the beginning …" red.
//
// Run:  node --test web/test/stream.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-stream-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "stream.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const { streamedText } = await import(pathToFileURL(path.join(out, "stream.js")).href);
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory was left behind:", String(e?.message || e).slice(0, 120)); }

const SERVER = "I will look at the file first and report back afterwards.";

test("Joining mid-turn yields the whole text", () => {
  assert.equal(streamedText("", SERVER), SERVER);
});

test("Holding only the tail yields the whole text", () => {
  assert.equal(streamedText("report back afterwards.", SERVER), SERVER);
});

test("Holding only the beginning (the stream was down since) yields the whole text", () => {
  assert.equal(streamedText("I will look at", SERVER), SERVER);
});

test("Text that is already there is not doubled", () => {
  assert.equal(streamedText(SERVER, SERVER), SERVER);
});

test("A client AHEAD of the snapshot keeps its own", () => {
  assert.equal(streamedText(SERVER + " One more sentence.", SERVER), SERVER + " One more sentence.");
});

test("If nothing fits together, nothing is patched: it is another block", () => {
  assert.equal(streamedText("completely different text", SERVER), null);
});

test("Without a server state nothing is lost — empty is not an instruction", () => {
  assert.equal(streamedText("", ""), "");
  assert.equal(streamedText("something", ""), "something");
});

test("Across every cut point, from both sides, the text ends up exactly once", () => {
  for (let i = 0; i <= SERVER.length; i++) {
    assert.equal(streamedText(SERVER.slice(i), SERVER), SERVER, `beginning missing, cut at ${i}`);
    assert.equal(streamedText(SERVER.slice(0, i), SERVER), SERVER, `end missing, cut at ${i}`);
  }
});
