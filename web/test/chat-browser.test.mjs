// The browser of a chat in the view — without a browser.
//
// Requirement: when the chat changes, the browser of the new chat is loaded too. (The tab choice is gone from the pane: the stream
// shows the whole display with Chrome's own tab row, so which tab is shown is what the window shows — lib/browser-display.ts.)
//
// What holds here:
//   (a) the target of a pane is apiBase including the chat; an answer of ensure() for an OLD target does not apply (responseApplies);
//   (c) bindings that no type error reports: BrowserPane computes the target via ensureTarget, discards a stale answer BEFORE every
//       setState, resets session, display, held state and picture on a target change (the stream hangs on browserId and ends with
//       it); the sidebar re-mounts the pane per chat (key with the chat's apiBase).
//
// COUNTER-TESTS (one place each, shown red):
//   lib/browser-stream.ts responseApplies → `return true`                         ⇒ (a) red
//   BrowserPane.tsx ensure without the responseApplies line                         ⇒ (c) red
//   BrowserPane.tsx target change without `setBrowserId(fixedId || "")`            ⇒ (c) red
//
// Run:  node --test web/test/chat-browser.test.mjs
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
const read = (rel) => fs.readFileSync(path.resolve(webDir, rel), "utf8");
// Without comment lines — a comment that names the call literally would otherwise keep a binding green (chat-bar.test.mjs).
const readCode = (rel) => read(rel).split("\n").filter((z) => !/^\s*(\/\/|\*|\/\*)/.test(z)).join("\n");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-chat-browser-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "browser-stream.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const { ensureTarget, responseApplies } = await import(pathToFileURL(path.join(out, "browser-stream.js")).href);
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory stayed behind:", String(e?.message || e).slice(0, 120)); }

test("(a) chat switch: the target is apiBase including the chat — an answer for the old target does not apply", () => {
  const a = ensureTarget("/api/chats/c-a", null);
  const b = ensureTarget("/api/chats/c-b", null);
  assert.notEqual(a, b, "two chats, two targets");
  assert.notEqual(ensureTarget("/api/projects/p1", "c-a"), ensureTarget("/api/projects/p1", "c-b"), "same project, two chats (copies): two targets");
  assert.equal(ensureTarget("/api/chats/c-a", undefined), ensureTarget("/api/chats/c-a", null), "missing chat = no chat");
  // The incident: ensure for A is in flight, the sidebar switches to B, the answer for A arrives.
  let now = a;
  const asked = now;
  now = b;
  assert.equal(responseApplies(asked, now), false, "A's session does not land in B's pane");
  assert.equal(responseApplies(b, now), true, "the answer for B applies");
});

test("(c) bindings: BrowserPane discards the old answer, resets on a target change; the sidebar re-mounts per chat", () => {
  const pane = readCode("src/components/BrowserPane.tsx");
  assert.ok(/import \{[^}]*\bensureTarget\b[^}]*\} from "@\/lib\/browser-stream"/.test(pane) && /\bresponseApplies\b/.test(pane), "BrowserPane does not take ensureTarget/responseApplies from @/lib/browser-stream");
  assert.ok(/const target = ensureTarget\(apiBase, chatId\);/.test(pane) && /targetRef\.current = target;/.test(pane), "BrowserPane does not compute its target via ensureTarget(apiBase, chatId) (targetRef)");
  const ensure = pane.slice(pane.indexOf("const ensure = useCallback("), pane.indexOf("}, [apiBase, chatId]);"));
  const asked = ensure.indexOf("const asked = ensureTarget(apiBase, chatId);");
  const check = ensure.indexOf("if (!responseApplies(asked, targetRef.current)) return;");
  const sets = ensure.indexOf("setBrowserId(r.id)");
  assert.ok(asked >= 0 && check > asked && sets > check, "ensure does not check the target BEFORE setBrowserId (an answer for the old chat would land in the new chat's pane)");
  assert.ok(/if \(responseApplies\(asked, targetRef\.current\)\) setError\(/.test(ensure), "an error of the old target lands in the new target's pane");
  const changeover = pane.slice(pane.indexOf("if (targetPrior.current === target) return;"), pane.indexOf("}, [target, fixedId]);"));
  assert.ok(changeover.length > 0, "the target change effect is missing");
  for (const z of ['setBrowserId(fixedId || "")', "setDisplay(null)", "setShown(false)", "setHeld(false)", "clearRect("]) {
    assert.ok(changeover.includes(z), `the target change does not reset: ${z}`);
  }
  // The stream hangs on browserId: it ends with the session (the cleanup closes the socket).
  const stream = pane.slice(pane.indexOf("if (!browserId || !active) return;"), pane.indexOf("}, [browserId, active, fixedId, send, sendSize, clock, round]);"));
  assert.ok(stream.length > 0, "the stream effect does not hang on browserId (deps [browserId, active, fixedId, send, sendSize, clock, round])");
  assert.ok(/ws\?\.close\(\);\s*\};\s*$/.test(stream), "the stream effect's cleanup does not close the socket");

  const bar = readCode("src/components/chat/ChatRightSidebar.tsx");
  assert.ok(/<BrowserPane key=\{`own:\$\{scopeApiBase\}:\$\{copy \?\? ""\}`\} apiBase=\{scopeApiBase\}/.test(bar), "the sidebar does not re-mount the pane per browser (the chat's apiBase)");
  assert.ok(/const scopeApiBase = ownBrowserApiBase\(\{ chatId: activeId, \.\.\.scope \}\);/.test(bar), "the sidebar's apiBase is not the chat's");
});
