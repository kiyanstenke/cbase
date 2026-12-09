// The entry points of the code map (spec "Codekarte", Fassung 3, N2) from the SOURCE TEXT and the package manifests — pure, no
// language server. HTTP routes are NOT here: they are http.js routeDeclarations (graph.js turns every route with a handler into an
// entry). What lives here — everything "recognised, not proven" except where the file says so itself:
//
// PER SOURCE FILE — entryFacts(text, language, ranges) → { mainCalls?, mainGuard?, topCalls?, scheduled? }
//   mainGuard   the file declares itself a program: a shebang (`#!`), `require.main === module`, `import.meta.main`, a comparison
//               of `import.meta.url` with `process.argv[1]` (JS/TS), `if __name__ == "__main__":` (Python)
//   mainCalls   Python: the calls inside the `__main__` block, [{ at, name }]
//   topCalls    JS/TS: calls of a bare name OUTSIDE every function range (`ranges` = the outline's functions), [{ at, name }] —
//               they count only when the file is a program (mainGuard, or named by a manifest)
//   scheduled   [{ at, name, how, arg? }] a function handed to a scheduler or a queue: `cron.schedule(expr, f)`, `new CronJob(expr, f)`,
//               `schedule.scheduleJob([name,] expr, f)`, `setInterval(f, ms)` at the top level only, `new Worker(queue, f)`, `<…queue|worker|job…>.process(f)`, `x.consume(q, f)`,
//               `x.subscribe(topic, f)`, `scheduler.add_job(f, …)`, `schedule.every(…).do(f)`; a decorated `def`/method:
//               `@x.scheduled_job(…)`, `@x.task`, `@shared_task`, `@x.on_event("startup")`, `@Cron(…)`, `@Interval(…)`,
//               `@x.websocket(…)` is a route (http.js). `how` names the mechanism, `arg` its first literal argument.
//
// PER MANIFEST — programsOf(rel, text) → [{ file, name? }]
//   package.json   `bin` (string or object) and the files a script runs (`node x.js`, `tsx [watch] x.ts`, `ts-node x.ts`, `bun x`,
//                  `deno run … x`, `python x.py`), relative to the manifest's folder
//   pyproject.toml `[project.scripts]` / `[tool.poetry.scripts]` `name = "pkg.mod:func"` → { file: "pkg/mod.py", name: "func",
//                  alts: ["src/pkg/mod.py", "pkg/mod/__init__.py", "src/pkg/mod/__init__.py"] } (all beside the manifest; graph.js
//                  takes the first that is indexed)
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
const SCRIPT_FILE = /(?:^|\s)(?:node|nodemon|tsx|ts-node|ts-node-dev|bun|deno\s+run|python3?|uv\s+run|poetry\s+run\s+python)(?:\s+(?:watch|run|(?:-r|--require|--import|--loader|--env-file)\s+\S+|-[\w-]+(?:=\S+)?|--[\w-]+(?:=\S+)?))*\s+((?:\.{0,2}\/)?[\w@./-]+\.(?:[cm]?[jt]sx?|py))\b/g;

/** The programs a manifest names. */
export function programsOf(rel, text) {
  const name = rel.split("/").pop();
  const dir = dirOf(rel);
  const out = [];
  const seen = new Set();
  const add = (file, fn, alts = []) => {
    const f = join(dir, file);
    const k = `${f}\0${fn || ""}`;
    if (!f || seen.has(k)) return;
    seen.add(k);
    out.push({ file: f, ...(fn ? { name: fn } : {}), ...(alts.length ? { alts: alts.map((a) => join(dir, a)) } : {}) });
  };
  if (name === "package.json") {
    let pkg;
    try { pkg = JSON.parse(String(text ?? "")); } catch { return out; }
    if (typeof pkg?.bin === "string") add(pkg.bin);
    else if (pkg?.bin && typeof pkg.bin === "object") for (const v of Object.values(pkg.bin)) if (typeof v === "string") add(v);
    for (const v of Object.values(pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {})) {
      if (typeof v !== "string") continue;
      for (const m of v.matchAll(SCRIPT_FILE)) add(m[1]);
    }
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

export const isManifest = (rel) => /(^|\/)(package\.json|pyproject\.toml)$/.test(rel) && !/(^|\/)node_modules\//.test(rel);
