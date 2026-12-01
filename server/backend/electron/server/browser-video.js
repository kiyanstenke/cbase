// The video mode of the streamed browser (setting `browser_stream` = "video"): instead of a whole JPEG per image the viewer gets
// H.264 — after a key frame only the change, ten to twenty-five times fewer bytes (measured on the server, ops spec "Browser-Strom
// Stufe 2"). It comes IN ADDITION to the JPEG stream: whoever cannot decode, whose server has no ffmpeg or whose stream is over the
// cap gets JPEG as before.
//
// The source stays Chromium's screencast (JPEG). Per viewer ONE ffmpeg encodes what the flow control (browsers.js sendFrame) lets
// through — the window decides before the encoder, so the encoder never has to drop a frame of a chain of differences.
//
// Three properties of the ffmpeg CLI decide the shape (measured with a pipe and a clock, ffmpeg 8.1):
//   - Input `mpjpeg` (multipart with Content-Length): the JPEG pipe reader (`image2pipe`) only knows where an image ends once the NEXT
//     one begins — a held image on a still page. The multipart reader reads exactly the announced length.
//   - Output `flv`: each frame is written AT ONCE with its length (tag header), the H.264 in the length-prefixed form (AVCC) and the
//     decoder configuration (avcC) as its own tag — exactly what WebCodecs (`VideoDecoder`, `description`) and VideoToolbox take.
//     mp4 (`frag_every_frame`) and Matroska write a frame only when the next one comes; raw H.264 (Annex B) has no lengths.
//   - The CLI itself holds ONE frame back, whatever the input and output. So after every real image the same image follows once
//     more after DUP_MS if nothing else came: it pushes the held one out and costs a few hundred bytes (nothing changed). Its own
//     encoded frame carries the same header and goes to the client too (it is part of the chain).
//
// Pure parts (flvReader, videoTag, codecString, mpjpegPart, jpegDims) are tested on their own, the encoder with a real ffmpeg
// (server/backend/test/browser-video.test.js).
import { spawn } from "node:child_process";
import { writeStdin } from "./providers/kind-stdin.js";

/** How long after a real image the duplicate follows when nothing else came. It is the latency video adds to the LAST image of
 *  a burst (ffmpeg holds it until something follows): 34 ms at first (one frame at 30 images/s), now 10 — a duplicate of an
 *  unchanged image costs a few hundred bytes and little encoding, the wait cost every input its echo. */
export const DUP_MS = 10;
/** Concurrent video streams of this backend. Measured: the bar sharp at 30 images/s ≈ 0.42 of a thread; two of them stay under one
 *  thread of the four, the third viewer gets JPEG. */
export const VIDEO_STREAMS_MAX = 2;
/** An encoder that holds images this long without putting one out has stalled (a starved host keeps ffmpeg alive but still):
 *  it reports an error and the viewer falls back to JPEG. Healthy: tens of ms per image. */
export const STALL_MS = 3000;
/** The same by count: more images waiting inside ffmpeg than this is no longer a low-latency stream. */
export const QUEUE_MAX = 30;
/** A key frame on request restarts ffmpeg; requests closer than this to the last start are ignored — a fresh encoder's first frame
 *  is a key frame anyway, and a client in a loop must not respawn ffmpeg per frame. */
export const KEY_MIN_MS = 500;

// ── FLV ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A streaming FLV reader: push(chunk) → complete tags `{ type, data }` in order; bytes of an unfinished tag wait for the next push.
 *  Throws on a stream that is not FLV. */
export function flvReader() {
  let buf = Buffer.alloc(0);
  let header = false;
  return {
    push(chunk) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      const tags = [];
      if (!header) {
        if (buf.length < 13) return tags;
        if (buf.toString("latin1", 0, 3) !== "FLV") throw new Error("not an FLV stream");
        const size = buf.readUInt32BE(5);
        if (buf.length < size + 4) return tags;
        buf = buf.subarray(size + 4); // header + PreviousTagSize0
        header = true;
      }
      for (;;) {
        if (buf.length < 11) break;
        const type = buf[0];
        const size = buf.readUIntBE(1, 3);
        if (buf.length < 11 + size + 4) break;
        tags.push({ type, data: buf.subarray(11, 11 + size) });
        buf = buf.subarray(11 + size + 4);
      }
      if (!buf.length) buf = Buffer.alloc(0);
      return tags;
    },
  };
}

/** A video tag's content: `{ kind: "config", avcC }`, `{ kind: "frame", key, data }` (AVCC NAL units) or null (not H.264, end of
 *  sequence, an enhanced-FLV tag we did not ask for). */
export function videoTag(data) {
  if (!data || data.length < 5) return null;
  if (data[0] & 0x80) return null; // enhanced FLV (ex-header) — ffmpeg writes H.264 in the classic form
  const frameType = data[0] >> 4;
  const codecId = data[0] & 0x0f;
  if (codecId !== 7) return null;
  const packetType = data[1];
  const payload = data.subarray(5);
  if (packetType === 0) return { kind: "config", avcC: payload };
  if (packetType === 1) return { kind: "frame", key: frameType === 1, data: payload };
  return null;
}

/** The WebCodecs codec string from an avcC record: "avc1." + profile, compatibility and level as two hex digits each. */
export function codecString(avcC) {
  if (!avcC || avcC.length < 4) return "";
  const hex = (b) => b.toString(16).padStart(2, "0").toUpperCase();
  return `avc1.${hex(avcC[1])}${hex(avcC[2])}${hex(avcC[3])}`;
}

/** One part of the multipart input: the boundary only before the first part, then headers, the JPEG and the NEXT boundary — the
 *  reader sees the end of this part without waiting for the next image. */
export function mpjpegPart(jpeg, first) {
  return Buffer.concat([
    Buffer.from(`${first ? "--ffmpeg\r\n" : ""}Content-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`),
    jpeg,
    Buffer.from("\r\n--ffmpeg\r\n"),
  ]);
}

/** Can this image go to the encoder: a whole JPEG (start and end marker) with a readable size. ffmpeg's multipart reader stops
 *  for good at a part it cannot decode (measured, ffmpeg 8.1: "Error during demuxing", the process ends) — so a broken image would
 *  kill the encoder; it is better not fed at all. */
export function feedable(jpeg) {
  return Boolean(jpeg && jpeg.length > 4 && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[jpeg.length - 2] === 0xff
    && jpeg[jpeg.length - 1] === 0xd9 && jpegDims(jpeg));
}

/** A JPEG's pixel size from its SOF marker, or null. */
export function jpegDims(buf) {
  let i = 2;
  while (buf && i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + (buf.readUInt16BE(i + 2) || 0);
  }
  return null;
}

/** The wire header of an encoded frame: the image's header plus `v: 1`, `key` and `dup`. A measured header's `tb` (B writes it) is
 *  stamped anew at `now`, when the encoded frame leaves: stamped when the image went INTO the encoder, the live measurement showed
 *  0 ms inside B for video and hid the encoder's time. */
export function videoWireHeader(header, { key, dup }, now) {
  return { ...header, ...(header.tb ? { tb: now } : {}), v: 1, key, ...(dup ? { dup: 1 } : {}) };
}

// ── Slots ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

let streams = 0;
/** Take a video slot: a function that gives it back (once), or null when VIDEO_STREAMS_MAX are taken. */
export function takeVideoSlot() {
  if (streams >= VIDEO_STREAMS_MAX) return null;
  streams += 1;
  let back = false;
  return () => { if (!back) { back = true; streams -= 1; } };
}
export const videoStreamsOpen = () => streams;

// ── The encoder ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** How far a smaller image's aspect ratio may stray from the encoder's and still count as the same view, scaled. Chromium caps
 *  the screencast by maxWidth/maxHeight keeping the aspect, so a smaller stage differs by rounding only (well under 1 %). */
export const ASPECT_SLACK = 0.02;

/** Does an image of size `d` go into an encoder running at `dims` without a restart? The same size, or a SMALLER image of the same
 *  view (the smooth stage while scrolling): ffmpeg scales it up to the running size. Measured in a server container (4 CPUs,
 *  headless, software raster): the sharp image at dpr 2 left Chromium about 30 images/s while scrolling (capture to delivery 70 ms),
 *  the smooth one 42-54. A restart per stage change would cost a key frame as big as a sharp JPEG at every scroll start and stop.
 *  A larger image or another aspect is a new view (a resize): new encoder at that size. */
export function fitsEncoder(d, dims) {
  if (!d || !dims) return false;
  if (d.w === dims.w && d.h === dims.h) return true;
  if (d.w > dims.w || d.h > dims.h) return false;
  return Math.abs((d.w / d.h) / (dims.w / dims.h) - 1) <= ASPECT_SLACK;
}

export const FFMPEG_ARGS = Object.freeze([
  "-hide_banner", "-loglevel", "error", "-nostdin",
  "-fflags", "nobuffer", "-flags", "low_delay", "-probesize", "32", "-analyzeduration", "0",
  "-threads", "1", "-f", "mpjpeg", "-i", "pipe:0",
  "-fps_mode", "passthrough",
  // The encoder's size is its first image's (even). A later, smaller image of the same view (fitsEncoder) is scaled up to it by the
  // CLI's own autoscale (on by default: "-noautoscale" would hand the encoder a new size and break the chain).
  "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
  // Baseline: every WebCodecs and VideoToolbox decoder takes it; zerolatency: no look-ahead, no B-frames. Key frames only at the
  // start (a new encoder) and at a scene cut — the encoder is restarted for a new view or a key frame on request.
  // superfast crf 24 rather than ultrafast crf 28: measured in a server container on a scroll sequence at dpr 2, 26 % fewer bytes per
  // frame (6.8 instead of 9.1 kB) at a slightly higher SSIM (0.9935 instead of 0.9904) and the same encode time (18-20 ms per image,
  // most of it JPEG decoding); superfast also deblocks, which looks calmer in motion.
  "-c:v", "libx264", "-preset", "superfast", "-tune", "zerolatency", "-profile:v", "baseline", "-bf", "0", "-g", "100000",
  "-crf", "24", "-threads", "1", "-pix_fmt", "yuv420p",
  "-f", "flv", "-flvflags", "no_duration_filesize", "-flush_packets", "1", "pipe:1",
]);

/**
 * One viewer's encoder.
 *   feed(jpeg, header)  encode this image; `header` (the frame's wire header: tab, seq, w, h …) comes back with its encoded frame
 *   keyFrame()          start anew with the last image — the next frame is a key frame (a client that lost its decoder state)
 *   close()             end the process; nothing is reported afterwards
 * Reports: onConfig({ codec, description }) at every (re)start before its first frame, onFrame(header, { key, data, dup }) per
 * encoded image in order, onError(reason) once (asynchronously) when the process fails — then the encoder is dead and the caller falls back to JPEG.
 */
export function createVideoEncoder({ ffmpeg, onConfig, onFrame, onError, spawnImpl = spawn, dupMs = DUP_MS, stallMs = STALL_MS, clock = Date.now }) {
  let proc = null;
  let reader = null;
  let first = true;
  let dims = null;
  let queue = []; // headers of the images written to the running process, in order — each encoded frame takes the first
  let last = null; // { jpeg, header } — for the duplicate and for keyFrame
  let dupTimer = null;
  let stallTimer = null; // runs while images wait inside ffmpeg; every encoded frame re-arms it
  let closed = false;
  let failed = false;
  let startedAt = -Infinity;

  const fail = (reason) => {
    if (failed || closed) return;
    failed = true;
    stop();
    // Reported AFTER the current call: a failure inside feed() would otherwise run the caller's fallback in the middle of the
    // caller's own send (browsers.js sendFrame → feed → fallback → sendFrame).
    queueMicrotask(() => { try { onError(reason); } catch { /* the caller's business */ } });
  };
  // ffmpeg ALWAYS holds one image (the last, on a still page its duplicate) — that is its rest state, not a stall. Only a second
  // waiting image means it does not keep up.
  const stallArm = () => {
    clearTimeout(stallTimer);
    stallTimer = queue.length > 1 ? setTimeout(() => fail(`ffmpeg stalled: ${queue.length} images without output for ${stallMs} ms`), stallMs) : null;
    stallTimer?.unref?.();
  };
  function stop() {
    clearTimeout(dupTimer);
    dupTimer = null;
    clearTimeout(stallTimer);
    stallTimer = null;
    const p = proc;
    proc = null;
    if (p) { try { p.stdin.destroy(); } catch {} try { p.kill("SIGKILL"); } catch {} }
  }
  function start(d) {
    stop();
    dims = d;
    startedAt = clock();
    first = true;
    queue = [];
    reader = flvReader();
    let p;
    try { p = spawnImpl(ffmpeg, FFMPEG_ARGS, { stdio: ["pipe", "pipe", "pipe"] }); } catch (e) { fail(`ffmpeg did not start: ${e?.message || e}`); return; }
    proc = p;
    let errText = "";
    p.stderr.on("data", (b) => { errText = (errText + b.toString()).slice(-400); });
    p.on("error", (e) => { if (proc === p) fail(`ffmpeg: ${e?.message || e}`); });
    p.on("exit", (code, signal) => { if (proc === p) fail(`ffmpeg ended (${signal || code})${errText ? `: ${errText.trim()}` : ""}`); });
    p.stdout.on("data", (chunk) => {
      if (proc !== p) return;
      let tags;
      try { tags = reader.push(chunk); } catch (e) { fail(String(e?.message || e)); return; }
      for (const tag of tags) {
        if (tag.type !== 9) continue;
        const v = videoTag(tag.data);
        if (!v) continue;
        if (v.kind === "config") {
          try { onConfig({ codec: codecString(v.avcC), description: Buffer.from(v.avcC) }); } catch {}
        } else {
          const h = queue.shift();
          // One encoded frame per image is the contract the headers hang on (ffmpeg ends rather than skip an image, see feedable).
          // A frame without its image means the pairing is lost — every later header would be wrong: give up, the viewer gets JPEG.
          if (!h) { fail("encoder out of step: a frame without its image"); return; }
          stallArm();
          try { onFrame(h.header, { key: v.key, data: Buffer.from(v.data), dup: h.dup }); } catch {}
        }
      }
    });
  }
  function write(jpeg, header, dup) {
    if (!proc) return;
    if (queue.length >= QUEUE_MAX) { fail(`ffmpeg stalled: ${queue.length} images without output`); return; }
    queue.push({ header, dup });
    if (!stallTimer) stallArm();
    writeStdin(proc, mpjpegPart(jpeg, first)); // a dead ffmpeg takes nothing — its exit reports it (kind-stdin.js: no EPIPE crash)
    first = false;
  }

  return {
    feed(jpeg, header) {
      if (closed || failed) return false;
      if (!feedable(jpeg)) return false;
      const d = jpegDims(jpeg);
      // A new view needs a new encoder (H.264 has one size per sequence) — its first frame is a key frame. A smaller image of the
      // same view is scaled up instead (fitsEncoder).
      if (!proc || !fitsEncoder(d, dims)) start(d);
      if (!proc) return false;
      write(jpeg, header, false);
      last = { jpeg, header };
      clearTimeout(dupTimer);
      dupTimer = setTimeout(() => { dupTimer = null; if (last && proc && !closed) write(last.jpeg, last.header, true); }, dupMs);
      dupTimer.unref?.();
      return true;
    },
    keyFrame() {
      if (closed || failed || !last) return;
      if (clock() - startedAt < KEY_MIN_MS) return;
      const l = last;
      start(dims);
      this.feed(l.jpeg, l.header);
    },
    close() { closed = true; stop(); },
    get alive() { return !closed && !failed; },
  };
}
