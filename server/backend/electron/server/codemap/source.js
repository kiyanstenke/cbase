// What the code map reads from the SOURCE TEXT itself — pure heuristics, no language server, no imports. Everything here is
// "recognised, not proven" (spec E14): the map draws it dashed. Kept deliberately small; each rule has its test in
// server/backend/test/codemap.test.js.
//
//   maskSource(text, language)   → { code, bare }: the same text with comments blanked (`code`) and additionally the contents of
//                                  string literals blanked (`bare`) — positions stay (every blanked character becomes a space,
//                                  line breaks stay), so an offset in either is an offset in the original.
//   exportedNames(text, language) → names exported away from their declaration (`export { a, b as c }`, `module.exports = { a }`,
//                                  `module.exports.a =`, `exports.a =`, `module.exports = a`).
//   declaredExported(line)       → does the declaration line itself export (`export function`, `export const`, `export default`)?
//   looksLikeFunction(line, name) → a variable whose initialiser is a function (`const f = (a) =>`, `= async function`) — the
//                                  language servers report those as variables, the map counts them as named arrow functions (E4).
//   httpCalls(text, language)    → [{ offset, path, method? }]: client calls with a FIXED path that starts with "/" — `fetch("/x")`,
//                                  and calls whose callee looks like an HTTP helper (`api(`, `apiFetch(`, `http.get(`, `axios.post(`,
//                                  `request(`, …). A template with `${`, or a literal followed by `+`, is not fixed. The method comes
//                                  from the callee (`.post`) or from `method: "POST"` inside the call; plain `fetch` without
//                                  options is GET; otherwise unknown.
//   routeDeclarations(text, language, file) → [{ offset, path, method?, handler? }]: server routes —
//                                  express style `app.get("/x", handler)` (receiver `app`, `router`, `server`, `fastify`, `…Router`,
//                                  `…App`; without a handler NAME no handler block), FastAPI/Flask decorators `@app.get("/x")`/`@bp.route("/x", methods=["POST"])` (handler = the
//                                  next `def`), cbase's own style `p === "/api/x" && m === "GET"` / `sub === "/x" && m === "POST"`
//                                  (`enclosing: true`: the enclosing function), and Next.js `app/**/api/**/route.ts` (handlers = the exported
//                                  functions named after an HTTP method). A mount prefix (`app.use("/api", router)`) is NOT followed.
//   routeMatches(route, call)    → does a client path (and method) hit a route pattern (`:id`, `{id}`, `<id>`, `[id]` = one segment)?
//   passedNames(text, language)  → [{ offset, name }]: a bare identifier in an argument position (`run(handler)`, `x.on("e", cb)`)
//                                  — the candidates of the "passed as callback" edges (E14b); the index keeps only names of indexed
//                                  functions.

const isPython = (language) => language === "python";

// ── Masking ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function maskSource(text, language) {
  const s = String(text ?? "");
  const code = s.split("");
  const bare = s.split("");
  const blank = (arr, a, b) => { for (let i = a; i < b; i++) if (arr[i] !== "\n" && arr[i] !== "\r") arr[i] = " "; };
  let i = 0;
  const py = isPython(language);
  while (i < s.length) {
    const c = s[i];
    const two = s.slice(i, i + 2);
    if (!py && two === "//") { const e = s.indexOf("\n", i); const end = e < 0 ? s.length : e; blank(code, i, end); blank(bare, i, end); i = end; continue; }
    if (!py && two === "/*") { const e = s.indexOf("*/", i + 2); const end = e < 0 ? s.length : e + 2; blank(code, i, end); blank(bare, i, end); i = end; continue; }
    if (py && c === "#") { const e = s.indexOf("\n", i); const end = e < 0 ? s.length : e; blank(code, i, end); blank(bare, i, end); i = end; continue; }
    if (py && (s.startsWith('"""', i) || s.startsWith("'''", i))) {
      const q = s.slice(i, i + 3);
      const e = s.indexOf(q, i + 3);
      const end = e < 0 ? s.length : e + 3;
      blank(bare, i + 3, Math.max(i + 3, end - 3));
      i = end; continue;
    }
    if (c === '"' || c === "'" || (!py && c === "`")) {
      let j = i + 1;
      while (j < s.length && s[j] !== c) {
        if (s[j] === "\\") j++;
        else if (c !== "`" && s[j] === "\n") break; // an unterminated literal ends at the line
        j++;
      }
      blank(bare, i + 1, Math.min(j, s.length));
      i = Math.min(j + 1, s.length); continue;
    }
    i++;
  }
  return { code: code.join(""), bare: bare.join("") };
}

/** Line starts of a text, for offset → { line, character } (0-based, UTF-16 as LSP). */
export function lineStarts(text) {
  const out = [0];
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) if (s[i] === "\n") out.push(i + 1);
  return out;
}
export function positionAt(starts, offset) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo, character: offset - starts[lo] };
}

// ── Exports ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const IDENT = "[A-Za-z_$][\\w$]*";
export function exportedNames(text, language) {
  const out = new Set();
  if (isPython(language)) return out;
  const { code } = maskSource(text, language);
  for (const m of code.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const local = part.trim().split(/\s+as\s+/)[0]?.trim();
      if (local && new RegExp(`^${IDENT}$`).test(local)) out.add(local);
    }
  }
  for (const m of code.matchAll(/\bmodule\.exports\s*=\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const p = part.trim();
      const kv = /^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/.exec(p);
      if (kv) out.add(kv[2]);
      else if (new RegExp(`^${IDENT}$`).test(p)) out.add(p);
    }
  }
  for (const m of code.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)?/g)) { out.add(m[1]); if (m[2] && m[2] !== "function" && m[2] !== "async") out.add(m[2]); }
  for (const m of code.matchAll(/\bmodule\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/gm)) out.add(m[1]);
  for (const m of code.matchAll(/\bexport\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/gm)) out.add(m[1]);
  return out;
}

/** The declaration line exports by itself (`export function f`, `export const f =`, `export default`, `export class`). */
export const declaredExported = (line) => /^\s*export\s+(default\s+)?(async\s+)?(function|const|let|var|class|abstract\s+class)?\b/.test(String(line ?? ""));

/** A variable initialised with a function (JS/TS only — never Python): on its declaration line `= function`, `= (a) =>`,
 *  `= x =>`, or a parameter list opened there (`= (`) whose `) =>` follows in `following` (the next lines of the symbol) — so
 *  `const header = (` followed by JSX is no function. */
export function looksLikeFunction(line, name, { language = "typescript", following = "" } = {}) {
  if (isPython(language)) return false;
  const n = String(name ?? "").replace(/[$]/g, "\\$");
  if (!n) return false;
  const l = String(line ?? "");
  if (new RegExp(`\\b${n}\\s*(?::[^=]*)?=\\s*(async\\s+)?(function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|[A-Za-z_$][\\w$]*\\s*=>)`).test(l)) return true;
  if (!new RegExp(`\\b${n}\\s*(?::[^=]*)?=\\s*(async\\s+)?\\(\\s*$`).test(l)) return false;
  // the opened list closes with `) =>` (a return type may stand between) before any `;` — nested brackets one level deep
  return /^[^;()]*(\([^;()]*\)[^;()]*)*\)\s*(:[^=;]*)?=>/.test(String(following).slice(0, 2000));
}

// ── HTTP: client calls ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
// `api` is NOT a route receiver: `api.post("/items", body)` is a client call.
const ROUTE_RECEIVER = /^(app|router|server|fastify|[A-Za-z_$][\w$]*Router|[A-Za-z_$][\w$]*App)$/;
const HELPER_NAME = /^(fetch|[A-Za-z_$]*[Ff]etch[\w$]*|api[\w$]*|[A-Za-z_$][\w$]*Api|request|http|axios|ky|get|post|put|patch|delete|del)$/;

// The text of the call's parentheses from `open` (index of "("), capped — enough to find `method:` and the arguments.
function callBody(code, open, cap = 600) {
  let depth = 0;
  for (let i = open; i < Math.min(code.length, open + cap); i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return code.slice(open + 1, i); }
  }
  return code.slice(open + 1, Math.min(code.length, open + cap));
}

const LITERAL_START = /(["'`])(\/[^"'`\s]*)\1/y;
export function httpCalls(text, language) {
  const s = String(text ?? "");
  const { code } = maskSource(s, language);
  const out = [];
  const re = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(\s*/g;
  for (let m; (m = re.exec(code));) {
    const callee = m[1];
    const parts = callee.split(".");
    const last = parts.at(-1);
    const receiver = parts.length > 1 ? parts.at(-2) : null;
    const lit = m.index + m[0].length;
    LITERAL_START.lastIndex = lit;
    const l = LITERAL_START.exec(code);
    if (!l) continue;
    if (l[1] === "`" && l[2].includes("${")) continue;
    const after = code.slice(LITERAL_START.lastIndex).match(/^\s*(\S)/)?.[1];
    if (after === "+") continue; // not a fixed path
    if (receiver && HTTP_METHODS.includes(last) && ROUTE_RECEIVER.test(receiver) && after === ",") continue; // a route declaration
    const isFetch = callee === "fetch" || callee === "window.fetch" || callee === "globalThis.fetch";
    if (!isFetch && !HELPER_NAME.test(last) && !(receiver && HELPER_NAME.test(receiver) && HTTP_METHODS.includes(last))) continue;
    if (isPython(language)) continue; // the bridge reads client calls in TS/JS; a Python client with a relative path is rare
    let method = HTTP_METHODS.includes(last) ? last.toUpperCase() : null;
    const body = callBody(code, code.indexOf("(", m.index + callee.length));
    const mm = /\bmethod\s*:\s*(["'`])([A-Za-z]+)\1/.exec(body);
    if (mm) method = mm[2].toUpperCase();
    else if (isFetch && after === ")") method = "GET";
    const pathValue = l[2].split(/[?#]/)[0];
    out.push({ offset: m.index, path: pathValue, ...(method === "DEL" ? { method: "DELETE" } : method ? { method } : {}) });
  }
  return out;
}

// ── HTTP: server routes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Next.js: `app/**\/api/**\/route.ts` and `pages/api/**` → the route path (`[id]` stays, routeMatches reads it as a segment). */
export function nextRoutePath(file) {
  const f = String(file || "");
  let m = /(?:^|\/)app\/((?:.*\/)?api(?:\/.*)?)\/route\.[cm]?[jt]sx?$/.exec(f);
  if (m) return `/${m[1].split("/").filter((t) => !/^\(.*\)$/.test(t)).join("/")}`;
  m = /(?:^|\/)pages\/(api(?:\/.*)?)\.[cm]?[jt]sx?$/.exec(f);
  if (m) return `/${m[1].replace(/\/index$/, "")}`;
  return null;
}

export function routeDeclarations(text, language, file = "") {
  const s = String(text ?? "");
  const { code } = maskSource(s, language);
  const out = [];
  if (isPython(language)) {
    const re = /^[ \t]*@([A-Za-z_][\w]*)\.(get|post|put|patch|delete|route|api_route)\(\s*(["'])(\/[^"'\s]*)\3([^\n]*)$/gm;
    for (let m; (m = re.exec(code));) {
      let method = m[2] === "route" || m[2] === "api_route" ? null : m[2].toUpperCase();
      const ms = /methods\s*=\s*\[\s*(["'])([A-Za-z]+)\1\s*\]/.exec(m[5]);
      if (ms) method = ms[2].toUpperCase();
      const def = /^[ \t]*(?:async\s+)?def\s+([A-Za-z_]\w*)/m.exec(code.slice(m.index + m[0].length));
      out.push({ offset: m.index, path: m[4], ...(method ? { method } : {}), ...(def ? { handler: def[1] } : {}) });
    }
    return out;
  }
  const express = /\b([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|all|head|options)\s*\(\s*(["'`])(\/[^"'`\s]*)\3\s*,/g;
  for (let m; (m = express.exec(code));) {
    if (!ROUTE_RECEIVER.test(m[1])) continue;
    const body = callBody(code, code.indexOf("(", m.index + m[1].length + m[2].length + 1));
    const args = body.split(",").map((t) => t.trim());
    const lastArg = args.at(-1) || "";
    const handler = /^[A-Za-z_$][\w$]*$/.test(lastArg) ? lastArg : null;
    out.push({ offset: m.index, path: m[4], ...(m[2] === "all" ? {} : { method: m[2].toUpperCase() }), ...(handler ? { handler } : {}) });
  }
  const own = /\b(?:p|path|pathname|sub|url\.pathname)\s*===\s*(["'])(\/[^"'\s]*)\1\s*&&\s*(?:m|method|req\.method)\s*===\s*(["'])([A-Z]+)\3/g;
  for (let m; (m = own.exec(code));) out.push({ offset: m.index, path: m[2], method: m[4], enclosing: true });
  const next = nextRoutePath(file);
  if (next) {
    const ex = /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\bexport\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/g;
    for (let m; (m = ex.exec(code));) { const method = m[1] || m[2]; out.push({ offset: m.index, path: next, method, handler: method }); }
  }
  return out;
}

const SEGMENT = /^(:[\w$]+|\{[^}]+\}|<[^>]+>|\[[^\]]+\])$/;
const segments = (p) => String(p || "").split("/").filter(Boolean);
export function routeMatches(route, call) {
  const a = segments(route.path), b = segments(call.path);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!SEGMENT.test(a[i]) && a[i] !== b[i]) return false;
  if (route.method && call.method && route.method !== call.method) return false;
  return true;
}

// ── Callbacks ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const KEYWORDS = new Set(["true", "false", "null", "undefined", "this", "None", "True", "False", "self", "cls", "new", "await", "async", "function", "return", "typeof", "void", "yield", "in", "of", "not", "and", "or", "lambda"]);
export function passedNames(text, language) {
  const { bare } = maskSource(text, language);
  const out = [];
  // an identifier right after "(" or "," and right before "," or ")" — and the "(" must belong to a call (an identifier or ")"
  // before it), not to a declaration's parameter list or a grouping.
  const re = /([(,])\s*([A-Za-z_$][\w$]*)\s*(?=[,)])/g;
  for (let m; (m = re.exec(bare));) {
    const name = m[2];
    if (KEYWORDS.has(name)) continue;
    // the "(" that opens this argument list
    let depth = 0, open = -1;
    for (let i = m.index; i >= 0; i--) {
      const c = bare[i];
      if (c === ")" || c === "]" || c === "}") depth++;
      else if (c === "(" || c === "[" || c === "{") { if (depth === 0) { open = c === "(" ? i : -1; break; } depth--; }
    }
    if (open < 0) continue;
    const before = bare.slice(Math.max(0, open - 80), open);
    const word = /([A-Za-z_$][\w$]*)\s*$/.exec(before)?.[1];
    if (!word && !/\)\s*$/.test(before)) continue; // grouping, not a call
    if (word && /^(function|def|if|for|while|switch|catch|return|class|with|elif|except|print)$/.test(word)) continue;
    if (word && new RegExp(`\\b(function\\*?|def|async\\s+def)\\s+${word.replace(/[$]/g, "\\$")}\\s*$`).test(before)) continue; // a declaration
    // a method declaration `name(a, b) {` (or `): Type {`) — its list is followed by a body, a call's never is
    const close = open + 1 + callBody(bare, open).length;
    if (/^\)\s*(:[^={;()]*)?\{/.test(bare.slice(close, close + 120))) continue;
    out.push({ offset: m.index + m[0].indexOf(name, 1), name });
  }
  return out;
}

/** The local names a file imports — `import d, { a, b as c } from`, `import * as ns from`, `const { e } = require(…)`,
 *  `const f = require(…)`, Python `from m import g, h as i`. A passed name only stays a callback candidate if it is a function
 *  of its own file or one of these (the cache keeps no other). */
export function importedNames(text, language) {
  const { code } = maskSource(text, language);
  const out = new Set();
  const add = (list) => { for (const part of String(list).split(",")) { const w = part.trim().split(/\s+as\s+/).pop()?.trim(); if (w && /^[A-Za-z_$][\w$]*$/.test(w)) out.add(w); } };
  if (isPython(language)) {
    for (const m of code.matchAll(/^[ \t]*from\s+\S+\s+import\s+\(?([^)\n]*)\)?/gm)) add(m[1]);
    return out;
  }
  for (const m of code.matchAll(/\bimport\s+(?:type\s+)?([^"'`;]*?)\s+from\s*["'`]/g)) {
    const braces = /\{([^}]*)\}/.exec(m[1]);
    if (braces) add(braces[1]);
    add(m[1].replace(/\{[^}]*\}/, "").replace(/\*\s*as\s+/, ""));
  }
  for (const m of code.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:require|import)\s*\(/g)) {
    add(m[1].replace(/[{}]/g, "").replace(/\b[A-Za-z_$][\w$]*\s*:\s*/g, ""));
  }
  return out;
}
