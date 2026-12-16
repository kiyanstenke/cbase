// The response of `POST …/lsp/codemap/graph` from the cache entries — pure. Shape: the contract in the spec
// (ops spec 2026-12-05 "Vertrag"), held by server/backend/test/codemap.test.js.
//
// buildGraph({ root, version, entries, tests, changes, clipped }) → { version, root, files, functions, edges, external, bridges,
//   entries, classes, constructs, changed: { base, ok, sha?, branches, kind, ref? }, clipped? }
//   entries   { [rel]: cache entry } (index.js) — `generated` entries never appear, `test` ones only with `tests: true`
//   changes   changes.js changesOf (or null: not computed — `changed.ok` false)
// Resolution, all within the files SHOWN:
//   call edge     the callee's file + selectionRange start = an indexed function's selection, else the innermost function of
//                 that file containing it — accepted ONLY if its name is the callee's name (the stored position ages when the
//                 callee's file is edited and the caller's is not); otherwise the function with the callee's name in that file
//                 (a top-level one first). Not found ⇒ dropped (a class, a variable). A callee in a hidden test file is dropped
//                 as well (it is not foreign code).
//   class call    (Fassung 6) a call the server reports on a class: an edge to its constructor (own, else inherited from a base
//                 class of the project, the base found in the same file or as the one class of that name — never for a dataclass
//                 or attrs class, whose decorator writes its own); without one (spec 2026-12-16, IK1) a GENERATED constructor
//                 node { id: "<file>#<scope.>Class.__init__" (TS ".constructor"), name, container, kind "method", synthetic: true,
//                 start/end = the class declaration, selection = its name, detail "(field, …)" for a dataclass, attrs, pydantic,
//                 NamedTuple or TypedDict class (bases first; "()" for a class without bases), via?: "dataclass" | "attrs" |
//                 "pydantic" | "NamedTuple" | "TypedDict" | <the library base's name> } and an ordinary call edge to it. For old
//                 clients the class still also appears as before: a `constructs` entry { from, to: "class:<file>#<name>", sites }
//                 and the class in `classes` [{ id, file, name, line, character }] (to be removed once every client draws the node)
//   implicit      (spec 2026-12-16, IK2) edges the runtime makes, kind "call" with `via`:
//                   construction  the class's constructor node (own — also when no construction was seen — or generated;
//                                 for an inherited one: each constructing caller) → `__post_init__` / `__attrs_post_init__` (via "post_init", only from a generated
//                                 constructor of a dataclass/attrs class), pydantic validators (via "validator"), the project
//                                 function named by `default_factory=` / `factory=` / `Factory(f)` (via "default_factory") —
//                                 members looked up in the class and its project bases (own first)
//                   access        a call site the language server reports on a property getter (via "property") or setter (via
//                                 "setter"): split by the caller file's `writes`/`updates` (a pure write reaches only the setter,
//                                 a read only the getter, `+=` both); a deleter gets none; plus `self.x`/`this.x` of the
//                                 enclosing class in the same file where the language server reported nothing
//                 An edge only where the target resolves in the project (IK4); an explicit call edge wins.
//   callback      (E14b) a passed identifier inside a function → a function of the same file with that name, else the ONE
//                 exported function with that name in the project; never the function itself, never where a call edge to the
//                 same target exists.
//   route kind    a route declaration's `handler` names a function of its file; cbase's own style (`enclosing`) takes the
//                 innermost function containing the declaration; any other route without a handler name has no handler.
//   bridges       (E14a) a client call inside a function (clients.js resolveClients: also through the project's wrappers and
//                 imported constants) × the routes with a handler it reaches (http.js matchRoutes): an exact
//                 match first; a base-URL call (`${BASE}/x`, `new URL(...)`) also on a suffix of the route's path, the longest
//                 suffix wins and a tie keeps all — across files, folders and repos. The method must agree when both are known.
//                 A route's full paths come from its mount prefixes (mounts.js routePaths over ALL entries, also files not shown).
//   entries       (Fassung 3, N2) the entry points: [{ key, kind: "http"|"main"|"scheduled", label, file, line, method?, path?,
//                 targets: [function id] }], sorted by kind, then label —
//                   http       every route with a handler (one per declaration, its first full path; a FastAPI websocket is
//                              method "WS"), and a function handed to `…on("connection", f)` (method "WS")
//                   main       a program file — it says so itself (entries.js mainGuard) or a package.json `bin`/script runs it:
//                              targets = the functions its top level calls (JS) or its `__main__` block calls (Python); a
//                              pyproject script `pkg.mod:func` → that function (at the first of the manifest's file and
//                              `alts` that is indexed)
//                   scheduled  a function handed to a scheduler or a queue (entries.js scheduled)
//                 A name resolves like a callback: a function of the same file, else the ONE exported function of that name.
import { markOf } from "./changes.js";
import { matchRoutes } from "./http.js";
import { importBindings, routePaths } from "./mounts.js";
import { resolveClients } from "./clients.js";

const CTORS = ["__init__", "__new__", "constructor"];
// class decorators that write the constructor (dataclasses, attrs) and library bases that generate it
const DATACLASS_DECO = /^(dataclass|dataclasses)$/;
const ATTRS_DECO = /^(define|frozen|mutable|attrs|s|attributes)$/;
const LIB_VIA = { BaseModel: "pydantic", BaseSettings: "pydantic", RootModel: "pydantic", NamedTuple: "NamedTuple", TypedDict: "TypedDict" };
const FIELD_VIA = new Set(["dataclass", "attrs", "pydantic", "NamedTuple", "TypedDict"]);
const endKey = (s) => (s?.end ? `${s.end.line}:${s.end.character}` : null);
const before = (a, b) => a.line < b.line || (a.line === b.line && a.character <= b.character);
const contains = (fn, p) => before(fn.start, p) && before(p, fn.end);
const key = (file, p) => `${file}:${p.line}:${p.character}`;
const sameSite = (a, b) => a.line === b.line && a.character === b.character && a.end?.line === b.end?.line && a.end?.character === b.end?.character;

function innermost(list, p) {
  let best = null;
  for (const fn of list || []) if (contains(fn, p) && (!best || before(best.start, fn.start))) best = fn;
  return best;
}

// Next.js: a page or layout of the app router (`app/**/page.tsx`, route groups `(x)` and slots `@x` left out of the path) or a
// file of the pages router outside `pages/api` → its route, else null. nextRootOf: the folder holding `app/` or `pages/`.
const NEXT_APP = /^((?:.*\/)?)(?:src\/)?app\/((?:[^/]+\/)*?)(page|layout|template|default)\.[jt]sx?$/;
const NEXT_PAGES = /^((?:.*\/)?)(?:src\/)?pages\/(?!api\/)((?:[^/]+\/)*[^/]+)\.[jt]sx?$/;
// a Next.js project root: the folder of a next.config.* (pages and middleware count only below one)
const NEXT_CONFIG = /^((?:.*\/)?)next\.config\.(?:js|mjs|cjs|ts|mts)$/;
function nextPage(rel) {
  let m = NEXT_APP.exec(rel);
  if (m) {
    const segs = m[2].split("/").filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("@"));
    const route = `/${segs.join("/")}`;
    return m[3] === "page" ? route : `${route} (${m[3]})`;
  }
  m = NEXT_PAGES.exec(rel);
  if (!m || /(^|\/)_document$/.test(m[2])) return null;
  if (/(^|\/)_app$/.test(m[2])) return "/ (app)";
  return `/${m[2].replace(/(^|\/)index$/, "")}`.replace(/\/$/, "") || "/";
}
function nextRootOf(rel) {
  const m = NEXT_APP.exec(rel) || NEXT_PAGES.exec(rel);
  return m ? m[1] : null;
}
// Fassung 8: the greedy prefix swallows a `src/` folder (`src/app/page.tsx` → "src/") — the project root is the folder of the
// next.config, so a prefix ending in `src/` also counts for the folder above it
const underNext = (projects, prefix) => prefix !== null && prefix !== undefined && (projects.has(prefix) || (/(^|\/)src\/$/.test(prefix) && projects.has(prefix.slice(0, -4))));

export function buildGraph({ root, version, entries, tests = false, changes = null, clipped = false }) {
  const shown = Object.entries(entries || {}).filter(([, e]) => e && !e.generated && (tests || !e.test)).sort(([a], [b]) => a.localeCompare(b));
  const files = [];
  const functions = [];
  const classNames = new Set(shown.flatMap(([, e]) => (e.classes || []).map((k) => k.name)));
  const classesNamed = (name) => classNames.has(name);
  const byFile = new Map();
  const bySel = new Map();
  const byName = new Map();
  for (const [rel, e] of shown) {
    const list = (e.functions || []).map((fn) => {
      const change = changes?.files ? markOf(fn, changes.files[rel]) : undefined;
      return { ...fn, ...(change ? { change } : {}) };
    });
    byFile.set(rel, list);
    for (const fn of list) {
      bySel.set(key(rel, fn.selection), fn);
      if (!byName.has(fn.name)) byName.set(fn.name, []);
      byName.get(fn.name).push(fn);
      functions.push(fn);
    }
    files.push({ path: rel, language: e.language ?? null, test: Boolean(e.test), functions: list.map((fn) => fn.id) });
  }
  const fileRow = new Map(files.map((f) => [f.path, f]));
  const sameFileByName = (rel, name) => {
    const list = (byFile.get(rel) || []).filter((fn) => fn.name === name);
    return list.find((fn) => !fn.container) || list[0] || null;
  };
  const live = Object.fromEntries(Object.entries(entries || {}).filter(([, e]) => e && !e.generated));
  const bindings = importBindings(live);
  // Fassung 7: an ALIAS (`export const GET = forward`) is the function it names.
  // Fassung 8: `Class.method` (a decorator route's handler, a tool in call form) is the method of that class in the file
  const dotted = (rel, name) => { const i = String(name).lastIndexOf("."); if (i < 1) return null; const cls = name.slice(0, i), m = name.slice(i + 1); return (byFile.get(rel) || []).find((f) => f.name === m && f.container && (f.container === cls || f.container.endsWith(`.${cls}`))) || null; };
  const ownFn = (rel, name) => sameFileByName(rel, name) || dotted(rel, name) || (live[rel]?.aliases?.[name] ? sameFileByName(rel, live[rel].aliases[name]) : null);

  // Fassung 7: the MODULE LEVEL of a file as a node of its own (`<file>#<module>`, kind "module"): what runs on import — calls
  // outside every function, functions handed on there, the modules it imports. Made for a file whose top level calls or hands on
  // a function of the project, and for every server module (a program run as `module:app`); `innermost` falls back to it for a position outside every function.
  const programs = new Map(); // rel → [{ name, module }]
  const routerDirs = []; // Fassung 8: expo-router's `app/` folders — every screen in them is a page
  for (const e of Object.values(entries || {})) {
    for (const p of e?.programs || []) {
      if (p.router) { routerDirs.push(p.file); continue; }
      const hit = [p.file, ...(Array.isArray(p.alts) ? p.alts : [])].find((f) => byFile.has(f));
      if (!hit) continue;
      if (!programs.has(hit)) programs.set(hit, []);
      programs.get(hit).push({ name: p.name || "", module: Boolean(p.module), ...(p.page ? { page: true } : {}) });
    }
  }
  for (const [rel, e] of shown) if (e.mainGuard && !programs.has(rel)) programs.set(rel, [{ name: "", module: false }]);
  // Fassung 8: a file that mounts a user interface (`createRoot(…).render(<App />)`) is a page of its own
  for (const [rel, e] of shown) if (e.appRoot) { if (!programs.has(rel)) programs.set(rel, []); programs.get(rel).push({ name: "", module: false, page: true }); }
  // `uvicorn.run("app.main:app")` in a program: the served module is a server module of that program (closest file of that path)
  const served = new Map(); // program rel → [served rel]
  const common = (a, b) => { const x = a.split("/"), y = b.split("/"); let n = 0; while (n < x.length - 1 && n < y.length - 1 && x[n] === y[n]) n++; return n; };
  for (const [rel, e] of shown) {
    for (const mod of e.serves || []) {
      const tail = mod.replace(/\./g, "/");
      const hits = [...byFile.keys()].filter((f) => f === `${tail}.py` || f.endsWith(`/${tail}.py`) || f.endsWith(`/${tail}/__init__.py`)).sort((a, b) => common(rel, b) - common(rel, a) || a.localeCompare(b));
      if (!hits.length) continue;
      if (!served.has(rel)) served.set(rel, []);
      served.get(rel).push(hits[0]);
      if (!programs.has(hits[0])) programs.set(hits[0], []);
      programs.get(hits[0]).push({ name: null, module: true, servedOnly: true });
    }
  }
  const topLevel = (rel, at) => !(byFile.get(rel) || []).some((fn) => fn.kind !== "module" && contains(fn, at));
  const exportedOnly = (name) => { const l = (byName.get(name) || []).filter((fn) => fn.exported); return l.length === 1 ? l[0] : null; };
  const moduleOf = new Map();
  const exportMemo = new Map(), importsMemo = new Map(), reachedMemo = new Map(), subOf = new Map(); // Fassung 8 memos
  for (const [rel, e] of shown) {
    if (!e.language) continue;
    const named = (n) => sameFileByName(rel, n) || importedFn(rel, n) || exportedOnly(n);
    const handsOn = (e.moduleCalls || []).some((c) => named(c.name) || classesNamed(c.name))
      || (e.passes || []).some((p) => topLevel(rel, p.at) && named(p.name))
      || (e.moduleRefs || []).some((p) => topLevel(rel, p.at) && named(p.name));
    const callbacks = (byFile.get(rel) || []).some((f) => f.callback);
    if (!handsOn && !callbacks && !(programs.get(rel) || []).some((p) => p.module || p.page)) continue;
    const list = byFile.get(rel);
    let last = Number.isInteger(e.lineCount) ? e.lineCount : 0;
    for (const fn of list) last = Math.max(last, fn.end.line);
    for (const c of [...(e.moduleCalls || []), ...(e.passes || [])]) last = Math.max(last, c.at.line);
    // `lines` counts the module level's facts, not the file: an edit inside a function must not make it glow as changed
    const facts = (e.moduleCalls || []).length + (e.passes || []).filter((p) => topLevel(rel, p.at)).length + (e.moduleRefs || []).length + (byFile.get(rel) || []).filter((f) => f.callback).length;
    const mod = { id: `${rel}#<module>`, file: rel, name: "<module>", kind: "module", exported: false, start: { line: 0, character: 0 }, end: { line: last + 1, character: 0 }, selection: { line: 0, character: 0 }, lines: facts };
    list.unshift(mod);
    functions.push(mod);
    fileRow.get(rel).functions.unshift(mod.id);
    moduleOf.set(rel, mod);
  }

  // Fassung 8: the anonymous callback (`router.get("/x") callback`) handed to the call that starts at `at` — the last one
  const same = (a, b) => a && b && a.line === b.line && a.character === b.character;
  const callbackOf = (rel, at) => (byFile.get(rel) || []).filter((f) => f.callback && same(f.callAt, at)).at(-1) || null;
  // a callback by its own start (a middleware of `app.use(f1, f2)` names its own function)
  const callbackAt = (rel, at) => (byFile.get(rel) || []).find((f) => f.callback && same(f.start, at)) || null;
  // Route kinds first: a bridge leads to a handler.
  const routes = [];
  const full = routePaths(live);
  for (const [rel, e] of shown) {
    (e.routes || []).forEach((r, i) => {
      const enclosing = r.enclosing ? innermost(byFile.get(rel), r.at) : null;
      // Fassung 8: an inline handler is the LAST anonymous callback of the route's call
      const inline = !r.handler && !r.enclosing ? callbackOf(rel, r.argsAt || r.at) : null;
      const handler = r.handler ? ownFn(rel, r.handler) : inline || (enclosing?.kind === "module" ? null : enclosing);
      if (!handler) return;
      handler.kind = "route";
      routes.push({ ...r, paths: full.get(rel)?.[i] || [r.path], handler });
    });
  }

  const edges = new Map();
  const external = new Map();
  const edge = (from, to, kind, sites, via) => {
    const k = `${from}\0${to}\0${kind}\0${via || ""}`;
    if (!edges.has(k)) edges.set(k, { from, to, kind, ...(via ? { via } : {}), sites: [] });
    const target = edges.get(k);
    for (const s of sites || []) if (!target.sites.some((x) => sameSite(x, s))) target.sites.push(s);
  };
  // Classes (Fassung 6): a call the language server reports on a CLASS leads to its constructor — its own `__init__` /
  // `__new__` / `__post_init__` / `constructor`, else one inherited from a base class of the project — or, without one, to the
  // class itself (`constructs`, a dataclass or model: opened in the code, no box of its own).
  const classesByName = new Map();
  for (const [rel, e] of shown) for (const k of e.classes || []) { if (!classesByName.has(k.name)) classesByName.set(k.name, []); classesByName.get(k.name).push({ ...k, file: rel }); }
  const lastOf = (container) => String(container || "").split(".").at(-1);
  const isCtorOf = (fn, name) => Boolean(fn && CTORS.includes(fn.name) && lastOf(fn.container) === name);
  const classAt = (file, sel, name) => {
    const list = (classesByName.get(name) || []).filter((k) => k.file === file);
    return list.find((k) => sel && k.at.line === sel.line && k.at.character === sel.character) || list[0] || null;
  };
  // a base class of the project: in the same file, else the ONE class of that name
  const baseOf = (cls, b) => { const list = classesByName.get(b) || []; const base = list.find((k) => k.file === cls.file) || (list.length === 1 ? list[0] : null); return base && base !== cls ? base : null; };
  const writesInit = (cls) => (cls.decos || []).some((d) => DATACLASS_DECO.test(d) || ATTRS_DECO.test(d));
  function ctorOf(cls, depth = 0) {
    if (!cls || depth > 4) return null;
    const own = (byFile.get(cls.file) || []).filter((fn) => isCtorOf(fn, cls.name)).sort((a, b) => CTORS.indexOf(a.name) - CTORS.indexOf(b.name))[0];
    if (own) return own;
    if (writesInit(cls)) return null; // the decorator writes the constructor of THIS class
    for (const b of cls.bases || []) {
      const base = baseOf(cls, b);
      const hit = base ? ctorOf(base, depth + 1) : null;
      if (hit) return hit;
    }
    return null;
  }
  // the class and its project bases, own first (depth-capped, each once)
  const chainOf = (cls) => {
    const out = [], seenC = new Set();
    const walk = (k, d) => { if (!k || d > 4 || seenC.has(k)) return; seenC.add(k); out.push(k); for (const b of k.bases || []) walk(baseOf(k, b), d + 1); };
    walk(cls, 0);
    return out;
  };
  // what generates the constructor: the decorator, a library base (also through a project base), or the first library base
  function genOf(cls) {
    let lib = null;
    for (const k of chainOf(cls)) {
      if ((k.decos || []).some((d) => DATACLASS_DECO.test(d))) return "dataclass";
      if ((k.decos || []).some((d) => ATTRS_DECO.test(d))) return "attrs";
      for (const b of k.bases || []) if (!baseOf(k, b)) { if (LIB_VIA[b]) return LIB_VIA[b]; lib ||= b; }
    }
    return lib;
  }
  // IK1: the generated constructor of a class without one (made once, null if its id is taken)
  const generated = new Map();
  const fnIds = new Set(functions.map((fn) => fn.id));
  function generatedCtor(cls) {
    const k = `${cls.file}\0${cls.name}\0${cls.at.line}`;
    if (generated.has(k)) return generated.get(k);
    const py = live[cls.file]?.language === "python";
    const container = cls.scope ? `${cls.scope}.${cls.name}` : cls.name;
    const name = py ? "__init__" : "constructor";
    const id = `${cls.file}#${container}.${name}`;
    let fn = null;
    if (!fnIds.has(id)) {
      const via = genOf(cls);
      let detail = null;
      if (FIELD_VIA.has(via)) {
        const fields = [];
        for (const k of chainOf(cls).reverse()) for (const f of k.fields || []) if (!fields.includes(f)) fields.push(f);
        detail = `(${fields.join(", ")})`.slice(0, 300);
      } else if (!(cls.bases || []).length) detail = "()";
      const start = cls.start || cls.at, end = cls.end || cls.at;
      fn = { id, file: cls.file, name, container, kind: "method", exported: py ? !container.split(".").some((n) => n.startsWith("_")) : false, start, end, selection: cls.at, lines: end.line - start.line + 1, synthetic: true, ...(detail ? { detail } : {}), ...(via ? { via } : {}) };
      const change = changes?.files ? markOf(fn, changes.files[cls.file]) : undefined;
      if (change) fn.change = change;
      fnIds.add(id);
      functions.push(fn);
      const row = fileRow.get(cls.file);
      if (row) { const list = byFile.get(cls.file) || []; const i = list.findIndex((f) => f.kind !== "module" && before(start, f.start)); const at = i < 0 ? row.functions.length : row.functions.indexOf(list[i].id); row.functions.splice(at < 0 ? row.functions.length : at, 0, id); }
    }
    generated.set(k, fn);
    return fn;
  }
  const constructs = new Map();
  const classList = new Map();
  const built = new Map(); // class → { cls, ctor, own, callers: [{ from, sites }] } — the classes the project constructs
  function construct(from, cls, sites) {
    let ctor = ctorOf(cls), own = Boolean(ctor && ctor.file === cls.file && lastOf(ctor.container) === cls.name);
    if (!ctor) {
      const id = `class:${cls.file}#${cls.name}`;
      if (!classList.has(id)) classList.set(id, { id, file: cls.file, name: cls.name, line: cls.at.line, character: cls.at.character });
      const k = `${from}\0${id}`;
      if (!constructs.has(k)) constructs.set(k, { from, to: id, sites: [] });
      const list = constructs.get(k).sites;
      for (const s of sites || []) if (!list.some((x) => sameSite(x, s))) list.push(s);
      ctor = generatedCtor(cls);
      own = true;
    }
    if (!ctor) return;
    if (ctor.id !== from) edge(from, ctor.id, "call", sites);
    if (!built.has(cls)) built.set(cls, { cls, ctor, own, callers: [] });
    built.get(cls).callers.push({ from, sites: sites || [] });
  }
  for (const [rel, e] of shown) {
    const writes = new Set(e.writes || []), updates = new Set(e.updates || []);
    for (const c of e.calls || []) {
      if (c.external) {
        const k = `${c.from}\0${c.name}\0${c.where}`;
        if (!external.has(k)) external.set(k, { from: c.from, name: c.name, where: c.where, sites: [] });
        const list = external.get(k).sites;
        for (const s of c.sites || []) if (!list.some((x) => sameSite(x, s))) list.push(s);
        continue;
      }
      if (!byFile.has(c.file)) continue;
      const at = bySel.get(key(c.file, c.sel)) || innermost(byFile.get(c.file), c.sel);
      const to = at && at.name === c.name ? at : sameFileByName(c.file, c.name);
      if (to?.accessor) {
        // IK2: an access of a property — a pure write reaches the setter, a read the getter, `+=` both; a deleter none
        if (to.accessor === "del") continue;
        const write = (s) => writes.has(endKey(s)), update = (s) => updates.has(endKey(s));
        const keep = (c.sites || []).filter((s) => (to.accessor === "get" ? !write(s) : write(s) || update(s)));
        if (keep.length) edge(c.from, to.id, "call", keep, to.accessor === "get" ? "property" : "setter");
        continue;
      }
      if (to) { edge(c.from, to.id, "call", c.sites); continue; }
      const cls = classAt(c.file, c.sel, c.name);
      if (cls) construct(c.from, cls, c.sites);
    }
  }
  const calls = new Set([...edges.values()].map((x) => `${x.from}\0${x.to}`));
  for (const [rel, e] of shown) {
    for (const p of e.passes || []) {
      const from = innermost(byFile.get(rel), p.at);
      if (!from) continue;
      const exported = (byName.get(p.name) || []).filter((fn) => fn.exported);
      const to = sameFileByName(rel, p.name) || (exported.length === 1 ? exported[0] : null);
      if (!to || to.id === from.id || calls.has(`${from.id}\0${to.id}`)) continue;
      edge(from.id, to.id, "callback", [{ ...p.at, end: { line: p.at.line, character: p.at.character + p.name.length } }]);
    }
  }
  // Fassung 7: what the call hierarchy does not report.
  const span = (at, name) => [{ ...at, end: { line: at.line, character: at.character + String(name).length } }];
  const indirect = (from, to, at, name) => { if (from && to && from.id !== to.id && !calls.has(`${from.id}\0${to.id}`)) edge(from.id, to.id, "callback", at ? span(at, name) : []); };
  const resolveName = (rel, name) => ownFn(rel, name) || importedFn(rel, name) || exportedOnly(name);
  // Fassung 8: what runs on import, through the imports of files that have no module node themselves (a package's
  // `__init__.py` that only imports), the packages a Python import runs (`a.b.c` runs `a/__init__.py` and `a/b/__init__.py`)
  // and the submodules a package loads itself (`importlib.import_module(f"{__name__}.…")`) — the module nodes reached first
  const pyPackages = (f) => {
    const out = [];
    if (live[f]?.language !== "python") return out;
    let dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    if (f.endsWith("/__init__.py")) dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    while (dir && live[`${dir}/__init__.py`]) { out.push(`${dir}/__init__.py`); dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ""; }
    return out;
  };
  const submodules = (f) => {
    if (!live[f]?.importsSubmodules || !f.endsWith("__init__.py")) return [];
    if (subOf.has(f)) return subOf.get(f);
    const dir = f.slice(0, -"__init__.py".length);
    const list = Object.keys(live).filter((x) => x !== f && x.startsWith(dir) && /^[^/]+\.py$|^[^/]+\/__init__\.py$/.test(x.slice(dir.length)) && live[x]?.language === "python");
    subOf.set(f, list);
    return list;
  };
  const importsOf = (f) => {
    if (importsMemo.has(f)) return importsMemo.get(f);
    const direct = [...bindings(f).values()].map((b) => b.file);
    const list = [...new Set([...direct, ...direct.flatMap(pyPackages), ...submodules(f)])];
    importsMemo.set(f, list);
    return list;
  };
  function reachedModules(rel) {
    if (reachedMemo.has(rel)) return reachedMemo.get(rel);
    const out = new Set(), seenF = new Set([rel]);
    reachedMemo.set(rel, out);
    let frontier = importsOf(rel);
    for (let depth = 0; depth < 8 && frontier.length; depth++) {
      const next = [];
      for (const f of frontier) {
        if (seenF.has(f)) continue;
        if (seenF.size >= 400) break;
        seenF.add(f);
        if (moduleOf.has(f)) { out.add(f); continue; }
        next.push(...importsOf(f));
      }
      frontier = next;
    }
    return out;
  }
  // Fassung 8: a name imported from another file of the project — the function it is there, also through re-exports
  // (`export * from`, `export { a as b } from`) and a workspace package's entry
  function exportOf(file, name, depth = 0, seenX = new Set()) {
    if (!file || !name || depth > 6 || seenX.has(`${file}\0${name}`)) return null;
    const key = `${file}\0${name}`;
    if (depth === 0 && exportMemo.has(key)) return exportMemo.get(key);
    seenX.add(key);
    const hit = exportFrom(file, name, depth, seenX);
    if (depth === 0) exportMemo.set(key, hit);
    return hit;
  }
  function exportFrom(file, name, depth, seenX) {
    if (name === "default") { const d = live[file]?.defaultFn || live[file]?.mounts?.defaultExport; return d ? exportOf(file, d, depth + 1, seenX) : null; }
    const own = sameFileByName(file, name) || dotted(file, name) || (live[file]?.aliases?.[name] ? sameFileByName(file, live[file].aliases[name]) : null);
    if (own) return own;
    const again = bindings(file).get(name);
    if (again?.attr) return exportOf(again.file, again.attr, depth + 1, seenX);
    for (const r of live[file]?.reexports || []) {
      const target = bindings.jsModule(file, r.spec);
      if (!target) continue;
      if (!r.names) { const hit = exportOf(target, name, depth + 1, seenX); if (hit) return hit; continue; }
      const n = r.names.find((x) => x.as === name);
      if (n) return exportOf(target, n.name, depth + 1, seenX);
    }
    return null;
  }
  function importedFn(rel, name) {
    const i = String(name).indexOf(".");
    const head = i > 0 ? name.slice(0, i) : name;
    const b = bindings(rel).get(head);
    if (!b) return null;
    if (i > 0) return b.attr === null ? exportOf(b.file, name.slice(i + 1)) : (b.attr ? exportOf(b.file, `${b.attr === "default" ? (live[b.file]?.defaultFn || head) : b.attr}.${name.slice(i + 1)}`) : null);
    return b.attr ? exportOf(b.file, b.attr) : null;
  }
  const classNamed = (rel, name) => classAt(rel, null, name) || ((classesByName.get(name) || []).length === 1 ? classesByName.get(name)[0] : null);
  for (const [rel, e] of shown) {
    const mod = moduleOf.get(rel);
    // the module level: its calls (a class call to the constructor) and the modules it imports
    if (mod) {
      for (const c of e.moduleCalls || []) {
        const to = resolveName(rel, c.name);
        if (to) { if (to.id !== mod.id) edge(mod.id, to.id, "call", span(c.at, c.name)); continue; }
        const cls = classNamed(rel, c.name);
        if (cls) construct(mod.id, cls, span(c.at, c.name));
      }
      for (const f of reachedModules(rel)) { const m = moduleOf.get(f); if (m && m !== mod) indirect(mod, m, null, null); }
      // Fassung 8: the anonymous callbacks it hands on (a route handler, a request handler, a middleware) and its dispatch tables
      for (const cb of (byFile.get(rel) || []).filter((f) => f.callback)) indirect(mod, cb, null, null);
      for (const r of e.moduleRefs || []) if (topLevel(rel, r.at)) indirect(mod, resolveName(rel, r.name) || null, r.at, r.name);
    }
    // a nested function hangs on the function that defines it (it is returned, handed on or called later)
    const qualified = new Map();
    for (const p of byFile.get(rel) || []) if (p.kind !== "module") { const q = `${p.container ? `${p.container}.` : ""}${p.name}`; if (!qualified.has(q)) qualified.set(q, p); }
    for (const fn of byFile.get(rel) || []) {
      if (!fn.container || fn.kind === "module") continue;
      const parent = qualified.get(fn.container);
      if (parent) indirect(parent, fn, null, null);
    }
    // `self.m` / `cls.m` / `this.m` handed on → the method of the enclosing class
    for (const r of e.selfRefs || []) {
      const from = innermost(byFile.get(rel), r.at);
      if (!from || from.kind === "module" || !from.container) continue;
      const chain = from.container.split(".");
      for (let k = chain.length; k > 0; k--) {
        const cls = chain.slice(0, k).join(".");
        const to = (byFile.get(rel) || []).find((f) => f.container === cls && f.name === r.name);
        if (to) { indirect(from, to, r.at, r.name); break; }
      }
    }
  }
  // Python members the language calls itself without a reason of stage 1 (dunders, serializers): hung on the constructor (own,
  // inherited or generated) as before.
  const memberOf = (k, name) => (byFile.get(k.file) || []).find((f) => lastOf(f.container) === k.name && f.name === name) || null;
  for (const [rel, e] of shown) {
    for (const m of e.implicit || []) {
      if (m.via) continue;
      const member = (byFile.get(rel) || []).find((f) => lastOf(f.container) === m.cls && f.name === m.name);
      if (!member) continue;
      const cls = classAt(rel, null, m.cls);
      const ctor = cls ? ctorOf(cls) || built.get(cls)?.ctor : null;
      if (ctor && ctor.id !== member.id) indirect(ctor, member, null, null);
    }
  }
  // IK2, construction: what the constructor runs — from the class's own (or generated) constructor, else from each caller
  const implicitOf = (k, via) => (live[k.file]?.implicit || []).filter((m) => m.cls === k.name && m.via === via);
  const explicit = (from, to) => edges.has(`${from}\0${to}\0call\0`);
  // a class with its own constructor runs these even where the index saw no construction (it may come from outside)
  for (const list of classesByName.values()) for (const cls of list) {
    if (built.has(cls)) continue;
    const ctor = ctorOf(cls);
    if (ctor && ctor.file === cls.file && lastOf(ctor.container) === cls.name) built.set(cls, { cls, ctor, own: true, callers: [] });
  }
  for (const b of built.values()) {
    const chain = chainOf(b.cls);
    const gen = genOf(b.cls);
    const from = b.own ? [{ from: b.ctor.id, sites: null }] : b.callers;
    const add = (to, via, ownSites) => { for (const x of from) if (to && to.id !== x.from && !explicit(x.from, to.id)) edge(x.from, to.id, "call", x.sites ?? ownSites ?? [], via); };
    if (b.ctor.synthetic && (gen === "dataclass" || gen === "attrs")) {
      let post = null;
      for (const k of chain) { for (const m of implicitOf(k, "post_init")) post ||= memberOf(k, m.name); if (post) break; }
      add(post, "post_init");
    }
    const names = new Set();
    for (const k of chain) for (const m of implicitOf(k, "validator")) if (!names.has(m.name)) { names.add(m.name); add(memberOf(k, m.name), "validator"); }
    for (const k of chain) {
      for (const f of live[k.file]?.factories || []) {
        if (f.cls !== k.name) continue;
        add(resolveName(k.file, f.name), "default_factory", k === b.cls ? span(f.at, f.name) : []);
      }
    }
  }
  // IK2, access: `self.x` / `this.x` of a property of the enclosing class (same file) the language server did not report
  const anyEdge = new Set([...edges.values()].map((x) => `${x.from}\0${x.to}`));
  for (const [rel, e] of shown) {
    const writes = new Set(e.writes || []), updates = new Set(e.updates || []);
    for (const r of e.selfAttrs || []) {
      const from = innermost(byFile.get(rel), r.at);
      if (!from || from.kind === "module" || !from.container) continue;
      const site = span(r.at, r.name)[0];
      const w = writes.has(endKey(site)), u = updates.has(endKey(site));
      const chain = from.container.split(".");
      for (let k = chain.length; k > 0; k--) {
        const cls = chain.slice(0, k).join(".");
        const list = (byFile.get(rel) || []).filter((f) => f.container === cls && f.name === r.name && f.accessor);
        if (!list.length) continue;
        for (const to of list) {
          const hit = to.accessor === "get" ? !w || u : to.accessor === "set" ? w || u : false;
          if (!hit || to.id === from.id || anyEdge.has(`${from.id}\0${to.id}`)) continue;
          edge(from.id, to.id, "call", [site], to.accessor === "get" ? "property" : "setter");
        }
        break;
      }
    }
  }

  // Fassung 8: calls of names imported from a workspace PACKAGE (`import { x } from "@scope/api"`) — the language server knows
  // nothing of them where no node_modules are installed; the package's source does
  for (const [rel, e] of shown) {
    for (const c of e.pkgCalls || []) {
      const from = innermost(byFile.get(rel), c.at);
      if (!from || from.kind === "module") continue;
      const to = importedFn(rel, c.prop ? `${c.local}.${c.prop}` : c.local);
      if (to && to.id !== from.id && !calls.has(`${from.id}\0${to.id}`)) edge(from.id, to.id, "call", span(c.at, c.prop || c.local));
    }
  }

  const bridges = [];
  const seen = new Set();
  const edgesFrom = new Map();
  for (const x of edges.values()) { if (!edgesFrom.has(x.from)) edgesFrom.set(x.from, new Set()); edgesFrom.get(x.from).add(x.to); }
  const clientCalls = resolveClients({ shown, byFile, innermost, edgesFrom, bindings, consts: (f) => live[f]?.consts || null });
  {
    for (const h of clientCalls) {
      const rel = h.file;
      const from = innermost(byFile.get(rel), h.at);
      if (!from) continue;
      // The full path first; the part after a leading constant (a proxy prefix) only when the full one meets no route.
      let call = h;
      let hits = matchRoutes(routes, h);
      if (!hits.length && h.alt) { call = { ...h, path: h.alt, base: true }; hits = matchRoutes(routes, call); }
      for (const r of hits) {
        const method = h.method || r.method;
        const k = `${from.id}\0${r.handler.id}\0${method || ""}\0${call.path}`;
        if (seen.has(k)) continue;
        seen.add(k);
        bridges.push({ from: from.id, to: r.handler.id, ...(method ? { method } : {}), path: call.path });
      }
    }
  }
  // Entry points.
  const resolve = resolveName;
  const entryList = [];
  const entryKeys = new Set();
  const addEntry = (e) => { if (entryKeys.has(e.key)) return; entryKeys.add(e.key); entryList.push(e); };
  for (const r of routes) {
    const method = r.method || null;
    addEntry({ key: `http:${r.handler.id}:${method || ""}:${r.paths[0]}`, kind: "http", label: `${method || "ANY"} ${r.paths[0]}`, file: r.handler.file, line: r.at?.line ?? r.handler.start.line, ...(method ? { method } : {}), path: r.paths[0], targets: [r.handler.id] });
  }
  for (const [rel, list] of programs) {
    const e = entries[rel];
    const targets = [];
    const add = (fn) => { if (fn && !targets.includes(fn.id)) targets.push(fn.id); };
    // Fassung 8: a page of a single-page app (index.html's script, Expo's App, a file that mounts the UI): its module level and
    // its default component
    if (list.some((x) => x.page)) {
      const pt = [];
      for (const fn of [moduleOf.get(rel), e?.defaultFn ? ownFn(rel, e.defaultFn) : null]) if (fn && !pt.includes(fn.id)) pt.push(fn.id);
      if (pt.length) addEntry({ key: `page:${rel}`, kind: "page", label: `${rel} (app)`, file: rel, line: 0, targets: pt });
      if (list.every((x) => x.page)) continue;
    }
    for (const p of list.filter((x) => x.name)) {
      const fn = sameFileByName(rel, p.name);
      if (fn) addEntry({ key: `main:${rel}#${p.name}`, kind: "main", label: `${rel} → ${p.name}`, file: rel, line: fn.start.line, targets: [fn.id] });
    }
    if (list.every((x) => x.servedOnly)) continue; // a served module is the target of the program that serves it
    if (list.some((x) => !x.name && !x.servedOnly) || e?.mainGuard) {
      // a program runs its module level (imports included), then its `__main__` block or, in JS, its top-level calls, and the
      // module a server runner in it is handed
      add(moduleOf.get(rel));
      // Fassung 8: a program without a module node of its own still runs what it imports
      if (!moduleOf.has(rel)) for (const f of reachedModules(rel)) add(moduleOf.get(f));
      for (const f of served.get(rel) || []) add(moduleOf.get(f));
      for (const c of e?.mainCalls || e?.topCalls || []) add(resolve(rel, c.name));
      addEntry({ key: `main:${rel}`, kind: "main", label: list.some((x) => x.module && !x.servedOnly) ? `${rel} (server)` : rel, file: rel, line: 0, targets });
    }
  }
  // Fassung 7: pages (Next.js app and pages router), framework hooks, agent tools.
  const nextProjects = new Set(Object.keys(entries || {}).map((f) => NEXT_CONFIG.exec(f)?.[1]).filter((x) => x !== undefined));
  for (const [rel] of shown) {
    const page = underNext(nextProjects, nextRootOf(rel)) ? nextPage(rel) : null;
    if (!page) continue;
    const e = entries[rel];
    const fn = (e.defaultFn && ownFn(rel, e.defaultFn)) || (byFile.get(rel) || []).find((f) => f.exported && f.kind !== "module" && !f.container) || null;
    if (fn) addEntry({ key: `page:${rel}`, kind: "page", label: page, file: rel, line: fn.start.line, targets: [fn.id] });
  }
  for (const [rel] of shown) {
    const m = /^((?:.*\/)?)(?:src\/)?(middleware|proxy)\.[cm]?[jt]s$/.exec(rel);
    if (!m || !underNext(nextProjects, m[1])) continue;
    const fn = ownFn(rel, m[2]) || (entries[rel].defaultFn && ownFn(rel, entries[rel].defaultFn));
    if (fn) addEntry({ key: `hook:${fn.id}:next`, kind: "hook", label: `Next.js ${m[2]}`, file: rel, line: fn.start.line, targets: [fn.id] });
  }
  // Fassung 8: expo-router — every screen file under `app/` is a page (route groups and `_layout` like Next.js)
  for (const dir of routerDirs) {
    for (const [rel] of shown) {
      if (!rel.startsWith(`${dir}/`) || !/\.[jt]sx?$/.test(rel) || /(^|\/)\+/.test(rel.slice(dir.length + 1))) continue;
      const segs = rel.slice(dir.length + 1).replace(/\.[jt]sx?$/, "").split("/").filter((s) => !/^\(.*\)$/.test(s));
      const layout = segs.at(-1) === "_layout";
      const route = `/${segs.filter((s) => s !== "index" && s !== "_layout").join("/")}`;
      const fn = (live[rel]?.defaultFn && ownFn(rel, live[rel].defaultFn)) || (byFile.get(rel) || []).find((f) => f.exported && f.kind !== "module" && !f.container);
      if (fn) addEntry({ key: `page:${rel}`, kind: "page", label: layout ? `${route} (layout)` : route, file: rel, line: fn.start.line, targets: [fn.id] });
    }
  }
  // Fassung 8: Alembic runs `env.py` and the `upgrade`/`downgrade` of every revision in `versions/` beside it
  for (const [rel] of shown) {
    const m = /^((?:.*\/)?)versions\/[^/]+\.py$/.exec(rel);
    if (!m || !live[`${m[1]}env.py`]) continue;
    for (const fn of (byFile.get(rel) || []).filter((f) => !f.container && (f.name === "upgrade" || f.name === "downgrade"))) {
      addEntry({ key: `hook:${fn.id}:alembic`, kind: "hook", label: `alembic ${fn.name} → ${rel.split("/").pop()}`, file: rel, line: fn.start.line, targets: [fn.id] });
    }
  }
  for (const [rel] of shown) {
    if (!/(^|\/)env\.py$/.test(rel) || !Object.keys(live).some((f) => f.startsWith(rel.replace(/env\.py$/, "versions/")))) continue;
    const targets = [moduleOf.get(rel), ...(byFile.get(rel) || []).filter((f) => !f.container && /^run_migrations_(online|offline)$/.test(f.name))].filter(Boolean).map((f) => f.id);
    if (targets.length) addEntry({ key: `hook:${rel}:alembic-env`, kind: "hook", label: `alembic env → ${rel}`, file: rel, line: 0, targets });
  }
  const registries = new Map(); // decorator name → files defining it
  for (const [f, e] of Object.entries(live)) for (const n of e.registries || []) { if (!registries.has(n)) registries.set(n, new Set()); registries.get(n).add(f); }
  // a registry counts where it can be meant: in its own file or in one importing from that file (a namesake elsewhere is another)
  const registryReaches = (rel, name) => { const at = registries.get(name); if (!at) return false; if (at.has(rel)) return true; for (const b of bindings(rel).values()) if (at.has(b.file)) return true; return false; };
  for (const [rel, e] of shown) {
    for (const h of e.hooks || []) {
      const fn = h.fnAt ? callbackAt(rel, h.fnAt) : h.callAt ? callbackOf(rel, h.callAt) : resolve(rel, h.name);
      if (fn) addEntry({ key: `hook:${fn.id}:${h.how}`, kind: "hook", label: `${h.how} → ${fn.name}`, file: rel, line: h.at.line, targets: [fn.id] });
    }
    for (const t of e.tools || []) {
      const fn = t.callAt ? callbackOf(rel, t.callAt) : resolve(rel, t.name);
      if (fn) addEntry({ key: `tool:${fn.id}`, kind: "tool", label: `${t.how === "tools" ? "tool" : t.how} → ${t.label || fn.name}`, file: rel, line: t.at.line, targets: [fn.id] });
    }
    for (const d of e.decorated || []) {
      if (!registryReaches(rel, d.deco)) continue;
      const fn = (byFile.get(rel) || []).find((f) => f.name === d.fn && (d.cls ? lastOf(f.container) === d.cls : !f.container));
      if (fn) addEntry({ key: `tool:${fn.id}`, kind: "tool", label: `@${d.deco} → ${fn.name}`, file: rel, line: d.at.line, targets: [fn.id] });
    }
  }
  for (const [rel, e] of shown) {
    for (const sc of e.scheduled || []) {
      const fn = resolve(rel, sc.name);
      if (!fn) continue;
      if (sc.how === "websocket") { addEntry({ key: `http:${fn.id}:WS:connection`, kind: "http", label: "WS connection", file: rel, line: sc.at.line, method: "WS", targets: [fn.id] }); continue; }
      addEntry({ key: `scheduled:${rel}:${sc.at.line}:${fn.id}`, kind: "scheduled", label: `${sc.how}${sc.arg ? ` ${sc.arg}` : ""} → ${fn.name}`, file: rel, line: sc.at.line, targets: [fn.id] });
    }
  }
  const KIND_ORDER = { http: 0, page: 1, main: 2, hook: 3, tool: 4, scheduled: 5 };
  entryList.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label));
  return {
    version, root, files, functions, edges: [...edges.values()], external: [...external.values()], bridges, entries: entryList,
    classes: [...classList.values()], constructs: [...constructs.values()],
    changed: { base: changes?.base ?? null, ok: Boolean(changes?.ok), ...(changes?.sha ? { sha: changes.sha } : {}), branches: { ...(changes?.branches ?? {}) }, kind: changes?.kind ?? "auto", ...(changes?.ref ? { ref: changes.ref } : {}) },
    ...(clipped ? { clipped: true } : {}),
  };
}
