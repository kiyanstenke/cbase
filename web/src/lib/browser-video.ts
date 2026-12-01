// The video mode of the streamed browser on the web: H.264 frames from the server (server/backend/electron/server/browser-video.js)
// decoded with WebCodecs (`VideoDecoder`). No DOM and no clock: BrowserPane gives it the decoder class and draws what comes out;
// web/test/browser-video.test.mjs checks it with a stand-in decoder.
//
//   config({ codec, description })  the server's encoder (re)started: a fresh decoder for its sequence; until its key frame, nothing
//                                    else is decoded
//   push(header, bytes)              one encoded frame (header `v: 1`, `key`); → false if it was not taken (no decoder yet, a delta
//                                    frame while waiting for a key frame — then `onKeyNeeded` asks the server for a new one: at
//                                    the first such delta and again every KEY_ASK_EVERY dropped ones, in case a request got lost)
//   close()                          end the decoder
// Out: `onImage(frame, header)` per decoded image in order (the caller draws and CLOSES the frame), `onFail(reason)` once when the
// decoder fails — the caller then asks the server for JPEG again (action "off").

/** While waiting for a key frame, ask again after this many dropped delta frames (no clock in here: frames are the clock). */
export const KEY_ASK_EVERY = 30;
/** How long a viewer told "video" waits for the decoder configuration before it asks for JPEG (BrowserPane). */
export const VIDEO_CONFIG_WAIT_MS = 4000;

export type VideoConfig = { codec: string; description: string };
export type VideoHeader = { tab: string; seq: number; w: number; h: number; v?: number; key?: boolean; dup?: number };

type Chunk = { type: "key" | "delta"; timestamp: number; data: Uint8Array };
type DecoderLike = {
  configure(c: { codec: string; description: Uint8Array; optimizeForLatency?: boolean }): void;
  decode(chunk: unknown): void;
  close(): void;
  readonly state?: string;
};
export type DecoderClass<F> = new (init: { output: (frame: F) => void; error: (e: unknown) => void }) => DecoderLike;
export type ChunkClass = new (init: Chunk) => unknown;

/** Base64 → bytes (the avcC record comes as text in the `video` event). */
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Can this page decode the server's video at all? WebCodecs present — the codec itself is checked at the first config (an error
 *  there falls back to JPEG). */
export const videoDecodable = (g: { VideoDecoder?: unknown; EncodedVideoChunk?: unknown } = globalThis as never): boolean =>
  typeof g.VideoDecoder === "function" && typeof g.EncodedVideoChunk === "function";

export function videoSink<F>(o: {
  Decoder: DecoderClass<F>;
  Chunk: ChunkClass;
  onImage: (frame: F, header: VideoHeader) => void;
  onKeyNeeded: () => void;
  onFail: (reason: string) => void;
}) {
  let dec: DecoderLike | null = null;
  let headers: VideoHeader[] = []; // the headers of the frames handed to the decoder, in order — each output takes the first
  let waitingKey = true;
  let dropped = 0; // delta frames dropped while waiting for the key frame
  let failed = false;
  let ts = 0; // a strictly increasing timestamp per chunk (the decoder wants one; the image order is the feed order)

  const fail = (reason: string) => {
    if (failed) return;
    failed = true;
    try { dec?.close(); } catch { /* already closed */ }
    dec = null;
    o.onFail(reason);
  };

  return {
    config(c: VideoConfig) {
      if (failed) return;
      try { dec?.close(); } catch { /* already closed */ }
      headers = [];
      waitingKey = true;
      dropped = 0;
      const mine: { d: DecoderLike | null } = { d: null };
      try {
        mine.d = new o.Decoder({
          output: (frame) => {
            // An old decoder's late image is dropped BEFORE it takes a header — the queue belongs to the current decoder.
            const h = dec === mine.d ? headers.shift() : undefined;
            if (!h) { (frame as { close?: () => void }).close?.(); return; }
            o.onImage(frame, h);
          },
          error: (e) => { if (dec === mine.d) fail(`decode: ${String((e as Error)?.message || e)}`); },
        });
        mine.d.configure({ codec: c.codec, description: fromBase64(c.description), optimizeForLatency: true });
        dec = mine.d;
      } catch (e) {
        fail(`configure: ${String((e as Error)?.message || e)}`);
      }
    },
    push(header: VideoHeader, bytes: Uint8Array): boolean {
      if (failed || !dec) return false;
      if (waitingKey && !header.key) {
        // A delta frame without its key frame cannot be decoded — ask for a key frame (the server restarts its encoder), not for
        // every delta again: the answer is on its way.
        if (dropped++ % KEY_ASK_EVERY === 0) o.onKeyNeeded();
        return false;
      }
      waitingKey = false;
      headers.push(header);
      try {
        dec.decode(new o.Chunk({ type: header.key ? "key" : "delta", timestamp: ++ts, data: bytes }));
      } catch (e) {
        fail(`decode: ${String((e as Error)?.message || e)}`);
        return false;
      }
      return true;
    },
    close() { failed = true; try { dec?.close(); } catch { /* already closed */ } dec = null; },
    get failed() { return failed; },
    /** A decoder is configured (the server's encoder delivered its configuration). */
    get configured() { return dec !== null; },
  };
}
