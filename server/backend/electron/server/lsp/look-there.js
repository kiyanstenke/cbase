// What a folder on a connected machine has for Python and for formatting. One small Node program per question,
// started over the seam (lsp/run.js) in the folder; nothing here reads a path of the machine itself.
//
// WHAT STANDS IN for a Python that is not installed (machine/platform/index.js `standIns`; the service names it in CBASE_STAND_INS) is none, neither itself nor
// through a link or a virtual environment made of it: starting it would open a dialog of the system there.
//
//   venvsAndPythons(target, { fresh })   { venvs: [{ folder, python }], pythons: [path] }: the virtual environments of the folder by the same walk as on
//                                        this server (`venvsCore`), then the Pythons in the PATH of the login shell there. Only looked at, none is
//                                        started: the status asks this, and a folder must not run anything by being shown. Remembered for HOLD_MS.
//                                        `{ chosen }`: `chosen` of the answer is that one, or null if it only stands in
//   versionsOf(target, kinds)            starts each candidate once and asks for its version: only for the action `interpreter`, as on this server
//   firstOf(target, candidates)          the first that can be run, or null; remembered likewise with `hold`
// THE CORES go as text into the program (Function#toString), so they refer to nothing but their parameters.
import process from "node:process";
import { runInProject } from "./run.js";

const HOLD_MS = 60_000;

/** The Python of a virtual environment, as a file or a link: its target often lies outside, and is not followed here. */
export function pythonCore(fs, path, folder) {
  for (const py of [path.join(folder, "bin", "python"), path.join(folder, "Scripts", "python.exe")]) {
    try { const st = fs.lstatSync(py); if (st.isFile() || st.isSymbolicLink()) return py; } catch { /* the other one */ }
  }
  return null;
}
/**
 * The virtual environments below `root` down to depth `o.depth`, shallowest first — `[{ folder, python }]`. Follows no link. Per folder `o.names`
 * directly (lstat — a full folder does not hide them), then at most `o.entryCap` entries for the next level (opendir: no whole folder in memory),
 * `o.entriesTotal` overall and `o.folderCap` folders.
 */
export function venvsCore(fs, path, root, o) {
  const isFolder = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
  const out = [];
  let level = [root], folders = 0, entries = 0;
  for (let depth = 1; depth <= o.depth && level.length; depth++) {
    const next = [];
    for (const folder of level) {
      for (const n of o.names) {
        const full = path.join(folder, n);
        if (isFolder(full)) { const py = pythonCore(fs, path, full); if (py) out.push({ folder: full, python: py }); }
      }
      if (depth === o.depth || folders >= o.folderCap || entries >= o.entriesTotal) continue;
      let dir;
      try { dir = fs.opendirSync(folder); } catch { continue; }
      const children = [];
      try {
        for (let i = 0; i < o.entryCap && entries < o.entriesTotal; i++) {
          const e = dir.readSync();
          if (!e) break;
          entries += 1;
          if (e.isDirectory() && !o.names.includes(e.name) && !o.notIn.includes(e.name)) children.push(e.name);
        }
      } catch { /* a folder that vanishes while being read */ } finally { try { dir.closeSync(); } catch { /* closed */ } }
      children.sort((a, b) => a.localeCompare(b));
      for (const k of children) {
        if (folders >= o.folderCap) break;
        folders += 1;
        next.push(path.join(folder, k));
      }
    }
    level = next;
  }
  return out;
}

/** Can this file be run? */
export function runsCore(fs, file) {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}
/** Does this file stand in for a program that is not there? */
export function standsInCore(fs, file, standIns) {
  try { return standIns.includes(fs.realpathSync(file)); } catch { return false; }
}
/** The Pythons in a PATH, each file once, in its order. A relative part of the PATH would be a folder of the project: passed over. */
export function pythonsCore(fs, path, list, runs) {
  const out = [], seen = new Set();
  for (const dir of String(list || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    let names;
    try { names = fs.readdirSync(dir).filter((n) => /^python(3(\.\d+)?)?(\.exe)?$/i.test(n)).sort(); } catch { continue; }
    for (const n of names) {
      const file = path.join(dir, n);
      if (out.length >= 50 || !runs(fs, file)) continue;
      const real = fs.realpathSync(file);
      if (!seen.has(real)) { seen.add(real); out.push(file); }
    }
  }
  return out;
}

const PROGRAM = `"use strict";
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process");
${[pythonCore, venvsCore, runsCore, standsInCore, pythonsCore].map(String).join("\n")}
const [what, given] = process.argv.slice(1);
const o = JSON.parse(given);
const env = Object.entries(process.env).find(([n]) => n.toUpperCase() === "PATH");
const standIns = JSON.parse(process.env.CBASE_STAND_INS || "[]");
const standsIn = (file) => standsInCore(fs, file, standIns);
const runs = (fs, file) => runsCore(fs, file) && !standsIn(file);
// A script of a virtual environment starts the Python beside it.
const formats = (file) => runs(fs, file) && !standsIn(path.join(path.dirname(file), "python"));
const answer = {
  look: () => ({ venvs: venvsCore(fs, path, o.root, o).filter((v) => !standsIn(v.python)), pythons: pythonsCore(fs, path, env && env[1], runs), chosen: o.chosen && !standsIn(o.chosen) ? o.chosen : null }),
  first: () => ({ first: o.files.find(formats) || null }),
  versions: () => ({ rows: o.kinds.flatMap(([kind, file]) => {
    if (!runs(fs, file)) return [];
    const r = spawnSync(file, ["-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"], { encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" });
    const version = String(r.stdout || "").trim();
    return r.status === 0 && /^\\d+\\.\\d+\\.\\d+$/.test(version) ? [{ kind, path: file, real: fs.realpathSync(file), version }] : [];
  }) }),
}[what]();
process.stdout.write(JSON.stringify(answer) + "\\n");
`;

async function ask(target, what, o, deadlineMs = 15_000) {
  const r = await runInProject(target.instance, process.execPath, ["-e", PROGRAM, "--", what, JSON.stringify(o)], { cwd: target.root, deadlineMs, maxBytes: 1024 * 1024 });
  if (r.code !== 0) throw new Error(String(r.stderr || "").trim().split("\n").slice(-2).join(" ") || `Exit ${r.code}`);
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

const held = new Map(); // key → { at, answer: promise }
function hold(key, fresh, question) {
  const old = held.get(key);
  if (!fresh && old && Date.now() - old.at < HOLD_MS) return old.answer;
  const now = { at: Date.now(), answer: question() };
  held.set(key, now);
  now.answer.catch(() => { if (held.get(key) === now) held.delete(key); }); // a machine that was away is no answer
  for (const [k, v] of held) if (Date.now() - v.at >= HOLD_MS) held.delete(k);
  return now.answer;
}
/** Test seam, and whoever changes something there: forget what was remembered. */
export function forgetLooks() { held.clear(); }

/** `caps`: { depth, names, notIn, folderCap, entryCap, entriesTotal } (lsp/interpreter.js) */
export const venvsAndPythons = (target, caps, { fresh = false, chosen = null } = {}) => hold(`look ${target.instance.identifier} ${chosen}`, fresh, () => ask(target, "look", { root: target.root, ...caps, chosen }));
export const versionsOf = async (target, kinds) => (await ask(target, "versions", { kinds: kinds.slice(0, 30) }, 60_000)).rows;
export const firstOf = (target, files, { fresh = false } = {}) => (files.length ? hold(`first ${target.instance.identifier} ${files.join("\0")}`, fresh, () => ask(target, "first", { files })) : Promise.resolve({ first: null })).then((r) => r.first);
