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
//                 class of the project, the base found in the same file or as the one class of that name); without one a
//                 `constructs` entry { from, to: "class:<file>#<name>", sites } and the class in `classes` [{ id, file, name,
//                 line, character }] — the class has no box, the panel opens it in the code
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

const CTORS = ["__init__", "__new__", "__post_init__", "constructor"];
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
  const ownFn = (rel, name) => sameFileByName(rel, name) || (live[rel]?.aliases?.[name] ? sameFileByName(rel, live[rel].aliases[name]) : null);

  // Fassung 7: the MODULE LEVEL of a file as a node of its own (`<file>#<module>`, kind "module"): what runs on import — calls
  // outside every function, functions handed on there, the modules it imports. Made for a file whose top level calls or hands on
  // a function of the project, and for every server module (a program run as `module:app`); `innermost` falls back to it for a position outside every function.
  const programs = new Map(); // rel → [{ name, module }]
  for (const e of Object.values(entries || {})) {
    for (const p of e?.programs || []) {
      const hit = [p.file, ...(Array.isArray(p.alts) ? p.alts : [])].find((f) => byFile.has(f));
      if (!hit) continue;
      if (!programs.has(hit)) programs.set(hit, []);
      programs.get(hit).push({ name: p.name || "", module: Boolean(p.module) });
    }
  }
  for (const [rel, e] of shown) if (e.mainGuard && !programs.has(rel)) programs.set(rel, [{ name: "", module: false }]);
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
  const topLevel = (rel, at) => !(byFile.get(rel) || []).some((fn) => contains(fn, at));
  const exportedOnly = (name) => { const l = (byName.get(name) || []).filter((fn) => fn.exported); return l.length === 1 ? l[0] : null; };
  const moduleOf = new Map();
  for (const [rel, e] of shown) {
    if (!e.language) continue;
    const handsOn = (e.moduleCalls || []).some((c) => sameFileByName(rel, c.name) || exportedOnly(c.name) || classesNamed(c.name))
      || (e.passes || []).some((p) => topLevel(rel, p.at) && (sameFileByName(rel, p.name) || exportedOnly(p.name)));
    if (!handsOn && !(programs.get(rel) || []).some((p) => p.module)) continue;
    const list = byFile.get(rel);
    let last = Number.isInteger(e.lineCount) ? e.lineCount : 0;
    for (const fn of list) last = Math.max(last, fn.end.line);
    for (const c of [...(e.moduleCalls || []), ...(e.passes || [])]) last = Math.max(last, c.at.line);
    // `lines` counts the module level's facts, not the file: an edit inside a function must not make it glow as changed
    const facts = (e.moduleCalls || []).length + (e.passes || []).filter((p) => topLevel(rel, p.at)).length;
    const mod = { id: `${rel}#<module>`, file: rel, name: "<module>", kind: "module", exported: false, start: { line: 0, character: 0 }, end: { line: last + 1, character: 0 }, selection: { line: 0, character: 0 }, lines: facts };
    list.unshift(mod);
    functions.push(mod);
    fileRow.get(rel).functions.unshift(mod.id);
    moduleOf.set(rel, mod);
  }

  // Route kinds first: a bridge leads to a handler.
  const routes = [];
  const full = routePaths(live);
  for (const [rel, e] of shown) {
    (e.routes || []).forEach((r, i) => {
      const enclosing = r.enclosing ? innermost(byFile.get(rel), r.at) : null;
      const handler = r.handler ? ownFn(rel, r.handler) : enclosing?.kind === "module" ? null : enclosing;
      if (!handler) return;
      handler.kind = "route";
      routes.push({ ...r, paths: full.get(rel)?.[i] || [r.path], handler });
    });
  }

  const edges = new Map();
  const external = new Map();
  const edge = (from, to, kind, sites) => {
    const k = `${from}\0${to}\0${kind}`;
    if (!edges.has(k)) edges.set(k, { from, to, kind, sites: [] });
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
  function ctorOf(cls, depth = 0) {
    if (!cls || depth > 4) return null;
    const own = (byFile.get(cls.file) || []).filter((fn) => isCtorOf(fn, cls.name)).sort((a, b) => CTORS.indexOf(a.name) - CTORS.indexOf(b.name))[0];
    if (own) return own;
    for (const b of cls.bases || []) {
      const list = classesByName.get(b) || [];
      const base = list.find((k) => k.file === cls.file) || (list.length === 1 ? list[0] : null);
      const hit = base && base !== cls ? ctorOf(base, depth + 1) : null;
      if (hit) return hit;
    }
    return null;
  }
  const constructs = new Map();
  const classList = new Map();
  for (const [, e] of shown) {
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
      if (to) { edge(c.from, to.id, "call", c.sites); continue; }
      const cls = classAt(c.file, c.sel, c.name);
      if (!cls) continue;
      const ctor = ctorOf(cls);
      if (ctor) { edge(c.from, ctor.id, "call", c.sites); continue; }
      const id = `class:${cls.file}#${cls.name}`;
      if (!classList.has(id)) classList.set(id, { id, file: cls.file, name: cls.name, line: cls.at.line, character: cls.at.character });
      const k = `${c.from}\0${id}`;
      if (!constructs.has(k)) constructs.set(k, { from: c.from, to: id, sites: [] });
      const list = constructs.get(k).sites;
      for (const s of c.sites || []) if (!list.some((x) => sameSite(x, s))) list.push(s);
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
  const resolveName = (rel, name) => ownFn(rel, name) || exportedOnly(name);
  const classCtor = (rel, name) => { const k = classAt(rel, null, name) || ((classesByName.get(name) || []).length === 1 ? classesByName.get(name)[0] : null); return k ? ctorOf(k) : null; };
  for (const [rel, e] of shown) {
    const mod = moduleOf.get(rel);
    // the module level: its calls (a class call to the constructor) and the modules it imports
    if (mod) {
      for (const c of e.moduleCalls || []) { const to = resolveName(rel, c.name) || classCtor(rel, c.name); if (to && to.id !== mod.id) edge(mod.id, to.id, "call", span(c.at, c.name)); }
      for (const b of bindings(rel).values()) { const m = moduleOf.get(b.file); if (m && m !== mod) indirect(mod, m, null, null); }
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
  // Python members the language calls itself (validators, properties, dunders): with the constructor, else with every call that
  // builds the class.
  const constructsTo = new Map();
  for (const c of constructs.values()) { if (!constructsTo.has(c.to)) constructsTo.set(c.to, []); constructsTo.get(c.to).push(c); }
  for (const [rel, e] of shown) {
    for (const m of e.implicit || []) {
      const member = (byFile.get(rel) || []).find((f) => lastOf(f.container) === m.cls && f.name === m.name);
      if (!member) continue;
      const cls = classAt(rel, null, m.cls);
      const ctor = cls ? ctorOf(cls) : null;
      if (ctor && ctor.id !== member.id) indirect(ctor, member, null, null);
      for (const c of constructsTo.get(`class:${rel}#${m.cls}`) || []) indirect({ id: c.from }, member, null, null);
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
    for (const p of list.filter((x) => x.name)) {
      const fn = sameFileByName(rel, p.name);
      if (fn) addEntry({ key: `main:${rel}#${p.name}`, kind: "main", label: `${rel} → ${p.name}`, file: rel, line: fn.start.line, targets: [fn.id] });
    }
    if (list.every((x) => x.servedOnly)) continue; // a served module is the target of the program that serves it
    if (list.some((x) => !x.name && !x.servedOnly) || e?.mainGuard) {
      // a program runs its module level (imports included), then its `__main__` block or, in JS, its top-level calls, and the
      // module a server runner in it is handed
      add(moduleOf.get(rel));
      for (const f of served.get(rel) || []) add(moduleOf.get(f));
      for (const c of e?.mainCalls || e?.topCalls || []) add(resolve(rel, c.name));
      addEntry({ key: `main:${rel}`, kind: "main", label: list.some((x) => x.module && !x.servedOnly) ? `${rel} (server)` : rel, file: rel, line: 0, targets });
    }
  }
  // Fassung 7: pages (Next.js app and pages router), framework hooks, agent tools.
  const nextProjects = new Set(Object.keys(entries || {}).map((f) => NEXT_CONFIG.exec(f)?.[1]).filter((x) => x !== undefined));
  for (const [rel] of shown) {
    const page = nextProjects.has(nextRootOf(rel)) ? nextPage(rel) : null;
    if (!page) continue;
    const e = entries[rel];
    const fn = (e.defaultFn && ownFn(rel, e.defaultFn)) || (byFile.get(rel) || []).find((f) => f.exported && f.kind !== "module" && !f.container) || null;
    if (fn) addEntry({ key: `page:${rel}`, kind: "page", label: page, file: rel, line: fn.start.line, targets: [fn.id] });
  }
  for (const [rel] of shown) {
    const m = /^((?:.*\/)?)(?:src\/)?(middleware|proxy)\.[cm]?[jt]s$/.exec(rel);
    if (!m || !nextProjects.has(m[1])) continue;
    const fn = ownFn(rel, m[2]) || (entries[rel].defaultFn && ownFn(rel, entries[rel].defaultFn));
    if (fn) addEntry({ key: `hook:${fn.id}:next`, kind: "hook", label: `Next.js ${m[2]}`, file: rel, line: fn.start.line, targets: [fn.id] });
  }
  const registries = new Map(); // decorator name → files defining it
  for (const [f, e] of Object.entries(live)) for (const n of e.registries || []) { if (!registries.has(n)) registries.set(n, new Set()); registries.get(n).add(f); }
  // a registry counts where it can be meant: in its own file or in one importing from that file (a namesake elsewhere is another)
  const registryReaches = (rel, name) => { const at = registries.get(name); if (!at) return false; if (at.has(rel)) return true; for (const b of bindings(rel).values()) if (at.has(b.file)) return true; return false; };
  for (const [rel, e] of shown) {
    for (const h of e.hooks || []) {
      const fn = resolve(rel, h.name);
      if (fn) addEntry({ key: `hook:${fn.id}:${h.how}`, kind: "hook", label: `${h.how} → ${fn.name}`, file: rel, line: h.at.line, targets: [fn.id] });
    }
    for (const t of e.tools || []) {
      const fn = resolve(rel, t.name);
      if (fn) addEntry({ key: `tool:${fn.id}`, kind: "tool", label: `${t.how === "tools" ? "tool" : t.how} → ${fn.name}`, file: rel, line: t.at.line, targets: [fn.id] });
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
