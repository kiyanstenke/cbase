// The video mode of the streamed browser (browser-video.js, wired in browsers.js, setting browser-stream-setting.js).
//
// Checked: (a) the pure parts — the streaming FLV reader (a tag split over pushes, a stream that is not FLV), the video tag
// (config / key / delta / not H.264), the codec string from avcC, the multipart part and the JPEG size; (b) the slots: at most
// VIDEO_STREAMS_MAX, a slot given back twice counts once; (c) the setting: default "frames", unknown values stay frames, an unknown
// mode is refused and writes nothing; (d) a REAL ffmpeg encoder: the decoder configuration comes before the first frame (Baseline,
// "avc1.42…"), the first frame is a key frame and carries its header back, ONE image alone arrives (the duplicate pushes it out of
// ffmpeg — without it the image waits for the next one), a new size restarts with a new configuration and a key frame, keyFrame()
// starts a new key frame after deltas, a missing ffmpeg reports one error; (e) REAL Chromium over the WebSocket wire with the
// setting on "video": hello says `video.on`, the configuration comes before the first video frame, the frames are `v: 1` with the
// tab's header, the first a key frame, the frames decode (ffmpeg reads the stream back), "keyframe" brings a key frame, "off"
// switches back to JPEG with the event `video: off`; setting "frames" ⇒ `{ on: false, reason: "off" }` and JPEG; a client that
// did not ask ⇒ no `video` in hello; every slot taken ⇒ "busy"; no ffmpeg ⇒ "ffmpeg".
//
// Also: the wire header of an encoded frame restamps a measured tb on output (a); the measured encoder setting (a);
// a still ffmpeg (alive, no output) reports a stall by time and by count; while a video viewer scrolls, the tab and its cast go
// smooth, and the encoder scales the smaller images up (no encoder restart).
//
// Counter-tests (which sabotage turns which test red): the stall timer or the QUEUE_MAX check removed ⇒ (d) "stall" red; the stall
// armed for ONE waiting image (`queue.length > 1` → `queue.length`) ⇒ (d) "one held image" red; castStage pinning sharp for ANY
// video viewer ⇒ (e) "smaller JPEG" waits forever; a frame without its image skipped (`continue`) ⇒ (d) "out of step" red;
// keyFrame() without the KEY_MIN_MS check ⇒ (d) "right after the start" red; onError called inside fail() ⇒ (d) "inside feed()"
// red; feedable without the end-marker check ⇒ (a) red; castStage pinning sharp for video-only tabs (the former rule) or
// ignoring videoOnly ⇒ (e) "video cast" red; videoWireHeader keeping the feed-time tb ⇒ (a) red; fitsEncoder accepting only the
// exact size ⇒ (d) "smaller image … restarted" red and (e) a new configuration
// while scrolling; fitsEncoder without the aspect check ⇒ (d) "another aspect" red; `-noautoscale` in FFMPEG_ARGS
// ⇒ (d) "the smaller image broke the encoder"; the duplicate push removed (`dupTimer = setTimeout`
// deleted) ⇒ (d) "one image" waits forever (the test timeout); the size check in feed removed ⇒ (d) "new size" red (no new
// config); keyFrame() without `start(dims)` ⇒ (d) "keyFrame" red; `if (streams >= VIDEO_STREAMS_MAX)` removed ⇒ (b) and (e) "busy"
// red; browserStreamMode returning the stored value unchecked ⇒ (c) red; `video && res.binary ? videoOn` → always videoOn ⇒ (e)
// "did not ask" red; `if (v.video)` branch in sendFrame removed ⇒ (e) red (JPEG instead of v: 1); videoControl ignoring "off" ⇒
// (e) "off" red.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";

import {
  FFMPEG_ARGS, KEY_MIN_MS, QUEUE_MAX, VIDEO_STREAMS_MAX, codecString, videoWireHeader, feedable, createVideoEncoder, flvReader, jpegDims, mpjpegPart, takeVideoSlot, videoStreamsOpen, videoTag,
} from "../electron/server/browser-video.js";
import { BROWSER_STREAM_DEFAULT, BROWSER_STREAM_SETTING, browserStreamMode, setBrowserStreamMode } from "../electron/server/browser-stream-setting.js";
import { resolveFfmpeg } from "../electron/server/ffmpeg-path.js";
import * as store from "../electron/server/store.js";
import { act, attachBrowserDevtools, closeBrowser, ensureUserBrowser, getBrowser, resolveChromium } from "../electron/server/browsers.js";

const CHROMIUM = resolveChromium();
const FFMPEG = resolveFfmpeg();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-video-store-"));
store.initStore(dataDir);
test.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* the test's verdict stands */ } });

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

// FLV pieces by hand: header (9 bytes + PreviousTagSize0) and one tag.
const flvHeader = () => Buffer.concat([Buffer.from("FLV"), Buffer.from([1, 1, 0, 0, 0, 9]), Buffer.alloc(4)]);
function flvTag(type, data) {
  const h = Buffer.alloc(11);
  h[0] = type;
  h.writeUIntBE(data.length, 1, 3);
  const prev = Buffer.alloc(4);
  prev.writeUInt32BE(11 + data.length);
  return Buffer.concat([h, data, prev]);
}

test("(a) FLV reader, video tag, codec string, multipart part, JPEG size", () => {
  const cfg = Buffer.from([0x17, 0, 0, 0, 0, 1, 0x42, 0xc0, 0x1f, 0xff]);
  const key = Buffer.from([0x17, 1, 0, 0, 0, 0, 0, 0, 2, 0x65, 0x88]);
  const delta = Buffer.from([0x27, 1, 0, 0, 0, 0, 0, 0, 2, 0x41, 0x9a]);
  const stream = Buffer.concat([flvHeader(), flvTag(9, cfg), flvTag(9, key), flvTag(8, Buffer.from([1, 2, 3])), flvTag(9, delta)]);
  // Byte by byte: no tag gets lost or doubled across pushes.
  const r = flvReader();
  const tags = [];
  for (let i = 0; i < stream.length; i++) tags.push(...r.push(stream.subarray(i, i + 1)));
  assert.deepEqual(tags.map((x) => x.type), [9, 9, 8, 9]);
  assert.deepEqual(videoTag(tags[0].data), { kind: "config", avcC: cfg.subarray(5) });
  assert.deepEqual(videoTag(tags[1].data), { kind: "frame", key: true, data: key.subarray(5) });
  assert.equal(videoTag(tags[3].data).key, false);
  assert.equal(videoTag(Buffer.from([0x12, 1, 0, 0, 0, 9])), null, "not H.264");
  assert.equal(videoTag(Buffer.from([0x17, 2, 0, 0, 0])), null, "end of sequence");
  assert.equal(videoTag(Buffer.from([0x97, 1, 0, 0, 0, 9])), null, "enhanced FLV");
  assert.throws(() => flvReader().push(Buffer.from("NOTFLV-and-more-bytes")), /not an FLV/);
  assert.equal(codecString(cfg.subarray(5)), "avc1.42C01F");
  assert.equal(codecString(Buffer.from([1])), "");
  // The wire header of an encoded frame: a measured tb is stamped when the frame LEAVES the encoder (the live measurement then shows
  // the encoder's time inside B); an unmeasured header gets no tb.
  const measured = videoWireHeader({ tab: "t", seq: 3, tc: 1, tr: 2, tb: 5 }, { key: false, dup: false }, 40);
  assert.deepEqual(measured, { tab: "t", seq: 3, tc: 1, tr: 2, tb: 40, v: 1, key: false });
  assert.deepEqual(videoWireHeader({ tab: "t", seq: 3 }, { key: true, dup: true }, 40), { tab: "t", seq: 3, v: 1, key: true, dup: 1 });
  // The encoder setting chosen by measurement (browser-video.js): superfast crf 24, Baseline (the codec check in (d) holds it).
  const arg = (k) => FFMPEG_ARGS[FFMPEG_ARGS.lastIndexOf(k) + 1];
  assert.equal(arg("-preset"), "superfast");
  assert.equal(arg("-crf"), "24");
  assert.equal(arg("-profile:v"), "baseline");
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.equal(mpjpegPart(jpeg, true).toString("latin1"), `--ffmpeg\r\nContent-Type: image/jpeg\r\nContent-Length: 4\r\n\r\n${jpeg.toString("latin1")}\r\n--ffmpeg\r\n`);
  assert.ok(!mpjpegPart(jpeg, false).toString("latin1").startsWith("--ffmpeg"), "the boundary before a later part is the earlier part's end");
  // A minimal SOF0 after an APP0 segment: height 240, width 320.
  const sof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 240, 1, 64, 3, 0, 0, 0, 0, 0]);
  assert.deepEqual(jpegDims(sof), { w: 320, h: 240 });
  // Fed only whole: start and end marker and a size.
  const whole = Buffer.concat([sof, Buffer.from([0xff, 0xd9])]);
  assert.equal(feedable(whole), true);
  assert.equal(feedable(sof), false, "a JPEG without its end marker is fed");
  assert.equal(feedable(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), false, "a JPEG without a size is fed");
  assert.equal(feedable(null), false);
  assert.equal(jpegDims(Buffer.from([0xff, 0xd8, 0, 0])), null);
});

test("(b) at most VIDEO_STREAMS_MAX slots; a slot given back twice counts once", () => {
  const start = videoStreamsOpen();
  const taken = [];
  for (;;) { const s = takeVideoSlot(); if (!s) break; taken.push(s); }
  assert.equal(start + taken.length, VIDEO_STREAMS_MAX);
  assert.equal(takeVideoSlot(), null);
  taken[0]();
  taken[0]();
  assert.equal(videoStreamsOpen(), VIDEO_STREAMS_MAX - 1, "a double give-back freed two slots");
  for (const s of taken) s();
  assert.equal(videoStreamsOpen(), start);
});

test("(c) the setting: default frames, unknown stored value stays frames, unknown mode refused", () => {
  assert.equal(BROWSER_STREAM_DEFAULT, "frames");
  assert.equal(browserStreamMode(), "frames");
  store.setSetting(BROWSER_STREAM_SETTING, "hevc");
  assert.equal(browserStreamMode(), "frames", "an unknown stored value became the mode");
  assert.equal(setBrowserStreamMode("video"), "video");
  assert.equal(browserStreamMode(), "video");
  assert.equal(setBrowserStreamMode("4k"), null);
  assert.equal(browserStreamMode(), "video", "a refused mode wrote something");
  assert.equal(setBrowserStreamMode("frames"), "frames");
});

// Test images from ffmpeg's test source: `n` JPEGs of one size, each a different picture.
function jpegs(size, n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-video-jpeg-"));
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=${size}:rate=10`, "-frames:v", String(n), "-q:v", "4", path.join(dir, "f%02d.jpg")]);
  assert.equal(r.status, 0, String(r.stderr));
  const out = fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f)));
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

function recorder(opts = {}) {
  const ev = [];
  const enc = createVideoEncoder({
    ffmpeg: FFMPEG,
    onConfig: (c) => ev.push({ kind: "config", ...c }),
    onFrame: (header, f) => ev.push({ kind: "frame", header, ...f }),
    onError: (reason) => ev.push({ kind: "error", reason }),
    ...opts,
  });
  return { enc, ev, frames: () => ev.filter((e) => e.kind === "frame"), configs: () => ev.filter((e) => e.kind === "config") };
}

test("(d) real ffmpeg: config first, key frame first with its header, one image alone arrives", { skip: !FFMPEG ? "ffmpeg missing" : false }, async () => {
  const [a] = jpegs("320x240", 1);
  const { enc, ev, frames } = recorder();
  try {
    assert.equal(enc.feed(a, { tab: "T", seq: 1, w: 320, h: 240 }), true);
    // ONE image and nothing after it: only the duplicate push gets it out of ffmpeg.
    await waitFor("the single image encoded", () => frames().length >= 1);
    assert.equal(ev[0].kind, "config", "a frame came before the decoder configuration");
    assert.match(ev[0].codec, /^avc1\.42/, "not Baseline");
    assert.ok(Buffer.isBuffer(ev[0].description) && ev[0].description[0] === 1, "the description is no avcC record");
    const f = frames()[0];
    assert.deepEqual(f.header, { tab: "T", seq: 1, w: 320, h: 240 });
    assert.equal(f.key, true);
    assert.equal(f.dup, false, "the real image came back as a duplicate");
    assert.equal(enc.feed(Buffer.from("no jpeg"), { seq: 2 }), false);
    assert.ok(!ev.some((e) => e.kind === "error"), "an image ffmpeg holds on a still page counted as a stall");
  } finally {
    enc.close();
  }
});

test("(d) real ffmpeg: new size ⇒ new config and key frame; a smaller image of the same view is scaled, no restart; keyFrame() after deltas; missing ffmpeg ⇒ one error", { skip: !FFMPEG ? "ffmpeg missing" : false }, async () => {
  const small = jpegs("320x240", 4);
  const [big] = jpegs("480x360", 1);
  let now = 0;
  let spawns = 0;
  const { enc, frames, configs, ev } = recorder({ clock: () => now, spawnImpl: (...a) => { spawns++; return spawn(...a); } });
  try {
    let seq = 0;
    for (const j of small) {
      enc.feed(j, { tab: "T", seq: ++seq, w: 320, h: 240 });
      await waitFor(`image ${seq}`, () => frames().some((f) => f.header.seq === seq && !f.dup));
    }
    const real = frames().filter((f) => !f.dup);
    assert.equal(real[0].key, true);
    assert.ok(real.slice(1).some((f) => !f.key), "no delta frame after the key frame");
    assert.deepEqual(real.map((f) => f.header.seq), [1, 2, 3, 4], "the headers lost their order");

    // Within KEY_MIN_MS of the start: ignored (no respawn per request).
    const spawned = spawns;
    enc.keyFrame();
    assert.equal(spawns, spawned, "a key frame request right after the start respawned ffmpeg");
    now += KEY_MIN_MS;
    const before = frames().length;
    enc.keyFrame();
    await waitFor("the key frame on request", () => frames().length > before);
    assert.equal(frames()[before].key, true, "keyFrame() did not start a key frame");
    assert.equal(configs().length, 2, "keyFrame() without a new configuration");

    enc.feed(big, { tab: "T", seq: ++seq, w: 480, h: 360 });
    await waitFor("the new size", () => frames().some((f) => f.header.seq === seq));
    assert.equal(configs().length, 3, "a new size without a new configuration");
    assert.equal(frames().find((f) => f.header.seq === seq).key, true);

    // A SMALLER image of the same view (the smooth stage while scrolling) goes into the running encoder, scaled up to its size:
    // no new configuration, no key frame — and every frame of the chain decodes at 480 × 360.
    const bigAt = frames().findIndex((f) => f.header.seq === seq);
    const [smaller] = jpegs("360x270", 1);
    enc.feed(smaller, { tab: "T", seq: ++seq, w: 480, h: 360 });
    await waitFor("the smaller image", () => ev.some((e) => e.kind === "error") || frames().some((f) => f.header.seq === seq && !f.dup));
    assert.ok(!ev.some((e) => e.kind === "error"), `the smaller image broke the encoder: ${JSON.stringify(ev.find((e) => e.kind === "error"))}`);
    assert.equal(configs().length, 3, "a smaller image of the same view restarted the encoder");
    assert.equal(frames().find((f) => f.header.seq === seq && !f.dup).key, false, "a smaller image of the same view brought a key frame");
    enc.feed(big, { tab: "T", seq: ++seq, w: 480, h: 360 });
    await waitFor("back to the full size", () => frames().some((f) => f.header.seq === seq && !f.dup));
    assert.equal(configs().length, 3, "the full size after the smaller one restarted the encoder");
    const chain = frames().slice(bigAt);
    assert.deepEqual([...new Set(await decodeCount(configs()[2].description, chain.map((f) => f.data), { sizes: true }))], [480 * 360 * 1.5],
      "the chain does not decode at the encoder's size");

    // Another aspect is another view: a new encoder at that size.
    const [square] = jpegs("320x320", 1);
    enc.feed(square, { tab: "T", seq: ++seq, w: 320, h: 320 });
    await waitFor("the square image", () => frames().some((f) => f.header.seq === seq && !f.dup));
    assert.equal(configs().length, 4, "another aspect went into the running encoder");
    assert.ok(!ev.some((e) => e.kind === "error"), JSON.stringify(ev.find((e) => e.kind === "error")));
  } finally {
    enc.close();
  }

  // The error comes AFTER the call that hit it — never inside feed() (the caller's send would run its fallback re-entrantly).
  const thrower = recorder({ spawnImpl: () => { throw new Error("no spawn"); } });
  assert.equal(thrower.enc.feed(small[0], { seq: 1 }), false);
  assert.equal(thrower.ev.length, 0, "the error was reported inside feed()");
  await Promise.resolve();
  assert.equal(thrower.ev.filter((e) => e.kind === "error").length, 1);

  const gone = recorder({ ffmpeg: path.join(os.tmpdir(), "no-such-ffmpeg-binary") });
  gone.enc.feed(small[0], { seq: 1 });
  await waitFor("the error of a missing ffmpeg", () => gone.ev.some((e) => e.kind === "error"));
  gone.enc.feed(small[1], { seq: 2 });
  assert.equal(gone.ev.filter((e) => e.kind === "error").length, 1);
  assert.equal(gone.enc.alive, false);
});

// An ffmpeg that takes images and never puts one out — alive but still (a starved host).
function stillSpawn() {
  const p = new EventEmitter();
  p.stdin = new PassThrough();
  p.stdin.resume();
  p.stdout = new PassThrough();
  p.stderr = new PassThrough();
  p.kill = () => true;
  return p;
}

test("(d) a still encoder reports a stall: by time without output, and by count", { skip: !FFMPEG ? "ffmpeg missing" : false }, async () => {
  const [a] = jpegs("320x240", 1);
  // One image waiting is ffmpeg's rest state (it holds one) — no stall; a second one waiting without output is.
  const resting = recorder({ spawnImpl: stillSpawn, stallMs: 30, dupMs: 1_000_000 });
  resting.enc.feed(a, { seq: 1 });
  const timed = recorder({ spawnImpl: stillSpawn, stallMs: 30, dupMs: 1_000_000 });
  timed.enc.feed(a, { seq: 1 });
  timed.enc.feed(a, { seq: 2 });
  await waitFor("the stall by time", () => timed.ev.some((e) => e.kind === "error"));
  assert.match(timed.ev.find((e) => e.kind === "error").reason, /stalled/);
  assert.equal(timed.enc.alive, false);
  assert.equal(resting.ev.length, 0, "one held image counted as a stall");
  resting.enc.close();

  const counted = recorder({ spawnImpl: stillSpawn, stallMs: 1_000_000, dupMs: 1_000_000 });
  for (let i = 1; i <= QUEUE_MAX; i++) counted.enc.feed(a, { seq: i });
  assert.equal(counted.ev.length, 0, "a stall before the queue was full");
  counted.enc.feed(a, { seq: QUEUE_MAX + 1 });
  await Promise.resolve(); // errors are reported after the call
  assert.equal(counted.ev.filter((e) => e.kind === "error").length, 1, "a full queue is no stall");
  counted.enc.close();

  // A frame without its image: the pairing is lost — the encoder gives up instead of putting wrong headers on every later frame.
  let proc = null;
  const loose = recorder({ spawnImpl: () => (proc = stillSpawn()), stallMs: 1_000_000, dupMs: 1_000_000 });
  loose.enc.feed(a, { seq: 1 });
  const frame = Buffer.from([0x27, 1, 0, 0, 0, 0, 0, 0, 1, 0x41]);
  proc.stdout.write(Buffer.concat([flvHeader(), flvTag(9, frame), flvTag(9, frame)]));
  await waitFor("out of step", () => loose.ev.some((e) => e.kind === "error"));
  assert.equal(loose.ev.filter((e) => e.kind === "frame").length, 1);
  assert.match(loose.ev.find((e) => e.kind === "error").reason, /out of step/);
});

// One viewer on the wire: collects text events and frames, acks every frame that is not a duplicate.
function viewer(port, id, query) {
  const v = { texts: [], frames: [], hello: null, vid: "", tab: "", ws: null };
  v.ws = new WebSocket(`ws://127.0.0.1:${port}/api/browsers/${id}/stream${query}`);
  v.ws.on("message", (data, binary) => {
    if (!binary) {
      const n = JSON.parse(String(data));
      v.texts.push(n);
      if (n.event === "hello") { v.hello = n.data; v.vid = n.data.vid; v.tab = n.data.tab; }
      return;
    }
    const buf = Buffer.from(data);
    const k = buf.readUInt16BE(0);
    const header = JSON.parse(buf.subarray(2, 2 + k).toString("utf8"));
    const body = buf.subarray(2 + k);
    v.frames.push({ header, body, at: v.texts.length });
    if (!header.dup) v.ws.send(JSON.stringify({ tab: v.tab, events: [{ t: "ack", v: v.vid, seq: header.seq }] }));
  });
  v.send = (events) => v.ws.send(JSON.stringify({ tab: v.tab, events }));
  v.close = () => { try { v.ws.close(); } catch { /* closed */ } };
  return v;
}

// The received video back through ffmpeg: avcC + AVCC frames → Annex B (start codes, SPS/PPS before the stream) → decoded frames.
function decodeCount(avcC, frames, { sizes = false } = {}) {
  const parts = [];
  const nSps = avcC[5] & 0x1f;
  let i = 6;
  const start = Buffer.from([0, 0, 0, 1]);
  for (let k = 0; k < nSps; k++) { const l = avcC.readUInt16BE(i); parts.push(start, avcC.subarray(i + 2, i + 2 + l)); i += 2 + l; }
  const nPps = avcC[i++];
  for (let k = 0; k < nPps; k++) { const l = avcC.readUInt16BE(i); parts.push(start, avcC.subarray(i + 2, i + 2 + l)); i += 2 + l; }
  const lenSize = (avcC[4] & 3) + 1;
  for (const f of frames) {
    for (let j = 0; j < f.length;) { const l = f.readUIntBE(j, lenSize); parts.push(start, f.subarray(j + lenSize, j + lenSize + l)); j += lenSize + l; }
  }
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "h264", "-i", "pipe:0", "-f", "framecrc", "pipe:1"]);
    let out = "";
    let err = "";
    p.stdout.on("data", (b) => { out += b; });
    p.stderr.on("data", (b) => { err += b; });
    p.on("error", reject);
    p.on("exit", (code) => {
      if (code !== 0) { reject(new Error(err)); return; }
      const lines = out.split("\n").filter((l) => /^\d+,/.test(l));
      // framecrc: "stream, dts, pts, duration, size, crc" — the size of a decoded yuv420p image is w × h × 1.5.
      resolve(sizes ? lines.map((l) => Number(l.split(",")[4])) : lines.length);
    });
    p.stdin.end(Buffer.concat(parts));
  });
}

test("(e) real Chromium over the wire: video on, off, busy, not asked, no ffmpeg", { skip: !CHROMIUM || !FFMPEG ? "Chromium or ffmpeg missing" : false }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-video-"));
  // A page that keeps changing (the counter): the screencast delivers images without input.
  const page = `<!doctype html><body style="margin:0;font:40px sans-serif"><div id=n>0</div><script>let i=0;setInterval(()=>{n.textContent=++i},50)</script>`;
  const web = http.createServer((_q, r) => { r.writeHead(200, { "Content-Type": "text/html" }); r.end(page); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  const srv = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
  attachBrowserDevtools(srv);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = () => srv.address().port;
  const savedFfmpeg = process.env.CBASE_FFMPEG;
  let id = "", proc = null;
  const open = [];
  try {
    const b = await ensureUserBrowser({ scopeKey: `test:video:${path.basename(root)}`, profileDir: path.join(root, "profile"), label: "Video", workspaceId: "ws-test" });
    id = b.id;
    const s = getBrowser(id);
    proc = s.proc;
    await waitFor("first tab", () => s.tabOrder.length >= 1);
    assert.deepEqual(await act(id, { type: "resize", width: 400, height: 300, dpr: 2 }), { ok: true }); // dpr 2: smooth is smaller than sharp
    assert.deepEqual(await act(id, { type: "navigate", url: `http://127.0.0.1:${web.address().port}/` }), { ok: true });
    await waitFor("page loaded", () => (s.tabs.get(s.activeTargetId)?.url || "").startsWith("http://127.0.0.1"));

    // ── video on ──
    setBrowserStreamMode("video");
    const v = viewer(port(), id, "?video=1");
    open.push(v);
    await waitFor("hello and video frames", () => v.hello && v.frames.filter((f) => f.header.v === 1).length >= 5);
    assert.deepEqual(v.hello.video, { on: true });
    const cfgAt = v.texts.findIndex((n) => n.event === "video" && n.data.state === "config");
    assert.ok(cfgAt >= 0, "no decoder configuration");
    const cfg = v.texts[cfgAt].data;
    assert.match(cfg.codec, /^avc1\.42/);
    const vf = v.frames.filter((f) => f.header.v === 1);
    assert.ok(v.frames.every((f) => f.header.v === 1), "a JPEG frame went to a video viewer");
    assert.ok(vf[0].at > cfgAt, "a video frame came before its configuration");
    assert.equal(vf[0].header.key, true, "the first video frame is no key frame");
    assert.ok(vf.every((f) => f.header.tab === v.tab && f.header.seq > 0 && f.header.w === 400), `wrong header: ${JSON.stringify(vf[0].header)}`);
    assert.ok(vf.slice(1).some((f) => !f.header.key), "only key frames");
    const decoded = await decodeCount(Buffer.from(cfg.description, "base64"), vf.map((f) => f.body));
    assert.equal(decoded, vf.length, "ffmpeg could not decode every received frame");
    const bytesVideo = vf.reduce((a, f) => a + f.body.length, 0) / vf.length;

    // Scrolling: the tab goes smooth and the cast follows (smaller images, Chromium keeps up), but the encoder keeps its size and
    // scales them up — no new encoder, no new key frame.
    const cfgBefore = v.texts.filter((n) => n.event === "video").length;
    const atScroll = v.frames.length;
    for (let i = 0; i < 10; i++) v.send([{ t: "mouse", type: "mouseWheel", x: 100, y: 100, deltaX: 0, deltaY: 40 }]);
    await waitFor("frames after the scroll", () => v.frames.length >= atScroll + 5);
    assert.equal(getBrowser(id).tabs.get(v.tab).image.stage, "smooth", "the scroll did not make the tab smooth");
    assert.equal(getBrowser(id).tabs.get(v.tab).castAt, "smoothVideo", "a video-only tab did not scroll in the video cast");
    assert.equal(v.texts.filter((n) => n.event === "video").length, cfgBefore, "the smooth stage restarted the encoder");
    assert.ok(v.frames.slice(atScroll).every((f) => f.header.v === 1 && f.header.w === 400));

    // A JPEG viewer beside it: now the smooth stage's smaller images win for that one (castStage) while scrolling.
    const side = viewer(port(), id, "");
    open.push(side);
    await waitFor("the JPEG viewer's first frame", () => side.frames.length >= 1);
    const sideAt = side.frames.length;
    for (let i = 0; i < 10; i++) v.send([{ t: "mouse", type: "mouseWheel", x: 100, y: 100, deltaX: 0, deltaY: 40 }]);
    await waitFor("a smaller JPEG while scrolling", () => side.frames.slice(sideAt).some((f) => (jpegDims(f.body)?.w || 0) < 800));
    side.close();
    await waitFor("the JPEG viewer gone", () => getBrowser(id).tabs.get(v.tab).viewers.size === 1);

    // keyframe on request: a new configuration and a key frame after it.
    const nCfg = v.texts.filter((n) => n.event === "video").length;
    const nFrames = v.frames.length;
    // Asked again until it comes, as the client does (KEY_ASK_EVERY): a request within KEY_MIN_MS of the encoder's start is ignored —
    // and the encoder no longer restarts while scrolling, so it may be that young here.
    await waitFor("a key frame on request", () => {
      if (v.frames.slice(nFrames).some((f) => f.header.key)) return true;
      v.send([{ t: "video", v: v.vid, action: "keyframe" }]);
      return false;
    }, { tickMs: 100 });
    assert.ok(v.texts.filter((n) => n.event === "video").length > nCfg, "the key frame came without a configuration");

    // "off": the event says so, JPEG follows.
    v.send([{ t: "video", v: v.vid, action: "off" }]);
    await waitFor("video off", () => v.texts.some((n) => n.event === "video" && n.data.state === "off"));
    assert.equal(v.texts.find((n) => n.event === "video" && n.data.state === "off").data.reason, "client");
    const offAt = v.texts.length;
    await waitFor("JPEG after off", () => v.frames.some((f) => f.at >= offAt && !f.header.v && f.body[0] === 0xff && f.body[1] === 0xd8));
    v.close();
    await waitFor("the slot given back", () => videoStreamsOpen() === 0);

    // ── not asked: no `video` in hello, JPEG ──
    const plain = viewer(port(), id, "");
    open.push(plain);
    await waitFor("a JPEG frame", () => plain.hello && plain.frames.length >= 1);
    assert.equal("video" in plain.hello, false, "a client that did not ask got a video answer");
    assert.ok(plain.frames.every((f) => !f.header.v && f.body[0] === 0xff), "a client that did not ask got video");
    const bytesJpeg = plain.frames.reduce((a, f) => a + f.body.length, 0) / plain.frames.length;
    plain.close();

    // ── every slot taken: busy ──
    const held = [];
    for (let s2 = takeVideoSlot(); s2; s2 = takeVideoSlot()) held.push(s2);
    const busy = viewer(port(), id, "?video=1");
    open.push(busy);
    await waitFor("hello (busy)", () => busy.hello && busy.frames.length >= 1);
    assert.deepEqual(busy.hello.video, { on: false, reason: "busy" });
    assert.ok(busy.frames.every((f) => !f.header.v), "video beyond the cap");
    busy.close();
    for (const s2 of held) s2();

    // ── no ffmpeg on this server ──
    process.env.CBASE_FFMPEG = path.join(root, "no-ffmpeg");
    const none = viewer(port(), id, "?video=1");
    open.push(none);
    await waitFor("hello (no ffmpeg)", () => none.hello);
    assert.deepEqual(none.hello.video, { on: false, reason: "ffmpeg" });
    none.close();
    if (savedFfmpeg === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = savedFfmpeg;

    // ── setting frames ──
    setBrowserStreamMode("frames");
    const frames = viewer(port(), id, "?video=1");
    open.push(frames);
    await waitFor("hello (frames)", () => frames.hello && frames.frames.length >= 1);
    assert.deepEqual(frames.hello.video, { on: false, reason: "off" });
    assert.ok(frames.frames.every((f) => !f.header.v));
    frames.close();
    t.diagnostic(`video ${vf.length} frames, ${Math.round(bytesVideo)} B average; JPEG ${Math.round(bytesJpeg)} B average`);
  } finally {
    if (savedFfmpeg === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = savedFfmpeg;
    setBrowserStreamMode("frames");
    for (const v of open) v.close();
    if (id) closeBrowser(id);
    if (proc) {
      await new Promise((resolve) => {
        if (proc.exitCode !== null || proc.signalCode) return resolve();
        const timer = setTimeout(resolve, 5000);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
    await new Promise((r) => web.close(r));
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); }
    catch (e) { console.warn(`Cleanup of ${root} failed (${e.code || e.message}) — test unaffected.`); }
  }
});
