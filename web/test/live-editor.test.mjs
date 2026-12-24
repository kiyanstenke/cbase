// The live editor (ops spec 2026-12-21 "Live-Editor"): a Markdown file is ONE surface — drawn like the reading view and edited in place,
// no "Preview | Source" any more.
//
// (1) components/viewer/live/extensions.ts, EXECUTED (bundled with esbuild, packages external) against a REAL CodeMirror state with the
//     app's Markdown parser:
//     - which top-level blocks are drawn: a fenced code block, a `$$…$$` formula, a GitHub alert, raw HTML, an image standing alone,
//       a rule — not a plain quote, not a sentence with a picture in it;
//     - read-only or without focus everything is drawn; editing, the block under the caret shows its source, the others stay drawn;
//     - a task box toggles the TEXT (`[ ]` ↔ `[x]`), nothing else;
//     - inline formulas follow the reading view's rule ("$5 and $6" stays text);
//     - images: data and outside images load, a file's neighbour through the host, everything else not (and nothing in a text that is
//       no file, the dialogs' editor).
// (2) The binding (source text): the artifacts, the View tab and the iOS page draw Markdown with the live editor; the artifact window
//     has no "Side by side" and no Preview | Source for Markdown; the code tab draws Markdown in its editor; the field editor loads the
//     live set on demand (never statically — the chat must not carry KaTeX).
//
// Every sabotage is a copy of the source with ONE changed spot (it appears exactly once, otherwise the sabotage is stale); the assigned
// check must fail on it.
//
// Run:  node --test --test-reporter=tap web/test/live-editor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { EditorState, Text } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const srcDir = path.join(webDir, "src");
const read = (...p) => fs.readFileSync(path.join(webDir, ...p), "utf8");
const SOURCE = read("src", "components", "viewer", "live", "extensions.ts");

// ── (1) The calculation ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "caret ignored": { old: "    if (!reading && sel.from <= to && sel.to >= from) {\n", fresh: "    if (false) {\n", catches: "editing" },
  "edited source without its ground": { old: "Decoration.line({ class: \"cm-live-source\" })", fresh: "Decoration.line({ class: \"\" })", catches: "editing" },
  "click lands on the fence": { old: "if (kind === \"code\") return next ? next.from : first.to;", fresh: "", catches: "caret" },
  "click lands on the alert's marker": { old: "if (kind === \"alert\" && next) return next.from + ", fresh: "if (kind === \"alert\" && next) return first.from + 0 * ", catches: "caret" },
  "focus ignored": { old: "const reading = state.facet(ReadingMode) || !state.field(focusField);", fresh: "const reading = state.facet(ReadingMode);", catches: "unfocused" },
  "alerts not drawn": { old: "return ALERT.test(doc.lineAt(from).text) ? \"alert\" : null;", fresh: "return null;", catches: "kinds" },
  "every quote drawn": { old: "return ALERT.test(doc.lineAt(from).text) ? \"alert\" : null;", fresh: "return \"alert\";", catches: "kinds" },
  "formula paragraphs missed": { old: "if (text.length >= 4 && text.startsWith(\"$$\") && text.endsWith(\"$$\")) return \"math\";", fresh: "", catches: "kinds" },
  "sentence with a picture as a figure": { old: "  return !rest.trim();", fresh: "  return true;", catches: "kinds" },
  "widget shadows CodeMirror's editable": { old: "readonly ctx: LiveContext, readonly writable: boolean", fresh: "readonly ctx: LiveContext, readonly editable: boolean", catches: "widgets" },
  "links need a key on touch screens": { old: "  if (!ctx.openOnTap) return false;\n", fresh: "  return false;\n", catches: "links" },
  "a tap opens the caret's own line": { old: "return !(focused && sel.from <= line.to && sel.to >= line.from);", fresh: "return true;", catches: "links" },
  "plain click opens while editing": { old: "if (state.facet(ReadingMode) || modifier) return true;", fresh: "return true;", catches: "links" },
  "every arrow key redraws": { old: "if (caretOnly && at === v.at) return v;", fresh: "", catches: "caretMoves" },
  "a new block keeps the old drawing": { old: "if (caretOnly && at === v.at) return v;", fresh: "if (caretOnly) return v;", catches: "caretMoves" },
  "raw HTML in pieces": { old: "const end = spans.get(n.from) ?? n.to;", fresh: "const end = n.to;", catches: "html" },
  "the content drawn twice": { old: "if (n.from < drawnTo) continue;", fresh: "", catches: "html" },
  "a stretch inside another": { old: "first = Math.min(first, spans.pop()![0]);", fresh: "break;", catches: "html" },
  "an unclosed tag swallows the rest": { old: "      if (at < 0) continue;\n", fresh: "", catches: "html" },
  "a wrapper around the document swallows it": { old: "< LONG_BLOCK || ", fresh: ">= 0 || ", catches: "wrapper" },
  "what folds is drawn in pieces": { old: "tag === \"details\" // it folds", fresh: "false // it folds", catches: "wrapper" },
  "a click lands at the first such words": { old: "for (let i = 0; i < line; i++)", fresh: "for (let i = 0; i < 0; i++)", catches: "place" },
  "a click lands at the start of its text": { old: "return whole + Math.min(offset, text.length);", fresh: "return whole;", catches: "place" },
  "task always ticks": { old: "insert: marker[1] === \" \" ? \"x\" : \" \"", fresh: "insert: \"x\"", catches: "task" },
  "task anywhere": { old: "if (!/^\\[[ xX]\\]$/.test(marker)) return null;", fresh: "", catches: "task" },
  "prices as formulas": { old: "(?![$\\d])/g;", fresh: "(?![$])/g;", catches: "math" },
  "any image through the host": { old: "return v.kind === \"file\" ? ctx.imageUrl(v.path) : null;", fresh: "return ctx.imageUrl(src);", catches: "images" },
  "angle brackets in the name": { file: "lib/md-links.ts", old: "source.replace(/^<(.*)>$/, \"$1\")", fresh: "source", catches: "images" },
  "foreign schemes load": { old: "if (v.kind === \"extern\" && /^https?:/i.test(v.href)) return v.href;", fresh: "if (v.kind === \"extern\") return v.href;", catches: "images" },
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-live-editor-"));
fs.symlinkSync(path.join(webDir, "node_modules"), path.join(tmp, "node_modules"), "dir");
const liveDir = path.join(srcDir, "components", "viewer", "live");
// Styles are the page's business: an empty module here.
const noCss = { name: "no-css", setup(b) { b.onResolve({ filter: /\.css$/ }, (a) => ({ path: a.path, namespace: "no-css" })); b.onLoad({ filter: /.*/, namespace: "no-css" }, () => ({ contents: "" })); } };
async function bundle(name, source, other) {
  // `other`: [file, content] — a module below src that takes this content instead of its own.
  const swap = { name: "swap", setup(b) { if (other) b.onLoad({ filter: /\.ts$/ }, (a) => (a.path === path.join(srcDir, other[0]) ? { contents: other[1], loader: "ts" } : undefined)); } };
  const outfile = path.join(tmp, `${name}.mjs`);
  await build({
    stdin: { contents: `${source}\nexport { ReadingMode, focusField, focusSwitch } from "@/lib/md-editor-state";`, resolveDir: liveDir, sourcefile: "extensions.ts", loader: "ts" },
    bundle: true, format: "esm", platform: "node", packages: "external", alias: { "@": srcDir }, plugins: [noCss, swap], outfile, logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}
const real = await bundle("real", SOURCE);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => ({ name, ...s, places: (s.file ? read("src", s.file) : SOURCE).split(s.old).length - 1, i }));
const sabotaged = await Promise.all(copies.map(async (k) => ({ ...k, mod: await (k.file ? bundle(`sabotage-${k.i}`, SOURCE, [k.file, read("src", k.file).replace(k.old, () => k.fresh)]) : bundle(`sabotage-${k.i}`, SOURCE.replace(k.old, () => k.fresh))) })));

const DOC = [
  "# Title",                 // 0
  "",
  "```js",                   // 2
  "const x = 1;",
  "```",
  "",
  "$$",                      // 6
  "a^2 + b^2",
  "$$",
  "",
  "> [!NOTE]",               // 10
  "> Mind the gap.",
  "",
  "> A plain quote.",        // 13
  "",
  "![diagram](img/a.png)",   // 15
  "",
  "A sentence with ![x](img/b.png) in it.",
  "",
  "<details><summary>More</summary>hidden</details>", // 19
  "",
  "---",                     // 21
  "",
  "- [ ] open task",         // 23
  "- [x] done task",
].join("\n");

// Raw HTML around Markdown, the way GitHub documents write it: blank lines inside the element.
const HTML_DOC = [
  "Before.",                          // 0
  "",
  "<details>",                        // 2
  "<summary>More <b>here</b></summary>",
  "",
  "Hidden **text**.",                 // 5
  "",
  "```js",                            // 7
  "const y = 2;",
  "```",
  "",
  '<div align="center">',             // 11
  "",
  "![x](img/x.png)",
  "",
  "</div>",
  "",
  "</details>",                       // 17
  "",
  "<br>",                             // 19
  "",
  "After, with a rule:",
  "",
  "---",                              // 23
  "",
  "<section>",                        // 25: never closed
  "",
  "Last.",
  "",
  "</aside>",                         // 29: never opened
].join("\n");

const CTX = { path: "docs/readme.md", imageUrl: (p) => `/file?path=${p}`, onLink: () => {}, titles: {}, texts: { copy: "", copied: "", diagramFailed: "" } };

function state(m, { reading = false, focus = false, caretLine = null, source = DOC } = {}) {
  const doc = Text.of(source.split("\n"));
  const anchor = caretLine === null ? 0 : doc.line(caretLine + 1).from;
  let s = EditorState.create({ doc, selection: { anchor }, extensions: [markdown({ base: markdownLanguage }), m.focusField, m.LiveCtx.of(CTX), m.ReadingMode.of(reading), m.richField] });
  ensureSyntaxTree(s, s.doc.length, 5000);
  // The state holds the tree of its own first, time-limited parse; only a transaction takes over the finished one (a loaded machine
  // cut the first parse short and the check saw no blocks).
  s = s.update({}).state;
  if (focus) s = s.update({ effects: m.focusSwitch.of(true) }).state;
  return s;
}
/** The drawn blocks: kind and first line (0-based). */
function drawn(m, s) {
  const out = [];
  m.richDecorations(s).between(0, s.doc.length, (from, _to, d) => { if (d.spec.widget) out.push(`${d.spec.widget.kind}@${s.doc.lineAt(from).number - 1}`); });
  return out;
}

const CHECKS = {
  // A widget field named `editable` overrides CodeMirror's getter: the app's build assigns it and throws ("only a getter") the moment
  // a block is drawn (esbuild here defines it instead, so the property itself is checked).
  widgets(m) {
    const widgets = [];
    m.richDecorations(state(m, { reading: true })).between(0, DOC.length, (_f, _t, d) => { if (d.spec.widget) widgets.push(d.spec.widget); });
    assert.ok(widgets.length > 0, "blocks drawn");
    for (const w of widgets) assert.equal(Object.getOwnPropertyDescriptor(w, "editable"), undefined, "a drawn block carries its own `editable`");
  },
  kinds(m) {
    assert.deepEqual(drawn(m, state(m, { reading: true })), ["code@2", "math@6", "alert@10", "image@15", "html@19", "rule@21"],
      "read-only: code, formula, alert, the lone image, raw HTML and the rule are drawn — the plain quote and the sentence are not");
  },
  unfocused(m) {
    assert.deepEqual(drawn(m, state(m, { caretLine: 3 })), ["code@2", "math@6", "alert@10", "image@15", "html@19", "rule@21"],
      "an editable file without focus looks like the read one");
  },
  editing(m) {
    assert.deepEqual(drawn(m, state(m, { focus: true, caretLine: 3 })), ["math@6", "alert@10", "image@15", "html@19", "rule@21"],
      "the code block under the caret shows its source, the rest stays drawn");
    assert.deepEqual(drawn(m, state(m, { focus: true, caretLine: 11 })), ["code@2", "math@6", "image@15", "html@19", "rule@21"], "the alert under the caret");
    const s = state(m, { focus: true, caretLine: 3 }), ground = [];
    m.richDecorations(s).between(0, s.doc.length, (from, _to, d) => { if (d.spec.class === "cm-live-source") ground.push(s.doc.lineAt(from).number - 1); });
    assert.deepEqual(ground, [2, 3, 4], "the edited code block's lines, fences included, stand on the code ground");
  },
  html(m) {
    const show = (o) => drawn(m, state(m, { source: HTML_DOC, ...o }));
    assert.deepEqual(show({ reading: true }), ["html@2", "html@19", "rule@23", "html@25", "html@29"],
      "from <details> to </details> is one block, its content is not drawn a second time; a tag never closed stands alone");
    const s = state(m, { source: HTML_DOC, reading: true });
    let src = "";
    m.richDecorations(s).between(0, s.doc.length, (from, to, d) => { if (s.doc.lineAt(from).number === 3) src = `${s.doc.sliceString(from, to)}|${d.spec.widget.src}`; });
    const whole = HTML_DOC.split("\n").slice(2, 18).join("\n");
    assert.equal(src, `${whole}|${whole}`, "the block covers and draws everything between the tags");
    assert.deepEqual(show({ focus: true, caretLine: 8 }), ["html@19", "rule@23", "html@25", "html@29"], "with the caret anywhere inside, the whole block is source");
    assert.deepEqual(m.htmlSpans(["<a>", "</a><b>", "</b>", "<i>x</i>", "<p>", "<hr><br/></p>"]), [[0, 2], [4, 5]], "stretches that share a block are one");
    assert.deepEqual(m.htmlSpans(['<div title="</div>">', "<!-- </div> -->", "</div>"]), [[0, 2]], "a tag in an attribute or a comment is none");
  },
  caret(m) {
    const d = Text.of(DOC.split("\n"));
    assert.equal(m.caretInto(d, d.line(3).from, "code"), d.line(4).from, "a click on code lands in its first line, not on the fence");
    assert.equal(m.caretInto(d, d.line(7).from, "math"), d.line(8).from, "a click on a formula lands after its $$ line");
    assert.equal(m.caretInto(d, d.line(11).from, "alert"), d.line(12).from + 2, "a click on an alert lands in its text, after the \"> \"");
    assert.equal(m.caretInto(d, d.line(22).from, "rule"), d.line(22).from, "anything else at its start");
  },
  // A wrapper around most of a longer document is no block (a click would turn everything into source); what it holds stands for itself.
  wrapper(m) {
    const long = (tag, before = 0) => [...Array.from({ length: before }, () => "Text before it.\n"), `<${tag}>`, "", ...Array.from({ length: 20 }, (_, i) => `Paragraph ${i}.\n`), "<details>", "", "Folded.", "", "</details>", "", `</${tag}>`].join("\n");
    const show = (source) => drawn(m, state(m, { reading: true, source }));
    assert.deepEqual(show(long("div")), ["html@0", "html@42", "html@48"], "the two tags, and the block inside as one");
    assert.deepEqual(show(long("details")), ["html@0"], "what folds is one, however long");
    assert.deepEqual(show(long("div", 60)), ["html@120"], "less than half of the document");
    assert.deepEqual(show("<div>\n\nA short one.\n\n</div>"), ["html@0"], "a short document");
  },
  place(m) {
    const src = "<div>\n\nSame words here.\n\nSame words &amp; more **bold** here.\n\n</div>";
    const second = src.lastIndexOf("Same");
    assert.equal(m.placeIn(src, 2, "Same words here.", 5), src.indexOf("words"), "the character that was clicked");
    assert.equal(m.placeIn(src, 4, "Same words & more ", 5), second + 5, "text that is written differently: the word, from its block's line on");
    assert.equal(m.placeIn(src, 4, "bold", 2), src.indexOf("bold") + 2);
    assert.equal(m.placeIn(src, 4, "\u2026", 0), second, "nothing to go by: the block's line");
    assert.equal(m.placeIn(src, 99, "", 0), src.lastIndexOf("</div>"), "never outside the block");
  },
  links(m) {
    const ed = (reading, caretLine, focus = true) => state(m, { reading, focus, caretLine });
    const at = (s, line) => s.doc.line(line + 1).from;
    const touch = { ...CTX, openOnTap: true };
    assert.equal(m.linkOpens(ed(true, 0), CTX, at(ed(true, 0), 13), false, false), true, "read-only: a click opens");
    assert.equal(m.linkOpens(ed(false, 0), CTX, at(ed(false, 0), 13), false, true), false, "editing: a plain click puts the caret");
    assert.equal(m.linkOpens(ed(false, 0), CTX, at(ed(false, 0), 13), true, true), true, "editing: ⌘/Ctrl-click opens");
    assert.equal(m.linkOpens(ed(false, 0), touch, at(ed(false, 0), 13), false, true), true, "touch: a tap on a drawn link opens");
    assert.equal(m.linkOpens(ed(false, 13), touch, at(ed(false, 13), 13), false, true), false, "touch: on the caret's line the tap edits");
  },
  caretMoves(m) {
    const s0 = state(m, { focus: true, caretLine: 23 });
    const v0 = s0.field(m.richField);
    const inBlock = s0.update({ selection: { anchor: s0.doc.line(24).from + 4 } }).state;
    assert.equal(inBlock.field(m.richField), v0, "a caret moving inside one block keeps the drawing");
    const intoCode = s0.update({ selection: { anchor: s0.doc.line(4).from } }).state;
    assert.notEqual(intoCode.field(m.richField), v0, "a caret entering another block redraws");
    const drawn = [];
    intoCode.field(m.richField).deco.between(0, intoCode.doc.length, (f, _t, d) => { if (d.spec.widget) drawn.push(d.spec.widget.kind); });
    assert.ok(!drawn.includes("code"), "the code block under the caret shows its source");
  },
  task(m) {
    const d = Text.of(DOC.split("\n"));
    const open = d.line(24).from + 2, done = d.line(25).from + 2;
    assert.deepEqual(m.toggleTask(d, open), { from: open + 1, to: open + 2, insert: "x" }, "an open task is ticked in the text");
    assert.deepEqual(m.toggleTask(d, done), { from: done + 1, to: done + 2, insert: " " }, "a done task is unticked");
    assert.equal(m.toggleTask(d, d.line(1).from), null, "no marker, no change");
  },
  math(m) {
    assert.deepEqual(m.inlineMath("so $x^2$ and $y$."), [{ at: 3, length: 5, tex: "x^2" }, { at: 13, length: 3, tex: "y" }]);
    assert.deepEqual(m.inlineMath("it costs $5 and $6 today"), [], "prices stay text");
    assert.deepEqual(m.inlineMath("pay $10 or$20"), [], "no formula closes before a digit");
    assert.deepEqual(m.inlineMath("a $ x$ b"), [], "a blank after the opening $ is no formula");
  },
  images(m) {
    assert.equal(m.imageAddress("img/a.png", CTX), "/file?path=docs/img/a.png", "a neighbour, relative to the file, through the host");
    assert.equal(m.imageAddress(m.targetText("<my image (1).png>"), CTX), "/file?path=docs/my image (1).png", "a name with blanks stands in angle brackets");
    assert.equal(m.targetText("a\\_b\\(1\\).png"), "a_b(1).png", "a backslash before punctuation is none of the name");
    assert.equal(m.imageAddress("https://example.org/a.png", CTX), "https://example.org/a.png", "an outside image loads");
    assert.match(m.imageAddress("data:image/png;base64,AAAA", CTX), /^data:image\/png/, "a data image loads");
    assert.equal(m.imageAddress("javascript:alert(1)", CTX), null, "a script address does not");
    assert.equal(m.imageAddress("ftp://example.org/a.png", CTX), null, "a foreign scheme does not");
    assert.equal(m.imageAddress("mailto:someone@example.org", CTX), null, "an outward link that is no web address is no image");
    assert.equal(m.imageAddress("img/a.png", { ...CTX, imageUrl: () => null }), null, "a text that is no file loads no neighbour");
  },
};

test("(1) the live rendering: drawn blocks, caret, focus, tasks, formulas, images", () => {
  for (const c of Object.values(CHECKS)) c(real);
});

test("(1) counter-probes: every sabotage appears exactly once and is caught by its check", () => {
  assert.deepEqual(copies.filter((k) => k.places !== 1).map((k) => `${k.name} (${k.places}x)`), [], "stale sabotages");
  const missed = sabotaged.filter((k) => { try { CHECKS[k.catches](k.mod); return true; } catch { return false; } }).map((k) => `${k.name} → ${k.catches}`);
  assert.deepEqual(missed, [], "sabotages no check catches");
  const without = Object.keys(CHECKS).filter((c) => !copies.some((k) => k.catches === c));
  assert.deepEqual(without, [], "checks without a sabotage");
});

// ── (2) The binding ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const Q = {
  artifacts: read("src", "components", "ArtifactBrowser.tsx"),
  view: read("src", "components", "viewer", "ViewTab.tsx"),
  page: read("src", "viewer-app", "main.tsx"),
  code: read("src", "components", "CodePane.tsx"),
  editor: read("src", "components", "MarkdownEditor.tsx"),
  lazy: read("src", "components", "viewer", "lazy.tsx"),
  live: SOURCE,
  pane: read("src", "components", "viewer", "live", "LivePane.tsx"),
};
function binding(q) {
  assert.match(q.lazy, /const LiveEditor = lazy\(\(\) => import\("\.\/live\/LivePane"\)\);/, "the live editor is loaded on demand");
  assert.match(q.artifacts, /const liveDoc = markdownFile && \(edited \|\| \(!!readyText && !editorComes\)\);/, "a Markdown artifact is the live editor");
  assert.match(q.artifacts, /\{edited \? live\(draft, setDraft\) : live\(readyText\?\.content \?\? ""\)\}/, "an own file editable, a foreign one read-only");
  assert.doesNotMatch(q.artifacts, /"split"|Side by side/, "no side by side any more");
  assert.match(q.artifacts, /const switchable = formatFile && !mediaFile/, "Preview | Source only for the other formats");
  assert.match(q.view, /\? <Live scrollKey=\{tabKey\} text=\{file\.text\}/, "the View tab draws Markdown live");
  assert.match(q.page, /<Live\n\s+key=\{shown\.path\}/, "the iOS page draws Markdown live");
  assert.match(q.code, /const live = activePath && isMarkdown\(activePath\) \? liveExtensions\(activePath\) : null;/, "the code tab draws Markdown in its editor");
  assert.match(q.code, /void import\("@\/components\/viewer\/live\/code"\)\.then\(setLiveMd\)/, "the code tab loads it on demand");
  assert.match(q.editor, /import\("@\/components\/viewer\/live\/extensions"\)/, "the field editor loads the live set on demand");
  assert.doesNotMatch(q.editor, /from "@\/components\/viewer\/live/, "never statically (the chat would carry KaTeX)");
  assert.match(q.editor, /const task = view\.state\.facet\(LiveDrawn\) && node\.node\.nextSibling\?\.name === "Task"/, "a task's bullet goes only where the live set draws its box");
  assert.match(q.live, /return \[LiveCtx\.of\(ctx\), LiveDrawn\.of\(true\),/, "the live set says it draws");
  // The reading place survives another tab in front: kept on scroll, taken up when the surface comes back (a deep link wins), for the
  // View tab and for artifacts.
  assert.match(q.pane, /let kept = anchor \? null : placeOf\(scrollKey\);/, "a deep link's heading wins over the kept place");
  assert.match(q.pane, /read: \(\) => view\.lineBlockAt\(Math\.min\(at\.pos, view\.state\.doc\.length\)\)\.top \+ view\.documentPadding\.top \+ at\.past,\n\s+write: \(top\) => \{ if \(settling\) jump\(view, top\); \},/, "the kept place is taken up");
  // Back in view after the surface was out of the page (the Artifacts tab keeps its file while another tab is in front; a
  // detached scroller loses its offset): the place kept before is taken up again.
  assert.match(q.pane, /if \(away && !now\) \{\n\s+const back = placeOf\(scrollKey\);\n\s+if \(back && back\.pos <= view\.state\.doc\.length\) \{ kept = back; settling = true; retries = 0; \}/, "the place is taken up again when the surface is back");
  assert.match(q.pane, /const sized = new ResizeObserver\(resized\);/, "the size change tells it");
  // iOS: WebKit's native scroll layer wins over a write from the page — a jump goes through the host and is checked until it stands
  assert.match(q.pane, /if \(!host\) \{ v\.scrollDOM\.scrollTop = top; return; \}/, "without a host the page scrolls itself");
  assert.match(q.pane, /if \(tries < 10 && Math\.abs\(s\.scrollTop - Math\.min\(top, most\)\) > 4\) go\(tries \+ 1\);/, "a jump the page undid is made again");
  assert.match(q.pane, /v\.requestMeasure\(\{ read: \(\) => v\.lineBlockAt\(at\)\.top \+ v\.documentPadding\.top - 8, write: \(top\) => jump\(v, top\) \}\);/, "a heading jump goes through the host");
  // iOS WebKit keeps the caret of an editable surface in view: a place or a heading jump without the caret is pulled back to the top
  assert.match(q.pane, /if \(kept && settling\) view\.dispatch\(\{ selection: \{ anchor: view\.state\.doc\.lineAt\(kept\.pos\)\.from \} \}\);/, "the caret goes to the kept place");
  assert.match(q.pane, /v\.dispatch\(\{ selection: \{ anchor: at \}, effects: EditorView\.scrollIntoView\(at, \{ y: "start", yMargin: 8 \}\) \}\); return; \}\n\s+v\.dispatch\(\{ selection: \{ anchor: at \} \}\);/, "the caret goes to the heading");
  assert.match(q.pane, /if \(settling\) \{ retry\(\); return; \}/, "a foreign scroll while settling is set again, not kept");
  assert.match(q.pane, /keepPlace\(scrollKey, \{ pos: block\.from, past: Math\.max\(0, top - block\.top\) \}\);/, "the place is kept as a position");
  assert.match(q.pane, /s\.addEventListener\("scroll", keep, \{ passive: true \}\);/, "kept on every scroll");
  assert.match(q.view, /<Live scrollKey=\{tabKey\}/, "the View tab keeps its place");
  assert.match(q.artifacts, /scrollKey=\{`artifact:\$\{viewer\?\.source \? JSON\.stringify\(viewer\.source\) : artifact\.path\}`\}/, "an artifact keeps its place");
  assert.doesNotMatch(q.live, /readonly editable\b/, "no widget field `editable` (it overrides CodeMirror's getter; the task box is drawn only in a view)");
}
const BINDING_SABOTAGES = {
  "Markdown artifact as before": ["artifacts", "const liveDoc = markdownFile && (edited || (!!readyText && !editorComes));", "const liveDoc = false;"],
  "foreign file editable": ["artifacts", "{edited ? live(draft, setDraft) : live(readyText?.content ?? \"\")}", "{live(draft, setDraft)}"],
  "View tab with the reader": ["view", "? <Live scrollKey={tabKey} text={file.text}", "? <Reader scrollKey={tabKey} text={file.text}"],
  "code tab without the live set": ["code", "const live = activePath && isMarkdown(activePath) ? liveExtensions(activePath) : null;", "const live = null;"],
  "field editor imports statically": ["editor", "import { useT } from \"@/lib/i18n\";", "import { useT } from \"@/lib/i18n\";\nimport { liveRendering } from \"@/components/viewer/live/extensions\";"],
  "task box shadows editable": ["live", "constructor(readonly checked: boolean, readonly writable: boolean)", "constructor(readonly checked: boolean, readonly editable: boolean)"],
  "bullet gone without a box": ["editor", "const task = view.state.facet(LiveDrawn) && node.node", "const task = node.node"],
  "live set silent": ["live", "LiveDrawn.of(true), ", ""],
  "place not taken up": ["pane", "write: (top) => { if (settling) jump(view, top); },", "write: () => {},"],
  "jump made once": ["pane", "if (tries < 10 && Math.abs(s.scrollTop - Math.min(top, most)) > 4) go(tries + 1);", ""],
  "heading jump past the host": ["pane", "write: (top) => jump(v, top) });", "write: (top) => { v.scrollDOM.scrollTop = top; } });"],
  "caret stays at the top": ["pane", "if (kept && settling) view.dispatch({ selection: { anchor: view.state.doc.lineAt(kept.pos).from } });", ""],
  "heading jump without the caret": ["pane", "    v.dispatch({ selection: { anchor: at } });\n", ""],
  "settling scroll kept as the place": ["pane", "if (settling) { retry(); return; }", ""],
  "place never kept": ["pane", "s.addEventListener(\"scroll\", keep, { passive: true });", ""],
  "place beats the deep link": ["pane", "let kept = anchor ? null : placeOf(scrollKey);", "let kept = placeOf(scrollKey);"],
  "back at the top after another tab": ["pane", "kept = back; settling = true; retries = 0;", ""],
  "no one tells it is back": ["pane", "const sized = new ResizeObserver(resized);", "const sized = new ResizeObserver(restore);"],
  "View tab forgets": ["view", "<Live scrollKey={tabKey}", "<Live"],
  "artifact forgets": ["artifacts", "scrollKey={`artifact:${viewer?.source ? JSON.stringify(viewer.source) : artifact.path}`}", ""],
  "live editor eager": ["lazy", "const LiveEditor = lazy(() => import(\"./live/LivePane\"));", "import LiveEditor from \"./live/LivePane\";"],
};
test("(2) binding: artifacts, View tab, iOS page and code tab draw Markdown live; the editor loads it on demand", () => binding(Q));
test("(2) counter-probes of the binding", () => {
  const stale = Object.entries(BINDING_SABOTAGES).filter(([, [k, old]]) => Q[k].split(old).length !== 2).map(([n]) => n);
  assert.deepEqual(stale, [], "stale sabotages");
  const missed = Object.entries(BINDING_SABOTAGES).filter(([, [k, old, fresh]]) => { try { binding({ ...Q, [k]: Q[k].replace(old, () => fresh) }); return true; } catch { return false; } }).map(([n]) => n);
  assert.deepEqual(missed, [], "sabotages the binding does not catch");
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// (3) Tables: CodeMirror's `lineWrapping` breaks ANYWHERE and the drawn table inherits it — its columns then shrink to single letters
//     and nothing is ever wider than the surface, so nothing scrolls. The drawn table takes the rule back, in the live surface and in
//     the reading view alike. The layout itself is measured in WebKit: FileViewerUITests `testOutputPathInTheChatOpensTheFile`.
//     Counter-test: strike `overflowWrap: "normal"`, `wordBreak: "normal"` or the narrow rule in MarkdownEditor.tsx => red.
test("(3) tables keep their words whole and scroll sideways where it is narrow", () => {
  const upstream = read("node_modules", "@codemirror", "view", "dist", "index.js");
  assert.match(upstream, /"\.cm-lineWrapping": \{[^}]*overflowWrap: "anywhere"/, "CodeMirror changed its wrapping — the rule below may be needless");
  const live = read("src", "components", "MarkdownEditor.tsx");
  const widget = /"\.cm-table-widget": \{([^}]*)\}/.exec(live)?.[1] ?? "";
  for (const rule of ['overflowX: "auto"', 'overflowWrap: "normal"', 'wordBreak: "normal"', 'containerType: "inline-size"']) assert.ok(widget.includes(rule), `live surface: ${rule}`);
  assert.match(live, /"@container \(max-width: 640px\)": \{\s*"\.cm-table-widget table": \{ width: "max-content", minWidth: "100%" \},\s*"\.cm-table-widget th, \.cm-table-widget td": \{ maxWidth: "17em" \},/);
  const css = read("src", "components", "viewer", "viewer.css");
  const reading = /\.md-doc \.md-table \{([^}]*)\}/.exec(css)?.[1] ?? "";
  for (const rule of ["overflow-x: auto", "overflow-wrap: normal", "word-break: normal", "container-type: inline-size"]) assert.ok(reading.includes(rule), `reading view: ${rule}`);
  assert.match(css, /@container \(max-width: 640px\) \{\s*\.md-doc \.md-table table \{ width: max-content; \}/);
});

// (4) The text surface never grows with its content: `.cm-content` is a flex child whose automatic minimum is its widest block — one
//     long code line or formula made the whole document wider than a phone, its text wrapped at that width and the page slid sideways.
//     What is wide scrolls inside its own block. Measured in WebKit by the same UI test as (3).
//     Counter-test: strike `minWidth: "0"` in MarkdownEditor.tsx or an `overflow-x: auto` in viewer.css => red.
test("(4) a wide block scrolls inside itself and never widens the text surface", () => {
  const upstream = read("node_modules", "@codemirror", "view", "dist", "index.js");
  assert.match(upstream, /"\.cm-lineWrapping": \{[^}]*flexShrink: 1/, "CodeMirror changed its wrapping — the rule below may not hold");
  const content = /const editorTheme = EditorView\.theme\(\{[\s\S]*?"\.cm-content": \{([^}]*)\}/.exec(read("src", "components", "MarkdownEditor.tsx"))?.[1] ?? "";
  assert.match(content, /minWidth: "0"/, "the text surface may grow to its widest block");
  const css = read("src", "components", "viewer", "viewer.css");
  for (const block of ["pre.md-code", ".md-math-block", ".md-mermaid"]) {
    const rule = css.split("\n.md-doc " + block + " {")[1]?.split("}")[0] ?? "";
    assert.ok(rule.includes("overflow-x: auto"), `${block} must scroll its own width`);
  }
});
