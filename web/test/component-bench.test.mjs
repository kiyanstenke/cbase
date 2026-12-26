// The bench of the web tests itself (fixtures/component-bench.mjs).
//   (1) an element React has drawn is printed in a few lines: a failed comparison of one prints it, and React's own tree on it would be hundreds
//       of thousands of lines, whose comparison takes the memory of the whole computer
//   (2) React still finds its way from an element to its component: a click arrives, also after a redraw
// Counter-test: with React's properties as it writes them itself, (1) is noticed.
//
// Run:  node --test web/test/component-bench.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import util from "node:util";
import { bench } from "./fixtures/component-bench.mjs";

// As node:assert prints a value, only not as deep: enough to tell a few lines from thousands, and never too much to hold.
const lines = (value) => util.inspect(value, { compact: false, customInspect: false, depth: 5, maxArrayLength: Infinity, getters: true }).split("\n").length;
const entry = `import { useState } from "react";
export function Counter() { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>{"pressed " + n}</button>; }`;

async function drawn(work) {
  const b = await bench({ entry });
  try {
    b.render(b.h(b.M.Counter));
    await work(await b.until(() => b.doc.querySelector("button"), "the button"), b);
  } finally { await b.close(); }
}

test("(1) an element is printed in a few lines", () => drawn(async (button) => {
  assert.ok(lines(button) < 100, `${lines(button)} lines for one button`);
  await assert.rejects(async () => assert.equal(button, null), (e) => e.message.length < 5000);
}));

test("(2) a click arrives, also after a redraw", () => drawn(async (button, b) => {
  button.click();
  await b.until(() => button.textContent === "pressed 1", "the first click");
  button.click();
  await b.until(() => button.textContent === "pressed 2", "the second click");
}));

test("counter-test: React's properties as it writes them are noticed by (1)", () => drawn(async (button) => {
  const hidden = lines(button);
  const own = Object.getOwnPropertyNames(button).filter((k) => k.startsWith("__react"));
  assert.ok(own.length >= 2, "React writes its properties somewhere else now");
  for (const key of own) Object.defineProperty(button, key, { value: button[key], writable: true, configurable: true, enumerable: true });
  assert.ok(lines(button) > 20 * hidden, `${lines(button)} lines instead of ${hidden}`);
}));
