// The code map's seam to the backend (spec "Codekarte", contract server <-> web): three routes under the project's code prefix, next to
// the language-service routes and BEFORE the generic `/lsp/<action>` branch, each for the chat's instance (`?instance=` like the other
// `/lsp/*` calls):
//
//   POST <apiBase>/lsp/codemap/status  {}                          -> { state, done, total, version, reason? }
//        Asking wakes the index and keeps it "wanted" for about a minute; without a question no index runs.
//   POST <apiBase>/lsp/codemap/graph   { tests }                   -> { version, root, files, functions, edges, external, bridges, changed }
//   POST <apiBase>/lsp/codemap/layout  { get: true }               -> { positions, last? }
//                                      { set: { positions?, last? } }
//
// This is the ONE place that knows paths and shapes: every response goes through a `norm*` function with a default per field (a missing
// number is `null`, never 0; an entry without its identity drops out), so a small deviation of the server is a fix in this file.
// A leaf in lib/api: it imports only `./core.js` (web/test/codemap.test.mjs compiles it alone and binds the paths to the spec).
import { api } from "./core.js";

// ── Contract (mirrored from the spec) ─────────────────────────────────────────────────────────────────────────────────────────────
export const CODEMAP_ACTIONS = ["status", "graph", "layout"] as const;
export type CodemapAction = (typeof CODEMAP_ACTIONS)[number];
export const CODEMAP_STATES = ["idle", "indexing", "paused", "ready", "unavailable"] as const;
export type CodemapState = (typeof CODEMAP_STATES)[number];
export const CODEMAP_LANGUAGES = ["typescript", "javascript", "python"] as const;
export type CodemapLanguage = (typeof CODEMAP_LANGUAGES)[number];
export const CODEMAP_KINDS = ["function", "method", "route"] as const;
export type CodemapKind = (typeof CODEMAP_KINDS)[number];
export const CODEMAP_EDGE_KINDS = ["call", "callback"] as const;
export type CodemapEdgeKind = (typeof CODEMAP_EDGE_KINDS)[number];
export const CODEMAP_CHANGES = ["new", "changed"] as const;
export type CodemapChange = (typeof CODEMAP_CHANGES)[number];
/** How often the view asks `status` while it is visible (spec: every 3 s). */
export const CODEMAP_POLL_MS = 3000;

export type CodemapTarget = { apiBase: string; instance: string | null };
/** 0-based like LSP. */
export type CodemapPos = { line: number; character: number };

export type CodemapStatus = { state: CodemapState; done: number | null; total: number | null; version: number | null; reason: string | null };

export type CodemapFile = { path: string; language: CodemapLanguage | null; test: boolean; functions: string[] };
export type CodemapFunction = {
  /** `<file>#<container.>name@<startLine>` */
  id: string;
  file: string;
  name: string;
  container: string | null;
  kind: CodemapKind;
  exported: boolean;
  start: CodemapPos;
  end: CodemapPos;
  selection: CodemapPos;
  lines: number;
  detail: string | null;
  change: CodemapChange | null;
};
export type CodemapEdge = { from: string; to: string; kind: CodemapEdgeKind; sites: CodemapPos[] };
export type CodemapExternal = { from: string; name: string; where: string; sites: CodemapPos[] };
export type CodemapBridge = { from: string; to: string; method: string | null; path: string };
export type CodemapGraph = {
  version: number | null;
  root: string;
  files: CodemapFile[];
  functions: CodemapFunction[];
  edges: CodemapEdge[];
  external: CodemapExternal[];
  bridges: CodemapBridge[];
  /** The base the change marks are computed against, and whether that worked (`ok: false`: no marks, not "nothing changed"). */
  changed: { base: string | null; ok: boolean };
};
export type CodemapLayout = { positions: Record<string, { x: number; y: number }>; last: string | null };

// ── Normalisers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
const oneOf = <T extends string>(list: readonly T[], x: unknown): T | null => (typeof x === "string" && (list as readonly string[]).includes(x) ? (x as T) : null);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const pos = (x: unknown): CodemapPos | null => {
  if (!isObj(x)) return null;
  const line = num(x.line), character = num(x.character);
  return line === null || line < 0 ? null : { line, character: character !== null && character >= 0 ? character : 0 };
};
const sites = (x: unknown): CodemapPos[] => arr(x).map(pos).filter((p): p is CodemapPos => p !== null);

export function normCodemapStatus(raw: unknown): CodemapStatus {
  const o = isObj(raw) ? raw : {};
  // An unknown state is "unavailable" with the server's word as the reason, never a made-up "ready".
  const state = oneOf(CODEMAP_STATES, o.state);
  return {
    state: state ?? "unavailable",
    done: num(o.done),
    total: num(o.total),
    version: num(o.version),
    reason: str(o.reason) ?? (state ? null : typeof o.state === "string" ? o.state : null),
  };
}

function normFunction(x: unknown): CodemapFunction | null {
  if (!isObj(x)) return null;
  const id = str(x.id), file = str(x.file), name = str(x.name), start = pos(x.start);
  if (!id || !file || !name || !start) return null;
  const end = pos(x.end) ?? start;
  return {
    id, file, name, start, end,
    container: str(x.container),
    kind: oneOf(CODEMAP_KINDS, x.kind) ?? "function",
    exported: x.exported === true,
    selection: pos(x.selection) ?? start,
    lines: num(x.lines) ?? end.line - start.line + 1,
    detail: str(x.detail),
    change: oneOf(CODEMAP_CHANGES, x.change),
  };
}

export function normCodemapGraph(raw: unknown): CodemapGraph {
  const o = isObj(raw) ? raw : {};
  const functions = arr(o.functions).map(normFunction).filter((f): f is CodemapFunction => f !== null);
  const ids = new Set(functions.map((f) => f.id));
  const files: CodemapFile[] = [];
  const seen = new Set<string>();
  for (const x of arr(o.files)) {
    if (!isObj(x)) continue;
    const path = str(x.path);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, language: oneOf(CODEMAP_LANGUAGES, x.language), test: x.test === true, functions: arr(x.functions).filter((f): f is string => typeof f === "string" && ids.has(f)) });
  }
  // A function whose file is missing from `files` still belongs to a file box (the file is derived, not dropped).
  for (const f of functions) {
    if (seen.has(f.file)) continue;
    seen.add(f.file);
    files.push({ path: f.file, language: null, test: false, functions: [] });
  }
  const byFile = new Map(files.map((f) => [f.path, f]));
  for (const f of functions) { const d = byFile.get(f.file)!; if (!d.functions.includes(f.id)) d.functions.push(f.id); }
  const edges: CodemapEdge[] = [];
  for (const x of arr(o.edges)) {
    if (!isObj(x)) continue;
    const from = str(x.from), to = str(x.to);
    if (!from || !to || !ids.has(from) || !ids.has(to)) continue;
    edges.push({ from, to, kind: oneOf(CODEMAP_EDGE_KINDS, x.kind) ?? "call", sites: sites(x.sites) });
  }
  const external: CodemapExternal[] = [];
  for (const x of arr(o.external)) {
    if (!isObj(x)) continue;
    const from = str(x.from), name = str(x.name);
    if (!from || !name || !ids.has(from)) continue;
    external.push({ from, name, where: str(x.where) ?? name, sites: sites(x.sites) });
  }
  const bridges: CodemapBridge[] = [];
  for (const x of arr(o.bridges)) {
    if (!isObj(x)) continue;
    const from = str(x.from), to = str(x.to);
    if (!from || !to || !ids.has(from) || !ids.has(to)) continue;
    bridges.push({ from, to, method: str(x.method), path: str(x.path) ?? "" });
  }
  const ch = isObj(o.changed) ? o.changed : {};
  return { version: num(o.version), root: typeof o.root === "string" ? o.root : "", files, functions, edges, external, bridges, changed: { base: str(ch.base), ok: ch.ok === true } };
}

export function normCodemapLayout(raw: unknown): CodemapLayout {
  const o = isObj(raw) ? raw : {};
  const positions: CodemapLayout["positions"] = {};
  if (isObj(o.positions)) {
    for (const [k, v] of Object.entries(o.positions)) {
      if (!isObj(v)) continue;
      const x = num(v.x), y = num(v.y);
      if (x !== null && y !== null) positions[k] = { x, y };
    }
  }
  return { positions, last: typeof o.last === "string" ? o.last : null };
}

// ── Calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CodemapTransport = <T = unknown>(url: string, opts?: RequestInit) => Promise<T>;
let transport: CodemapTransport = api;
/** Tests only: replace the way to the server (null = `api` again). */
export function setCodemapTransport(t: CodemapTransport | null): void { transport = t ?? api; }

const withInstance = (url: string, instance: string | null): string =>
  instance ? `${url}${url.includes("?") ? "&" : "?"}instance=${encodeURIComponent(instance)}` : url;
export const codemapPath = (target: CodemapTarget, action: CodemapAction): string => withInstance(`${target.apiBase}/lsp/codemap/${action}`, target.instance);
const post = <T,>(target: CodemapTarget, action: CodemapAction, body: Record<string, unknown>): Promise<T> =>
  transport<T>(codemapPath(target, action), { method: "POST", body: JSON.stringify(body) });

/** Body of `graph`: `tests` always present (a missing field is no statement). */
export type CodemapGraphBody = { tests: boolean };
/** Body of a layout write: what is given is stored; `positions` is the whole map of the project (it replaces the stored one). */
export type CodemapLayoutSet = { positions?: CodemapLayout["positions"]; last?: string };

export async function codemapStatus(target: CodemapTarget): Promise<CodemapStatus> {
  return normCodemapStatus(await post(target, "status", {}));
}
export async function codemapGraph(target: CodemapTarget, body: CodemapGraphBody): Promise<CodemapGraph> {
  return normCodemapGraph(await post(target, "graph", { tests: body.tests }));
}
export async function codemapLayoutGet(target: CodemapTarget): Promise<CodemapLayout> {
  return normCodemapLayout(await post(target, "layout", { get: true }));
}
export async function codemapLayoutSet(target: CodemapTarget, set: CodemapLayoutSet): Promise<void> {
  await post(target, "layout", { set });
}
/** The text of a file for the flow diagram: the same route the editor reads with (`GET <apiBase>/files/read`). */
export async function codemapSource(target: CodemapTarget, path: string): Promise<string> {
  const r = await transport<{ content?: unknown }>(withInstance(`${target.apiBase}/files/read?path=${encodeURIComponent(path)}`, target.instance));
  if (typeof r?.content !== "string") throw new Error("The file has no text content.");
  return r.content;
}
