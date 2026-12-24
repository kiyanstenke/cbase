// Square brackets in the live editor (lib/md-links.ts, components/viewer/live/extensions.ts, the table cells of MarkdownEditor.tsx): its
// parser reports every `[x]` as a link. It draws what the reading view draws — the text and the links of both are compared, on a real
// CodeMirror view in jsdom against lib/viewer/markdown.ts:
//   (1) samples: plain brackets stay as written; reference links, images and footnotes find their definition anywhere in the document,
//       also from inside a drawn block or a table; code, raw HTML and the middle of a paragraph define nothing
//   (2) random documents (seeded)
//   (3) after edits the drawing is that of a document opened anew, and an edit reads only the lines it touched
//   (4) a click on a footnote goes to its definition
//   (5) a table and a drawn block are drawn anew when a definition outside them changes; (6) many brackets, many definitions
// A definition stays visible in the live view, where it is edited; the reading view leaves it out, so its lines do not count here. A
// footnote shows its label (the definition beside it carries the same), the reading view a number: both compare as "[note]".
// Counter-tests (in memory, each red): see SABOTAGES.
//
// Run:  node --test web/test/live-links.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const LINKS = "lib/md-links.ts", LIVE = "components/viewer/live/extensions.ts", EDITOR = "components/MarkdownEditor.tsx";
const ENTRY = `export * from "@/components/viewer/live/extensions"; export { ReadingMode, focusField } from "@/lib/md-editor-state";
export { definitionsField, referencesOf } from "@/lib/md-links"; export { Live } from "@/components/viewer/lazy"; export { concealPlugin, tablesField } from "@/components/MarkdownEditor";
export { EditorState } from "@codemirror/state"; export { EditorView } from "@codemirror/view"; export { ensureSyntaxTree } from "@codemirror/language";
export { markdown, markdownLanguage } from "@codemirror/lang-markdown";`;
const CTX = { path: "a.md", imageUrl: (p) => `/file/${p}`, onLink() {}, titles: { note: "Note" }, texts: { copy: "", copied: "", diagramFailed: "" } };

const squeeze = (s) => s.replace(/\s+/g, " ").trim();
/** One link over a line break: at the end of one line of the editor and at the start of the next. */
function goesOn(x, a) {
  const l = x.closest(".cm-line"), m = a.closest(".cm-line");
  return !!l && !!m && l.nextElementSibling === m && l.textContent.trimEnd().endsWith(x.textContent) && m.textContent.startsWith(a.textContent);
}
/** Text and links of a drawing, in order. */
function shows(root) {
  const links = [], images = [];
  for (const a of root.querySelectorAll("a[href], a[data-md-href], [data-live-href]")) {
    if (a.closest("sup")) continue;
    const href = decodeURI(a.dataset.liveHref ?? a.dataset.mdHref ?? a.getAttribute("href"));
    const last = links[links.length - 1];
    // One link may be several pieces (code inside it): the pieces follow each other.
    if (last && last.href === href && (last.el.nextSibling === a || goesOn(last.el, a))) { last.text += (last.el.nextSibling === a ? "" : " ") + a.textContent; last.el = a; } else links.push({ text: a.textContent, href, el: a });
  }
  for (const i of root.querySelectorAll("img")) images.push(`${i.alt}→${i.getAttribute("src")}`);
  return { text: squeeze(root.textContent), links: links.map((l) => `${squeeze(l.text)}→${l.href}`), images };
}
function reading(b, doc) {
  const box = b.doc.createElement("div");
  box.innerHTML = b.M.blockHtml(doc, CTX);
  for (const f of box.querySelectorAll(".footnotes, .footnotes-sep")) f.remove();
  for (const s of box.querySelectorAll("sup")) s.textContent = "[note]";
  // Blocks and cells stand apart, as lines do in the editor.
  for (const p of box.querySelectorAll("p, li, div, td, th, pre, blockquote")) p.append(" ");
  return shows(box);
}
function open(b, doc, more = {}) {
  const { M } = b;
  const state = M.EditorState.create({ doc, extensions: [M.markdown({ base: M.markdownLanguage }), M.ReadingMode.of(true), M.focusField, M.concealPlugin, M.tablesField, M.liveRendering({ ...CTX, ...more })] });
  M.ensureSyntaxTree(state, doc.length, 5000);
  return new M.EditorView({ state: state.update({}).state, parent: b.doc.body });
}
function live(view, hidden = /^$/) {
  const box = view.contentDOM.cloneNode(true);
  // The editor's own: buffers beside a widget, bullets; and it keeps the backslash of an escape.
  for (const x of box.querySelectorAll(".cm-widgetBuffer, .cm-bullet")) x.remove();
  for (const l of box.querySelectorAll(".cm-line")) if (hidden.test(l.textContent)) l.remove();
  for (const s of box.querySelectorAll("sup")) s.textContent = "[note]";
  for (const p of box.querySelectorAll(".cm-line, p, li, td, th, pre, blockquote")) p.append(" ");
  const seen = shows(box);
  return { ...seen, text: seen.text.replace(/\\([[\]])/g, "$1") };
}
/** Both views of a document; `hidden`: the lines that are definitions. */
function same(b, doc, hidden) {
  const view = open(b, doc);
  try { assert.deepEqual(live(view, hidden), reading(b, doc), doc); } finally { view.destroy(); }
}

const DEFS = /^(> )?\[(?!j\])(\^?[a-z ]+)\]: /i; // `[j]` has an address that is none: both views show its line
const SAMPLES = [
  "Take arr[0] and [TODO] and see [1].",
  "Nested [[wiki]] and [ ] and [] and [x][y] and [a](b c d).",
  "# Heading with [brackets]\n\n- item [one]\n- **[bold]** and `[code]` and \\[escaped\\]",
  "See [the docs][d], [d], [D][] and [no][none].\n\n[d]: https://example.org/x",
  "The same label: [Two  Words].\n\n[two words]: <b c.md> \"Title\"",
  "[see https://example.org now] and [see it](https://example.org/y) and https://example.org/z",
  "First wins: [d].\n\n[d]: one.md\n\n[d]: two.md",
  "No definition in code: [d].\n\n```\n[d]: one.md\n```\n\n<div>\n[d]: one.md\n</div>",
  "In a quote: [d].\n\n> [d]: one.md",
  "An image ![pic][p] in a sentence, ![none][q].\n\n[p]: img/a.png",
  "![pic][p]\n\n[p]: img/a.png",
  "A claim[^a] and[^b][^a], not[^c].\n\n[^a]: The source.\n\n[^b]: word",
  "Code `x[^a]` is code, `[d]` too.\n\n[^a]: The source.\n\n[d]: one.md",
  "> [!NOTE]\n> See [the docs][d][^a] and [TODO].\n\n[d]: https://example.org/x\n\n[^a]: The source.",
  "<details>\n\nInside [d] and [TODO].\n\n</details>\n\n[d]: https://example.org/x",
  "| a[0] | [d] |\n| --- | --- |\n| [TODO] | x[^a][^b] |\n| [t][d] | `[d]` **[e]** |\n| https://example.org/z | [l](https://example.org/l) |\n\n[d]: https://example.org/x\n\n[^a]: The source.\n\n[^b]: word",
];
const samples = (b) => { for (const s of SAMPLES) same(b, s, DEFS); same(b, "Nor in the middle of a paragraph: [d]\n[d]: two.md");
  const view = open(b, "x[^a]\n\n[^a]: word");
  try { assert.deepEqual(live(view).links, [], "a footnote's text is no address"); } finally { view.destroy(); }
};

function randomly(b, rounds = 250) {
  let seed = 20261224;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const pieces = ["word", "a[0]", "[TODO]", "[d]", "[E]", "[d][]", "[text][d]", "[text][e]", "[text][none]", "[in](one.md)", "[in](https://example.org/i)", "![i][p]", "![i][none]", "![i](img/b.png)",
    "note[^a]", "[^a][^b]", "[^c]", "`[d]`", "`[^a]`", "**[d]**", "*[TODO]*", "\\[d\\]", "[[d]]", "https://example.org/z", "[x https://example.org/z y]", "(see [1])", "[ ]", "[]",
    // Over a line break, and addresses the reading view does not take.
    "[in](one.md\n\"t\")", "[text][long\nlabel]", "![i][long\nlabel]", "[long\nlabel]", "![i\nj](img/b.png)", "[bad](javascript:x)", "[bad][j]", "[j]"];
  const defs = ["[d]: https://example.org/d", "[e]: other.md", "[p]: img/a.png", "[^a]: The source.", "[^b]: word", "[long label]: long.md", "[j]: javascript:x"];
  const blocks = [() => `${pick(["", "", "# ", "- ", "> "])}${Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(pieces)).join(" ").replace(/^\[ \]/, "[x")}`,
    () => pick(defs), () => pick(defs), () => `\`\`\`\n${pick(defs)}\n\`\`\``, () => `> [!NOTE]\n> ${pick(pieces)} and ${pick(pieces)}`];
  for (let i = 0; i < rounds; i++) same(b, `Start.\n\n${Array.from({ length: 2 + Math.floor(random() * 7) }, () => pick(blocks)()).join("\n\n")}\n\nEnd.`, DEFS);
}

function edits(b) {
  const doc = `Top [d] and [^a].\n\n${"Some [line] of text.\n\n".repeat(300)}[d]: one.md\n\n[^a]: Note.\n\nLast [d].`;
  const view = open(b, doc);
  const field = () => view.state.field(b.M.definitionsField);
  const check = (what) => {
    b.M.ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    view.dispatch({});
    const anew = open(b, view.state.doc.toString());
    try {
      assert.deepEqual(field(), anew.state.field(b.M.definitionsField), what);
      assert.deepEqual(live(view), live(anew), what);
    } finally { anew.destroy(); }
  };
  const put = (from, to, insert) => view.dispatch({ changes: { from, to, insert } });
  const at = (s) => view.state.doc.toString().indexOf(s);
  try {
    assert.deepEqual(live(view).links, ["d→one.md"].concat(live(view).links.slice(1)));
    put(0, 0, "x"); check("typing above");
    // How much of the document one key stroke reads.
    const Doc = Object.getPrototypeOf(view.state.doc), iterLines = Doc.iterLines;
    let lines = 0;
    for (let p = view.state.doc; p; p = Object.getPrototypeOf(p)) if (Object.hasOwn(p, "iterLines")) { const own = p.iterLines; p.iterLines = function (f, t) { lines += (t ?? this.lines + 1) - (f ?? 1); return own.call(this, f, t); }; try { put(3, 3, "y"); } finally { p.iterLines = own; } break; }
    assert.equal(typeof iterLines, "function");
    assert.equal(lines, 1, "a key stroke reads its own line");
    put(at("one.md"), at("one.md") + 6, "two.md"); check("another address");
    assert.match(live(view).links[0], /two\.md/, "the reference above follows");
    put(at("[d]: "), at("[d]: ") + 1, ""); check("no definition any more");
    assert.deepEqual(live(view).links.filter((l) => l.startsWith("d→")), []);
    put(at("d]: "), at("d]: "), "["); check("again one");
    put(at("[^a]: "), view.state.doc.length, "[d]: three.md\n"); check("the end replaced");
    put(at("[d]: two"), at("[d]: two"), "```\n"); check("turned into code");
    put(0, view.state.doc.length, "[z] [d]\n\n[z]: z.md"); check("all replaced");
    assert.deepEqual(live(view).links.slice(0, 1), ["z→z.md"]);
  } finally { view.destroy(); }
}

function clicks(b) {
  const doc = "A claim[^a].\n\n> [!NOTE]\n> Also here[^a].\n\n[^a]: The source.";
  for (const own of [true, false]) {
    const went = [], view = open(b, doc, own ? { toLine: (l) => went.push(l) } : {});
    try {
      const press = (el, type) => el.dispatchEvent(new b.w.MouseEvent(type, { bubbles: true, cancelable: true }));
      press(view.dom.querySelector(".cm-line sup"), "mousedown");
      if (own) press(view.dom.querySelector(".cm-live-alert sup a"), "click");
      if (own) assert.deepEqual(went, [5, 5], "the host brings the definition's line up"); else assert.equal(view.state.selection.main.head, doc.indexOf("[^a]: "), "the editor goes there itself");
    } finally { view.destroy(); }
  }
}

/** The real surface (LivePane), which brings the line up itself. */
async function pane(b) {
  const text = "A claim[^a].\n\nMore.\n\n[^a]: The source.";
  b.render(b.h(b.M.Live, { text, path: "a.md", imageUrl: () => "", onFile() {} })); // read only: no ⌘ needed for a link
  const sup = await b.until(() => b.doc.querySelector(".cm-line sup"), "the footnote");
  sup.dispatchEvent(new b.w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  assert.equal(b.M.EditorView.findFromDOM(b.doc.querySelector(".cm-editor")).state.selection.main.head, text.indexOf("[^a]: "));
}

/** Brackets inside a table and a drawn block, whose definition stands elsewhere: their drawing follows it. */
function follows(b) {
  const view = open(b, "| a |\n| --- |\n| [d] |\n\n> [!NOTE]\n> See [d].\n\n[d]: https://example.org/1");
  const targets = () => live(view).links.filter((l) => l.startsWith("d→"));
  try {
    assert.deepEqual(targets(), ["d→https://example.org/1", "d→https://example.org/1"]);
    const at = view.state.doc.toString().indexOf("org/1") + 4;
    view.dispatch({ changes: { from: at, to: at + 1, insert: "2" } });
    assert.deepEqual(targets(), ["d→https://example.org/2", "d→https://example.org/2"], "the table and the block name the new address");
  } finally { view.destroy(); }
}

/** A bracket finds its definition by its label: many of them do not each walk through all definitions. */
function lookups(b) {
  const n = 400, view = open(b, Array.from({ length: n }, (_, i) => `[l${i}]: f${i}.md`).join("\n"));
  try {
    let reads = 0;
    for (const d of view.state.field(b.M.definitionsField)) { const key = d.key; Object.defineProperty(d, "key", { get() { reads++; return key; } }); }
    view.dispatch({ selection: { anchor: 1 } });
    const refs = b.M.referencesOf(view.state);
    for (let i = 0; i < n; i++) { assert.equal(refs.href(`L${i}`), `f${i}.md`); assert.equal(refs.href(`none${i}`), null); }
    assert.ok(reads <= 4 * n, `${reads} reads for ${n} definitions`);
  } finally { view.destroy(); }
}

const CHECKS = { samples, randomly, edits, clicks, pane, follows, lookups };
const SABOTAGES = {
  "every bracket a link": ["samples", LINKS, "return href === null ? null : { href,", "return { href: href ?? \"\","],
  "definitions in code count": ["samples", LINKS, "if (NO_DEFINITION.has(n.name)) return null;", "if (NO_DEFINITION.has(n.name)) return d.href;"],
  "the last definition wins": ["samples", LINKS, "for (const d of all)", "for (const d of [...all].reverse())"],
  "an empty pair names nothing": ["samples", LINKS, "refs.href(label || ", "refs.href(label ?? "],
  "footnotes in code": ["samples", LIVE, "if (!code.some(([x, y]) => a < y && b > x)) ranges.push(...hide(doc, a, b, new NoteWidget", "ranges.push(...hide(doc, a, b, new NoteWidget"],
  "a footnote's word as a link": ["samples", LIVE, "if (name === \"LinkReference\" &&", "if (false &&"],
  "a drawn block knows only itself": ["samples", LIVE, "blockHtml(this.src, this.ctx, this.used)", "blockHtml(this.src, this.ctx)"],
  "table cells drop their brackets": ["samples", EDITOR, "else if (unformatted(c)) text(c.from, c.to);", "else if (c.name === \"LinkMark\") continue;"],
  "an address in brackets is lost": ["randomly", LIVE, " || plain.has(n.node.parent.from)", ""],
  "definitions do not move": ["edits", LINKS, "from: tr.changes.mapPos(d.from, 1)", "from: d.from"],
  "a key stroke reads everything": ["edits", LINKS, "for (const [from, to] of touched) definitionsIn(tr.newDoc, from, to, fresh);", "definitionsIn(tr.newDoc, 0, tr.newDoc.length, fresh); touched.splice(0, 9, [0, tr.newDoc.length]);"],
  "the surface does not bring the line up": ["pane", "components/viewer/live/LivePane.tsx", "    toLine: scrollToLine,\n", "    toLine: () => {},\n"],
  "a table keeps the old address": ["follows", EDITOR, " && usedKey(other.used) === usedKey(this.used)", ""],
  "a drawn block keeps the old address": ["follows", LIVE, " && usedKey(o.used) === usedKey(this.used)", ""],
  "every bracket walks through all definitions": ["lookups", LINKS, "all.get(name) ?? []", "[...all.values()].flat().filter((x) => nameOf(x.key, x.note) === name)"],
  "an address the reading view refuses": ["randomly", LINKS, "return mayLink(href) ? { href, textTo: close.from, to: node.to } : null;", "return { href, textTo: close.from, to: node.to };"],
  "a definition with one": ["randomly", LINKS, "href !== null && mayLink(href)", "href !== null"],
  "a footnote leads nowhere": ["clicks", LIVE, "if (note) { toNote(view, ctx, note); return true; }", ""],
};
async function run(check, replace) {
  const b = await bench({ entry: ENTRY, replace });
  try { await CHECKS[check](b); } finally { await b.close(); }
}
test("(1) samples: the live view shows what the reading view shows", () => run("samples"));
test("(2) random documents", () => run("randomly"));
test("(3) edits", () => run("edits"));
test("(4) a footnote leads to its definition", () => run("clicks"));
test("(4) … in the real surface too", () => run("pane"));
test("(5) a table and a drawn block follow a definition outside them", () => run("follows"));
test("(6) definitions are found by their label", () => run("lookups"));
test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, [check, file, old, fresh]] of Object.entries(SABOTAGES)) {
    try { await run(check, { [file]: [[old, fresh]] }); green.push(name); } catch (e) { if (e?.code !== "ERR_ASSERTION") throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
