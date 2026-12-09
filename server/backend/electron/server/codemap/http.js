// The HTTP bridge of the code map (spec E14a) from the SOURCE TEXT — pure, no imports beyond source.js's masking. Everything here
// is "recognised, not proven" (the map draws it dashed). Three parts:
//
// CLIENT CALLS — httpCalls(text, language) → [{ offset, path, method?, base? }]
//   A call of `fetch` (also window./globalThis.) or of a callee that looks like an HTTP helper (`api(`, `apiFetch(`, `http.get(`,
//   `axios.post(`, `request(`, …) in TS/JS. Its FIRST argument is read as an expression:
//     "/a/b" · `/a/${id}` · "/a/" + id           a fixed path (a non-literal part becomes the wildcard segment "*")
//     `${BASE}/a/b` · BASE + "/a/b"              a BASE-URL path (`base: true`): the base may carry a prefix the server mounts
//     "http://host:8000/a/b"                     an absolute URL: its path, exact
//     new URL(…) · url.toString() · url.href     followed through; `url` may be a `const`/`let` of the same file declared before
//                                                the call (`const url = new URL(\`${RAG_URL}/x\`)`), at most three steps deep
//   A path whose segments are all wildcards is dropped; query and fragment are cut. The method comes from the callee (`.post`),
//   from `method: "POST"` in the options, or is GET for a plain `fetch(x)` with one argument; otherwise unknown. A call of a route
//   receiver (`app.get("/x", h)`) is a route declaration, not a client call. Python clients are not read.
//
// SERVER ROUTES — routeDeclarations(text, language, file) → [{ offset, path, method?, handler?, enclosing?, receiver? }]
//   express style `app.get("/x", handler)` (receiver `app`, `router`, `server`, `fastify`, `…Router`, `…App`; without a handler NAME
//   no handler block), FastAPI/Flask decorators `@router.get("/x")`/`@bp.route("/x", methods=["POST"])`/`@app.websocket("/ws")` (method "WS"; handler = the next `def`),
//   cbase's own style (a path compared with `p` or `sub`, then the method with `m`; `enclosing: true` — the enclosing function),
//   Next.js `app/**/api/**/route.ts` (handlers = the exported functions named after an HTTP method). `receiver` names the router
//   object the route hangs on — its mount prefixes come from mounts.js.
//   mountFacts(text, language) → { routers, includes, imports, defaultExport } | null: what mounts.js needs to compute the FULL path
//     routers   [{ name, prefix }]       `x = APIRouter(prefix="/p")`, `FastAPI()`, `Blueprint("n", __name__, url_prefix="/p")`,
//                                        `Flask(__name__)`, `express()`, `express.Router()`, `Router()`
//     includes  [{ parent, child, prefix, replaces? }]   `parent.include_router(child, prefix="/p")`, `parent.register_blueprint(
//                                        child, url_prefix="/p")` (`replaces`: Flask puts it IN PLACE of the blueprint's own
//                                        url_prefix), `parent.use("/p", child)` / `parent.use(child)`
//     imports   [{ local, module, name }]     Python `from m import n as local` / `import m as local`; JS `import local from "m"`
//                                        (name "default"), `import { n as local }`, `import * as local` (name null),
//                                        `const local = require("m")`, `const { n: local } = require("m")`
//     defaultExport  `export default x` / `module.exports = x`
//
// MATCHING — matchRoutes(routes, call) with `routes` = [{ paths: [full path], method?, … }]: a route path matches when it is EQUAL
//   segment by segment (`{id}`, `:id`, `<id>`, `[id]` in the route and "*" in the call match any one segment); for a BASE-URL call
//   also when the call's path equals a SUFFIX of the route path on segment boundaries (the base URL carries the prefix). Exact
//   matches win over suffix ones; within a kind the ones with the most literal (non-wildcard) segments win, and ties all stay —
//   several services may answer the same path, each bridge stays dashed. The method must agree when both are known.
import { maskSource } from "./source.js";

const isPython = (language) => language === "python";
const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
// `api` is NOT a route receiver: `api.post("/items", body)` is a client call.
export const ROUTE_RECEIVER = /^(app|router|server|fastify|[A-Za-z_$][\w$]*Router|[A-Za-z_$][\w$]*App)$/;
const HELPER_NAME = /^(fetch|[A-Za-z_$]*[Ff]etch[\w$]*|api[\w$]*|[A-Za-z_$][\w$]*Api|request|http|axios|ky|get|post|put|patch|delete|del)$/;
const IDENT = /^[A-Za-z_$][\w$]*$/;

// ── Scanning helpers (strings, template literals and brackets aware) ─────────────────────────────────────────────────────────────
function skipBraces(s, i) {
  let depth = 0;
  for (let j = i; j < s.length;) {
    const c = s[j];
    if (c === '"' || c === "'" || c === "`") { j = skipString(s, j); continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return j + 1; }
    j++;
  }
  return s.length;
}
function skipString(s, i) {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q) {
    if (s[j] === "\\") { j += 2; continue; }
    if (q === "`" && s[j] === "$" && s[j + 1] === "{") { j = skipBraces(s, j + 1); continue; }
    if (q !== "`" && s[j] === "\n") return j;
    j++;
  }
  return j + 1;
}
/** The text inside the brackets that open at `open`, string-aware, capped. */
export function inside(s, open, cap = 4000) {
  let depth = 0;
  const end = Math.min(s.length, open + cap);
  for (let i = open; i < end;) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") { i = skipString(s, i); continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return s.slice(open + 1, i); }
    i++;
  }
  return s.slice(open + 1, end);
}
/** Split at a separator on the top level (outside strings and brackets). */
export function splitTop(s, sep) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") { i = skipString(s, i); continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === sep && depth === 0) { parts.push(s.slice(start, i)); start = i + 1; }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter((p, i, all) => p !== "" || all.length === 1);
}
const literal = (e) => (/^(["'])[\s\S]*\1$/.test(e) && e.length >= 2 ? e.slice(1, -1) : null);
/** A keyword argument `name="value"` (Python) of an argument list. */
const keyword = (args, name) => { for (const a of args) { const m = new RegExp(`^${name}\\s*=\\s*(["'])([^"']*)\\1$`).exec(a); if (m) return m[2]; } return null; };

// ── Client paths ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The `const`/`let`/`var` declarations of a file: name → [{ at, expr }] (the expression up to `;`, a line end or `,` on top level).
function declarations(code) {
  const out = new Map();
  const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=(?!=)\s*/g;
  for (let m; (m = re.exec(code));) {
    let i = m.index + m[0].length, depth = 0;
    const start = i;
    for (; i < code.length;) {
      const c = code[i];
      if (c === '"' || c === "'" || c === "`") { i = skipString(code, i); continue; }
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") { if (depth === 0) break; depth--; }
      else if (depth === 0 && (c === ";" || c === "\n" || c === ",")) break;
      i++;
    }
    if (!out.has(m[1])) out.set(m[1], []);
    out.get(m[1]).push({ at: m.index, expr: code.slice(start, i).trim() });
  }
  return out;
}
function templatePieces(body) {
  const out = [];
  let text = "";
  for (let i = 0; i < body.length;) {
    if (body[i] === "\\") { text += body[i + 1] ?? ""; i += 2; continue; }
    if (body[i] === "$" && body[i + 1] === "{") {
      if (text) out.push({ lit: text });
      text = "";
      out.push({ expr: true });
      i = skipBraces(body, i + 1);
      continue;
    }
    text += body[i++];
  }
  if (text) out.push({ lit: text });
  return out;
}
// An expression → pieces `[{ lit } | { expr }]`, following `new URL(…)`, `.toString()`/`.href` and declared names.
function piecesOf(expr, decls, at, depth = 0) {
  let e = String(expr ?? "").trim();
  if (depth > 3 || !e) return [{ expr: true }];
  e = e.replace(/\.(toString\(\s*\)|href)$/, "").trim();
  if (/^\([\s\S]*\)$/.test(e) && inside(e, 0).length === e.length - 2) e = e.slice(1, -1).trim();
  const open = /^new\s+URL\s*\(/.test(e) ? e.indexOf("(") : -1;
  if (open > 0 && inside(e, open).length === e.length - open - 2) { // the whole expression, not `new URL(x).searchParams…`
    const args = splitTop(inside(e, open), ",");
    return piecesOf(args[0], decls, at, depth + 1);
  }
  const parts = splitTop(e, "+");
  if (parts.length > 1) return parts.flatMap((p) => piecesOf(p, decls, at, depth + 1));
  const lit = literal(e);
  if (lit !== null) return [{ lit }];
  if (e.startsWith("`") && e.endsWith("`") && e.length >= 2) return templatePieces(e.slice(1, -1));
  if (IDENT.test(e)) {
    const d = (decls.get(e) || []).filter((x) => x.at < at).at(-1);
    if (d) return piecesOf(d.expr, decls, d.at, depth + 1);
  }
  return [{ expr: true }];
}
/** Pieces → `{ path, base? }` or null (see the header). */
export function pathOfPieces(pieces) {
  let list = pieces.filter((p) => p.expr || p.lit);
  if (!list.length) return null;
  let base = false;
  if (list[0].expr) {
    let i = 0;
    while (i < list.length && list[i].expr) i++;
    if (!list[i]?.lit?.startsWith("/")) return null;
    base = true;
    list = list.slice(i);
  } else if (/^https?:\/\//i.test(list[0].lit)) {
    const rest = list[0].lit.replace(/^https?:\/\/[^/?#]*/i, "");
    if (!rest.startsWith("/")) return null;
    list = [{ lit: rest }, ...list.slice(1)];
  } else if (!list[0].lit.startsWith("/")) return null;
  const text = list.map((p) => (p.expr ? "\u0000" : p.lit)).join("").split(/[?#]/)[0];
  const segs = text.split("/").filter(Boolean).map((s) => (s.includes("\u0000") ? "*" : s));
  if (!segs.some((s) => s !== "*")) return null;
  return { path: `/${segs.join("/")}`, ...(base ? { base: true } : {}) };
}

export function httpCalls(text, language) {
  if (isPython(language)) return [];
  const { code } = maskSource(String(text ?? ""), language);
  const decls = declarations(code);
  const out = [];
  const re = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g;
  for (let m; (m = re.exec(code));) {
    const callee = m[1];
    const parts = callee.split(".");
    const last = parts.at(-1);
    const receiver = parts.length > 1 ? parts.at(-2) : null;
    const isFetch = callee === "fetch" || callee === "window.fetch" || callee === "globalThis.fetch";
    if (!isFetch && !HELPER_NAME.test(last) && !(receiver && HELPER_NAME.test(receiver) && HTTP_METHODS.includes(last))) continue;
    if (/\b(function|def|async)\s*$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue; // a declaration, not a call
    const args = splitTop(inside(code, m.index + m[0].length - 1), ",");
    if (!args.length || !args[0]) continue;
    if (receiver && HTTP_METHODS.includes(last) && ROUTE_RECEIVER.test(receiver) && args.length > 1) continue; // a route declaration
    const p = pathOfPieces(piecesOf(args[0], decls, m.index));
    if (!p) continue;
    let method = HTTP_METHODS.includes(last) ? last.toUpperCase() : null;
    const mm = /\bmethod\s*:\s*(["'`])([A-Za-z]+)\1/.exec(args.slice(1).join(","));
    if (mm) method = mm[2].toUpperCase();
    else if (isFetch && args.length === 1) method = "GET";
    out.push({ offset: m.index, ...p, ...(method === "DEL" ? { method: "DELETE" } : method ? { method } : {}) });
  }
  return out;
}

// ── Server routes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Next.js: `app/**\/api/**\/route.ts` and `pages/api/**` → the route path (`[id]` stays a parameter segment). */
export function nextRoutePath(file) {
  const f = String(file || "");
  let m = /(?:^|\/)app\/((?:.*\/)?api(?:\/.*)?)\/route\.[cm]?[jt]sx?$/.exec(f);
  if (m) return `/${m[1].split("/").filter((t) => !/^\(.*\)$/.test(t)).join("/")}`;
  m = /(?:^|\/)pages\/(api(?:\/.*)?)\.[cm]?[jt]sx?$/.exec(f);
  if (m) return `/${m[1].replace(/\/index$/, "")}`;
  return null;
}

export function routeDeclarations(text, language, file = "") {
  const { code } = maskSource(String(text ?? ""), language);
  const out = [];
  if (isPython(language)) {
    const re = /^[ \t]*@([A-Za-z_][\w]*)\.(get|post|put|patch|delete|route|api_route|websocket)\(\s*(["'])(\/[^"'\s]*)\3([^\n]*)$/gm;
    for (let m; (m = re.exec(code));) {
      let method = m[2] === "route" || m[2] === "api_route" ? null : m[2] === "websocket" ? "WS" : m[2].toUpperCase();
      const ms = /methods\s*=\s*\[\s*(["'])([A-Za-z]+)\1\s*\]/.exec(m[5]);
      if (ms) method = ms[2].toUpperCase();
      const def = /^[ \t]*(?:async\s+)?def\s+([A-Za-z_]\w*)/m.exec(code.slice(m.index + m[0].length));
      out.push({ offset: m.index, path: m[4], ...(method ? { method } : {}), ...(def ? { handler: def[1] } : {}), receiver: m[1] });
    }
    return out;
  }
  const express = /\b([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|all|head|options)\s*\(\s*(["'`])(\/[^"'`\s]*)\3\s*,/g;
  for (let m; (m = express.exec(code));) {
    if (!ROUTE_RECEIVER.test(m[1])) continue;
    const args = splitTop(inside(code, code.indexOf("(", m.index + m[1].length + m[2].length + 1)), ",");
    const lastArg = args.at(-1) || "";
    const handler = IDENT.test(lastArg) ? lastArg : null;
    out.push({ offset: m.index, path: m[4], ...(m[2] === "all" ? {} : { method: m[2].toUpperCase() }), ...(handler ? { handler } : {}), receiver: m[1] });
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

export function mountFacts(text, language) {
  const { code } = maskSource(String(text ?? ""), language);
  const routers = [], includes = [], imports = [];
  let defaultExport = null;
  const childOk = (c) => IDENT.test(c) || /^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/.test(c) || /^require\(\s*["'][^"']+["']\s*\)$/.test(c);
  if (isPython(language)) {
    for (const m of code.matchAll(/^[ \t]*([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(?:[\w.]+\.)?(APIRouter|FastAPI|Blueprint|Flask)\s*\(/gm)) {
      const args = splitTop(inside(code, m.index + m[0].length - 1), ",");
      routers.push({ name: m[1], prefix: keyword(args, m[2] === "Blueprint" ? "url_prefix" : "prefix") || "" });
    }
    for (const m of code.matchAll(/\b([A-Za-z_]\w*)\.(include_router|register_blueprint)\s*\(/g)) {
      const args = splitTop(inside(code, m.index + m[0].length - 1), ",");
      const prefix = keyword(args, m[2] === "register_blueprint" ? "url_prefix" : "prefix");
      // Flask: a `url_prefix` at the registration REPLACES the blueprint's own; FastAPI joins both.
      if (childOk(args[0] || "")) includes.push({ parent: m[1], child: args[0], prefix: prefix || "", ...(m[2] === "register_blueprint" && prefix !== null ? { replaces: true } : {}) });
    }
    for (const m of code.matchAll(/^[ \t]*from\s+([.\w]+)\s+import\s+(\([^)]*\)|[^\n]+)/gm)) {
      for (const part of m[2].replace(/[()]/g, "").split(",")) {
        const [name, as] = part.trim().split(/\s+as\s+/).map((x) => x?.trim());
        if (name && /^\w+$/.test(name)) imports.push({ local: as || name, module: m[1], name });
      }
    }
    for (const m of code.matchAll(/^[ \t]*import\s+([\w.]+)\s+as\s+(\w+)/gm)) imports.push({ local: m[2], module: m[1], name: null });
  } else {
    for (const m of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?:express\s*\.\s*)?(Router|express)\s*\(/g)) routers.push({ name: m[1], prefix: "" });
    for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\.use\s*\(/g)) {
      const args = splitTop(inside(code, m.index + m[0].length - 1), ",");
      const prefix = literal(args[0] || "");
      const child = args.at(-1) || "";
      if ((prefix === null || prefix.startsWith("/")) && childOk(child) && (prefix !== null || args.length === 1)) includes.push({ parent: m[1], child, prefix: prefix || "" });
    }
    for (const m of code.matchAll(/\bimport\s+(?:type\s+)?([^"'`;]*?)\s+from\s*["']([^"']+)["']/g)) {
      const spec = m[1];
      const braces = /\{([^}]*)\}/.exec(spec);
      if (braces) for (const part of braces[1].split(",")) { const [name, as] = part.trim().split(/\s+as\s+/).map((x) => x?.trim()); if (name && IDENT.test(name)) imports.push({ local: as || name, module: m[2], name }); }
      const head = spec.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
      const star = /\*\s*as\s+([A-Za-z_$][\w$]*)/.exec(head);
      if (star) imports.push({ local: star[1], module: m[2], name: null });
      else if (IDENT.test(head)) imports.push({ local: head, module: m[2], name: "default" });
    }
    for (const m of code.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*["']([^"']+)["']\s*\)/g)) {
      if (m[1].startsWith("{")) for (const part of m[1].slice(1, -1).split(",")) { const [name, as] = part.trim().split(/\s*:\s*/); if (name && IDENT.test(name)) imports.push({ local: as || name, module: m[2], name }); }
      else imports.push({ local: m[1], module: m[2], name: "default" });
    }
    defaultExport = /\bexport\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/m.exec(code)?.[1] || /\bmodule\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/m.exec(code)?.[1] || null;
  }
  if (!routers.length && !includes.length && !defaultExport && !imports.length) return null;
  return { routers, includes, imports, ...(defaultExport ? { defaultExport } : {}) };
}

// ── Matching ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const PARAM = /^(:[\w$]+|\{[^}]+\}|<[^>]+>|\[[^\]]+\])$/;
const segments = (p) => String(p || "").split("/").filter(Boolean);
// The literal segments that agree, or -1 when a segment differs.
function agree(route, call) {
  let literalHits = 0;
  for (let i = 0; i < call.length; i++) {
    const r = route[i], c = call[i];
    if (PARAM.test(r) || c === "*") continue;
    if (r !== c) return -1;
    literalHits++;
  }
  return literalHits;
}
/** Does a client path hit ONE route path exactly (`{ path, method? }` each)? */
export function routeMatches(route, call) {
  const a = segments(route.path), b = segments(call.path);
  if (a.length !== b.length || agree(a, b) < 0) return false;
  return !(route.method && call.method && route.method !== call.method);
}
/** The routes a call reaches (see the header): `routes` carry `paths`; → the chosen routes (each once). */
export function matchRoutes(routes, call) {
  const c = segments(call.path);
  let best = { kind: 0, score: -1, list: [] }; // kind 2 exact, 1 suffix
  for (const r of routes) {
    if (r.method && call.method && r.method !== call.method) continue;
    for (const p of r.paths || [r.path]) {
      const s = segments(p);
      let kind = 0, score = -1;
      if (s.length === c.length) { score = agree(s, c); kind = score >= 0 ? 2 : 0; }
      else if (call.base && s.length > c.length) { score = agree(s.slice(s.length - c.length), c); kind = score >= 0 ? 1 : 0; }
      if (!kind) continue;
      if (kind > best.kind || (kind === best.kind && score > best.score)) best = { kind, score, list: [r] };
      else if (kind === best.kind && score === best.score && !best.list.includes(r)) best.list.push(r);
    }
  }
  return best.list;
}
