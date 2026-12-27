// The project's formatter — registered in server.js through lsp/actions.js `setFormatter(projectFormatter)` and
// `setStatusAddition(statusAddition)`.
//
// WHICH. JS/TS/JSON/YAML: Prettier, if `node_modules/.bin/prettier` exists from the file upward to the project folder (nearest
// first). Python: ruff (`ruff format … -`), otherwise black (`black -q … -`) — searched in the `bin/` of the effective interpreter
// (lsp/interpreter.js: the project's choice or automatic) and in every `.venv`/`venv` from the file upward. If there is none, the
// result is null and lsp/actions.js formatDocument takes the server's formatter (JSON and YAML can, basedpyright cannot) —
// otherwise `{ supported: false, reason: "missing" }`.
//
// WHERE. Whether a candidate is executable is decided by THE CONTAINER: one process in the instance (lsp/run.js, `sh -c`) names
// the first executable one; a second starts it with the text on stdin, `--stdin-filepath` (Prettier) or `--stdin-filename` (ruff,
// black) with the file's path for the configuration, `cwd` = project folder. The answer is ONE edit over the whole document (or
// none if nothing changes); a range is passed as `--range-start/--range-end` (Prettier, UTF-16 offsets like JS), `--range` (ruff,
// 1-based, columns in characters) or `--line-ranges` (black, whole lines). If the formatter fails (syntax error) that is a 400
// with its message, not a silent fallback to the server.
//
// WHAT THE STATUS SAYS (statusAddition, synchronous — `status` starts nothing): for paths INSIDE the project folder B looks itself
// (lstat, follows no link); a formatter outside (ruff in the container's /usr/local/bin) cannot be seen there — the status then
// names the server's or none, `format` still finds it (execution in the container). `features` gets `format` if a project
// formatter is visible (Python without ruff/black and without server formatting ⇒ no `format`). Plus `interpreter` for Python,
// even without a running session.
//
// ON A CONNECTED MACHINE (lsp/there.js) the same candidates in the same order, asked there (lsp/look-there.js); the status is then a promise and sees what
// can be run, outside the folder too. The formatter found is started by the Node of the service, which stands behind the PATH of the person: a
// Prettier begins with "#!/usr/bin/env node", and as on this server there is always one.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { T } from "../i18n.js";
import { LspError } from "./documents.js";
import { interpreterFor, venvsOfTheFile, ownInterpreterThere } from "./interpreter.js";
import { firstOf } from "./look-there.js";
import { runInProject } from "./run.js";
import { offsetOf, positionOf, relativeUnder, lineBeginnings, rulesOf } from "./text.js";
import { isThere } from "./there.js";

const PRETTIER_LANGUAGES = new Set(["ts", "json", "yaml"]);
const FORMAT_DEADLINE_MS = 30_000;

// The folders from `abs` upward to `root` (both inclusive), nearest first; if `abs` is not below it, only the root.
function folderUpward(abs, root, inst = null) {
  if (isThere(inst)) {
    const { dirname } = rulesOf(inst);
    const out = [];
    for (let folder = abs && relativeUnder(root, abs, inst) !== null ? dirname(abs) : root; ; folder = dirname(folder)) { out.push(folder); if (folder === root) return out; }
  }
  const base = path.resolve(String(root || ""));
  let folder = abs ? path.dirname(path.resolve(String(abs))) : base;
  if (folder !== base && relativeUnder(base, folder) === null) folder = base;
  const out = [];
  for (;;) { out.push(folder); if (folder === base) break; folder = path.dirname(folder); }
  return out;
}

/**
 * The candidates in the order in which they apply: `[{ name, path }]` — Prettier per folder upward; Python ruff before black,
 * each in the interpreter's `bin/`, then in the venvs of the file.
 */
export function formatterCandidates(target, language, abs) {
  if (isThere(target.instance)) throw new TypeError("on a machine the candidates are asked there (candidatesThere)");
  const root = path.resolve(String(target.root));
  if (PRETTIER_LANGUAGES.has(language)) return folderUpward(abs, root).map((o) => ({ name: "prettier", path: path.join(o, "node_modules", ".bin", "prettier") }));
  if (language !== "python") return [];
  const bins = [];
  let interp = null;
  try { interp = interpreterFor({ projectId: target.projectId, instance: target.instance || null, root }); } catch { interp = null; }
  if (interp && path.isAbsolute(interp)) bins.push(path.dirname(interp));
  for (const v of venvsOfTheFile(abs || path.join(root, "_"), root)) bins.push(path.join(v, "bin"));
  const unique = [...new Set(bins)];
  return ["ruff", "black"].flatMap((name) => unique.map((b) => ({ name, path: path.join(b, name) })));
}

async function candidatesThere(target, language, abs) {
  const { instance: inst, root } = target;
  const { join, dirname, isAbsolute } = rulesOf(inst);
  if (PRETTIER_LANGUAGES.has(language)) return folderUpward(abs, root, inst).map((o) => ({ name: "prettier", path: join(o, "node_modules", ".bin", "prettier") }));
  if (language !== "python") return [];
  const interpreter = await ownInterpreterThere(target);
  const bins = [...(interpreter && isAbsolute(interpreter) ? [dirname(interpreter)] : []), ...venvsOfTheFile(abs || join(root, "_"), root, inst).map((v) => join(v, "bin"))];
  return ["ruff", "black"].flatMap((name) => [...new Set(bins)].map((b) => ({ name, path: join(b, name) })));
}

// Does B see the candidate in the project folder? (Header: only there, and without following a link.)
function inBVisible(target, filePath) {
  if (relativeUnder(path.resolve(String(target.root)), filePath) === null) return false;
  try { const st = fs.lstatSync(filePath); return st.isFile() || st.isSymbolicLink(); } catch { return false; }
}

/** The project's formatter as B sees it (synchronous, for the status) — name or null. */
export function formatterView(target, language, abs = null) {
  return formatterCandidates(target, language, abs).find((k) => inBVisible(target, k.path))?.name || null;
}

// The first candidate the container can execute — ONE process.
const FIND_SCRIPT = "for p in \"$@\"; do if [ -f \"$p\" ] && [ -x \"$p\" ]; then printf '%s\\n' \"$p\"; exit 0; fi; done; exit 1";
async function firstExecutable(target, candidates, { fresh = true } = {}) {
  if (!candidates.length) return null;
  if (isThere(target.instance)) { const file = await firstOf(target, candidates.map((k) => k.path), { fresh }); return candidates.find((k) => k.path === file) || null; }
  const r = await runInProject(target.instance || null, "sh", ["-c", FIND_SCRIPT, "sh", ...candidates.map((k) => k.path)], { cwd: target.root, deadlineMs: 10_000, maxBytes: 64 * 1024 });
  const filePath = r.code === 0 ? String(r.stdout || "").split("\n")[0].trim() : "";
  return filePath ? candidates.find((k) => k.path === filePath) || null : null;
}

const LAUNCH = `const { spawn } = require("node:child_process"), path = require("node:path");
const [file, ...args] = process.argv.slice(1);
const name = Object.keys(process.env).find((n) => n.toUpperCase() === "PATH") || "PATH";
spawn(file, args, { stdio: "inherit", env: { ...process.env, [name]: [process.env[name], path.dirname(process.execPath)].filter(Boolean).join(path.delimiter) } })
  .on("error", (e) => { process.stderr.write(e.message + "\\n"); process.exitCode = 127; }).on("close", (code) => { process.exitCode ??= code ?? 1; });`;
const call = (target, file, given) => (isThere(target.instance) ? [process.execPath, ["-e", LAUNCH, "--", file, ...given]] : [file, given]);

// Column in characters (code points), 1-based — for ruff `--range`.
function characterColumn(text, pos) {
  const anf = lineBeginnings(text);
  const o = offsetOf(text, pos, anf);
  const p = positionOf(text, o, anf);
  return [...String(text).slice(anf[p.line], o)].length + 1;
}

function args(name, abs, text, range) {
  if (name === "prettier") {
    const r = range ? ["--range-start", String(offsetOf(text, range.start)), "--range-end", String(offsetOf(text, range.end))] : [];
    return ["--stdin-filepath", abs, ...r];
  }
  if (name === "ruff") {
    const r = range ? [`--range=${range.start.line + 1}:${characterColumn(text, range.start)}-${range.end.line + 1}:${characterColumn(text, range.end)}`] : [];
    return ["format", "--stdin-filename", abs, ...r, "-"];
  }
  const r = range ? [`--line-ranges=${range.start.line + 1}-${Math.max(range.start.line, range.end.line) + 1}`] : [];
  return ["-q", "--stdin-filename", abs, ...r, "-"];
}

/**
 * The formatter (lsp/actions.js setFormatter): `{ target, language, abs, text, range }` → `{ edits, formatter }` or null (no
 * formatter in the project ⇒ the server's). Throws LspError if the formatter fails.
 */
export async function projectFormatter({ target, language, abs, text, range }) {
  const k = await firstExecutable(target, isThere(target.instance) ? await candidatesThere(target, language, abs) : formatterCandidates(target, language, abs));
  if (!k) return null;
  const r = await runInProject(target.instance || null, ...call(target, k.path, args(k.name, abs, text, range)), { cwd: target.root, stdin: text, deadlineMs: FORMAT_DEADLINE_MS });
  if (r.cap) {
    throw new LspError(r.cap === "deadline" ? 504 : 400, { error: T`${k.name}: limit reached (${r.cap === "deadline" ? `${FORMAT_DEADLINE_MS / 1000} s` : T("output")}) — nothing formatted` });
  }
  if (r.code !== 0) {
    const notice = String(r.stderr || "").trim().split("\n").slice(-6).join("\n") || `Exit ${r.code}`;
    throw new LspError(400, { error: `${k.name}: ${notice}` });
  }
  const fresh = String(r.stdout ?? "");
  if (fresh === text) return { edits: [], formatter: k.name };
  return { edits: [{ range: { start: { line: 0, character: 0 }, end: positionOf(text, text.length) }, newText: fresh }], formatter: k.name };
}

/** The addition to an entry of `status` (lsp/actions.js setStatusAddition; header "WHAT THE STATUS SAYS"). */
export function statusAddition(target, e) {
  if (isThere(target.instance)) return additionThere(target, e);
  const z = {};
  if (e.language === "python" && !e.interpreter) {
    let i = null;
    try { i = interpreterFor({ projectId: target.projectId, instance: target.instance || null, root: target.root }); } catch { i = null; }
    if (i) z.interpreter = i;
  }
  if (e.state === "ready") {
    const f = formatterView(target, e.language, target.abs || null);
    const features = Array.isArray(e.features) ? e.features : [];
    if (f) { z.formatter = f; if (!features.includes("format")) z.features = [...features, "format"]; }
    else if (features.includes("format")) z.formatter = "server";
  }
  return z;
}
async function additionThere(target, e) {
  const z = {};
  if (e.state === "missing") return z; // nothing works with it yet
  if (e.language === "python" && !e.interpreter) z.interpreter = await interpreterFor(target); // null: there is no Python there
  if (e.state !== "ready") return z;
  const k = await firstExecutable(target, await candidatesThere(target, e.language, target.abs || null), { fresh: false });
  if (k) { z.formatter = k.name; if (!e.features.includes("format")) z.features = [...e.features, "format"]; } else if (e.features.includes("format")) z.formatter = "server";
  return z;
}
