// The HTTP bridge of the code map (spec E14a) — pure. Everything here is "recognised, not proven" (the map draws it dashed). Three parts:
// is "recognised, not proven" (the map draws it dashed). Three parts:
//
// CLIENT CALLS — httpCalls(text, language, file?) → [{ offset, path, method?, base? }]
//   From the syntax tree (syntax.js): fetch/axios/ky and HTTP helpers in TS/JS, requests/httpx/aiohttp clients in Python; the path
//   as an expression (literals, templates, f-strings, `+`, constants, `new URL(…)`, one-`return` helpers of the file). Parameters
//   and imported names are wildcards here; the project-wide resolution — wrappers, imported constants — is clients.js. A leading
//   unknown part or a leading constant is a BASE URL (`base: true`): the base may carry a prefix the server mounts. A path whose
//   segments are all wildcards is dropped; query and fragment are cut.
//
// SERVER ROUTES — routeDeclarations(text, language, file) → [{ offset, path, method?, handler?, enclosing?, receiver? }]
//   From the syntax tree (syntax.js): express style `app.get("/x", handler)` (receiver `app`, `router`, `server`, `fastify`, `…Router`,
//   `…App`; without a handler NAME no handler), FastAPI/Flask decorators `@router.get("/x")`/`@bp.route("/x", methods=["POST"])`/
//   `@app.websocket("/ws")` (method "WS"; handler = the decorated `def`) — also over several lines and with an empty path —,
//   `router.add_api_route("/x", handler, methods=[…])`; from the text:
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
import { factsOf, pathOfPieces, ROUTE_RECEIVER } from "./syntax.js";

export { pathOfPieces, ROUTE_RECEIVER };

const isPython = (language) => language === "python";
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

// ── Client calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The client calls of one file with a path known in the file itself (parameters and imported names as wildcards) — see syntax.js;
 *  the project-wide resolution (wrappers, imported constants) is clients.js. */
export function httpCalls(text, language, file = "") {
  const out = [];
  for (const c of factsOf(text, language, file).clients) {
    const p = pathOfPieces(c.pieces);
    if (!p) continue;
    out.push({ offset: c.offset, path: p.path, ...(p.alt ? { alt: p.alt } : {}), ...(c.method ? { method: c.method } : {}), ...(c.base || p.base ? { base: true } : {}) });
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
  const out = factsOf(text, language, file).routes.map((r) => ({ ...r }));
  if (isPython(language)) return out;
  const { code } = maskSource(String(text ?? ""), language);
  const own = /\b(?:p|path|pathname|sub|url\.pathname)\s*===\s*(["'])(\/[^"'\s]*)\1\s*&&\s*(?:m|method|req\.method)\s*===\s*(["'])([A-Z]+)\3/g;
  for (let m; (m = own.exec(code));) out.push({ offset: m.index, path: m[2], method: m[4], enclosing: true });
  const next = nextRoutePath(file);
  if (next) {
    const ex = /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\bexport\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/g;
    for (let m; (m = ex.exec(code));) { const method = m[1] || m[2]; out.push({ offset: m.index, path: next, method, handler: method }); }
    // `export { handler as POST, GET }` — the handler is the alias (graph.js follows it to the function)
    for (const m of code.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(",")) {
        const method = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method || "") && !out.some((r) => r.method === method && r.path === next)) out.push({ offset: m.index, path: next, method, handler: method });
      }
    }
  }
  return out;
}

export function mountFacts(text, language) {
  const { code } = maskSource(String(text ?? ""), language);
  const routers = [], includes = [], imports = [];
  let defaultExport = null;
  let globalPrefix = null;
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
    // Fassung 8: NestJS `app.setGlobalPrefix("api")` — in front of every decorator route of that app (mounts.js)
    globalPrefix = /\.setGlobalPrefix\(\s*["'`]([^"'`]*)["'`]/.exec(code)?.[1] ?? null;
    defaultExport = /\bexport\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/m.exec(code)?.[1] || /\bmodule\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/m.exec(code)?.[1] || null;
  }
  if (!routers.length && !includes.length && !defaultExport && !imports.length && globalPrefix === null) return null;
  return { routers, includes, imports, ...(defaultExport ? { defaultExport } : {}), ...(globalPrefix !== null ? { globalPrefix } : {}) };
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
