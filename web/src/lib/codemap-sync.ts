// The code map's data rules as pure decisions (spec "Codekarte", contract version 2), so they are tested by execution and the hook
// (components/codemap/codemapData.ts) only carries them out with timers and requests:
//
//   - `shouldAsk`: `status` is asked only while the view is in front and its page is on screen (one first question is allowed while
//     no graph is loaded yet, so the map can fill); without a question the server's index is not kept "wanted" for nobody.
//   - `wantGraph`: the graph is fetched as soon as a `version` exists and it is new (or the "Tests" toggle changed) — also when the
//     state is "unavailable" (one language may be missing while the others are indexed).
//   - The long-poll (`statusWait`, `nextAsk`): a question carries the status of the last round that went through completely (status
//     AND, if wanted, the graph) as `wait`, so the server holds it until something changes; the first question of a view, and the one
//     after a failure, carries none (answered at once). After an answer the next question follows at once, but not sooner than
//     `gapMs` after the previous one started; a round that did not ask or failed waits `pollMs`.
//   - The layout as a small state machine (`LayoutSync`): positions are local until the first successful `get`; a write is a merged
//     `patch` (null deletes a key) and leaves only after that `get` (`takePatch` returns null before); a failed `get` keeps dragging
//     local and is retried; the view shows base + pending (`layoutView`).
//   - `statusLines`: the status line's sentences as translation keys: the state, the server's `reason` code and every language that is
//     not available, each a sentence of `REASON_TEXT` (every key has its German pair, web/test/codemap.test.mjs).
//
// No import except types.
import type { CodemapLayout, CodemapLayoutPatch, CodemapPoint, CodemapStatus } from "./api/codemap.js";

// ── Polling ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function shouldAsk(o: { visible: boolean; shown: boolean; hasGraph: boolean }): boolean {
  return o.visible && (o.shown || !o.hasGraph);
}
/** The `wait` of the next question: the last status of a round that went through completely, or null (ask without holding). */
export function statusWait(last: CodemapStatus | null): Pick<CodemapStatus, "state" | "reason" | "version" | "done" | "total"> | null {
  return last ? { state: last.state, reason: last.reason, version: last.version, done: last.done, total: last.total } : null;
}
/** The pause before the next question: `pollMs` when this round did not ask or failed, else what is left of `gapMs` since it began. */
export function nextAsk(o: { asked: boolean; failed: boolean; elapsedMs: number; pollMs: number; gapMs: number }): number {
  if (!o.asked || o.failed) return o.pollMs;
  return Math.max(0, o.gapMs - Math.max(0, o.elapsedMs));
}
export type Loaded = { version: number; tests: boolean } | null;
/** While indexing, every finished file is a new version: a shown graph is fetched again at most every INDEXING_GRAPH_MS (the whole
 *  graph each time competes with the indexer on the server); leaving indexing fetches at once. */
export const INDEXING_GRAPH_MS = 4000;
export function wantGraph(loaded: Loaded, status: CodemapStatus, tests: boolean, sinceGraphMs = Infinity): boolean {
  if (status.version === null) return false;
  if (status.state === "indexing" && loaded && loaded.tests === tests && sinceGraphMs < INDEXING_GRAPH_MS) return false;
  return !loaded || loaded.tests !== tests || loaded.version !== status.version;
}

// ── Layout ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type LayoutSync = {
  /** A `get` succeeded: only then do writes leave. */
  loaded: boolean;
  /** Why the last `get` failed (shown; dragging stays local). */
  error: string | null;
  base: Record<string, CodemapPoint>;
  last: string | null;
  /** Not yet written: null deletes the key. */
  pending: Record<string, CodemapPoint | null>;
  pendingLast: string | null;
  clipped: boolean;
};
export const LAYOUT_EMPTY: LayoutSync = { loaded: false, error: null, base: {}, last: null, pending: {}, pendingLast: null, clipped: false };

/** A `get` answered: its positions become the base; what was dragged meanwhile stays pending on top. */
export function layoutLoaded(s: LayoutSync, l: CodemapLayout): LayoutSync {
  return { ...s, loaded: true, error: null, base: { ...l.positions }, last: l.last, clipped: l.clipped };
}
export function layoutFailed(s: LayoutSync, error: string): LayoutSync {
  return s.loaded ? s : { ...s, error };
}
export function layoutPatch(s: LayoutSync, p: CodemapLayoutPatch): LayoutSync {
  return { ...s, pending: { ...s.pending, ...(p.positions ?? {}) }, pendingLast: p.last ?? s.pendingLast };
}
/** The patch to send now (and the state with it applied), or null: nothing pending, or no successful `get` yet. */
export function takePatch(s: LayoutSync): { patch: CodemapLayoutPatch; next: LayoutSync } | null {
  if (!s.loaded) return null;
  const keys = Object.keys(s.pending);
  if (!keys.length && s.pendingLast === null) return null;
  const patch: CodemapLayoutPatch = { ...(keys.length ? { positions: { ...s.pending } } : {}), ...(s.pendingLast !== null ? { last: s.pendingLast } : {}) };
  const base = { ...s.base };
  for (const k of keys) { const v = s.pending[k]; if (v) base[k] = v; else delete base[k]; }
  return { patch, next: { ...s, base, last: s.pendingLast ?? s.last, pending: {}, pendingLast: null } };
}
/** What the map shows: base with the pending changes on top. */
export function layoutView(s: LayoutSync): { positions: Record<string, CodemapPoint>; last: string | null } {
  const positions = { ...s.base };
  for (const [k, v] of Object.entries(s.pending)) { if (v) positions[k] = v; else delete positions[k]; }
  return { positions, last: s.pendingLast ?? s.last };
}
/** "Reset layout": a patch that deletes the given keys (only those that are stored or pending). */
export function resetPatch(s: LayoutSync, keys: Iterable<string>): CodemapLayoutPatch {
  const shown = layoutView(s).positions;
  const positions: Record<string, null> = {};
  for (const k of keys) if (k in shown || k in s.pending) positions[k] = null;
  return { positions };
}

// ── Status line ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The sentence per reason code of the server (codemap/index.js, lsp LspNot). An unknown code says itself. */
export const REASON_TEXT: Record<string, string> = {
  no_repo: "The project has no code repository to index.",
  no_project: "The code map needs a project.",
  missing: "The language server is not installed.",
  memory: "Not enough memory for the language server.",
  stopped: "The language server is stopped.",
  starting: "The language server is starting…",
  frozen: "The instance is frozen.",
  agent: "Index paused, agent working",
  error: "The language server failed.",
};
export const UNKNOWN_REASON = "Not available ({reason})";
const LANGUAGE_NAME: Record<string, string> = { ts: "TypeScript", typescript: "TypeScript", javascript: "JavaScript", python: "Python" };
export type Sentence = { key: string; values?: Record<string, string | number>; tone: "dim" | "warn" | "danger"; sub?: Sentence };
const reasonSentence = (reason: string | null, tone: Sentence["tone"]): Sentence =>
  reason && REASON_TEXT[reason] ? { key: REASON_TEXT[reason], tone } : reason ? { key: UNKNOWN_REASON, values: { reason }, tone } : { key: "The code map is not available here.", tone };

export function statusLines(s: CodemapStatus | null, error: string | null): Sentence[] {
  if (error) return [{ key: "Code map unreachable: {error}", values: { error }, tone: "danger" }];
  if (!s) return [{ key: "Loading the code map…", tone: "dim" }];
  const out: Sentence[] = [];
  if (s.state === "idle") out.push({ key: "Starting the index…", tone: "dim" });
  else if (s.state === "indexing") out.push(s.done !== null && s.total !== null ? { key: "Indexing {done} of {total} files", values: { done: s.done, total: s.total }, tone: "dim" } : { key: "Indexing…", tone: "dim" });
  else if (s.state === "paused") out.push(s.reason && s.reason !== "agent" ? reasonSentence(s.reason, "warn") : { key: "Index paused, agent working", tone: "warn" });
  else if (s.state === "unavailable") out.push(reasonSentence(s.reason, "warn"));
  else out.push({ key: "Up to date", tone: "dim" });
  // Every language that does not work, with its reason (the others are indexed).
  for (const [lang, l] of Object.entries(s.languages).sort(([a], [b]) => a.localeCompare(b))) {
    if (l.state === "ok") continue;
    out.push({ key: "{language}: {reason}", values: { language: LANGUAGE_NAME[lang] ?? lang }, sub: reasonSentence(l.reason, "warn"), tone: "warn" });
  }
  return out;
}

// ── Crumbs that morph ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The flow panel's path as it changes: what stays keeps its place, what left stays a moment (`leaving`) where it stood, so it
 *  can shrink away while the new parts grow in. `prev` is what was last shown (leaving ones included). */
export type Crumb<T> = { key: string; item: T; leaving: boolean };
export function withLeaving<T>(prev: readonly Crumb<T>[], next: readonly { key: string; item: T }[]): Crumb<T>[] {
  const now = new Set(next.map((n) => n.key));
  const out: Crumb<T>[] = next.map((n) => ({ ...n, leaving: false }));
  let at = 0; // where the next leaving one goes: after the last kept one seen so far
  for (const p of prev) {
    if (now.has(p.key)) { at = out.findIndex((o) => o.key === p.key) + 1; continue; }
    out.splice(at, 0, { key: p.key, item: p.item, leaving: true });
    at += 1;
  }
  return out;
}
