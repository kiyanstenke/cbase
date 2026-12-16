// The HTTP facts of one file from its SYNTAX TREE (Lezer, the parsers of the web client's flow diagram) — pure. http.js keeps the
// public names (httpCalls, routeDeclarations) and the matching; this module reads the tree so that line breaks, comments, strings
// and nesting are never a special case.
//
// factsOf(text, language, file?) → { clients, forwards, consts, routes }   (memoised on the last text)
//   clients   [{ offset, fn?, pieces, method?, methodParam?, base? }] — every HTTP CLIENT CALL with a path that is not plain unknown:
//             JS   fetch (also window./globalThis.), a callee that looks like an HTTP helper (http.js HELPER_NAME), `x.get/post/…`
//                  on a helper-like or `…client` receiver or on a name bound to `axios.create(…)`/`ky.create(…)`, `x.request({ url,
//                  method })`, `axios({ url, method })`; the method from the callee, from `method:` in the options, GET for a
//                  plain one-argument fetch
//             Py   `requests`/`httpx` module calls, and a receiver bound to a client constructor (`httpx.Client/AsyncClient`,
//                  `requests.Session`, `aiohttp.ClientSession` — assigned, `self.x = …` or `with … as x`) or named like a client
//                  (`…client`, `…session`, `http`, `api`): `.get/.post/…(url)`, `.request/.stream(method, url)`, keywords `url=`
//                  and `method=`. A Python path relative to no host needs a base URL: `base` is set.
//             `pieces` is the path as an expression (see EVALUATION); `fn` the named function the call stands in (its name and
//             parameter names, for wrappers), `methodParam` the parameter index that carries the method.
//   forwards  [{ offset, callee, args, kwargs }] — calls of OTHER functions whose arguments carry a path literal or a parameter of
//             their function: the candidates for a call through a WRAPPER (a function that hands a parameter on as the path or the
//             method of a client call — resolved over the whole project in clients.js). `args`/`kwargs` are pieces; capped.
//   consts    { NAME: pieces } module-level string constants (other files resolve imported names through them)
//   classes   [{ offset, name, start, end, bases?, decos?, scope?, fields? }] — class definitions (offset of the name, the range of the
//             declaration with its decorators) with the names of their base classes, the last segment of their decorators, the
//             names of the enclosing classes and functions (`scope`, dotted) and — Python — the annotated fields of the body
//   routes    [{ offset, path, method?, handler?, receiver? }] — FastAPI/Flask decorators `@recv.get("/x")`, `@recv.route("/x",
//             methods=[…])`, `@recv.websocket("/ws")` (method "WS"), also over several lines and with an EMPTY path (`""`: the
//             router's prefix alone); `recv.add_api_route("/x", handler, methods=[…])`; express-style `recv.get("/x", …, handler)`
//             on a route receiver (http.js ROUTE_RECEIVER) — the path may be a constant or a template of constants.
//
// EVALUATION — an expression → pieces `[{ lit } | { expr: true } | { param: i } | { ref: { name } }]`:
//   string literals, template strings and f-strings (their holes evaluated), `+`, Python `%` and `.format(…)`, parentheses,
//   `new URL(x)` / `x.toString()` / `x.href` / `str(x)` / `String(x)` / `encodeURIComponent(x)`, `urljoin(base, x)` (x replaces the
//   base's path), a name: a declaration of the same scope or the module before the use → its value; a parameter of the named
//   function the expression stands in → { param } (an anonymous callback in between is looked through, its own parameters are
//   unknown); an imported name → { ref } (clients.js resolves it); a call of a function of the same file whose body is one
//   `return` of an expression → that expression with the arguments put in. Everything else (members, `a || b`, other calls) is
//   unknown. Depth-capped.
import { parser as jsParser } from "@lezer/javascript";
import { parser as pyParser } from "@lezer/python";

export const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
// Fassung 8: class decorators that carry a route prefix, method decorators named after an HTTP method (`All` = any)
const CONTROLLER_DECO = /^(Controller|[A-Z]\w*Controller|Route)$/;
const DECO_VERB = { Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE", Head: "HEAD", Options: "OPTIONS", Sse: "GET", All: null };
export const ROUTE_RECEIVER =/^(app|router|server|fastify|[A-Za-z_$][\w$]*Router|[A-Za-z_$][\w$]*App)$/;
export const HELPER_NAME = /^(fetch|[A-Za-z_$]*[Ff]etch[\w$]*|api[\w$]*|[A-Za-z_$][\w$]*Api|request|http|axios|ky|get|post|put|patch|delete|del)$/;
const CLIENT_RECEIVER = /(^|_)(client|session|http|api|axios)$|Client$|Session$|Http$|Api$/i;
const PY_CLIENT_MODULE = /^(requests|httpx)$/;
const PY_CLIENT_CTOR = /^(httpx\.(Client|AsyncClient)|requests\.Session|aiohttp\.ClientSession|Client|AsyncClient|ClientSession|Session)$/;
const JS_CLIENT_CTOR = /^(axios|ky)\.(create|extend)$/;
const FORWARDS_CAP = 400;
const CONSTS_CAP = 200;
const DEPTH = 5;

const FUNCTION_NODES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunction", "MethodDeclaration", "FunctionDefinition", "LambdaExpression"]);

const COMMENT = /^(LineComment|BlockComment|Comment)$/;
function kids(n) { const out = []; for (let c = n?.firstChild; c; c = c.nextSibling) if (!COMMENT.test(c.name)) out.push(c); return out; }

let memo = { key: null, value: null };
export function factsOf(text, language, file = "") {
  const src = String(text ?? "");
  const key = `${language}\0${file}\0${src}`;
  if (memo.key === key) return memo.value;
  const value = compute(src, language, file);
  memo = { key, value };
  return value;
}

function parserFor(language, file) {
  if (language === "python") return pyParser;
  const jsx = /\.[jt]sx$/i.test(file) || (language !== "typescript" && !/\.[cm]?ts$/i.test(file));
  return jsParser.configure({ dialect: [language === "typescript" ? "ts" : "", jsx ? "jsx" : ""].filter(Boolean).join(" ") });
}

function compute(src, language, file) {
  const py = language === "python";
  let tree;
  try { tree = parserFor(language, file).parse(src); } catch { return { clients: [], forwards: [], consts: {}, routes: [], classes: [] }; }
  const text = (n) => src.slice(n.from, n.to);

  // ── Scopes: functions, their names and parameters; declarations per scope ─────────────────────────────────────────────────
  const fnInfo = new Map(); // node.from → { node, name, params: [{ name, def? }], named }
  const decls = []; // { scopeFrom, scopeTo, name, at, value }
  const scopeOf = (n) => { for (let p = n.parent; p; p = p.parent) if (FUNCTION_NODES.has(p.name)) return p; return null; };
  const infoOf = (fn) => {
    if (!fn) return null;
    if (fnInfo.has(fn.from)) return fnInfo.get(fn.from);
    const info = { node: fn, name: fnName(fn), params: paramsOf(fn) };
    fnInfo.set(fn.from, info);
    return info;
  };
  function fnName(fn) {
    const c = kids(fn);
    if (fn.name === "FunctionDeclaration" || fn.name === "FunctionDefinition") { const v = c.find((x) => x.name === "VariableDefinition" || x.name === "VariableName"); return v ? text(v) : null; }
    if (fn.name === "MethodDeclaration") { const p = c.find((x) => x.name === "PropertyDefinition" || x.name === "PrivatePropertyDefinition"); return p ? text(p) : null; }
    const parent = fn.parent;
    if (!parent) return null;
    if (parent.name === "VariableDeclaration") { let prev = fn.prevSibling; while (prev && prev.name !== "VariableDefinition") prev = prev.prevSibling; return prev ? text(prev) : null; }
    if (parent.name === "Property") { const p = kids(parent).find((x) => x.name === "PropertyDefinition"); return p ? text(p) : null; }
    if (parent.name === "PropertyDeclaration") { const p = kids(parent).find((x) => x.name === "PropertyDefinition"); return p ? text(p) : null; }
    return null;
  }
  function paramsOf(fn) {
    const c = kids(fn);
    const list = c.find((x) => x.name === "ParamList");
    if (!list) { const single = c.find((x) => x.name === "VariableDefinition"); return single && fn.name === "ArrowFunction" ? [{ name: text(single) }] : []; }
    const out = [];
    let group = [];
    const flush = () => {
      if (!group.length) return;
      const head = group.find((x) => x.name === "VariableDefinition" || x.name === "VariableName" || x.name === "ObjectPattern" || x.name === "ArrayPattern");
      const star = group.some((x) => x.name === "*" || x.name === "**" || x.name === "Spread");
      const eq = group.findIndex((x) => x.name === "Equals" || x.name === "AssignOp");
      const def = eq >= 0 ? group[eq + 1] : null;
      if (head && !(star && !head)) out.push({ name: head.name.endsWith("Pattern") ? null : text(head), ...(star ? { rest: true } : {}), ...(def ? { def } : {}) });
      else if (star && !head) out.push({ name: null, rest: true });
      group = [];
    };
    for (const x of kids(list)) { if (x.name === "(" || x.name === ")") continue; if (x.name === ",") flush(); else group.push(x); }
    flush();
    // A Python method: `self`/`cls` is not passed at the call.
    if (py && out.length && (out[0].name === "self" || out[0].name === "cls")) {
      let p = fn.parent;
      while (p && p.name !== "ClassDefinition" && !FUNCTION_NODES.has(p.name) && p.name !== "Script") p = p.parent;
      if (p?.name === "ClassDefinition") return out.slice(1);
    }
    return out;
  }
  // The named function an expression stands in, looking through anonymous callbacks (their own parameters are unknown).
  function ownerOf(n) {
    for (let fn = scopeOf(n); fn; fn = scopeOf(fn)) { const info = infoOf(fn); if (info.name) return info; }
    return null;
  }

  // Declarations (JS `const/let/var x = …`, Python `x = …`) with their scope.
  const fnRanges = [];
  // The class a node stands in (not through a function): class attributes are no module constants, `self.x()` means this class.
  const classOf = (n) => { for (let p = n.parent; p; p = p.parent) { if (p.name === "ClassDefinition" || p.name === "ClassDeclaration") return p; if (FUNCTION_NODES.has(p.name)) return null; } return null; };
  const classAround = (n) => { for (let p = n.parent; p; p = p.parent) if (p.name === "ClassDefinition" || p.name === "ClassDeclaration") return p; return null; };
  tree.iterate({
    enter(r) {
      if (FUNCTION_NODES.has(r.name)) fnRanges.push(r.node);
      if (!py && r.name === "VariableDeclaration") {
        const c = kids(r.node);
        for (let i = 0; i < c.length; i++) {
          if (c[i].name !== "VariableDefinition") continue;
          if (c[i + 1]?.name === "Equals" && c[i + 2]) decls.push({ scope: scopeOf(r.node), name: text(c[i]), at: r.from, value: c[i + 2] });
          else if (c[i + 1]?.name === "TypeAnnotation" && c[i + 2]?.name === "Equals" && c[i + 3]) decls.push({ scope: scopeOf(r.node), name: text(c[i]), at: r.from, value: c[i + 3] });
        }
      }
      if (py && r.name === "AssignStatement") {
        const c = kids(r.node);
        const op = c.findIndex((x) => x.name === "AssignOp");
        if (!scopeOf(r.node) && classOf(r.node)) return; // a class attribute
        if (op === 1 && c[0].name === "VariableName" && c[op + 1]) decls.push({ scope: scopeOf(r.node), name: text(c[0]), at: r.from, value: c[op + 1] });
        else if (c[0]?.name === "VariableName" && c[1]?.name === "TypeDef" && c[2]?.name === "AssignOp" && c[3]) decls.push({ scope: scopeOf(r.node), name: text(c[0]), at: r.from, value: c[3] });
      }
    },
  });
  const imports = importNames(tree, src, py);
  const declsByName = new Map();
  for (const x of decls) { if (!declsByName.has(x.name)) declsByName.set(x.name, []); declsByName.get(x.name).push(x); }
  // Functions by name with their class: `self.f()`/`this.f()` takes the one of the caller's class, a plain `f()` a free one.
  const fnsByName = new Map();
  for (const fn of fnRanges) { const info = infoOf(fn); if (!info.name) continue; if (!fnsByName.has(info.name)) fnsByName.set(info.name, []); fnsByName.get(info.name).push({ fn, cls: classAround(fn) }); }
  const fnFor = (name, call, member) => {
    const list = fnsByName.get(name) || [];
    const cls = member ? classAround(call) : null;
    return (list.find((x) => (member ? x.cls && cls && x.cls.from === cls.from : !x.cls)) || null)?.fn || null;
  };

  // ── Evaluation ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const E = [{ expr: true }];
  const declMemo = new Map();
  function lookup(name, at, from) {
    // A declaration in the same scope (or an enclosing one) before the use, innermost first.
    for (let scope = scopeOf(from); ; scope = scopeOf(scope)) {
      // Before the use; a module-level one also after it when the use stands in a function (it runs later).
      const d = (declsByName.get(name) || []).filter((x) => (x.scope?.from ?? -1) === (scope?.from ?? -1) && (x.at < at || (!scope && scopeOf(from)))).at(-1);
      if (d) return { decl: d };
      if (scope) {
        const info = infoOf(scope);
        const i = info.params.findIndex((p) => p.name === name);
        if (i >= 0) return info.name && ownerOf(from) === info ? { param: i } : { unknown: true };
      }
      if (!scope) break;
    }
    if (imports.has(name)) return { ref: name };
    return null;
  }
  function stringLit(n) {
    const t = text(n);
    const m = /^([rRbBuU]{0,2})("""|'''|"|'|`)([\s\S]*)\2$/.exec(t);
    if (!m) return null;
    const raw = /r/i.test(m[1]);
    return raw ? m[3] : m[3].replace(/\\(.)/g, (_, ch) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch));
  }
  function inner(n) { return kids(n).find((x) => !/^[{}()]$/.test(x.name) && x.name !== "InterpolationStart" && x.name !== "InterpolationEnd" && x.name !== "FormatSpec" && x.name !== "FormatConversion" && x.name !== "!" && x.name !== ":"); }
  function templateLike(n, d, holes) {
    // The text between the holes is literal; strip the quote marks (and a Python prefix) from the first and last literal part.
    const out = [];
    let pos = n.from;
    const head = /^[rRbBfFuU]{0,3}("""|'''|"|'|`)/.exec(text(n));
    const q = head ? head[0].length : 1;
    const tail = head ? head[1].length : 1;
    let first = true;
    const push = (from, to) => {
      let s = src.slice(from, to);
      if (first) s = s.slice(q);
      if (to === n.to) s = s.slice(0, Math.max(0, s.length - tail));
      first = false;
      if (s) out.push({ lit: py ? s.replace(/\{\{/g, "{").replace(/\}\}/g, "}") : s.replace(/\\(.)/g, "$1") });
    };
    for (const h of holes) { push(pos, h.from); const e = inner(h); out.push(...(e ? evalNode(e, d + 1) : E)); pos = h.to; }
    push(pos, n.to);
    return out;
  }
  function callArgs(argList) {
    const args = [], kw = {};
    let spread = false;
    let group = [];
    const flush = () => {
      if (!group.length) return;
      if (group.some((x) => x.name === "*" || x.name === "**" || x.name === "Spread")) spread = true;
      else if (py && group.length >= 3 && group[0].name === "VariableName" && group[1].name === "AssignOp") kw[text(group[0])] = group[2];
      else if (!spread) args.push(group[group.length - 1]);
      group = [];
    };
    for (const x of kids(argList)) { if (x.name === "(" || x.name === ")") continue; if (x.name === ",") flush(); else group.push(x); }
    flush();
    return { args, kw };
  }
  // The callee without type arguments (`request<T>(…)`) and optional chaining (`api?.get(…)`).
  function calleeNode(call) { const c = call.firstChild; return c?.name === "InstantiationExpression" ? c.firstChild : c; }
  function calleeText(call) { const c = calleeNode(call); return c ? text(c).replace(/\s+/g, "").replace(/\?\./g, ".").replace(/!\./g, ".") : ""; }
  function objProp(obj, name) {
    for (const p of kids(obj)) {
      if (p.name !== "Property") continue;
      const c = kids(p);
      if (c[0] && text(c[0]) === name) return c.length >= 3 ? c[2] : c[0]; // `{ url }` shorthand: the name itself
    }
    return null;
  }
  // Substitute call arguments into the pieces of a callee's expression.
  function substitute(pieces, params, argPieces) {
    return pieces.flatMap((p) => (p.param === undefined ? [p] : argPieces[p.param] || (params[p.param]?.def ? evalNode(params[p.param].def, DEPTH) : E)));
  }
  function argPiecesFor(info, call, d) {
    const { args, kw } = callArgs(kids(call).find((x) => x.name === "ArgList"));
    return info.params.map((p, i) => (p.rest ? null : args[i] ? evalNode(args[i], d + 1) : p.name && kw[p.name] ? evalNode(kw[p.name], d + 1) : null));
  }
  function evalNode(n, d = 0) {
    if (!n || d > DEPTH) return E;
    switch (n.name) {
      case "String": { const s = stringLit(n); return s === null ? E : [{ lit: s }]; }
      case "ContinuedString": return kids(n).flatMap((x) => evalNode(x, d + 1));
      case "TemplateString": return templateLike(n, d, kids(n).filter((x) => x.name === "Interpolation"));
      case "FormatString": return templateLike(n, d, kids(n).filter((x) => x.name === "FormatReplacement"));
      case "ParenthesizedExpression": { const e = inner(n); return e ? evalNode(e, d + 1) : E; }
      case "AwaitExpression": return E;
      case "PostfixExpression": { const k = kids(n); return k[1] && text(k[1]) === "!" ? evalNode(k[0], d + 1) : E; }
      case "BinaryExpression": {
        const [a, op, b] = kids(n);
        const o = op ? text(op) : "";
        if (o === "as" || o === "satisfies") return evalNode(a, d + 1);
        if (o === "+") {
          // A left-nested chain `a + b + c + …` flattened without spending depth on every `+`.
          const parts = [];
          let x = n;
          for (;;) { const k = kids(x); if (x.name === "BinaryExpression" && k[1] && text(k[1]) === "+") { parts.unshift(k[2]); x = k[0]; } else { parts.unshift(x); break; } }
          return parts.flatMap((p) => evalNode(p, d + 1));
        }
        if (o === "%" && py) { const left = evalNode(a, d + 1); return left.flatMap((p) => (p.lit ? splitHoles(p.lit, /%[-#0 +]*\d*(?:\.\d+)?[sdifr]/g) : [p])); }
        return E;
      }
      case "PropertyDefinition": // `{ method }` shorthand
      case "VariableName": {
        const name = text(n);
        const hit = lookup(name, n.from, n);
        if (!hit) return E;
        if (hit.decl) {
          if (d > DEPTH - 1) return E;
          const k = hit.decl.value.from;
          if (!declMemo.has(k)) { declMemo.set(k, E); declMemo.set(k, named(evalNode(hit.decl.value, 1))); } // a cycle ends unknown
          return declMemo.get(k);
        }
        if (hit.param !== undefined) return [{ param: hit.param }];
        if (hit.ref) return [{ ref: { name: hit.ref } }];
        return E;
      }
      case "NewExpression": {
        const c = kids(n);
        if (c[1] && text(c[1]) === "URL") { const al = c.find((x) => x.name === "ArgList"); const { args } = al ? callArgs(al) : { args: [] }; return args[0] ? evalNode(args[0], d + 1) : E; }
        return E;
      }
      case "MemberExpression": {
        const c = kids(n);
        const prop = c.at(-1);
        if (prop && text(prop) === "href") return evalNode(c[0], d + 1);
        return E;
      }
      case "CallExpression": {
        const callee = calleeNode(n);
        const al = kids(n).find((x) => x.name === "ArgList");
        if (!callee || !al) return E;
        const { args } = callArgs(al);
        if (callee.name === "MemberExpression") {
          const c = kids(callee);
          const prop = text(c.at(-1));
          if (prop === "toString" && !args.length) return evalNode(c[0], d + 1);
          if (prop === "format" && py) { let i = 0; const left = evalNode(c[0], d + 1); return left.flatMap((p) => (p.lit ? splitHoles(p.lit, /\{[^{}]*\}/g, () => (args[i] ? evalNode(args[i++], d + 1) : E)) : [p])); }
          const own = (c[0].name === "self" || c[0].name === "this" || text(c[0]) === "self") ? fnFor(prop, n, true) : null;
          if (own) return returnOf(own, n, d);
          return E;
        }
        const name = text(callee);
        if (/^(str|String|encodeURIComponent|quote|quote_plus)$/.test(name) && args[0]) { const v = evalNode(args[0], d + 1); return v.length === 1 && (v[0].lit !== undefined || v[0].param !== undefined) ? v : E; }
        if (/^(urljoin|urllib\.parse\.urljoin)$/.test(name) && args[1]) { const v = evalNode(args[1], d + 1); return v[0]?.lit?.startsWith("/") ? [{ expr: true }, ...v] : E; }
        const free = callee.name === "VariableName" ? fnFor(name, n, false) : null;
        if (free) return returnOf(free, n, d);
        return E;
      }
      default: return E;
    }
  }
  // A value that came through a NAME: its leading text is a base URL (a proxy prefix, a service address) — pathOfPieces sets `base`.
  function named(pieces) { return pieces.map((p, i) => (i === 0 && p.lit !== undefined ? { ...p, named: true } : p)); }
  function splitHoles(s, re, fill = () => E) {
    const out = [];
    let last = 0;
    for (const m of s.matchAll(re)) { if (m.index > last) out.push({ lit: s.slice(last, m.index) }); out.push(...fill()); last = m.index + m[0].length; }
    if (last < s.length) out.push({ lit: s.slice(last) });
    return out;
  }
  // A function of the file whose body is ONE `return <expr>` (a docstring before it allowed) → that expression, arguments put in.
  function returnOf(fn, call, d) {
    if (d > DEPTH - 1) return E;
    const info = infoOf(fn);
    let body = kids(fn).find((x) => x.name === "Block" || x.name === "Body");
    let expr = null;
    if (!body) { const c = kids(fn); const arrow = c.findIndex((x) => x.name === "Arrow"); expr = arrow >= 0 ? c[arrow + 1] : null; }
    else {
      const stmts = kids(body).filter((x) => !/^[{}:]$/.test(x.name) && x.name !== "LineComment" && x.name !== "BlockComment" && x.name !== "Comment");
      const rest = py && stmts[0]?.name === "ExpressionStatement" && stmts[0].firstChild?.name === "String" ? stmts.slice(1) : stmts;
      if (rest.length === 1 && rest[0].name === "ReturnStatement") expr = kids(rest[0]).find((x) => x.name !== "return" && x.name !== ";");
    }
    if (!expr) return E;
    const inside = evalNode(expr, d + 1);
    if (!inside.some((p) => p.lit)) return E;
    return substitute(inside, info.params, argPiecesFor(info, call, d));
  }

  // ── Clients ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  // Names bound to a client object: JS `const api = axios.create({ baseURL })`, Python `x = httpx.AsyncClient(base_url=…)`,
  // `self.x = …`, `with … as x`. → name → { base }
  const bound = new Map();
  tree.iterate({
    enter(r) {
      if (r.name !== "CallExpression") return;
      const callee = calleeText(r.node);
      const ctor = py ? PY_CLIENT_CTOR.test(callee) : JS_CLIENT_CTOR.test(callee);
      if (!ctor) return;
      const al = kids(r.node).find((x) => x.name === "ArgList");
      const argsText = al ? text(al) : "";
      const base = py ? /\bbase_url\s*=/.test(argsText) : /\b(baseURL|prefixUrl)\s*:/.test(argsText);
      let name = null;
      const p = r.node.parent;
      if (p?.name === "VariableDeclaration") { let prev = r.node.prevSibling; while (prev && prev.name !== "VariableDefinition") prev = prev.prevSibling; name = prev ? text(prev) : null; }
      else if (p?.name === "AssignStatement") name = text(p.firstChild).replace(/^self\./, "");
      else if (p?.name === "WithStatement" || p?.name === "WithItem") { let next = r.node.nextSibling; while (next && next.name !== "VariableName") next = next.nextSibling; name = next ? text(next) : null; }
      else if (p?.name === "AwaitExpression" && p.parent?.name === "AssignStatement") name = text(p.parent.firstChild).replace(/^self\./, "");
      if (name) bound.set(name, { base });
    },
  });

  const clients = [], forwards = [], routes = [];
  const hasPath = (pieces) => pieces.some((p) => p.lit !== undefined && (/^\/|^https?:\/\//i.test(p.lit) || p.lit.includes("/")));
  const hasParam = (pieces) => pieces.some((p) => p.param !== undefined);
  const methodOf = (pieces) => (pieces.length === 1 && pieces[0].lit && /^[A-Za-z]+$/.test(pieces[0].lit) ? pieces[0].lit.toUpperCase() : null);
  const methodParamOf = (pieces) => (pieces.length === 1 && pieces[0].param !== undefined ? pieces[0].param : null);
  function emit(call, urlNode, method, methodNode, base) {
    const pieces = evalNode(urlNode);
    const owner = ownerOf(call);
    const mp = methodNode ? evalNode(methodNode) : null;
    const m = method || (mp ? methodOf(mp) : null);
    const methodParam = mp && owner ? methodParamOf(mp) : null;
    if (!hasPath(pieces) && !hasParam(pieces) && !pieces.some((p) => p.ref)) return;
    clients.push({
      offset: call.from, pieces, ...(m ? { method: m === "DEL" ? "DELETE" : m } : {}), ...(methodParam !== null ? { methodParam } : {}), ...(base ? { base: true } : {}),
      ...(owner ? { fn: { name: owner.name, at: owner.node.from, params: owner.params.map((p) => ({ name: p.name, ...(p.rest ? { rest: true } : {}), ...(p.def ? { def: evalNode(p.def) } : {}) })) } } : {}),
    });
  }
  const isRouteDecl = (recv, method, args) => ROUTE_RECEIVER.test(recv) && [...HTTP_METHODS, "all"].includes(method) && args.length > 1;

  tree.iterate({
    enter(r) {
      if (r.name === "Decorator" && py) { pyDecoratorRoute(r.node); return; }
      if (r.name !== "CallExpression") return;
      const call = r.node;
      const callee = call.firstChild;
      const al = kids(call).find((x) => x.name === "ArgList");
      if (!callee || !al) return;
      const { args, kw } = callArgs(al);
      const parts = calleeText(call).split(".");
      const last = parts.at(-1);
      const recv = parts.length > 1 ? parts.at(-2) : null;
      const recvFull = parts.slice(0, -1).join(".").replace(/^(self|this)\./, "");
      let handled = false;
      if (py) {
        if (last === "add_api_route" && args[0]) { pyAddRoute(call, recvFull, args, kw); return; }
        const isClient = recv && (PY_CLIENT_MODULE.test(parts.slice(0, -1).join(".")) || bound.has(recvFull) || bound.has(recv) || CLIENT_RECEIVER.test(recv));
        if (isClient) {
          const b = bound.get(recvFull) || bound.get(recv);
          if (HTTP_METHODS.includes(last)) { const u = kw.url || args[0]; if (u) { emit(call, u, last.toUpperCase(), null, Boolean(b?.base) || !PY_CLIENT_MODULE.test(parts.slice(0, -1).join("."))); handled = true; } }
          else if (last === "request" || last === "stream") { const u = kw.url || args[1]; const mNode = kw.method || args[0]; if (u) { emit(call, u, null, mNode, Boolean(b?.base) || !PY_CLIENT_MODULE.test(parts.slice(0, -1).join("."))); handled = true; } }
        }
      } else {
        const fullCallee = parts.join(".");
        const isFetch = fullCallee === "fetch" || fullCallee === "window.fetch" || fullCallee === "globalThis.fetch";
        if (recv && isRouteDecl(recv, last, args)) { jsRoute(call, recv, last, args); return; }
        // Fassung 8: a chain (`app.get("/a", f).post("/b", g)`, Hono, Fastify) — the receiver is the chain's root
        if (callee.name === "MemberExpression" && callee.firstChild?.name === "CallExpression") {
          let root = callee.firstChild;
          for (let i = 0; i < 20 && root && root.name !== "VariableName"; i++) root = root.name === "CallExpression" || root.name === "MemberExpression" ? root.firstChild : null;
          const r0 = root?.name === "VariableName" ? text(root) : null;
          if (r0 && isRouteDecl(r0, last, args)) { jsRoute(call, r0, last, args); return; }
        }
        const b = recv ? bound.get(recv) : null;
        const helperRecv = recv && (HELPER_NAME.test(recv) || CLIENT_RECEIVER.test(recv) || b);
        const opts = args[1]?.name === "ObjectExpression" ? args[1] : null;
        if ((last === "request" && helperRecv) || (!recv && /^(axios|ky)$/.test(last))) {
          const o = args[0]?.name === "ObjectExpression" ? args[0] : null;
          if (o) { const u = objProp(o, "url"); if (u) { emit(call, u, null, objProp(o, "method"), Boolean(b?.base)); handled = true; } }
        }
        if (!handled && (isFetch || (!recv && HELPER_NAME.test(last)) || (helperRecv && HTTP_METHODS.concat(["del"]).includes(last)) || (recv && HELPER_NAME.test(last) && !HTTP_METHODS.includes(last) && last !== "request"))) {
          if (args[0]) {
            const m = HTTP_METHODS.includes(last) ? last.toUpperCase() : last === "del" ? "DELETE" : null;
            const mNode = opts ? objProp(opts, "method") : null;
            const pieces0 = evalNode(args[0]);
            const plain = isFetch && args.length === 1 ? "GET" : null;
            if (hasPath(pieces0) || hasParam(pieces0) || pieces0.some((p) => p.ref)) {
              emit(call, args[0], m || (mNode ? null : plain), mNode, Boolean(b?.base));
              // A helper recognised by its NAME only may be a wrapper of the project: forward it too (clients.js prefers the wrapper).
              const known = isFetch || /^(axios|ky)$/.test(recv || last) || b;
              if (known) handled = true; else clients.at(-1).guess = true;
            }
          }
        }
      }
      if (handled || forwards.length >= FORWARDS_CAP) return;
      // A forward: a call of another function with a path literal or a parameter among its arguments.
      const ap = args.map((a) => evalNode(a));
      const kp = Object.fromEntries(Object.entries(kw).map(([k, v]) => [k, evalNode(v)]));
      const all = [...ap, ...Object.values(kp)];
      if (!all.some((p) => hasPath(p) || hasParam(p) || p.some((x) => x.ref))) return;
      const owner = ownerOf(call);
      forwards.push({
        offset: call.from, callee: last, ...(recv ? { recv: parts.slice(0, -1).join(".") } : {}), args: ap, ...(Object.keys(kp).length ? { kwargs: kp } : {}),
        ...(owner ? { fn: { name: owner.name, at: owner.node.from, params: owner.params.map((p) => ({ name: p.name, ...(p.rest ? { rest: true } : {}), ...(p.def ? { def: evalNode(p.def) } : {}) })) } } : {}),
      });
    },
  });

  // ── Routes ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  function routePath(node) {
    const pieces = evalNode(node);
    if (!pieces.length || pieces.some((p) => p.lit === undefined)) return null;
    const s = pieces.map((p) => p.lit).join("");
    return s === "" || s.startsWith("/") ? s : null;
  }
  function methodsList(node) {
    if (!node) return null;
    const out = [];
    for (const x of kids(node)) if (x.name === "String") { const s = stringLit(x); if (s && /^[A-Za-z]+$/.test(s)) out.push(s.toUpperCase()); }
    return out.length ? out : null;
  }
  function pyDecoratorRoute(dec) {
    const c = kids(dec);
    const names = c.filter((x) => x.name === "VariableName").map(text);
    const al = c.find((x) => x.name === "ArgList");
    if (names.length < 2 || !al) return;
    const verb = names.at(-1);
    if (![...HTTP_METHODS, "route", "api_route", "websocket"].includes(verb)) return;
    const { args, kw } = callArgs(al);
    const pnode = args[0] || kw.path || kw.rule;
    if (!pnode) return;
    const path = routePath(pnode);
    if (path === null) return;
    let methods = verb === "route" || verb === "api_route" ? null : verb === "websocket" ? ["WS"] : [verb.toUpperCase()];
    const ms = methodsList(kw.methods);
    if (ms) methods = ms;
    const fn = kids(dec.parent).find((x) => x.name === "FunctionDefinition");
    const handler = fn ? infoOf(fn).name : null;
    const receiver = names.slice(0, -1).join(".");
    for (const method of methods || [null]) routes.push({ offset: dec.from, path, ...(method ? { method } : {}), ...(handler ? { handler } : {}), receiver });
  }
  function pyAddRoute(call, receiver, args, kw) {
    const path = routePath(args[0]);
    if (path === null) return;
    const h = args[1] || kw.endpoint || kw.view_func;
    const handler = h?.name === "VariableName" ? text(h) : null;
    for (const method of methodsList(kw.methods) || [null]) routes.push({ offset: call.from, path, ...(method ? { method } : {}), ...(handler ? { handler } : {}), receiver });
  }
  function jsRoute(call, receiver, verb, args) {
    const path = routePath(args[0]);
    if (!path) return;
    const lastArg = args.at(-1);
    const handler = lastArg?.name === "VariableName" ? text(lastArg) : null;
    const argList = kids(call).find((k) => k.name === "ArgList");
    // `argsAt`: the call's own argument list — in a chain (`app.get(…).post(…)`) every call starts at the same offset
    routes.push({ offset: call.from, path, ...(verb === "all" ? {} : { method: verb.toUpperCase() }), ...(handler ? { handler } : {}), receiver, ...(argList ? { argsAt: argList.from } : {}) });
  }

  // ── Fassung 8: decorator routes of a controller class (NestJS, routing-controllers, tsoa) ──────────────────────────────────
  // `@Controller("users")` (or `…Controller`, `@Route`) on the class gives the prefix, `@Get(":id")` & co. on a method the route:
  // GET /users/:id, handler `Class.method`. `decorated: true` — mounts.js puts an app's `setGlobalPrefix("api")` in front.
  if (!py) {
    const prefixes = new Map();
    for (const m of src.matchAll(/((?:@[A-Za-z_$][\w$]*(?:\((?:[^()]|\([^()]*\))*\))?\s*)+)(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g)) {
      for (const d of m[1].matchAll(/@([A-Za-z_$][\w$]*)(?:\(((?:[^()]|\([^()]*\))*)\))?/g)) {
        if (!CONTROLLER_DECO.test(d[1])) continue;
        const a = String(d[2] || "").trim();
        prefixes.set(m[2], /^(["'`])([^"'`]*)\1/.exec(a)?.[2] ?? /\bpath\s*:\s*(["'`])([^"'`]*)\1/.exec(a)?.[2] ?? "");
      }
    }
    if (prefixes.size) {
      tree.iterate({
        enter(r) {
          if (r.name !== "MethodDeclaration") return;
          const md = r.node;
          const body = md.parent;
          if (body?.name !== "ClassBody") return;
          const cn = kids(body.parent).find((k) => k.name === "VariableDefinition");
          const cls = cn ? text(cn) : null;
          if (!cls || !prefixes.has(cls)) return;
          const ks = kids(md);
          const mn = ks.find((k) => k.name === "PropertyDefinition");
          if (!mn) return;
          for (const d of ks.filter((k) => k.name === "Decorator")) {
            const call = kids(d).find((k) => k.name === "CallExpression");
            const id = call ? call.firstChild : kids(d).find((k) => k.name === "VariableName");
            const verb = id?.name === "VariableName" ? text(id) : "";
            if (!Object.hasOwn(DECO_VERB, verb)) continue;
            const al = call ? kids(call).find((k) => k.name === "ArgList") : null;
            const a0 = al ? callArgs(al).args[0] : null;
            const sub = a0?.name === "String" ? text(a0).slice(1, -1) : "";
            const path = `/${[prefixes.get(cls), sub].flatMap((s) => s.split("/")).filter(Boolean).join("/")}`;
            const method = DECO_VERB[verb];
            routes.push({ offset: d.from, path, ...(method ? { method } : {}), handler: `${cls}.${text(mn)}`, decorated: true });
          }
        },
      });
    }
  }

  // ── Module constants ────────────────────────────────────────────────────────────────────────────────────────────────────
  const consts = {};
  let kept = 0;
  for (const d of decls) {
    if (d.scope || kept >= CONSTS_CAP) continue;
    const v = evalNode(d.value);
    // Only what can be part of a URL path (a "/" or a scheme) — not every string of an i18n table.
    if (v.some((p) => typeof p.lit === "string" && /\/|^https?:/i.test(p.lit)) && !v.some((p) => p.param !== undefined)) { consts[d.name] = v; kept++; }
  }
  // ── Classes: name and base classes (graph.js resolves a call of a class to its constructor, also an inherited one) ──────
  // Spec 2026-12-16 (IK1): also the declaration's range (decorators included), the enclosing names, the class decorators and —
  // Python — the annotated fields of the body (not `ClassVar`), the parameters of a generated constructor
  const classes = [];
  tree.iterate({
    enter(r) {
      if (r.name !== "ClassDefinition" && r.name !== "ClassDeclaration") return;
      const c = kids(r.node);
      const nameNode = c.find((x) => x.name === "VariableName" || x.name === "VariableDefinition");
      if (!nameNode) return;
      const bases = [];
      if (py) { const al = c.find((x) => x.name === "ArgList"); for (const b of al ? callArgs(al).args : []) if (b.name === "VariableName" || b.name === "MemberExpression") bases.push(text(b).split(".").at(-1)); }
      else { const ext = c.findIndex((x) => x.name === "extends"); const b = ext >= 0 ? c[ext + 1] : null; if (b && (b.name === "VariableName" || b.name === "MemberExpression")) bases.push(text(b).split(".").at(-1)); }
      const holder = r.node.parent?.name === "DecoratedStatement" ? r.node.parent : null;
      const decos = [];
      for (const d of [...(holder ? kids(holder) : []), ...c].filter((x) => x.name === "Decorator")) {
        const parts = kids(d).filter((k) => k.name === "VariableName" || k.name === "PropertyName" || k.name === "MemberExpression" || k.name === "CallExpression");
        const head = parts[0]?.name === "CallExpression" ? parts[0].firstChild : parts.at(-1);
        const name = head ? text(head).replace(/\s+/g, "").split("(")[0].split(".").at(-1) : null;
        if (name) decos.push(name);
      }
      const scope = [];
      for (let p = (holder || r.node).parent; p; p = p.parent) {
        if (p.name !== "ClassDefinition" && p.name !== "ClassDeclaration" && p.name !== "FunctionDefinition" && p.name !== "FunctionDeclaration" && p.name !== "MethodDeclaration") continue;
        const n = kids(p).find((x) => x.name === "VariableName" || x.name === "VariableDefinition" || x.name === "PropertyDefinition");
        if (n) scope.unshift(text(n));
      }
      const fields = [];
      const body = py ? c.find((x) => x.name === "Body") : null;
      for (const st of body ? kids(body) : []) {
        if (st.name !== "AssignStatement") continue;
        const sk = kids(st);
        const td = sk[1]?.name === "TypeDef" ? sk[1] : null;
        // attrs without annotations: `x = attr.ib()` / `attrib()`
        const attrib = !td && sk[1]?.name === "AssignOp" && sk[2]?.name === "CallExpression" && /(^|\.)(ib|attrib)$/.test(text(sk[2].firstChild).replace(/\s+/g, ""));
        if (sk[0]?.name !== "VariableName" || (!td && !attrib) || (td && /^:\s*(typing\.)?ClassVar\b/.test(text(td)))) continue;
        if (fields.length < 60) fields.push(text(sk[0]));
      }
      classes.push({
        name: text(nameNode), offset: nameNode.from, start: (holder || r.node).from, end: r.node.from + text(r.node).trimEnd().length, ...(bases.length ? { bases } : {}),
        ...(decos.length ? { decos } : {}), ...(scope.length ? { scope: scope.join(".") } : {}), ...(fields.length ? { fields } : {}),
      });
    },
  });
  return { clients: clients.sort((a, b) => a.offset - b.offset), forwards, consts, routes: routes.sort((a, b) => a.offset - b.offset), classes };
}

// The names a file imports (resolved over the project in clients.js through mounts.js's import facts).
function importNames(tree, src, py) {
  const out = new Set();
  tree.iterate({
    enter(r) {
      if (py && r.name === "ImportStatement") {
        const c = kids(r.node);
        const from = c.findIndex((x) => x.name === "import");
        if (c[0]?.name !== "from") return;
        for (let i = from + 1; i < c.length; i++) {
          if (c[i].name !== "VariableName") continue;
          if (c[i + 1]?.name === "as") { out.add(src.slice(c[i + 2].from, c[i + 2].to)); i += 2; } else out.add(src.slice(c[i].from, c[i].to));
        }
        return false;
      }
      if (!py && r.name === "ImportDeclaration") {
        const walk = (n) => { for (let x = n.firstChild; x; x = x.nextSibling) { if (x.name === "VariableDefinition") out.add(src.slice(x.from, x.to)); else walk(x); } };
        walk(r.node);
        return false;
      }
      return undefined;
    },
  });
  return out;
}

/** Pieces → `{ path, base?, alt? }` or null: a non-literal part becomes "*"; a leading unknown part is a base URL; a leading constant
 *  (a name's value) gives the full path as a base and the part after the constant as `alt` (matched when the full one meets no
 *  route); an absolute URL keeps its path; query and fragment are cut; a path of wildcards alone is none. */
export function pathOfPieces(pieces) {
  let list = (pieces || []).map((p) => (p.lit !== undefined ? { lit: p.lit, ...(p.named ? { named: true } : {}) } : { expr: true })).filter((p) => p.expr || p.lit);
  if (!list.length) return null;
  let base = false;
  // A constant in front may be a base URL (a proxy prefix, a service address) whose text the server does not see: the full text is
  // the path (it may still sit behind a base), the rest after the constant an ALTERNATIVE for when the full one meets no route.
  if (list[0].named) {
    const rest = list.slice(1);
    const alt = rest.length && rest.some((p) => p.lit && p.lit.split("/").some(Boolean)) ? pathOfPieces([{ expr: true }, ...rest]) : null;
    const whole = pathOfPieces(list.map((p) => (p.lit !== undefined ? { lit: p.lit } : p)));
    if (!whole) return alt ? { ...alt } : null;
    return { ...whole, base: true, ...(alt && alt.path !== whole.path ? { alt: alt.path } : {}) };
  }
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
  const joined = list.map((p) => (p.expr ? "\u0000" : p.lit)).join("").split(/[?#]/)[0];
  const segs = joined.split("/").filter(Boolean).map((s) => (s.includes("\u0000") ? "*" : s));
  if (!segs.some((s) => s !== "*")) return null;
  return { path: `/${segs.join("/")}`, ...(base ? { base: true } : {}) };
}
