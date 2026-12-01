// The web side of the browser's video mode: src/lib/browser-video.ts (the WebCodecs decoder sink), its wiring in BrowserPane and
// the "Stream format" choice in the browser settings.
//
// Checked: (a) the sink with a stand-in decoder: configure gets the codec and the avcC bytes, a delta frame before the key frame is
// not decoded and asks ONCE for a key frame, images come out with their headers in order, a new configuration drops a late image of
// the old decoder, a decoder error reports once (→ the caller asks for JPEG), close() ends it; `videoDecodable` needs both WebCodecs
// classes; (b) the address asks for video only when told; (c) BrowserPane asks for video only where WebCodecs exist, sends the
// controls over the wire, does not ack duplicates, hands EVERY video frame to the decoder (the tab filter is at the drawing);
// (d) the settings page reads and writes /api/browser-stream with both modes, and every new string has its German pair.
//
// Counter-tests: `waitingKey = false` removed or the key-frame wait skipped (decode deltas before the key) ⇒ (a) "before the key" red; `askedKey` removed ⇒ (a) "once"
// red; the `dec === mine.d` check in output removed ⇒ (a) "late image" red;
// `if (video)` in streamUrl removed ⇒ (b) red; BrowserPane acking duplicates ⇒ (c) red.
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

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-video-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "browser-video.ts"), path.join(webDir, "src", "lib", "browser-wire.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom",
], { stdio: "pipe" });
const video = await import(pathToFileURL(path.join(out, "browser-video.js")).href);
const wire = await import(pathToFileURL(path.join(out, "browser-wire.js")).href);
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory left behind:", String(e?.message || e).slice(0, 120)); }

// A stand-in VideoDecoder: records configure/decode; the test drives output and error by hand.
function rig() {
  const made = [];
  class Decoder {
    constructor(init) { this.init = init; this.chunks = []; this.closed = false; made.push(this); }
    configure(c) { this.config = c; }
    decode(chunk) { if (this.throwOnDecode) throw new Error("bad chunk"); this.chunks.push(chunk); }
    close() { this.closed = true; }
    emit(name) { const f = { name, closed: false, close() { this.closed = true; } }; this.init.output(f); return f; }
  }
  class Chunk { constructor(init) { Object.assign(this, init); } }
  const ev = { images: [], keys: 0, fails: [] };
  const sink = video.videoSink({
    Decoder, Chunk,
    onImage: (frame, header) => ev.images.push({ frame: frame.name, seq: header.seq }),
    onKeyNeeded: () => { ev.keys++; },
    onFail: (r) => ev.fails.push(r),
  });
  return { made, ev, sink };
}
const AVCC = Buffer.from([1, 0x42, 0xc0, 0x1f, 0xff]).toString("base64");
const h = (seq, key = false) => ({ tab: "T", seq, w: 400, h: 300, v: 1, key });

test("(a) sink: configure, key frame first, images in order with their headers", () => {
  const { made, ev, sink } = rig();
  assert.equal(sink.push(h(1, true), new Uint8Array([1])), false, "decoded without a configuration");
  sink.config({ codec: "avc1.42C01F", description: AVCC });
  const d = made[0];
  assert.equal(d.config.codec, "avc1.42C01F");
  assert.deepEqual([...d.config.description], [1, 0x42, 0xc0, 0x1f, 0xff]);
  // A delta before the key frame: not decoded, ONE request for a key frame however many deltas come.
  assert.equal(sink.push(h(1), new Uint8Array([2])), false, "a delta before the key frame was decoded");
  sink.push(h(2), new Uint8Array([3]));
  assert.equal(ev.keys, 1, "the key frame was not asked for once");
  assert.equal(d.chunks.length, 0);
  // A lost request: after KEY_ASK_EVERY dropped deltas it asks again, not before.
  for (let i = 0; i < video.KEY_ASK_EVERY - 2; i++) sink.push(h(2), new Uint8Array([3]));
  assert.equal(ev.keys, 1, "asked again too early");
  sink.push(h(2), new Uint8Array([3]));
  assert.equal(ev.keys, 2, "a lost key-frame request is never repeated");
  assert.equal(sink.configured, true);
  assert.equal(sink.push(h(3, true), new Uint8Array([4])), true);
  assert.equal(sink.push(h(4), new Uint8Array([5])), true);
  assert.deepEqual(d.chunks.map((c) => c.type), ["key", "delta"]);
  assert.ok(d.chunks[1].timestamp > d.chunks[0].timestamp, "timestamps do not rise");
  d.emit("a");
  d.emit("b");
  assert.deepEqual(ev.images, [{ frame: "a", seq: 3 }, { frame: "b", seq: 4 }]);
});

test("(a) sink: a new configuration drops the old decoder's late image; an error reports once; close ends it", () => {
  const { made, ev, sink } = rig();
  sink.config({ codec: "avc1.42C01F", description: AVCC });
  sink.push(h(1, true), new Uint8Array([1]));
  sink.config({ codec: "avc1.42C01F", description: AVCC });
  assert.equal(made[0].closed, true, "the old decoder stays open");
  // The new decoder waits for its own key frame again.
  assert.equal(sink.push(h(2), new Uint8Array([2])), false);
  assert.equal(ev.keys, 1);
  sink.push(h(3, true), new Uint8Array([3]));
  // Now a header waits for the NEW decoder's image — the old one's late image must not take it.
  const late = made[0].emit("late");
  assert.equal(late.closed, true, "a late image was not closed");
  assert.deepEqual(ev.images, [], "a late image of the old decoder was drawn");
  made[1].emit("fresh");
  assert.deepEqual(ev.images, [{ frame: "fresh", seq: 3 }], "the new decoder's image lost its header");
  made[1].init.error(new Error("broken"));
  made[1].init.error(new Error("again"));
  assert.equal(ev.fails.length, 1, "the error was reported more than once");
  assert.match(ev.fails[0], /decode: broken/);
  assert.equal(sink.failed, true);
  assert.equal(sink.push(h(4, true), new Uint8Array([4])), false, "a failed sink decodes on");

  const second = rig();
  second.sink.config({ codec: "avc1.42C01F", description: AVCC });
  second.made[0].throwOnDecode = true;
  assert.equal(second.sink.push(h(1, true), new Uint8Array([1])), false);
  assert.equal(second.ev.fails.length, 1);
  const third = rig();
  third.sink.config({ codec: "avc1.42C01F", description: AVCC });
  third.sink.close();
  assert.equal(third.made[0].closed, true);
  assert.equal(third.sink.push(h(1, true), new Uint8Array([1])), false);
  assert.equal(third.ev.fails.length, 0, "close() is not a failure");

  assert.equal(video.videoDecodable({ VideoDecoder: class {}, EncodedVideoChunk: class {} }), true);
  assert.equal(video.videoDecodable({ VideoDecoder: class {} }), false);
  assert.equal(video.videoDecodable({}), false);
});

test("(b) the address asks for video only when told", () => {
  assert.equal(new URL(wire.streamUrl("", "https://x.test/c", "B", "T", false, true)).searchParams.get("video"), "1");
  assert.equal(new URL(wire.streamUrl("", "https://x.test/c", "B", "T", false)).searchParams.has("video"), false);
});

test("(c) BrowserPane: video only with WebCodecs, controls over the wire, no ack for duplicates, every video frame to the decoder", () => {
  const pane = fs.readFileSync(path.join(webDir, "src", "components", "BrowserPane.tsx"), "utf8");
  assert.ok(/const canVideo = videoDecodable\(\)/.test(pane), "video is asked for without checking WebCodecs");
  assert.ok(/streamUrl\(API_BASE, window\.location\.href, browserId, selTab, measure, canVideo\)/.test(pane), "the address does not carry the video wish");
  assert.ok(/events:\s*\[\{\s*t:\s*"video",\s*v:\s*vid,\s*action\s*\}\]/.test(pane), "the video controls do not go over the wire");
  assert.ok(/if \(d\.seq && vidRef\.current && !d\.dup\) ack\(d\.seq\)/.test(pane), "duplicates are acknowledged");
  const v1 = pane.indexOf("if (d.v === 1)");
  const tabFilter = pane.indexOf("if (selRef.current && d.tab !== selRef.current) return; // frame of an old tab");
  assert.ok(v1 > 0 && tabFilter > v1, "the tab filter drops video frames before the decoder (a gap breaks the chain)");
  assert.ok(/es\.addEventListener\("video"/.test(pane), "the video event is not handled");
  assert.ok(/onFail: \(\) => videoControl\("off"\)/.test(pane) && /onKeyNeeded: \(\) => videoControl\("keyframe"\)/.test(pane));
  assert.ok(/if \(sink && !sink\.configured\) \{ sinkEnd\(\); videoControl\("off"\); \}/.test(pane), "no way back to JPEG when the configuration never comes");
});

test("(d) settings: /api/browser-stream read and written, both modes, German pairs", () => {
  const page = fs.readFileSync(path.join(webDir, "src", "components", "settings", "BrowserSettings.tsx"), "utf8");
  assert.ok(/api<StreamSetting>\("\/api\/browser-stream"\)/.test(page), "the setting is not read");
  assert.ok(/"\/api\/browser-stream", \{ method: "PUT"/.test(page), "the setting is not written");
  assert.ok(/key: "frames"/.test(page) && /key: "video"/.test(page));
  const de = fs.readFileSync(path.join(webDir, "src", "lib", "i18n-de.ts"), "utf8");
  for (const s of ["Stream format", "Single images", "Video", "The setting could not be loaded or saved."]) assert.ok(de.includes(`"${s}":`), `no German pair for "${s}"`);
});
