// Notes on the code map's functions on iOS (spec "Notizen an Funktionen der Codekarte", NO4) against the web's rules.
//
// (1) EXECUTED: `mobile/CbaseMobile/Code/CodemapNotesCore.swift` (with `Code/CodemapCore.swift` and `Models/JSONValue.swift`)
//     runs under `xcrun swift` on the same raw answers the web's functions get here (web/src/lib/codemap-notes.ts and the
//     normaliser of web/src/lib/api/notes.ts, compiled with tsc):
//     - the normaliser: a messy list (no id, no function, no name, no updatedAt, junk) equals the web's `normCodeNotes`;
//     - the order (newest first by creation, the id breaks a tie), the notes per function and their counts;
//     - the orphans (NO1) against a graph, against an unknown graph (none) and an empty one (all);
//     - the first line (markdown markers off, cut at 100 and at 12), what a new note is bound to, whether a text may be saved
//       (trim, the cap of 8000 counted in UTF-16 units like the web and the server).
// (2) TEXT: the model asks the contract's routes (the same paths as web/src/lib/api/notes.ts); the function page shows the notes
//     section for its function; every function row carries the grey mark with the count; the editor and the orphans go through
//     `.cbSheet`; delete asks first; every UI string of the notes has its German pair.
//
// BUILT-IN SABOTAGE: copies of the Swift core with ONE changed spot run in the same `swift` process; each must break its check.
//
// macOS only (tools/check/latch.json `onlyMacOS`). Run:  node --test --test-reporter=tap web/test/codemap-notes-ios.test.mjs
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
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const CORE = read(app, "Code", "CodemapNotesCore.swift");
const MAPCORE = read(app, "Code", "CodemapCore.swift");
const JSONVALUE = read(app, "Models", "JSONValue.swift");
const VIEW = read(app, "Code", "CodemapNotes.swift");
const SHEET = read(app, "Code", "CodemapSheet.swift");
const LOCDE = fs.readdirSync(path.join(app, "Kit")).filter((f) => /^LocDE.*\.swift$/.test(f)).map((f) => read(app, "Kit", f)).join("\n");

// The web's sources. Until the web part of the notes is on main they come from its branch (the fallback goes once it is merged).
const WEB_BRANCH = "worktree-agent-a547ea4c518c679cf";
function webSource(rel) {
  const p = path.join(webDir, "src", rel);
  if (fs.existsSync(p)) return fs.readFileSync(p, "utf8");
  return execFileSync("git", ["show", `${WEB_BRANCH}:web/src/${rel}`], { cwd: repo, encoding: "utf8" });
}

// ── The web's modules, compiled ──────────────────────────────────────────────────────────────────────────────────────────────────
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-notes-ios-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILES = { "api/core.ts": "lib/api/core.ts", "api/codemap.ts": "lib/api/codemap.ts", "api/notes.ts": "lib/api/notes.ts", "codemap-notes.ts": "lib/codemap-notes.ts" };
const WEB_NOTES_API = webSource("lib/api/notes.ts");
for (const [to, from] of Object.entries(FILES)) fs.writeFileSync(path.join(src, to), webSource(from));
try {
  execFileSync(process.execPath, [tsc, ...Object.keys(FILES).map((f) => path.join(src, f)), "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  if (!fs.existsSync(path.join(out, "codemap-notes.js"))) throw new Error(`tsc: ${String(e.stdout || "")}${String(e.stderr || "")}`.slice(0, 4000));
}
const load = (f) => import(pathToFileURL(path.join(out, f)).href);
const MAPAPI = await load("api/codemap.js");
const NAPI = await load("api/notes.js");
const N = await load("codemap-notes.js");

// ── Fixture ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const fn = (file, name, line, o = {}) => ({
  id: `${file}#${o.container ? `${o.container}.` : ""}${name}`, file, name, container: o.container, kind: o.kind ?? "function",
  start: { line, character: 0 }, end: { line: line + 4, character: 1 },
});
const FUNCS = [
  fn("server/db.ts", "query", 5), fn("server/db.ts", "Pool", 40, { container: "Db" }), fn("server/users.ts", "loadUser", 13),
  fn("web/api.ts", "fetchUsers", 1), fn("server/db.ts", "<module>", 0, { kind: "module" }), fn("lib/x.ts", "pad", 2, { container: "" }),
];
const RAW_GRAPH = {
  version: 1, root: "/w/p", files: [...new Set(FUNCS.map((f) => f.file))].map((p) => ({ path: p, language: "typescript" })),
  functions: FUNCS, edges: [], bridges: [], entries: [], classes: [], constructs: [],
};
const Q = FUNCS[0].id, POOL = FUNCS[1].id, LOAD = FUNCS[2].id;
const note = (id, fnId, at, o = {}) => ({ id, fn: fnId, file: "server/db.ts", name: o.name ?? "x", text: o.text ?? `note ${id}`, createdAt: at, updatedAt: o.updated ?? at });
const NOTES = { notes: [
  note("n1", Q, "2026-12-10T10:00:00.000Z"),
  note("n2", Q, "2026-12-12T10:00:00.000Z", { updated: "2026-12-14T10:00:00.000Z" }),
  note("n3", POOL, "2026-12-11T10:00:00.000Z"),
  note("n4", Q, "2026-12-12T10:00:00.000Z"),
  note("n5", "server/gone.ts#old", "2026-12-13T10:00:00.000Z"),
  note("n6", LOAD, "2026-12-09T10:00:00.000Z"),
  note("n7", "server/gone.ts#older", "2026-12-01T10:00:00.000Z"),
  note("n0", Q, "2026-12-12T10:00:00.000Z"),
] };
const MESSY = { notes: [
  { id: "a", fn: "f#x", file: "f", name: "X", text: "t", createdAt: "c", updatedAt: "u" },
  { id: "b", fn: "f#y", text: 3, createdAt: "c" },
  { id: "", fn: "f#z" }, { id: "c" }, { fn: "f#q" }, "junk", null, 7,
  { id: "d", fn: "f#w", name: "", file: 4, updatedAt: "u" },
] };
const TEXTS = [
  "# Heading\nbody", "\n\n   \n> quoted **bold** line", "- [x] done item", "  * [ ] open", "12) numbered `code` here", "~~gone~~ and __u__",
  "## > - nested markers", "plain", "", "   \n\t", `${"word ".repeat(30)}end`, `${"a".repeat(98)}     b`, "Ä ö ü ß längere Zeile mit Umlauten bis hier",
  "-no space list", "#nospace", "1.5 is a number", "+ plus item\nsecond",
];
const OKS = ["", "   ", "a", " a ", "x".repeat(8000), "x".repeat(8001), ` ${"x".repeat(8000)} \n`, "ä".repeat(8000), "\u{1F600}".repeat(4000), "\u{1F600}".repeat(4001)];

// ── Swift run (real core + sabotaged copies) ─────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "order: oldest first": { old: ": a.createdAt > b.createdAt", fresh: ": a.createdAt < b.createdAt", catches: "order" },
  "order: a tie broken the other way": { old: "? a.id > b.id", fresh: "? a.id < b.id", catches: "order" },
  "norm: a note without its name keeps the empty name": { old: "name: name.isEmpty ? fn : name", fresh: "name: name", catches: "norm" },
  "norm: a note without its function kept": { old: "guard !id.isEmpty, !fn.isEmpty else", fresh: "guard !id.isEmpty else", catches: "norm" },
  "norm: no updatedAt stays empty": { old: "updatedAt: updatedAt.isEmpty ? createdAt : updatedAt", fresh: "updatedAt: updatedAt", catches: "norm" },
  "counts: one per function": { old: "$0.isEmpty ? nil : $0.count", fresh: "$0.isEmpty ? nil : 1", catches: "counts" },
  "orphans: an unknown graph makes all notes orphans": { old: "guard let functionIds else { return [] }", fresh: "guard let functionIds else { return newestFirst(notes) }", catches: "orphans" },
  "firstLine: emphasis kept": { old: "s = emphasisRe.stringByReplacingMatches", fresh: "_ = emphasisRe.stringByReplacingMatches", catches: "firstLine" },
  "firstLine: cut one later": { old: "line.substring(to: max - 1)", fresh: "line.substring(to: max)", catches: "firstLine" },
  "firstLine: list markers kept": { old: "|[-*+]\\\\s+(?:", fresh: "|[=]\\\\s+(?:", catches: "firstLine" },
  "target: the class left out": { old: "f.container.flatMap { $0.isEmpty ? nil : \"\\($0).\\(f.name)\" } ?? f.name", fresh: "f.name", catches: "target" },
  "textOk: characters instead of UTF-16 units": { old: ".utf16.count", fresh: ".count", catches: "textOk" },
};

const program = (E) => `
func run_${E}(_ input: JSONValue) -> [String: Any] {
    let g = Codemap.graph(input["graph"])
    let strings: (JSONValue?) -> [String] = { ($0?.arrayValue ?? []).compactMap { if case .string(let s) = $0 { return s }; return nil } }
    func plain(_ n: ${E}.Note) -> [String: Any] {
        ["id": n.id, "fn": n.fn, "file": n.file, "name": n.name, "text": n.text, "createdAt": n.createdAt, "updatedAt": n.updatedAt]
    }
    let notes = ${E}.notes(input["notes"])
    var out: [String: Any] = [:]
    out["norm"] = ${E}.notes(input["messy"]).map(plain)
    out["order"] = ${E}.newestFirst(notes).map(\\.id)
    out["byFn"] = ${E}.byFn(notes).mapValues { $0.map(\\.id) }
    out["counts"] = ${E}.counts(${E}.byFn(notes))
    out["orphans"] = [${E}.orphans(notes, functionIds: g.functions.map(\\.id)).map(\\.id), ${E}.orphans(notes, functionIds: nil).map(\\.id),
                      ${E}.orphans(notes, functionIds: []).map(\\.id)]
    let texts = strings(input["texts"])
    out["firstLine"] = texts.map { ${E}.firstLine($0) } + texts.map { ${E}.firstLine($0, max: 12) }
    out["target"] = g.functions.map { f -> [String] in let t = ${E}.target(f); return [t.fn, t.file, t.name] }
    out["textOk"] = strings(input["oks"]).map { ${E}.textOk($0) }
    return out
}
`;

function swiftRun() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-notes-swift-"));
  const names = ["CodemapNotes", ...Object.keys(SABOTAGES).map((_, i) => `CodemapNotesS${i}`)];
  const copies = Object.values(SABOTAGES).map((s, i) => {
    assert.equal(CORE.split(s.old).length - 1, 1, `sabotage spot is stale (not exactly once in CodemapNotesCore.swift): ${s.old}`);
    return CORE.replace(s.old, s.fresh).replace("enum CodemapNotes {", `enum CodemapNotesS${i} {`).replace(/^import Foundation$/m, "");
  });
  const data = path.join(dir, "data.json");
  fs.writeFileSync(data, JSON.stringify({ graph: RAW_GRAPH, notes: NOTES, messy: MESSY, texts: TEXTS, oks: OKS }));
  const file = path.join(dir, "main.swift");
  fs.writeFileSync(file, `${JSONVALUE}\n${MAPCORE}\n${CORE}\n${copies.join("\n")}\n${names.map(program).join("\n")}
let raw = try! JSONDecoder().decode(JSONValue.self, from: try! Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(data)})))
let all: [String: Any] = [${names.map((n) => `"${n}": run_${n}(raw)`).join(", ")}]
print(String(decoding: try! JSONSerialization.data(withJSONObject: all), as: UTF8.self))
`);
  try {
    const text = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
    return JSON.parse(text.trim().split("\n").at(-1));
  } catch (e) {
    assert.fail(`CodemapNotesCore.swift could not be executed (xcrun swift): ${String(e.stderr || e.message).slice(0, 4000)}`);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
const RUN = swiftRun();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── The web's expectation ────────────────────────────────────────────────────────────────────────────────────────────────────────
const WEB = (() => {
  const g = MAPAPI.normCodemapGraph(RAW_GRAPH);
  const notes = NAPI.normCodeNotes(NOTES);
  const byFn = N.notesByFn(notes);
  return {
    norm: NAPI.normCodeNotes(MESSY),
    order: N.newestFirst(notes).map((n) => n.id),
    byFn: Object.fromEntries([...byFn].map(([k, l]) => [k, l.map((n) => n.id)])),
    counts: Object.fromEntries(N.noteCounts(byFn)),
    orphans: [N.orphanNotes(notes, g.functions), N.orphanNotes(notes, null), N.orphanNotes(notes, [])].map((l) => l.map((n) => n.id)),
    firstLine: [...TEXTS.map((t) => N.firstLine(t)), ...TEXTS.map((t) => N.firstLine(t, 12))],
    target: g.functions.map((f) => { const t = N.noteTarget(f); return [t.fn, t.file, t.name]; }),
    textOk: OKS.map(N.noteTextOk),
  };
})();

const CHECKS = ["norm", "order", "byFn", "counts", "orphans", "firstLine", "target", "textOk"];
for (const k of CHECKS) {
  test(`(1) iOS ${k} equals the web's`, () => {
    assert.deepEqual(RUN.CodemapNotes[k], JSON.parse(JSON.stringify(WEB[k])));
  });
}

test("(1) the fixture says something", () => {
  assert.equal(WEB.norm.length, 3, "three of the messy notes survive");
  assert.deepEqual(WEB.order.slice(0, 4), ["n5", "n4", "n2", "n0"], "newest first, the id breaks the tie");
  assert.deepEqual(WEB.orphans[0], ["n5", "n7"]);
  assert.deepEqual(WEB.orphans[1], [], "an unknown graph has no orphans");
  assert.equal(WEB.counts[Q], 4);
  assert.ok(WEB.firstLine.some((l) => l.endsWith("…")) && WEB.firstLine.includes(""), "some lines are cut, some empty");
  assert.ok(WEB.target.some((t) => t[2] === "Db.Pool") && WEB.target.some((t) => t[2] === "pad"), "a class's method and an empty class");
  assert.deepEqual(WEB.textOk.filter(Boolean).length, 6);
  assert.equal(WEB.textOk.at(-1), false, "4001 emoji are 8002 UTF-16 units: too long");
});

Object.entries(SABOTAGES).forEach(([name, s], i) => {
  test(`(1) sabotage is caught: ${name}`, () => {
    assert.notDeepEqual(RUN[`CodemapNotesS${i}`][s.catches], JSON.parse(JSON.stringify(WEB[s.catches])), `the check "${s.catches}" did not notice the sabotage`);
  });
});

// ── (2) Text bindings ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(2) the model asks the contract's routes, the same as the web's", () => {
  assert.match(VIEW, /private var base: String \{ "\/api\/projects\/\\\(projectId\)\/notes" \}/);
  assert.match(VIEW, /try await client\.get\(base\)/);
  assert.match(VIEW, /client\.post\(base, body: JSONValue\.object\(\["fn": \.string\(target\.fn\), "file": \.string\(target\.file\),\s*"name": \.string\(target\.name\), "text": \.string\(t\)\]\)\)/);
  assert.match(VIEW, /client\.patch\("\/api\/notes\/\\\(old\.id\)", body: JSONValue\.object\(\["text": \.string\(t\)\]\)\)/);
  assert.match(VIEW, /client\.send\("\/api\/notes\/\\\(id\)", method: \.delete\)/);
  assert.match(VIEW, /guard CodemapNotes\.textOk\(t\) else \{ return false \}/);
  // the web's seam names the same paths
  assert.ok(WEB_NOTES_API.includes("`/api/projects/${enc(projectId)}/notes`") && WEB_NOTES_API.includes("`/api/notes/${enc(id)}`"), "web/src/lib/api/notes.ts moved its routes — follow them here");
});

test("(2) the function page lists its notes; every function row carries the grey mark with the count", () => {
  assert.match(SHEET, /askRow\(graph, fn\)\s*CodemapNotesSection\(notes: notes, target: CodemapNotes\.target\(fn\)\)/);
  assert.match(VIEW, /let list = notes\.byFn\[target\.fn\] \?\? \[\]/);
  assert.match(VIEW, /ForEach\(list\) \{ n in CodemapNoteRow\(notes: notes, note: n, place: false\) \}/);
  assert.match(VIEW, /MarkdownView\(source: note\.text, spacing: 6\)/);
  assert.match(VIEW, /notes\.editing = \.new\(target\)/);
  assert.match(VIEW, /struct CodemapNoteMark: View \{[\s\S]{0,120}if count > 0 \{[\s\S]{0,200}\.foregroundStyle\(CbColor\.textMuted\)/);
  for (const key of ["other", "f.id", "hit.key"]) assert.ok(SHEET.includes(`CodemapNoteMark(count: `) && SHEET.includes(`notes.counts[${key}] ?? 0`), `a function list without the mark: ${key}`);
  assert.equal(SHEET.match(/CodemapNoteMark\(count:/g)?.length, 3, "callers/callees, a file's functions and the search hits");
  assert.match(SHEET, /\.task \{ await notes\.load\(\) \}/);
});

test("(2) the editor and the orphans go through .cbSheet; delete asks first", () => {
  assert.match(SHEET, /\.sheet\(item: notes\.showingOrphans \? \.constant\(nil\) : \$notes\.editing\) \{ e in\s*CodemapNoteEditor\(notes: notes, editing: e\)\.cbSheet\(\.whole\)/);
  assert.match(SHEET, /\.sheet\(isPresented: \$notes\.showingOrphans\) \{\s*CodemapOrphanNotesSheet\(notes: notes, functionIds: model\.graph\?\.functions\.map\(\\\.id\)\)\.cbSheet\(\.half\)/);
  assert.match(SHEET, /CodemapNotes\.orphans\(notes\.all, functionIds: model\.graph\?\.functions\.map\(\\\.id\)\)/);
  assert.match(VIEW, /\.sheet\(item: \$notes\.editing\) \{ e in\s*CodemapNoteEditor\(notes: notes, editing: e\)\.cbSheet\(\.whole\)/);
  assert.match(VIEW, /\.disabled\(saving \|\| !CodemapNotes\.textOk\(text\)\)/);
  assert.equal(VIEW.match(/notes\.remove\(/g)?.length, 1, "one way to delete");
  assert.match(VIEW, /\.confirmationDialog\(L\("Delete this note\? This cannot be undone\."\), isPresented: \$deleting[\s\S]{0,120}notes\.remove\(note\.id\)/);
});

test("(2) every UI string of the notes has its German pair", () => {
  const keys = [...VIEW.matchAll(/\bL\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 12, `found only ${keys.length} strings`);
  for (const k of keys) assert.ok(LOCDE.includes(`"${k}": "`), `no German pair for "${k}"`);
});
