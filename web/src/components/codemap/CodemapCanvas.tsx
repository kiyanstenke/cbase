"use client";

// The map of one level (spec "Codekarte", E3–E9, E12–E15): boxes and blocks placed by the layered layout (lib/codemap-layout.ts),
// stored positions on top; arrows as SVG under the boxes. Zoomed out (scale < BUNDLE_BELOW) the arrows are bundled per box pair with
// their count; zoomed in they run between function rows and blocks, to the edge of a box whose function is not shown.
//
// Hands: wheel pans, ⌘/Ctrl + wheel and a trackpad pinch (which arrives as a wheel with ctrlKey) zoom around the pointer; dragging the
// anywhere pans (a box too), dragging a box's header moves the box (stored on release, debounced by the data hook); a click selects (node + its arrows bright,
// the rest pale, a bar with file:line and "Open in code"; on a function it also opens its flow in the side panel); a double-click enters a
// box or opens a function's flow at full width; hovering a function
// shows its card (E8).
import { useEffect, useMemo, useRef, useState } from "react";
import { ghostSm, menuRow, popSurface } from "@/components/CbKit";
import type { CodemapFunction } from "@/lib/api";
import { hotspots, isUnder, levelStep, neighbourhood, touching, type LevelStep, type LevelView, type MapEdge, type MapNode } from "@/lib/codemap";
import { anchorPoint, banded, bandLabelWidth, BAND_SIDE, boundsOf, centreOn, columnsOf, minimapFit, zoomAt, edgeMiddle, edgePath, layered, routeBox, routeThrough, nodeSize, hoverCardPlace, overlaps, snapOut, spanRect, viewRect, ROW_H, HEADER_H, type Point, type Rect, type Route, type View } from "@/lib/codemap-layout";
import { textPx } from "@/lib/appearance";
import { NoteGlyph } from "@/components/codemap/CodemapNotes";

type T = (key: string, params?: Record<string, string | number>) => string;
const BUNDLE_BELOW = 0.55;
// Big projects: zoomed out this far, a file box drops its function rows (its size stays, the body says how many); and only what
// lies in the pane (plus a margin in screen pixels, so a pan uncovers nothing undrawn) is drawn at all.
const ROWS_BELOW = 0.4;
const CULL_MARGIN = 320;
const EDGE_PAD = 260; // an arrow's bend and loop stay inside the rect of its ends widened by this
const MIN_K = 0.15, MAX_K = 2.5;
const ZOOM_STEP = 1.25;
const GLIDE_MS = 200; // the zoom buttons and "Fit" glide there
// A double-click on a folder or file box zooms toward it for ENTER_MS, the rest fading, before the level changes; the new level
// then fades in, slightly growing when it came from above, slightly shrinking when it came from below (globals.css `cb-cm-level-*`).
const ENTER_MS = 250;
const LEVEL_ANIM: Record<LevelStep, string> = { same: "", in: "cb-cm-level-in", out: "cb-cm-level-out", jump: "cb-cm-level-fade" };
const MINI_W = 184, MINI_H = 120;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const HOVER_MS = 380;
// Hovering a box fades the arrows it does not touch: after a short rest (a pointer crossing the map lights nothing), and leaving
// waits a moment too, so moving from one box to the next does not flash every arrow in between.
const FADE_IN_MS = 90, FADE_OUT_MS = 70;
const OPEN_DELAY = 240;
// ⌘ on the Mac (Ctrl-click there is the context menu, which marks a box), Ctrl elsewhere.
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const quietClick = (e: { metaKey: boolean; ctrlKey: boolean }) => (IS_MAC ? e.metaKey : e.ctrlKey);

const KIND_MARK: Record<CodemapFunction["kind"], string> = { function: "ƒ", method: "m", route: "R", module: "≡" };
/** The kind spelled out in the hover card, as code words (not UI text). */
const KIND_WORD: Record<CodemapFunction["kind"], string> = { function: "fn", method: "method", route: "route", module: "module" };
/** A path's folder part with its last slash ("a/b/" of "a/b/c.py") and its file name. */
const dirOf = (file: string): string => file.slice(0, file.lastIndexOf("/") + 1);
const baseOf = (file: string): string => file.slice(file.lastIndexOf("/") + 1);
const ENTRY_CHIP: Record<NonNullable<MapNode["entry"]>, string> = { http: "HTTP", page: "Page", main: "Program", hook: "Hook", tool: "Tool", scheduled: "Scheduled jobs" };

export type CanvasMemo = Record<string, { x: number; y: number; k: number; seq: number }>;

export function CodemapCanvas({ t, view, fns, unused, degree, glow, positions, onMove, selection, onSelect, center, onEnter, onFlow, onOpen, onOpenInCode, memo, bandLabel, bandBranch, marked, onMark, onlySelected = false, markedEdges = false, solo = false, movable = true, minimap = true, entry, impact = null, onImpact, agent = null, onAgentJump, onAsk, asked, onAsked, noted, notePreview, onNotes, barInField = false, onBar, cornerHidden = false, barArea }: {
  t: T;
  view: LevelView;
  fns: ReadonlyMap<string, CodemapFunction>;
  unused: ReadonlySet<string>;
  degree: ReadonlyMap<string, { callers: number; callees: number }>;
  glow: ReadonlySet<string>;
  positions: Readonly<Record<string, Point>>;
  /** A stored node was dragged to `p` (written as a layout patch). */
  onMove: (key: string, p: Point) => void;
  selection: string | null;
  /** `solo`: a quiet selection (⌘-click, Ctrl-click off the Mac) — the box is selected and its flow opens, no path lights up. */
  onSelect: (key: string | null, opts?: { solo?: boolean }) => void;
  solo?: boolean;
  center: { seq: number; key: string | null };
  onEnter: (n: MapNode) => void;
  onFlow: (fnId: string) => void;
  /** A single click on a function: its flow in the panel (after OPEN_DELAY, so a double-click goes to onEnter/onFlow alone). */
  onOpen?: (fnId: string) => void;
  /** Boxes the user marked with a right-click (a red outline); a right-click again unmarks. */
  marked?: ReadonlySet<string>;
  onMark?: (key: string) => void;
  /** Map settings: draw a connection only when it touches the selection (or a marked box, with `markedEdges`). */
  onlySelected?: boolean;
  /** Map settings: the connections of marked boxes in red, also beside a selection. */
  markedEdges?: boolean;
  onOpenInCode: (path: string, line: number, character: number) => void;
  /** Pan and zoom per level, kept by the parent across an unmount (the flow diagram replaces the canvas) — V4. */
  memo?: { current: CanvasMemo };
  /** The label of a band (the entry-points view). */
  bandLabel?: (key: string) => string;
  /** The branch the band's code repo stands on, shown after its name. */
  bandBranch?: (key: string) => string | null;
  /** Map settings: false = boxes stay where they are (a drag on them pans the map). */
  movable?: boolean;
  /** Map settings: the overview in the bottom-right corner (the zoom bar stays). */
  minimap?: boolean;
  /** Entry points (lib/codemap.ts `entryMarks`): their rows and blocks carry an accent edge, their files a mark. */
  entry?: { fns: ReadonlySet<string>; files: ReadonlySet<string>; endpoints?: ReadonlyMap<string, readonly string[]> };
  /** "What depends on this?" (lib/codemap.ts `impactLit`): lit instead of the selection's own path while its panel is open. */
  impact?: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> } | null;
  /** The button in the selection bar: a function id, or a file or folder path. */
  onImpact?: (key: string) => void;
  /** What the agent of this chat changed (lib/codemap.ts `agentMarks`): a mark on the functions and files; a click on it goes to the
   *  latest place in the chat (`onAgentJump`). */
  agent?: { fns: ReadonlyMap<string, number[]>; files: ReadonlyMap<string, number[]> } | null;
  onAgentJump?: (at: number) => void;
  /** Questions (spec "Fragen zur Codekarte", FK7): ⌥-click or the context menu's "Add to question" hands a box or row in as a chip. */
  onAsk?: (key: string) => void;
  /** FK13: the question threads per function (grey speech bubble with the count); a click opens the questions filtered to it. */
  asked?: ReadonlyMap<string, number>;
  onAsked?: (fnId: string) => void;
  /** Notes (spec "Notizen an Funktionen der Codekarte", NO2): the count per function (a grey note mark beside the speech bubble), the
   *  first line of the newest note (in the hover card), and the way to the note window at a point of the pane (`write`: opened to
   *  write a new one — the context menu's "Add note"). */
  noted?: ReadonlyMap<string, number>;
  notePreview?: ReadonlyMap<string, string>;
  onNotes?: (fnId: string, at: Point, write: boolean) => void;
  /** The question field stands at the bottom centre: the selection bar sits above it. */
  /** The question field stands at the bottom (CodemapView): the selection's place and actions go into it (`onBar`) instead
   *  of a bar of their own — one bar at the bottom, never two. */
  barInField?: boolean;
  onBar?: (bar: SelectionBar | null) => void;
  /** A sheet stands on the right (CodemapView): zoom bar and minimap step aside instead of peeking out under it. */
  cornerHidden?: boolean;
  /** The free strip at the bottom (left and right insets beside the panels and sheets), the same as the question field's. */
  barArea?: { left: string; right: string };
}) {
  // The endpoint a function serves (lib/codemap.ts `endpointsOf`): its label, with "+n" for more; the chip of a row or block.
  const endpointOf = (id: string): string => { const l = entry?.endpoints?.get(id); return l?.length ? (l.length > 1 ? `${l[0]} +${l.length - 1}` : l[0]) : ""; };
  const endpointChip = (id: string, size: string) => {
    const l = entry?.endpoints?.get(id);
    if (!l?.length) return null;
    return (
      <span className={`shrink-0 truncate rounded bg-accent/15 px-1 font-mono font-medium text-accent ${size}`} title={l.join("\n")} data-codemap-endpoint={l[0]}>
        {l[0]}{l.length > 1 ? ` +${l.length - 1}` : ""}
      </span>
    );
  };
  const sizes = useMemo(() => {
    // a row that serves an endpoint carries its label in front of the name (the "Full names" width counts it)
    const rowName = (id: string) => { const g = fns.get(id); const ep = endpointOf(id); return g ? `${ep ? `${ep} ` : ""}${g.container ? `${g.container}.${g.name}` : g.name}` : ""; };
    const sub = (n: MapNode) => (n.kind === "entry" ? n.path : n.kind === "function" && n.fn ? endpointOf(n.fn) : "");
    // The room the marks beside a name take (the same marks `hotBadge`, `marks`, `agentAt`, `askedAt` and `notedAt` draw), so a box is
    // as wide as its whole name AND its marks — names are never cut.
    const heat = hotspots(degree); // the callers badge (`hotBadge`; `hot` is declared further down)
    const markPx = (id: string): number => {
      const f = fns.get(id);
      if (!f) return 0;
      const count = (n: number | undefined) => (n ? 24 + String(n).length * 6.5 : 0);
      return Math.ceil(8 + (heat.get(id) ? count(degree.get(id)?.callers ?? 0) : 0) + (f.change ? t(f.change === "new" ? "new" : "changed").length * 6.2 + 24 : 0) + (unused.has(id) ? t("unused?").length * 6 + 8 : 0)
        + (agent?.fns.get(id) ? 22 : 0) + (onAsked ? count(asked?.get(id)) : 0) + (onNotes ? count(noted?.get(id)) : 0));
    };
    return new Map(view.nodes.map((n) => [n.key, nodeSize(n.kind, n.label, n.rows.length, n.more, sub(n),
      { rows: n.rows.map(rowName), rowMarks: n.rows.map(markPx), marks: n.kind === "function" && n.fn ? markPx(n.fn) : 0 })]));
  }, [view, fns, entry, unused, agent, asked, noted, onAsked, onNotes, degree, t]);
  const { auto, bands } = useMemo(() => {
    const ns = view.nodes.map((n) => ({ key: n.key, ...sizes.get(n.key)! }));
    const es = view.bundled.map((e) => ({ from: e.from.node, to: e.to.node }));
    if (view.bandOf) {
      const b = banded(ns.map((n) => ({ ...n, band: view.bandOf!.get(n.key) ?? "" })), es, view.bandOrder ?? []);
      return { auto: b.placed, bands: b.bands };
    }
    return { auto: layered(ns, es), bands: [] as { key: string; y: number; h: number }[] };
  }, [view, sizes]);
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  // A new level starts clean. A stored position (after a drag, or "Reset layout" removing it) replaces the drag's own — except for
  // the box being dragged right now, which a reload of the layout must not snap back (V3).
  useEffect(() => { setDragged({}); }, [view.level]);
  useEffect(() => {
    const k = gesture.current?.kind === "node" ? gesture.current.key : undefined;
    setDragged((d) => (k && d[k] ? { [k]: d[k] } : Object.keys(d).length ? {} : d));
  }, [positions]);
  // `saved && positions[k]` would be `false` for an unsaved node — and `??` keeps a false: every unsaved box landed on the same spot
  // and the fit computed NaN (the map froze). Only a stored node takes a stored position.
  const place = (n: MapNode): Point => dragged[n.key] ?? (n.saved ? positions[n.key] : undefined) ?? auto[n.key] ?? { x: 0, y: 0 };

  const box = useRef<HTMLDivElement>(null);
  // The pane's size (for culling); 0 until measured, and then nothing is culled.
  const [pane, setPane] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPane({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const kept = memo?.current[view.level];
  const [tf, setTf] = useState(() => (kept && kept.seq === center.seq ? { x: kept.x, y: kept.y, k: kept.k } : { x: 40, y: 40, k: 1 }));
  const tfRef = useRef(tf);
  tfRef.current = tf;
  useEffect(() => { if (memo) memo.current[view.level] = { ...tf, seq: center.seq }; }, [memo, tf, view.level, center.seq]);
  // Fit the level on entering it; a centre request (search, focus) puts its node in the middle. Coming back to a level whose pan is
  // kept (from the flow diagram) for the same centre request fits nothing (V4, V5).
  const fitFor = useRef<string | null>(kept && kept.seq === center.seq ? `${view.level}|${center.seq}` : null);
  useEffect(() => {
    const el = box.current;
    if (!el || !view.nodes.length) return;
    const want = center.key && view.nodes.some((n) => n.key === center.key || n.rows.includes(center.key!)) ? center.key : null;
    if (fitFor.current === `${view.level}|${center.seq}`) return;
    fitFor.current = `${view.level}|${center.seq}`;
    const r = el.getBoundingClientRect();
    stopGlide();
    if (want) {
      const n = view.nodes.find((x) => x.key === want || x.rows.includes(want))!;
      const p = place(n), s = sizes.get(n.key)!;
      const k = Math.max(tfRef.current.k, 0.8);
      setTf({ k, x: r.width / 2 - (p.x + s.w / 2) * k, y: r.height / 2 - (p.y + s.h / 2) * k });
      return;
    }
    const next = fitAll(r);
    if (Number.isFinite(next.x) && Number.isFinite(next.y) && Number.isFinite(next.k)) setTf(next); // a NaN would freeze pan and zoom
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // The whole level in a pane of r's size (also the "Fit" button).
  function fitAll(r: { width: number; height: number }): View {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of view.nodes) { const p = place(n), s = sizes.get(n.key)!; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + s.w); y1 = Math.max(y1, p.y + s.h); }
    // Bands: their frames widen the map, and their labels stand left of them at a fixed screen width (`lead`).
    const lead = bands.length ? bandLabelWidth(bands.map((b) => ({ label: bandLabel ? bandLabel(b.key) : b.key, branch: bandBranch?.(b.key) ?? null }))) : 0;
    if (bands.length) { x0 -= BAND_SIDE; x1 += BAND_SIDE; }
    const k = Math.min(1, Math.max(MIN_K, Math.min((r.width - 80 - lead) / Math.max(1, x1 - x0), (r.height - 80) / Math.max(1, y1 - y0))));
    const next = { k, x: lead + (r.width - lead - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
    return next;
  }
  // A glide of pan and zoom (the zoom buttons, "Fit", entering a box); any wheel or drag stops it. None with reduced motion.
  const glideRaf = useRef<number | null>(null);
  const glideGoal = useRef<View | null>(null); // where a running glide ends (quick clicks on + add up from there)
  const entering = useRef(false);
  const [zooming, setZooming] = useState<string | null>(null);
  const stopGlide = () => {
    if (glideRaf.current !== null) { cancelAnimationFrame(glideRaf.current); glideRaf.current = null; }
    glideGoal.current = null;
    if (entering.current) { entering.current = false; setZooming(null); }
  };
  const glideTo = (next: View, ms: number, done?: () => void) => {
    stopGlide();
    if (!(Number.isFinite(next.x) && Number.isFinite(next.y) && Number.isFinite(next.k))) return;
    if (ms <= 0 || reducedMotion()) { setTf(next); done?.(); return; }
    const from = tfRef.current, t0 = performance.now();
    glideGoal.current = next;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms), e = u < 0.5 ? 2 * u * u : 1 - (2 - 2 * u) ** 2 / 2;
      setTf({ k: from.k + (next.k - from.k) * e, x: from.x + (next.x - from.x) * e, y: from.y + (next.y - from.y) * e });
      if (u < 1) glideRaf.current = requestAnimationFrame(step);
      else { glideRaf.current = null; glideGoal.current = null; done?.(); }
    };
    glideRaf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => stopGlide(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const enterBox = (n: MapNode) => {
    const el = box.current;
    if ((n.kind !== "folder" && n.kind !== "file") || !el || reducedMotion()) { onEnter(n); return; }
    if (entering.current) return;
    const p = place(n), s = sizes.get(n.key)!, r = el.getBoundingClientRect(), from = view.level;
    const k = Math.min(MAX_K, Math.max(tfRef.current.k * 1.6, Math.min(r.width / s.w, r.height / s.h) * 0.9));
    if (!Number.isFinite(k)) { onEnter(n); return; }
    glideTo(centreOn({ x: p.x + s.w / 2, y: p.y + s.h / 2 }, k, r.width, r.height), ENTER_MS, () => {
      const still = latest.current.view.level === from;
      entering.current = false;
      setZooming(null);
      if (still) onEnter(n);
    });
    entering.current = true;
    setZooming(n.key);
  };
  // The step from the level shown before (for the fade-in of the new one).
  const shownLevel = useRef(view.level);
  const step = useRef<LevelStep>("same");
  if (shownLevel.current !== view.level) { step.current = levelStep(shownLevel.current, view.level); shownLevel.current = view.level; }
  const zoomBy = (f: number) => {
    const now = glideGoal.current ?? tfRef.current;
    const k = Math.min(MAX_K, Math.max(MIN_K, now.k * f));
    glideTo(zoomAt(now, k, pane.w / 2, pane.h / 2), GLIDE_MS);
  };

  // Wheel: native and not passive, so the page does not scroll along.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      stopGlide();
      const r = el.getBoundingClientRect();
      const cur = tfRef.current;
      if (e.ctrlKey || e.metaKey) {
        const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * Math.exp(-e.deltaY * 0.01)));
        setTf(zoomAt(cur, k, e.clientX - r.left, e.clientY - r.top));
      } else setTf({ ...cur, x: cur.x - e.deltaX, y: cur.y - e.deltaY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // Pointer (spec Fassung 3, V1–V2): dragging ANYWHERE pans the map — on a box too; only a box's header (its handle) moves the box
  // (beyond 3 px). Space + drag and the middle button always pan. Without moving it was a click: on a row it selects the row, on a
  // box the box, on the background it clears. The gesture listens on the window (no pointer capture: a capture would retarget the
  // click and the double-click away from the box), and ends on pointerup, pointercancel, a blur, or a move with no button held.
  type Gesture = { kind: "pan" | "node"; key?: string; click?: () => void; sx: number; sy: number; ox: number; oy: number; moved: boolean; id: number };
  const gesture = useRef<Gesture | null>(null);
  const stopGesture = useRef<(() => void) | null>(null);
  const space = useRef(false);
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.code === "Space" && box.current && (document.activeElement === box.current)) { space.current = true; e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === "Space") space.current = false; };
    const bl = () => { space.current = false; };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", bl);
    return () => { window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku); window.removeEventListener("blur", bl); stopGesture.current?.(); };
  }, []);
  const latest = useRef({ view, dragged, onMove, onSelect, onOpen, movable, onAsk });
  latest.current = { view, dragged, onMove, onSelect, onOpen, movable, onAsk };
  // A click on a function opens its panel a moment later; a double-click in between cancels it (the double-click opens it wide).
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openSoon = (fnId: string) => {
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = setTimeout(() => { openTimer.current = null; latest.current.onOpen?.(fnId); }, OPEN_DELAY);
  };
  const cancelOpen = () => { if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; } };
  useEffect(() => () => cancelOpen(), []);
  const down = (e: React.PointerEvent, n?: MapNode, opts?: { handle?: boolean; click?: () => void }) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.stopPropagation();
    if (e.button === 1) e.preventDefault();
    box.current?.focus({ preventScroll: true });
    stopGesture.current?.();
    stopGlide();
    const drag = !!(n && opts?.handle && e.button === 0 && !space.current && latest.current.movable);
    const p = drag ? place(n!) : { x: tfRef.current.x, y: tfRef.current.y };
    const quiet = quietClick(e);
    const ask = e.altKey && n && !opts?.click && latest.current.onAsk ? () => latest.current.onAsk?.(n.key) : undefined;
    const click = e.button !== 0 ? undefined : ask ?? opts?.click ?? (n ? () => { setRedOnly(null); latest.current.onSelect(n.key, quiet ? { solo: true } : undefined); if (n.kind === "function" && n.fn) openSoon(n.fn); } : () => latest.current.onSelect(null));
    const g: Gesture = { kind: drag ? "node" : "pan", key: drag ? n!.key : undefined, click, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, id: e.pointerId };
    gesture.current = g;
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", upw);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      if (stopGesture.current === stop) stopGesture.current = null;
      if (gesture.current !== g) return;
      gesture.current = null;
      if (g.kind === "node" && g.moved && g.key) {
        const L = latest.current;
        const node = L.view.nodes.find((x) => x.key === g.key);
        const q = L.dragged[g.key];
        if (commit && node?.saved && q) L.onMove(g.key, { x: Math.round(q.x), y: Math.round(q.y) });
        return;
      }
      if (commit && !g.moved) g.click?.();
    };
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== g.id) return;
      if (ev.pointerType === "mouse" && ev.buttons === 0) { end(false); return; }
      const dx = ev.clientX - g.sx, dy = ev.clientY - g.sy;
      if (!g.moved && Math.hypot(dx, dy) < 3) return;
      g.moved = true;
      if (g.kind === "pan") setTf((c) => ({ ...c, x: g.ox + dx, y: g.oy + dy }));
      else if (g.key) { const k = tfRef.current.k; setDragged((d) => ({ ...d, [g.key!]: { x: g.ox + dx / k, y: g.oy + dy / k } })); }
    };
    const upw = (ev: PointerEvent) => { if (ev.pointerId === g.id) end(true); };
    const cancel = () => end(false);
    const stop = () => end(false);
    stopGesture.current = stop;
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", upw);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
  };

  // Highlight of the selection.
  const bundled = tf.k < BUNDLE_BELOW;
  const compact = tf.k < ROWS_BELOW;
  // The drawn part: the pane plus CULL_MARGIN, snapped outward to a grid of half that margin — panning within a cell keeps the
  // rect (and the memoised arrows below), so a pan frame moves the layer instead of drawing thousands of arrows again.
  const cut = pane.w > 0 ? snapOut(viewRect(tf, pane.w, pane.h, CULL_MARGIN), CULL_MARGIN / 2 / tf.k) : null;
  const cutKey = cut ? `${cut.x},${cut.y},${cut.w},${cut.h}` : "";
  const seen = useMemo(() => cut, [cutKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const inView = (r: Rect) => seen === null || overlaps(r, seen);
  const edges = bundled ? view.bundled : view.edges;
  // A selection this view does not show (kept across the switch between the two views) lights nothing.
  const shownSel = useMemo(() => (selection && view.nodes.some((n) => n.key === selection || n.rows.includes(selection)) ? selection : null), [view, selection]);
  // A quiet selection (⌘-click) lights no path: the box keeps its ring, nothing else changes.
  const pathSel = solo ? null : shownSel;
  const chained = useMemo(() => impact ?? (pathSel && view.chain ? view.chain(pathSel) : null), [impact, view, pathSel]);
  const lit = useMemo(() => (chained ? chained.edges : pathSel ? touching(edges, pathSel) : null), [chained, edges, pathSel]);
  const near = useMemo(() => {
    if (chained) return chained.nodes;
    if (!shownSel || !lit) return null;
    const s = new Set<string>([shownSel]);
    for (const e of edges) if (lit.has(e.key)) for (const a of [e.from, e.to]) { s.add(a.node); if (a.row) s.add(a.row); }
    return s;
  }, [chained, edges, lit, shownSel]);
  const pale = (key: string, rows: string[] = []) => near !== null && !near.has(key) && !rows.some((r) => near.has(r));
  // Hover (no click): only while nothing is selected; the selection's path wins.
  const [hovered, setHovered] = useState<string | null>(null);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverBox = (key: string | null) => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = setTimeout(() => { if (!gesture.current?.moved) setHovered(key); }, key ? FADE_IN_MS : FADE_OUT_MS);
  };
  useEffect(() => () => { if (fadeTimer.current) clearTimeout(fadeTimer.current); }, []);
  const hood = useMemo(() => {
    if (lit !== null || !hovered || !view.nodes.some((n) => n.key === hovered)) return null;
    return view.chain ? view.chain(hovered) : neighbourhood(edges, hovered);
  }, [lit, hovered, view, edges]);
  const faded = (key: string, rows: string[] = []) => hood !== null && !hood.nodes.has(key) && !rows.some((r) => hood.nodes.has(r));

  // Arrow ends.
  const nodeBy = useMemo(() => new Map(view.nodes.map((n) => [n.key, n])), [view]);
  const end = (a: { node: string; row: string | null }, side: "in" | "out"): Point | null => {
    const n = nodeBy.get(a.node);
    if (!n) return null;
    const i = a.row ? n.rows.indexOf(a.row) : -1;
    return anchorPoint(place(n), sizes.get(n.key)!, i >= 0 ? i : null, side);
  };
  // Arrows that skip columns go through the gaps (codemap-layout.ts `routeThrough`); the columns are those of the boxes with arrows
  // (the loose grid below stays out), the routes are kept per arrow until a stored position changes. A box being DRAGGED does not
  // re-route: every pointer move would rebuild the columns and route every arrow again; its own arrows draw as plain curves until
  // it is dropped (then its position is stored and everything routes once).
  const routes = useMemo(() => {
    const linked = new Set(view.bundled.flatMap((e) => [e.from.node, e.to.node]));
    const cols = columnsOf(view.nodes.filter((n) => linked.has(n.key)).map((n) => ({ ...place(n), ...sizes.get(n.key)! })));
    return { cols, cache: new Map<string, Route | null>() };
  }, [view, sizes, auto, positions]); // eslint-disable-line react-hooks/exhaustive-deps
  const routeOf = (key: string, a: Point, b: Point): Route | null => {
    if (!routes.cache.has(key)) routes.cache.set(key, routeThrough(a, b, routes.cols));
    return routes.cache.get(key)!;
  };
  // The minimap's boxes change with the layout, the selection and the marks — not with a pan or zoom (only its frame does).
  const miniRects = useMemo(() => view.nodes.map((n) => ({ key: n.key, r: { ...place(n), ...sizes.get(n.key)! }, tone: (selection === n.key || n.rows.includes(selection ?? "\u0000") ? "sel" : marked?.has(n.key) ? "mark" : null) as "sel" | "mark" | null })),
    [view, sizes, auto, positions, dragged, selection, marked]); // eslint-disable-line react-hooks/exhaustive-deps
  // Map settings: every marked box lights the same path a click on it would (the whole chain in the entry-points view).
  const [redOnly, setRedOnly] = useState<string | null>(null);
  const markBox = (k: string) => { setRedOnly(k); onMark?.(k); };
  const markLit = useMemo(() => {
    if (!markedEdges || !marked?.size) return null;
    const out = new Set<string>();
    for (const k of marked) {
      if (!view.nodes.some((n) => n.key === k || n.rows.includes(k))) continue;
      const path = view.chain ? view.chain(k)?.edges : touching(edges, k);
      for (const x of path ?? []) out.add(x);
    }
    return out;
  }, [markedEdges, marked, view, edges]);
  // Right after a box is marked or unmarked it lights no blue path: marked, its path shows in red only (with the red
  // connections on); unmarked, nothing. A click on it again (`redOnly` goes) brings the selection's blue back.
  const selMarked = pathSel !== null && redOnly === pathSel;
  const drawEdge = (e: MapEdge) => {
    const on = !selMarked && (lit?.has(e.key) ?? false);
    const litNow = selMarked ? null : lit;
    const markHit = !on && (markLit?.has(e.key) ?? false);
    if (onlySelected && !on && !markHit) return null;
    const dim = litNow !== null && !on && !markHit;
    const touched = hood?.edges.has(e.key) ?? false;
    const fade = hood !== null && !touched && !markHit;
    let d: string, mid: Point;
    if (e.from.node === e.to.node) {
      // Row to row inside one box: a loop on its right edge.
      const a = end(e.from, "out"), b = end(e.to, "out");
      if (!a || !b || !inView(spanRect(a, b, EDGE_PAD))) return null;
      const bulge = 36 + Math.abs(b.y - a.y) / 6;
      d = `M${a.x},${a.y} C${a.x + bulge},${a.y} ${b.x + bulge},${b.y} ${b.x + 4},${b.y}`;
      mid = { x: a.x + bulge * 0.75, y: (a.y + b.y) / 2 };
    } else {
      const a = end(e.from, "out"), b = end(e.to, "in");
      if (!a || !b) return null;
      // A routed arrow stays between its ends' x, but a lane may run far above or below them: cull by its whole route.
      if (!inView({ ...spanRect(a, b, EDGE_PAD), y: -1e9, h: 2e9 })) return null;
      const moving = !!(dragged[e.from.node] || dragged[e.to.node]);
      const r = moving ? null : routeOf(e.key, a, b);
      if (!inView(r ? routeBox(r, a, b, EDGE_PAD) : spanRect(a, b, EDGE_PAD))) return null;
      d = r ? r.d : edgePath(a, b);
      mid = r ? r.mid : edgeMiddle(a, b);
    }
    const color = on ? "var(--color-accent)" : markHit ? "var(--color-danger)" : "var(--color-dim)";
    return (
      <g key={e.key} className="transition-opacity duration-150" style={{ opacity: dim ? 0.12 : fade ? 0.06 : on || markHit || touched ? 1 : 0.55 }} data-codemap-edge={e.kind} data-codemap-edge-hover={touched ? "" : undefined} data-codemap-edge-count={e.count} data-codemap-edge-marked={markHit ? "" : undefined}>
        <path d={d} fill="none" stroke={color} strokeWidth={on || markHit ? 1.8 : touched ? 1.5 : 1.2} strokeDasharray={e.dashed ? "5 4" : undefined} markerEnd={`url(#cm-arrow${on ? "-on" : markHit ? "-mark" : ""})`} />
        {bundled && e.count > 1 && (
          <g transform={`translate(${mid.x},${mid.y})`}>
            <rect x={-12} y={-9} width={24} height={18} rx={9} fill="var(--color-panel)" stroke={color} strokeWidth={1} />
            <text textAnchor="middle" dy="4" fill={color} style={{ fontSize: textPx(11), fontVariantNumeric: "tabular-nums" }}>{e.count}</text>
          </g>
        )}
      </g>
    );
  };

  const edgeLayer = useMemo(() => edges.map(drawEdge), [edges, seen, lit, hood, markLit, onlySelected, bundled, routes, nodeBy, sizes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hover card (E8).
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOn = (id: string) => (e: React.MouseEvent) => {
    const r = box.current?.getBoundingClientRect();
    const x = e.clientX - (r?.left ?? 0), y = e.clientY - (r?.top ?? 0);
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHover({ id, x, y }), HOVER_MS);
  };
  const hoverOff = () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); setHover(null); };
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);

  // Meaning by form: many callers (lib/codemap.ts `hotspots`) show their count, entry points an accent edge, test files stay muted.
  const hot = useMemo(() => hotspots(degree), [degree]);
  const hotBadge = (id: string) => {
    const level = hot.get(id);
    if (!level) return null;
    const n = degree.get(id)?.callers ?? 0;
    return (
      <span className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1 text-[10px] font-medium tabular-nums ${level === 2 ? "bg-accent/20 text-accent" : "bg-accent/10 text-accent/80"}`} title={t("{n} callers", { n })} data-codemap-hot={level}>
        <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden><path d="M1 5h6M4.5 2 7.5 5 4.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{n}
      </span>
    );
  };
  const ENTRY_EDGE = "shadow-[inset_3px_0_0_var(--color-accent)]";
  const selFn = selection ? fns.get(selection) ?? null : null;
  const selNode = selection ? nodeBy.get(selection) ?? null : null;
  // What the selection offers at the bottom: its place, "Open in code" and "What depends on this?" — drawn here or, with the
  // question field shown, inside that field.
  const bar = useMemo(() => selectionBarOf(selFn, selNode, Boolean(onImpact)), [selFn, selNode, onImpact]);
  useEffect(() => { onBar?.(bar); }, [bar, onBar]);
  const marks = (f: CodemapFunction) => (
    <>
      {f.change && <span className={`shrink-0 rounded-full px-1.5 text-[10px] font-medium ${f.change === "new" ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn"}`} data-codemap-change={f.change}>{f.change === "new" ? t("new") : t("changed")}</span>}
      {unused.has(f.id) && <span className="shrink-0 text-[10.5px] italic text-dim" data-codemap-unused>{t("unused?")}</span>}
    </>
  );

  // The agent's mark: a small pen; a click goes to the latest place in the chat (it does not select or drag the box).
  const agentAt = (places: readonly number[] | undefined) => {
    if (!places?.length || !onAgentJump) return null;
    const last = places[places.length - 1];
    return (
      <button type="button" className="inline-flex shrink-0 items-center rounded-full bg-accent/15 px-1 py-px text-accent hover:bg-accent/30" title={t("Changed by the agent in this chat: show it in the chat")}
        aria-label={t("Show in the chat")} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onAgentJump(last); }} data-codemap-agent={last}>
        <PenGlyph />
      </button>
    );
  };
  // FK13: the question threads about a function — grey, no colour; a click opens the questions filtered to it.
  const askedAt = (id: string) => {
    const n = asked?.get(id);
    if (!n || !onAsked) return null;
    return (
      <button type="button" className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1 text-[10px] tabular-nums text-dim hover:bg-hover hover:text-fg" title={t("{n} questions about it", { n })}
        aria-label={t("{n} questions about it", { n })} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onAsked(id); }} data-codemap-asked={n}>
        <BubbleGlyph />{n}
      </button>
    );
  };
  // NO2: the notes on a function — grey like the question mark, with the count; a click opens the note window beside it.
  const notedAt = (id: string) => {
    const n = noted?.get(id);
    if (!n || !onNotes) return null;
    return (
      <button type="button" className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1 text-[10px] tabular-nums text-dim hover:bg-hover hover:text-fg" title={t("{n} notes", { n })}
        aria-label={t("{n} notes", { n })} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onNotes(id, at(e), false); }} data-codemap-noted={n}>
        <NoteGlyph />{n}
      </button>
    );
  };
  const at = (e: React.MouseEvent): Point => { const r = box.current?.getBoundingClientRect(); return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }; };
  // The context menu (only with questions): mark the box, hand the box or row in as a chip, or add a note to its function.
  const [menu, setMenu] = useState<{ mark: string; ask: string; note: string | null; x: number; y: number } | null>(null);
  const openMenu = (e: React.MouseEvent, mark: string, ask: string, note: string | null) => setMenu({ mark, ask, note, ...at(e) });
  useEffect(() => {
    if (!menu) return;
    const beside = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.("[data-codemap-menu]")) setMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(null); } };
    document.addEventListener("mousedown", beside);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", beside); document.removeEventListener("keydown", esc, true); };
  }, [menu]);
  const agentFolder = (path: string): number[] | undefined => {
    if (!agent) return undefined;
    const all: number[] = [];
    for (const [f, at] of agent.files) if (isUnder(f, path)) all.push(...at);
    return all.length ? [...new Set(all)].sort((a, b) => a - b) : undefined;
  };

  return (
    <div
      ref={box}
      tabIndex={0}
      className="relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-hidden outline-none active:cursor-grabbing"
      style={{ backgroundImage: "radial-gradient(var(--color-edge) 1px, transparent 1px)", backgroundSize: `${22 * tf.k}px ${22 * tf.k}px`, backgroundPosition: `${tf.x}px ${tf.y}px` }}
      onPointerDown={(e) => down(e)}
      onAuxClick={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === "Escape") onSelect(null); }}
      data-codemap-canvas={compact ? "compact" : bundled ? "bundled" : "detail"}
    >
      <div key={view.level} className={`absolute inset-0 ${LEVEL_ANIM[step.current]}`} data-codemap-level-step={step.current}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${tf.x}px, ${tf.y}px) scale(${tf.k})` }}>
        {bands.length > 0 && (() => {
          let x0 = Infinity, x1 = -Infinity;
          for (const n of view.nodes) { const p = place(n), sz = sizes.get(n.key)!; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + sz.w); }
          return bands.map((b) => (
            <div key={b.key} className="pointer-events-none absolute rounded-2xl border border-edge/70 bg-hover/40" style={{ left: x0 - BAND_SIDE, top: b.y, width: x1 - x0 + 2 * BAND_SIDE, height: b.h }} data-codemap-band={b.key}>
              {/* Left of the strip, centred on it, the same size at every zoom: a point at the strip's left edge undoes the map's
                  scale, and the label hangs from it to the left. */}
              <div className="absolute left-0 top-1/2 h-0 w-0" style={{ transform: `scale(${1 / tf.k})` }}>
                <div className="absolute right-0 top-0 flex -translate-y-1/2 flex-col items-end gap-0.5 whitespace-nowrap pr-3" data-codemap-band-label>
                  <span className="text-[12px] font-semibold uppercase tracking-wide text-dim">{bandLabel ? bandLabel(b.key) : b.key}</span>
                  {bandBranch?.(b.key) && <span className="font-mono text-[11px] text-dim/80" data-codemap-band-branch>{bandBranch(b.key)}</span>}
                </div>
              </div>
            </div>
          ));
        })()}
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible transition-opacity duration-200" style={{ opacity: zooming ? 0.1 : 1 }} width={1} height={1} aria-hidden>
          <defs>
            <marker id="cm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: "var(--color-dim)" }} /></marker>
            <marker id="cm-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: "var(--color-accent)" }} /></marker>
            <marker id="cm-arrow-mark" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: "var(--color-danger)" }} /></marker>
          </defs>
          {edgeLayer}
        </svg>
        {view.nodes.map((n) => {
          const p = place(n), s = sizes.get(n.key)!;
          if (!inView({ x: p.x, y: p.y, w: s.w, h: s.h })) return null;
          const selected = selection === n.key;
          const lightUp = glow.has(n.key) || n.rows.some((r) => glow.has(r));
          const f = n.fn ? fns.get(n.fn) : null;
          const base = `absolute rounded-xl border text-[12.5px] transition-[opacity,box-shadow] duration-300 ${zooming && zooming !== n.key ? "opacity-15" : pale(n.key, n.rows) ? "opacity-35" : faded(n.key, n.rows) ? "opacity-60" : ""} ${selected ? "ring-2 ring-accent" : lightUp ? "ring-2 ring-accent/50" : ""} ${marked?.has(n.key) ? "outline-2 outline-offset-2 outline-danger" : ""}`;
          const common = {
            style: { left: p.x, top: p.y, width: s.w, height: s.h },
            onPointerDown: (e: React.PointerEvent) => down(e, n),
            onDoubleClick: (e: React.MouseEvent) => { e.stopPropagation(); cancelOpen(); if (n.enterable || n.kind === "function") enterBox(n); },
            // ⌃-click (on a Mac a control-click is a context click) marks the box red at once, without the menu
            onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); if (e.ctrlKey) markBox(n.key); else if (onAsk) openMenu(e, n.key, n.key, n.kind === "function" ? n.fn ?? null : null); else markBox(n.key); },
            onPointerEnter: () => hoverBox(n.key),
            onPointerLeave: () => hoverBox(null),
            "data-codemap-marked": marked?.has(n.key) ? "" : undefined,
            "data-codemap-node": n.kind,
            "data-codemap-key": n.key,
          };
          if (n.kind === "entry") {
            return (
              <div key={n.key} {...common} title={`${n.path}:${(n.line ?? 0) + 1}`}
                className={`${base} flex cursor-pointer flex-col justify-center gap-0.5 border-accent/50 bg-accent/10 px-3`}>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 rounded bg-accent/20 px-1 text-[10px] font-semibold uppercase text-accent" data-codemap-entry={n.entry}>{t(ENTRY_CHIP[n.entry ?? "main"])}</span>
                  <span className="whitespace-nowrap font-mono text-[12.5px] font-semibold text-fg" data-codemap-entry-label>{n.label}</span>
                </div>
                <div className="whitespace-nowrap pl-0.5 text-[11px] text-dim">{n.path}</div>
              </div>
            );
          }
          if (n.kind === "function" && f) {
            return (
              <div key={n.key} {...common} onMouseEnter={hoverOn(f.id)} onMouseLeave={hoverOff}
                className={`${base} flex cursor-pointer flex-col justify-center gap-0.5 px-3 ${n.test ? "border-edge/70 bg-hover/60" : "border-edge bg-panel"} ${entry?.fns.has(f.id) ? ENTRY_EDGE : ""} ${unused.has(f.id) ? "opacity-60" : ""}`} data-codemap-test={n.test ? "" : undefined}>
                <div className={`flex min-w-0 ${movable ? "cursor-move" : "cursor-pointer"} items-center gap-1.5`} onPointerDown={(e) => down(e, n, { handle: true })} data-codemap-handle>
                  <span className={`w-3 shrink-0 text-center font-mono text-[10.5px] ${entry?.fns.has(f.id) ? "font-semibold text-accent" : "text-dim"}`}>{KIND_MARK[f.kind]}</span>
                  <span className={`min-w-0 truncate font-mono text-[12.5px] ${n.test ? "text-dim" : f.exported ? "font-semibold text-fg" : "text-fg/80"}`}>{n.label}</span>
                  {hotBadge(f.id)}
                  {marks(f)}
                  {agentAt(agent?.fns.get(f.id))}
                  {askedAt(f.id)}
                  {notedAt(f.id)}
                </div>
                {entry?.endpoints?.has(f.id)
                  ? <div className="flex min-w-0 pl-[18px]" title={t("{n} lines", { n: f.lines })}>{endpointChip(f.id, "text-[10.5px]")}</div>
                  : <div className="pl-[18px] text-[11px] text-dim">{t("{n} lines", { n: f.lines })}</div>}
              </div>
            );
          }
          if (n.kind === "file" || n.kind === "folder") {
            const grey = n.kind === "file" && n.language === null;
            const muted = grey || n.test;
            const heat = n.rows.reduce((m, id) => Math.max(m, hot.get(id) ?? 0), 0);
            const isEntry = n.kind === "file" && !!entry?.files.has(n.path);
            return (
              <div key={n.key} {...common} className={`${base} cursor-pointer overflow-hidden ${grey ? "border-edge bg-hover text-dim" : n.test ? "border-edge/70 bg-hover/60 text-dim" : "border-edge bg-panel"}`} data-codemap-test={n.test ? "" : undefined}>
                <div className={`flex ${movable ? "cursor-move" : "cursor-pointer"} items-center gap-1.5 px-2.5 ${heat === 2 ? "bg-accent/[0.09]" : heat === 1 ? "bg-accent/[0.05]" : ""}`} style={{ height: HEADER_H }} onPointerDown={(e) => down(e, n, { handle: true })} data-codemap-handle data-codemap-heat={heat || undefined}>
                  <span className="shrink-0 text-dim">{n.kind === "folder" ? <FolderGlyph /> : <FileGlyph />}</span>
                  <span className={`min-w-0 truncate font-medium ${muted ? "" : "text-fg"}`}>{n.label}</span>
                  {isEntry && <span className="shrink-0 text-accent" title={t("Entry point")} data-codemap-entry-file><EntryGlyph /></span>}
                  {n.test && <span className="shrink-0 rounded px-1 text-[10px] font-medium uppercase tracking-wide text-dim ring-1 ring-edge" data-codemap-test-chip>{t("Test")}</span>}
                  {n.changed > 0 && <span className="shrink-0 rounded-full bg-warn/15 px-1.5 text-[10px] font-medium text-warn">{n.changed}</span>}
                  {agentAt(n.kind === "file" ? agent?.files.get(n.path) : agentFolder(n.path))}
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums text-dim">{n.kind === "folder" ? "" : n.functions || ""}</span>
                </div>
                {n.kind === "folder" && <div className="px-2.5 text-[11px] text-dim">{t("{files} files · {functions} functions", { files: n.files, functions: n.functions })}</div>}
                {compact && n.kind === "file" && n.functions > 0 && <div className="px-2.5 pt-1 text-[11px] text-dim" data-codemap-compact>{t("{n} functions", { n: n.functions })}</div>}
                {!compact && n.rows.map((id) => {
                  const g = fns.get(id);
                  if (!g) return null;
                  const rowSel = selection === id;
                  return (
                    <div key={id}
                      className={`mx-1 flex items-center gap-1.5 rounded-md px-1.5 ${entry?.fns.has(id) ? ENTRY_EDGE : ""} ${rowSel ? "bg-accent/15" : "hover:bg-hover"} ${pale(id) && !pale(n.key) ? "opacity-40" : ""} ${unused.has(id) ? "opacity-55" : ""} ${glow.has(id) ? "bg-accent/10" : ""}`}
                      style={{ height: ROW_H }}
                      onPointerDown={(e) => { const quiet = quietClick(e); if (e.altKey && onAsk) { down(e, n, { click: () => onAsk(id) }); return; } down(e, n, { click: () => { setRedOnly(null); onSelect(id, quiet ? { solo: true } : undefined); openSoon(id); } }); }}
                      onContextMenu={(e) => { if (!onAsk && !e.ctrlKey) return; e.preventDefault(); e.stopPropagation(); if (e.ctrlKey) markBox(n.key); else openMenu(e, n.key, id, id); }}
                      onDoubleClick={(e) => { e.stopPropagation(); cancelOpen(); onFlow(id); }}
                      onMouseEnter={hoverOn(id)} onMouseLeave={hoverOff}
                      data-codemap-row={id}
                    >
                      <span className={`w-3 shrink-0 text-center font-mono text-[10px] ${entry?.fns.has(id) ? "font-semibold text-accent" : "text-dim"}`}>{KIND_MARK[g.kind]}</span>
                      {endpointChip(id, "max-w-[60%] text-[10px]")}
                      <span className={`min-w-0 truncate font-mono text-[12px] ${n.test ? "text-dim" : g.exported ? "font-semibold text-fg" : "text-fg/75"}`}>{g.container ? `${g.container}.${g.name}` : g.name}</span>
                      {hotBadge(id)}
                      {marks(g)}
                      {agentAt(agent?.fns.get(id))}
                      {askedAt(id)}
                      {notedAt(id)}
                      <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-dim">{g.lines}</span>
                    </div>
                  );
                })}
                {!compact && n.more > 0 && <div className="mx-1 flex items-center px-1.5 text-[11px] text-dim" style={{ height: ROW_H }}>{t("+{n} more", { n: n.more })}</div>}
              </div>
            );
          }
          // Outside box (dashed, navigates there) and external end block (grey, not enterable).
          return (
            <div key={n.key} {...common} onPointerDown={(e) => down(e, n, { handle: true })} title={n.path}
              className={`${base} flex items-center gap-1.5 px-2.5 text-[12px] text-dim ${n.kind === "outside" ? "cursor-pointer border-dashed border-edge bg-panel/60" : "border-transparent bg-hover"}`}>
              <span className="min-w-0 truncate font-mono">{n.label}</span>
            </div>
          );
        })}
      </div>
      </div>
      {/* the hover card steps back while the context menu is open, so the two never lie on each other */}
      {hover && !menu && (() => {
        const f = fns.get(hover.id);
        if (!f) return null;
        const dg = degree.get(f.id);
        return (
          <div className={`${popSurface} pointer-events-none absolute w-max min-w-48 p-0 leading-relaxed`} style={hoverCardPlace(hover.x, hover.y, box.current?.clientWidth ?? 600)} data-codemap-card>
            {/* Three parts — head, code, place — set apart by weight, brightness and type, not by colour: the accent is the endpoint's
                alone. As wide as its longest line (codemap-layout.ts `hoverCardPlace` caps it at the room in the pane); only past that
                do long names and paths break. */}
            <div className="flex items-baseline gap-3 px-2.5 pt-2" data-codemap-card-head>
              <div className="min-w-0 flex-1 break-all font-mono text-[12.5px]" data-codemap-card-name>
                {f.container && <span className="text-dim">{`${f.container}.`}</span>}<span className="font-semibold text-fg">{f.name}</span>
              </div>
              <span className="shrink-0 font-mono text-[10.5px] text-dim" data-codemap-card-kind>{KIND_WORD[f.kind]}</span>
            </div>
            {f.detail && <div className="mx-2.5 mt-1.5 line-clamp-3 break-all rounded-md bg-hover px-2 py-1 font-mono text-[11px] text-dim" data-codemap-card-detail>{f.detail}</div>}
            {(entry?.endpoints?.get(f.id) ?? []).map((ep) => {
              const cut = ep.indexOf(" ");
              return (
                <div key={ep} className="mt-1.5 break-all px-2.5 font-mono text-[11px] text-accent" data-codemap-card-endpoint>
                  {cut > 0 ? <><span className="font-semibold">{ep.slice(0, cut)}</span><span className="ml-2">{ep.slice(cut + 1)}</span></> : ep}
                </div>
              );
            })}
            <div className="mt-1.5 break-all px-2.5 pb-2 font-mono text-[11px]" data-codemap-card-place>
              <span className="text-dim">{dirOf(f.file)}</span><span className="text-fg">{baseOf(f.file)}</span><span className="text-dim">{`:${f.start.line + 1}`}</span>
            </div>
            <div className="flex items-center gap-3 border-t border-edge px-2.5 py-1.5 text-[11px] tabular-nums text-dim" data-codemap-card-foot>
              <span aria-label={t("Callers")}>{`← ${dg?.callers ?? 0}`}</span>
              <span aria-label={t("Callees")}>{`→ ${dg?.callees ?? 0}`}</span>
              {f.exported && <span>{`· ${t("Exported")}`}</span>}
            </div>
            {notePreview?.get(f.id) && (
              <div className="flex max-w-full items-center gap-1.5 border-t border-edge px-2.5 py-1.5 text-[11px] text-dim" data-codemap-card-note>
                <span className="shrink-0"><NoteGlyph /></span><span className="min-w-0 truncate">{notePreview.get(f.id)}</span>
              </div>
            )}
          </div>
        );
      })()}
      <div className={`absolute bottom-3 right-3 flex flex-col items-end gap-1.5 transition-opacity duration-150 ${cornerHidden ? "pointer-events-none opacity-0" : ""}`} aria-hidden={cornerHidden || undefined} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} data-codemap-corner={cornerHidden ? "hidden" : "shown"}>
        <div className={`${popSurface} flex items-center gap-0.5 p-0.5`} data-codemap-zoombar>
          <button type="button" className={ZOOM_BTN} onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={tf.k <= MIN_K + 1e-6} aria-label={t("Zoom out")} title={t("Zoom out")} data-codemap-zoom-out>{glyphPath("M5 12h14")}</button>
          <span className="w-10 text-center text-[11px] tabular-nums text-dim" data-codemap-zoom>{`${Math.round(tf.k * 100)}%`}</span>
          <button type="button" className={ZOOM_BTN} onClick={() => zoomBy(ZOOM_STEP)} disabled={tf.k >= MAX_K - 1e-6} aria-label={t("Zoom in")} title={t("Zoom in")} data-codemap-zoom-in>{glyphPath("M5 12h14M12 5v14")}</button>
          <button type="button" className={ZOOM_BTN} onClick={() => { const el = box.current; if (el) glideTo(fitAll(el.getBoundingClientRect()), GLIDE_MS); }} disabled={!view.nodes.length} aria-label={t("Fit to view")} title={t("Fit to view")} data-codemap-fit>
            {glyphPath("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5")}
          </button>
        </div>
        {minimap && view.nodes.length > 0 && (
          <Minimap
            rects={miniRects}
            seen={pane.w > 0 ? viewRect(tf, pane.w, pane.h) : null}
            onJump={(p) => { stopGlide(); setTf(centreOn(p, tfRef.current.k, pane.w, pane.h)); }}
            label={t("Minimap")}
          />
        )}
      </div>
      {bar && !barInField && (
        // In the free strip beside an open sheet (`barArea`, as the question field), centred there; without it the whole pane.
        <div className="pointer-events-none absolute bottom-3 flex justify-center" style={{ left: barArea?.left ?? "12px", right: barArea?.right ?? "12px" }} data-codemap-bar-strip>
          <div className={`${popSurface} pointer-events-auto flex min-w-0 max-w-full items-center gap-2 px-3 py-1.5`} onPointerDown={(e) => e.stopPropagation()} data-codemap-bar>
            <span className="min-w-0 truncate font-mono text-[12px]">{bar.place}</span>
            <SelectionActions t={t} bar={bar} onOpenInCode={onOpenInCode} onImpact={onImpact} />
          </div>
        </div>
      )}
      {menu && (
        <div className={`${popSurface} absolute z-40 w-max min-w-52 whitespace-nowrap p-1.5`} style={{ left: Math.max(8, Math.min(menu.x, (box.current?.clientWidth ?? 600) - 288)), top: menu.y }} role="menu"
          onPointerDown={(e) => e.stopPropagation()} data-codemap-menu>
          <button type="button" role="menuitem" className={`${menuRow} w-full`} onClick={() => { onAsk?.(menu.ask); setMenu(null); }} data-codemap-menu-ask>
            <BubbleGlyph /><span>{t("Add to question")}</span><span className="ml-auto pl-2 text-[11px] text-dim">{t("⌥-click")}</span>
          </button>
          <button type="button" role="menuitem" className={`${menuRow} w-full`} onClick={() => { markBox(menu.mark); setMenu(null); }} data-codemap-menu-mark>
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm outline-1 outline-danger" aria-hidden /><span>{marked?.has(menu.mark) ? t("Remove the mark") : t("Mark the box")}</span><span className="ml-auto pl-4 text-[11px] text-dim">{t("⌃-click")}</span>
          </button>
          {menu.note && onNotes && (
            <button type="button" role="menuitem" className={`${menuRow} w-full`} onClick={() => { if (menu.note) onNotes(menu.note, { x: menu.x, y: menu.y }, true); setMenu(null); }} data-codemap-menu-note>
              <NoteGlyph /><span>{t("Add note")}</span>
            </button>
          )}
        </div>
      )}
      {view.nodes.length === 0 && <div className="pointer-events-none absolute inset-0 grid place-items-center text-[13px] text-dim">{t("Nothing to show on this level.")}</div>}
    </div>
  );
}

const ZOOM_BTN = "grid h-6 w-6 place-items-center rounded-md text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";
const glyphPath = (d: string) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

/** The overview in the corner: every box as a small rect, the pane as a frame; a press or drag in it moves the pane there. It
 *  spans the boxes AND the pane, so the frame never leaves it (and a pane showing everything is a frame around the boxes). */
function Minimap({ rects, seen, onJump, label }: { rects: { key: string; r: Rect; tone: "sel" | "mark" | null }[]; seen: Rect | null; onJump: (p: Point) => void; label: string }) {
  // The boxes in world coordinates, built once per `rects` (a pan only moves the frame and, at most, the group's transform).
  const boxes = useMemo(() => rects.map(({ key, r, tone }) => (
    <rect key={key} x={r.x} y={r.y} width={r.w} height={r.h} rx={12}
      style={{ fill: tone === "sel" ? "var(--color-accent)" : tone === "mark" ? "var(--color-danger)" : "var(--color-dim)", opacity: tone ? 0.9 : 0.35 }} />
  )), [rects]);
  const b = boundsOf(seen ? [...rects.map((x) => x.r), seen] : rects.map((x) => x.r));
  if (!b) return null;
  const m = minimapFit(b, MINI_W, MINI_H);
  // A drag follows on the window (no pointer capture in this file: see the map's own gesture), until the button is up.
  const press = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const at = (x: number, y: number) => onJump({ x: (x - r.left - m.x) / m.k, y: (y - r.top - m.y) / m.k });
    at(e.clientX, e.clientY);
    const mv = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; if (ev.buttons === 0) up(); else at(ev.clientX, ev.clientY); };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return (
    <svg width={m.w} height={m.h} role="img" aria-label={label} className="cb-pop block cursor-pointer rounded-xl" data-codemap-minimap
      onPointerDown={press}>
      <g transform={`translate(${m.x} ${m.y}) scale(${m.k})`}>{boxes}</g>
      {seen && <rect x={m.x + seen.x * m.k} y={m.y + seen.y * m.k} width={seen.w * m.k} height={seen.h * m.k} rx={2} strokeWidth={1.25}
        style={{ fill: "color-mix(in srgb, var(--color-accent) 8%, transparent)", stroke: "var(--color-accent)" }} data-codemap-minimap-frame />}
    </svg>
  );
}

const BubbleGlyph = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z" /></svg>
);
const PenGlyph = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /></svg>
);
/** The selection's offer at the bottom of the map (place, open in code, what depends on it). */
export type SelectionBar = { place: string; code: { path: string; line: number; character: number } | null; impact: string | null; fn: string | null };

/** The bar of a selected function or box: null without a selection; `code` for a function, file or entry point; `impact` (the
 *  function id or the path) for a function, file or folder when the map offers the impact. */
export function selectionBarOf(selFn: CodemapFunction | null, selNode: MapNode | null, canImpact: boolean): SelectionBar | null {
  if (selFn) return { place: `${selFn.file}:${selFn.start.line + 1}`, code: { path: selFn.file, line: selFn.selection.line, character: selFn.selection.character }, impact: canImpact ? selFn.id : null, fn: selFn.id };
  if (!selNode) return null;
  const place = selNode.kind === "entry" ? `${selNode.path}:${(selNode.line ?? 0) + 1}` : selNode.path;
  const code = selNode.kind === "file" || selNode.kind === "entry" ? { path: selNode.path, line: selNode.line ?? 0, character: 0 } : null;
  const impact = canImpact && (selNode.kind === "file" || selNode.kind === "folder") ? selNode.path : null;
  const fn = selNode.kind === "function" ? selNode.fn ?? null : null;
  return { place, code, impact, fn };
}

/** "Open in code" and "What depends on this?" of a selection — in the canvas's bar or in the question field. */
export function SelectionActions({ t, bar, onOpenInCode, onImpact, compact = false, onNotes, notes = 0 }: { t: T; bar: SelectionBar; onOpenInCode: (path: string, line: number, character: number) => void; onImpact?: (key: string) => void; compact?: boolean; onNotes?: (fnId: string) => void; notes?: number }) {
  // `compact`: the quiet size of the question field's head — small text buttons without a frame.
  const btn = compact ? "rounded-md px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg" : ghostSm;
  return (
    <>
      {bar.code && (
        <button type="button" className={`${btn} shrink-0 whitespace-nowrap`} onClick={() => bar.code && onOpenInCode(bar.code.path, bar.code.line, bar.code.character)} data-codemap-open-code>
          {t("Open in code")}
        </button>
      )}
      {bar.impact && onImpact && (
        <button type="button" className={`${btn} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`} onClick={() => bar.impact && onImpact(bar.impact)} title={t("Light up every function that calls it, directly or through others, up to the entry points")} data-codemap-impact-button>
          <ImpactGlyph />{t("What depends on this?")}
        </button>
      )}
      {bar.fn && onNotes && (
        // NO2: the selected function's notes (with their count), or a first one.
        <button type="button" className={`${btn} inline-flex shrink-0 items-center gap-1 whitespace-nowrap`} onClick={() => bar.fn && onNotes(bar.fn)} title={t("Notes on this function")} data-codemap-notes-button={notes}>
          <NoteGlyph size={12} />{t("Notes")}{notes > 0 && <span className="tabular-nums">{notes}</span>}
        </button>
      )}
    </>
  );
}

const ImpactGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="12" r="3" /><path d="M3 5h4l4 7M3 19h4l4-7h4" /></svg>
);
const EntryGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 12h11M10 7l5 5-5 5" /><path d="M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>
);
const FolderGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
);
const FileGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>
);
