"use client";

// The flow diagram of one function (spec "Codekarte", E5 / slice 3): the model from lib/codemap-flow.ts drawn top-down: sequence,
// branches side by side, loops and try as framed blocks, calls as blocks (a call that the index links to a function of the project is
// accented and opens that function's flow on double-click, one level deeper; external and unlinked calls are grey), runs of plain
// statements as one grey step "n lines". Beside it the function's code ("Code | Flow | Both" — both only when the pane is at least
// BOTH_MIN px wide, the choice is kept on this device): hovering or clicking a step marks its lines, hovering a line marks its step.
// Above: the callers and callees of the function, each a jump one level deeper. The text comes from the editor's file route
// (lib/api/codemap.ts `codemapSource`). A call the runtime makes (spec 2026-12-16) names its reason ("via @property"); a generated
// constructor has no code of its own: its flow is what it runs (lib/codemap.ts `generatedCalls`), its code the class.
import { useEffect, useMemo, useState } from "react";
import { codemapSource, type CodemapGraph, type CodemapTarget } from "@/lib/api";
import { flowModel, highlightLines, stepAtLine, type FlowArm, type FlowStep } from "@/lib/codemap-flow";
import { VIA_TEXT, fieldCount, generatedCalls, reasonOf, type CallReason } from "@/lib/codemap";
import { DARK_MODERN, LIGHT_MODERN } from "@/components/code/codeTheme";
import { useResolvedTheme } from "@/lib/theme";

type T = (key: string, params?: Record<string, string | number>) => string;
type Mark = { from: number; to: number } | null;
export type FlowPane = "code" | "flow" | "both";
export const BOTH_MIN = 900;
const PANE_KEY = "cbase-codemap-flow-pane";
const readPane = (): FlowPane => { try { const v = localStorage.getItem(PANE_KEY); return v === "code" || v === "both" ? v : "flow"; } catch { return "flow"; } };
const NEIGHBOURS_SHOWN = 12;

// File text per target, path and graph version: going one level deeper and back does not read again. TEXTS holds what
// arrived, so a click on another function of a file already read shows its code in the first frame (no "loading" flash).
const SOURCES = new Map<string, Promise<string>>();
const TEXTS = new Map<string, string>();
const sourceKey = (target: CodemapTarget, path: string, version: number | null) => JSON.stringify([target.apiBase, target.instance, path, version]);
const sourceOf = (target: CodemapTarget, path: string, version: number | null): Promise<string> => {
  const k = sourceKey(target, path, version);
  let p = SOURCES.get(k);
  if (!p) {
    if (SOURCES.size > 40) { SOURCES.clear(); TEXTS.clear(); }
    p = codemapSource(target, path);
    p.then((text) => { TEXTS.set(k, text); }, () => SOURCES.delete(k));
    SOURCES.set(k, p);
  }
  return p;
};
const sourceNow = (target: CodemapTarget, path: string, version: number | null): string | null => TEXTS.get(sourceKey(target, path, version)) ?? null;

/** Lines that pulse where code is on its way (the pane keeps its shape instead of a line of text). */
function CodeSkeleton({ rows = 9 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3" aria-hidden data-codemap-skeleton>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="cb-cm-pulse h-2.5 rounded-full bg-edge" style={{ width: `${[62, 48, 74, 36, 58, 80, 44, 66, 30][i % 9]}%`, marginLeft: `${[0, 6, 6, 12, 12, 6, 12, 6, 0][i % 9]}%`, animationDelay: `${i * 60}ms` }} />
      ))}
    </div>
  );
}

export function CodemapFlow({ t, target, graph, trail, onTrail, onOpenInCode }: {
  t: T;
  target: CodemapTarget;
  graph: CodemapGraph | null;
  trail: string[];
  onTrail: (trail: string[]) => void;
  onOpenInCode: (path: string, line: number, character: number) => void;
}) {
  const id = trail[trail.length - 1];
  const fn = graph?.functions.find((f) => f.id === id) ?? null;
  const language = fn ? graph?.files.find((d) => d.path === fn.file)?.language ?? null : null;
  // The panel stays mounted while the trail changes (no remount, no flash): the text belongs to its file, and a function of
  // another file takes that file's text in the same render, read already or null until it comes.
  const wantKey = fn ? sourceKey(target, fn.file, graph?.version ?? null) : null;
  const [source, setSource] = useState<{ key: string | null; text: string | null; error: string | null }>(() => ({ key: wantKey, text: fn ? sourceNow(target, fn.file, graph?.version ?? null) : null, error: null }));
  if (source.key !== wantKey) setSource({ key: wantKey, text: fn ? sourceNow(target, fn.file, graph?.version ?? null) : null, error: null });
  useEffect(() => {
    if (!fn) return;
    let alive = true;
    const key = sourceKey(target, fn.file, graph?.version ?? null);
    sourceOf(target, fn.file, graph?.version ?? null).then(
      (text) => { if (alive) setSource({ key, text, error: null }); },
      (e) => { if (alive) setSource({ key, text: null, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { alive = false; };
  }, [target.apiBase, target.instance, fn?.file, graph?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const fnById = useMemo(() => new Map((graph?.functions ?? []).map((f) => [f.id, f])), [graph]);
  // A generated constructor is named by its class (`FrageDeps`, not `FrageDeps.__init__`): the code constructs the class.
  const names = useMemo(() => new Map([...fnById.values()].map((f) => [f.id, f.synthetic && f.container ? f.container : f.container ? `${f.container}.${f.name}` : f.name] as const)), [fnById]);
  const model = useMemo(() => {
    if (!fn || !graph || !language || source.text === null) return null;
    if (fn.synthetic) {
      // A generated constructor: the calls it makes, one step each (its lines are the class's).
      const steps: FlowStep[] = generatedCalls(graph, fn.id).map((c) => ({ kind: "call", from: c.line, to: c.line, label: names.get(c.to) ?? c.to, await: false, target: c.to, external: null, site: { line: c.line, character: 0 } }));
      return { from: fn.start.line, to: fn.end.line, steps };
    }
    // A constructed class without a constructor of its own reaches its generated one by an ordinary edge (spec 2026-12-16).
    const links = { edges: graph.edges.filter((e) => e.from === fn.id), external: graph.external.filter((x) => x.from === fn.id) };
    return flowModel(source.text, language, fn, links, { path: fn.file });
  }, [fn, graph, language, source.text, names]);
  // The code beside the flow in the editor's colours (Dark/Light Modern).
  const colored = useMemo(() => (fn && language && source.text !== null ? highlightLines(source.text, language, { path: fn.file, from: fn.start.line, to: fn.end.line }) : null), [fn, language, source.text]);
  const palette = useResolvedTheme() === "dark" ? DARK_MODERN : LIGHT_MODERN;
  const generated = (id: string) => fnById.get(id)?.synthetic === true;
  // The reason of each call out of this function (null: written in the code); a construction says "class" instead.
  const reasons = useMemo(() => {
    const m = new Map<string, CallReason>();
    if (graph && fn) for (const e of graph.edges) { const r = e.from === fn.id ? reasonOf(e, fnById) : null; if (r && r !== "constructed" && !m.has(e.to)) m.set(e.to, r); }
    return m;
  }, [graph, fn, fnById]);
  const reasonsIn = useMemo(() => {
    const m = new Map<string, CallReason>();
    if (graph && fn) for (const e of graph.edges) { const r = e.to === fn.id ? reasonOf(e, fnById) : null; if (r && r !== "constructed" && !m.has(e.from)) m.set(e.from, r); }
    return m;
  }, [graph, fn, fnById]);
  // A function, also a generated constructor (what it runs, beside the class's code), goes one level deeper.
  const open = (id: string) => onTrail([...trail, id]);

  const [hoverMark, setHoverMark] = useState<Mark>(null);
  const [pinned, setPinned] = useState<Mark>(null);
  // Marks belong to one function: another one starts unmarked.
  const [markFor, setMarkFor] = useState(id);
  if (markFor !== id) { setMarkFor(id); setHoverMark(null); setPinned(null); }
  const mark = hoverMark ?? pinned;
  const [pane, setPaneRaw] = useState<FlowPane>(() => (typeof window === "undefined" ? "flow" : readPane()));
  const setPane = (v: FlowPane) => { setPaneRaw(v); try { localStorage.setItem(PANE_KEY, v); } catch { /* the choice still applies */ } };
  // A callback ref: the root element changes when the function leaves the index and comes back, the observer follows it.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = root;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [root]);
  const bothFits = width >= BOTH_MIN;
  // "Both" chosen on a wide pane shows the flow alone when the pane is narrow (the choice stays for the next wide pane).
  const shown: FlowPane = pane === "both" && !bothFits ? "flow" : pane;
  const neighbours = useMemo(() => {
    if (!graph || !fn) return { callers: [] as string[], callees: [] as string[] };
    const callers = new Set<string>(), callees = new Set<string>();
    for (const e of [...graph.edges, ...graph.bridges]) {
      if (e.from === e.to) continue;
      if (e.to === fn.id) callers.add(e.from);
      if (e.from === fn.id) callees.add(e.to);
    }
    return { callers: [...callers], callees: [...callees] };
  }, [graph, fn]);
  const markOf = (s: FlowStep) => ({ from: s.from, to: s.to });
  const isMarked = (s: FlowStep) => mark !== null && mark.from === s.from && mark.to === s.to;
  const stepProps = (s: FlowStep) => ({
    onMouseEnter: () => setHoverMark(markOf(s)),
    onMouseLeave: () => setHoverMark(null),
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setPinned(markOf(s)); },
    "data-flow-step": s.kind,
  });
  const ring = (s: FlowStep) => (isMarked(s) ? "ring-2 ring-accent" : "");

  const list = (steps: FlowStep[]): React.ReactNode => (
    <div className="flex flex-col items-center">
      {steps.map((s, i) => (
        <div key={i} className="flex flex-col items-center">
          {i > 0 && <div className="h-3 w-px bg-edge" aria-hidden />}
          {step(s)}
        </div>
      ))}
    </div>
  );
  const arms = (all: FlowArm[]) => (
    <div className="flex items-start gap-3 border-t border-edge pt-2">
      {all.map((a, i) => (
        <div key={i} className="flex min-w-[120px] flex-col items-center gap-1.5">
          <span className="max-w-[220px] truncate rounded-full bg-hover px-2 py-[1px] font-mono text-[10.5px] text-dim" title={a.label}>{a.label}</span>
          {a.steps.length ? list(a.steps) : <span className="text-[11px] text-dim">—</span>}
        </div>
      ))}
    </div>
  );
  const step = (s: FlowStep): React.ReactNode => {
    switch (s.kind) {
      case "lines":
        return <div {...stepProps(s)} className={`cursor-pointer rounded-full bg-hover px-3 py-0.5 text-[11px] text-dim ${ring(s)}`}>{t("{n} lines", { n: s.n })}</div>;
      case "call": {
        const linked = s.target !== null;
        return (
          <div {...stepProps(s)}
            onDoubleClick={linked ? (e) => { e.stopPropagation(); open(s.target!); } : undefined}
            title={linked ? t("Double-click to open {name}", { name: names.get(s.target!) ?? s.label }) : s.external ?? undefined}
            className={`flex max-w-[280px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] ${linked ? `${generated(s.target!) || reasons.has(s.target!) ? "border-dashed" : ""} border-accent/50 bg-panel text-fg` : "border-transparent bg-hover text-dim"} ${ring(s)}`}
            data-flow-call={linked ? (generated(s.target!) ? "class" : "linked") : s.external ? "external" : "unlinked"}>
            {s.await && <span className="shrink-0 font-sans text-[10px] text-dim">{t("await")}</span>}
            {linked && generated(s.target!) && <span className="shrink-0 font-sans text-[10px] text-dim">{t("class")}</span>}
            <span className="min-w-0 truncate">{s.label}</span>
            {linked && reasons.has(s.target!) && <span className="shrink-0 font-sans text-[10px] text-dim" data-flow-reason={reasons.get(s.target!)}>{t(VIA_TEXT[reasons.get(s.target!)!])}</span>}
            {s.external && <span className="shrink-0 font-sans text-[10px] text-dim">{s.external}</span>}
          </div>
        );
      }
      case "await":
        return <div {...stepProps(s)} className={`max-w-[280px] cursor-pointer truncate rounded-lg bg-hover px-2.5 py-1 font-mono text-[12px] text-dim ${ring(s)}`}>{s.label}</div>;
      case "return": case "throw":
        return (
          <div {...stepProps(s)} className={`max-w-[280px] cursor-pointer truncate rounded-full border px-3 py-1 font-mono text-[12px] ${s.kind === "throw" ? "border-danger/40 text-danger" : "border-edge text-fg"} ${ring(s)}`}>{s.label}</div>
        );
      case "branch":
        return (
          <div {...stepProps(s)} className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-edge bg-panel px-3 py-2 ${ring(s)}`}>
            <span className="max-w-[260px] truncate font-mono text-[12px] font-medium" title={s.label}>{s.label}</span>
            {arms(s.arms)}
          </div>
        );
      case "loop":
        return (
          <div {...stepProps(s)} className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-edge px-3 py-2 ${ring(s)}`}>
            <span className="flex max-w-[260px] items-center gap-1 truncate font-mono text-[12px] font-medium" title={s.label}><LoopGlyph />{s.label}</span>
            {s.body.length ? list(s.body) : <span className="text-[11px] text-dim">—</span>}
          </div>
        );
      case "try":
        return (
          <div {...stepProps(s)} className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-edge bg-panel px-3 py-2 ${ring(s)}`}>
            <span className="font-mono text-[12px] font-medium">try</span>
            {list(s.body)}
            {s.arms.length > 0 && arms(s.arms)}
            {s.final && <div className="flex flex-col items-center gap-1.5 border-t border-edge pt-2"><span className="rounded-full bg-hover px-2 py-[1px] font-mono text-[10.5px] text-dim">finally</span>{list(s.final)}</div>}
          </div>
        );
    }
  };

  // Gone only when a loaded graph lacks the id (ids carry no line: an edit above the function keeps it).
  if (!graph) return <div ref={setRoot} className="grid flex-1 place-items-center text-[13px] text-dim">{t("Loading…")}</div>;
  if (!fn) return <div ref={setRoot} className="grid flex-1 place-items-center text-[13px] text-dim" data-codemap-flow-gone>{t("This function is no longer in the index.")}</div>;
  const lines = source.text?.split("\n") ?? [];
  const chips = (ids: string[], label: string, what: string, why: ReadonlyMap<string, CallReason>) => (
    <div className="flex min-w-0 flex-wrap items-center gap-1" data-codemap-neighbours={what}>
      <span className="mr-1 text-[11px] text-dim">{label}</span>
      {ids.length === 0 && <span className="text-[11px] text-dim">—</span>}
      {ids.slice(0, NEIGHBOURS_SHOWN).map((x) => (
        <button key={x} type="button" className="max-w-[200px] truncate rounded-md border border-edge px-1.5 py-[1px] font-mono text-[11px] hover:border-accent/60 hover:text-fg" onClick={(e) => { e.stopPropagation(); open(x); }} title={x} data-codemap-neighbour={x}>
          {generated(x) && <span className="mr-1 font-sans text-[10px] text-dim">{t("class")}</span>}{names.get(x) ?? x}
          {why.has(x) && <span className="ml-1 font-sans text-[10px] text-dim" data-codemap-neighbour-reason={why.get(x)}>{t(VIA_TEXT[why.get(x)!])}</span>}
        </button>
      ))}
      {ids.length > NEIGHBOURS_SHOWN && <span className="text-[11px] text-dim">{t("+{n} more", { n: ids.length - NEIGHBOURS_SHOWN })}</span>}
    </div>
  );
  const diagram = (
    <div key={fn.id} className="min-w-0 flex-1 overflow-auto p-6">
      {source.error ? <div className="text-[12.5px] text-danger" title={source.error}>{t("Could not read the file.")}</div>
        : !language ? <div className="text-[12.5px] text-dim">{t("No flow diagram for this language.")}</div>
        : source.text === null ? <div className="flex flex-col items-center gap-3" role="status" aria-label={t("Loading…")} data-codemap-flow-loading>
            {[96, 150, 120, 84].map((w, i) => <div key={i} className="cb-cm-pulse h-6 rounded-lg bg-edge" style={{ width: w, animationDelay: `${i * 90}ms` }} />)}
          </div>
        : !model ? <div className="text-[12.5px] text-dim">{t("The function was not found in the file; the index may be catching up.")}</div>
        : (
          <div className="cb-cm-swap flex flex-col items-center" data-codemap-swap="flow">
            <div className="rounded-full bg-accent px-3 py-0.5 font-mono text-[11.5px] text-white">{fn.synthetic ? names.get(fn.id) : fn.name}</div>
            <div className="h-3 w-px bg-edge" aria-hidden />
            {model.steps.length ? list(model.steps) : <span className="text-[11px] text-dim">{fn.synthetic ? t("Only assigns the fields") : t("Empty function")}</span>}
            <div className="h-3 w-px bg-edge" aria-hidden />
            <div className="h-2.5 w-2.5 rounded-full border border-edge" aria-hidden />
          </div>
        )}
    </div>
  );
  const code = source.text === null ? (!source.error && (
    <div className={`${shown === "both" ? "w-[min(50%,640px)] shrink-0 border-l border-edge" : "min-w-0 flex-1"} bg-code`} role="status" aria-label={t("Loading…")}><CodeSkeleton /></div>
  )) : (
    <div className={`${shown === "both" ? "w-[min(50%,640px)] shrink-0 border-l border-edge" : "min-w-0 flex-1"} overflow-auto bg-code py-2 font-mono text-[12px] leading-[19px]`} key={fn.id} data-codemap-code>
      <div className="cb-cm-swap" data-codemap-swap="code">
      {lines.slice(fn.start.line, fn.end.line + 1).map((text, i) => {
        const line = fn.start.line + i;
        const on = mark !== null && line >= mark.from && line <= mark.to;
        return (
          <div key={line}
            className={`flex whitespace-pre pr-3 ${on ? "bg-accent/15" : ""}`}
            onMouseEnter={() => { const s = model ? stepAtLine(model.steps, line) : null; setHoverMark(s ? { from: s.from, to: s.to } : null); }}
            onMouseLeave={() => setHoverMark(null)}
            onClick={(e) => { e.stopPropagation(); const s = model ? stepAtLine(model.steps, line) : null; setPinned(s ? { from: s.from, to: s.to } : null); }}
            data-codemap-line={line}>
            <span className="w-12 shrink-0 select-none pr-3 text-right text-dim/70">{line + 1}</span>
            <span>{colored?.[i]?.length ? colored[i].map((g, j) => <span key={j} style={g.role ? { color: palette[g.role] } : undefined}>{g.text}</span>) : text || " "}</span>
          </div>
        );
      })}
      </div>
    </div>
  );
  return (
    <div ref={setRoot} className="flex min-h-0 min-w-0 flex-1 flex-col" onClick={() => setPinned(null)} data-codemap-flow={fn.id} data-codemap-pane={shown}>
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-edge px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-mono text-[13px] font-semibold">{names.get(fn.id)}</span>
            <span className="min-w-0 truncate text-[11.5px] text-dim">{`${fn.file}:${fn.start.line + 1}`}</span>
          </div>
          <div className="ml-auto flex shrink-0 items-center rounded-lg border border-edge p-0.5" role="tablist" data-codemap-pane-switch>
            {(["code", "flow", "both"] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={shown === v} disabled={v === "both" && !bothFits}
                title={v === "both" && !bothFits ? t("Widen the panel to see code and flow side by side") : undefined}
                className={`rounded-md px-2 py-0.5 text-[12px] disabled:opacity-40 ${shown === v ? "bg-hover font-medium text-fg" : "text-dim hover:text-fg"}`}
                onClick={(e) => { e.stopPropagation(); setPane(v); }} data-codemap-pane-option={v}>
                {v === "code" ? t("Code") : v === "flow" ? t("Flow") : t("Both")}
              </button>
            ))}
          </div>
          <button type="button" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-dim transition-colors hover:bg-hover hover:text-fg"
            onClick={(e) => { e.stopPropagation(); onOpenInCode(fn.file, fn.selection.line, fn.selection.character); }}
            title={t("Open in code")} aria-label={t("Open in code")} data-codemap-open-code>
            <OpenInCodeGlyph />
          </button>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          {fn.synthetic && (
            <div className="text-[11.5px] text-dim" data-codemap-generated>
              {generatedWords(t, fn)}
            </div>
          )}
          {fn.detail && <div className="min-w-0 truncate font-mono text-[11.5px] text-dim">{fn.detail}</div>}
          {chips(neighbours.callers, t("Callers"), "callers", reasonsIn)}
          {chips(neighbours.callees, t("Callees"), "callees", reasons)}
        </div>
      </div>
      {/* Panes, their grey ground and the head stand still; only what is drawn on them fades over (keyed by the function, which
          also starts each scroll area at the top). Fading the ground flashed it dark. */}
      <div className="flex min-h-0 flex-1">
        {shown !== "code" && diagram}
        {shown !== "flow" && code}
      </div>
    </div>
  );
}

/** "generated · dataclass · 3 fields": what the index made for a class without a constructor (spec 2026-12-16), as the card and
 *  the block say it. */
export function generatedWords(t: T, f: { synthetic: boolean; detail: string | null; via: string | null }): string {
  const n = fieldCount(f);
  return [t("generated"), f.via, n === null ? null : (n === 1 ? t("1 field") : t("{n} fields", { n }))].filter(Boolean).join(" · ");
}

// Code brackets with an arrow out: open this function in the editor.
const OpenInCodeGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m8 8-4 4 4 4" /><path d="m14 4-4 16" /><path d="M17 4h4v4" /><path d="m21 4-5 5" /></svg>
);

const LoopGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
);
