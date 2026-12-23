// A file that is not UTF-8 (`notUtf8` of /files/read) is shown and cannot be typed into — the server would refuse the save, and until then
// the editor pretended it could be edited.
//   (1) The buffer (lib/buffer.ts) and a REAL CodeMirror view on it (components/code/buffer-view.ts): read-only from the first load,
//       nothing is sent; editable as soon as the disk is UTF-8, read-only again when it no longer is.
//   (2) A remembered draft on such a file is not lost and not stuck: the choice stands — "Reload" shows the file read-only, "Keep mine"
//       leaves the text editable, and the server's answer to the save is shown.
//   (3) The row above the editor says why, in the file tab and in the diff.
// COUNTER-TESTS (each built in, on a copy of the sources): see SABOTAGES.
// Run: node --test web/test/not-utf8.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (...p) => path.join(webDir, "src", ...p);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-not-utf8-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
for (const k of ["window", "Window", "document", "MutationObserver", "HTMLElement", "Node", "getSelection", "requestAnimationFrame", "cancelAnimationFrame"]) {
  Object.defineProperty(globalThis, k, { value: k === "window" ? dom.window : typeof dom.window[k] === "function" && /^[a-z]/.test(k) ? dom.window[k].bind(dom.window) : dom.window[k], configurable: true, writable: true });
}
let n = 0;
async function modules(edits = {}) {
  const out = path.join(tmp, `m${++n}.mjs`);
  await build({
    stdin: { contents: `export * from "@/lib/buffer"; export { bufferView } from "@/components/code/buffer-view"; export { EditorView } from "@codemirror/view"; export { EditorState } from "@codemirror/state";`, resolveDir: webDir, loader: "ts" },
    bundle: true, format: "esm", platform: "browser", outfile: out, logLevel: "silent", define: { "process.env.NEXT_PUBLIC_API_BASE": '""' },
    plugins: [{ name: "sources", setup(b) {
      b.onResolve({ filter: /^@\// }, (a) => { const p = src(a.path.slice(2)); return { path: [`${p}.ts`, `${p}.tsx`, path.join(p, "index.ts")].find((x) => fs.existsSync(x)) }; });
      b.onLoad({ filter: /\.tsx?$/ }, (a) => {
        const own = Object.entries(edits).find(([f]) => a.path === src(f));
        if (!own) return null;
        let text = fs.readFileSync(a.path, "utf8");
        for (const [old, fresh] of own[1]) { assert.equal(text.split(old).length, 2, `anchor not exactly once: ${old}`); text = text.replace(old, () => fresh); }
        return { contents: text, loader: a.path.endsWith("x") ? "tsx" : "ts" };
      });
    } }],
  });
  return import(pathToFileURL(out).href);
}

const LOSSY = { content: "M\ufffdller\n", notUtf8: true }, GOOD = { content: "M\u00fcller\n", sha: "a".repeat(64) };
function open(m, disk) {
  const sent = [];
  m.forgetAllBuffers();
  m.setTransport(async (url, o) => {
    if (o?.method !== "PUT") return disk.now;
    sent.push(JSON.parse(o.body));
    throw Object.assign(new Error("not UTF-8"), { httpStatus: 400, code: "NOT_UTF8" });
  });
  const p = m.buffer({ apiBase: "/api/projects/p1", instance: null }, "a.txt");
  p.hold();
  return { p, sent };
}
const look = (m, p) => new m.EditorView({ state: m.EditorState.create({ doc: p.text, extensions: [m.bufferView(p)] }), parent: document.body });

const CHECKS = {
  async readOnly(m) {
    const disk = { now: LOSSY };
    const { p, sent } = open(m, disk);
    await p.load();
    const v = look(m, p);
    assert.deepEqual([p.text, p.readonly, p.outside, v.state.readOnly], [LOSSY.content, true, false, true]);
    assert.equal(p.change([{ from: 0, to: 0, insert: "x" }]), false);
    assert.deepEqual(await p.save(), { kind: "nothing" });
    assert.equal(p.saveForAll, false);
    disk.now = GOOD; // converted on disk
    await p.checkBack();
    assert.deepEqual([v.state.doc.toString(), p.readonly, v.state.readOnly], [GOOD.content, false, false], "editable once it is UTF-8");
    disk.now = LOSSY;
    await p.checkBack();
    assert.deepEqual([p.readonly, v.state.readOnly], [true, true], "read-only again");
    // A view that rested while the file changed.
    const rested = v.state;
    v.destroy();
    disk.now = { ...GOOD, content: LOSSY.content };
    await p.checkBack();
    const again = new m.EditorView({ state: rested, parent: document.body });
    await new Promise((ok) => queueMicrotask(ok));
    assert.equal(again.state.readOnly, false, "the view that comes back follows the buffer");
    again.destroy();
    assert.equal(sent.length, 0);
  },
  async draft(m) {
    for (const keep of [false, true]) {
      const { p, sent } = open(m, { now: LOSSY });
      await p.load({ draft: { base: LOSSY.content, content: "mine\n", at: 1 } });
      assert.deepEqual([p.text, p.readonly, p.status.inquiry?.kind], ["mine\n", false, "changed"], "the typed text stays, the choice stands");
      if (!keep) {
        p.loadAgain();
        assert.deepEqual([p.text, p.readonly, p.dirty], [LOSSY.content, true, false]);
        continue;
      }
      p.keep();
      const r = await p.save();
      assert.deepEqual([r.kind, r.text, p.text, p.dirty, sent.length], ["error", "not UTF-8", "mine\n", true, 1], "the server's answer is shown, the text stays");
    }
  },
};
const SABOTAGES = [
  ["the reading's mark is dropped", "readOnly", { "lib/file-status.ts": [["...(r.notUtf8 === true ? { notUtf8: true } : {})", ""]] }],
  ["the buffer stays writable", "readOnly", { "lib/buffer.ts": [["return this.outside || this.statusValue.notUtf8;", "return this.outside;"]] }],
  ["the view does not follow", "readOnly", { "components/code/buffer-view.ts": [["p.subscribe(follow)", "p.subscribe(() => {})"]] }],
  ["a rested view does not follow", "readOnly", { "components/code/buffer-view.ts": [["    queueMicrotask(follow);", "    "]] }],
  ["a draft is locked in", "draft", { "lib/file-status.ts": [["if (base === disk.text && !disk.notUtf8)", "if (base === disk.text)"]] }],
  ["reload forgets why", "draft", { "lib/buffer.ts": [["notUtf8: n.kind === \"changed\" && Boolean(n.notUtf8)", "notUtf8: false"]] }],
];

test("(1) the buffer and its view are read-only while the file is not UTF-8", async () => CHECKS.readOnly(await modules()));
test("(2) a remembered draft on such a file becomes the choice", async () => CHECKS.draft(await modules()));
test("(1)(2) counter-tests: each sabotage is caught", async () => {
  for (const [name, check, edits] of SABOTAGES) {
    const m = await modules(edits);
    await assert.rejects(CHECKS[check](m), assert.AssertionError, `stayed green: ${name}`);
  }
});

test("(3) the row above the editor says why — file tab and diff", () => {
  const row = fs.readFileSync(src("components", "code", "navigation-connection.tsx"), "utf8");
  assert.match(row, /const NOT_UTF8 = "This file is not UTF-8 — /);
  assert.match(row, /\{notUtf8 \? <span[^>]*>\{t\(NOT_UTF8\)\}<\/span>/);
  assert.ok(fs.readFileSync(src("components", "CodePane.tsx"), "utf8").includes("{active && pa?.readonly && !controlled?.content && <WriteProtectionRow path={active.path} notUtf8={!pa.outside} />}"));
  const diff = fs.readFileSync(src("components", "code", "DiffTab.tsx"), "utf8");
  assert.ok(diff.includes("d.writable && buf?.status.notUtf8 && <WriteProtectionRow path={file} notUtf8 />"));
  assert.ok(diff.includes("notUtf8: h.reading?.notUtf8 }"), "the diff's reading does not reach the buffer");
});
