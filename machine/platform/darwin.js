// macOS. What Node cannot do is asked of the signed starter (darwin/starter.js); without it — the service runs from the repository — those
// functions answer "cannot". The contract is in index.js.
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setAutostart } from "./darwin/launch-agent.js";
import { noDialogBelow, standInsBelow } from "./darwin/developer-tools.js";
import { signedLike, teamOf } from "./darwin/signature.js";
import { native, ownScope, processesHelper, starter } from "./darwin/starter.js";
import { FUNCTIONS, markIn } from "./index.js";
import { ask as run, docker, endpoint, familyIn, loginShell, makeStop } from "./posix-common.js";

export const paths = (home = os.homedir()) => {
  const library = path.join(home, "Library");
  return { service: path.join(library, "Application Support", "cbase Machine"), copies: path.join(home, "cbase"), logs: path.join(library, "Logs", "cbase Machine"), tmp: os.tmpdir() };
};

/** The one of System Settings, General, About. What a router calls this Mac in its network is `os.hostname()`. */
export const name = async () => (await run("scutil", ["--get", "ComputerName"]))?.trim() || FUNCTIONS.name;

const CAFFEINATE = "/usr/bin/caffeinate";
export async function can({ terminal = false, env = process.env } = {}) {
  const [hasDocker, xcode, more] = await Promise.all([docker(env), standIns(env).includes("/usr/bin/xcodebuild") ? null : run("xcodebuild", ["-version"], { env }), native("can").catch(() => null)]);
  const chrome = [os.homedir(), "/"].some((base) => fs.existsSync(path.join(base, "Applications/Google Chrome.app")));
  return [
    terminal && "terminal", hasDocker && "docker", xcode && "ios-build", chrome && "browser", more?.confirm && "confirm", more?.notify && "notify",
    fs.existsSync(CAFFEINATE) && "awake", more?.hardwareKey && "hardware-key",
  ].filter(Boolean);
}

// What the Secure Enclave gives out is a handle that works only in this very computer; it lies beside the rest of the service.
const keyFile = () => path.join(paths().service, "key");
const needed = (answer) => { if (!answer) throw new Error("the key of this machine needs cbase Machine as an installed app: its starter was not found"); return answer; };
export const key = {
  async create() { fs.mkdirSync(paths().service, { recursive: true, mode: 0o700 }); return needed(await native("key-create", [keyFile()])).publicKey; },
  sign: async (bytes) => needed(await native("key-sign", [keyFile()], bytes)).signature,
  remove: async () => fs.rmSync(keyFile(), { force: true }),
};

const inC = { env: { ...process.env, LC_ALL: "C" } };
async function rows({ scoped = false, named = false } = {}) {
  // `-E` adds the environment behind the command: that of the person's own processes, except of Apple's own programs.
  const [out, scopes, names] = await Promise.all([
    run("ps", ["-axEww", "-o", "pid=,ppid=,pgid=,stat=,lstart=,command="], inC),
    scoped ? run(processesHelper(), []) : null,
    named ? run("ps", ["-axww", "-o", "pid=,comm="], inC) : null,
  ]);
  if (out === null) throw new Error("the process list cannot be read");
  const table = (text) => new Map((text || "").split("\n").map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2]]));
  const [scopeOf, nameOf] = [table(scopes), table(names)];
  return out.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)(.*)$/.exec(l)).filter((m) => m && !m[4].startsWith("Z"))
    .map(([, pid, ppid, pgid, , at, rest]) => ({
      pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), startedAt: at.replace(/\s+/g, " "), mark: markIn(rest),
      scope: scopeOf.get(Number(pid)), name: nameOf.has(Number(pid)) ? path.basename(nameOf.get(Number(pid))) : undefined,
    }));
}
// The system notes the numbers first and reads the processes one after the other then: one that hands itself on meanwhile (starts the next and ends) stands in
// no list, neither it, which is gone when its turn comes, nor the next, which has no number noted. Of a group the system knows at once whether it has a member.
// So a list without one, while the group is there, is read again.
const ROUNDS = 5;
const isThere = (group) => { try { process.kill(-group, 0); return true; } catch { return false; } }; // refused: ended and not collected, or somebody else's
export const families = async (procs) => {
  const about = { scoped: ownScope() && procs.some((p) => p.scopes?.length), named: procs.some((p) => p.named) };
  const groups = new Set(procs.flatMap((p) => [p.own ? p.pid : 0, ...(p.known || []).map((k) => k.group)]).filter((g) => g > 1));
  let all = await rows(about);
  for (let round = 1; round < ROUNDS && [...groups].some((g) => !all.some((r) => r.pgid === g) && isThere(g)); round++) all = await rows(about);
  return procs.map((p) => familyIn(all, p));
};
export const family = async (proc) => (await families([proc]))[0];
export const stop = makeStop(family);
/** The coalition the kernel gives every job of launchd. Started any other way the service shares one with a terminal or an app. */
export async function scope() {
  if (!ownScope()) return FUNCTIONS.scope;
  const mine = (await rows({ scoped: true })).find((r) => r.pid === process.pid);
  return mine?.scope ?? FUNCTIONS.scope;
}
export { endpoint };
export const shell = () => loginShell(noDialog()); // a profile that calls git must not put a dialog on the screen either
export const posixShell = () => "/bin/sh";
export const standIns = (env = process.env) => standInsBelow("/", env);
export const noDialog = (env = process.env) => noDialogBelow("/", env);

export async function listeners() {
  const out = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fcn"]);
  const found = [];
  let program = "", pid = null;
  for (const line of (out || "").split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    if (line.startsWith("c")) program = line.slice(1);
    const m = line.startsWith("n") && /^n(.*):(\d+)$/.exec(line);
    if (m) found.push({ port: Number(m[2]), address: m[1].replace(/^\[|\]$/g, ""), program, pid });
  }
  return found;
}

/** Only the starter's own word says that nobody can be asked. A question that broke off — somebody ended it — is no missing one: it counts as no. */
export async function confirm(text) {
  if (!starter()) return FUNCTIONS.confirm;
  const answer = (await native("confirm", [], text).catch(() => null))?.answer;
  return answer === "yes" || answer === "none" ? answer : "no";
}
export const notify = async (title, text) => (await native("notify", [], JSON.stringify({ title, text })).catch(() => null))?.shown ?? FUNCTIONS.notify;
export const trash = async (target) => (await native("trash", [target]).catch(() => null))?.moved ?? FUNCTIONS.trash;
export const signer = (app) => teamOf(app);
export const verifyPackage = async (file, like = null) => (like ? await signedLike(file, like) : (await native("verify", [file]).catch(() => null))?.same) ?? FUNCTIONS.verifyPackage;
export const unbacked = async (folder) => (await native("no-backup", [folder]).catch(() => null))?.done ?? FUNCTIONS.unbacked;
export const packaged = () => ({ folder: "cbase Machine.app", program: path.join("Contents", "MacOS", "cbase-machine") });

export async function autostart(on) {
  if (!starter()) return FUNCTIONS.autostart;
  const { service, logs } = paths();
  const { folder, program } = packaged();
  return setAutostart(on, { program: path.join(service, "current", folder, program), logs });
}

// Holds off idle sleep, not a closed lid; it ends with the service by itself.
let holding = null;
export async function awake(on) {
  if (!on) { holding?.kill(); holding = null; return true; }
  if (holding) return true;
  const child = spawn(CAFFEINATE, ["-i", "-w", String(process.pid)], { stdio: "ignore" });
  holding = child;
  child.once("exit", () => { if (holding === child) holding = null; });
  const started = await new Promise((r) => { child.once("spawn", () => r(true)); child.once("error", () => r(false)); });
  if (!started && holding === child) holding = null;
  return started || FUNCTIONS.awake;
}

// The system asks the person the first time a folder is read or the local network is used, and never says beforehand how it would answer.
// So what is known is what came out the last time; the question is raised only by `ask`, while somebody sits in front of the machine.
const FOLDERS = { desktop: "Desktop", documents: "Documents", downloads: "Downloads" };
const known = () => { try { return JSON.parse(fs.readFileSync(path.join(paths().service, "permissions.json"), "utf8")); } catch { return {}; } };
export async function permissions() {
  if (!starter()) return FUNCTIONS.permissions;
  const states = known();
  return [...Object.keys(FOLDERS), "local-network"].map((id) => ({ id, state: states[id] || "unasked" }));
}
const reachesLocalNetwork = () => new Promise((resolve) => {
  const socket = dgram.createSocket("udp4");
  const over = (state) => { socket.close(); resolve(state); };
  socket.once("error", () => over("denied"));
  // An empty question to all devices of the local network that speak multicast DNS.
  socket.send(Buffer.alloc(12), 5353, "224.0.0.251", (e) => over(e ? "denied" : "ok"));
});
export async function ask(id) {
  if (!starter()) return FUNCTIONS.ask;
  let state;
  if (id === "local-network") state = await reachesLocalNetwork();
  else if (Object.hasOwn(FOLDERS, id)) state = await fs.promises.readdir(path.join(os.homedir(), FOLDERS[id])).then(() => "ok", () => "denied");
  else return FUNCTIONS.ask;
  fs.writeFileSync(path.join(paths().service, "permissions.json"), JSON.stringify({ ...known(), [id]: state }), { mode: 0o600 });
  return state;
}
