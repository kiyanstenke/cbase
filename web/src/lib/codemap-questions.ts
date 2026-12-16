// Questions about the code map (spec "Fragen zur Codekarte"), the pure part of the web side:
//
//   - context chips from the graph (FK7): a function carries its name, file, line, signature, callers and callees, a file or folder
//     its functions, a flow or entry point its chain — so the agent does not have to look them up first;
//   - the automatic chip (the selection, else the opened level) and the list of chips (no duplicate, capped);
//   - references in an answer (FK12): `path:LINE` → the innermost function whose range holds the line (else the file), a backticked
//     `name` or `Class.method` → the function of that name;
//   - suggestions while typing (FK5): old threads whose question or context matches, locally, without a model;
//   - the hand-over into the chat (FK2): question, the answer's key statement and the context as a draft;
//   - the warm-up gate (FK14): at most once per QUESTION_WARM_GAP_MS for the same project, instance and model.
//
// No React, no fetch: web/test/codemap-questions.test.mjs compiles and runs it with sabotages.
import type { CodemapFunction, CodemapGraph } from "./api/codemap.js";
import type { QuestionChip, QuestionThread } from "./api/questions.js";

/** How many ids a chip carries per list (callers, callees, the functions of a file, a chain). */
export const CHIP_LIST_CAP = 24;
/** How many chips one question carries. */
export const CHIPS_CAP = 8;

const label = (f: CodemapFunction): string => (f.container ? `${f.container}.${f.name}` : f.name);
const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1) || p;
const under = (p: string, dir: string): boolean => dir === "" || p === dir || p.startsWith(`${dir}/`);

/** The identity of a chip (no two chips with the same key in one question). */
export function chipKey(c: QuestionChip): string {
  return c.kind === "function" ? `f:${c.id}` : c.kind === "file" ? `d:${c.file}` : `c:${c.entry ?? c.ids.join(">")}`;
}

/** A function as a chip: name, file, 1-based line, signature, callers and callees (ids, capped). */
export function functionChip(g: CodemapGraph, id: string): QuestionChip | null {
  const f = g.functions.find((x) => x.id === id);
  if (!f) return null;
  const callers = new Set<string>(), callees = new Set<string>();
  for (const e of g.edges) {
    if (e.to === id && e.from !== id) callers.add(e.from);
    if (e.from === id && e.to !== id) callees.add(e.to);
  }
  for (const b of g.bridges) {
    if (b.to === id) callers.add(b.from);
    if (b.from === id) callees.add(b.to);
  }
  return {
    kind: "function", id, label: label(f), file: f.file, line: f.start.line + 1, ...(f.detail ? { detail: f.detail } : {}),
    callers: [...callers].slice(0, CHIP_LIST_CAP), callees: [...callees].slice(0, CHIP_LIST_CAP),
  };
}

/** A file or folder as a chip with the functions in it (capped); null if the map knows no file under the path. */
export function fileChip(g: CodemapGraph, path: string): QuestionChip | null {
  const files = g.files.filter((d) => under(d.path, path));
  if (!files.length || path === "") return null;
  return { kind: "file", file: path, label: baseName(path), functions: files.flatMap((d) => d.functions).slice(0, CHIP_LIST_CAP) };
}

/** The chain from `start` (breadth-first over calls and bridges), the start first, capped. */
export function chainFrom(g: CodemapGraph, start: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const next = new Map<string, string[]>();
  for (const e of g.edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  for (const b of g.bridges) next.set(b.from, [...(next.get(b.from) ?? []), b.to]);
  const queue = [...start];
  while (queue.length && out.length < CHIP_LIST_CAP) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    queue.push(...(next.get(id) ?? []));
  }
  return out;
}

/** An open flow (the trail of the flow sheet: what was walked, then on from its last step) as ONE chip. */
export function flowChip(g: CodemapGraph, trail: readonly string[]): QuestionChip | null {
  if (!trail.length) return null;
  const ids = [...new Set([...trail.slice(0, -1), ...chainFrom(g, [trail[trail.length - 1]])])].slice(0, CHIP_LIST_CAP);
  const names = trail.map((id) => { const f = g.functions.find((x) => x.id === id); return f ? label(f) : id; });
  return { kind: "flow", label: names.join(" › "), ids };
}

/** Whatever a key on the map stands for: a function, a file or folder, an entry point (`entry:<key>`, its chain) or a root. */
export function chipOf(g: CodemapGraph, key: string): QuestionChip | null {
  if (key.startsWith("entry:")) {
    const e = g.entries.find((x) => `entry:${x.key}` === key);
    if (!e) return null;
    return { kind: "flow", label: e.label, entry: e.key, ids: chainFrom(g, e.targets) };
  }
  return functionChip(g, key) ?? fileChip(g, key);
}

/** The chip that comes by itself (FK7): the selection, else the level that is open (none at the root). */
export function autoChip(g: CodemapGraph, selection: string | null, level: string | null): QuestionChip | null {
  if (selection) { const c = chipOf(g, selection); if (c) return c; }
  return level ? chipOf(g, level) : null;
}

/** Add a chip to a list: no duplicate, at most CHIPS_CAP (the oldest added goes). */
export function addChip(list: readonly QuestionChip[], c: QuestionChip): QuestionChip[] {
  const k = chipKey(c);
  if (list.some((x) => chipKey(x) === k)) return [...list];
  return [...list, c].slice(-CHIPS_CAP);
}

/** The chips a question goes out with: the automatic one (unless dismissed) in front of the added ones, no duplicate. */
export function questionContext(auto: QuestionChip | null, dismissed: string | null, extra: readonly QuestionChip[]): QuestionChip[] {
  let out: QuestionChip[] = [];
  if (auto && chipKey(auto) !== dismissed) out = [auto];
  for (const c of extra) out = addChip(out, c);
  return out.slice(0, CHIPS_CAP);
}

/** Every function id a list of chips touches (the suggestions compare them with a thread's). */
export function chipFns(list: readonly QuestionChip[]): Set<string> {
  const s = new Set<string>();
  for (const c of list) for (const id of c.kind === "function" ? [c.id] : c.kind === "file" ? c.functions : c.ids) s.add(id);
  return s;
}

// ── References (FK12) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type QuestionRef = { kind: "function"; id: string; file: string; line: number } | { kind: "file"; file: string; line: number };

/** The innermost function of `file` whose range holds the 0-based `line`. */
function innermost(g: CodemapGraph, file: string, line: number): CodemapFunction | null {
  let best: CodemapFunction | null = null;
  for (const f of g.functions) {
    if (f.file !== file || f.kind === "module" || line < f.start.line || line > f.end.line) continue;
    if (!best || f.end.line - f.start.line < best.end.line - best.start.line) best = f;
  }
  return best;
}
/** A path of the answer to a file of the map: the same path, else the one file that ends with it. */
function fileOf(g: CodemapGraph, p: string): string | null {
  const path = p.replace(/^\.\//, "");
  if (g.files.some((d) => d.path === path)) return path;
  const tail = g.files.filter((d) => d.path.endsWith(`/${path}`));
  return tail.length === 1 ? tail[0].path : null;
}

/** One reference (an inline code's text or a `path:LINE` of the free text); null if it names nothing on the map. Lines are 0-based. */
export function resolveRef(g: CodemapGraph, text: string): QuestionRef | null {
  const s = text.trim();
  const at = /^(.+?):(\d+)(?::\d+)?$/.exec(s);
  if (at) {
    const file = fileOf(g, at[1]);
    if (!file) return null;
    const line = Math.max(0, Number(at[2]) - 1);
    const f = innermost(g, file, line);
    return f ? { kind: "function", id: f.id, file, line } : { kind: "file", file, line };
  }
  const name = s.replace(/\(.*\)$/, "");
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(name)) {
    const file = fileOf(g, s);
    return file ? { kind: "file", file, line: 0 } : null;
  }
  // `Class.method` first, then a bare name; among several, an exported one before the others.
  const hits = g.functions.filter((f) => f.kind !== "module" && (label(f) === name || (!name.includes(".") && f.name === name)));
  if (!hits.length) return null;
  const f = hits.find((x) => label(x) === name && x.exported) ?? hits.find((x) => label(x) === name) ?? hits.find((x) => x.exported) ?? hits[0];
  return { kind: "function", id: f.id, file: f.file, line: f.selection.line };
}

const PLACE_RE = /(^|[\s([{"'])((?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z0-9]+:\d+(?::\d+)?)/g;
/** Free text split around its `path:LINE` places: parts with `ref` are links. */
export function splitRefs(g: CodemapGraph, text: string): { text: string; ref: QuestionRef | null }[] {
  const out: { text: string; ref: QuestionRef | null }[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACE_RE)) {
    const start = (m.index ?? 0) + m[1].length;
    const ref = resolveRef(g, m[2]);
    if (!ref) continue;
    if (start > last) out.push({ text: text.slice(last, start), ref: null });
    out.push({ text: m[2], ref });
    last = start + m[2].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), ref: null });
  return out;
}

/** What the Markdown renderer hands over (free text or a whole inline code): text with a space is free text and links only its
 *  `path:LINE` places; a single token (an inline code like `Class.method` or `src/a.ts:12`) links as a whole when it names something. */
export function refParts(g: CodemapGraph, text: string): { text: string; ref: QuestionRef | null }[] {
  if (!/\s/.test(text.trim())) {
    const ref = resolveRef(g, text);
    if (ref) return [{ text, ref }];
  }
  return splitRefs(g, text);
}

// ── Suggestions while typing (FK5) ────────────────────────────────────────────────────────────────────────────────────────────────
const words = (s: string): string[] => [...new Set(s.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length >= 3))];
/** Old threads that match what is being typed: by the words of the question (title and first question) and the chips' functions.
 *  A thread needs a word in common; the functions only rank. At most `limit`, the best first. */
/** The recent threads under the bubble of the bottom field: not archived, pinned first, then the most recent — as the list. */
export function recentThreads(threads: readonly QuestionThread[], limit = 6): QuestionThread[] {
  return threads.filter((x) => !x.archived).slice(0, limit);
}

export function suggestThreads(threads: readonly QuestionThread[], text: string, context: readonly QuestionChip[], limit = 3): QuestionThread[] {
  const ws = words(text);
  if (!ws.length) return [];
  const fns = chipFns(context);
  const scored: { t: QuestionThread; s: number }[] = [];
  for (const t of threads) {
    if (t.archived) continue;
    const hay = `${t.title}\n${t.preview}`.toLowerCase();
    const hits = ws.filter((w) => hay.includes(w)).length;
    if (!hits || hits / ws.length < 0.5) continue;
    const shared = t.fns.filter((id) => fns.has(id)).length;
    scored.push({ t, s: hits / ws.length + shared });
  }
  return scored.sort((a, b) => b.s - a.s || b.t.updatedAt.localeCompare(a.t.updatedAt)).slice(0, limit).map((x) => x.t);
}

// ── Hand-over into the chat (FK2) ─────────────────────────────────────────────────────────────────────────────────────────────────
/** The answer's key statement: its first paragraph that is not a code block, at most 600 characters. */
export function keyStatement(answer: string): string {
  const paras = answer.replace(/```[\s\S]*?```/g, "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const first = paras[0] ?? "";
  return first.length > 600 ? `${first.slice(0, 599)}…` : first;
}
/** The draft for the chat's composer: the question, the answer's key statement as a quote, the context. Labels come translated. */
export function handoverDraft(question: string, answer: string, context: readonly QuestionChip[], labels: { answer: string; context: string }): string {
  const parts = [question.trim()];
  const key = keyStatement(answer);
  if (key) parts.push(`${labels.answer}\n${key.split("\n").map((l) => `> ${l}`).join("\n")}`);
  if (context.length) {
    parts.push(`${labels.context} ${context.map((c) => c.kind === "function" ? `\`${c.label}\` (${c.file}:${c.line})` : c.kind === "file" ? `\`${c.file}\`` : c.label).join(", ")}`);
  }
  return parts.join("\n\n");
}

// ── Warm-up (FK14) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Whether a focus should warm the agent: never for the same project, instance and model within `gap` ms of the last warm-up. */
export function warmDue(last: { key: string; at: number } | null, key: string, now: number, gap: number): boolean {
  return !last || last.key !== key || now - last.at >= gap;
}

/** A thread's instance in words: the copy's name (`<p>/copy-k1` → `k1`), `null` = the project's main instance. */
export function instanceName(instance: string | null): string | null {
  if (!instance) return null;
  return /\/copy-([^/]+)$/.exec(instance)?.[1] ?? instance;
}
