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

export function buildGraph({ root, version, entries, tests = false, changes = null, clipped = false }) {
  const shown = Object.entries(entries || {}).filter(([, e]) => e && !e.generated && (tests || !e.test)).sort(([a], [b]) => a.localeCompare(b));
  const files = [];
  const functions = [];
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
  const sameFileByName = (rel, name) => {
    const list = (byFile.get(rel) || []).filter((fn) => fn.name === name);
    return list.find((fn) => !fn.container) || list[0] || null;
  };

  // Route kinds first: a bridge leads to a handler.
  const routes = [];
  const live = Object.fromEntries(Object.entries(entries || {}).filter(([, e]) => e && !e.generated));
  const full = routePaths(live);
  for (const [rel, e] of shown) {
    (e.routes || []).forEach((r, i) => {
      const handler = r.handler ? sameFileByName(rel, r.handler) : r.enclosing ? innermost(byFile.get(rel), r.at) : null;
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
  const bridges = [];
  const seen = new Set();
  const edgesFrom = new Map();
  for (const x of edges.values()) { if (!edgesFrom.has(x.from)) edgesFrom.set(x.from, new Set()); edgesFrom.get(x.from).add(x.to); }
  const clientCalls = resolveClients({ shown, byFile, innermost, edgesFrom, bindings: importBindings(live), consts: (f) => live[f]?.consts || null });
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
  const resolve = (rel, name) => {
    const own = sameFileByName(rel, name);
    if (own) return own;
    const exported = (byName.get(name) || []).filter((fn) => fn.exported);
    return exported.length === 1 ? exported[0] : null;
  };
  const entryList = [];
  const entryKeys = new Set();
  const addEntry = (e) => { if (entryKeys.has(e.key)) return; entryKeys.add(e.key); entryList.push(e); };
  for (const r of routes) {
    const method = r.method || null;
    addEntry({ key: `http:${r.handler.id}:${method || ""}:${r.paths[0]}`, kind: "http", label: `${method || "ANY"} ${r.paths[0]}`, file: r.handler.file, line: r.at?.line ?? r.handler.start.line, ...(method ? { method } : {}), path: r.paths[0], targets: [r.handler.id] });
  }
  const programs = new Map(); // rel → [function names] (empty = the whole top level)
  for (const e of Object.values(entries || {})) {
    for (const p of e?.programs || []) {
      const tries = [p.file, ...(Array.isArray(p.alts) ? p.alts : [])];
      const hit = tries.find((f) => byFile.has(f));
      if (!hit) continue;
      if (!programs.has(hit)) programs.set(hit, []);
      if (p.name) programs.get(hit).push(p.name);
      else programs.get(hit).push("");
    }
  }
  for (const [rel, e] of shown) if (e.mainGuard && !programs.has(rel)) programs.set(rel, [""]);
  for (const [rel, names] of programs) {
    const e = entries[rel];
    const targets = [];
    const add = (fn) => { if (fn && !targets.includes(fn.id)) targets.push(fn.id); };
    for (const n of names.filter(Boolean)) {
      const fn = sameFileByName(rel, n);
      if (fn) addEntry({ key: `main:${rel}#${n}`, kind: "main", label: `${rel} → ${n}`, file: rel, line: fn.start.line, targets: [fn.id] });
    }
    if (names.includes("") || e?.mainGuard) {
      for (const c of e?.mainCalls || e?.topCalls || []) add(resolve(rel, c.name));
      addEntry({ key: `main:${rel}`, kind: "main", label: rel, file: rel, line: 0, targets });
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
  const KIND_ORDER = { http: 0, main: 1, scheduled: 2 };
  entryList.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label));
  return {
    version, root, files, functions, edges: [...edges.values()], external: [...external.values()], bridges, entries: entryList,
    classes: [...classList.values()], constructs: [...constructs.values()],
    changed: { base: changes?.base ?? null, ok: Boolean(changes?.ok), ...(changes?.sha ? { sha: changes.sha } : {}), branches: { ...(changes?.branches ?? {}) }, kind: changes?.kind ?? "auto", ...(changes?.ref ? { ref: changes.ref } : {}) },
    ...(clipped ? { clipped: true } : {}),
  };
}
