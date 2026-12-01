// An unwatched user browser stays open and keeps its pages' state — against REAL Chromium.
//
// Before: a user browser without viewers closed after 15 minutes (profile and tab URLs saved), and the next look reloaded every page —
// scroll position, forms and what the page's scripts held were gone. Now it stays open; RELIEVE_MS after the last viewer or hold B
// sends its pages a critical memory-pressure signal instead (browsers.js armIdle/relieve). A turn's hold counts as watching.
//
// Checked: after the viewer leaves, the relief comes (with CBASE_BROWSER_RELIEVE_S short), the session stays open and the page still
// holds a value its script set; while a turn holds the browser no relief comes, and after the release the deadline starts anew.
//
// Counter-tests: the timer closing the session again (`relieve(s)` → `destroySession(s, "idle")`) ⇒ "the session closed" red;
// holdForAgent without clearing the timer AND the timer without its `occupied` check (each alone is covered by the other)
// ⇒ "relieved while a turn held it" red; relieve without the pressure signal ⇒ "no memory
// pressure signal" red.
//
// Second test — into the background (browser-background-setting.js, browsers.js armBackground/background/bringBack): by default
// (never) an unwatched browser's page stays visible; with the setting on it is hidden after the delay (visibilityState "hidden", no
// animation frames), a viewer and a turn bring it back BEFORE they look, and switching the setting to never brings it back too.
// Counter-tests: attachViewer without `bringBack` ⇒ "still hidden while a viewer watches" red; browserBackgroundMin answering 1 for
// an unset value ⇒ "hidden although the setting is never" red; holdForAgent without `bringBack` ⇒ waits at "visible for the turn";
// browserBackgroundChanged without the never branch ⇒ waits at "visible after switching to never"; windowState without turning the
// focus emulation off ⇒ waits at "hidden after switching on" (the emulation keeps a minimized page visible) — the waits end red at
// the suite's emergency brake.
//
// Run:  node --test server/backend/test/browser-unwatched.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.CBASE_BROWSER_RELIEVE_S = "0.3";
process.env.CBASE_BROWSER_BACKGROUND_S = "0.3";
const { act, attachViewer, browserBackgroundChanged, closeBrowser, ensureUserBrowser, getBrowser, holdForAgent, resolveChromium } = await import("../electron/server/browsers.js");
const { setBrowserBackgroundMin } = await import("../electron/server/browser-background-setting.js");
const store = await import("../electron/server/store.js");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-unwatched-store-"));
store.initStore(dataDir);
test.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* the test's verdict stands */ } });

const CHROMIUM = resolveChromium();
const RELIEVE_MS = 300;

// Wait until a condition is true — without a deadline (the emergency brake is the suite); `what` goes to stderr every 30 s.
async function waitFor(what, fn, { tickMs = 25 } = {}) {
  const start = Date.now();
  let reported = 0;
  for (;;) {
    const v = await fn();
    if (v) return v;
    const sec = Math.floor((Date.now() - start) / 30_000);
    if (sec > reported) { reported = sec; console.error(`[waiting] for ${sec * 30} s: ${what}`); }
    await new Promise((r) => setTimeout(r, tickMs));
  }
}

function fakeRes() {
  const handlers = {};
  return {
    writableLength: 0, destroyed: false, ended: false,
    write() { return true; },
    end() { this.ended = true; },
    on(ev, fn) { handlers[ev] = fn; },
    close() { this.destroyed = true; handlers.close?.(); },
  };
}

test("unwatched: the browser stays open with its page state, gets a memory-pressure signal, and none while a turn holds it", { skip: !CHROMIUM ? "Chromium missing" : false }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-unwatched-"));
  const profileDir = path.join(root, "profile");
  const scopeKey = `test:unwatched:${path.basename(root)}`;
  const web = http.createServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<h1>cbase unwatched</h1>"); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  let id = "";
  let proc = null;
  try {
    const b = await ensureUserBrowser({ scopeKey, profileDir, label: "Unwatched", workspaceId: "ws-test" });
    id = b.id;
    const s = getBrowser(id);
    proc = s.proc;
    await waitFor("first tab registered", () => s.tabOrder.length >= 1);
    assert.deepEqual(await act(id, { type: "navigate", url: `http://127.0.0.1:${web.address().port}/page` }), { ok: true });
    const tab = s.tabs.get(s.activeTargetId);
    await waitFor("page loaded", () => /127\.0\.0\.1/.test(tab.url || ""));
    // Count the pressure signals B sends.
    const pressure = [];
    const send = s.cdp.send.bind(s.cdp);
    s.cdp.send = (m, p, sid) => { if (m === "Memory.simulatePressureNotification") pressure.push({ level: p?.level, at: Date.now() }); return send(m, p, sid); };
    const evalTab = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }, tab.sessionId)).result?.value;
    await evalTab("window.cbaseKeep = 42");

    // A viewer comes and goes: from then on the deadline runs.
    const res = fakeRes();
    await attachViewer(id, s.activeTargetId, res);
    const relievedBefore = s.relieved || 0;
    const left = Date.now();
    res.close();
    await waitFor("the relief after the viewer left", () => (s.relieved || 0) > relievedBefore);
    assert.ok(Date.now() - left >= RELIEVE_MS - 20, `relieved ${Date.now() - left} ms after the viewer left — the deadline is ${RELIEVE_MS} ms`);
    assert.ok(pressure.some((x) => x.level === "critical"), "no memory pressure signal reached the page");
    assert.ok(getBrowser(id) && !s.closed, "the session closed — an unwatched browser must stay open");
    assert.equal(await evalTab("window.cbaseKeep"), 42, "the page lost its state");

    // A turn holds it: no relief while held; after the release the deadline starts anew.
    // A viewer comes and goes (the deadline is armed again), and a turn takes hold at once: the hold must clear the pending deadline.
    const res2 = fakeRes();
    await attachViewer(id, s.activeTargetId, res2);
    res2.close();
    const n = s.relieved;
    const hold = holdForAgent(scopeKey, "chat-x");
    assert.ok(hold, "holdForAgent found the browser");
    const heldAt = Date.now();
    // A negative can only be shown by letting the deadline pass — twice its length.
    await waitFor("past the deadline", () => Date.now() - heldAt > RELIEVE_MS * 2);
    assert.equal(s.relieved, n, "relieved while a turn held it");
    const released = Date.now();
    hold.approve();
    await waitFor("the relief after the release", () => s.relieved > n);
    assert.ok(Date.now() - released >= RELIEVE_MS - 20, "the deadline did not start anew at the release");
    assert.ok(getBrowser(id) && !s.closed, "the session closed after the release");
    s.cdp.send = send;
  } finally {
    if (id) closeBrowser(id);
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that counts its animation frames — the measure of "is it painting".
const ANIMATED = "<h1>cbase background</h1><script>window.raf=0;(function f(){window.raf++;requestAnimationFrame(f)})()</script>";

test("background: never by default; with the setting the unwatched page is hidden, a viewer or a turn shows it first", { skip: !CHROMIUM ? "Chromium missing" : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-background-"));
  const profileDir = path.join(root, "profile");
  const scopeKey = `test:background:${path.basename(root)}`;
  const web = http.createServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(ANIMATED); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  let id = "";
  let proc = null;
  try {
    const b = await ensureUserBrowser({ scopeKey, profileDir, label: "Background", workspaceId: "ws-test" });
    id = b.id;
    const s = getBrowser(id);
    proc = s.proc;
    await waitFor("first tab registered", () => s.tabOrder.length >= 1);
    assert.deepEqual(await act(id, { type: "navigate", url: `http://127.0.0.1:${web.address().port}/anim` }), { ok: true });
    const tab = s.tabs.get(s.activeTargetId);
    await waitFor("page loaded", () => /127\.0\.0\.1/.test(tab.url || ""));
    const evalTab = async (expression) => (await s.cdp.send("Runtime.evaluate", { expression, returnByValue: true }, tab.sessionId)).result?.value;
    await waitFor("the page's script ran", async () => (await evalTab("window.raf")) > 0);
    // It paints: the frame counter moves on (waits for it). It paints nothing: over 400 ms the counter stands — a negative can only be
    // shown by letting time pass.
    const paints = async (what) => { const a = await evalTab("window.raf"); await waitFor(what, async () => (await evalTab("window.raf")) - a > 5); };
    const stillFrames = async () => { const a = await evalTab("window.raf"); const from = Date.now(); await waitFor("400 ms", () => Date.now() - from > 400); return (await evalTab("window.raf")) - a; };
    const look = async () => { const r = fakeRes(); await attachViewer(id, s.activeTargetId, r); return r; };

    // Default never: a viewer comes and goes, the delay passes twice — the page stays visible and paints.
    (await look()).close();
    const left = Date.now();
    await waitFor("twice the delay", () => Date.now() - left > 600);
    assert.equal(s.backgrounded || 0, 0, "hidden although the setting is never");
    assert.equal(await evalTab("document.visibilityState"), "visible");

    // Switched on: the browser has been unwatched for longer than the delay, so it goes at once (the clock is not restarted).
    assert.deepEqual(setBrowserBackgroundMin(1), { ok: true, minutes: 1 });
    browserBackgroundChanged();
    await waitFor("hidden after switching on", async () => (await evalTab("document.visibilityState")) === "hidden");
    assert.equal(s.backgrounded, 1);
    assert.equal(await stillFrames(), 0, "a hidden page still paints");

    // A viewer: visible before it gets its first image, painting again.
    const viewer = await look();
    assert.equal(await evalTab("document.visibilityState"), "visible", "still hidden while a viewer watches");
    await paints("the page paints again after the viewer came");
    // It leaves: hidden again after the delay, counted from then.
    const gone = Date.now();
    viewer.close();
    await waitFor("hidden again after the viewer left", () => s.backgrounded === 2);
    assert.ok(Date.now() - gone >= 280, `hidden ${Date.now() - gone} ms after the viewer left — the delay is 300 ms`);
    await waitFor("hidden in the page", async () => (await evalTab("document.visibilityState")) === "hidden");

    // A turn holds it: visible at once, and stays so past the delay; after the release hidden again.
    const hold = holdForAgent(scopeKey, "chat-y");
    assert.ok(hold, "holdForAgent found the browser");
    await waitFor("visible for the turn", async () => (await evalTab("document.visibilityState")) === "visible");
    const heldAt = Date.now();
    await waitFor("past the delay", () => Date.now() - heldAt > 600);
    assert.equal(await evalTab("document.visibilityState"), "visible", "still hidden while a turn holds it");
    assert.equal(s.backgrounded, 2, "hidden while a turn held it");
    hold.approve();
    await waitFor("hidden after the release", () => s.backgrounded === 3);
    await waitFor("hidden in the page after the release", async () => (await evalTab("document.visibilityState")) === "hidden");

    // Back to never: the hidden browser comes back by itself.
    assert.deepEqual(setBrowserBackgroundMin("never"), { ok: true, minutes: null });
    browserBackgroundChanged();
    await waitFor("visible after switching to never", async () => (await evalTab("document.visibilityState")) === "visible");
    await paints("the page paints again after switching to never");
    assert.ok(getBrowser(id) && !s.closed, "the session closed");
  } finally {
    setBrowserBackgroundMin("never");
    if (id) closeBrowser(id);
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("background setting: only never or a listed choice is stored; anything else changes nothing", () => {
  assert.deepEqual(setBrowserBackgroundMin(5), { ok: true, minutes: 5 });
  assert.deepEqual(setBrowserBackgroundMin(7), { ok: false });
  assert.deepEqual(setBrowserBackgroundMin("5"), { ok: false });
  assert.deepEqual(setBrowserBackgroundMin(undefined), { ok: false });
  assert.equal(store.getSetting("browser_background_min"), "5", "a refused value was written");
  store.setSetting("browser_background_min", "999");
  // An unknown stored value counts as never — browsers.js then hides nothing.
  assert.deepEqual(setBrowserBackgroundMin("never"), { ok: true, minutes: null });
});
