// The code map (spec "Codekarte", slices 2 and 4), web side. Three parts:
//
// (1) The pure modules, compiled here with tsc and EXECUTED:
//     - lib/api/codemap.ts: the paths are the spec's (`POST <apiBase>/lsp/codemap/{status,graph,layout}`, `?instance=` for a copy), the
//       bodies carry what the contract names (`{}`, `{ tests }`, `{ get: true }`, `{ set }`), the file text comes from `files/read`;
//       the normalisers: an unknown state is "unavailable" with the server's word as reason, a missing number is null (never 0), an
//       edge to an unknown function drops, a function's file is derived when `files` misses it.
//     - lib/codemap.ts: one level (folder boxes, file boxes with rows, outside boxes via the deepest common folder, function blocks in a
//       file level), fine edges per row pair with kinds (callback and bridge dashed), bundled edges per box pair with the count; filters
//       (tests, external, changed only = marked + direct neighbours, nothing without valid marks); "unused?" (not exported, not a route,
//       no caller, bridges count); search (ranking, landing level, a file without language is selected in its folder); focus at a line
//       (innermost function); "go to open file"; the glow keys of a new graph (functions, their file and folders).
//     - lib/codemap-layout.ts: callers left of callees (a cycle does not break it), columns do not overlap, nodes without edges in a grid
//       below, the barycentre sweep removes a crossing, the anchor of a row.
// (2) The wiring, read BY PATH with anchors that throw: the view in the + menu (VIEWS, icon, name), the stage draws the map and hides the
//     title row, the code area is not shown under the map, "Open in code" reaches only the CodePane of its target and opens at the
//     position, "Show on Code Map" is registered and only in a chat's code area, the data hook polls only while visible and fetches the
//     graph only on a new version.
// (3) Every t("...") key of the code map has its German pair (and the view's name is "Codekarte").
//
// COUNTER-TESTS BUILT IN (each a copy of the source with ONE changed spot; the named check must turn red, and the spot must exist
// exactly once, otherwise the sabotage itself is stale and the test red):
//   api: unknown state becomes "ready"; edges to unknown functions kept; path without `?instance=`; graph body without `tests`;
//        a missing number becomes 0.
//   map: tests not filtered; changed-only without callers; changed-only ignores `changed.ok`; "unused?" ignores exported; ignores
//        routes; ignores bridges; bundled count not summed; outside box always at the top folder; callback not dashed; arrows never at
//        rows; arrows between two outside boxes kept; search without the prefix rank; a file without language entered; focus takes the
//        outer function; glow without folders.
//   layout: back edges rank (a cycle stalls the ranking); columns overlap; loose nodes unplaced; no barycentre sort.
//   wiring: VIEWS without CODEMAP; no icon; no German-named view; code area under the map; stage without the map; title row over the map;
//        jump to every target; CodePane ignores the jump; command also outside the chat; command not registered; polling while hidden;
//        graph on every poll.
//
// Run:  node --test web/test/codemap.test.mjs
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
const SRC = { api: read("lib", "api", "codemap.ts"), core: read("lib", "api", "core.ts"), map: read("lib", "codemap.ts"), lay: read("lib", "codemap-layout.ts") };

// ── (1) Sabotages: name -> { mod, old, fresh, catches } ──────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "api: unknown state becomes ready": { mod: "api", old: "state: state ?? \"unavailable\",", fresh: "state: state ?? \"ready\",", catches: "api" },
  "api: edges to unknown functions kept": { mod: "api", old: "    if (!from || !to || !ids.has(from) || !ids.has(to)) continue;\n    edges.push", fresh: "    if (!from || !to) continue;\n    edges.push", catches: "api" },
  "api: path without instance": { mod: "api", old: "withInstance(`${target.apiBase}/lsp/codemap/${action}`, target.instance)", fresh: "`${target.apiBase}/lsp/codemap/${action}`", catches: "api" },
  "api: graph body without tests": { mod: "api", old: "await post(target, \"graph\", { tests: body.tests })", fresh: "await post(target, \"graph\", {})", catches: "api" },
  "api: a missing number becomes 0": { mod: "api", old: "    done: num(o.done),", fresh: "    done: num(o.done) ?? 0,", catches: "api" },
  "map: tests not filtered": { mod: "map", old: "let files = f.tests ? g.files : g.files.filter((d) => !d.test);", fresh: "let files = g.files;", catches: "filters" },
  "map: changed-only without callers": { mod: "map", old: "      if (marked.has(e.to)) near.add(e.from);\n", fresh: "", catches: "filters" },
  "map: changed-only ignores changed.ok": { mod: "map", old: "g.changed.ok ? g.functions.filter(", fresh: "true ? g.functions.filter(", catches: "filters" },
  "map: unused ignores exported": { mod: "map", old: "!x.exported && x.kind !== \"route\" && !called.has(x.id)", fresh: "x.kind !== \"route\" && !called.has(x.id)", catches: "unused" },
  "map: unused ignores routes": { mod: "map", old: "!x.exported && x.kind !== \"route\" && !called.has(x.id)", fresh: "!x.exported && !called.has(x.id)", catches: "unused" },
  "map: unused ignores bridges": { mod: "map", old: "  for (const b of g.bridges) called.add(b.to);\n", fresh: "", catches: "unused" },
  "map: bundled count not summed": { mod: "map", old: "if (b) { b.count += e.count;", fresh: "if (b) { b.count = e.count;", catches: "level" },
  "map: outside box always at the top folder": { mod: "map", old: "const top = isUnder(f.file, base) ? base : commonFolder(base, f.file);", fresh: "const top = \"\";", catches: "level" },
  "map: callback not dashed": { mod: "map", old: "const dashed = k === \"callback\" || k === \"bridge\";", fresh: "const dashed = k === \"bridge\";", catches: "level" },
  "map: arrows never at rows": { mod: "map", old: "row: c === f.file && rowShown.has(id) ? id : null", fresh: "row: null", catches: "level" },
  "map: arrows between two outside boxes kept": { mod: "map", old: "    if (!inLevel(a0) && !inLevel(b0)) return;\n", fresh: "", catches: "level" },
  "map: search without the prefix rank": { mod: "map", old: "    if (n.startsWith(q)) return 1;\n", fresh: "", catches: "search" },
  "map: a file without language is entered": { mod: "map", old: "if (!d || d.language === null) return { level: parentOf(path), select: path };", fresh: "if (!d) return { level: parentOf(path), select: path };", catches: "search" },
  "map: focus takes the outer function": { mod: "map", old: "if (!best || f.end.line - f.start.line < best.end.line - best.start.line) best = f;", fresh: "if (!best) best = f;", catches: "focus" },
  "map: glow without folders": { mod: "map", old: "    for (const p of levelTrail(f.file)) if (p) out.add(p);\n", fresh: "", catches: "live" },
  "layout: back edges rank": { mod: "lay", old: "      if (s === 1) continue; // back edge\n", fresh: "      if (s === 1) { forward.get(top.k)!.push(next); continue; }\n", catches: "layout" },
  "layout: columns overlap": { mod: "lay", old: "    x += w + gapX;", fresh: "    x += gapX;", catches: "layout" },
  "layout: loose nodes unplaced": { mod: "lay", old: "  if (loose.length) {", fresh: "  if (false) {", catches: "layout" },
  "layout: no barycentre sort": { mod: "lay", old: "      col.sort((a, b) => bary.get(a)! - bary.get(b)! || index.get(a)! - index.get(b)!);\n", fresh: "", catches: "layout" },
};

// Compile the real sources and one copy per sabotage in ONE tsc run. Layout: api/ next to core (its only import), the map next to api/
// (its type import), the layout alone.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILE = { api: "api/codemap.ts", map: "codemap.ts", lay: "codemap-layout.ts" };
fs.writeFileSync(path.join(src, "api", "core.ts"), SRC.core);
for (const [k, f] of Object.entries(FILE)) fs.writeFileSync(path.join(src, f), SRC[k]);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = s.mod === "api" ? `api/sabotage-${i}.ts` : `sabotage-${i}.ts`;
  fs.writeFileSync(path.join(src, file), SRC[s.mod].replace(s.old, s.fresh));
  return { name, ...s, file, places: SRC[s.mod].split(s.old).length - 1 };
});
const all = [path.join(src, "api", "core.ts"), ...Object.values(FILE).map((f) => path.join(src, f)), ...copies.map((c) => path.join(src, c.file))];
try {
  execFileSync(process.execPath, [tsc, ...all, "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+\.ts\(/.test(z));
  if (realError.length || !fs.existsSync(path.join(out, "codemap.js"))) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file) => import(pathToFileURL(path.join(out, file.replace(/\.ts$/, ".js"))).href);
const REAL = { api: await load(FILE.api), map: await load(FILE.map), lay: await load(FILE.lay) };
const sabotaged = await Promise.all(copies.map(async (c) => ({ ...c, module: await load(c.file) })));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── Fixture ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const F = (file, name, line, o = {}) => ({
  id: `${file}#${name}@${line}`, file, name, kind: o.kind ?? "function", exported: Boolean(o.exported),
  start: { line, character: 0 }, end: { line: line + (o.len ?? 5), character: 1 }, selection: { line, character: 9 }, lines: (o.len ?? 5) + 1,
  ...(o.change ? { change: o.change } : {}), ...(o.detail ? { detail: o.detail } : {}),
});
const FN = {
  a1: F("src/a.ts", "a1", 0, { exported: true, detail: "(x: number): void" }), a2: F("src/a.ts", "a2", 10), lonely: F("src/a.ts", "lonely", 20),
  b1: F("src/b.ts", "b1", 0, { exported: true, change: "changed" }), served: F("src/b.ts", "served", 10), route: F("src/b.ts", "getItems", 20, { kind: "route" }),
  c1: F("src/sub/c.ts", "c1", 0), d1: F("lib/d.py", "d1", 0), t1: F("test/a.test.ts", "t1", 0),
};
const id = (k) => FN[k].id;
const RAW = {
  version: 7, root: "/w/p",
  files: [
    { path: "src/a.ts", language: "typescript", test: false, functions: [id("a1"), id("a2"), id("lonely")] },
    { path: "src/b.ts", language: "typescript", test: false, functions: [id("b1"), id("served"), id("route")] },
    { path: "src/sub/c.ts", language: "typescript", test: false, functions: [id("c1")] },
    { path: "lib/d.py", language: "python", test: false, functions: [id("d1")] },
    { path: "README.md", language: null, test: false, functions: [] },
    { path: "test/a.test.ts", language: "typescript", test: true, functions: [id("t1")] },
  ],
  functions: Object.values(FN),
  edges: [
    { from: id("a1"), to: id("a2"), kind: "call", sites: [{ line: 2, character: 4 }] },
    { from: id("a1"), to: id("b1"), kind: "call", sites: [{ line: 3, character: 4 }] },
    { from: id("a1"), to: id("c1"), kind: "call", sites: [] },
    { from: id("a2"), to: id("c1"), kind: "callback", sites: [] },
    { from: id("b1"), to: id("d1"), kind: "call", sites: [] },
    { from: id("t1"), to: id("a1"), kind: "call", sites: [] },
  ],
  external: [{ from: id("c1"), name: "readFile", where: "node:fs", sites: [{ line: 1, character: 2 }] }],
  bridges: [{ from: id("a2"), to: id("served"), method: "GET", path: "/api/served" }],
  changed: { base: "abc1234", ok: true },
};
const G = (patch = {}) => ({ ...REAL.api.normCodemapGraph(RAW), ...patch });
const OFF = { tests: false, external: false, changedOnly: false };
const T = { apiBase: "/api/projects/p1", instance: null };
const keysOf = (v) => v.nodes.map((n) => n.key);
const edge = (v, from, to, kind) => v.edges.find((e) => (e.from.row ?? e.from.node) === from && (e.to.row ?? e.to.node) === to && (!kind || e.kind === kind));

// ── Checks (each throws on a broken module) ───────────────────────────────────────────────────────────────────────────────────────
const CHECKS = {
  async api({ api }) {
    assert.deepEqual([...api.CODEMAP_ACTIONS], ["status", "graph", "layout"]);
    assert.deepEqual([...api.CODEMAP_STATES], ["idle", "indexing", "paused", "ready", "unavailable"], "the states of the spec");
    assert.equal(api.CODEMAP_POLL_MS, 3000, "status every 3 s while visible");
    for (const a of ["status", "graph", "layout"]) assert.equal(api.codemapPath(T, a), `/api/projects/p1/lsp/codemap/${a}`, `path of ${a} as in the spec`);
    assert.equal(api.codemapPath({ apiBase: "/api/projects/p1", instance: "p1/copy-a" }, "graph"), "/api/projects/p1/lsp/codemap/graph?instance=p1%2Fcopy-a", "a copy goes as ?instance=");
    const calls = [];
    api.setCodemapTransport(async (url, opts) => {
      calls.push({ url, method: opts?.method ?? "GET", body: opts?.body ?? null });
      if (url.includes("/files/read")) return { content: "x" };
      if (url.endsWith("/graph")) return RAW;
      if (url.endsWith("/layout")) return { positions: { "src/a.ts": { x: 1, y: 2 }, bad: { x: "no" } }, last: "src" };
      return { state: "indexing", done: 3, total: 9, version: 4 };
    });
    try {
      assert.deepEqual(await api.codemapStatus(T), { state: "indexing", done: 3, total: 9, version: 4, reason: null });
      const g = await api.codemapGraph(T, { tests: true });
      await api.codemapLayoutGet(T);
      await api.codemapLayoutSet(T, { positions: { a: { x: 1, y: 2 } }, last: "src" });
      assert.equal(await api.codemapSource(T, "src/a.ts"), "x");
      assert.deepEqual(calls.map((c) => [c.url, c.method, c.body]), [
        ["/api/projects/p1/lsp/codemap/status", "POST", "{}"],
        ["/api/projects/p1/lsp/codemap/graph", "POST", "{\"tests\":true}"],
        ["/api/projects/p1/lsp/codemap/layout", "POST", "{\"get\":true}"],
        ["/api/projects/p1/lsp/codemap/layout", "POST", "{\"set\":{\"positions\":{\"a\":{\"x\":1,\"y\":2}},\"last\":\"src\"}}"],
        ["/api/projects/p1/files/read?path=src%2Fa.ts", "GET", null],
      ], "paths and bodies of the contract");
      assert.equal(g.functions.length, Object.keys(FN).length);
    } finally { api.setCodemapTransport(null); }
    assert.deepEqual(api.normCodemapStatus({ state: "exploded" }), { state: "unavailable", done: null, total: null, version: null, reason: "exploded" }, "an unknown state is unavailable, with the server's word");
    assert.deepEqual(api.normCodemapLayout({ positions: { a: { x: 1, y: 2 }, b: { x: "1", y: 2 } }, last: 3 }), { positions: { a: { x: 1, y: 2 } }, last: null });
    const g = api.normCodemapGraph({
      functions: [FN.a1, { ...FN.a2, id: "" }, F("src/z.ts", "z", 3)],
      edges: [{ from: id("a1"), to: "nowhere", kind: "call" }, { from: id("a1"), to: F("src/z.ts", "z", 3).id, kind: "weird" }],
      files: [{ path: "src/a.ts", language: "cobol", functions: [id("a1"), "ghost"] }],
    });
    assert.deepEqual(g.functions.map((f) => f.name), ["a1", "z"], "a function without id drops");
    assert.deepEqual(g.edges.map((e) => [e.to, e.kind]), [[F("src/z.ts", "z", 3).id, "call"]], "an edge to an unknown function drops, an unknown kind is a call");
    assert.deepEqual(g.files.map((f) => [f.path, f.language, f.functions.length]), [["src/a.ts", null, 1], ["src/z.ts", null, 1]], "unknown language null, unknown ids out, a missing file derived");
    assert.deepEqual([g.version, g.changed], [null, { base: null, ok: false }], "no version is null, no change marks is ok:false");
  },
  level({ map }) {
    const g = map.filterGraph(G(), OFF);
    const root = map.levelView(g, "");
    assert.deepEqual(keysOf(root), ["lib", "src", "README.md"], "root: folders, then files (tests hidden)");
    assert.equal(root.nodes.find((n) => n.key === "README.md").enterable, false, "another language: grey, not enterable");
    assert.deepEqual(root.bundled.map((e) => [e.from.node, e.to.node, e.count]), [["src", "lib", 1]], "between top folders: one bundle");
    const v = map.levelView(g, "src");
    assert.deepEqual(keysOf(v), ["src/sub", "src/a.ts", "src/b.ts", "out:lib"], "folder level: children and the outside box");
    const a = v.nodes.find((n) => n.key === "src/a.ts");
    assert.deepEqual(a.rows, [id("a1"), id("a2"), id("lonely")], "a file box carries its functions in line order");
    assert.ok(edge(v, id("a1"), id("a2"), "call"), "row to row inside one box");
    assert.ok(edge(v, id("a1"), id("b1"), "call"), "row to row across boxes");
    assert.ok(edge(v, id("a1"), "src/sub", "call"), "into a folder box: to its edge");
    const cb = edge(v, id("a2"), "src/sub", "callback");
    assert.ok(cb && cb.dashed, "a callback is dashed");
    const br = edge(v, id("a2"), id("served"), "bridge");
    assert.ok(br && br.dashed, "an HTTP bridge is dashed");
    assert.ok(edge(v, id("b1"), "out:lib", "call"), "out of the level: to the outside box");
    const bundle = (from, to) => v.bundled.find((e) => e.from.node === from && e.to.node === to);
    assert.deepEqual([bundle("src/a.ts", "src/sub").count, bundle("src/a.ts", "src/b.ts").count, bundle("src/a.ts", "src/b.ts").dashed], [2, 2, false], "bundles count their arrows; mixed is solid");
    assert.equal(v.bundled.some((e) => e.from.node === e.to.node), false, "no bundle inside one box");
    const f = map.levelView(g, "src/a.ts");
    assert.deepEqual(keysOf(f), [id("a1"), id("a2"), id("lonely"), "out:src/b.ts", "out:src/sub"], "file level: function blocks, outside boxes via the deepest common folder");
    assert.ok(edge(f, id("a1"), id("a2")), "block to block");
    assert.ok(edge(f, id("a1"), "out:src/b.ts"), "to the sibling file");
    assert.deepEqual(keysOf(map.levelView(g, "src/sub")), ["src/sub/c.ts", "out:src/a.ts"], "an arrow between two outside places draws nothing");
    const ext = map.levelView(map.filterGraph(G(), { ...OFF, external: true }), "src");
    assert.ok(ext.nodes.some((n) => n.key === "ext:node:fs" && !n.enterable), "external code: a grey end block");
    assert.equal(map.levelView(g, "gone/away").level, "", "an unknown level shows the root");
    assert.deepEqual([...map.touching(v.edges, id("a2"))].length, 3, "the selection's arrows: in and out");
    assert.deepEqual(map.levelTrail("src/sub/c.ts"), ["", "src", "src/sub", "src/sub/c.ts"]);
  },
  filters({ map }) {
    const g = G();
    const off = map.filterGraph(g, OFF);
    assert.equal(off.functions.some((f) => f.file.startsWith("test/")), false, "without Tests no test functions");
    assert.equal(off.edges.some((e) => e.from === id("t1")), false, "and no edges from them");
    assert.equal(map.filterGraph(g, { ...OFF, tests: true }).functions.length, Object.keys(FN).length, "with Tests everything");
    assert.deepEqual(off.external, [], "without External code no external calls");
    const ch = map.filterGraph(g, { ...OFF, changedOnly: true });
    assert.deepEqual(ch.functions.map((f) => f.name).sort(), ["a1", "b1", "d1"], "changed only: the marked one and its direct callers and callees");
    assert.deepEqual(ch.files.map((f) => f.path).sort(), ["lib/d.py", "src/a.ts", "src/b.ts"], "only files that still carry one");
    assert.equal(ch.edges.length, 2);
    const blind = map.filterGraph(G({ changed: { base: null, ok: false } }), { ...OFF, changedOnly: true });
    assert.equal(blind.functions.length, 0, "without valid marks: nothing, not everything");
  },
  unused({ map }) {
    const u = map.unusedSet(map.filterGraph(G(), OFF));
    assert.deepEqual([...u], [id("lonely")], "only the internal function without a caller (exported, route and bridged ones never)");
  },
  search({ map }) {
    const g = map.filterGraph(G(), OFF);
    const [c] = map.searchMap(g, "c1");
    assert.deepEqual([c.kind, c.focus], ["function", { level: "src/sub/c.ts", select: id("c1") }], "a function: its file is entered, the block selected");
    assert.deepEqual(map.searchMap(g, "b.ts")[0].focus, { level: "src", select: "src/b.ts" }, "a file: selected in its folder");
    assert.deepEqual(map.searchMap(g, "readme")[0].focus, { level: "", select: "README.md" }, "a file without language is selected, not entered");
    const k = REAL.api.normCodemapGraph({ files: [{ path: "x.ts", language: "typescript", functions: [] }], functions: [F("x.ts", "reload", 1), F("x.ts", "loadAll", 9), F("x.ts", "load", 20)] });
    assert.deepEqual(map.searchMap(k, "load").map((h) => h.label), ["load", "loadAll", "reload"], "exact, prefix, contains");
    assert.deepEqual(map.searchMap(g, "  "), [], "an empty query finds nothing");
    assert.deepEqual(map.openFileFocus(g, "src/a.ts"), { level: "src/a.ts", select: null }, "go to open file: entered");
    assert.equal(map.openFileFocus(g, "nope.ts"), null);
    assert.deepEqual(map.openFileFocus(g, "README.md"), { level: "", select: "README.md" }, "go to open file without language: selected in its folder");
  },
  focus({ map }) {
    const g = REAL.api.normCodemapGraph({
      files: [{ path: "src/n.ts", language: "typescript", functions: [] }],
      functions: [F("src/n.ts", "outer", 0, { len: 20 }), F("src/n.ts", "inner", 5, { len: 3 })],
    });
    assert.deepEqual(map.focusAt(g, "src/n.ts", 6), { level: "src/n.ts", select: F("src/n.ts", "inner", 5).id }, "the innermost function at the line");
    assert.deepEqual(map.focusAt(g, "src/n.ts", 12), { level: "src/n.ts", select: F("src/n.ts", "outer", 0).id });
    assert.deepEqual(map.focusAt(g, "src/n.ts", 40), { level: "src/n.ts", select: null }, "outside every function: the file");
    assert.equal(map.focusAt(g, "src/other.ts", 1), null, "an unknown file: no focus");
  },
  live({ map }) {
    const old = G();
    assert.equal(map.changedKeys(null, old).size, 0, "the first graph glows nothing");
    assert.equal(map.changedKeys(old, G()).size, 0, "the same graph glows nothing");
    const fresh = REAL.api.normCodemapGraph({ ...RAW, functions: Object.values(FN).map((f) => (f.name === "c1" ? { ...f, end: { line: 9, character: 1 }, lines: 10 } : f)) });
    assert.deepEqual([...map.changedKeys(old, fresh)].sort(), [id("c1"), "src", "src/sub", "src/sub/c.ts"].sort(), "the function, its file and every folder above");
  },
  layout({ lay }) {
    const N = (key, w = 100, h = 40) => ({ key, w, h });
    const nodes = [N("a"), N("b", 160), N("c"), N("loose")];
    const p = lay.layered(nodes, [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "a", to: "c" }]);
    for (const k of ["a", "b", "c", "loose"]) assert.ok(p[k], `${k} is placed`);
    assert.ok(p.a.x < p.b.x && p.b.x < p.c.x, "callers left of callees, the cycle's back edge does not rank");
    assert.ok(p.b.x >= p.a.x + 100 && p.c.x >= p.b.x + 160, "columns do not overlap");
    assert.ok(p.loose.y >= Math.max(p.a.y, p.b.y, p.c.y) + 40, "a node without edges goes below");
    const q = lay.layered([N("a"), N("b"), N("d"), N("c")], [{ from: "a", to: "c" }, { from: "b", to: "d" }]);
    assert.ok(q.c.y < q.d.y, "the barycentre sweep removes the crossing");
    assert.deepEqual(lay.anchorPoint({ x: 10, y: 20 }, { w: 200, h: 100 }, 2, "out"), { x: 210, y: 20 + lay.HEADER_H + 2 * lay.ROW_H + lay.ROW_H / 2 }, "a row's anchor sits at its middle");
    assert.deepEqual(lay.anchorPoint({ x: 10, y: 20 }, { w: 200, h: 100 }, null, "in"), { x: 10, y: 70 });
  },
};
const WHICH = { api: "api", level: "map", filters: "map", unused: "map", search: "map", focus: "map", live: "map", layout: "lay" };

test("(1) the modules: API seam, levels, filters, unused, search, focus, glow, layout", async () => {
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
const WIRES = {
  "lib/chat-tabs.ts": read("lib", "chat-tabs.ts"),
  "components/chat/ChatTabBar.tsx": read("components", "chat", "ChatTabBar.tsx"),
  "components/chat/chatTabs.ts": read("components", "chat", "chatTabs.ts"),
  "components/chat/ChatStage.tsx": read("components", "chat", "ChatStage.tsx"),
  "components/chat/ChatCodeArea.tsx": read("components", "chat", "ChatCodeArea.tsx"),
  "components/CodePane.tsx": read("components", "CodePane.tsx"),
  "components/code/codemap-command.ts": read("components", "code", "codemap-command.ts"),
  "components/codemap/codemapData.ts": read("components", "codemap", "codemapData.ts"),
};
const has = (w, file, needle, what) => { if (!w[file].includes(needle)) throw new Error(`${file}: ${what} (anchor ${JSON.stringify(needle)} missing)`); };
const SOURCE_CHECKS = {
  view(w) {
    has(w, "lib/chat-tabs.ts", "export const CODEMAP = \"codemap\";", "the view key");
    if (!/export const VIEWS = \[[^\]]*\bCODEMAP\b[^\]]*\] as const;/.test(w["lib/chat-tabs.ts"])) throw new Error("VIEWS without CODEMAP");
    has(w, "components/chat/ChatTabBar.tsx", "[CODEMAP]: CodemapIcon", "the icon in the + menu and on the tab");
    has(w, "components/chat/ChatTabBar.tsx", "a === CODEMAP ? t(\"Code map\")", "the view's name");
  },
  stage(w) {
    has(w, "components/chat/chatTabs.ts", "const codeVisible = chatObscured && viewFront === null && !mapVisible;", "the code area is not shown under the map");
    has(w, "components/chat/ChatStage.tsx", "{chatTabs.mapMounted && (", "the stage mounts the map");
    has(w, "components/chat/ChatStage.tsx", "<CodemapView key={targetKey(chatTabs.chatTarget)}", "the map per target");
    has(w, "components/chat/ChatStage.tsx", "chatTabs.tabView.kind || chatTabs.mapVisible ? null", "no title row over the map (it brings its own head)");
  },
  jump(w) {
    has(w, "components/chat/ChatCodeArea.tsx", "jump: tabs.jump && targetEqual(tabs.jump.target, z) ? tabs.jump : null,", "only the jump's target opens");
    has(w, "components/CodePane.tsx", "void openFile(j.path, { from: { line: j.line, character: j.character } }, true);", "the pane opens at the position");
    has(w, "components/CodePane.tsx", "if (!j || !jumpSeq || jumpSeen.current === jumpSeq || Date.now() - j.at > 3000) return;", "an old jump does not apply again");
  },
  command(w) {
    has(w, "components/code/codemap-command.ts", "Boolean(k.view.dom.closest(\"[data-chat-code]\"))", "only in a chat's code area");
    has(w, "components/chat/chatTabs.ts", "\nregisterCodemapCommand();", "the command is registered");
    has(w, "components/chat/chatTabs.ts", "if (!r || !targetEqual(r.target, chatTargetRef.current) || !visible()) return;", "only the visible chat of the same target answers");
  },
  data(w) {
    has(w, "components/codemap/codemapData.ts", "if (!apiBase || !visible) return;", "no polling while hidden");
    has(w, "components/codemap/codemapData.ts", "(s.version !== null && s.version !== l.version)", "the graph only for a new version");
    has(w, "components/codemap/codemapData.ts", "timer = setTimeout(() => { void round(); }, CODEMAP_POLL_MS);", "every 3 s");
  },
};
const SOURCE_SABOTAGES = {
  "VIEWS without CODEMAP": { file: "lib/chat-tabs.ts", old: "export const VIEWS = [FILES, BROWSER, TERMINAL, CODEMAP] as const;", fresh: "export const VIEWS = [FILES, BROWSER, TERMINAL] as const;", catches: "view" },
  "no icon": { file: "components/chat/ChatTabBar.tsx", old: "[CODEMAP]: CodemapIcon", fresh: "[CODEMAP]: FolderIcon", catches: "view" },
  "no German-named view": { file: "components/chat/ChatTabBar.tsx", old: "a === CODEMAP ? t(\"Code map\")", fresh: "a === CODEMAP ? \"Code map\"", catches: "view" },
  "code area under the map": { file: "components/chat/chatTabs.ts", old: " && !mapVisible;", fresh: ";", catches: "stage" },
  "stage without the map": { file: "components/chat/ChatStage.tsx", old: "{chatTabs.mapMounted && (", fresh: "{false && (", catches: "stage" },
  "title row over the map": { file: "components/chat/ChatStage.tsx", old: "chatTabs.tabView.kind || chatTabs.mapVisible ? null", fresh: "chatTabs.tabView.kind ? null", catches: "stage" },
  "jump to every target": { file: "components/chat/ChatCodeArea.tsx", old: "jump: tabs.jump && targetEqual(tabs.jump.target, z) ? tabs.jump : null,", fresh: "jump: tabs.jump,", catches: "jump" },
  "CodePane ignores the jump": { file: "components/CodePane.tsx", old: "void openFile(j.path, { from: { line: j.line, character: j.character } }, true);", fresh: "void openFile(j.path, undefined, true);", catches: "jump" },
  "command also outside the chat": { file: "components/code/codemap-command.ts", old: " && Boolean(k.view.dom.closest(\"[data-chat-code]\"))", fresh: "", catches: "command" },
  "command not registered": { file: "components/chat/chatTabs.ts", old: "\nregisterCodemapCommand();", fresh: "\n", catches: "command" },
  "polling while hidden": { file: "components/codemap/codemapData.ts", old: "if (!apiBase || !visible) return;", fresh: "if (!apiBase) return;", catches: "data" },
  "graph on every poll": { file: "components/codemap/codemapData.ts", old: "(s.version !== null && s.version !== l.version)", fresh: "true", catches: "data" },
};

test("(2) wiring: + menu, stage, jump to the position, editor command, polling", () => {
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

// ── (3) German pairs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(3) every t(\"...\") key of the code map has its German pair", () => {
  const de = read("lib", "i18n-de.ts");
  const dir = path.join(webDir, "src", "components", "codemap");
  const texts = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
  const keys = new Set();
  for (const s of texts) for (const m of s.matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)) keys.add(JSON.parse(`"${m[1]}"`));
  keys.add("Show on Code Map");
  assert.ok(keys.size > 30, `the anchor found the keys (${keys.size})`);
  const missing = [...keys].filter((k) => !de.includes(`  ${JSON.stringify(k)}: "`));
  assert.deepEqual(missing, [], "German pairs");
  assert.ok(de.includes("  \"Code map\": \"Codekarte\","), "the view is called Codekarte");
  assert.ok(read("components", "code", "codemap-command.ts").includes("title: \"Show on Code Map\","), "the command's title is the key above");
});
