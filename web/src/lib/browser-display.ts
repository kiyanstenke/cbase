// The full-display stream of the streamed browser on the web. Every streamed browser runs headful on its own virtual display; the
// server sends that display as H.264 (Annex B, Baseline, no B-frames) at a fixed 30 fps over ONE WebSocket, and takes mouse, wheel,
// keys and text back on the same socket. The picture carries Chrome's own interface (tabs, address bar, menus) — the pane draws no
// rows of its own over it. The viewer sends its box size; the server sets the window to it, so the picture fits 1:1.
//
// Pure, no DOM and no clock of its own (`realClock` is handed to the pane, a test hands in another): BrowserPane (components/BrowserPane.tsx, BrowserStream) calls in here; web/test/browser-display.test.mjs
// checks it with a stand-in decoder.
//
// Server → client: text `{"event", "data"}` (hello, display, held, textCut, gone, pong); binary per frame
//   [u8 flags (bit 0 = key frame)][f64 LE server send time][one access unit, Annex B].
// Client → server: one JSON object per text message — size, move, down, up, wheel, key, text, keyframe, ping.

/** The ResizeObserver waits this long after the last change before it sends `size` (a drag of the bar sends one, not 60). */
export const SIZE_DEBOUNCE_MS = 150;
/** Keepalive and round trip: one `ping` this often. */
export const PING_MS = 5000;
/** While waiting for a key frame, ask again after this many dropped delta frames (a lost request; frames are the clock here). */
export const KEY_ASK_EVERY = 30;

/** A socket that closes without having opened this many times in a row: the browser is not there (an upgrade refused with 404 —
 *  the backend restarted and lost the session). The pane then takes the "gone" path; an open socket that drops reconnects. */
export const CONNECT_FAILURES_MAX = 3;

/** The same for a pane that already had its line: a network that is away for a moment (a laptop waking up, a restarting server) gets
 *  about 18 s before the pane gives up. */
export const RECONNECT_FAILURES_MAX = 8;

/** What the pane does when its socket closes without "gone": `failures` counts the closes in a row that never opened (this one
 *  included; 0 = it was open), `had` says whether this pane was ever connected. Reconnect after a growing pause, capped at 5 s — or,
 *  after too many failures, give up as "gone". */
export function afterClose(failures: number, attempt: number, had = false): { action: "retry"; delay: number } | { action: "gone" } {
  if (failures >= (had ? RECONNECT_FAILURES_MAX : CONNECT_FAILURES_MAX)) return { action: "gone" };
  return { action: "retry", delay: Math.min(5000, 250 * 2 ** Math.max(0, attempt)) };
}

/** This many pings in a row without a word from the server (a pong, a frame, anything): the line is dead. A line that breaks without a
 *  close (Wi-Fi changed, laptop asleep, a proxy that forgot it) never reports it; the socket stays "open". Counted in pings, not in time:
 *  a hidden window's timers run slower, and that is no silence of the server. */
export const SILENT_PINGS_MAX = 3;

/** The longest text the server takes in one message (server browsers.js TEXT_MAX), in UTF-16 units as both count. */
export const TEXT_MAX = 1_000_000;
/** The message for a pasted text: whole and marked as a paste, because a page treats one differently from typing — so never in parts.
 *  Null: there is nothing to paste, or it is too long and the user is told. */
export const pasteMessage = (text: string) => (text && text.length <= TEXT_MAX ? { t: "text", text, paste: true } : null);

/** How long the pane says that a paste did not arrive, or not whole. */
export const CUT_NOTE_MS = 10_000;

/** The time as the pane uses it: both return the way to stop. */
export type Clock = { after: (ms: number, fn: () => void) => () => void; every: (ms: number, fn: () => void) => () => void };
export const realClock: Clock = {
  after: (ms, fn) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  every: (ms, fn) => { const id = setInterval(fn, ms); return () => clearInterval(id); },
};

/** The window as the server reports it: CSS pixels (what input coordinates refer to) and the device scale of the video. */
export type Display = { w: number; h: number; scale: number };

/** The wire's address: the same origin as the API (empty API_BASE = the page itself), http → ws, https → wss; `w`/`h` the box, if
 *  measured already (the server then starts the window at that size). */
export function streamUrl(apiBase: string, page: string, browserId: string, box: { w: number; h: number } | null): string {
  const u = new URL(`${apiBase || ""}/api/browsers/${encodeURIComponent(browserId)}/stream`, page);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  if (box && box.w > 0 && box.h > 0) {
    u.searchParams.set("w", String(Math.floor(box.w)));
    u.searchParams.set("h", String(Math.floor(box.h)));
  }
  return u.toString();
}

/** A text message: `{ event, data }`, or null (not JSON, no event name). */
export function readEvent(text: string): { event: string; data: Record<string, unknown> } | null {
  try {
    const o = JSON.parse(text);
    if (!o || typeof o.event !== "string") return null;
    return { event: o.event, data: o.data && typeof o.data === "object" ? o.data : {} };
  } catch { return null; }
}

/** `display` of hello or of the display event — or null when a number is missing or not positive (never a guessed size). */
export function readDisplay(d: unknown): Display | null {
  if (!d || typeof d !== "object") return null;
  const { w, h, scale } = d as Record<string, unknown>;
  if (typeof w !== "number" || typeof h !== "number" || !(w > 0) || !(h > 0)) return null;
  return { w, h, scale: typeof scale === "number" && scale > 0 ? scale : 1 };
}

/** A binary message: key flag, server send time, the access unit (a view onto the same buffer) — or null when too short. */
export function readFrame(buf: ArrayBuffer): { key: boolean; sent: number; au: Uint8Array } | null {
  if (buf.byteLength < 10) return null;
  const v = new DataView(buf);
  return { key: (v.getUint8(0) & 1) === 1, sent: v.getFloat64(1, true), au: new Uint8Array(buf, 9) };
}

// ── Annex B ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The NAL units of an Annex B access unit, without their start codes (3- or 4-byte; the 4-byte one is 00 + a 3-byte one). */
export function nalUnits(au: Uint8Array): Uint8Array[] {
  const starts: number[] = []; // index of the first byte after each start code
  const codes: number[] = []; // index of the start code itself
  for (let i = 0; i + 2 < au.length; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) {
      codes.push(i > 0 && au[i - 1] === 0 ? i - 1 : i);
      starts.push(i + 3);
      i += 2;
    }
  }
  return starts.map((s, k) => au.subarray(s, k + 1 < starts.length ? codes[k + 1] : au.length)).filter((n) => n.length > 0);
}

/** The sequence parameter set (NAL type 7) of an access unit, or null. */
export function spsOf(au: Uint8Array): Uint8Array | null {
  return nalUnits(au).find((n) => (n[0] & 0x1f) === 7) ?? null;
}

/** The codec string for WebCodecs: `avc1.` + hex of profile_idc, constraint flags and level_idc (the three bytes after the SPS NAL
 *  header) — or null without an SPS. */
export function codecFrom(au: Uint8Array): string | null {
  const sps = spsOf(au);
  if (!sps || sps.length < 4) return null;
  return "avc1." + [sps[1], sps[2], sps[3]].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const sameBytes = (a: Uint8Array | null, b: Uint8Array | null) => {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

// ── The decoder ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//   push(frame)   one access unit from the wire → decoded, or dropped while the chain waits for its key frame
//   close()       end the decoder
// A key frame (re)configures the decoder when its SPS differs from the configured one (the window was resized — a new size is a new
// SPS) or when there is no decoder; Annex B, so WITHOUT `description`. A decoder error or a delta without its chain closes the decoder,
// asks for a key frame (`onKeyNeeded` → the pane sends `keyframe`) and drops every delta until the next key frame.

type Chunk = { type: "key" | "delta"; timestamp: number; data: Uint8Array };
type DecoderLike = {
  configure(c: { codec: string; optimizeForLatency?: boolean; hardwareAcceleration?: string }): void;
  decode(chunk: unknown): void;
  close(): void;
  readonly state?: string;
};
export type DecoderClass<F> = new (init: { output: (frame: F) => void; error: (e: unknown) => void }) => DecoderLike;
export type ChunkClass = new (init: Chunk) => unknown;

/** Can this page decode the stream at all? WebCodecs present. */
export const displayDecodable = (g: { VideoDecoder?: unknown; EncodedVideoChunk?: unknown } = globalThis as never): boolean =>
  typeof g.VideoDecoder === "function" && typeof g.EncodedVideoChunk === "function";

export function displaySink<F>(o: {
  Decoder: DecoderClass<F>;
  Chunk: ChunkClass;
  onImage: (frame: F) => void;
  onKeyNeeded: () => void;
}) {
  let dec: DecoderLike | null = null;
  let sps: Uint8Array | null = null;
  let waiting = true; // a joining viewer gets the latest key frame first — no request at the start
  let dropped = 0;
  let ts = 0; // strictly increasing per chunk (the decoder wants one; the image order is the feed order)

  const drop = () => {
    try { dec?.close(); } catch { /* closed already */ }
    dec = null;
    sps = null;
  };
  const lose = () => {
    drop();
    waiting = true;
    dropped = 0;
    o.onKeyNeeded();
  };
  const make = (codec: string) => {
    const d = new o.Decoder({
      output: (frame) => { if (dec === d) o.onImage(frame); else (frame as { close?: () => void }).close?.(); },
      error: () => { if (dec === d) lose(); },
    });
    d.configure({ codec, optimizeForLatency: true, hardwareAcceleration: "prefer-hardware" });
    return d;
  };

  return {
    /** → true if the unit went to the decoder. */
    push(f: { key: boolean; au: Uint8Array }): boolean {
      if (f.key) {
        const next = spsOf(f.au);
        if (!dec || dec.state === "closed" || (next && !sameBytes(next, sps))) {
          const codec = codecFrom(f.au);
          if (!codec) { if (!dec) { lose(); return false; } } // a key frame without SPS on a fresh chain cannot start it
          else {
            drop();
            try { dec = make(codec); sps = next; } catch { lose(); return false; }
          }
        }
        waiting = false;
        dropped = 0;
      } else if (waiting || !dec || dec.state === "closed") {
        if (!waiting) { lose(); return false; }
        dropped++;
        if (dropped % KEY_ASK_EVERY === 0) o.onKeyNeeded();
        return false;
      }
      try {
        dec!.decode(new o.Chunk({ type: f.key ? "key" : "delta", timestamp: (ts += 33_333), data: f.au }));
        return true;
      } catch {
        lose();
        return false;
      }
    },
    close: drop,
    get waiting() { return waiting; },
  };
}

// ── Input ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A client position → window CSS pixels: through the shown rectangle of the picture (whatever size it is drawn at), clamped to the
 *  window, one decimal. */
export function toWindow(
  p: { clientX: number; clientY: number },
  rect: { left: number; top: number; width: number; height: number },
  d: { w: number; h: number },
): { x: number; y: number } {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 };
  const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)) * 10) / 10;
  return {
    x: clamp(((p.clientX - rect.left) / rect.width) * d.w, d.w),
    y: clamp(((p.clientY - rect.top) / rect.height) * d.h, d.h),
  };
}

/** The CSS size the picture is shown at: the window size 1:1 — only scaled DOWN when the window is larger than the box (the server
 *  clamps the window to at least 320 × 240, the bar can be narrower; and for the moment between a resize and the new display). */
export function shownSize(d: { w: number; h: number }, box: { w: number; h: number } | null): { w: number; h: number } {
  if (!box || !(box.w > 0) || !(box.h > 0)) return { w: d.w, h: d.h };
  const f = Math.min(1, box.w / d.w, box.h / d.h);
  return { w: d.w * f, h: d.h * f };
}

/** Wheel deltas in CSS pixels (DOM_DELTA_PIXEL as is, LINE × 16, PAGE × the page height). The DOM sign: +deltaY = down. */
export function wheelPixels(e: { deltaX: number; deltaY: number; deltaMode: number }, pageH: number): { dx: number; dy: number } {
  const f = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1;
  return { dx: e.deltaX * f, dy: e.deltaY * f };
}

export type KeyMessage = { t: "key"; key: string; code: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean };
export type TextMessage = { t: "text"; text: string };

/** Keys that are only a modifier or no key at all: never sent (the server takes the modifiers with the key they modify). */
const SILENT = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "NumLock", "ScrollLock", "Fn", "FnLock", "Hyper", "Super", "OS", "Dead", "Process", "Unidentified", "Compose"]);

/** A keydown → what goes on the wire, or null (the browser handles it itself: a modifier alone, a dead key, a composition, ⌘/Ctrl+V —
 *  the paste event delivers the local clipboard as `text`).
 *   - printable character without Ctrl/⌘ → `text` (also with Option/Alt or AltGr: on a German Mac Option+L IS "@", on Windows
 *     AltGr arrives as Ctrl+Alt — both type a character);
 *   - a named key (Enter, Backspace, Tab, Escape, arrows, F-keys …) and anything with Ctrl/⌘ → `key`. */
export function keyMessage(e: {
  key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean;
  isComposing?: boolean; altGraph?: boolean;
}): KeyMessage | TextMessage | null {
  if (e.isComposing || SILENT.has(e.key) || !e.key) return null;
  const printable = [...e.key].length === 1;
  const shortcut = (e.ctrlKey && !e.altGraph) || e.metaKey;
  if (printable && shortcut && (e.key === "v" || e.key === "V")) return null;
  if (printable && !shortcut) return { t: "text", text: e.key };
  return { t: "key", key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
}
