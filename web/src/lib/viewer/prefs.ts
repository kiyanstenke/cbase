// The viewer's settings per DEVICE (spec "Datei-Viewer" E8): font size, line width, whether the table of contents stands, and the
// size of the file window. In localStorage under ONE key; whatever is read is checked and clamped — a value from an older version, a
// hand edit or another screen never breaks the window.

export const PREFS_KEY = "cbase-viewer-v1";

export const FONT_MIN = 11;
export const FONT_MAX = 24;
export const FONT_DEFAULT = 14;
/** The smallest file window (px); smaller and the header no longer fits. */
export const WINDOW_MIN = { w: 420, h: 320 };
/** What stays free around the window at least (px). */
export const WINDOW_MARGIN = 16;

export type Width = "narrow" | "wide";
export type WindowSize = { w: number; h: number };
export type ViewerPrefs = { font: number; width: Width; toc: boolean; window: WindowSize | null };

export const DEFAULT_PREFS: ViewerPrefs = { font: FONT_DEFAULT, width: "narrow", toc: true, window: null };

export const clampFont = (n: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)));

/** A window size inside the viewport: at least `WINDOW_MIN` (unless the viewport itself is smaller), at most viewport − margin. */
export function clampWindow(size: WindowSize, viewport: WindowSize): WindowSize {
  const maxW = Math.max(1, viewport.w - 2 * WINDOW_MARGIN), maxH = Math.max(1, viewport.h - 2 * WINDOW_MARGIN);
  return {
    w: Math.round(Math.min(maxW, Math.max(Math.min(WINDOW_MIN.w, maxW), size.w))),
    h: Math.round(Math.min(maxH, Math.max(Math.min(WINDOW_MIN.h, maxH), size.h))),
  };
}

/** The window's size when nothing is stored: as before the viewer (980 × min(88 % of the height, 900)). */
export function defaultWindow(viewport: WindowSize): WindowSize {
  return clampWindow({ w: 980, h: Math.min(viewport.h * 0.88, 900) }, viewport);
}

/** A drag on an edge or the corner: the size it started with, how far the pointer moved, which edges move. The window stays centred,
 *  so a drag on the right edge grows it by twice the distance (both sides move apart). */
export function dragWindow(start: WindowSize, dx: number, dy: number, edges: { x: boolean; y: boolean }, viewport: WindowSize): WindowSize {
  return clampWindow({ w: edges.x ? start.w + 2 * dx : start.w, h: edges.y ? start.h + 2 * dy : start.h }, viewport);
}

const isSize = (v: unknown): v is WindowSize =>
  !!v && typeof v === "object" && Number.isFinite((v as WindowSize).w) && Number.isFinite((v as WindowSize).h) && (v as WindowSize).w > 0 && (v as WindowSize).h > 0;

/** Read and checked; anything unknown falls back to the default value of THAT field. */
export function parsePrefs(raw: string | null): ViewerPrefs {
  let v: Record<string, unknown> = {};
  try { const p = raw ? JSON.parse(raw) : null; if (p && typeof p === "object" && !Array.isArray(p)) v = p; } catch { /* default */ }
  return {
    font: typeof v.font === "number" && Number.isFinite(v.font) ? clampFont(v.font) : DEFAULT_PREFS.font,
    width: v.width === "wide" ? "wide" : "narrow",
    toc: typeof v.toc === "boolean" ? v.toc : DEFAULT_PREFS.toc,
    window: isSize(v.window) ? { w: Math.round(v.window.w), h: Math.round(v.window.h) } : null,
  };
}

export function readPrefs(storage: Pick<Storage, "getItem"> | null): ViewerPrefs {
  try { return parsePrefs(storage?.getItem(PREFS_KEY) ?? null); } catch { return { ...DEFAULT_PREFS }; }
}

export function writePrefs(storage: Pick<Storage, "setItem"> | null, prefs: ViewerPrefs): void {
  try { storage?.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage full or blocked: the setting lasts this session */ }
}
