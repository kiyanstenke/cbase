// The full-display stream (browser-display.js, browsers.js attachDisplay/streamAccept).
//
// Checked, pure: (a) access units are cut at the delimiters — also across chunk boundaries — and key frames recognised; (b) the
// input becomes the right xdotool lines (scale, buttons, wheel notches with carried fractions, Cmd → ctrl, text apart); (c) sizes
// are clamped and the video region is even; the display announcement is read; (d) the display script goes in front of Chromium
// in both call forms; (e) a viewer message is one small JSON object or nothing.
// Against REAL Chromium: (f) where a display can run (Linux with cbase-display-run): a viewer gets hello with the window it asked
// for, then H.264 starting with a key frame (SPS in front); a `size` resizes the window and the stream; a click through the
// display reaches a button of the page and typed text lands in a field; a second viewer joins with a key frame at once. Elsewhere
// (a developer's Mac) the browser starts headless and hello says `display: null` — no frames, no error.
//
// Counter-tests: splitAccessUnits keeping only complete units of ONE chunk (no `rest`) ⇒ (a) "across chunks" red; inputLines without
// DISPLAY_SCALE ⇒ (b) "mousemove 15 30" red and (f) the click misses ("the click did not reach the button"); the wheel without the
// carried fraction ⇒ (b) "small deltas add up" red; keyCombo without meta → ctrl ⇒ (b) "Cmd+C" red; resync without the group of
// pictures ⇒ (f) "the second viewer's first frame is a key frame — at once" red; resizeWindow without capture.resize ⇒ (f) waits at "a key
// frame in the new size"; `text` of printable ASCII without its key lines ⇒ (b) "a" red; the former cut at 4096
// characters ⇒ (b) "and whole" red.
//
// Run:  node --test server/backend/test/browser-display.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DISPLAY_SCALE, SIZE_MAX, SIZE_MIN, WHEEL_NOTCH_PX, clampSize, displayFromText, displayRunner, inputLines, isKeyUnit, keyCombo,
  splitAccessUnits, videoSize, wireFrame,
  captureArgs,
} from "../electron/server/browser-display.js";
import { pipeCall } from "../electron/server/browser-launch.js";
import { prepareStreamedProfile } from "../electron/server/browser-profiles.js";
import { MESSAGE_MAX, attachDisplay, closeBrowser, ensureUserBrowser, getBrowser, readViewerMessage, resolveChromium } from "../electron/server/browsers.js";

const CHROMIUM = resolveChromium();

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

const SC = [0, 0, 0, 1];
const nal = (type, ...body) => Buffer.from([...SC, type, ...body]);
const AUD = nal(0x09, 0xf0);
const SPS = nal(0x67, 0x42, 0xc0, 0x1f, 0xaa);
const PPS = nal(0x68, 0xce, 0x3c, 0x80);
const IDR = nal(0x65, 0x88, 0x84, 0x00);
const P = nal(0x41, 0x9a, 0x02);

test("(a) access units: cut at the delimiters, also across chunks; key frames by their IDR slice", () => {
  const stream = Buffer.concat([AUD, SPS, PPS, IDR, AUD, P, AUD, P]);
  const one = splitAccessUnits(stream);
  assert.equal(one.units.length, 2, "two complete units, the third waits for the next delimiter");
  assert.deepEqual(Buffer.from(one.units[0]), Buffer.concat([AUD, SPS, PPS, IDR]));
  assert.ok(isKeyUnit(one.units[0]) && !isKeyUnit(one.units[1]), "the first is a key frame, the second not");
  assert.deepEqual(Buffer.from(one.rest), Buffer.concat([AUD, P]));
  // Byte by byte, the way a pipe may deliver it.
  let rest = Buffer.alloc(0);
  const units = [];
  for (const b of stream) {
    const r = splitAccessUnits(Buffer.concat([rest, Buffer.from([b])]));
    units.push(...r.units.map((u) => Buffer.from(u)));
    rest = Buffer.from(r.rest);
  }
  assert.equal(units.length, 2, "across chunks: the same two units");
  assert.deepEqual(units[1], Buffer.concat([AUD, P]));
  const w = wireFrame(units[0], true, 1234.5);
  assert.equal(w[0], 1);
  assert.equal(w.readDoubleLE(1), 1234.5);
  assert.deepEqual(w.subarray(9), units[0]);
});

test("(b) input: scaled pointer, X buttons, wheel notches with carried fractions, Cmd → ctrl, text apart", () => {
  assert.deepEqual(inputLines({ t: "move", x: 10, y: 20 }).lines, [`mousemove ${10 * DISPLAY_SCALE} ${20 * DISPLAY_SCALE}`]);
  assert.equal(DISPLAY_SCALE, 1.5, "the expectations below assume scale 1.5");
  assert.deepEqual(inputLines({ t: "move", x: 10, y: 20 }).lines, ["mousemove 15 30"]);
  assert.deepEqual(inputLines({ t: "down", x: 2, y: 2, b: 2 }).lines, ["mousemove 3 3", "mousedown 3"]);
  assert.deepEqual(inputLines({ t: "up", x: 2, y: 2, b: 0 }).lines, ["mousemove 3 3", "mouseup 1"]);
  const st = { wx: 0, wy: 0 };
  const small = WHEEL_NOTCH_PX * 0.6;
  assert.deepEqual(inputLines({ t: "wheel", x: 0, y: 0, dx: 0, dy: small }, st).lines, ["mousemove 0 0"], "below a notch: only the position");
  assert.deepEqual(inputLines({ t: "wheel", x: 0, y: 0, dx: 0, dy: small }, st).lines, ["mousemove 0 0", "click --repeat 1 --delay 1 5"], "small deltas add up to a notch");
  assert.deepEqual(inputLines({ t: "wheel", x: 0, y: 0, dx: -3 * WHEEL_NOTCH_PX, dy: -2 * WHEEL_NOTCH_PX }, { wx: 0, wy: 0 }).lines,
    ["mousemove 0 0", "click --repeat 2 --delay 1 4", "click --repeat 3 --delay 1 6"]);
  assert.equal(keyCombo({ key: "c", meta: true }), "ctrl+c", "Cmd+C");
  assert.equal(keyCombo({ key: "Enter" }), "Return");
  assert.equal(keyCombo({ key: "Tab", shift: true }), "shift+Tab");
  assert.equal(keyCombo({ key: "T", ctrl: true, shift: true }), "ctrl+shift+t");
  assert.equal(keyCombo({ key: "ArrowLeft", alt: true }), "alt+Left");
  assert.equal(keyCombo({ key: "Dead" }), null);
  assert.deepEqual(inputLines({ t: "key", key: "l", meta: true }).lines, ["key --clearmodifiers --delay 0 ctrl+l"]);
  // Typing: printable ASCII through the open channel (no process per keystroke), in order; anything else is no line
  // (where it goes: browser-text.test.js).
  assert.deepEqual(inputLines({ t: "text", text: "a" }), { lines: ["key --clearmodifiers --delay 0 U0061"] });
  assert.deepEqual(inputLines({ t: "text", text: "Hi !~" }).lines,
    ["U0048", "U0069", "U0020", "U0021", "U007E"].map((k) => `key --clearmodifiers --delay 0 ${k}`));
  assert.deepEqual(inputLines({ t: "text", text: "\u00e4" }), { lines: [], text: "\u00e4" });
  assert.deepEqual(inputLines({ t: "text", text: "aé" }), { lines: [], text: "aé" }, "one non-ASCII character keeps the whole text together");
  assert.deepEqual(inputLines({ t: "text", text: "tab\there" }), { lines: [], text: "tab\there", paste: true }, "nobody types a tab as text: a paste of a client that does not say so");
  assert.deepEqual(inputLines({ t: "text", text: "ls", paste: true }), { lines: [], text: "ls", paste: true }, "a paste is one, however short");
  const long = "x".repeat(65);
  assert.deepEqual(inputLines({ t: "text", text: long }), { lines: [], text: long, paste: true }, "a paste stays one text");
  assert.equal(inputLines({ t: "text", text: "y".repeat(5000) }).text.length, 5000, "and whole");
  assert.deepEqual(inputLines({ t: "nonsense" }).lines, []);
});

test("(c) sizes and the display announcement", () => {
  assert.deepEqual(clampSize(10, 10), SIZE_MIN);
  assert.deepEqual(clampSize(99999, 99999), SIZE_MAX);
  assert.deepEqual(clampSize("800.4", "600"), { w: 800, h: 600 });
  assert.equal(clampSize("x", 5), null);
  assert.deepEqual(videoSize({ w: 521, h: 861 }), { pw: 780, ph: 1290 }, "times 1.5, rounded down to even");
  assert.equal(displayFromText("noise\ncbase-display :42\nDevTools listening on ws://x"), ":42");
  assert.equal(displayFromText("cbase-display :42; rm -rf"), null);
});

test("(d) the display script goes in front of Chromium", () => {
  assert.deepEqual(pipeCall({ cmd: "/c", args: ["a", "b"], opts: 1 }, "/c", { runner: "/r" }), { cmd: "/r", args: ["--cdp-pipe", "/c", "a", "b"], opts: 1 });
  assert.deepEqual(pipeCall({ cmd: "setpriv", args: ["--pdeathsig", "KILL", "--", "/c", "a"] }, "/c", { runner: "/r" }),
    { cmd: "setpriv", args: ["--pdeathsig", "KILL", "--", "/r", "--cdp-pipe", "/c", "a"] });
  assert.ok(!pipeCall({ cmd: "/c", args: [] }, "/c").args.includes("--cdp-pipe"), "without a display no script");
});

test("(d1) the capture leaves the mouse pointer out (the viewer sees its own, without the round trip's lag)", () => {
  const args = captureArgs(":7", { pw: 1200, ph: 900 });
  assert.equal(args[args.indexOf("-draw_mouse") + 1], "0");
  assert.equal(args[args.indexOf("-i") + 1], ":7.0+0,0");
});

// Sabotage: the early return for a profile whose frame and end are right already (the former rule) => red ("credentials_enable_service"
// stays); no early return at all => red ("nothing is written").
test("(d2) the streamed window has no buttons of its own and offers no \"Restore pages?\": the profile asks for the system title bar and a clean end, and keeps the rest", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-titlebar-"));
  try {
    const prefs = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "Default", "Preferences"), "utf8"));
    const fresh = path.join(root, "fresh");
    assert.equal(prepareStreamedProfile(fresh), true);
    const clean = { exit_type: "Normal", exited_cleanly: true, password_manager_enabled: false };
    const nothingSaved = { session: { restore_on_startup: 5 }, credentials_enable_service: false, autofill: { profile_enabled: false, credit_card_enabled: false } };
    assert.deepEqual(prefs(fresh), { browser: { custom_chrome_frame: false }, profile: clean, ...nothingSaved }, "a new profile gets the system title bar, a clean end and saves nothing typed");
    const used = path.join(root, "used");
    fs.mkdirSync(path.join(used, "Default"), { recursive: true });
    fs.writeFileSync(path.join(used, "Default", "Preferences"), JSON.stringify({ browser: { custom_chrome_frame: true, window_placement: { x: 1 } }, profile: { name: "p", exit_type: "Crashed", exited_cleanly: false } }));
    assert.equal(prepareStreamedProfile(used), true);
    assert.deepEqual(prefs(used), { browser: { custom_chrome_frame: false, window_placement: { x: 1 } }, profile: { name: "p", ...clean }, ...nothingSaved }, "only the frame, the end and what Chrome saves change — a crashed end reads as clean");
    // Each preference alone: a profile in which everything else is already right (one from before this rule, or switched on in Chrome's
    // own settings) is written too.
    for (const wrong of [
      (p) => { delete p.credentials_enable_service; }, (p) => { p.credentials_enable_service = true; }, (p) => { delete p.profile.password_manager_enabled; },
      (p) => { p.autofill.profile_enabled = true; }, (p) => { delete p.autofill; }, (p) => { p.browser.custom_chrome_frame = true; }, (p) => { p.profile.exit_type = "Crashed"; },
      (p) => { p.session.restore_on_startup = 1; }, (p) => { delete p.session; },
    ]) {
      const right = prefs(used), before = structuredClone(right);
      wrong(before);
      fs.writeFileSync(path.join(used, "Default", "Preferences"), JSON.stringify(before));
      assert.equal(prepareStreamedProfile(used), true);
      assert.deepEqual(prefs(used), right, String(wrong));
    }
    const file = path.join(used, "Default", "Preferences");
    const untouched = fs.statSync(file, { bigint: true });
    assert.equal(prepareStreamedProfile(used), true);
    assert.equal(fs.statSync(file, { bigint: true }).mtimeNs, untouched.mtimeNs, "all right already: nothing is written");
    const broken = path.join(root, "broken");
    fs.mkdirSync(path.join(broken, "Default"), { recursive: true });
    fs.writeFileSync(path.join(broken, "Default", "Preferences"), "{not json");
    assert.equal(prepareStreamedProfile(broken), false);
    assert.equal(fs.readFileSync(path.join(broken, "Default", "Preferences"), "utf8"), "{not json", "a file that is no JSON stays Chromium's");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("(e) a viewer message: one small JSON object with a type", () => {
  assert.deepEqual(readViewerMessage('{"t":"move","x":1,"y":2}'), { t: "move", x: 1, y: 2 });
  assert.equal(readViewerMessage("[1]"), null);
  assert.equal(readViewerMessage('{"x":1}'), null);
  assert.equal(readViewerMessage("{"), null);
  assert.equal(readViewerMessage(JSON.stringify({ t: "key", key: "x".repeat(MESSAGE_MAX) })), null); // a text: browser-text.test.js
});

// A viewer's socket (browsers.js connOfWs) that records what it gets.
function fakeConn() {
  const texts = [], frames = [];
  return {
    texts, frames,
    send(t) { texts.push(JSON.parse(t)); },
    sendBinary(b) { frames.push({ key: b[0] === 1, au: Buffer.from(b.subarray(9)) }); },
    buffered: () => 0,
    close() {},
    event(name) { return texts.filter((x) => x.event === name).at(-1)?.data; },
  };
}
// Width and height from the SPS of a Baseline stream (pic_width_in_mbs, pic_height_in_map_units, frame cropping) — enough to see
// that the stream follows the window.
function spsSize(au) {
  let i = 0;
  for (; i + 4 < au.length; i++) if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1 && (au[i + 3] & 0x1f) === 7) break;
  const raw = [];
  for (let j = i + 4; j < au.length; j++) {
    if (au[j] === 0 && au[j + 1] === 0 && au[j + 2] === 1) break;
    if (au[j] === 3 && au[j - 1] === 0 && au[j - 2] === 0) continue;
    raw.push(au[j]);
  }
  let bit = 0;
  const u = (n) => { let v = 0; for (let k = 0; k < n; k++) { v = (v << 1) | ((raw[bit >> 3] >> (7 - (bit & 7))) & 1); bit++; } return v; };
  const ue = () => { let z = 0; while (!u(1)) z++; return (1 << z) - 1 + u(z); };
  const profile = u(8); u(16); ue();
  if (profile !== 66) return null;
  ue(); const poc = ue(); if (poc === 0) ue(); else if (poc === 1) return null;
  ue(); u(1);
  const wmb = ue() + 1, hmu = ue() + 1, frameOnly = u(1);
  if (!frameOnly) u(1);
  u(1);
  let crop = [0, 0, 0, 0];
  if (u(1)) crop = [ue(), ue(), ue(), ue()];
  return { w: wmb * 16 - 2 * (crop[0] + crop[1]), h: hmu * 16 * (2 - frameOnly) - 2 * (crop[2] + crop[3]) };
}

// Whether a process with this text in its command line runs (Linux /proc; the test with a display runs only there).
function running(text) {
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    let cmd = "";
    try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "); } catch { continue; }
    if (cmd.includes(text)) return true;
  }
  return false;
}

const PAGE = `<!doctype html><body style="margin:0"><button id="b" style="position:absolute;left:40px;top:40px;width:200px;height:80px"
  onclick="document.title='clicked'">go</button><input id="i" style="position:absolute;left:40px;top:160px;width:300px"></body>`;

test("(f) against real Chromium: hello, key frame first, resize, a click and text through the display, a second viewer", { skip: !CHROMIUM ? "Chromium missing" : false }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-display-"));
  const scopeKey = `test:display:${path.basename(root)}`;
  const web = http.createServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(PAGE); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  let id = "", proc = null;
  const handles = [];
  try {
    const b = await ensureUserBrowser({ scopeKey, profileDir: path.join(root, "profile"), label: "Display", workspaceId: "ws-test" });
    id = b.id;
    const s = getBrowser(id);
    proc = s.proc;
    await waitFor("first tab registered", () => s.tabOrder.length >= 1);
    const one = fakeConn();
    handles.push(await attachDisplay(id, one, { w: 800, h: 600 }));
    const hello = one.event("hello");
    assert.ok(hello, "a hello");
    if (!displayRunner()) {
      t.diagnostic(`no display on ${process.platform}: the browser runs headless, the viewer gets no picture`);
      assert.equal(hello.display, null, "without a display hello says so");
      assert.equal(s.display, null);
      return;
    }
    assert.deepEqual(hello.display, { w: 800, h: 600, scale: DISPLAY_SCALE }, "the window the viewer asked for");
    const first = await waitFor("the first frame", () => one.frames[0]);
    assert.ok(first.key, "the first frame a viewer gets is a key frame");
    assert.deepEqual(spsSize(first.au), { w: 1200, h: 900 }, "the stream is the window times the scale");

    // Navigate and find the button where the page puts it: below Chrome's own bars (outerHeight - innerHeight).
    const tab = s.tabs.get(s.activeTargetId);
    await s.cdp.send("Page.navigate", { url: `http://127.0.0.1:${web.address().port}/` }, tab.sessionId);
    const evalTab = async (e) => (await s.cdp.send("Runtime.evaluate", { expression: e, returnByValue: true }, tab.sessionId)).result?.value;
    await waitFor("page loaded", async () => (await evalTab("document.readyState")) === "complete" && (await evalTab("!!document.getElementById('b')")));
    const top = await evalTab("outerHeight - innerHeight");
    handles[0].input({ t: "move", x: 140, y: top + 80 });
    handles[0].input({ t: "down", x: 140, y: top + 80, b: 0 });
    handles[0].input({ t: "up", x: 140, y: top + 80, b: 0 });
    await waitFor("the click did not reach the button", async () => (await evalTab("document.title")) === "clicked");
    handles[0].input({ t: "down", x: 100, y: top + 170, b: 0 });
    handles[0].input({ t: "up", x: 100, y: top + 170, b: 0 });
    await waitFor("the field has focus", async () => (await evalTab("document.activeElement && document.activeElement.id")) === "i");
    handles[0].input({ t: "text", text: "hello world" });
    await waitFor("typed text in the field", async () => (await evalTab("document.getElementById('i').value")) === "hello world");
    handles[0].input({ t: "text", text: " \u00c4\u00df\u20ac" });
    handles[0].input({ t: "text", text: "!" });
    await waitFor("characters the X keyboard does not have, in order", async () => (await evalTab("document.getElementById('i').value")) === "hello world \u00c4\u00df\u20ac!");

    // A size report: the window and the stream follow.
    const before = one.frames.length;
    handles[0].input({ t: "size", w: 640, h: 480 });
    await waitFor("the display event", () => one.event("display")?.w === 640);
    assert.deepEqual(one.event("display"), { w: 640, h: 480, scale: DISPLAY_SCALE });
    const resized = await waitFor("a key frame in the new size", () => one.frames.slice(before).find((f) => f.key && spsSize(f.au)?.w === 960));
    assert.deepEqual(spsSize(resized.au), { w: 960, h: 720 });
    await waitFor("the window followed", async () => (await evalTab("outerWidth")) === 640);

    // A second viewer joins mid-stream: its first frame is a key frame, at once (the group of pictures as a burst).
    // Not the NEXT key frame of the encoder (that comes anyway within GOP_FRAMES): the one the first viewer already has, sent at once.
    const keyBefore = one.frames.filter((f) => f.key).at(-1);
    const two = fakeConn();
    handles.push(await attachDisplay(id, two));
    assert.ok(two.frames[0]?.key, "the second viewer's first frame is a key frame — at once, from the group of pictures");
    assert.deepEqual(two.frames[0].au, keyBefore.au, "it is the key frame the stream already sent, not a later one");

    // The last viewer leaves: capture and input end with it (nobody pays 30 fps for a browser nobody watches).
    while (handles.length) handles.pop().close();
    assert.equal(s.viewers.size, 0);
    assert.equal(s.capture, null, "no capture without a viewer");
    assert.equal(s.input, null, "no input channel without a viewer");
    await waitFor("ffmpeg on the display ended", () => !running(`${s.display}.0+0,0`));

    // The browser closes: its display (Xvfb, openbox) goes with it — nothing runs on without an owner.
    const display = s.display;
    closeBrowser(id);
    id = "";
    await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    await waitFor("the X server of the display ended", () => !fs.existsSync(`/tmp/.X11-unix/X${display.slice(1)}`));
  } finally {
    for (const h of handles) h?.close();
    if (id) closeBrowser(id);
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
