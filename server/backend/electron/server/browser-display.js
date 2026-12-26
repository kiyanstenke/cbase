// The full-display stream of a browser. Every streamed browser runs HEADFUL on a virtual X display of its own (/usr/bin/
// cbase-display-run: Xvfb + openbox) — the browsers of humans and of agents alike (browser-launch.js).
// B captures that display with ffmpeg x11grab at a fixed DISPLAY_FPS as H.264 (one encoder per browser,
// shared by all its viewers) and injects the viewers' input with xdotool. The viewer sees Chrome's OWN interface — tabs, address
// bar, menus, dialogs. This replaced the CDP screencast (JPEG per frame, acknowledgements, image stages, a video encoder per viewer):
// that path gave a page that animates by itself one image per 200 ms, so hover effects came at a few frames per second.
//
// Measured in a server container (4 CPUs, a bar of 520 x 860 CSS pixels): capture + encode at scale 1.5 about 35-40 % of one core
// while watched, also on a still page (x11grab copies the whole region 30 times a second); scrolling about 0.9 MB/s, a still page a
// few kB/s. Scale 2 cost about 55 % and 1.1 MB/s, scale 1 about 33 % and 0.4 MB/s with visibly softer text on retina screens.
//
// THE WIRE (`GET /api/browsers/<id>/stream`, WebSocket; web/src/lib/browser-display.ts and the iOS BrowserPane are the other side):
//   server → client  text  {"event": "hello"|"display"|"held"|"gone"|"pong", "data": {…}}
//                    binary [u8 flags (bit 0 = key frame)][f64 LE server time, ms][one H.264 access unit, Annex B, Baseline]
//   client → server  text  {t: "size"|"move"|"down"|"up"|"wheel"|"key"|"text"|"keyframe"|"ping", …}
// Coordinates are window CSS pixels; the video is the window times DISPLAY_SCALE.
//
// Pure helpers first (server/backend/test/browser-display.test.js checks them), then the processes (capture, input).
import { spawn } from "node:child_process";
import fs from "node:fs";
import { PROBE_KEY } from "./browser-text.js";
import { inProject } from "./runtime/inProject.js";
import { closeStdin, writeStdin } from "./providers/kind-stdin.js";

/** Device scale of every streamed browser: the video is the window in CSS pixels times this. */
export const DISPLAY_SCALE = 1.5;
export const DISPLAY_FPS = 30;
/** Key frame interval: a viewer that fell behind or lost its decoder waits at most this long for the next one. */
export const GOP_FRAMES = 2 * DISPLAY_FPS;
/** Window size in CSS pixels: the viewer's box, clamped. The screen of cbase-display-run is SIZE_MAX x DISPLAY_SCALE. */
export const SIZE_MIN = Object.freeze({ w: 320, h: 240 });
export const SIZE_MAX = Object.freeze({ w: 2560, h: 1600 });
export const DISPLAY_RUN = "/usr/bin/cbase-display-run";
/** A viewer whose socket holds more than this is behind: it skips to the next key frame instead of queueing (about 1-2 s). */
export const VIEWER_BEHIND_BYTES = 1_500_000;

/** Can this machine run a display? Linux with cbase-display-run (both images). Elsewhere (a developer's Mac) the browsers start
 *  headless as before and a viewer hears `gone`. CBASE_DISPLAY_RUN overrides the path (tests). */
export function displayRunner() {
  const p = process.env.CBASE_DISPLAY_RUN || DISPLAY_RUN;
  return process.platform === "linux" && fs.existsSync(p) ? p : null;
}

/** The viewer's box → the window size: integers, clamped; garbage → null. */
export function clampSize(w, h) {
  const a = Math.round(Number(w)), b = Math.round(Number(h));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  return { w: Math.min(SIZE_MAX.w, Math.max(SIZE_MIN.w, a)), h: Math.min(SIZE_MAX.h, Math.max(SIZE_MIN.h, b)) };
}

/** The captured region in pixels for a window of w x h CSS pixels: times the scale, rounded down to even (H.264 4:2:0). */
export function videoSize({ w, h }) {
  const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
  return { pw: even(w * DISPLAY_SCALE), ph: even(h * DISPLAY_SCALE) };
}

/** The display a cbase-display-run announced on stderr ("cbase-display :<n>") — or null. */
export function displayFromText(text) {
  const m = /^cbase-display (:\d+)\s*$/m.exec(String(text || ""));
  return m ? m[1] : null;
}

// ── Annex B ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// ffmpeg writes a raw H.264 stream with an access unit delimiter (NAL type 9) before every frame (x264 aud=1) — the cut points.
function startCodeAt(b, i) {
  if (b[i] !== 0 || b[i + 1] !== 0) return 0;
  if (b[i + 2] === 1) return 3;
  if (b[i + 2] === 0 && b[i + 3] === 1) return 4;
  return 0;
}
function nalTypes(au) {
  const out = [];
  for (let i = 0; i + 3 < au.length; i++) {
    const n = startCodeAt(au, i);
    if (!n) continue;
    if (i + n < au.length) out.push(au[i + n] & 0x1f);
    i += n - 1;
  }
  return out;
}
function delimiterAt(b, from) {
  for (let i = from; i + 4 < b.length; i++) {
    const n = startCodeAt(b, i);
    if (n && (b[i + n] & 0x1f) === 9) return i;
    if (n) i += n - 1;
  }
  return -1;
}
/** Cut complete access units off the front of `buf`: → { units, rest }. A unit runs from one delimiter to the next; what follows
 *  the last delimiter stays in `rest` until the next one arrives. Bytes before the first delimiter are dropped. */
export function splitAccessUnits(buf) {
  const units = [];
  let a = delimiterAt(buf, 0);
  if (a < 0) return { units, rest: buf.length > 4 ? buf.subarray(buf.length - 4) : buf };
  for (;;) {
    const b = delimiterAt(buf, a + 4);
    if (b < 0) return { units, rest: buf.subarray(a) };
    units.push(buf.subarray(a, b));
    a = b;
  }
}
/** Is this access unit a key frame (an IDR slice, NAL type 5)? */
export const isKeyUnit = (au) => nalTypes(au).includes(5);

/** The binary message of one frame: flags, send time, the access unit. */
export function wireFrame(au, key, now) {
  const head = Buffer.allocUnsafe(9);
  head[0] = key ? 1 : 0;
  head.writeDoubleLE(now, 1);
  return Buffer.concat([head, au]);
}

// ── Input → xdotool ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One persistent `xdotool -` per display reads commands line by line (measured: each line runs at once while stdin stays open; one
// process per event cost a few ms each). A command that fails ends the script — so nothing that can fail (search, window ids) goes
// through it, and the channel restarts when it ends. Text that is no key line goes into the page over CDP (createInput).
// Chrome runs on Linux: the Mac's Cmd (meta) becomes ctrl. Wheel: X knows only notches (buttons 4-7, about WHEEL_NOTCH_PX CSS
// pixels each in Chrome); fractions are carried over so a trackpad's small deltas add up instead of vanishing.
export const WHEEL_NOTCH_PX = 53;
const NAMED = {
  Enter: "Return", Backspace: "BackSpace", Tab: "Tab", Escape: "Escape", Delete: "Delete", Insert: "Insert",
  ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down", Home: "Home", End: "End",
  PageUp: "Prior", PageDown: "Next", " ": "space", Space: "space", ContextMenu: "Menu",
};
const PUNCT = {
  "-": "minus", "=": "equal", "+": "plus", "[": "bracketleft", "]": "bracketright", ";": "semicolon", "'": "apostrophe",
  ",": "comma", ".": "period", "/": "slash", "\\": "backslash", "`": "grave",
  // The shifted ones: Cmd+Shift+[ arrives as "{".
  "{": "braceleft", "}": "braceright", "<": "less", ">": "greater", "?": "question", "|": "bar", "~": "asciitilde",
  "!": "exclam", "@": "at", "#": "numbersign", $: "dollar", "%": "percent", "^": "asciicircum", "&": "ampersand",
  "*": "asterisk", "(": "parenleft", ")": "parenright", "_": "underscore", '"': "quotedbl", ":": "colon",
};
/** The xdotool key name of a `key` event ("ctrl+shift+t", "Return"), or null (nothing to press). */
export function keyCombo(e) {
  if (!e || typeof e.key !== "string" || !e.key) return null;
  let k = NAMED[e.key];
  if (!k && /^F([1-9]|1[0-2])$/.test(e.key)) k = e.key;
  if (!k && e.key.length === 1) k = /^[a-z0-9]$/i.test(e.key) ? e.key.toLowerCase() : PUNCT[e.key] || null;
  if (!k) return null;
  const mods = [];
  if (e.ctrl || e.meta) mods.push("ctrl");
  if (e.alt) mods.push("alt");
  // Shift only where it is not already in the character (a single printable key with shift arrives as its shifted character).
  if (e.shift && (e.key.length > 1 || mods.length)) mods.push("shift");
  return [...mods, k].join("+");
}
const px = (v) => Math.max(0, Math.round(Number(v) * DISPLAY_SCALE) || 0);
const BUTTON = (b) => ({ 0: 1, 1: 2, 2: 3 })[b | 0] || 1;
// Typing: every keystroke arrives as `text` (one character). A one-off `xdotool type` per character cost 40-50 ms (in a project
// container plus about 100 ms of `docker exec`), and each waited for the one before — fast typing queued up into seconds of lag.
// Printable ASCII is on the X keymap, so it goes through the open channel as `key` lines (about 4 ms each). Everything else (umlauts,
// accents, €) has no key there, and xdotool's way out — binding a spare keycode per character — does not work: measured in the image,
// characters vanish at every delay from 0 to 80 ms and capital umlauts come out as small ones. So that text, and a paste, goes into the
// page over CDP (browser-text.js) — `text` below. A paste says so (`paste`); an older iOS app does not, but no typed
// text is that long or has a line break or tab in it.
const PLAIN_TEXT = /^[\x20-\x7e]+$/;
const CHANNEL_TEXT_MAX = 64;
/** The keysym of a printable ASCII character for `xdotool key` ("U0041" — no quoting, no name table). */
export const charKeysym = (c) => "U" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0");

/** One client input event → xdotool script lines, or `text` that is none (createInput). `st` carries the wheel's remainder. */
export function inputLines(e, st = { wx: 0, wy: 0 }) {
  if (!e || typeof e !== "object") return { lines: [] };
  const at = Number.isFinite(Number(e.x)) && Number.isFinite(Number(e.y)) ? `mousemove ${px(e.x)} ${px(e.y)}` : null;
  switch (e.t) {
    case "move": return { lines: at ? [at] : [] };
    case "down": case "up": return { lines: [...(at ? [at] : []), `${e.t === "down" ? "mousedown" : "mouseup"} ${BUTTON(e.b)}`] };
    case "wheel": {
      st.wx = (st.wx || 0) + (Number(e.dx) || 0);
      st.wy = (st.wy || 0) + (Number(e.dy) || 0);
      const lines = at ? [at] : [];
      const ny = Math.trunc(st.wy / WHEEL_NOTCH_PX), nx = Math.trunc(st.wx / WHEEL_NOTCH_PX);
      st.wy -= ny * WHEEL_NOTCH_PX; st.wx -= nx * WHEEL_NOTCH_PX;
      if (ny) lines.push(`click --repeat ${Math.min(30, Math.abs(ny))} --delay 1 ${ny > 0 ? 5 : 4}`);
      if (nx) lines.push(`click --repeat ${Math.min(30, Math.abs(nx))} --delay 1 ${nx > 0 ? 7 : 6}`);
      return { lines };
    }
    case "key": { const k = keyCombo(e); return { lines: k ? [`key --clearmodifiers --delay 0 ${k}`] : [] }; }
    case "text": {
      const s = typeof e.text === "string" ? e.text : ""; // complete: its cap is the message's (browsers.js TEXT_MAX)
      if (!s) return { lines: [] };
      if (e.paste === true || s.length > CHANNEL_TEXT_MAX || /[\r\n\t]/.test(s)) return { lines: [], text: s, paste: true };
      if (PLAIN_TEXT.test(s)) return { lines: [...s].map((c) => `key --clearmodifiers --delay 0 ${charKeysym(c)}`) };
      return { lines: [], text: s };
    }
    default: return { lines: [] };
  }
}

// ── Processes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Where they run: where the display is — B, or the project container of a relocated project (`instance`, runtime/inProject.js).
const envWith = (display, more = {}) => ({ ...process.env, DISPLAY: display, ...more });
const run = (instance, cmd, args, opts) => inProject(instance, cmd, args, opts);

// Text as keystrokes: for Chrome's own interface (address bar, find bar), which CDP does not reach, and for a page that takes only keys.
// A one-off `xdotool type`, best effort — see "Typing" for what it does to characters beyond ASCII. Over stdin, never as an argument: a
// process list is readable to everybody, and what is pasted may be a password. Without a UTF-8 locale (the backend runs without LANG)
// xdotool aborts at the first such character. A cap, because every character costs a keystroke and all input behind it waits; for the
// same reason the delay (which only the characters beyond ASCII need) shrinks for a long text.
export const KEYS_TEXT_MAX = 4096;
const delayFor = (text) => (PLAIN_TEXT.test(text) ? 0 : Math.min(30, Math.floor(5_000 / text.length)));
const UTF8 = Object.freeze({ LANG: "C.UTF-8", LC_ALL: "C.UTF-8" });
export const typeArgs = (text) => ["type", "--clearmodifiers", "--delay", String(delayFor(text)), "--file", "-"];

// How long "the focus is in Chrome's own interface" is believed without asking again (each question costs half a second there). A click
// or a key may move the focus, and so may a page (`moved`); what moves it without a sign is caught by the time.
export const OUTSIDE_MS = 2_000;
const ABORT_MS = 300; // then an xdotool that still types is killed
/** Longer than this nobody waits for the end of one (a project container whose docker does not answer): then it may still type. */
export const ABORT_MAX_MS = 5_000;

/** The input channel of a display, ONE for all its viewers and for as long as the browser lives: send(event) for every client event;
 *  rest() when the last viewer leaves (releases held buttons, ends the channel once everything has arrived; the next event starts a new
 *  one); moved() when a tab came, went or changed its address; close() with the browser; abort() → promise: once it has resolved to true, nothing arrives
 *  any more, not even the rest of a text or what waits behind it, and this channel is over (browsers.js lockBrowser); false: an xdotool did not end in time.
 *  `insert({ text, paste }, { press, settled, hand, over })` puts text into the focused page (browser-text.js insertAtFocus); `onCut(max)`: only so many characters of a text could be typed.
 *  ONE order for everything: script lines go straight into the channel while no text is on its way; until a text has arrived,
 *  everything after it waits in `queue` — "foo" then Enter must not become Enter then "foo". Restarts the xdotool process when it ends. */
export function createInput({ display, instance = null, insert, onCut = () => {}, outsideMs = OUTSIDE_MS, abortMaxMs = ABORT_MAX_MS }) {
  let proc = null, closed = false, resting = false, busy = false, aborted = false;
  let outsideUntil = 0, moves = 0; // the focus is known to be in Chrome's own interface until then; counts what may have moved it
  const st = { wx: 0, wy: 0 };
  const queue = []; // { lines, moves } | { text, paste } waiting behind a text
  const held = new Set(); // buttons down (a viewer leaving mid-drag must not leave them down on the display)
  const alive = new Set(); // every xdotool that has not ended
  let used = false; // anything was ever pressed on the display
  const start = (...a) => { used = true; const p = run(instance, "xdotool", ...a); alive.add(p); for (const e of ["exit", "error"]) p.on(e, () => alive.delete(p)); return p; };
  // The step that gives the page its text goes through here: none after abort(), and abort() waits for one on its way.
  let handing = null;
  const hand = (step) => (aborted ? null : (handing = step()));
  const channel = () => {
    if (proc && proc.exitCode === null && !proc.killed) return proc;
    proc = start(["-"], { env: envWith(display), stdio: ["pipe", "ignore", "ignore"] });
    proc.on("error", () => {});
    return proc;
  };
  // Through the ONE stdin path (providers/kind-stdin.js): an xdotool that died must not take B down with an EPIPE; the next
  // line starts a new channel.
  const write = (lines) => { if (!aborted) writeStdin(channel(), lines.join("\n") + "\n"); };
  // Everything written so far is on the display: xdotool ends once it has carried out its input. The next line starts a new one.
  const channelDone = () => new Promise((done) => {
    const p = proc;
    proc = null;
    if (!p || p.exitCode !== null || p.signalCode !== null) return done();
    p.on("exit", done); p.on("error", done);
    closeStdin(p);
  });
  const moved = () => { outsideUntil = 0; moves++; };
  // In Chrome's own interface on ONE line, as Chrome pastes into its address bar: a line break would be typed as Return. In a page it is
  // one — a console that reads keys gets its lines.
  const typeKeys = (text, oneLine) => new Promise((done) => {
    const whole = oneLine ? text.replace(/[\x00-\x1f\x7f]+/g, " ") : text.replace(/\r\n?/g, "\n");
    const part = whole.slice(0, KEYS_TEXT_MAX);
    if (part.length < whole.length) onCut(KEYS_TEXT_MAX);
    const p = start(typeArgs(part), { env: envWith(display, UTF8), envAlways: Object.keys(UTF8), stdio: ["pipe", "ignore", "ignore"] });
    p.on("exit", done); p.on("error", done);
    writeStdin(p, part, { close: true });
  });
  const deliver = async ({ text, paste }) => {
    let where = "elsewhere";
    if (Date.now() >= outsideUntil) {
      const before = moves;
      where = await insert({ text, paste: !!paste }, { press: () => write([`key --clearmodifiers --delay 0 ${PROBE_KEY}`]), settled: channelDone, hand, over: () => aborted });
      if (where === "page") return;
      outsideUntil = where === "elsewhere" && before === moves ? Date.now() + outsideMs : 0;
    }
    await channelDone(); // another process must not overtake it
    if (aborted) return;
    await typeKeys(text, where === "elsewhere");
  };
  // `work` has the display to itself; what comes meanwhile waits.
  const alone = (work) => {
    busy = true;
    const done = () => { busy = false; drain(); };
    work.then(done, done);
  };
  const drain = () => {
    while (!busy && queue.length) {
      const item = queue.shift();
      if (item.moves) moved();
      if (item.lines) write(item.lines);
      else alone(deliver(item));
    }
    if (resting && !busy && proc) alone(channelDone()); // a viewer who comes now waits behind what the last one has typed
  };
  const rest = () => {
    for (const b of held) queue.push({ lines: inputLines({ t: "up", b }).lines });
    held.clear();
    resting = true;
    drain(); // a text on its way still arrives, and what waits behind it; then the channel ends
  };
  return {
    send(e) {
      if (closed) return;
      resting = false;
      if (e?.t === "down") held.add(e.b | 0); else if (e?.t === "up") held.delete(e.b | 0);
      const { lines, text, paste } = inputLines(e, st);
      if (lines.length) queue.push({ lines, moves: e.t === "key" || e.t === "down" });
      if (text) queue.push({ text, paste });
      drain();
    },
    rest,
    moved,
    used: () => used,
    close() {
      if (closed) return;
      rest();
      closed = true;
    },
    async abort() {
      queue.length = 0;
      if (held.size) write([...held].flatMap((b) => inputLines({ t: "up", b }).lines));
      held.clear();
      closed = aborted = true;
      if (proc) closeStdin(proc);
      const left = [...alive];
      const late = setTimeout(() => { for (const p of left) p.kill(); }, ABORT_MS);
      // In a project container the end of the child is only that of its docker client; the program there ends with the quiet (inProject.js).
      const ended = left.map(async (p) => { if (alive.has(p)) await new Promise((r) => { p.once("exit", r); p.once("error", r); }); await p.inProject?.afterQuiet?.(); });
      let cap = null;
      const all = await Promise.race([Promise.all([handing, ...ended]).then(() => true), new Promise((r) => { cap = setTimeout(r, abortMaxMs, false); })]);
      clearTimeout(late);
      clearTimeout(cap);
      return all;
    },
  };
}

/** A word of probes for a display whose input channel is over (browser-text.js inputArrived): the same way, one xdotool each. `end()` when nobody listens any more. */
export function createProbe({ display, instance = null }) {
  const alive = new Set();
  let last = Promise.resolve();
  return {
    press(word) {
      const p = run(instance, "xdotool", ["-"], { env: envWith(display), stdio: ["pipe", "ignore", "ignore"] });
      alive.add(p);
      last = new Promise((done) => { for (const e of ["exit", "error"]) p.on(e, () => { alive.delete(p); done(); }); });
      writeStdin(p, [...word].map((c) => `key --clearmodifiers --delay 0 ${c === "S" ? "shift+" : ""}${PROBE_KEY}\n`).join(""), { close: true });
    },
    settled: () => last,
    end() { for (const p of alive) p.kill(); },
  };
}

/** ffmpeg's arguments for a region of pw x ph pixels at the top left of `display`. */
// Without the mouse pointer (-draw_mouse 0): a pointer in the picture trails the viewer's own by the round trip; the viewer sees
// only its own pointer, which is where the next input lands anyway.
export function captureArgs(display, { pw, ph }) {
  return [
    "-hide_banner", "-loglevel", "error", "-nostdin",
    "-f", "x11grab", "-draw_mouse", "0", "-framerate", String(DISPLAY_FPS), "-video_size", `${pw}x${ph}`, "-i", `${display}.0+0,0`,
    "-c:v", "libx264", "-preset", "superfast", "-tune", "zerolatency", "-profile:v", "baseline", "-pix_fmt", "yuv420p",
    "-crf", "26", "-g", String(GOP_FRAMES), "-bf", "0", "-x264-params", "aud=1:repeat-headers=1",
    "-f", "h264", "pipe:1",
  ];
}

/**
 * The shared encoder of one display. `onFrame(au, key)` for every access unit; `gop()` the units since the last key frame (a viewer
 * joining or resyncing gets them as a burst and is at the current picture at once). `resize(size)` restarts ffmpeg for the new region
 * (the next unit is a key frame). `close()` ends it. `onEnd(reason)` when ffmpeg ends by itself.
 */
export function createCapture({ display, instance = null, size, onFrame, onEnd = () => {} }) {
  let proc = null, closed = false, gop = [], generation = 0;
  const start = () => {
    const gen = ++generation;
    gop = [];
    const vs = videoSize(size);
    proc = run(instance, "ffmpeg", captureArgs(display, vs), { env: envWith(display), stdio: ["ignore", "pipe", "pipe"] });
    let rest = Buffer.alloc(0), err = "";
    proc.stdout.on("data", (d) => {
      if (gen !== generation) return;
      const r = splitAccessUnits(rest.length ? Buffer.concat([rest, d]) : d);
      rest = Buffer.from(r.rest);
      for (const u of r.units) {
        const au = Buffer.from(u);
        const key = isKeyUnit(au);
        if (key) gop = [];
        if (!gop.length && !key) continue; // nothing usable before the first key frame
        gop.push(au);
        onFrame(au, key);
      }
    });
    proc.stderr.on("data", (d) => { err = (err + d).slice(-400); });
    proc.on("error", () => {});
    proc.on("exit", (code) => { if (gen === generation && !closed) onEnd(`ffmpeg ended (${code}): ${err.trim()}`); });
  };
  start();
  return {
    gop: () => gop.slice(),
    get size() { return size; },
    resize(next) {
      if (closed || (next.w === size.w && next.h === size.h)) return;
      size = next;
      const old = proc;
      start();
      try { old.kill("SIGKILL"); } catch {}
    },
    close() { closed = true; generation++; try { proc.kill("SIGKILL"); } catch {} },
  };
}
