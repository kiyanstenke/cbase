// The pure rules of the streamed browser around its session: the loop breaker and the pane's target. No DOM and no React, so
// `web/test/browser-stream.test.mjs` can check them without a browser; BrowserPane recomputes none of it, it calls in here. The
// stream itself (wire, decoder, input) is lib/browser-display.ts.
//
// The incident: after closing the LAST tab the session lived on without a tab, the stream said “gone”, the pane called ensure(), ensure
// found the SAME session, the next stream said “gone” again: the endless “reload tab” loop. The server now creates replacement tabs
// (browsers.js, saveTab); this module is the second half: even if the server does not cooperate, “gone” may trigger ensure() at most
// ONCE per incident. An incident ends with the first FRAME (the browser delivers a picture again) or with the click on “Start
// browser”, not with “hello”: if Chromium dies after the CDP connect, the viewer sees “hello” and then “gone”, never a frame, and a
// reset on “hello” would count every round from scratch: a start loop with one Chromium start per second.

/** The state: how many “gone” have arrived since the last frame (or the last click). */
export type GoneState = number;

export const GONE_STATE_START: GoneState = 0;

/** Advance by one stream event: “gone” counts up, a frame resets. */
export function countGone(state: GoneState, event: "frame" | "gone"): GoneState {
  if (event === "gone") return state + 1;
  return GONE_STATE_START;
}

/** Whether the pane may call ensure() by itself after this state: only after the FIRST “gone” in a row. From the second on it shows
 *  “Browser was terminated.” with the button: the human decides. */
export function ensureAfterGone(state: GoneState): boolean {
  return state <= 1;
}

// ── The browser of a chat ─────────────────────────────────────────────────────────────────────────────────────────────
// A pane's TARGET is its apiBase together with the chat; when it changes, BrowserPane resets everything (session, display, held state,
// picture) and discards an answer from ensure() that was in flight for the OLD target, otherwise it would put the old chat's session
// into the new chat's pane.

/** The key of a pane's target. */
export function ensureTarget(apiBase: string | undefined, chatId: string | null | undefined): string {
  return `${apiBase || ""}\n${chatId || ""}`;
}

/** Does the answer of an ensure() still apply, i.e. is the target it was fetched for still the pane's? */
export function responseApplies(asked: string, now: string): boolean {
  return asked === now;
}
