// A click into a drawn block of raw HTML, on a real CodeMirror view in jsdom (components/viewer/live/extensions.ts): the caret lands at the
// clicked words in the source, not at the start of the block. The browser's part, which character is under the pointer, is answered here.
// The clicked line stays under the pointer (jsdom has no layout: that the editor is asked to), except on the iOS page, where the app scrolls.
// Counter-tests: `clickedPlace` left out of the widget's mousedown => red; without `effects: stay` => red.
//
// Run:  node --test web/test/live-click.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const ENTRY = `export * from "@/components/viewer/live/extensions"; export { ReadingMode, focusField } from "@/lib/md-editor-state";
export { EditorState } from "@codemirror/state"; export { EditorView } from "@codemirror/view"; export { ensureSyntaxTree } from "@codemirror/language";
export { markdown, markdownLanguage } from "@codemirror/lang-markdown";`;
const DOC = "Before.\n\n<div>\n\nSame words.\n\n- one\n- Same words.\n\n<p>Same words.</p>\n\n</div>\n\nAfter.";

async function clicks(replace) {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const { M, doc } = b;
    const ctx = { path: "a.md", imageUrl: () => null, onLink() {}, titles: {}, texts: { copy: "", copied: "", diagramFailed: "" } };
    const make = (more = {}, asked = []) => {
      const state = M.EditorState.create({ doc: DOC, extensions: [M.markdown({ base: M.markdownLanguage }), M.focusField, M.LiveCtx.of({ ...ctx, ...more }), M.richField] });
      M.ensureSyntaxTree(state, DOC.length, 5000);
      return new M.EditorView({ state: state.update({}).state, parent: doc.body, dispatchTransactions(trs, v) { for (const tr of trs) if (tr.selection) asked.push(tr.effects.length); v.update(trs); } });
    };
    const starts = [...DOC.matchAll(/Same words/g)].map((m) => m.index);
    for (const [nth, start] of starts.entries()) {
      const view = make();
      const walker = doc.createTreeWalker(view.dom.querySelector(".cm-live-html"), 4 /* text */), texts = [];
      while (walker.nextNode()) if (walker.currentNode.nodeValue.includes("Same words")) texts.push(walker.currentNode);
      assert.equal(texts.length, starts.length, "the block draws all of them");
      doc.caretRangeFromPoint = () => ({ startContainer: texts[nth], startOffset: 5 });
      texts[nth].parentElement.dispatchEvent(new b.w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      const at = view.state.selection.main.head;
      view.destroy();
      assert.equal(DOC.slice(at - 5, at + 5), "Same words", `text ${nth}`);
      // In a list and in raw HTML the block's line is all there is to go by: the first such words from there on.
      if (nth !== 2) assert.equal(at, start + 5, `text ${nth}, and none of the others`);
    }
    for (const [more, wanted] of [[{}, [1]], [{ openOnTap: true }, [0]]]) {
      const asked = [], view = make(more, asked);
      view.dom.querySelector(".cm-live-html p").dispatchEvent(new b.w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      view.destroy();
      assert.deepEqual(asked, wanted, "the clicked line stays");
    }
  } finally { await b.close(); }
}

test("a click into drawn HTML puts the caret at the clicked words", () => clicks());
test("counter-test: the start of the block", () => assert.rejects(clicks({ "components/viewer/live/extensions.ts": [["start + clickedPlace(box, e, this.src)", "start"]] }), /text 0/));
test("counter-test: the clicked line jumps", () => assert.rejects(clicks({ "components/viewer/live/extensions.ts": [["effects: stay, ", ""]] }), /the clicked line stays/));
