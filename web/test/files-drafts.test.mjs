// Unsaved text on the Files page (Coding → Files): the REAL CodePane, mounted (fixtures/component-bench.mjs); a page load is a second bench
// with the storage of the first, as after a reload or a jump that loads the page (lib/chat-jump.ts).
//   (1) typed, then the page goes: after the load the tab is there with the text, unsaved, resting on what it was based on; the disk is
//       not touched. If the file has changed on the disk meanwhile, the choice stands
//   (2) saved, closed after the question, or an instance switch confirmed as a loss: nothing comes back
//       A tab closed without changes leaves the draft another window has written for the same file
//   (3) too large to be remembered: the browser asks before the page goes, in the desktop client it does not
//   (4) the drafts of a deleted copy go with its groups, those of the others stay
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/files-drafts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const PANE = "components/CodePane.tsx", VIEWS = "lib/view-status.ts";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { CodePane } from "@/components/CodePane";
export { orphanedKey } from "@/lib/view-status";
export { codeDrafts } from "@/lib/code-drafts";
export { EditorView } from "@codemirror/view";`;
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");

/** One life of the page: `storage` from the one before, `disk` shared. */
async function page(replace, { storage = {}, disk, shell = false, dismiss } = {}) {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  for (const [k, v] of Object.entries(storage)) b.w.localStorage.setItem(k, v);
  if (shell) b.w.cbaseShell = { platform: "darwin" };
  globalThis.CSS ??= { escape: (x) => x }; // jsdom has none
  const read = (p) => disk[decodeURIComponent(p)];
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/projects\/p1\/git(\?|$)/, () => ({ repos: [] }));
  b.on("GET", /^\/api\/projects\/p1\/files\/tree/, () => ({ entries: Object.keys(disk).map((name) => ({ name, path: name, type: "file" })) }));
  b.on("GET", /^\/api\/projects\/p1\/files\/read\?path=([^&]+)/, (m) => (read(m[1]) === undefined ? { status: 404, json: { error: "gone", code: "ENOENT" } } : { content: read(m[1]), sha: sha(read(m[1])) }));
  b.on("PUT", /^\/api\/projects\/p1\/files\/write/, (_m, q) => { disk[q.path] = q.content; return { ok: true, sha: sha(q.content) }; });
  const draw = (tree) => b.render(b.h(b.M.PromptProvider, null, tree));
  const pane = b.h(b.M.CodePane, { key: "p1", apiBase: "/api/projects/p1", projectName: "Shop", ...(dismiss ? { dismiss } : {}) });
  draw(pane);
  const s = {
    b, view: () => { const el = b.doc.querySelector(".cm-content"); return el ? b.M.EditorView.findFromDOM(el) : null; },
    text: () => s.view()?.state.doc.toString() ?? null,
    open: async (name) => { b.click(await b.until(() => [...b.doc.querySelectorAll('[role="treeitem"]')].find((x) => x.textContent.includes(name)), `${name} in the tree`)); await b.until(() => s.text() !== null, "the editor"); },
    typed: async (add) => { s.view().dispatch({ changes: { from: 0, insert: add }, userEvent: "input.type" }); await b.settle(); },
    leave: async () => { b.w.dispatchEvent(new b.w.Event("pagehide")); const all = { ...b.w.localStorage }; await b.close(); return all; },
    unmount: async () => { draw(null); await b.settle(); },
    drafts: () => Object.keys(b.w.localStorage).filter((k) => k.startsWith("cbase-code-draft:")),
    asks: () => { const e = new b.w.Event("beforeunload", { cancelable: true }); b.w.dispatchEvent(e); return e.defaultPrevented; },
  };
  return s;
}
/** `lives`: one function per life of the page; the page that is left hands its storage on. */
const lives = (disk, ...parts) => async (replace) => {
  const d = { ...disk };
  let storage = {};
  for (const [part, how] of parts) {
    const s = await page(replace, { storage, disk: d, ...how });
    let left = false;
    try { await part(s, s.b, d); storage = await s.leave(); left = true; } finally { if (!left) await s.b.close(); }
  }
};

const typedInA = async (s) => { await s.open("a.txt"); await s.typed("mine "); assert.equal(s.text(), "mine one"); };
const survives = lives({ "a.txt": "one" }, [typedInA], [async (s, b, disk) => {
  await b.until(s.text, "the tab is back");
  await b.settle();
  assert.deepEqual([s.text(), disk["a.txt"]], ["mine one", "one"]);
  assert.equal(s.drafts().length, 1, "still unsaved");
  disk["a.txt"] = "theirs";
}], [async (s, b) => {
  await b.until(s.text, "the tab is back");
  await b.until(() => b.button("Keep mine") || b.button("Keep my changes") || /changed/.test(b.doc.body.textContent), "the choice");
  assert.equal(s.text(), "mine one", "nothing replaces the text");
}]);
const saved = lives({ "a.txt": "one" }, [async (s, b, disk) => {
  await typedInA(s);
  b.w.dispatchEvent(new b.w.Event("pagehide")); // the page was only hidden
  assert.equal(s.drafts().length, 1);
  b.key(b.doc.querySelector(".cm-content"), "s", { metaKey: true, ctrlKey: true });
  await b.until(() => disk["a.txt"] === "mine one", "saved");
  await b.until(() => !s.drafts().length, "forgotten with the save");
}], [async (s, b) => { await b.until(s.text, "the tab"); await b.settle(); assert.deepEqual([s.text(), s.drafts()], ["mine one", []]); }]);
const closed = lives({ "a.txt": "one" }, [async (s, b) => {
  await typedInA(s);
  b.w.dispatchEvent(new b.w.Event("pagehide"));
  b.click(await b.until(() => b.doc.querySelector('[role="tab"] button, [data-tab-close]'), "the tab's cross"));
  b.click(await b.until(() => [...b.doc.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((x) => x.textContent.trim() === "Close"), "the question"));
  await b.until(() => !s.drafts().length && s.text() === null, "forgotten with the tab");
}]);
const otherWindow = lives({ "a.txt": "one" }, [async (s, b) => {
  await s.open("a.txt");
  await b.settle();
  b.M.codeDrafts("/api/projects/p1", null).write("a.txt", { base: "one", content: "theirs one", at: 1, buffer: "of-another-window" });
  b.click(await b.until(() => b.doc.querySelector('[role="tab"] button, [data-tab-close]'), "the tab's cross"));
  await b.until(() => s.text() === null, "closed");
  await b.settle();
  assert.equal(s.drafts().length, 1, "the text typed in the other window");
}]);
const switched = lives({ "a.txt": "one" }, [async (s, b) => {
  await typedInA(s);
  b.w.dispatchEvent(new b.w.Event("pagehide"));
  await s.unmount();
  assert.deepEqual(s.drafts(), []);
}, { dismiss: () => true }]);
const leftWithoutQuestion = lives({ "a.txt": "one" }, [async (s) => {
  await typedInA(s);
  await s.unmount();
  assert.equal(s.drafts().length, 1, "another project was opened: nothing was confirmed as lost");
}, { dismiss: () => false }]);
const BIG = "twelve chars\n".repeat(50_000);
const large = lives({ "a.txt": BIG }, [async (s, b) => {
  await s.open("a.txt");
  assert.equal(s.asks(), false, "clean");
  await s.typed("mine ");
  b.w.dispatchEvent(new b.w.Event("pagehide"));
  await b.until(() => /Too large for a draft/.test(b.doc.body.textContent), "it is said");
  await b.settle();
  assert.deepEqual([s.drafts(), s.asks()], [[], true]);
}]);
const inTheApp = lives({ "a.txt": BIG }, [async (s, b) => {
  await s.open("a.txt");
  await s.typed("mine ");
  b.w.dispatchEvent(new b.w.Event("pagehide"));
  await b.until(() => /Too large for a draft/.test(b.doc.body.textContent), "it is said");
  await b.settle();
  assert.equal(s.asks(), false, "Electron would keep the window open without a word");
}, { shell: true }]);
const orphans = async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    for (const i of ["", "p1/k1", "p1/k2"]) assert.equal(b.M.codeDrafts("/api/projects/p1", i || null).write("a.txt", { base: "", content: "x", at: 1 }), true);
    assert.deepEqual(b.M.orphanedKey(Object.keys(b.w.localStorage), "/api/projects/p1", new Set(["p1/k1"])), ["cbase-code-draft:/api/projects/p1|p1/k2|a.txt"]);
  } finally { await b.close(); }
};

cases(test, assert, {
  "(1) typed text survives a page load, and a change of the disk": [survives, { [PANE]: [['window.addEventListener("pagehide", flush);', ""]] }],
  "(2) what was saved does not come back": [saved, { [PANE]: [["        drafts.write(x.path, null);\n", ""]] }],
  "(2) nor what was closed after the question": [closed, { [PANE]: [["written.current.delete(p)) ownDrafts.write(p, null);", "written.current.delete(p)) void 0;"]] }],
  "(2) a tab without changes takes nothing from another window": [otherWindow, { [PANE]: [["!open.includes(p) && written.current.delete(p)", "!open.includes(p)"]] }],
  "(2) nor what a switch gave up": [switched, { [PANE]: [["if (!stRef.current && dismissRef.current?.())", "if (false)"]] }],
  "(2) another project alone gives nothing up": [leftWithoutQuestion, { [PANE]: [["      else saveDrafts();\n", ""]] }],
  "(3) too large: the browser asks": [large, { [PANE]: [['window.addEventListener("beforeunload", ask);', ""]] }],
  "(3) not in the desktop client": [inTheApp, { [PANE]: [["if (!onlyInMemory || inShell(window)) return;", "if (!onlyInMemory) return;"]] }],
  "(4) the drafts of a deleted copy go": [orphans, { [VIEWS]: [[', "cbase-code-draft:"]', "]"]] }],
});
