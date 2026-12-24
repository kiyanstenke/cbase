// What a language server cannot know by itself: which files changed on disk while it runs. basedpyright reads a file it does not hold
// open once and keeps answering from that text (measured with 1.40.2: line numbers from before the change, for as long as it lives);
// only `workspace/didChangeWatchedFiles` makes it read again — also without having registered a watcher. A leaf: no session list, no
// documents (lsp/actions.js `diskLook` puts both together).
//
//   takeBaseline(s)   BEFORE the server starts (sessions.js start): the stamps "f:<size>:<mtimeMs>" of all files of the session's
//                     language below its root. Whatever the server reads afterwards is at least this new.
//   reportDisk(s)     the same look again: what was created, changed or deleted since the last one goes to the server as ONE
//                     notification. → `[{ abs, type }]` (LSP FileChangeType 1/2/3), or null if the look failed (unknown, never "nothing
//                     changed" — whoever writes afterwards checks the files themselves, lsp/limit.js checkClosed). Without a baseline (it
//                     failed) every file touched since the start is reported.
//                     A created file is remembered in `s.fresh`: the server takes it in late (lsp/reach.js).
//   toldStamp(s, abs) the stamp the server was last told for a file — undefined if the look does not cover it.
//
// THE COST. One walk with `lstat` per file, no content: in B on a thread (runtime/bounded-work.js "stamps"), in a copy in its container
// (runtime/fileAccess.js stamps). Left out are node_modules, what the ignore files name (like the editor's search) and SKIP. Caps:
// WALK_CAP visited files, FILES_CAP files of the language, SCAN_DEADLINE_MS; a list cut by a cap is never read as "deleted". Nothing
// polls: a look happens only with a request or after a write of cbase itself, one at a time per session, and requests that arrive while
// one runs share the next.
//
// ONLY FOR SERVERS THAT READ OTHER FILES of the project themselves: TypeScript and Python. The Markdown server reads through B
// (lsp/markdown.js, with its own freshness); JSON, YAML and CSS answer from the open document.
import path from "node:path";
import { boundedWork } from "../runtime/bounded-work.js";
import * as access from "../runtime/fileAccess.js";
import { SUFFIXES } from "./contract.js";
import { relativeUnder, uriOfPath } from "./text.js";

const WATCHED = Object.freeze(["ts", "python"]);
export const watchesDisk = (language) => WATCHED.includes(language);
/** Folders never entered, also when no ignore file names them (a virtual environment alone has more files than most projects). */
export const SKIP = Object.freeze([".venv", "venv", "__pycache__", ".tox", ".mypy_cache", ".next", ".turbo", ".cache"]);
export const FILES_CAP = 20_000;
export const WALK_CAP = 200_000;
const SCAN_DEADLINE_MS = 10_000;
let caps = { maxFiles: FILES_CAP, maxWalk: WALK_CAP };
/** Test seam: other caps (`null` = the ones above). */
export function setLookCaps(o) { caps = { maxFiles: FILES_CAP, maxWalk: WALK_CAP, ...(o || {}) }; }

const isCopy = (inst) => Boolean(inst) && String(inst.instance || "main") !== "main";
const suffixesOf = (language) => Object.entries(SUFFIXES).filter(([, [l]]) => l === language).map(([e]) => e.slice(1));

async function look(s) {
  const o = { suffixes: suffixesOf(s.language), skip: [...SKIP], ...caps };
  const r = isCopy(s.instance)
    ? await access.stamps(s.instance, s.root, o, { timeout: SCAN_DEADLINE_MS })
    : await boundedWork("stamps", { root: s.root, o, limited: Boolean(s.area), area: s.area ? { roots: [...s.area], lock: [...(s.area.lock || [])] } : null }, { ms: SCAN_DEADLINE_MS });
  if (r.clipped && !s.diskClipped) {
    s.diskClipped = true;
    console.warn(`[lsp] ${s.key}: more files than the look at the disk covers (${caps.maxFiles} of the language, ${caps.maxWalk} in all) — changes beyond that are not reported to the server`);
  }
  return { files: new Map(Object.entries(r.files)), clipped: Boolean(r.clipped) };
}

export async function takeBaseline(s) {
  if (!watchesDisk(s.language)) return;
  try { s.disk = await look(s); } catch (e) { s.disk = null; console.warn(`[lsp] ${s.key}: the files could not be looked at before the start (${e?.message || e})`); }
}

async function compare(s) {
  let now;
  try { now = await look(s); } catch (e) { console.warn(`[lsp] ${s.key}: changed files unknown (${e?.message || e})`); return null; }
  if (!s.v?.alive) return [];
  const before = s.disk;
  const out = [];
  const add = (rel, type) => {
    const abs = path.join(s.root, ...rel.split("/"));
    out.push({ abs, type });
    if (type === 3) s.fresh.delete(abs); else if (type === 1 || !before) s.fresh.add(abs);
  };
  for (const [rel, stamp] of now.files) {
    if (!before) { if (Number(stamp.split(":")[2]) >= s.startedAt - 1000) add(rel, 2); continue; }
    const old = before.files.get(rel);
    if (old !== stamp) add(rel, old === undefined ? 1 : 2);
  }
  if (before && !before.clipped && !now.clipped) for (const rel of before.files.keys()) if (!now.files.has(rel)) add(rel, 3);
  s.disk = now;
  if (out.length) s.v.note("workspace/didChangeWatchedFiles", { changes: out.map((c) => ({ uri: uriOfPath(c.abs), type: c.type })) });
  return out;
}

export function reportDisk(s) {
  if (!watchesDisk(s.language) || !s.v?.alive) return Promise.resolve([]);
  if (s.diskNext) return s.diskNext; // not begun yet: it will see everything up to now
  const run = (s.diskTail || Promise.resolve()).then(() => { s.diskNext = null; return compare(s); });
  s.diskNext = run;
  s.diskTail = run.then(() => {}, () => {});
  return run;
}

export function toldStamp(s, abs) {
  if (s.language === "markdown") return s.mdRead?.get(abs) ?? undefined;
  const rel = relativeUnder(s.root, abs);
  return rel === null ? undefined : s.disk?.files.get(rel);
}
