// Is a browser open in its own window right now? Then the right chat bar does not show it a second time.
//
// Why: the own browser's window follows the size of whoever watches it. With the bar AND the extra window watching, both sent
// their size, the bar's narrow, tall box won, and the extra window showed a portrait browser in a wide window. So while the
// extra window (web/src/app/browser/page.tsx) is open, the bar shows a note in place of its pane — its viewer is gone and the
// window's size applies.
//
// How the two learn of each other: a BroadcastChannel of this origin (every tab and window of the same app, no server). The
// window announces itself (`open`) at once, again every HEARTBEAT_MS, and says `closed` when it goes (pagehide). A bar that
// mounts asks (`who`) and every window answers. A window that dies without `closed` (crash, killed process) counts as open
// only until STALE_MS after its last word — then the bar shows its pane again by itself. The bar can ask the window to close
// (`close`): a window opened by script may close itself.
//
// The key of a window is what its address asks for (`windowTarget`), not the address text: the bar builds the address one way,
// the pill another, and the parameters may come in any order.
//
// Not covered: another device (an extra window on one computer and the bar on another, or iOS) — the channel is per browser
// profile. There both still watch, as before.
import { windowTarget } from "./browser-choice.js";

export const PRESENCE_CHANNEL = "cbase-browser-window";
export const HEARTBEAT_MS = 2000;
export const STALE_MS = 5000;

export type PresenceMessage = { t: "open" | "closed" | "close"; key: string } | { t: "who" };

/** The key of an extra window's address (path with query, or only the query); null for an address that names no browser. */
export function windowKey(url: string): string | null {
  const s = String(url || "");
  const q = s.indexOf("?");
  const target = windowTarget(q < 0 ? "" : s.slice(q));
  switch (target.kind) {
    case "profile": return `profile:${target.profile}`;
    case "scope": return `scope:${target.apiBase}${target.chat ? `#${target.chat}` : ""}`;
    case "id": return `id:${target.id}`;
    default: return null;
  }
}

/** A message read from the channel, or null for anything else (another app's message, a broken one). */
export function readMessage(data: unknown): PresenceMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { t?: unknown; key?: unknown };
  if (d.t === "who") return { t: "who" };
  if ((d.t === "open" || d.t === "closed" || d.t === "close") && typeof d.key === "string" && d.key) return { t: d.t, key: d.key };
  return null;
}

/** The windows a bar knows of: key → time of the last `open`. Returns a new map (React state). */
export function presenceStep(seen: ReadonlyMap<string, number>, msg: PresenceMessage | null, now: number): Map<string, number> {
  const next = new Map(seen);
  if (msg?.t === "open") next.set(msg.key, now);
  else if (msg?.t === "closed") next.delete(msg.key);
  return next;
}

/** Is the window with this key open (last word not older than STALE_MS)? */
export function windowOpen(seen: ReadonlyMap<string, number>, key: string | null, now: number): boolean {
  if (!key) return false;
  const at = seen.get(key);
  return at !== undefined && now - at <= STALE_MS;
}

/** When the bar must look again (the earliest moment a known window turns stale), or null. */
export function nextStale(seen: ReadonlyMap<string, number>, now: number): number | null {
  let next: number | null = null;
  for (const at of seen.values()) {
    const t = at + STALE_MS + 1;
    if (t > now && (next === null || t < next)) next = t;
  }
  return next;
}

/** The part of a BroadcastChannel this module uses (the test passes its own). */
export type Channel = {
  postMessage: (m: PresenceMessage) => void;
  addEventListener: (type: "message", fn: (e: { data: unknown }) => void) => void;
  removeEventListener: (type: "message", fn: (e: { data: unknown }) => void) => void;
  close: () => void;
};

/**
 * The extra window's side: announces `key`, repeats it, answers `who`, closes itself on `close`, says `closed` at the end.
 * Returns the stop. `timers` and `onClose` are the window's (the test passes its own).
 */
export function announceWindow(
  channel: Channel,
  key: string,
  { setInterval: every, clearInterval: stopEvery, onClose }: {
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (h: unknown) => void;
    onClose: () => void;
  },
): () => void {
  const open = () => channel.postMessage({ t: "open", key });
  const on = (e: { data: unknown }) => {
    const m = readMessage(e.data);
    if (m?.t === "who") open();
    else if (m?.t === "close" && m.key === key) onClose();
  };
  channel.addEventListener("message", on);
  open();
  const h = every(open, HEARTBEAT_MS);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    stopEvery(h);
    channel.removeEventListener("message", on);
    channel.postMessage({ t: "closed", key });
  };
}
