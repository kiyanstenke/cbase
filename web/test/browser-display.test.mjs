// The full-display stream of the streamed browser on the web (src/lib/browser-display.ts) and its wiring in BrowserPane — without a
// browser. The server runs every streamed browser headful on a virtual display and sends the WHOLE display as H.264 (Annex B) over one
// WebSocket; the viewer decodes with WebCodecs and sends mouse, wheel, keys and text back. Chrome's own interface is in the picture,
// so the pane has no tab or address row of its own any more.
//
// What holds here:
//   (a) the wire: the address (ws/wss, the API base, the box as w/h), text events, `display`, the binary frame layout
//       [flags][f64 LE send time][access unit];
//   (b) Annex B: NAL units behind 3- and 4-byte start codes, the codec string from the SPS (`avc1.` + profile, constraints, level);
//   (c) the decoder sink with a stand-in decoder: configured from the key frame WITHOUT `description`, optimizeForLatency; deltas
//       before the first key frame dropped; a decoder error asks for a key frame and drops deltas until it comes; a new SPS (the
//       window was resized) reconfigures, the same SPS does not; a late image of a replaced decoder is closed, not drawn;
//   (d) input: client position → window CSS pixels through the shown rectangle; the shown size is 1:1 and only scales DOWN; wheel
//       deltas in pixels; the key matrix (printable → text, named keys and shortcuts → key, ⌘V/composition/modifiers → nothing);
//   (e) the close rule: a dropped socket reconnects with a growing, capped pause; one that never opens three times is "gone";
//   (f) bindings that no type error reports: BrowserPane takes all of this from @/lib/browser-display, sends `size` on open and
//       debounced on resize, the wheel natively and non-passive, moves once per animation frame, `keyframe` when the sink asks,
//       `ping` every PING_MS, shows "Agent has control" while held, keeps no tab/address row and no old stream; the settings page
//       no longer reads the removed `/api/browser-stream`; every UI string of the pane has its German pair.
//
// COUNTER-TESTS (one place each, shown red):
//   browser-display.ts codecFrom with `sps[0], sps[1], sps[2]` (the NAL header counted in)   ⇒ (b) red "codec from the SPS"
//   browser-display.ts nalUnits without the 4-byte start code (`codes.push(i)`)              ⇒ (b) red "4-byte start code"
//   browser-display.ts readFrame with getFloat64(1, false)                                    ⇒ (a) red "send time"
//   browser-display.ts displaySink: `waiting = false` dropped from the key-frame branch      ⇒ (c) red "deltas after the key frame"
//   browser-display.ts displaySink: `lose()` replaced by `drop()` in the decoder error      ⇒ (c) red "a decoder error asks for a key frame"
//   browser-display.ts keyMessage: `printable && !shortcut` → `printable && !e.altKey && !shortcut` ⇒ (d) red "Option+L is @"
//   browser-display.ts afterClose: `>=` → `>`                                                 ⇒ (e) red
//   BrowserPane.tsx wheel listener with `{ passive: true }`                                   ⇒ (f) red "the wheel listener"
//   BrowserPane.tsx without the held strip `data-browser-held`                               ⇒ (f) red "Agent has control"
//   BrowserPane.tsx onKeyNeeded without `send({ t: "keyframe" })`                           ⇒ (f) red "request for a key frame"
//   BrowserSettings.tsx reading /api/browser-stream again                                     ⇒ (f) red "the route is gone"
//
// Run:  node --test web/test/browser-display.test.mjs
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
// Without comment lines — a comment that names a call literally would otherwise keep a binding green (chat-bar.test.mjs).
const readCode = (rel) => read(rel).split("\n").filter((z) => !/^\s*(\/\/|\*|\/\*)/.test(z)).join("\n");

// The source is compiled to JS with the local tsc and imported — the real module text is tested, not a replica.
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-display-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "browser-display.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const D = await import(pathToFileURL(path.join(out, "browser-display.js")).href);
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory left behind:", String(e?.message || e).slice(0, 120)); }

// An SPS NAL (type 7) of Baseline 4.0 — profile_idc 0x42, constraints 0xc0, level 0x28 — and a PPS (8) and an IDR slice (5).
const SPS = [0x67, 0x42, 0xc0, 0x28, 0xda, 0x01, 0x40];
const SPS_OTHER = [0x67, 0x42, 0xc0, 0x28, 0xda, 0x02, 0x80]; // the same profile, another size
const PPS = [0x68, 0xce, 0x3c, 0x80];
const IDR = [0x65, 0x88, 0x84, 0x00];
const SLICE = [0x41, 0x9a, 0x02];
const au = (...nals) => Uint8Array.from(nals.flatMap((n, i) => [...(i === 0 ? [0, 0, 0, 1] : [0, 0, 1]), ...n]));
const keyAu = (sps = SPS) => au(sps, PPS, IDR);
const deltaAu = () => au(SLICE);
const frameBytes = (flags, sent, unit) => {
  const buf = new ArrayBuffer(9 + unit.length);
  const v = new DataView(buf);
  v.setUint8(0, flags);
  v.setFloat64(1, sent, true);
  new Uint8Array(buf, 9).set(unit);
  return buf;
};

// ── (a) the wire ──

test("(a) the address: same origin as the API, http → ws, https → wss, the box as w/h (floored), the id encoded", () => {
  assert.equal(D.streamUrl("", "http://app.example.com/coding", "b-1", { w: 800.7, h: 600.2 }), "ws://app.example.com/api/browsers/b-1/stream?w=800&h=600");
  assert.equal(D.streamUrl("", "https://app.example.com/x", "b-1", null), "wss://app.example.com/api/browsers/b-1/stream", "without a measured box no size in the query");
  assert.equal(D.streamUrl("https://api.example.com/base", "http://app.example.com/", "a/b", { w: 0, h: 600 }), "wss://api.example.com/base/api/browsers/a%2Fb/stream", "the API base wins; an empty box is no box");
});

test("(a) text events and display: a missing number is never a guessed size", () => {
  assert.deepEqual(D.readEvent('{"event":"held","data":{"held":true}}'), { event: "held", data: { held: true } });
  assert.deepEqual(D.readEvent('{"event":"gone"}'), { event: "gone", data: {} });
  assert.equal(D.readEvent("not json"), null);
  assert.equal(D.readEvent('{"data":{}}'), null);
  assert.deepEqual(D.readDisplay({ w: 1280, h: 800, scale: 1.5 }), { w: 1280, h: 800, scale: 1.5 });
  assert.deepEqual(D.readDisplay({ w: 1280, h: 800 }), { w: 1280, h: 800, scale: 1 }, "no scale: 1");
  for (const bad of [null, {}, { w: 0, h: 800 }, { w: "1280", h: 800 }, { w: 1280 }]) assert.equal(D.readDisplay(bad), null, JSON.stringify(bad));
});

test("(a) the binary frame: flags bit 0 = key frame, f64 LE send time, the access unit as a view behind it", () => {
  const unit = keyAu();
  const f = D.readFrame(frameBytes(1, 1767225600123.5, unit));
  assert.equal(f.key, true);
  assert.equal(f.sent, 1767225600123.5, "send time");
  assert.deepEqual([...f.au], [...unit]);
  assert.equal(D.readFrame(frameBytes(2, 0, deltaAu())).key, false, "only bit 0 marks a key frame");
  assert.equal(D.readFrame(new ArrayBuffer(9)), null, "a frame without a single access-unit byte");
});

// ── (b) Annex B ──

test("(b) NAL units behind 3- and 4-byte start codes, and the codec from the SPS", () => {
  const nals = D.nalUnits(keyAu());
  assert.deepEqual(nals.map((n) => [...n]), [SPS, PPS, IDR], "4-byte start code first, then 3-byte ones — no trailing zero in a unit");
  const four = Uint8Array.from([0, 0, 0, 1, ...SPS, 0, 0, 0, 1, ...PPS]);
  assert.deepEqual(D.nalUnits(four).map((n) => [...n]), [SPS, PPS], "4-byte start code between units: the 00 belongs to the start code");
  assert.equal(D.codecFrom(keyAu()), "avc1.42c028", "codec from the SPS (profile, constraints, level after the NAL header)");
  assert.equal(D.codecFrom(deltaAu()), null, "a delta carries no SPS");
  assert.deepEqual([...D.spsOf(keyAu(SPS_OTHER))], SPS_OTHER);
});

// ── (c) the decoder sink ──

function standIn() {
  const made = [];
  class Decoder {
    constructor(init) { this.init = init; this.configs = []; this.chunks = []; this.state = "unconfigured"; made.push(this); }
    configure(c) { this.configs.push(c); this.state = "configured"; }
    decode(chunk) { this.chunks.push(chunk); }
    close() { this.state = "closed"; }
  }
  class Chunk { constructor(init) { Object.assign(this, init); } }
  const images = [];
  let asks = 0;
  const sink = D.displaySink({ Decoder, Chunk, onImage: (f) => images.push(f), onKeyNeeded: () => { asks++; } });
  return { sink, made, images, asks: () => asks };
}

test("(c) the key frame configures: codec from the SPS, NO description (Annex B), optimizeForLatency; deltas after the key frame decode", () => {
  const s = standIn();
  assert.equal(s.sink.push({ key: false, au: deltaAu() }), false, "a delta before the first key frame is dropped");
  assert.equal(s.made.length, 0);
  assert.equal(s.asks(), 0, "a joining viewer gets the key frame first — no request at the start");
  assert.equal(s.sink.push({ key: true, au: keyAu() }), true);
  assert.equal(s.made.length, 1);
  const cfg = s.made[0].configs[0];
  assert.equal(cfg.codec, "avc1.42c028");
  assert.equal("description" in cfg, false, "Annex B: configured WITHOUT description");
  assert.equal(cfg.optimizeForLatency, true);
  assert.equal(s.sink.push({ key: false, au: deltaAu() }), true, "deltas after the key frame decode");
  assert.deepEqual(s.made[0].chunks.map((c) => c.type), ["key", "delta"]);
  const ts = s.made[0].chunks.map((c) => c.timestamp);
  assert.ok(ts[1] > ts[0], "timestamps strictly increase");
});

test("(c) still waiting for the first key frame: ask again every KEY_ASK_EVERY dropped deltas", () => {
  const s = standIn();
  for (let i = 0; i < D.KEY_ASK_EVERY - 1; i++) s.sink.push({ key: false, au: deltaAu() });
  assert.equal(s.asks(), 0);
  s.sink.push({ key: false, au: deltaAu() });
  assert.equal(s.asks(), 1, `after ${D.KEY_ASK_EVERY} dropped deltas one request`);
});

test("(c) a decoder error asks for a key frame and drops deltas until it comes — then a fresh decoder", () => {
  const s = standIn();
  s.sink.push({ key: true, au: keyAu() });
  s.made[0].init.error(new Error("decode failed"));
  assert.equal(s.asks(), 1, "a decoder error asks for a key frame");
  assert.equal(s.made[0].state, "closed");
  assert.equal(s.sink.push({ key: false, au: deltaAu() }), false, "a delta without its chain is dropped");
  assert.equal(s.sink.waiting, true);
  assert.equal(s.sink.push({ key: true, au: keyAu() }), true);
  assert.equal(s.made.length, 2, "the key frame starts a fresh decoder");
  assert.equal(s.sink.push({ key: false, au: deltaAu() }), true);
  // A late image of the replaced decoder is not drawn, but closed.
  let closed = false;
  s.made[0].init.output({ close: () => { closed = true; } });
  assert.equal(s.images.length, 0, "an image of the old decoder is not drawn");
  assert.equal(closed, true, "… but closed");
  s.made[1].init.output({ close() {} });
  assert.equal(s.images.length, 1);
});

test("(c) a new SPS (the window was resized) reconfigures; the same SPS keeps the decoder", () => {
  const s = standIn();
  s.sink.push({ key: true, au: keyAu() });
  s.sink.push({ key: true, au: keyAu() });
  assert.equal(s.made.length, 1, "the same SPS: no new decoder");
  s.sink.push({ key: true, au: keyAu(SPS_OTHER) });
  assert.equal(s.made.length, 2, "another SPS: a new decoder");
  assert.equal(s.made[0].state, "closed", "the old decoder is closed");
});

// ── (d) input ──

test("(d) client position → window CSS pixels through the shown rectangle, clamped to the window", () => {
  const rect = { left: 100, top: 50, width: 640, height: 400 };
  const d = { w: 1280, h: 800 };
  assert.deepEqual(D.toWindow({ clientX: 100, clientY: 50 }, rect, d), { x: 0, y: 0 });
  assert.deepEqual(D.toWindow({ clientX: 420, clientY: 250 }, rect, d), { x: 640, y: 400 }, "half the shown size is half the window");
  assert.deepEqual(D.toWindow({ clientX: 2000, clientY: -5 }, rect, d), { x: 1280, y: 0 }, "outside: clamped (a drag past the edge)");
  assert.deepEqual(D.toWindow({ clientX: 101.37, clientY: 50 }, { left: 100, top: 50, width: 1280, height: 800 }, d), { x: 1.4, y: 0 }, "one decimal");
});

test("(d) the shown size is the window 1:1 — only scaled DOWN when it is larger than the box", () => {
  assert.deepEqual(D.shownSize({ w: 800, h: 600 }, { w: 800, h: 600 }), { w: 800, h: 600 });
  assert.deepEqual(D.shownSize({ w: 800, h: 600 }, { w: 1000, h: 900 }), { w: 800, h: 600 }, "never scaled up");
  assert.deepEqual(D.shownSize({ w: 320, h: 240 }, { w: 280, h: 600 }), { w: 280, h: 210 }, "the server's minimum in a narrow bar: scaled down, aspect kept");
  assert.deepEqual(D.shownSize({ w: 800, h: 600 }, null), { w: 800, h: 600 });
});

test("(d) wheel deltas in CSS pixels, DOM sign kept", () => {
  assert.deepEqual(D.wheelPixels({ deltaX: 3, deltaY: -40, deltaMode: 0 }, 800), { dx: 3, dy: -40 });
  assert.deepEqual(D.wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 800), { dx: 0, dy: 48 }, "lines × 16");
  assert.deepEqual(D.wheelPixels({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800), { dx: 0, dy: 800 }, "pages × the page height");
});

test("(d) the key matrix: printable → text, named keys and shortcuts → key, ⌘V / composition / modifiers alone → nothing", () => {
  const k = (key, mods = {}, code = "") => D.keyMessage({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  assert.deepEqual(k("a"), { t: "text", text: "a" });
  assert.deepEqual(k("A", { shiftKey: true }), { t: "text", text: "A" });
  assert.deepEqual(k(" "), { t: "text", text: " " });
  assert.deepEqual(k("😀"), { t: "text", text: "😀" }, "one character of two UTF-16 units");
  assert.deepEqual(k("@", { altKey: true }, "KeyL"), { t: "text", text: "@" }, "Option+L is @ on a German Mac — a character, not a shortcut");
  assert.deepEqual(k("€", { ctrlKey: true, altKey: true, altGraph: true }, "KeyE"), { t: "text", text: "€" }, "AltGr arrives as Ctrl+Alt on Windows");
  assert.deepEqual(k("Enter", {}, "Enter"), { t: "key", key: "Enter", code: "Enter", ctrl: false, alt: false, shift: false, meta: false });
  assert.deepEqual(k("Tab", { shiftKey: true }, "Tab"), { t: "key", key: "Tab", code: "Tab", ctrl: false, alt: false, shift: true, meta: false });
  for (const named of ["Backspace", "Escape", "ArrowLeft", "Delete", "Home", "End", "PageUp", "PageDown", "F5"]) assert.equal(k(named).t, "key", named);
  assert.deepEqual(k("c", { metaKey: true }, "KeyC"), { t: "key", key: "c", code: "KeyC", ctrl: false, alt: false, shift: false, meta: true });
  assert.deepEqual(k("a", { ctrlKey: true }, "KeyA"), { t: "key", key: "a", code: "KeyA", ctrl: true, alt: false, shift: false, meta: false });
  assert.equal(k("v", { metaKey: true }), null, "⌘V: the paste event carries the local clipboard as text");
  assert.equal(k("V", { ctrlKey: true, shiftKey: true }), null, "Ctrl+Shift+V too");
  for (const silent of ["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead", "Process", "Unidentified", ""]) assert.equal(k(silent), null, `"${silent}"`);
  assert.equal(k("a", { isComposing: true }), null, "inside a composition the IME has the key (compositionend sends the text)");
});

// ── (e) the close rule ──

test("(e) a dropped socket reconnects with a growing pause capped at 5 s; three failed connects in a row are gone", () => {
  const delays = [0, 1, 2, 3, 4, 5, 9].map((n) => D.afterClose(0, n).delay);
  assert.deepEqual(delays, [250, 500, 1000, 2000, 4000, 5000, 5000]);
  assert.equal(D.afterClose(D.CONNECT_FAILURES_MAX - 1, 2).action, "retry");
  assert.deepEqual(D.afterClose(D.CONNECT_FAILURES_MAX, 3), { action: "gone" });
  assert.equal(D.CONNECT_FAILURES_MAX, 3);
  // A pane that was connected before gets longer: a network that is away for a moment is no closed browser.
  assert.equal(D.afterClose(D.CONNECT_FAILURES_MAX, 3, true).action, "retry");
  assert.deepEqual(D.afterClose(D.RECONNECT_FAILURES_MAX, 8, true), { action: "gone" });
});

// ── (f) bindings by path ──

test("(f) BrowserPane takes the stream from @/lib/browser-display and drives it as the protocol says", () => {
  const pane = readCode("src/components/BrowserPane.tsx");
  const imp = /import\s*\{([^}]*)\}\s*from\s*"@\/lib\/browser-display"/.exec(pane);
  assert.ok(imp, "BrowserPane.tsx does not import from @/lib/browser-display");
  for (const name of ["streamUrl", "readEvent", "readFrame", "readDisplay", "displaySink", "toWindow", "shownSize", "wheelPixels", "keyMessage", "afterClose", "SIZE_DEBOUNCE_MS", "PING_MS", "SILENT_PINGS_MAX"]) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(imp[1]), `BrowserPane.tsx does not import ${name} — a replica would drift`);
  }
  assert.match(pane, /new WebSocket\(streamUrl\(API_BASE, window\.location\.href, browserId, boxRef\.current\)\)/, "the socket does not go to streamUrl with the API base and the box");
  assert.match(pane, /ws\.binaryType = "arraybuffer";/);
  // size: on open and debounced on resize — the server fits the window to the box.
  assert.match(pane, /ws\.onopen = \(\) => \{[\s\S]*?sendSize\(boxRef\.current\);/, "the socket does not send its size on open");
  assert.match(pane, /new ResizeObserver\(measure\)/, "the box is not observed");
  assert.match(pane, /setTimeout\(\(\) => \{ timer = null; sendSize\(boxRef\.current\); \}, SIZE_DEBOUNCE_MS\)/, "a resize does not send size debounced");
  assert.match(pane, /send\(\{ t: "size", w: b\.w, h: b\.h \}\)/);
  // keyframe when the sink asks; ping on its beat.
  assert.match(pane, /onKeyNeeded: \(\) => \{ send\(\{ t: "keyframe" \}\); \}/, "the sink's request for a key frame does not reach the server");
  assert.match(pane, /clock\.every\(PING_MS, \(\) => \{[\s\S]*?send\(\{ t: "ping", c: Date\.now\(\) \}\);\s*\}\)/); // executed in browser-line.test.mjs
  // The wheel: native and non-passive (React's is passive — the page around would scroll along), summed per frame.
  assert.match(pane, /canvasEl\.addEventListener\("wheel", wheel, \{ passive: false \}\)/, "the wheel listener is not native and non-passive");
  assert.match(pane, /send\(\{ t: "wheel", \.\.\.s \}\)/);
  // Moves once per animation frame; a press, a release, a key send a waiting move first.
  assert.match(pane, /if \(!rafRef\.current\) rafRef\.current = requestAnimationFrame\(/, "moves are not coalesced per animation frame");
  for (const ev of ["down", "up"]) assert.match(pane, new RegExp(`flushMove\\(\\);\\s*send\\(\\{ t: "${ev}", x: p\\.x, y: p\\.y, b: e\\.button \\}\\)`), `${ev} does not flush the waiting move first`);
  assert.match(pane, /setPointerCapture\(e\.pointerId\)/, "a press does not capture the pointer — the release outside the picture would be lost");
  // Keys only while the keyboard target has the focus; IME and paste through it.
  assert.match(pane, /<textarea[\s\S]*?onKeyDown=\{onKeyDown\}[\s\S]*?onCompositionEnd=\{onCompositionEnd\}[\s\S]*?onPaste=\{onPaste\}/, "the keyboard target does not carry keydown, compositionend and paste");
  assert.match(pane, /send\(\{ t: "text", text: e\.data \}\)/, "compositionend does not send its text");
  assert.match(pane, /const msg = pasteMessage\(text\);\s*if \(msg\) send\(msg\);\s*setCut\(text && !msg \? \{ n: text\.length, max: TEXT_MAX \} : null\);/, "paste does not send its text, or says nothing when it cannot");
  assert.match(pane, /m\.event === "textCut"[\s\S]*?setCut\(\{ max: d\.max \}\)/, "the server's word that a text arrived only in part is not heard");
  // The held strip.
  assert.match(pane, /\{held && \([\s\S]*?data-browser-held[\s\S]*?\{t\("Agent has control"\)\}/, "no \"Agent has control\" strip while held");
  assert.match(pane, /m\.event === "held"[\s\S]*?setHeld\(d\.held === true\)/);
});

// Sabotage: pasteMessage without the length ⇒ red; without `paste: true` ⇒ red; one of the three numbers changed alone ⇒ red.
test("(e) a paste goes as one, marked, up to the length the server takes; a longer one is not sent, and both clients say so", async () => {
  const { TEXT_MAX } = D;
  assert.deepEqual(D.pasteMessage("a\nb"), { t: "text", text: "a\nb", paste: true });
  assert.equal(D.pasteMessage("x".repeat(TEXT_MAX)).text.length, TEXT_MAX);
  for (const no of ["", "x".repeat(TEXT_MAX + 1)]) assert.equal(D.pasteMessage(no), null);
  const number = (file, pattern) => Number(pattern.exec(read(file))?.[1].replaceAll("_", ""));
  assert.equal(number("../server/backend/electron/server/browsers.js", /export const TEXT_MAX = ([\d_]+);/), TEXT_MAX, "server and web differ");
  assert.equal(number("../mobile/CbaseMobile/Code/BrowserDisplayView.swift", /static let textMax = ([\d_]+)/), TEXT_MAX, "server and iOS differ");
  const ios = read("../mobile/CbaseMobile/Code/BrowserPane.swift");
  assert.match(ios, /text\.utf16\.count[\s\S]*?told\.say\(n > BrowserInput\.textMax[\s\S]*?if n > BrowserInput\.textMax \{ return \}/, "iOS sends what the server drops, or says nothing");
  assert.match(ios, /case "textCut":[\s\S]*?told\.say\(/);
  assert.match(ios, /ToldLine\(told: model\.told\)\.padding/, "nobody sees it in the pane");
  assert.match(read("../mobile/CbaseMobile/Code/BrowserDisplayView.swift"), /onInput\?\(\.text\(text, paste: true\)\)/, "\u2318V on iOS is no paste");
});

test("(f) the old stream is gone: no tab or address row, no frames/ack/video mode, no old modules — and the settings no longer read /api/browser-stream", () => {
  const pane = readCode("src/components/BrowserPane.tsx");
  for (const old of ["/act", "/input", "setSelTab", "data-browser-agent-tab", "selectTab", "EventSource", "image/jpeg", "devtools/", "ackRef", "browser-stream\")"]) {
    assert.ok(!pane.includes(old), `BrowserPane.tsx still carries "${old}" — Chrome's own interface is in the picture now`);
  }
  const lib = path.join(webDir, "src", "lib");
  for (const gone of ["browser-wire.ts", "browser-video.ts", "browser-source.ts", "browser-surface.ts"]) {
    assert.ok(!fs.existsSync(path.join(lib, gone)), `src/lib/${gone} is back — it served only the old stream`);
  }
  const settings = readCode("src/components/settings/BrowserSettings.tsx");
  assert.ok(!settings.includes("/api/browser-stream"), "BrowserSettings still reads or writes /api/browser-stream (the route is gone)");
  assert.ok(!settings.includes('t("Stream format")'), "BrowserSettings still shows the \"Stream format\" row");
  assert.ok(settings.includes("/api/browser-background"), "the background row went with it");
});

test("(f) every UI string of the streamed pane has its German pair", (t) => {
  const pane = read("src/components/BrowserPane.tsx");
  const i18n = read("src/lib/i18n-de.ts");
  const strings = [...pane.matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)].map((m) => m[1]);
  assert.ok(strings.length >= 5, "no t(\"…\") found in BrowserPane.tsx — the anchor grips at nothing");
  t.diagnostic(`strings checked: ${strings.length}`);
  for (const s of strings) assert.ok(i18n.includes(`  "${s}":`), `i18n-de.ts has no pair for "${s}"`);
});
