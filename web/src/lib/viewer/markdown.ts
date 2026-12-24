// The file viewer's Markdown: source → HTML (NOT yet sanitized; lib/viewer/sanitize.ts does that, the DOM post pass in
// components/viewer/MarkdownDocument.tsx draws code, formulas and diagrams afterwards). A pure leaf without React or the DOM so the iOS
// app can carry the same rendering (spec "Datei-Viewer", step 3). The chat keeps its light renderer (components/Markdown.tsx) and never
// imports this file (guard: web/test/viewer.test.mjs).
//
// What markdown-it does NOT do by itself and is added here:
//   - `data-line` (0-based source line) on every TOP-LEVEL block — the contract of the scroll sync with the editor (lib/md-preview.ts
//     `positionForLine`/`lineForPosition`, components/code/MarkdownPreview.tsx `previewBlocks`); a table carries it on its scroll wrapper;
//   - headings carry `HEADING_MARKER` and an `id` from `anchorIds` (the same slugs the preview's `#anchor` links resolve);
//   - the outline (headings with level, text, id, line) for the table of contents;
//   - task lists (`- [ ]`, `- [x]`) as disabled checkboxes;
//   - math: `$…$` inline, `$$…$$` as a block and ```math fences become placeholders (`md-math`, `md-math-block`, `data-tex`) that KaTeX
//     fills after mounting — so KaTeX is only loaded for a document that has math;
//   - ```mermaid fences become a placeholder (`md-mermaid`) with the source inside, which Mermaid replaces after mounting;
//   - every other fence becomes `<pre class="md-code" data-lang>` with escaped text, which Shiki colours after mounting.
// Alerts (`> [!NOTE]`) come from markdown-it-github-alerts, footnotes from markdown-it-footnote. Raw HTML is allowed (`<details>`,
// `<kbd>`, `<br>`) and is cleaned afterwards — this file never decides what is safe.
import markdownIt, { type MarkdownIt, type Token as MdToken } from "markdown-it";
import footnote from "markdown-it-footnote";
import alerts from "markdown-it-github-alerts";
import { anchorIds } from "../md-preview.js";

/** The attribute that marks a heading (the same name as components/Markdown.tsx `HEADING_MARKER`, which the preview searches by). */
export const HEADING_MARKER = "data-md-heading";

type Token = MdToken;

/** The titles of the alert boxes, translated by the caller (key: lower-case marker). */
export type AlertTitles = Partial<Record<"note" | "tip" | "important" | "warning" | "caution", string>>;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The plain text of an inline token (what the heading reads as, like `textContent` of the rendered heading). */
function plainText(inline: Token | undefined): string {
  if (!inline?.children) return inline?.content ?? "";
  return inline.children.map((c: Token) => (c.type === "text" || c.type === "code_inline" || c.type === "html_inline" ? (c.type === "html_inline" ? "" : c.content) : c.children ? plainText(c) : "")).join("");
}

// ── Math ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `$x$`: the opening `$` is not followed by a space, the closing one not preceded by one and not followed by a digit ("$5 and $6" stays
// text, like pandoc's tex_math_dollars). `$$` inline is display math in one line.
function mathInline(state: { src: string; pos: number; posMax: number; push: (t: string, tag: string, n: number) => Token }, silent: boolean): boolean {
  const { src, pos } = state;
  if (src[pos] !== "$") return false;
  const display = src[pos + 1] === "$";
  const open = display ? 2 : 1;
  const start = pos + open;
  if (start >= state.posMax) return false;
  if (!display && /\s/.test(src[start])) return false;
  let end = start;
  for (;;) {
    end = src.indexOf(display ? "$$" : "$", end);
    if (end < 0 || end >= state.posMax) return false;
    if (src[end - 1] === "\\") { end += 1; continue; }
    break;
  }
  if (end === start) return false;
  if (!display && (/\s/.test(src[end - 1]) || /\d/.test(src[end + 1] ?? ""))) return false;
  if (!silent) {
    const t = state.push(display ? "math_block_inline" : "math_inline", "", 0);
    t.content = src.slice(start, end);
  }
  state.pos = end + open;
  return true;
}

// `[^x]` whose definition stands outside the piece being drawn (`Known`). One defined inside it stays the footnote plugin's.
function knownNote(state: { src: string; pos: number; env: { knownNotes?: string[]; footnotes?: { refs?: Record<string, number> } }; push: (t: string, tag: string, n: number) => Token }, silent: boolean): boolean {
  if (!state.env.knownNotes?.length) return false;
  const m = /^\[\^([^\s\]]+)\]/.exec(state.src.slice(state.pos, state.pos + 300));
  if (!m || !state.env.knownNotes.includes(m[1]) || state.env.footnotes?.refs?.[`:${m[1]}`] !== undefined) return false;
  if (!silent) state.push("known_note", "", 0).content = m[1];
  state.pos += m[0].length;
  return true;
}

function mathBlock(state: { bMarks: number[]; tShift: number[]; eMarks: number[]; src: string; line: number; push: (t: string, tag: string, n: number) => Token; sCount: number[]; blkIndent: number }, startLine: number, endLine: number, silent: boolean): boolean {
  const begin = state.bMarks[startLine] + state.tShift[startLine];
  const first = state.src.slice(begin, state.eMarks[startLine]);
  if (!first.startsWith("$$")) return false;
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const rest = first.slice(2);
  // One line: `$$ x $$`.
  if (rest.trimEnd().endsWith("$$") && rest.trim().length >= 2) {
    if (silent) return true;
    const t = state.push("math_block", "div", 0);
    t.content = rest.trimEnd().slice(0, -2).trim();
    t.map = [startLine, startLine + 1];
    state.line = startLine + 1;
    return true;
  }
  let next = startLine;
  const lines = [rest];
  let closed = false;
  while (++next < endLine) {
    const s = state.bMarks[next] + state.tShift[next];
    const line = state.src.slice(s, state.eMarks[next]);
    if (line.trimEnd().endsWith("$$")) { lines.push(line.trimEnd().slice(0, -2)); closed = true; break; }
    lines.push(state.src.slice(state.bMarks[next], state.eMarks[next]));
  }
  if (!closed) return false;
  if (silent) return true;
  const t = state.push("math_block", "div", 0);
  t.content = lines.join("\n").trim();
  t.map = [startLine, next + 1];
  state.line = next + 1;
  return true;
}

// ── Task lists ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TASK = /^\[([ xX])\][ \t]+/;
function taskLists(tokens: Token[], TokenClass: new (type: string, tag: string, nesting: number) => Token): void {
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i];
    if (inline.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
    const m = TASK.exec(inline.content);
    const head = inline.children?.[0];
    if (!m || !head || head.type !== "text" || !TASK.test(head.content)) continue;
    head.content = head.content.replace(TASK, "");
    inline.content = inline.content.replace(TASK, "");
    const box = new TokenClass("html_inline", "", 0);
    box.content = `<input type="checkbox" class="md-task" disabled${m[1] === " " ? "" : " checked"}> `;
    inline.children!.unshift(box);
    const li = tokens[i - 2];
    li.attrJoin("class", "md-task-item");
    // The list itself: no bullets (only once per list).
    for (let k = i - 3; k >= 0; k--) {
      const o = tokens[k];
      if ((o.type === "bullet_list_open" || o.type === "ordered_list_open") && o.level === li.level - 1) {
        if (!String(o.attrGet("class") ?? "").includes("md-task-list")) o.attrJoin("class", "md-task-list");
        break;
      }
    }
  }
}

// ── The instance ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const instances = new Map<string, MarkdownIt>();

function build(titles: AlertTitles): MarkdownIt {
  const md = markdownIt({ html: true, linkify: true, typographer: false, breaks: false });
  md.use(footnote);
  // The icons come from CSS (no inline SVG through the sanitizer), the titles from the caller's language.
  md.use(alerts, { icons: { note: "", tip: "", important: "", warning: "", caution: "" }, titles: { ...titles } });
  md.inline.ruler.after("escape", "math_inline", mathInline as never);
  md.inline.ruler.before("link", "known_note", knownNote as never);
  md.block.ruler.before("fence", "math_block", mathBlock as never, { alt: ["paragraph", "reference", "blockquote", "list"] });

  md.core.ruler.push("cbase_viewer", (state) => {
    const tokens = state.tokens;
    taskLists(tokens, state.Token as never);
    // Heading ids over ALL headings in order (duplicates get "-1", "-2" like the preview's links expect).
    const headings: { open: Token; text: string }[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === "heading_open") headings.push({ open: tokens[i], text: plainText(tokens[i + 1]) });
    }
    const ids = anchorIds(headings.map((h) => h.text));
    headings.forEach((h, i) => { h.open.attrSet("id", ids[i]); h.open.attrSet(HEADING_MARKER, ""); });
    const env = state.env as { outline?: OutlineEntry[] };
    env.outline = headings.map((h, i) => ({ level: Number(h.open.tag.slice(1)), text: h.text, id: ids[i], line: h.open.map?.[0] ?? 0 }));
    for (const t of tokens) {
      if (t.level === 0 && t.block && t.map && t.nesting >= 0) t.attrSet("data-line", String(t.map[0]));
      // Column alignment as a class: the sanitizer drops every `style` (a file must not position anything).
      if (t.type === "th_open" || t.type === "td_open") {
        const align = /text-align:\s*(left|right|center)/.exec(String(t.attrGet("style") ?? ""))?.[1];
        if (t.attrs) t.attrs = t.attrs.filter(([k]) => k !== "style");
        if (align) t.attrJoin("class", `md-align-${align}`);
      }
    }
  });

  const r = md.renderer.rules;
  // Raw HTML must not forge the renderer's marks (a block's source line, a heading, a link target, a formula): renamed, so they mean
  // nothing to the viewer, the scroll sync or the post pass.
  const foreign = (html: string) => html.replace(/\bdata-(line|md-[a-z-]*|tex)(?=[\s=>/])/gi, "data-foreign-$1");
  const rawBlock = r.html_block, rawInline = r.html_inline;
  r.html_block = (tokens, i, o, e, self) => foreign(rawBlock ? rawBlock(tokens, i, o, e, self) : tokens[i].content);
  r.html_inline = (tokens, i, o, e, self) => (tokens[i].content.startsWith('<input type="checkbox" class="md-task"') ? tokens[i].content
    : foreign(rawInline ? rawInline(tokens, i, o, e, self) : tokens[i].content));
  const line = (t: Token) => { const v = t.attrGet("data-line"); return v === null ? "" : ` data-line="${v}"`; };
  r.math_inline = (tokens, i) => `<span class="md-math" data-tex="${escapeHtml(tokens[i].content)}">${escapeHtml(tokens[i].content)}</span>`;
  r.known_note = (tokens, i) => `<sup class="footnote-ref"><a href="${escapeHtml(NOTE_HREF + encodeURIComponent(tokens[i].content))}">[${escapeHtml(tokens[i].content)}]</a></sup>`;
  r.math_block_inline = (tokens, i) => `<span class="md-math md-math-display" data-tex="${escapeHtml(tokens[i].content)}">${escapeHtml(tokens[i].content)}</span>`;
  r.math_block = (tokens, i) => `<div class="md-math-block"${line(tokens[i])} data-tex="${escapeHtml(tokens[i].content)}">${escapeHtml(tokens[i].content)}</div>\n`;
  r.fence = (tokens, i) => {
    const t = tokens[i];
    const lang = (t.info || "").trim().split(/\s+/)[0].toLowerCase();
    const code = t.content.replace(/\n$/, "");
    if (lang === "mermaid") return `<div class="md-mermaid"${line(t)}><pre class="md-mermaid-source">${escapeHtml(code)}</pre></div>\n`;
    if (lang === "math" || lang === "latex" && /^\s*\\begin/.test(code)) return `<div class="md-math-block"${line(t)} data-tex="${escapeHtml(code)}">${escapeHtml(code)}</div>\n`;
    return `<pre class="md-code"${line(t)}${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${escapeHtml(code)}</code></pre>\n`;
  };
  r.code_block = (tokens, i) => `<pre class="md-code"${line(tokens[i])}><code>${escapeHtml(tokens[i].content.replace(/\n$/, ""))}</code></pre>\n`;
  // A wide table scrolls by itself instead of widening the page; the wrapper carries the source line.
  r.table_open = (tokens, i) => { const l = line(tokens[i]); tokens[i].attrs = (tokens[i].attrs ?? []).filter(([k]) => k !== "data-line"); return `<div class="md-table"${l}><table>\n`; };
  r.table_close = () => "</table></div>\n";
  return md;
}

/** One heading of the document: its level (1–6), its text, its id (the `#anchor`) and its source line (0-based). */
export type OutlineEntry = { level: number; text: string; id: string; line: number };

/** What a PIECE of a document takes from the rest of it (the live editor draws block by block): the addresses of its reference links
 *  by label, and the labels of its footnotes. A footnote defined elsewhere is drawn as its label and leads to `NOTE_HREF` + label. */
export type Known = { links: Record<string, string>; notes: string[] };
export const NOTE_HREF = "#cbase-note:";

/** Source → HTML (to be sanitized before it reaches the DOM) and the outline. `titles`: the alert titles in the reader's language. */
export function renderMarkdown(source: string, titles: AlertTitles = {}, known?: Known): { html: string; outline: OutlineEntry[] } {
  const key = JSON.stringify(titles);
  let md = instances.get(key);
  if (!md) { md = build(titles); instances.set(key, md); }
  const env: { outline?: OutlineEntry[]; references?: Record<string, { href: string; title: string }>; knownNotes?: string[] } = {};
  if (known) {
    env.references = {};
    for (const [label, href] of Object.entries(known.links)) {
      const address = md.normalizeLink(href);
      if (md.validateLink(address)) env.references[label] = { href: address, title: "" };
    }
    env.knownNotes = known.notes;
  }
  const html = md.render(source, env);
  return { html, outline: env.outline ?? [] };
}

/** What the document needs after mounting — so a document without math never loads KaTeX, one without diagrams never Mermaid. */
export function documentNeeds(html: string): { code: boolean; math: boolean; mermaid: boolean } {
  return { code: html.includes('class="md-code"'), math: /class="md-math/.test(html), mermaid: html.includes('class="md-mermaid"') };
}
