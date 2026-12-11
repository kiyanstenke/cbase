// The STRUCTURE facts of one file from its syntax tree (Lezer) — pure. What a language server's outline and call hierarchy do not
// say, but the entry-points view needs (spec "Codekarte", Fassung 7): which bindings are functions, what runs at module level, what
// a framework or an agent calls.
//
// structureOf(text, language, file?) → {
//   fnBindings  [{ name, offset }] JS/TS: `const x = <function>` — an arrow or function expression, OR a call that RETURNS a function
//               it is handed: a wrapper of FN_WRAPPERS (`forwardRef`, `memo`, `useCallback`, …), any `with<Upper>…(fn)` and, for an
//               exported HTTP verb (`export const GET = wrap(async …)`) or a PascalCase component, any call whose argument is a
//               function. Value-returning calls (`useMemo`, `list.filter(…)`, timers) are not. The misparse of a generic arrow
//               in TSX (`async <T,>(…) =>` reads as a call of `async`) counts as an arrow.
//   aliases     { exported: local } JS/TS: `export const GET = forward;`, `export { handler as GET }` — a name that IS another
//   moduleCalls [{ offset, name }] calls of a bare name outside every function body (module and class level: they run on import)
//   hooks       [{ offset, name, how }] functions a framework calls: Python `@x.middleware(…)`, `@x.exception_handler(…)`,
//               `lifespan=f`, `Depends(f)` outside a function, `x.add_exception_handler(E, f)`, `x.add_event_handler("…", f)`;
//               JS `app.use(f)` / `router.use(f)` with a bare name
//   tools       [{ offset, name, how }] functions an agent framework hands to a language model: `tools=[f, …]` / `tools: [f, …]`,
//               `@tool`, `@function_tool`, `@x.tool(…)`
//   decorated   [{ offset, fn, deco, cls? }] Python: every decorated `def` with the last segment of its decorator (graph.js matches it
//               against the project's REGISTRY decorators)
//   registries  [name] Python: decorators that register the function they are given — hand it to a call and return it unchanged
//               (`def reg(fn): REG.append(fn); return fn`, `self.declare(fn, …); return fn`), also the factory around such an
//               inner decorator — the functions decorated with them are tools
//   selfRefs    [{ offset, name }] `self.m` / `cls.m` / `this.m` handed on as an argument (a method passed as a callback)
//   implicit    [{ cls, name }] Python methods the language calls itself: dunders (not the constructors), validators, properties
//   lineCount   the number of lines (the module level of a file reaches to its end)
//   defaultFn   name JS/TS: the default export when it names a function (`export default function Page`, `export default Page`)
// }
import { parser as jsParser } from "@lezer/javascript";
import { parser as pyParser } from "@lezer/python";

const FN = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunction", "MethodDeclaration", "FunctionDefinition", "LambdaExpression"]);
const COMMENT = /^(LineComment|BlockComment|Comment)$/;
const kids = (n) => { const out = []; for (let c = n?.firstChild; c; c = c.nextSibling) if (!COMMENT.test(c.name)) out.push(c); return out; };
export const FN_WRAPPERS = /^(forwardRef|memo|useCallback|observer|debounce|throttle|once|cache|unstable_cache|lazyFn|handler|createHandler|defineEventHandler|eventHandler|withRouter|connect)$/;
const VALUE_CALLS = /^(useMemo|useState|useRef|useEffect|useLayoutEffect|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|map|filter|find|findIndex|some|every|reduce|forEach|flatMap|sort|then|catch|finally|Promise|all|race)$/;
const HTTP_VERB = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const CTOR = /^__(init|new|post_init)__$/;
const IMPLICIT_DECO = /^(field_validator|model_validator|validator|root_validator|computed_field|model_serializer|field_serializer|property|cached_property|setter|getter|deleter)$/;
const TOOL_DECO = /^(tool|function_tool)$/;
const CAP = 400;
// the usual names of the inner function of a decorator factory — never the name a decorator is used by
const GENERIC_INNER = /^(decorator|deco|wrapper|wrapped|inner|wrap|_decorator|_wrapper|_inner)$/;

function parserFor(language, file) {
  if (language === "python") return pyParser;
  const jsx = /\.[jt]sx$/i.test(file) || (language !== "typescript" && !/\.[cm]?ts$/i.test(file));
  return jsParser.configure({ dialect: [language === "typescript" ? "ts" : "", jsx ? "jsx" : ""].filter(Boolean).join(" ") });
}

let memo = { key: null, value: null };
export function structureOf(text, language, file = "") {
  const src = String(text ?? "");
  const key = `${language}\0${file}\0${src}`;
  if (memo.key === key) return memo.value;
  let value;
  try { value = compute(src, language, file); } catch { value = empty(); }
  memo = { key, value };
  return value;
}
const empty = () => ({ lineCount: 0, fnBindings: [], aliases: {}, moduleCalls: [], hooks: [], tools: [], decorated: [], registries: [], selfRefs: [], implicit: [], defaultFn: null });

function compute(src, language, file) {
  const py = language === "python";
  const tree = parserFor(language, file).parse(src);
  const text = (n) => src.slice(n.from, n.to);
  const out = empty();
  out.lineCount = src.split("\n").length;
  const push = (list, item) => { if (list.length < CAP) list.push(item); };
  const insideFn = (n) => { for (let p = n.parent; p; p = p.parent) if (FN.has(p.name)) return p; return null; };
  // the last segment of a callee or decorator expression (`a.b.c` → c, `f<T>` → f)
  const lastName = (n) => {
    if (!n) return null;
    if (n.name === "InstantiationExpression") return lastName(n.firstChild);
    if (n.name === "VariableName") return text(n);
    if (n.name === "MemberExpression") { const p = kids(n).filter((k) => k.name === "PropertyName" || k.name === "VariableName").at(-1); return p ? text(p) : null; }
    return null;
  };
  const isFnNode = (n) => n && (n.name === "ArrowFunction" || n.name === "FunctionExpression" || n.name === "LambdaExpression");
  const argsOf = (call) => kids(kids(call).find((k) => k.name === "ArgList")).filter((k) => !/^[(),]$/.test(k.name));
  // Python keyword arguments: `name = value` inside an ArgList
  const kwargs = (argList) => {
    const ks = kids(argList); const res = [];
    for (let i = 0; i + 2 < ks.length; i++) if (ks[i].name === "VariableName" && ks[i + 1].name === "AssignOp") res.push({ key: text(ks[i]), value: ks[i + 2] });
    return res;
  };
  const bareNames = (list) => kids(list).filter((k) => k.name === "VariableName");

  tree.iterate({
    enter(ref) {
      const n = ref.node;
      // ── JS/TS bindings, aliases, default export ─────────────────────────────────────────────────────────────────────────────
      if (!py && n.name === "VariableDeclaration") {
        const ks = kids(n);
        for (let i = 0; i < ks.length; i++) {
          if (ks[i].name !== "VariableDefinition") continue;
          const name = text(ks[i]);
          let j = i + 1; while (j < ks.length && ks[j].name === "TypeAnnotation") j++;
          if (ks[j]?.name !== "Equals") continue;
          const v = ks[j + 1];
          if (!v) continue;
          const exported = n.parent?.name === "ExportDeclaration";
          if (isFnNode(v)) { push(out.fnBindings, { name, offset: ks[i].from }); continue; }
          if (v.name === "VariableName" && exported) { out.aliases[name] = text(v); continue; }
          if (v.name !== "CallExpression") continue;
          const callee = v.firstChild;
          // `async <T,>(…) => …` misread as a call of `async`
          if (callee?.name === "InstantiationExpression" && text(callee.firstChild) === "async") { push(out.fnBindings, { name, offset: ks[i].from }); continue; }
          const w = lastName(callee);
          if (!w || VALUE_CALLS.test(w)) continue;
          const fnArg = argsOf(v).some(isFnNode);
          if (!fnArg) continue;
          if (FN_WRAPPERS.test(w) || /^with[A-Z]/.test(w) || (exported && HTTP_VERB.test(name)) || /^[A-Z][A-Za-z0-9]*$/.test(name)) push(out.fnBindings, { name, offset: ks[i].from });
        }
      }
      if (!py && n.name === "ExportGroup") {
        const ks = kids(n);
        for (let i = 0; i + 2 < ks.length; i++) if (ks[i].name === "VariableName" && ks[i + 1].name === "as" && ks[i + 2].name === "VariableName") out.aliases[text(ks[i + 2])] = text(ks[i]);
      }
      if (!py && n.name === "ExportDeclaration" && kids(n).some((k) => k.name === "default")) {
        const d = kids(n).find((k) => k.name !== "export" && k.name !== "default");
        if (d?.name === "FunctionDeclaration") { const v = kids(d).find((k) => k.name === "VariableDefinition"); if (v) out.defaultFn = text(v); }
        else if (d?.name === "VariableName") out.defaultFn = text(d);
      }
      // ── calls: module level, hooks, tools, method references ───────────────────────────────────────────────────────────────
      if (n.name === "CallExpression" || n.name === "NewExpression") {
        const callee = n.name === "NewExpression" ? kids(n).find((k) => k.name !== "new") : n.firstChild;
        const name = lastName(callee);
        const fn = insideFn(n);
        if (!fn && n.name === "CallExpression" && callee?.name === "VariableName") push(out.moduleCalls, { offset: callee.from, name });
        const argList = kids(n).find((k) => k.name === "ArgList");
        const args = argsOf(n);
        if (py) {
          for (const kw of kwargs(argList)) {
            if (kw.key === "lifespan" && kw.value.name === "VariableName") push(out.hooks, { offset: kw.value.from, name: text(kw.value), how: "lifespan" });
            if (kw.key === "tools" && kw.value.name === "ArrayExpression") for (const v of bareNames(kw.value)) push(out.tools, { offset: v.from, name: text(v), how: "tools" });
          }
          if (name === "Depends" && !fn && args[0]?.name === "VariableName") push(out.hooks, { offset: args[0].from, name: text(args[0]), how: "dependency" });
          if ((name === "add_exception_handler" || name === "add_event_handler") && args[1]?.name === "VariableName") push(out.hooks, { offset: args[1].from, name: text(args[1]), how: name === "add_exception_handler" ? "exception_handler" : "event" });
        } else {
          if (name === "use" && callee?.name === "MemberExpression") for (const a of args) if (a.name === "VariableName") push(out.hooks, { offset: a.from, name: text(a), how: "middleware" });
          for (const a of args) if (a.name === "ObjectExpression") {
            for (const p of kids(a).filter((k) => k.name === "Property")) {
              const pk = kids(p);
              if (pk[0] && text(pk[0]) === "tools" && pk.at(-1)?.name === "ArrayExpression") for (const v of bareNames(pk.at(-1))) push(out.tools, { offset: v.from, name: text(v), how: "tools" });
            }
          }
        }
        // `self.m` / `cls.m` / `this.m` handed on
        for (const a of args) {
          const cand = py && a.name === "VariableName" ? null : a;
          if (cand?.name !== "MemberExpression") continue;
          const mk = kids(cand);
          const head = mk[0], prop = mk.at(-1);
          if (mk.length === 3 && head && prop && /^(self|cls|this)$/.test(text(head)) && /^(PropertyName|VariableName)$/.test(prop.name)) push(out.selfRefs, { offset: prop.from, name: text(prop) });
        }
      }
      // ── Python decorators, registries, implicit members ────────────────────────────────────────────────────────────────────
      if (py && n.name === "DecoratedStatement") {
        const def = kids(n).find((k) => k.name === "FunctionDefinition");
        const fnName = def ? text(kids(def).find((k) => k.name === "VariableName") || def) : null;
        if (!fnName) return;
        const clsName = n.parent?.name === "Body" && n.parent.parent?.name === "ClassDefinition" ? kids(n.parent.parent).find((k) => k.name === "VariableName") : null;
        const cls = clsName ? text(clsName) : null;
        for (const d of kids(n).filter((k) => k.name === "Decorator")) {
          const parts = kids(d).filter((k) => k.name === "VariableName" || k.name === "PropertyName").map(text);
          const deco = parts.at(-1);
          if (!deco) continue;
          push(out.decorated, { offset: def.from, fn: fnName, deco, ...(cls ? { cls } : {}) });
          if (deco === "middleware" && parts.length > 1) push(out.hooks, { offset: d.from, name: fnName, how: "middleware" });
          else if (deco === "exception_handler" && parts.length > 1) push(out.hooks, { offset: d.from, name: fnName, how: "exception_handler" });
          else if (TOOL_DECO.test(deco)) push(out.tools, { offset: d.from, name: fnName, how: `@${parts.join(".")}` });
          if (cls && IMPLICIT_DECO.test(deco)) push(out.implicit, { cls, name: fnName });
        }
      }
      if (py && n.name === "FunctionDefinition") {
        const name = text(kids(n).find((k) => k.name === "VariableName") || n);
        const body = n.parent?.name === "Body" ? n.parent : n.parent?.name === "DecoratedStatement" ? n.parent.parent : null;
        if (body?.name === "Body" && body.parent?.name === "ClassDefinition" && /^__\w+__$/.test(name) && !CTOR.test(name)) {
          const cn = kids(body.parent).find((k) => k.name === "VariableName");
          if (cn) push(out.implicit, { cls: text(cn), name });
        }
        // a registry decorator: an inner function that stores its parameter and returns it
        const params = kids(kids(n).find((k) => k.name === "ParamList")).filter((k) => k.name === "VariableName").map(text).filter((p) => p !== "self" && p !== "cls");
        const own = kids(n).find((k) => k.name === "Body");
        if (params.length === 1 && own && storesAndReturns(own, params, text)) {
          for (let p = n; p; p = p.parent) {
            if (p.name === "ClassDefinition") break;
            if (p.name === "FunctionDefinition") { const nm = text(kids(p).find((k) => k.name === "VariableName") || p); if (!GENERIC_INNER.test(nm) && !out.registries.includes(nm)) out.registries.push(nm); }
          }
        }
      }
      return undefined;
    },
  });
  return out;
}

// Does the body hand one of `params` on (as an argument of any call — `REG.append(p)`, `self.declare(p, …)` — or into a subscript
// `X[k] = p`) AND `return p` unchanged? That is a REGISTERING decorator; a wrapping one returns a new function instead. Nested defs
// are their own case (they are checked when the walk reaches them).
function storesAndReturns(body, params, text) {
  const set = new Set(params);
  let stores = false, returns = false;
  const walk = (n) => {
    for (const k of kids(n)) {
      if (k.name === "FunctionDefinition" || k.name === "ClassDefinition") continue;
      if (k.name === "CallExpression") {
        const callee = k.firstChild;
        const ks = kids(kids(k).find((x) => x.name === "ArgList"));
        // positional arguments only (a keyword's value follows an AssignOp)
        const a = ks.filter((x, i) => x.name === "VariableName" && ks[i + 1]?.name !== "AssignOp" && ks[i - 1]?.name !== "AssignOp");
        if (callee && a.some((x) => set.has(text(x)))) stores = true;
      }
      if (k.name === "AssignStatement") {
        const ks = kids(k);
        if (ks[0]?.name === "MemberExpression" && ks.at(-1)?.name === "VariableName" && set.has(text(ks.at(-1)))) stores = true;
      }
      if (k.name === "ReturnStatement") { const v = kids(k)[1]; if (v?.name === "VariableName" && set.has(text(v))) returns = true; }
      walk(k);
    }
  };
  walk(body);
  return stores && returns;
}
