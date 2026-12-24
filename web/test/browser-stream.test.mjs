// The pure rules of the streamed browser around its session (src/lib/browser-stream.ts): the loop breaker — "gone" may trigger
// ensure() at most ONCE per incident.
//
// The incident, measured on a real backend: after `act closeTab` on the last tab the session lived on with `tabs:0`, the stream said
// "gone", the client emptied its id and called ensure(), ensure returned the SAME session, the next stream said "gone" again — in
// the pane a permanent loop of re-subscribing. This sheet holds the client in case the server does not cooperate once: gone →
// ensure, gone → stop with "Browser was closed." and the button; the first FRAME or the button reset. Not "hello": if Chromium dies
// after the connect, hello comes and then gone without a frame — a reset on hello would let the start loop run.
//
// No browser: the two pure functions are checked and — by path — that BrowserPane calls them at the places where the rule acts (the
// ensure effect, the gone handler, the binary frame handler, the socket that never opens), resets at the button, and that the gone
// handler ends the stream for good (`ended`, closes the socket — in viewer mode browserId stays the same and no effect cleans up).
// A pane that no longer asks `ensureAfterGone(` would loop again, and no type error would see it.
//
// Counter-test (which sabotage turns which test red): `ensureAfterGone` turned to `state <= 2` turns "From the second gone in a row
// no more ensure" red; BrowserPane without the import turns the binding red ("does not import ensureAfterGone"); a gone handler
// without `ended = true` turns it red ("does not mark the stream as ended"); the binary handler without its countGone "frame" turns
// it red ("the binary frame handler does not reset").
//
// Run:  node --test web/test/browser-stream.test.mjs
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

// The source is compiled to JS with the local tsc and imported — the real module text is tested,
// not a replica (model: chat-bar.test.mjs).
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-stream-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "browser-stream.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const { GONE_STATE_START, countGone, ensureAfterGone } = await import(pathToFileURL(path.join(out, "browser-stream.js")).href);
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory left behind:", String(e?.message || e).slice(0, 120)); }

// A stream as a sequence of events, advanced as in BrowserPane; the result per step is whether
// the pane may call ensure().
const followUp = (events) => {
  let state = GONE_STATE_START;
  return events.map((e) => { state = countGone(state, e); return ensureAfterGone(state); });
};

test("The start is 0 and allows ensure — the pane fetches its browser on opening", () => {
  assert.equal(GONE_STATE_START, 0);
  assert.equal(ensureAfterGone(GONE_STATE_START), true);
});

test("The first gone allows exactly ONE ensure", () => {
  assert.deepEqual(followUp(["gone"]), [true]);
});

test("From the second gone in a row no more ensure — the loop breaks", () => {
  assert.deepEqual(followUp(["gone", "gone"]), [true, false]);
  assert.deepEqual(followUp(["gone", "gone", "gone", "gone"]), [true, false, false, false], "and it stays broken until something resets");
});

test("A frame resets: gone · frame · gone allows an ensure again", () => {
  assert.deepEqual(followUp(["gone", "frame", "gone"]), [true, true, true]);
  assert.deepEqual(followUp(["gone", "gone", "frame", "gone", "gone"]), [true, false, true, true, false], "after the reset the incident counts from the start");
  assert.equal(countGone(7, "frame"), GONE_STATE_START, "a frame sets to the start, not down by one");
});

test("The button \"Start browser\" is the second reset: the state becomes the start, and ensure is allowed again", () => {
  // The button sets `goneRef.current = GONE_STATE_START` in BrowserPane — the same constant the test above
  // checks. Here the computation behind it: after the broken loop the start applies.
  assert.equal(ensureAfterGone(countGone(countGone(GONE_STATE_START, "gone"), "gone")), false);
  assert.equal(ensureAfterGone(GONE_STATE_START), true);
});

// ── Binding by path ──────────────────────────────────────────────────────────────────────────

test("Binding: BrowserPane asks ensureAfterGone( in the ensure effect, counts gone/frame through countGone( (not hello), resets to GONE_STATE_START at the button — and the gone handler ends the stream for good", () => {
  const pane = read("src/components/BrowserPane.tsx");
  assert.ok(/import\s*\{[^}]*\bensureAfterGone\b[^}]*\}\s*from\s*"@\/lib\/browser-stream"/.test(pane),
    "BrowserPane.tsx does not import ensureAfterGone from @/lib/browser-stream — the rule would stand nowhere or in a replica");
  assert.ok(/import\s*\{[^}]*\bcountGone\b[^}]*\}\s*from\s*"@\/lib\/browser-stream"/.test(pane), "countGone comes from @/lib/browser-stream");
  assert.ok(/import\s*\{[^}]*\bGONE_STATE_START\b[^}]*\}\s*from\s*"@\/lib\/browser-stream"/.test(pane), "GONE_STATE_START comes from @/lib/browser-stream");
  // The effect that calls ensure() by itself is exactly ONE line — and it must ask the rule.
  assert.ok(/!fixedId && active && !browserId && ensureAfterGone\(goneRef\.current\)\) void ensure\(\)/.test(pane),
    "the ensure effect calls ensure() without ensureAfterGone(goneRef.current) — after the second gone the loop would run again");
  assert.ok(!/countGone\(goneRef\.current, "hello"\)/.test(pane), "hello resets the state — if Chromium dies after the connect (hello, then gone, no frame), the start loop would run");
  assert.ok(/goneRef\.current = GONE_STATE_START; void ensure\(\)/.test(pane), "the button \"Start browser\" does not set the state to GONE_STATE_START before it calls ensure()");

  // A binary message is a picture: it ends the incident — and only it.
  const binary = pane.indexOf('if (typeof ev.data !== "string") {');
  assert.ok(binary >= 0, "the socket's message handler no longer tells binary frames from text events");
  const binaryBody = pane.slice(binary, pane.indexOf("return;\n", pane.indexOf("mySink.push(f);", binary)));
  assert.ok(/countGone\(goneRef\.current, "frame"\)/.test(binaryBody), "the binary frame handler does not reset through countGone(goneRef.current, \"frame\")");

  // Order in the gone handler: first count, then empty the id — the effect reads the state in the render that setBrowserId("")
  // triggers. The other way round it would still see the old state.
  const gone = pane.indexOf('m.event === "gone"');
  assert.ok(gone >= 0, "BrowserPane has no gone handler");
  const body = pane.slice(gone, pane.indexOf("\n", pane.indexOf('setBrowserId(fixedId || "")', gone)));
  const counts = body.indexOf('countGone(goneRef.current, "gone")');
  const clears = body.indexOf('setBrowserId(fixedId || "")');
  assert.ok(counts > 0 && clears > counts, "in the gone handler countGone must stand BEFORE setBrowserId");
  // The stream is ended by the server: without `ended` the close handler would reconnect; without close() the socket stays.
  assert.ok(/ended = true;/.test(body), "the gone handler does not mark the stream as ended — the close handler would reconnect");
  assert.ok(/ws\.close\(\);/.test(body), "the gone handler does not close the socket");

  // A socket that never opens (the backend lost the session) takes the same path through the rule — not a reconnect forever.
  const onclose = pane.indexOf("ws.onclose = () => {");
  const close = pane.slice(onclose, pane.indexOf("    connect();", onclose));
  assert.ok(onclose >= 0 && /afterClose\(failures, attempt\+\+, had\)/.test(close), "the close handler does not ask afterClose (lib/browser-display)");
  const giveUp = close.indexOf('countGone(goneRef.current, "gone")');
  assert.ok(giveUp > 0 && close.indexOf('setBrowserId(fixedId || "")', giveUp) > giveUp, "a socket that never opens does not count as gone before the id is emptied");
});
