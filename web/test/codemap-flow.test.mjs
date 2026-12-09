// The code map's flow diagram (spec "Codekarte", E5 / slice 3): lib/codemap-flow.ts compiled with tsc and EXECUTED on a TypeScript and a
// Python sample (the parsers are the real @lezer/javascript and @lezer/python).
//
// What this guard holds:
//   (ts)      the sequence: consecutive plain statements collapse into ONE "n lines" step; if / else if / else become one branch with
//             three arms; a for loop with its body; try with catch and finally; return and throw close an arm, their calls come before
//             them; await is marked; the body of an anonymous callback is not walked (its calls are not steps of this function).
//   (linking) the REAL site shapes: tsserver reports the whole callee expression (`this.store.load` from `this`, `console.log` from
//             `console`, `new Error` as `Error`), Pyright the name. A call links when a site ENDS at the end of its name (double-click goes
//             deeper); an external site marks it external with its module; a call without a site stays unlinked; in a chain
//             `a.first().second()` with a site only for `second` the outer call gets it (exact pass first), not the inner one; a site
//             without `end` still links through the fallback (start within the callee, at the name first); a chain is named by its last link.
//   (arrow)   `const f = () => …` inside another function: the arrow is found (not the enclosing function), its expression body is
//             its calls plus a return.
//   (python)  if / elif / else with the condition's call first, while, try / except / finally, raise, return.
//   (lines)   a line of the code finds the innermost step that covers it (code -> diagram marking).
//   (colors)  the code beside the flow in the editor's roles: export/for module and control words, function a keyword, types,
//             strings, numbers, a called function; the segments give back each line exactly; Python too.
//
// COUNTER-TESTS BUILT IN (each a copy with ONE changed spot; the named check must turn red; a stale spot is red too):
//   plain statements not collapsed; else arm dropped; elif not an arm; no exact end matching; no fallback matching; site matched by
//   its start inside the name only (the old rule, misses tsserver's ranges); await never marked; finally dropped;
//   callback bodies walked; the enclosing function wins over the arrow; return without its calls; external sites ignored;
//   except arms dropped; a Python condition's call lost; stepAtLine takes the outer step; code colours: strings uncoloured,
//   function calls as variables, lines shifted, text lost between marks.
//
// Run:  node --test web/test/codemap-flow.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const SOURCE = fs.readFileSync(path.join(webDir, "src", "lib", "codemap-flow.ts"), "utf8");

const SABOTAGES = {
  "plain statements not collapsed": { old: "run = run ? { from: Math.min(run.from, s.from), to: Math.max(run.to, s.to) } : s;", fresh: "close(); run = s;", catches: "ts" },
  "else arm dropped": { old: "      if (alt) arms.push({ label: \"else\", steps: seq(bodyOf(alt)) });\n", fresh: "", catches: "ts" },
  "elif not an arm": { old: "if (w !== \"if\" && w !== \"elif\" && w !== \"else\") continue;", fresh: "if (w !== \"if\" && w !== \"else\") continue;", catches: "python" },
  "no exact end matching": { old: "const i = sites.findIndex((s, j) => !used.has(j) && s.endOff === c.name.to);", fresh: "const i = -1;", catches: "linking" },
  "no fallback matching": { old: "      if (pick) { used.add(pick.j); linkOf.set(c.key, pick.s); }\n", fresh: "", catches: "linking" },
  "site matched by its start inside the name only": { old: "s.endOff === c.name.to);", fresh: "s.off >= c.name.from && s.off <= c.name.to);", catches: "linking" },
  "await never marked": { old: "await: x.parent?.name === \"AwaitExpression\"", fresh: "await: false", catches: "ts" },
  "finally dropped": { old: "      } else if (c.name === \"FinallyClause\") final = seq(bodyOf(kids(c).find((x) => x.name === \"Block\")));\n", fresh: "      }\n", catches: "ts" },
  "callback bodies walked": { old: "      if (NESTED_SCOPES.has(x.name)) return;\n      for (const c of kids(x)) walk(c);\n      if (x.name !== \"CallExpression\"", fresh: "      for (const c of kids(x)) walk(c);\n      if (x.name !== \"CallExpression\"", catches: "ts" },
  "the enclosing function wins over the arrow": { old: "const node: SyntaxNode | null = h && lineOf(h.from) >= fn.start.line ? h : onLine ?? h;", fresh: "const node: SyntaxNode | null = h ?? onLine;", catches: "arrow" },
  "return without its calls": { old: "return [...callsIn(n), { ...s, kind, label:", fresh: "return [{ ...s, kind, label:", catches: "ts" },
  "external sites ignored": { old: "for (const x of links.external) for (const s of x.sites) sites.push(", fresh: "for (const x of links.external.slice(0, 0)) for (const s of x.sites) sites.push(", catches: "linking" },
  "except arms dropped": { old: "      else arms.push({ label: short(text(parts[i].from, parts[at].from).replace(/:$/, \"\")), steps });", fresh: "      else void steps;", catches: "python" },
  "a Python condition's call lost": { old: "      if (w !== \"else\") for (const c of parts.slice(i + 1, bodyAt)) pre.push(...callsIn(c));\n", fresh: "", catches: "python" },
  "code colours: strings uncoloured": { old: "  { tag: [tg.string, tg.special(tg.string), tg.docString, tg.character, tg.attributeValue], class: \"string\" },\n", fresh: "", catches: "colors" },
  "code colours: function calls as variables": { old: "tg.function(tg.definition(tg.propertyName)), tg.macroName], class: \"fn\" },", fresh: "tg.function(tg.definition(tg.propertyName)), tg.macroName], class: \"variable\" },", catches: "colors" },
  "code colours: lines shifted": { old: "    const ls = starts[l], le = endOf(l);", fresh: "    const ls = starts[l + 1] ?? source.length, le = endOf(l + 1);", catches: "colors" },
  "code colours: text lost between marks": { old: "      if (a > pos) segs.push({ text: source.slice(pos, a), role: null });\n", fresh: "", catches: "colors" },
  "stepAtLine takes the outer step": { old: "(!best || s.to - s.from <= best.to - best.from)", fresh: "!best", catches: "lines" },
};

// Compile under web/node_modules, otherwise the ESM resolution does not find @lezer/*.
const out = fs.mkdtempSync(path.join(webDir, "node_modules", ".codemap-flow-test-"));
after(() => fs.rmSync(out, { recursive: true, force: true }));
const srcDir = path.join(out, "src");
fs.mkdirSync(srcDir);
fs.writeFileSync(path.join(srcDir, "real.ts"), SOURCE);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = `sabotage-${i}.ts`;
  fs.writeFileSync(path.join(srcDir, file), SOURCE.replace(s.old, s.fresh));
  return { name, ...s, file, places: SOURCE.split(s.old).length - 1 };
});
try {
  execFileSync(process.execPath, [tsc, ...fs.readdirSync(srcDir).map((f) => path.join(srcDir, f)), "--outDir", out, "--module", "esnext", "--target", "es2022",
    "--moduleResolution", "bundler", "--skipLibCheck", "--strict", "--lib", "es2022"], { cwd: webDir, stdio: "pipe" });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+\.ts\(/.test(z));
  if (realError.length || !fs.existsSync(path.join(out, "real.js"))) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file) => import(pathToFileURL(path.join(out, file.replace(/\.ts$/, ".js"))).href);
const REAL = await load("real.ts");
const sabotaged = await Promise.all(copies.map(async (c) => ({ ...c, module: await load(c.file) })));

// ── Samples (0-based lines as in LSP) ─────────────────────────────────────────────────────────────────────────────────────────────
const TS = [
  "import { load } from \"./store\";",                                                    // 0
  "",                                                                                      // 1
  "export async function handle(req: Request, items: string[]): Promise<number> {",      // 2
  "  const id = req.id;",                                                                  // 3
  "  const n = 1;",                                                                        // 4
  "  const name = req.name.trim();",                                                       // 5
  "  if (!id) {",                                                                          // 6
  "    throw new Error(\"no id\");",                                                       // 7
  "  } else if (id === \"x\") {",                                                          // 8
  "    return 0;",                                                                         // 9
  "  } else {",                                                                            // 10
  "    console.log(id);",                                                                  // 11
  "  }",                                                                                   // 12
  "  for (const it of items) {",                                                           // 13
  "    await save(it);",                                                                   // 14
  "  }",                                                                                   // 15
  "  try {",                                                                               // 16
  "    this.store.load(id).then(done);",                                                   // 17
  "  } catch (e) {",                                                                       // 18
  "    report(e);",                                                                        // 19
  "  } finally {",                                                                         // 20
  "    close();",                                                                          // 21
  "  }",                                                                                   // 22
  "  items.forEach((x) => hidden(x));",                                                    // 23
  "  const arrow = () => helper(1);",                                                      // 24
  "  return count(items);",                                                                // 25
  "}",                                                                                     // 26
].join("\n");
const HANDLE = { start: { line: 2, character: 0 }, selection: { line: 2, character: 22 }, end: { line: 26, character: 1 } };
const ARROW = { start: { line: 24, character: 2 }, selection: { line: 24, character: 8 }, end: { line: 24, character: 31 } };
// tsserver's ranges: the callee expression before `(` (recordCallSite → node.expression).
const site = (line, character, endCharacter) => ({ line, character, end: { line, character: endCharacter } });
const TS_LINKS = {
  edges: [
    { to: "S", sites: [site(14, 10, 14)] },     // save
    { to: "L", sites: [site(17, 4, 19)] },      // this.store.load
    { to: "R", sites: [{ line: 19, character: 4 }] }, // report: no end (fallback)
  ],
  external: [
    { name: "Error", where: "lib.es5", sites: [site(7, 14, 19)] },          // new Error → `Error`
    { name: "log", where: "lib.dom", sites: [site(11, 4, 15)] },            // console.log
    { name: "then", where: "lib.es2015.promise", sites: [site(17, 4, 28)] }, // this.store.load(id).then
  ],
};
const PY = [
  "import os",                      // 0
  "",                               // 1
  "",                               // 2
  "async def sync(items, flag):",   // 3
  "    total = 0",                  // 4
  "    count = 1",                  // 5
  "    seen = set()",               // 6
  "    if ready(flag):",            // 7
  "        prepare(items)",         // 8
  "    elif flag:",                 // 9
  "        return None",            // 10
  "    else:",                      // 11
  "        raise ValueError(\"f\")",// 12
  "    while items:",               // 13
  "        item = items.pop()",     // 14
  "        await push(item)",       // 15
  "    try:",                       // 16
  "        os.remove(\"x\")",       // 17
  "    except OSError as e:",       // 18
  "        warn(e)",                // 19
  "    finally:",                   // 20
  "        cleanup()",              // 21
  "    return total",               // 22
  "",
].join("\n");
const SYNC = { start: { line: 3, character: 0 }, selection: { line: 3, character: 10 }, end: { line: 22, character: 16 } };
// Pyright's ranges: the name.
const PY_LINKS = { edges: [{ to: "P", sites: [site(15, 14, 18)] }], external: [{ name: "remove", where: "os", sites: [site(17, 11, 17)] }] };

const kinds = (steps) => steps.map((s) => s.kind);
const call = (s) => ({ label: s.label, await: s.await, target: s.target, external: s.external });

const CHECKS = {
  ts(m) {
    const f = m.flowModel(TS, "typescript", HANDLE, TS_LINKS, { path: "src/handle.ts" });
    assert.ok(f, "the function is found");
    assert.deepEqual([f.from, f.to], [2, 26]);
    assert.deepEqual(kinds(f.steps), ["lines", "call", "branch", "loop", "try", "call", "lines", "call", "return"], "the sequence");
    assert.deepEqual([f.steps[0].from, f.steps[0].to, f.steps[0].n], [3, 4, 2], "two plain statements: ONE step \"2 lines\"");
    const br = f.steps[2];
    assert.deepEqual(br.arms.map((a) => a.label), ["if (!id)", "else if (id === \"x\")", "else"], "if / else if / else: one branch, three arms");
    assert.deepEqual(br.arms.map((a) => kinds(a.steps)), [["call", "throw"], ["return"], ["call"]], "throw and return close their arm; the throw's call comes first");
    const loop = f.steps[3];
    assert.deepEqual([loop.label, loop.from, loop.to], ["for (const it of items)", 13, 15]);
    assert.deepEqual(call(loop.body[0]), { label: "save", await: true, target: "S", external: null }, "await is marked");
    const tr = f.steps[4];
    assert.deepEqual([kinds(tr.body), tr.arms.map((a) => a.label), tr.final && kinds(tr.final)], [["call", "call"], ["catch (e)"], ["call"]], "try / catch / finally");
    assert.equal(f.steps[5].label, "items.forEach", "the call that takes a callback is a step");
    assert.equal(m.flatSteps(f.steps).some((s) => s.kind === "call" && (s.label === "hidden" || s.label === "helper")), false, "a callback's body is not walked");
    assert.deepEqual(f.steps.slice(-2).map((s) => s.label), ["count", "return count(items)"], "return after its calls");
  },
  linking(m) {
    const f = m.flowModel(TS, "typescript", HANDLE, TS_LINKS, { path: "src/handle.ts" });
    const tr = f.steps[4];
    assert.deepEqual(call(tr.body[0]), { label: "this.store.load", await: false, target: "L", external: null }, "tsserver's whole-expression site links by its end");
    assert.deepEqual(call(tr.body[1]), { label: "….then", await: false, target: null, external: "lib.es2015.promise" }, "the chain's outer call gets ITS site; named by its last link");
    assert.deepEqual(call(f.steps[2].arms[0].steps[0]), { label: "new Error", await: false, target: null, external: "lib.es5" }, "an external site: external with its module");
    assert.deepEqual(call(f.steps[2].arms[2].steps[0]), { label: "console.log", await: false, target: null, external: "lib.dom" }, "console.log is external");
    assert.equal(tr.arms[0].steps[0].target, "R", "a site without end links through the fallback");
    assert.equal(f.steps[5].target, null, "items.forEach has no site: unlinked");
    // Only the outer call of a chain is in the index: the inner one must not take its site.
    const CHAIN = ["function c() {", "  a.first().second();", "}"].join("\n");
    const g = m.flowModel(CHAIN, "typescript", { start: { line: 0, character: 0 }, selection: { line: 0, character: 9 }, end: { line: 2, character: 1 } },
      { edges: [{ to: "SEC", sites: [site(1, 2, 18)] }], external: [] }, { path: "c.ts" });
    assert.deepEqual(g.steps.map((x) => [x.label, x.target]), [["a.first", null], ["….second", "SEC"]], "exact end before any fallback");
  },
  arrow(m) {
    const f = m.flowModel(TS, "typescript", ARROW, { edges: [{ to: "H", sites: [site(24, 22, 28)] }], external: [] }, { path: "src/handle.ts" });
    assert.deepEqual([f.from, f.to], [24, 24], "the arrow, not the enclosing function");
    assert.deepEqual(f.steps.map((s) => [s.kind, s.label, s.target ?? null]), [["call", "helper", "H"], ["return", "helper(1)", null]], "an expression body: its calls, then return");
  },
  python(m) {
    const f = m.flowModel(PY, "python", SYNC, PY_LINKS);
    assert.ok(f, "the Python function is found");
    assert.deepEqual(kinds(f.steps), ["lines", "call", "call", "branch", "loop", "try", "return"], "the sequence");
    assert.deepEqual([f.steps[0].n, f.steps[1].label, f.steps[2].label], [2, "set", "ready"], "plain lines collapse; the condition's call comes before the branch");
    const br = f.steps[3];
    assert.deepEqual(br.arms.map((a) => a.label), ["if ready(flag)", "elif flag", "else"], "if / elif / else");
    assert.deepEqual(br.arms.map((a) => kinds(a.steps)), [["call"], ["return"], ["call", "throw"]], "raise is a throw");
    assert.deepEqual([f.steps[4].label, f.steps[4].body.map(call)], ["while items", [
      { label: "items.pop", await: false, target: null, external: null }, { label: "push", await: true, target: "P", external: null },
    ]]);
    const tr = f.steps[5];
    assert.deepEqual([tr.body.map(call), tr.arms.map((a) => a.label), tr.final && tr.final.map((s) => s.label)], [
      [{ label: "os.remove", await: false, target: null, external: "os" }], ["except OSError as e"], ["cleanup"],
    ], "try / except / finally");
    assert.equal(f.steps[6].label, "return total");
  },
  lines(m) {
    const f = m.flowModel(TS, "typescript", HANDLE, TS_LINKS, { path: "src/handle.ts" });
    assert.equal(m.stepAtLine(f.steps, 14)?.label, "save", "a line finds its innermost step");
    assert.equal(m.stepAtLine(f.steps, 4)?.kind, "lines");
    assert.equal(m.stepAtLine(f.steps, 1), null, "outside the function: nothing");
    assert.equal(m.lineStarts("a\nbc\n").join(","), "0,2,5");
  },
  colors(m) {
    const L = m.highlightLines(TS, "typescript", { path: "src/handle.ts", from: 2, to: 26 });
    assert.equal(L.length, 25, "one entry per line of the function");
    const roleOf = (line, text) => L[line - 2].find((g) => g.text === text)?.role ?? null;
    assert.deepEqual(L.map((segs) => segs.map((g) => g.text).join("")), TS.split("\n").slice(2, 27), "the segments give back the lines exactly");
    assert.equal(roleOf(2, "export"), "controlWord", "export is a module word (VS Code: purple)");
    assert.equal(roleOf(2, "function"), "keyword");
    assert.equal(roleOf(2, "Request"), "type");
    assert.equal(roleOf(7, "\"no id\""), "string");
    assert.equal(roleOf(4, "1"), "count");
    assert.equal(roleOf(14, "save"), "fn", "a called function");
    assert.equal(roleOf(13, "for"), "controlWord");
    const P = m.highlightLines(PY, "python", { from: 0, to: 2 });
    assert.ok(P.flat().some((g) => g.role === "keyword" || g.role === "controlWord"), "Python too");
  },
};

test("the flow model: TS and Python samples, linking via sites, arrows, line marking", () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    try { check(REAL); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("counter-tests: every sabotage hits exactly one spot and its check turns red", (t) => {
  const missed = [];
  for (const s of sabotaged) {
    assert.equal(s.places, 1, `sabotage "${s.name}" is stale: its spot appears ${s.places} times`);
    let red = false;
    try { CHECKS[s.catches](s.module); } catch { red = true; }
    if (!red) missed.push(s.name);
  }
  t.diagnostic(`sabotages: ${sabotaged.length}`);
  assert.deepEqual(missed, [], "every sabotage is caught");
});

test("the parsers are direct dependencies of the web client", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(webDir, "package.json"), "utf8"));
  for (const d of ["@lezer/javascript", "@lezer/python", "@lezer/common", "@lezer/highlight"]) assert.ok(pkg.dependencies[d], `${d} in web/package.json`);
});
