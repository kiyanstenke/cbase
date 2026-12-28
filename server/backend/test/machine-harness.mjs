// A fake connected machine for the backend tests, and a watch over the backend while one is connected.
//
// THE FAKE IS THE REAL SERVICE IN A COSTUME: a child process of this file that runs machine/service.js and changes only what it says about
// itself — its capabilities, its version, the way it writes paths. So it cannot drift away from the service; machine-protocol.test.js runs
// the contract cases against it, in both ways of writing paths.
//   startFakeMachine({ url, headers, limits, paths, can, programs, scripts, version })
//     → { home, remote, local(p), remoteOf(p), noted(ch, n), wrote(text), forgotten(), fullDisk(on), crash(o), crashNoted(o), restart(), second(),
//         wiped(), close() }
//     `paths: "win32"`: the machine calls its folders `C:\cbase-fake\…`; `local(p)` is where this computer keeps them. What a process of the
//     machine is given (program, args, environment, working folder) is translated back, what it prints is not.
//     `headers`: of the upgrade, what the gateway would set. `says`: { name, maxChats, update, grants } of its hello.
//     `scripts`: { claude: (home) => "<source of a fake cli>" } — written into the folder of the machine, where the fake also reports: the
//     server it talks to may crash without taking it along.
//     `bin`: a folder whose programs the machine finds before all others (fake-machine-docker.mjs).
//     `standIns`: [file] of this computer that its system has in place of a program that is not installed (machine/platform/index.js).
//     `brought(home)` → { sealed, npm }: the lists the service sets programs up from, and its npm (machine/programs.js).
//     `programs`: { claude: ["<node>", "<fake cli>"] } — what the service would have installed itself.
//
//   watchBackend({ machine }) → { violations, restore() }
//     Every access of THIS process through node:fs to a folder of the machine, and every signal to a number this process did not start, is
//     noted in `violations`: on a real machine it would read the server's own disk or hit a foreign process.
import childProcess, { fork } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const COSTUME = "--as-fake-machine";
const FULL_DISK = new URL("../../../machine/test/full-disk.mjs", import.meta.url).href;
export const WINDOWS_HOME = "C:\\cbase-fake";

// A list of paths reaches the file program on its stdin (runtime/fileAccess.js): this makes it paths of this computer, as the frame does for arguments.
function listsBack(home) {
  const file = path.join(home, "lists-back.cjs");
  fs.writeFileSync(file, `const fs = require("node:fs"), read = fs.readFileSync, [from, to] = ${JSON.stringify([WINDOWS_HOME, home])};
    const back = (x) => (typeof x === "string" ? (x === from || x.startsWith(from + "\\\\") ? to + x.slice(from.length).replaceAll("\\\\", "/") : x) : Array.isArray(x) ? x.map(back) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, back(v)])) : x);
    fs.readFileSync = (f, ...rest) => (f === 0 && process.argv[1] !== "write" ? Buffer.from(JSON.stringify(back(JSON.parse(read(0, "utf8"))))) : read(f, ...rest));`);
  return file;
}
// ── The costume (in the child process) ───────────────────────────────────────────────────────────────────────────────────
const translate = (from, fromSep, to, toSep) => (p) => {
  if (typeof p !== "string" || (p !== from && !p.startsWith(from + fromSep))) return p;
  return to + p.slice(from.length).split(fromSep).join(toSep);
};

async function beMachine({ url, headers, limits, paths, can, programs, version, says, home, brought, standIns }) {
  const { platformFor } = await import("../../../machine/platform/index.js");
  const { startService } = await import("../../../machine/service.js");
  const real = await platformFor();
  const platform = { ...real, can: async (measured) => can ?? (await real.can(measured)), ...(standIns ? { standIns: () => standIns } : {}) };
  // The trash of the machine is a folder of its own: nothing of a test comes into that of the person who runs it.
  platform.trash = async (target) => { fs.mkdirSync(path.join(home, "trash"), { recursive: true }); fs.renameSync(target, path.join(home, "trash", path.basename(target))); return true; };
  const win = paths === "win32";
  const out = win ? translate(home, "/", WINDOWS_HOME, "\\") : (p) => p;
  const back = win ? translate(WINDOWS_HOME, "\\", home, "/") : (p) => p;
  const each = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
  let starts = 0;
  const standing = path.join(home, "stands-at");
  const standsAt = (n) => { try { while (Number(fs.readFileSync(standing, "utf8")) === n) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } catch { /* it goes on */ } };
  const service = await startService({
    url, headers, limits, platform, programs,
    paths: { service: path.join(home, "service"), copies: path.join(home, "copies"), logs: path.join(home, "logs"), tmp: path.join(home, "tmp") },
    dress: {
      brought,
      hello: { paths, platform: { os: "fake", arch: "fake", name: "Fake machine" }, ...(version ? { v: version } : {}), ...(says ? { machine: says } : {}) },
      outbound(f) {
        if (f.t === "hello") return { ...f, roots: each(f.roots, out) };
        if (f.t === "result" && f.ok) return { ...f, body: each(f.body, out) };
        if (f.t === "can" && says) return { ...f, machine: says };
        return f;
      },
      inbound(f) {
        fs.appendFileSync(path.join(home, "service", "frames.jsonl"), `${JSON.stringify(f)}\n`);
        if (f.t === "start") standsAt(++starts);
        if (f.t === "start") return { ...f, program: back(f.program), cwd: back(f.cwd), args: [...(win && f.purpose === "file" ? ["-r", listsBack(home)] : []), ...f.args.map(back)], env: each(f.env, back) };
        return f.t === "op" ? { ...f, args: each(f.args, back) } : f;
      },
    },
  });
  process.on("message", (m) => { if (m.says) { says = m.says; service.said(); } else service.close({ end: true }).then(() => process.exit(0)); });
  process.once("disconnect", () => service.close({ end: true }).then(() => process.exit(0))); // the test is gone: leave nothing behind
}

/** In the process of the server: the machine is removed as by a person (machines/routes.js "removed") — its turns end, and so does what works beside them. */
export async function removeMachine(id) {
  const [store, { disconnect }] = await Promise.all([import("../electron/server/store.js"), import("../electron/server/machines/channel.js")]);
  const gone = store.forgetMachine(id);
  disconnect(id);
  return gone;
}

// ── The harness (in the test) ────────────────────────────────────────────────────────────────────────────────────────────
export async function startFakeMachine({ url, headers = {}, limits = {}, paths = "posix", can = null, programs = {}, scripts = {}, version = null, says = null, bin = null, brought = null, standIns = null }) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-fake-machine-")));
  for (const d of ["tmp", "person", "pids", "gates"]) fs.mkdirSync(path.join(home, d));
  for (const [name, source] of Object.entries(scripts)) {
    const file = path.join(home, `fake-${name}.cjs`);
    fs.writeFileSync(file, source(home));
    programs = { ...programs, [name]: [process.execPath, file] };
  }
  // Whatever the login shell of this computer does to the PATH, the folder stands first in it.
  if (bin) for (const name of [".zprofile", ".zshrc", ".bash_profile", ".profile"]) fs.writeFileSync(path.join(home, "person", name), `export PATH="${bin}:$PATH"\n`);
  if (brought) brought = brought(home);
  const full = path.join(home, "full-disk");
  let child;
  let over;
  const service = () => {
    // A home of its own: nothing of the person who runs the test is read.
    const env = { ...process.env, HOME: path.join(home, "person"), USERPROFILE: path.join(home, "person"), ZDOTDIR: path.join(home, "person"), CBASE_TEST_FULL_DISK: full, ...(bin ? { PATH: `${bin}:${process.env.PATH}` } : {}) };
    for (const n of ["NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[n];
    const o = JSON.stringify({ url, headers, limits: { freeDisk: 0, ...limits }, paths, can, programs, version, says, home, brought, standIns });
    const started = fork(SELF, [COSTUME, o], { env, execArgv: ["--disable-warning=ExperimentalWarning", "--import", FULL_DISK], stdio: ["ignore", "inherit", "inherit", "ipc"] });
    return [started, new Promise((r) => started.once("exit", r))];
  };
  const run = () => { [child, over] = service(); };
  run();
  const win = paths === "win32";
  const processes = path.join(home, "service", "run");
  // Beside the folders of the processes, numbered, lies what the service notes of those that left something behind (strays.json).
  const folders = () => { try { return fs.readdirSync(processes).filter((n) => /^\d+$/.test(n)); } catch { return []; } };
  const all = () => folders().map((n) => { try { return JSON.parse(fs.readFileSync(path.join(processes, n, "about.json"), "utf8")); } catch { return null; } });
  const about = (ch) => all().find((a) => a?.ch === ch);
  const journal = () => folders().flatMap((n) => fs.readdirSync(path.join(processes, n)).filter((f) => /^(out|err)\./.test(f)).map((f) => { try { return fs.readFileSync(path.join(processes, n, f), "utf8"); } catch { return ""; } })).join("\n");
  const until = async (is) => { while (!is()) await new Promise((r) => setTimeout(r, 10)); };
  const crash = async ({ between = () => {}, limits: other = {} } = {}) => { child.kill("SIGKILL"); await over; await between(processes); limits = { ...limits, ...other }; run(); };
  return {
    home,
    remote: win ? WINDOWS_HOME : home,
    local: win ? translate(WINDOWS_HOME, "\\", home, "/") : (p) => p,
    remoteOf: win ? translate(home, "/", WINDOWS_HOME, "\\") : (p) => p,
    /** Every control frame the server sent. */
    frames: () => fs.readFileSync(path.join(home, "service", "frames.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)),
    /** It stands still, as a whole, with the n-th start from now on in its hands: → { reached(), on() } */
    standsAt: (n) => {
      const [file, starts] = [path.join(home, "stands-at"), () => fs.readFileSync(path.join(home, "service", "frames.jsonl"), "utf8").split("\n").filter((l) => l && JSON.parse(l).t === "start").length];
      const at = starts() + n;
      fs.writeFileSync(file, String(at));
      return { reached: () => starts() >= at, on: () => fs.rmSync(file, { force: true }) };
    },
    /** Resolves when the service has noted the start time of the process: only then a crash lets it end the process afterwards. */
    noted: (ch, children = 0) => until(() => about(ch)?.startedAt && about(ch).family.length >= children),
    /** Resolves when all processes of the machine wrote this much, delivered or not. */
    wrote: (text) => until(() => journal().includes(text)),
    /** Resolves when the server has forgotten every process, as after every run. */
    forgotten: () => until(() => folders().length === 0),
    /** The service comes back without everything it knew about processes. What it ran lives on and nobody finds it any more: the test ends it. */
    wiped: async () => { child.kill("SIGKILL"); await over; fs.rmSync(processes, { recursive: true, force: true }); run(); },
    /** The service dies in the middle of its work and is started again, as its autostart would: after `between(folder of the processes)`, with other limits. */
    crash,
    /** The same, once the start time of everything that runs is noted. */
    crashNoted: async (o) => { await until(() => all().every((a) => a?.startedAt || a?.exit)); await crash(o); },
    /** What its next hello says about it: { name, maxChats, update, grants } (machine/runner.js). */
    says: (o) => { says = o; },
    /** It says so now, on the connection that stands. */
    tells: (o) => { says = o; child.send({ says }); },
    /** The service ends in order, as at an update or when the person signs out, and is started again. */
    restart: async () => { child.send("close"); await over; run(); },
    /** The computer sleeps, as a whole for its service: it stands still, and goes on where it was. */
    sleeps: (on = true) => child.kill(on ? "SIGSTOP" : "SIGCONT"),
    /** Another service on the same folder. → its exit code */
    second: () => service()[1],
    fullDisk: async (on) => { if (on) fs.writeFileSync(full, ""); else fs.rmSync(full); },
    close: async () => { if (child.connected) child.send("close"); await over; fs.rmSync(home, { recursive: true, force: true }); },
  };
}

export function watchBackend({ machine }) {
  const violations = [];
  const roots = [...new Set([machine.home, machine.remote])];
  const undo = [];
  const text = (p) => (p instanceof URL ? (p.protocol === "file:" ? fileURLToPath(p) : "") : Buffer.isBuffer(p) ? p.toString() : typeof p === "string" ? p : "");
  const hits = (p) => { const t = text(p); return t && roots.some((r) => t.includes(r) || path.resolve(t).startsWith(r)); };
  const wrap = (object, name, look) => {
    const original = object[name];
    const watched = function watched(...args) { look(args); return Reflect.apply(original, this, args); };
    object[name] = Object.assign(watched, original);
    if (original.native) watched.native = function native(...args) { look(args); return original.native(...args); };
    undo.push(() => { object[name] = original; });
  };
  for (const [object, prefix] of [[fs, "fs"], [fs.promises, "fs.promises"]]) {
    for (const name of Object.keys(object)) {
      if (typeof object[name] !== "function" || /^[A-Z_]/.test(name)) continue;
      const paths = /^(rename|link|symlink|copyFile|cp)/.test(name) ? 2 : 1; // the second of the others is content
      wrap(object, name, (args) => { const p = args.slice(0, paths).find(hits); if (p !== undefined) violations.push(`${prefix}.${name}(${text(p)})`); });
    }
  }
  const mine = new Set();
  const spawn = childProcess.ChildProcess.prototype.spawn;
  childProcess.ChildProcess.prototype.spawn = function watched(...args) { const r = spawn.apply(this, args); if (this.pid) mine.add(this.pid); return r; };
  undo.push(() => { childProcess.ChildProcess.prototype.spawn = spawn; });
  wrap(process, "kill", ([pid, signal]) => { if (signal !== 0 && !mine.has(Math.abs(pid)) && pid !== process.pid) violations.push(`process.kill(${pid}, ${signal})`); });
  syncBuiltinESMExports(); // `import { readFileSync } from "node:fs"` sees it too
  return { violations, restore() { while (undo.length) undo.pop()(); syncBuiltinESMExports(); } };
}

if (process.argv[2] === COSTUME) await beMachine(JSON.parse(process.argv[3]));
