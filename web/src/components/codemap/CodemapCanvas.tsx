"use client";

// The map of one level (spec "Codekarte", E3–E9, E12–E15): boxes and blocks placed by the layered layout (lib/codemap-layout.ts),
// stored positions on top; arrows as SVG under the boxes. Zoomed out (scale < BUNDLE_BELOW) the arrows are bundled per box pair with
// their count; zoomed in they run between function rows and blocks, to the edge of a box whose function is not shown.
//
// Hands: wheel pans, ⌘/Ctrl + wheel and a trackpad pinch (which arrives as a wheel with ctrlKey) zoom around the pointer; dragging the
// background pans; dragging a box moves it (stored on release, debounced by the data hook); a click selects (node + its arrows bright,
// the rest pale, a bar with file:line and "Open in code"); a double-click enters a box or opens a function's flow; hovering a function
// shows its card (E8).
import { useEffect, useMemo, useRef, useState } from "react";
import { ghostSm, popSurface } from "@/components/CbKit";
import type { CodemapFunction } from "@/lib/api";
import { touching, type LevelView, type MapEdge, type MapNode } from "@/lib/codemap";
import { anchorPoint, edgeMiddle, edgePath, layered, nodeSize, ROW_H, HEADER_H, type Point } from "@/lib/codemap-layout";
import { textPx } from "@/lib/appearance";

type T = (key: string, params?: Record<string, string | number>) => string;
const BUNDLE_BELOW = 0.55;
const MIN_K = 0.15, MAX_K = 2.5;
const HOVER_MS = 380;

const KIND_MARK: Record<CodemapFunction["kind"], string> = { function: "ƒ", method: "m", route: "R" };

export function CodemapCanvas({ t, view, fns, unused, degree, glow, positions, onMove, selection, onSelect, center, onEnter, onFlow, onOpenInCode }: {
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
  onSelect: (key: string | null) => void;
  center: { seq: number; key: string | null };
  onEnter: (n: MapNode) => void;
  onFlow: (fnId: string) => void;
  onOpenInCode: (path: string, line: number, character: number) => void;
}) {
  const sizes = useMemo(() => new Map(view.nodes.map((n) => [n.key, nodeSize(n.kind, n.label, n.rows.length, n.more)])), [view]);
  const auto = useMemo(() => layered(view.nodes.map((n) => ({ key: n.key, ...sizes.get(n.key)! })), view.bundled.map((e) => ({ from: e.from.node, to: e.to.node }))), [view, sizes]);
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  // A stored position (after a drag, or "Reset layout" removing it) replaces the drag's own; a new level starts clean.
  useEffect(() => { setDragged({}); }, [view.level, positions]);
  const place = (n: MapNode): Point => dragged[n.key] ?? (n.saved && positions[n.key]) ?? auto[n.key] ?? { x: 0, y: 0 };

  const box = useRef<HTMLDivElement>(null);
  const [tf, setTf] = useState({ x: 40, y: 40, k: 1 });
  const tfRef = useRef(tf);
  tfRef.current = tf;
  // Fit the level on entering it; a centre request (search, focus) puts its node in the middle.
  const fitFor = useRef<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !view.nodes.length) return;
    const want = center.key && view.nodes.some((n) => n.key === center.key || n.rows.includes(center.key!)) ? center.key : null;
    if (fitFor.current === `${view.level}|${center.seq}`) return;
    fitFor.current = `${view.level}|${center.seq}`;
    const r = el.getBoundingClientRect();
    if (want) {
      const n = view.nodes.find((x) => x.key === want || x.rows.includes(want))!;
      const p = place(n), s = sizes.get(n.key)!;
      const k = Math.max(tfRef.current.k, 0.8);
      setTf({ k, x: r.width / 2 - (p.x + s.w / 2) * k, y: r.height / 2 - (p.y + s.h / 2) * k });
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of view.nodes) { const p = place(n), s = sizes.get(n.key)!; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + s.w); y1 = Math.max(y1, p.y + s.h); }
    const k = Math.min(1, Math.max(MIN_K, Math.min((r.width - 80) / Math.max(1, x1 - x0), (r.height - 80) / Math.max(1, y1 - y0))));
    setTf({ k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k });
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Wheel: native and not passive, so the page does not scroll along.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cur = tfRef.current;
      if (e.ctrlKey || e.metaKey) {
        const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * Math.exp(-e.deltaY * 0.01)));
        const px = e.clientX - r.left, py = e.clientY - r.top;
        setTf({ k, x: px - ((px - cur.x) * k) / cur.k, y: py - ((py - cur.y) * k) / cur.k });
      } else setTf({ ...cur, x: cur.x - e.deltaX, y: cur.y - e.deltaY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // Pointer: background pans, a node drags (beyond 3 px), otherwise it was a click.
  const gesture = useRef<{ kind: "pan" | "node"; key?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; id: number } | null>(null);
  const down = (e: React.PointerEvent, n?: MapNode) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    box.current?.focus({ preventScroll: true });
    const p = n ? place(n) : { x: tf.x, y: tf.y };
    gesture.current = { kind: n ? "node" : "pan", key: n?.key, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, id: e.pointerId };
    e.stopPropagation();
  };
  const move = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < 3) return;
    g.moved = true;
    if (g.kind === "pan") setTf((c) => ({ ...c, x: g.ox + dx, y: g.oy + dy }));
    else if (g.key) { const k = tfRef.current.k; setDragged((d) => ({ ...d, [g.key!]: { x: g.ox + dx / k, y: g.oy + dy / k } })); }
  };
  const up = (e: React.PointerEvent, rowClick?: () => void) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === "node" && g.moved && g.key) {
      const node = view.nodes.find((n) => n.key === g.key);
      const p = dragged[g.key];
      if (node?.saved && p) onMove(g.key, { x: Math.round(p.x), y: Math.round(p.y) });
      return;
    }
    if (g.moved) return;
    if (g.kind === "pan") onSelect(null);
    else if (rowClick) rowClick();
    else if (g.key) onSelect(g.key);
  };

  // Highlight of the selection.
  const bundled = tf.k < BUNDLE_BELOW;
  const edges = bundled ? view.bundled : view.edges;
  const lit = useMemo(() => (selection ? touching(edges, selection) : null), [edges, selection]);
  const near = useMemo(() => {
    if (!selection || !lit) return null;
    const s = new Set<string>([selection]);
    for (const e of edges) if (lit.has(e.key)) for (const a of [e.from, e.to]) { s.add(a.node); if (a.row) s.add(a.row); }
    return s;
  }, [edges, lit, selection]);
  const pale = (key: string, rows: string[] = []) => near !== null && !near.has(key) && !rows.some((r) => near.has(r));

  // Arrow ends.
  const nodeBy = useMemo(() => new Map(view.nodes.map((n) => [n.key, n])), [view]);
  const end = (a: { node: string; row: string | null }, side: "in" | "out"): Point | null => {
    const n = nodeBy.get(a.node);
    if (!n) return null;
    const i = a.row ? n.rows.indexOf(a.row) : -1;
    return anchorPoint(place(n), sizes.get(n.key)!, i >= 0 ? i : null, side);
  };
  const drawEdge = (e: MapEdge) => {
    const on = lit?.has(e.key) ?? false;
    const dim = lit !== null && !on;
    let d: string, mid: Point;
    if (e.from.node === e.to.node) {
      // Row to row inside one box: a loop on its right edge.
      const a = end(e.from, "out"), b = end(e.to, "out");
      if (!a || !b) return null;
      const bulge = 36 + Math.abs(b.y - a.y) / 6;
      d = `M${a.x},${a.y} C${a.x + bulge},${a.y} ${b.x + bulge},${b.y} ${b.x + 4},${b.y}`;
      mid = { x: a.x + bulge * 0.75, y: (a.y + b.y) / 2 };
    } else {
      const a = end(e.from, "out"), b = end(e.to, "in");
      if (!a || !b) return null;
      d = edgePath(a, b);
      mid = edgeMiddle(a, b);
    }
    const color = on ? "var(--color-accent)" : "var(--color-dim)";
    return (
      <g key={e.key} opacity={dim ? 0.12 : on ? 1 : 0.55} data-codemap-edge={e.kind} data-codemap-edge-count={e.count}>
        <path d={d} fill="none" stroke={color} strokeWidth={on ? 1.8 : 1.2} strokeDasharray={e.dashed ? "5 4" : undefined} markerEnd={`url(#cm-arrow${on ? "-on" : ""})`} />
        {bundled && e.count > 1 && (
          <g transform={`translate(${mid.x},${mid.y})`}>
            <rect x={-12} y={-9} width={24} height={18} rx={9} fill="var(--color-panel)" stroke={color} strokeWidth={1} />
            <text textAnchor="middle" dy="4" fill={color} style={{ fontSize: textPx(11), fontVariantNumeric: "tabular-nums" }}>{e.count}</text>
          </g>
        )}
      </g>
    );
  };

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

  const selFn = selection ? fns.get(selection) ?? null : null;
  const selNode = selection ? nodeBy.get(selection) ?? null : null;
  const marks = (f: CodemapFunction) => (
    <>
      {f.change && <span className={`shrink-0 rounded-full px-1.5 text-[10px] font-medium ${f.change === "new" ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn"}`} data-codemap-change={f.change}>{f.change === "new" ? t("new") : t("changed")}</span>}
      {unused.has(f.id) && <span className="shrink-0 text-[10.5px] italic text-dim" data-codemap-unused>{t("unused?")}</span>}
    </>
  );

  return (
    <div
      ref={box}
      tabIndex={0}
      className="relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-hidden outline-none active:cursor-grabbing"
      style={{ backgroundImage: "radial-gradient(var(--color-edge) 1px, transparent 1px)", backgroundSize: `${22 * tf.k}px ${22 * tf.k}px`, backgroundPosition: `${tf.x}px ${tf.y}px` }}
      onPointerDown={(e) => down(e)}
      onPointerMove={move}
      onPointerUp={(e) => up(e)}
      onKeyDown={(e) => { if (e.key === "Escape") onSelect(null); }}
      data-codemap-canvas={bundled ? "bundled" : "detail"}
    >
      <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${tf.x}px, ${tf.y}px) scale(${tf.k})` }}>
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden>
          <defs>
            <marker id="cm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: "var(--color-dim)" }} /></marker>
            <marker id="cm-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: "var(--color-accent)" }} /></marker>
          </defs>
          {edges.map(drawEdge)}
        </svg>
        {view.nodes.map((n) => {
          const p = place(n), s = sizes.get(n.key)!;
          const selected = selection === n.key;
          const lightUp = glow.has(n.key) || n.rows.some((r) => glow.has(r));
          const f = n.fn ? fns.get(n.fn) : null;
          const base = `absolute rounded-xl border text-[12.5px] transition-[opacity,box-shadow] duration-300 ${pale(n.key, n.rows) ? "opacity-35" : ""} ${selected ? "ring-2 ring-accent" : lightUp ? "ring-2 ring-accent/50" : ""}`;
          const common = {
            style: { left: p.x, top: p.y, width: s.w, height: s.h },
            onPointerDown: (e: React.PointerEvent) => down(e, n),
            onPointerUp: (e: React.PointerEvent) => up(e),
            onDoubleClick: (e: React.MouseEvent) => { e.stopPropagation(); if (n.enterable || n.kind === "function") onEnter(n); },
            "data-codemap-node": n.kind,
            "data-codemap-key": n.key,
          };
          if (n.kind === "function" && f) {
            return (
              <div key={n.key} {...common} onMouseEnter={hoverOn(f.id)} onMouseLeave={hoverOff}
                className={`${base} flex cursor-pointer flex-col justify-center gap-0.5 border-edge bg-panel px-3 ${unused.has(f.id) ? "opacity-60" : ""}`}>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="w-3 shrink-0 text-center font-mono text-[10.5px] text-dim">{KIND_MARK[f.kind]}</span>
                  <span className={`min-w-0 truncate font-mono text-[12.5px] ${f.exported ? "font-semibold text-fg" : "text-fg/80"}`}>{n.label}</span>
                  {marks(f)}
                </div>
                <div className="pl-[18px] text-[11px] text-dim">{t("{n} lines", { n: f.lines })}</div>
              </div>
            );
          }
          if (n.kind === "file" || n.kind === "folder") {
            const grey = n.kind === "file" && n.language === null;
            return (
              <div key={n.key} {...common} className={`${base} cursor-pointer overflow-hidden ${grey ? "border-edge bg-hover text-dim" : "border-edge bg-panel"}`}>
                <div className="flex items-center gap-1.5 px-2.5" style={{ height: HEADER_H }}>
                  <span className="shrink-0 text-dim">{n.kind === "folder" ? <FolderGlyph /> : <FileGlyph />}</span>
                  <span className={`min-w-0 truncate font-medium ${grey ? "" : "text-fg"}`}>{n.label}</span>
                  {n.changed > 0 && <span className="shrink-0 rounded-full bg-warn/15 px-1.5 text-[10px] font-medium text-warn">{n.changed}</span>}
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums text-dim">{n.kind === "folder" ? "" : n.functions || ""}</span>
                </div>
                {n.kind === "folder" && <div className="px-2.5 text-[11px] text-dim">{t("{files} files · {functions} functions", { files: n.files, functions: n.functions })}</div>}
                {n.rows.map((id) => {
                  const g = fns.get(id);
                  if (!g) return null;
                  const rowSel = selection === id;
                  return (
                    <div key={id}
                      className={`mx-1 flex items-center gap-1.5 rounded-md px-1.5 ${rowSel ? "bg-accent/15" : "hover:bg-hover"} ${pale(id) && !pale(n.key) ? "opacity-40" : ""} ${unused.has(id) ? "opacity-55" : ""} ${glow.has(id) ? "bg-accent/10" : ""}`}
                      style={{ height: ROW_H }}
                      onPointerDown={(e) => down(e, n)}
                      onPointerUp={(e) => up(e, () => onSelect(id))}
                      onDoubleClick={(e) => { e.stopPropagation(); onFlow(id); }}
                      onMouseEnter={hoverOn(id)} onMouseLeave={hoverOff}
                      data-codemap-row={id}
                    >
                      <span className="w-3 shrink-0 text-center font-mono text-[10px] text-dim">{KIND_MARK[g.kind]}</span>
                      <span className={`min-w-0 truncate font-mono text-[12px] ${g.exported ? "font-semibold text-fg" : "text-fg/75"}`}>{g.container ? `${g.container}.${g.name}` : g.name}</span>
                      {marks(g)}
                      <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-dim">{g.lines}</span>
                    </div>
                  );
                })}
                {n.more > 0 && <div className="mx-1 flex items-center px-1.5 text-[11px] text-dim" style={{ height: ROW_H }}>{t("+{n} more", { n: n.more })}</div>}
              </div>
            );
          }
          // Outside box (dashed, navigates there) and external end block (grey, not enterable).
          return (
            <div key={n.key} {...common} title={n.path}
              className={`${base} flex items-center gap-1.5 px-2.5 text-[12px] text-dim ${n.kind === "outside" ? "cursor-pointer border-dashed border-edge bg-panel/60" : "border-transparent bg-hover"}`}>
              <span className="min-w-0 truncate font-mono">{n.label}</span>
            </div>
          );
        })}
      </div>
      {hover && (() => {
        const f = fns.get(hover.id);
        if (!f) return null;
        const dg = degree.get(f.id);
        return (
          <div className={`${popSurface} pointer-events-none absolute w-72 p-2.5 leading-relaxed`} style={{ left: Math.min(hover.x + 14, (box.current?.clientWidth ?? 600) - 300), top: hover.y + 14 }} data-codemap-card>
            <div className="truncate font-mono text-[12.5px] font-semibold">{f.container ? `${f.container}.${f.name}` : f.name}</div>
            {f.detail && <div className="mt-0.5 line-clamp-3 break-all font-mono text-[11px] text-dim">{f.detail}</div>}
            <div className="mt-1 text-[11.5px] text-dim">{`${f.file}:${f.start.line + 1}`}</div>
            <div className="text-[11.5px] text-dim">{t("{callers} callers · {callees} callees", { callers: dg?.callers ?? 0, callees: dg?.callees ?? 0 })}</div>
            {f.exported && <div className="text-[11.5px] text-dim">{t("Exported")}</div>}
          </div>
        );
      })()}
      {(selFn || selNode) && (
        <div className={`${popSurface} absolute bottom-3 left-1/2 flex max-w-[90%] -translate-x-1/2 items-center gap-2 px-3 py-1.5`} onPointerDown={(e) => e.stopPropagation()} data-codemap-bar>
          <span className="min-w-0 truncate font-mono text-[12px]">{selFn ? `${selFn.file}:${selFn.start.line + 1}` : selNode!.path}</span>
          {selFn && <button type="button" className={ghostSm} onClick={() => onFlow(selFn.id)} data-codemap-show-flow>{t("Show flow")}</button>}
          {(selFn || selNode?.kind === "file") && (
            <button type="button" className={ghostSm} onClick={() => selFn ? onOpenInCode(selFn.file, selFn.selection.line, selFn.selection.character) : onOpenInCode(selNode!.path, 0, 0)} data-codemap-open-code>
              {t("Open in code")}
            </button>
          )}
        </div>
      )}
      {view.nodes.length === 0 && <div className="pointer-events-none absolute inset-0 grid place-items-center text-[13px] text-dim">{t("Nothing to show on this level.")}</div>}
    </div>
  );
}

const FolderGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
);
const FileGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>
);
