// The file viewer (spec "Datei-Viewer", step 1). Two parts:
//
// (1) The leaves of web/src/lib/viewer/ (markdown, sanitize, find, prefs, source) plus lib/md-preview.ts, compiled with tsc and
//     EXECUTED (the npm packages come from web/node_modules over a link; the sanitizer runs DOMPurify over jsdom):
//       markdown  top-level blocks carry `data-line`, headings the marker and the ids of `anchorIds` (a duplicate "-1"), the outline,
//                 placeholders for formulas (`$x$`, `$$…$$`, ```math; "$5 and $6" stays text), diagrams (```mermaid) and code, task
//                 lists, a table in a scroll wrapper that carries the line and its alignment as a class, footnotes, alerts with the
//                 caller's titles, raw HTML (`<details>`) passed on;
//       sanitize  scripts, handlers, `style`, `srcset`, frames and forms fall away; images get their address from the resolver (null:
//                 the alt text stays), outward links open without opener/referrer, links inside the file set keep their target in
//                 `data-md-href`, `<input>` only as a disabled checkbox;
//       find      case and accents ignored, a match across node borders, stepping wraps;
//       prefs     clamping (font, window inside the viewport and at least the minimum), parsing foreign values, a drag on an edge;
//       source    a source is checked (no `..`, no absolute path, ids only), the deep link goes there and back with its heading.
// (2) Contracts read by path: the chat's renderer (components/Markdown.tsx) and every file outside components/viewer/ never import the
//     viewer's heavy parts; ReaderPane is only reached through `import()` in components/viewer/lazy.tsx; the code tab's preview uses the
//     viewer; every `t("…")` key of the viewer has a German entry.
//
// COUNTER-TESTS BUILT IN: every sabotage below is a copy of the source with ONE changed spot; the assigned check must throw on it (and
// the spot must appear exactly once in the source, otherwise the sabotage itself is stale and the test red).
//
// Run:  node --test web/test/viewer.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import createDOMPurify from "dompurify";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (...p) => fs.readFileSync(path.join(webDir, ...p), "utf8");
const LEAVES = ["markdown", "sanitize", "find", "prefs", "source", "kind", "table", "tree", "lines"];
const sources = Object.fromEntries(LEAVES.map((n) => [n, read("src", "lib", "viewer", `${n}.ts`)]));
// The chat's tab model carries the tab "View" (lib/chat-tabs.ts imports lib/viewer/source.ts); it lies one folder up.
sources["chat-tabs"] = read("src", "lib", "chat-tabs.ts");

const SABOTAGES = {
  "no data-line": { file: "markdown", old: 't.attrSet("data-line", String(t.map[0]));', fresh: "", catches: "markdown-lines" },
  "no heading marker": { file: "markdown", old: 'h.open.attrSet(HEADING_MARKER, "");', fresh: "", catches: "markdown-headings" },
  "duplicate headings share an id": { file: "markdown", old: "const ids = anchorIds(headings.map((h) => h.text));", fresh: "const ids = headings.map((h) => h.text.toLowerCase());", catches: "markdown-headings" },
  "no outline": { file: "markdown", old: "env.outline = headings.map(", fresh: "env.outline = [].map(", catches: "markdown-headings" },
  "mermaid as code": { file: "markdown", old: 'if (lang === "mermaid")', fresh: "if (false)", catches: "markdown-blocks" },
  "no inline math": { file: "markdown", old: 'md.inline.ruler.after("escape", "math_inline", mathInline as never);', fresh: "", catches: "markdown-math" },
  "prices become math": { file: "markdown", old: '/\\d/.test(src[end + 1] ?? "")', fresh: "false", catches: "markdown-math" },
  "no block math": { file: "markdown", old: 'md.block.ruler.before("fence", "math_block", mathBlock as never, { alt: ["paragraph", "reference", "blockquote", "list"] });', fresh: "", catches: "markdown-math" },
  "no task lists": { file: "markdown", old: "taskLists(tokens, state.Token as never);", fresh: "", catches: "markdown-blocks" },
  "table wrapper without line": { file: "markdown", old: "const l = line(tokens[i]);", fresh: 'const l = "";', catches: "markdown-lines" },
  "alignment as style": { file: "markdown", old: 'if (t.attrs) t.attrs = t.attrs.filter(([k]) => k !== "style");', fresh: "", catches: "markdown-blocks" },
  "no footnotes": { file: "markdown", old: "md.use(footnote);", fresh: "", catches: "markdown-blocks" },
  "alerts without titles": { file: "markdown", old: "titles: { ...titles }", fresh: "titles: {}", catches: "markdown-blocks" },
  "raw HTML escaped": { file: "markdown", old: "html: true,", fresh: "html: false,", catches: "markdown-blocks" },
  "style survives": { file: "sanitize", old: 'const FORBID_ATTR = ["style", ', fresh: "const FORBID_ATTR = [", catches: "sanitize-drop" },
  "srcset survives": { file: "sanitize", old: '"srcset", "formaction"', fresh: '"formaction"', catches: "sanitize-drop" },
  "forms survive": { file: "sanitize", old: '"style", "form", "button"', fresh: '"style", "button"', catches: "sanitize-drop" },
  "image not resolved": { file: "sanitize", old: 'el.setAttribute("src", url);', fresh: "", catches: "sanitize-images" },
  "unresolved image stays": { file: "sanitize", old: "if (!url) {", fresh: "if (false) {", catches: "sanitize-images" },
  "image with referrer": { file: "sanitize", old: 'el.setAttribute("referrerpolicy", "no-referrer");', fresh: "", catches: "sanitize-images" },
  "outward link with opener": { file: "sanitize", old: 'el.setAttribute("rel", "noopener noreferrer");', fresh: "", catches: "sanitize-links" },
  "inner link loses its target": { file: "sanitize", old: 'el.setAttribute("data-md-href", href);', fresh: "", catches: "sanitize-links" },
  "foreign classes survive": { file: "sanitize", old: "if (kept.length) el.setAttribute", fresh: "if (true) el.setAttribute(\"class\", cls); else if (kept.length) el.setAttribute", catches: "sanitize-drop" },
  "forged inner target survives": { file: "sanitize", old: 'if (tag === "IMG" || tag === "A") for (const a of ["data-md-src", "data-md-image", "data-md-href"]) el.removeAttribute(a);', fresh: "", catches: "sanitize-drop" },
  "raw HTML forges marks": { file: "markdown", old: 'const foreign = (html: string) => html.replace(/\\bdata-(line|md-[a-z-]*|tex)(?=[\\s=>/])/gi, "data-foreign-$1");', fresh: "const foreign = (html: string) => html;", catches: "markdown-lines" },
  "refused link keeps href": { file: "sanitize", old: 'if (!v) { el.removeAttribute("href");', fresh: 'if (!v) { void 0;', catches: "sanitize-links" },
  "any input survives": { file: "sanitize", old: '!== "checkbox") { el.remove(); return; }', fresh: '!== "checkbox") { return; }', catches: "sanitize-drop" },
  "find is case sensitive": { file: "find", old: "const q = foldAll(query);", fresh: "const q = query;", catches: "find" },
  "end lands in the next node": { file: "find", old: "(!end && starts[mid] === pos)", fresh: "(starts[mid] === pos)", catches: "find" },
  "step does not wrap": { file: "find", old: "return (current + step + count) % count;", fresh: "return Math.min(count - 1, Math.max(0, current + step));", catches: "find" },
  "window below the minimum": { file: "prefs", old: "Math.max(Math.min(WINDOW_MIN.w, maxW), size.w)", fresh: "size.w", catches: "prefs" },
  "window beyond the viewport": { file: "prefs", old: "h: Math.round(Math.min(maxH, ", fresh: "h: Math.round((", catches: "prefs" },
  "foreign width accepted": { file: "prefs", old: 'width: v.width === "wide" ? "wide" : "narrow",', fresh: "width: v.width as Width,", catches: "prefs" },
  "drag moves one side": { file: "prefs", old: "start.w + 2 * dx", fresh: "start.w + dx", catches: "prefs" },
  "font unclamped": { file: "prefs", old: "? clampFont(v.font) :", fresh: "? v.font :", catches: "prefs" },
  "parent segment accepted": { file: "source", old: '!v.split("/").includes("..")', fresh: "true", catches: "source" },
  "absolute path accepted": { file: "source", old: '!v.startsWith("/") && ', fresh: "", catches: "source" },
  "foreign owner unchecked": { file: "source", old: "if (o.from !== undefined && !id(o.from)) return null;", fresh: "", catches: "source" },
  "link loses the heading": { file: "source", old: "if (link.anchor) u.searchParams.set(AT_PARAMETER, link.anchor);", fresh: "", catches: "source" },
  "view tab dropped on read": { file: "chat-tabs", old: 'if (x.kind === "view") { const source = checkViewSource(x.source); return source ? { kind: "view", source } : null; }', fresh: "", catches: "tabs" },
  "view tab unchecked on read": { file: "chat-tabs", old: 'return source ? { kind: "view", source } : null; }', fresh: 'return { kind: "view", source: x.source as ViewSource }; }', catches: "tabs" },
  "view tabs share a key": { file: "chat-tabs", old: "if (tab.kind === \"view\") return `view:${viewSourceKey(tab.source)}`;", fresh: 'if (tab.kind === "view") return "view:";', catches: "tabs" },
  "view jump unchecked": { file: "chat-tabs", old: 'return source ? { chatId, kind: "view", source, anchor, target: null, fixed: true } : null;', fresh: 'return { chatId, kind: "view", source: detail.source as ViewSource, anchor, target: null, fixed: true };', catches: "tabs" },
  "rename drops a view tab": { file: "chat-tabs", old: 'if (t.kind === "view") { tabs.push(t); continue; }', fresh: 'if (t.kind === "view") { continue; }', catches: "tabs" },
  "delete in a target closes a view tab": { file: "chat-tabs", old: 'if (t.kind === "view") continue; // lives in no target', fresh: 'if (t.kind === "view") { s = close(s, key(t)); continue; }', catches: "tabs" },
  "waiting view taken twice": { file: "chat-tabs", old: "  waitingViews.delete(chatId);\n", fresh: "", catches: "tabs" },
  "tsv read as csv": { file: "table", old: 'if (/\\.(tsv|tab)$/i.test(path)) return "\\t";', fresh: "", catches: "table" },
  "quotes ignored": { file: "table", old: `if (c === '"' && field.trim() === "") { field = ""; quoted = true; i++; continue; }`, fresh: "", catches: "table" },
  "quote after a blank ignored": { file: "table", old: `if (c === '"' && field.trim() === "") { field = ""; quoted = true; i++; continue; }`, fresh: `if (c === '"' && field === "") { quoted = true; i++; continue; }`, catches: "table" },
  "doubled quote kept twice": { file: "table", old: `if (text[i + 1] === '"') { field += '"'; i += 2; continue; }`, fresh: "", catches: "table" },
  "ragged rows kept": { file: "table", old: "return r.length > width ? r.slice(0, width) : [...r, ...Array(width - r.length).fill(\"\")];", fresh: "return r;", catches: "table" },
  "numbers sorted as text": { file: "table", old: "if (x.n !== null && y.n !== null) d = x.n - y.n;", fresh: "if (false) d = 0;", catches: "table" },
  "empty cells first": { file: "table", old: "if (x.empty !== y.empty) return x.empty ? 1 : -1;", fresh: "", catches: "table" },
  "german decimal misread": { file: "table", old: 'if (comma) v = v.replace(/\\./g, "").replace(",", "."); // 1.234,5', fresh: "if (false) void 0;", catches: "table" },
  "column convention ignored": { file: "table", old: "const comma = decimalComma ?? (AMBIGUOUS.test(s)", fresh: "const comma = (AMBIGUOUS.test(s)", catches: "table" },
  "ambiguous integer read as decimal": { file: "table", old: "(AMBIGUOUS.test(s) ? lastDot >= 0 && lastComma < 0 : lastComma > lastDot)", fresh: "(lastComma > lastDot)", catches: "table" },
  "filter index ignored": { file: "table", old: "if (folded) return order.filter((i) => folded[i].includes(q));", fresh: "if (folded) return order;", catches: "table" },
  "trailing comma in a string dropped": { file: "tree", old: "      if (text[j] === \"}\" || text[j] === \"]\") { i++; continue; }\n", fresh: "", catches: "tree" },
  "expand all unbounded": { file: "tree", old: "    if (drawn + n > budget) break;\n", fresh: "", catches: "tree" },
  "binary as text": { file: "kind", old: 'put("none", "zip gz', fresh: 'put("code", "zip gz', catches: "kind" },
  "ambiguous cell decides": { file: "table", old: "if (!c || AMBIGUOUS.test(c)) continue;", fresh: "if (!c) continue;", catches: "table" },
  "filter case sensitive": { file: "table", old: 'const fold = (s: string) => s.normalize("NFD").replace(/\\p{M}+/gu, "").toLowerCase();', fresh: "const fold = (s: string) => s;", catches: "table" },
  "jsonc refused": { file: "tree", old: "catch { return { ok: true, value: JSON.parse(stripJsonComments(text)) }; }", fresh: "catch (e) { throw e; }", catches: "tree" },
  "comment inside a string cut": { file: "tree", old: "      out += text.slice(i, j + 1);\n      i = j + 1;\n      continue;\n", fresh: "", catches: "tree" },
  "odd key unquoted": { file: "tree", old: "IDENT.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`", fresh: "`${parent}.${key}`", catches: "tree" },
  "everything open": { file: "tree", old: "if (drawn + n > budget && at !== \"$\") return;", fresh: "", catches: "tree" },
  "array children unbounded": { file: "tree", old: "if (Array.isArray(v)) return v.slice(0, limit).map((x, i) => [i, x]);", fresh: "if (Array.isArray(v)) return v.map((x, i) => [i, x]);", catches: "tree" },
  "csv drawn as code": { file: "kind", old: 'put("table", "csv tsv tab");', fresh: "", catches: "kind" },
  "svg drawn as html": { file: "kind", old: 'put("image", "png jpg jpeg gif webp avif bmp ico svg");', fresh: 'put("image", "png jpg jpeg gif webp avif bmp ico");\nput("html", "svg");', catches: "kind" },
  "unknown mime previewed": { file: "kind", old: '  return "none";\n}', fresh: '  return "code";\n}', catches: "kind" },
  "media read as text": { file: "kind", old: 'k === "markdown" || k === "code" || k === "table" || k === "tree" || k === "html";', fresh: 'k !== "none";', catches: "kind" },
  "window without overscan": { file: "lines", old: "const start = Math.max(0, Math.min(count - 1, first - overscan));", fresh: "const start = Math.max(0, Math.min(count - 1, first));", catches: "lines" },
  "window past the end": { file: "lines", old: "const end = Math.min(count, first + visible + overscan);", fresh: "const end = first + visible + overscan;", catches: "lines" },
  "trailing newline a line": { file: "lines", old: 'if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();', fresh: "", catches: "lines" },
  "outputs writable": { file: "source", old: 'export const sourceWritable = (s: ViewSource) => s.type === "context" || (s.type === "artifact" && !s.from);', fresh: 'export const sourceWritable = (s: ViewSource) => true;', catches: "source" },
};

// One tsc run: the real leaves, md-preview, the module declaration and one copy of the leaf per sabotage (next to the real ones, so
// their relative imports hold).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-viewer-"));
const src = path.join(tmp, "src");
const out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "lib", "viewer"), { recursive: true });
fs.symlinkSync(path.join(webDir, "node_modules"), path.join(tmp, "node_modules"), "dir");
fs.writeFileSync(path.join(src, "lib", "md-preview.ts"), read("src", "lib", "md-preview.ts"));
fs.writeFileSync(path.join(src, "lib", "viewer", "modules.d.ts"), read("src", "lib", "viewer", "modules.d.ts"));
for (const n of LEAVES) fs.writeFileSync(path.join(src, "lib", "viewer", `${n}.ts`), sources[n]);
fs.writeFileSync(path.join(src, "lib", "chat-tabs.ts"), sources["chat-tabs"]);
// A leaf's copy lies where the leaf lies (its relative imports hold): the viewer's in lib/viewer/, the tab model's in lib/.
const dirOf = (n) => (n === "chat-tabs" ? ["lib"] : ["lib", "viewer"]);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = `sabotage-${i}-${s.file}.ts`;
  fs.writeFileSync(path.join(src, ...dirOf(s.file), file), sources[s.file].replace(s.old, s.fresh));
  return { name, ...s, copy: file, places: sources[s.file].split(s.old).length - 1 };
});
try {
  const files = [...fs.readdirSync(path.join(src, "lib")).filter((f) => f.endsWith(".ts")).map((f) => path.join(src, "lib", f)),
    ...fs.readdirSync(path.join(src, "lib", "viewer")).map((f) => path.join(src, "lib", "viewer", f))];
  execFileSync(process.execPath, [tsc, ...files, "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022",
    "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--skipLibCheck"], { stdio: "pipe" });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+-/.test(z));
  if (realError.length) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file, leaf) => import(pathToFileURL(path.join(out, ...dirOf(leaf), file.replace(/\.ts$/, ".js"))).href);
const real = Object.fromEntries(await Promise.all([...LEAVES, "chat-tabs"].map(async (n) => [n, await load(`${n}.ts`, n)])));
const sabotaged = await Promise.all(copies.map(async (k) => ({ ...k, mod: await load(k.copy, k.file) })));
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ } });

const { window } = new JSDOM("<!DOCTYPE html><body></body>");
const purify = createDOMPurify(window);
const doc = (html) => { const d = new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document; return d.body; };

// ── Checks: name -> (module) => void; each throws on a wrong module ─────────────────────────────────────────────────────────────
const SAMPLE = [
  "# Title", "", "Some $x^2$ costs $5 and $6.", "", "## Title", "", "- [ ] open", "- [x] done", "",
  "| a | b |", "|---|--:|", "| 1 | 2 |", "", "```mermaid", "graph TD; A-->B", "```", "", "```ts", "const a = 1;", "```", "",
  "$$", "\\int_0^1 x", "$$", "", "> [!NOTE]", "> hello", "", "Text[^1]", "", "[^1]: foot", "", "<details><summary>More</summary>", "",
  "hidden", "", "</details>", "",
].join("\n");

const CHECKS = {
  "markdown-lines": (m) => {
    const body = doc(m.renderMarkdown(SAMPLE).html);
    const rows = [...body.children].filter((e) => e.hasAttribute("data-line")).map((e) => [e.tagName, Number(e.getAttribute("data-line"))]);
    assert.deepEqual(rows.slice(0, 6), [["H1", 0], ["P", 2], ["H2", 4], ["UL", 6], ["DIV", 9], ["DIV", 13]], "top-level blocks with their source line");
    assert.ok(body.querySelector(".md-table[data-line='9'] > table"), "the table's scroll wrapper carries the line");
    const lines = rows.map((r) => r[1]);
    assert.deepEqual(lines, [...lines].sort((a, b) => a - b), "lines ascend (the scroll sync searches in order)");
    // Raw HTML cannot forge a block's source line (the scroll sync) or a heading/formula mark.
    const raw = doc(m.renderMarkdown('# A\n\n<div data-line="99" data-md-heading data-tex="x">r</div>\n\nb <span data-line="7">s</span>').html);
    assert.deepEqual([...raw.querySelectorAll("[data-line]")].map((e) => e.getAttribute("data-line")), ["0", "4"], "only the renderer's lines");
    assert.equal(raw.querySelectorAll("[data-md-heading]").length, 1, "only the renderer's headings");
    assert.equal(raw.querySelector("[data-tex]"), null, "no forged formula");
  },
  "markdown-headings": (m) => {
    const r = m.renderMarkdown(SAMPLE);
    const body = doc(r.html);
    const hs = [...body.querySelectorAll("[data-md-heading]")];
    assert.deepEqual(hs.map((h) => h.id), ["title", "title-1"], "ids as the preview's links expect (a duplicate gets -1)");
    assert.deepEqual(r.outline.map((h) => [h.level, h.text, h.id, h.line]), [[1, "Title", "title", 0], [2, "Title", "title-1", 4]]);
  },
  "markdown-blocks": (m) => {
    const body = doc(m.renderMarkdown(SAMPLE, { note: "Hinweis" }).html);
    assert.equal(body.querySelector(".md-mermaid .md-mermaid-source")?.textContent, "graph TD; A-->B", "a diagram becomes a placeholder with its source");
    assert.equal(body.querySelector("pre.md-code[data-lang='ts'] code")?.textContent, "const a = 1;", "code waits for colour");
    const boxes = [...body.querySelectorAll("li.md-task-item > input.md-task[type=checkbox][disabled]")];
    assert.deepEqual(boxes.map((b) => b.hasAttribute("checked")), [false, true], "task lists");
    assert.ok(body.querySelector("ul.md-task-list"), "a task list without bullets");
    assert.ok(body.querySelector("th.md-align-right") && !body.querySelector("[style]"), "alignment as a class, no style");
    assert.ok(body.querySelector("sup.footnote-ref a[href='#fn1']") && body.querySelector("#fn1"), "footnotes");
    assert.equal(body.querySelector(".markdown-alert-note .markdown-alert-title")?.textContent, "Hinweis", "alerts with the caller's title");
    assert.equal(body.querySelector("details > summary")?.textContent, "More", "raw HTML is passed on (the sanitizer decides)");
  },
  "markdown-math": (m) => {
    const body = doc(m.renderMarkdown(SAMPLE).html);
    assert.deepEqual([...body.querySelectorAll(".md-math")].map((e) => e.getAttribute("data-tex")), ["x^2"], "inline math; prices stay text");
    assert.match(body.textContent, /costs \$5 and \$6\./);
    assert.equal(doc(m.renderMarkdown("Price $5,$6 total.").html).querySelector(".md-math"), null, "a closing $ before a digit is no math");
    assert.equal(body.querySelector(".md-math-block")?.getAttribute("data-tex"), "\\int_0^1 x", "block math");
    assert.equal(doc(m.renderMarkdown("```math\na+b\n```").html).querySelector(".md-math-block")?.getAttribute("data-tex"), "a+b", "```math");
  },
  "sanitize-drop": (m) => {
    const html = '<p style="position:fixed" onclick="x()">a<script>alert(1)</script></p><img src="a.png" srcset="b.png 2x"><form action="/x"><input type="text" name="q"></form>'
      + '<iframe src="https://example.org"></iframe><input type="checkbox" checked onclick="y()"><a href="javascript:alert(1)">j</a>';
    const body = doc(m.sanitizeHtml(purify, html, { image: (s) => `/f/${s}`, link: (h) => ({ href: h, external: false }) }));
    assert.equal(body.querySelector("script"), null);
    assert.equal(body.querySelector("[style]"), null, "no style");
    assert.equal(body.querySelector("[onclick]"), null, "no handler");
    assert.equal(body.querySelector("[srcset]"), null, "no srcset");
    assert.equal(body.querySelector("form, iframe"), null, "no form, no frame");
    assert.deepEqual([...body.querySelectorAll("input")].map((i) => [i.type, i.hasAttribute("disabled")]), [["checkbox", true]], "only a disabled checkbox");
    assert.ok(!/javascript:/i.test(body.innerHTML), "no javascript:");
    const kept = doc(m.sanitizeHtml(purify, "<details><summary>S</summary><kbd>K</kbd></details><span class=\"md-math\" data-tex=\"x\">x</span>", { image: () => null, link: () => null }));
    assert.ok(kept.querySelector("details > summary") && kept.querySelector("kbd") && kept.querySelector(".md-math[data-tex='x']"), "README HTML and placeholders stay");
    // A file cannot lay the app's own utilities over the app (a fake sign-in panel): only the renderer's classes stay.
    const cls = doc(m.sanitizeHtml(purify, '<div class="fixed inset-0 z-[999] md-table">x</div><p class="bg-black">y</p>', { image: () => null, link: () => null }));
    assert.deepEqual([...cls.querySelectorAll("div, p")].map((e) => e.getAttribute("class")), ["md-table", null], "only the renderer's classes");
    // A raw link or image cannot forge the viewer's own marks (an https href that opens another file).
    const forged = doc(m.sanitizeHtml(purify, '<a href="https://example.net" data-md-href="other.md">a</a>', { image: () => null, link: (h) => ({ href: h, external: true }) }));
    assert.equal(forged.querySelector("a")?.getAttribute("data-md-href"), null, "no forged inner target");
  },
  "sanitize-images": (m) => {
    const body = doc(m.sanitizeHtml(purify, '<img src="charts/a.png" alt="A"><img src="gone.png" alt="Missing">', {
      image: (s) => (s === "charts/a.png" ? "/api/x?path=charts%2Fa.png" : null), link: () => null,
    }));
    const img = body.querySelector("img");
    assert.equal(img?.getAttribute("src"), "/api/x?path=charts%2Fa.png", "the resolver's address");
    assert.equal(img?.getAttribute("referrerpolicy"), "no-referrer");
    assert.ok(img?.hasAttribute("data-md-image"));
    assert.equal(body.querySelectorAll("img").length, 1, "an unresolved image goes");
    assert.equal(body.querySelector(".md-image-missing")?.textContent, "Missing", "its alt text stays");
  },
  "sanitize-links": (m) => {
    const body = doc(m.sanitizeHtml(purify, '<a href="https://example.org">e</a><a href="other.md#L3">o</a><a href="../outside.md">s</a>', {
      image: () => null,
      link: (h) => (h.startsWith("https:") ? { href: h, external: true } : h.startsWith("../") ? null : { href: h, external: false }),
    }));
    const [e, o, s] = body.querySelectorAll("a");
    assert.equal(e.getAttribute("target"), "_blank");
    assert.equal(e.getAttribute("rel"), "noopener noreferrer");
    assert.equal(o.getAttribute("data-md-href"), "other.md#L3", "the viewer resolves an inner link itself");
    assert.equal(o.getAttribute("target"), null);
    assert.equal(s.getAttribute("href"), null, "a refused link is text");
  },
  find: (m) => {
    const hits = m.findMatches(["\u00dcber ", "die", " Br\u00fccke \u00fcber"], "UBER");
    assert.deepEqual(hits.map((h) => [h.start, h.end]), [[{ node: 0, offset: 0 }, { node: 0, offset: 4 }], [{ node: 2, offset: 8 }, { node: 2, offset: 12 }]], "case and accents ignored");
    const across = m.findMatches(["bo", "ld text"], "bold");
    assert.deepEqual([across[0].start, across[0].end], [{ node: 0, offset: 0 }, { node: 1, offset: 2 }], "across nodes");
    const end = m.findMatches(["ab", "cd"], "ab");
    assert.deepEqual(end[0].end, { node: 0, offset: 2 }, "an end at a node border stays in its node");
    assert.deepEqual(m.findMatches(["x"], "  "), [], "a blank query finds nothing");
    assert.equal(m.stepMatch(3, 2, 1), 0, "wraps forward");
    assert.equal(m.stepMatch(3, 0, -1), 2, "wraps back");
    assert.equal(m.stepMatch(0, -1, 1), -1);
  },
  prefs: (m) => {
    const vp = { w: 1440, h: 900 };
    assert.deepEqual(m.clampWindow({ w: 100, h: 100 }, vp), { w: 420, h: 320 }, "at least the minimum");
    assert.deepEqual(m.clampWindow({ w: 5000, h: 5000 }, vp), { w: 1408, h: 868 }, "at most the viewport less the margin");
    assert.deepEqual(m.clampWindow({ w: 900, h: 600 }, { w: 300, h: 200 }), { w: 268, h: 168 }, "a viewport below the minimum wins");
    assert.deepEqual(m.dragWindow({ w: 800, h: 600 }, 50, 30, { x: true, y: false }, vp), { w: 900, h: 600 }, "a centred window grows on both sides");
    assert.deepEqual(m.parsePrefs('{"font":99,"width":"huge","toc":"yes","window":{"w":-1,"h":3}}'), { font: 24, width: "narrow", toc: true, window: null }, "foreign values fall back per field");
    assert.deepEqual(m.parsePrefs("not json"), m.DEFAULT_PREFS);
    assert.deepEqual(m.parsePrefs('{"font":16,"width":"wide","toc":false,"window":{"w":1000.4,"h":700}}'), { font: 16, width: "wide", toc: false, window: { w: 1000, h: 700 } });
  },
  tabs: (m) => {
    const id = "0b0c9a1e-1111-4222-8333-944455556666";
    const out = { kind: "view", source: { type: "output", chatId: id, path: "reports/a.md" } };
    const art = { kind: "view", source: { type: "artifact", chatId: id, path: "reports/a.md" } };
    const file = { kind: "file", target: { apiBase: "/api/projects/p1", instance: null }, path: "reports/a.md" };
    let s = m.open(m.open(m.open(m.emptyState(), file, { fixed: true }), out, { fixed: true }), art, { fixed: true });
    assert.equal(new Set(s.tabs.map(m.key)).size, 3, "an output, an artifact and a file of the same path are three tabs");
    const back = m.readStatus(m.writeStatus(s));
    assert.deepEqual(back.tabs, s.tabs, "a view tab survives storing and reading");
    const raw = JSON.parse(m.writeStatus(s));
    raw.tabs.push({ kind: "view", source: { type: "output", chatId: id, path: "../etc/passwd" } });
    assert.equal(m.readStatus(JSON.stringify(raw)).tabs.length, 3, "a stored view with a foreign path falls");
    assert.equal(m.chatTabJumpFrom({ chatId: id, kind: "view", source: { type: "output", chatId: id, path: "/abs" } }), null, "a jump with a foreign source is none");
    const jump = m.chatTabJumpFrom({ chatId: id, kind: "view", source: out.source, anchor: "a" });
    assert.deepEqual(m.tabFromJump(jump, file.target), out, "the jump's tab");
    s = m.rename(s, file.target, "reports", "docs");
    assert.deepEqual(s.tabs.map((t) => t.kind === "view" ? t.source.path : t.path), ["docs/a.md", "reports/a.md", "reports/a.md"], "renaming a folder of a target moves its file, never a view");
    s = m.removeFiles(s, file.target, "reports", () => true);
    assert.equal(s.tabs.filter((t) => t.kind === "view").length, 2, "deleting in a target closes no view");
    const g = globalThis;
    const before = g.window;
    g.window = { dispatchEvent: () => true };
    try {
      m.openViewTab(id, out.source, "h");
      assert.deepEqual(m.takeWaitingView(id), { source: out.source, anchor: "h" }, "the view waits for its chat");
      assert.equal(m.takeWaitingView(id), null, "and is taken once");
    } finally { g.window = before; }
  },
  kind: (m) => {
    const k = (p, mime) => m.viewKind(p, mime);
    assert.deepEqual(["a.csv", "b.TSV", "c.json", "d.yml", "e.toml", "f.html", "g.svg", "h.png", "i.mp3", "j.webm", "k.ts", "l.log", "m.pdf", "n.docx", "o.md", "Dockerfile"].map((p) => k(p)),
      ["table", "table", "tree", "tree", "tree", "html", "image", "image", "audio", "video", "code", "code", "pdf", "office", "markdown", "code"]);
    assert.equal(k("x", "text/csv"), "table", "the MIME type when the extension says nothing");
    assert.equal(k("x", "application/zip"), "none", "an unknown binary has no view");
    assert.equal(k("x"), "code", "no extension and no type: text");
    assert.deepEqual(["a.zip", "b.sqlite", "c.woff2"].map((p) => k(p)), ["none", "none", "none"], "known binaries have no view");
    assert.deepEqual(["table", "tree", "html", "image", "video"].map(m.textKind), [true, true, true, false, false]);
    assert.equal(m.languageOf("src/a.tsx"), "tsx");
    assert.equal(m.languageOf("notes.log"), "");
  },
  table: (m) => {
    const csv = 'name,city,amount\n"Doe, Jane","Line1\nLine2",1.234,5\nBob,"Say ""hi""",10\n\nAl,Ulm\n';
    const t = m.parseTable(csv, "a.csv");
    assert.equal(t.delimiter, ",");
    assert.deepEqual(t.header, ["name", "city", "amount"]);
    assert.deepEqual(t.rows[0], ["Doe, Jane", "Line1\nLine2", "1.234"], "a quoted delimiter and line break; an extra field is cut");
    assert.deepEqual(t.rows[1], ["Bob", 'Say "hi"', "10"], "a doubled quote is one quote");
    assert.deepEqual(t.rows[2], ["Al", "Ulm", ""], "a short row is padded");
    assert.equal(t.ragged, true);
    assert.equal(m.parseTable("a,b\tc\n1,2\t3", "x.tsv").delimiter, "\t", ".tsv is tab, even where commas split as evenly");
    assert.equal(m.sniffDelimiter("a;b;c\n1;2;3\n4;5;6"), ";");
    assert.equal(m.numeric("1.234,5"), 1234.5);
    assert.equal(m.numeric("1,234.5"), 1234.5);
    assert.equal(m.numeric("12 %"), 12);
    assert.equal(m.numeric("abc"), null);
    const rows = [["b", "10"], ["a", "9"], ["c", ""], ["d", "x"], ["e", "100"]];
    assert.deepEqual(m.sortOrder(rows, 1, "asc"), [1, 0, 4, 3, 2], "numbers as numbers, text after them, empty last");
    assert.deepEqual(m.sortOrder(rows, 1, "desc"), [3, 4, 0, 1, 2], "empty last in either direction");
    assert.deepEqual(m.filterOrder([["\u00dcber"], ["x"]], [0, 1], "uber"), [0], "the filter folds case and accents");
    // A German column: "12.000" is twelve thousand beside "99,5" (the column's convention decides an ambiguous cell).
    const de = [["1.234,50"], ["99,5"], ["12.000"], [""]];
    assert.deepEqual(m.sortOrder(de, 0, "asc"), [1, 0, 2, 3], "a German column sorts by its decimal comma");
    assert.equal(m.decimalCommaIn(["12.000", "1,234"]), undefined, "ambiguous cells decide nothing");
    assert.equal(m.decimalCommaIn(["3.25", "4"]), false);
    // A column without a hint: "1,234" and "12,500" are thousands (integers), never decimals of three places.
    assert.deepEqual(m.sortOrder([["1,234"], ["900"], ["12,500"]], 0, "asc"), [1, 0, 2], "ambiguous cells as integers");
    assert.deepEqual(m.sortOrder([["1,234"], ["1,5"]], 0, "asc"), [0, 1], "beside a sure decimal comma, 1,234 is one point two");
    assert.deepEqual(m.parseRows('a, "b, c"', ","), [["a", "b, c"]], "a quote after a blank opens a quoted field");
    const rows2 = [["\u00dcber", "x"], ["a", "b"]];
    assert.deepEqual(m.filterOrder(rows2, [0, 1], "uber", m.foldRows(rows2)), [0], "the folded index finds the same");
  },
  tree: (m) => {
    const jsonc = '{\n  // a comment\n  "url": "http://x/*y*/", /* block */\n  "list": [1, 2,],\n}';
    const p = m.parseStructured(jsonc, "json");
    assert.ok(p.ok, "JSONC: comments and trailing commas");
    assert.deepEqual(p.value, { url: "http://x/*y*/", list: [1, 2] }, "a comment marker inside a string stays");
    assert.equal(m.parseStructured("{", "json").ok, false);
    assert.equal(m.parseStructured("a: 1", "yaml").ok, false, "no YAML parser given: an error, not a guess");
    assert.deepEqual(m.parseStructured("a: 1", "yaml", { yaml: () => ({ a: 1 }) }), { ok: true, value: { a: 1 } });
    assert.equal(m.treeFormat("x.YAML"), "yaml");
    assert.equal(m.childPath("$", "a b"), '$["a b"]');
    assert.equal(m.childPath("$.x", 3), "$.x[3]");
    assert.equal(m.childPath("$", "ok_1"), "$.ok_1");
    assert.equal(m.childrenOf(Array.from({ length: 1000 }, (_, i) => i), 200).length, 200, "a huge array shows a page");
    const big = { a: { b: { c: 1 } }, many: Array.from({ length: 900 }, (_, i) => ({ i })) };
    const open = m.initiallyOpen(big);
    assert.ok(open.has("$") && open.has("$.a") && !open.has("$.many"), "the first levels open, a huge branch stays closed");
    assert.equal(m.leafText("x"), '"x"');
    assert.deepEqual(m.parseStructured('{"a": "x,]", // c\n "b": [1,],\n}', "json"), { ok: true, value: { a: "x,]", b: [1] } }, "a trailing comma goes, a comma in a string stays");
    const wide = { list: Array.from({ length: 50 }, () => ({ inner: Array.from({ length: 200 }, (_, i) => i) })) };
    const all = m.expandable(wide, 3000, 200);
    const inner = [...all].filter((a) => a.endsWith(".inner")).length;
    assert.ok(all.has("$") && all.has("$.list") && inner > 0 && inner < 50, "expand all stops at the row budget");
  },
  lines: (m) => {
    assert.deepEqual(m.rowWindow(0, 100, 10, 1000, 5), { start: 0, end: 16, top: 0, total: 10000 });
    assert.deepEqual(m.rowWindow(500, 100, 10, 1000, 5), { start: 45, end: 66, top: 450, total: 10000 }, "overscan above and below");
    assert.equal(m.rowWindow(9990, 100, 10, 1000, 5).end, 1000, "never past the end");
    assert.deepEqual(m.splitLines("a\r\nb\n"), ["a", "b"]);
    assert.deepEqual(m.splitLines(""), [""]);
  },
  source: (m) => {
    const id = "0b0c9a1e-1111-4222-8333-944455556666";
    assert.deepEqual(m.checkSource({ type: "output", chatId: id, path: "reports/a.md" }), { type: "output", chatId: id, path: "reports/a.md" });
    for (const bad of [{ type: "output", chatId: id, path: "../x.md" }, { type: "output", chatId: id, path: "/etc/passwd" }, { type: "output", chatId: "a b", path: "x" },
      { type: "artifact", chatId: id, path: "x", from: "../y" }, { type: "file", chatId: id, path: "x" }, null, "x"]) {
      assert.equal(m.checkSource(bad), null, JSON.stringify(bad));
    }
    const src = { type: "artifact", chatId: id, path: "Pl\u00e4ne/plan.md", from: id.replace("0b", "0c") };
    const link = m.viewLink("https://cbase.example", { workspaceId: "w1", chatId: id, source: src, anchor: "\u00fcber-uns" });
    const u = new URL(link);
    assert.equal(u.pathname, "/workspaces/");
    assert.equal(u.searchParams.get("chat"), id);
    assert.deepEqual(m.viewFromAddress(u.searchParams), { source: src, anchor: "\u00fcber-uns" }, "there and back");
    assert.equal(m.viewFromAddress(new URLSearchParams("view=%%%")), null);
    assert.equal(m.sourceWritable({ type: "output", chatId: id, path: "a" }), false, "outputs are read only");
    assert.equal(m.sourceWritable(src), false, "a neighbour's artifact is read only");
    assert.equal(m.sourceWritable({ type: "artifact", chatId: id, path: "a" }), true);
  },
};

const MOD = { tabs: "chat-tabs", "markdown-lines": "markdown", "markdown-headings": "markdown", "markdown-blocks": "markdown", "markdown-math": "markdown",
  "sanitize-drop": "sanitize", "sanitize-images": "sanitize", "sanitize-links": "sanitize", find: "find", prefs: "prefs", source: "source",
  kind: "kind", table: "table", tree: "tree", lines: "lines" };

for (const [name, check] of Object.entries(CHECKS)) {
  test(`viewer leaf: ${name}`, () => check(real[MOD[name]]));
}

test("every sabotage turns its check red", () => {
  const stale = sabotaged.filter((k) => k.places !== 1).map((k) => `${k.name} (${k.places}x)`);
  assert.deepEqual(stale, [], "a sabotage's spot must stand exactly once in the source — adjust the sabotage, do not delete it");
  const green = sabotaged.filter((k) => { try { CHECKS[k.catches](k.mod); return true; } catch { return false; } }).map((k) => k.name);
  assert.deepEqual(green, [], "these sabotages stayed green");
  console.log(`# ${sabotaged.length} sabotages, all red`);
});

// ── (2) Contracts ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(tsx?|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
}
const srcDir = path.join(webDir, "src");
const all = walk(srcDir).map((f) => ({ rel: path.relative(srcDir, f).split(path.sep).join("/"), text: strip(fs.readFileSync(f, "utf8")) }));

test("the heavy viewer is only reached on demand", () => {
  const heavy = /from\s+["'](?:@\/lib\/viewer\/(?:markdown|sanitize)|@\/components\/viewer\/(?:ReaderPane|enhance|output)|@\/components\/viewer\/(?:FormatView|CodeView|TableView|TreeView|HtmlView|ImageView)|\.\/(?:ReaderPane|enhance|output|FormatView)|markdown-it[^"']*|dompurify|katex|mermaid|shiki[^"']*|yaml|smol-toml)["']/;
  const offenders = all.filter((f) => !f.rel.startsWith("components/viewer/") && !f.rel.startsWith("lib/viewer/") && heavy.test(f.text)).map((f) => f.rel);
  assert.deepEqual(offenders, [], "outside the viewer nothing imports its heavy parts statically");
  const lazy = all.find((f) => f.rel === "components/viewer/lazy.tsx");
  assert.ok(lazy, "components/viewer/lazy.tsx (declaration: the one way in)");
  assert.match(lazy.text, /lazy\(\(\) => import\("\.\/ReaderPane"\)\)/, "ReaderPane only through import()");
  assert.match(lazy.text, /lazy\(\(\) => import\("\.\/FormatView"\)\)/, "the other formats only through import()");
  assert.doesNotMatch(lazy.text, /^import\s+(?!type)[^;]*\.\/ReaderPane/m, "never a static import of ReaderPane");
  const viewerStatic = all.filter((f) => f.rel.startsWith("components/viewer/") && f.rel !== "components/viewer/ReaderPane.tsx" && f.rel !== "components/viewer/lazy.tsx"
    && /from\s+["']\.\/ReaderPane["']/.test(f.text.replace(/import type[^;]*;/g, ""))).map((f) => f.rel);
  assert.deepEqual(viewerStatic, [], "inside the viewer too, ReaderPane only via lazy.tsx");
});

test("the chat keeps its light renderer", () => {
  const chat = all.find((f) => f.rel === "components/Markdown.tsx");
  assert.ok(chat, "components/Markdown.tsx (declaration)");
  assert.doesNotMatch(chat.text, /viewer/, "the chat's renderer knows nothing of the viewer");
});

test("the code tab's preview draws with the viewer", () => {
  const preview = all.find((f) => f.rel === "components/code/MarkdownPreview.tsx");
  assert.ok(preview, "components/code/MarkdownPreview.tsx (declaration)");
  assert.match(preview.text, /from "@\/components\/viewer\/lazy"/, "through the lazy door");
  assert.match(preview.text, /<Reader\b/);
  assert.doesNotMatch(preview.text, /<Markdown\b/, "no longer the chat's renderer");
});

test("every t() key of the viewer has a German entry", () => {
  const de = read("src", "lib", "i18n-de.ts");
  const keys = new Set();
  for (const f of all.filter((x) => x.rel.startsWith("components/viewer/"))) for (const m of f.text.matchAll(/\bt\("((?:[^"\\]|\\.)*)"/g)) keys.add(m[1]);
  assert.ok(keys.size > 10, `keys found: ${keys.size} (declaration: the viewer calls t("…"))`);
  const missing = [...keys].filter((k) => !de.includes(`${JSON.stringify(k)}:`));
  assert.deepEqual(missing, [], "missing in i18n-de.ts");
});

// The review's findings on the drawing side (source contracts; the parts run only in a browser). Each anchor names what breaks.
const CONTRACTS = [
  ["components/ArtifactBrowser.tsx", /if \(e\.defaultPrevented\) return;/, "Escape in the find field (it prevents the default) must not also close the window"],
  ["components/viewer/FindBar.tsx", /if \(e\.key === "Escape"\) \{ e\.preventDefault\(\);/, "the find field marks its Escape as taken"],
  ["components/viewer/ReaderPane.tsx", /imageUrlRef\.current\(v\.path\)/, "a fresh imageUrl closure per parent render must not re-render the whole document"],
  ["components/viewer/ReaderPane.tsx", /\}, \[shown, path, titles\]\);/, "the document renders again only for text, path or language"],
  ["components/viewer/ReaderPane.tsx", /useDeferredValue\(text\)/, "typing draws the deferred text"],
  ["components/viewer/ReaderPane.tsx", /h\.id = outline\[i\]\.id/, "heading ids the sanitizer drops (title, images, links) come back from the outline"],
  ["components/viewer/enhance.ts", /const known = diagramCache\.get\(/, "a redraw shows known diagrams at once (no jump while typing)"],
  ["components/viewer/enhance.ts", /const known = codeCache\.get\(key\)/, "a redraw takes known code colours"],
  ["components/viewer/enhance.ts", /getElementById\(`d\$\{id\}`\)/, "Mermaid's error drawing is removed by its own id, not a shared counter"],
  ["components/viewer/FindBar.tsx", /reg\.get\(ALL\) === all/, "a viewer removes only its own find highlight"],
  ["components/viewer/output.ts", /removeAttribute\("loading"\)/, "the printed copy loads its lower images"],
  ["components/viewer/viewer.css", /\.md-doc \{[^}]*contain: paint/, "the document is a containing block for anything fixed"],
  ["components/ArtifactBrowser.tsx", /leaveRef\.current = go; setCloseQuestions\(true\); return; \}\n    go\(\);\n  \}, \[viewer/, "a link or Back with unsaved text asks, and the answer follows"],
  ["components/code/MarkdownPreview.tsx", /settle\.current = apply;/, "the preview positions again after the post pass changed block heights"],
  ["components/viewer/enhance.ts", /lines\[lines\.length - 1\] === ""\) lines\.pop\(\);/, "Shiki's extra line after a final newline would make every source file stay uncoloured"],
  ["components/viewer/CodeView.tsx", /minWidth: `calc\(\$\{gutter\} \+ \$\{longest\}ch/, "the code's scroll width from the longest line (no sideways jump while scrolling)"],
  ["components/viewer/TreeView.tsx", /y\.parseAllDocuments\(s\)/, "YAML with several documents (---) is a tree, not an error"],
  ["components/viewer/TableView.tsx", /useDeferredValue\(query\)/, "the table filter types on the deferred query"],
];
test("the drawing side keeps the review's fixes", () => {
  const missing = CONTRACTS.filter(([rel, re]) => !re.test(read("src", ...rel.split("/")))).map(([rel, , why]) => `${rel}: ${why}`);
  assert.deepEqual(missing, []);
  // Counter-test: each anchor stands in ONE place — with it removed (the sabotage) the check is red.
  const twice = CONTRACTS.filter(([rel, re]) => re.test(read("src", ...rel.split("/")).replace(re, ""))).map(([rel, re]) => `${rel}: ${re}`);
  assert.deepEqual(twice, [], "an anchor that still matches after its removal proves nothing");
});

// The gateway serves public links (server/gateway/public-links.js) and checks the shared source itself — with the viewer's rules.
test("the gateway's public links check a source as the viewer does", async () => {
  const gw = await import(pathToFileURL(path.join(here, "..", "..", "server", "gateway", "public-links.js")).href);
  const samples = [
    { type: "artifact", chatId: "c1", path: "docs/a.md" }, { type: "artifact", chatId: "c1", path: "docs/a.md", from: "c2" },
    { type: "artifact", chatId: "c1", path: "a.md", from: "bad id" }, { type: "output", chatId: "c1", path: "out.csv" },
    { type: "context", folderId: "f_1", path: "x/y.json" }, { type: "context", folderId: "f_1", path: "../etc/passwd" },
    { type: "artifact", chatId: "c1", path: "/abs.md" }, { type: "artifact", chatId: "c/1", path: "a.md" },
    { type: "artifact", chatId: "c1", path: "a\u0001.md" }, { type: "secret", chatId: "c1", path: "a.md" },
    { type: "output", chatId: "c1", path: "a/./b.md" }, { type: "artifact", chatId: "c1", path: "" }, null, 3,
  ];
  for (const x of samples) assert.deepEqual(gw.checkSource(x), real.source.checkSource(x), JSON.stringify(x));
});

// The reader is bundled into the iOS viewer and the public share page (web/tools/viewer-app.mjs): it must not pull the app's sign-in or
// API code (process.env, the gateway context) — the share button comes from outside (`share` prop). And the share page asks the
// gateway at exactly the addresses server/gateway/public-links.js answers.
export function checkShareSeams({ reader, page, gateway }) {
  const bad = [...reader.matchAll(/^import[^;]*from "([^"]+)";/gm)].map((m) => m[1]).filter((m) => /^@\/lib\/(api|gateway)|SharePanel/.test(m));
  assert.deepEqual(bad, [], "the reader imports app code");
  assert.match(page, /const base = `\/gw\/public\/\$\{token\}`;/, "the page's data address");
  assert.match(page, /`\$\{base\}\/file\?path=\$\{encodeURIComponent\(path\)\}\$\{key\}&v=\$\{version\}`/, "the page's file address, with the key of a protected link");
  assert.match(page, /fetch\(`\$\{base\}\?have=\$\{encodeURIComponent\(version\)\}\$\{key\}`/, "the page's question for news");
  assert.match(gateway, /url\.searchParams\.get\("have"\)/, "the gateway reads the question");
  assert.match(page, /const key = embedded\.key \? `&k=/, "the page's key");
  assert.match(gateway, /url\.searchParams\.get\("k"\)/, "the gateway reads the key");
  assert.match(page, /fetch\(`\$\{base\}\/unlock`, \{ method: "POST"/, "the page's unlock address");
  assert.match(gateway, /\/\^\\\/gw\\\/public\\\/\(\[A-Za-z0-9_-\]\+\)\\\/unlock\$\//, "the gateway answers it");
  assert.match(page, /\/\^\\\/s\\\/\(\[A-Za-z0-9_-\]\+\)\\\/\?\$\//, "the page reads its token from /s/<token>");
  assert.match(gateway, /\/\^\\\/gw\\\/public\\\/\(\[A-Za-z0-9_-\]\+\)\(\\\/file\)\?\$\//, "the gateway answers /gw/public/<token>[/file]");
  assert.match(gateway, /\/\^\\\/s\\\/\(\[A-Za-z0-9_-\]\+\)\\\/\?\$\//, "the gateway serves the page at /s/<token>");
}
test("the share page and the reader: no app code in the bundles, the gateway's addresses", () => {
  const files = {
    reader: read("src", "components", "viewer", "ReaderPane.tsx"),
    page: read("src", "share-app", "main.tsx"),
    gateway: fs.readFileSync(path.join(here, "..", "..", "server", "gateway", "public-links.js"), "utf8"),
  };
  checkShareSeams(files);
  const caught = (f) => { try { checkShareSeams(f); return false; } catch { return true; } };
  assert.ok(caught({ ...files, reader: files.reader.replace('import { useT } from "@/lib/i18n";', 'import { useT } from "@/lib/i18n";\nimport { SharePanel } from "@/components/viewer/SharePanel";') }), "sabotage: the reader imports the share panel");
  assert.ok(caught({ ...files, page: files.page.replace("const base = `/gw/public/${token}`;", "const base = `/gw/share/${token}`;") }), "sabotage: another data address");
  assert.ok(caught({ ...files, page: files.page.replace("${key}&v=", "&v=") }), "sabotage: pictures of a protected link without its key");
  assert.ok(caught({ ...files, gateway: files.gateway.replace("(\\/file)?$/", "(\\/files)?$/") }), "sabotage: the gateway's file route moves");
});
