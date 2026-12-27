// What an answer leans on (FK3, FK12): the functions of the question's chips plus the functions its citations name, each with the
// digest of its lines at answer time — and later the verdict whether one of them has changed since (`stale`).
//
// THE INDEX is the code map's (codemap/index.js codemapFiles): per file its sha256 and its functions with their ranges (0-based
// lines, `start`/`end`). The digest of a function is the sha256 of its lines start..end of the file text that index saw; it is
// memoised per (file, file sha), so a list request reads a file only after it changed. While the file on disk is another text than
// the index saw, its digests are UNKNOWN: nothing is judged, nothing memoised. A function that is no longer in the
// index is GONE (stale); an index without a single function (never built, another instance) judges nothing (not stale).
//
// THE CITATIONS of an answer (contract "References"): `path/to/file.ext:LINE` (1-based, repo-relative like the map) → the
// innermost function whose range holds the line; a backticked `name` or `Class.method` → the ONE function of that name (an
// ambiguous name names nothing).

import crypto from "node:crypto";
import * as store from "../store.js";
import { codemapFiles } from "../codemap/index.js";
import { readText } from "../codemap/files.js";
import { lspTargetFor } from "../devtools/code-route.js";
import { instanceOfChat, placeOf } from "../runs/instance.js";

let seams = { files: codemapFiles, read: readText };
/** Test seam: `{ files(target), read(target, rel) }` — null restores the defaults. */
export function setReferenceSeams(o) { seams = o ? { ...seams, ...o } : { files: codemapFiles, read: readText }; memo.clear(); }

const memo = new Map(); // `${root}\0${rel}\0${sha}` → Map(fnId → digest)
const MEMO_MAX = 500;
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

/** The code map target of a question chat (its project in its instance) — or null (no project, path gone, copy unresolvable). */
export function questionTarget(chat) {
  const proj = chat?.projectId ? store.getProject(chat.projectId) : null;
  if (!proj?.path) return null;
  try {
    const instance = instanceOfChat(chat);
    return placeOf(instance) === "machine" ? null : lspTargetFor(proj.path, { projectId: proj.id, instance }, null); // the code map knows no machine
  } catch { return null; }
}

/** The functions of the index as a list `{ id, file, name, container?, start, end }` — empty if there is no index. */
export function indexFunctions(target) {
  const files = target ? seams.files(target) : null;
  const out = [];
  for (const [rel, e] of Object.entries(files || {})) for (const fn of Array.isArray(e?.functions) ? e.functions : []) out.push({ ...fn, file: fn.file || rel });
  return out;
}

/** Digests of the given function ids: Map(id → digest | null | undefined) — null = not in the index (gone), undefined = not known now:
 *  the index has not read the file's present text yet (it pauses while an agent works in the instance), so its ranges name other
 *  lines — or the file cannot be read. `fresh`: compare with the disk even where the indexed text is memoised — for recording what an
 *  answer just read; a list judges by the index alone. */
export async function functionDigests(target, ids, { fresh = false } = {}) {
  const files = target ? seams.files(target) || {} : {};
  const wanted = new Set(ids);
  const out = new Map([...wanted].map((id) => [id, null]));
  const byFile = new Map();
  for (const id of wanted) {
    const rel = String(id).split("#")[0];
    if (!byFile.has(rel)) byFile.set(rel, []);
    byFile.get(rel).push(id);
  }
  for (const [rel, list] of byFile) {
    const e = files[rel];
    if (!e?.sha || !Array.isArray(e.functions)) continue;
    const key = `${target.root}\0${rel}\0${e.sha}`;
    let digests = fresh ? null : memo.get(key);
    if (!digests) {
      const text = await seams.read(target, rel);
      if (text === null || text === undefined || sha256(String(text)) !== e.sha) {
        for (const id of list) if (e.functions.some((fn) => fn.id === id)) out.set(id, undefined);
        continue;
      }
      const rows = String(text).split("\n");
      digests = new Map(e.functions.map((fn) => [fn.id, sha256(rows.slice(fn.start?.line ?? 0, (fn.end?.line ?? 0) + 1).join("\n"))]));
      if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
      memo.set(key, digests);
    }
    for (const id of list) if (digests.has(id)) out.set(id, digests.get(id));
  }
  return out;
}

const CITATION = /([\w@.~+-]+(?:\/[\w@.~+-]+)*\.[A-Za-z0-9]+):(\d+)/g;
const BACKTICK = /`([A-Za-z_$#][\w$#]*(?:\.[A-Za-z_$#][\w$#]*)*)(?:\(\))?`/g;

/** The function ids an answer cites, against the functions of the index (see header). */
export function citedFunctions(answer, functions) {
  const text = String(answer || "");
  const out = new Set();
  const byFile = new Map();
  for (const fn of functions) {
    if (!byFile.has(fn.file)) byFile.set(fn.file, []);
    byFile.get(fn.file).push(fn);
  }
  for (const m of text.matchAll(CITATION)) {
    const line = Number(m[2]) - 1;
    const file = m[1].replace(/^\.\//, "");
    const candidates = byFile.get(file) || [...byFile.entries()].filter(([f]) => f.endsWith(`/${file}`)).flatMap(([, l]) => l);
    const holding = candidates.filter((fn) => (fn.start?.line ?? -1) <= line && line <= (fn.end?.line ?? -1))
      .sort((a, b) => ((a.end.line - a.start.line) - (b.end.line - b.start.line)));
    if (holding.length) out.add(holding[0].id);
  }
  const byName = new Map();
  for (const fn of functions) {
    for (const key of new Set([fn.name, fn.container ? `${fn.container}.${fn.name}` : null].filter(Boolean))) {
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(fn.id);
    }
  }
  for (const m of text.matchAll(BACKTICK)) {
    const ids = byName.get(m[1]);
    if (ids && ids.length === 1) out.add(ids[0]);
  }
  return [...out];
}

/** Is any reference stale? `refs` = `[{ fn, digest }]` (digest null: not known when the answer came); `current` = functionDigests of
 *  their ids. An empty index judges nothing, and nothing is judged about a function whose lines are not known now. */
export function staleOf(refs, current, { indexed = true } = {}) {
  if (!indexed) return false;
  return refs.some((r) => {
    const now = current.has(r.fn) ? current.get(r.fn) : null;
    return now === null || (now !== undefined && r.digest !== null && now !== r.digest);
  });
}
