// The code map as pure calculations (spec "Codekarte", slices 2 and 4): what one LEVEL of the map shows, how the toggles filter the
// graph, which functions are "unused?", where a search hit or a focus request lands, which blocks changed between two graphs, and
// the view's lists: what depends on a function (impact), what the agent of the chat changed, the unused candidates per file.
// No React, no import except types (web/test/codemap.test.mjs compiles it alone with tsc and runs it). The component
// (components/codemap/) only draws what comes out of here; the layout is lib/codemap-layout.ts, the flow diagram lib/codemap-flow.ts.
//
// Terms:
//   - A LEVEL is a folder path ("" = the root) or a file path. In a folder level the nodes are its direct children as boxes: a
//     folder box (counts only, enterable), a file box (its functions as rows, enterable when it has a language), a grey file box for
//     another language (language null: no rows, not enterable). In a file level the nodes are its functions as blocks.
//   - An ANCHOR is where an arrow ends on this level: a function row in a file box, a function block, or the box that contains the
//     function. A function outside the level ends at an OUTSIDE box: the child of the deepest common folder on the way to it (so a
//     call from `src/lib/a.ts` into `src/components/x.ts` ends at `src/components`), drawn to its edge and enterable.
//   - EDGES are per anchor pair (rows included) and kind; BUNDLED edges are per node pair with the count of the function edges in
//     them (the zoomed-out view). Dashed: kind "callback" (a function passed as an argument) and the HTTP bridges (E14).
//   - External calls (E9) become grey end blocks per `where` (module), not enterable, only with the toggle.
import type { CodemapGraph, CodemapFunction, CodemapLanguage, CodemapEntryKind, CodemapVia } from "./api/codemap.js";

export type CodemapFilters = { tests: boolean; external: boolean; changedOnly: boolean };
export const DEFAULT_FILTERS: CodemapFilters = { tests: false, external: false, changedOnly: false };
/** How many function rows a file box shows; the rest is one "+n more" row and their arrows end at the box. */
export const ROW_CAP = 24;

export type NodeKind = "folder" | "file" | "function" | "outside" | "external" | "entry";
export type MapNode = {
  /** Folder/file path, function id, `out:<path>` or `ext:<where>`. Only folder, file and function keys are stored positions. */
  key: string;
  kind: NodeKind;
  label: string;
  /** Folder/file path; for a function its file; for an outside box its path; for an external block its `where`. */
  path: string;
  /** The function rows shown in a file box (in line order, capped), the function id of a block. */
  rows: string[];
  /** Rows beyond the cap. */
  more: number;
  fn: string | null;
  /** Under a folder box: files and functions in it. */
  files: number;
  functions: number;
  language: CodemapLanguage | null;
  /** Folder box, file box with a language, outside box (navigates there). */
  enterable: boolean;
  /** The position is remembered via the layout route. */
  saved: boolean;
  /** Number of functions with a change mark under it (a function block: 0 or 1). */
  changed: number;
  test: boolean;
  /** An entry node (the entry-points view): its kind and the 0-based line of its declaration. */
  entry?: CodemapEntryKind;
  line?: number;
};
export type Anchor = { node: string; row: string | null };
export type EdgeKind = "call" | "callback" | "bridge" | "external";
/** `implicit`: every call it stands for is one the runtime makes (an edge with `via`, spec 2026-12-16): drawn dotted. */
export type MapEdge = { key: string; from: Anchor; to: Anchor; kind: EdgeKind; count: number; dashed: boolean; implicit: boolean };
export type LevelView = {
  level: string; kind: "folder" | "file"; nodes: MapNode[]; edges: MapEdge[]; bundled: MapEdge[];
  /** The entry-points view places by bands (codemap-layout.ts `banded`) and highlights whole chains, see entriesView. */
  bandOf?: ReadonlyMap<string, string>;
  bandOrder?: readonly string[];
  chain?: (key: string) => { nodes: Set<string>; edges: Set<string> };
  /** The files view: where each function at the end of a drawn arrow ends on this level (impactLit maps function links to arrows). */
  anchors?: ReadonlyMap<string, Anchor>;
};
/** The key of a fine arrow (per anchor pair and kind) and of a bundled one (per node pair). */
const fineKey = (a: Anchor, b: Anchor, k: EdgeKind): string => `${a.node}\u0000${a.row ?? ""}\u0000${b.node}\u0000${b.row ?? ""}\u0000${k}`;
const bundleKey = (a: Anchor, b: Anchor): string => `${a.node}\u0000${b.node}`;

// ── Paths ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const parentOf = (p: string): string => { const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i) : ""; };
export const baseOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1) || p;
export const isUnder = (p: string, level: string): boolean => level === "" || p === level || p.startsWith(`${level}/`);
const join = (a: string, b: string): string => (a ? `${a}/${b}` : b);
/** The direct child of `folder` on the way to `p` (p must lie under folder). */
const childOf = (folder: string, p: string): string => {
  const rest = folder ? p.slice(folder.length + 1) : p;
  const i = rest.indexOf("/");
  return join(folder, i < 0 ? rest : rest.slice(0, i));
};
const commonFolder = (a: string, b: string): string => {
  const x = a.split("/"), y = b.split("/");
  const out: string[] = [];
  for (let i = 0; i < Math.min(x.length, y.length) && x[i] === y[i]; i++) out.push(x[i]);
  return out.join("/");
};
/** The breadcrumbs of a level: "", then every folder on the way, then the level itself. */
export function levelTrail(level: string): string[] {
  if (!level) return [""];
  const parts = level.split("/");
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
}

/** What a level is in this graph: a file, a folder, or null (gone: the caller falls back to the root). */
export function levelKind(g: CodemapGraph, level: string): "folder" | "file" | null {
  if (level === "") return "folder";
  if (g.files.some((f) => f.path === level)) return "file";
  return g.files.some((f) => f.path.startsWith(`${level}/`)) ? "folder" : null;
}

/** The level itself if it still exists, else its nearest existing ancestor (a deleted file, or "Changed only" hiding it); "" at worst. */
export function existingLevel(g: CodemapGraph, level: string): string {
  for (const p of levelTrail(level).reverse()) if (levelKind(g, p)) return p;
  return "";
}

// ── Filters ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The toggles applied: without "Tests" test files drop with their functions, edges, external calls and bridges; without "External
 * code" the external calls drop; "Changed only" keeps the functions with a change mark and their direct neighbours (callers and
 * callees, bridges included) and only the files that still carry one of them (E13). Without valid marks (`changed.ok` false) that is
 * nothing, not everything.
 */
export function filterGraph(g: CodemapGraph, f: CodemapFilters): CodemapGraph {
  let files = f.tests ? g.files : g.files.filter((d) => !d.test);
  const fileSet = new Set(files.map((d) => d.path));
  let keep = new Set(g.functions.filter((x) => fileSet.has(x.file)).map((x) => x.id));
  const within = <T extends { from: string; to: string }>(list: T[]) => list.filter((e) => keep.has(e.from) && keep.has(e.to));
  let edges = within(g.edges), bridges = within(g.bridges);
  if (f.changedOnly) {
    const marked = new Set(g.changed.ok ? g.functions.filter((x) => keep.has(x.id) && x.change).map((x) => x.id) : []);
    const near = new Set(marked);
    for (const e of [...edges, ...bridges]) {
      if (marked.has(e.from)) near.add(e.to);
      if (marked.has(e.to)) near.add(e.from);
    }
    keep = near;
    edges = within(edges);
    bridges = within(bridges);
    files = files.filter((d) => d.functions.some((id) => keep.has(id)));
  }
  const functions = g.functions.filter((x) => keep.has(x.id));
  files = files.map((d) => ({ ...d, functions: d.functions.filter((id) => keep.has(id)) }));
  const external = f.external ? g.external.filter((x) => keep.has(x.from)) : [];
  return { ...g, files, functions, edges, bridges, external };
}

/**
 * E15: the functions that look unused: not exported, not a route (an entry point), not generated, and no caller: no call or callback edge and no
 * HTTP bridge ends at them. Computed on the graph as delivered (callers in tests count when tests are in the graph).
 */
export function unusedSet(g: CodemapGraph): Set<string> {
  const called = new Set<string>();
  for (const e of g.edges) if (e.from !== e.to) called.add(e.to);
  for (const b of g.bridges) called.add(b.to);
  // an entry's target is started from outside; a dunder is called by the language itself (Fassung 7)
  for (const e of g.entries) for (const t of e.targets) called.add(t);
  // a generated constructor (spec 2026-12-16) is never a candidate: it exists because something constructs the class
  return new Set(g.functions.filter((x) => !x.exported && !x.synthetic && x.kind !== "route" && x.kind !== "module" && !/^__\w+__$/.test(x.name) && !called.has(x.id)).map((x) => x.id));
}

/** Callers and callees per function (distinct functions; bridges count, self-calls do not): the hover card (E8). */
export function degrees(g: CodemapGraph): Map<string, { callers: number; callees: number }> {
  const inn = new Map<string, Set<string>>(), out = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };
  for (const e of [...g.edges, ...g.bridges]) { if (e.from === e.to) continue; add(out, e.from, e.to); add(inn, e.to, e.from); }
  const r = new Map<string, { callers: number; callees: number }>();
  for (const x of g.functions) r.set(x.id, { callers: inn.get(x.id)?.size ?? 0, callees: out.get(x.id)?.size ?? 0 });
  return r;
}

// ── Implicit calls (spec 2026-12-16, IK3) ──
/** Why the runtime makes a call nobody wrote, in words (the hover card and the flow): an edge's `via`, or "constructed" for a call
 *  that reaches a generated constructor. Keys of the UI (German pairs in i18n-de.ts). */
export const VIA_TEXT = {
  constructed: "when constructed",
  post_init: "after __init__ (__post_init__)",
  validator: "via validator",
  default_factory: "via default_factory",
  property: "via @property",
  setter: "via setter",
} as const;
export type CallReason = keyof typeof VIA_TEXT;
/** The reason of an edge (null: a call written in the code to a function written in the code). */
export function reasonOf(e: { to: string; via: CodemapVia | null }, fns: ReadonlyMap<string, CodemapFunction>): CallReason | null {
  return e.via ?? (fns.get(e.to)?.synthetic ? "constructed" : null);
}
/** The reasons a function is reached by (distinct, in VIA_TEXT order) — e.g. a property getter: "via @property". */
export function reasonsInto(g: CodemapGraph): Map<string, CallReason[]> {
  const fns = new Map(g.functions.map((f) => [f.id, f]));
  const sets = new Map<string, Set<CallReason>>();
  for (const e of g.edges) {
    const r = e.from === e.to ? null : reasonOf(e, fns);
    if (!r) continue;
    let s = sets.get(e.to); if (!s) sets.set(e.to, (s = new Set())); s.add(r);
  }
  const order = Object.keys(VIA_TEXT) as CallReason[];
  return new Map([...sets].map(([id, s]) => [id, order.filter((r) => s.has(r))]));
}
/** What a generated constructor runs (it has no code of its own to draw): its outgoing calls in the order Python makes them —
 *  default factories, validators, then `__post_init__` — each with its reason and the line of its first site (else the class's). */
export function generatedCalls(g: CodemapGraph, id: string): { to: string; reason: CallReason | null; line: number }[] {
  const fns = new Map(g.functions.map((f) => [f.id, f]));
  const fn = fns.get(id);
  if (!fn?.synthetic) return [];
  const rank = (r: CallReason | null) => (r === "default_factory" ? 0 : r === "validator" ? 1 : r === "post_init" ? 3 : 2);
  const seen = new Set<string>();
  const out: { to: string; reason: CallReason | null; line: number }[] = [];
  for (const e of g.edges) {
    if (e.from !== id || e.to === id || seen.has(e.to)) continue;
    seen.add(e.to);
    out.push({ to: e.to, reason: reasonOf(e, fns), line: e.sites[0]?.line ?? fn.start.line });
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.reason) - rank(b.x.reason) || a.i - b.i).map(({ x }) => x);
}
/** The number of fields a generated constructor takes, from its `detail` "(a, b, c)"; null for a written function or no detail. */
export function fieldCount(f: Pick<CodemapFunction, "synthetic" | "detail">): number | null {
  if (!f.synthetic || f.detail === null) return null;
  const inner = f.detail.trim().replace(/^\(/, "").replace(/\)$/, "");
  return inner.split(",").filter((x) => x.trim()).length;
}

// ── One level ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const byLine = (fns: Map<string, CodemapFunction>) => (a: string, b: string) => (fns.get(a)?.start.line ?? 0) - (fns.get(b)?.start.line ?? 0);
/** Hotspots (meaning by form): functions many others call. The bar is HOT_MIN callers; in a project with at least HOT_SAMPLE
 *  called functions it is the project's own top 5 % when that is higher. Twice the bar is level 2. */
export const HOT_MIN = 5;
const HOT_SAMPLE = 40;
export function hotspots(degree: ReadonlyMap<string, { callers: number }>): Map<string, 1 | 2> {
  const called = [...degree.values()].map((d) => d.callers).filter((c) => c > 0).sort((a, b) => a - b);
  const out = new Map<string, 1 | 2>();
  if (!called.length) return out;
  const bar = called.length < HOT_SAMPLE ? HOT_MIN : Math.max(HOT_MIN, called[Math.floor(called.length * 0.95)]);
  for (const [id, d] of degree) if (d.callers >= bar) out.set(id, d.callers >= 2 * bar ? 2 : 1);
  return out;
}
/** Entry points (meaning by form): routes and the functions an entry starts, and the files that hold one. */
export function entryMarks(g: CodemapGraph): { fns: Set<string>; files: Set<string>; endpoints: Map<string, string[]> } {
  const fns = new Set<string>(), files = new Set<string>();
  for (const f of g.functions) if (f.kind === "route") { fns.add(f.id); files.add(f.file); }
  for (const e of g.entries) { files.add(e.file); for (const t of e.targets) fns.add(t); }
  return { fns, files, endpoints: endpointsOf(g) };
}
/** The endpoints a function serves (its LABELS, "POST /indexes/{id}/fragen"): the HTTP entries that start it, in graph order. The
 *  endpoint is no box of its own: it is the label on its handler, where the dashed HTTP bridges of its callers end. */
export function endpointsOf(g: CodemapGraph): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of g.entries) {
    if (e.kind !== "http") continue;
    for (const t of e.targets) { let l = out.get(t); if (!l) out.set(t, (l = [])); if (!l.includes(e.label)) l.push(e.label); }
  }
  return out;
}
export const fnLabel = (f: CodemapFunction): string => (f.container ? `${f.container}.${f.name}` : f.name);

/** The nodes and arrows of one level of the (already filtered) graph. An unknown level is shown as the root. */
export function levelView(g: CodemapGraph, level0: string): LevelView {
  const kind0 = levelKind(g, level0);
  const level = kind0 ? level0 : "";
  const kind = kind0 ?? "folder";
  const fns = new Map(g.functions.map((f) => [f.id, f]));
  const fileOf = new Map(g.files.map((d) => [d.path, d]));
  const nodes = new Map<string, MapNode>();
  const blank = (key: string, k: NodeKind, label: string, path: string): MapNode => ({
    key, kind: k, label, path, rows: [], more: 0, fn: null, files: 0, functions: 0, language: null, enterable: false, saved: false, changed: 0, test: false,
  });
  // Which rows a file box shows (capped): a function beyond the cap ends at the box.
  const rowShown = new Set<string>();
  if (kind === "file") {
    const d = fileOf.get(level)!;
    for (const id of [...d.functions].sort(byLine(fns))) {
      const f = fns.get(id)!;
      nodes.set(id, { ...blank(id, "function", fnLabel(f), f.file), fn: id, saved: true, changed: f.change ? 1 : 0, language: d.language, test: d.test });
    }
  } else {
    for (const d of g.files) {
      if (!isUnder(d.path, level) || d.path === level) continue;
      const c = childOf(level, d.path);
      const changed = d.functions.filter((id) => fns.get(id)?.change).length;
      if (c === d.path) {
        const rows = [...d.functions].sort(byLine(fns));
        rows.slice(0, ROW_CAP).forEach((id) => rowShown.add(id));
        nodes.set(c, {
          ...blank(c, "file", baseOf(c), c), rows: rows.slice(0, ROW_CAP), more: Math.max(0, rows.length - ROW_CAP), files: 1, functions: rows.length,
          language: d.language, enterable: d.language !== null, saved: true, changed, test: d.test,
        });
      } else {
        const n = nodes.get(c) ?? { ...blank(c, "folder", baseOf(c), c), enterable: true, saved: true, test: true };
        n.files += 1;
        n.functions += d.functions.length;
        n.changed += changed;
        n.test = n.test && d.test; // a folder of tests only
        nodes.set(c, n);
      }
    }
  }
  // Where a function ends on this level.
  const base = kind === "file" ? parentOf(level) : level;
  const anchorOf = (id: string): Anchor | null => {
    const f = fns.get(id);
    if (!f) return null;
    if (kind === "file") {
      if (f.file === level) return { node: id, row: null };
    } else if (isUnder(f.file, level)) {
      const c = childOf(level, f.file);
      return { node: c, row: c === f.file && rowShown.has(id) ? id : null };
    }
    const top = isUnder(f.file, base) ? base : commonFolder(base, f.file);
    const c = childOf(top, f.file);
    const key = `out:${c}`;
    if (!nodes.has(key)) nodes.set(key, { ...blank(key, "outside", c, c), enterable: true, language: fileOf.get(c)?.language ?? null });
    return { node: key, row: null };
  };
  const fine = new Map<string, MapEdge>();
  const anchors = new Map<string, Anchor>();
  const add = (from: Anchor, to: Anchor, k: EdgeKind, implicit = false) => {
    const dashed = k === "callback" || k === "bridge";
    const key = fineKey(from, to, k);
    const e = fine.get(key);
    if (e) { e.count += 1; e.implicit = e.implicit && implicit; } else fine.set(key, { key, from, to, kind: k, count: 1, dashed, implicit });
  };
  const link = (fromId: string, toId: string, k: EdgeKind, implicit = false) => {
    if (fromId === toId) return;
    const a0 = fns.get(fromId), b0 = fns.get(toId);
    if (!a0 || !b0) return;
    // An arrow between two outside boxes says nothing about this level; decide before creating the boxes.
    const inLevel = (f: CodemapFunction) => (kind === "file" ? f.file === level : isUnder(f.file, level));
    if (!inLevel(a0) && !inLevel(b0)) return;
    const a = anchorOf(fromId)!, b = anchorOf(toId)!;
    anchors.set(fromId, a);
    anchors.set(toId, b);
    if (a.node === b.node && (a.row === null || b.row === null || a.row === b.row)) return; // inside one closed box
    add(a, b, k, implicit);
  };
  for (const e of g.edges) link(e.from, e.to, e.kind === "callback" ? "callback" : "call", e.via !== null);
  for (const b of g.bridges) link(b.from, b.to, "bridge");
  for (const x of g.external) {
    const a0 = fns.get(x.from);
    if (!a0 || !(kind === "file" ? a0.file === level : isUnder(a0.file, level))) continue;
    const key = `ext:${x.where}`;
    if (!nodes.has(key)) nodes.set(key, { ...blank(key, "external", x.where, x.where) });
    const a = anchorOf(x.from)!;
    add(a, { node: key, row: null }, "external");
  }
  const edges = [...fine.values()];
  // Bundled: per node pair, rows dropped; arrows inside one box fall out.
  const bundle = new Map<string, MapEdge>();
  for (const e of edges) {
    if (e.from.node === e.to.node) continue;
    const key = bundleKey(e.from, e.to);
    const b = bundle.get(key);
    if (b) { b.count += e.count; b.dashed = b.dashed && e.dashed; b.implicit = b.implicit && e.implicit; if (b.kind !== e.kind) b.kind = "call"; }
    else bundle.set(key, { key, from: { node: e.from.node, row: null }, to: { node: e.to.node, row: null }, kind: e.kind, count: e.count, dashed: e.dashed, implicit: e.implicit });
  }
  // Order: folders, files, function blocks by line, then outside and external (stable for the layout).
  const rank: Record<NodeKind, number> = { folder: 0, file: 1, function: 2, outside: 3, external: 4, entry: 5 };
  const list = [...nodes.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || (a.kind === "function" ? 0 : a.label.localeCompare(b.label)));
  return { level, kind, nodes: list, edges, bundled: [...bundle.values()], anchors };
}

/** The arrows that touch `key` (a node, or a function row inside a node): the highlight of a single click (E7). */
export function touching(edges: readonly MapEdge[], key: string): Set<string> {
  const hit = (a: Anchor) => a.node === key || a.row === key;
  return new Set(edges.filter((e) => hit(e.from) || hit(e.to)).map((e) => e.key));
}
/** How the map moves from one level to the next: into a box below ("in"), up to a level above ("out"), sideways ("jump"). */
export type LevelStep = "same" | "in" | "out" | "jump";
export function levelStep(prev: string, next: string): LevelStep {
  if (prev === next) return "same";
  if (isUnder(next, prev)) return "in";
  if (isUnder(prev, next)) return "out";
  return "jump";
}
/** What a hovered box touches: its arrows, and the boxes and rows at their other ends (itself included). The rest fades. */
export function neighbourhood(edges: readonly MapEdge[], key: string): { edges: Set<string>; nodes: Set<string> } {
  const lit = touching(edges, key);
  const nodes = new Set<string>([key]);
  for (const e of edges) if (lit.has(e.key)) for (const a of [e.from, e.to]) { nodes.add(a.node); if (a.row) nodes.add(a.row); }
  return { edges: lit, nodes };
}

// ── Search, focus, "go to open file" ──────────────────────────────────────────────────────────────────────────────────────────────
/** Where a jump lands: the level to show and the node or row to select. */
export type MapFocus = { level: string; select: string | null };
export type SearchHit = { kind: "function" | "file"; key: string; label: string; detail: string; focus: MapFocus };

/** A function or file by name (⌘F in the view). Ranked: exact name, name prefix, name contains, path contains; at most `limit`. */
export function searchMap(g: CodemapGraph, query: string, limit = 20): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const score = (name: string, path: string): number => {
    const n = name.toLowerCase();
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    if (n.includes(q)) return 2;
    return path.toLowerCase().includes(q) ? 3 : -1;
  };
  const hits: (SearchHit & { s: number })[] = [];
  for (const f of g.functions) {
    const s = Math.min(...[score(f.name, ""), score(fnLabel(f), f.file)].filter((x) => x >= 0), 9);
    if (s === 9) continue;
    hits.push({ kind: "function", key: f.id, label: fnLabel(f), detail: `${f.file}:${f.start.line + 1}`, focus: fileFocus(g, f.file, f.id), s });
  }
  for (const d of g.files) {
    const s = score(baseOf(d.path), d.path);
    if (s < 0) continue;
    hits.push({ kind: "file", key: d.path, label: baseOf(d.path), detail: d.path, focus: { level: parentOf(d.path), select: d.path }, s: s + 0.5 });
  }
  return hits.sort((a, b) => a.s - b.s || a.label.length - b.label.length || a.label.localeCompare(b.label)).slice(0, limit).map(({ s: _s, ...h }) => h);
}

/** The focus for a function by id (the lists of the view: unused, impact, agent changes); null if the map does not know it. */
export function focusOn(g: CodemapGraph, id: string): MapFocus | null {
  const f = g.functions.find((x) => x.id === id);
  return f ? fileFocus(g, f.file, id) : null;
}

/** The focus for a function or a file: a file with a language is entered (its functions as blocks), another one is selected in its folder. */
function fileFocus(g: CodemapGraph, path: string, select: string | null): MapFocus {
  const d = g.files.find((x) => x.path === path);
  if (!d || d.language === null) return { level: parentOf(path), select: path };
  return { level: path, select };
}

/** "Go to open file": the file of the editor tab; null if the map does not know it. */
export function openFileFocus(g: CodemapGraph, path: string): MapFocus | null {
  return g.files.some((d) => d.path === path) ? fileFocus(g, path, null) : null;
}

/** "Show on code map" (editor context menu, slice 4): the innermost function of `path` whose range holds `line`; without one the file. */
export function focusAt(g: CodemapGraph, path: string, line: number): MapFocus | null {
  if (!g.files.some((d) => d.path === path)) return null;
  let best: CodemapFunction | null = null;
  for (const f of g.functions) {
    if (f.file !== path || line < f.start.line || line > f.end.line) continue;
    if (!best || f.end.line - f.start.line < best.end.line - best.start.line) best = f;
  }
  return fileFocus(g, path, best?.id ?? null);
}

// ── Live (E12) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The keys that changed from `old` to `fresh`: new ids or functions with another size, signature or mark (a function that only moved
 *  because lines were inserted above keeps its id and does not glow), plus their files
 *  and every folder above (a box that contains them glows too). The first graph (old null) glows nothing. */
export function changedKeys(old: CodemapGraph | null, fresh: CodemapGraph): Set<string> {
  const out = new Set<string>();
  if (!old) return out;
  const before = new Map(old.functions.map((f) => [f.id, f]));
  for (const f of fresh.functions) {
    const o = before.get(f.id);
    if (o && o.lines === f.lines && o.detail === f.detail && o.change === f.change) continue;
    out.add(f.id);
    for (const p of levelTrail(f.file)) if (p) out.add(p);
  }
  return out;
}

// ── The entry-points view (spec Fassung 3, N1–N8) ────────────────────────────────────────────────────────────────────────────────
//   - SEEDS are the entry points of the graph (routes, programs, scheduled) plus the OTHER ROOTS: functions no one calls (no call,
//     callback or bridge ends at them) that no entry starts. Each group opens and closes as a whole; roots start closed.
//   - An entry is a node of its own (`entry:<key>`) with an arrow to every function it starts; a root is its own function block.
//     An HTTP entry is NO node: its handler is the seed and carries the endpoint as its label (`endpointsOf`); left of it stand
//     the functions that call it over the HTTP bridge (dashed, one arrow, straight into the handler). An HTTP entry whose handler
//     is not in the graph stays a node of its own. From the started functions on, every
//     callee is followed to the end (calls, callbacks, bridges into other repos); a cycle draws its arrow back. Every function
//     appears ONCE, chains that meet share it. External calls become grey end blocks with the toggle.
//   - BANDS: one per top folder of the project (the code repos of a project, or the top folders of a single repo), in the order of
//     their first node; external blocks in a band of their own.
//   - "Changed only" keeps the entries whose chain reaches a changed or new function.
//   - chain(key): an entry or a root → everything it reaches and its bridge callers; a function (an HTTP handler too) → every chain through it: what it
//     reaches and everything that reaches it, up to the entries.
export type EntryGroup = CodemapEntryKind | "roots";
export const ENTRY_GROUPS: readonly EntryGroup[] = ["http", "page", "main", "hook", "tool", "scheduled", "roots"];
export const DEFAULT_ENTRY_GROUPS: Readonly<Record<EntryGroup, boolean>> = { http: true, page: true, main: true, hook: true, tool: true, scheduled: true, roots: false };
// a start the framework, a scheduler or a language model makes is recognised, not proven: its arrow is dashed (spec N2)
const INDIRECT_START: ReadonlySet<EntryGroup> = new Set<EntryGroup>(["scheduled", "hook", "tool"]);
export const EXTERNAL_BAND = "\u0000external";
export type EntriesModel = { view: LevelView; counts: Record<EntryGroup, number> };
export const bandOf = (file: string): string => (file.includes("/") ? file.slice(0, file.indexOf("/")) : "");

type Seed = { key: string; group: EntryGroup; node: string; targets: string[]; label: string; file: string; line: number };

export function entriesSeeds(g: CodemapGraph): Seed[] {
  const called = new Set<string>();
  for (const e of g.edges) if (e.from !== e.to) called.add(e.to);
  for (const b of g.bridges) called.add(b.to);
  const started = new Set(g.entries.flatMap((e) => e.targets));
  const seeds: Seed[] = g.entries.map((e) => ({ key: e.key, group: e.kind, node: `entry:${e.key}`, targets: e.targets, label: e.label, file: e.file, line: e.line }));
  for (const f of g.functions) if (!called.has(f.id) && !started.has(f.id)) seeds.push({ key: `root:${f.id}`, group: "roots", node: f.id, targets: [f.id], label: fnLabel(f), file: f.file, line: f.start.line });
  return seeds;
}

/** `g` is filtered by tests and external code only (changed-only is applied here, on whole chains). */
export function entriesView(g: CodemapGraph, open: Readonly<Record<EntryGroup, boolean>>, f: CodemapFilters): EntriesModel {
  const fns = new Map(g.functions.map((x) => [x.id, x]));
  const out = new Map<string, { to: string; kind: EdgeKind; implicit: boolean }[]>();
  const push = (from: string, to: string, kind: EdgeKind, implicit = false) => {
    if (from === to) return;
    let l = out.get(from); if (!l) out.set(from, (l = []));
    const x = l.find((y) => y.to === to && y.kind === kind);
    if (x) x.implicit = x.implicit && implicit; else l.push({ to, kind, implicit });
  };
  for (const e of g.edges) push(e.from, e.to, e.kind === "callback" ? "callback" : "call", e.via !== null);
  for (const b of g.bridges) push(b.from, b.to, "bridge");
  const reach = (start: string[]): string[] => {
    const seen = new Set<string>(), order: string[] = [];
    const queue = start.filter((x) => fns.has(x));
    for (const x of queue) seen.add(x);
    for (let i = 0; i < queue.length; i++) { order.push(queue[i]); for (const { to } of out.get(queue[i]) ?? []) if (!seen.has(to) && fns.has(to)) { seen.add(to); queue.push(to); } }
    return order;
  };
  let seeds = entriesSeeds(g);
  const counts: Record<EntryGroup, number> = { http: 0, page: 0, main: 0, hook: 0, tool: 0, scheduled: 0, roots: 0 };
  if (f.changedOnly) {
    // one walk backwards from the changed functions: everything that reaches a change (instead of a walk per seed)
    const back = new Map<string, string[]>();
    for (const [from, list] of out) for (const { to } of list) { let l = back.get(to); if (!l) back.set(to, (l = [])); l.push(from); }
    const hits = new Set(g.changed.ok ? g.functions.filter((x) => x.change).map((x) => x.id) : []);
    const queue = [...hits];
    for (let i = 0; i < queue.length; i++) for (const p of back.get(queue[i]) ?? []) if (!hits.has(p)) { hits.add(p); queue.push(p); }
    seeds = seeds.filter((sd) => sd.targets.some((id) => hits.has(id)));
  }
  for (const sd of seeds) counts[sd.group] += 1;
  const shown = seeds.filter((sd) => open[sd.group]);

  const nodes = new Map<string, MapNode>();
  const blank = (key: string, k: NodeKind, label: string, path: string): MapNode => ({
    key, kind: k, label, path, rows: [], more: 0, fn: null, files: 0, functions: 0, language: null, enterable: false, saved: false, changed: 0, test: false,
  });
  const fileOf = new Map(g.files.map((z) => [z.path, z]));
  const fnNode = (id: string) => {
    if (nodes.has(id)) return;
    const x = fns.get(id)!;
    const d = fileOf.get(x.file);
    nodes.set(id, { ...blank(id, "function", fnLabel(x), x.file), fn: id, saved: true, changed: x.change ? 1 : 0, language: d?.language ?? null, test: d?.test ?? false });
  };
  const fine = new Map<string, MapEdge>();
  const add = (from: string, to: string, k: EdgeKind, implicit = false) => {
    const key = `${from}\u0000${to}\u0000${k}`;
    if (!fine.has(key)) fine.set(key, { key, from: { node: from, row: null }, to: { node: to, row: null }, kind: k, count: 1, dashed: k === "callback" || k === "bridge", implicit });
  };
  const byTarget = new Map<string, string[]>();
  for (const b of g.bridges) { let l = byTarget.get(b.to); if (!l) byTarget.set(b.to, (l = [])); if (!l.includes(b.from)) l.push(b.from); }
  for (const sd of shown) {
    if (sd.group === "http" && sd.targets.some((t) => fns.has(t))) {
      for (const t of sd.targets) if (fns.has(t)) { fnNode(t); for (const c of byTarget.get(t) ?? []) if (fns.has(c)) { fnNode(c); add(c, t, "bridge"); } }
      continue;
    }
    if (sd.group !== "roots") {
      nodes.set(sd.node, { ...blank(sd.node, "entry", sd.label, sd.file), entry: sd.group, line: sd.line });
      for (const t of sd.targets) if (fns.has(t)) { fnNode(t); add(sd.node, t, INDIRECT_START.has(sd.group) ? "callback" : "call"); }
    }
  }
  const reached = reach(shown.flatMap((sd) => sd.targets));
  const reachedSet = new Set(reached);
  for (const id of reached) fnNode(id);
  for (const id of reached) for (const { to, kind, implicit } of out.get(id) ?? []) if (nodes.has(to)) add(id, to, kind, implicit);
  // a bridge call from a caller node that is not itself in a chain still reaches its entry (above); its own callees are not followed
  if (f.external) {
    for (const x of g.external) {
      if (!reachedSet.has(x.from)) continue;
      const key = `ext:${x.where}`;
      if (!nodes.has(key)) nodes.set(key, blank(key, "external", x.where, x.where));
      add(x.from, key, "external");
    }
  }
  const edges = [...fine.values()];
  const band = new Map<string, string>();
  for (const n of nodes.values()) band.set(n.key, n.kind === "external" ? EXTERNAL_BAND : bandOf(n.path));
  // chain highlight
  const fwd = new Map<string, MapEdge[]>(), bwd = new Map<string, MapEdge[]>();
  for (const e of edges) {
    let a = fwd.get(e.from.node); if (!a) fwd.set(e.from.node, (a = [])); a.push(e);
    let b = bwd.get(e.to.node); if (!b) bwd.set(e.to.node, (b = [])); b.push(e);
  }
  const walk = (start: string, dir: Map<string, MapEdge[]>, side: "to" | "from", nodesOut: Set<string>, edgesOut: Set<string>) => {
    const queue = [start];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      for (const e of dir.get(queue[i]) ?? []) {
        edgesOut.add(e.key);
        const n = e[side].node;
        nodesOut.add(n);
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
  };
  const chain = (key: string) => {
    const ns = new Set<string>([key]), es = new Set<string>();
    const n = nodes.get(key);
    if (!n) return { nodes: ns, edges: es };
    walk(key, fwd, "to", ns, es);
    const seed = n.kind === "entry" || shown.some((sd) => sd.group === "roots" && sd.node === key);
    if (seed) { for (const e of bwd.get(key) ?? []) if (e.kind === "bridge") { es.add(e.key); ns.add(e.from.node); } }
    else walk(key, bwd, "from", ns, es);
    return { nodes: ns, edges: es };
  };
  const list = [...nodes.values()];
  const bandOrder = [...new Set(list.map((n) => band.get(n.key)!))];
  return { view: { level: "@entries", kind: "file", nodes: list, edges, bundled: edges, chain, bandOf: band, bandOrder }, counts };
}

// ── The lists of the view: unused, what depends on a function, what the agent changed ────────────────────────────────────────────
/** The "unused?" candidates (unusedSet) per file: files by path, functions by line within. */
export function unusedList(g: CodemapGraph, unused: ReadonlySet<string>): { file: string; fns: string[] }[] {
  const per = new Map<string, CodemapFunction[]>();
  for (const f of g.functions) {
    if (!unused.has(f.id)) continue;
    let l = per.get(f.file); if (!l) per.set(f.file, (l = [])); l.push(f);
  }
  return [...per].sort(([a], [b]) => a.localeCompare(b)).map(([file, fs]) => ({ file, fns: fs.sort((a, b) => a.start.line - b.start.line).map((f) => f.id) }));
}

// What depends on a function, a file or a folder (the IMPACT): every function that calls into it, directly (depth 1) or through
// others (depth n), over calls, callbacks, HTTP bridges and constructions of its classes (their generated constructors); the entry points that start one of them
// (the graph's entries, routes, and the roots no one calls), each with its CHAIN: the started function first, the target last.
export type ImpactEntry = { key: string; kind: EntryGroup | "route"; label: string; file: string; line: number; chain: string[] };
export type Impact = {
  key: string;
  /** Every function in the impact and its depth: the target's own functions 0, their callers 1, and so on. */
  depth: Map<string, number>;
  /** Per depth from 1: how many functions and files. */
  levels: { depth: number; functions: number; files: number }[];
  /** The functions and files that depend on the target (depth ≥ 1). */
  functions: number;
  files: number;
  /** The files of every function in the impact (the target's included): the boxes that light up. */
  touched: Set<string>;
  /** The function links inside the impact (caller → callee, the callee in the impact) as the map draws them. */
  links: { from: string; to: string; kind: EdgeKind }[];
  entries: ImpactEntry[];
};
const IMPACT_ORDER: readonly (EntryGroup | "route")[] = ["http", "route", "page", "main", "hook", "tool", "scheduled", "roots"];

/** `key`: a function id, or a file or folder path (its functions). Null when the graph knows no function under it. */
export function impactOf(g: CodemapGraph, key: string): Impact | null {
  const fns = new Map(g.functions.map((f) => [f.id, f]));
  const seeds = fns.has(key) ? [key] : g.functions.filter((f) => isUnder(f.file, key)).map((f) => f.id);
  if (!seeds.length) return null;
  const callers = new Map<string, { from: string; kind: EdgeKind }[]>();
  const add = (to: string, from: string, kind: EdgeKind) => { let l = callers.get(to); if (!l) callers.set(to, (l = [])); l.push({ from, kind }); };
  for (const e of g.edges) if (e.from !== e.to) add(e.to, e.from, e.kind === "callback" ? "callback" : "call");
  for (const b of g.bridges) add(b.to, b.from, "bridge");
  // a class without a constructor of its own has a generated one (spec 2026-12-16) in its file: an ordinary function here
  const depth = new Map<string, number>(), next = new Map<string, string>();
  const queue = [...seeds];
  for (const id of queue) depth.set(id, 0);
  const links: Impact["links"] = [];
  for (let i = 0; i < queue.length; i++) {
    const x = queue[i];
    for (const { from, kind } of callers.get(x) ?? []) {
      if (!fns.has(from)) continue;
      links.push({ from, to: x, kind });
      if (depth.has(from)) continue;
      depth.set(from, depth.get(x)! + 1);
      next.set(from, x);
      queue.push(from);
    }
  }
  const chainOf = (id: string): string[] => { const out = [id]; for (let x = next.get(id); x !== undefined && fns.has(x); x = next.get(x)) out.push(x); return out; };
  const per = new Map<number, { functions: number; files: Set<string> }>();
  const touched = new Set<string>(), files = new Set<string>();
  for (const [id, d] of depth) {
    const f = fns.get(id)!;
    touched.add(f.file);
    if (d === 0) continue;
    files.add(f.file);
    let p = per.get(d); if (!p) per.set(d, (p = { functions: 0, files: new Set() }));
    p.functions += 1;
    p.files.add(f.file);
  }
  const entries: ImpactEntry[] = [];
  const started = new Set<string>();
  for (const e of g.entries) {
    for (const t of e.targets) started.add(t);
    const hit = e.targets.filter((t) => depth.has(t)).sort((a, b) => depth.get(a)! - depth.get(b)!)[0];
    if (hit) entries.push({ key: e.key, kind: e.kind, label: e.label, file: e.file, line: e.line, chain: chainOf(hit) });
  }
  const called = new Set<string>();
  for (const e of g.edges) if (e.from !== e.to) called.add(e.to);
  for (const b of g.bridges) called.add(b.to);
  for (const [id, d] of depth) {
    const f = fns.get(id)!;
    if (started.has(id)) continue;
    if (f.kind === "route") entries.push({ key: `route:${id}`, kind: "route", label: fnLabel(f), file: f.file, line: f.start.line, chain: chainOf(id) });
    else if (d > 0 && !called.has(id)) entries.push({ key: `root:${id}`, kind: "roots", label: fnLabel(f), file: f.file, line: f.start.line, chain: chainOf(id) });
  }
  entries.sort((a, b) => IMPACT_ORDER.indexOf(a.kind) - IMPACT_ORDER.indexOf(b.kind) || a.chain.length - b.chain.length || a.label.localeCompare(b.label));
  const levels = [...per].sort(([a], [b]) => a - b).map(([d, p]) => ({ depth: d, functions: p.functions, files: p.files.size }));
  return { key, depth, levels, functions: depth.size - seeds.length, files: files.size, touched, links, entries };
}

/** What of a level the impact lights: the boxes, rows and blocks holding one of its functions, the entries that start one, and the
 *  arrows its links run on (fine and bundled keys; in the entry-points view every function is a node, so an arrow between two lit
 *  nodes is one of its links). */
export function impactLit(view: LevelView, imp: Impact): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>(), edges = new Set<string>();
  const entryKeys = new Set(imp.entries.map((e) => `entry:${e.key}`));
  for (const n of view.nodes) {
    if (n.fn ? imp.depth.has(n.fn) : n.kind === "entry" ? entryKeys.has(n.key) : n.kind !== "external" && [...imp.touched].some((f) => isUnder(f, n.path))) nodes.add(n.key);
    for (const r of n.rows) if (imp.depth.has(r)) nodes.add(r);
  }
  if (view.anchors) {
    for (const l of imp.links) {
      const a = view.anchors.get(l.from), b = view.anchors.get(l.to);
      if (!a || !b) continue;
      edges.add(fineKey(a, b, l.kind));
      edges.add(bundleKey(a, b));
    }
  } else for (const e of view.edges) if (nodes.has(e.from.node) && nodes.has(e.to.node)) edges.add(e.key);
  return { nodes, edges };
}

/** A file an agent tool wrote (relative to the project) and WHERE in the chat: the place (the history's bubble index). */
export type AgentWrite = { path: string; at: number };
export type AgentMarks = {
  /** Functions with a change mark in a file the agent wrote → the places, ascending. */
  fns: Map<string, number[]>;
  /** Every file of the map the agent wrote → the places, ascending. */
  files: Map<string, number[]>;
  /** Per file (by path): its marked functions (by line; none = the file itself carries the mark) and the places. */
  list: { file: string; fns: string[]; at: number[] }[];
};
/** Which functions the agent of a chat touched: in each file it wrote, the functions the graph marks as changed; a written file
 *  without one is marked as a whole. Files the map does not know drop. */
export function agentMarks(g: CodemapGraph, writes: readonly AgentWrite[]): AgentMarks {
  const known = new Map(g.files.map((d) => [d.path, d]));
  const at = new Map<string, Set<number>>();
  for (const w of writes) { if (!known.has(w.path)) continue; let s = at.get(w.path); if (!s) at.set(w.path, (s = new Set())); s.add(w.at); }
  const byId = new Map(g.functions.map((f) => [f.id, f]));
  const fns = new Map<string, number[]>(), files = new Map<string, number[]>();
  const list: AgentMarks["list"] = [];
  for (const [path, s] of [...at].sort(([a], [b]) => a.localeCompare(b))) {
    const places = [...s].sort((a, b) => a - b);
    files.set(path, places);
    const marked = g.changed.ok ? known.get(path)!.functions.filter((id) => byId.get(id)?.change).sort((a, b) => byId.get(a)!.start.line - byId.get(b)!.start.line) : [];
    for (const id of marked) fns.set(id, places);
    list.push({ file: path, fns: marked, at: places });
  }
  return { fns, files, list };
}
