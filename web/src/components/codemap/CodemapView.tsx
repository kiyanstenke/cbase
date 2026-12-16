"use client";

// The code map view of a coding chat (spec "Codekarte"; the tab `codemap` from the bar's + menu, lib/chat-tabs.ts `CODEMAP`): the head
// with breadcrumbs, search (⌘F), the toggles Tests · External code · Changed only, "Go to open file" and "Reset layout"; below it the
// map (CodemapCanvas) or, after a double-click on a function, its flow diagram (CodemapFlow); at the foot the status line (indexing
// progress, "Index paused, agent working", why it is unavailable). Bound to the chat's instance like the Files view.
//
// Thin on purpose: what a level shows, the filters, search, focus and "unused?" are lib/codemap.ts; the layout is lib/codemap-layout.ts;
// the flow model lib/codemap-flow.ts; the data (polling, graph per version, layout writes) components/codemap/codemapData.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FilterChip, Search, Toggle, field, ghostSm, menuRow, popSurface } from "@/components/CbKit";
import { CODEMAP_REF_RE, type CodemapBase } from "@/lib/api";
import { projectIdOf, type TabTarget } from "@/lib/chat-tabs";
import type { MapFocusRequest } from "@/components/chat/chatTabs";
import { statusLines, withLeaving, type Crumb, type Sentence } from "@/lib/codemap-sync";
import {
  DEFAULT_ENTRY_GROUPS, DEFAULT_FILTERS, ENTRY_GROUPS, EXTERNAL_BAND, agentMarks, baseOf, degrees, entriesView, reasonsInto, entryMarks, existingLevel, filterGraph, fnLabel, focusAt, focusOn,
  impactLit, impactOf, levelKind, levelTrail, levelView, openFileFocus, searchMap, unusedList, unusedSet,
  type AgentWrite, type CodemapFilters, type EntryGroup, type ImpactEntry, type MapFocus, type MapNode,
} from "@/lib/codemap";
import { useCodemapData } from "@/components/codemap/codemapData";
import { CodemapCanvas, SelectionActions, type CanvasMemo, type SelectionBar } from "@/components/codemap/CodemapCanvas";
import { CodemapFlow } from "@/components/codemap/CodemapFlow";
import { QuestionField, QuestionsColumn } from "@/components/codemap/CodemapQuestions";
import { useQuestions } from "@/components/codemap/questionsData";
import { NoteWindow, OrphanNotes } from "@/components/codemap/CodemapNotes";
import { useNotes } from "@/components/codemap/notesData";
import { firstLine, notePlace, noteTarget, orphanNotes, NOTE_W } from "@/lib/codemap-notes";
import type { Point } from "@/lib/codemap-layout";
import { addChip, autoChip, chipKey, chipOf, flowChip, questionContext, refParts } from "@/lib/codemap-questions";
import type { MarkdownReferences } from "@/components/Markdown";
import type { QuestionChip } from "@/lib/api";

type T = (key: string, params?: Record<string, string | number>) => string;
const FILTER_KEY = "cbase-codemap-filters";
const MODE_KEY = "cbase-codemap-mode";
const SHEET_KEY = "cbase-codemap-sheet-width";
const ASK_SHEET_KEY = "cbase-codemap-questions-width";
const ASK_DEFAULT = 440;
const MARK_KEY = "cbase-codemap-marks";
const SETTINGS_KEY = "cbase-codemap-settings";
const CRUMB_MORPH_MS = 220; // a path place gliding from its old width to the new
const CRUMB_OUT_MS = CRUMB_MORPH_MS + 20; // a place shrinking away is dropped once shut
type MapSettings = { onlySelected: boolean; markedEdges: boolean; movable: boolean; fullNames: boolean; minimap: boolean; agentMarks: boolean };
const DEFAULT_SETTINGS: MapSettings = { onlySelected: false, markedEdges: false, movable: true, fullNames: false, minimap: true, agentMarks: true };
function readSettings(): MapSettings {
  try { const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}"); return { onlySelected: v?.onlySelected === true, markedEdges: v?.markedEdges === true, movable: v?.movable !== false, fullNames: v?.fullNames === true, minimap: v?.minimap !== false, agentMarks: v?.agentMarks !== false }; } catch { return { ...DEFAULT_SETTINGS }; }
}
// While the map has nothing to show and something is coming (first load, a fresh index, the graph on its way — not when the
// index is paused or the map unavailable, which say so in plain text): a small layered graph drawing its arrows in turn — the map
// building itself — over the status sentence and, while indexing, the files done. Animated in globals.css (`cb-cm-*`, still
// with reduced motion).
const LOAD_NODES = [{ x: 2, y: 34 }, { x: 70, y: 8 }, { x: 70, y: 60 }, { x: 138, y: 34 }];
const LOAD_EDGES = [[0, 1], [0, 2], [1, 3], [2, 3]] as const;
const NODE_W = 44, NODE_H = 22;
function CodemapLoading({ text, done, total }: { text: string; done: number | null; total: number | null }) {
  return (
    <div className="grid flex-1 place-items-center" data-codemap-loading>
      <div className="flex flex-col items-center gap-4">
        <svg width={186} height={92} viewBox="0 0 186 92" aria-hidden>
          {LOAD_EDGES.map(([a, b], i) => {
            const p = LOAD_NODES[a], q = LOAD_NODES[b];
            const x1 = p.x + NODE_W, y1 = p.y + NODE_H / 2, x2 = q.x, y2 = q.y + NODE_H / 2, m = (x1 + x2) / 2;
            return <path key={i} className="cb-cm-edge" d={`M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`} pathLength={1} fill="none" strokeWidth={1.5} strokeLinecap="round"
              style={{ stroke: "var(--color-accent)", animationDelay: `${(i < 2 ? 0 : 0.45) + (i % 2) * 0.12}s` }} />;
          })}
          {LOAD_NODES.map((n, i) => (
            <g key={i} className="cb-cm-node" style={{ animationDelay: `${i === 0 ? 0 : i === 3 ? 0.9 : 0.45}s` }}>
              <rect x={n.x} y={n.y} width={NODE_W} height={NODE_H} rx={6} strokeWidth={1.25} style={{ fill: "var(--color-panel)", stroke: "var(--color-edge)" }} />
              <rect x={n.x + 8} y={n.y + 9} width={i === 0 ? 20 : 26} height={4} rx={2} style={{ fill: "var(--color-dim)", opacity: 0.55 }} />
            </g>
          ))}
        </svg>
        <div className="flex flex-col items-center gap-2">
          <div className="text-[12.5px] text-dim" role="status">{text}</div>
          {(done !== null || total !== null) && <IndexBar done={done} total={total} className="w-44" />}
        </div>
      </div>
    </div>
  );
}
/** The indexing progress: filled to done/total, or a sliding band while the count is unknown. */
/** One place of the flow path, gliding its width in pixels (never max-width: that held a place at full width and snapped it
 *  shut at the end): when its content changes (`id`) from the old width to the new while the text fades over, when it comes
 *  (`grow`) from 0, when it goes (`leaving`) to 0. Measured before paint; the resting width is kept by a ResizeObserver, so a
 *  place that has just grown in starts its next glide from where it really stands. */
function MorphCrumb({ id, grow, leaving, className, children, ...rest }: { id: string; grow: boolean; leaving: boolean; className: string; children: React.ReactNode } & Record<`data-${string}`, string>) {
  const el = useRef<HTMLSpanElement>(null);
  const resting = useRef<number | null>(grow ? 0 : null);
  useEffect(() => {
    const e = el.current;
    if (!e) return;
    const ro = new ResizeObserver(() => { if (!e.style.width) resting.current = e.getBoundingClientRect().width; });
    ro.observe(e);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const e = el.current;
    if (!e) return;
    const from = e.style.width ? e.getBoundingClientRect().width : resting.current; // mid-glide: from where it stands now
    e.style.transition = "";
    e.style.width = "";
    const to = leaving ? 0 : e.getBoundingClientRect().width;
    if (!leaving) resting.current = to;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { if (leaving) e.style.display = "none"; return; }
    if (from === null || Math.abs(from - to) < 0.5) return;
    e.style.width = `${from}px`;
    e.style.opacity = from === 0 ? "0" : "1";
    void e.offsetWidth; // the old width is laid out before the glide starts
    e.style.transition = `width ${CRUMB_MORPH_MS}ms ease, opacity ${CRUMB_MORPH_MS}ms ease`;
    e.style.width = `${to}px`;
    e.style.opacity = to === 0 ? "0" : "1";
    if (leaving) return; // stays shut until the path drops it
    const timer = setTimeout(() => { e.style.transition = ""; e.style.width = ""; e.style.opacity = ""; }, CRUMB_MORPH_MS + 40);
    return () => clearTimeout(timer);
  }, [id, leaving]);
  return <span ref={el} className={className} {...rest}>{children}</span>;
}

function IndexBar({ done, total, className = "" }: { done: number | null; total: number | null; className?: string }) {
  const share = done !== null && total ? Math.min(1, Math.max(0, done / total)) : null;
  return (
    <div className={`relative h-1 shrink-0 overflow-hidden rounded-full bg-edge/70 ${className}`} data-codemap-index-bar={share === null ? "unknown" : Math.round(share * 100)}>
      {share === null
        ? <div className="cb-cm-slide absolute inset-y-0 left-0 w-2/5 rounded-full bg-accent/70" />
        : <div className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-500" style={{ width: `${share * 100}%` }} />}
    </div>
  );
}

// Small line icons of the header buttons (14 px, the stroke of the gear).
const glyph = (body: React.ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">{body}</svg>
);
const FileIcon = () => glyph(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>);
const ResetIcon = () => glyph(<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></>);
const RescanIcon = ({ spin }: { spin: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${spin ? "animate-spin" : ""}`}>
    <path d="M21 12a9 9 0 0 1-15.5 6.2" /><path d="M3 12a9 9 0 0 1 15.5-6.2" /><path d="M18.5 2v4h-4" /><path d="M5.5 22v-4h4" />
  </svg>
);
const GearIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6 1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.35.4.64.73.83.3.17.63.26.97.26H21a2 2 0 1 1 0 4h-.09c-.7 0-1.32.42-1.6 1.06Z" />
  </svg>
);
function readMarks(key: string): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []); } catch { return new Set(); }
}
const NO_WRITES: readonly AgentWrite[] = [];
// The chip of an entry point in the impact list (the canvas's own chips, plus routes and roots).
const IMPACT_CHIP: Record<ImpactEntry["kind"], string> = { http: "HTTP", route: "Route", page: "Page", main: "Program", hook: "Hook", tool: "Tool", scheduled: "Scheduled jobs", roots: "Root" };
/** The lists left over the map: what depends on the selection, the unused candidates, what the agent of this chat changed. */
type Panel = "impact" | "unused" | "agent" | "orphans";
const SHEET_MIN = 380;
const SHEET_DEFAULT = 860;
/** The two views of the map (spec Fassung 3, N1): by files, or by entry points. */
type Mode = "files" | "entries";
const GROUP_LABEL: Record<EntryGroup, string> = { http: "HTTP", page: "Pages", main: "Programs", hook: "Framework hooks", tool: "Agent tools", scheduled: "Scheduled jobs", roots: "Other roots" };
const readMode = (): Mode => { try { return localStorage.getItem(MODE_KEY) === "entries" ? "entries" : "files"; } catch { return "files"; } };

const readFilters = (): CodemapFilters => {
  try {
    const o = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}");
    return { tests: o.tests === true, external: o.external === true, changedOnly: o.changedOnly === true };
  } catch { return DEFAULT_FILTERS; }
};

/** A sentence of lib/codemap-sync.ts translated (keys from its tables; a nested sentence fills `{reason}`). */
const say = (t: T, s: Sentence): string => t(s.key, { ...(s.values ?? {}), ...(s.sub ? { reason: say(t, s.sub) } : {}) });

export function CodemapView({ t, target, targetName, visible, focus, openFile, onOpenInCode, agentWrites = NO_WRITES, onShowInChat, onDraft }: {
  t: T;
  target: TabTarget;
  targetName: string;
  visible: boolean;
  focus: MapFocusRequest | null;
  openFile: string | null;
  onOpenInCode: (path: string, line: number, character: number) => void;
  /** The files the agent of this chat wrote and where in the chat (the stage derives them from the history, chat/ChatStage.tsx). */
  agentWrites?: readonly AgentWrite[];
  /** Back to the chat at that place (the history's bubble index). */
  onShowInChat?: (at: number) => void;
  /** FK2: put a draft into this chat's composer (never sends). */
  onDraft?: (text: string) => void;
}) {
  const project = projectIdOf(target) !== null;
  const [filters, setFilters] = useState<CodemapFilters>(() => (typeof window === "undefined" ? DEFAULT_FILTERS : readFilters()));
  const toggle = (k: keyof CodemapFilters) => setFilters((f) => {
    const n = { ...f, [k]: !f[k] };
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(n)); } catch { /* storage full: the toggle still applies */ }
    return n;
  });
  // Shown = the view is in front AND its page is on screen (the chat stays mounted behind other Coding tabs and hidden browser tabs).
  const root = useRef<HTMLDivElement>(null);
  const shown = useCallback(() => !document.hidden && Boolean(root.current && root.current.getClientRects().length > 0), []);
  const data = useCodemapData(project ? target : null, visible, filters.tests, shown);
  // Coming to the front, the view takes the keyboard (⌘F, Escape) without scrolling anything.
  useEffect(() => { if (visible) root.current?.focus({ preventScroll: true }); }, [visible]);
  const { graph, layout } = data;
  const indexing = data.status?.state === "indexing";

  const fg = useMemo(() => (graph ? filterGraph(graph, filters) : null), [graph, filters]);
  // Unused and impact look at the whole project (only "Tests" applies): "Changed only" must not hide a caller.
  const whole = useMemo(() => (graph ? filterGraph(graph, { ...DEFAULT_FILTERS, tests: filters.tests }) : null), [graph, filters.tests]);
  const unused = useMemo(() => (whole ? unusedSet(whole) : new Set<string>()), [whole]);
  const degree = useMemo(() => (fg ? degrees(fg) : new Map()), [fg]);
  const reasons = useMemo(() => (fg ? reasonsInto(fg) : undefined), [fg]);
  const entryOf = useMemo(() => (fg ? entryMarks(fg) : undefined), [fg]);

  // Where the map stands: the stored last level on first open, else the root (E16).
  const [level, setLevelRaw] = useState<string | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [center, setCenter] = useState<{ seq: number; key: string | null }>({ seq: 0, key: null });
  const [flow, setFlow] = useState<string[] | null>(null);
  const canvasMemo = useRef<CanvasMemo>({});
  // Map settings (the gear beside "Reset layout"): kept in this browser, the same for every project and both views.
  const [settings, setSettingsRaw] = useState<MapSettings>(() => (typeof window === "undefined" ? { ...DEFAULT_SETTINGS } : readSettings()));
  const setting = (k: keyof MapSettings) => setSettingsRaw((s) => {
    const next = { ...s, [k]: !s[k] };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* the setting still applies */ }
    return next;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The base of the change marks (per project, on the server): the choice shows at once, the marks follow with the next graph.
  const [baseWish, setBaseWish] = useState<CodemapBase | null>(null);
  const [refDraft, setRefDraft] = useState("");
  const baseNow: CodemapBase = baseWish ?? data.graph?.changed.spec ?? { kind: "auto" };
  useEffect(() => {
    const now = data.graph?.changed.spec;
    if (baseWish && now && now.kind === baseWish.kind && (now.kind !== "ref" || (baseWish.kind === "ref" && now.ref === baseWish.ref))) setBaseWish(null);
  }, [data.graph, baseWish]);
  useEffect(() => { const s = data.graph?.changed.spec; if (s?.kind === "ref") setRefDraft((d) => d || s.ref); }, [data.graph]);
  // A refused choice goes back to what the server has (unless another choice came meanwhile).
  const chooseBase = (b: CodemapBase) => { setBaseWish(b); void data.setBase(b).then((ok) => { if (!ok) setBaseWish((w) => (w === b ? null : w)); }); };
  // A full choice the next graph has not carried yet: the marks are on their way.
  const basePending = !!baseWish && (baseWish.kind !== "ref" || !!baseWish.ref);
  // "A branch or commit" picked but nothing applied: closing the settings drops that half choice.
  useEffect(() => { if (!settingsOpen) setBaseWish((w) => (w?.kind === "ref" && !w.ref ? null : w)); }, [settingsOpen]);
  const refOk = CODEMAP_REF_RE.test(refDraft.trim()) && !refDraft.includes("..");
  const settingsRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!settingsOpen) return;
    const beside = (e: MouseEvent) => { if (!settingsRoot.current?.contains(e.target as Node)) setSettingsOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setSettingsOpen(false); } };
    document.addEventListener("mousedown", beside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", beside); document.removeEventListener("keydown", esc); };
  }, [settingsOpen]);
  // Marked boxes (right-click toggles a red outline): per project and copy, kept in this browser, the same keys in both views.
  const markKey = `${MARK_KEY}:${projectIdOf(target) ?? ""}:${target.instance ?? ""}`;
  const [marked, setMarked] = useState<Set<string>>(() => readMarks(markKey));
  useEffect(() => { setMarked(readMarks(markKey)); }, [markKey]);
  const toggleMark = useCallback((k: string) => setMarked((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    try { localStorage.setItem(markKey, JSON.stringify([...next])); } catch { /* the mark still applies */ }
    return next;
  }), [markKey]);
  const [mode, setModeRaw] = useState<Mode>(() => (typeof window === "undefined" ? "files" : readMode()));
  const setMode = useCallback((m: Mode) => { setModeRaw(m); setFlow(null); try { localStorage.setItem(MODE_KEY, m); } catch { /* the switch still applies */ } }, []);
  const [groups, setGroups] = useState<Record<EntryGroup, boolean>>({ ...DEFAULT_ENTRY_GROUPS });
  // The flow panel: a modal sheet from the right over the map (spec Fassung 4); `wide` = the whole width (a double-click).
  const [flowWide, setFlowWide] = useState(false);
  const openFlow = useCallback((id: string, wide: boolean) => { setFlow([id]); setFlowWide(wide); }, []);
  const closeFlow = useCallback(() => setFlow(null), []);
  // A click on the map: select; on empty map (null) the flow sheet closes too.
  const [soloKey, setSoloKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [impactKey, setImpactKey] = useState<string | null>(null);
  // A click on empty map (or Escape) also puts out "What depends on this?"; another box keeps it (the list says what it is for).
  const selectOnMap = useCallback((k: string | null, o?: { solo?: boolean }) => {
    setSelection(k); setSoloKey(o?.solo ? k : null);
    if (k === null) { setFlow(null); setPanel((p) => (p === "impact" ? null : p)); }
  }, []);
  const openImpact = useCallback((key: string) => { setImpactKey(key); setPanel("impact"); }, []);
  const [sheetW, setSheetW] = useState<number | null>(() => { try { const v = Number(localStorage.getItem(SHEET_KEY)); return Number.isFinite(v) && v >= SHEET_MIN ? v : null; } catch { return null; } });
  const [askW, setAskW] = useState<number | null>(() => { try { const v = Number(localStorage.getItem(ASK_SHEET_KEY)); return Number.isFinite(v) && v >= SHEET_MIN ? v : null; } catch { return null; } });
  // Questions (spec "Fragen zur Codekarte"): the column shares the flow sheet's place as the tab "Questions" (FK6), never a second panel.
  const [asking, setAsking] = useState(false);
  const [sideTab, setSideTab] = useState<"flow" | "questions">("flow");
  const askTab = asking && (sideTab === "questions" || !flow);
  // With the questions in front a single click only swaps the flow behind its tab (the click picks context); a double-click shows it.
  useEffect(() => { if (flow && flowWide) setSideTab("flow"); }, [flow, flowWide]);
  const sheetRef = useRef<HTMLDivElement>(null);
  const resize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sheet = sheetRef.current, box = root.current;
    if (!sheet || !box) return;
    const x0 = e.clientX, w0 = sheet.getBoundingClientRect().width, max = box.getBoundingClientRect().width - 24;
    let w = w0;
    const ask = askTab;
    const mv = (ev: PointerEvent) => { w = Math.round(Math.min(max, Math.max(SHEET_MIN, w0 + (x0 - ev.clientX)))); (ask ? setAskW : setSheetW)(w); };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      try { localStorage.setItem(ask ? ASK_SHEET_KEY : SHEET_KEY, String(w)); } catch { /* the width still applies */ }
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  useEffect(() => {
    if (!flow || askTab) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); closeFlow(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [flow, closeFlow, askTab]);
  const patch = data.patch;
  // Opens at the stored last level once the layout answered (or failed: then the root), the first time at the root.
  const layoutAnswered = layout.loaded || layout.error !== null;
  useEffect(() => {
    if (level !== null || !layoutAnswered || !graph) return;
    setLevelRaw(layout.last && levelKind(graph, layout.last) ? layout.last : "");
  }, [layoutAnswered, layout.last, graph, level]);
  const go = useCallback((f: MapFocus) => {
    setModeRaw("files");
    setLevelRaw(f.level);
    setSelection(f.select);
    setFlow(null);
    setCenter((c) => ({ seq: c.seq + 1, key: f.select }));
    patch({ last: f.level });
  }, [patch]);
  const setLevel = (l: string) => go({ level: l, select: null });

  // "Show on code map" from the editor: applies as soon as the graph is there.
  const focusDone = useRef(0);
  useEffect(() => {
    if (!focus || !graph || focusDone.current === focus.seq) return;
    focusDone.current = focus.seq;
    const f = focusAt(graph, focus.path, focus.line);
    if (f) go(f);
  }, [focus, graph, go]);

  // The level vanished (files deleted, or "Changed only" hides it): back to the nearest ancestor that still exists.
  useEffect(() => {
    if (!fg || level === null) return;
    const ok = existingLevel(fg, level);
    if (ok !== level) { setLevelRaw(ok); setSelection(null); }
  }, [fg, level]);
  const view = useMemo(() => (fg && level !== null ? levelView(fg, level) : null), [fg, level]);
  // The entry-points view: chains over the graph filtered by tests and external code (changed-only works on whole chains there).
  const entries = useMemo(() => (graph && mode === "entries" ? entriesView(filterGraph(graph, { ...filters, changedOnly: false }), groups, filters) : null), [graph, filters, groups, mode]);
  const entryPositions = useMemo(() => {
    const o: Record<string, { x: number; y: number }> = {};
    for (const [k, p] of Object.entries(layout.positions)) if (k.startsWith("e:")) o[k.slice(2)] = p;
    return o;
  }, [layout.positions]);
  const fns = useMemo(() => new Map((graph?.functions ?? []).map((f) => [f.id, f])), [graph]);
  // "What depends on this?": the impact over the whole project, lit on whatever the map shows now.
  const impact = useMemo(() => (whole && impactKey && panel === "impact" ? impactOf(whole, impactKey) : null), [whole, impactKey, panel]);
  const shownView = mode === "entries" ? entries?.view ?? null : view;
  const impactHi = useMemo(() => (impact && shownView ? impactLit(shownView, impact) : null), [impact, shownView]);
  // What the agent of this chat changed (map setting "Show agent changes").
  const agent = useMemo(() => (graph && settings.agentMarks && agentWrites.length ? agentMarks(graph, agentWrites) : null), [graph, settings.agentMarks, agentWrites]);
  const agentCount = agent ? agent.fns.size + agent.list.filter((x) => !x.fns.length).length : 0;
  const unusedFiles = useMemo(() => (whole && panel === "unused" ? unusedList(whole, unused) : []), [whole, unused, panel]);

  // ── Notes (spec "Notizen an Funktionen der Codekarte", NO1/NO2) ──
  const nt = useNotes(projectIdOf(target));
  const setNoteError = nt.setError;
  const notePreview = useMemo(() => new Map([...nt.byFn].map(([fn, l]) => [fn, firstLine(l[0].text)] as const)), [nt.byFn]);
  // NO1: the notes whose function the graph (all of it, no filter) no longer has.
  const orphans = useMemo(() => orphanNotes(nt.notes, graph ? graph.functions : null), [nt.notes, graph]);
  const stage = useRef<HTMLDivElement>(null);
  // The window stands where it was opened (lib/codemap-notes.ts `notePlace`, the pane measured at that moment).
  const [noteOpen, setNoteOpen] = useState<{ fn: string; place: ReturnType<typeof notePlace>; write: boolean } | null>(null);
  const openNotes = useCallback((fn: string, at: Point, write: boolean) => {
    const el = stage.current;
    setNoteError(null);
    setNoteOpen({ fn, place: notePlace(at.x, at.y, el?.clientWidth ?? 800, el?.clientHeight ?? 600), write });
  }, [setNoteError]);
  // From the selection's head over the question field: the window stands centred over the field.
  const notesFromBar = useCallback((fn: string) => {
    const el = stage.current;
    if (!el) return;
    const r = el.getBoundingClientRect(), f = el.querySelector("[data-codemap-ask-field]")?.getBoundingClientRect();
    openNotes(fn, { x: r.width / 2 - NOTE_W / 2 - 12, y: (f ? f.top - r.top : r.height - 90) - 8 }, !nt.byFn.get(fn)?.length);
  }, [openNotes, nt.byFn]);
  useEffect(() => { setNoteOpen(null); }, [target.apiBase, target.instance]);

  // ── Questions (spec "Fragen zur Codekarte") ──
  const q = useQuestions(projectIdOf(target), target.instance, visible);
  const [askDraft, setAskDraft] = useState("");
  const [extraChips, setExtraChips] = useState<QuestionChip[]>([]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const fieldInput = useRef<HTMLInputElement>(null);
  const columnInput = useRef<HTMLTextAreaElement>(null);
  // FK7: the selection (else the opened level) comes by itself; × dismisses it until it changes.
  const auto = useMemo(() => (graph ? autoChip(graph, selection, mode === "files" ? level : null) : null), [graph, selection, level, mode]);
  useEffect(() => { setDismissed(null); }, [auto ? chipKey(auto) : ""]); // eslint-disable-line react-hooks/exhaustive-deps
  const askChips = useMemo(() => questionContext(auto, dismissed, extraChips), [auto, dismissed, extraChips]);
  const addAsk = useCallback((key: string) => { const c = graph ? chipOf(graph, key) : null; if (c) setExtraChips((l) => addChip(l, c)); }, [graph]);
  const removeChip = (key: string) => {
    if (auto && chipKey(auto) === key) setDismissed(key);
    setExtraChips((l) => l.filter((c) => chipKey(c) !== key));
  };
  const openAsk = useCallback((thread: string | null) => {
    setAsking(true);
    setSideTab("questions");
    if (thread) q.open(thread);
    requestAnimationFrame(() => columnInput.current?.focus({ preventScroll: true }));
  }, [q]);
  // FK13: the grey mark on a box opens the questions filtered to its function.
  const openAsked = useCallback((fnId: string) => { q.setListQuery({ archived: false, q: "", fn: fnId }); q.open(null); openAsk(null); }, [q, openAsk]);
  // A question from the bottom field answers in the chat over it (`docked`): the first one starts a thread, the next ones follow up
  // in it. ⌘L or the chat's button move the thread into the side column.
  const [docked, setDocked] = useState(false);
  const askFromField = async () => {
    const text = askDraft.trim();
    if (!text) return;
    const followUp = docked && Boolean(q.openId);
    if (!followUp) q.open(null);
    setDocked(true);
    if (await q.ask(text, askChips, !followUp)) setAskDraft("");
  };
  const expandDock = useCallback(() => { setDocked(false); openAsk(q.openId); }, [openAsk, q.openId]);
  // FK12: references in an answer — hover lights the box, a click focuses it, ⌘-click opens the place in the code tab.
  const [refHot, setRefHot] = useState<string | null>(null);
  const refs = useMemo<MarkdownReferences | null>(() => (graph ? {
    image: () => null,
    link: () => null,
    path: (text: string) => refParts(graph, text).map((p) => {
      const r = p.ref;
      if (!r) return { text: p.text };
      const key = r.kind === "function" ? r.id : r.file;
      return {
        text: p.text,
        title: r.kind === "function" ? `${r.file}:${r.line + 1}` : r.file,
        hover: (on: boolean) => setRefHot(on ? key : null),
        open: (e?: React.MouseEvent) => {
          if (e && (e.metaKey || e.ctrlKey)) { onOpenInCode(r.file, r.line, 0); return; }
          const at = r.kind === "function" ? focusOn(graph, r.id) : openFileFocus(graph, r.file);
          if (at) go(at);
        },
      };
    }),
  } : null), [graph, onOpenInCode, go]);
  const glow = useMemo(() => (refHot ? new Set([...data.glow, refHot]) : data.glow), [data.glow, refHot]);
  // FK6: collapsed, the field at the bottom centre — only while no sheet stands on the right (then the tab "Questions" is the way in).
  // The question field stays at the bottom while the side shows the flow (a click on a function opens it), only the chat tab
  // and the wide flow take its place. Beside an open panel or sheet it keeps to the free strip of the map.
  const sideOpen = Boolean(flow || asking);
  const fieldShown = !askTab && !(sideOpen && flowWide) && !!graph;
  const fieldArea = {
    left: panel ? "344px" : "12px",
    right: askTab ? `${(askW ?? ASK_DEFAULT) + 24}px` : sideOpen ? (sheetW !== null ? `${sheetW + 24}px` : `calc(min(${SHEET_DEFAULT}px, 66%) + 24px)`) : "200px",
  };
  // The selection's place and actions (CodemapCanvas `onBar`): inside the question field while it stands at the bottom.
  const [bar, setBar] = useState<SelectionBar | null>(null);
  const flowAsChip = flow && graph ? () => { const c = flowChip(graph, flow); if (c) setExtraChips((l) => addChip(l, c)); } : null;

  // Search (⌘F inside the view).
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBox = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (fg && query ? searchMap(fg, query, 12) : []), [fg, query]);
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      searchBox.current?.querySelector("input")?.focus();
      setSearchOpen(true);
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      e.stopPropagation();
      if (docked) expandDock();
      else openAsk(null);
    }
  };
  const pick = (f: MapFocus) => {
    // In the entry-points view a function that is on it is selected there; anything else opens in the files view.
    if (mode === "entries" && !flow && f.select && entries?.view.nodes.some((n) => n.key === f.select)) {
      setSelection(f.select);
      setCenter((c) => ({ seq: c.seq + 1, key: f.select }));
    } else go(f);
    setSearchOpen(false);
    setQuery("");
  };

  const openFileHit = graph && openFile ? openFileFocus(graph, openFile) : null;
  const resetLayout = () => {
    if (mode === "entries") { if (entries) data.reset(entries.view.nodes.filter((n) => n.saved).map((n) => `e:${n.key}`)); return; }
    if (!view) return;
    data.reset(view.nodes.filter((n) => n.saved).map((n) => n.key));
  };
  const enter = (n: MapNode) => {
    if (n.kind === "folder" || n.kind === "file") setLevel(n.path);
    else if (n.kind === "outside") setLevel(n.path);
    else if (n.kind === "function" && n.fn) openFlow(n.fn, true);
  };
  const lines = statusLines(data.status, data.error);
  const st = { text: say(t, lines[0]), tone: lines[0].tone };
  const notes = [
    ...lines.slice(1).map((s) => say(t, s)),
    ...(filters.changedOnly && graph && !graph.changed.ok ? [t("No change marks: the branch's base is unknown.")] : []),
    ...(graph?.clipped || data.status?.clipped ? [t("Only part of the project is on the map (file limit).")] : []),
    ...(layout.clipped ? [t("Not every position could be kept (layout limit).")] : []),
    ...(layout.error ? [t("Positions are not saved right now: {error}", { error: layout.error })] : []),
  ];

  if (!project) {
    return <div className="grid flex-1 place-items-center p-8 text-center text-[13px] text-dim" data-codemap-empty="project">{t("The code map needs a project. Open the chat in a project to see its map.")}</div>;
  }
  const trail = level !== null ? levelTrail(level) : [""];
  const flowFile = flow ? fns.get(flow[0])?.file ?? null : null;
  // The flow panel's path: folders, file, then the functions walked. Keyed by POSITION: from one path to the next each place
  // morphs its width and text in place (MorphCrumb), so the path goes straight from its old length to the new one; only places
  // past the shorter path grow in or shrink away (never old and new side by side, which first lengthened the path).
  type CrumbItem = { kind: "dir"; label: string } | { kind: "fn"; label: string; i: number; last: boolean };
  const crumbsNow = useMemo(() => (flow ? [
    ...levelTrail(flowFile ?? "").slice(1).map((p) => ({ kind: "dir", label: baseOf(p) } as CrumbItem)),
    ...flow.map((id, i) => ({ kind: "fn", label: fns.get(id)?.name ?? id, i, last: i === flow.length - 1 } as CrumbItem)),
  ].map((item, n) => ({ key: `c:${n}`, item })) : []), [flow, flowFile, fns]);
  const [crumbs, setCrumbs] = useState<Crumb<CrumbItem>[]>(() => crumbsNow.map((c) => ({ ...c, leaving: false })));
  const crumbsFirst = useRef(new Set(crumbsNow.map((c) => c.key))); // what stood when the panel opened does not grow in
  const crumbsSeen = useRef(crumbsNow);
  // In the render (not an effect), so no frame shows the old path: opening the panel stands its path at once, closing it clears,
  // a change in between morphs.
  if (crumbsSeen.current !== crumbsNow) {
    const opening = crumbsSeen.current.length === 0;
    crumbsSeen.current = crumbsNow;
    if (opening || !crumbsNow.length) crumbsFirst.current = new Set(crumbsNow.map((c) => c.key));
    setCrumbs((c) => (opening || !crumbsNow.length ? crumbsNow.map((x) => ({ ...x, leaving: false })) : withLeaving(c, crumbsNow)));
  }
  useEffect(() => {
    if (!crumbs.some((c) => c.leaving)) return;
    const timer = setTimeout(() => setCrumbs((c) => { for (const x of c) if (x.leaving) crumbsFirst.current.delete(x.key); return c.filter((x) => !x.leaving); }), CRUMB_OUT_MS);
    return () => clearTimeout(timer);
  }, [crumbs]);
  return (
    // Nothing on the map is text to mark: a drag or double click never paints a selection over chips, names and boxes; fields keep theirs.
    <div ref={root} tabIndex={-1} className="relative flex min-h-0 flex-1 select-none flex-col outline-none [&_input]:select-text [&_textarea]:select-text" onKeyDown={onKey} data-codemap>
      <div className="@container/cmhead flex h-10 shrink-0 items-center gap-2 border-b border-edge px-3 text-[12.5px]" data-codemap-head>
        <div className="flex shrink-0 items-center rounded-lg border border-edge p-0.5" role="tablist" data-codemap-mode={mode}>
          {(["files", "entries"] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={`rounded-md px-2 py-0.5 text-[12px] ${mode === m ? "bg-hover font-medium text-fg" : "text-dim hover:text-fg"}`} onClick={() => { if (m === mode) return; setMode(m); setCenter((c) => ({ seq: c.seq + 1, key: selection })); }} data-codemap-mode-option={m}>
              {m === "files" ? t("Files") : t("Entry points")}
            </button>
          ))}
        </div>
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap text-dim" aria-label={t("Code map")} data-codemap-crumbs>
          {mode === "files" && <button type="button" className="shrink-0 rounded px-1 hover:text-fg" onClick={() => setLevel("")}>{t("Map")}</button>}
          {mode === "entries" && <button type="button" className="shrink-0 rounded px-1 hover:text-fg" onClick={() => setFlow(null)}>{t("Entry points")}</button>}
          {(mode === "entries" ? [] : trail.slice(1)).map((p, i, all) => (
            <span key={p} className="flex min-w-0 items-center gap-1">
              <span aria-hidden className="text-dim/70">›</span>
              <button type="button" className={`truncate rounded px-1 hover:text-fg ${i === all.length - 1 ? "text-fg" : ""}`} onClick={() => setLevel(p)}>{baseOf(p)}</button>
            </span>
          ))}
          {mode === "files" && level === null && <span className="truncate">› {targetName}</span>}
        </nav>
        <div ref={searchBox} className="relative w-56 min-w-28 shrink" onFocus={() => setSearchOpen(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSearchOpen(false); }} data-codemap-search>
          <Search value={query} onChange={(v) => { setQuery(v); setSearchOpen(true); }} placeholder={t("Find function or file (⌘F)")} onSubmit={() => { if (hits[0]) pick(hits[0].focus); }} />
          {searchOpen && query && (
            <div className={`${popSurface} absolute right-0 top-[calc(100%+4px)] w-80 p-1.5`} role="listbox" data-codemap-hits>
              {hits.length === 0 && <div className="px-2.5 py-1.5 text-dim">{t("No matches")}</div>}
              {hits.map((h) => (
                <button key={`${h.kind}:${h.key}`} type="button" role="option" aria-selected={false} className={`${menuRow} w-full`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h.focus)} data-codemap-hit={h.key}>
                  <span className="w-4 shrink-0 text-center font-mono text-[10px] text-dim">{h.kind === "function" ? "ƒ" : "▤"}</span>
                  <span className="min-w-0 truncate">{h.label}</span>
                  <span className="ml-auto min-w-0 truncate pl-2 text-[11px] text-dim">{h.detail}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap" data-codemap-toggles>
          <FilterChip label={t("Tests")} active={filters.tests} onClick={() => toggle("tests")} title={t("Show test files")} />
          <FilterChip label={t("External code")} active={filters.external} onClick={() => toggle("external")} title={t("Show calls into code outside the project as grey end blocks")} />
          <FilterChip label={t("Changed only")} active={filters.changedOnly} onClick={() => toggle("changedOnly")} title={mode === "entries" ? t("Only entry points whose chain reaches a function changed in this branch") : t("Only functions changed in this branch and their direct neighbours")} />
        </div>
        <button type="button" className={`${ghostSm} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`} aria-label={t("Go to open file")} disabled={!openFileHit} onClick={() => openFileHit && go(openFileHit)} title={openFile ?? t("No file tab is open")} data-codemap-open-file><FileIcon /><span className="hidden @min-[1320px]/cmhead:inline">{t("Go to open file")}</span></button>
        <button type="button" className={`${ghostSm} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`} aria-label={t("Rescan")} disabled={indexing} onClick={() => void data.rescan()} title={t("Index every file of the project again")} data-codemap-rescan><RescanIcon spin={indexing} /><span className="hidden @min-[1320px]/cmhead:inline">{t("Rescan")}</span></button>
        <button type="button" className={`${ghostSm} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`} aria-label={t("Reset layout")} title={t("Reset layout")} onClick={resetLayout} data-codemap-reset><ResetIcon /><span className="hidden @min-[1320px]/cmhead:inline">{t("Reset layout")}</span></button>
        <div ref={settingsRoot} className="relative shrink-0">
          <button type="button" className={`${ghostSm} px-1.5!`} onClick={() => setSettingsOpen((v) => !v)} aria-label={t("Map settings")} title={t("Map settings")} aria-expanded={settingsOpen} data-codemap-settings-button><GearIcon /></button>
          {settingsOpen && (
            <div className={`${popSurface} absolute right-0 top-[calc(100%+4px)] w-80 p-1.5`} role="dialog" aria-label={t("Map settings")} data-codemap-settings>
              {([
                ["onlySelected", t("Show only the selection's connections"), t("Lines appear when you click a box.")],
                ["markedEdges", t("Highlight the connections of marked boxes"), t("Each box marked with a right-click shows the path a click on it would, in red.")],
                ["movable", t("Move boxes"), t("Off: boxes stay in place; dragging them moves the map.")],
                ["fullNames", t("Show full names"), t("Boxes grow as wide as the names of their functions, so no name is cut off.")],
                ["minimap", t("Show the minimap"), t("An overview in the corner; click or drag in it to move the map.")],
                ["agentMarks", t("Show agent changes"), t("Mark what this chat's agent changed; a click on the mark shows the place in the chat.")],
              ] as const).map(([k, label, hint]) => (
                <div key={k} className="flex items-center gap-3 rounded-lg px-2.5 py-2" data-codemap-setting={k}>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] text-fg">{label}</div>
                    <div className="text-[11.5px] text-dim">{hint}</div>
                  </div>
                  <Toggle on={settings[k]} onClick={() => setting(k)} title={label} />
                </div>
              ))}
              <div className="mt-1 border-t border-edge/60 px-2.5 pb-1 pt-2.5" role="radiogroup" aria-label={t("Changes compared with")} data-codemap-base={baseNow.kind}>
                <div className="text-[12.5px] text-fg">{t("Changes compared with")}</div>
                <div className="mb-1.5 text-[11.5px] text-dim">{t("For the whole project: what the map marks as changed.")}</div>
                {([
                  ["auto", t("The main branch"), baseNow.kind === "auto" && data.graph?.changed.base ? t("detected: {name}", { name: data.graph.changed.base }) : t("origin/HEAD, else main or master")],
                  ["head", t("The last commit"), t("Only the uncommitted work")],
                  ["ref", t("A branch or commit"), t("Since it branched off from it")],
                ] as const).map(([kind, label, hint]) => (
                  <button key={kind} type="button" role="radio" aria-checked={baseNow.kind === kind} className={`${menuRow} w-full items-start!`}
                    onClick={() => { if (kind === "ref") { if (refOk) chooseBase({ kind: "ref", ref: refDraft.trim() }); else setBaseWish({ kind: "ref", ref: "" }); } else chooseBase({ kind }); }}
                    data-codemap-base-option={kind}>
                    {basePending && baseNow.kind === kind
                      ? <span className="cb-cm-spin mt-1 h-3 w-3 shrink-0 rounded-full border-[1.5px] border-accent/25 border-t-accent" aria-hidden data-codemap-base-spin />
                      : <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border ${baseNow.kind === kind ? "border-accent bg-accent" : "border-edge"}`} aria-hidden />}
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block text-[12.5px] text-fg">{label}</span>
                      <span className="block text-[11.5px] text-dim">{hint}</span>
                    </span>
                  </button>
                ))}
                {baseNow.kind === "ref" && (
                  <form className="mt-1 flex items-center gap-1.5 pl-6" onSubmit={(e) => { e.preventDefault(); if (refOk) chooseBase({ kind: "ref", ref: refDraft.trim() }); }}>
                    <input className={`${field} min-w-0 flex-1 py-1! font-mono text-[12px]!`} value={refDraft} onChange={(e) => setRefDraft(e.target.value)} placeholder={t("develop, v2.0 or a commit")} spellCheck={false} autoFocus data-codemap-base-ref />
                    <button type="submit" className={ghostSm} disabled={!refOk || (data.graph?.changed.spec.kind === "ref" && data.graph.changed.spec.ref === refDraft.trim())}>{t("Apply")}</button>
                  </form>
                )}
                {basePending && (
                  <div className="mt-1.5 flex items-center gap-2 pl-6 text-[11.5px] text-dim" role="status" data-codemap-base-pending>
                    <IndexBar done={null} total={null} className="w-12" />
                    {t("Marking the changes again…")}
                  </div>
                )}
                {!basePending && data.graph && !data.graph.changed.ok && <div className="mt-1 pl-6 text-[11.5px] text-warn" data-codemap-base-unknown>{t("This base is unknown in the repo: no change marks.")}</div>}
              </div>
            </div>
          )}
        </div>
      </div>
      <div ref={stage} className="relative flex min-h-0 flex-1">
        {mode === "entries" && entries ? (
          <>
            <CodemapCanvas
              t={t}
              view={entries.view}
              fns={fns}
              unused={unused}
              degree={degree}
              glow={glow}
              positions={entryPositions}
              onMove={(key, p) => patch({ positions: { [`e:${key}`]: p } })}
              selection={selection}
              onSelect={selectOnMap}
              solo={soloKey !== null && soloKey === selection}
              center={center}
              onEnter={(n) => { if (n.kind === "function" && n.fn) openFlow(n.fn, true); }}
              onFlow={(id) => openFlow(id, true)}
              onOpen={(id) => openFlow(id, false)}
              onOpenInCode={onOpenInCode}
              minimap={settings.minimap}
              memo={canvasMemo}
              marked={marked}
              onlySelected={settings.onlySelected}
              markedEdges={settings.markedEdges}
              movable={settings.movable}
              fullNames={settings.fullNames}
              onMark={toggleMark}
              onAsk={addAsk}
              asked={q.marks}
              onAsked={openAsked}
              noted={nt.counts}
              notePreview={notePreview}
              reasons={reasons}
              onNotes={openNotes}
              barInField={fieldShown}
              cornerHidden={sideOpen}
              barArea={fieldArea}
              onBar={setBar}
              entry={entryOf}
              impact={impactHi}
              onImpact={openImpact}
              agent={agent}
              onAgentJump={onShowInChat}
              bandLabel={(k) => (k === EXTERNAL_BAND ? t("External code") : k === "" ? targetName : k)}
              bandBranch={(k) => (k === EXTERNAL_BAND ? null : graph?.changed.branches[k] ?? graph?.changed.branches[""] ?? null)}
            />
            <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1" data-codemap-groups>
              {ENTRY_GROUPS.map((gk) => (
                <FilterChip key={gk} label={t(GROUP_LABEL[gk])} n={entries.counts[gk]} active={groups[gk]} onClick={() => { setGroups((o) => ({ ...o, [gk]: !o[gk] })); setCenter((c) => ({ seq: c.seq + 1, key: null })); }}
                  title={gk === "roots" ? t("Functions no one in the project calls and no entry point starts") : t("Show or hide this kind of entry point")} />
              ))}
            </div>
          </>
        ) : view && fg ? (
          <CodemapCanvas
            t={t}
            view={view}
            fns={fns}
            unused={unused}
            degree={degree}
            glow={glow}
            positions={layout.positions}
            onMove={(key, p) => patch({ positions: { [key]: p } })}
            selection={selection}
            onSelect={selectOnMap}
            solo={soloKey !== null && soloKey === selection}
            center={center}
            onEnter={enter}
            onFlow={(id) => openFlow(id, true)}
            onOpen={(id) => openFlow(id, false)}
            onOpenInCode={onOpenInCode}
            minimap={settings.minimap}
            entry={entryOf}
            impact={impactHi}
            onImpact={openImpact}
            agent={agent}
            onAgentJump={onShowInChat}
            onAsk={addAsk}
            asked={q.marks}
            onAsked={openAsked}
            noted={nt.counts}
            notePreview={notePreview}
            reasons={reasons}
            onNotes={openNotes}
            barInField={fieldShown}
              cornerHidden={sideOpen}
              barArea={fieldArea}
              onBar={setBar}
            memo={canvasMemo}
            marked={marked}
            onlySelected={settings.onlySelected}
            markedEdges={settings.markedEdges}
            movable={settings.movable}
            fullNames={settings.fullNames}
            onMark={toggleMark}
          />
        ) : data.error || data.status?.state === "unavailable" || data.status?.state === "paused" ? (
          <div className="grid flex-1 place-items-center text-[13px] text-dim" data-codemap-empty="unavailable">{st.text}</div>
        ) : (
          <CodemapLoading text={st.text} done={data.status?.done ?? null} total={data.status?.total ?? null} />
        )}
        {panel && graph && (shownView || flow) && (panel !== "agent" || agent) && (
          <div className={`${popSurface} absolute bottom-3 left-3 ${mode === "entries" ? "top-12" : "top-3"} z-20 flex w-80 flex-col overflow-hidden`} onPointerDown={(e) => e.stopPropagation()}
            role="dialog" aria-label={panel === "impact" ? t("What depends on this?") : panel === "unused" ? t("Unused functions") : panel === "orphans" ? t("Orphaned notes") : t("Agent changes")} data-codemap-panel={panel}>
            <div className="flex shrink-0 items-start gap-2 border-b border-edge/60 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-fg">
                  {panel === "impact" ? t("What depends on {name}", { name: impactKey ? (fns.get(impactKey) ? fnLabel(fns.get(impactKey)!) : baseOf(impactKey)) : "" })
                    : panel === "unused" ? t("Unused functions") : panel === "orphans" ? t("Orphaned notes") : t("Agent changes")}
                </div>
                <div className="text-[11.5px] text-dim">
                  {panel === "impact" ? (impact ? (impact.functions ? t("{functions} functions in {files} files depend on it.", { functions: impact.functions, files: impact.files }) : t("Nothing in the project calls it.")) : t("Nothing on the map under it."))
                    : panel === "unused" ? t("Not exported, no entry point, and nothing in the project calls them.")
                    : panel === "orphans" ? t("Notes whose function is no longer in the code. They stay until you delete them.")
                      : t("Files this chat's agent wrote; in them, the functions marked as changed. A click shows the place in the chat.")}
                </div>
              </div>
              <button type="button" className={`${ghostSm} px-1.5!`} onClick={() => setPanel(null)} aria-label={t("Close")} data-codemap-panel-close>×</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5 text-[12px]">
              {panel === "impact" && impact && (
                <>
                  {impact.levels.map((l) => (
                    <div key={l.depth} className="flex items-center gap-2 px-2 py-1" data-codemap-impact-level={l.depth}>
                      <span className="text-fg">{l.depth === 1 ? t("Direct callers") : t("Depth {n}", { n: l.depth })}</span>
                      <span className="ml-auto tabular-nums text-dim">{t("{functions} functions · {files} files", { functions: l.functions, files: l.files })}</span>
                    </div>
                  ))}
                  <div className="mt-2 px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-dim">{t("Entry points reached")} <span className="tabular-nums">{impact.entries.length}</span></div>
                  {impact.entries.length === 0 && <div className="px-2 py-1 text-dim">{t("No entry point reaches it.")}</div>}
                  {impact.entries.map((e) => {
                    const at = focusOn(graph, e.chain[0]);
                    const chain = e.chain.map((id) => fns.get(id)?.name ?? id).join(" › ");
                    return (
                      <button key={e.key} type="button" className={`${menuRow} w-full flex-col items-start! gap-0.5`} onClick={() => at && pick(at)} title={chain} data-codemap-impact-entry={e.key}>
                        <span className="flex w-full min-w-0 items-center gap-1.5">
                          <span className="shrink-0 rounded bg-accent/15 px-1 text-[10px] font-semibold uppercase text-accent">{t(IMPACT_CHIP[e.kind])}</span>
                          <span className="min-w-0 truncate font-mono text-fg">{e.label}</span>
                        </span>
                        <span className="w-full truncate text-left font-mono text-[11px] text-dim">{chain}</span>
                      </button>
                    );
                  })}
                </>
              )}
              {panel === "unused" && unusedFiles.map((u) => (
                <div key={u.file} className="mb-1.5" data-codemap-unused-file={u.file}>
                  <div className="truncate px-2 pb-0.5 pt-1 font-mono text-[11px] text-dim">{u.file}</div>
                  {u.fns.map((id) => {
                    const f = fns.get(id);
                    const at = focusOn(graph, id);
                    return f && (
                      <button key={id} type="button" className={`${menuRow} w-full`} onClick={() => at && pick(at)} data-codemap-unused-row={id}>
                        <span className="min-w-0 truncate font-mono">{fnLabel(f)}</span>
                        <span className="ml-auto shrink-0 pl-2 text-[11px] tabular-nums text-dim">{f.start.line + 1}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
              {panel === "orphans" && <OrphanNotes t={t} notes={orphans} onRemove={nt.remove} />}
              {panel === "agent" && agent?.list.map((a) => {
                const last = a.at[a.at.length - 1];
                const fileAt = openFileFocus(graph, a.file);
                return (
                  <div key={a.file} className="mb-1.5" data-codemap-agent-file={a.file}>
                    <div className="flex items-center gap-1">
                      <button type="button" className={`${menuRow} min-w-0 flex-1`} onClick={() => onShowInChat?.(last)} title={t("Show in the chat")} data-codemap-agent-row={a.file}>
                        <span className="min-w-0 truncate font-mono text-[11.5px]">{a.file}</span>
                      </button>
                      <button type="button" className={`${ghostSm} px-1.5!`} onClick={() => fileAt && pick(fileAt)} title={t("Show on the map")} aria-label={t("Show on the map")}><FileIcon /></button>
                    </div>
                    {a.fns.map((id) => {
                      const f = fns.get(id);
                      const at = focusOn(graph, id);
                      return f && (
                        <div key={id} className="flex items-center gap-1 pl-3">
                          <button type="button" className={`${menuRow} min-w-0 flex-1`} onClick={() => onShowInChat?.(last)} title={t("Show in the chat")} data-codemap-agent-row={id}>
                            <span className="min-w-0 truncate font-mono">{fnLabel(f)}</span>
                          </button>
                          <button type="button" className={`${ghostSm} px-1.5!`} onClick={() => at && pick(at)} title={t("Show on the map")} aria-label={t("Show on the map")}><FileIcon /></button>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {noteOpen && (() => {
          const f = fns.get(noteOpen.fn);
          const list = nt.byFn.get(noteOpen.fn) ?? [];
          const bound = f ? noteTarget(f) : list[0] ? { fn: list[0].fn, file: list[0].file, name: list[0].name } : null;
          if (!bound) return null;
          return (
            <NoteWindow key={noteOpen.fn} t={t} name={bound.name} file={bound.file} notes={list} error={nt.error} focusNew={noteOpen.write}
              place={noteOpen.place}
              onAdd={(text) => nt.add(bound, text)} onEdit={nt.edit} onRemove={nt.remove} onClose={() => setNoteOpen(null)} />
          );
        })()}
        {fieldShown && (
          <QuestionField t={t} draft={askDraft} setDraft={setAskDraft} context={askChips} threads={q.threads} inputRef={fieldInput}
            onOpen={(id) => openAsk(id)} onAsk={() => void askFromField()} onFocus={q.warm} area={fieldArea}
            dock={q.openId ? { q, refs, onHandover: onDraft ?? null, onClose: () => setDocked(false), onExpand: expandDock, open: docked } : null}
            onPickRecent={(id) => { q.open(id); setDocked(true); }}
            selection={bar && { place: bar.place, actions: <SelectionActions t={t} bar={bar} onOpenInCode={onOpenInCode} onImpact={openImpact} compact onNotes={notesFromBar} notes={bar.fn ? nt.counts.get(bar.fn) ?? 0 : 0} /> }} />
        )}
      </div>
      {(flow || asking) && (
        // A floating sheet, the map stays usable beside and under it: no dimming, the frame lets every pointer
        // through to the map; a click on empty map closes the sheet (selectOnMap), one on another function swaps its content.
        <div className="pointer-events-none absolute inset-x-3 bottom-10 top-[52px] z-30 flex justify-end" data-codemap-modal={flowWide ? "wide" : "side"}>
          <div ref={sheetRef} role="dialog" aria-label={t("Flow")} className="pointer-events-auto relative flex h-full max-w-full flex-col overflow-hidden rounded-2xl border border-edge bg-panel shadow-2xl"
            style={askTab ? { width: askW ?? ASK_DEFAULT, minWidth: SHEET_MIN } : { width: flowWide ? "100%" : sheetW !== null ? sheetW : `min(${SHEET_DEFAULT}px, 66%)`, minWidth: flowWide ? undefined : SHEET_MIN }}>
            {(askTab || !flowWide) && <div className="absolute inset-y-3 left-0 z-10 w-1.5 cursor-col-resize rounded-full hover:bg-accent/40" onPointerDown={resize} role="separator" aria-orientation="vertical" data-codemap-modal-edge />}
            <div className="flex h-10 shrink-0 items-center gap-1 border-b border-edge px-3 text-[12.5px]">
              {/* FK6: Flow | Questions — one place on the right, two tabs. */}
              <div className="flex shrink-0 items-center rounded-lg border border-edge p-0.5" role="tablist" data-codemap-side-tabs>
                <button type="button" role="tab" aria-selected={!askTab} disabled={!flow} className={`rounded-md px-2 py-0.5 text-[12px] disabled:opacity-40 ${!askTab ? "bg-hover font-medium text-fg" : "text-dim hover:text-fg"}`} onClick={() => setSideTab("flow")} data-codemap-side-tab="flow">{t("Code")}</button>
                <button type="button" role="tab" aria-selected={askTab} className={`rounded-md px-2 py-0.5 text-[12px] ${askTab ? "bg-hover font-medium text-fg" : "text-dim hover:text-fg"}`} onClick={() => openAsk(null)} data-codemap-side-tab="questions">{t("Chat")}</button>
              </div>
              {askTab ? <span className="min-w-0 flex-1" /> : <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap text-dim" aria-label={t("Flow")} data-codemap-flow-crumbs>
                {crumbs.map(({ key, item, leaving }) => {
                  const grow = !crumbsFirst.current.has(key);
                  const id = item.kind === "dir" ? `d:${item.label}` : `f:${item.label}:${item.i}:${item.last}`;
                  if (item.kind === "dir") return <MorphCrumb key={key} id={id} grow={grow} leaving={leaving} className="flex shrink-0 items-center gap-1 overflow-hidden" data-codemap-crumb={leaving ? "leaving" : "dir"}><span key={item.label} className="cb-cm-swap">{item.label}</span><span aria-hidden className="text-dim/70">›</span></MorphCrumb>;
                  return (
                    <MorphCrumb key={key} id={id} grow={grow} leaving={leaving} className={`flex min-w-0 items-center gap-1 overflow-hidden ${leaving ? "pointer-events-none" : ""}`} data-codemap-crumb={leaving ? "leaving" : "fn"}>
                      {item.i > 0 && <span aria-hidden className="text-dim/70">›</span>}
                      <button key={item.label} type="button" disabled={leaving} className={`cb-cm-swap truncate rounded px-1 font-mono text-[12px] hover:text-fg ${item.last ? "text-fg" : ""}`} onClick={() => setFlow((f) => f && f.slice(0, item.i + 1))}>
                        {item.label}
                      </button>
                    </MorphCrumb>
                  );
                })}
              </nav>}
              {!askTab && <button type="button" className={ghostSm} onClick={() => setFlowWide((v) => !v)} data-codemap-modal-wide>{flowWide ? t("Side panel") : t("Full width")}</button>}
              <button type="button" className={ghostSm} onClick={askTab ? () => { setAsking(false); setSideTab("flow"); } : closeFlow} aria-label={t("Close")} data-codemap-modal-close>×</button>
            </div>
            {askTab
              ? <QuestionsColumn t={t} q={q} instance={target.instance} chips={askChips} onRemoveChip={removeChip} onAddFlow={flowAsChip} draft={askDraft} setDraft={setAskDraft} refs={refs} onHandover={onDraft ?? null} inputRef={columnInput} />
              : flow && <CodemapFlow t={t} target={target} graph={graph} trail={flow} onTrail={setFlow} onOpenInCode={onOpenInCode} />}
          </div>
        </div>
      )}
      <div className={`flex h-7 shrink-0 items-center gap-2 border-t border-edge px-3 text-[11.5px] ${st.tone === "danger" ? "text-danger" : st.tone === "warn" ? "text-warn" : "text-dim"}`} role="status" data-codemap-status={data.status?.state ?? ""}>
        {indexing ? <IndexBar done={data.status?.done ?? null} total={data.status?.total ?? null} className="w-16" />
          : basePending && <IndexBar done={null} total={null} className="w-16" />}
        <span className="truncate">{st.text}</span>
        {basePending && !indexing && <span className="min-w-0 truncate text-dim" data-codemap-base-pending-note>· {t("Marking the changes again…")}</span>}
        {notes.map((n, i) => <span key={i} className="min-w-0 truncate text-dim" data-codemap-note>· {n}</span>)}
        {fg && (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {agentCount > 0 && <button type="button" className={`rounded px-1 hover:text-fg ${panel === "agent" ? "text-fg" : ""}`} onClick={() => setPanel((p) => (p === "agent" ? null : "agent"))} data-codemap-agent-list>{t("Agent changes: {n}", { n: agentCount })}</button>}
            {orphans.length > 0 && <button type="button" className={`rounded px-1 hover:text-fg ${panel === "orphans" ? "text-fg" : ""}`} onClick={() => setPanel((p) => (p === "orphans" ? null : "orphans"))} title={t("Notes whose function is no longer in the code")} data-codemap-orphan-list>{t("Orphaned notes: {n}", { n: orphans.length })}</button>}
            {unused.size > 0 && <button type="button" className={`rounded px-1 hover:text-fg ${panel === "unused" ? "text-fg" : ""}`} onClick={() => setPanel((p) => (p === "unused" ? null : "unused"))} data-codemap-unused-list>{t("Unused: {n}", { n: unused.size })}</button>}
            <span className="tabular-nums">{t("{files} files · {functions} functions", { files: fg.files.length, functions: fg.functions.length })}</span>
          </span>
        )}
      </div>
    </div>
  );
}
