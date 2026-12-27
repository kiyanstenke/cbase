// Questions about the code map on iOS (spec "Fragen zur Codekarte", FK15) against the web's rules.
//
// (1) EXECUTED: `mobile/CbaseMobile/Code/CodemapQuestionsCore.swift` (with `Code/CodemapCore.swift` and `Models/JSONValue.swift`)
//     runs under `xcrun swift` on the same raw answers the web's functions get here (web/src/lib/codemap-questions.ts and the
//     normalisers of web/src/lib/api/questions.ts, compiled with tsc):
//     - the function chip of every function equals the web's `functionChip` (FK7), a folder's chip its `fileChip`;
//     - references (FK12): `resolveRef`, `splitRefs`, `refParts` equal the web's on paths, suffixes, nested functions, modules,
//       `Class.method`, exported-first and names that are no function;
//     - suggestions while typing (FK5): `suggestThreads` equals the web's for several texts and chips;
//     - the hand-over (FK2): `keyStatement`, `handoverDraft`, the composer's append (the web's `toComposer` in ChatPane.tsx),
//       and `instanceName` (FK9);
//     - the normalisers: threads, turns, marks, prefs and the list query equal the web's;
//     - `linkify` (iOS only: the app's Markdown takes the links in the source) links exactly the web's references, leaves fenced
//       code and existing links alone, and its URLs lead back to the same function or file (`route`).
// (2) TEXT: the sheet asks the contract's routes; every sheet goes through `.cbSheet`; the function page builds its chip with
//     `functionChip` and shows the grey count from the marks; an answer is rendered with the app's Markdown after `linkify`, and a
//     tapped reference opens the code map's page; the question stands in the chat's user bubble (`ChatUserBubble`, shared with the
//     chat's own message), the answer plain below it; the chat hands its composer over (`appendDraft`, none for an archived chat).
//
// BUILT-IN SABOTAGE: copies of the Swift core with ONE changed spot run in the same `swift` process; each must break its check.
//
// macOS only (tools/check/latch.json `onlyMacOS`). Run:  node --test --test-reporter=tap web/test/codemap-questions-ios.test.mjs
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
const CORE = read(app, "Code", "CodemapQuestionsCore.swift");
const MAPCORE = read(app, "Code", "CodemapCore.swift");
const JSONVALUE = read(app, "Models", "JSONValue.swift");
const VIEW = read(app, "Code", "CodemapQuestions.swift");
const SHEET = read(app, "Code", "CodemapSheet.swift");
const CHAT = read(app, "Chat", "ChatView.swift");
const ROW = read(app, "Chat", "ChatTimelineRow.swift");
const PANE = read(webDir, "src", "components", "chat", "ChatPane.tsx");

// ── The web's modules, compiled ──────────────────────────────────────────────────────────────────────────────────────────────────
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-questions-ios-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILES = { "api/core.ts": "lib/api/core.ts", "api/codemap.ts": "lib/api/codemap.ts", "api/questions.ts": "lib/api/questions.ts", "codemap-questions.ts": "lib/codemap-questions.ts" };
for (const [to, from] of Object.entries(FILES)) fs.writeFileSync(path.join(src, to), read(webDir, "src", from));
try {
  execFileSync(process.execPath, [tsc, ...Object.keys(FILES).map((f) => path.join(src, f)), "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  if (!fs.existsSync(path.join(out, "codemap-questions.js"))) throw new Error(`tsc: ${String(e.stdout || "")}${String(e.stderr || "")}`.slice(0, 4000));
}
const load = (f) => import(pathToFileURL(path.join(out, f)).href);
const MAPAPI = await load("api/codemap.js");
const QAPI = await load("api/questions.js");
const Q = await load("codemap-questions.js");

// ── Fixture ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const fn = (file, name, line, o = {}) => ({
  id: `${file}#${o.container ? `${o.container}.` : ""}${name}`, file, name, container: o.container, kind: o.kind ?? "function",
  start: { line, character: 0 }, end: { line: line + (o.len ?? 4), character: 1 }, exported: o.exported, detail: o.detail,
  ...(o.sel !== undefined ? { selection: { line: o.sel, character: 9 } } : {}),
});
const FUNCS = [
  fn("server/routes.ts", "listUsers", 10, { kind: "route", detail: "(req, res) => void" }),
  fn("server/routes.ts", "createUser", 30, { sel: 31 }),
  fn("server/db.ts", "query", 5, { exported: true, len: 20, sel: 6 }),
  fn("server/db.ts", "inner", 8, { len: 3 }),
  fn("web/server/db.ts", "Pool", 2, { container: "Db" }),
  fn("server/db.ts", "Pool", 40, { container: "Db", exported: true }),
  fn("server/db.ts", "<module>", 0, { kind: "module", len: 200 }),
  fn("server/users.ts", "query", 3),
  fn("server/users.ts", "loadUser", 13, { sel: 14 }),
  fn("web/api.ts", "fetchUsers", 1),
  fn("lib/util/strings.ts", "pad", 2),
];
const ID = Object.fromEntries(FUNCS.map((f) => [f.container ? `${f.container}.${f.name}@${f.file}` : `${f.name}@${f.file}`, f.id]));
const RAW_GRAPH = {
  version: 3, root: "/w/p",
  files: [...new Set(FUNCS.map((f) => f.file))].map((p) => ({ path: p, language: "typescript" })),
  functions: FUNCS,
  edges: [
    { from: ID["listUsers@server/routes.ts"], to: ID["loadUser@server/users.ts"] },
    { from: ID["loadUser@server/users.ts"], to: ID["query@server/db.ts"], kind: "callback" },
    { from: ID["createUser@server/routes.ts"], to: ID["loadUser@server/users.ts"] },
    { from: ID["query@server/db.ts"], to: ID["query@server/db.ts"] },
    { from: ID["query@server/db.ts"], to: ID["Db.Pool@server/db.ts"] },
  ],
  bridges: [{ from: ID["fetchUsers@web/api.ts"], to: ID["listUsers@server/routes.ts"], method: "GET", path: "/users" }],
  entries: [], classes: [], constructs: [],
};
const FOLDERS = ["server", "server/db.ts", "web", "nothing", "", "lib/util"];
const REFS = [
  "server/db.ts:10", "server/db.ts:7", "server/db.ts:1", "server/db.ts:500", "./server/routes.ts:31", "db.ts:6", "users.ts:4",
  "routes.ts:12:4", "server/nope.ts:3", "query", "query()", "Db.Pool", "Pool", "inner", "loadUser", "listUsers(req, res)", "nothing",
  "server/db.ts", "util/strings.ts", "strings.ts", "a b", "server/db.ts:0",
];
const TEXTS = [
  "See server/db.ts:10 and (routes.ts:31), also web/api.ts:2.",
  "x server/nope.ts:4 then users.ts:14 end",
  "no places here",
  "\"lib/util/strings.ts:3\" first, db.ts:6,routes.ts:11",
  "",
];
const T = (o) => ({ id: o.id, title: o.title ?? "", pinned: false, archived: o.archived ?? false, updatedAt: o.at, createdAt: o.at, provider: "claude", model: "", effort: "low", instance: null, fns: o.fns ?? [], stale: false, running: false, preview: o.preview ?? "" });
const THREADS = [
  T({ id: "t1", title: "How does query work", preview: "How does query work with the pool?", at: "2026-12-10T10:00:00.000Z", fns: [ID["query@server/db.ts"]] }),
  T({ id: "t2", title: "Pool sizing", preview: "Why is the pool size 10?", at: "2026-12-12T10:00:00.000Z", fns: [ID["Db.Pool@server/db.ts"]] }),
  T({ id: "t3", title: "Query timeout", preview: "Where is the query timeout set?", at: "2026-12-11T10:00:00.000Z" }),
  T({ id: "t4", title: "query pool archived", preview: "query pool", at: "2026-12-13T10:00:00.000Z", archived: true }),
  T({ id: "t5", title: "\u00c5ngstr\u00f6m \u00d8resund", preview: "\u00c5NGSTR\u00d6M \u00e7al\u0131\u015fma kural\u0131?", at: "2026-12-09T10:00:00.000Z" }),
];
const SUGGEST = [
  ["query", []], ["How does the query pool work", []], ["query pool", [ID["Db.Pool@server/db.ts"]]], ["the pool", [ID["query@server/db.ts"]]],
  ["ab", []], ["\u00e5ngstr\u00f6m \u00e7al\u0131\u015fma", []], ["unrelated words entirely", []], ["QUERY TIMEOUT", []],
];
const ANSWERS = [
  "The pool is created once.\nIt lives in `Db.Pool`.\n\nSecond paragraph.",
  "```ts\nconst x = 1;\n```\n\nAfter the code.",
  "",
  `${"a".repeat(700)}\n\nrest`,
  "  \n\n  Leading blank paragraphs.\n   \n\nnext",
];
const CHIPS_FOR_DRAFT = [[], [{ kind: "function", id: "f", label: "Db.Pool", file: "server/db.ts", line: 41, callers: [], callees: [] }, { kind: "file", file: "server", label: "server", functions: [] }, { kind: "flow", label: "a › b", ids: ["x"] }]];
const INSTANCES = [null, "", "p1/copy-k1", "p1/copy-", "p1/feature", "p1/copy-k2/x"];
const COMPOSERS = [["", "draft"], ["  \n", "draft"], ["hello  \n", "draft"], ["a\n\nb", "c"]];
const RAW_THREADS = { threads: [{ id: "a", title: "T", pinned: true, archived: "yes", instance: "", fns: ["f", 3, ""], stale: true, running: 1, preview: "p", updatedAt: "u" }, { title: "no id" }, "junk", { id: "b", instance: "p/copy-x", provider: "codex", model: "m", effort: "high" }] };
const RAW_TURNS = { turns: [{ question: "q", context: [{ kind: "function", id: "f", file: "a.ts", line: 3, callers: ["x", 1], label: "" }, { kind: "file" }, { kind: "flow", ids: ["i"], entry: "" }, { kind: "zzz" }], answer: "a", at: "t", status: "done" }, { question: "r", status: "weird", note: "why" }, 5, { status: "running" }] };
const RAW_MARKS = [{ counts: { a: 2, b: 0, c: -1, d: 2.7, e: "3", "": 4 } }, null, { counts: [] }];
const RAW_PREFS = [{ provider: "codex", model: "gpt", effort: "high" }, {}, null, { provider: "", effort: "" }];
const LISTQ = [[false, "", null], [true, "  pool  ", "f#x"], [false, "   ", ""]];
const LINKIFY = [
  "It starts in `listUsers` (server/routes.ts:12) and calls `query`.\n\n```ts\nquery(server/db.ts:10)\n```\n\nSee [db](server/db.ts:10) and `not a ref` and `server/db.ts:7`.",
  "~~~\n`query`\n~~~\nthen `Db.Pool` and web/api.ts:2",
];

// ── Swift run (real core + sabotaged copies) ─────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "chip: bridges not counted": { old: "for b in g.bridges {\n            if b.to == id, !callers.contains(b.from)", fresh: "for b in [Codemap.Edge]() {\n            if b.to == id, !callers.contains(b.from)", catches: "chips" },
  "refs: the outer function instead of the innermost": { old: "f.end.line - f.start.line < best!.end.line - best!.start.line", fresh: "f.end.line - f.start.line > best!.end.line - best!.start.line", catches: "resolve" },
  "refs: an exported function not preferred": { old: "?? hits.first { $0.exported } ?? hits[0]", fresh: "?? hits[0]", catches: "resolve" },
  "refs: a module counts as a function": { old: "if f.file != file || f.kind == \"module\" ||", fresh: "if f.file != file ||", catches: "resolve" },
  "suggest: one word in common is enough": { old: "Double(hits) / Double(ws.count) < 0.5 { continue }", fresh: "Double(hits) / Double(ws.count) < 0.01 { continue }", catches: "suggest" },
  "suggest: archived threads offered": { old: "for t in threads where !t.archived {", fresh: "for t in threads {", catches: "suggest" },
  "handover: code blocks kept in the key statement": { old: "answer.replacingOccurrences(of: \"```[\\\\s\\\\S]*?```\", with: \"\", options: .regularExpression)", fresh: "answer", catches: "handover" },
  "instance: the copy's path kept": { old: "if let m = groups(\"/copy-([^/]+)$\", instance), let name = m[1] { return name }", fresh: "", catches: "instance" },
  "norm: an unknown turn status kept": { old: "status: turnStates.contains(status) ? status : \"failed\",", fresh: "status: status,", catches: "norm" },
  "linkify: fenced code linked": { old: "if let open = fence {", fresh: "if let open = fence, false {", catches: "linkify" },
  "composer: the draft replaces the text": { old: "current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty\n            ? text", fresh: "true\n            ? text", catches: "handover" },
};

const program = (E) => `
func run_${E}(_ input: JSONValue) -> [String: Any] {
    let g = Codemap.graph(input["graph"])
    let strings: (JSONValue?) -> [String] = { ($0?.arrayValue ?? []).compactMap { if case .string(let s) = $0 { return s }; return nil } }
    func ref(_ r: ${E}.Ref?) -> Any {
        switch r {
        case nil: return NSNull()
        case .function(let id, let file, let line)?: return ["function", id, file, line] as [Any]
        case .file(let file, let line)?: return ["file", file, line] as [Any]
        }
    }
    func parts(_ p: [${E}.Part]) -> [Any] { p.map { [$0.text, ref($0.ref)] as [Any] } }
    func plain(_ v: JSONValue) -> Any {
        switch v {
        case .string(let s): return s
        case .number(let d): return d
        case .bool(let b): return b
        case .null: return NSNull()
        case .array(let a): return a.map(plain)
        case .object(let o): return o.mapValues(plain)
        }
    }
    func thread(_ t: ${E}.Thread) -> [String: Any] {
        ["id": t.id, "title": t.title, "pinned": t.pinned, "archived": t.archived, "updatedAt": t.updatedAt, "createdAt": t.createdAt,
         "provider": t.provider, "model": t.model, "effort": t.effort, "instance": t.instance.map { $0 as Any } ?? NSNull(), "fns": t.fns,
         "stale": t.stale, "running": t.running, "preview": t.preview]
    }
    let threads = ${E}.threads(input["threads"])
    func chips(_ v: JSONValue?) -> [${E}.Chip] { (v?.arrayValue ?? []).compactMap { ${E}.chip($0) } }
    var out: [String: Any] = [:]
    out["chips"] = g.functions.map { f in ${E}.functionChip(g, f.id).map { plain(${E}.json($0)) } ?? NSNull() }
        + strings(input["folders"]).map { p in ${E}.fileChip(g, p).map { plain(${E}.json($0)) } ?? NSNull() }
    out["resolve"] = strings(input["refs"]).map { ref(${E}.resolveRef(g, $0)) }
    out["parts"] = strings(input["texts"]).map { [parts(${E}.splitRefs(g, $0)), parts(${E}.refParts(g, $0))] }
        + strings(input["refs"]).map { [parts(${E}.refParts(g, $0))] }
    out["suggest"] = (input["suggest"]?.arrayValue ?? []).map { s -> [String] in
        let pair = s.arrayValue ?? []
        let ctx = strings(pair[1]).map { id in ${E}.Chip.function(id: id, label: id, file: "f", line: 1, detail: nil, callers: [], callees: []) }
        return ${E}.suggestThreads(threads, text: pair[0].stringValue ?? "", context: ctx).map(\\.id)
    }
    var handover: [Any] = strings(input["answers"]).map { ${E}.keyStatement($0) }
    for a in strings(input["answers"]) {
        for c in input["draftChips"]?.arrayValue ?? [] {
            handover.append(${E}.handoverDraft(question: "  Why?  ", answer: a, context: chips(c), answerLabel: "A:", contextLabel: "C:"))
        }
    }
    handover += (input["composers"]?.arrayValue ?? []).map { p in let x = strings(p); return ${E}.appendDraft(x[0], x[1]) }
    out["handover"] = handover
    out["instance"] = (input["instances"]?.arrayValue ?? []).map { v -> Any in
        var s: String? = nil
        if case .string(let x) = v { s = x }
        return ${E}.instanceName(s).map { $0 as Any } ?? NSNull()
    }
    let turns = ${E}.turns(input["turns"]).map { t -> [String: Any] in
        ["question": t.question, "context": t.context.map { plain(${E}.json($0)) }, "answer": t.answer, "at": t.at, "status": t.status, "note": t.note]
    }
    let marks = (input["marks"]?.arrayValue ?? []).map { ${E}.marks($0) }
    let prefs = (input["prefs"]?.arrayValue ?? []).map { p -> [String] in let x = ${E}.prefs(p); return [x.provider, x.model, x.effort] }
    let listq = (input["listq"]?.arrayValue ?? []).map { q -> [[String]] in
        let a = q.arrayValue ?? []
        var fn: String? = nil
        if case .string(let s) = a[2] { fn = s }
        return ${E}.listQuery(archived: a[0].boolValue == true, q: a[1].stringValue ?? "", fn: fn).map { [$0.name, $0.value ?? ""] }
    }
    out["norm"] = ["threads": threads.map(thread), "turns": turns, "marks": marks, "prefs": prefs, "listq": listq]
    out["linkify"] = strings(input["linkify"]).map { ${E}.linkify(g, $0) }
    out["routes"] = strings(input["refs"]).compactMap { ${E}.resolveRef(g, $0) }.map { r -> [String] in
        let back = ${E}.route(URL(string: ${E}.url(r))!)
        return [back?.function ?? "-", back?.file ?? "-"]
    }
    return out
}
`;

function swiftRun() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-questions-swift-"));
  const names = ["CodemapQuestions", ...Object.keys(SABOTAGES).map((_, i) => `CodemapQuestionsS${i}`)];
  const copies = Object.values(SABOTAGES).map((s, i) => {
    assert.equal(CORE.split(s.old).length - 1, 1, `sabotage spot is stale (not exactly once in CodemapQuestionsCore.swift): ${s.old}`);
    return CORE.replace(s.old, s.fresh).replace("enum CodemapQuestions {", `enum CodemapQuestionsS${i} {`).replace(/^import Foundation$/m, "");
  });
  const data = path.join(dir, "data.json");
  fs.writeFileSync(data, JSON.stringify({
    graph: RAW_GRAPH, folders: FOLDERS, refs: REFS, texts: TEXTS, threads: { threads: THREADS }, suggest: SUGGEST, answers: ANSWERS,
    draftChips: CHIPS_FOR_DRAFT, composers: COMPOSERS, instances: INSTANCES, turns: RAW_TURNS, marks: RAW_MARKS, prefs: RAW_PREFS,
    listq: LISTQ, linkify: LINKIFY, rawThreads: RAW_THREADS,
  }));
  const file = path.join(dir, "main.swift");
  fs.writeFileSync(file, `${JSONVALUE}\n${MAPCORE}\n${CORE}\n${copies.join("\n")}\n${names.map(program).join("\n")}
let raw = try! JSONDecoder().decode(JSONValue.self, from: try! Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(data)})))
var all: [String: Any] = [${names.map((n) => `"${n}": run_${n}(raw)`).join(", ")}]
// the messy thread list runs through the real normaliser alone (the fixture's threads above are clean on purpose)
var messy = raw.objectValue!
messy["threads"] = raw["rawThreads"]
all["messy"] = (run_CodemapQuestions(.object(messy))["norm"] as! [String: Any])["threads"]!
print(String(decoding: try! JSONSerialization.data(withJSONObject: all), as: UTF8.self))
`);
  try {
    const text = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
    return JSON.parse(text.trim().split("\n").at(-1));
  } catch (e) {
    assert.fail(`CodemapQuestionsCore.swift could not be executed (xcrun swift): ${String(e.stderr || e.message).slice(0, 4000)}`);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
const RUN = swiftRun();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── The web's expectation ────────────────────────────────────────────────────────────────────────────────────────────────────────
const refOut = (r) => (r === null ? null : r.kind === "function" ? ["function", r.id, r.file, r.line] : ["file", r.file, r.line]);
const partsOut = (l) => l.map((p) => [p.text, refOut(p.ref)]);
const WEB = (() => {
  const g = MAPAPI.normCodemapGraph(RAW_GRAPH);
  const threads = QAPI.normQuestionThreads({ threads: THREADS });
  const handover = ANSWERS.map(Q.keyStatement);
  for (const a of ANSWERS) for (const c of CHIPS_FOR_DRAFT) handover.push(Q.handoverDraft("  Why?  ", a, c, { answer: "A:", context: "C:" }));
  // ChatPane.tsx `toComposer` (anchored in test (2))
  const toComposer = (cur, text) => (cur.trim() ? `${cur.trimEnd()}\n\n${text}` : text);
  handover.push(...COMPOSERS.map(([c, t]) => toComposer(c, t)));
  const listq = LISTQ.map(([a, q, fn]) => [...new URL(`http://x${QAPI.questionsListPath("p", { archived: a, q, fn: fn ?? undefined })}`).searchParams.entries()]);
  return {
    chips: [...g.functions.map((f) => Q.functionChip(g, f.id)), ...FOLDERS.map((p) => Q.fileChip(g, p))],
    resolve: REFS.map((r) => refOut(Q.resolveRef(g, r))),
    parts: [...TEXTS.map((t) => [partsOut(Q.splitRefs(g, t)), partsOut(Q.refParts(g, t))]), ...REFS.map((r) => [partsOut(Q.refParts(g, r))])],
    suggest: SUGGEST.map(([text, fns]) => Q.suggestThreads(threads, text, fns.map((id) => ({ kind: "function", id, label: id, file: "f", line: 1, callers: [], callees: [] }))).map((t) => t.id)),
    handover,
    instance: INSTANCES.map(Q.instanceName),
    norm: {
      threads: threads,
      turns: QAPI.normQuestionTurns(RAW_TURNS),
      marks: RAW_MARKS.map((m) => Object.fromEntries(QAPI.normQuestionMarks(m))),
      prefs: RAW_PREFS.map((p) => { const x = QAPI.normQuestionPrefs(p); return [x.provider, x.model, x.effort]; }),
      listq,
    },
    messy: QAPI.normQuestionThreads(RAW_THREADS),
  };
})();

const CHECKS = ["chips", "resolve", "parts", "suggest", "handover", "instance", "norm"];
for (const k of CHECKS) {
  test(`(1) iOS ${k} equals the web's`, () => {
    assert.deepEqual(RUN.CodemapQuestions[k], JSON.parse(JSON.stringify(WEB[k])));
  });
}
test("(1) iOS normalises a messy thread list like the web", () => {
  assert.deepEqual(RUN.messy, WEB.messy);
});

test("(1) the fixture says something", () => {
  const r = WEB.resolve;
  assert.ok(r.filter((x) => x?.[0] === "function").length >= 8 && r.filter((x) => x?.[0] === "file").length >= 2 && r.filter((x) => x === null).length >= 3);
  assert.equal(r[REFS.indexOf("server/db.ts:10")][1], ID["inner@server/db.ts"], "the innermost function wins");
  assert.equal(r[REFS.indexOf("query")][1], ID["query@server/db.ts"], "the exported one wins");
  assert.ok(WEB.suggest.some((l) => l.length >= 2) && WEB.suggest.some((l) => l.length === 0), "some texts find several threads, some none");
  assert.deepEqual(WEB.suggest[2].slice(0, 1), ["t2"], "a shared function ranks first");
  assert.ok(WEB.chips[0].callers.length && WEB.chips.some((c) => c && c.callees.length), "chips carry callers and callees");
  assert.ok(WEB.handover.some((h) => h.includes("> ")) && WEB.handover.some((h) => h.endsWith("…")));
});

test("(1) linkify links exactly the web's references, keeps code blocks and existing links, and its links lead back", () => {
  const [one, two] = RUN.CodemapQuestions.linkify;
  const fnUrl = (id) => `cbase-codemap:fn/${encodeURIComponent(id).replace(/[^A-Za-z0-9%]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
  assert.equal(one, [
    `It starts in [\`listUsers\`](${fnUrl(ID["listUsers@server/routes.ts"])}) ([server/routes.ts:12](${fnUrl(ID["listUsers@server/routes.ts"])})) and calls [\`query\`](${fnUrl(ID["query@server/db.ts"])}).`,
    "",
    "```ts", "query(server/db.ts:10)", "```",
    "",
    `See [db](server/db.ts:10) and \`not a ref\` and [\`server/db.ts:7\`](${fnUrl(ID["query@server/db.ts"])}).`,
  ].join("\n"));
  assert.equal(two, ["~~~", "`query`", "~~~", `then [\`Db.Pool\`](${fnUrl(ID["Db.Pool@server/db.ts"])}) and [web/api.ts:2](${fnUrl(ID["fetchUsers@web/api.ts"])})`].join("\n"));
  const back = RUN.CodemapQuestions.routes;
  const expect = WEB.resolve.filter((x) => x !== null).map((x) => (x[0] === "function" ? [x[1], "-"] : ["-", x[1]]));
  assert.deepEqual(back, expect);
});

Object.entries(SABOTAGES).forEach(([name, s], i) => {
  test(`(1) sabotage is caught: ${name}`, () => {
    const got = RUN[`CodemapQuestionsS${i}`][s.catches];
    const want = s.catches === "linkify" ? RUN.CodemapQuestions.linkify : JSON.parse(JSON.stringify(WEB[s.catches]));
    assert.notDeepEqual(got, want, `the check "${s.catches}" did not notice the sabotage`);
  });
});

// ── (2) Text bindings ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(2) the web's composer append is still `toComposer` as compared above", () => {
  assert.ok(PANE.includes("setInput((cur) => (cur.trim() ? `${cur.trimEnd()}\\n\\n${text}` : text));"), "ChatPane.tsx changed `toComposer` — follow it in CodemapQuestionsCore.swift `appendDraft`");
});

test("(2) the sheet asks the contract's routes", () => {
  const paths = new Set([...VIEW.matchAll(/client\.(get|post|put|patch|send)\(("[^"]*"|base)/g)].map((m) => `${m[1]} ${m[2]}`));
  for (const want of [
    'get "\\(base)/marks"', 'get "/api/questions/prefs"', "get base", 'get "/api/questions/\\(id)/turns"',
    'post "/api/questions/\\(id)/ask"', "post base", 'send "/api/questions/\\(id)/stop"', 'patch "/api/questions/\\(id)"',
    'send "/api/questions/\\(id)"', 'put "/api/questions/prefs"',
  ]) assert.ok(paths.has(want), `missing call: ${want} (have ${[...paths].join(", ")})`);
  assert.match(VIEW, /client\.loadProviders\(workspaceId: workspaceId\)/, "the models of the chat's workspace");
  assert.match(VIEW, /private var base: String \{ "\/api\/projects\/\\\(projectId\)\/questions" \}/);
  assert.match(VIEW, /client\.send\("\/api\/questions\/\\\(id\)", method: \.delete\)/);
  assert.match(VIEW, /CodemapQuestions\.listQuery\(archived: archived, q: search, fn: fn\)/);
  assert.match(VIEW, /"instance": instance\.map\(JSONValue\.string\) \?\? \.null/, "a new thread binds to the map's instance (FK9)");
  assert.match(VIEW, /if let id = openId \{\s*await patch\(id, \["provider"/, "a choice inside an open thread patches the thread (FK8)");
  assert.match(VIEW, /if !self\.running \{/, "polling ends when the last turn is no longer running");
});

test("(2) the function page asks about the function, shows the grey count, and the map's toolbar opens all threads", () => {
  assert.match(SHEET, /questions\.begin\(chip: CodemapQuestions\.functionChip\(graph, fn\.id\), filter: count > 0 \? fn\.id : nil\)/);
  assert.match(SHEET, /let count = questions\.marks\[fn\.id\] \?\? 0/);
  assert.match(SHEET, /L\("\{n\} questions about it", \["n": count\]\)\)\s*\.cbFont\(12\)\s*\.foregroundStyle\(CbColor\.textMuted\)/);
  assert.match(SHEET, /questions\.begin\(chip: nil, filter: nil\)[\s\S]{0,400}"codemap-questions-open"/);
  assert.match(SHEET, /\.sheet\(isPresented: \$questions\.showing\) \{\s*CodemapQuestionsSheet\([\s\S]{0,600}?\.cbSheet\(\.whole\)/);
});

test("(2) an answer is the app's Markdown with its references linked; a tap opens the code map's page", () => {
  assert.match(VIEW, /MarkdownView\(source: graph\.map \{ CodemapQuestions\.linkify\(\$0, turn\.answer\) \} \?\? turn\.answer/);
  assert.match(VIEW, /\.environment\(\\\.openURL, OpenURLAction \{ url in\s*guard let r = CodemapQuestions\.route\(url\) else \{ return \.systemAction \}\s*if let id = r\.function \{ openRoute\(\.function\(id\)\) \} else if let p = r\.file \{ openRoute\(\.file\(p\)\) \}/);
  assert.match(SHEET, /openRoute: \{ route in\s*questions\.showing = false\s*if path\.last != route \{ path\.append\(route\) \}/);
});

test("(2) the question stands in the chat's user bubble, smaller and on the right; the answer plain below it", () => {
  assert.match(ROW, /struct ChatUserBubble: ViewModifier \{/);
  assert.match(ROW, /private struct UserMessageView[\s\S]*?\.modifier\(ChatUserBubble\(radius: 22\)\)/, "the chat's own message uses the shared bubble");
  const turn = VIEW.slice(VIEW.indexOf("private func turnView("));
  assert.match(turn, /HStack \{[\s\S]{0,200}Spacer\(minLength: 54\)\s*VStack\(alignment: \.leading, spacing: 3\) \{\s*Text\(turn\.question\)\s*\.cbFont\(12\.5\)/);
  assert.match(turn, /\.cbFont\(10\.5, design: \.monospaced\)\s*\.foregroundStyle\(CbColor\.textMuted\)\s*\.lineLimit\(1\)\s*\}\s*\}\s*\.padding\(\.horizontal, 10\)\s*\.padding\(\.vertical, 7\)\s*\.modifier\(ChatUserBubble\(radius: 16\)\)/);
  assert.ok(turn.indexOf("ChatUserBubble") < turn.indexOf("MarkdownView("), "the answer comes below the bubble, outside it");
  assert.match(turn, /Text\(turn\.note\.isEmpty \? L\("Answering…"\) : turn\.note\)/, "a turn that waits at a limit says so");
  assert.match(turn, /Text\(turn\.note\.isEmpty \? L\("The answer failed\."\) : "\\\(L\("The answer failed\."\)\) \\\(turn\.note\)"\)/, "a failed one says why");
});

test("(2) the chat hands its composer over, none for an archived chat", () => {
  assert.match(CHAT, /toChat: model\.archived \? nil : \{ text in\s*model\.input = CodemapQuestions\.appendDraft\(model\.input, text\)\s*codemapSheet = false/);
  assert.match(VIEW, /toChat\(CodemapQuestions\.handoverDraft\(question: turn\.question, answer: turn\.answer, context: turn\.context,/);
  assert.match(VIEW, /if turn\.status == "done", !turn\.answer\.isEmpty, let toChat \{/);
});
