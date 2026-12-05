// One file of the code map: the language server's outline and outgoing calls → the cache entry of the file. Pure except for
// `indexFile`, which asks the language server through the existing computation (lsp/actions.js editorAction — `outline`, and per
// function `call_hierarchy` with `position` = the start of its `selectionRange`, `direction: "outgoing"`, the body the editor
// sends). What the entry holds stays relative to the file, so it is valid as long as the file's sha256 is:
//   functions  [{ id, file, name, container?, kind, exported, start, end, selection, lines, detail? }]   (contract shape)
//   calls      [{ from, name, file?, sel?, where?, external?, sites }] — `file`+`sel` (the callee's selectionRange start) for a
//              target inside the project, `external: true` + `where` (module or path hint) for one outside
//   passes     [{ at, name }]   identifiers passed as an argument (source.js passedNames)
//   http       [{ at, path, method? }]   client calls with a fixed path (source.js httpCalls)
//   routes     [{ at, path, method?, handler? }]   server routes (source.js routeDeclarations)
// `at` is a { line, character } position in the file.
import path from "node:path";
import { editorAction } from "../lsp/actions.js";
import { declaredExported, exportedNames, httpCalls, lineStarts, looksLikeFunction, passedNames, positionAt, routeDeclarations } from "./source.js";

// LSP SymbolKind numbers the map reads.
const K = Object.freeze({ CLASS: 5, METHOD: 6, PROPERTY: 7, FIELD: 8, CONSTRUCTOR: 9, INTERFACE: 11, FUNCTION: 12, VARIABLE: 13, CONSTANT: 14 });
const NAME = /^[A-Za-z_$][\w$]*$/;

const pos = (p) => ({ line: Number(p?.line) || 0, character: Number(p?.character) || 0 });
export const functionId = (file, container, name, line) => `${file}#${container ? `${container}.` : ""}${name}@${line}`;

/** Is the name exported (see the header of source.js)? Python: no part of the chain starts with "_" (a dunder does not count). */
function pythonPublic(chain) { return chain.every((n) => !n.startsWith("_") || /^__\w+__$/.test(n)); }

/** The outline's symbols → functions of the contract (E4: named functions, methods, named arrow functions). */
export function functionsOf(file, language, symbols, text) {
  const rows = String(text ?? "").split("\n");
  const names = exportedNames(text, language);
  const out = [];
  const walk = (list, chain, parentKind, topExported) => {
    for (const s of Array.isArray(list) ? list : []) {
      const name = String(s?.name ?? "");
      const range = s?.range, sel = s?.selectionRange || s?.range;
      if (!range?.start || !range?.end) continue;
      const named = NAME.test(name);
      const line = rows[pos(range.start).line] ?? "";
      const selLine = rows[pos(sel.start).line] ?? "";
      const variable = s.kind === K.VARIABLE || s.kind === K.CONSTANT || s.kind === K.PROPERTY || s.kind === K.FIELD;
      const isFn = named && (s.kind === K.FUNCTION || s.kind === K.METHOD || s.kind === K.CONSTRUCTOR || (variable && looksLikeFunction(selLine, name)));
      const top = chain.length === 0;
      const ownExported = language === "python" ? pythonPublic([...chain, name])
        : top ? declaredExported(line) || declaredExported(selLine) || names.has(name)
          : topExported && !name.startsWith("#") && !/\bprivate\b/.test(selLine);
      if (isFn) {
        const start = pos(range.start), end = pos(range.end);
        const container = chain.length ? chain.join(".") : undefined;
        const method = s.kind === K.METHOD || s.kind === K.CONSTRUCTOR || parentKind === K.CLASS || parentKind === K.INTERFACE;
        out.push({
          id: functionId(file, container, name, start.line), file, name, ...(container ? { container } : {}),
          kind: method ? "method" : "function", exported: Boolean(ownExported), start, end, selection: pos(sel.start),
          lines: end.line - start.line + 1, ...(s.detail ? { detail: String(s.detail).slice(0, 300) } : {}),
        });
      }
      if (Array.isArray(s.children) && s.children.length) {
        walk(s.children, named ? [...chain, name] : chain, s.kind, top ? Boolean(ownExported) : topExported);
      }
    }
  };
  walk(symbols, [], null, false);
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

/** One call of `call_hierarchy` → the stored call (or null). `listed(rel)` says whether a project path is a file of the map. */
export function callOf(fromId, c, listed) {
  const item = c?.item;
  if (!item?.name) return null;
  const sites = (Array.isArray(c.ranges) ? c.ranges : []).map((r) => pos(r?.start));
  const file = String(item.file || "");
  if (item.external || path.isAbsolute(file) || outsideInProject(file)) return { from: fromId, name: String(item.name), external: true, where: whereOf(file), sites };
  if (!listed(file)) return { from: fromId, name: String(item.name), external: true, where: file, sites };
  return { from: fromId, name: String(item.name), file, sel: pos((item.selectionRange || item.range)?.start), sites };
}

/** The text heuristics of a file (positions, not offsets). */
export function sourceFacts(file, language, text) {
  const starts = lineStarts(text);
  const at = (o) => positionAt(starts, o);
  return {
    passes: passedNames(text, language).map((p) => ({ at: at(p.offset), name: p.name })),
    http: httpCalls(text, language).map((h) => ({ at: at(h.offset), path: h.path, ...(h.method ? { method: h.method } : {}) })),
    routes: routeDeclarations(text, language, file).map((r) => ({ at: at(r.offset), path: r.path, ...(r.method ? { method: r.method } : {}), ...(r.handler ? { handler: r.handler } : {}) })),
  };
}

/**
 * Index one file: `outline`, then per function `call_hierarchy` (outgoing). `target` is the instance's target (lsp/limit.js);
 * `text` the content already read (passed as `diskText`, so the server computes on exactly the hashed state). Throws what
 * editorAction throws (LspNot without a service — the caller stops the loop).
 */
export async function indexFile(target, file, language, text, listed, { between = null } = {}) {
  const t = { ...target, abs: path.join(target.root, file) };
  const outline = await editorAction("outline", t, { file, diskText: text });
  const functions = functionsOf(file, language, outline?.symbols, text);
  const calls = [];
  for (const fn of functions) {
    if (between) await between();
    const r = await editorAction("call_hierarchy", t, { file, diskText: text, position: fn.selection, direction: "outgoing" });
    for (const c of Array.isArray(r?.calls) ? r.calls : []) { const call = callOf(fn.id, c, listed); if (call) calls.push(call); }
  }
  return { functions, calls, ...sourceFacts(file, language, text) };
}
