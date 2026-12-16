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
//   implicit    [{ cls, name, via? }] Python methods the language calls itself: `via` "post_init" (`__post_init__`,
//               `__attrs_post_init__`) and "validator" (pydantic `@field_validator`, `@model_validator`, `@validator`,
//               `@root_validator`) run when the class is constructed (spec 2026-12-16, IK2); without `via` the other dunders (not the
//               constructors) and the serializers (`computed_field`, `model_serializer`, `field_serializer`)
//   ── spec 2026-12-16 (implicit calls, IK2) ──
//   accessors   [{ offset, name, cls, kind }] `kind` "get" | "set" | "del": Python `@property` / `@cached_property` / `@x.getter`,
//               `@x.setter`, `@x.deleter` methods; JS/TS `get x()` / `set x(v)` in a class (`offset` = the name)
//   factories   [{ offset, name, cls }] Python: a name handed as `default_factory=` (dataclasses, pydantic `Field`) or `factory=`
//               (attrs `ib`/`attrib`/`field`) or to `Factory(f)` in a class body — the constructor calls it
//   writes      [offset] the END of every member expression assigned to (`a.b = …`, `a.b: T = …`); updates [offset] the same for
//               `a.b += …` / `a.b++` (read and written) — a call site of an accessor ending there writes
//   selfAttrs   [{ offset, name }] `self.x` / `this.x` not called, where `x` is an accessor of this file (a read or write of it)
//   lineCount   the number of lines (the module level of a file reaches to its end)
//   defaultFn   name JS/TS: the default export when it names a function (`export default function Page`, `export default Page`)
//   ── Fassung 8 ──
//   callbacks   [{ offset, callAt }] JS/TS: an anonymous function handed to a call (`router.get("/x", async (req, res) => …)`) —
//               `offset` its start, `callAt` the start of the call it is an argument of (a route of that call takes it as handler)
//   callSites   [{ offset, name }] JS/TS: the callee name of every call and `new` (`db.get(…)` → `get`, `new X()` → `X`) — the
//               index asks their definition inside an anonymous callback, which has no call hierarchy of its own
//   pkgCalls    [{ offset, local, prop? }] JS/TS: inside a function, a call of a name imported from a PACKAGE (a bare specifier,
//               `foo()` or `ns.foo()`) — graph.js resolves it when the package is one of the project's workspace packages
//   jsxPasses   [{ offset, name }] JS/TS: a bare name as the value of a JSX attribute (`<Stack.Screen component={Login} />`,
//               `onPress={save}`) — handed on like an argument (extract.js adds it to `passes`)
//   moduleRefs  [{ offset, name }] a bare name as a VALUE of an object/dict or an element of an array/list outside every function
//               (`const PANELS = { annotation: AnnotationPanel }`, `HANDLERS = {"a": handle_a}`) — a dispatch table hands it on
//   reexports   [{ spec, names? }] JS/TS: `export * from "x"` (no names) and `export { a, b as c } from "x"` ([{ name, as }])
//   importsSubmodules  Python: the package loads all its submodules (`importlib.import_module(f"{__name__}.…")` over
//               `pkgutil.iter_modules(__path__)`) — plugins that register themselves on import
//   JSX on the module level (`createRoot(el).render(<App />)`) counts as a module call of the component; the call form of a
//   decorator (`mcp.tool(name="x")(f)`, also through a wrapper `(wrap(Api.get))`) is a tool like `@mcp.tool`; an MCP server's
//   `x.tool(…, f)` / `x.registerTool(…, f)` / `x.setRequestHandler(CallTool…, f)` and `app.use(f)` take an inline function too
//   (`callAt` instead of `name`).
// }
import { parser as jsParser } from "@lezer/javascript";
import { parser as pyParser } from "@lezer/python";

const FN = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunction", "MethodDeclaration", "FunctionDefinition", "LambdaExpression"]);
const COMMENT = /^(LineComment|BlockComment|Comment)$/;
const kids = (n) => { const out = []; for (let c = n?.firstChild; c; c = c.nextSibling) if (!COMMENT.test(c.name)) out.push(c); return out; };
export const FN_WRAPPERS = /^(forwardRef|memo|useCallback|observer|debounce|throttle|once|cache|unstable_cache|lazyFn|handler|createHandler|defineEventHandler|eventHandler|withRouter|connect)$/;
const VALUE_CALLS = /^(useMemo|useState|useRef|useEffect|useLayoutEffect|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|map|filter|find|findIndex|some|every|reduce|forEach|flatMap|sort|then|catch|finally|Promise|all|race)$/;
const HTTP_VERB = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const CTOR = /^__(init|new)__$/;
const POST_INIT = /^__(post_init|attrs_post_init)__$/;
const VALIDATOR_DECO = /^(field_validator|model_validator|validator|root_validator)$/;
const IMPLICIT_DECO = /^(computed_field|model_serializer|field_serializer)$/;
const ACCESSOR_DECO = { property: "get", cached_property: "get", getter: "get", setter: "set", deleter: "del" };
const FACTORY_CALL = /^(ib|attrib|field)$/;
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
const empty = () => ({ lineCount: 0, fnBindings: [], aliases: {}, moduleCalls: [], hooks: [], tools: [], decorated: [], registries: [], selfRefs: [], implicit: [], defaultFn: null,
  callbacks: [], callSites: [], pkgCalls: [], jsxPasses: [], moduleRefs: [], reexports: [], importsSubmodules: false,
  accessors: [], factories: [], writes: [], updates: [], selfAttrs: [] });
const WRITE_CAP = 4000; // assigned member expressions per file (an offset each)
const SITE_CAP = 400; // call sites inside callbacks per file: each costs one definition request
const MCP_TOOL_CALL = /^(tool|registerTool)$/;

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
  // Fassung 8: names a JS/TS file imports from a PACKAGE (bare specifier) — `import a, { b as c } from "p"`, `import * as ns`,
  // `const x = require("p")`, `const { y } = require("p")`
  const bareLocals = new Set();
  const bare = (s) => { const v = stringValue(s); return v !== null && !v.startsWith(".") && !v.startsWith("/"); };
  const stringValue = (s) => (s && s.name === "String" ? text(s).slice(1, -1) : null);
  if (!py) {
    tree.iterate({
      enter(ref) {
        const n = ref.node;
        if (n.name === "ImportDeclaration") {
          const ks = kids(n);
          if (!bare(ks.find((k) => k.name === "String"))) return false;
          const collect = (m) => { for (const k of kids(m)) { if (k.name === "VariableDefinition") bareLocals.add(text(k)); else if (k.name === "ImportGroup") collect(k); } };
          collect(n);
          return false;
        }
        if (n.name === "VariableDeclaration") {
          const ks = kids(n);
          const eq = ks.findIndex((k) => k.name === "Equals");
          const v = ks[eq + 1];
          if (eq < 1 || v?.name !== "CallExpression" || text(v.firstChild) !== "require" || !bare(argsOf(v)[0])) return undefined;
          const target = ks[eq - 1];
          if (target.name === "VariableDefinition") bareLocals.add(text(target));
          else if (target.name === "ObjectPattern") for (const p of kids(target)) if (p.name === "PatternProperty") { const id = kids(p).filter((k) => k.name === "VariableDefinition" || k.name === "PropertyName").at(-1); if (id) bareLocals.add(text(id)); }
        }
        return undefined;
      },
    });
    for (const m of src.matchAll(/\bexport\s+\*\s+from\s+["']([^"']+)["']/g)) push(out.reexports, { spec: m[1] });
    for (const m of src.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}\s*from\s+["']([^"']+)["']/g)) {
      const names = m[1].split(",").map((p) => p.trim().replace(/^type\s+/, "")).filter(Boolean).map((p) => { const [name, as] = p.split(/\s+as\s+/); return { name: name.trim(), as: (as || name).trim() }; });
      push(out.reexports, { spec: m[2], names });
    }
  }
  // the target of a decorator in call form: `f`, `Cls.method`, or the same inside a wrapper `wrap(…)` (up to three deep)
  const callTarget = (a, depth = 0) => {
    if (!a || depth > 3) return null;
    if (a.name === "VariableName") return text(a);
    if (a.name === "MemberExpression") return text(a).replace(/^(self|cls|this)\./, "").replace(/\s+/g, "");
    if (a.name === "CallExpression") return callTarget(argsOf(a)[0], depth + 1);
    return null;
  };
  const firstString = (args) => { const s = args[0]?.name === "String" ? text(args[0]).slice(1, -1) : null; return s && s.length <= 60 ? s : null; };

  // ── spec 2026-12-16: accessors, factories, writes, `self.x` / `this.x` ─────────────────────────────────────────────────────
  const selfSeen = [];
  const classNameOf = (body) => (body && (body.parent?.name === "ClassDefinition" || body.parent?.name === "ClassDeclaration" || body.parent?.name === "ClassExpression")
    ? kids(body.parent).find((k) => k.name === "VariableName" || k.name === "VariableDefinition") : null);
  const nameOfRef = (v) => (v && (v.name === "VariableName" || v.name === "MemberExpression") ? text(v).replace(/\s+/g, "") : null);
  const writeTarget = (t, update) => { if (t?.name === "MemberExpression" && out.writes.length + out.updates.length < WRITE_CAP) (update ? out.updates : out.writes).push(t.to); };
  function implicitFacts(n) {
    // JS/TS accessors: `get x()` / `set x(v)` in a class body
    if (!py && n.name === "MethodDeclaration") {
      const ks = kids(n);
      const kind = ks.find((k) => k.name === "get" || k.name === "set")?.name;
      const nm = ks.find((k) => k.name === "PropertyDefinition");
      const cn = classNameOf(n.parent?.name === "ClassBody" ? n.parent : null);
      if (kind && nm && cn) push(out.accessors, { offset: nm.from, name: text(nm), cls: text(cn), kind });
    }
    // Python class body: `x: T = field(default_factory=f)`, `x = attr.ib(factory=f)`, `x = Factory(f)`
    if (py && n.name === "AssignStatement" && n.parent?.name === "Body") {
      const cn = classNameOf(n.parent);
      const value = kids(n).at(-1);
      if (cn && value?.name === "CallExpression") {
        const calls = [value];
        const al = kids(value).find((k) => k.name === "ArgList");
        for (const kw of al ? kwargs(al) : []) if (kw.value.name === "CallExpression") calls.push(kw.value);
        for (const c of calls) {
          const callee = lastName(c.firstChild);
          const cal = kids(c).find((k) => k.name === "ArgList");
          if (!cal) continue;
          for (const kw of kwargs(cal)) {
            if (kw.key !== "default_factory" && !(kw.key === "factory" && FACTORY_CALL.test(callee || ""))) continue;
            const ref = nameOfRef(kw.value);
            if (ref) push(out.factories, { offset: kw.value.from, name: ref, cls: text(cn) });
          }
          const a0 = argsOf(c)[0];
          if (callee === "Factory" && nameOfRef(a0)) push(out.factories, { offset: a0.from, name: nameOfRef(a0), cls: text(cn) });
        }
      }
    }
    // writes: the targets of an assignment (Python `a.b = c = …` has several), `+=`, `++`
    if (py && n.name === "AssignStatement") { const ks = kids(n); for (let i = 0; i < ks.length; i++) if (ks[i + 1]?.name === "AssignOp" || ks[i + 1]?.name === "TypeDef") writeTarget(ks[i], false); }
    if (py && n.name === "UpdateStatement") writeTarget(kids(n)[0], true);
    if (!py && n.name === "AssignmentExpression") { const ks = kids(n); writeTarget(ks[0], ks[1]?.name === "UpdateOp"); }
    if (!py && (n.name === "PostfixExpression" || n.name === "UnaryExpression")) {
      const op = kids(n).find((k) => k.name === "ArithOp");
      if (op && /^(\+\+|--)$/.test(text(op))) writeTarget(kids(n).find((k) => k.name === "MemberExpression"), true);
    }
    // `self.x` / `this.x` that is not called (filtered by the accessor names of the file at the end)
    if (n.name === "MemberExpression") {
      const mk = kids(n);
      const head = mk[0], prop = mk.at(-1);
      const called = n.parent?.name === "CallExpression" && n.parent.firstChild?.from === n.from && n.parent.firstChild?.to === n.to;
      if (mk.length === 3 && head && prop && !called && (py ? head.name === "VariableName" && text(head) === "self" : head.name === "this") && prop.name === "PropertyName" && selfSeen.length < WRITE_CAP) {
        selfSeen.push({ offset: prop.from, name: text(prop) });
      }
    }
  }

  tree.iterate({
    enter(ref) {
      const n = ref.node;
      implicitFacts(n);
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
      // a dispatch table on the module level: names as values of an object/dict or elements of an array/list
      if ((n.name === "ObjectExpression" || n.name === "ArrayExpression" || n.name === "DictionaryExpression") && !insideFn(n)) {
        const ks = kids(n);
        for (let i = 0; i < ks.length; i++) {
          const k = ks[i];
          if (n.name === "ObjectExpression" && k.name === "Property") { const v = kids(k).at(-1); if (v?.name === "VariableName" && kids(k).length > 1) push(out.moduleRefs, { offset: v.from, name: text(v) }); }
          else if (n.name === "ArrayExpression" && k.name === "VariableName") push(out.moduleRefs, { offset: k.from, name: text(k) });
          else if (n.name === "DictionaryExpression" && k.name === "VariableName" && ks[i - 1]?.name === ":") push(out.moduleRefs, { offset: k.from, name: text(k) });
        }
      }
      if (!py && n.name === "JSXAttribute") {
        const esc = kids(n).find((k) => k.name === "JSXEscape");
        const v = esc ? kids(esc).filter((k) => k.name !== "{" && k.name !== "}") : [];
        if (v.length === 1 && v[0].name === "VariableName") push(out.jsxPasses, { offset: v[0].from, name: text(v[0]) });
      }
      // ── JSX on the module level renders a component: a module call of it (`createRoot(el).render(<App />)`) ──────────────────
      if (!py && (n.name === "JSXSelfClosingTag" || n.name === "JSXOpenTag") && !insideFn(n)) {
        const id = kids(n).find((k) => k.name === "JSXIdentifier");
        if (id && /^[A-Z]/.test(text(id))) push(out.moduleCalls, { offset: id.from, name: text(id) });
      }
      // ── calls: module level, hooks, tools, method references ───────────────────────────────────────────────────────────────
      if (n.name === "CallExpression" || n.name === "NewExpression") {
        const callee = n.name === "NewExpression" ? kids(n).find((k) => k.name !== "new") : n.firstChild;
        const name = lastName(callee);
        const fn = insideFn(n);
        if (!fn && n.name === "CallExpression" && callee?.name === "VariableName") push(out.moduleCalls, { offset: callee.from, name });
        const argList = kids(n).find((k) => k.name === "ArgList");
        const args = argsOf(n);
        if (!py) {
          // Fassung 8: call sites, anonymous callbacks, package calls, MCP tools and inline middleware
          const site = callee?.name === "VariableName" ? callee : callee?.name === "MemberExpression" ? kids(callee).filter((k) => k.name === "PropertyName" || k.name === "VariableName").at(-1) : null;
          if (site && name !== "require" && out.callSites.length < SITE_CAP) out.callSites.push({ offset: site.from, name: text(site) });
          // `callAt`: the call's own argument list, unique per call also in a chain (`app.get(…, f).post(…, g)`)
          const callAt = kids(n).find((k) => k.name === "ArgList")?.from ?? n.from;
          for (const a of args) if (isFnNode(a)) push(out.callbacks, { offset: a.from, callAt });
          if (fn && callee?.name === "VariableName" && bareLocals.has(name)) push(out.pkgCalls, { offset: callee.from, local: name });
          if (fn && callee?.name === "MemberExpression") {
            const mk = kids(callee);
            if (mk.length === 3 && mk[0].name === "VariableName" && bareLocals.has(text(mk[0])) && mk[2].name === "PropertyName") push(out.pkgCalls, { offset: mk[2].from, local: text(mk[0]), prop: text(mk[2]) });
          }
          if (callee?.name === "MemberExpression" && n.name === "CallExpression") {
            const last = args.at(-1);
            const label = firstString(args);
            const handed = (how) => { if (last?.name === "VariableName") push(out.tools, { offset: last.from, name: text(last), how, ...(label ? { label } : {}) }); else if (isFnNode(last)) push(out.tools, { offset: n.from, callAt, how, ...(label ? { label } : {}) }); };
            if (MCP_TOOL_CALL.test(name) && args.length >= 2) handed("mcp tool");
            if (name === "setRequestHandler" && args[0] && /CallTool/.test(text(args[0]))) handed("mcp tools");
            if (name === "use") for (const a of args) if (isFnNode(a)) push(out.hooks, { offset: a.from, fnAt: a.from, how: "middleware" });
          }
        }
        // the call form of a decorator: `mcp.tool(name="x")(f)` / `…(wrap(Api.get))`
        if (py && callee?.name === "CallExpression" && TOOL_DECO.test(lastName(callee.firstChild) || "")) {
          const target = callTarget(args[0]);
          if (target) push(out.tools, { offset: n.from, name: target, how: `@${text(callee.firstChild).replace(/\s+/g, "")}` });
        }
        if (py && name === "import_module" && args[0] && /__name__/.test(text(args[0]))) out.importsSubmodules = true;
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
          if (cls && VALIDATOR_DECO.test(deco)) push(out.implicit, { cls, name: fnName, via: "validator" });
          if (cls && Object.hasOwn(ACCESSOR_DECO, deco) && (deco === "property" || deco === "cached_property" || parts.length > 1)) {
            const nameNode = kids(def).find((k) => k.name === "VariableName");
            if (nameNode) push(out.accessors, { offset: nameNode.from, name: fnName, cls, kind: ACCESSOR_DECO[deco] });
          }
        }
      }
      if (py && n.name === "FunctionDefinition") {
        const name = text(kids(n).find((k) => k.name === "VariableName") || n);
        const body = n.parent?.name === "Body" ? n.parent : n.parent?.name === "DecoratedStatement" ? n.parent.parent : null;
        if (body?.name === "Body" && body.parent?.name === "ClassDefinition" && /^__\w+__$/.test(name) && !CTOR.test(name)) {
          const cn = kids(body.parent).find((k) => k.name === "VariableName");
          if (cn) push(out.implicit, { cls: text(cn), name, ...(POST_INIT.test(name) ? { via: "post_init" } : {}) });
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
  const accessorNames = new Set(out.accessors.map((a) => a.name));
  for (const x of selfSeen) if (accessorNames.has(x.name)) push(out.selfAttrs, x);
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
