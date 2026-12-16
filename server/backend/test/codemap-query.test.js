// The code map for agents: `POST …/lsp/codemap/query` (server/codemap/query.js, index.js codemapQuery) and the MCP tool
// `cbase_codemap` (mcp/tools/workspace.js) that calls it.
//   (1) search: exact name before prefix before substring, files too, file:line 1-based, caller/callee counts; `limit`
//   (2) callers/callees: direct, transitive with `depth` (a function met twice is "(seen)", not expanded again), callbacks and
//       HTTP bridges marked, the call site in the caller's file; callees name the external calls
//   (3) entries: every entry point reaching the function with ONE shortest chain; none => said so
//   (4) file: the functions of a file with counts and entry marks; a tail of the path is enough; ambiguous => the candidates
//   (5) a bare name several functions carry => candidates; `file` narrows it; unknown => similar names
//   (6) caps: at most LINE_MAX lines, the cut said ("… N more lines cut"); bad `depth`/`limit`/action => 400
//   (7) the index: not built => NOT_BUILT; the first line names the state; the query reads the stored cache and NEVER starts a
//       pass (no state change, not wanted)
//       and it reads the project's notes from the store (what query.js does with them: code-notes.test.js (2))
//   (8) the fence: only `query` is released from a project container, only for its own project
//   (9) the MCP tool: the route of the chat's project with `?chat=`, the answer as plain text; the action list = QUERY_ACTIONS
// Counter-probes (each run once, seen red, restored): query.js search sort without the rank tiers => (1) · tree without the `seen`
// check (expands again) => (2) · chains without the shortest-first sort => (3) · capped without the line cap => (6) · codemapQuery
// through codemapStatus (marks wanted, starts a pass) => (7) · codemapQuery without the store's notes => (7b) · fence row without `query/` (a `**` pattern) => (8) · the tool without
// `?chat=` => (9).
//
// Run (from the repo root): node --test server/backend/test/codemap-query.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CACHE_SCHEMA, codemapResponse, codemapSettled, forgetCodemaps, onCodemapState, setCodemapSeams } from "../electron/server/codemap/index.js";
import { DEPTH_MAX, LINE_MAX, NOT_BUILT, QUERY_ACTIONS, queryText } from "../electron/server/codemap/query.js";
import { fenceVerdict, checkScope } from "../electron/server/projectbox/fence.js";
import { CODEMAP_ACTIONS, CODEMAP_DEPTH_MAX } from "../electron/mcp/tools/workspace.js";
import * as store from "../electron/server/store.js";

// ── A graph in the shape of graph.js ─────────────────────────────────────────────────────────────────────────────────────────
const P = (line, character = 0) => ({ line, character });
const fn = (file, name, line, extra = {}) => ({
  id: `${file}#${extra.container ? `${extra.container}.` : ""}${name}`, file, name, kind: "function", exported: false,
  start: P(line), end: P(line + 3), selection: P(line, 9), lines: 4, ...extra,
});
const site = (line) => ({ line, character: 2, end: { line, character: 10 } });
const F = {
  route: fn("api/server.ts", "listItems", 2, { kind: "route", exported: true }),
  load: fn("api/server.ts", "loadItems", 10),
  query: fn("api/db.ts", "query", 0, { exported: true }),
  queryOther: fn("api/other.ts", "query", 5),
  queryAll: fn("api/db.ts", "queryAll", 8, { exported: true }),
  helper: fn("api/db.ts", "toQueryString", 20),
  show: fn("web/items.ts", "showItems", 0, { exported: true }),
  main: fn("tools/cli.ts", "main", 3),
  tick: fn("api/jobs.ts", "tick", 1),
};
const GRAPH = {
  version: 7,
  root: "/p",
  files: ["api/server.ts", "api/db.ts", "api/other.ts", "web/items.ts", "tools/cli.ts", "api/jobs.ts"].map((p) => ({
    path: p, language: "typescript", test: false, functions: Object.values(F).filter((f) => f.file === p).map((f) => f.id),
  })),
  functions: Object.values(F),
  edges: [
    { from: F.route.id, to: F.load.id, kind: "call", sites: [site(3)] },
    { from: F.load.id, to: F.query.id, kind: "call", sites: [site(11)] },
    { from: F.query.id, to: F.helper.id, kind: "call", sites: [site(1)] },
    { from: F.main.id, to: F.load.id, kind: "call", sites: [site(4)] },
    { from: F.tick.id, to: F.query.id, kind: "callback", sites: [site(2)] },
    { from: F.queryAll.id, to: F.query.id, kind: "call", sites: [site(9)] },
    { from: F.load.id, to: F.queryAll.id, kind: "call", sites: [site(12)] },
  ],
  external: [{ from: F.query.id, name: "prepare", where: "better-sqlite3", sites: [site(2)] }],
  bridges: [{ from: F.show.id, to: F.route.id, method: "GET", path: "/api/items" }],
  entries: [
    { key: "http:x", kind: "http", label: "GET /api/items", file: "api/server.ts", line: 30, method: "GET", path: "/api/items", targets: [F.route.id] },
    { key: "main:tools/cli.ts", kind: "main", label: "tools/cli.ts", file: "tools/cli.ts", line: 0, targets: [F.main.id] },
    { key: "scheduled:x", kind: "scheduled", label: "setInterval → tick", file: "api/jobs.ts", line: 9, targets: [F.tick.id] },
  ],
};
const READY = { state: "ready", done: 0, total: 0, version: 7 };
const ask = (body, graph = GRAPH, status = READY) => queryText(graph, body, status);
const text = (body, graph, status) => { const r = ask(body, graph, status); assert.equal(r.status, 200, r.error); return r.text; };

test("(1) search ranks the exact name first, then prefix, then substring, lists files, prints file:line 1-based and the counts; limit", () => {
  const t = text({ action: "search", query: "query" });
  const lines = t.split("\n");
  assert.match(lines[0], /^Code map \(ready, version 7, 9 functions in 6 files\)\.$/);
  const order = lines.filter((l) => /^ {2}\S+#/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
  assert.deepEqual(order, ["api/db.ts#query", "api/other.ts#query", "api/db.ts#queryAll", "api/db.ts#toQueryString"]);
  assert.ok(lines.includes("  api/db.ts#query  api/db.ts:1  (function, exported; 3 callers, 1 callees)"), t);
  assert.match(text({ action: "search", query: "db.ts" }), /Files \(1\):\n {2}api\/db\.ts {2}\(3 functions\)/);
  const one = text({ action: "search", query: "query", limit: 1 });
  assert.match(one, /Functions \(4, first 1\):\n {2}api\/db\.ts#query /);
  assert.doesNotMatch(one, /queryAll/);
  assert.match(text({ action: "search", query: "nothing-like-this" }), /Nothing matches "nothing-like-this"\./);
});

test("(2) callers and callees: direct, transitive with (seen), callback and http marked, the call site; external calls", () => {
  const direct = text({ action: "callers", function: "api/db.ts#query" });
  assert.match(direct, /Callers of api\/db\.ts#query {2}api\/db\.ts:1:/);
  assert.match(direct, / {2}api\/jobs\.ts#tick {2}api\/jobs\.ts:2 {2}\[callback\] \(call at api\/jobs\.ts:3\)/);
  assert.match(direct, / {2}api\/server\.ts#loadItems {2}api\/server\.ts:11 \(call at api\/server\.ts:12\)/);
  assert.doesNotMatch(direct, /listItems/, "depth 1 stays direct");
  const deep = text({ action: "callers", function: "api/db.ts#query", depth: 3 });
  // loadItems is reached twice (directly and through queryAll): expanded once, named again as seen
  assert.match(deep, /\n {4}api\/server\.ts#loadItems .*\(seen\)/);
  assert.equal((deep.match(/listItems/g) || []).length, 1, deep);
  assert.match(deep, /\n {6}web\/items\.ts#showItems {2}web\/items\.ts:1 {2}\[http GET \/api\/items\]/);
  assert.match(deep, /\(depth 3\):/);
  const out = text({ action: "callees", function: "query", file: "api/db.ts" });
  assert.match(out, / {2}api\/db\.ts#toQueryString {2}api\/db\.ts:21 \(call at api\/db\.ts:2\)/);
  assert.match(out, / {2}external prepare {2}\(better-sqlite3\)/);
  assert.match(text({ action: "callees", function: "api/db.ts#toQueryString" }), /\n {2}none$/);
  assert.match(text({ action: "callers", function: "tools/cli.ts#main" }), /none in the project/);
});

test("(3) entries: every entry point that reaches the function, each with its shortest chain", () => {
  const t = text({ action: "entries", function: "api/db.ts#query" });
  assert.match(t, /Entry points reaching api\/db\.ts#query/);
  assert.match(t, / {2}scheduled setInterval → tick {2}\(api\/jobs\.ts:10\)\n {4}api\/jobs\.ts#tick \[callback\] → api\/db\.ts#query/);
  assert.match(t, / {2}main tools\/cli\.ts .*\n {4}tools\/cli\.ts#main → api\/server\.ts#loadItems → api\/db\.ts#query/);
  assert.match(t, / {2}http GET \/api\/items .*\n {4}api\/server\.ts#listItems → api\/server\.ts#loadItems → api\/db\.ts#query/);
  // the shortest first: the scheduler (one step) before the two-step chains
  assert.ok(t.indexOf("scheduled") < t.indexOf("main tools"), t);
  assert.match(text({ action: "entries", function: "api/other.ts#query" }), /none found within/);
});

test("(4) file: the functions with counts and entry marks; a tail is enough; ambiguous names the candidates", () => {
  const t = text({ action: "file", file: "server.ts" });
  assert.match(t, /api\/server\.ts \(typescript\) — 2 functions:/);
  assert.match(t, / {2}listItems {2}:3 {2}\(route, exported; 1 callers, 1 callees\) {2}entry: GET \/api\/items/);
  assert.match(t, / {2}loadItems {2}:11 {2}\(function; 2 callers, 2 callees\)$/m);
  assert.match(text({ action: "file", file: "nope.ts" }), /No file "nope\.ts"/);
  const g = { ...GRAPH, files: [...GRAPH.files, { path: "web/server.ts", language: "typescript", test: false, functions: [] }] };
  assert.match(text({ action: "file", file: "server.ts" }, g), /"server\.ts" matches 2 files/);
});

test("(5) a bare name of several functions lists the candidates; file narrows it; unknown names similar ones", () => {
  const amb = text({ action: "callers", function: "query" });
  assert.match(amb, /"query" names 2 functions — pass the id/);
  assert.match(amb, / {2}api\/db\.ts#query {2}api\/db\.ts:1/);
  assert.match(amb, / {2}api\/other\.ts#query {2}api\/other\.ts:6/);
  assert.match(text({ action: "callers", function: "query", file: "other.ts" }), /Callers of api\/other\.ts#query/);
  assert.match(text({ action: "callers", function: "loadItem" }), /No function "loadItem".*Similar: api\/server\.ts#loadItems/);
  assert.equal(ask({ action: "callers" }).status, 400, "no function");
});

test("(6) caps: at most LINE_MAX lines with the cut said; bad depth, limit and action are 400", () => {
  const many = Array.from({ length: 200 }, (_, i) => fn("big.ts", `caller${i}`, i * 5));
  const target = fn("big.ts", "target", 2000);
  const g = { ...GRAPH, files: [{ path: "big.ts", language: "typescript", test: false, functions: [...many, target].map((f) => f.id) }], functions: [...many, target],
    edges: many.map((f) => ({ from: f.id, to: target.id, kind: "call", sites: [] })), bridges: [], entries: [], external: [] };
  const t = text({ action: "callers", function: "target" }, g);
  const lines = t.split("\n");
  assert.ok(lines.length <= LINE_MAX + 3, `${lines.length} lines`);
  assert.match(lines.at(-1), /^… \d+ more lines cut — /);
  assert.equal(ask({ action: "callers", function: "target", depth: DEPTH_MAX + 1 }, g).status, 400);
  assert.equal(ask({ action: "callers", function: "target", depth: 0 }, g).status, 400);
  assert.equal(ask({ action: "search", query: "x", limit: 1000 }, g).status, 400);
  assert.equal(ask({ action: "grep" }).status, 400);
  assert.equal(ask({ action: "search" }).status, 400, "search needs a query");
});

test("(7a) not built: NOT_BUILT; the first line names a state that is not ready", () => {
  const empty = { ...GRAPH, version: 0, files: [], functions: [], edges: [], bridges: [], entries: [], external: [] };
  assert.equal(text({ action: "search", query: "x" }, empty, { state: "idle", version: 0 }), NOT_BUILT);
  assert.match(text({ action: "search", query: "x" }, GRAPH, { state: "idle", version: 7 }), /^Code map \(idle, version 7, .*kept from the last time the code map was open/);
  assert.match(text({ action: "search", query: "x" }, GRAPH, { state: "indexing", version: 7, done: 3, total: 9 }), /indexing \(3\/9 files\), answers may be incomplete/);
});

test("(7b) the route answers from the stored cache and never starts a pass", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-query-")));
  const cacheDir = path.join(root, "cache");
  fs.mkdirSync(cacheDir);
  setCodemapSeams({ cacheDir, rescanMs: 0 });
  store.initStore(root); // the route reads the project's notes from the store (code-notes.test.js holds what it does with them)
  const target = { projectId: "pq", instance: null, root, base: root };
  const entry = (functions, calls = []) => ({ language: "typescript", test: false, stamp: "f:1:1", sha: "x", functions, calls });
  const a = fn("a.ts", "alpha", 0, { exported: true });
  const b = fn("b.ts", "beta", 4);
  fs.writeFileSync(path.join(cacheDir, "pq-main.json"), JSON.stringify({
    schema: CACHE_SCHEMA, version: 3, changes: null, clipped: false,
    files: { "a.ts": entry([a], [{ from: a.id, name: "beta", file: "b.ts", sel: b.selection, sites: [site(1)] }]), "b.ts": entry([b]) },
  }));
  const events = [];
  const off = onCodemapState((e) => events.push(e));
  try {
    const r = codemapResponse("query", { action: "callers", function: "beta" }, target);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.text, /^Code map \(ready, version 3, 2 functions in 2 files\)\.\nCallers of b\.ts#beta {2}b\.ts:5:\n {2}a\.ts#alpha {2}a\.ts:1 \(call at a\.ts:2\)$/);
    await new Promise((r2) => setImmediate(r2));
    await codemapSettled(target);
    assert.deepEqual(events, [], "no pass ran (a pass in a folder without git would turn unavailable)");
    // The notes of the project come from the store: a note on beta stands under the title, the `notes` action lists it.
    store.addCodeNote("pq", { id: "n1", fn: "b.ts#beta", file: "b.ts", name: "beta", text: "Beta retries twice." });
    assert.match(codemapResponse("query", { action: "callers", function: "beta" }, target).body.text, /\nNotes on b\.ts#beta \(1, newest first[^\n]*\n {2}note of \d{4}-\d\d-\d\d:\n {2}> Beta retries twice\.\nCallers of b\.ts#beta/);
    assert.match(codemapResponse("query", { action: "notes" }, target).body.text, /b\.ts#beta {2}b\.ts:5 {2}\(1 note\)\n {2}note of [\d-]+:\n {2}> Beta retries twice\./);
    assert.match(codemapResponse("query", { action: "notes" }, { ...target, projectId: "other" }).body.text, /No notes in this project\./, "per project");
    assert.equal(codemapResponse("query", { action: "search", query: "x", tests: "yes" }, target).status, 400);
    assert.equal(codemapResponse("query", { action: "nope" }, target).status, 400);
    // an unknown project: nothing stored, nothing started
    const none = codemapResponse("query", { action: "search", query: "x" }, { ...target, projectId: "never" });
    assert.equal(none.body.text, NOT_BUILT);
    assert.deepEqual(events, []);
  } finally {
    off();
    forgetCodemaps();
    setCodemapSeams(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("(8) the fence releases only the query, only for the container's own project", () => {
  const IA = { projectId: "pA", instance: "main", identifier: "pA/main", subnet: "10.230.5.0/24", ip: "10.230.5.2" };
  const v = (method, p) => fenceVerdict({ source: "10.230.5.2", token: "tA", method, path: p, instances: [IA], identifierOfToken: (t) => (t === "tA" ? "pA/main" : null) });
  const ok = v("POST", "/api/projects/pA/lsp/codemap/query");
  assert.equal(ok.verdict, "scope");
  assert.equal(ok.row.family, "code-map-query");
  for (const action of ["status", "graph", "layout", "rescan", "base"]) assert.equal(v("POST", `/api/projects/pA/lsp/codemap/${action}`).verdict, "403", action);
  assert.equal(v("GET", "/api/projects/pA/lsp/codemap/query").verdict, "403");
  const view = { project: (id) => (id === "pA" || id === "pB" ? { id, workspaceId: "w" } : null), chat: () => null, graphStartOfChild: () => null };
  const foreign = v("POST", "/api/projects/pB/lsp/codemap/query");
  assert.equal(checkScope({ instance: IA, row: foreign.row, params: foreign.params, method: "POST" }, view).ok, false, "another project");
  assert.equal(checkScope({ instance: IA, row: ok.row, params: ok.params, method: "POST" }, view).ok, true);
  assert.equal(checkScope({ instance: IA, row: ok.row, params: ok.params, method: "POST", query: new URLSearchParams("chat=foreign") }, view).ok, false, "a chat outside the instance");
});

// ── (9) The MCP tool, spawned as the app does, against a fake backend ───────────────────────────────────────────────────────────
const MCP_SCRIPT = fileURLToPath(new URL("../electron/mcp/cbase-mcp.js", import.meta.url));
function mcpCall(env, calls) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_SCRIPT], { env: { ...process.env, CBASE_TOOLS: undefined, CBASE_TOOLSET: undefined, CBASE_AGENT_DEPTH: undefined, CBASE_TOKEN: undefined, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    const results = new Map();
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id >= 2) results.set(msg.id, msg.result);
        if (results.size === calls.length) { child.kill(); resolve(calls.map((_, k) => results.get(k + 2))); }
      }
    });
    child.on("error", reject);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
    calls.forEach((c, k) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: k + 2, ...c }) + "\n"));
    setTimeout(() => { child.kill(); reject(new Error("MCP timeout")); }, 15_000).unref();
  });
}

test("(9) cbase_codemap calls the query route of the chat's project with ?chat= and answers plain text; its actions are the server's", async () => {
  assert.deepEqual(CODEMAP_ACTIONS, QUERY_ACTIONS, "the MCP copy of the actions");
  assert.equal(CODEMAP_DEPTH_MAX, DEPTH_MAX);
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/projects") return res.end(JSON.stringify([{ id: "p1", workspaceId: "w1", path: "/nowhere-p1" }, { id: "p2", workspaceId: "w2", path: "/nowhere-p2" }]));
      if (req.url.startsWith("/api/projects/p1/lsp/codemap/query")) return res.end(JSON.stringify({ text: "Code map (ready, version 1, 0 functions in 0 files).\nline two" }));
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "unexpected" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const env = { CBASE_BASE_URL: `http://127.0.0.1:${server.address().port}`, CBASE_PROJECT_ID: "p1", CBASE_WORKSPACE_ID: "w1", CBASE_CHAT_ID: "chat-7" };
    const [list, own, foreign] = await mcpCall(env, [
      { method: "tools/list", params: {} },
      { method: "tools/call", params: { name: "cbase_codemap", arguments: { action: "callers", function: "a.ts#x", depth: 2 } } },
      { method: "tools/call", params: { name: "cbase_codemap", arguments: { action: "search", query: "x", projectId: "p2" } } },
    ]);
    const tool = list.tools.find((t) => t.name === "cbase_codemap");
    assert.ok(tool, "offered to a coding chat");
    assert.deepEqual(tool.inputSchema.properties.action.enum, [...QUERY_ACTIONS]);
    assert.ok(!own.isError, JSON.stringify(own));
    assert.deepEqual(own.content, [{ type: "text", text: "Code map (ready, version 1, 0 functions in 0 files).\nline two" }], "plain text, not JSON");
    const q = seen.find((s) => s.url.includes("/lsp/codemap/query"));
    assert.equal(q.method, "POST");
    assert.equal(q.url, "/api/projects/p1/lsp/codemap/query?chat=chat-7");
    assert.deepEqual(q.body, { action: "callers", function: "a.ts#x", depth: 2 });
    assert.equal(foreign.isError, true, "a project of another workspace");
    assert.match(foreign.content[0].text, /does not belong to this chat's workspace/);
    assert.equal(seen.filter((s) => s.url.includes("/p2/")).length, 0);
  } finally { server.close(); }
});
