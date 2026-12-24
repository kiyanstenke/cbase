// Does a language server know every file its answer is about? TypeScript and Python take in a file that arises while they run only some
// time AFTER they were told of it, and Python reads the project behind its first answer: measured with basedpyright 1.40.2, a rename as the
// first question after the start named one file of two, and one right after `git checkout` left the new files out - with a success. Waiting
// does not help, only a question makes basedpyright take them in. A file handed over as an open document counts at once.
//
//   askEverywhere(s, ask, nameOf)   for a RENAME: ask; then every file of the look at the disk (lsp/disk.js) that carries the old
//                        name as a whole word and is not in the answer is opened, and the question is put once more.
//                        → `{ edit, name, also, unchecked, incomplete, release }`:
//       `also`       carries the name too, and the server HAS seen the file: a comment, a string, another symbol - not a miss
//       `unchecked`  carries the name, and the server has not been shown the file: above the caps, or not UTF-8
//       `incomplete` not every file was looked at (the look or the reading hit its cap, or failed)
//   withNewFiles(s, name, ask)      for references, implementations, call hierarchy: the files that arose since the start (at the
//                        first question of a session: all) and carry the name are opened BEFORE the question.
//   reachOf(r, show)     the fields for the answer - only what there is to say: `alsoContains`, `unchecked` (at most NAMES_MAX each,
//                        with `alsoContainsTotal`/`uncheckedTotal` above that), `searchIncomplete`
//
// The documents opened here are guests: closed again with `release` unless somebody else asked for them meanwhile (lsp/documents.js
// openGuests). THE COST: one read of the project's files on a thread (in a copy in its container) and one more answer.
// Guard: server/backend/test/lsp-reach.test.js.
import path from "node:path";
import { boundedWork } from "../runtime/bounded-work.js";
import * as access from "../runtime/fileAccess.js";
import { SUFFIXES } from "./contract.js";
import { watchesDisk } from "./disk.js";
import { openGuests } from "./documents.js";
import { filesOf, lexical } from "./limit.js";
import { relativeUnder } from "./text.js";

/** Opened for one question at most: files and bytes. Read for it at most: bytes. */
export const REACH_CAPS = Object.freeze({ openFiles: 200, openBytes: 4 * 1024 * 1024, readBytes: 512 * 1024 * 1024 });
export const NAMES_MAX = 20;
const READ_DEADLINE_MS = 20_000;
let caps = REACH_CAPS;
/** Test seam: other caps (`null` = the ones above). */
export function setReachCaps(o) { caps = { ...REACH_CAPS, ...(o || {}) }; }

const isCopy = (inst) => Boolean(inst) && String(inst.instance || "main") !== "main";
const relOf = (s, abs) => { const lex = lexical(s, abs); return lex ? relativeUnder(s.root, lex) : null; };
// What the server holds open anyway (a guest of another question may close before the answer: it is opened here once more).
const held = (s) => [...s.documents.values()].filter((d) => !d.guests);

// The files of the look that carry `name` and that the server does not hold open. `only`: just those that arose since the start; otherwise they come first.
async function carrying(s, name, { only = false, known = [] } = {}) {
  const nothing = { files: [], rest: [], incomplete: true };
  if (!s.disk) return nothing;
  const open = new Set(held(s).map((d) => relOf(s, d.abs)));
  const fresh = (rel) => (s.fresh.has(path.join(s.root, ...rel.split("/"))) ? 0 : 1);
  const rels = [...s.disk.files.keys()].filter((rel) => !open.has(rel) && (!only || !fresh(rel))).sort((a, b) => fresh(a) - fresh(b));
  if (!rels.length) return { ...nothing, incomplete: s.disk.clipped };
  const o = { word: name, known, ...caps };
  let r;
  try {
    r = isCopy(s.instance) ? await access.words(s.instance, s.root, rels, o, { timeout: READ_DEADLINE_MS })
      : await boundedWork("words", { root: s.root, rels, o, limited: Boolean(s.area), area: s.area ? { roots: [...s.area], lock: [...(s.area.lock || [])] } : null }, { ms: READ_DEADLINE_MS });
  } catch (e) { console.warn(`[lsp] ${s.key}: the files with "${name}" could not be looked for (${e?.message || e})`); return nothing; }
  const abs = (rel) => path.join(s.root, ...rel.split("/"));
  // Opened before the server has read the project: it gets to know them as open documents only, like a file that arose later.
  if (s.cold) for (const f of r.open) s.fresh.add(abs(f.rel));
  return {
    files: r.open.map((f) => ({ abs: abs(f.rel), text: f.text, languageId: SUFFIXES[path.extname(f.rel).toLowerCase()]?.[1] })),
    rest: r.rest.map(abs), incomplete: s.disk.clipped || r.clipped,
  };
}

export async function askEverywhere(s, ask, nameOf) {
  const first = await ask();
  const name = first && watchesDisk(s.language) ? nameOf(first) : null;
  if (!name) return { edit: first, name: null, also: [], unchecked: [], incomplete: Boolean(first) && watchesDisk(s.language), release() {} };
  const inEdit = (edit) => new Set(filesOf(edit).map((abs) => relOf(s, abs)).filter(Boolean));
  const c = await carrying(s, name, { known: [...inEdit(first)] });
  const release = openGuests(s, c.files);
  try {
    const edit = c.files.length ? await ask() : first;
    s.cold = false;
    const named = inEdit(edit);
    const word = access.wordPattern(name);
    const missing = (abs) => !named.has(relOf(s, abs));
    const also = [...new Set([...held(s).filter((d) => word.test(d.text)).map((d) => lexical(s, d.abs)).filter(Boolean), ...c.files.map((f) => f.abs)])].filter(missing);
    return { edit, name, also, unchecked: c.rest.filter(missing), incomplete: c.incomplete, release };
  } catch (e) { release(); throw e; }
}

export async function withNewFiles(s, name, ask) {
  if (!name || !watchesDisk(s.language) || (!s.cold && !s.fresh.size)) return { answer: await ask(), unchecked: [] };
  const c = await carrying(s, name, { only: !s.cold });
  const release = openGuests(s, c.files);
  try {
    const answer = await ask();
    s.cold = false;
    return { answer, unchecked: c.rest };
  } finally { release(); }
}

export function reachOf(r, show = (abs) => abs) {
  const out = {};
  for (const [field, list] of [["alsoContains", r.also], ["unchecked", r.unchecked]]) {
    const names = (list || []).map(show).filter(Boolean);
    if (names.length) out[field] = names.slice(0, NAMES_MAX);
    if (names.length > NAMES_MAX) out[`${field}Total`] = names.length;
  }
  if (r.incomplete) out.searchIncomplete = true;
  return out;
}
