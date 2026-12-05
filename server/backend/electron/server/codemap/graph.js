// The response of `POST …/lsp/codemap/graph` from the cache entries — pure. Shape: the contract in the spec
// (ops spec 2026-12-05 "Vertrag"), held by server/backend/test/codemap.test.js.
//
// buildGraph({ root, version, entries, tests, changes, clipped }) → { version, root, files, functions, edges, external, bridges,
//   changed: { base, ok, sha? }, clipped? }
//   entries   { [rel]: cache entry } (index.js) — `generated` entries never appear, `test` ones only with `tests: true`
//   changes   changes.js changesOf (or null: not computed — `changed.ok` false)
// Resolution, all within the files SHOWN:
//   call edge     the callee's file + selectionRange start = an indexed function's selection, else the innermost function of
//                 that file containing it — accepted ONLY if its name is the callee's name (the stored position ages when the
//                 callee's file is edited and the caller's is not); otherwise the function with the callee's name in that file
//                 (a top-level one first). Not found ⇒ dropped (a class, a variable). A callee in a hidden test file is dropped
//                 as well (it is not foreign code).
//   callback      (E14b) a passed identifier inside a function → a function of the same file with that name, else the ONE
//                 exported function with that name in the project; never the function itself, never where a call edge to the
//                 same target exists.
//   route kind    a route declaration's `handler` names a function of its file; cbase's own style (`enclosing`) takes the
//                 innermost function containing the declaration; any other route without a handler name has no handler.
//   bridges       (E14a) a client call inside a function × the routes with a handler it reaches (http.js matchRoutes): an exact
//                 match first; a base-URL call (`${BASE}/x`, `new URL(...)`) also on a suffix of the route's path, the longest
//                 suffix wins and a tie keeps all — across files, folders and repos. The method must agree when both are known.
//                 A route's full paths come from its mount prefixes (mounts.js routePaths over ALL entries, also files not shown).
import { markOf } from "./changes.js";
import { matchRoutes } from "./http.js";
import { routePaths } from "./mounts.js";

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
  const full = routePaths(Object.fromEntries(Object.entries(entries || {}).filter(([, e]) => e && !e.generated)));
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
      if (to) edge(c.from, to.id, "call", c.sites);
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
  for (const [rel, e] of shown) {
    for (const h of e.http || []) {
      const from = innermost(byFile.get(rel), h.at);
      if (!from) continue;
      for (const r of matchRoutes(routes, h)) {
        const method = h.method || r.method;
        const k = `${from.id}\0${r.handler.id}\0${method || ""}\0${h.path}`;
        if (seen.has(k)) continue;
        seen.add(k);
        bridges.push({ from: from.id, to: r.handler.id, ...(method ? { method } : {}), path: h.path });
      }
    }
  }
  return {
    version, root, files, functions, edges: [...edges.values()], external: [...external.values()], bridges,
    changed: { base: changes?.base ?? null, ok: Boolean(changes?.ok), ...(changes?.sha ? { sha: changes.sha } : {}) },
    ...(clipped ? { clipped: true } : {}),
  };
}
