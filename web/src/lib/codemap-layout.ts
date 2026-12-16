// The code map's automatic layout (spec E6): a small layered layout of its own (a Sugiyama variant, no dependency): callers left,
// callees right. Pure, no import (web/test/codemap.test.mjs compiles it alone).
//
//   1. Cycles are broken by a depth-first search in input order: an edge back to a node on the stack does not rank.
//   2. Rank = longest path from a source over the remaining edges, so every caller stands left of its callee.
//   3. Order within a column: a few barycentre sweeps (left to right, right to left) against the neighbours' positions.
//   4. Coordinates: columns as wide as their widest node plus a gap, nodes stacked with a gap, every column centred vertically.
//   Nodes without any edge do not stretch column 0: they go into a grid below the layered part.
//
// Plus the geometry the canvas draws with (`nodeSize`, `anchorPoint`, `edgePath`), so sizes and arrow ends live in one place.

export type LayoutNode = { key: string; w: number; h: number };
export type LayoutEdge = { from: string; to: string };
export type Point = { x: number; y: number };
export type Placed = Record<string, Point>;

export const GAP_X = 96;
export const GAP_Y = 28;

/** Columns per node (0 = leftmost). Exported for the test: every edge that ranks goes from a lower to a higher column. */
export function ranks(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): Map<string, number> {
  const keys = nodes.map((n) => n.key);
  const known = new Set(keys);
  const out = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const e of edges) if (e.from !== e.to && known.has(e.from) && known.has(e.to) && !out.get(e.from)!.includes(e.to)) out.get(e.from)!.push(e.to);
  // 1. Break cycles: an edge to a node still on the stack is dropped for ranking.
  const state = new Map<string, 1 | 2>();
  const forward = new Map<string, string[]>(keys.map((k) => [k, []]));
  const visit = (start: string) => {
    const stack: { k: string; i: number }[] = [{ k: start, i: 0 }];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top.k)![top.i++];
      if (next === undefined) { state.set(top.k, 2); stack.pop(); continue; }
      const s = state.get(next);
      if (s === 1) continue; // back edge
      forward.get(top.k)!.push(next);
      if (s === undefined) { state.set(next, 1); stack.push({ k: next, i: 0 }); }
    }
  };
  for (const k of keys) if (!state.has(k)) visit(k);
  // 2. Longest path over the acyclic edges (Kahn).
  const indeg = new Map<string, number>(keys.map((k) => [k, 0]));
  for (const k of keys) for (const v of forward.get(k)!) indeg.set(v, indeg.get(v)! + 1);
  const rank = new Map<string, number>(keys.map((k) => [k, 0]));
  const queue = keys.filter((k) => indeg.get(k) === 0);
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    for (const v of forward.get(u)!) {
      rank.set(v, Math.max(rank.get(v)!, rank.get(u)! + 1));
      indeg.set(v, indeg.get(v)! - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }
  return rank;
}

/** Top-left positions for every node. */
export function layered(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], o: { gapX?: number; gapY?: number } = {}): Placed {
  const gapX = o.gapX ?? GAP_X, gapY = o.gapY ?? GAP_Y;
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const valid = edges.filter((e) => e.from !== e.to && byKey.has(e.from) && byKey.has(e.to));
  const linked = new Set(valid.flatMap((e) => [e.from, e.to]));
  const connected = nodes.filter((n) => linked.has(n.key));
  const loose = nodes.filter((n) => !linked.has(n.key));
  const rank = ranks(connected, valid);
  const columns: string[][] = [];
  for (const n of connected) { const r = rank.get(n.key)!; (columns[r] ??= []).push(n.key); }
  for (let i = 0; i < columns.length; i++) columns[i] ??= [];
  // 3. Barycentre sweeps.
  const nb = new Map<string, string[]>(connected.map((n) => [n.key, []]));
  for (const e of valid) { nb.get(e.from)!.push(e.to); nb.get(e.to)!.push(e.from); }
  const index = new Map<string, number>();
  const reindex = () => { for (const c of columns) c.forEach((k, i) => index.set(k, i)); };
  reindex();
  // Down: a column by its callers (the first keeps its order); up: by its callees (the last keeps its order). A node without such
  // neighbours keeps its place.
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? columns.map((_, i) => i).slice(1) : columns.map((_, i) => columns.length - 1 - i).slice(1);
    for (const ci of order) {
      const col = columns[ci];
      const bary = new Map<string, number>();
      for (const k of col) {
        const ns = nb.get(k)!.filter((v) => (down ? rank.get(v)! < ci : rank.get(v)! > ci));
        bary.set(k, ns.length ? ns.reduce((s, v) => s + index.get(v)!, 0) / ns.length : index.get(k)!);
      }
      col.sort((a, b) => bary.get(a)! - bary.get(b)! || index.get(a)! - index.get(b)!);
      col.forEach((k, i) => index.set(k, i));
    }
  }
  // 4. Coordinates.
  const placed: Placed = {};
  const heights = columns.map((c) => c.reduce((s, k) => s + byKey.get(k)!.h, 0) + Math.max(0, c.length - 1) * gapY);
  const tallest = Math.max(0, ...heights);
  let x = 0;
  columns.forEach((c, ci) => {
    const w = Math.max(0, ...c.map((k) => byKey.get(k)!.w));
    let y = (tallest - heights[ci]) / 2;
    for (const k of c) { placed[k] = { x, y }; y += byKey.get(k)!.h + gapY; }
    x += w + gapX;
  });
  // Loose nodes: a grid below.
  if (loose.length) {
    const per = Math.max(1, Math.ceil(Math.sqrt(loose.length)));
    const cellW = Math.max(...loose.map((n) => n.w)) + gapX / 2;
    let y = connected.length ? tallest + gapY * 2 : 0;
    for (let i = 0; i < loose.length; i += per) {
      const row = loose.slice(i, i + per);
      row.forEach((n, j) => { placed[n.key] = { x: j * cellW, y }; });
      y += Math.max(...row.map((n) => n.h)) + gapY;
    }
  }
  return placed;
}

// ── Bands (the entry-points view) ────────────────────────────────────────────────────────────────────────────────────────────────
// Columns as in `layered` (callers left, the same rank over ALL bands so a column lines up across them), but every band is a
// horizontal strip of its own: its nodes stack per column inside it, in input order (the order the chains were walked), the strip
// as tall as its fullest column (the label stands outside, left of the strip). Bands follow `order`; a band not in `order` comes after.
export const BAND_HEAD = 0;
/** The strip's frame reaches this far beyond its outermost boxes, left and right (map units). */
export const BAND_SIDE = 28;
/** The screen width (px) the band labels need left of the strips: they keep their size at every zoom. */
export function bandLabelWidth(labels: readonly { label: string; branch: string | null }[]): number {
  if (!labels.length) return 0;
  return Math.ceil(Math.max(...labels.map((l) => Math.max(l.label.length * 8.2, (l.branch?.length ?? 0) * 6.7))) + 22);
}
export const BAND_PAD = 18;
export const BAND_GAP = 26;
export function banded(nodes: readonly (LayoutNode & { band: string })[], edges: readonly LayoutEdge[], order: readonly string[], o: { gapX?: number; gapY?: number } = {}): { placed: Placed; bands: { key: string; y: number; h: number }[] } {
  const gapX = o.gapX ?? GAP_X, gapY = o.gapY ?? GAP_Y;
  const rank = ranks(nodes, edges);
  const cols = Math.max(0, ...[...rank.values()].map((r) => r + 1));
  const widths = new Array<number>(cols).fill(0);
  for (const n of nodes) widths[rank.get(n.key)!] = Math.max(widths[rank.get(n.key)!], n.w);
  const xs: number[] = [];
  let x = 0;
  for (let c = 0; c < cols; c++) { xs.push(x); x += widths[c] + gapX; }
  const keys = [...order, ...[...new Set(nodes.map((n) => n.band))].filter((b) => !order.includes(b))];
  const placed: Placed = {};
  const bands: { key: string; y: number; h: number }[] = [];
  let y = 0;
  for (const b of keys) {
    const inBand = nodes.filter((n) => n.band === b);
    if (!inBand.length) continue;
    const fill = new Array<number>(cols).fill(0);
    for (const n of inBand) {
      const c = rank.get(n.key)!;
      placed[n.key] = { x: xs[c], y: y + BAND_HEAD + fill[c] };
      fill[c] += n.h + gapY;
    }
    const h = BAND_HEAD + Math.max(...fill) - gapY + BAND_PAD;
    bands.push({ key: b, y: y - BAND_PAD / 2, h });
    y += h + BAND_GAP;
  }
  return { placed, bands };
}

// ── Geometry ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const HEADER_H = 34;
export const ROW_H = 24;
export type SizedKind = "folder" | "file" | "function" | "outside" | "external" | "entry";
/** Map setting "Full names": a box as wide as its whole name and, for a file, every function row's name — no cap, never cut.
 *  The widths are estimates for the fonts the canvas draws with (mono 12–12.5 px is 0.6 em a character); `MARK_RESERVE` keeps
 *  room for a row's "changed"/"unused?" badge and its line count. */
export const MARK_RESERVE = 64;
/** The names a box must hold, and the room its marks take beside them (px: change chip, "unused?", agent pen, question and note
 *  counts) — `marks` for a function block, `rowMarks[i]` for row i of a file box; below MARK_RESERVE the reserve counts. */
export type FitNames = { rows: readonly string[]; rowMarks?: readonly number[]; marks?: number };
function fullWidth(kind: SizedKind, label: string, fit: FitNames, sub: string): number {
  if (kind === "file" || kind === "folder") {
    const head = label.length * 7.4 + 96;
    const rows = fit.rows.reduce((w, r, i) => Math.max(w, r.length * 7.2 + 38 + Math.max(MARK_RESERVE, fit.rowMarks?.[i] ?? 0)), 0);
    return Math.ceil(Math.max(kind === "file" ? 220 : 190, head, rows));
  }
  if (kind === "function") return Math.ceil(Math.max(170, label.length * 7.5 + 46 + Math.max(MARK_RESERVE, fit.marks ?? 0), endpointWidth(sub)));
  return Math.ceil(Math.max(120, label.length * 7.2 + 32));
}
/** A function block's second line when it serves an endpoint: the endpoint label (mono 10.5 px) in its chip, never cut. */
const endpointWidth = (sub: string): number => (sub ? Math.ceil(sub.length * 6.4 + 52) : 0);
/** The size of a node: a file box grows with its rows (and the "+n more" row). With `fit` (the map always passes it: names are
 *  never cut) the width follows the whole names and their marks instead of the capped estimate. */
export function nodeSize(kind: SizedKind, label: string, rows: number, more: number, sub = "", fit: FitNames | null = null): { w: number; h: number } {
  const text = Math.min(260, Math.max(150, label.length * 7.2 + 56));
  if (fit && kind !== "entry") {
    const w = fullWidth(kind, label, fit, sub);
    if (kind === "file") return { w, h: HEADER_H + (rows + (more > 0 ? 1 : 0)) * ROW_H + (rows || more ? 8 : 0) };
    return { w, h: kind === "folder" ? 62 : kind === "function" ? 48 : 34 };
  }
  if (kind === "file") return { w: Math.max(220, text), h: HEADER_H + (rows + (more > 0 ? 1 : 0)) * ROW_H + (rows || more ? 8 : 0) };
  if (kind === "folder") return { w: Math.max(190, text), h: 62 };
  // `sub` of a function block: the endpoint it serves (its second line), as wide as it needs
  if (kind === "function") return { w: Math.max(170, text, endpointWidth(sub)), h: 48 };
  // An entry point is as wide as its name (mono, with its kind badge) and its path line — never cut.
  if (kind === "entry") return { w: Math.ceil(Math.max(190, label.length * 7.7 + 130, sub.length * 6.3 + 36)), h: 48 };
  return { w: Math.min(220, text), h: 34 };
}

/** Where an arrow leaves (side "out", right edge) or enters (side "in", left edge) a node; a row's anchor sits at its middle. */
export function anchorPoint(p: Point, size: { w: number; h: number }, row: number | null, side: "in" | "out"): Point {
  const x = side === "out" ? p.x + size.w : p.x;
  const y = row === null ? p.y + size.h / 2 : p.y + HEADER_H + row * ROW_H + ROW_H / 2;
  return { x, y };
}

/** A smooth arrow from a to b; backwards (b left of a) it bends out and around instead of cutting through the boxes. */
export function edgePath(a: Point, b: Point): string {
  const dx = b.x - a.x;
  const bend = dx >= 40 ? Math.max(40, dx / 2) : 80 + Math.min(160, Math.abs(dx) / 3);
  return `M${a.x},${a.y} C${a.x + bend},${a.y} ${b.x - bend},${b.y} ${b.x},${b.y}`;
}
/** The middle of `edgePath` (for the count of a bundled arrow): the cubic at t = 0.5. */
export function edgeMiddle(a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const bend = dx >= 40 ? Math.max(40, dx / 2) : 80 + Math.min(160, Math.abs(dx) / 3);
  const c1 = { x: a.x + bend, y: a.y }, c2 = { x: b.x - bend, y: b.y };
  return { x: 0.125 * a.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * b.x, y: 0.125 * a.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * b.y };
}

// ── Viewport (only what the pane shows is drawn) ─────────────────────────────────────────────────────────────────────────────────
export type Rect = { x: number; y: number; w: number; h: number };
export type View = { x: number; y: number; k: number };
/** The part of the map the pane shows, in map units, widened by `margin` SCREEN pixels on every side (so a pan does not uncover
 *  undrawn boxes before the next frame). */
export function viewRect(tf: View, w: number, h: number, margin = 0): Rect {
  const m = margin / tf.k;
  return { x: -tf.x / tf.k - m, y: -tf.y / tf.k - m, w: w / tf.k + 2 * m, h: h / tf.k + 2 * m };
}
/** `r` widened outward to the grid of `g` (map units): a pan smaller than a cell keeps the same rect, so what is drawn stays the
 *  same and need not be drawn again on every frame. */
export function snapOut(r: Rect, g: number): Rect {
  const x = Math.floor(r.x / g) * g, y = Math.floor(r.y / g) * g;
  return { x, y, w: Math.ceil((r.x + r.w) / g) * g - x, h: Math.ceil((r.y + r.h) / g) * g - y };
}
export const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** The rect between two arrow ends, widened by `pad` (an arrow's bend, a detour through a gap, stays inside it). */
export const spanRect = (a: Point, b: Point, pad = 0): Rect =>
  ({ x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(b.x - a.x) + 2 * pad, h: Math.abs(b.y - a.y) + 2 * pad });

/** Where the hover card goes: right of the pointer and as wide as its longest line up to CARD_MAX; when the room to the right is
 *  short and the left has more, it sits left of the pointer instead. `maxWidth` is the room it may take, so the card never runs
 *  out of the pane — its lines break only past that. */
export const CARD_MAX = 576;
export const CARD_OFFSET = 14;
const CARD_EDGE = 12;
export function hoverCardPlace(x: number, y: number, paneW: number): { left?: number; right?: number; top: number; maxWidth: number } {
  const roomRight = paneW - x - CARD_OFFSET - CARD_EDGE, roomLeft = x - CARD_OFFSET - CARD_EDGE;
  if (roomRight < 320 && roomLeft > roomRight) return { right: paneW - x + CARD_OFFSET, top: y + CARD_OFFSET, maxWidth: Math.min(CARD_MAX, roomLeft) };
  return { left: x + CARD_OFFSET, top: y + CARD_OFFSET, maxWidth: Math.min(CARD_MAX, Math.max(roomRight, 160)) };
}

// ── Arrows through the gaps ──────────────────────────────────────────────────────────────────────────────────────────────────────
// An arrow that skips columns would run as one long curve straight across the boxes in between. Instead it leaves its box
// horizontally, passes every column in between at a free height — where it would pass anyway if that is free, else in the nearest
// gap (arrows through the same gap share its middle, which bundles them) — and bends smoothly in the gutters between the columns.
/** `free`: the heights an arrow may pass this column at when its own height is blocked — above, below, and the middle of every gap
 *  wide enough — computed once with the column (per arrow it was a scan of the boxes above each gap: quadratic per column). */
export type Column = { x0: number; x1: number; boxes: { y0: number; y1: number }[]; free: number[] };
const LANE_PAD = 6;
const blockedAt = (c: Column, y0: number, y1: number) => c.boxes.some((r) => y1 > r.y0 - LANE_PAD && y0 < r.y1 + LANE_PAD);
/** The columns of placed boxes: boxes whose x ranges overlap form one column, its boxes top-down. */
export function columnsOf(rects: readonly Rect[]): Column[] {
  const cols: Column[] = [];
  for (const r of [...rects].sort((a, b) => a.x - b.x)) {
    const last = cols[cols.length - 1];
    if (last && r.x < last.x1) { last.x1 = Math.max(last.x1, r.x + r.w); last.boxes.push({ y0: r.y, y1: r.y + r.h }); }
    else cols.push({ x0: r.x, x1: r.x + r.w, boxes: [{ y0: r.y, y1: r.y + r.h }], free: [] });
  }
  for (const c of cols) {
    c.boxes.sort((a, b) => a.y0 - b.y0);
    const free = [c.boxes[0].y0 - GAP_Y / 2, c.boxes[c.boxes.length - 1].y1 + GAP_Y / 2];
    let reach = c.boxes[0].y1; // the lowest bottom of the boxes so far (a tall box may reach past the next one's top)
    for (let i = 1; i < c.boxes.length; i++) {
      const g0 = reach, g1 = c.boxes[i].y0;
      if (g1 - g0 >= 2 * LANE_PAD) free.push((g0 + g1) / 2);
      reach = Math.max(reach, c.boxes[i].y1);
    }
    c.free = free.filter((f) => !blockedAt(c, f, f));
  }
  return cols;
}
/** The y of `edgePath(a, b)` at x (a forward curve: x grows with t). */
function curveY(a: Point, b: Point, x: number): number {
  const bend = Math.max(40, (b.x - a.x) / 2);
  const c1x = a.x + bend, c2x = b.x - bend;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2, u = 1 - t;
    if (u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x < x) lo = t; else hi = t;
  }
  const t = (lo + hi) / 2;
  return a.y + (b.y - a.y) * (3 * t * t - 2 * t * t * t);
}
export type Route = { d: string; mid: Point; lanes: { x0: number; x1: number; y: number }[] };
/** The rect a routed arrow covers: its ends and every lane (a lane may run far above or below the ends), widened by `pad`. */
export function routeBox(r: Route, a: Point, b: Point, pad = 0): Rect {
  const ys = [a.y, b.y, ...r.lanes.map((l) => l.y)];
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x: Math.min(a.x, b.x) - pad, y: y0 - pad, w: Math.abs(b.x - a.x) + 2 * pad, h: y1 - y0 + 2 * pad };
}
/** The detour of a forward arrow from `a` (a box's right edge) to `b` (a box's left edge); null when the plain curve crosses no box
 *  of the columns in between (then `edgePath` draws it). */
export function routeThrough(a: Point, b: Point, cols: readonly Column[]): Route | null {
  if (b.x - a.x < 40) return null;
  const from = cols.find((c) => c.x0 < a.x && a.x <= c.x1 + 0.5);
  const to = cols.find((c) => c.x0 - 0.5 <= b.x && b.x < c.x1);
  const s = { x: Math.max(a.x, from?.x1 ?? a.x), y: a.y }, e = { x: Math.min(b.x, to?.x0 ?? b.x), y: b.y };
  const between = cols.filter((c) => c.x0 >= s.x && c.x1 <= e.x);
  if (!between.length) return null;
  if (!between.some((c) => { const y0 = curveY(a, b, c.x0), y1 = curveY(a, b, c.x1); return blockedAt(c, Math.min(y0, y1), Math.max(y0, y1)); })) return null;
  const lanes = between.map((c) => {
    const wish = s.y + ((e.y - s.y) * ((c.x0 + c.x1) / 2 - s.x)) / Math.max(1, e.x - s.x);
    if (!blockedAt(c, wish, wish)) return { x0: c.x0, x1: c.x1, y: wish };
    const y = c.free.reduce((best, f) => (Math.abs(f - wish) < Math.abs(best - wish) ? f : best), c.free[0] ?? wish);
    return { x0: c.x0, x1: c.x1, y };
  });
  let d = `M${a.x},${a.y}`;
  let cur = a;
  const line = (p: Point) => { if (p.x !== cur.x || p.y !== cur.y) d += ` L${p.x},${p.y}`; cur = p; };
  const bend = (p: Point) => { const m = (cur.x + p.x) / 2; d += ` C${m},${cur.y} ${m},${p.y} ${p.x},${p.y}`; cur = p; };
  line(s);
  for (const l of lanes) { bend({ x: l.x0, y: l.y }); line({ x: l.x1, y: l.y }); }
  bend(e);
  line(b);
  const m = lanes[Math.floor((lanes.length - 1) / 2)];
  return { d, mid: { x: (m.x0 + m.x1) / 2, y: m.y }, lanes };
}

// ── Minimap and zoom ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The rect around all boxes (null without any). */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** How the minimap draws the map: `bounds` scaled into at most `maxW` × `maxH` (keeping its shape) with `pad` around it.
 *  Map point p sits at (x + p.x * k, y + p.y * k) of the minimap. */
export function minimapFit(bounds: Rect, maxW: number, maxH: number, pad = 6): { k: number; x: number; y: number; w: number; h: number } {
  const k = Math.min((maxW - 2 * pad) / Math.max(1, bounds.w), (maxH - 2 * pad) / Math.max(1, bounds.h));
  const w = Math.round(bounds.w * k + 2 * pad), h = Math.round(bounds.h * k + 2 * pad);
  return { k, x: pad - bounds.x * k, y: pad - bounds.y * k, w, h };
}
/** The pan that puts map point p in the middle of a w × h pane at zoom k. */
export const centreOn = (p: Point, k: number, w: number, h: number): View => ({ k, x: w / 2 - p.x * k, y: h / 2 - p.y * k });
/** Zoom to k around the pane point (px, py): the map point under it stays under it. */
export const zoomAt = (tf: View, k: number, px: number, py: number): View => ({ k, x: px - ((px - tf.x) * k) / tf.k, y: py - ((py - tf.y) * k) / tf.k });
