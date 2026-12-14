// The code map's data as a hook: `useCodemapData(target, visible, tests, shown)`. It carries out the rules of lib/codemap-sync.ts with
// timers and requests: `status` as a long-poll while asking makes sense (`shouldAsk`; the question carries the last complete round's
// status as `wait` and the server holds it until something changes — `statusWait`, `nextAsk`; the held request is aborted when the view
// hides or unmounts), `graph` when a new version exists (`wantGraph`, also
// when the state is "unavailable"), the layout as `LayoutSync` (local until a `get` succeeded, written as a debounced `patch`, flushed
// on unmount; a failed `get` is retried with the next round). Which blocks changed against the previous graph glows briefly (E12).
// Paths and shapes: lib/api/codemap.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  codemapGraph, codemapLayoutGet, codemapLayoutPatch, codemapRescan, codemapBaseSet, codemapStatus, CODEMAP_GAP_MS, CODEMAP_POLL_MS,
  type CodemapBase, type CodemapGraph, type CodemapLayoutPatch, type CodemapPoint, type CodemapStatus, type CodemapTarget,
} from "@/lib/api";
import { changedKeys } from "@/lib/codemap";
import {
  LAYOUT_EMPTY, layoutFailed, layoutLoaded, layoutPatch, layoutView, nextAsk, resetPatch, shouldAsk, statusWait, takePatch, wantGraph,
  type LayoutSync, type Loaded,
} from "@/lib/codemap-sync";

const GLOW_MS = 1600;
const SAVE_MS = 800;

export type CodemapData = {
  status: CodemapStatus | null;
  graph: CodemapGraph | null;
  error: string | null;
  /** Keys that changed with the last graph (functions, their files and folders); empty after the glow. */
  glow: ReadonlySet<string>;
  /** Base + pending positions and the last level; `loaded` false until a `get` succeeded (positions are then local only). */
  layout: { positions: Record<string, CodemapPoint>; last: string | null; loaded: boolean; error: string | null; clipped: boolean };
  /** Merge positions (null deletes) and/or the last level; written debounced, only after a successful `get`. */
  patch: (p: CodemapLayoutPatch) => void;
  /** "Reset layout": delete these keys. */
  reset: (keys: Iterable<string>) => void;
  /** "Rescan": index every file again; the poll then shows the progress. */
  rescan: () => Promise<void>;
  /** The base of the change marks (per project); the marks follow with the next graph. */
  setBase: (base: CodemapBase) => Promise<boolean>; // false: the server did not take it
};

export function useCodemapData(target: CodemapTarget | null, visible: boolean, tests: boolean, shown: () => boolean = () => true): CodemapData {
  const [status, setStatus] = useState<CodemapStatus | null>(null);
  const [graph, setGraph] = useState<CodemapGraph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [glow, setGlow] = useState<ReadonlySet<string>>(() => new Set());
  const [sync, setSyncState] = useState<LayoutSync>(LAYOUT_EMPTY);
  const syncRef = useRef<LayoutSync>(LAYOUT_EMPTY);
  const setSync = useCallback((f: (s: LayoutSync) => LayoutSync) => { syncRef.current = f(syncRef.current); setSyncState(syncRef.current); }, []);
  const graphRef = useRef<CodemapGraph | null>(null);
  const loaded = useRef<Loaded>(null);
  const testsRef = useRef(tests);
  testsRef.current = tests;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const apiBase = target?.apiBase ?? null, instance = target?.instance ?? null;

  // Writing: whatever is pending leaves as ONE patch; a failed write goes back to pending.
  const flush = useCallback(() => {
    if (!apiBase) return;
    const t = takePatch(syncRef.current);
    if (!t) return;
    setSync(() => t.next);
    void codemapLayoutPatch({ apiBase, instance }, t.patch).then(
      (r) => { if (r.clipped) setSync((s) => ({ ...s, clipped: true })); },
      () => setSync((s) => layoutPatch(s, t.patch)),
    );
  }, [apiBase, instance, setSync]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const schedule = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { saveTimer.current = null; flush(); }, SAVE_MS);
  }, [flush]);

  const getLayout = useCallback(async (t: CodemapTarget) => {
    try {
      const l = await codemapLayoutGet(t);
      setSync((s) => layoutLoaded(s, l));
      schedule(); // what was dragged before the get now leaves
    } catch (e) {
      setSync((s) => layoutFailed(s, e instanceof Error ? e.message : String(e)));
    }
  }, [setSync, schedule]);
  useEffect(() => { if (apiBase) void getLayout({ apiBase, instance }); }, [apiBase, instance, getLayout]);

  // Long-poll: one held question at a time; hiding or unmounting aborts it (the server then ends its hold).
  const tick = useRef(0);
  const graphAt = useRef(0); // when the last graph arrived (wantGraph spaces them while indexing)
  useEffect(() => {
    if (!apiBase || !visible) return;
    const t: CodemapTarget = { apiBase, instance };
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const abort = new AbortController();
    // The status of the last round that went through completely — the `wait` of the next question (none for the first one).
    let settled: CodemapStatus | null = null;
    const round = async () => {
      const mine = ++tick.current;
      const began = Date.now();
      let questioned = false, failed = false;
      try {
        if (!shouldAsk({ visible: true, shown: shownRef.current(), hasGraph: graphRef.current !== null })) return;
        questioned = true;
        if (!syncRef.current.loaded) void getLayout(t); // retried until a get succeeds
        const s = await codemapStatus(t, { wait: statusWait(settled), signal: abort.signal });
        if (!alive || mine !== tick.current) return;
        setStatus(s);
        setError(null);
        const asked = testsRef.current;
        settled = s; // the next question waits on this status; a graph that fails below resets it (catch), so it is asked at once
        if (!wantGraph(loaded.current, s, asked, Date.now() - graphAt.current)) return;
        const prior = loaded.current;
        const g = await codemapGraph(t, { tests: asked });
        if (!alive) return;
        loaded.current = { version: g.version ?? s.version!, tests: asked };
        graphAt.current = Date.now();
        const old = graphRef.current;
        graphRef.current = g;
        setGraph(g);
        // A toggle is not a change: only a new version of the same view glows.
        const keys = old && prior && prior.tests === asked ? changedKeys(old, g) : new Set<string>();
        if (keys.size) {
          setGlow(keys);
          setTimeout(() => { if (alive) setGlow(new Set()); }, GLOW_MS);
        }
      } catch (e) {
        failed = true;
        settled = null; // the next question is answered at once
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        const wait = nextAsk({ asked: questioned, failed, elapsedMs: Date.now() - began, pollMs: CODEMAP_POLL_MS, gapMs: CODEMAP_GAP_MS });
        if (alive) timer = setTimeout(() => { void round(); }, wait);
      }
    };
    void round();
    return () => { alive = false; abort.abort(); if (timer) clearTimeout(timer); };
  }, [apiBase, instance, visible, tests, getLayout]);

  const patch = useCallback((p: CodemapLayoutPatch) => { setSync((s) => layoutPatch(s, p)); schedule(); }, [setSync, schedule]);
  const reset = useCallback((keys: Iterable<string>) => { setSync((s) => layoutPatch(s, resetPatch(s, keys))); schedule(); }, [setSync, schedule]);
  // A write still pending when the view goes away leaves at once (never before a successful get: `takePatch` says null then).
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); flush(); }, [flush]);

  const rescan = useCallback(async () => {
    if (!apiBase) return;
    try { setStatus(await codemapRescan({ apiBase, instance })); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [apiBase, instance]);

  const setBase = useCallback(async (base: CodemapBase) => {
    if (!apiBase) return false;
    try { await codemapBaseSet({ apiBase, instance }, base); setError(null); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
  }, [apiBase, instance]);

  const view = useMemo(() => layoutView(sync), [sync]); // a stable object: the canvas resets its drags when it changes
  return {
    status, graph, error, glow,
    layout: { positions: view.positions, last: view.last, loaded: sync.loaded, error: sync.error, clipped: sync.clipped },
    patch, reset, rescan, setBase,
  };
}
