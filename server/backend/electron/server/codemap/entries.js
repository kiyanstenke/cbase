// The entry points of the code map (spec "Codekarte", Fassung 3, N2) from the SOURCE TEXT and the package manifests — pure, no
// language server. HTTP routes are NOT here: they are http.js routeDeclarations (graph.js turns every route with a handler into an
// entry). What lives here — everything "recognised, not proven" except where the file says so itself:
//
// PER SOURCE FILE — entryFacts(text, language, ranges) → { mainCalls?, mainGuard?, topCalls?, scheduled? }
//   mainGuard   the file declares itself a program: a shebang (`#!`), `require.main === module`, `import.meta.main`, a comparison
//               of `import.meta.url` with `process.argv[1]` (JS/TS), `if __name__ == "__main__":` (Python)
//   mainCalls   Python: the calls inside the `__main__` block, [{ at, name }]
//   serves      Python: modules a server runner is handed as a string (`uvicorn.run("app.main:app")`) → ["app.main"]
//   topCalls    JS/TS: calls of a bare name OUTSIDE every function range (`ranges` = the outline's functions), [{ at, name }] —
//               they count only when the file is a program (mainGuard, or named by a manifest)
//   scheduled   [{ at, name, how, arg? }] a function handed to a scheduler or a queue: `cron.schedule(expr, f)`, `new CronJob(expr, f)`,
//               `schedule.scheduleJob([name,] expr, f)`, `setInterval(f, ms)` at the top level only, `new Worker(queue, f)`, `<…queue|worker|job…>.process(f)`, `x.consume(q, f)`,
//               `x.subscribe(topic, f)`, `scheduler.add_job(f, …)`, `schedule.every(…).do(f)`; a decorated `def`/method:
//               `@x.scheduled_job(…)`, `@x.task`, `@shared_task`, `@x.on_event("startup")`, `@Cron(…)`, `@Interval(…)`,
//               `@x.websocket(…)` is a route (http.js). `how` names the mechanism, `arg` its first literal argument.
//
//   appRoot     JS/TS (Fassung 8): the file mounts a user interface — `createRoot(`, `ReactDOM.render(`, `hydrateRoot(`,
//               `registerRootComponent(`, `AppRegistry.registerComponent(`, `createApp(…).mount(`, `new Vue(` — a page entry
//
// PER MANIFEST — programsOf(rel, text) → [{ file, name?, alts?, module?, page?, router? }]
//   package.json   `bin` (string or object) and the files a script runs (`node x.js`, `tsx [watch] x.ts`, `ts-node x.ts`, `bun x`,
//                  `deno run … x`, `python x.py`), relative to the manifest's folder
//   pyproject.toml `[project.scripts]` / `[tool.poetry.scripts]` `name = "pkg.mod:func"` → { file: "pkg/mod.py", name: "func",
//                  alts: ["src/pkg/mod.py", "pkg/mod/__init__.py", "src/pkg/mod/__init__.py"] } (all beside the manifest; graph.js
//                  takes the first that is indexed)
//   Fassung 8: a script that runs BUILD OUTPUT (`node dist/main`, `node build/index.js`) → the source (`src/main.ts`, … as `alts`);
//   `nest start` → `src/main.ts`; Expo's `main` (`expo/AppEntry` → `App.tsx` beside the manifest, `expo-router/entry` → the
//   `app/` folder, `router: true`) and `index.html` (`<script src="/src/main.tsx">`) are PAGES (`page: true`).
import { lineStarts, maskSource, positionAt } from "./source.js";

const isPython = (language) => language === "python";
const KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "return", "function", "typeof", "await", "new", "super", "import", "require", "def", "class", "with", "elif", "print", "assert", "del", "not", "and", "or", "in", "is", "lambda", "yield", "async", "export", "const", "let", "var"]);
const before = (a, b) => a.line < b.line || (a.line === b.line && a.character <= b.character);
const inRanges = (ranges, p) => (ranges || []).some((r) => before(r.start, p) && before(p, r.end));

function firstLiteral(code, text, from) {
  const m = /^\s*(["'`])([^"'`\n]{0,80})\1/.exec(text.slice(from, from + 120));
  return m ? m[2] : null;
}

/** The facts of one source file. `ranges`: [{ start, end }] of the outline's functions. */
export function entryFacts(text, language, ranges = []) {
  const s = String(text ?? "");
  const { code, bare } = maskSource(s, language);
  const starts = lineStarts(s);
  const at = (o) => positionAt(starts, o);
  const out = {};
  const scheduled = [];
  const push = (offset, name, how, arg) => scheduled.push({ at: at(offset), name, how, ...(arg ? { arg } : {}) });

  if (isPython(language)) {
    const guard = /^if\s+__name__\s*==\s*["']__main__["']\s*:/m.exec(code);
    if (guard) {
      out.mainGuard = true;
      const calls = [];
      // the rest of the guard line (`if __name__ == "__main__": main()`) belongs to the block too
      const from = guard.index + guard[0].length;
      const eol = code.indexOf("\n", from);
      const tail = code.slice(from, eol < 0 ? code.length : eol);
      for (const m of tail.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\(/g)) if (!KEYWORDS.has(m[1])) calls.push({ at: at(from + m.index), name: m[1] });
      const body = eol < 0 ? "" : code.slice(eol + 1);
      let off = eol + 1;
      for (const line of body.split("\n")) {
        if (line.trim() && !/^[ \t]/.test(line)) break; // the block ends at the next unindented line
        for (const m of line.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\(/g)) if (!KEYWORDS.has(m[1])) calls.push({ at: at(off + m.index), name: m[1] });
        off += line.length + 1;
      }
      if (calls.length) out.mainCalls = calls;
    }
    // handed to a scheduler
    for (const m of bare.matchAll(/\.add_job\(\s*([A-Za-z_]\w*)\s*[,)]/g)) push(m.index, m[1], "add_job", null);
    for (const m of bare.matchAll(/\bschedule\.every\([^)]*\)(?:\.[A-Za-z_]\w*)*\.do\(\s*([A-Za-z_]\w*)\s*[,)]/g)) push(m.index, m[1], "schedule", null);
    // decorated functions
    const deco = /^[ \t]*@([A-Za-z_][\w.]*?)(?:\.(scheduled_job|task|periodic_task|on_event|cron|interval|consumer|subscriber|listener))?(\((?:[^()]|\([^()]*\))*\))?[ \t]*$/gm;
    for (let m; (m = deco.exec(code));) {
      const head = m[1], kind = m[2];
      const what = kind || (/^(shared_task|celery_task|task|periodic_task|scheduled|cron)$/.test(head.split(".").pop()) ? head.split(".").pop() : null);
      if (!what) continue;
      if (what === "on_event" && !/startup/.test(m[3] || "")) continue;
      const def = /^(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(code.slice(m.index + m[0].length + 1));
      if (def) push(m.index, def[1], what === "on_event" ? "startup" : what, m[3] ? firstLiteral(code, s, m.index + m[0].indexOf("(") + 1) : null);
    }
    if (scheduled.length) out.scheduled = scheduled;
    // Fassung 7: a server started from the code (`uvicorn.run("app.main:app")`) — the module it serves runs as a whole
    const serves = [...code.matchAll(/\b(?:uvicorn|hypercorn|granian)\.run\(\s*/g)].map((m) => /^(["'])([A-Za-z_][\w.]*):[A-Za-z_]\w*\1/.exec(s.slice(m.index + m[0].length, m.index + m[0].length + 120))?.[2]).filter(Boolean);
    if (serves.length) out.serves = [...new Set(serves)];
    return out;
  }

  // JS/TS
  if (/^#!/.test(s) || /\brequire\.main\s*===?\s*module\b|\bmodule\s*===?\s*require\.main\b|\bimport\.meta\.main\b|\bimport\.meta\.url\b[^\n;]{0,80}process\.argv\[1\]|process\.argv\[1\][^\n;]{0,80}\bimport\.meta\.url\b/.test(bare)) out.mainGuard = true;
  const top = [];
  for (const m of bare.matchAll(/(?<![\w$.])(?:await\s+)?([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[1];
    if (KEYWORDS.has(name)) continue;
    const off = m.index + m[0].indexOf(name);
    // a declaration `function name(` or a method shorthand is not a call
    if (/\bfunction\*?\s*$/.test(bare.slice(Math.max(0, off - 20), off))) continue;
    const p = at(off);
    if (inRanges(ranges, p)) continue;
    top.push({ at: p, name });
  }
  if (top.length) out.topCalls = top.slice(0, 200);
  if (APP_ROOT.test(bare)) out.appRoot = true;
  const handed = [
    [/\bcron\.schedule\(\s*(["'`])[^"'`]*\1\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g, "cron", 2],
    [/\bnew\s+CronJob\(\s*(["'`])[^"'`]*\1\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g, "cron", 2],
    [/\bscheduleJob\(\s*(?:(["'`])[^"'`]*\1\s*,\s*)?(?:(?:\{[^{}]*\}|["'`][^"'`]*["'`]|[\w$.]+)\s*,\s*)?([A-Za-z_$][\w$]*)\s*\)/g, "schedule", 2],
    [/(?<![\w$.])setInterval\(\s*()([A-Za-z_$][\w$]*)\s*,/g, "setInterval", 2],
    [/\bnew\s+Worker\(\s*(["'`])[^"'`]*\1\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g, "queue", 2],
    [/\b[A-Za-z_$]*(?:[Qq]ueue|[Ww]orker|[Jj]obs?)[\w$]*\.process\(\s*(?:(["'`])[^"'`]*\1\s*,\s*)?(?:\d+\s*,\s*)?([A-Za-z_$][\w$]*)\s*\)/g, "queue", 2],
    [/\.consume\(\s*(?:(["'`])[^"'`]*\1|[A-Za-z_$][\w$.]*)\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g, "queue", 2],
    [/\.subscribe\(\s*(["'`])[^"'`]*\1\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g, "subscribe", 2],
    [/\b(?:wss|io|ws|socket|server)\.on\(\s*(["'`])connection\1\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g, "websocket", 2],
  ];
  for (const [re, how, g] of handed) {
    for (const m of code.matchAll(re)) {
      const name = m[g];
      if (!name || KEYWORDS.has(name)) continue;
      // a timer inside a function (a polling component, a retry loop) is no entry point; only one at the top level is
      if (how === "setInterval" && inRanges(ranges, at(m.index))) continue;
      const open = m.index + m[0].indexOf("(") + 1;
      push(m.index, name, how, how === "setInterval" || how === "websocket" ? null : firstLiteral(code, s, open));
    }
  }
  // decorators (NestJS and friends)
  for (const m of code.matchAll(/@(Cron|Interval|Timeout|EventPattern|MessagePattern|Process|OnQueueActive)\(([^\n]*)\)\s*\n\s*(?:public\s+|private\s+|protected\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/g)) {
    push(m.index, m[3], m[1] === "Cron" || m[1] === "Interval" || m[1] === "Timeout" ? m[1].toLowerCase() : "queue", firstLiteral(code, s, m.index + m[1].length + 2));
  }
  if (scheduled.length) out.scheduled = scheduled;
  return out;
}

const norm = (p) => {
  const parts = [];
  for (const x of String(p).replace(/\\/g, "/").split("/")) {
    if (!x || x === ".") continue;
    if (x === "..") parts.pop(); else parts.push(x);
  }
  return parts.join("/");
};
const dirOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const join = (dir, p) => norm(dir ? `${dir}/${p}` : p);
// a file that mounts a user interface (a React, React Native, Vue root)
const APP_ROOT = /\b(?:createRoot|hydrateRoot)\(|\bReactDOM\.(?:render|hydrate)\(|\bregisterRootComponent\(|\bAppRegistry\.registerComponent\(|\bcreateApp\([\s\S]{0,2000}?\.mount\(|\bnew\s+Vue\(/;
// build output → its source: `dist/main` → `src/main.ts` and friends
const OUT_DIR = /^(?:\.\/)?(?:dist|build|out|lib)\/(.+?)(?:\.[cm]?js)?$/;
const sourceAlts = (p) => { const m = OUT_DIR.exec(p); if (!m) return []; const b = m[1]; return [`src/${b}.ts`, `src/${b}.tsx`, `src/${b}.mts`, `src/${b}.js`, `src/${b}/index.ts`, `${b}.ts`, `${b}.js`]; };
const SCRIPT_FILE = /(?:^|\s)(?:node|nodemon|tsx|ts-node|ts-node-dev|bun|deno\s+run|python3?|uv\s+run|poetry\s+run\s+python)(?:\s+(?:watch|run|(?:-r|--require|--import|--loader|--env-file)\s+\S+|-[\w-]+(?:=\S+)?|--[\w-]+(?:=\S+)?))*\s+((?:\.{0,2}\/)?[\w@./-]+\.(?:[cm]?[jt]sx?|py)|(?:\.\/)?(?:dist|build|out|lib)\/[\w@./-]+)(?![\w@./-])/g;

/** The programs a manifest names. */
export function programsOf(rel, text) {
  const name = rel.split("/").pop();
  const dir = dirOf(rel);
  const out = [];
  const seen = new Set();
  const add = (file, fn, alts = [], module = false, extra = {}) => {
    const f = join(dir, file);
    const k = `${f}\0${fn || ""}`;
    if (!f || seen.has(k)) return;
    seen.add(k);
    const all = [...alts, ...sourceAlts(file)];
    out.push({ file: f, ...(fn ? { name: fn } : {}), ...(all.length ? { alts: all.map((a) => join(dir, a)) } : {}), ...(module ? { module: true } : {}), ...extra });
  };
  if (name === "index.html") {
    // `<script type="module" src="/src/main.tsx">` — a leading "/" is the page's own folder (Vite's root)
    for (const m of String(text ?? "").matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"':?#]+\.(?:[cm]?[jt]sx?))["'][^>]*>/gi)) add(m[1].replace(/^\//, ""), null, [], false, { page: true });
    return out;
  }
  if (name === "Procfile" || isContainerFile(rel)) { serversOf(rel, text, add); return out; }
  if (name === "package.json") {
    let pkg;
    try { pkg = JSON.parse(String(text ?? "")); } catch { return out; }
    if (typeof pkg?.bin === "string") add(pkg.bin);
    else if (pkg?.bin && typeof pkg.bin === "object") for (const v of Object.values(pkg.bin)) if (typeof v === "string") add(v);
    for (const v of Object.values(pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {})) {
      if (typeof v !== "string") continue;
      for (const m of v.matchAll(SCRIPT_FILE)) add(m[1]);
      if (/\bnest\s+start\b/.test(v)) add("src/main.ts", null, ["src/main.js", "main.ts"], true);
    }
    // Expo: the app component beside the manifest, or expo-router's `app/` folder
    if (/(^|\/)expo\/AppEntry(\.js)?$/.test(String(pkg?.main || ""))) add("App.tsx", null, ["App.ts", "App.jsx", "App.js"], false, { page: true });
    if (/^expo-router\/entry/.test(String(pkg?.main || ""))) add("app", null, [], false, { page: true, router: true });
    return out;
  }
  if (name === "pyproject.toml") {
    let section = "";
    for (const line of String(text ?? "").split("\n")) {
      const h = /^\s*\[([^\]]+)\]\s*$/.exec(line);
      if (h) { section = h[1].trim(); continue; }
      if (section !== "project.scripts" && section !== "tool.poetry.scripts") continue;
      const m = /^\s*[\w.-]+\s*=\s*["']([\w.]+):([A-Za-z_]\w*)["']/.exec(line);
      if (m) { const mod = m[1].replace(/\./g, "/"); add(`${mod}.py`, m[2], [`src/${mod}.py`, `${mod}/__init__.py`, `src/${mod}/__init__.py`]); }
    }
  }
  return out;
}

/** Fassung 8: a workspace PACKAGE (package.json with a `name`) → { name, entries: [source files, first that exists wins] } —
 *  `source`, `exports["."]`, `module`, `main`, `types` (build output mapped to its source), then `src/index.*`, `index.*`. */
export function packageOf(rel, text) {
  if (rel.split("/").pop() !== "package.json") return null;
  let pkg;
  try { pkg = JSON.parse(String(text ?? "")); } catch { return null; }
  if (typeof pkg?.name !== "string" || !pkg.name) return null;
  const dir = dirOf(rel);
  const dot = pkg.exports && typeof pkg.exports === "object" ? (pkg.exports["."] ?? pkg.exports) : pkg.exports;
  const fromExports = typeof dot === "string" ? [dot] : dot && typeof dot === "object" ? ["source", "import", "require", "default", "types"].map((k) => (typeof dot[k] === "string" ? dot[k] : dot[k]?.default)).filter((x) => typeof x === "string") : [];
  const raw = [pkg.source, ...fromExports, pkg.module, pkg.main, pkg.types].filter((x) => typeof x === "string");
  const files = [];
  for (const r of raw) files.push(...sourceAlts(r.replace(/\.d\.ts$/, ".js")), r);
  files.push(...["src/index.ts", "src/index.tsx", "src/index.js", "src/index.mjs", "index.ts", "index.js"]);
  return { name: pkg.name, entries: [...new Set(files.map((f) => join(dir, f)))] };
}

export const isManifest = (rel) => !/(^|\/)node_modules\//.test(rel) && (/(^|\/)(package\.json|pyproject\.toml|Procfile)$/.test(rel) || isContainerFile(rel)
  || (/(^|\/)index\.html$/.test(rel) && !/(^|\/)(dist|build|out|coverage|htmlcov|public)\//.test(rel)));
const isContainerFile = (rel) => /(^|\/)(Dockerfile([.-][\w.-]+)?|[\w.-]+\.Dockerfile|(docker-)?compose([.-][\w.-]+)?\.ya?ml)$/i.test(rel);

// Fassung 7: the command lines that start a SERVER — an ASGI/WSGI runner with `module:app`, `fastapi run|dev file.py`,
// `python -m pkg.mod`, or a script (SCRIPT_FILE). The module runs as a whole: the program is its top level (`module: true`).
const ASGI = /\b(?:uvicorn|gunicorn|hypercorn|daphne|granian)\b(?:\s+(?:-[\w-]+(?:(?:=|\s+)(?!-)\S+)?))*\s+([A-Za-z_][\w.]*):[A-Za-z_]\w*(?:\(\))?/g;
const FASTAPI_RUN = /\bfastapi\s+(?:run|dev)\s+((?:\.{0,2}\/)?[\w./-]+\.py)\b/g;
const PY_MODULE = /\bpython(?:3(?:\.\d+)?)?\s+(?:-[\w]+\s+)*-m\s+([A-Za-z_][\w.]*)/g;
// `python -m` of a tool, not of the project
const PY_TOOL_MODULE = /^(pip|venv|ensurepip|pytest|unittest|uvicorn|gunicorn|http\.server|alembic|celery|black|ruff|mypy|coverage)(\.|$)/;
function commandsOf(rel, text) {
  const s = String(text ?? "");
  const name = rel.split("/").pop();
  if (/^Procfile$/.test(name)) return s.split("\n").map((l) => l.replace(/^[\w-]+:\s*/, ""));
  if (/compose/i.test(name)) {
    const out = [];
    const lines = s.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*(?:command|entrypoint)\s*:\s*(.*)$/.exec(lines[i]);
      if (!m) continue;
      const v = m[1].trim();
      if (v && !/^[>|][+-]?$/.test(v)) { out.push(m[1].replace(/[[\]"',]/g, " ")); continue; }
      if (v) { // a block scalar (`>` / `|`): the more indented lines below it
        const indent = /^\s*/.exec(lines[i])[0].length;
        const parts = [];
        for (let j = i + 1; j < lines.length && (!lines[j].trim() || /^\s*/.exec(lines[j])[0].length > indent); j++) parts.push(lines[j].trim());
        out.push(parts.join(" "));
        continue;
      }
      const parts = [];
      for (let j = i + 1; j < lines.length && /^\s*-\s/.test(lines[j]); j++) parts.push(lines[j].replace(/^\s*-\s*/, "").replace(/["']/g, ""));
      out.push(parts.join(" "));
    }
    return out;
  }
  // Dockerfile: CMD / ENTRYPOINT (shell or JSON form), continued lines joined
  return s.replace(/\\\n/g, " ").split("\n").filter((l) => /^\s*(CMD|ENTRYPOINT)\b/i.test(l)).map((l) => l.replace(/^\s*(CMD|ENTRYPOINT)\s*/i, "").replace(/[[\]"',]/g, " "));
}
function serversOf(rel, text, add) {
  for (const cmd of commandsOf(rel, text)) {
    for (const m of cmd.matchAll(ASGI)) { const mod = m[1].replace(/\./g, "/"); add(`${mod}.py`, null, [`src/${mod}.py`, `${mod}/__init__.py`], true); }
    for (const m of cmd.matchAll(FASTAPI_RUN)) add(m[1], null, [], true);
    for (const m of cmd.matchAll(PY_MODULE)) { if (PY_TOOL_MODULE.test(m[1])) continue; const mod = m[1].replace(/\./g, "/"); add(`${mod}.py`, null, [`${mod}/__main__.py`, `src/${mod}.py`, `src/${mod}/__main__.py`], true); }
    for (const m of cmd.matchAll(SCRIPT_FILE)) add(m[1], null, [], true);
  }
}
