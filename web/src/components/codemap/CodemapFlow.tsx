"use client";

// The flow diagram of one function (spec "Codekarte", E5 / slice 3): the model from lib/codemap-flow.ts drawn top-down: sequence,
// branches side by side, loops and try as framed blocks, calls as blocks (a call that the index links to a function of the project is
// accented and opens that function's flow on double-click, one level deeper; external and unlinked calls are grey), runs of plain
// statements as one grey step "n lines". On the right the function's code (collapsible): hovering or clicking a step marks its lines,
// hovering a line marks its step. The text comes from the editor's file route (lib/api/codemap.ts `codemapSource`).
import { useEffect, useMemo, useState } from "react";
import { ghostSm } from "@/components/CbKit";
import { codemapSource, type CodemapGraph, type CodemapTarget } from "@/lib/api";
import { flowModel, stepAtLine, type FlowArm, type FlowStep } from "@/lib/codemap-flow";

type T = (key: string, params?: Record<string, string | number>) => string;
type Mark = { from: number; to: number } | null;

// File text per target, path and graph version: going one level deeper and back does not read again.
const SOURCES = new Map<string, Promise<string>>();
const sourceOf = (target: CodemapTarget, path: string, version: number | null): Promise<string> => {
  const k = JSON.stringify([target.apiBase, target.instance, path, version]);
  let p = SOURCES.get(k);
  if (!p) {
    if (SOURCES.size > 40) SOURCES.clear();
    p = codemapSource(target, path);
    p.catch(() => SOURCES.delete(k));
    SOURCES.set(k, p);
  }
  return p;
};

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
  const [source, setSource] = useState<{ text: string | null; error: string | null }>({ text: null, error: null });
  useEffect(() => {
    if (!fn) return;
    let alive = true;
    sourceOf(target, fn.file, graph?.version ?? null).then(
      (text) => { if (alive) setSource({ text, error: null }); },
      (e) => { if (alive) setSource({ text: null, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { alive = false; };
  }, [target.apiBase, target.instance, fn?.file, graph?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const model = useMemo(() => {
    if (!fn || !graph || !language || source.text === null) return null;
    const links = { edges: graph.edges.filter((e) => e.from === fn.id), external: graph.external.filter((x) => x.from === fn.id) };
    return flowModel(source.text, language, fn, links, { path: fn.file });
  }, [fn, graph, language, source.text]);
  const names = useMemo(() => new Map((graph?.functions ?? []).map((f) => [f.id, f.container ? `${f.container}.${f.name}` : f.name])), [graph]);

  const [hoverMark, setHoverMark] = useState<Mark>(null);
  const [pinned, setPinned] = useState<Mark>(null);
  const mark = hoverMark ?? pinned;
  const [codeOpen, setCodeOpen] = useState(true);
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
            onDoubleClick={linked ? (e) => { e.stopPropagation(); onTrail([...trail, s.target!]); } : undefined}
            title={linked ? t("Double-click to open {name}", { name: names.get(s.target!) ?? s.label }) : s.external ?? undefined}
            className={`flex max-w-[280px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] ${linked ? "border-accent/50 bg-panel text-fg" : "border-transparent bg-hover text-dim"} ${ring(s)}`}
            data-flow-call={linked ? "linked" : s.external ? "external" : "unlinked"}>
            {s.await && <span className="shrink-0 font-sans text-[10px] text-dim">{t("await")}</span>}
            <span className="min-w-0 truncate">{s.label}</span>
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
  if (!graph) return <div className="grid flex-1 place-items-center text-[13px] text-dim">{t("Loading…")}</div>;
  if (!fn) return <div className="grid flex-1 place-items-center text-[13px] text-dim" data-codemap-flow-gone>{t("This function is no longer in the index.")}</div>;
  const lines = source.text?.split("\n") ?? [];
  return (
    <div className="flex min-h-0 flex-1" onClick={() => setPinned(null)} data-codemap-flow={fn.id}>
      <div className="min-w-0 flex-1 overflow-auto p-6">
        <div className="mb-4 flex items-center gap-2">
          <span className="font-mono text-[13px] font-semibold">{names.get(fn.id)}</span>
          {fn.detail && <span className="min-w-0 truncate font-mono text-[11.5px] text-dim">{fn.detail}</span>}
          <button type="button" className={`${ghostSm} ml-auto`} onClick={() => onOpenInCode(fn.file, fn.selection.line, fn.selection.character)}>{t("Open in code")}</button>
          <button type="button" className={ghostSm} onClick={() => setCodeOpen((v) => !v)} data-codemap-code-toggle>{codeOpen ? t("Hide code") : t("Show code")}</button>
        </div>
        {source.error ? <div className="text-[12.5px] text-danger" title={source.error}>{t("Could not read the file.")}</div>
          : !language ? <div className="text-[12.5px] text-dim">{t("No flow diagram for this language.")}</div>
          : source.text === null ? <div className="text-[12.5px] text-dim">{t("Loading…")}</div>
          : !model ? <div className="text-[12.5px] text-dim">{t("The function was not found in the file; the index may be catching up.")}</div>
          : (
            <div className="flex flex-col items-center">
              <div className="rounded-full bg-accent px-3 py-0.5 font-mono text-[11.5px] text-white">{fn.name}</div>
              <div className="h-3 w-px bg-edge" aria-hidden />
              {model.steps.length ? list(model.steps) : <span className="text-[11px] text-dim">{t("Empty function")}</span>}
              <div className="h-3 w-px bg-edge" aria-hidden />
              <div className="h-2.5 w-2.5 rounded-full border border-edge" aria-hidden />
            </div>
          )}
      </div>
      {codeOpen && source.text !== null && (
        <div className="w-[min(46%,560px)] shrink-0 overflow-auto border-l border-edge bg-code py-2 font-mono text-[12px] leading-[19px]" data-codemap-code>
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
                <span>{text || " "}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const LoopGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
);
