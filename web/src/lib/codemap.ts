// The code map as pure calculations (spec "Codekarte", slices 2 and 4): what one LEVEL of the map shows, how the toggles filter the
// graph, which functions are "unused?", where a search hit or a focus request lands, and which blocks changed between two graphs.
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
import type { CodemapGraph, CodemapFunction, CodemapLanguage } from "./api/codemap.js";

export type CodemapFilters = { tests: boolean; external: boolean; changedOnly: boolean };
export const DEFAULT_FILTERS: CodemapFilters = { tests: false, external: false, changedOnly: false };
/** How many function rows a file box shows; the rest is one "+n more" row and their arrows end at the box. */
export const ROW_CAP = 24;

export type NodeKind = "folder" | "file" | "function" | "outside" | "external";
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
};
export type Anchor = { node: string; row: string | null };
export type EdgeKind = "call" | "callback" | "bridge" | "external";
export type MapEdge = { key: string; from: Anchor; to: Anchor; kind: EdgeKind; count: number; dashed: boolean };
export type LevelView = { level: string; kind: "folder" | "file"; nodes: MapNode[]; edges: MapEdge[]; bundled: MapEdge[] };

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
 * E15: the functions that look unused: not exported, not a route (an entry point), and no caller: no call or callback edge and no
 * HTTP bridge ends at them. Computed on the graph as delivered (callers in tests count when tests are in the graph).
 */
export function unusedSet(g: CodemapGraph): Set<string> {
  const called = new Set<string>();
  for (const e of g.edges) if (e.from !== e.to) called.add(e.to);
  for (const b of g.bridges) called.add(b.to);
  return new Set(g.functions.filter((x) => !x.exported && x.kind !== "route" && !called.has(x.id)).map((x) => x.id));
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

// ── One level ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const byLine = (fns: Map<string, CodemapFunction>) => (a: string, b: string) => (fns.get(a)?.start.line ?? 0) - (fns.get(b)?.start.line ?? 0);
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
  const add = (from: Anchor, to: Anchor, k: EdgeKind) => {
    const dashed = k === "callback" || k === "bridge";
    const key = `${from.node}\u0000${from.row ?? ""}\u0000${to.node}\u0000${to.row ?? ""}\u0000${k}`;
    const e = fine.get(key);
    if (e) e.count += 1; else fine.set(key, { key, from, to, kind: k, count: 1, dashed });
  };
  const link = (fromId: string, toId: string, k: EdgeKind) => {
    if (fromId === toId) return;
    const a0 = fns.get(fromId), b0 = fns.get(toId);
    if (!a0 || !b0) return;
    // An arrow between two outside boxes says nothing about this level; decide before creating the boxes.
    const inLevel = (f: CodemapFunction) => (kind === "file" ? f.file === level : isUnder(f.file, level));
    if (!inLevel(a0) && !inLevel(b0)) return;
    const a = anchorOf(fromId)!, b = anchorOf(toId)!;
    if (a.node === b.node && (a.row === null || b.row === null || a.row === b.row)) return; // inside one closed box
    add(a, b, k);
  };
  for (const e of g.edges) link(e.from, e.to, e.kind === "callback" ? "callback" : "call");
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
    const key = `${e.from.node}\u0000${e.to.node}`;
    const b = bundle.get(key);
    if (b) { b.count += e.count; b.dashed = b.dashed && e.dashed; if (b.kind !== e.kind) b.kind = "call"; }
    else bundle.set(key, { key, from: { node: e.from.node, row: null }, to: { node: e.to.node, row: null }, kind: e.kind, count: e.count, dashed: e.dashed });
  }
  // Order: folders, files, function blocks by line, then outside and external (stable for the layout).
  const rank: Record<NodeKind, number> = { folder: 0, file: 1, function: 2, outside: 3, external: 4 };
  const list = [...nodes.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || (a.kind === "function" ? 0 : a.label.localeCompare(b.label)));
  return { level, kind, nodes: list, edges, bundled: [...bundle.values()] };
}

/** The arrows that touch `key` (a node, or a function row inside a node): the highlight of a single click (E7). */
export function touching(edges: readonly MapEdge[], key: string): Set<string> {
  const hit = (a: Anchor) => a.node === key || a.row === key;
  return new Set(edges.filter((e) => hit(e.from) || hit(e.to)).map((e) => e.key));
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
