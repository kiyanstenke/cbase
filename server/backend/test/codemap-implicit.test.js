// The code map's IMPLICIT calls (spec 2026-12-16, stage 1: IK1 + IK2) — pure, over extract.js (functionsOf, sourceFacts with the
// syntax and structure facts), graph.js buildGraph and query.js queryText, with outline symbols and outgoing calls written the
// way the language servers report them (Pyright: a property as a Property symbol, a property access as an outgoing call to every
// declaration of the property with the member name as range; tsserver: a class without a constructor as the call target of
// `new`, a get accessor reached by a property access with the whole access expression as range):
//   (1) a generated constructor node for a constructed class without one — a dataclass (fields as the signature, "via
//       dataclass"), a pydantic model ("via pydantic"), a dataclass whose project base has its own `__init__` (the decorator writes
//       the subclass's own), a TS class (`constructor`, "()") — and an ordinary call edge to it
//   (2) on construction: `__post_init__` (via post_init), a validator (via validator), a `default_factory` naming a project
//       function through an import (via default_factory, its site in the class); a builtin factory gets none
//   (3) on access: a read reaches only the getter (via property), a write only the setter (via setter); `self.value` inside the
//       class without a language-server call (via property); tsserver's `this.area` not doubled by the syntax fallback
//   (4) cbase_codemap marks the generated node and the reasons
// Counter-tests (ONE sabotage each, this file run, then restored byte-exactly — sha256 before/after; all seen red):
//   graph.js construct without generatedCtor => (1)(2)(4) · genOf always null => (1)(4) · ctorOf without the writesInit stop =>
//   (1) · the post_init branch off => (2) · the validator loop dropped => (2) · the factory loop dropped => (2) · the
//   accessor site filter keeping every site => (3) · the selfAttrs loop dropped => (3) · the anyEdge check dropped => (3) ·
//   extract.js without the accessor tag => (1)-(4) · structure.js writeTarget recording nothing => (3) · syntax.js no fields => (1)(4)
//   · query.js without VIA_LABEL / gen => (4).
//
// Run (from the repo root): CBASE_UI_LANG=de node --test server/backend/test/codemap-implicit.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { functionsOf, sourceFacts } from "../electron/server/codemap/extract.js";
import { buildGraph } from "../electron/server/codemap/graph.js";
import { queryText } from "../electron/server/codemap/query.js";

const r = (sl, sc, el, ec) => ({ start: { line: sl, character: sc }, end: { line: el, character: ec } });
const sym = (name, kind, range, sel, children) => ({ name, kind, range, selectionRange: sel, ...(children ? { children } : {}) });
const site = (l, c, el, ec) => ({ line: l, character: c, end: { line: el, character: ec } });
const call = (from, name, file, line, character, sites) => ({ from, name, file, sel: { line, character }, sites });
const entry = (rel, language, text, syms, calls = []) => {
  const functions = functionsOf(rel, language, syms, text);
  return { language, test: false, functions, calls, ...sourceFacts(rel, language, text, new Set(functions.map((f) => f.name)), functions) };
};

const DEPS = [
  "from dataclasses import dataclass, field",     //  0
  "from pydantic import BaseModel, field_validator", //  1
  "from .util import make_index",                  //  2
  "",                                              //  3
  "@dataclass",                                    //  4
  "class QueryDeps:",                              //  5
  "    store: object",                             //  6
  "    index_id: str",                             //  7
  "    items: list = field(default_factory=make_index)", //  8
  "    extra: list = field(default_factory=list)", //  9
  "",                                              // 10
  "    def __post_init__(self):",                  // 11
  "        self.ready = True",                     // 12
  "",                                              // 13
  "",                                              // 14
  "class Query(BaseModel):",                       // 15
  "    text: str",                                 // 16
  "",                                              // 17
  "    @field_validator(\"text\")",                // 18
  "    @classmethod",                              // 19
  "    def clean(cls, v):",                        // 20
  "        return v",                              // 21
  "",                                              // 22
  "",                                              // 23
  "class Box:",                                    // 24
  "    def __init__(self):",                       // 25
  "        self._v = 0",                           // 26
  "",                                              // 27
  "    @property",                                 // 28
  "    def value(self):",                          // 29
  "        return self._v",                        // 30
  "",                                              // 31
  "    @value.setter",                             // 32
  "    def value(self, v):",                       // 33
  "        self._v = v",                           // 34
  "",                                              // 35
  "    def bump(self):",                           // 36
  "        return self.value + 1",                 // 37
  "",                                              // 38
  "",                                              // 39
  "class Plain:",                                  // 40
  "    def __init__(self, a):",                    // 41
  "        self.a = a",                            // 42
  "",                                              // 43
  "@dataclass",                                    // 44
  "class Sub(Plain):",                             // 45
  "    b: int",                                    // 46
  "",
].join("\n");
const UTIL = ["def make_index():", "    return []", ""].join("\n");
const RUN = [
  "from .deps import QueryDeps, Query, Box, Sub", // 0
  "",                                             // 1
  "",                                             // 2
  "def go(b):",                                   // 3
  "    d = QueryDeps(1, \"x\")",                  // 4
  "    f = Query(text=\"q\")",                    // 5
  "    n = b.value",                              // 6
  "    b.value = 3",                              // 7
  "    return d, f, n, Sub(1, 2)",                // 8
  "",
].join("\n");
const SHAPE = [
  "export class Shape {",          //  0
  "  private w = 2;",              //  1
  "  get area(): number {",        //  2
  "    return this.w * 2;",        //  3
  "  }",                           //  4
  "  twice() {",                   //  5
  "    return this.area * 2;",     //  6
  "  }",                           //  7
  "}",                             //  8
  "export function make() {",      //  9
  "  const s = new Shape();",      // 10
  "  return s.area;",              // 11
  "}",                             // 12
  "",
].join("\n");

function graph() {
  const depsSyms = [
    sym("QueryDeps", 5, r(4, 0, 12, 25), r(5, 6, 5, 15), [sym("__post_init__", 6, r(11, 4, 12, 25), r(11, 8, 11, 21))]),
    sym("Query", 5, r(15, 0, 21, 16), r(15, 6, 15, 11), [sym("clean", 6, r(18, 4, 21, 16), r(20, 8, 20, 13))]),
    sym("Box", 5, r(24, 0, 37, 29), r(24, 6, 24, 9), [
      sym("__init__", 6, r(25, 4, 26, 19), r(25, 8, 25, 16)),
      sym("value", 7, r(28, 4, 30, 22), r(29, 8, 29, 13)),
      sym("value", 7, r(32, 4, 34, 19), r(33, 8, 33, 13)),
      sym("bump", 6, r(36, 4, 37, 29), r(36, 8, 36, 12)),
    ]),
    sym("Plain", 5, r(40, 0, 42, 18), r(40, 6, 40, 11), [sym("__init__", 6, r(41, 4, 42, 18), r(41, 8, 41, 16))]),
    sym("Sub", 5, r(44, 0, 46, 10), r(45, 6, 45, 9)),
  ];
  const read = site(6, 10, 6, 15), write = site(7, 6, 7, 11);
  const entries = {
    "app/__init__.py": entry("app/__init__.py", "python", "", []),
    "app/deps.py": entry("app/deps.py", "python", DEPS, depsSyms),
    "app/util.py": entry("app/util.py", "python", UTIL, [sym("make_index", 12, r(0, 0, 1, 13), r(0, 4, 0, 14))]),
    "app/run.py": entry("app/run.py", "python", RUN, [sym("go", 12, r(3, 0, 8, 30), r(3, 4, 3, 6))], [
      call("app/run.py#go", "QueryDeps", "app/deps.py", 5, 6, [site(4, 8, 4, 17)]),
      call("app/run.py#go", "Query", "app/deps.py", 15, 6, [site(5, 8, 5, 13)]),
      // Pyright: every access to every declaration of the property
      call("app/run.py#go", "value", "app/deps.py", 29, 8, [read, write]),
      call("app/run.py#go", "value", "app/deps.py", 33, 8, [read, write]),
      call("app/run.py#go", "Sub", "app/deps.py", 45, 6, [site(8, 22, 8, 25)]),
    ]),
    "web/shape.ts": entry("web/shape.ts", "typescript", SHAPE, [
      sym("Shape", 5, r(0, 0, 8, 1), r(0, 13, 0, 18), [
        sym("w", 7, r(1, 2, 1, 16), r(1, 10, 1, 11)),
        sym("area", 7, r(2, 2, 4, 3), r(2, 6, 2, 10)),
        sym("twice", 6, r(5, 2, 7, 3), r(5, 2, 5, 7)),
      ]),
      sym("make", 12, r(9, 0, 12, 1), r(9, 16, 9, 20)),
    ], [
      call("web/shape.ts#Shape.twice", "area", "web/shape.ts", 2, 6, [site(6, 11, 6, 20)]),
      call("web/shape.ts#make", "Shape", "web/shape.ts", 0, 13, [site(10, 16, 10, 21)]),
      call("web/shape.ts#make", "area", "web/shape.ts", 2, 6, [site(11, 9, 11, 15)]),
    ]),
  };
  return buildGraph({ root: "/r", version: 1, entries });
}
const fnOf = (g, id) => g.functions.find((f) => f.id === id);
const edgesOf = (g, from, to) => g.edges.filter((e) => e.from === from && e.to === to);
const line = (e) => `${e.from} -> ${e.to} ${e.kind}${e.via ? ` via ${e.via}` : ""}`;

test("(1) a constructed class without a constructor gets a generated one, reached by an ordinary call edge", () => {
  const g = graph();
  const d = fnOf(g, "app/deps.py#QueryDeps.__init__");
  assert.ok(d, "the dataclass has a generated constructor node");
  assert.deepEqual([d.name, d.container, d.kind, d.synthetic, d.via, d.detail], ["__init__", "QueryDeps", "method", true, "dataclass", "(store, index_id, items, extra)"]);
  assert.deepEqual([d.start, d.end, d.selection], [{ line: 4, character: 0 }, { line: 12, character: 25 }, { line: 5, character: 6 }], "its range is the class with its decorator, its selection the name");
  assert.ok(g.files.find((f) => f.path === "app/deps.py").functions.includes(d.id), "it belongs to its file");
  assert.deepEqual(edgesOf(g, "app/run.py#go", d.id).map(line), [`app/run.py#go -> ${d.id} call`], "an ordinary call edge");
  const m = fnOf(g, "app/deps.py#Query.__init__");
  assert.deepEqual([m?.via, m?.detail], ["pydantic", "(text)"], "a pydantic model");
  const sub = fnOf(g, "app/deps.py#Sub.__init__");
  assert.deepEqual([sub?.synthetic, sub?.detail], [true, "(b)"], "the decorator writes the subclass's own constructor");
  assert.equal(edgesOf(g, "app/run.py#go", "app/deps.py#Plain.__init__").length, 0, "not the base's __init__");
  const ts = fnOf(g, "web/shape.ts#Shape.constructor");
  assert.deepEqual([ts?.name, ts?.synthetic, ts?.detail, ts?.via], ["constructor", true, "()", undefined], "a TS class without a constructor");
  assert.deepEqual(edgesOf(g, "web/shape.ts#make", ts.id).map(line), ["web/shape.ts#make -> web/shape.ts#Shape.constructor call"]);
  assert.ok(!fnOf(g, "app/deps.py#Box.__init__")?.synthetic && !fnOf(g, "app/deps.py#Plain.__init__")?.synthetic, "an own constructor is never generated");
  assert.deepEqual(g.constructs.map((c) => c.to).sort(), ["class:app/deps.py#Query", "class:app/deps.py#QueryDeps", "class:app/deps.py#Sub", "class:web/shape.ts#Shape"], "older clients still get the class (compatibility)");
});

test("(2) construction runs __post_init__, validators and default factories", () => {
  const g = graph();
  const via = (from) => g.edges.filter((e) => e.from === from && e.via).map(line).sort();
  assert.deepEqual(via("app/deps.py#QueryDeps.__init__"), [
    "app/deps.py#QueryDeps.__init__ -> app/deps.py#QueryDeps.__post_init__ call via post_init",
    "app/deps.py#QueryDeps.__init__ -> app/util.py#make_index call via default_factory",
  ], "the post-init hook and the imported factory; `list` is no project function");
  assert.deepEqual(edgesOf(g, "app/deps.py#QueryDeps.__init__", "app/util.py#make_index")[0].sites, [site(8, 40, 8, 50)], "the factory's site is in the class");
  assert.deepEqual(via("app/deps.py#Query.__init__"), ["app/deps.py#Query.__init__ -> app/deps.py#Query.clean call via validator"]);
});

test("(3) a property access reaches the getter on read and the setter on write", () => {
  const g = graph();
  const get = edgesOf(g, "app/run.py#go", "app/deps.py#Box.value"), set = edgesOf(g, "app/run.py#go", "app/deps.py#Box.value~2");
  assert.deepEqual(get.map((e) => [e.via, e.sites]), [["property", [site(6, 10, 6, 15)]]], "the read only");
  assert.deepEqual(set.map((e) => [e.via, e.sites]), [["setter", [site(7, 6, 7, 11)]]], "the write only");
  assert.deepEqual([fnOf(g, "app/deps.py#Box.value")?.accessor, fnOf(g, "app/deps.py#Box.value~2")?.accessor], ["get", "set"], "a Property symbol of the outline is a function");
  assert.deepEqual(edgesOf(g, "app/deps.py#Box.bump", "app/deps.py#Box.value").map((e) => [e.via, e.sites]), [["property", [site(37, 20, 37, 25)]]], "self.value without a reported call");
  assert.equal(edgesOf(g, "app/deps.py#Box.bump", "app/deps.py#Box.value~2").length, 0, "a read is no write");
  assert.deepEqual(edgesOf(g, "web/shape.ts#make", "web/shape.ts#Shape.area").map((e) => e.via), ["property"], "a TS get accessor");
  assert.deepEqual(edgesOf(g, "web/shape.ts#Shape.twice", "web/shape.ts#Shape.area").map((e) => [e.via, e.sites.length]), [["property", 1]], "this.area reported once, not doubled by the fallback");
});

test("(4) cbase_codemap names the generated constructor and the reasons", () => {
  const g = graph();
  const { text } = queryText(g, { action: "callees", function: "app/run.py#go" }, { state: "ready", version: 1 });
  assert.match(text, /app\/deps\.py#QueryDeps\.__init__ {2}app\/deps\.py:6 {2}\(generated, via dataclass: \(store, index_id, items, extra\)\)/);
  assert.match(text, /app\/deps\.py#Box\.value~2 .*\[via setter\]/);
  const deep = queryText(g, { action: "callees", function: "app/deps.py#QueryDeps.__init__" }, { state: "ready", version: 1 }).text;
  assert.match(deep, /app\/deps\.py#QueryDeps\.__post_init__ .*\[via __post_init__\]/);
  assert.match(deep, /app\/util\.py#make_index .*\[via default_factory\]/);
  assert.match(queryText(g, { action: "callers", function: "app/deps.py#Box.value" }, { state: "ready", version: 1 }).text, /\[via @property\]/);
});
