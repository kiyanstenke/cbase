// The setting "push an unwatched browser into the background after …" (`browser_background_min`): how many minutes after the last
// viewer left and no turn holds it a user browser's pages are hidden (browsers.js armIdle/background) — or never, the default. Hidden
// means what a minimized window means to a page: document.visibilityState "hidden", no animation frames, timers throttled to about
// one per second. The pages keep their state; the next viewer or turn shows them again.
// ONE place that reads and writes it: browsers.js asks it when a browser becomes unwatched, the route GET/PUT /api/browser-background
// (settings/routes.js) shows and sets it. Per installation (= per user container), like browser_stream.
import * as store from "./store.js";

export const BROWSER_BACKGROUND_SETTING = "browser_background_min";
/** The choices in minutes besides "never" (null). */
export const BROWSER_BACKGROUND_CHOICES = Object.freeze([1, 5, 15, 60]);

/** The minutes in force, or null = never. An unknown stored value counts as never — never as some delay nobody chose. Without a
 *  store (a test that runs browsers.js alone) also never. */
export function browserBackgroundMin() {
  let v;
  try { v = store.getSetting(BROWSER_BACKGROUND_SETTING); } catch { return null; }
  const n = Number(v);
  return v !== "" && BROWSER_BACKGROUND_CHOICES.includes(n) ? n : null;
}

/** Set it: `minutes` one of the choices, or null / "never" → { ok: true, minutes } (minutes null = never); anything else
 *  → { ok: false } and nothing written. */
export function setBrowserBackgroundMin(minutes) {
  if (minutes === null || minutes === "never") {
    store.setSetting(BROWSER_BACKGROUND_SETTING, "never");
    return { ok: true, minutes: null };
  }
  if (typeof minutes !== "number" || !BROWSER_BACKGROUND_CHOICES.includes(minutes)) return { ok: false };
  store.setSetting(BROWSER_BACKGROUND_SETTING, String(minutes));
  return { ok: true, minutes };
}
