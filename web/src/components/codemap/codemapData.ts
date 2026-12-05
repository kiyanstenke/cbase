// The code map's data as a hook: `useCodemapData(target, visible, tests)`. Asks `status` every 3 s while the view is visible (that
// also keeps the server's index "wanted"; spec: without a question no index runs), fetches `graph` only for a new `version` or a
// changed "Tests" toggle (E12), and remembers which blocks changed against the previous graph so the view lets them glow briefly.
// The layout (stored positions and the last level) is read once and written debounced. Paths and shapes: lib/api/codemap.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  codemapGraph, codemapLayoutGet, codemapLayoutSet, codemapStatus, CODEMAP_POLL_MS,
  type CodemapGraph, type CodemapLayout, type CodemapLayoutSet, type CodemapStatus, type CodemapTarget,
} from "@/lib/api";
import { changedKeys } from "@/lib/codemap";

const GLOW_MS = 1600;
const SAVE_MS = 800;

export type CodemapData = {
  status: CodemapStatus | null;
  graph: CodemapGraph | null;
  error: string | null;
  /** Keys that changed with the last graph (functions, their files and folders); empty after the glow. */
  glow: ReadonlySet<string>;
  layout: CodemapLayout | null;
  /** Store positions (the whole map) and/or the last level; debounced, the latest wins. */
  save: (set: CodemapLayoutSet) => void;
};

export function useCodemapData(target: CodemapTarget | null, visible: boolean, tests: boolean, shown: () => boolean = () => true): CodemapData {
  const [status, setStatus] = useState<CodemapStatus | null>(null);
  const [graph, setGraph] = useState<CodemapGraph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [glow, setGlow] = useState<ReadonlySet<string>>(() => new Set());
  const [layout, setLayout] = useState<CodemapLayout | null>(null);
  const graphRef = useRef<CodemapGraph | null>(null);
  const loaded = useRef<{ version: number | null; tests: boolean } | null>(null);
  const testsRef = useRef(tests);
  testsRef.current = tests;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const apiBase = target?.apiBase ?? null, instance = target?.instance ?? null;

  // Layout once per target.
  useEffect(() => {
    if (!apiBase) return;
    let alive = true;
    codemapLayoutGet({ apiBase, instance }).then((l) => { if (alive) setLayout(l); }, () => { if (alive) setLayout({ positions: {}, last: null }); });
    return () => { alive = false; };
  }, [apiBase, instance]);

  // Poll while visible.
  const tick = useRef(0);
  useEffect(() => {
    if (!apiBase || !visible) return;
    const t: CodemapTarget = { apiBase, instance };
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const round = async () => {
      const mine = ++tick.current;
      // Off screen (another Coding tab, a hidden browser tab): no question, so the server's index is not kept "wanted" for nobody.
      if (!shownRef.current() && loaded.current) { timer = setTimeout(() => { void round(); }, CODEMAP_POLL_MS); return; }
      try {
        const s = await codemapStatus(t);
        if (!alive || mine !== tick.current) return;
        setStatus(s);
        setError(null);
        const l = loaded.current;
        const want = s.state !== "unavailable" && (!l || l.tests !== testsRef.current || (s.version !== null && s.version !== l.version));
        if (want) {
          const asked = testsRef.current;
          const g = await codemapGraph(t, { tests: asked });
          if (!alive) return;
          loaded.current = { version: g.version ?? s.version, tests: asked };
          const prior = graphRef.current;
          graphRef.current = g;
          setGraph(g);
          // A toggle is not a change: only a new version of the same view glows.
          const keys = prior && l && l.tests === asked ? changedKeys(prior, g) : new Set<string>();
          if (keys.size) {
            setGlow(keys);
            setTimeout(() => { if (alive) setGlow(new Set()); }, GLOW_MS);
          }
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) timer = setTimeout(() => { void round(); }, CODEMAP_POLL_MS);
      }
    };
    void round();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [apiBase, instance, visible, tests]);

  // Debounced writes: what is pending merges, the latest value of each field wins.
  const pending = useRef<CodemapLayoutSet | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useCallback((set: CodemapLayoutSet) => {
    if (!apiBase) return;
    pending.current = { ...(pending.current ?? {}), ...set };
    setLayout((l) => ({ positions: set.positions ?? l?.positions ?? {}, last: set.last ?? l?.last ?? null }));
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const body = pending.current;
      pending.current = null;
      if (body) void codemapLayoutSet({ apiBase, instance }, body).catch(() => {});
    }, SAVE_MS);
  }, [apiBase, instance]);
  // A write still pending when the view goes away is sent at once.
  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const body = pending.current;
    pending.current = null;
    if (body && apiBase) void codemapLayoutSet({ apiBase, instance }, body).catch(() => {});
  }, [apiBase, instance]);

  return { status, graph, error, glow, layout, save };
}
