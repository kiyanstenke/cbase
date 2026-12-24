// Where the live Markdown editor believes its lines are, against where they stand. CodeMirror places line numbers, clicks and the caret by
// the heights it measured: a block's margin is not in them, and an element that grows later has to say so.
// jsdom lays nothing out, so the test does (LAYOUT): the children of the content one below the other, with the margins and paddings of the
// real theme, a line 20 px high, an image that has arrived 57 px, one that failed 33 px. Compared is every line's and block's place in the
// editor's height map with its place in that layout:
//   (1) below every kind of drawn block (code, formula, alert, raw HTML, picture, rule, table; the field editor's code block)
//   (2) after an image in a line or in a block has arrived or failed, and after a fold was opened
// Counter-tests (in memory, each red): a margin on each of the three; nobody tells of an image in a line, or in a block.
//
// Run:  node --test web/test/live-heights.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const LIVE = "components/viewer/live/extensions.ts", EDITOR = "components/MarkdownEditor.tsx";
const ENTRY = `export { liveRendering } from "@/components/viewer/live/extensions"; export { ReadingMode, focusField } from "@/lib/md-editor-state";
export { codeBlockField } from "@/lib/md-codeblock"; export { concealPlugin, editorTheme, tablesField } from "@/components/MarkdownEditor";
export { EditorState } from "@codemirror/state"; export { EditorView } from "@codemirror/view"; export { ensureSyntaxTree } from "@codemirror/language";
export { markdown, markdownLanguage } from "@codemirror/lang-markdown";`;
const CTX = { path: "a.md", imageUrl: (p) => `/file/${p}`, onLink() {}, titles: { note: "Note" }, texts: { copy: "", copied: "", diagramFailed: "" } };
const BLOCKS = "one\n\n```js\ncode\n```\n\ntwo\n\n$$\nx\n$$\n\nthree\n\n> [!NOTE]\n> alert\n\nfour\n\n<div>html</div>\n\nfive\n\n![p](p.png)\n\nsix\n\n---\n\nseven\n\n| a |\n| --- |\n| b |\n\neight\nnine";
const GROWING = "one\n\nan ![i](i.png) here\n\ntwo\n\n![p](p.png)\n\nthree\n\n<details><summary>s</summary>\n<img src=\"h.png\">\n</details>\n\nfour";

/** LAYOUT: gives the elements of the page the measures the browser would. */
function layout(b) {
  const { w } = b, px = (v) => parseFloat(v) || 0;
  const own = (el) => {
    let h = el.classList.contains("cm-line") ? 20 : 100;
    for (const i of el.querySelectorAll("img")) h += { arrived: 57, failed: 33 }[i.arrival] ?? 0;
    for (const d of el.querySelectorAll("details")) h += d.open ? 40 : 0;
    return h;
  };
  const places = (content) => {
    const at = new Map(), c = w.getComputedStyle(content);
    let y = px(c.paddingTop), margin = 0;
    for (const el of content.children) {
      const s = w.getComputedStyle(el);
      y += Math.max(margin, px(s.marginTop)); // neighbouring margins collapse
      const height = own(el) + px(s.paddingTop) + px(s.paddingBottom);
      at.set(el, { top: y, height });
      y += height;
      margin = px(s.marginBottom);
    }
    return { at, height: y + margin + px(c.paddingBottom) };
  };
  const rect = (top, height) => ({ top, height, bottom: top + height, left: 0, right: 600, width: 600, x: 0, y: top });
  const of = (el) => {
    const content = el.closest(".cm-content");
    if (!content) return rect(0, 5000);
    const { at, height } = places(content);
    if (el === content) return rect(0, height);
    while (el.parentElement !== content) el = el.parentElement;
    const p = at.get(el);
    return rect(p.top, p.height);
  };
  w.HTMLElement.prototype.getBoundingClientRect = function () { return of(this); };
  for (const [k, side] of [["offsetHeight", "height"], ["clientHeight", "height"], ["offsetWidth", "width"], ["clientWidth", "width"]]) {
    Object.defineProperty(w.HTMLElement.prototype, k, { configurable: true, get() { return of(this)[side]; } });
  }
}
function open(b, doc, live) {
  const { M } = b;
  const field = M.codeBlockField({ reading: () => true, editable: () => false, fresh: () => false });
  const state = M.EditorState.create({ doc, extensions: [M.markdown({ base: M.markdownLanguage }), M.ReadingMode.of(true), M.focusField, M.concealPlugin, M.tablesField, M.editorTheme, ...(live ? M.liveRendering(CTX) : [field])] });
  M.ensureSyntaxTree(state, doc.length, 5000);
  return new M.EditorView({ state: state.update({}).state, parent: b.doc.body });
}
/** Every measurement asked for up to now is done: the editor makes them in the next frame, and frames come in order. */
const frame = (b) => new Promise((r) => { b.w.requestAnimationFrame(r); });
function agree(view, what) {
  const top = view.contentDOM.getBoundingClientRect().top + view.documentPadding.top;
  const lines = [...view.contentDOM.children].map((el) => ({ pos: view.posAtDOM(el), place: el.getBoundingClientRect().top - top }));
  const name = (pos) => view.state.doc.lineAt(pos).text;
  assert.deepEqual(lines.map((l) => [name(l.pos), view.lineBlockAt(l.pos).top]), lines.map((l) => [name(l.pos), l.place]), what);
}
const within = async (check, replace) => { const b = await bench({ entry: ENTRY, replace }); layout(b); try { await check(b); } finally { await b.close(); } };

const below = (replace) => within(async (b) => {
  for (const live of [true, false]) {
    const view = open(b, BLOCKS, live);
    try {
      await frame(b); await frame(b);
      assert.equal(view.contentDOM.querySelectorAll(".cm-live-block").length, live ? 6 : 0);
      assert.equal(view.contentDOM.querySelectorAll(".cm-table-widget").length, 1);
      assert.equal(view.contentDOM.querySelectorAll(".cm-code-widget").length, live ? 0 : 1);
      agree(view, live ? "live" : "field editor");
      for (const el of view.contentDOM.querySelectorAll(".cm-live-block, .cm-table-widget, .cm-code-widget")) assert.ok(parseFloat(b.w.getComputedStyle(el).paddingTop) >= 6, `${el.className} keeps its space`);
    } finally { view.destroy(); }
  }
}, replace);
const growing = (replace) => within(async (b) => {
  const view = open(b, GROWING, true);
  try {
    await frame(b); await frame(b);
    agree(view, "drawn");
    const images = [...view.contentDOM.querySelectorAll("img:not(.cm-widgetBuffer)")];
    assert.equal(images.length, 3);
    for (const [event, state] of [["load", "arrived"], ["error", "failed"]]) for (const [i, img] of images.entries()) {
      img.arrival = state; // no attribute: the editor would notice its change by itself, unlike the picture's size
      img.dispatchEvent(new b.w.Event(event)); // does not bubble, as in the browser
      await frame(b);
      agree(view, `image ${i} ${state}`);
    }
    const fold = view.contentDOM.querySelector("details");
    fold.open = true; // an attribute: the editor hears of it by itself
    await frame(b);
    agree(view, "fold opened");
  } finally { view.destroy(); }
}, replace);

test("(1) below a drawn block every line is where the editor believes it", () => below());
test("(2) … also after an image arrived or failed, or a fold opened", () => growing());
test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, file, old, fresh] of [
    ["a margin on the drawn blocks", below, LIVE, 'margin: "0", padding: "6px 0 !important"', 'margin: "6px 0", padding: "6px 0 !important"'],
    ["a margin on the table", below, EDITOR, '{ margin: "0", padding: "8px 0", overflowX', '{ margin: "8px 0", padding: "8px 0", overflowX'],
    ["a margin on the code block", below, EDITOR, '{ margin: "0", padding: "8px 0" },', '{ margin: "8px 0", padding: "8px 0" },'],
    ["an image in a line keeps quiet", growing, LIVE, "    measured(img, view);\n", ""],
    ["an image in a block keeps quiet", growing, LIVE, "    measured(box, view);\n", ""],
    ["a failed image keeps quiet", growing, LIVE, '"load", "error"', '"load"'],
  ]) {
    try { await check({ [file]: [[old, fresh]] }); green.push(name); } catch (e) { if (e?.code !== "ERR_ASSERTION") throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
