// The setting "how the browser is streamed" (`browser_stream`): "frames" — a JPEG per image, as always — or "video" — H.264 through
// browser-video.js where the client can decode it, the server has ffmpeg and a video slot is free; otherwise frames. ONE place that
// reads and writes it: browsers.js asks it per viewer, the route GET/PUT /api/browser-stream (settings/routes.js) shows and sets it.
// Server-side, per installation (= per user container): it applies to every web client of this user. iOS and the desktop client
// (which draws natively) do not take video yet; for them nothing changes.
import * as store from "./store.js";

export const BROWSER_STREAM_SETTING = "browser_stream";
export const BROWSER_STREAM_MODES = Object.freeze(["frames", "video"]);
/** Until the video mode has proven itself live: frames. */
export const BROWSER_STREAM_DEFAULT = "frames";

/** The mode in force — an unknown stored value counts as the default, never as video. */
export function browserStreamMode() {
  const v = store.getSetting(BROWSER_STREAM_SETTING);
  return BROWSER_STREAM_MODES.includes(v) ? v : BROWSER_STREAM_DEFAULT;
}

/** Set the mode → the mode set, or null (not a known mode; nothing written). */
export function setBrowserStreamMode(mode) {
  if (!BROWSER_STREAM_MODES.includes(mode)) return null;
  store.setSetting(BROWSER_STREAM_SETTING, mode);
  return mode;
}
