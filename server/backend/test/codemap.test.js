// The code map's index (server/backend/electron/server/codemap/) against the FAKE language server (test/fake-lsp.mjs, scenario
// keys `symbols` and `outgoing`), driven through the real route `POST …/lsp/codemap/<status|graph|layout>` of
// devtools/code-route.js on the project level (lspTargetFor without a file), in a real git repo:
//   (1) graph shape: files with language, functions with id/kind/exported/lines/detail, call edges with sites, external calls with
//       `where`; generated files (by path and by marker) and ignored files absent; a non-code file is a box without functions
//   (2) tests hidden unless `tests: true` (then the test file, its function and its edge appear)
//   (3) change marks against the merge base with main: committed + uncommitted changes, untracked = new; `changed.base`
//   (4) HTTP bridge (fetch("/api/items") → express route handler, kind "route") and callback edge (a function passed by name)
//   (5) the cache: after a "restart" (in-memory state forgotten) no language-server call for unchanged files; a touched but
//       unchanged file costs none either; a changed file is indexed again (exactly one outline) and `version` grows
//   (6) paused while an agent works in the instance (busy setter): state "paused", reason "agent", no outline; afterwards ready
//   (7) layout get/set (setting `codemap.<projectId>`), invalid entries dropped, the cap says so; a body without get/set => 400;
//       the workspace level (no project) => 400; an unknown action => 404
//   (8) source heuristics (source.js) one by one: exports, arrow functions, client calls, route styles, route matching, callbacks
//   (9) parseDiff/markOf: a pure addition covering a function is "new", a touch "changed", a deletion marks the line before
// Counter-tests (ONE sabotage each, this file run, then restored byte-exactly — shasum before/after):
//   graph.js `if (c.external)` branch dropped (externals as edges)          => (1) red ("external call")
//   index.js scan without `isGeneratedPath` skip                            => (1) red ("dist/bundle.js")
//   index.js indexQueue without the `isGeneratedText` branch                => (1) red ("src/gen.ts")
//   graph.js `(tests || !e.test)` → `true`                                   => (2) red
//   changes.js markOf: `return "new"` for the covering addition removed     => (3) red ("refresh" new)
//   changes.js changesOf: untracked files not marked                         => (3) red ("tool.py")
//   graph.js bridges loop dropped                                            => (4) red ("bridge")
//   graph.js callback edge loop dropped                                      => (4) red ("callback")
//   index.js scan: the stamp comparison `e.stamp === stamp` → `false`   => (5) red ("an unchanged stamp is not even read")
//   index.js indexQueue: the sha256 shortcut → `false`                     => (5) red ("a touched but unchanged file costs no outline")
//   index.js `bump(s)` after indexing a file removed                       => (5) red ("the version grows on a re-indexed file")
//   index.js the bump on different change marks removed                    => (5) red ("only the change marks change")
//   index.js yieldToAgent without the busy loop                              => (6) red (never "paused")
//   index.js cleanPositions without the LAYOUT_MAX cap                       => (7) red ("clipped")
//   code-route.js codemap branch without the `opts.projectId` check          => (7) red (workspace level 200)
//
// Run (from the repo root): node --test --test-timeout=120000 server/backend/test/codemap.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as store from "../electron/server/store.js";
import { setLspTable } from "../electron/server/lsp/table.js";
import { endAllSessions } from "../electron/server/lsp/sessions.js";
import { codeRoute } from "../electron/server/devtools/code-route.js";
import { LAYOUT_MAX, codemapReads, codemapSettled, forgetCodemaps, onCodemapState, setCodemapBusy, setCodemapSeams } from "../electron/server/codemap/index.js";
import { declaredExported, exportedNames, httpCalls, looksLikeFunction, passedNames, routeDeclarations, routeMatches } from "../electron/server/codemap/source.js";
import { markOf, parseDiff } from "../electron/server/codemap/changes.js";
import { isGeneratedPath, isGeneratedText, isTestPath, languageOfPath } from "../electron/server/codemap/classify.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-lsp.mjs");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-")));
const project = path.join(root, "proj");
const data = path.join(root, "data");
const cache = path.join(root, "cache");
const SCENARIO = path.join(root, "scenario.json");
const LOG = path.join(root, "lsp.jsonl");
for (const d of [project, data]) fs.mkdirSync(d, { recursive: true });
store.initStore(data);
process.env.FAKE_LSP_LOG = LOG;
setLspTable({
  ts: { command: [process.execPath, FAKE, "--scenario", SCENARIO] },
  python: { command: [process.execPath, FAKE, "--scenario", SCENARIO, "--language", "python"] },
});
setCodemapSeams({ cacheDir: cache, batch: 2, pauseMs: 0, busyPauseMs: 5, wantedMs: 600_000, rescanMs: 0 });

test.after(async () => {
  await codemapSettled(TARGET);
  endAllSessions("test");
  setLspTable(null);
  setCodemapSeams(null);
  setCodemapBusy(null);
  fs.rmSync(root, { recursive: true, force: true });
});

const log = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((z) => JSON.parse(z)) : []);
const count = (m) => log().filter((x) => x.m === m).length;
const outlines = () => log().filter((x) => x.m === "textDocument/documentSymbol").map((x) => path.relative(project, fileURLToPath(x.p.textDocument.uri)));

// ── The project ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const git = (...args) => execFileSync("git", args, { cwd: project, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", HOME: root } });
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true }); fs.writeFileSync(path.join(project, rel), text); };
const read = (rel) => fs.readFileSync(path.join(project, rel), "utf8");

const API = `import express from "express";
const app = express();
export function listItems(req, res) {
  res.json(loadItems());
}
function loadItems() {
  return [];
}
app.get("/api/items", listItems);
`;
const CLIENT_MAIN = `export async function showItems() {
  const r = await fetch("/api/items");
  render(await r.json());
}
function render(list) {
  console.log(list);
}
`;
const CLIENT_FEATURE = `export async function showItems() {
  const r = await fetch("/api/items");
  render(await r.json());
}
function render(list) {
  console.log(list, list.length);
}
`;
const CLIENT_NOW = `export async function showItems() {
  const r = await fetch("/api/items");
  render(await r.json());
  setTimeout(refresh, 10);
}
function render(list) {
  console.log(list, list.length);
}
function refresh() {
  return 1;
}
`;
const TOOL = `def helper():
    return _inner()

def _inner():
    return 1
`;
const TEST = `import { showItems } from "../src/client";
function testShow() {
  showItems();
}
`;

// A function symbol from the text: its `function`/`def` line to the closing "}" (TS) or the last indented line (Python).
function fnSym(text, name, kind = 12) {
  const rows = text.split("\n");
  const start = rows.findIndex((z) => new RegExp(`\\b(function|def)\\s+${name}\\b`).test(z));
  assert.ok(start >= 0, `fixture: ${name} not found`);
  let end = start;
  if (/\bdef\s/.test(rows[start])) { while (end + 1 < rows.length && /^\s+\S/.test(rows[end + 1])) end++; }
  else { while (end < rows.length && rows[end] !== "}") end++; }
  const sel = { line: start, character: rows[start].indexOf(name) };
  return { name, kind, detail: `${name}(…)`, range: { start: { line: start, character: 0 }, end: { line: end, character: rows[end].length } }, selectionRange: { start: sel, end: { line: sel.line, character: sel.character + name.length } } };
}
const at = (text, needle) => { const rows = text.split("\n"); const line = rows.findIndex((z) => z.includes(needle)); assert.ok(line >= 0, needle); return { line, character: rows[line].indexOf(needle) }; };
const span = (p, n) => ({ start: p, end: { line: p.line, character: p.character + n } });
const abs = (rel) => path.join(project, rel);
const selKey = (rel, sym) => `${abs(rel)}:${sym.selectionRange.start.line}:${sym.selectionRange.start.character}`;
const LIB = path.join(root, "outside", "node_modules", "typescript", "lib", "lib.dom.d.ts");

function scenario(clientText) {
  const s = {
    api: [fnSym(API, "listItems"), fnSym(API, "loadItems")],
    client: ["showItems", "render", ...(clientText.includes("refresh") ? ["refresh"] : [])].map((n) => fnSym(clientText, n)),
    tool: [fnSym(TOOL, "helper"), fnSym(TOOL, "_inner")],
    test: [fnSym(TEST, "testShow")],
  };
  const call = (rel, sym, text, needle) => ({ path: abs(rel), name: sym.name, range: sym.range, selectionRange: sym.selectionRange, fromRanges: [span(at(text, needle), needle.length)] });
  fs.writeFileSync(SCENARIO, JSON.stringify({
    symbols: { [abs("src/api.ts")]: s.api, [abs("src/client.ts")]: s.client, [abs("tool.py")]: s.tool, [abs("test/client.test.ts")]: s.test, [abs("src/gen.ts")]: [fnSym("function genned() {\n}", "genned")] },
    outgoing: {
      [selKey("src/api.ts", s.api[0])]: [call("src/api.ts", s.api[1], API, "loadItems()")],
      [selKey("src/client.ts", s.client[0])]: [call("src/client.ts", s.client[1], clientText, "render(")],
      [selKey("src/client.ts", s.client[1])]: [{ path: LIB, name: "log", range: span({ line: 10, character: 2 }, 3), fromRanges: [span(at(clientText, "log("), 3)] }],
      [selKey("tool.py", s.tool[0])]: [call("tool.py", s.tool[1], TOOL, "_inner()")],
      [selKey("test/client.test.ts", s.test[0])]: [call("src/client.ts", s.client[0], TEST, "showItems();")],
    },
  }));
}

// main: api, client (first state), test, README, .gitignore; feature: client changed (committed), then uncommitted + untracked.
write("src/api.ts", API);
write("src/client.ts", CLIENT_MAIN);
write("test/client.test.ts", TEST);
write("README.md", "# demo\n");
write(".gitignore", "ignored.ts\n");
git("init", "-q", "-b", "main");
git("add", "-A");
git("commit", "-q", "-m", "main");
git("checkout", "-q", "-b", "feature");
write("src/client.ts", CLIENT_FEATURE);
git("commit", "-q", "-am", "feature");
write("src/client.ts", CLIENT_NOW);
write("tool.py", TOOL);
write("ignored.ts", "export function hidden() {}\n");
write("dist/bundle.js", "export function bundled() {}\n");
write("src/gen.ts", "// @generated by a tool, DO NOT EDIT\nfunction genned() {\n}\n");
scenario(CLIENT_NOW);

// ── The route ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function stubResponse() {
  const r = { status: 0, parts: [], writeHead(c) { r.status = c; }, setHeader() {}, write(d) { r.parts.push(Buffer.from(d)); return true; }, end(d) { if (d) r.parts.push(Buffer.from(d)); } };
  Object.defineProperty(r, "json", { get: () => { try { return JSON.parse(Buffer.concat(r.parts).toString("utf8")); } catch { return null; } } });
  return r;
}
async function route(action, body = {}, opts = { projectId: "p1" }) {
  const req = new PassThrough();
  req.method = "POST";
  req.headers = { "content-type": "application/json" };
  req.end(JSON.stringify(body));
  const res = stubResponse();
  const sub = `/lsp/codemap/${action}`;
  await codeRoute(project, sub, "POST", req, res, new URL(`http://x/api/projects/p1${sub}`), opts);
  return { status: res.status, body: res.json };
}
const TARGET = { projectId: "p1", instance: null };
async function indexed() {
  const s = await route("status");
  assert.equal(s.status, 200, JSON.stringify(s.body));
  await codemapSettled(TARGET);
  const after = await route("status"); // a second status with rescanMs 0 rescans — settle that pass too
  await codemapSettled(TARGET);
  return after.body;
}
const byName = (g, name) => g.functions.find((f) => f.name === name);

let first;
test("(1) graph shape: files, functions, call edges with sites, external calls; generated and ignored files absent", async (t) => {
  const st = await indexed();
  assert.equal(st.total, 5, `the five code files whose path is no build output — src/gen.ts counts until its text is read (${JSON.stringify(st)})`);
  assert.equal(st.done, 5);
  const g = (await route("graph")).body;
  first = g;
  t.diagnostic(`version ${g.version}, ${g.functions.length} functions, ${g.edges.length} edges`);
  assert.equal(g.root, project);
  const paths = g.files.map((f) => f.path);
  assert.deepEqual(paths, [".gitignore", "README.md", "src/api.ts", "src/client.ts", "tool.py"]);
  assert.ok(!paths.includes("dist/bundle.js"), "dist/bundle.js is build output");
  assert.ok(!paths.includes("src/gen.ts"), "src/gen.ts carries a generator marker");
  assert.ok(!paths.includes("ignored.ts"), "ignored.ts is ignored by git");
  assert.ok(!outlines().includes("src/gen.ts"), "a generated file costs no outline");
  assert.deepEqual(g.files.find((f) => f.path === "README.md"), { path: "README.md", language: null, test: false, functions: [] });
  assert.equal(g.files.find((f) => f.path === "src/client.ts").language, "typescript");
  assert.equal(g.files.find((f) => f.path === "tool.py").language, "python");
  const li = byName(g, "listItems");
  assert.deepEqual({ ...li, change: undefined }, { id: "src/api.ts#listItems@2", file: "src/api.ts", name: "listItems", kind: "route", exported: true,
    start: { line: 2, character: 0 }, end: { line: 4, character: 1 }, selection: { line: 2, character: 16 }, lines: 3, detail: "listItems(…)", change: undefined });
  assert.equal(byName(g, "loadItems").exported, false);
  assert.equal(byName(g, "helper").exported, true, "a Python function without a leading underscore is public");
  assert.equal(byName(g, "_inner").exported, false);
  assert.deepEqual(g.files.find((f) => f.path === "src/client.ts").functions, ["src/client.ts#showItems@0", "src/client.ts#render@5", "src/client.ts#refresh@8"]);
  const call = g.edges.find((e) => e.kind === "call" && e.from === "src/api.ts#listItems@2");
  assert.deepEqual(call, { from: "src/api.ts#listItems@2", to: "src/api.ts#loadItems@5", kind: "call", sites: [{ line: 3, character: 11 }] });
  assert.ok(g.edges.some((e) => e.kind === "call" && e.from === "tool.py#helper@0" && e.to === "tool.py#_inner@3"), "the Python call edge");
  assert.deepEqual(g.external, [{ from: "src/client.ts#render@5", name: "log", where: "typescript", sites: [{ line: 6, character: 10 }] }], "external call");
  assert.ok(!g.edges.some((e) => e.to.includes("lib.dom")), "an external call never becomes an edge");
});

test("(2) tests are hidden unless `tests: true`", async () => {
  assert.ok(!first.files.some((f) => f.test), "a test file without tests: true");
  assert.ok(!first.functions.some((f) => f.name === "testShow"));
  const g = (await route("graph", { tests: true })).body;
  assert.deepEqual(g.files.find((f) => f.path === "test/client.test.ts"), { path: "test/client.test.ts", language: "typescript", test: true, functions: ["test/client.test.ts#testShow@1"] });
  assert.ok(g.edges.some((e) => e.from === "test/client.test.ts#testShow@1" && e.to === "src/client.ts#showItems@0" && e.kind === "call"));
  assert.equal((await route("graph", { tests: "yes" })).status, 400, "`tests` must be a boolean");
});

test("(3) change marks against the branch-off point from main", async () => {
  const g = first;
  assert.equal(g.changed.ok, true, JSON.stringify(g.changed));
  assert.equal(g.changed.base, "main");
  assert.match(g.changed.sha, /^[0-9a-f]{40}$/);
  assert.equal(g.changed.sha, git("rev-parse", "main").trim());
  assert.equal(byName(g, "showItems").change, "changed", "a line added inside (uncommitted)");
  assert.equal(byName(g, "render").change, "changed", "a line changed (committed on the branch)");
  assert.equal(byName(g, "refresh").change, "new", "refresh is a pure addition");
  assert.equal(byName(g, "helper").change, "new", "tool.py is untracked");
  assert.equal(byName(g, "_inner").change, "new");
  assert.equal(byName(g, "listItems").change, undefined, "api.ts is unchanged");
  assert.equal(byName(g, "loadItems").change, undefined);
});

test("(4) HTTP bridge to the route handler and the callback edge", async () => {
  const g = first;
  assert.deepEqual(g.bridges, [{ from: "src/client.ts#showItems@0", to: "src/api.ts#listItems@2", method: "GET", path: "/api/items" }], "bridge");
  const cb = g.edges.filter((e) => e.kind === "callback");
  assert.deepEqual(cb, [{ from: "src/client.ts#showItems@0", to: "src/client.ts#refresh@8", kind: "callback", sites: [{ line: 3, character: 13 }] }], "callback");
});

test("(5) the cache: no language-server call for unchanged files after a restart; a changed file again, version grows", async (t) => {
  const outlinesBefore = count("textDocument/documentSymbol");
  const callsBefore = count("callHierarchy/outgoingCalls");
  const readsBefore = codemapReads();
  const version = first.version;
  forgetCodemaps(); // as after a restart: the cache file stays
  await indexed();
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore, "an unchanged file costs no outline after a restart");
  assert.equal(count("callHierarchy/outgoingCalls"), callsBefore, "nor a call hierarchy");
  assert.equal(codemapReads(), readsBefore, "an unchanged stamp is not even read");
  const g0 = (await route("graph")).body;
  assert.equal(g0.functions.length, first.functions.length, "the graph comes from the cache");
  // touched, not changed: the stamp differs, the sha256 does not
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(abs("src/client.ts"), later, later);
  await indexed();
  assert.equal(codemapReads(), readsBefore + 1, "the touched file is read once");
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore, "a touched but unchanged file costs no outline");
  const v1 = (await route("graph")).body.version;
  // tool.py is untracked: its change mark ("new") stays — only the re-indexing moves the version
  write("tool.py", `${TOOL}# a comment\n`);
  await indexed();
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore + 1, "exactly one outline");
  assert.equal(outlines().at(-1), "tool.py");
  const v2 = (await route("graph")).body.version;
  t.diagnostic(`version ${version} → ${v1} → ${v2}`);
  assert.ok(v1 >= version, "the version never goes back");
  assert.ok(v2 > v1, `the version grows on a re-indexed file (${v1} → ${v2})`);
  // the change marks alone: without a main branch they are unknown (ok false, no marks) — and the version grows
  git("branch", "-m", "main", "trunk");
  let g3;
  try {
    await indexed();
    g3 = (await route("graph")).body;
  } finally { git("branch", "-m", "trunk", "main"); }
  assert.deepEqual(g3.changed, { base: null, ok: false }, "no main branch: the marks are unknown");
  assert.equal(byName(g3, "render").change, undefined, "no mark from an unknown base");
  assert.equal(byName(g3, "helper").change, "new", "an untracked file stays new");
  assert.ok(g3.version > v2, `the version grows when only the change marks change (${v2} → ${g3.version})`);
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore + 1, "the change marks cost no outline");
});

test("(6) paused while an agent works in the instance, then ready", async () => {
  let busy = true;
  setCodemapBusy((target) => busy && target.projectId === "p1");
  try {
    const outlinesBefore = count("textDocument/documentSymbol");
    write("tool.py", `${TOOL}# more\n`);
    const paused = new Promise((resolve) => { const off = onCodemapState((e) => { if (e.state === "paused") { off(); resolve(e); } }); });
    await route("status");
    const e = await paused;
    assert.deepEqual(e, { key: "p1/main", state: "paused", reason: "agent" });
    const s = (await route("status")).body;
    assert.equal(s.state, "paused");
    assert.equal(s.reason, "agent");
    assert.equal(count("textDocument/documentSymbol"), outlinesBefore, "nothing indexed while the agent works");
    busy = false;
    await codemapSettled(TARGET);
    assert.equal(count("textDocument/documentSymbol"), outlinesBefore + 1, "indexed after the agent");
    const again = (await route("status")).body;
    await codemapSettled(TARGET);
    assert.notEqual(again.state, "paused", "not paused without the agent");
  } finally { setCodemapBusy(null); }
});

test("(7) layout get/set, cap, invalid entries; switch body required; workspace level and unknown action", async () => {
  assert.deepEqual((await route("layout", { get: true })).body, { positions: {} });
  const set = await route("layout", { set: { positions: { "src": { x: 1, y: 2.25 }, "src/api.ts#listItems@2": { x: -5, y: 7 }, bad: { x: "1", y: 2 } }, last: "src" } });
  assert.equal(set.status, 200);
  assert.deepEqual(set.body, { positions: { src: { x: 1, y: 2.3 }, "src/api.ts#listItems@2": { x: -5, y: 7 } }, last: "src" });
  assert.deepEqual((await route("layout", { get: true })).body, set.body);
  assert.deepEqual(JSON.parse(store.getSetting("codemap.p1", "")), set.body, "stored per project");
  const onlyLast = await route("layout", { set: { last: "src/api.ts" } });
  assert.deepEqual(onlyLast.body.positions, set.body.positions, "positions stay when only `last` is set");
  const many = Object.fromEntries(Array.from({ length: LAYOUT_MAX + 3 }, (_, i) => [`n${i}`, { x: i, y: i }]));
  const capped = await route("layout", { set: { positions: many } });
  assert.equal(capped.body.clipped, true, "clipped");
  assert.equal(Object.keys(capped.body.positions).length, LAYOUT_MAX);
  assert.equal((await route("layout", {})).status, 400, "neither get nor set");
  const ws = await route("status", {}, { workspaceId: "w1" });
  assert.equal(ws.status, 400, "the workspace level has no code map");
  assert.equal((await route("nothing")).status, 404);
});

test("(8) source heuristics", () => {
  assert.deepEqual([...exportedNames("function a() {}\nfunction b() {}\nexport { a, b as c };\n", "typescript")], ["a", "b"]);
  assert.deepEqual([...exportedNames("module.exports = { x, y: z };\nexports.w = w;\n", "javascript")].sort(), ["w", "x", "z"]);
  assert.deepEqual([...exportedNames("// export { hidden }\n", "typescript")], [], "a comment exports nothing");
  assert.equal(declaredExported("export async function f() {"), true);
  assert.equal(declaredExported("async function f() {"), false);
  assert.equal(looksLikeFunction("const f = async (a, b) => {", "f"), true);
  assert.equal(looksLikeFunction("const g = x => x", "g"), true);
  assert.equal(looksLikeFunction("const n = 3;", "n"), false);
  assert.deepEqual(httpCalls(`fetch("/api/a");\nfetch("/api/b", { method: "POST" });\napi(\`/api/c?x=1\`);\nfetch(\`/api/\${id}\`);\nfetch("/api/d/" + id);\naxios.delete("/api/e");\napp.get("/api/f", h);\n// fetch("/api/g")\n`, "typescript").map(({ offset, ...h }) => h),
    [{ path: "/api/a", method: "GET" }, { path: "/api/b", method: "POST" }, { path: "/api/c" }, { path: "/api/e", method: "DELETE" }]);
  assert.deepEqual(routeDeclarations(`router.post("/x/:id", save);\napp.all("/y", (req, res) => {});\nfoo.get("/z", h);\n`, "javascript").map(({ offset, ...r }) => r),
    [{ path: "/x/:id", method: "POST", handler: "save" }, { path: "/y" }]);
  assert.deepEqual(routeDeclarations(['@app.get("/items/{id}")', "async def read_item(id):", "    pass", '@bp.route("/f", methods=["POST"])', "def flask_f():", "    pass", ""].join("\n"), "python").map(({ offset, ...r }) => r),
    [{ path: "/items/{id}", method: "GET", handler: "read_item" }, { path: "/f", method: "POST", handler: "flask_f" }]);
  assert.deepEqual(routeDeclarations(`if (p === "/api/runs/active" && m === "GET") {}\n`, "javascript").map(({ offset, ...r }) => r), [{ path: "/api/runs/active", method: "GET" }], "cbase's own style");
  assert.deepEqual(routeDeclarations(`export async function GET() {}\nexport const POST = async () => {};\n`, "typescript", "web/app/api/items/[id]/route.ts").map(({ offset, ...r }) => r),
    [{ path: "/api/items/[id]", method: "GET", handler: "GET" }, { path: "/api/items/[id]", method: "POST", handler: "POST" }]);
  assert.equal(routeMatches({ path: "/api/items/[id]", method: "GET" }, { path: "/api/items/7", method: "GET" }), true);
  assert.equal(routeMatches({ path: "/api/items/:id" }, { path: "/api/items/7", method: "PUT" }), true, "a route without method takes any");
  assert.equal(routeMatches({ path: "/api/items/:id", method: "GET" }, { path: "/api/items/7", method: "POST" }), false);
  assert.equal(routeMatches({ path: "/api/items" }, { path: "/api/items/7" }), false);
  assert.deepEqual(passedNames(`run(handler);\nx.on("e", cb, 3);\nfunction f(a, b) {}\nclass K { m(a) { return a; } }\nconst g = (p) => p;\nfoo("handler");\n`, "typescript").map((p) => p.name), ["handler", "cb"]);
  assert.equal(languageOfPath("a/b.tsx"), "typescript");
  assert.equal(languageOfPath("a/b.cjs"), "javascript");
  assert.equal(languageOfPath("types.d.ts"), null);
  assert.equal(languageOfPath("x.go"), null);
  for (const p of ["test/a.ts", "src/__tests__/a.js", "a.test.ts", "b.spec.jsx", "pkg/test_x.py", "pkg/x_test.py"]) assert.equal(isTestPath(p), true, p);
  for (const p of ["src/testing.ts", "latest.py", "contest/a.ts"]) assert.equal(isTestPath(p), false, p);
  for (const p of ["dist/a.js", "web/.next/x.js", "a.min.js", "coverage/x.js", "build/y.py", "out/z.js"]) assert.equal(isGeneratedPath(p), true, p);
  assert.equal(isGeneratedPath("src/builder.ts"), false);
  assert.equal(isGeneratedText("/* eslint-disable */\n// Code generated by protoc. DO NOT EDIT.\n"), true);
  assert.equal(isGeneratedText("export const x = 1;\n"), false);
});

test("(9) parseDiff and markOf", () => {
  const files = parseDiff([
    "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -3 +3 @@", "-x", "+y", "@@ -10,0 +11,3 @@", "+a", "+b", "+c", "@@ -20,2 +22,0 @@", "-d", "-e",
    "diff --git a/n.ts b/n.ts", "new file mode 100644", "--- /dev/null", "+++ b/n.ts", "@@ -0,0 +1,2 @@", "+1", "+2",
    "diff --git a/gone.ts b/gone.ts", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-z",
  ].join("\n"));
  assert.deepEqual(files, { "a.ts": { hunks: [{ start: 3, count: 1, oldCount: 1 }, { start: 11, count: 3, oldCount: 0 }, { start: 22, count: 0, oldCount: 2 }] }, "n.ts": { new: true } });
  const fn = (a, b) => ({ start: { line: a, character: 0 }, end: { line: b, character: 1 } });
  assert.equal(markOf(fn(0, 5), files["a.ts"]), "changed", "line 3 (0-based 2) changed");
  assert.equal(markOf(fn(10, 12), files["a.ts"]), "new", "lines 11–13 are a pure addition");
  assert.equal(markOf(fn(8, 12), files["a.ts"]), "changed", "partly added");
  assert.equal(markOf(fn(10, 13), files["a.ts"]), "new", "the slide: all but the last line added");
  assert.equal(markOf(fn(9, 12), files["a.ts"]), "new", "the slide: all but the first line added");
  assert.equal(markOf(fn(10, 14), files["a.ts"]), "changed", "more than one line beyond the addition");
  assert.equal(markOf(fn(0, 4), { hunks: [{ start: 2, count: 4, oldCount: 1 }] }), "changed", "a replaced line inside");
  assert.equal(markOf(fn(2, 4), { hunks: [{ start: 2, count: 4, oldCount: 1 }] }), "new", "the lines after the replaced one are added");
  assert.equal(markOf(fn(21, 25), files["a.ts"]), "changed", "a deletion after line 22 touches it");
  assert.equal(markOf(fn(30, 40), files["a.ts"]), undefined);
  assert.equal(markOf(fn(0, 1), files["n.ts"]), "new");
  assert.equal(markOf(fn(0, 1), undefined), undefined);
});
