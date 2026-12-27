// Does a language server know every file its answer is about? Not always, and it does not say so: a rename that left files out came back as
// a success. What it does not know (measured with basedpyright 1.40.2 and typescript-language-server 6.0.2):
//   Python      the project until it has listed it, some 100 ms after the start, and a file that arose later until it has listed them again;
//               it says when it has (lsp/disk.js `scanned`). Never: what its configuration leaves out, and folders beginning with a dot
//   TypeScript  files outside the project of the asked file: a folder `include` leaves out, another package, a folder without a tsconfig.
//               `projectInfo` of tsserver names the files it has, in a millisecond - one that arose just now is among them or is not
// A server that says neither is taken to know nothing but its open documents. A file handed over as an open document counts at once.
//
//   askEverywhere(s, ask, nameOf, at)   for a RENAME of the name at `at` ({ uri, abs, text, position }): ask; then the files that carry the old
//                        name as a whole word, are not in the answer and that the server may not know are opened, and the question is
//                        put once more. → `{ edit, name, also, unchecked, incomplete, release }`:
//       `also`       carries the name too, and the server knows the file: a comment, a string, another symbol - not a miss
//       `unchecked`  carries the name, and the server cannot know its places: not known to it and above the caps, or not UTF-8
//       `incomplete` not every file was looked at (the look or the reading hit its cap, or failed)
//                        A name nobody outside its file can use (`staysInFile`) leaves nothing to look for and nothing to say.
//   withNewFiles(s, name, ask, at)      for references, implementations, call hierarchy: the files that arose since the start (before the
//                        project was read: all) and carry the name are opened BEFORE the question, if the server does not know them yet.
//   reachOf(r, show)     the fields for the answer - only what there is to say: `alsoContains`, `unchecked` (at most NAMES_MAX each,
//                        with `alsoContainsTotal`/`uncheckedTotal` above that), `searchIncomplete`
//
// The documents opened here are guests: closed again with `release` unless somebody else asked for them meanwhile (lsp/documents.js
// openGuests). THE COST of a rename: one read of the project's files on a thread (in a copy in its container); in the normal case not a
// single document is opened. Guard: server/backend/test/lsp-reach.test.js.
import { boundedWork } from "../runtime/bounded-work.js";
import * as access from "../runtime/fileAccess.js";
import { refusedThere } from "../runtime/onMachine.js";
import { SUFFIXES } from "./contract.js";
import { scanned, watchesDisk } from "./disk.js";
import { openGuests } from "./documents.js";
import { filesOf, lexical } from "./limit.js";
import { keptUri, offsetOf, relativeUnder, rulesOf, under, wordAt } from "./text.js";

/** Opened for one question at most: files and bytes. Read for it at most: bytes. */
export const REACH_CAPS = Object.freeze({ openFiles: 200, openBytes: 4 * 1024 * 1024, readBytes: 512 * 1024 * 1024 });
export const NAMES_MAX = 20;
const READ_DEADLINE_MS = 20_000;
let caps = REACH_CAPS;
/** Test seam: other caps (`null` = the ones above). */
export function setReachCaps(o) { caps = { ...REACH_CAPS, ...(o || {}) }; }

const isCopy = (inst) => Boolean(inst) && String(inst.instance || "main") !== "main";
const relOf = (s, abs) => { const lex = lexical(s, abs); return lex ? relativeUnder(s.root, lex, s.instance) : null; };
const absOf = (s, rel) => under(s.root, rel, s.instance);
// What the server holds open anyway (a guest of another question may close before the answer: it is opened here once more).
const held = (s) => [...s.documents.values()].filter((d) => !d.guests);

const TSSERVER = "typescript.tsserverRequest";
/** A question to tsserver itself (its line and offset count from 1) → its answer, or null if there is none. */
async function tsserver(s, command, args) {
  if (!(s.caps?.executeCommandProvider?.commands || []).includes(TSSERVER)) return null;
  try { const r = await s.v.request("workspace/executeCommand", { command: TSSERVER, arguments: [command, args] }); return r?.body ?? null; } catch { return null; }
}

// Which files of the look does the server not know? → (rel) => boolean. `s.cold` ends with the first answer to that; a file that arose
// later leaves `s.fresh` as soon as the server knows it by itself.
async function unknownTo(s, at) {
  const arose = (rel) => s.fresh.has(absOf(s, rel));
  if (s.language === "python") {
    const read = await scanned(s);
    if (!read && s.cold) return () => true;
    // Fewer files than there are: the project's configuration leaves some out, and which ones it does not say.
    const all = [...(s.disk?.files.keys() || [])], dotted = (rel) => /(^|\/)\./.test(rel);
    const some = s.scan.found !== null && s.scan.found < all.filter((rel) => !dotted(rel)).length;
    return (rel) => some || dotted(rel) || arose(rel);
  }
  const info = await tsserver(s, "projectInfo", { file: at.abs, needFileNameList: true });
  if (!Array.isArray(info?.fileNames)) return () => true;
  s.cold = false;
  const has = new Set(info.fileNames.map((f) => relOf(s, f)));
  for (const abs of s.fresh) if (has.has(relOf(s, abs))) s.fresh.delete(abs);
  return (rel) => !has.has(rel);
}

// Can only its own file use the name at `at`? Asked before a file is looked at for it: every second file has a `data` of its own. In doubt no.
const BOUND = /^(const|let|var|local var|using|await using|function|local function|class|local class|type|interface|enum)$/;
async function staysInFile(s, at) {
  const name = wordAt(at.text, at.position)?.text;
  if (!name) return false;
  if (s.language === "ts") {
    const q = await tsserver(s, "quickinfo", { file: at.abs, line: at.position.line + 1, offset: at.position.character + 1 });
    if (!q || q.kindModifiers) return false;
    if (/^(type )?parameter$/.test(q.kind)) return true;
    // `export { name }` and CommonJS hand out a name whose declaration does not say so.
    if (!BOUND.test(q.kind) || /\bexports\b/.test(at.text) || new RegExp(`\\bexport\\s*(type\\s*)?\\{[^}]*${access.wordPattern(name).source}`, "u").test(at.text)) return false;
    const found = await tsserver(s, "definition-full", { file: at.abs, position: offsetOf(at.text, at.position) });
    // At `const { name } = x` the definition is the property of x: then the file must be a module, whose own names stay in it.
    const own = (Array.isArray(found) ? found : []).filter((d) => d.kind !== "property");
    return own.length ? own.every((d) => d.isLocal === true) : /^\s*(import|export)\b/m.test(at.text);
  }
  // Python: a variable or function inside a function. Not a parameter (callers name it), not what `global` lifts out, not an attribute.
  if (new RegExp(`\\bglobal\\b[^\\n]*${access.wordPattern(name).source}`, "u").test(at.text)) return false;
  const ask = (method, more) => s.v.request(method, { textDocument: { uri: at.uri }, ...more }).catch(() => null);
  const [found, outline] = [await ask("textDocument/definition", { position: at.position }), await ask("textDocument/documentSymbol")];
  const places = [found].flat().filter(Boolean).map((d) => ({ uri: d.targetUri ?? d.uri, at: (d.targetSelectionRange ?? d.range)?.start }));
  if (!places.length || !Array.isArray(outline) || places.some((d) => keptUri(s, d.uri) !== at.uri || !d.at)) return false;
  const same = (a, b) => a?.line === b?.line && a?.character === b?.character;
  const inside = (list, parent) => (list || []).some((x) => (parent && x.name === name && [12, 13].includes(x.kind) && places.some((d) => same(d.at, x.selectionRange?.start)) && afterSignature(at.text, parent, x))
    || inside(x.children, [6, 9, 12].includes(x.kind) ? x : null));
  return inside(outline, null);
}
const afterSignature = (text, f, x) => /^\s*(\[[^\]]*\])?\s*\([^"'#()]*(\([^"'#()]*\)[^"'#()]*)*\)[^"'#\n]*:/.test(text.slice(offsetOf(text, f.selectionRange.end), offsetOf(text, x.selectionRange.start)));

// The files of the look that carry `name` and that the server does not hold open. `files`: those `unknown` names, to be opened; `seen`: the
// others. `only`: just those that arose since the start. `known`: the files of the answer.
async function carrying(s, name, unknown, { only = false, known = [] } = {}) {
  const nothing = { files: [], seen: [], rest: [], incomplete: true };
  if (!s.disk) return nothing;
  const open = new Set(held(s).map((d) => relOf(s, d.abs)));
  // To be opened first: what arose since the start.
  const order = (rel) => (!unknown(rel) ? 2 : s.fresh.has(absOf(s, rel)) ? 0 : 1);
  const rels = [...s.disk.files.keys()].filter((rel) => !open.has(rel)).map((rel) => [rel, order(rel)])
    .filter(([rel, n]) => !only || (n < 2 && (s.cold || s.fresh.has(absOf(s, rel))))).sort((a, b) => a[1] - b[1]);
  if (!rels.length) return { ...nothing, incomplete: s.disk.clipped };
  const o = { word: name, known, asked: rels.filter(([, n]) => n < 2).length, ...caps };
  const list = rels.map(([rel]) => rel);
  let r;
  try {
    r = isCopy(s.instance) ? await access.words(s.instance, s.root, list, o, { timeout: READ_DEADLINE_MS })
      : await boundedWork("words", { root: s.root, rels: list, o, limited: Boolean(s.area), area: s.area ? { roots: [...s.area], lock: [...(s.area.lock || [])] } : null }, { ms: READ_DEADLINE_MS });
  } catch (e) { if (refusedThere(e)) throw e; console.warn(`[lsp] ${s.key}: the files with "${name}" could not be looked for (${e?.message || e})`); return nothing; }
  // Opened before the server has read the project: it gets to know them as open documents only, like a file that arose later.
  if (s.cold) for (const f of r.open) s.fresh.add(absOf(s, f.rel));
  return {
    files: r.open.map((f) => ({ abs: absOf(s, f.rel), text: f.text, languageId: SUFFIXES[rulesOf(s.instance).extname(f.rel).toLowerCase()]?.[1] })),
    seen: r.seen.map((rel) => absOf(s, rel)), rest: r.rest.map((rel) => absOf(s, rel)), incomplete: s.disk.clipped || r.clipped,
  };
}

export async function askEverywhere(s, ask, nameOf, at) {
  const listed = s.scan?.done;
  let first = await ask();
  const name = first && watchesDisk(s.language) ? nameOf(first) : null;
  const nothing = { edit: first, name, also: [], unchecked: [], incomplete: false, release() {} };
  if (!name) return { ...nothing, incomplete: Boolean(first) && watchesDisk(s.language) };
  const inEdit = (edit) => new Set(filesOf(edit, s.instance).map((abs) => relOf(s, abs)).filter(Boolean));
  const own = relOf(s, at.abs);
  if ([...inEdit(first)].every((rel) => rel === own) && await staysInFile(s, at)) return nothing;
  const unknown = await unknownTo(s, at);
  if (s.scan?.done !== listed) first = await ask(); // listed since the question was put, perhaps while it was on its way
  const c = await carrying(s, name, unknown, { known: [...inEdit(first)] });
  const release = openGuests(s, c.files);
  try {
    const edit = c.files.length ? await ask() : first;
    s.cold = false;
    const named = inEdit(edit);
    const word = access.wordPattern(name);
    const missing = (abs) => !named.has(relOf(s, abs));
    const also = [...new Set([...held(s).filter((d) => word.test(d.text)).map((d) => lexical(s, d.abs)).filter(Boolean), ...c.files.map((f) => f.abs), ...c.seen])].filter(missing);
    return { edit, name, also, unchecked: c.rest.filter(missing), incomplete: c.incomplete, release };
  } catch (e) { release(); throw e; }
}

export async function withNewFiles(s, name, ask, at) {
  const plain = async () => ({ answer: await ask(), unchecked: [] });
  if (!name || !watchesDisk(s.language) || (!s.cold && !s.fresh.size)) return plain();
  const unknown = await unknownTo(s, at);
  if (!s.cold && !s.fresh.size) return plain();
  const c = await carrying(s, name, unknown, { only: true });
  const release = openGuests(s, c.files);
  try {
    const answer = await ask();
    s.cold = false;
    return { answer, unchecked: c.rest.length && await staysInFile(s, at) ? [] : c.rest };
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
