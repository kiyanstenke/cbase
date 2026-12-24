// The code map's index (server/backend/electron/server/codemap/) against the FAKE language server (test/fake-lsp.mjs, scenario
// keys `symbols`, `outgoing`, `symbolError`, `outgoingError`), driven through the real route `POST …/lsp/codemap/<status|graph|
// layout>` of devtools/code-route.js on the project level (lspTargetFor without a file), in a real git repo. Contract "Fassung 2"
// of the spec (ids without a line, sites with `end`, layout `patch`, `status.languages`, no flicker):
//   (1) graph shape: files with language, functions with id/kind/exported/lines/detail, call edges (also across files) with sites
//       `{ line, character, end }`, external calls with `where`; generated files (by path and by marker) and ignored files absent
//   (2) tests hidden unless `tests: true`
//   (3) change marks against the merge base with main: committed + uncommitted changes, untracked = new; `changed.base`
//   (4) HTTP bridge (fetch("/api/items") → express route handler, kind "route") and callback edge with its site
//   (5) the cache: after a "restart" no read and no language-server call for unchanged files, and no "indexing" (no flicker); a
//       touched file is read but costs no outline; a changed file is indexed again and `version` grows; the change marks alone
//       move the version too
//   (6) paused while an agent works in the instance (busy setter), then ready
//   (7) layout get/set/patch: a NEW key the graph does not know is not taken (`e:<function id>` of the entry-points view is known), `null` deletes, the cap keeps the newest writes; a body
//       without get/set/patch => 400; the workspace level => 400; an unknown action => 404
//   (7b) the stored layout survives a graph that knows less: opening a level in a copy whose index has just begun (or whose files are
//       others) writes `last` and leaves every position of the project. Counter-test: the stored keys not kept in `finish` => red
//   (8) source heuristics: exports, arrow functions (an opened list only with a later `) =>`, never Python), client calls (`api`
//       is a client), route styles, route matching, callbacks, imported names, the generated marker only in a comment line
//   (9) parseDiff (header lines only before the first @@) and markOf (pure additions, the slide, replaced lines)
//   (10) ids: no line, `~2` for duplicates in source order, stable when a line is inserted above
//   (11) graph: an express route without a handler name has no handler; cbase's own style takes the enclosing function
//   (12) a cross-file edge after only the callee's file changed (the stale position lands in another function: resolved by name)
//   (13) documents: the index closes what it opened and never replaces (nor closes) an editor buffer
//   (14) a failed file backs off; the same failure again moves no version; a failed call of one function keeps the functions
//   (15) a file deleted between stamp and read leaves no entry; the not-wanted stop indexes nothing
//   (16) one language without a service: its files are skipped, the others indexed, the graph stays; none at all => unavailable
//   (17) client calls with a base URL (`${RAG_URL}/x` template, `BASE + "/x"`, `new URL(...)` also through a variable and
//        `.toString()`/`.href`, axios), path params as "*", an absolute URL by its path; a base alone or a later variable no call
//   (18) full route paths through mounts: FastAPI `include_router(prefix=)` nested across three files through relative and
//        absolute imports, `APIRouter(prefix=)`; Express `app.use("/p", require(...))`, `router.use` nested, default and named
//        imports, a router mounted twice; Flask `register_blueprint(url_prefix=)` (replaces the own) and `Blueprint(url_prefix=)`
//   (19) matching: exact before suffix, suffix only for a base-URL call and on segment boundaries, the most literal suffix wins,
//        a tie keeps all, method mismatch => none, params `{id}` `:id` `<id>` `[id]`, "*" in the call
//   (20) cross-repo bridges (Next.js frontend → FastAPI, Express (a tie: both), Flask) in the pure graph and through the route over
//        four real repos; a linked worktree of a listed repo and a repo in the top-level `worktrees/` folder are not in the files
//   (21) entry points (spec Fassung 3, N2): Python `__main__` block calls only, JS program marks (shebang, require.main) and
//        top-level calls outside the function ranges, schedulers and queues (cron, setInterval, Worker, process, websocket
//        connection; Celery/startup decorators, add_job, schedule.every…do), FastAPI websocket = route "WS", package.json
//        bin/scripts and pyproject scripts, the graph's `entries` (routes, programs by manifest and by guard, names resolved
//        like callbacks, a file nobody runs is no program); through the real route: the scan reads a pyproject manifest
//   (22) syntax-tree HTTP facts and clients.js: FastAPI decorators over several lines with an empty path, add_api_route; a Python
//        client bound by `async with … as conn` and by `self.backend = httpx.Client(…)`, `%`/`.format`, a one-`return` path helper,
//        a module constant after its use; wrappers: a method wrapper (`self` shifted) whose callers carry the bridge, a wrapper of a
//        wrapper carrying the method, the caller's call edge picking among two of one name, imported constants (in front = a base,
//        at the end resolved), a name-only guess giving way; no bridge from a wrapper itself, a caller of a plain endpoint
//        function, a glued unused wrapper, across languages or on another object (`conn.request`, `super().request`)
//   (23) a call of a class (spec Fassung 6): an own constructor (not the base's), one inherited from a base class of the project,
//        one tsserver reports directly; a dataclass and a class with a base outside the project lead to the class itself
//        (`constructs`, `classes` with the place of the name). Counter-tests, each red alone: no inherited constructor · the base's
//        before the own one · class calls dropped · Python bases not read · classes not stored in the entry.
//   (24) structure facts (spec Fassung 7): functions bound through a wrapper, over several lines, generic in TSX — not a value
//        call; Next.js aliases (`export const GET = forward`, `export { h as POST }`); the module level as a node with its calls,
//        handed-on functions and imports; servers from Dockerfile/compose/Procfile and `uvicorn.run("m:app")`; pages, framework
//        hooks (middleware, exception handler, lifespan, Depends, app.use), agent tools (`tools=[…]`, `@tool`, registry
//        decorators); nested functions, `self.m` handed on, validators and dunders hung on the constructor. Counter-tests, each red
//        alone: wrappers not read · aliases not followed · no module node · served module ignored · no pages · no hooks · no
//        tools · no registries · nested not hung · selfRefs dropped · implicit members dropped · container files not manifests ·
//        pages or middleware without a next.config · a registry matched by name project-wide · a registry of any arity · an option
//        value with a colon · a compose block scalar · `-m pip` as a program · the module node sized by lines or cut short · a
//        served named program twice.
//   (25) Fassung 8: anonymous callbacks on the module level are functions (their calls from the definitions of their call sites,
//       one language-server request each), an inline route handler, MCP `tool`/`registerTool`/`setRequestHandler` and `app.use`
//       with an inline function; decorator routes of a controller class under the app's global prefix, `nest start` and build
//       output mapped to the source; `index.html`, a file that mounts the UI, Expo's App, a JSX attribute, a dispatch table;
//       Next.js under `src/`; `Class.method` names; workspace packages without node_modules through `export *`; Alembic
//       revisions; Python import chains through packages and submodule loaders — each with a sabotage that turns it red
// Counter-tests (ONE sabotage each, this file run, then restored byte-exactly — sha256 before/after; all seen red):
//   graph.js `if (c.external)` → false => (1) · index.js scan without the isGeneratedPath skip => (1) · indexQueue without the
//   isGeneratedText branch => (1) · extract.js site without `end` => (1) · graph.js `(tests || !e.test)` → true => (2) ·
//   changes.js markOf without the "new" return => (3)(9) · the rescan without force, with the touched-only shortcut, without its
//   route, lost during a pass or never ending => (5b) · the base ignored per mode, a ref read as an option or "..", a refused set
//   still stored, a new base waiting for the next scan => (5c) · no branch per repo, or not in the graph => (3)(5) · changesOf without the untracked marks => (3) · graph.js bridge
//   matching dropped => (4) · callback loop dropped => (4) · scan stamp comparison → false => (5) · indexQueue sha256 shortcut →
//   false => (5) · the result comparison before bump dropped (always no bump) => (5)(14) · the change-marks bump dropped => (5) ·
//   pass sets "indexing" unconditionally => (5)(16) · yieldToAgent without the busy loop => (6) · layout prune dropped,
//   `null` not deleting, patched keys not moved to the end, cap never clipping => (7) each · code-route.js without the
//   `opts.projectId` check => (7) · classify.js marker outside comment lines => (8) · looksLikeFunction `= (` without the
//   following `) =>` => (8) · without the Python exclusion => (8) · `api` back in ROUTE_RECEIVER => (8) · parseDiff `+++` outside
//   the header => (9) · extract.js without the `~n` suffix => (10) · without the source-order sort => (10) · graph.js enclosing
//   fallback for every route => (11) · graph.js without the name check of the position hit => (12) · lsp/actions.js
//   indexReading without closing its own document => (13) · replacing a buffer document => (13) · a failed file without the
//   back-off (`retryFrom` far in the past) => (14) · a failed call failing the whole file => (14) · a vanished file stored as an
//   entry => (15) · the not-wanted check ignored => (15) · LspNot not handled per language => (16) · "unavailable" as soon as ONE
//   language is down => (16) · http.js base flag dropped => (17)(20) · `new URL` not followed => (17)(20) · `.toString()`/`.href`
//   not stripped => (17)(20) · a non-literal segment kept as text => (17) · mounts.js mount prefix dropped => (18)(20) · only one
//   mount level => (18)(20) · the router's own prefix ignored => (18)(20) · Express `use` not read => (18)(20) · Flask replace
//   ignored => (18)(20) · Blueprint keyword `prefix` instead of `url_prefix` => (18)(20) · suffix matching off => (19)(20) · ties
//   dropped => (19)(20) · suffix counted as exact => (19) · a higher score not replacing => (19) · method check dropped =>
//   (19)(20) · no params => (19) · suffix for every call => (19) · files.js worktrees-folder rule dropped => (20) · common-dir
//   rule dropped => (20) · graph.js without routePaths => (20) · extract.js without mounts => (18)(20) · without `base` => (20) ·
//   without `receiver` => (18)(20) · graph.js programs by guard dropped => (21) · entries.js top-level calls without the range
//   check => (21) · index.js manifests not read => (20) · http.js websocket without "WS" => (21) · graph.js entry names without the
//   exported fallback => (21) · Python on_event without the startup check => (21) · graphKeys without `e:` => (7) · after the review: the one-line guard tail
//   dropped => (21) · mainGuard read on `code` (strings kept) => (21) · setInterval inside functions kept => (21) · `.process` without
//   the queue receiver => (21) · graph.js without `alts` => (21) · the decorator over several lines not read => (21). The anchors of the older counter-tests were checked after the move to http.js.
//   (22), each red alone: syntax.js empty route path refused · Python `self` not shifted · with-as client not bound · `self.x`
//   client not bound · one-return helpers not followed · f-string holes unknown · `%` ignored · `.format` ignored · parameters
//   unknown · imported names unknown · module constant after its use ignored · a leading constant kept as text · add_api_route
//   ignored · clients.js a path never carrying · no wrappers of wrappers · across languages · the name fallback on any receiver ·
//   a glued wrapper keeping its own call · a caller of a plain function bridged · a guess not giving way · the call edge not
//   picking · an imported constant not a base · graph.js without resolveClients (also (4)(11)(20)) · no alt after a leading constant.
//   (22b) after the review: a same-file constant in front keeps its text (the rest only as `alt`, matched when the full path meets
//   nothing), a name-only guess with a parameter gives way, `request<T>(…)`, `as const`, a long `+` chain, an imported constant
//   handed to a wrapper, a path value in an id slot, a class attribute, a comment between operands, `this.p()` of the caller's
//   class, `?.`, an anonymous function, only path-like constants kept. Each red alone: alt before the full path · a guessed
//   candidate not giving way · generics kept in the callee · `as const` unknown · an anonymous function named by its text · the
//   `+` chain spending depth · ref arguments not forwarded · an id slot carrying · a class attribute a module constant · comments
//   as operands · the method of another class · every string a constant · `?.` kept · mounts.js without jsModule in routePaths.
//
// Run (from the repo root): node --test --test-timeout=120000 server/backend/test/codemap.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as store from "../electron/server/store.js";
import { setLspTable } from "../electron/server/lsp/table.js";
import { endAllSessions } from "../electron/server/lsp/sessions.js";
import { codeRoute } from "../electron/server/devtools/code-route.js";
import { lspEditorResponse } from "../electron/server/lsp/routes.js";
import { CACHE_SCHEMA, LAYOUT_MAX, codemapLayout, codemapReads, codemapSettled, forgetCodemaps, onCodemapState, setCodemapBusy, setCodemapSeams } from "../electron/server/codemap/index.js";
import { declaredExported, exportedNames, importedNames, looksLikeFunction, passedNames } from "../electron/server/codemap/source.js";
import { httpCalls, matchRoutes, mountFacts, routeDeclarations, routeMatches } from "../electron/server/codemap/http.js";
import { factsOf } from "../electron/server/codemap/syntax.js";
import { routePaths } from "../electron/server/codemap/mounts.js";
import { callbackSites, functionsOf, siteCall, sourceFacts } from "../electron/server/codemap/extract.js";
import { buildGraph } from "../electron/server/codemap/graph.js";
import { entryFacts, isManifest, packageOf, programsOf } from "../electron/server/codemap/entries.js";
import { structureOf } from "../electron/server/codemap/structure.js";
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

let scenarioExtra = {};
function scenario(clientText, apiText = API) {
  const s = {
    api: ["listItems", ...(apiText.includes("function extra") ? ["extra"] : []), "loadItems"].map((n) => fnSym(apiText, n)),
    client: ["showItems", "render", ...(clientText.includes("refresh") ? ["refresh"] : [])].map((n) => fnSym(clientText, n)),
    tool: [fnSym(TOOL, "helper"), fnSym(TOOL, "_inner")],
    test: [fnSym(TEST, "testShow")],
  };
  const call = (rel, sym, text, needle) => ({ path: abs(rel), name: sym.name, range: sym.range, selectionRange: sym.selectionRange, fromRanges: [span(at(text, needle), needle.length)] });
  fs.writeFileSync(SCENARIO, JSON.stringify({
    symbols: { [abs("src/api.ts")]: s.api, [abs("src/client.ts")]: s.client, [abs("tool.py")]: s.tool, [abs("test/client.test.ts")]: s.test, [abs("src/gen.ts")]: [fnSym("function genned() {\n}", "genned")] },
    outgoing: {
      [selKey("src/api.ts", s.api[0])]: [call("src/api.ts", s.api.at(-1), apiText, "loadItems()")],
      // showItems → render (same file) and → loadItems (another file: the stored position ages when only api.ts changes)
      [selKey("src/client.ts", s.client[0])]: [call("src/client.ts", s.client[1], clientText, "render("), call("src/api.ts", s.api.at(-1), clientText, "fetch")],
      [selKey("src/client.ts", s.client[1])]: [{ path: LIB, name: "log", range: span({ line: 10, character: 2 }, 3), fromRanges: [span(at(clientText, "log("), 3)] }],
      [selKey("tool.py", s.tool[0])]: [call("tool.py", s.tool[1], TOOL, "_inner()")],
      [selKey("test/client.test.ts", s.test[0])]: [call("src/client.ts", s.client[0], TEST, "showItems();")],
    },
    ...scenarioExtra,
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
async function route(action, body = {}, opts = { projectId: "p1" }, dir = project) {
  const req = new PassThrough();
  req.method = "POST";
  req.headers = { "content-type": "application/json" };
  req.end(JSON.stringify(body));
  const res = stubResponse();
  const sub = `/lsp/codemap/${action}`;
  await codeRoute(dir, sub, "POST", req, res, new URL(`http://x/api/projects/${opts.projectId || "p1"}${sub}`), opts);
  return { status: res.status, body: res.json };
}
const TARGET = { projectId: "p1", instance: null };
async function indexed(dir = project, projectId = "p1") {
  const target = { projectId, instance: null };
  const s = await route("status", {}, { projectId }, dir);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  await codemapSettled(target);
  const after = await route("status", {}, { projectId }, dir); // a second status with rescanMs 0 rescans — settle that pass too
  await codemapSettled(target);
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
  assert.deepEqual({ ...li, change: undefined }, { id: "src/api.ts#listItems", file: "src/api.ts", name: "listItems", kind: "route", exported: true,
    start: { line: 2, character: 0 }, end: { line: 4, character: 1 }, selection: { line: 2, character: 16 }, lines: 3, detail: "listItems(…)", change: undefined });
  assert.equal(byName(g, "loadItems").exported, false);
  assert.equal(byName(g, "helper").exported, true, "a Python function without a leading underscore is public");
  assert.equal(byName(g, "_inner").exported, false);
  assert.deepEqual(g.files.find((f) => f.path === "src/client.ts").functions, ["src/client.ts#showItems", "src/client.ts#render", "src/client.ts#refresh"]);
  const call = g.edges.find((e) => e.kind === "call" && e.from === "src/api.ts#listItems");
  assert.deepEqual(call, { from: "src/api.ts#listItems", to: "src/api.ts#loadItems", kind: "call", sites: [{ line: 3, character: 11, end: { line: 3, character: 22 } }] }, "sites with end");
  assert.deepEqual(g.edges.find((e) => e.from === "src/client.ts#showItems" && e.to === "src/api.ts#loadItems"), { from: "src/client.ts#showItems", to: "src/api.ts#loadItems", kind: "call", sites: [{ line: 1, character: 18, end: { line: 1, character: 23 } }] }, "the cross-file edge");
  assert.ok(g.edges.some((e) => e.kind === "call" && e.from === "tool.py#helper" && e.to === "tool.py#_inner"), "the Python call edge");
  assert.deepEqual(g.external, [{ from: "src/client.ts#render", name: "log", where: "typescript", sites: [{ line: 6, character: 10, end: { line: 6, character: 13 } }] }], "external call");
  assert.ok(!g.edges.some((e) => e.to.includes("lib.dom")), "an external call never becomes an edge");
});

test("(2) tests are hidden unless `tests: true`", async () => {
  assert.ok(!first.files.some((f) => f.test), "a test file without tests: true");
  assert.ok(!first.functions.some((f) => f.name === "testShow"));
  const g = (await route("graph", { tests: true })).body;
  assert.deepEqual(g.files.find((f) => f.path === "test/client.test.ts"), { path: "test/client.test.ts", language: "typescript", test: true, functions: ["test/client.test.ts#testShow"] });
  assert.ok(g.edges.some((e) => e.from === "test/client.test.ts#testShow" && e.to === "src/client.ts#showItems" && e.kind === "call"));
  assert.equal((await route("graph", { tests: "yes" })).status, 400, "`tests` must be a boolean");
});

test("(3) change marks against the branch-off point from main", async () => {
  const g = first;
  assert.equal(g.changed.ok, true, JSON.stringify(g.changed));
  assert.equal(g.changed.base, "main");
  assert.match(g.changed.sha, /^[0-9a-f]{40}$/);
  assert.equal(g.changed.sha, git("rev-parse", "main").trim());
  assert.deepEqual(g.changed.branches, { "": "feature" }, "the branch the repo stands on (the label of its band)");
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
  assert.deepEqual(g.bridges, [{ from: "src/client.ts#showItems", to: "src/api.ts#listItems", method: "GET", path: "/api/items" }], "bridge");
  const cb = g.edges.filter((e) => e.kind === "callback" && !e.from.endsWith("#<module>"));
  assert.ok(g.edges.some((e) => e.from === "src/api.ts#<module>" && e.to === "src/api.ts#listItems" && e.kind === "callback"), "the module level hands the handler to the router (Fassung 7)");
  assert.deepEqual(cb, [{ from: "src/client.ts#showItems", to: "src/client.ts#refresh", kind: "callback", sites: [{ line: 3, character: 13, end: { line: 3, character: 20 } }] }], "callback");
});

test("(5) the cache: no language-server call for unchanged files after a restart; a changed file again, version grows", async (t) => {
  const outlinesBefore = count("textDocument/documentSymbol");
  const callsBefore = count("callHierarchy/outgoingCalls");
  const readsBefore = codemapReads();
  const version = first.version;
  forgetCodemaps(); // as after a restart: the cache file stays
  const seen = [];
  const off = onCodemapState((e) => seen.push(e.state));
  try { await indexed(); } finally { off(); }
  assert.ok(!seen.includes("indexing"), `a rescan without changed files stays "ready" — no flicker (${seen.join(", ")})`);
  assert.equal((await route("status")).body.state, "ready");
  await codemapSettled(TARGET);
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
  assert.deepEqual(g3.changed, { base: null, ok: false, branches: { "": "feature" }, kind: "auto" }, "no main branch: the marks are unknown, the branch stays");
  assert.equal(byName(g3, "render").change, undefined, "no mark from an unknown base");
  assert.equal(byName(g3, "helper").change, "new", "an untracked file stays new");
  assert.ok(g3.version > v2, `the version grows when only the change marks change (${v2} → ${g3.version})`);
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore + 1, "the change marks cost no outline");
});

test("(5b) rescan: every code file is indexed again although nothing changed; asked during a pass it runs right after", { timeout: 60_000 }, async () => {
  await indexed();
  const before = outlines().length;
  const g0 = (await route("graph")).body;
  const files = [...new Set(g0.functions.map((f) => f.file))].sort();
  const r = await route("rescan");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(["indexing", "ready"].includes(r.body.state), r.body.state);
  await codemapSettled(TARGET);
  const again = [...new Set(outlines().slice(before))].sort();
  for (const f of files) assert.ok(again.includes(f), `${f} asked again (${again.join(", ")})`);
  const g1 = (await route("graph")).body;
  assert.equal(g1.functions.length, g0.functions.length, "the same facts after the rescan");
  // a second rescan while one runs: the running pass ends, then every file once more
  const mid = outlines().length;
  await route("rescan");
  await route("rescan");
  await codemapSettled(TARGET);
  await codemapSettled(TARGET);
  const twice = outlines().slice(mid);
  for (const f of files) assert.ok(twice.includes(f), `${f} asked by the queued rescan`);
  // a plain status after it asks nothing new
  const calm = outlines().length;
  await indexed();
  assert.equal(outlines().length, calm, "a plain pass after a rescan reads no outline");
});

test("(5c) the base of the change marks: per project, auto | head | ref; a bad ref is refused or unknown, never an option", async () => {
  const marks = (g) => ["render", "showItems", "helper"].map((n) => byName(g, n).change);
  const use = async (set) => { const r = await route("base", { set }); await indexed(); return r; };
  try {
    assert.deepEqual((await route("base", { get: true })).body, { kind: "auto" }, "auto by default");
    let r = await use({ kind: "head" });
    assert.deepEqual(r.body, { kind: "head" });
    let g = (await route("graph")).body;
    assert.deepEqual([g.changed.kind, g.changed.base, g.changed.ok], ["head", "HEAD", true]);
    assert.deepEqual(marks(g), [undefined, "changed", "new"], "head: only the uncommitted work and the untracked file");
    assert.deepEqual((await route("base", { get: true })).body, { kind: "head" }, "kept");
    await use({ kind: "ref", ref: "main" });
    g = (await route("graph")).body;
    assert.deepEqual([g.changed.kind, g.changed.ref, g.changed.base, g.changed.ok], ["ref", "main", "main", true]);
    assert.deepEqual(marks(g), ["changed", "changed", "new"], "ref main: everything since the branch-off point, like auto");
    await use({ kind: "ref", ref: "feature" });
    g = (await route("graph")).body;
    assert.deepEqual(marks(g), [undefined, "changed", "new"], "ref of the branch itself: its tip is the branch-off point");
    await use({ kind: "ref", ref: "nope" });
    g = (await route("graph")).body;
    assert.deepEqual([g.changed.ok, byName(g, "render").change], [false, undefined], "an unknown ref: unknown, no marks");
    assert.deepEqual(g.changed.branches, { "": "feature" }, "the branch stays known");
    for (const bad of [{ kind: "ref", ref: "--output=/tmp/x" }, { kind: "ref", ref: "-p" }, { kind: "ref", ref: "main..feature" }, { kind: "ref" }, { kind: "weird" }, null]) {
      const x = await route("base", { set: bad });
      assert.equal(x.status, 400, `refused: ${JSON.stringify(bad)}`);
    }
    assert.deepEqual((await route("base", { get: true })).body, { kind: "ref", ref: "nope" }, "a refused set changes nothing");
    // a new base recomputes at once, without waiting for the next scan — also when it comes during a running pass
    setCodemapSeams({ rescanMs: 3_600_000 });
    try {
      await route("base", { set: { kind: "head" } });
      await codemapSettled(TARGET);
      assert.deepEqual(marks((await route("graph")).body), [undefined, "changed", "new"], "recomputed without a scan being due");
      // hold a pass AFTER it read the base (the agent pause sits between scan and index), then change the base
      const paused = new Promise((res) => { const off = onCodemapState((e) => { if (e.state === "paused") { off(); res(); } }); });
      setCodemapBusy(() => true);
      try {
        await route("rescan");
        await paused;
        await route("base", { set: { kind: "ref", ref: "main" } });
      } finally { setCodemapBusy(null); }
      await codemapSettled(TARGET);
      await codemapSettled(TARGET);
      g = (await route("graph")).body;
      assert.deepEqual([g.changed.ref, marks(g)], ["main", ["changed", "changed", "new"]], "a base set during a pass is applied right after it");
    } finally { setCodemapSeams({ rescanMs: 0 }); }
  } finally { await use({ kind: "auto" }); }
  const g = (await route("graph")).body;
  assert.deepEqual([g.changed.kind, g.changed.base, marks(g)], ["auto", "main", ["changed", "changed", "new"]], "back to auto");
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

test("(7) layout get/set/patch: pruning of unknown keys, null deletes, the cap keeps the newest; switch body; workspace level", async () => {
  assert.deepEqual((await route("layout", { get: true })).body, { positions: {} });
  const set = await route("layout", { set: { positions: { "src": { x: 1, y: 2.25 }, "src/api.ts#listItems": { x: -5, y: 7 }, "src/api.ts#listItems@2": { x: 0, y: 0 }, "gone/folder": { x: 3, y: 3 }, bad: { x: "1", y: 2 } }, last: "src" } });
  assert.equal(set.status, 200);
  assert.deepEqual(set.body, { positions: { src: { x: 1, y: 2.3 }, "src/api.ts#listItems": { x: -5, y: 7 } }, last: "src" }, "keys the graph does not know are pruned");
  assert.deepEqual((await route("layout", { get: true })).body, set.body);
  assert.deepEqual(JSON.parse(store.getSetting("codemap.p1", "")), set.body, "stored per project");
  const onlyLast = await route("layout", { set: { last: "src/api.ts" } });
  assert.deepEqual(onlyLast.body.positions, set.body.positions, "positions stay when only `last` is set");
  // patch: merge, null deletes, unknown keys pruned, `last` kept
  const patched = await route("layout", { patch: { positions: { "src/client.ts": { x: 9, y: 9 }, src: null, "nowhere.ts": { x: 1, y: 1 } } } });
  assert.deepEqual(patched.body, { positions: { "src/api.ts#listItems": { x: -5, y: 7 }, "src/client.ts": { x: 9, y: 9 } }, last: "src/api.ts" }, "patch");
  // the cap keeps the newest writes: re-writing an old key moves it to the end
  setCodemapSeams({ layoutMax: 2 });
  try {
    const capped = await route("layout", { patch: { positions: { "tool.py": { x: 1, y: 1 }, "src/api.ts#listItems": { x: 2, y: 2 } } } });
    assert.equal(capped.body.clipped, true, "clipped");
    assert.deepEqual(Object.keys(capped.body.positions), ["tool.py", "src/api.ts#listItems"], "the oldest write fell");
  } finally { setCodemapSeams({ layoutMax: LAYOUT_MAX }); }
  // the entry-points view stores its own positions as `e:<function id>`; an unknown one is pruned
  const ev = await route("layout", { patch: { positions: { "e:src/api.ts#listItems": { x: 4, y: 4 }, "e:src/nowhere.ts#x": { x: 1, y: 1 } } } });
  assert.deepEqual([ev.body.positions["e:src/api.ts#listItems"], ev.body.positions["e:src/nowhere.ts#x"]], [{ x: 4, y: 4 }, undefined], "e: keys of known functions stay");
  assert.equal((await route("layout", {})).status, 400, "neither get, set nor patch");
  const ws = await route("status", {}, { workspaceId: "w1" });
  assert.equal(ws.status, 400, "the workspace level has no code map");
  assert.equal((await route("nothing")).status, 404);
});

test("(7b) the project's layout survives an instance whose graph knows less", () => {
  const main = { ...TARGET, projectId: "p7b" }, copy = { ...main, instance: { projectId: "p7b", instance: "copy-k1" } };
  const index = (name, files) => fs.writeFileSync(path.join(cache, `p7b-${name}.json`), JSON.stringify({ schema: CACHE_SCHEMA, version: 1, files, changes: null, clipped: false }));
  const file = (rel) => ({ language: "typescript", sha: rel, functions: [{ id: `${rel}#f`, name: "f", kind: "function", start: { line: 0 }, end: { line: 1 } }] });
  index("main", { "src/a.ts": file("src/a.ts"), "src/b.ts": file("src/b.ts") });
  index("copy-k1", { "README.md": { language: null, test: false } }); // the copy's first index: one file so far
  const positions = { "src/a.ts": { x: 1, y: 1 }, "src/a.ts#f": { x: 2, y: 2 }, "src/b.ts": { x: 3, y: 3 } };
  assert.deepEqual(codemapLayout(main, { patch: { positions } }).body.positions, positions);
  codemapLayout(copy, { patch: { last: "" } }); // what the web sends when a level is opened
  codemapLayout(copy, { patch: { positions: { "src/a.ts": { x: 5, y: 5 }, "never/seen.ts": { x: 1, y: 1 } } } });
  assert.deepEqual(codemapLayout(main, { get: true }).body.positions, { ...positions, "src/a.ts": { x: 5, y: 5 } }, "every arranged box is still there");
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
    [{ path: "/api/a", method: "GET" }, { path: "/api/b", method: "POST" }, { path: "/api/c" }, { path: "/api/*", method: "GET" }, { path: "/api/d/*", method: "GET" }, { path: "/api/e", method: "DELETE" }]);
  assert.deepEqual(routeDeclarations(`router.post("/x/:id", save);\napp.all("/y", (req, res) => {});\nfoo.get("/z", h);\n`, "javascript").map(({ offset, argsAt, ...r }) => r),
    [{ path: "/x/:id", method: "POST", handler: "save", receiver: "router" }, { path: "/y", receiver: "app" }]);
  assert.deepEqual(routeDeclarations(['@app.get("/items/{id}")', "async def read_item(id):", "    pass", '@bp.route("/f", methods=["POST"])', "def flask_f():", "    pass", ""].join("\n"), "python").map(({ offset, argsAt, ...r }) => r),
    [{ path: "/items/{id}", method: "GET", handler: "read_item", receiver: "app" }, { path: "/f", method: "POST", handler: "flask_f", receiver: "bp" }]);
  assert.deepEqual(routeDeclarations(`if (p === "/api/runs/active" && m === "GET") {}\n`, "javascript").map(({ offset, argsAt, ...r }) => r), [{ path: "/api/runs/active", method: "GET", enclosing: true }], "cbase's own style");
  assert.deepEqual(routeDeclarations(`export async function GET() {}\nexport const POST = async () => {};\n`, "typescript", "web/app/api/items/[id]/route.ts").map(({ offset, argsAt, ...r }) => r),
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
  assert.equal(isGeneratedText("// This file is auto-generated by the build\n"), true);
  assert.equal(isGeneratedText("const doc = \"see the auto-generated client\";\n// helpers for auto-generated ids\n"), false, "\"auto-generated\" in running text is no marker");
  assert.equal(isGeneratedText("const s = \"@generated\";\n"), false, "a marker outside a comment line");
  // finding 9: an opened parameter list only with a later `) =>`, never in Python
  assert.equal(looksLikeFunction("const f = (", "f", { following: "  a,\n  b,\n) => a + b;" }), true);
  assert.equal(looksLikeFunction("const header = (", "header", { following: "  <div>x</div>\n);" }), false, "JSX in parentheses");
  assert.equal(looksLikeFunction("CONFIG = (", "CONFIG", { language: "python", following: ") => 1" }), false, "never Python");
  assert.equal(looksLikeFunction("const g = (", "g", { following: "{ a }: Props): Thing => (" }), true, "a typed destructured parameter");
  // finding 8: `api` is a client, an express route without a handler name has no handler
  assert.deepEqual(httpCalls(`api.post("/items", body);\n`, "typescript").map(({ offset, ...h }) => h), [{ path: "/items", method: "POST" }]);
  assert.deepEqual(routeDeclarations(`api.post("/items", body);\n`, "typescript"), []);
  assert.deepEqual([...importedNames(`import d, { a, b as c } from "./x";\nimport * as ns from "y";\nconst { e, f: g } = require("z");\n`, "typescript")].sort(), ["a", "c", "d", "e", "g", "ns"]);
  assert.deepEqual([...importedNames("from m import g, h as i\n", "python")].sort(), ["g", "i"]);
});

test("(9) parseDiff and markOf", () => {
  const files = parseDiff([
    // `+++ c` and `--- d` after the first @@ are an added "++ c" and a removed "-- d" — no header lines
    "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -3 +3 @@", "-x", "+y", "@@ -10,0 +11,3 @@", "+a", "+b", "+++ c", "@@ -20,2 +22,0 @@", "--- d", "-e",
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

test("(9b) parseDiff: names git marks or quotes — a blank, a quote, a backslash, a tab, an accent — out of a real diff", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-diff-names-"));
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
  const names = ["plain.ts", "my file.ts", 'a "b".ts', "back\\slash.ts", "tab\there.ts", "caf\u00e9 \u{1f600}.ts", "sub dir/x.ts"];
  try {
    git("init", "-q");
    fs.mkdirSync(path.join(dir, "sub dir"));
    for (const n of names) fs.writeFileSync(path.join(dir, n), "one\ntwo\n");
    git("add", "-A");
    git("commit", "-qm", "x");
    for (const n of names) fs.writeFileSync(path.join(dir, n), "one\n2\n");
    for (const quotePath of ["false", "true"]) {
      const files = parseDiff(git("-c", `core.quotePath=${quotePath}`, "diff", "-U0", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--relative", "HEAD", "--"));
      assert.deepEqual(Object.keys(files).sort(), [...names].sort(), `core.quotePath=${quotePath}`);
      for (const n of names) assert.deepEqual(files[n], { hunks: [{ start: 2, count: 1, oldCount: 1 }] }, n);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("(10) ids: no line in the id, `~2` for a duplicate in source order — stable across an inserted line", () => {
  const sym = (name, line, kind = 12) => ({ name, kind, range: { start: { line, character: 0 }, end: { line: line + 1, character: 1 } }, selectionRange: { start: { line, character: 9 }, end: { line, character: 9 + name.length } } });
  const text = "x\n".repeat(20);
  // the outline lists the later one first: the suffix follows the SOURCE order
  const a = functionsOf("a.ts", "typescript", [sym("f", 6), sym("f", 2), sym("g", 4)], text).map((f) => [f.id, f.start.line]);
  assert.deepEqual(a, [["a.ts#f", 2], ["a.ts#g", 4], ["a.ts#f~2", 6]]);
  const b = functionsOf("a.ts", "typescript", [sym("f", 7), sym("f", 3), sym("g", 5)], text).map((f) => f.id);
  assert.deepEqual(b, ["a.ts#f", "a.ts#g", "a.ts#f~2"], "one line inserted above: the same ids");
  assert.deepEqual(functionsOf("a.ts", "typescript", [{ ...sym("K", 0, 5), children: [sym("run", 1, 6)] }], text).map((f) => [f.id, f.kind]), [["a.ts#K.run", "method"]]);
});

test("(11) graph: an express route without a handler name gets no handler; cbase's own style takes the enclosing function", () => {
  const fn = (file, name, a, b) => ({ id: `${file}#${name}`, file, name, kind: "function", exported: false, start: { line: a, character: 0 }, end: { line: b, character: 1 }, selection: { line: a, character: 9 }, lines: b - a + 1 });
  const g = buildGraph({ root: "/r", version: 1, entries: {
    "s.js": { language: "javascript", test: false, functions: [fn("s.js", "setup", 0, 9), fn("s.js", "own", 10, 19)], routes: [{ at: { line: 2, character: 2 }, path: "/inline", method: "GET" }, { at: { line: 12, character: 2 }, path: "/own", method: "GET", enclosing: true }] },
    "c.js": { language: "javascript", test: false, functions: [fn("c.js", "client", 0, 5)], http: [{ at: { line: 1, character: 2 }, path: "/inline", method: "GET" }, { at: { line: 2, character: 2 }, path: "/own", method: "GET" }] },
  } });
  assert.equal(g.functions.find((f) => f.name === "setup").kind, "function", "no fallback to the enclosing function");
  assert.equal(g.functions.find((f) => f.name === "own").kind, "route");
  assert.deepEqual(g.bridges, [{ from: "c.js#client", to: "s.js#own", method: "GET", path: "/own" }]);
});

test("(12) cross-file edge after only the callee's file changed — and the ids stay", async () => {
  const API2 = API.replace("function loadItems() {", "function extra() {\n  return 0;\n}\nfunction loadItems() {");
  scenario(CLIENT_NOW, API2);
  write("src/api.ts", API2);
  const outlinesBefore = count("textDocument/documentSymbol");
  await indexed();
  assert.equal(count("textDocument/documentSymbol"), outlinesBefore + 1, "only api.ts was indexed again");
  const g = (await route("graph")).body;
  assert.ok(byName(g, "extra"), "the new function is there");
  assert.equal(byName(g, "loadItems").id, "src/api.ts#loadItems", "the id did not move with its lines");
  assert.equal(byName(g, "loadItems").start.line, 8);
  const fromShow = g.edges.filter((e) => e.from === "src/client.ts#showItems" && e.kind === "call").map((e) => e.to).sort();
  assert.deepEqual(fromShow, ["src/api.ts#loadItems", "src/client.ts#render"], "the stale position lands in `extra` — resolved by the callee's name");
});

test("(13) documents: the index closes what it opened and never replaces an editor buffer", async () => {
  const target = (file) => ({ projectId: "p1", instance: null, root: project, base: project, ...(file ? { abs: path.join(project, file) } : {}) });
  const uri = (rel) => pathToFileURL(abs(rel)).href;
  const opened = await lspEditorResponse("sync", { file: "src/client.ts", buffer: "b1", version: 1, text: CLIENT_NOW }, target);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const mark = log().length;
  write("src/client.ts", `${CLIENT_NOW}// edited on disk\n`);
  write("tool.py", `${TOOL}# again\n`);
  await indexed();
  const after = log().slice(mark);
  const uriOf = (x) => x.p?.textDocument?.uri || x.p?.uri; // the fake shortens long params to { uri }
  assert.ok(after.some((x) => x.m === "textDocument/documentSymbol" && uriOf(x) === uri("src/client.ts")), "client.ts was read (on the buffer)");
  assert.ok(!after.some((x) => (x.m === "textDocument/didChange" || x.m === "textDocument/didClose") && uriOf(x) === uri("src/client.ts")), "the buffer was neither replaced nor closed");
  const toolUri = uri("tool.py");
  const i = after.findIndex((x) => x.m === "textDocument/didOpen" && uriOf(x) === toolUri);
  assert.ok(i >= 0, "tool.py was opened");
  assert.ok(after.slice(i).some((x) => x.m === "textDocument/didClose" && uriOf(x) === toolUri), "and closed when done");
  await lspEditorResponse("close", { file: "src/client.ts", buffer: "b1" }, target);
});

test("(14) a failed file backs off; the same failure again moves no version; a failed call keeps the functions", async () => {
  const apiNow = read("src/api.ts");
  try {
    scenarioExtra = { symbolError: [abs("src/api.ts")] };
    scenario(CLIENT_NOW, apiNow);
    write("src/api.ts", `${apiNow}// break\n`);
    await indexed();
    const g1 = (await route("graph")).body;
    assert.deepEqual(g1.files.find((f) => f.path === "src/api.ts").functions, [], "a failed file is a box without functions");
    const n = count("textDocument/documentSymbol");
    await indexed();
    assert.equal(count("textDocument/documentSymbol"), n, "no retry before the back-off");
    assert.equal((await route("graph")).body.version, g1.version, "nothing changed");
    setCodemapSeams({ retryMs: 0 });
    await indexed(); // also flushes the retry of client.ts (read on the editor buffer in (13))
    assert.ok(count("textDocument/documentSymbol") > n, "retried once the back-off is over");
    const v = (await route("graph")).body.version;
    const n2 = count("textDocument/documentSymbol");
    await indexed();
    assert.ok(count("textDocument/documentSymbol") > n2, "retried again");
    assert.equal((await route("graph")).body.version, v, "the same failure again moves no version");
    setCodemapSeams({ retryMs: 600_000 });
    // a failing call of ONE function: its calls are missing, the functions stay
    scenarioExtra = { outgoingError: [`${abs("src/api.ts")}:2:16`] };
    scenario(CLIENT_NOW, apiNow);
    write("src/api.ts", `${apiNow}// fixed\n`);
    await indexed();
    const g2 = (await route("graph")).body;
    assert.deepEqual(g2.files.find((f) => f.path === "src/api.ts").functions, ["src/api.ts#<module>", "src/api.ts#listItems", "src/api.ts#extra", "src/api.ts#loadItems"], "the module level registers the route");
    assert.ok(!g2.edges.some((e) => e.from === "src/api.ts#listItems"), "the failed function's calls are missing");
    assert.ok(g2.version > g1.version);
  } finally {
    scenarioExtra = {};
    scenario(CLIENT_NOW, apiNow);
    setCodemapSeams({ retryMs: 600_000 });
  }
});

test("(15) a file deleted between stamp and read; the not-wanted stop", async () => {
  write("src/temp.ts", "export function temp() {}\n");
  let once = true;
  setCodemapSeams({ afterStamp: () => { if (once) { once = false; fs.rmSync(abs("src/temp.ts")); } } });
  try {
    await route("status"); // ONE pass: the next scan would not list the file anyway
    await codemapSettled(TARGET);
  } finally { setCodemapSeams({ afterStamp: null }); }
  assert.equal(once, false, "the file was deleted between stamp and read");
  const g = (await route("graph")).body;
  assert.ok(!g.files.some((f) => f.path === "src/temp.ts"), "no entry for a file gone before its read");
  assert.ok(!outlines().includes("src/temp.ts"), "and no outline");
  // not wanted: the pass stops before the first batch, nothing indexed
  setCodemapSeams({ wantedMs: 0 });
  const n = count("textDocument/documentSymbol");
  try {
    write("tool.py", `${TOOL}# not wanted\n`);
    const idle = new Promise((resolve) => { const off = onCodemapState((e) => { if (e.state === "idle") { off(); resolve(e); } }); });
    await route("status");
    assert.equal((await idle).state, "idle");
    await codemapSettled(TARGET);
    assert.equal(count("textDocument/documentSymbol"), n, "nothing indexed while not wanted");
  } finally { setCodemapSeams({ wantedMs: 600_000 }); }
  await indexed();
  assert.equal(count("textDocument/documentSymbol"), n + 1, "indexed once wanted again");
});

test("(16) one language without a service: only its files are skipped, the graph stays; none at all => unavailable", async (t) => {
  const table = (ts, py) => setLspTable({ ts: { command: ts }, python: { command: py } });
  const good = [process.execPath, FAKE, "--scenario", SCENARIO];
  const broken = [path.join(root, "no-such-language-server")];
  endAllSessions("test");
  table(good, broken);
  try {
    write("tool.py", `${TOOL}# python is down\n`);
    write("src/client.ts", `${CLIENT_NOW}// ts still works\n`);
    const before = (await route("graph")).body;
    const st = await indexed();
    t.diagnostic(`languages ${JSON.stringify(st.languages)}`);
    assert.equal(st.state, "ready", JSON.stringify(st));
    assert.deepEqual(st.languages.typescript, { state: "ok" });
    assert.equal(st.languages.python.state, "unavailable");
    assert.ok(st.languages.python.reason, "with a reason");
    const g = (await route("graph")).body;
    assert.ok(byName(g, "helper"), "the cached Python functions stay in the graph");
    assert.ok(g.version >= before.version);
    // now no language works
    endAllSessions("test");
    table(broken, broken);
    setCodemapSeams({ languageRetryMs: 0 });
    write("src/client.ts", `${CLIENT_NOW}// ts down too\n`);
    const st2 = await indexed();
    assert.equal(st2.state, "unavailable", JSON.stringify(st2));
    assert.ok(st2.reason);
    const g2 = (await route("graph")).body;
    assert.ok(g2.functions.length > 0, "the graph is still served from the cache");
  } finally {
    endAllSessions("test");
    table(good, [process.execPath, FAKE, "--scenario", SCENARIO, "--language", "python"]);
    setCodemapSeams({ languageRetryMs: 60_000 });
  }
});

// ── Cross-repo bridges: a project of several repos (the project root is no repo) ───────────────────────────────────────────────────
const P2 = path.join(root, "proj2");
const P2_TARGET = { projectId: "p2", instance: null };
const ROUTE_TS = [
  'const RAG_URL = process.env.RAG_URL || "http://localhost:8000";',
  "export async function POST(req: Request) {",
  "  const r = await fetch(`${RAG_URL}/crawling/tasks`, { method: \"POST\" });",
  "  return r;",
  "}",
  "export async function GET(req: Request) {",
  '  const taskId = new URL(req.url).searchParams.get("id");',
  "  const url = new URL(`${RAG_URL}/crawling/tasks/${taskId}`);",
  "  return fetch(url.toString());",
  "}",
  "export async function DELETE() {",
  '  return fetch(RAG_URL + "/health", { method: "DELETE" });',
  "}",
  "export async function PUT(req: Request) {",
  '  const docId = new URL(req.url).searchParams.get("doc");',
  '  return fetch(RAG_URL + "/documents/" + docId);',
  "}",
  "",
].join("\n");
const MCP_TS = [
  'const MCP_URL = process.env.NEXT_PUBLIC_MCP_URL ?? "";',
  "export async function runTool() {",
  "  return fetch(`${MCP_URL}/mcp/run`, { method: \"POST\" });",
  "}",
  "export async function adminStats() {",
  "  return fetch(`${MCP_URL}/admin/stats`);",
  "}",
  "",
].join("\n");
const RAG_MAIN = ["from fastapi import FastAPI", "from app.api import api_router", "", "app = FastAPI()", 'app.include_router(api_router, prefix="/api/v1")', "", "", '@app.get("/health")', "def health():", '    return {"ok": True}', ""].join("\n");
const RAG_API = ["from fastapi import APIRouter", "from .routes import crawling, documents", "", "api_router = APIRouter()", 'api_router.include_router(crawling.router, prefix="/crawling")', "api_router.include_router(documents.router)", ""].join("\n");
const RAG_CRAWLING = ["from fastapi import APIRouter", "", "router = APIRouter()", "", "", '@router.post("/tasks")', "def create_task():", "    return {}", "", "", '@router.get("/tasks/{task_id}")', "def get_task(task_id: str):", "    return {}", ""].join("\n");
const RAG_DOCUMENTS = ["from fastapi import APIRouter", "", 'router = APIRouter(prefix="/documents")', "", "", '@router.get("/{doc_id}")', "def read_document(doc_id: str):", "    return {}", ""].join("\n");
const EXPRESS_SERVER = ['const express = require("express");', 'const docs = require("./routes/docs");', "const app = express();", 'app.use("/svc", docs);', "app.listen(3000);", ""].join("\n");
const EXPRESS_DOCS = ['const express = require("express");', "const router = express.Router();", "function readDoc(req, res) {", "  res.json({});", "}", 'router.get("/documents/:id", readDoc);', "module.exports = router;", ""].join("\n");
const FLASK_APP = ["from flask import Flask", "from views import bp, admin", "", "app = Flask(__name__)", 'app.register_blueprint(bp, url_prefix="/mcp")', "app.register_blueprint(admin)", ""].join("\n");
const FLASK_VIEWS = ["from flask import Blueprint", "", 'bp = Blueprint("tools", __name__, url_prefix="/tools")', 'admin = Blueprint("admin", __name__, url_prefix="/admin")', "", "", '@bp.route("/run", methods=["POST"])', "def run_tool():", "    return {}", "", "", '@admin.get("/stats")', "def stats():", "    return {}", ""].join("\n");
const P2_FILES = {
  "frontend/src/app/api/streaming/crawling/route.ts": [ROUTE_TS, ["POST", "GET", "DELETE", "PUT"]],
  "frontend/src/lib/mcp.ts": [MCP_TS, ["runTool", "adminStats"]],
  "rag-service/app/main.py": [RAG_MAIN, ["health"]],
  "rag-service/app/api/__init__.py": [RAG_API, []],
  "rag-service/app/api/routes/__init__.py": ["", []],
  "rag-service/app/api/routes/crawling.py": [RAG_CRAWLING, ["create_task", "get_task"]],
  "rag-service/app/api/routes/documents.py": [RAG_DOCUMENTS, ["read_document"]],
  "agent-runtime/src/server.js": [EXPRESS_SERVER, []],
  "agent-runtime/src/routes/docs.js": [EXPRESS_DOCS, ["readDoc"]],
  "mcp-server/app.py": [FLASK_APP, []],
  "mcp-server/views.py": [FLASK_VIEWS, ["run_tool", "stats"]],
};
const languageOf = (rel) => (rel.endsWith(".py") ? "python" : rel.endsWith(".ts") ? "typescript" : "javascript");
// The cache entries of the P2 files without a language server: functions from fnSym, the text facts from extract.js.
function p2Entries(files = P2_FILES) {
  const entries = {};
  for (const [rel, [text, names]] of Object.entries(files)) {
    const language = languageOf(rel);
    const functions = functionsOf(rel, language, names.map((n) => fnSym(text, n)), text);
    entries[rel] = { language, test: false, functions, calls: [], ...sourceFacts(rel, language, text, new Set(names), functions) };
  }
  return entries;
}
const sortBridges = (list) => [...list].sort((a, b) => `${a.from} ${a.to}`.localeCompare(`${b.from} ${b.to}`));

test("(17) client calls with a base URL: template, concatenation, new URL (also through a variable and toString), params", () => {
  const calls = (text) => httpCalls(text, "typescript").map(({ offset, ...h }) => h);
  assert.deepEqual(calls(ROUTE_TS), [
    { path: "/crawling/tasks", base: true, method: "POST" },
    { path: "/crawling/tasks/*", base: true, method: "GET" },
    { path: "/health", base: true, method: "DELETE" },
    { path: "/documents/*", base: true, method: "GET" },
  ], "the four calls of the Next.js route");
  assert.deepEqual(calls(MCP_TS), [{ path: "/mcp/run", base: true, method: "POST" }, { path: "/admin/stats", base: true, method: "GET" }]);
  assert.deepEqual(calls('fetch(new URL(`${BASE}/a/${id}/b`).href);\nfetch("http://localhost:8000/c/d?x=1");\naxios.get(`${API}/e/${id}`);\nfetch(BASE);\nfetch(`${BASE}`);\nfetch(`${a}${b}`);\n'), [
    { path: "/a/*/b", base: true, method: "GET" },
    { path: "/c/d", method: "GET" },
    { path: "/e/*", base: true, method: "GET" },
  ], "new URL(...).href, an absolute URL (its path, exact), axios with a base; a base alone is no path");
  assert.deepEqual(calls('fetch("/api/items/" + id + "/tags");\n'), [{ path: "/api/items/*/tags", method: "GET" }], "a fixed path with a param stays a fixed path");
  assert.deepEqual(calls("const later = 1;\nfetch(url.toString());\nconst url = new URL(`${B}/x`);\n"), [], "a variable declared after the call is not followed");
});

test("(18) full route paths through mount prefixes: FastAPI include_router (nested, imported) and APIRouter(prefix), Express use, Flask blueprints", () => {
  const full = routePaths(p2Entries());
  assert.deepEqual(full.get("rag-service/app/api/routes/crawling.py"), [["/api/v1/crawling/tasks"], ["/api/v1/crawling/tasks/{task_id}"]], "nested include_router with prefixes across three files");
  assert.deepEqual(full.get("rag-service/app/api/routes/documents.py"), [["/api/v1/documents/{doc_id}"]], "APIRouter(prefix=…) included without a prefix");
  assert.deepEqual(full.get("rag-service/app/main.py"), [["/health"]], "a route on the app itself");
  assert.deepEqual(full.get("agent-runtime/src/routes/docs.js"), [["/svc/documents/:id"]], "app.use(\"/svc\", require'd router)");
  assert.deepEqual(full.get("mcp-server/views.py"), [["/mcp/run"], ["/admin/stats"]], "register_blueprint(url_prefix=) replaces the blueprint's own; without it the own url_prefix counts");
  assert.deepEqual(full.get("frontend/src/app/api/streaming/crawling/route.ts"), [0, 1, 2, 3].map(() => ["/api/streaming/crawling"]), "Next.js: the path from the file");
  // ES modules and router.use nested; a router mounted twice has two full paths
  const es = routePaths({
    "s/app.ts": { language: "typescript", mounts: mountFacts('import express from "express";\nimport api from "./api";\nconst app = express();\napp.use("/v2", api);\napp.use("/legacy", api);\n', "typescript") },
    "s/api/index.ts": { language: "typescript", mounts: mountFacts('import { Router } from "express";\nimport { usersRouter } from "./users";\nconst api = Router();\napi.use("/users", usersRouter);\nexport default api;\n', "typescript") },
    "s/api/users.ts": { language: "typescript", routes: routeDeclarations('import { Router } from "express";\nexport const usersRouter = Router();\nusersRouter.get("/:id", show);\n', "typescript").map(({ offset, argsAt, ...r }) => r), mounts: mountFacts('import { Router } from "express";\nexport const usersRouter = Router();\n', "typescript") },
  });
  assert.deepEqual(es.get("s/api/users.ts").map((p) => [...p].sort()), [["/legacy/users/:id", "/v2/users/:id"]], "router.use nested, default and named imports, two mounts");
});

test("(19) matching: exact first, then the longest suffix for a base-URL call; ties all stay; the method must agree", () => {
  const r = (name, paths, method) => ({ name, paths, ...(method ? { method } : {}) });
  const names = (routes, call) => matchRoutes(routes, call).map((x) => x.name).sort();
  const exact = r("exact", ["/items"], "GET");
  const deep = r("deep", ["/api/v1/items"], "GET");
  assert.deepEqual(names([deep, exact], { path: "/items", method: "GET", base: true }), ["exact"], "an exact match wins over a suffix");
  assert.deepEqual(names([deep], { path: "/items", method: "GET", base: true }), ["deep"], "a base-URL call matches a suffix on segment boundaries");
  assert.deepEqual(names([deep], { path: "/items", method: "GET" }), [], "a fixed path never matches by suffix");
  assert.deepEqual(names([r("x", ["/api/v1/xitems"], "GET")], { path: "/items", base: true }), [], "a suffix only on segment boundaries");
  const short = r("short", ["/a/b/{id}"], "GET"), long = r("long", ["/v1/x/b/{id}"], "GET");
  assert.deepEqual(names([r("loose", ["/v/w/{a}/{b}/{c}"]), r("tight", ["/v/x/b/{id}"])], { path: "/x/b/7", base: true }), ["tight"], "the suffix with the most literal segments wins");
  assert.deepEqual(names([short, long], { path: "/b/7", method: "GET", base: true }), ["long", "short"], "a tie keeps all routes");
  assert.deepEqual(names([r("post", ["/api/v1/items"], "POST")], { path: "/items", method: "GET", base: true }), [], "method mismatch: no match");
  assert.deepEqual(names([r("any", ["/api/v1/items"])], { path: "/items", method: "DELETE", base: true }), ["any"], "a route without a method takes any");
  for (const p of ["/i/{id}", "/i/:id", "/i/<int:id>", "/i/[id]"]) assert.deepEqual(names([r(p, [p], "GET")], { path: "/i/42", method: "GET" }), [p], `param ${p}`);
  assert.deepEqual(names([r("lit", ["/i/new"], "GET")], { path: "/i/*", method: "GET" }), ["lit"], "a wildcard in the call matches a literal route segment");
});

test("(20) cross-repo bridges in the graph; nested worktrees and copies are left out of the file list", async (t) => {
  // pure: the graph from the entries
  const g0 = buildGraph({ root: "/r", version: 1, entries: p2Entries() });
  const want = [
    { from: "frontend/src/app/api/streaming/crawling/route.ts#GET", to: "rag-service/app/api/routes/crawling.py#get_task", method: "GET", path: "/crawling/tasks/*" },
    { from: "frontend/src/app/api/streaming/crawling/route.ts#POST", to: "rag-service/app/api/routes/crawling.py#create_task", method: "POST", path: "/crawling/tasks" },
    { from: "frontend/src/app/api/streaming/crawling/route.ts#PUT", to: "agent-runtime/src/routes/docs.js#readDoc", method: "GET", path: "/documents/*" },
    { from: "frontend/src/app/api/streaming/crawling/route.ts#PUT", to: "rag-service/app/api/routes/documents.py#read_document", method: "GET", path: "/documents/*" },
    { from: "frontend/src/lib/mcp.ts#adminStats", to: "mcp-server/views.py#stats", method: "GET", path: "/admin/stats" },
    { from: "frontend/src/lib/mcp.ts#runTool", to: "mcp-server/views.py#run_tool", method: "POST", path: "/mcp/run" },
  ];
  assert.deepEqual(sortBridges(g0.bridges), want, "pure graph");
  assert.ok(!g0.bridges.some((b) => b.from.endsWith("#DELETE")), "DELETE /health meets only GET /health: no bridge");
  assert.equal(g0.functions.find((f) => f.name === "get_task").kind, "route");

  // the real route over real repos
  const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", HOME: root } });
  for (const [rel, [text]] of Object.entries(P2_FILES)) { fs.mkdirSync(path.dirname(path.join(P2, rel)), { recursive: true }); fs.writeFileSync(path.join(P2, rel), text); }
  fs.writeFileSync(path.join(P2, "mcp-server", "pyproject.toml"), "[project]\nname = \"mcp\"\n\n[project.scripts]\nmcp-tool = \"views:run_tool\"\n");
  for (const repo of ["frontend", "rag-service", "agent-runtime", "mcp-server"]) {
    const dir = path.join(P2, repo);
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "add", "-A");
    sh(dir, "commit", "-q", "-m", "init");
  }
  sh(path.join(P2, "frontend"), "worktree", "add", "-q", "../frontend-wt", "-b", "wt"); // a linked worktree of a listed repo
  fs.mkdirSync(path.join(P2, "worktrees"));
  sh(P2, "clone", "-q", path.join(P2, "rag-service"), path.join(P2, "worktrees", "rag-copy")); // a copy in the worktrees folder
  const sc = JSON.parse(fs.readFileSync(SCENARIO, "utf8"));
  for (const [rel, [text, names]] of Object.entries(P2_FILES)) {
    sc.symbols[path.join(P2, rel)] = names.map((n) => fnSym(text, n));
    for (const copy of [rel.replace(/^frontend\//, "frontend-wt/"), rel.replace(/^rag-service\//, "worktrees/rag-copy/")]) if (copy !== rel) sc.symbols[path.join(P2, copy)] = names.map((n) => fnSym(text, n));
  }
  fs.writeFileSync(SCENARIO, JSON.stringify(sc));
  try {
    const st = await indexed(P2, "p2");
    t.diagnostic(`p2 status ${JSON.stringify(st)}`);
    const g = (await route("graph", {}, { projectId: "p2" }, P2)).body;
    const paths = g.files.map((f) => f.path);
    assert.ok(paths.includes("frontend/src/lib/mcp.ts") && paths.includes("rag-service/app/main.py"), paths.join(", "));
    assert.ok(!paths.some((p) => p.startsWith("frontend-wt/")), `a linked worktree of a listed repo is left out (${paths.filter((p) => p.startsWith("frontend-wt/")).join(", ")})`);
    assert.ok(!paths.some((p) => p.startsWith("worktrees/")), `the worktrees folder is left out (${paths.filter((p) => p.startsWith("worktrees/")).join(", ")})`);
    assert.deepEqual(sortBridges(g.bridges), want, "the bridges through the route, each once");
    // (21) the scan reads a manifest: the pyproject script is an entry
    assert.ok(g.entries.some((e) => e.kind === "main" && e.key === "main:mcp-server/views.py#run_tool" && e.targets[0] === "mcp-server/views.py#run_tool"), `pyproject script entry (${JSON.stringify(g.entries.filter((e) => e.kind === "main"))})`);
    assert.ok(g.entries.some((e) => e.kind === "http" && e.label === "POST /mcp/run" && e.targets[0] === "mcp-server/views.py#run_tool"), "a route is an http entry");
  } finally {
    await codemapSettled(P2_TARGET);
  }
});

test("(21) entry points: program marks, __main__ and top-level calls, schedulers and queues, manifests, the graph's entries", () => {
  // Python: the __main__ block, nothing above it
  const PY = "import sys\nsetup_logging()\n\ndef main():\n    run()\n\ndef run():\n    pass\n\nif __name__ == \"__main__\":\n    main()\n    sys.exit(0)\nprint('after')\n";
  const py = entryFacts(PY, "python");
  assert.equal(py.mainGuard, true);
  assert.deepEqual(py.mainCalls.map((c) => c.name), ["main"], "only bare calls in the block (sys.exit is a member call, setup_logging is above it)");
  assert.equal(entryFacts("def f():\n    pass\nf()\n", "python").mainGuard, undefined, "no guard, no program");
  assert.deepEqual(entryFacts("def main():\n    pass\nif __name__ == '__main__': main()\n", "python").mainCalls.map((c) => c.name), ["main"], "a one-line guard keeps its call");
  // JS: shebang / require.main; top-level calls outside function ranges only
  const JS = "#!/usr/bin/env node\nimport { serve } from './srv.js';\nfunction boot() {\n  helper();\n}\nboot();\nawait serve();\n";
  const js = entryFacts(JS, "javascript", [{ start: { line: 2, character: 0 }, end: { line: 4, character: 1 } }]);
  assert.equal(js.mainGuard, true);
  assert.deepEqual(js.topCalls.map((c) => c.name), ["boot", "serve"], "helper() is inside boot: not a top-level call; the declaration is no call");
  assert.equal(entryFacts("if (require.main === module) main();\n", "javascript").mainGuard, true);
  assert.equal(entryFacts("const hint = 'use require.main === module';\n", "javascript").mainGuard, undefined, "inside a string it is no mark");
  assert.equal(entryFacts("export function a() {}\n", "javascript").mainGuard, undefined);
  // schedulers and queues
  const SJ = "cron.schedule('*/5 * * * *', sweep);\nsetInterval(tick, 1000);\nnew Worker('mail', sendMail);\nwss.on('connection', onSocket);\nqueue.process(5, handleJob);\nsetInterval(() => x(), 5);\n";
  assert.deepEqual(entryFacts(SJ, "javascript").scheduled.map((x) => [x.how, x.name, x.arg ?? null]), [
    ["cron", "sweep", "*/5 * * * *"], ["setInterval", "tick", null], ["queue", "sendMail", "mail"], ["queue", "handleJob", null], ["websocket", "onSocket", null],
  ], "every mechanism, an inline arrow has no name");
  // a timer inside a function (a polling component) and a `.process(` of anything but a queue are no entries
  const UI = "function Poll() {\n  useEffect(() => { const t = setInterval(refresh, 1000); return () => clearInterval(t); }, []);\n}\nconst out = remark().process(file);\nschedule.scheduleJob('nightly', '0 2 * * *', cleanup);\n";
  assert.deepEqual((entryFacts(UI, "javascript", [{ start: { line: 0, character: 0 }, end: { line: 2, character: 1 } }]).scheduled ?? []).map((x) => [x.how, x.name]), [["schedule", "cleanup"]], "only the named job");
  const SP = "@shared_task\ndef cleanup():\n    pass\n\n" + "@app.on_event(\"startup\")\nasync def warm():\n    pass\n\n" + "@app.on_event(\"shutdown\")\nasync def bye():\n    pass\n\nscheduler.add_job(nightly, 'cron', hour=2)\nschedule.every(10).minutes.do(poll)\n";
  assert.deepEqual(entryFacts(SP, "python").scheduled.map((x) => [x.how, x.name]).sort(), [["add_job", "nightly"], ["schedule", "poll"], ["shared_task", "cleanup"], ["startup", "warm"]].sort(), "shutdown is no entry");
  assert.deepEqual(entryFacts("@app.task(\n    bind=True,\n)\ndef send(self):\n    pass\n", "python").scheduled.map((x) => [x.how, x.name]), [["task", "send"]], "a decorator over several lines");
  // FastAPI websocket is a route with method WS
  assert.deepEqual(routeDeclarations("@app.websocket(\"/ws\")\nasync def sock(ws):\n    pass\n", "python").map((r) => [r.method, r.path, r.handler]), [["WS", "/ws", "sock"]]);
  // manifests
  assert.deepEqual(programsOf("tools/package.json", JSON.stringify({ bin: { t: "./bin/t.js" }, scripts: { dev: "tsx watch src/main.ts", start: "node ./dist/x.js --port 3", lint: "eslint ." } })),
    [{ file: "tools/bin/t.js" }, { file: "tools/src/main.ts" }, { file: "tools/dist/x.js", alts: ["src/x.ts", "src/x.tsx", "src/x.mts", "src/x.js", "src/x/index.ts", "x.ts", "x.js"].map((a) => `tools/${a}`) }]);
  assert.deepEqual(programsOf("package.json", JSON.stringify({ scripts: { start: "node -r dotenv/config server.js" } })), [{ file: "server.js" }], "a flag with its own argument");
  assert.deepEqual(programsOf("svc/pyproject.toml", "[project]\nname='x'\n[project.scripts]\nsvc = \"svc.cli:main\"\n[tool.other]\nz = \"a:b\"\n"), [{ file: "svc/svc/cli.py", name: "main", alts: ["svc/src/svc/cli.py", "svc/svc/cli/__init__.py", "svc/src/svc/cli/__init__.py"] }], "the alternatives beside the manifest");
  assert.deepEqual(programsOf("package.json", "{ not json"), []);
  // the graph's entries
  const fn = (file, name, a, b, exported = false) => ({ id: `${file}#${name}`, file, name, kind: "function", exported, start: { line: a, character: 0 }, end: { line: b, character: 1 }, selection: { line: a, character: 9 }, lines: b - a + 1 });
  const g = buildGraph({ root: "/r", version: 1, entries: {
    "package.json": { language: null, test: false, programs: [{ file: "src/cli.js" }] },
    "src/cli.js": { language: "javascript", test: false, functions: [fn("src/cli.js", "boot", 0, 3)], topCalls: [{ at: { line: 5, character: 0 }, name: "boot" }, { at: { line: 6, character: 0 }, name: "serve" }] },
    "src/srv.js": { language: "javascript", test: false, functions: [fn("src/srv.js", "serve", 0, 3, true), fn("src/srv.js", "list", 4, 6)], routes: [{ at: { line: 1, character: 0 }, path: "/items", method: "GET", handler: "list" }], scheduled: [{ at: { line: 8, character: 0 }, name: "serve", how: "cron", arg: "0 * * * *" }, { at: { line: 9, character: 0 }, name: "list", how: "websocket" }] },
    "lib/notprog.js": { language: "javascript", test: false, functions: [fn("lib/notprog.js", "x", 0, 2)], topCalls: [{ at: { line: 3, character: 0 }, name: "x" }] },
    "job.py": { language: "python", test: false, mainGuard: true, functions: [fn("job.py", "main", 0, 2)], mainCalls: [{ at: { line: 5, character: 4 }, name: "main" }] },
    "svc/pyproject.toml": { language: null, test: false, programs: programsOf("svc/pyproject.toml", "[project.scripts]\nsvc = \"pkg.cli:run\"\n") },
    "svc/src/pkg/cli.py": { language: "python", test: false, functions: [fn("svc/src/pkg/cli.py", "run", 0, 2)] },
  } });
  assert.deepEqual(g.entries.map((e) => [e.kind, e.label, e.targets]), [
    ["http", "GET /items", ["src/srv.js#list"]],
    ["http", "WS connection", ["src/srv.js#list"]],
    ["main", "job.py", ["job.py#main"]],
    ["main", "src/cli.js", ["src/cli.js#boot", "src/srv.js#serve"]],
    ["main", "svc/src/pkg/cli.py → run", ["svc/src/pkg/cli.py#run"]],
    ["scheduled", "cron 0 * * * * → serve", ["src/srv.js#serve"]],
  ], "routes, programs (manifest and guard; an imported exported name resolves), scheduled; a file no one runs is no program");
});

// ── (22) the syntax-tree HTTP facts and the project-wide client resolution (wrappers, imported constants) ───────────────────────
const W_AGENT = [
  "import httpx",
  "from app.config import settings",
  "",
  "",
  "def _index_path(index_id):",
  '    """The path of one index."""',
  '    return f"/indexes/{index_id}"',
  "",
  "",
  "class AgentClient:",
  "    async def _send(self, method, path, call, **request):",
  "        async with httpx.AsyncClient(",
  "            base_url=settings.AGENT_URL,",
  "            timeout=10,",
  "        ) as conn:",
  "            response = await conn.request(method, path, **request)",
  "        return response",
  "    async def create_index(self, files):",
  '        return await self._send("POST", "/indexes", "create", files=files)',
  "    async def ask(self, index_id, frage):",
  '        return await self._send("POST", f"{_index_path(index_id)}/fragen", "ask", json=frage)',
  "    async def drop(self, index_id):",
  "        await self._send(",
  '            "DELETE",',
  "            _index_path(index_id),",
  '            "drop",',
  "        )",
  "",
].join("\n");
const W_INDEXES = [
  "from fastapi import APIRouter",
  "",
  'router = APIRouter(prefix="/indexes")',
  "",
  "",
  "@router.post(",
  '    "",',
  "    status_code=202,",
  ")",
  "async def create_index_route():",
  "    return {}",
  "",
  "",
  "@router.post(",
  '    "/{index_id}/fragen",',
  "    response_model=None,",
  ")",
  "async def answer_question(index_id: str):",
  "    return {}",
  "",
  "",
  '@router.delete("/{index_id}")',
  "async def delete_index_route(index_id: str):",
  "    return {}",
  "",
  "",
  "async def health():",
  "    return {}",
  "",
  "",
  'router.add_api_route("/health", health, methods=["GET"])',
  "",
].join("\n");
const W_GRAPH = [
  "import httpx",
  'URL = "http://graph:8000"',
  "",
  "",
  "class Graph:",
  "    def __init__(self):",
  "        self.backend = httpx.Client(base_url=URL)",
  "    def doc(self, doc_id):",
  '        return self.backend.get("/indexes/%s" % doc_id)',
  "    def ask_one(self, doc_id):",
  '        return self.backend.post("/indexes/{}/fragen".format(doc_id))',
  "",
].join("\n");
const W_ONE = ["import requests", "", "", "def fetch_json(path):", '    return requests.get(f"{BASE}{path}")', ""].join("\n");
const W_TWO = ["import requests", "", "", "def fetch_json(path):", '    return requests.delete(f"{BASE}{path}")', ""].join("\n");
const W_JOBS = ["from app.clients.two import fetch_json", "", "", "def cleanup():", '    fetch_json("/indexes/abc")', ""].join("\n");
const W_PYREQ = ["import requests", "", "", "def request(method, path):", '    return requests.request(method, f"{BASE}{path}")', ""].join("\n");
const W_MODEL = ["class Model(Base):", "    async def request(self, messages):", '        return await super().request("POST", "/indexes")', ""].join("\n");
const W_API = [
  'export const API_BASE = "/api/proxy";',
  'export const TAGS = "/tags";',
  "export async function request(method: string, path: string) {",
  "  return fetch(`${API_BASE}${path}`, { method });",
  "}",
  "export async function getJson(path: string) {",
  '  return (await request("GET", path)).json();',
  "}",
  "export async function apiFetch(path: string) {",
  "  return fetch(`${API_BASE}/v2${path}`);",
  "}",
  "export async function raw(path: string) {",
  "  return fetch(`${API_BASE}${path}`);",
  "}",
  "",
].join("\n");
const W_ITEMS = [
  'import { API_BASE, TAGS, request, getJson, apiFetch } from "./api";',
  "export async function loadItem(id: string) {",
  "  return getJson(`/items/${id}`);",
  "}",
  "export async function saveItem(id: string) {",
  '  return request("PUT", `/items/${id}`);',
  "}",
  "export async function itemTags(id: string) {",
  "  return fetch(`${API_BASE}/items/${id}${TAGS}`);",
  "}",
  "export async function tagsOf(x: string) {",
  "  return itemTags(x);",
  "}",
  "export async function guessed() {",
  '  return apiFetch("/old/7");',
  "}",
  "export async function late() {",
  "  return fetch(LATE_PATH);",
  "}",
  'const LATE_PATH = "/late/path";',
  "",
].join("\n");
const W_ROUTES = [
  'const express = require("express");',
  "const router = express.Router();",
  "function showItem(req, res) {",
  "}",
  "function putItem(req, res) {",
  "}",
  "function tagsRoute(req, res) {",
  "}",
  "function legacy(req, res) {",
  "}",
  "function v2(req, res) {",
  "}",
  "function health(req, res) {",
  "}",
  'router.get("/api/items/:id", showItem);',
  'router.put("/api/items/:id", putItem);',
  'router.get("/api/items/:id/tags", tagsRoute);',
  'router.get("/old/:id", legacy);',
  'router.get("/v2/old/:id", v2);',
  'router.get("/api/health", health);',
  "module.exports = router;",
  "",
].join("\n");
const W_FILES = {
  "orchestrator/app/services/agent.py": [W_AGENT, ["_index_path", "_send", "create_index", "ask", "drop"]],
  "orchestrator/app/services/graph.py": [W_GRAPH, ["__init__", "doc", "ask_one"]],
  "orchestrator/app/clients/one.py": [W_ONE, ["fetch_json"]],
  "orchestrator/app/clients/two.py": [W_TWO, ["fetch_json"]],
  "orchestrator/app/jobs.py": [W_JOBS, ["cleanup"]],
  "orchestrator/app/tools/http.py": [W_PYREQ, ["request"]],
  "orchestrator/app/tools/model.py": [W_MODEL, ["request"]],
  "auslese-agent/app/api/indexes.py": [W_INDEXES, ["create_index_route", "answer_question", "delete_index_route", "health"]],
  "web/lib/api.ts": [W_API, ["request", "getJson", "apiFetch", "raw"]],
  "web/lib/items.ts": [W_ITEMS, ["loadItem", "saveItem", "itemTags", "tagsOf", "guessed", "late"]],
  "srv/routes.js": [W_ROUTES, ["showItem", "putItem", "tagsRoute", "legacy", "v2", "health"]],
};
test("(22) syntax-tree HTTP facts: Python clients and routes over several lines, wrappers across files, imported constants", () => {
  // routes from the tree: a decorator over several lines, an empty path (the router's prefix alone), add_api_route
  assert.deepEqual(routeDeclarations(W_INDEXES, "python").map(({ offset, argsAt, ...r }) => r), [
    { path: "", method: "POST", handler: "create_index_route", receiver: "router" },
    { path: "/{index_id}/fragen", method: "POST", handler: "answer_question", receiver: "router" },
    { path: "/{index_id}", method: "DELETE", handler: "delete_index_route", receiver: "router" },
    { path: "/health", method: "GET", handler: "health", receiver: "router" },
  ]);
  // client calls of one file: a client bound to `self.client`, `%` and `.format`; a module constant after the function using it
  assert.deepEqual(httpCalls(W_GRAPH, "python").map(({ offset, ...h }) => h), [{ path: "/indexes/*", method: "GET", base: true }, { path: "/indexes/*/fragen", method: "POST", base: true }]);
  assert.deepEqual(httpCalls(W_ITEMS, "typescript").filter((h) => h.path.startsWith("/late")).map(({ offset, ...h }) => h), [{ path: "/late/path", method: "GET", base: true }], "a module constant declared after the function");

  const entries = p2Entries(W_FILES);
  const two = entries["orchestrator/app/clients/two.py"].functions[0];
  entries["orchestrator/app/jobs.py"].calls = [{ from: "orchestrator/app/jobs.py#cleanup", name: "fetch_json", file: "orchestrator/app/clients/two.py", sel: two.selection, sites: [] }];
  const g = buildGraph({ root: "/r", version: 1, entries });
  const got = sortBridges(g.bridges).map((b) => `${b.method || "ANY"} ${b.path} ${b.from} -> ${b.to}`);
  assert.deepEqual(got, [
    "DELETE /indexes/abc orchestrator/app/jobs.py#cleanup -> auslese-agent/app/api/indexes.py#delete_index_route",
    "POST /indexes/*/fragen orchestrator/app/services/agent.py#ask -> auslese-agent/app/api/indexes.py#answer_question",
    "POST /indexes orchestrator/app/services/agent.py#create_index -> auslese-agent/app/api/indexes.py#create_index_route",
    "DELETE /indexes/* orchestrator/app/services/agent.py#drop -> auslese-agent/app/api/indexes.py#delete_index_route",
    "POST /indexes/*/fragen orchestrator/app/services/graph.py#ask_one -> auslese-agent/app/api/indexes.py#answer_question",
    "GET /indexes/* orchestrator/app/services/graph.py#doc -> auslese-agent/app/api/indexes.py#health",
    "GET /v2/old/7 web/lib/items.ts#guessed -> srv/routes.js#v2",
    "GET /items/*/tags web/lib/items.ts#itemTags -> srv/routes.js#tagsRoute",
    "GET /items/* web/lib/items.ts#loadItem -> srv/routes.js#showItem",
    "PUT /items/* web/lib/items.ts#saveItem -> srv/routes.js#putItem",
  ], [
    "a method wrapper (`self._send(method, path)` over `conn.request` of an `async with … as conn` client) — the bridge starts at its callers; a path helper with one `return`;",
    "a wrapper picked by the caller's call edge among two of the same name; `self.backend.get` (bound in __init__) with `%`/`.format` (GET /indexes/* meets the router's `/indexes/health`);",
    "TS: a wrapper of a wrapper (getJson → request) carrying the method, an imported constant in front as a base and one at the end (TAGS), a name-only guess giving way to the wrapper (apiFetch → /v2);",
    "none from the wrappers themselves, none from a caller of a plain endpoint function (tagsOf), none for a glued unused wrapper (raw), none across languages or through super()",
  ].join(" "));
});

// After the review: a same-file constant in front keeps its text (the part after it only as a fallback), a guess with a parameter
// gives way, generics, `as const`, `+` chains, an imported constant handed to a wrapper, an id slot, class attributes, comments.
const R_API = [
  'export const USERS = "/api/users" as const;',
  "export function api(path: string) {",
  '  return fetch("/api" + path);',
  "}",
  "export async function request<T>(path: string): Promise<T> {",
  "  return (await fetch(`/svc${path}`)).json();",
  "}",
  "",
].join("\n");
const R_CALLER = [
  'import { USERS, api, request } from "./api";',
  'const API = "/api";',
  "export function list() {",
  "  return fetch(`${API}/users`);",
  "}",
  "export function getUser(id: string) {",
  "  return api(`/users/${id}`);",
  "}",
  "export function generic() {",
  '  return request<User[]>("/things");',
  "}",
  "export function loadUsers() {",
  "  return loadJson(USERS);",
  "}",
  "export function loadJson(path: string) {",
  "  return fetch(path);",
  "}",
  "export function getFile(p: string) {",
  "  return fetch(`/files/${p}`);",
  "}",
  "export function readme() {",
  '  return getFile("docs/a.txt");',
  "}",
  "export function long(a, b, c) {",
  '  return fetch("/api/users/" + a + "/posts/" + b + "/comments/" + c + "/x");',
  "}",
  "",
].join("\n");
const R_SRV = [
  'const express = require("express");',
  "const router = express.Router();",
  ...["usersList", "apiUsersList", "userShow", "apiUserShow", "things", "files", "longRoute"].flatMap((n) => [`function ${n}(req, res) {`, "}"]),
  'router.get("/users", usersList);',
  'router.get("/api/users", apiUsersList);',
  'router.get("/users/:id", userShow);',
  'router.get("/api/users/:id", apiUserShow);',
  'router.get("/svc/things", things);',
  'router.get("/files/:p", files);',
  'router.get("/api/users/:a/posts/:b/comments/:c/x", longRoute);',
  "module.exports = router;",
  "",
].join("\n");
test("(22b) after the review: constants in front, guesses with a parameter, generics, chains, id slots, class attributes, comments", () => {
  const g = buildGraph({ root: "/r", version: 1, entries: p2Entries({
    "r/api.ts": [R_API, ["api", "request"]],
    "r/caller.ts": [R_CALLER, ["list", "getUser", "generic", "loadUsers", "loadJson", "getFile", "readme", "long"]],
    "r/srv.js": [R_SRV, ["usersList", "apiUsersList", "userShow", "apiUserShow", "things", "files", "longRoute"]],
  }) });
  assert.deepEqual(sortBridges(g.bridges).map((b) => `${b.method || "ANY"} ${b.path} ${b.from} -> ${b.to}`), [
    "GET /svc/things r/caller.ts#generic -> r/srv.js#things",
    "GET /files/* r/caller.ts#getFile -> r/srv.js#files",
    "GET /api/users/* r/caller.ts#getUser -> r/srv.js#apiUserShow",
    "GET /api/users r/caller.ts#list -> r/srv.js#apiUsersList",
    "GET /api/users r/caller.ts#loadUsers -> r/srv.js#apiUsersList",
    "GET /api/users/*/posts/*/comments/*/x r/caller.ts#long -> r/srv.js#longRoute",
  ], "the full path of a same-file constant first; the guess `api(…)` gives way to the wrapper; `request<T>` is the wrapper; an imported `as const` handed to a wrapper; a path in an id slot stays the callee's own call; a long `+` chain keeps its head");
  const calls = (text, language = "typescript") => httpCalls(text, language).map(({ offset, ...h }) => h);
  assert.deepEqual(calls('BASE = "/outer"\n\n\nclass C:\n    BASE = "/inner"\n    def f(self):\n        return requests.get(BASE + "/x")\n', "python").map((h) => h.path), ["/outer/x"], "a class attribute is no module constant");
  assert.deepEqual(calls('fetch("/api/" /* c */ + id);\n'), [{ path: "/api/*", method: "GET" }], "a comment between operands");
  assert.deepEqual(calls('class A { p() { return "/a"; } }\nclass B { p() { return "/b"; } go() { return fetch(this.p() + "/x"); } }\n').map((h) => h.path), ["/b/x"], "this.p() is the method of the caller's class");
  assert.deepEqual(calls('api?.get("/z");\n'), [{ path: "/z", method: "GET" }], "optional chaining");
  assert.equal(factsOf("export default async function (id) {\n  return fetch(`/users/${id}`);\n}\n", "typescript").clients[0].fn, undefined, "an anonymous function has no name");
  assert.deepEqual(Object.keys(factsOf('const A = "hello";\nconst B = "/b";\n', "typescript").consts), ["B"], "only path-like constants are kept");
  // mounts.js after importBindings was split off: an inline `require("./x")` mount still resolves
  const inline = routePaths({
    "s/app.js": { language: "javascript", mounts: mountFacts('const express = require("express");\nconst app = express();\napp.use("/svc", require("./docs"));\n', "javascript") },
    "s/docs.js": { language: "javascript", routes: routeDeclarations(EXPRESS_DOCS, "javascript").map(({ offset, argsAt, ...r }) => r), mounts: mountFacts(EXPRESS_DOCS, "javascript") },
  });
  assert.deepEqual(inline.get("s/docs.js"), [["/svc/documents/:id"]], "app.use(\"/svc\", require(\"./docs\"))");
});

// ── (23) a call of a class (spec Fassung 6) ────────────────────────────────────────────────────────────────────────────────────
const C_MODELS = [
  "from dataclasses import dataclass", //  0
  "",                                  //  1
  "",                                  //  2
  "@dataclass",                        //  3
  "class Lauf:",                       //  4
  "    start: float",                  //  5
  "",                                  //  6
  "",                                  //  7
  "class Base:",                       //  8
  "    def __init__(self, x):",        //  9
  "        self.x = x",                // 10
  "",                                  // 11
  "",                                  // 12
  "class Child(Base):",                // 13
  "    pass",                          // 14
  "",                                  // 15
  "",                                  // 16
  "class Own(Base):",                  // 17
  "    def __init__(self):",           // 18
  "        super().__init__(1)",       // 19
  "",                                  // 20
  "",                                  // 21
  "class Model(BaseModel):",           // 22
  "    name: str",                     // 23
  "",
].join("\n");
const C_RUN = ["from models import Lauf, Child, Own, Model", "", "", "def go():", "    Lauf(1)", "    Child(2)", "    Own()", "    Model(name=\"x\")", ""].join("\n");
const C_SVC = ["export class Svc {", "  constructor(private a: number) {", "  }", "}", "export function make() {", "  return new Svc(1);", "}", ""].join("\n");
test("(23) a call of a class leads to its constructor (own or inherited), else to the class itself", () => {
  const r = (sl, sc, el, ec) => ({ start: { line: sl, character: sc }, end: { line: el, character: ec } });
  const sym = (name, kind, range, sel, children) => ({ name, kind, range, selectionRange: sel, ...(children ? { children } : {}) });
  const modelSyms = [
    sym("Lauf", 5, r(3, 0, 5, 16), r(4, 6, 4, 10)),
    sym("Base", 5, r(8, 0, 10, 18), r(8, 6, 8, 10), [sym("__init__", 6, r(9, 4, 10, 18), r(9, 8, 9, 16))]),
    sym("Child", 5, r(13, 0, 14, 8), r(13, 6, 13, 11)),
    sym("Own", 5, r(17, 0, 19, 27), r(17, 6, 17, 9), [sym("__init__", 6, r(18, 4, 19, 27), r(18, 8, 18, 16))]),
    sym("Model", 5, r(22, 0, 23, 13), r(22, 6, 22, 11)),
  ];
  const svcSyms = [sym("Svc", 5, r(0, 0, 3, 1), r(0, 13, 0, 16), [sym("constructor", 9, r(1, 2, 2, 3), r(1, 2, 1, 13))]), sym("make", 12, r(4, 0, 6, 1), r(4, 16, 4, 20))];
  const entry = (rel, language, text, syms, calls = []) => {
    const functions = functionsOf(rel, language, syms, text);
    return { language, test: false, functions, calls, ...sourceFacts(rel, language, text, new Set(functions.map((f) => f.name)), functions) };
  };
  const call = (from, name, file, line, character) => ({ from, name, file, sel: { line, character }, sites: [{ line: 0, character: 0, end: { line: 0, character: 1 } }] });
  const entries = {
    "models.py": entry("models.py", "python", C_MODELS, modelSyms),
    "run.py": entry("run.py", "python", C_RUN, [sym("go", 12, r(3, 0, 7, 22), r(3, 4, 3, 6))], [
      call("run.py#go", "Lauf", "models.py", 4, 6), call("run.py#go", "Child", "models.py", 13, 6), call("run.py#go", "Own", "models.py", 17, 6), call("run.py#go", "Model", "models.py", 22, 6),
    ]),
    // tsserver reports the constructor itself, named after the class
    "svc.ts": entry("svc.ts", "typescript", C_SVC, svcSyms, [call("svc.ts#make", "Svc", "svc.ts", 1, 2)]),
  };
  const g = buildGraph({ root: "/r", version: 1, entries });
  assert.deepEqual(g.edges.map((e) => `${e.from} -> ${e.to}`).sort(), ["run.py#go -> models.py#Base.__init__", "run.py#go -> models.py#Own.__init__", "svc.ts#make -> svc.ts#Svc.constructor"],
    "an inherited constructor (Child → Base.__init__), an own one (Own.__init__, not the base's), a TS constructor reported directly");
  assert.deepEqual(g.constructs.map((c) => `${c.from} -> ${c.to}`).sort(), ["run.py#go -> class:models.py#Lauf", "run.py#go -> class:models.py#Model"], "a dataclass and a class whose base is outside the project: the class itself");
  assert.deepEqual(g.classes.map((c) => [c.id, c.line, c.character]).sort(), [["class:models.py#Lauf", 4, 6], ["class:models.py#Model", 22, 6]], "the classes with their place in the code");
  assert.deepEqual(g.constructs[0].sites.length, 1);
});

// ── (24) structure facts (spec Fassung 7) ─────────────────────────────────────────────────────────────────────────────────────────
test("(24) structure facts: wrapped functions, aliases, the module level, servers, pages, hooks, tools, nested and implicit members", () => {
  const TSX = [
    "export const GET = forward;",                                    // 0
    "export { handler as POST };",                                     // 1
    "const Box = React.forwardRef<A, B>((p, ref) => <div/>);",          // 2
    "export const PATCH = withAuth(async (req) => ok());",              // 3
    "const Header = ({",                                               // 4
    "  title,",                                                        // 5
    "}: P) => <h1>{title}</h1>;",                                      // 6
    "const total = useMemo(() => 1, []);",                             // 7
    "const ids = list.map((x) => x.id);",                              // 8
    "const run = async <T,>(f: () => T): Promise<T> => f();",          // 9
    "export default function Page() { return <Box/>; }",               // 10
    "const onSave = useCallback(async () => save(), []);",            // 11
  ].join("\n");
  const st = structureOf(TSX, "typescript", "app/x/page.tsx");
  assert.deepEqual(st.fnBindings.map((b) => b.name), ["Box", "PATCH", "Header", "run", "onSave"], "wrapped, multi-line and generic arrows; useMemo and .map are values");
  // a registering decorator returns what it is given; a wrapping one returns another function (it stores, but is no registry)
  assert.deepEqual(structureOf("def reg(fn):\n    REG.append(fn)\n    return fn\ndef traced(fn):\n    LOG.append(fn)\n    def wrapper(*a):\n        return fn(*a)\n    return wrapper\n", "python", "d.py").registries, ["reg"]);
  // container files are manifests; a plain source file is not
  assert.deepEqual(["svc/Dockerfile", "a/docker-compose.prod.yml", "compose.yaml", "Procfile", "b/Dockerfile.dev", "svc/app.py", "node_modules/x/Dockerfile"].map(isManifest), [true, true, true, true, true, false, false]);
  assert.deepEqual(programsOf("a/compose.yaml", "services:\n  api:\n    command: gunicorn -w 4 app.main:app\n  w:\n    command:\n      - python\n      - -m\n      - worker.run\n").map((p) => p.file), ["a/app/main.py", "a/worker/run.py"], "both command forms");
  assert.deepEqual(programsOf("Procfile", "web: fastapi run app/main.py\n").map((p) => [p.file, p.module]), [["app/main.py", true]]);
  assert.deepEqual(programsOf("Dockerfile", "CMD [\"gunicorn\", \"--bind\", \"0.0.0.0:8000\", \"-k\", \"uvicorn.workers.UvicornWorker\", \"app.main:app\"]\n").map((p) => p.file), ["app/main.py"], "an option value with a colon");
  assert.deepEqual(programsOf("compose.yml", "services:\n  a:\n    command: >\n      sh -c \"python -m pip install x && python3.12 -m app.run\"\n").map((p) => p.file), ["app/run.py"], "a block scalar; pip is a tool, python3.12 a python");
  assert.deepEqual(structureOf("def check(v, rule):\n    rule.match(v)\n    return v\n", "python", "v.py").registries, [], "two parameters: no decorator");
  assert.deepEqual(st.aliases, { GET: "forward", POST: "handler" });
  assert.equal(st.defaultFn, "Page");
  const r = (sl, sc, el, ec) => ({ start: { line: sl, character: sc }, end: { line: el, character: ec } });
  const sym = (name, kind, range, sel, children) => ({ name, kind, range, selectionRange: sel, ...(children ? { children } : {}) });
  const tsxFns = functionsOf("app/x/page.tsx", "typescript", [
    sym("GET", 13, r(0, 13, 0, 26), r(0, 13, 0, 16)), sym("Box", 13, r(2, 6, 2, 55), r(2, 6, 2, 9)), sym("PATCH", 13, r(3, 13, 3, 51), r(3, 13, 3, 18)),
    sym("Header", 13, r(4, 6, 6, 26), r(4, 6, 4, 12)), sym("total", 13, r(7, 6, 7, 35), r(7, 6, 7, 11)), sym("ids", 13, r(8, 6, 8, 34), r(8, 6, 8, 9)),
    sym("run", 13, r(9, 6, 9, 55), r(9, 6, 9, 9)), sym("Page", 12, r(10, 15, 10, 49), r(10, 24, 10, 28)),
  ], TSX);
  assert.deepEqual(tsxFns.map((f) => f.name), ["Box", "PATCH", "Header", "run", "Page"], "the outline's variables that hold a function; GET is an alias, not a function");

  // the graph: one project with a Python service and a Next.js app
  const PY_MAIN = [
    "from fastapi import FastAPI, Depends",                // 0
    "from .tools import REG",                              // 1
    "def require_key():",                                  // 2
    "    pass",                                            // 3
    "def lifespan(app):",                                  // 4
    "    pass",                                            // 5
    "def build():",                                        // 6
    "    return 1",                                        // 7
    "app = FastAPI(lifespan=lifespan, dependencies=[Depends(require_key)])", // 8
    "agent = build()",                                     // 9
    "@app.middleware(\"http\")",                          // 10
    "async def mw(req, nxt):",                             // 11
    "    return 1",                                        // 12
    "@app.exception_handler(ValueError)",                  // 13
    "async def on_error(req, exc):",                       // 14
    "    return 1",                                        // 15
  ].join("\n");
  const PY_TOOLS = [
    "class Reg:",                                          // 0
    "    def __init__(self):",                             // 1
    "        self.items = []",                             // 2
    "    def declare(self, **kw):",                        // 3
    "        def decorator(fn):",                          // 4
    "            self.items.append(fn)",                   // 5
    "            return fn",                               // 6
    "        return decorator",                            // 7
    "REG = Reg()",                                         // 8
    "@REG.declare(title=\"x\")",                          // 9
    "def sums(a):",                                        // 10
    "    return a",                                        // 11
    "def helpdesk(q):",                                    // 12
    "    return q",                                        // 13
    "agent = Agent(tools=[helpdesk])",                     // 14
  ].join("\n");
  const PY_MODEL = [
    "class M(BaseModel):",                                 // 0
    "    def __init__(self, **kw):",                       // 1
    "        super().__init__(**kw)",                      // 2
    "    @field_validator(\"x\")",                         // 3
    "    def check(cls, v):",                              // 4
    "        return v",                                    // 5
    "    def __repr__(self):",                             // 6
    "        return \"m\"",                                // 7
    "class Job:",                                          // 8
    "    def start(self):",                                // 9
    "        self.sched.add_job(self._tick, \"interval\")", // 10
    "    def _tick(self):",                                // 11
    "        pass",                                        // 12
    "def outer():",                                        // 13
    "    def inner():",                                    // 14
    "        pass",                                        // 15
    "    return inner",                                    // 16
  ].join("\n");
  const RUN = "import uvicorn\nif __name__ == \"__main__\":\n    uvicorn.run(\"app.main:app\", port=8000)\n";
  const PROXY = "export async function middleware(req) {\n  return 1;\n}\n";
  const entry = (rel, language, text, syms) => {
    const functions = functionsOf(rel, language, syms, text);
    return { language, test: false, functions, calls: [], ...sourceFacts(rel, language, text, new Set(functions.map((f) => f.name)), functions) };
  };
  const fn12 = (name, a, b, sc = 4) => sym(name, 12, r(a, 0, b, 10), r(a, sc, a, sc + name.length));
  const entries = {
    "svc/Dockerfile": { language: null, test: false, programs: programsOf("svc/Dockerfile", "FROM python\nCMD [\"uvicorn\", \"app.main:app\", \"--port\", \"8000\"]\n") },
    "svc/app/main.py": entry("svc/app/main.py", "python", PY_MAIN, [fn12("require_key", 2, 3), fn12("lifespan", 4, 5), fn12("build", 6, 7), fn12("mw", 11, 12, 10), fn12("on_error", 14, 15, 10)]),
    "svc/app/tools.py": entry("svc/app/tools.py", "python", PY_TOOLS, [
      sym("Reg", 5, r(0, 0, 7, 24), r(0, 6, 0, 9), [sym("__init__", 6, r(1, 4, 2, 23), r(1, 8, 1, 16)), sym("declare", 6, r(3, 4, 7, 24), r(3, 8, 3, 15), [sym("decorator", 12, r(4, 8, 6, 21), r(4, 12, 4, 21))])]),
      fn12("sums", 10, 11), fn12("helpdesk", 12, 13)]),
    "svc/app/model.py": entry("svc/app/model.py", "python", PY_MODEL, [
      sym("M", 5, r(0, 0, 7, 18), r(0, 6, 0, 7), [sym("__init__", 6, r(1, 4, 2, 30), r(1, 8, 1, 16)), sym("check", 6, r(3, 4, 5, 16), r(4, 8, 4, 13)), sym("__repr__", 6, r(6, 4, 7, 18), r(6, 8, 6, 16))]),
      sym("Job", 5, r(8, 0, 12, 12), r(8, 6, 8, 9), [sym("start", 6, r(9, 4, 10, 50), r(9, 8, 9, 13)), sym("_tick", 6, r(11, 4, 12, 12), r(11, 8, 11, 13))]),
      sym("outer", 12, r(13, 0, 16, 16), r(13, 4, 13, 9), [sym("inner", 12, r(14, 4, 15, 12), r(14, 8, 14, 13))])]),
    "svc/run.py": entry("svc/run.py", "python", RUN, []),
    "web/next.config.mjs": { language: null, test: false },
    "web/app/x/page.tsx": entry("web/app/x/page.tsx", "typescript", TSX, [sym("Page", 12, r(10, 15, 10, 49), r(10, 24, 10, 28))]),
    "web/app/(shop)/cart/layout.tsx": entry("web/app/(shop)/cart/layout.tsx", "typescript", "export default function CartLayout() { return 1; }\n", [sym("CartLayout", 12, r(0, 15, 0, 50), r(0, 24, 0, 34))]),
    "web/middleware.ts": entry("web/middleware.ts", "typescript", PROXY, [sym("middleware", 12, r(0, 7, 2, 1), r(0, 22, 0, 32))]),
    "web/app/api/p/route.ts": entry("web/app/api/p/route.ts", "typescript", "async function forward(req) {\n  return 1;\n}\nexport const GET = forward;\nexport { forward as POST };\n", [sym("forward", 12, r(0, 0, 2, 1), r(0, 15, 0, 22))]),
  };
  const g = buildGraph({ root: "/r", version: 1, entries });
  const has = (from, to, kind) => g.edges.some((e) => e.from === from && e.to === to && (!kind || e.kind === kind));
  const ent = (kind) => g.entries.filter((e) => e.kind === kind).map((e) => [e.label, e.targets]);
  // fix 2: the module level and the servers
  assert.ok(g.functions.some((f) => f.id === "svc/app/main.py#<module>" && f.kind === "module"), "the served module has a module node");
  assert.ok(has("svc/app/main.py#<module>", "svc/app/main.py#build", "call"), "its top-level call");
  assert.ok(has("svc/app/main.py#<module>", "svc/app/tools.py#<module>", "callback"), "the module it imports runs on import");
  assert.deepEqual(ent("main"), [["svc/app/main.py (server)", ["svc/app/main.py#<module>"]], ["svc/run.py", ["svc/app/main.py#<module>"]]], "the Dockerfile's server and the program that runs uvicorn.run(\"app.main:app\")");
  // fix 1: aliases
  assert.deepEqual(g.entries.filter((e) => e.kind === "http").map((e) => [e.label, e.targets]), [["GET /api/p", ["web/app/api/p/route.ts#forward"]], ["POST /api/p", ["web/app/api/p/route.ts#forward"]]], "both aliases lead to the function");
  // fix 3: pages, hooks, tools
  assert.deepEqual(ent("page"), [["/cart (layout)", ["web/app/(shop)/cart/layout.tsx#CartLayout"]], ["/x", ["web/app/x/page.tsx#Page"]]], "a route group is no segment");
  assert.deepEqual(ent("hook").map(([l]) => l).sort(), ["Next.js middleware", "dependency → require_key", "exception_handler → on_error", "lifespan → lifespan", "middleware → mw"]);
  assert.deepEqual(ent("tool").map(([l, t]) => [l, t[0]]).sort(), [["@declare → sums", "svc/app/tools.py#sums"], ["tool → helpdesk", "svc/app/tools.py#helpdesk"]], "a registry decorator and a tools list");
  // fix 4: nested functions, self.m handed on
  assert.ok(has("svc/app/model.py#outer", "svc/app/model.py#outer.inner", "callback"), "a nested function hangs on its parent");
  assert.ok(has("svc/app/model.py#Job.start", "svc/app/model.py#Job._tick", "callback"), "self._tick handed to add_job");
  // fix 5: implicit members
  assert.ok(has("svc/app/model.py#M.__init__", "svc/app/model.py#M.check", "callback"), "a validator runs with the constructor");
  assert.ok(has("svc/app/model.py#M.__init__", "svc/app/model.py#M.__repr__", "callback"), "a dunder hangs on the constructor");
  // no module node for a file that only defines
  assert.ok(!g.functions.some((f) => f.id === "svc/app/model.py#<module>"), "a file without top-level calls has no module node");
  const modNode = g.functions.find((f) => f.id === "svc/app/main.py#<module>");
  assert.equal(modNode.end.line, PY_MAIN.split("\n").length + 1, "its range reaches the end of the file");
  const longer = buildGraph({ root: "/r", version: 1, entries: { ...entries, "svc/app/main.py": { ...entries["svc/app/main.py"], lineCount: 400 } } });
  assert.equal(longer.functions.find((f) => f.id === modNode.id).lines, modNode.lines, "its size counts module facts, not lines: a longer file does not make it glow as changed");
  // without a next.config, `pages/` and `middleware.ts` belong to another framework (a Vite app); a registry's namesake elsewhere
  // is another decorator; a module served by a program it also is gets no second program entry
  const vite = buildGraph({ root: "/r", version: 1, entries: {
    "ui/src/pages/Home.tsx": entry("ui/src/pages/Home.tsx", "typescript", "export default function Home() { return 1; }\n", [sym("Home", 12, r(0, 15, 0, 45), r(0, 24, 0, 28))]),
    "ui/src/middleware.ts": entry("ui/src/middleware.ts", "typescript", PROXY, [sym("middleware", 12, r(0, 7, 2, 1), r(0, 22, 0, 32))]),
    "cli/reg.py": entry("cli/reg.py", "python", "def command(fn):\n    CMDS.append(fn)\n    return fn\n", [fn12("command", 0, 2)]),
    "cli/other.py": entry("cli/other.py", "python", "@app.command()\ndef hello():\n    pass\n", [fn12("hello", 1, 2)]),
    "cli/own.py": entry("cli/own.py", "python", "from .reg import command\n@command\ndef mine():\n    pass\n", [fn12("mine", 2, 3)]),
    "srv/pyproject.toml": { language: null, test: false, programs: programsOf("srv/pyproject.toml", "[project.scripts]\nsrv = \"app.main:run\"\n") },
    "srv/app/main.py": entry("srv/app/main.py", "python", "def run():\n    pass\n", [fn12("run", 0, 1)]),
    "srv/serve.py": entry("srv/serve.py", "python", RUN.replace("app.main:app", "app.main:api"), []),
  } });
  assert.deepEqual(vite.entries.map((e) => [e.kind, e.label]), [["main", "srv/app/main.py → run"], ["main", "srv/serve.py"], ["tool", "@command → mine"]],
    "no pages or middleware without Next.js; only the importing file's @command is the registry; a named program that is also served stays one entry");
});

test("(25) Fassung 8: inline callbacks, decorator routes, pages of single-page apps, workspace packages, Alembic, import chains", async (t) => {
  const r = (sl, sc, el, ec) => ({ start: { line: sl, character: sc }, end: { line: el, character: ec } });
  const sym = (name, kind, range, sel, children) => ({ name, kind, range, selectionRange: sel || range, ...(children ? { children } : {}) });
  const fn12 = (name, a, b, sc = 4) => sym(name, 12, r(a, 0, b, 10), r(a, sc, a, sc + name.length));
  const entry = (rel, language, text, syms) => {
    const functions = functionsOf(rel, language, syms, text);
    return { language, test: false, functions, calls: [], ...sourceFacts(rel, language, text, new Set(functions.map((f) => f.name)), functions) };
  };
  const manifest = (rel, text) => ({ language: null, test: false, programs: programsOf(rel, text), ...(packageOf(rel, text) ? { package: packageOf(rel, text) } : {}) });

  // ── B2: an anonymous callback on the module level is a function of its own; nested ones and those inside a named function are not
  const SRV = [
    "function helper(x) {",                          // 0
    "  return x;",                                   // 1
    "}",                                             // 2
    "router.get(\"/r\", auth, async (req, res) => {", // 3
    "  res.json(helper(db.load()));",                // 4
    "  list.map((x) => helper(x));",                 // 5
    "});",                                           // 6
    "server.setRequestHandler(CallToolRequestSchema, async (request) => helper(2));", // 7
    "app.use((req, res, next) => next());",          // 8
    "export function outer() { setTimeout(() => helper(3), 1); }", // 9
    "server.registerTool(\"weather\", { description: \"w\" }, async (a) => helper(4));", // 10
    "app.get(\"/a\", (c) => helper(5)).post(\"/b\", (c) => helper(6));", // 11 a chain: one start, two calls
    "app.use((req, res, next) => next(), (err, req, res, next) => next());", // 12 two middlewares in one call
  ].join("\n");
  const cbSym = (label, line, col, endLine, endCol, children) => sym(`${label} callback`, 12, r(line, col, endLine, endCol), null, children);
  const col = (line, needle) => SRV.split("\n")[line].indexOf(needle);
  const endOf = (line) => SRV.split("\n")[line].length;
  const srvSyms = [
    fn12("helper", 0, 2, 9),
    cbSym("router.get(\"/r\")", 3, col(3, "async"), 6, 1, [cbSym("map()", 5, col(5, "(x)"), 5, col(5, "));") + 1)]),
    cbSym("server.setRequestHandler()", 7, col(7, "async"), 7, endOf(7) - 2),
    cbSym("app.use()", 8, col(8, "(req"), 8, endOf(8) - 2),
    sym("outer", 12, r(9, 7, 9, endOf(9)), r(9, 16, 9, 21), [cbSym("setTimeout()", 9, col(9, "() =>"), 9, col(9, ", 1)"))]),
    cbSym("server.registerTool(\"weather\")", 10, col(10, "async"), 10, endOf(10) - 2),
    cbSym("app.get(\"/a\")", 11, col(11, "(c)"), 11, col(11, ").post")),
    cbSym("app.get(\"/a\").post(\"/b\")", 11, SRV.split("\n")[11].lastIndexOf("(c)"), 11, endOf(11) - 2),
    cbSym("app.use()", 12, col(12, "(req"), 12, col(12, ", (err")),
    cbSym("app.use()", 12, col(12, "(err"), 12, endOf(12) - 2),
  ];
  const srvFns = functionsOf("api/server.ts", "typescript", srvSyms, SRV);
  assert.deepEqual(srvFns.map((f) => [f.id, Boolean(f.callback), f.callAt ? `${f.callAt.line}:${f.callAt.character}` : null]), [
    ["api/server.ts#helper", false, null],
    ["api/server.ts#router.get(\"/r\")", true, "3:10"],
    ["api/server.ts#server.setRequestHandler()", true, "7:24"],
    ["api/server.ts#app.use()", true, "8:7"],
    ["api/server.ts#outer", false, null],
    ["api/server.ts#server.registerTool(\"weather\")", true, "10:19"],
    ["api/server.ts#app.get(\"/a\")", true, "11:7"],
    ["api/server.ts#app.get(\"/a\").post(\"/b\")", true, `11:${SRV.split("\n")[11].indexOf(".post(") + 5}`],
    ["api/server.ts#app.use()~2", true, "12:7"],
    ["api/server.ts#app.use()~3", true, "12:7"],
  ], "module-level callbacks with the call they are handed to; a nested one and one inside a named function are not");
  const sites = callbackSites("api/server.ts", "typescript", SRV, srvFns);
  assert.deepEqual(sites.map((s) => [s.from.split("#")[1], s.name]), [
    ["router.get(\"/r\")", "json"], ["router.get(\"/r\")", "helper"], ["router.get(\"/r\")", "load"], ["router.get(\"/r\")", "map"], ["router.get(\"/r\")", "helper"],
    ["server.setRequestHandler()", "helper"], ["app.use()", "next"], ["server.registerTool(\"weather\")", "helper"],
    ["app.get(\"/a\")", "helper"], ["app.get(\"/a\").post(\"/b\")", "helper"], ["app.use()~2", "next"], ["app.use()~3", "next"],
  ], "the call sites inside the callbacks (also a nested callback's); none inside the named function");
  const listed = (f) => f.startsWith("api/");
  const call = siteCall(sites[1], { file: "api/server.ts", range: r(0, 9, 0, 15) }, listed);
  assert.deepEqual([call.from, call.name, call.file, call.sel], ["api/server.ts#router.get(\"/r\")", "helper", "api/server.ts", { line: 0, character: 9 }]);
  assert.equal(siteCall(sites[0], { file: "/usr/lib/node_modules/express/index.d.ts", range: r(0, 0, 0, 4), external: true }, listed).external, true, "a definition outside is an external call");
  assert.equal(siteCall(sites[0], null, listed), null, "no definition, no call");

  const srvEntry = entry("api/server.ts", "typescript", SRV, srvSyms);
  srvEntry.calls = [call, siteCall(sites[5], { file: "api/server.ts", range: r(0, 9, 0, 15) }, listed)];
  const MCP_PY = [
    "from fastmcp import FastMCP",                                   // 0
    "from .api import CasaviAPI",                                    // 1
    "mcp = FastMCP(\"x\")",                                          // 2
    "def casavi_tool(m):",                                           // 3
    "    return m",                                                  // 4
    "mcp.tool(name=\"props\")(casavi_tool(CasaviAPI.get_properties))", // 5
    "def fallback(m):",                                              // 6
    "    return m",                                                  // 7
    "HANDLERS = {\"a\": fallback}",                                   // 8
  ].join("\n");
  const API_PY = "class CasaviAPI:\n    def get_properties(self):\n        return 1\n";

  // ── B3: decorator routes with the app's global prefix; `nest start` and `node dist/main` lead to the source
  const CTRL = [
    "@ApiTags('users')",                     // 0
    "@Controller('users')",                  // 1
    "export class UsersController {",        // 2
    "  constructor(private s: UsersService) {}", // 3
    "  @Get(':id')",                         // 4
    "  async one(@Param('id') id: string) { return this.s.find(id); }", // 5
    "  @Post()",                             // 6
    "  create() { return 1; }",              // 7
    "}",                                     // 8
  ].join("\n");
  const MAIN_TS = "async function bootstrap() {\n  const app = await NestFactory.create(AppModule);\n  app.setGlobalPrefix('api');\n}\nbootstrap();\n";
  const ctrlSyms = [sym("UsersController", 5, r(2, 0, 8, 1), r(2, 13, 2, 28), [sym("constructor", 9, r(3, 2, 3, 42), r(3, 2, 3, 13)), sym("one", 6, r(4, 2, 5, 66), r(5, 8, 5, 11)), sym("create", 6, r(6, 2, 7, 24), r(7, 2, 7, 8))])];

  // ── B4: index.html, a file that mounts the UI, Expo's App, JSX attributes and dispatch tables
  const MAIN_JSX = "import { createRoot } from 'react-dom/client';\nimport App from './App';\nconst root = createRoot(document.getElementById('root'));\nroot.render(<App />);\n";
  const APP_JSX = "import Login from './Login';\nconst PANELS = { login: Login };\nexport default function App() {\n  return <Stack.Screen component={Login} />;\n}\n";
  const LOGIN_JSX = "export default function Login() {\n  return 1;\n}\n";

  // ── B7: a workspace package without node_modules — its name leads to its source, through `export *`
  const PKG_INDEX = "export * from './headers';\nexport { deriveBaseURL as baseUrl } from './url';\n";
  const PKG_HEADERS = "export function resolveHeaders(h) {\n  return h;\n}\n";
  const PKG_URL = "export function deriveBaseURL(u) {\n  return u;\n}\n";
  const CONSUMER = "const { resolveHeaders, baseUrl } = require('@scope/api');\nimport * as api from '@scope/api';\nfunction send() {\n  resolveHeaders({});\n  api.resolveHeaders({});\n  return baseUrl('x');\n}\n";

  // ── B6 Alembic, B8 a package that loads its plugins, Python packages run on import
  const PLUGINS_INIT = "import importlib, pkgutil\nfor m in pkgutil.iter_modules(__path__):\n    importlib.import_module(f\"{__name__}.{m.name}\")\n";
  const PLUGIN = "from ...core.registry import register\ndef build():\n    return 1\nPLUGIN = register(build())\n";
  const REGISTRY = "def register(p):\n    return p\n";
  const WORKER = "from agents.core.registry import register\nif __name__ == \"__main__\":\n    pass\n";

  const entries = {
    "api/server.ts": srvEntry,
    "api/package.json": manifest("api/package.json", JSON.stringify({ name: "srv", scripts: { dev: "tsx server.ts" } })),
    "mcp/app/server.py": entry("mcp/app/server.py", "python", MCP_PY, [fn12("casavi_tool", 3, 4), fn12("fallback", 6, 7)]),
    "mcp/app/api.py": entry("mcp/app/api.py", "python", API_PY, [sym("CasaviAPI", 5, r(0, 0, 2, 16), r(0, 6, 0, 15), [sym("get_properties", 6, r(1, 4, 2, 16), r(1, 8, 1, 22))])]),
    "nest/package.json": manifest("nest/package.json", JSON.stringify({ name: "nest-app", scripts: { start: "nest start", "start:prod": "node dist/main" } })),
    "nest/src/main.ts": entry("nest/src/main.ts", "typescript", MAIN_TS, [sym("bootstrap", 12, r(0, 0, 3, 1), r(0, 15, 0, 24))]),
    "nest/src/users.controller.ts": entry("nest/src/users.controller.ts", "typescript", CTRL, ctrlSyms),
    "admin/package.json": manifest("admin/package.json", JSON.stringify({ name: "admin" })),
    "admin/src/users.controller.ts": entry("admin/src/users.controller.ts", "typescript", CTRL.replace("@Controller('users')", "@Controller('staff')"), ctrlSyms),
    "chat/fixtures/api/package.json": manifest("chat/fixtures/api/package.json", JSON.stringify({ name: "@scope/api", main: "index.js" })),
    "chat/fixtures/api/index.js": entry("chat/fixtures/api/index.js", "javascript", PKG_HEADERS, [sym("resolveHeaders", 12, r(0, 0, 2, 1), r(0, 16, 0, 30))]),
    "web/index.html": manifest("web/index.html", "<html><body><script type=\"module\" src=\"/src/main.jsx\"></script></body></html>"),
    "boot/index.html": manifest("boot/index.html", "<script src=\"./boot.js\"></script>"),
    "boot/boot.js": entry("boot/boot.js", "javascript", "import { start } from './start';\nstart();\n", []),
    "boot/start.js": entry("boot/start.js", "javascript", "export function start() {\n  return 1;\n}\n", [sym("start", 12, r(0, 7, 2, 1), r(0, 16, 0, 21))]),
    "web/src/main.jsx": entry("web/src/main.jsx", "javascript", MAIN_JSX, []),
    "web/src/App.jsx": entry("web/src/App.jsx", "javascript", APP_JSX, [sym("App", 12, r(2, 15, 4, 1), r(2, 24, 2, 27))]),
    "web/src/Login.jsx": entry("web/src/Login.jsx", "javascript", LOGIN_JSX, [sym("Login", 12, r(0, 15, 2, 1), r(0, 24, 0, 29))]),
    "mobile/package.json": manifest("mobile/package.json", JSON.stringify({ name: "mobile", main: "node_modules/expo/AppEntry.js" })),
    "mobile/App.tsx": entry("mobile/App.tsx", "typescript", "export default function App() {\n  return 1;\n}\n", [sym("App", 12, r(0, 15, 2, 1), r(0, 24, 0, 27))]),
    "next/next.config.ts": { language: null, test: false },
    "next/src/app/page.tsx": entry("next/src/app/page.tsx", "typescript", "export default function Home() {\n  return 1;\n}\n", [sym("Home", 12, r(0, 15, 2, 1), r(0, 24, 0, 28))]),
    "next/src/middleware.ts": entry("next/src/middleware.ts", "typescript", "export function middleware(req) {\n  return 1;\n}\n", [sym("middleware", 12, r(0, 7, 2, 1), r(0, 16, 0, 26))]),
    "packages/api/package.json": manifest("packages/api/package.json", JSON.stringify({ name: "@scope/api", main: "dist/index.js" })),
    "packages/api/src/index.ts": entry("packages/api/src/index.ts", "typescript", PKG_INDEX, []),
    "packages/api/src/headers.ts": entry("packages/api/src/headers.ts", "typescript", PKG_HEADERS, [sym("resolveHeaders", 12, r(0, 0, 2, 1), r(0, 16, 0, 30))]),
    "packages/api/src/url.ts": entry("packages/api/src/url.ts", "typescript", PKG_URL, [sym("deriveBaseURL", 12, r(0, 0, 2, 1), r(0, 16, 0, 29))]),
    "chat/api/client.js": entry("chat/api/client.js", "javascript", CONSUMER, [sym("send", 12, r(2, 0, 6, 1), r(2, 9, 2, 13))]),
    "db/alembic/env.py": entry("db/alembic/env.py", "python", "def run_migrations_online():\n    pass\nrun_migrations_online()\n", [fn12("run_migrations_online", 0, 1)]),
    "db/alembic/versions/0001_init.py": entry("db/alembic/versions/0001_init.py", "python", "def upgrade():\n    pass\ndef downgrade():\n    pass\n", [fn12("upgrade", 0, 1), fn12("downgrade", 2, 3)]),
    "agents/__init__.py": entry("agents/__init__.py", "python", "from . import plugins\n", []),
    "agents/core/__init__.py": entry("agents/core/__init__.py", "python", "", []),
    "agents/core/registry.py": entry("agents/core/registry.py", "python", REGISTRY, [fn12("register", 0, 1)]),
    "agents/plugins/__init__.py": entry("agents/plugins/__init__.py", "python", PLUGINS_INIT, []),
    "agents/plugins/jet/__init__.py": entry("agents/plugins/jet/__init__.py", "python", "from . import plugin\n", []),
    "agents/plugins/jet/plugin.py": entry("agents/plugins/jet/plugin.py", "python", PLUGIN, [fn12("build", 1, 2)]),
    "svc/worker.py": entry("svc/worker.py", "python", WORKER, []),
  };
  const g = buildGraph({ root: "/r", version: 1, entries });
  const has = (from, to, kind) => g.edges.some((e) => e.from === from && e.to === to && (!kind || e.kind === kind));
  const ent = (kind) => g.entries.filter((e) => e.kind === kind).map((e) => [e.label, e.targets]);
  const label = (kind, l) => g.entries.find((e) => e.kind === kind && e.label === l);

  // B2
  assert.deepEqual(label("http", "GET /r")?.targets, ["api/server.ts#router.get(\"/r\")"], "the inline handler is the route's target (not the middleware name before it)");
  assert.ok(has("api/server.ts#router.get(\"/r\")", "api/server.ts#helper", "call"), "the callback's calls from the definitions of its sites");
  assert.ok(has("api/server.ts#<module>", "api/server.ts#router.get(\"/r\")", "callback"), "the module level hands the callback on");
  assert.deepEqual(label("tool", "mcp tools → server.setRequestHandler()")?.targets, ["api/server.ts#server.setRequestHandler()"], "an MCP server's tool handler");
  assert.deepEqual(label("tool", "mcp tool → weather")?.targets, ["api/server.ts#server.registerTool(\"weather\")"], "registerTool with an inline handler, labelled with the tool's name");
  assert.deepEqual(label("http", "GET /a")?.targets, ["api/server.ts#app.get(\"/a\")"], "in a chain each route gets its own inline handler");
  assert.deepEqual(label("http", "POST /b")?.targets, ["api/server.ts#app.get(\"/a\").post(\"/b\")"]);
  assert.deepEqual(g.entries.filter((e) => e.kind === "hook" && e.file === "api/server.ts").flatMap((e) => e.targets).sort(), ["api/server.ts#app.use()", "api/server.ts#app.use()~2", "api/server.ts#app.use()~3"], "every middleware of one app.use call");
  assert.deepEqual(label("hook", "middleware → app.use()")?.targets, ["api/server.ts#app.use()"], "an inline middleware");
  // B5
  assert.deepEqual(label("tool", "@mcp.tool → get_properties")?.targets, ["mcp/app/api.py#CasaviAPI.get_properties"], "the call form of a decorator, through a wrapper, to a method of an imported class");
  assert.ok(has("mcp/app/server.py#<module>", "mcp/app/server.py#fallback", "callback"), "a dispatch table hands its functions on");
  // B3
  assert.deepEqual(ent("http").filter(([l]) => l.includes("/users")), [["GET /api/users/:id", ["nest/src/users.controller.ts#UsersController.one"]], ["POST /api/users", ["nest/src/users.controller.ts#UsersController.create"]]], "controller prefix, method decorators, the global prefix");
  assert.ok(ent("main").some(([l, tg]) => l === "nest/src/main.ts (server)" && tg.includes("nest/src/main.ts#bootstrap")), `nest start / node dist/main → src/main.ts (${JSON.stringify(ent("main"))})`);
  assert.ok(label("http", "GET /staff/:id"), `another app's global prefix stays out (${JSON.stringify(ent("http").map(([l]) => l))})`);
  assert.deepEqual([isManifest("build/docker/Dockerfile"), isManifest("infra/build/Procfile"), isManifest("web/dist/index.html"), isManifest("web/index.html")], [true, true, false, true], "output folders only hide index.html");
  // B4
  assert.deepEqual(label("page", "web/src/main.jsx (app)")?.targets, ["web/src/main.jsx#<module>"], "index.html's script is a page");
  assert.deepEqual(label("page", "boot/boot.js (app)")?.targets, ["boot/boot.js#<module>"], "a script of index.html that mounts nothing is a page too");
  assert.ok(has("boot/boot.js#<module>", "boot/start.js#start", "call"), "and runs what it calls");
  assert.ok(has("web/src/main.jsx#<module>", "web/src/App.jsx#App", "call"), "JSX on the module level renders the imported component");
  assert.ok(has("web/src/App.jsx#App", "web/src/Login.jsx#Login", "callback"), "a component handed on as a JSX attribute");
  assert.deepEqual(label("page", "mobile/App.tsx (app)")?.targets, ["mobile/App.tsx#<module>", "mobile/App.tsx#App"], "Expo's App: its module level and its default component");
  // B1
  assert.deepEqual(label("page", "/")?.targets, ["next/src/app/page.tsx#Home"], "a Next.js page under src/");
  assert.deepEqual(label("hook", "Next.js middleware")?.targets, ["next/src/middleware.ts#middleware"], "and its middleware");
  // B7
  assert.ok(has("chat/api/client.js#send", "packages/api/src/headers.ts#resolveHeaders", "call"), "a require of a workspace package, through export *");
  assert.ok(!g.edges.some((e) => e.to.startsWith("chat/fixtures/")), "a fixture package of the same name is no workspace package");
  assert.ok(has("chat/api/client.js#send", "packages/api/src/url.ts#deriveBaseURL", "call"), "a renamed re-export");
  // B6
  assert.deepEqual(ent("hook").filter(([l]) => l.startsWith("alembic")).map(([l]) => l).sort(), ["alembic downgrade → 0001_init.py", "alembic env → db/alembic/env.py", "alembic upgrade → 0001_init.py"]);
  // B8
  const worker = label("main", "svc/worker.py");
  assert.ok(worker?.targets.includes("agents/plugins/jet/plugin.py#<module>"), `a program reaches the plugins its imports load (${JSON.stringify(worker)})`);
  assert.ok(has("agents/plugins/jet/plugin.py#<module>", "agents/plugins/jet/plugin.py#build", "call"), "the plugin registers itself");

  // ── B2 through the real route: the definitions of the call sites come from the language server
  const P25 = path.join(root, "proj25");
  const TARGET25 = { projectId: "p25", instance: null };
  const SERVER = [
    "function helper(x) {",                          // 0
    "  return x;",                                   // 1
    "}",                                             // 2
    "class Db {",                                    // 3
    "  load() {",                                    // 4
    "    return 1;",                                 // 5
    "  }",                                           // 6
    "}",                                             // 7
    "const db = new Db();",                          // 8
    "router.get(\"/r\", async (req, res) => {",      // 9
    "  res.json(helper(db.load()));",                // 10
    "});",                                           // 11
  ].join("\n") + "\n";
  fs.mkdirSync(path.join(P25, "src"), { recursive: true });
  fs.writeFileSync(path.join(P25, "src", "server.ts"), SERVER);
  const sh = (...args) => execFileSync("git", args, { cwd: P25, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", HOME: root } });
  sh("init", "-q", "-b", "main"); sh("add", "-A"); sh("commit", "-q", "-m", "init");
  const sc = JSON.parse(fs.readFileSync(SCENARIO, "utf8"));
  sc.symbols[path.join(P25, "src", "server.ts")] = [
    fnSym(SERVER, "helper"),
    sym("Db", 5, r(3, 0, 7, 1), r(3, 6, 3, 8), [sym("load", 6, r(4, 2, 6, 3), r(4, 2, 4, 6))]),
    sym("router.get(\"/r\") callback", 12, r(9, SERVER.split("\n")[9].indexOf("async"), 11, 1)),
  ];
  fs.writeFileSync(SCENARIO, JSON.stringify(sc));
  try {
    await indexed(P25, "p25");
    const g25 = (await route("graph", {}, { projectId: "p25" }, P25)).body;
    const cb = "src/server.ts#router.get(\"/r\")";
    assert.ok(g25.functions.some((f) => f.id === cb), "the callback is a function of the map");
    assert.ok(g25.edges.some((e) => e.from === cb && e.to === "src/server.ts#helper" && e.kind === "call"), "its call of helper, through the definition");
    assert.ok(g25.edges.some((e) => e.from === cb && e.to === "src/server.ts#Db.load" && e.kind === "call"), "its call of a method on an object");
    assert.deepEqual(g25.entries.filter((e) => e.kind === "http").map((e) => [e.label, e.targets]), [["GET /r", [cb]]], "the route's handler");
  } finally {
    await codemapSettled(TARGET25);
  }
});
