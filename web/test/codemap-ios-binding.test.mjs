// The code map on iOS (read version: search, a function's neighbourhood and code, the status line) against the web's code map.
//
// (1) EXECUTED: `mobile/CbaseMobile/Code/CodemapCore.swift` (with `Models/JSONValue.swift`, its only dependency) runs under
//     `xcrun swift` on the same raw server answers the web's functions get here (web/src/lib/api/codemap.ts, web/src/lib/codemap.ts,
//     web/src/lib/codemap-sync.ts, compiled with tsc):
//     - normalising: function ids, file list, edges, bridges, entries, classes, constructs equal `normCodemapGraph` (messy input:
//       entries without identity, duplicates, edges to unknown functions);
//     - search: `Codemap.search(withoutTests(graph))` equals `searchMap(filterGraph(graph, DEFAULT_FILTERS))` for several queries;
//     - callers/callees equal the rule of the web's flow panel (CodemapFlow.tsx: edges, bridges, constructs; anchored below);
//     - the entry points reaching a function equal the entries of the web's `chain(key)` (fixture ids whose chain reaches no bridge
//       FORWARD — the web also lights entries a function calls over HTTP; iOS names only the ones that reach it);
//     - the endpoints a function serves equal the web's `endpointsOf` (the label on a handler's block and row);
//     - the status line equals `statusLines` sentence by sentence (state, reason code, languages);
//     - the instance parameter equals the web's `chatTarget` (lib/chat-tabs.ts).
// (2) TEXT: the sheet asks the web's routes (`/lsp/codemap/status` with the five wait fields, `/lsp/codemap/graph` with `tests`,
//     `/files/read`), every call with `CodeInstance.query(instance)`; the chat header offers it (`chat-codemap`) for a chat with a
//     project, presenting `CodemapSheet` with the chat's instance.
//
// BUILT-IN SABOTAGE: copies of the Swift core with ONE changed spot run in the same `swift` process; each must break its check.
//
// macOS only (tools/check/latch.json `onlyMacOS`). Run:  node --test --test-reporter=tap web/test/codemap-ios-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const webDir = path.join(repo, "web");
const app = path.join(repo, "mobile", "CbaseMobile");
const CORE = fs.readFileSync(path.join(app, "Code", "CodemapCore.swift"), "utf8");
const JSONVALUE = fs.readFileSync(path.join(app, "Models", "JSONValue.swift"), "utf8");
const SHEET = fs.readFileSync(path.join(app, "Code", "CodemapSheet.swift"), "utf8");
const CHAT = fs.readFileSync(path.join(app, "Chat", "ChatView.swift"), "utf8");
const FLOW = fs.readFileSync(path.join(webDir, "src", "components", "codemap", "CodemapFlow.tsx"), "utf8");

// ── The web's modules, compiled ──────────────────────────────────────────────────────────────────────────────────────────────────
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-ios-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILES = { "api/core.ts": "lib/api/core.ts", "api/codemap.ts": "lib/api/codemap.ts", "codemap.ts": "lib/codemap.ts", "codemap-sync.ts": "lib/codemap-sync.ts", "chat-tabs.ts": "lib/chat-tabs.ts" };
for (const [to, from] of Object.entries(FILES)) fs.writeFileSync(path.join(src, to), fs.readFileSync(path.join(webDir, "src", from), "utf8"));
try {
  execFileSync(process.execPath, [tsc, ...Object.keys(FILES).filter((f) => f !== "chat-tabs.ts").map((f) => path.join(src, f)), "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  if (!fs.existsSync(path.join(out, "codemap.js"))) throw new Error(`tsc: ${String(e.stdout || "")}${String(e.stderr || "")}`.slice(0, 4000));
}
const load = (f) => import(pathToFileURL(path.join(out, f)).href);
const API = await load("api/codemap.js");
const MAP = await load("codemap.js");
const SYNC = await load("codemap-sync.js");
// chat-tabs.ts imports half the web; its `chatTarget` is cut out and compiled alone (anchored: the function must exist as written).
const tabs = fs.readFileSync(path.join(webDir, "src", "lib", "chat-tabs.ts"), "utf8");
const ctStart = tabs.indexOf("export function chatTarget(");
assert.ok(ctStart >= 0, "lib/chat-tabs.ts lost `chatTarget`");
const ctText = tabs.slice(ctStart, tabs.indexOf("\n}\n", ctStart) + 3);
const folder = /MACHINE_FOLDER = \/.+\/;$/m.exec(tabs)?.[0];
assert.ok(folder, "lib/chat-tabs.ts lost `MACHINE_FOLDER`");
fs.writeFileSync(path.join(src, "chat-target.ts"), `type TabTarget = { apiBase: string; instance: string | null };\nconst ${folder}\n${ctText}`);
execFileSync(process.execPath, [tsc, path.join(src, "chat-target.ts"), "--outDir", path.join(tmp, "ct"), "--module", "es2022", "--target", "es2022", "--strict", "--types", "node", "--skipLibCheck"], { stdio: "pipe", cwd: webDir });
const { chatTarget } = await import(pathToFileURL(path.join(tmp, "ct", "chat-target.js")).href);

// ── Fixture: raw server answers ──────────────────────────────────────────────────────────────────────────────────────────────────
const fn = (file, name, line, o = {}) => ({ id: `${file}#${o.container ? `${o.container}.` : ""}${name}${o.n ? `~${o.n}` : ""}`, file, name, container: o.container, kind: o.kind ?? "function", start: { line, character: 2 }, end: { line: line + (o.len ?? 4), character: 1 }, exported: o.exported });
const FUNCS = [
  fn("server/routes.ts", "listUsers", 10, { kind: "route" }),
  fn("server/routes.ts", "createUser", 30, { kind: "route" }),
  fn("server/db.ts", "query", 5, { exported: true }),
  fn("server/db.ts", "queryAll", 20),
  fn("server/db.ts", "Pool", 40, { container: "Db" }),
  fn("server/users.ts", "loadUser", 3),
  fn("server/users.ts", "loadUser", 13, { n: 2 }),
  fn("web/api.ts", "fetchUsers", 1),
  fn("web/page.tsx", "UsersPage", 4),
  fn("web/util.ts", "user", 2),
  fn("cli/main.py", "main", 1),
  fn("cli/main.py", "run_query", 9),
  fn("server/users.test.ts", "testLoad", 1),
  fn("lonely.ts", "orphanQuery", 1),
];
const id = (file, name) => FUNCS.find((f) => f.file === file && (f.container ? `${f.container}.${f.name}` : f.name) === name).id;
const ID = {
  list: id("server/routes.ts", "listUsers"), create: id("server/routes.ts", "createUser"), query: id("server/db.ts", "query"),
  queryAll: id("server/db.ts", "queryAll"), pool: id("server/db.ts", "Db.Pool"), load: "server/users.ts#loadUser", load2: "server/users.ts#loadUser~2",
  fetch: id("web/api.ts", "fetchUsers"), page: id("web/page.tsx", "UsersPage"), user: id("web/util.ts", "user"), main: id("cli/main.py", "main"),
  run: id("cli/main.py", "run_query"), testLoad: id("server/users.test.ts", "testLoad"), orphan: id("lonely.ts", "orphanQuery"),
};
const site = { line: 3, character: 4, end: { line: 3, character: 9 } };
const RAW_GRAPH = {
  version: 7, root: "/w/p", clipped: { files: 0 },
  files: [
    { path: "server/routes.ts", language: "typescript", functions: [ID.list, ID.create, "nope"] },
    { path: "server/db.ts", language: "typescript" },
    { path: "server/users.ts", language: "typescript" },
    { path: "server/users.test.ts", language: "typescript", test: true },
    { path: "web/api.ts", language: "typescript" }, { path: "web/page.tsx", language: "typescript" }, { path: "web/util.ts", language: "typescript" },
    { path: "cli/main.py", language: "python" },
    { path: "README.md" }, { path: "README.md" }, { nopath: true },
  ],
  functions: [...FUNCS, { id: "bad#x", file: "bad.ts" }, { ...FUNCS[0], name: "duplicate" }, "junk"],
  edges: [
    { from: ID.list, to: ID.load, kind: "call", sites: [site] }, { from: ID.load, to: ID.query, sites: [site] }, { from: ID.load2, to: ID.queryAll, kind: "callback" },
    { from: ID.create, to: ID.load2 }, { from: ID.query, to: ID.query }, { from: ID.queryAll, to: ID.pool },
    { from: ID.page, to: ID.fetch }, { from: ID.main, to: ID.run }, { from: ID.run, to: ID.query },
    { from: ID.testLoad, to: ID.load }, { from: ID.orphan, to: ID.queryAll }, { from: "ghost#fn", to: ID.query }, { from: ID.list, to: "ghost#fn" },
  ],
  bridges: [{ from: ID.fetch, to: ID.list, method: "GET", path: "/users" }, { from: ID.fetch, to: "ghost#fn", path: "/x" }],
  entries: [
    { key: "GET /users", kind: "http", label: "GET /users", file: "server/routes.ts", line: 10, method: "GET", path: "/users", targets: [ID.list] },
    { key: "POST /users", kind: "http", label: "POST /users", file: "server/routes.ts", line: 30, targets: [ID.create, "ghost#fn"] },
    { key: "page:/users", kind: "page", label: "/users", file: "web/page.tsx", line: 4, targets: [ID.page] },
    { key: "main:cli", kind: "main", label: "cli/main.py", file: "cli/main.py", line: 1, targets: [ID.main] },
    { key: "GET /users", kind: "http", label: "dup", file: "x", targets: [] }, { key: "k", kind: "weird", label: "l", file: "f" },
  ],
  classes: [{ id: "class:server/db.ts#Conn", file: "server/db.ts", name: "Conn", line: 50 }, { id: "noprefix", file: "f", name: "n" }],
  constructs: [{ from: ID.pool, to: "class:server/db.ts#Conn", sites: [site] }, { from: ID.pool, to: "noprefix" }],
};
const QUERIES = ["user", "USER", "query", "db", "load", "server/", "main", " pool ", "zzz", "", "users.test", "Db.Pool", ".py"];
const NEIGHBOURS = [ID.query, ID.load, ID.list, ID.pool, ID.fetch, ID.queryAll];
// Ids whose chain reaches no bridge forward (see the head).
const REACHING = [ID.query, ID.queryAll, ID.pool, ID.load, ID.list, ID.run, ID.orphan, ID.user];
const STATUSES = [
  { state: "ready", version: 7, done: 10, total: 10 },
  { state: "indexing", done: 3, total: 10 },
  { state: "indexing", done: 3 },
  { state: "idle" },
  { state: "paused", reason: "agent" },
  { state: "paused", reason: "memory" },
  { state: "unavailable", reason: "no_repo" },
  { state: "unavailable" },
  { state: "unavailable", reason: "brand_new" },
  { state: "exploded" },
  { state: "ready", version: 2, languages: { python: { state: "unavailable", reason: "missing" }, typescript: { state: "ok" }, ts: { state: "starting" }, javascript: "junk" } },
  "junk",
];
const INSTANCES = [["p1", null], ["p1", ""], ["p1", "main"], ["p1", "copy-k1"], ["p1", " copy-k2 "]];

// ── Swift run (real core + sabotaged copies) ─────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "search: prefix ranks like contains": { old: "if n.hasPrefix(q) { return 1 }", fresh: "if n.hasPrefix(q) { return 2 }", catches: "search" },
  "graph: edges from unknown functions kept": { old: "let to = str(x[\"to\"]), ids.contains(from), valid.contains(to)", fresh: "let to = str(x[\"to\"]), valid.contains(to)", catches: "neighbours" },
  "reaching: bridges not walked back": { old: "for e in g.edges + g.bridges where e.from != e.to { back", fresh: "for e in g.edges where e.from != e.to { back", catches: "reaching" },
  "status: idle reads as up to date": { old: "case \"idle\": out.append(.starting)", fresh: "case \"idle\": out.append(.upToDate)", catches: "status" },
  "instance: main kept as a copy": { old: "name.isEmpty || name == \"main\" ? nil", fresh: "name.isEmpty ? nil", catches: "instance" },
  "endpoints: every entry kind labels its target": { old: "where e.kind == \"http\" && e.targets.contains(id)", fresh: "where e.targets.contains(id)", catches: "endpoints" },
  "neighbours: constructs dropped": { old: "for e in g.edges + g.bridges + g.constructs where e.from != e.to {", fresh: "for e in g.edges + g.bridges where e.from != e.to {", catches: "neighbours" },
};

const program = (E) => `
func run_${E}(_ input: JSONValue) -> [String: Any] {
    let full = ${E}.graph(input["graph"])
    let g = ${E}.withoutTests(full)
    func word(_ l: ${E}.Line) -> String {
        switch l {
        case .unreachable(let e): return "unreachable:" + e
        case .loading: return "loading"
        case .starting: return "starting"
        case .indexing(let d, let t): return "indexing:\\(d)/\\(t)"
        case .indexingUnknown: return "indexing"
        case .agentPaused: return "agent"
        case .reason(let r): return "reason:" + (r ?? "-")
        case .upToDate: return "ready"
        case .language(let n, let r): return "language:" + n + ":" + (r ?? "-")
        }
    }
    let strings: (JSONValue?) -> [String] = { ($0?.arrayValue ?? []).compactMap(\\.stringValue) }
    var graph: [String: Any] = ["root": full.root, "clipped": full.clipped]
    graph["version"] = full.version.map { $0 as Any } ?? NSNull()
    graph["functions"] = full.functions.map { (f: ${E}.Function) -> [String] in
        [f.id, f.file, f.name, f.container ?? "", f.kind, f.exported ? "x" : "", "\\(f.start.line):\\(f.start.character)", "\\(f.end.line)", "\\(f.lines)"]
    }
    graph["files"] = full.files.map { (d: ${E}.File) -> [String] in [d.path, d.language ?? "", d.test ? "test" : "", d.functions.joined(separator: ",")] }
    graph["edges"] = full.edges.map { (e: ${E}.Edge) -> [String] in [e.from, e.to, e.kind] }
    graph["bridges"] = full.bridges.map { (e: ${E}.Edge) -> [String] in [e.from, e.to] }
    graph["entries"] = full.entries.map { (e: ${E}.Entry) -> [String] in [e.key, e.kind, e.label, e.file, "\\(e.line)", e.targets.joined(separator: ",")] }
    graph["classes"] = full.classes.map { (c: ${E}.ClassRef) -> [String] in [c.id, c.name, "\\(c.line)"] }
    graph["constructs"] = full.constructs.map { (e: ${E}.Edge) -> [String] in [e.from, e.to] }
    let search: [[[String]]] = strings(input["queries"]).map { q in ${E}.search(g, query: q, limit: 40).map { [$0.kind, $0.key, $0.label, $0.detail] } }
    let neighbours: [[[String]]] = strings(input["neighbours"]).map { id in let n = ${E}.neighbours(full, of: id); return [n.callers, n.callees] }
    let reaching: [[String]] = strings(input["reaching"]).map { id in ${E}.entriesReaching(g, id).map(\\.key) }
    let endpoints: [[String]] = full.functions.map { ${E}.endpoints(full, of: $0.id) }
    var status: [[String]] = (input["statuses"]?.arrayValue ?? []).map { s in ${E}.statusLines(${E}.status(s), error: nil).map(word) }
    status.append(${E}.statusLines(nil, error: nil).map(word))
    status.append(${E}.statusLines(nil, error: "boom").map(word))
    let instance: [String] = (input["instances"]?.arrayValue ?? []).map { p in
        let pair = p.arrayValue ?? []
        var chat: String? = nil
        if case .string(let c) = pair[1] { chat = c }
        return ${E}.instanceParam(projectId: pair[0].stringValue ?? "", chatInstance: chat) ?? "-"
    }
    return ["graph": graph, "search": search, "neighbours": neighbours, "reaching": reaching, "endpoints": endpoints, "status": status, "instance": instance]
}
`;

function swiftRun() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-swift-"));
  const names = ["Codemap", ...Object.keys(SABOTAGES).map((_, i) => `CodemapS${i}`)];
  const copies = Object.values(SABOTAGES).map((s, i) => {
    assert.equal(CORE.split(s.old).length - 1, 1, `sabotage spot is stale (not exactly once in CodemapCore.swift): ${s.old}`);
    return CORE.replace(s.old, s.fresh).replace("enum Codemap {", `enum CodemapS${i} {`).replace(/^import Foundation$/m, "");
  });
  const data = path.join(dir, "data.json");
  fs.writeFileSync(data, JSON.stringify({ graph: RAW_GRAPH, statuses: STATUSES, queries: QUERIES, neighbours: NEIGHBOURS, reaching: REACHING, instances: INSTANCES }));
  const file = path.join(dir, "main.swift");
  fs.writeFileSync(file, `${JSONVALUE}\n${CORE}\n${copies.join("\n")}\n${names.map(program).join("\n")}
let input = try! JSONDecoder().decode(JSONValue.self, from: try! Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(data)})))
let all: [String: Any] = [${names.map((n) => `"${n}": run_${n}(input)`).join(", ")}]
print(String(decoding: try! JSONSerialization.data(withJSONObject: all), as: UTF8.self))
`);
  try {
    const text = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
    return JSON.parse(text.trim().split("\n").at(-1));
  } catch (e) {
    assert.fail(`CodemapCore.swift could not be executed (xcrun swift): ${String(e.stderr || e.message).slice(0, 4000)}`);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
const RUN = swiftRun();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── The web's expectation ────────────────────────────────────────────────────────────────────────────────────────────────────────
const WEB = (() => {
  const full = API.normCodemapGraph(RAW_GRAPH);
  const g = MAP.filterGraph(full, MAP.DEFAULT_FILTERS);
  // CodemapFlow.tsx `neighbours` (anchored in test (2)).
  const neighbours = (id) => {
    const callers = new Set(), callees = new Set();
    for (const e of [...full.edges, ...full.bridges, ...full.constructs]) {
      if (e.from === e.to) continue;
      if (e.to === id) callers.add(e.from);
      if (e.from === id) callees.add(e.to);
    }
    return [[...callers], [...callees]];
  };
  const open = Object.fromEntries(MAP.ENTRY_GROUPS.map((k) => [k, true]));
  const view = MAP.entriesView(g, open, MAP.DEFAULT_FILTERS).view;
  const order = g.entries.map((e) => e.key);
  // an HTTP entry is no node of the entries view: its handler is (lib/codemap.ts `entriesView`), so it counts when its handler lights
  const reaching = (id) => { const lit = view.chain(id).nodes; return g.entries.filter((e) => lit.has(`entry:${e.key}`) || (e.kind === "http" && e.targets.some((t) => lit.has(t)))).map((e) => e.key); };
  const eps = MAP.endpointsOf(full);
  const reasonOf = (sentence) => {
    const code = Object.entries(SYNC.REASON_TEXT).find(([, text]) => text === sentence.key)?.[0];
    if (code) return code;
    if (sentence.key === SYNC.UNKNOWN_REASON) return sentence.values.reason;
    if (sentence.key === "The code map is not available here.") return "-";
    throw new Error(`unknown reason sentence ${sentence.key}`);
  };
  const word = (s) => {
    switch (s.key) {
      case "Code map unreachable: {error}": return `unreachable:${s.values.error}`;
      case "Loading the code map…": return "loading";
      case "Starting the index…": return "starting";
      case "Indexing {done} of {total} files": return `indexing:${s.values.done}/${s.values.total}`;
      case "Indexing…": return "indexing";
      case "Up to date": return "ready";
      case "{language}: {reason}": return `language:${s.values.language}:${reasonOf(s.sub)}`;
      default: return `reason:${reasonOf(s)}`;
    }
  };
  // `paused` without a reason (or "agent") is its own sentence on the web; the reason table maps "agent" to the same words.
  const wordPaused = (st, s) => (st.state === "paused" && (!st.reason || st.reason === "agent") ? "agent" : word(s));
  const status = STATUSES.map((raw) => { const st = API.normCodemapStatus(raw); return SYNC.statusLines(st, null).map((s, i) => (i === 0 ? wordPaused(st, s) : word(s))); });
  status.push(SYNC.statusLines(null, null).map(word), SYNC.statusLines(null, "boom").map(word));
  return {
    graph: {
      version: full.version, root: full.root, clipped: full.clipped,
      functions: full.functions.map((f) => [f.id, f.file, f.name, f.container ?? "", f.kind, f.exported ? "x" : "", `${f.start.line}:${f.start.character}`, `${f.end.line}`, `${f.lines}`]),
      files: full.files.map((d) => [d.path, d.language ?? "", d.test ? "test" : "", d.functions.join(",")]),
      edges: full.edges.map((e) => [e.from, e.to, e.kind]),
      bridges: full.bridges.map((b) => [b.from, b.to]),
      entries: full.entries.map((e) => [e.key, e.kind, e.label, e.file, `${e.line}`, e.targets.join(",")]),
      classes: full.classes.map((c) => [c.id, c.name, `${c.line}`]),
      constructs: full.constructs.map((c) => [c.from, c.to]),
    },
    search: QUERIES.map((q) => MAP.searchMap(g, q, 40).map((h) => [h.kind, h.key, h.label, h.detail])),
    neighbours: NEIGHBOURS.map(neighbours),
    reaching: REACHING.map(reaching),
    endpoints: full.functions.map((f) => eps.get(f.id) ?? []),
    status,
    instance: INSTANCES.map(([p, i]) => chatTarget({ workspaceId: "w", projectId: p, instance: i }).instance ?? "-"),
  };
})();

const CHECKS = ["graph", "search", "neighbours", "reaching", "endpoints", "status", "instance"];
for (const k of CHECKS) {
  test(`(1) iOS ${k} equals the web's`, () => {
    assert.deepEqual(RUN.Codemap[k], WEB[k]);
  });
}

test("(1) the fixture says something: hits, neighbours, entries and copies are not empty", () => {
  assert.ok(WEB.search.filter((h) => h.length > 1).length >= 6, "most queries must find several things");
  assert.ok(WEB.search[0].some((h) => h[0] === "file") && WEB.search[0].some((h) => h[0] === "function"), "'user' finds files and functions");
  assert.ok(WEB.reaching.filter((r) => r.length >= 2).length >= 2, "some functions are reached by several entries");
  assert.ok(WEB.reaching.some((r) => r.length === 0), "the orphan is reached by none");
  assert.ok(WEB.neighbours.some(([, callees]) => callees.some((c) => c.startsWith("class:"))), "a constructed class is a callee");
  assert.ok(WEB.status.some((l) => l.some((w) => w.startsWith("language:"))), "a broken language is named");
  assert.deepEqual(WEB.instance, ["-", "-", "-", "p1/copy-k1", "p1/copy-k2"]);
  assert.deepEqual(WEB.endpoints.filter((l) => l.length).sort(), [["GET /users"], ["POST /users"]], "two handlers carry their endpoint, the page and the program none");
});

Object.entries(SABOTAGES).forEach(([name, s], i) => {
  test(`(1) sabotage is caught: ${name}`, () => {
    assert.notDeepEqual(RUN[`CodemapS${i}`][s.catches], WEB[s.catches], `the check "${s.catches}" did not notice the sabotage`);
  });
});

// ── (2) Text bindings ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(2) the web's flow panel still counts callers and callees from edges, bridges and constructs", () => {
  assert.ok(FLOW.includes("for (const e of [...graph.edges, ...graph.bridges, ...graph.constructs]) {"), "CodemapFlow.tsx changed its neighbour rule — follow it in CodemapCore.swift `neighbours`");
});

test("(2) the function page names the endpoints it serves, and a callee over HTTP the endpoint the call goes to", () => {
  assert.match(SHEET, /ForEach\(Codemap\.endpoints\(graph, of: fn\.id\), id: \\\.self\) \{ ep in\s*Label\(ep, systemImage: "globe"\)/);
  assert.match(SHEET, /overHTTP: Set\(graph\.bridges\.filter \{ \$0\.from == fn\.id \}\.map\(\\\.to\)\)\)/);
  assert.match(SHEET, /let ep = overHTTP\.contains\(other\) \? Codemap\.endpoints\(graph, of: other\)\.first : nil/);
});

test("(2) the sheet asks the web's routes, each with the instance", () => {
  const routes = [...SHEET.matchAll(/"\\\(apiBase\)(\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(routes.sort(), ["/files/read", "/lsp/codemap/graph", "/lsp/codemap/status"]);
  assert.equal(API.codemapPath({ apiBase: "/api/projects/p", instance: null }, "status"), "/api/projects/p/lsp/codemap/status");
  assert.equal(API.codemapPath({ apiBase: "/api/projects/p", instance: null }, "graph"), "/api/projects/p/lsp/codemap/graph");
  const calls = [...SHEET.matchAll(/client\.(post|get)\("\\\(apiBase\)[^\n]*/g)].map((m) => m[0]);
  assert.equal(calls.length, 3, "three calls");
  for (const c of calls) assert.match(c, /instanceQuery/, `call without the instance: ${c}`);
  assert.match(SHEET, /private var instanceQuery: \[URLQueryItem\] \{ CodeInstance\.query\(instance\) \}/);
  assert.match(SHEET, /\["tests": \.bool\(false\)\]/, "graph body carries `tests`");
  for (const k of ["state", "reason", "version", "done", "total"]) assert.match(SHEET, new RegExp(`"${k}": `), `the wait body lacks ${k}`);
});

test("(2) the chat header offers the code map for a chat with a project, in the chat's instance", () => {
  // A connected machine has none yet.
  assert.match(CHAT, /if timelineProjectId != nil, model\.machineBase == nil \{\s*HeaderButton\(systemImage: "[^"]+", label: L\("Code map"\), identifier: "chat-codemap"\) \{\s*codemapSheet = true/);
  assert.match(CHAT, /\.sheet\(isPresented: \$codemapSheet\) \{\s*if let client = state\.client, let pid = timelineProjectId \{\s*CodemapSheet\(client: client, workspaceId: model\.chat\.workspaceId, projectId: pid,[\s\S]{0,200}chatInstance: model\.chat\.instance,[\s\S]{0,400}?\}\)\s*\.cbSheet\(/);
  assert.match(SHEET, /let instance = Codemap\.instanceParam\(projectId: projectId, chatInstance: chatInstance\)/);
  assert.match(SHEET, /CodemapModel\(client: client, apiBase: "\/api\/projects\/\\\(projectId\)", instance: instance\)/);
});
