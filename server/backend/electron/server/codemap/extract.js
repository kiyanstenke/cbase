// One file of the code map: the language server's outline and outgoing calls → the cache entry of the file. Pure except for
// `indexFile`, which asks the language server through lsp/actions.js `indexReading` (the outline, then per function the
// outgoing call hierarchy at the start of its `selectionRange` — the same requests as the editor's `outline`/`call_hierarchy`,
// as a guest: it never replaces an editor buffer and closes what it opened). What the entry holds stays relative to the file,
// so it is valid as long as the file's sha256 is:
//   functions  [{ id, file, name, container?, kind, exported, start, end, selection, lines, detail?, accessor? }]   (contract shape;
//              `accessor` "get" | "set" | "del": a property getter/setter/deleter, spec 2026-12-16)
//   calls      [{ from, name, file?, sel?, where?, external?, sites }] — `file`+`sel` (the callee's selectionRange start) for a
//              target inside the project, `external: true` + `where` (module or path hint) for one outside
//   passes     [{ at, name }]   identifiers passed as an argument that can name an in-project function (source.js
//              passedNames, kept only for a function name of the file or an imported name)
//   http       [{ at, path?|pieces?, method?, methodParam?, base?, guess?, fn? }]   client calls (syntax.js): `path` when the file
//              alone knows it, else `pieces` with a parameter or an imported name; `fn` the function it stands in (name, parameters);
//              `base` = a base URL in front; `guess` = recognised by the callee's name only
//   forwards?  [{ at, callee, args, kwargs?, fn? }]   calls handing on a path or a parameter (wrapper candidates' callers)
//   consts?    { NAME: pieces }   the file's module-level string constants
//   classes?   [{ name, at, start, end, bases?, decos?, scope?, fields? }]   class definitions (`at` = the name, `start`/`end` the
//              declaration) — a call of a class leads to its constructor, a generated one when it has none (graph.js)
//   routes     [{ at, path, method?, handler?, enclosing?, receiver? }]   server routes (http.js routeDeclarations; `receiver`
//              = the router object the route hangs on)
//   mainGuard? mainCalls? topCalls? scheduled?   the entry facts of entries.js entryFacts (program marks, calls of a program's
//              top level or `__main__` block, functions handed to a scheduler or queue)
//   mounts     { routers, includes, imports, defaultExport? }   router definitions, mounts with prefixes, imports — what
//              mounts.js needs for the full route paths (http.js mountFacts); absent when the file has none
//   failedCalls  the number of functions whose call hierarchy failed (their calls are missing, the rest stays) — optional
// `at` is a { line, character } position; a site is `{ line, character, end: { line, character } }` (the whole range the
// server reports).
//
// IDS (contract, "Fassung 2"): `<file>#<container.>name`, without a line — inserting a line above changes no id. Two functions
// with the same id in one file get `~2`, `~3` … in source order (the first keeps the bare id).
import path from "node:path";
import { indexReading } from "../lsp/actions.js";
import { declaredExported, exportedNames, importedNames, lineStarts, looksLikeFunction, passedNames, positionAt } from "./source.js";
import { mountFacts, routeDeclarations } from "./http.js";
import { factsOf, pathOfPieces } from "./syntax.js";
import { entryFacts } from "./entries.js";
import { structureOf } from "./structure.js";
import { isTestPath } from "./classify.js";

// LSP SymbolKind numbers the map reads.
const K = Object.freeze({ CLASS: 5, METHOD: 6, PROPERTY: 7, FIELD: 8, CONSTRUCTOR: 9, INTERFACE: 11, FUNCTION: 12, VARIABLE: 13, CONSTANT: 14 });
const NAME = /^[A-Za-z_$][\w$]*$/;
// tsserver names an anonymous function handed to a call after the call: `router.get("/x") callback`, `app.use() callback`
const CALLBACK = /^(.+?) callback$/;

const pos = (p) => ({ line: Number(p?.line) || 0, character: Number(p?.character) || 0 });
const site = (r) => ({ ...pos(r?.start), end: pos(r?.end || r?.start) });
export const functionId = (file, container, name) => `${file}#${container ? `${container}.` : ""}${name}`;
const before = (a, b) => a.line - b.line || a.character - b.character;

/** Is the name exported (see the header of source.js)? Python: no part of the chain starts with "_" (a dunder does not count). */
function pythonPublic(chain) { return chain.every((n) => !n.startsWith("_") || /^__\w+__$/.test(n)); }

/** The outline's symbols → functions of the contract (E4: named functions, methods, named arrow functions). */
export function functionsOf(file, language, symbols, text) {
  const rows = String(text ?? "").split("\n");
  const names = exportedNames(text, language);
  // Fassung 7: the syntax tree says which variables hold a function (also wrapped ones and parameter lists over several lines);
  // the line heuristic stays as the fallback for a file the parser cannot read.
  const starts = lineStarts(text);
  const st = language === "python" ? null : structureOf(text, language, file);
  // spec 2026-12-16: accessors (`@property`, `get x()`) are functions even where the outline calls them a property
  const accessorAt = new Map(structureOf(text, language, file).accessors.map((a) => { const p = positionAt(starts, a.offset); return [`${p.line}:${p.character}`, a]; }));
  const bound = new Set(st ? st.fnBindings.map((b) => `${b.name}@${positionAt(starts, b.offset).line}`) : []);
  // Fassung 8: an anonymous function handed to a call on the module level (tsserver's outline: `router.get("/x") callback`)
  const callbacksAt = (st?.callbacks || []).map((c) => ({ at: positionAt(starts, c.offset), callAt: positionAt(starts, c.callAt) }));
  const out = [];
  const walk = (list, chain, parentKind, topExported, inCallback = false) => {
    for (const s of Array.isArray(list) ? list : []) {
      const name = String(s?.name ?? "");
      const range = s?.range, sel = s?.selectionRange || s?.range;
      if (!range?.start || !range?.end) continue;
      const cb = s.kind === K.FUNCTION && !NAME.test(name) ? CALLBACK.exec(name) : null;
      if (cb) {
        // only on the module level (inside a named function the call hierarchy of that function holds its calls); a callback in a
        // callback belongs to the outer one
        if (!chain.length && !inCallback && language !== "python") {
          const start = pos(range.start), end = pos(range.end);
          const hit = callbacksAt.find((c) => c.at.line === start.line && c.at.character === start.character)
            || callbacksAt.find((c) => before(start, c.at) <= 0 && before(c.at, end) <= 0);
          const label = cb[1].replace(/\s+/g, " ").slice(0, 120);
          out.push({ id: functionId(file, undefined, label), file, name: label, kind: "function", exported: false, callback: true, start, end, selection: start, lines: end.line - start.line + 1, ...(hit ? { callAt: hit.callAt } : {}) });
        }
        if (Array.isArray(s.children) && s.children.length) walk(s.children, chain, s.kind, topExported, true);
        continue;
      }
      const named = NAME.test(name);
      const line = rows[pos(range.start).line] ?? "";
      const selLine = rows[pos(sel.start).line] ?? "";
      const variable = s.kind === K.VARIABLE || s.kind === K.CONSTANT || s.kind === K.PROPERTY || s.kind === K.FIELD;
      const following = variable ? rows.slice(pos(sel.start).line + 1, Math.min(pos(range.end).line + 1, pos(sel.start).line + 31)).join("\n") : "";
      const accessor = named ? accessorAt.get(`${pos(sel.start).line}:${pos(sel.start).character}`) : null;
      const isFn = named && (s.kind === K.FUNCTION || s.kind === K.METHOD || s.kind === K.CONSTRUCTOR || (accessor && accessor.name === name) || (variable && (bound.has(`${name}@${pos(sel.start).line}`) || looksLikeFunction(selLine, name, { language, following }))));
      const top = chain.length === 0;
      const ownExported = language === "python" ? pythonPublic([...chain, name])
        : top ? declaredExported(line) || declaredExported(selLine) || names.has(name)
          : topExported && !name.startsWith("#") && !/\bprivate\b/.test(selLine);
      if (isFn) {
        const start = pos(range.start), end = pos(range.end);
        const container = chain.length ? chain.join(".") : undefined;
        const method = s.kind === K.METHOD || s.kind === K.CONSTRUCTOR || parentKind === K.CLASS || parentKind === K.INTERFACE;
        out.push({
          id: functionId(file, container, name), file, name, ...(container ? { container } : {}),
          kind: method ? "method" : "function", exported: Boolean(ownExported), start, end, selection: pos(sel.start),
          lines: end.line - start.line + 1, ...(s.detail ? { detail: String(s.detail).slice(0, 300) } : {}),
          ...(accessor && accessor.name === name ? { accessor: accessor.kind } : {}),
        });
      }
      if (Array.isArray(s.children) && s.children.length) {
        walk(s.children, named ? [...chain, name] : chain, s.kind, top ? Boolean(ownExported) : topExported, inCallback);
      }
    }
  };
  walk(symbols, [], null, false);
  // source order, then the duplicate suffixes
  out.sort((a, b) => before(a.start, b.start) || before(a.selection, b.selection));
  const seen = new Map();
  for (const fn of out) {
    const n = (seen.get(fn.id) || 0) + 1;
    seen.set(fn.id, n);
    if (n > 1) fn.id = `${fn.id}~${n}`;
  }
  return out;
}

/** Where a call outside the project leads: the package after node_modules / site-packages, else the file's name. */
export function whereOf(file) {
  const parts = String(file || "").split(/[\\/]/).filter(Boolean);
  for (const anchor of ["node_modules", "site-packages", "dist-packages"]) {
    const i = parts.lastIndexOf(anchor);
    if (i >= 0 && parts[i + 1]) return parts[i + 1].startsWith("@") && parts[i + 2] ? `${parts[i + 1]}/${parts[i + 2]}` : parts[i + 1].replace(/\.pyi?$/, "");
  }
  const i = parts.findIndex((p) => p === "stdlib" || p === "typeshed");
  if (i >= 0 && parts[i + 1]) return parts.slice(i + 1).join("/").replace(/(\/__init__)?\.pyi?$/, "");
  return parts.at(-1) || String(file || "");
}
const outsideInProject = (rel) => /(^|\/)(node_modules|site-packages|\.venv|venv)\//.test(rel);

/** Fassung 8: the call sites inside the module-level callbacks of `functions` (the innermost callback holding the site; a site
 *  inside a named function belongs to that function's call hierarchy) → [{ at, end, name, from }]. */
export function callbackSites(file, language, text, functions) {
  const cbs = functions.filter((fn) => fn.callback);
  if (!cbs.length || language === "python") return [];
  const starts = lineStarts(text);
  const named = functions.filter((fn) => !fn.callback);
  const within = (fn, p) => before(fn.start, p) <= 0 && before(p, fn.end) <= 0;
  const out = [];
  for (const s of structureOf(text, language, file).callSites) {
    const at = positionAt(starts, s.offset);
    if (named.some((fn) => within(fn, at))) continue;
    let cb = null;
    for (const fn of cbs) if (within(fn, at) && (!cb || before(cb.start, fn.start) <= 0)) cb = fn;
    if (cb) out.push({ at, end: { line: at.line, character: at.character + s.name.length }, name: s.name, from: cb.id });
  }
  return out;
}
/** A call site's definition (lsp/actions.js indexReading `defs`) → the stored call of its callback (or null). */
export function siteCall(site, def, listed) {
  if (!site || !def?.file || !def.range) return null;
  return callOf(site.from, { item: { name: site.name, file: def.file, range: def.range, selectionRange: def.range, ...(def.external ? { external: def.external } : {}) }, ranges: [{ start: site.at, end: site.end }] }, listed);
}

/** One outgoing call (`{ item, ranges }` of lsp/actions.js) → the stored call (or null). `listed(rel)`: a file of the map? */
export function callOf(fromId, c, listed) {
  const item = c?.item;
  if (!item?.name) return null;
  const sites = (Array.isArray(c.ranges) ? c.ranges : []).map(site);
  const file = String(item.file || "");
  if (item.external || path.isAbsolute(file) || outsideInProject(file)) return { from: fromId, name: String(item.name), external: true, where: whereOf(file), sites };
  if (!listed(file)) return { from: fromId, name: String(item.name), external: true, where: file, sites };
  return { from: fromId, name: String(item.name), file, sel: pos((item.selectionRange || item.range)?.start), sites };
}

// The client calls (`http`: a `path` when the file alone knows it, else the `pieces` with parameters or imported names, plus the
// function the call stands in), the forwards and the string constants — clients.js resolves them over the project (syntax.js).
const pieceOk = (p) => p.param !== undefined || p.ref;
function httpFacts(text, language, file, at) {
  const f = factsOf(text, language, file);
  const fnOf = (fn) => (fn ? { fn: { name: fn.name, params: fn.params } } : {});
  const http = [];
  for (const c of f.clients) {
    const open = c.pieces.some(pieceOk) || c.methodParam !== undefined;
    const p = open ? null : pathOfPieces(c.pieces);
    if (!open && !p) continue;
    http.push({ at: at(c.offset), ...(p ? { path: p.path, ...(p.alt ? { alt: p.alt } : {}) } : { pieces: c.pieces }), ...(c.method ? { method: c.method } : {}), ...(c.methodParam !== undefined ? { methodParam: c.methodParam } : {}), ...(c.base || p?.base ? { base: true } : {}), ...(c.guess ? { guess: true } : {}), ...fnOf(c.fn) });
  }
  const forwards = f.forwards.map((x) => ({ at: at(x.offset), callee: x.callee, ...(x.recv ? { recv: x.recv } : {}), args: x.args, ...(x.kwargs ? { kwargs: x.kwargs } : {}), ...fnOf(x.fn) }));
  const classes = f.classes.map((c) => ({ name: c.name, at: at(c.offset), start: at(c.start), end: at(c.end), ...(c.bases ? { bases: c.bases } : {}), ...(c.decos ? { decos: c.decos } : {}), ...(c.scope ? { scope: c.scope } : {}), ...(c.fields ? { fields: c.fields } : {}) }));
  return { http, ...(forwards.length ? { forwards } : {}), ...(Object.keys(f.consts).length ? { consts: f.consts } : {}), ...(classes.length ? { classes } : {}) };
}

// The structure facts (structure.js) with positions; empty lists stay out of the cache entry.
function structureFacts(text, language, file, at) {
  const s = structureOf(text, language, file);
  const pos_ = (list) => list.map(({ offset, callAt, fnAt, ...rest }) => ({ at: at(offset), ...(callAt !== undefined ? { callAt: at(callAt) } : {}), ...(fnAt !== undefined ? { fnAt: at(fnAt) } : {}), ...rest }));
  const out = { lineCount: s.lineCount };
  if (Object.keys(s.aliases).length) out.aliases = s.aliases;
  if (s.moduleCalls.length) out.moduleCalls = pos_(s.moduleCalls);
  if (s.hooks.length) out.hooks = pos_(s.hooks);
  if (s.tools.length) out.tools = pos_(s.tools);
  if (s.decorated.length) out.decorated = pos_(s.decorated);
  if (s.registries.length) out.registries = s.registries;
  if (s.selfRefs.length) out.selfRefs = pos_(s.selfRefs);
  if (s.implicit.length) out.implicit = s.implicit;
  if (s.accessors.length) out.accessors = pos_(s.accessors);
  if (s.factories.length) out.factories = pos_(s.factories);
  if (s.selfAttrs.length) out.selfAttrs = pos_(s.selfAttrs);
  // spec 2026-12-16: the ends of assigned member expressions as "line:character" (a call site of an accessor ending there writes)
  const end = (o) => { const p = at(o); return `${p.line}:${p.character}`; };
  if (s.writes.length) out.writes = s.writes.map(end);
  if (s.updates.length) out.updates = s.updates.map(end);
  if (s.defaultFn) out.defaultFn = s.defaultFn;
  if (s.pkgCalls.length) out.pkgCalls = pos_(s.pkgCalls);
  if (s.moduleRefs.length) out.moduleRefs = pos_(s.moduleRefs);
  if (s.reexports.length) out.reexports = s.reexports;
  if (s.importsSubmodules) out.importsSubmodules = true;
  return out;
}

/** The text heuristics of a file (positions, not offsets). `ownNames`: the function names of the file. */
export function sourceFacts(file, language, text, ownNames = new Set(), ranges = []) {
  const starts = lineStarts(text);
  const at = (o) => positionAt(starts, o);
  const imported = importedNames(text, language);
  const mounts = mountFacts(text, language);
  return {
    passes: [...passedNames(text, language), ...(language === "python" ? [] : structureOf(text, language, file).jsxPasses)].filter((p) => ownNames.has(p.name) || imported.has(p.name)).sort((a, b) => a.offset - b.offset).map((p) => ({ at: at(p.offset), name: p.name })),
    ...httpFacts(text, language, file, at),
    routes: routeDeclarations(text, language, file).map((r) => ({ at: at(r.offset), path: r.path, ...(r.method ? { method: r.method } : {}), ...(r.handler ? { handler: r.handler } : {}), ...(r.enclosing ? { enclosing: true } : {}), ...(r.receiver ? { receiver: r.receiver } : {}), ...(r.decorated ? { decorated: true } : {}), ...(r.argsAt !== undefined ? { argsAt: at(r.argsAt) } : {}) })),
    ...(mounts ? { mounts } : {}),
    ...entryFacts(text, language, ranges),
    ...structureFacts(text, language, file, at),
  };
}

/**
 * Index one file. `target` is the instance's target (lsp/limit.js); `text` the content already read (the server computes on
 * exactly the hashed state, unless an editor buffer is open — then `onBuffer`). Throws what indexReading throws (LspNot
 * without a service — the caller skips the language; a server error on the outline — the file failed).
 */
export async function indexFile(target, file, language, text, listed, { between = null } = {}) {
  const t = { ...target, abs: path.join(target.root, file) };
  let functions = [], asked = [], sites = [];
  const r = await indexReading(t, text, (symbols) => {
    functions = functionsOf(file, language, symbols, text);
    // an anonymous callback has no call-hierarchy item: its calls come from the definitions of its call sites (below)
    asked = functions.filter((fn) => !fn.callback);
    return asked.map((fn) => fn.selection);
  }, { between, sitesOf: () => { sites = isTestPath(file) ? [] : callbackSites(file, language, text, functions); return sites.map((x) => x.at); } });
  const calls = [];
  let failedCalls = 0;
  asked.forEach((fn, i) => {
    const slot = r.calls[i];
    if (!slot || slot.error) { failedCalls++; return; }
    for (const c of slot.calls || []) { const call = callOf(fn.id, c, listed); if (call) calls.push(call); }
  });
  let failedSites = 0;
  (r.defs || []).forEach((d, i) => { if (d?.error) { failedSites++; return; } const call = siteCall(sites[i], d, listed); if (call) calls.push(call); });
  if (failedSites) failedCalls++; // a callback's calls are missing: the file is asked again like a failed call hierarchy
  return { functions, calls, ...sourceFacts(file, language, text, new Set(functions.map((fn) => fn.name)), functions), ...(failedCalls ? { failedCalls } : {}), ...(r.onBuffer ? { onBuffer: true } : {}) };
}
