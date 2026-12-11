// The FULL paths of the server routes — pure, over the cache entries of the whole project (graph time). A route hangs on a router
// object (`receiver`, http.js routeDeclarations); the router may be mounted under prefixes elsewhere — in another file, another
// folder, nested several times:
//   FastAPI  `x = APIRouter(prefix="/p")`, `parent.include_router(child, prefix="/q")`
//   Flask    `bp = Blueprint("n", __name__, url_prefix="/p")`, `app.register_blueprint(bp, url_prefix="/q")`
//   Express  `app.use("/q", router)`, `router.use("/q", child)`
// The child of a mount is resolved through the imports of the mounting file (http.js mountFacts):
//   Python   `from .routes import crawling` + `crawling.router` · `from app.api import api_router` · `import a.b as m` + `m.router`
//            — a relative module from the file's folder; an absolute one (`app.api.routes`) to `app/api/routes.py` or
//            `app/api/routes/__init__.py` anywhere in the project, the candidate sharing the longest folder prefix with the
//            importing file first (each repo has its own `app/`); a name imported from a module that itself imports it is followed
//   JS       `import r from "./routes/x"`, `const r = require("./routes/x")` (the default export: `export default r` /
//            `module.exports = r`), `import { r } from …`, `app.use("/q", require("./x"))` — relative specifiers only
// A router mounted nowhere stands at "/" (plus its own prefix). Flask's `register_blueprint(bp, url_prefix=…)` replaces the
// blueprint's own `url_prefix`; every other mount joins its prefix in front of the router's own. Every way through the mounts counts (a router mounted twice has two full paths),
// capped at PATHS_CAP per router; a cycle ends where it closes.
//
// routePaths(entries) → Map(file → [[full path, …] per route of `entries[file].routes`])
import path from "node:path";

export const PATHS_CAP = 8;
const JS_EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

export function joinPath(...parts) {
  const segs = parts.flatMap((p) => String(p ?? "").split("/")).filter(Boolean);
  return `/${segs.join("/")}`;
}

/** The imports of every file resolved to project files (also used by clients.js for imported constants):
 *  → (file) → Map(local name → { file, attr }) — attr null = the module itself, "default" = its default export. */
export function importBindings(entries) {
  const files = Object.keys(entries || {}).sort();
  const fileSet = new Set(files);
  const facts = (f) => entries[f]?.mounts || null;
  const common = (a, b) => { const x = a.split("/"), y = b.split("/"); let n = 0; while (n < x.length - 1 && n < y.length - 1 && x[n] === y[n]) n++; return n; };
  const closest = (from, hits) => hits.sort((a, b) => common(from, b) - common(from, a) || a.localeCompare(b))[0] || null;

  function pyModule(from, mod) {
    const dots = /^\.*/.exec(mod)[0].length;
    const rest = mod.slice(dots).split(".").filter(Boolean);
    if (dots) {
      let dir = path.posix.dirname(from);
      for (let k = 1; k < dots; k++) dir = path.posix.dirname(dir);
      const base = path.posix.normalize(path.posix.join(dir, ...rest));
      return [`${base}.py`, `${base}/__init__.py`].map((f) => f.replace(/^\.\//, "")).find((f) => fileSet.has(f)) || null;
    }
    const tail = rest.join("/");
    if (!tail) return null;
    return closest(from, files.filter((f) => f === `${tail}.py` || f.endsWith(`/${tail}.py`) || f === `${tail}/__init__.py` || f.endsWith(`/${tail}/__init__.py`)));
  }
  // Fassung 8: the project's workspace packages by name (package.json `name`, entries.js packageOf) — a bare specifier of one
  // resolves to its SOURCE, also where no node_modules are installed (the language server then knows nothing of it)
  const packages = files.filter((f) => !entries[f]?.test && !/(^|\/)(node_modules|fixtures?|examples?|__fixtures__|test|tests|__tests__)\//.test(f))
    .map((f) => entries[f]?.package && { ...entries[f].package, dir: path.posix.dirname(f) }).filter(Boolean).sort((a, b) => b.name.length - a.name.length);
  const withExt = (base) => [base, ...JS_EXT.map((e) => `${base}${e}`), ...JS_EXT.map((e) => `${base}/index${e}`)].find((f) => fileSet.has(f)) || null;
  function jsModule(from, spec) {
    const s = String(spec);
    if (!s.startsWith(".")) {
      const p = packages.find((x) => s === x.name || s.startsWith(`${x.name}/`));
      if (!p) return null;
      const sub = s.slice(p.name.length + 1);
      const dir = p.dir === "." ? "" : `${p.dir}/`;
      if (sub) return withExt(`${dir}src/${sub}`) || withExt(`${dir}${sub}`);
      return p.entries.find((f) => fileSet.has(f)) || null;
    }
    return withExt(path.posix.normalize(path.posix.join(path.posix.dirname(from), s)).replace(/^\.\//, ""));
  }
  // local name → { file, attr } (attr null = the module itself, "default" = its default export)
  const bindingsMemo = new Map();
  function bindings(file) {
    if (bindingsMemo.has(file)) return bindingsMemo.get(file);
    const out = new Map();
    const py = entries[file]?.language === "python";
    for (const imp of facts(file)?.imports || []) {
      if (py) {
        if (imp.name === null) { const f = pyModule(file, imp.module); if (f) out.set(imp.local, { file: f, attr: null }); continue; }
        const sub = pyModule(file, imp.module.endsWith(".") ? `${imp.module}${imp.name}` : `${imp.module}.${imp.name}`);
        if (sub) { out.set(imp.local, { file: sub, attr: null }); continue; }
        const f = pyModule(file, imp.module);
        if (f) out.set(imp.local, { file: f, attr: imp.name });
      } else {
        const f = jsModule(file, imp.module);
        if (f) out.set(imp.local, { file: f, attr: imp.name });
      }
    }
    bindingsMemo.set(file, out);
    return out;
  }
  bindings.jsModule = jsModule; // routePaths resolves `require("./x")` mounts with it
  return bindings;
}

export function routePaths(entries) {
  const files = Object.keys(entries || {}).sort();
  const facts = (f) => entries[f]?.mounts || null;
  const bindings = importBindings(entries);
  const jsModule = bindings.jsModule;
  const defines = (file, name) => (facts(file)?.routers || []).some((r) => r.name === name);
  // A name in a file → the router it is: defined there, or followed through that file's imports (re-exports).
  function named(file, name, depth = 0) {
    if (!name) return null;
    if (defines(file, name) || depth > 6) return { file, name };
    const b = bindings(file).get(name);
    if (b?.attr) return b.attr === "default" ? named(b.file, facts(b.file)?.defaultExport, depth + 1) : named(b.file, b.attr, depth + 1);
    return { file, name };
  }
  // An expression of a mount or a receiver → { file, name } | null.
  function resolve(file, expr) {
    const e = String(expr || "").trim();
    const req = /^require\(\s*["']([^"']+)["']\s*\)$/.exec(e);
    if (req) { const f = jsModule(file, req[1]); return f ? named(f, facts(f)?.defaultExport) : null; }
    const member = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/.exec(e);
    if (member) { const b = bindings(file).get(member[1]); return b && b.attr === null ? named(b.file, member[2]) : null; }
    if (!/^[A-Za-z_$][\w$]*$/.test(e)) return null;
    const b = bindings(file).get(e);
    if (b && !defines(file, e)) {
      if (b.attr === null) return null; // a module is no router
      return b.attr === "default" ? named(b.file, facts(b.file)?.defaultExport) : named(b.file, b.attr);
    }
    return { file, name: e };
  }
  const key = (r) => `${r.file}\0${r.name}`;
  const parents = new Map(); // child key → [{ parent, prefix }]
  for (const f of files) {
    for (const inc of facts(f)?.includes || []) {
      const child = resolve(f, inc.child);
      if (!child) continue;
      const parent = resolve(f, inc.parent) || { file: f, name: inc.parent };
      if (!parents.has(key(child))) parents.set(key(child), []);
      parents.get(key(child)).push({ parent, prefix: inc.prefix || "", replaces: Boolean(inc.replaces) });
    }
  }
  const own = (r) => (facts(r.file)?.routers || []).find((x) => x.name === r.name)?.prefix || "";
  const memo = new Map();
  function prefixes(r, seen = new Set()) {
    const k = key(r);
    if (memo.has(k)) return memo.get(k);
    if (seen.has(k)) return [own(r)];
    const next = new Set(seen).add(k);
    const up = parents.get(k) || [];
    const all = up.length
      ? up.flatMap((p) => prefixes(p.parent, next).map((pp) => (p.replaces ? joinPath(pp, p.prefix) : joinPath(pp, p.prefix, own(r)))))
      : [joinPath(own(r))];
    const out = [...new Set(all)].slice(0, PATHS_CAP);
    if (!seen.size) memo.set(k, out);
    return out;
  }
  // Fassung 8: a decorator route (NestJS) stands under its app's global prefix — the closest file that sets one
  // — within the controller's own package (the closest folder with a package.json), never another app's
  const globals = files.filter((f) => typeof facts(f)?.globalPrefix === "string");
  const pkgDirs = new Set(files.filter((f) => path.posix.basename(f) === "package.json").map((f) => path.posix.dirname(f)));
  const pkgRoot = (f) => { for (let d = path.posix.dirname(f); ; d = path.posix.dirname(d)) { if (pkgDirs.has(d)) return d; if (d === "." || d === "/" || !d) return null; } };
  const globalOf = (f) => { const root = pkgRoot(f); if (root === null) return ""; const own = globals.filter((g) => pkgRoot(g) === root).sort(); return own.length ? facts(own[0]).globalPrefix : ""; };
  const result = new Map();
  for (const f of files) {
    const routes = entries[f]?.routes;
    if (!Array.isArray(routes) || !routes.length) continue;
    result.set(f, routes.map((r) => {
      if (r.decorated) return [joinPath(globalOf(f), r.path)];
      if (!r.receiver) return [joinPath(r.path)];
      const router = resolve(f, r.receiver) || { file: f, name: r.receiver };
      return prefixes(router).map((p) => joinPath(p, r.path));
    }));
  }
  return result;
}
