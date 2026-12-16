// Notes on the code map's functions (spec "Notizen an Funktionen der Codekarte", NO1/NO2), the pure part of the web side:
//
//   - the notes per function, newest first (the note window's order, the count on the box, the hover card's first line);
//   - the orphans (NO1): notes whose function is not in the current graph — they stay and are listed apart;
//   - the first line of a note (markdown markers off, cut), what a new note is bound to, whether a text may be saved;
//   - where the note window stands in the pane (beside the point it was opened at, above it in the lower half).
//
// No React, no fetch: web/test/codemap-notes.test.mjs compiles and runs it with sabotages.
import type { CodemapFunction } from "./api/codemap.js";
import type { CodeNote } from "./api/notes.js";
import { NOTE_MAX } from "./api/notes.js";

/** Newest first: by creation (an edit does not move a note), the id breaks a tie so the order is stable. */
export function newestFirst(notes: readonly CodeNote[]): CodeNote[] {
  return [...notes].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
}

/** The notes per function id, each list newest first. */
export function notesByFn(notes: readonly CodeNote[]): Map<string, CodeNote[]> {
  const out = new Map<string, CodeNote[]>();
  for (const n of newestFirst(notes)) {
    const l = out.get(n.fn);
    if (l) l.push(n); else out.set(n.fn, [n]);
  }
  return out;
}

/** The count per function (the grey mark on a box or row). */
export function noteCounts(byFn: ReadonlyMap<string, readonly CodeNote[]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [fn, l] of byFn) if (l.length > 0) out.set(fn, l.length);
  return out;
}

/** NO1: the notes whose function the graph no longer has, newest first. Without a graph there are none (unknown is not gone). */
export function orphanNotes(notes: readonly CodeNote[], functions: readonly { id: string }[] | null): CodeNote[] {
  if (!functions) return [];
  const ids = new Set(functions.map((f) => f.id));
  return newestFirst(notes.filter((n) => !ids.has(n.fn)));
}

/** The first line with words of a note, without its markdown markers (heading, quote, list, emphasis, code ticks), cut at `max`. */
export function firstLine(text: string, max = 100): string {
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)*/, "").replace(/[*_`~]+/g, "").trim();
    if (line) return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  }
  return "";
}

/** What a new note is bound to: the function's id, its file and its display name (`Class.method`). */
export function noteTarget(f: Pick<CodemapFunction, "id" | "file" | "name" | "container">): { fn: string; file: string; name: string } {
  return { fn: f.id, file: f.file, name: f.container ? `${f.container}.${f.name}` : f.name };
}

/** A text may be saved: something after trim, at most NOTE_MAX characters. */
export function noteTextOk(text: string): boolean {
  const s = text.trim();
  return s.length > 0 && s.length <= NOTE_MAX;
}

export const NOTE_W = 340;
const NOTE_GAP = 12;
const NOTE_EDGE = 12;
/** The note window beside the point (x, y) in a pane of w × h: right of it, or left when there is no room; below it in the upper
 *  half, above it in the lower half, its height capped at the room on that side. */
export function notePlace(x: number, y: number, w: number, h: number): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const right = x + NOTE_GAP + NOTE_W <= w - NOTE_EDGE;
  const left = Math.max(NOTE_EDGE, Math.min(right ? x + NOTE_GAP : x - NOTE_GAP - NOTE_W, w - NOTE_EDGE - NOTE_W));
  if (y > h / 2) return { left, bottom: Math.max(NOTE_EDGE, h - y), maxHeight: Math.max(160, y - NOTE_EDGE) };
  return { left, top: Math.max(NOTE_EDGE, y), maxHeight: Math.max(160, h - y - NOTE_EDGE) };
}
