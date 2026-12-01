// Dragging in the streamed browser: a move with a held button reaches Chromium as a drag (browsers.js mouseButton/dispatchInput).
//
// Checked: (a) mouseButton — a move takes its button from `buttons` (left/right/middle), a named button stays, press/release
// keep theirs, a plain hover stays "none"; (b) against REAL Chromium, with the events exactly as the web client sends them (moves
// with `button: "none"` and `buttons: 1`): dragging a range input moves it, dragging the page's scroll bar scrolls the page.
//
// Counter-test: dispatchInput passing `e.button || "none"` again ⇒ (b) red (the range stays 0, the page does not scroll);
// mouseButton ignoring `buttons` ⇒ (a) and (b) red.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { act, closeBrowser, dispatchInput, ensureUserBrowser, getBrowser, mouseButton, resolveChromium } from "../electron/server/browsers.js";

const CHROMIUM = resolveChromium();

async function waitFor(what, fn, { tickMs = 20 } = {}) {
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

test("(a) mouseButton: a move names its held button, everything else keeps its own", () => {
  assert.equal(mouseButton({ type: "mouseMoved", button: "none", buttons: 1 }), "left");
  assert.equal(mouseButton({ type: "mouseMoved", button: "none", buttons: 2 }), "right");
  assert.equal(mouseButton({ type: "mouseMoved", button: "none", buttons: 4 }), "middle");
  assert.equal(mouseButton({ type: "mouseMoved", button: "none", buttons: 0 }), "none", "a hover became a drag");
  assert.equal(mouseButton({ type: "mouseMoved", buttons: 3 }), "left");
  assert.equal(mouseButton({ type: "mouseMoved", button: "right", buttons: 3 }), "right");
  assert.equal(mouseButton({ type: "mousePressed", button: "left", buttons: 1 }), "left");
  assert.equal(mouseButton({ type: "mouseReleased", button: "left", buttons: 0 }), "left");
  assert.equal(mouseButton({ type: "mouseWheel", buttons: 1 }), "none");
});

test("(b) real Chromium: the client's drag events move a range input and the scroll bar", { skip: !CHROMIUM ? "Chromium missing" : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-drag-"));
  const page = `<!doctype html><body style="margin:0;height:5000px"><input id=r type=range min=0 max=100 value=0 style="position:fixed;top:20px;left:20px;width:300px">`;
  const web = http.createServer((_q, r) => { r.writeHead(200, { "Content-Type": "text/html" }); r.end(page); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  let id = "", proc = null;
  try {
    const b = await ensureUserBrowser({ scopeKey: `test:drag:${path.basename(root)}`, profileDir: path.join(root, "profile"), label: "Drag", workspaceId: "ws-test" });
    id = b.id;
    const s = getBrowser(id);
    proc = s.proc;
    await waitFor("first tab", () => s.tabOrder.length >= 1);
    assert.deepEqual(await act(id, { type: "resize", width: 600, height: 400, dpr: 1 }), { ok: true });
    assert.deepEqual(await act(id, { type: "navigate", url: `http://127.0.0.1:${web.address().port}/` }), { ok: true });
    const tab = s.activeTargetId;
    const ev = async (x) => (await s.cdp.send("Runtime.evaluate", { expression: x, returnByValue: true }, s.tabs.get(tab).sessionId)).result.value;
    await waitFor("page ready", async () => (await ev("document.readyState === 'complete' && !!document.getElementById('r')")) === true);
    // Exactly what the web client sends (BrowserPane mouse()): moves with button "none", the held one only in `buttons`.
    const drag = async (from, to, steps) => {
      await dispatchInput(id, tab, [{ t: "mouse", type: "mousePressed", ...from, button: "left", buttons: 1, clickCount: 1 }]);
      for (let i = 1; i <= steps; i++) {
        const x = from.x + ((to.x - from.x) * i) / steps;
        const y = from.y + ((to.y - from.y) * i) / steps;
        await dispatchInput(id, tab, [{ t: "mouse", type: "mouseMoved", x, y, button: "none", buttons: 1, clickCount: 0 }]);
      }
      await dispatchInput(id, tab, [{ t: "mouse", type: "mouseReleased", ...to, button: "left", buttons: 0, clickCount: 1 }]);
    };
    await drag({ x: 25, y: 28 }, { x: 300, y: 28 }, 10);
    assert.ok(Number(await ev("r.value")) > 50, `the range did not follow the drag: ${await ev("r.value")}`);
    const bar = await ev("innerWidth - document.documentElement.clientWidth");
    if (bar > 0) { // headless Chromium draws a classic scroll bar; overlay bars (0 px) are not draggable by position
      await drag({ x: 600 - Math.ceil(bar / 2), y: 10 }, { x: 600 - Math.ceil(bar / 2), y: 300 }, 14);
      assert.ok(await ev("scrollY") > 500, `the scroll bar did not follow the drag: scrollY ${await ev("scrollY")}`);
    }
  } finally {
    if (id) closeBrowser(id);
    if (proc) {
      await new Promise((resolve) => {
        if (proc.exitCode !== null || proc.signalCode) return resolve();
        const timer = setTimeout(resolve, 5000);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
    await new Promise((r) => web.close(r));
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); }
    catch (e) { console.warn(`Cleanup of ${root} failed (${e.code || e.message}) — test unaffected.`); }
  }
});
