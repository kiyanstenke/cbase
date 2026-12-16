// The code map's seam to the backend (spec "Codekarte", contract server <-> web, version 2): three routes under the project's code
// prefix, next to the language-service routes and BEFORE the generic `/lsp/<action>` branch, each for the chat's instance (`?instance=`
// like the other `/lsp/*` calls):
//
//   POST <apiBase>/lsp/codemap/status  {}             -> { state, done, total, version, reason?, languages?, clipped? }
//        Asking wakes the index and keeps it "wanted" for about a minute; without a question no index runs. `state` is "unavailable"
//        only if NO language works; a single missing language server shows in `languages[<language>] = { state, reason? }`.
//                                      { wait: { state, reason, version, done, total } } -> the same, as a LONG-POLL: the server holds
//        the answer until one of these differs from what the client last saw, at most CODEMAP_HOLD_MS (under the idle limits of the
//        gateway and Cloudflare); while held the index stays wanted. Aborting the request (`signal`) ends the hold on the server.
//   POST <apiBase>/lsp/codemap/graph   { tests }      -> { version, root, files, functions, edges, external, bridges, entries, classes, constructs, changed, clipped? }
//        Function ids carry no line: `<file>#<container.>name`, `~2`, `~3` … for the same name again in one file. Call sites carry
//        their whole range (`{ line, character, end }`; tsserver: the callee expression, Pyright: the name).
//   POST <apiBase>/lsp/codemap/rescan  {}             -> like status; every file is indexed again (now or after the running pass)
//   POST <apiBase>/lsp/codemap/base    { get } | { set: { kind: auto|head|ref, ref? } } -> the base of the change marks (per project)
//   POST <apiBase>/lsp/codemap/layout  { get: true }  -> { positions, last?, clipped? }
//                                      { patch: { positions?: { [key]: {x,y} | null }, last? } } -> merges, null deletes a key
//        The web writes only by `patch`, and only after a successful `get` (`set` stays for tools).
//
// This is the ONE place that knows paths and shapes: every response goes through a `norm*` function with a default per field (a missing
// number is `null`, never 0; an entry without its identity drops out), so a small deviation of the server is a fix in this file.
// A leaf in lib/api: it imports only `./core.js` (web/test/codemap.test.mjs compiles it alone and binds the paths to the spec).
import { api } from "./core.js";

// ── Contract (mirrored from the spec) ─────────────────────────────────────────────────────────────────────────────────────────────
export const CODEMAP_ACTIONS = ["status", "graph", "layout", "rescan", "base"] as const;
/** What the change marks compare against (per project): the main branch's branch-off point, only the uncommitted work, or the
 *  branch-off point from a named branch, tag or commit. */
export type CodemapBase = { kind: "auto" } | { kind: "head" } | { kind: "ref"; ref: string };
export const CODEMAP_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export type CodemapAction = (typeof CODEMAP_ACTIONS)[number];
export const CODEMAP_STATES = ["idle", "indexing", "paused", "ready", "unavailable"] as const;
export type CodemapState = (typeof CODEMAP_STATES)[number];
export const CODEMAP_LANGUAGES = ["typescript", "javascript", "python"] as const;
export type CodemapLanguage = (typeof CODEMAP_LANGUAGES)[number];
// "module" (Fassung 7): the module level of a file (`<file>#<module>`) — what runs on import.
export const CODEMAP_KINDS = ["function", "method", "route", "module"] as const;
export type CodemapKind = (typeof CODEMAP_KINDS)[number];
export const CODEMAP_EDGE_KINDS = ["call", "callback"] as const;
export type CodemapEdgeKind = (typeof CODEMAP_EDGE_KINDS)[number];
// Spec 2026-12-16 (implicit calls): why the runtime makes a call nobody wrote — on construction (`__post_init__`, a validator, a
// `default_factory`) or on an attribute access (a property getter or setter). Server: codemap/graph.js.
export const CODEMAP_VIAS = ["post_init", "validator", "default_factory", "property", "setter"] as const;
export type CodemapVia = (typeof CODEMAP_VIAS)[number];
export const CODEMAP_CHANGES = ["new", "changed"] as const;
export type CodemapChange = (typeof CODEMAP_CHANGES)[number];
/** The pause before the next `status` when the view did not ask (hidden, off screen) or the question failed. */
export const CODEMAP_POLL_MS = 3000;
/** How long the server holds a `status` with `wait` at most (codemap/index.js STATUS_HOLD_MS). */
export const CODEMAP_HOLD_MS = 25_000;
/** The shortest gap between two answered questions: during indexing every finished file is a change, so at most one question a second. */
export const CODEMAP_GAP_MS = 1000;

export type CodemapTarget = { apiBase: string; instance: string | null };
/** 0-based like LSP. */
export type CodemapPos = { line: number; character: number };
/** A call site: its start and the end of the range the language server reported (a missing end is the start). */
export type CodemapSite = CodemapPos & { end: CodemapPos };

export type CodemapLanguageStatus = { state: "ok" | "unavailable"; reason: string | null };
export type CodemapStatus = {
  state: CodemapState; done: number | null; total: number | null; version: number | null; reason: string | null;
  /** Per language; empty = not said. */
  languages: Record<string, CodemapLanguageStatus>;
  /** The file list was capped. */
  clipped: boolean;
};

export type CodemapFile = { path: string; language: CodemapLanguage | null; test: boolean; functions: string[] };
export type CodemapFunction = {
  /** `<file>#<container.>name`, `~n` for the n-th function of the same name in one file (no line: inserting a line changes no id). */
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
  /** A constructor the index generated for a class without one (spec 2026-12-16, IK1): its range is the class, `detail` the fields. */
  synthetic: boolean;
  /** For a generated constructor: what writes it ("dataclass", "pydantic", a library base's name …). */
  via: string | null;
};
export type CodemapEdge = { from: string; to: string; kind: CodemapEdgeKind; via: CodemapVia | null; sites: CodemapSite[] };
export type CodemapExternal = { from: string; name: string; where: string; sites: CodemapSite[] };
export type CodemapBridge = { from: string; to: string; method: string | null; path: string };
/** A class a function constructs that has no constructor of its own (spec Fassung 6): no box on the map, opened in the code. */
export type CodemapClass = { id: string; file: string; name: string; line: number; character: number };
export type CodemapConstruct = { from: string; to: string; sites: CodemapSite[] };
// page/hook/tool (Fassung 7): Next.js pages and layouts, functions a framework calls (lifespan, middleware, handlers), functions an
// agent framework hands to a language model.
export const CODEMAP_ENTRY_KINDS = ["http", "page", "main", "hook", "tool", "scheduled"] as const;
export type CodemapEntryKind = (typeof CODEMAP_ENTRY_KINDS)[number];
/** An entry point (spec Fassung 3, N2): a route, a program, a scheduled or queued function — `targets` are the functions it starts. */
export type CodemapEntry = { key: string; kind: CodemapEntryKind; label: string; file: string; line: number; method: string | null; path: string | null; targets: string[] };
export type CodemapGraph = {
  version: number | null;
  root: string;
  files: CodemapFile[];
  functions: CodemapFunction[];
  edges: CodemapEdge[];
  external: CodemapExternal[];
  bridges: CodemapBridge[];
  entries: CodemapEntry[];
  classes: CodemapClass[];
  constructs: CodemapConstruct[];
  /** The base the change marks are computed against, and whether that worked (`ok: false`: no marks, not "nothing changed"). */
  changed: { base: string | null; ok: boolean; branches: Record<string, string>; spec: CodemapBase };
  /** The file list was capped: the map shows part of the project. */
  clipped: boolean;
};
export type CodemapPoint = { x: number; y: number };
export type CodemapLayout = { positions: Record<string, CodemapPoint>; last: string | null; clipped: boolean };
/** A layout write: merged on the server; `null` deletes a key. */
export type CodemapLayoutPatch = { positions?: Record<string, CodemapPoint | null>; last?: string };

// ── Normalisers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
const oneOf = <T extends string>(list: readonly T[], x: unknown): T | null => (typeof x === "string" && (list as readonly string[]).includes(x) ? (x as T) : null);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
/** `clipped` is a flag; an object (`{ files: … }`) with any true or positive field counts too. */
const clippedOf = (x: unknown): boolean => x === true || (isObj(x) && Object.values(x).some((v) => v === true || (typeof v === "number" && v > 0)));
const pos = (x: unknown): CodemapPos | null => {
  if (!isObj(x)) return null;
  const line = num(x.line), character = num(x.character);
  return line === null || line < 0 ? null : { line, character: character !== null && character >= 0 ? character : 0 };
};
const site = (x: unknown): CodemapSite | null => {
  const start = pos(x);
  if (!start) return null;
  const end = isObj(x) ? pos(x.end) : null;
  return { ...start, end: end && (end.line > start.line || (end.line === start.line && end.character >= start.character)) ? end : { line: start.line, character: start.character } };
};
const sites = (x: unknown): CodemapSite[] => arr(x).map(site).filter((p): p is CodemapSite => p !== null);

export function normCodemapStatus(raw: unknown): CodemapStatus {
  const o = isObj(raw) ? raw : {};
  // An unknown state is "unavailable" with the server's word as the reason, never a made-up "ready".
  const state = oneOf(CODEMAP_STATES, o.state);
  const languages: Record<string, CodemapLanguageStatus> = {};
  if (isObj(o.languages)) {
    for (const [k, v] of Object.entries(o.languages)) {
      if (!isObj(v)) continue;
      languages[k] = { state: v.state === "ok" ? "ok" : "unavailable", reason: str(v.reason) ?? (v.state !== "ok" && typeof v.state === "string" ? v.state : null) };
    }
  }
  return {
    state: state ?? "unavailable",
    done: num(o.done),
    total: num(o.total),
    version: num(o.version),
    reason: str(o.reason) ?? (state ? null : typeof o.state === "string" ? o.state : null),
    languages,
    clipped: clippedOf(o.clipped),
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
    synthetic: x.synthetic === true,
    via: str(x.via),
  };
}

export function normCodemapGraph(raw: unknown): CodemapGraph {
  const o = isObj(raw) ? raw : {};
  const functions: CodemapFunction[] = [];
  const ids = new Set<string>();
  for (const f of arr(o.functions).map(normFunction)) if (f && !ids.has(f.id)) { ids.add(f.id); functions.push(f); } // an id is unique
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
    edges.push({ from, to, kind: oneOf(CODEMAP_EDGE_KINDS, x.kind) ?? "call", via: oneOf(CODEMAP_VIAS, x.via), sites: sites(x.sites) });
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
  const entries: CodemapEntry[] = [];
  const entryKeys = new Set<string>();
  for (const x of arr(o.entries)) {
    if (!isObj(x)) continue;
    const key = str(x.key), kind = oneOf(CODEMAP_ENTRY_KINDS, x.kind), label = str(x.label), file = str(x.file);
    if (!key || !kind || !label || !file || entryKeys.has(key)) continue;
    entryKeys.add(key);
    entries.push({ key, kind, label, file, line: Math.max(0, num(x.line) ?? 0), method: str(x.method), path: str(x.path), targets: arr(x.targets).filter((t): t is string => typeof t === "string" && ids.has(t)) });
  }
  const classes: CodemapClass[] = [];
  const classIds = new Set<string>();
  for (const x of arr(o.classes)) {
    if (!isObj(x)) continue;
    const id = str(x.id), file = str(x.file), name = str(x.name);
    if (!id || !id.startsWith("class:") || !file || !name || classIds.has(id)) continue;
    classIds.add(id);
    classes.push({ id, file, name, line: Math.max(0, num(x.line) ?? 0), character: Math.max(0, num(x.character) ?? 0) });
  }
  const constructs: CodemapConstruct[] = [];
  for (const x of arr(o.constructs)) {
    if (!isObj(x)) continue;
    const from = str(x.from), to = str(x.to);
    if (!from || !to || !ids.has(from) || !classIds.has(to)) continue;
    constructs.push({ from, to, sites: sites(x.sites) });
  }
  const ch = isObj(o.changed) ? o.changed : {};
  return {
    version: num(o.version), root: typeof o.root === "string" ? o.root : "", files, functions, edges, external, bridges, entries, classes, constructs,
    changed: { base: str(ch.base), ok: ch.ok === true, branches: branchesOf(ch.branches), spec: baseOf(ch.kind, ch.ref) }, clipped: clippedOf(o.clipped),
  };
}

function baseOf(kind: unknown, ref: unknown): CodemapBase {
  if (kind === "head") return { kind: "head" };
  if (kind === "ref" && typeof ref === "string" && CODEMAP_REF_RE.test(ref)) return { kind: "ref", ref };
  return { kind: "auto" };
}
/** The branch per top folder ("" = the project root); only string names, at most 200. */
function branchesOf(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObj(v)) return out;
  for (const [k, b] of Object.entries(v).slice(0, 200)) if (typeof b === "string" && b) out[k] = b.slice(0, 200);
  return out;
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
  return { positions, last: typeof o.last === "string" ? o.last : null, clipped: clippedOf(o.clipped) };
}

// ── Calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CodemapTransport = <T = unknown>(url: string, opts?: RequestInit) => Promise<T>;
let transport: CodemapTransport = api;
/** Tests only: replace the way to the server (null = `api` again). */
export function setCodemapTransport(t: CodemapTransport | null): void { transport = t ?? api; }

const withInstance = (url: string, instance: string | null): string =>
  instance ? `${url}${url.includes("?") ? "&" : "?"}instance=${encodeURIComponent(instance)}` : url;
export const codemapPath = (target: CodemapTarget, action: CodemapAction): string => withInstance(`${target.apiBase}/lsp/codemap/${action}`, target.instance);
const post = <T,>(target: CodemapTarget, action: CodemapAction, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> =>
  transport<T>(codemapPath(target, action), { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) });

/** Body of `graph`: `tests` always present (a missing field is no statement). */
export type CodemapGraphBody = { tests: boolean };

/** What a long-poll waits on: the fields of the last status seen (the server answers when one of them differs). */
export type CodemapStatusWait = Pick<CodemapStatus, "state" | "reason" | "version" | "done" | "total">;
/** `status`; with `wait` a long-poll (held up to CODEMAP_HOLD_MS until the status differs), ended early by `signal`. */
export async function codemapStatus(target: CodemapTarget, opts: { wait?: CodemapStatusWait | null; signal?: AbortSignal } = {}): Promise<CodemapStatus> {
  const w = opts.wait;
  const body = w ? { wait: { state: w.state, reason: w.reason, version: w.version, done: w.done, total: w.total } } : {};
  return normCodemapStatus(await post(target, "status", body, opts.signal));
}
/** Index every file again (the button "Rescan"); answers the state like `status`. */
export async function codemapRescan(target: CodemapTarget): Promise<CodemapStatus> {
  return normCodemapStatus(await post(target, "rescan", {}));
}
/** Set the base of the change marks for the whole project; answers the base in force. */
export async function codemapBaseSet(target: CodemapTarget, base: CodemapBase): Promise<CodemapBase> {
  const r = await post<unknown>(target, "base", { set: base });
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
  return baseOf(o.kind, o.ref);
}
export async function codemapGraph(target: CodemapTarget, body: CodemapGraphBody): Promise<CodemapGraph> {
  return normCodemapGraph(await post(target, "graph", { tests: body.tests }));
}
export async function codemapLayoutGet(target: CodemapTarget): Promise<CodemapLayout> {
  return normCodemapLayout(await post(target, "layout", { get: true }));
}
/** Merge a patch into the stored layout; answers whether the server had to cap it. */
export async function codemapLayoutPatch(target: CodemapTarget, patch: CodemapLayoutPatch): Promise<{ clipped: boolean }> {
  const r = await post<unknown>(target, "layout", { patch });
  return { clipped: clippedOf(isObj(r) ? r.clipped : null) };
}
/** The text of a file for the flow diagram: the same route the editor reads with (`GET <apiBase>/files/read`). */
export async function codemapSource(target: CodemapTarget, path: string): Promise<string> {
  const r = await transport<{ content?: unknown }>(withInstance(`${target.apiBase}/files/read?path=${encodeURIComponent(path)}`, target.instance));
  if (typeof r?.content !== "string") throw new Error("no text content");
  return r.content;
}
