// Enter while an input method composes confirms the word and never sends (src/lib/composing.ts): one guard on the window, in front of every
// key handler of the app, instead of a question in each of them.
//   (1) the REAL chat composer (fixtures/chat-bench.mjs): Enter during a composition sends nothing and is left to the input method, in both
//       forms browsers report it (isComposing; keyCode 229 alone, Safari's Enter after compositionend) — the next Enter sends
//   (2) an <input> like a text area, and Escape during a composition reaches no handler (it belongs to the list of candidates)
//   (3) the code editor (contenteditable) and the terminal's text area keep these keys: they follow the composition themselves
//   (4) the guard is the first component of the layout, and no key handler asks on its own any more (two answers would drift apart)
// Counter-tests (in memory, each red): the guard not installed => (1), (2) · without 229 => (1) · the terminal like any field => (3).
//
// Run:  node --test web/test/composing.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cases, run } from "./fixtures/chat-bench.mjs";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const LEAF = "lib/composing.ts";
const FORMS = { "during the composition": { isComposing: true, keyCode: 229 }, "its end in Safari": { isComposing: false, keyCode: 229 }, "only isComposing": { isComposing: true, keyCode: 13 } };
const enter = (b, el, init) => {
  const e = new b.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, keyCode: 13, ...init });
  el.dispatchEvent(e);
  return e;
};

const composer = run(async (s, b) => {
  await s.go("A");
  const words = "\u65e5\u672c\u8a9e"; // three characters composed in Japanese
  b.type(s.field(), words);
  await b.until(() => s.field().value === words, "the text in the field");
  const sent = () => b.calls.filter((c) => c.method === "POST" && JSON.stringify(c.body ?? "").includes(words)).map((c) => c.path);
  for (const [form, init] of Object.entries(FORMS)) {
    const e = enter(b, s.field(), init);
    await b.settle();
    assert.deepEqual(sent(), [], `${form}: nothing is sent`);
    assert.equal(e.defaultPrevented, false, `${form}: the key reaches the input method`);
    assert.equal(s.field().value, words, `${form}: the text stays`);
  }
  assert.equal(enter(b, s.field()).defaultPrevented, true, "the next Enter is the composer's");
  await b.until(() => sent().length, "the message goes out");
});

const otherKeys = run(async (s, b) => {
  await s.go("A");
  const field = s.field();
  const seen = [];
  const listen = (e) => seen.push(e.key);
  b.w.addEventListener("keydown", listen, true);
  field.dispatchEvent(new b.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 }));
  assert.deepEqual(seen, [], "Escape in the list of candidates closes nothing");
  const input = b.doc.createElement("input");
  b.doc.body.append(input);
  enter(b, input, FORMS["its end in Safari"]);
  assert.deepEqual(seen, [], "an <input> like a text area");
  enter(b, input);
  assert.deepEqual(seen, ["Enter"]);
});

const editorAndTerminal = run(async (_s, b) => {
  const seen = [];
  const editor = b.doc.createElement("div"), terminal = b.doc.createElement("textarea");
  editor.setAttribute("contenteditable", "true"); terminal.className = "xterm-helper-textarea";
  for (const [name, el] of [["editor", editor], ["terminal", terminal]]) {
    b.doc.body.append(el);
    el.addEventListener("keydown", () => seen.push(name));
    enter(b, el, FORMS["during the composition"]);
  }
  assert.deepEqual(seen, ["editor", "terminal"]);
  assert.ok(fs.readFileSync(path.join(src, "..", "node_modules", "@xterm", "xterm", "lib", "xterm.js"), "utf8").includes("xterm-helper-textarea"), "the class is still xterm's");
});

cases(test, assert, {
  "(1) the chat composer": [composer, { [LEAF]: [["  if (!e.isComposing && e.keyCode !== 229) return false;", "  if (!e.isComposing) return false;"]] }],
  "(2) every field and every key": [otherKeys, { [LEAF]: [['  w.addEventListener("keydown", stop, true);\n', ""]] }],
  "(3) the editor and the terminal keep them": [editorAndTerminal, { [LEAF]: [['  return field && !el?.classList?.contains("xterm-helper-textarea");', "  return field;"]] }],
});
test("counter-test: without the guard the composer sends", () => assert.rejects(composer({ [LEAF]: [['  w.addEventListener("keydown", stop, true);\n', ""]] }), /nothing is sent/));

test("(4) first in the layout, and nobody asks a second time", () => {
  const layout = fs.readFileSync(path.join(src, "app", "layout.tsx"), "utf8");
  const components = [...layout.slice(layout.indexOf("<body")).matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]);
  assert.equal(components[0], "ComposingGuard");
  // The browser display sends keys to a page elsewhere and has to know about the composition itself.
  const own = ["lib/composing.ts", "lib/browser-display.ts", "components/BrowserPane.tsx"];
  const asks = fs.readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && /isComposing|keyCode === 229/.test(fs.readFileSync(path.join(src, f), "utf8")));
  assert.deepEqual(asks.filter((f) => !own.includes(f)), []);
});
