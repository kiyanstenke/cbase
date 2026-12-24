// The live editor's rendering (ops spec 2026-12-21 "Live-Editor"): what the file viewer's reading view drew, now drawn INSIDE the
// Markdown editor (components/MarkdownEditor.tsx) — like Obsidian's live preview. The text stays the source; only where the caret is
// (or in a read-only file: nowhere) the Markdown characters show.
//
//   Blocks (a StateField: block decorations change heights): a fenced code block (coloured by Shiki, a ```mermaid diagram, a ```math
//   formula), a `$$…$$` formula, a GitHub alert `> [!NOTE]`, raw HTML, an image standing alone in its paragraph and a rule are drawn by
//   the SAME pipeline as the reading view — lib/viewer/markdown.ts renders the block's source, lib/viewer/sanitize.ts cleans it
//   (images and links resolved against the file), components/viewer/enhance.ts fills code, formulas and diagrams. With the caret inside,
//   the block shows its source. Tables stay the editor's own grid (MarkdownEditor `tablesField`).
//   Raw HTML that opens in one block and closes in a later one (`<details>` with blank lines around its content, `<div align>`) is ONE
//   block from the opening to the closing tag (`htmlSpans`): drawn piece by piece it would be an empty box above its content. Not when it
//   wraps most of a longer document (`<div align="center">` around a README): a click would turn all of it into source.
//   A click into such a block puts the caret where the clicked words stand in the source (`placeIn`), and that line stays under the pointer.
//   Inline (a ViewPlugin, per visible line, not on the caret's line): an image becomes the picture, `$x$` the formula, a link shows its
//   text only (a click opens it — in an editable file with ⌘/Ctrl), a task marker `[ ]`/`[x]` a checkbox that toggles the text.
//   Which brackets are a link, an image or a footnote and which are text says lib/md-links.ts, with the definitions of the whole document.
//
// Every foreign part goes through the sanitizer or KaTeX (`trust: false`); the editor itself never puts a file's HTML into the page.
import DOMPurify from "dompurify";
import katex from "katex";
import { HighlightStyle, syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { type EditorState, type Extension, Facet, type Range, StateField, type Text } from "@codemirror/state";
import { NOTE_HREF, renderMarkdown, type AlertTitles } from "@/lib/viewer/markdown";
import { sanitizeHtml } from "@/lib/viewer/sanitize";
import { resolveReference } from "@/lib/md-preview";
import { enhance, type EnhanceTexts } from "@/components/viewer/enhance";
import { LiveDrawn, ReadingMode, blockNew, focusField, hide } from "@/lib/md-editor-state";
import { type Used, definitionsField, linkOf, mayLink, noteText, notesIn, referencesOf, targetText, usedIn, usedKey } from "@/lib/md-links";
export { targetText };
// The reading view's styles for the drawn blocks (`.md-doc`), and KaTeX's — wherever the live set is loaded.
import "katex/dist/katex.min.css";
import "../viewer.css";

/** What the live rendering needs from its host: the file (references resolve against it) and where its neighbours are. */
export type LiveContext = {
  path: string;
  /** The address of a file next to it (an image of the document); null: not loaded (a text that is no file). */
  imageUrl: (path: string) => string | null;
  /** A link to another file of the same root, or a heading of this one (`#id`); `view` is the editor it was clicked in. */
  onLink: (href: string, view?: EditorView) => void;
  /** Bring a line (0-based) to the top — a footnote's definition. Default: the editor scrolls itself. */
  toLine?: (line: number) => void;
  titles: AlertTitles;
  texts: EnhanceTexts;
  /** A link outward (default: a new window; the iOS page hands it to the app — its web view opens no windows). */
  onExternal?: (href: string) => void;
  /** A touch screen: a tap on a drawn link opens it even in an editable text (there is no ⌘); on its own line the Markdown shows,
   *  and a tap there puts the caret. */
  openOnTap?: boolean;
};

export const LiveCtx = Facet.define<LiveContext, LiveContext | null>({ combine: (v) => (v.length ? v[v.length - 1] : null) });

// ── The reading view's pipeline for one block ──────────────────────────────────────────────────────────────────────────────────

/** The block's source as the reading view draws it: rendered, cleaned, images and links resolved against the file. `used`: what its
 *  references resolve to when the definitions stand elsewhere in the document. */
export function blockHtml(src: string, ctx: LiveContext, used?: Used): string {
  const r = renderMarkdown(src, ctx.titles, used);
  return sanitizeHtml(DOMPurify, r.html, {
    image: (s) => imageAddress(s, ctx),
    link: (href) => {
      const v = resolveReference(ctx.path, href);
      if (v.kind === "extern") return { href: v.href, external: true };
      if (v.kind === "anchor" || v.kind === "file") return { href, external: false };
      return null;
    },
  });
}

/** An image's address: a data image, one from outside (no referrer — the viewer's rule E15), or the file next to this one. */
export function imageAddress(src: string, ctx: LiveContext): string | null {
  if (/^data:image\//i.test(src)) return src;
  const v = resolveReference(ctx.path, src);
  if (v.kind === "extern" && /^https?:/i.test(v.href)) return v.href;
  return v.kind === "file" ? ctx.imageUrl(v.path) : null;
}

type RichKind = "code" | "math" | "alert" | "html" | "image" | "rule";
const ALERT = /^\s{0,3}>\s*\[!(note|tip|important|warning|caution)\]/i;

/** Which top-level node the reading view draws as a block — or null (the editor's own styling covers it). */
export function richKind(name: string, doc: Text, from: number, to: number, onlyImages: boolean): RichKind | null {
  if (name === "FencedCode") return "code";
  if (name === "HTMLBlock") return "html";
  if (name === "HorizontalRule") return "rule";
  if (name === "Blockquote") return ALERT.test(doc.lineAt(from).text) ? "alert" : null;
  if (name === "Paragraph") {
    const text = doc.sliceString(from, to).trim();
    if (text.length >= 4 && text.startsWith("$$") && text.endsWith("$$")) return "math";
    if (onlyImages) return "image";
  }
  return null;
}

/** An image that arrives or fails after it was drawn changes the height of its line or block; the editor is told, for it places line
 *  numbers, clicks and the caret by the heights it measured. These events do not bubble, so they are caught on the way down. */
function measured(el: HTMLElement, view: EditorView): void {
  for (const event of ["load", "error"]) el.addEventListener(event, () => view.requestMeasure(), true);
}

class RichWidget extends WidgetType {
  constructor(readonly src: string, readonly kind: RichKind, readonly ctx: LiveContext, readonly writable: boolean, readonly used: Used) { super(); }
  eq(o: RichWidget) { return o.src === this.src && o.kind === this.kind && o.ctx === this.ctx && o.writable === this.writable && usedKey(o.used) === usedKey(this.used); }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = `cm-live-block md-doc cm-live-${this.kind}`;
    measured(box, view);
    box.innerHTML = blockHtml(this.src, this.ctx, this.used);
    let live = true;
    void enhance(box, this.ctx.texts, () => live && box.isConnected).then(() => { if (live) view.requestMeasure(); });
    box.addEventListener("mousedown", (e) => {
      const target = e.target as HTMLElement;
      // A link, a copy button or a checkbox inside the drawing are the drawing's.
      if (target.closest("a, button, input, summary")) return;
      if (!this.writable) return;
      e.preventDefault();
      // Into the source: the caret there shows the block's text — in raw HTML at the clicked words, otherwise at its first line of
      // CONTENT (typing must not land before a fence).
      const start = view.posAtDOM(box);
      const pos = Math.min(this.kind === "html" ? start + clickedPlace(box, e, this.src) : caretInto(view.state.doc, start, this.kind), view.state.doc.length);
      view.focus();
      // The source is not as high as the drawing was: a longer block keeps the clicked line where it was. (On the iOS page the app scrolls.)
      const stay = this.kind === "html" && !this.ctx.openOnTap
        ? EditorView.scrollIntoView(pos, { y: "start", yMargin: Math.max(0, e.clientY - view.scrollDOM.getBoundingClientRect().top - view.defaultLineHeight / 2) }) : [];
      view.dispatch({ selection: { anchor: pos }, effects: stay, scrollIntoView: false });
    });
    box.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-md-href]");
      if (!a) return;
      e.preventDefault();
      const href = a.dataset.mdHref ?? "";
      if (href.startsWith(NOTE_HREF)) toNote(view, this.ctx, decodeURIComponent(href.slice(NOTE_HREF.length)));
      else this.ctx.onLink(href, view);
    });
    // `destroy` has no hook here; a block drawn anew replaces this box, and `live` stops the slow work of the old one.
    (box as unknown as { cbStop?: () => void }).cbStop = () => { live = false; };
    return box;
  }
  destroy(dom: HTMLElement) { (dom as unknown as { cbStop?: () => void }).cbStop?.(); }
  ignoreEvent() { return true; }
}

/** Where the words at `offset` of the drawn `text` stand in a block's source: looked for from the source line `line` on; without them the
 *  start of that line. */
export function placeIn(src: string, line: number, text: string, offset: number): number {
  let from = 0;
  for (let i = 0; i < line; i++) { const next = src.indexOf("\n", from); if (next < 0) break; from = next + 1; }
  // The whole text first, then the word that was clicked (an entity or a mark beside it is written differently in the source).
  const whole = text.trim() ? src.indexOf(text, from) : -1;
  if (whole >= 0) return whole + Math.min(offset, text.length);
  const before = /\S*$/.exec(text.slice(0, offset))?.[0] ?? "", word = before + (/^\S*/.exec(text.slice(offset))?.[0] ?? "");
  const at = word ? src.indexOf(word, from) : -1;
  return at >= 0 ? at + before.length : from;
}

/** The same for a click: the renderer marks its blocks with their source line (`data-line`), the browser names the character. */
function clickedPlace(box: HTMLElement, e: MouseEvent, src: string): number {
  const target = e.target as HTMLElement;
  let line = 0;
  for (const b of box.querySelectorAll<HTMLElement>("[data-line]")) {
    if (b !== target && !b.contains(target) && !(b.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    line = Number(b.dataset.line) || 0;
  }
  const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  const place = range ? null : document.caretPositionFromPoint?.(e.clientX, e.clientY); // Firefox
  const node = range?.startContainer ?? place?.offsetNode;
  const words = node?.nodeType === Node.TEXT_NODE && box.contains(node) ? node.nodeValue ?? "" : "";
  return placeIn(src, line, words, range?.startOffset ?? place?.offset ?? 0);
}

/** Where a click on a drawn block puts the caret: the first line of its content — after a code fence or a `$$` line, after an
 *  alert's `> [!NOTE]` line and its `> `; otherwise the block's start. */
export function caretInto(doc: Text, from: number, kind: RichKind): number {
  const first = doc.lineAt(from);
  const next = first.number < doc.lines ? doc.line(first.number + 1) : null;
  if (kind === "code") return next ? next.from : first.to;
  if (kind === "math") return first.text.trim() === "$$" && next ? next.from : from + 2;
  if (kind === "alert" && next) return next.from + (/^\s{0,3}>\s?/.exec(next.text)?.[0].length ?? 0);
  return from;
}

/** The paragraph consists of images only (and blanks): drawn as a block, like the reading view's figure. */
function imagesOnly(state: EditorState, node: { from: number; to: number; firstChild: unknown }): boolean {
  const tree = syntaxTree(state);
  let images = 0;
  let other = false;
  tree.iterate({
    from: node.from, to: node.to,
    enter: (n) => {
      if (n.from < node.from || n.to > node.to) return;
      if (n.name === "Paragraph") return;
      if (n.name === "Image") { images++; return false; }
      other = true;
      return false;
    },
  });
  if (other || !images) return false;
  // Text between the images (not a node) makes it a sentence with pictures, not a figure.
  let rest = state.doc.sliceString(node.from, node.to);
  tree.iterate({ from: node.from, to: node.to, enter: (n) => { if (n.name === "Image") { rest = rest.replace(state.doc.sliceString(n.from, n.to), ""); return false; } return undefined; } });
  return !rest.trim();
}

/** From this many lines on a wrapper around more than half of the document is no block of its own. */
const LONG_BLOCK = 30;
const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^'"<>])*>/gi;

/** Of a document's raw HTML blocks (in order), which belong together: [first, last] index of every stretch whose tags open in one block
 *  and close in a later one, outermost only. One pass; a tag that is never closed (`<br>`, a forgotten one) holds nothing. `joins`:
 *  whether a stretch may be one block — otherwise those inside it stand for themselves. */
export function htmlSpans(blocks: readonly string[], joins: (first: number, last: number, tag: string) => boolean = () => true): Array<[number, number]> {
  const open: Array<{ tag: string; block: number }> = [];
  const spans: Array<[number, number]> = [];
  blocks.forEach((html, block) => {
    for (const m of html.matchAll(TAG)) {
      const tag = m[2]?.toLowerCase();
      if (!tag) continue; // a comment
      if (!m[1]) { open.push({ tag, block }); continue; }
      const at = open.findLastIndex((o) => o.tag === tag);
      if (at < 0) continue;
      let first = open[at].block;
      open.length = at;
      if (first === block || !joins(first, block, tag)) continue;
      while (spans.length && spans[spans.length - 1][1] >= first) first = Math.min(first, spans.pop()![0]);
      spans.push([first, block]);
    }
  });
  return spans;
}

/** The drawn blocks of a state (exported for web/test/live-editor.test.mjs). */
export function richDecorations(state: EditorState): DecorationSet {
  const ctx = state.facet(LiveCtx);
  if (!ctx) return Decoration.none;
  const reading = state.facet(ReadingMode) || !state.field(focusField);
  const editable = !state.facet(ReadingMode);
  const sel = state.selection.main;
  const doc = state.doc;
  const ranges: Range<Decoration>[] = [];
  const top = syntaxTree(state).topNode;
  const html: Array<{ from: number; to: number }> = [];
  for (let n = top.firstChild; n; n = n.nextSibling) if (n.name === "HTMLBlock") html.push({ from: n.from, to: n.to });
  // Where a stretch of raw HTML starts → where it ends.
  const joins = (first: number, last: number, tag: string) => tag === "details" // it folds, however long it is
    || doc.lineAt(html[last].to).number - doc.lineAt(html[first].from).number < LONG_BLOCK || html[last].to - html[first].from < doc.length / 2;
  const refs = referencesOf(state);
  const spans = new Map(htmlSpans(html.map((h) => doc.sliceString(h.from, h.to)), joins).map(([a, b]) => [html[a].from, html[b].to]));
  let drawnTo = -1;
  for (let n = top.firstChild; n; n = n.nextSibling) {
    if (n.from < drawnTo) continue; // inside the stretch before
    const kind = richKind(n.name, doc, n.from, n.to, n.name === "Paragraph" && imagesOnly(state, n));
    if (!kind) continue;
    const end = spans.get(n.from) ?? n.to;
    drawnTo = end;
    // Block decorations cover whole lines.
    const from = doc.lineAt(n.from).from;
    const endLine = doc.lineAt(end);
    const to = endLine.from === end && end > from ? doc.lineAt(end - 1).to : endLine.to;
    if (!reading && sel.from <= to && sel.to >= from) {
      // The source of a code block or formula being edited stands on the code ground, so its extent stays visible.
      if (kind === "code" || kind === "math") for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++) ranges.push(Decoration.line({ class: "cm-live-source" }).range(doc.line(l).from));
      continue;
    }
    const src = doc.sliceString(from, to);
    const used = usedIn(refs, kind === "code" || kind === "math" || kind === "rule" ? "" : src);
    ranges.push(Decoration.replace({ widget: new RichWidget(src, kind, ctx, editable, used), block: true }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

/** The top-level block the caret stands in (a range selection: always "new" — it may span several blocks). A caret moving inside one
 *  block, or between plain lines, changes no drawing: the whole document is not walked on every arrow key. */
export function caretBlock(state: EditorState): string {
  const sel = state.selection.main;
  if (!sel.empty) return `range:${sel.from}:${sel.to}`;
  let n = syntaxTree(state).resolveInner(sel.head, 1);
  while (n.parent && n.parent.parent) n = n.parent;
  if (!n.parent) n = syntaxTree(state).resolveInner(sel.head, -1);
  while (n.parent && n.parent.parent) n = n.parent;
  return n.parent ? `${n.from}:${n.to}` : "none";
}

type RichState = { deco: DecorationSet; at: string };
export const richField = StateField.define<RichState>({
  create: (s) => ({ deco: richDecorations(s), at: caretBlock(s) }),
  update: (v, tr) => {
    if (!blockNew(tr) && tr.startState.facet(LiveCtx) === tr.state.facet(LiveCtx)) return v;
    const at = caretBlock(tr.state);
    // Only the caret moved (same text, tree, focus, mode) and it stays in the same block: the drawing stays.
    const caretOnly = !tr.docChanged && syntaxTree(tr.state) === syntaxTree(tr.startState) && !tr.effects.length
      && tr.startState.facet(ReadingMode) === tr.state.facet(ReadingMode) && tr.startState.facet(LiveCtx) === tr.state.facet(LiveCtx);
    if (caretOnly && at === v.at) return v;
    return { deco: richDecorations(tr.state), at };
  },
  provide: (f) => [definitionsField, EditorView.decorations.from(f, (v) => v.deco)],
});

/** To the definition of a footnote. */
function toNote(view: EditorView, ctx: LiveContext, label: string) {
  const at = referencesOf(view.state).note(label);
  if (at === null) return;
  const line = view.state.doc.lineAt(at);
  if (ctx.toLine) ctx.toLine(line.number - 1);
  else view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 8 }) });
}

// ── Inline ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

class ImageWidget extends WidgetType {
  constructor(readonly url: string, readonly alt: string) { super(); }
  eq(o: ImageWidget) { return o.url === this.url && o.alt === this.alt; }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    measured(img, view);
    img.src = this.url;
    img.alt = this.alt;
    img.className = "cm-live-image";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    return img;
  }
  ignoreEvent() { return false; }
}

class MathWidget extends WidgetType {
  constructor(readonly tex: string) { super(); }
  eq(o: MathWidget) { return o.tex === this.tex; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-live-math";
    try { katex.render(this.tex, span, { displayMode: false, throwOnError: false, output: "htmlAndMathml", strict: "ignore", trust: false }); }
    catch { span.textContent = `$${this.tex}$`; }
    return span;
  }
  ignoreEvent() { return false; }
}

class NoteWidget extends WidgetType {
  constructor(readonly label: string) { super(); }
  eq(o: NoteWidget) { return o.label === this.label; }
  toDOM() {
    const sup = document.createElement("sup");
    sup.className = "cm-live-link cm-live-note";
    sup.dataset.liveNote = this.label;
    sup.textContent = noteText(this.label);
    return sup;
  }
  ignoreEvent() { return false; }
}

class TaskWidget extends WidgetType {
  // Not `editable`: a widget field of that name overrides CodeMirror's getter and throws when the widget is made.
  constructor(readonly checked: boolean, readonly writable: boolean) { super(); }
  eq(o: TaskWidget) { return o.checked === this.checked && o.writable === this.writable; }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.disabled = !this.writable;
    box.className = "cm-live-task";
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (!this.writable) return;
      // The marker `[ ]`/`[x]` under the box: its position comes from the DOM (the widget is reused for equal text).
      const change = toggleTask(view.state.doc, view.posAtDOM(box));
      if (change) view.dispatch({ changes: change });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

/** The change that ticks or unticks the task marker at `pos` (`[ ]` ↔ `[x]`, the text decides, not the box) — or null. */
export function toggleTask(doc: Text, pos: number): { from: number; to: number; insert: string } | null {
  const marker = doc.sliceString(pos, pos + 3);
  if (!/^\[[ xX]\]$/.test(marker)) return null;
  return { from: pos + 1, to: pos + 2, insert: marker[1] === " " ? "x" : " " };
}

// `$x$` outside code: the reading view's rule (lib/viewer/markdown.ts `mathInline`) — no blank after the opening `$`, none before the
// closing one, no digit after it ("$5 and $6" stays text).
const INLINE_MATH = /(?<![\\$])\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?![$\d])/g;

/** The inline formulas of one line: offset in the line, length, TeX. */
export function inlineMath(line: string): Array<{ at: number; length: number; tex: string }> {
  return [...line.matchAll(INLINE_MATH)].map((m) => ({ at: m.index ?? 0, length: m[0].length, tex: m[1] }));
}

/** Positions inside inline code, a code block or a link's address on [from, to): math there is text. */
function codeSpans(state: EditorState, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  syntaxTree(state).iterate({ from, to, enter: (n) => {
    if (n.name === "InlineCode" || n.name === "FencedCode" || n.name === "CodeBlock" || n.name === "URL" || n.name === "HTMLBlock") { out.push([n.from, n.to]); return false; }
    return undefined;
  } });
  return out;
}

const plainText = Decoration.mark({ class: "cm-live-plain" });

function inlineDecorations(view: EditorView): DecorationSet {
  const state = view.state;
  const ctx = state.facet(LiveCtx);
  if (!ctx) return Decoration.none;
  const reading = state.facet(ReadingMode) || !view.hasFocus;
  const editable = !state.facet(ReadingMode);
  const sel = state.selection.main;
  const doc = state.doc;
  const refs = referencesOf(state);
  const ranges: Range<Decoration>[] = [];
  const plain = new Set<number>(); // where brackets that are no link start
  // Whether the caret stands in one of the lines of [from, to]: then all of it shows its source.
  const onCaretLine = (from: number, to = from) => !reading && sel.from <= doc.lineAt(to).to && sel.to >= doc.lineAt(from).from;
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: (n) => {
        const name = n.name;
        if (name === "FencedCode" || name === "CodeBlock" || name === "HTMLBlock" || name === "Table") return false;
        if (name === "Image") {
          const image = linkOf(doc, n.node, refs);
          if (!image) { ranges.push(plainText.range(n.from, n.to)); return false; }
          if (onCaretLine(n.from, image.to)) return false;
          const address = image.href ? imageAddress(image.href, ctx) : null;
          if (!address) return false;
          const text = doc.sliceString(n.from, n.to);
          const alt = /^!\[([^\]]*)\]/.exec(text)?.[1] ?? "";
          ranges.push(...hide(doc, n.from, image.to, new ImageWidget(address, alt)));
          return false;
        }
        if (name === "Link") {
          const link = linkOf(doc, n.node, refs);
          // Brackets without an address: text, as the reading view shows it (the parser's highlighting colours them like a link).
          if (!link) { plain.add(n.from); ranges.push(plainText.range(n.from, n.to)); return undefined; }
          // The text carries the target; a click opens it (LiveCtx `onLink` or a new window).
          ranges.push(Decoration.mark({ class: "cm-live-link", attributes: { "data-live-href": link.href } }).range(n.from, link.to));
          if (onCaretLine(n.from, link.to)) return undefined;
          // The opening bracket, and everything from the closing one on in one piece: `](…)`, `][…]`.
          ranges.push(...hide(doc, n.from, n.from + 1), ...hide(doc, link.textTo, link.to));
          return undefined;
        }
        // `[^x]: …` with a single word behind it is a link definition to the parser; it is a footnote's.
        if (name === "LinkReference" && /^\[\^[^\s\]]+\]:/.test(doc.sliceString(n.from, Math.min(n.to, n.from + 300)))) { ranges.push(plainText.range(n.from, n.to)); return false; }
        if (name === "Autolink" || (name === "URL" && ((n.node.parent?.name !== "Link" && n.node.parent?.name !== "Image") || plain.has(n.node.parent.from)))) {
          const href = doc.sliceString(n.from, n.to).replace(/^<|>$/g, "");
          if (!mayLink(href)) return false;
          ranges.push(Decoration.mark({ class: "cm-live-link", attributes: { "data-live-href": href } }).range(n.from, n.to));
          return false;
        }
        if (name === "TaskMarker") {
          if (onCaretLine(n.from)) return false;
          const checked = /x/i.test(doc.sliceString(n.from, n.to));
          ranges.push(...hide(doc, n.from, n.to, new TaskWidget(checked, editable)));
          if (checked) {
            const line = doc.lineAt(n.from);
            if (n.to < line.to) ranges.push(Decoration.mark({ class: "cm-live-done" }).range(n.to, line.to));
          }
          return false;
        }
        return undefined;
      },
    });
    // Inline formulas and footnotes, per line (the parser has no node for them).
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      const notes = onCaretLine(line.from) ? [] : notesIn(line.text, refs);
      if (notes.length) {
        const code = codeSpans(state, line.from, line.to);
        for (const m of notes) {
          const a = line.from + m.at, b = a + m.length;
          if (!code.some(([x, y]) => a < y && b > x)) ranges.push(...hide(doc, a, b, new NoteWidget(m.label)));
        }
      }
      if (!onCaretLine(line.from) && line.text.includes("$")) {
        const code = codeSpans(state, line.from, line.to);
        for (const m of inlineMath(line.text)) {
          const a = line.from + m.at;
          const b = a + m.length;
          if (code.some(([x, y]) => a < y && b > x)) continue;
          // A `$$…$$` paragraph is drawn as a block (richField).
          if (line.text.trim().startsWith("$$")) continue;
          ranges.push(...hide(doc, a, b, new MathWidget(m.tex)));
        }
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges, true);
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = inlineDecorations(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged
        || syntaxTree(u.state) !== syntaxTree(u.startState)
        || u.startState.facet(ReadingMode) !== u.state.facet(ReadingMode)
        || u.startState.facet(LiveCtx) !== u.state.facet(LiveCtx)) {
        this.decorations = inlineDecorations(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** Whether a click on a link at `pos` opens it: read-only at once; editable with ⌘/Ctrl (a plain click puts the caret, as in
 *  Obsidian) — on a touch screen also a plain tap, as long as the link's line is drawn (not the caret's line). */
export function linkOpens(state: EditorState, ctx: LiveContext, pos: number, modifier: boolean, focused: boolean): boolean {
  if (state.facet(ReadingMode) || modifier) return true;
  if (!ctx.openOnTap) return false;
  const line = state.doc.lineAt(pos), sel = state.selection.main;
  return !(focused && sel.from <= line.to && sel.to >= line.from);
}

// A click on a link: in a read-only file at once; in an editable one with ⌘/Ctrl (a plain click puts the caret, as in Obsidian).
const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const a = (e.target as HTMLElement | null)?.closest?.("[data-live-href], [data-live-note]") as HTMLElement | null;
    if (!a) return false;
    const ctx = view.state.facet(LiveCtx);
    const href = a.dataset.liveHref ?? "", note = a.dataset.liveNote ?? "";
    if (!ctx || !(href || note)) return false;
    if (!linkOpens(view.state, ctx, view.posAtDOM(a), e.metaKey || e.ctrlKey, view.hasFocus)) return false;
    e.preventDefault();
    if (note) { toNote(view, ctx, note); return true; }
    const v = resolveReference(ctx.path, href);
    if (v.kind === "extern") (ctx.onExternal ?? ((h: string) => window.open(h, "_blank", "noopener,noreferrer")))(v.href);
    else if (v.kind === "anchor" || v.kind === "file") ctx.onLink(href, view);
    return true;
  },
});

/** The text's styles as the reading view draws them (components/viewer/viewer.css `.md-doc`): headings in its sizes, links in the
 *  accent, code on its ground — the live surface must not look smaller than the preview it replaces. */
export const liveHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "1.85em", color: "var(--color-fg)", fontWeight: "700", lineHeight: "1.3" },
  { tag: tags.heading2, fontSize: "1.45em", color: "var(--color-fg)", fontWeight: "700", lineHeight: "1.3" },
  { tag: tags.heading3, fontSize: "1.2em", color: "var(--color-fg)", fontWeight: "650" },
  { tag: tags.heading4, fontSize: "1.05em", color: "var(--color-fg)", fontWeight: "650" },
  { tag: tags.heading5, fontSize: "0.95em", color: "var(--color-fg)", fontWeight: "650" },
  { tag: tags.heading6, fontSize: "0.9em", fontWeight: "650", color: "var(--color-dim)" },
  { tag: tags.strong, fontWeight: "650" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through", opacity: "0.7" },
  { tag: tags.monospace, fontFamily: "var(--font-mono)", fontSize: "0.88em", background: "var(--color-code)", borderRadius: "5px", padding: "0.1em 0.3em" },
  { tag: tags.link, color: "var(--color-accent)" },
  { tag: tags.url, color: "var(--color-dim)" },
  { tag: tags.quote, color: "var(--color-dim)" },
  { tag: tags.processingInstruction, color: "var(--color-dim)" },
]);

export const liveTheme = EditorView.theme({
  // The space around a block is padding: CodeMirror measures a block without its margin, everything below would stand beside its place.
  // `normal`: the editor's own `pre-wrap` would turn the drawn HTML's line breaks into empty lines.
  ".cm-live-block": { margin: "0", padding: "6px 0 !important", fontFamily: "var(--font-sans)", whiteSpace: "normal" },
  ".cm-live-block pre": { whiteSpace: "pre" },
  ".cm-live-block > :first-child": { marginTop: "0" },
  ".cm-live-block > :last-child": { marginBottom: "0" },
  ".cm-live-source": { fontFamily: "var(--font-mono)", fontSize: "0.88em", background: "var(--color-code)" },
  ".cm-live-image": { maxWidth: "100%", borderRadius: "8px", verticalAlign: "middle" },
  ".cm-live-link": { color: "var(--color-accent)", textDecoration: "underline", textUnderlineOffset: "2px", cursor: "pointer" },
  ".cm-live-note": { textDecoration: "none", fontSize: "0.8em", lineHeight: "1" },
  // Two classes deep: above the colour the highlighting gives the parser's links and their brackets.
  ".cm-live-plain.cm-live-plain, .cm-live-plain.cm-live-plain > span:not(.cm-live-link)": { color: "inherit" },
  ".cm-live-task": { margin: "0 0.45em 0 0", verticalAlign: "middle", accentColor: "var(--color-accent)", cursor: "pointer" },
  ".cm-live-done": { textDecoration: "line-through", opacity: "0.6" },
  ".cm-live-rule hr": { border: "none", borderTop: "1px solid var(--color-edge)", margin: "12px 0" },
});

/** The live rendering for a file: context (path, neighbours, texts), the block field, the inline plugin, link clicks, the theme. */
export function liveRendering(ctx: LiveContext): Extension[] {
  return [LiveCtx.of(ctx), LiveDrawn.of(true), richField, inlinePlugin, linkClicks, liveTheme];
}
