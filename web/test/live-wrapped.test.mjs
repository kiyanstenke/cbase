// A link or an image that goes on in the next line (the badges at the top of many a README) in the live Markdown editor. A view plugin must
// not replace a line break: CodeMirror throws while drawing, and without a boundary React drops the whole page.
//   (1) wrapped links and images are drawn, with the page around them; with the caret in one of their lines all of it is source
//   (2) random documents with line breaks everywhere (seeded), read, edited, the caret in every line: nothing throws
//   (3) every replacement of a view plugin goes through `hide` (lib/md-editor-state.ts)
//   (4) a surface that throws all the same (components/viewer/SourceBoundary.tsx): the page stays, the file's source stands there with
//       one sentence, and another text is drawn again — in the live editor, the field editor and the code tab's
// Counter-tests (in memory, each red): `hide` over the line break; the boundary left out; it never tries again.
//
// Run:  node --test web/test/live-wrapped.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bench } from "./fixtures/component-bench.mjs";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const STATE = "lib/md-editor-state.ts", LIVE = "components/viewer/live/extensions.ts", EDITOR = "components/MarkdownEditor.tsx";
const LAZY = "components/viewer/lazy.tsx", BOUNDARY = "components/viewer/SourceBoundary.tsx", BUFFER = "components/code/BufferEditor.tsx";
const ENTRY = `export * from "@/components/viewer/live/extensions"; export { ReadingMode, focusField, focusSwitch } from "@/lib/md-editor-state";
export { concealPlugin, tablesField, MarkdownEditor } from "@/components/MarkdownEditor"; export { Live } from "@/components/viewer/lazy"; export { GroupsEditor } from "@/components/code/EditorGroups";
export { EditorState } from "@codemirror/state"; export { EditorView } from "@codemirror/view"; export { ensureSyntaxTree } from "@codemirror/language";
export { markdown, markdownLanguage } from "@codemirror/lang-markdown";`;
const CTX = { path: "a.md", imageUrl: (p) => `/file/${p}`, onLink() {}, titles: { note: "Note" }, texts: { copy: "", copied: "", diagramFailed: "" } };
const BADGES = `# JSON5

[![Build Status](https://example.com/build.svg?branch=main)][Build
Status] [![Coverage
Status](https://example.com/cover.svg)][Coverage
Status]

It is a format.

[Build Status]: https://example.com/build
[Coverage Status]: https://example.com/cover
`;

/** What fails while drawing: thrown, on the window, or logged by CodeMirror and React. */
const failures = (b, own) => {
  const seen = [], log = console.error;
  const on = (e) => { seen.push(e.message); e.preventDefault(); };
  b.w.addEventListener("error", on);
  console.error = (...a) => seen.push(a.map(String).join(" "));
  const done = () => { console.error = log; b.w.removeEventListener("error", on); };
  return own(seen).finally(done);
};
const editor = (b, doc, reading) => {
  const { M } = b;
  const state = M.EditorState.create({ doc, extensions: [M.markdown({ base: M.markdownLanguage }), M.ReadingMode.of(reading), M.focusField, M.concealPlugin, M.tablesField, M.liveRendering(CTX)] });
  M.ensureSyntaxTree(state, doc.length, 5000);
  return new M.EditorView({ state: state.update({}).state, parent: b.doc.body });
};
const text = (view) => [...view.contentDOM.querySelectorAll(".cm-line")].map((l) => l.textContent.trim());

const within = (check) => async (replace) => { const b = await bench({ entry: ENTRY, replace }); try { await failures(b, (seen) => check(b, seen)); } finally { await b.close(); } };

const drawn = within(async (b, seen) => {
  for (const doc of [BADGES, "see [x](one.md\n\"title\") end", "![alt\ntext](img/a.png) end", "> a [x](one.md\n> 'title') b", "-\n  [ ] task"]) {
    b.render(b.h("div", null, b.h("p", null, "THE PAGE"), b.h(b.M.Live, { text: doc, onChange() {}, path: "a.md", imageUrl: (p) => `/file/${p}`, onFile() {} })));
    await b.until(() => /THE PAGE/.test(b.doc.body.textContent) && b.doc.querySelector(".cm-line, .cm-live-block"), "the page and the editor");
    await b.settle();
    assert.deepEqual(seen.filter((x) => /line break/.test(x)), [], doc);
    assert.ok(!b.doc.querySelector("[data-source-instead]") && /THE PAGE/.test(b.doc.body.textContent), doc);
    b.render(null);
    await b.settle();
  }
  const view = editor(b, "see [x](one.md\n\"title\") end\n\nafter", true);
  assert.deepEqual(text(view), ["see x", "end", "", "after"]);
  assert.equal(view.contentDOM.querySelector("[data-live-href]").dataset.liveHref, "one.md");
  view.destroy();
  const image = editor(b, "an ![alt\ntext](img/a.png) end", true);
  assert.deepEqual([text(image), [...image.contentDOM.querySelectorAll(".cm-live-image")].map((i) => i.getAttribute("src"))], [["an", "end"], ["/file/img/a.png"]]);
  image.destroy();
  const edited = editor(b, "see [x](one.md\n\"title\") end\n\nafter", false);
  Object.defineProperty(edited, "hasFocus", { get: () => true });
  for (const [at, shown] of [[0, true], [20, true], [31, false]]) {
    edited.dispatch({ selection: { anchor: at } });
    assert.equal(/\]\(one\.md/.test(edited.contentDOM.textContent) && /"title"\)/.test(edited.contentDOM.textContent), shown, `caret at ${at}`);
  }
  edited.destroy();
});

const PIECES = ["[x]", "(one.md)", "(one.md \"t\")", "![pic]", "[a b]", "[x][a b]", "![x][a b]", "[![i](img/a.png)][a b]", "**bold**", "`code`", "$x$", "word", "- [ ] ", "- ", "> ", "# ", "[^1]", "<https://example.com>", "~~gone~~", "\n[a b]: one.md\n"];
const random = within(async (b, seen) => {
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  let wrapped = 0;
  for (let i = 0; i < 250; i++) {
    let doc = "";
    for (let k = 3 + next(8); k > 0; k--) {
      const piece = PIECES[next(PIECES.length)];
      const cut = next(3) === 0 ? next(piece.length) : -1; // a break in the middle of a piece, at a blank or anywhere
      doc += (cut >= 0 ? `${piece.slice(0, cut)}\n${piece.slice(cut)}` : piece) + ["", " ", "\n", "\n\n"][next(4)];
    }
    if (/\]\([^)\n]*\n[^)]*\)|\]\[[^\]\n]*\n[^\]]*\]/.test(doc)) wrapped++;
    for (const reading of [true, false]) {
      let view = null;
      try {
        view = editor(b, doc, reading);
        if (!reading) {
          Object.defineProperty(view, "hasFocus", { get: () => true });
          for (let l = 1; l <= view.state.doc.lines; l++) view.dispatch({ selection: { anchor: view.state.doc.line(l).from } });
          view.dispatch({ changes: { from: next(doc.length), insert: "\n" } });
        }
      } catch (e) { assert.fail(`${e.message}\n${JSON.stringify(doc)}`); } finally { view?.destroy(); }
      assert.deepEqual(seen, [], JSON.stringify(doc));
    }
  }
  assert.ok(wrapped > 20, `only ${wrapped} wrapped links`);
});

const WHOLE = { [STATE]: [["const end = Math.min(to, doc.lineAt(pos).to);", "const end = to;"]] };
const boundary = (surface, more = {}) => within(async (b) => {
  const show = (words) => b.render(b.h("div", null, b.h("p", null, "THE PAGE"), surface(b, words)));
  const source = () => b.doc.querySelector("[data-source-instead]");
  show("see [x](one.md\n't') end");
  await b.until(source, "the source");
  assert.match(b.doc.body.textContent, /THE PAGE/, "the page around it stays");
  assert.match(source().textContent, /^This file could not be drawn, so here is its source\.see \[x\]\(one\.md\n't'\) end$/);
  show("all well");
  await b.until(() => !source() && /all well/.test(b.doc.querySelector(".cm-content")?.textContent ?? ""), "another text is drawn");
})({ ...WHOLE, ...more });
const live = (b, words) => b.h(b.M.Live, { text: words, path: "a.md", imageUrl: () => "", onFile() {} });
const field = (b, words) => b.h(b.M.MarkdownEditor, { value: words, onChange() {}, reading: true });
// The code tab's: whatever its editor throws. The buffer is a stand-in — BufferEditor itself is held by buffer.test.mjs.
const code = (b, words) => b.h(b.M.GroupsEditor, { build: () => [], path: "a.md", file: { text: words }, buffer: null, open: [], basicSetup: {} });

test("(1) a link or an image over two lines is drawn, and the page stays", () => drawn());
test("(2) random documents with line breaks", () => random());
test("(3) one way to replace text in a plugin", () => {
  for (const file of [LIVE, EDITOR]) {
    const replaces = fs.readFileSync(path.join(src, file), "utf8").split("\n").filter((l) => l.includes("Decoration.replace("));
    assert.ok(replaces.length && replaces.every((l) => l.includes("block: true")), `${file}: a replacement beside hide()`);
  }
});
test("(4) what cannot be drawn shows its source", async () => {
  await boundary(live);
  await boundary(field);
});
test("(4) … in the code tab too", async () => {
  await within(async (b) => {
    b.render(b.h("div", null, b.h("p", null, "THE PAGE"), code(b, "see this")));
    await b.until(() => b.doc.querySelector("[data-source-instead]"), "the source");
    assert.match(b.doc.body.textContent, /THE PAGE.*its source\.see this$/);
  })({ [BUFFER]: [["    const v = new EditorView({ parent: host.current! });\n", "    throw new Error(\"cannot draw\");\n    const v = new EditorView({ parent: host.current! });\n"]] });
});

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  const tried = async (name, check) => { try { await check(); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; } };
  await tried("over the line break", () => drawn(WHOLE));
  await tried("over the line break, random", () => random(WHOLE));
  await tried("only the first line opens under the caret", () => drawn({ [LIVE]: [["if (onCaretLine(n.from, link.to)) return undefined;", "if (onCaretLine(n.from)) return undefined;"]] }));
  await tried("no boundary", () => boundary(live, { [LAZY]: [["<SourceBoundary of={props.path} text={props.text}>", "<>"], ["</SourceBoundary>", "</>"]] }));
  await tried("never drawn again", () => boundary(live, { [BOUNDARY]: [["p.of === s.of && p.text === s.text ? null", "s.failed ? null"]] }));
  assert.deepEqual(green, [], "these sabotages stayed green");
});
