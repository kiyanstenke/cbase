// Questions about the code map (spec "Fragen zur Codekarte", FK1–FK16), web side. Three parts:
//
// (1) The pure modules, compiled here with tsc and EXECUTED:
//     - lib/api/questions.ts: the contract's paths and bodies (list with `archived=0|1`, `q`, `fn`; marks; a new thread carries its
//       instance and context, provider/model/effort only when chosen; ask, patch, delete, stop, prefs, warm); the normalisers (a thread
//       without an id drops, an unknown turn status is "failed" so polling ends, a chip without its identity drops, marks only
//       positive counts, prefs fall back to the default, `warmed` only when the server says true).
//     - lib/codemap-questions.ts: chips from the graph (FK7: a function with its 1-based line, signature, callers and callees over
//       calls AND bridges; a file or folder with its functions, never the whole project at the root; an entry point as its chain;
//       the open flow as one chip), the automatic chip, no duplicate chip, a dismissed automatic chip stays out; references (FK12:
//       `path:LINE` → the innermost function, else the file, a path suffix, `Class.method` and a bare name, nothing for an unknown
//       name; free text links only its places, a single inline token as a whole); suggestions (FK5: words of the question, the
//       chips' functions rank, never archived, nothing without a word); the hand-over draft (FK2: question, key statement without
//       code blocks, context); the warm-up gate (FK14).
// (2) The wiring, read BY PATH with anchors that throw: the field at the bottom centre only while no sheet stands on the right, ONE
//     sheet with the tabs Code | Chat (FK6), the chat over the field, ⌘L; ⌥-click and the context menu hand a box or row in (FK7); the grey count mark on
//     rows and function blocks, no accent (FK13); references hover-light, click-focus, ⌘-click open (FK12, Markdown hands the event
//     in); the hand-over goes into the composer as a draft and brings the chat to the front (FK2); the model and effort pickers are
//     the shared ones (FK8); the instance in the head (FK9); warm on focus (FK14); polling while running; delete only from the archive.
// (3) German pairs for the new strings are checked by web/test/codemap.test.mjs (it reads every file of components/codemap/).
//
// COUNTER-TESTS BUILT IN (each a copy with ONE changed spot; the named check must turn red, a stale spot is red too).
//
// Run:  node --test web/test/codemap-questions.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (...p) => fs.readFileSync(path.join(webDir, "src", ...p), "utf8");
const SRC = { core: read("lib", "api", "core.ts"), cm: read("lib", "api", "codemap.ts"), qapi: read("lib", "api", "questions.ts"), q: read("lib", "codemap-questions.ts") };

// ── (1) Sabotages ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "api: list without archived": { mod: "qapi", old: "new URLSearchParams({ archived: query.archived ? \"1\" : \"0\" })", fresh: "new URLSearchParams()", catches: "api" },
  "api: function filter dropped": { mod: "qapi", old: "  if (query.fn) p.set(\"fn\", query.fn);\n", fresh: "", catches: "api" },
  "api: a new thread without its instance": { mod: "qapi", old: "context: body.context, instance: body.instance, ...(body.provider", fresh: "context: body.context, ...(body.provider", catches: "api" },
  "api: empty provider sent": { mod: "qapi", old: "...(body.provider ? { provider: body.provider } : {})", fresh: "provider: body.provider", catches: "api" },
  "api: an unknown status keeps polling": { mod: "qapi", old: "(x.status as QuestionTurnState) : \"failed\",", fresh: "(x.status as QuestionTurnState) : \"running\",", catches: "api" },
  "api: a chip without its id kept": { mod: "qapi", old: "    if (!id || !file) return null;\n", fresh: "    if (!file) return null;\n", catches: "api" },
  "api: a thread without an id kept": { mod: "qapi", old: "  const id = str(raw.id);\n  if (!id) return null;\n  return {\n    id, title", fresh: "  const id = str(raw.id);\n  return {\n    id, title", catches: "api" },
  "api: warm says warmed always": { mod: "qapi", old: "return isObj(r) && r.warmed === true;", fresh: "return true;", catches: "api" },
  "api: zero marks kept": { mod: "qapi", old: "Number.isFinite(v) && v > 0) out.set", fresh: "Number.isFinite(v)) out.set", catches: "api" },
  "chips: callers miss bridges": { mod: "q", old: "    if (b.to === id) callers.add(b.from);\n", fresh: "", catches: "chips" },
  "chips: the line stays 0-based": { mod: "q", old: "line: f.start.line + 1,", fresh: "line: f.start.line,", catches: "chips" },
  "chips: the whole project at the root": { mod: "q", old: "if (!files.length || path === \"\") return null;", fresh: "if (!files.length) return null;", catches: "chips" },
  "chips: a duplicate chip": { mod: "q", old: "  if (list.some((x) => chipKey(x) === k)) return [...list];\n", fresh: "", catches: "chips" },
  "chips: a dismissed chip comes back": { mod: "q", old: "if (auto && chipKey(auto) !== dismissed) out = [auto];", fresh: "if (auto) out = [auto];", catches: "chips" },
  "chips: an entry without its chain": { mod: "q", old: "entry: e.key, ids: chainFrom(g, e.targets) };", fresh: "entry: e.key, ids: [...e.targets] };", catches: "chips" },
  "refs: the outer function": { mod: "q", old: "if (!best || f.end.line - f.start.line < best.end.line - best.start.line) best = f;", fresh: "if (!best) best = f;", catches: "refs" },
  "refs: no file fallback": { mod: "q", old: "return f ? { kind: \"function\", id: f.id, file, line } : { kind: \"file\", file, line };", fresh: "return f ? { kind: \"function\", id: f.id, file, line } : null;", catches: "refs" },
  "refs: no path suffix": { mod: "q", old: "return tail.length === 1 ? tail[0].path : null;", fresh: "return null;", catches: "refs" },
  "refs: the link swallows the space before": { mod: "q", old: "const start = (m.index ?? 0) + m[1].length;", fresh: "const start = m.index ?? 0;", catches: "refs" },
  "refs: an inline name stays text": { mod: "q", old: "    if (ref) return [{ text, ref }];\n", fresh: "", catches: "refs" },
  "suggest: archived threads": { mod: "q", old: "    if (t.archived) continue;\n", fresh: "", catches: "suggest" },
  "suggest: no word in common": { mod: "q", old: "if (!hits || hits / ws.length < 0.5) continue;", fresh: "if (false) continue;", catches: "suggest" },
  "recent: archived threads": { mod: "q", old: "return threads.filter((x) => !x.archived).slice(0, limit);", fresh: "return threads.slice(0, limit);", catches: "suggest" },
  "recent: no cap": { mod: "q", old: "return threads.filter((x) => !x.archived).slice(0, limit);", fresh: "return threads.filter((x) => !x.archived);", catches: "suggest" },
  "suggest: chips do not rank": { mod: "q", old: "scored.push({ t, s: hits / ws.length + shared });", fresh: "scored.push({ t, s: hits / ws.length });", catches: "suggest" },
  "handover: the answer dropped": { mod: "q", old: "  if (key) parts.push(", fresh: "  if (false) parts.push(", catches: "handover" },
  "handover: code blocks kept": { mod: "q", old: "answer.replace(/```[\\s\\S]*?```/g, \"\")", fresh: "answer", catches: "handover" },
  "warm: always due": { mod: "q", old: "return !last || last.key !== key || now - last.at >= gap;", fresh: "return true;", catches: "warm" },
};

// Compile in ONE tsc run: api/ (core, codemap, questions), the module beside it, one copy per sabotage.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-questions-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILE = { core: "api/core.ts", cm: "api/codemap.ts", qapi: "api/questions.ts", q: "codemap-questions.ts" };
for (const [k, f] of Object.entries(FILE)) fs.writeFileSync(path.join(src, f), SRC[k]);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = s.mod === "qapi" ? `api/sabotage-${i}.ts` : `sabotage-${i}.ts`;
  fs.writeFileSync(path.join(src, file), SRC[s.mod].replace(s.old, s.fresh));
  return { name, ...s, file, places: SRC[s.mod].split(s.old).length - 1 };
});
try {
  execFileSync(process.execPath, [tsc, ...Object.values(FILE).map((f) => path.join(src, f)), ...copies.map((c) => path.join(src, c.file)), "--outDir", out, "--rootDir", src,
    "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+\.ts\(/.test(z));
  if (realError.length || !fs.existsSync(path.join(out, "codemap-questions.js"))) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file) => import(pathToFileURL(path.join(out, file.replace(/\.ts$/, ".js"))).href);
const REAL = { qapi: await load(FILE.qapi), q: await load(FILE.q) };
const sabotaged = await Promise.all(copies.map(async (c) => ({ ...c, module: await load(c.file) })));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── Fixture ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const F = (file, name, line, len, o = {}) => ({
  id: `${file}#${o.container ? `${o.container}.` : ""}${name}`, file, name, container: o.container ?? null, kind: o.kind ?? "function", exported: !!o.exported,
  start: { line, character: 0 }, end: { line: line + len, character: 1 }, selection: { line, character: 4 }, lines: len + 1, detail: o.detail ?? null, change: null,
});
const FN = {
  outer: F("src/a.ts", "outer", 0, 30, { exported: true, detail: "(x: number): void" }),
  inner: F("src/a.ts", "inner", 10, 5),
  load: F("src/store.ts", "load", 2, 8, { container: "Store", exported: true }),
  loadFree: F("src/util.ts", "load", 0, 3),
  handler: F("api/routes.py", "handler", 4, 6),
  mod: F("src/a.ts", "<module>", 0, 40, { kind: "module" }),
};
const id = (k) => FN[k].id;
const G = {
  version: 1, root: "/w/p",
  files: [
    { path: "src/a.ts", language: "typescript", test: false, functions: [id("outer"), id("inner"), id("mod")] },
    { path: "src/store.ts", language: "typescript", test: false, functions: [id("load")] },
    { path: "src/util.ts", language: "typescript", test: false, functions: [id("loadFree")] },
    { path: "api/routes.py", language: "python", test: false, functions: [id("handler")] },
    { path: "README.md", language: null, test: false, functions: [] },
  ],
  functions: Object.values(FN),
  edges: [
    { from: id("outer"), to: id("inner"), kind: "call", sites: [] },
    { from: id("inner"), to: id("load"), kind: "call", sites: [] },
    { from: id("load"), to: id("loadFree"), kind: "call", sites: [] },
  ],
  external: [],
  bridges: [{ from: id("handler"), to: id("outer"), method: "GET", path: "/items" }],
  entries: [{ key: "GET /items", kind: "http", label: "GET /items", file: "api/routes.py", line: 4, method: "GET", path: "/items", targets: [id("handler")] }],
  classes: [], constructs: [],
  changed: { base: null, ok: false, branches: {}, spec: { kind: "auto" } },
  clipped: false,
};
const T = (o) => ({ id: o.id, title: o.title ?? "", pinned: false, archived: !!o.archived, updatedAt: o.at ?? "2026-12-01T00:00:00Z", createdAt: "", provider: "claude", model: "", effort: "low", instance: null, fns: o.fns ?? [], stale: false, running: false, preview: o.preview ?? "" });

// ── Checks ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHECKS = {
  async api({ qapi }) {
    const calls = [];
    const answers = [];
    qapi.setQuestionsTransport(async (url, opts) => { calls.push({ url, method: opts?.method ?? "GET", body: opts?.body ? JSON.parse(opts.body) : undefined }); return answers.shift(); });
    try {
      answers.push({ threads: [{ id: "t1", title: "x", fns: ["a", 3], running: true }, { title: "no id" }] });
      const list = await qapi.questionsList("p 1", { archived: false, q: " auth ", fn: "src/a.ts#outer" });
      assert.equal(calls[0].url, "/api/projects/p%201/questions?archived=0&q=auth&fn=src%2Fa.ts%23outer", "the list path");
      assert.deepEqual(list.map((x) => [x.id, x.fns, x.running, x.instance]), [["t1", ["a"], true, null]], "a thread without an id drops");
      answers.push({ threads: [] });
      await qapi.questionsList("p", { archived: true });
      assert.equal(calls[1].url, "/api/projects/p/questions?archived=1", "the archive");
      answers.push({ counts: { "src/a.ts#outer": 2, zero: 0, bad: "x" } });
      const marks = await qapi.questionsMarks("p");
      assert.equal(calls[2].url, "/api/projects/p/questions/marks");
      assert.deepEqual([...marks], [["src/a.ts#outer", 2]], "only positive counts");
      answers.push({ thread: { id: "t2" } });
      const chip = { kind: "function", id: "src/a.ts#outer", label: "outer", file: "src/a.ts", line: 1, callers: [], callees: [] };
      const th = await qapi.questionsCreate("p", { text: "why?", context: [chip], instance: "p/copy-k1", provider: "", model: "", effort: "" });
      assert.deepEqual(calls[3], { url: "/api/projects/p/questions", method: "POST", body: { text: "why?", context: [chip], instance: "p/copy-k1" } }, "the instance and context go out, an empty choice does not");
      assert.equal(th.id, "t2");
      answers.push({ thread: { id: "t3" } });
      await qapi.questionsCreate("p", { text: "q", context: [], instance: null, provider: "claude", model: "m", effort: "low" });
      assert.deepEqual(calls[4].body, { text: "q", context: [], instance: null, provider: "claude", model: "m", effort: "low" }, "a chosen model goes out");
      answers.push({ ok: true });
      await qapi.questionsAsk("t 2", { text: "and?", context: [] });
      assert.deepEqual([calls[5].url, calls[5].method, calls[5].body], ["/api/questions/t%202/ask", "POST", { text: "and?", context: [] }]);
      answers.push({ thread: { id: "t2", pinned: true } });
      assert.equal((await qapi.questionsPatch("t2", { pinned: true })).pinned, true);
      assert.deepEqual([calls[6].url, calls[6].method, calls[6].body], ["/api/questions/t2", "PATCH", { pinned: true }]);
      answers.push(undefined);
      await qapi.questionsDelete("t2");
      assert.deepEqual([calls[7].url, calls[7].method], ["/api/questions/t2", "DELETE"]);
      answers.push({ turns: [{ question: "a", answer: "b", status: "done", context: [{ kind: "function", file: "x" }, { kind: "flow", label: "f", ids: ["i"] }] }, { question: "c", status: "weird", note: "why" }] });
      const turns = await qapi.questionsTurns("t2");
      assert.equal(calls[8].url, "/api/questions/t2/turns");
      assert.deepEqual(turns.map((x) => [x.status, x.context.length, x.note]), [["done", 1, ""], ["failed", 0, "why"]], "an unknown status ends the polling; a chip without its id drops; the server's note arrives");
      answers.push({});
      assert.deepEqual(await qapi.questionsPrefsGet(), { provider: "claude", model: "", effort: "low" }, "the default when nothing is stored");
      answers.push({ provider: "codex", model: "m", effort: "medium" });
      await qapi.questionsPrefsPut({ provider: "codex", model: "m", effort: "medium" });
      assert.deepEqual([calls[10].url, calls[10].method, calls[10].body], ["/api/questions/prefs", "PUT", { provider: "codex", model: "m", effort: "medium" }]);
      answers.push({ ok: true, warmed: false });
      assert.equal(await qapi.questionsWarm("p", { instance: null, provider: "codex", model: "m", effort: "low" }), false, "warmed only when the server says so");
      assert.deepEqual([calls[11].url, calls[11].body], ["/api/projects/p/questions/warm", { instance: null, provider: "codex", model: "m", effort: "low" }]);
      answers.push({ ok: true, warmed: true });
      assert.equal(await qapi.questionsWarm("p", { instance: null, provider: "claude", model: "", effort: "low" }), true);
      answers.push({ ok: true });
      await qapi.questionsStop("t2");
      assert.deepEqual([calls[13].url, calls[13].method], ["/api/questions/t2/stop", "POST"]);
    } finally { qapi.setQuestionsTransport(null); }
  },
  chips({ q }) {
    const fc = q.functionChip(G, id("outer"));
    assert.deepEqual(fc, { kind: "function", id: id("outer"), label: "outer", file: "src/a.ts", line: 1, detail: "(x: number): void", callers: [id("handler")], callees: [id("inner")] }, "a function: 1-based line, signature, callers over bridges too");
    assert.deepEqual(q.functionChip(G, id("load")).label, "Store.load", "a method by its container");
    assert.deepEqual(q.fileChip(G, "src"), { kind: "file", file: "src", label: "src", functions: [id("outer"), id("inner"), id("mod"), id("load"), id("loadFree")] }, "a folder with its functions");
    assert.equal(q.autoChip(G, null, ""), null, "the root is no chip");
    assert.equal(q.chipOf(G, ""), null, "not even asked by key");
    assert.equal(q.autoChip(G, null, "src/store.ts").file, "src/store.ts", "the open level comes by itself");
    assert.equal(q.autoChip(G, id("inner"), "src/a.ts").id, id("inner"), "the selection wins");
    const entry = q.chipOf(G, "entry:GET /items");
    assert.deepEqual([entry.kind, entry.entry, entry.ids], ["flow", "GET /items", [id("handler"), id("outer"), id("inner"), id("load"), id("loadFree")]], "an entry point as its chain");
    const flow = q.flowChip(G, [id("outer"), id("inner")]);
    assert.deepEqual([flow.label, flow.ids], ["outer › inner", [id("outer"), id("inner"), id("load"), id("loadFree")]], "the open flow as one chip");
    const a = q.functionChip(G, id("inner")), b = q.fileChip(G, "src/util.ts");
    assert.equal(q.addChip(q.addChip([], a), a).length, 1, "no duplicate");
    let many = [];
    for (const f of G.functions) many = q.addChip(many, q.functionChip(G, f.id));
    for (const p of ["src", "api", "src/a.ts", "src/util.ts"]) many = q.addChip(many, q.fileChip(G, p));
    assert.equal(many.length, q.CHIPS_CAP, "capped");
    assert.deepEqual(q.questionContext(a, q.chipKey(a), [b]).map(q.chipKey), [q.chipKey(b)], "a dismissed automatic chip stays out");
    assert.deepEqual(q.questionContext(a, null, [b, a]).map(q.chipKey), [q.chipKey(a), q.chipKey(b)], "the automatic chip first, once");
  },
  refs({ q }) {
    assert.deepEqual(q.resolveRef(G, "src/a.ts:12"), { kind: "function", id: id("inner"), file: "src/a.ts", line: 11 }, "the innermost function");
    assert.deepEqual(q.resolveRef(G, "src/a.ts:25"), { kind: "function", id: id("outer"), file: "src/a.ts", line: 24 }, "else the outer one");
    assert.deepEqual(q.resolveRef(G, "README.md:3"), { kind: "file", file: "README.md", line: 2 }, "no function: the file");
    assert.deepEqual(q.resolveRef(G, "routes.py:5"), { kind: "function", id: id("handler"), file: "api/routes.py", line: 4 }, "a path suffix");
    assert.equal(q.resolveRef(G, "nope.ts:1"), null);
    assert.equal(q.resolveRef(G, "Store.load").id, id("load"), "Class.method");
    assert.equal(q.resolveRef(G, "load()").id, id("loadFree"), "a bare name: the function of exactly that name first");
    assert.equal(q.resolveRef(G, "handler").id, id("handler"));
    assert.equal(q.resolveRef(G, "inner").id, id("inner"));
    assert.equal(q.resolveRef(G, "missing"), null, "an unknown name is no link");
    const parts = q.splitRefs(G, "see src/a.ts:12 and (README.md:1), not x.ts:3");
    assert.deepEqual(parts.map((p) => [p.text, p.ref?.kind ?? null]), [["see ", null], ["src/a.ts:12", "function"], [" and (", null], ["README.md:1", "file"], ["), not x.ts:3", null]], "only the places link");
    assert.deepEqual(q.refParts(G, "inner").map((p) => p.ref?.id), [id("inner")], "a single inline token links as a whole");
    assert.deepEqual(q.refParts(G, "call inner first").map((p) => p.ref), [null], "free text links no bare name");
  },
  suggest({ q }) {
    const threads = [
      T({ id: "a", title: "How does auth work", preview: "how does auth work in the store", at: "2026-12-02T00:00:00Z" }),
      T({ id: "b", title: "Store loading", preview: "why does the store load twice", fns: [id("load")], at: "2026-12-01T00:00:00Z" }),
      T({ id: "c", title: "store auth archived", archived: true }),
      T({ id: "d", title: "Python routes", preview: "routes" }),
    ];
    const ctx = [q.functionChip(G, id("load"))];
    assert.deepEqual(q.suggestThreads(threads, "store", ctx).map((x) => x.id), ["b", "a"], "a word in common; the chips' functions rank first; never archived");
    assert.deepEqual(q.suggestThreads(threads, "store", []).map((x) => x.id), ["a", "b"], "without chips by recency");
    assert.deepEqual(q.suggestThreads(threads, "", ctx), [], "nothing without a word");
    assert.deepEqual(q.suggestThreads(threads, "kubernetes deploy", ctx), [], "no word in common, no suggestion");
    assert.deepEqual(q.recentThreads(threads).map((x) => x.id), ["a", "b", "d"], "the recent list: the list's order, never archived");
    assert.deepEqual(q.recentThreads(threads, 2).map((x) => x.id), ["a", "b"], "and capped");
  },
  handover({ q }) {
    const chip = q.functionChip(G, id("inner"));
    const d = q.handoverDraft("Why twice?", "```ts\nload()\n```\n\nIt loads in `inner` and again in `Store.load`.\n\nMore detail.", [chip], { answer: "From the code map:", context: "Context:" });
    assert.equal(d, "Why twice?\n\nFrom the code map:\n> It loads in `inner` and again in `Store.load`.\n\nContext: `inner` (src/a.ts:11)", "question, key statement as a quote, context");
  },
  warm({ q }) {
    assert.equal(q.warmDue(null, "k", 0, 60000), true);
    assert.equal(q.warmDue({ key: "k", at: 0 }, "k", 59999, 60000), false, "not twice a minute");
    assert.equal(q.warmDue({ key: "k", at: 0 }, "other", 10, 60000), true, "another model warms");
    assert.equal(q.warmDue({ key: "k", at: 0 }, "k", 60000, 60000), true);
  },
};
const WHICH = { api: "qapi", chips: "q", refs: "q", suggest: "q", handover: "q", warm: "q" };

test("(1) questions: the API seam, chips, references, suggestions, hand-over, warm-up", async () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    try { await check(REAL); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(1) counter-tests: every sabotage hits exactly one spot and its check turns red", async (t) => {
  const missed = [];
  for (const s of sabotaged) {
    assert.equal(s.places, 1, `sabotage "${s.name}" is stale: its spot appears ${s.places} times`);
    assert.equal(WHICH[s.catches], s.mod, `sabotage "${s.name}" names a check of another module`);
    let red = false;
    try { await CHECKS[s.catches]({ ...REAL, [s.mod]: s.module }); } catch { red = true; }
    if (!red) missed.push(s.name);
  }
  t.diagnostic(`sabotages: ${sabotaged.length}`);
  assert.deepEqual(missed, [], "every sabotage is caught");
});

// ── (2) Wiring, by path ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", Q = "components/codemap/CodemapQuestions.tsx", D = "components/codemap/questionsData.ts";
const M = "components/Markdown.tsx", S = "components/chat/ChatStage.tsx", P = "components/chat/ChatPane.tsx";
const WIRES = Object.fromEntries([V, C, Q, D, M, S, P].map((f) => [f, read(...f.split("/"))]));
const has = (w, file, needle, what) => { if (!w[file].includes(needle)) throw new Error(`${file}: ${what} (anchor ${JSON.stringify(needle)} missing)`); };
const count = (w, file, needle) => w[file].split(needle).length - 1;
const SOURCE_CHECKS = {
  place(w) {
    has(w, V, "const fieldShown = !askTab && !(sideOpen && flowWide) && !!graph;", "the field stays beside the flow (a click on a function opens it); only the chat tab and the wide flow take its place");
    has(w, V, "right: askTab ? `${(askW ?? ASK_DEFAULT) + 24}px` : sideOpen ? (sheetW !== null ? `${sheetW + 24}px` : `calc(min(${SHEET_DEFAULT}px, 66%) + 24px)`) : \"200px\",", "beside the chat or the flow sheet it keeps to the free strip");
        has(w, C, "style={{ left: barArea?.left ?? \"12px\", right: barArea?.right ?? \"12px\" }} data-codemap-bar-strip>", "the map's own bar stands in that strip");
    has(w, Q, "style={{ left: area.left, right: area.right }} data-codemap-ask-strip>", "the field stands in that strip");
    has(w, V, "{fieldShown && (\n          <QuestionField", "the field over the map");
    has(w, Q, "\"pointer-events-none absolute bottom-3 z-20 flex justify-center\"", "at the bottom, centred in its strip");
    has(w, Q, "<div className=\"mb-2 flex justify-end\">\n            <div className=\"cb-bubble min-w-0 max-w-[85%]", "a question stands as the chat's bubble on the right");
    // The chat over the bottom field: the first question starts a thread there, the next follow up in it; it grows to a cap and
    // follows the stream; ⌘L or its button move it to the side; Escape puts it away.
    has(w, V, "const followUp = docked && Boolean(q.openId);\n    if (!followUp) q.open(null);\n    setDocked(true);\n    if (await q.ask(text, askChips, !followUp)) setAskDraft(\"\");", "a question from the field answers over it, follow-ups stay in that thread");
    has(w, V, "if (docked) expandDock();\n      else openAsk(null);", "⌘L moves the chat over the field into the side column");
    has(w, V, "dock={q.openId ? { q, refs, onHandover: onDraft ?? null, onClose: () => setDocked(false), onExpand: expandDock, open: docked } : null}", "the field carries the chat, mounted while a thread is open so it can slide out");
    has(w, V, "onPickRecent={(id) => { q.open(id); setDocked(true); }}", "a recent thread opens in the chat over the field");
    has(w, Q, "{dock && <Slide open={docked} data=\"dock\"><DockedChat t={t} {...dock} /></Slide>}", "the chat sits in the field's card and slides");
    has(w, Q, "<Slide open={showRecent} data=\"recent\">", "the recent list slides in the same card");
    has(w, Q, "onMouseEnter={() => setRecentOpen(true)}", "hovering the bubble opens the recent list");
    has(w, Q, "onMouseLeave={() => setRecentOpen(false)}", "leaving the field closes it");
    has(w, Q, "${open ? \"grid-rows-[1fr] opacity-100\" : \"grid-rows-[0fr] opacity-0\"}`} inert={!open}", "a part slides by its row height and is inert while shut");
    has(w, Q, "style={{ maxHeight: DOCK_MAX }}", "it grows only up to its cap");
    has(w, Q, "useEffect(() => { const el = body.current; if (el) el.scrollTop = el.scrollHeight; }, [q.turns.length, lastAnswer.length]);", "and follows the streaming answer");
    has(w, Q, "if (e.key === \"Escape\" && (docked || showRecent)) { e.preventDefault(); e.stopPropagation(); if (showRecent) setRecentOpen(false); else dock?.onClose(); }", "Escape puts the list or the chat away");
    has(w, V, "const askTab = asking && (sideTab === \"questions\" || !flow);", "the questions in front when asked for, or alone");
    has(w, V, "{(flow || asking) && (", "ONE sheet for flow and questions");
    has(w, V, "{askTab\n              ? <QuestionsColumn", "the column inside that sheet");
    has(w, V, "data-codemap-side-tab=\"flow\"", "the tab Flow");
    has(w, V, "data-codemap-side-tab=\"questions\"", "the tab Questions");
    if (count(w, V, "<QuestionsColumn") !== 1) throw new Error(`${V}: one column`);
    has(w, V, "e.key.toLowerCase() === \"l\"", "⌘L");
    has(w, V, "      else openAsk(null);\n    }\n  };", "⌘L opens the column");
    has(w, V, "data-codemap-side-tab=\"flow\">{t(\"Code\")}</button>", "the side tabs read Code");
    has(w, V, "data-codemap-side-tab=\"questions\">{t(\"Chat\")}</button>", "and Chat");
    has(w, C, "{bar && !barInField && (", "the canvas draws no bar of its own while the question field stands at the bottom");
    has(w, C, "useEffect(() => { onBar?.(bar); }, [bar, onBar]);", "it hands its selection to the view");
    if (count(w, V, "barInField={fieldShown}\n              cornerHidden={sideOpen}\n              barArea={fieldArea}\n              onBar={setBar}") !== 2) throw new Error(`${V}: both maps hand their selection to the field`);
    has(w, V, "selection={bar && { place: bar.place, actions: <SelectionActions t={t} bar={bar} onOpenInCode={onOpenInCode} onImpact={openImpact} compact onNotes={notesFromBar} notes={bar.fn ? nt.counts.get(bar.fn) ?? 0 : 0} /> }} />", "the field carries the selection's place and actions");
    has(w, Q, "<div className=\"flex shrink-0 items-center gap-0.5\">{selection.actions}</div>", "and shows them in its head");
    has(w, Q, "<div className=\"cb-pop overflow-hidden rounded-[20px]\" data-codemap-ask-card>", "list, chat, head and field are one card, with one radius (no jump at the end of a slide)");
  },
  context(w) {
    has(w, C, "const ask = e.altKey && n && !opts?.click && latest.current.onAsk ? () => latest.current.onAsk?.(n.key) : undefined;", "FK7: ⌥-click on a box");
    has(w, C, "const click = e.button !== 0 ? undefined : ask ?? opts?.click", "⌥-click asks instead of selecting");
    has(w, C, "if (e.altKey && onAsk) { down(e, n, { click: () => onAsk(id) }); return; }", "⌥-click on a row hands the row in");
    has(w, C, "onClick={() => { onAsk?.(menu.ask); setMenu(null); }} data-codemap-menu-ask>", "the context menu's \"Add to question\"");
    has(w, C, "onContextMenu={(e) => { if (!onAsk && !e.ctrlKey) return; e.preventDefault(); e.stopPropagation(); if (e.ctrlKey) markBox(n.key); else openMenu(e, n.key, id, id); }}", "the menu on a row asks for the row");
    if (count(w, V, "onAsk={addAsk}") !== 2) throw new Error(`${V}: both maps hand boxes in`);
    has(w, V, "const auto = useMemo(() => (graph ? autoChip(graph, selection, mode === \"files\" ? level : null) : null)", "the selection or level comes by itself");
    has(w, V, "questionContext(auto, dismissed, extraChips)", "the chips a question goes out with");
    has(w, Q, "if (await q.ask(text, chips)) setDraft(\"\");", "the column asks with the chips");
    has(w, V, "if (await q.ask(text, askChips, !followUp)) setAskDraft(\"\");", "the field asks with the chips (anew, or on in the chat over it)");
    has(w, D, "if (openId && !fresh) {", "anew means a new thread even when one was open");
  },
  boxMark(w) {
    has(w, C, "{askedAt(f.id)}", "FK13: on a function block");
    has(w, C, "{askedAt(id)}", "on a row");
    const at = w[C].indexOf("const askedAt = ");
    const body = w[C].slice(at, w[C].indexOf("};\n", at));
    if (at < 0 || /accent|danger|warn|ok\//.test(body)) throw new Error(`${C}: the question mark is grey, no colour`);
    has(w, C, "onClick={(e) => { e.stopPropagation(); onAsked(id); }} data-codemap-asked={n}>", "a click opens the questions filtered to it");
    has(w, V, "const openAsked = useCallback((fnId: string) => { q.setListQuery({ archived: false, q: \"\", fn: fnId });", "filtered to the function");
    if (count(w, V, "asked={q.marks}") !== 2) throw new Error(`${V}: both maps show the marks`);
  },
  references(w) {
    has(w, V, "path: (text: string) => refParts(graph, text).map((p) => {", "FK12: answers link their places and names");
    has(w, V, "hover: (on: boolean) => setRefHot(on ? key : null),", "hover lights the box");
    has(w, V, "const glow = useMemo(() => (refHot ? new Set([...data.glow, refHot]) : data.glow), [data.glow, refHot]);", "through the glow the map already draws");
    if (count(w, V, "glow={glow}") !== 2) throw new Error(`${V}: both maps light it`);
    has(w, V, "if (e && (e.metaKey || e.ctrlKey)) { onOpenInCode(r.file, r.line, 0); return; }", "⌘-click opens the place in the code tab");
    has(w, V, "if (at) go(at);", "a click focuses the box");
    has(w, M, "onClick={(e) => { e.preventDefault(); part.open?.(e); }}", "Markdown hands the click's event in");
    has(w, M, "onMouseEnter={part.hover && (() => part.hover?.(true))}", "Markdown tells the hover");
    has(w, Q, "<MarkdownReferenceContext.Provider value={refs}><Markdown src={turn.answer} />", "the answer renders with the references");
  },
  handover(w) {
    has(w, Q, "onClick={() => onHandover(handoverDraft(turn.question, turn.answer, turn.context,", "FK2: question, answer and context as a draft");
    has(w, V, "onHandover={onDraft ?? null}", "the view hands it to the chat");
    has(w, S, "const draftToChat = useCallback((text: string) => { activateTab(CHAT); toComposer(text); }, [activateTab, toComposer]);", "the chat comes to the front");
    has(w, S, "onDraft={archived ? undefined : draftToChat}", "not into an archived chat");
    has(w, P, "toComposer={toComposer}", "the pane gives the composer's way");
    has(w, P, "setInput((cur) => (cur.trim() ? `${cur.trimEnd()}\\n\\n${text}` : text));", "after what is typed, never sent");
  },
  model(w) {
    has(w, Q, "effortEntries(cur.provider, cur.model, catalog, cur.effort, null, t,", "FK8: the shared effort list");
    has(w, Q, "<ModelChoice label={t(\"Model\")} value={cur.model}", "the shared model picker");
    has(w, Q, "const cur = q.opened ? { provider: q.opened.provider, model: q.opened.model, effort: q.opened.effort } : q.prefs;", "a thread keeps its model; else the user's choice");
    has(w, D, "if (openId) { await patch(openId, { provider: p.provider, model: p.model, effort: p.effort }); return; }", "a change in a thread changes that thread");
    has(w, D, "try { setPrefsRaw(await questionsPrefsPut(p)); }", "else it is kept per user");
    has(w, Q, "instanceName(q.opened ? q.opened.instance : instance)", "FK9: the instance in the head");
    has(w, D, "questionsCreate(projectId, { text, context, instance, ...prefsRead.value })", "a new thread binds to the map's instance");
  },
  life(w) {
    has(w, D, "if (last?.status === \"running\") timer = setTimeout(read, last.note ? QUESTION_LIST_POLL_MS : QUESTION_POLL_MS);", "the answer is read again while it runs, less often while it waits at a limit");
    has(w, Q, "{turn.status === \"running\" && turn.note && <div", "a turn that waits says for what and until when, instead of \"Answering…\"");
    has(w, Q, "{t(\"The answer failed.\")}{turn.note && ` ${turn.note}`}", "a failed one says why");
    has(w, D, "fail(e);\n        // One failed read (a network blip) must not leave the answer standing at \"Answering…\": try again, more slowly.\n        timer = setTimeout(read, QUESTION_POLL_MS * 4);", "a failed read is tried again");
    has(w, D, "if (!active || !threads.some((x) => x.running && x.id !== openId)) return;\n    const timer = setTimeout(refresh, QUESTION_LIST_POLL_MS);", "a thread answering in the background is read again");
    has(w, D, "}, listQuery.q ? QUESTION_SEARCH_PAUSE_MS : 0);\n    return () => { off = true; clearTimeout(timer); };", "a search waits until the typing pauses");
    has(w, D, "return () => { off = true; if (timer) clearTimeout(timer); };", "and no longer once the thread changes");
    has(w, D, "if (!warmDue(lastWarm.current, key, now, QUESTION_WARM_GAP_MS)) return;", "FK14: at most once a minute");
    has(w, Q, "onFocus={() => { setFocused(true); q.warm(); }}", "warm on focus of the column's field");
    has(w, V, "onFocus={q.warm}", "and of the collapsed field");
    has(w, Q, "{th.archived && <RowBtn label={t(\"Delete for good\")}", "FK4: delete only from the archive");
    has(w, Q, "suggestThreads(threads, draft, context)", "FK5: suggestions under the collapsed field");
    has(w, Q, "if (draft.trim()) onAsk(); else onOpen(null);", "Enter still asks anew");
    has(w, Q, "{q.opened.stale && <span", "FK3: the grey mark on a changed answer");
  },
};
const SOURCE_SABOTAGES = {
  "a click on a function hides the field": { file: V, old: "const fieldShown = !askTab && !(sideOpen && flowWide) && !!graph;", fresh: "const fieldShown = !asking && !flow && !!graph;", catches: "place" },
  "every field question is a new thread": { file: V, old: "const followUp = docked && Boolean(q.openId);", fresh: "const followUp = false;", catches: "place" },
  "⌘L ignores the chat over the field": { file: V, old: "if (docked) expandDock();\n      else openAsk(null);", fresh: "openAsk(null);", catches: "place" },
  "the chat grows without a cap": { file: Q, old: "style={{ maxHeight: DOCK_MAX }}", fresh: "style={{}}", catches: "place" },
  "the chat does not follow the stream": { file: Q, old: "if (el) el.scrollTop = el.scrollHeight;", fresh: "void el;", catches: "place" },
  "Escape keeps the chat": { file: Q, old: "if (e.key === \"Escape\" && (docked || showRecent)) {", fresh: "if (false) {", catches: "place" },
  "the chat floats apart": { file: Q, old: "{dock && <Slide open={docked} data=\"dock\"><DockedChat t={t} {...dock} /></Slide>}", fresh: "{dock?.open && <DockedChat t={t} {...dock} />}", catches: "place" },
  "no hover list": { file: Q, old: "onMouseEnter={() => setRecentOpen(true)}", fresh: "", catches: "place" },
  "a shut part stays clickable": { file: Q, old: "`} inert={!open}", fresh: "`}", catches: "place" },
  "the question as plain text": { file: Q, old: "<div className=\"cb-bubble min-w-0 max-w-[85%]", fresh: "<div className=\"min-w-0 max-w-[85%]", catches: "place" },
  "the field under the flow sheet": { file: V, old: "sideOpen ? (sheetW !== null", fresh: "false ? (sheetW !== null", catches: "place" },
  "the bar under the chat": { file: V, old: "right: askTab ? `${(askW ?? ASK_DEFAULT) + 24}px` :", fresh: "right:", catches: "place" },
  "the bar across the whole pane": { file: C, old: "style={{ left: barArea?.left ?? \"12px\", right: barArea?.right ?? \"12px\" }} data-codemap-bar-strip>", fresh: "style={{ left: \"12px\", right: \"12px\" }} data-codemap-bar-strip>", catches: "place" },
  "the questions only as a tab": { file: V, old: "const askTab = asking && (sideTab === \"questions\" || !flow);", fresh: "const askTab = asking && sideTab === \"questions\";", catches: "place" },
  "the tab still reads Questions": { file: V, old: "data-codemap-side-tab=\"questions\">{t(\"Chat\")}</button>", fresh: "data-codemap-side-tab=\"questions\">{t(\"Questions\")}</button>", catches: "place" },
  "two bars at the bottom": { file: C, old: "{bar && !barInField && (", fresh: "{bar && (", catches: "place" },
  "the field without the selection": { file: V, old: "selection={bar && { place:", fresh: "selection={null && { place:", catches: "place" },
  "the field hides the actions": { file: Q, old: "items-center gap-0.5\">{selection.actions}</div>", fresh: "items-center gap-0.5\"></div>", catches: "place" },
  "head apart from the field": { file: Q, old: "<div className=\"cb-pop overflow-hidden rounded-[20px]\"", fresh: "<div className=\"overflow-hidden rounded-[20px]\"", catches: "place" },
  "radius jumps again": { file: Q, old: "overflow-hidden rounded-[20px]\" data-codemap-ask-card>", fresh: "overflow-hidden rounded-full\" data-codemap-ask-card>", catches: "place" },
  "⌥-click selects": { file: C, old: "const click = e.button !== 0 ? undefined : ask ?? opts?.click", fresh: "const click = e.button !== 0 ? undefined : opts?.click", catches: "context" },
  "⌥-click on a row hands the box in": { file: C, old: "if (e.altKey && onAsk) { down(e, n, { click: () => onAsk(id) }); return; }", fresh: "", catches: "context" },
  "the menu adds nothing": { file: C, old: "onClick={() => { onAsk?.(menu.ask); setMenu(null); }} data-codemap-menu-ask>", fresh: "onClick={() => setMenu(null)} data-codemap-menu-ask>", catches: "context" },
  "the field follows up an old thread": { file: D, old: "if (openId && !fresh) {", fresh: "if (openId) {", catches: "context" },
  "the chips stay home": { file: Q, old: "if (await q.ask(text, chips)) setDraft(\"\");", fresh: "if (await q.ask(text, [])) setDraft(\"\");", catches: "context" },
  "the question mark in accent": { file: C, old: "rounded-full px-1 text-[10px] tabular-nums text-dim hover:bg-hover hover:text-fg\" title={t(\"{n} questions about it\"", fresh: "rounded-full px-1 text-[10px] tabular-nums text-accent hover:bg-hover hover:text-fg\" title={t(\"{n} questions about it\"", catches: "boxMark" },
  "rows without the mark": { file: C, old: "{askedAt(id)}", fresh: "", catches: "boxMark" },
  "hover lights nothing": { file: V, old: "hover: (on: boolean) => setRefHot(on ? key : null),", fresh: "", catches: "references" },
  "⌘-click focuses too": { file: V, old: "if (e && (e.metaKey || e.ctrlKey)) { onOpenInCode(r.file, r.line, 0); return; }", fresh: "", catches: "references" },
  "Markdown drops the event": { file: M, old: "onClick={(e) => { e.preventDefault(); part.open?.(e); }}", fresh: "onClick={(e) => { e.preventDefault(); part.open?.(); }}", catches: "references" },
  "the hand-over stays in the map": { file: S, old: "const draftToChat = useCallback((text: string) => { activateTab(CHAT); toComposer(text); }, [activateTab, toComposer]);", fresh: "const draftToChat = useCallback((text: string) => { toComposer(text); }, [activateTab, toComposer]);", catches: "handover" },
  "the hand-over overwrites the draft": { file: P, old: "setInput((cur) => (cur.trim() ? `${cur.trimEnd()}\\n\\n${text}` : text));", fresh: "setInput(text);", catches: "handover" },
  "a thread change becomes the default": { file: D, old: "if (openId) { await patch(openId, { provider: p.provider, model: p.model, effort: p.effort }); return; }", fresh: "", catches: "model" },
  "a new thread on main": { file: D, old: "questionsCreate(projectId, { text, context, instance, ...prefsRead.value })", fresh: "questionsCreate(projectId, { text, context, instance: null, ...prefsRead.value })", catches: "model" },
  "a failed read ends the polling": { file: D, old: "        timer = setTimeout(read, QUESTION_POLL_MS * 4);\n", fresh: "", catches: "life" },
  "background threads stand still": { file: D, old: "    const timer = setTimeout(refresh, QUESTION_LIST_POLL_MS);\n", fresh: "    const timer = setTimeout(() => {}, QUESTION_LIST_POLL_MS);\n", catches: "life" },
  "every keystroke reloads": { file: D, old: "}, listQuery.q ? QUESTION_SEARCH_PAUSE_MS : 0);", fresh: "}, 0);", catches: "life" },
  "a failed answer without its reason": { file: Q, old: "{turn.note && ` ${turn.note}`}", fresh: "", catches: "life" },
  "the answer is read once": { file: D, old: "if (last?.status === \"running\") timer = setTimeout(read, last.note ? QUESTION_LIST_POLL_MS : QUESTION_POLL_MS);", fresh: "", catches: "life" },
  "warm on every focus": { file: D, old: "if (!warmDue(lastWarm.current, key, now, QUESTION_WARM_GAP_MS)) return;", fresh: "", catches: "life" },
  "delete beside the live threads": { file: Q, old: "{th.archived && <RowBtn label={t(\"Delete for good\")}", fresh: "{<RowBtn label={t(\"Delete for good\")}", catches: "life" },
};

test("(2) wiring: place, context, box mark, references, hand-over, model, life", () => {
  for (const [name, check] of Object.entries(SOURCE_CHECKS)) {
    try { check(WIRES); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(2) counter-tests on the wiring: every sabotage is caught", () => {
  const missed = [];
  for (const [name, s] of Object.entries(SOURCE_SABOTAGES)) {
    assert.equal(WIRES[s.file].split(s.old).length - 1, 1, `sabotage "${name}" is stale`);
    let red = false;
    try { SOURCE_CHECKS[s.catches]({ ...WIRES, [s.file]: WIRES[s.file].replace(s.old, s.fresh) }); } catch { red = true; }
    if (!red) missed.push(name);
  }
  assert.deepEqual(missed, []);
});
