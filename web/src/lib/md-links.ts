// What a pair of square brackets means in the Markdown editor's drawing (components/MarkdownEditor.tsx for table cells,
// components/viewer/live/extensions.ts for everything else). The editor's parser reports EVERY `[x]` as a link — for it a
// definition may still come. The reading view (lib/viewer/markdown.ts) draws one only with an address behind it or with a
// definition `[x]: …` anywhere in the document; everything else is text, brackets included. The same for footnotes (`[^x]` with a
// `[^x]: …`), which this parser does not know at all.
//
// The definitions of the WHOLE document stand in a state field. It is read through once; after that an edit looks only at the lines
// it touched, and a reference is looked up when it is drawn, so typing costs what is visible.
import { syntaxTree } from "@codemirror/language";
import { type EditorState, StateField, type Text } from "@codemirror/state";

export type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

/** The target a link or image names in the source: without the `<…>` around one with blanks, a backslash before punctuation dropped. */
export const targetText = (source: string): string => source.replace(/^<(.*)>$/, "$1").replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** Whether an address may be one: the rule of the reading view's renderer (markdown-it `validateLink`); with any other the brackets are
 *  text, and a definition that gives one is none. */
export const mayLink = (href: string): boolean => {
  const h = href.trim().toLowerCase();
  return !/^(?:vbscript|javascript|file|data):/.test(h) || /^data:image\/(?:gif|png|jpeg|webp);/.test(h);
};

/** Labels match without regard to case and to how their blanks are written (as in the reading view's renderer). */
const labelKey = (label: string): string => label.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase();

// A line that may define something: behind the marks of a quote or a list item, `[label]:` and the rest. The label of a footnote has
// no blank and keeps its case; any other `[^…]` is an ordinary label.
const DEFINITION = /^((?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])(?=[ \t]|$|\[|>))*[ \t]*)\[((?:[^[\]\\]|\\.)+)\]:[ \t]*(<[^<>]*>|\S*)/;
type Definition = { from: number; key: string; note: boolean; href: string };

function definitionIn(text: string, from: number): Definition | null {
  if (!text.includes("]:")) return null;
  const m = DEFINITION.exec(text);
  if (!m || !m[2].trim()) return null;
  const note = /^\^\S+$/.test(m[2]);
  return { from: from + m[1].length, key: note ? m[2].slice(1) : labelKey(m[2]), note, href: targetText(m[3]) };
}

function definitionsIn(doc: Text, from: number, to: number, into: Definition[]): void {
  const first = doc.lineAt(from);
  let at = first.from;
  for (const text of doc.iterLines(first.number, doc.lineAt(to).number + 1)) {
    const d = definitionIn(text, at);
    if (d) into.push(d);
    at += text.length + 1;
  }
}

/** The lines that look like a definition, in the order of the document. Whether one IS one says the syntax tree at its place. */
export const definitionsField = StateField.define<readonly Definition[]>({
  create(state) { const all: Definition[] = []; definitionsIn(state.doc, 0, state.doc.length, all); return all; },
  update(value, tr) {
    if (!tr.docChanged) return value;
    const touched: Array<[number, number]> = [], fresh: Definition[] = [];
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      const start = tr.newDoc.lineAt(from).from, end = tr.newDoc.lineAt(to).to;
      if (touched.length && start <= touched[touched.length - 1][1]) touched[touched.length - 1][1] = end;
      else touched.push([start, end]);
    });
    for (const [from, to] of touched) definitionsIn(tr.newDoc, from, to, fresh);
    if (!value.length && !fresh.length) return value;
    const kept = value.map((d) => ({ ...d, from: tr.changes.mapPos(d.from, 1) })).filter((d) => !touched.some(([from, to]) => d.from >= from && d.from <= to));
    return [...kept, ...fresh].sort((a, b) => a.from - b.from);
  },
});

const NO_DEFINITION = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock"]);
/** The address a definition gives, or null when its line is none (code, raw HTML, the middle of a paragraph). Where the parser has not
 *  been yet the line speaks for itself; the drawing is made again when the tree grows. */
function valid(state: EditorState, d: Definition): string | null {
  const tree = syntaxTree(state);
  if (d.from >= tree.length) return d.href || (d.note ? "#" : null);
  for (let n: SyntaxNode | null = tree.resolveInner(d.from, 1); n; n = n.parent) {
    if (NO_DEFINITION.has(n.name)) return null;
    if (n.name === "LinkReference" && !d.note) {
      const url = n.getChild("URL");
      return n.from === d.from && url ? targetText(state.doc.sliceString(url.from, url.to)) : null;
    }
  }
  return d.note ? "#" : null;
}

/** What a document's references resolve to; the first definition of a label counts. */
export type References = {
  /** The address behind a label, or null. */
  href: (label: string) => string | null;
  /** Where the footnote with this label is written, or null. */
  note: (label: string) => number | null;
};
// A document's definitions by label, once per state of the field: a table asks for every bracket in it with every key stroke.
const byLabel = new WeakMap<readonly Definition[], Map<string, Definition[]>>();
const nameOf = (key: string, note: boolean) => (note ? `^${key}` : `:${key}`);
function sorted(all: readonly Definition[]): Map<string, Definition[]> {
  let map = byLabel.get(all);
  if (!map) {
    map = new Map();
    for (const d of all) { const n = nameOf(d.key, d.note), same = map.get(n); if (same) same.push(d); else map.set(n, [d]); }
    byLabel.set(all, map);
  }
  return map;
}
export function referencesOf(state: EditorState): References {
  const all = sorted(state.field(definitionsField, false) ?? []);
  const found = new Map<string, { href: string; from: number } | null>();
  const find = (key: string, note: boolean) => {
    const name = nameOf(key, note), before = found.get(name);
    if (before !== undefined) return before;
    let hit: { href: string; from: number } | null = null;
    for (const d of all.get(name) ?? []) { const href = valid(state, d); if (href !== null && mayLink(href)) { hit = { href, from: d.from }; break; } }
    found.set(name, hit);
    return hit;
  };
  return { href: (label) => find(labelKey(label), false)?.href ?? null, note: (label) => find(label, true)?.from ?? null };
}

/** Of a piece of the document that is drawn by itself: the references in it that are defined outside or inside it. Plain data — two
 *  drawings of the same source with the same references are the same. */
export type Used = { links: Record<string, string>; notes: string[] };
export function usedIn(refs: References, src: string): Used {
  const links: Record<string, string> = Object.create(null) as Record<string, string>, notes = new Set<string>();
  for (const m of src.matchAll(/\[((?:[^[\]\\]|\\.)+)\]/g)) {
    if (/^\^\S+$/.test(m[1]) && refs.note(m[1].slice(1)) !== null) notes.add(m[1].slice(1));
    const href = refs.href(m[1]);
    if (href !== null) links[labelKey(m[1])] = href;
  }
  return { links, notes: [...notes] };
}
export const usedKey = (u: Used): string => JSON.stringify([Object.entries(u.links), u.notes]);
export const usedReferences = (u: Used): References => ({ href: (label) => u.links[labelKey(label)] ?? null, note: (label) => (u.notes.includes(label) ? 0 : null) });

/** What a `Link` or `Image` node is: its address and where its text ends (the closing bracket) and the whole ends — or null: plain
 *  text in brackets. */
export function linkOf(doc: Text, node: SyntaxNode, refs: References): { href: string; textTo: number; to: number } | null {
  let open: SyntaxNode | null = null, close: SyntaxNode | null = null;
  for (let c = node.firstChild; c && !close; c = c.nextSibling) {
    if (c.name !== "LinkMark") continue;
    if (!open) open = c; else close = c;
  }
  if (!open || !close) return null;
  const after = close.nextSibling;
  if (after?.name === "LinkMark") { // `(…)`
    const url = after.nextSibling?.name === "URL" ? after.nextSibling : null;
    const href = url ? targetText(doc.sliceString(url.from, url.to)) : "";
    return mayLink(href) ? { href, textTo: close.from, to: node.to } : null;
  }
  // `[text][label]` — with an empty pair or without one the text is the label.
  const label = after?.name === "LinkLabel" ? doc.sliceString(after.from + 1, after.to - 1) : "";
  const href = refs.href(label || doc.sliceString(open.to, close.from));
  return href === null ? null : { href, textTo: close.from, to: node.to };
}

/** The footnote references of a line: offset, length, label. Not the definition itself (`[^x]:` at the line's start). */
export function notesIn(line: string, refs: References): Array<{ at: number; length: number; label: string }> {
  if (!line.includes("[^")) return [];
  const own = definitionIn(line, 0);
  return [...line.matchAll(/(?<!\\)\[\^([^\s\]]+)\]/g)]
    .filter((m) => !(own?.note && own.from === m.index) && refs.note(m[1]) !== null)
    .map((m) => ({ at: m.index ?? 0, length: m[0].length, label: m[1] }));
}

/** How a footnote reference looks: its label in brackets — the definition stands in the same view under the same name. */
export const noteText = (label: string): string => `[${label}]`;
