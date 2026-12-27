// The third branch of the one start function (inProject.js): a start on a connected machine. A leaf: the channel itself
// (machines/channel.js) comes through the seam. What crosses here is translated once, for every caller:
//   the program   a path of this server means nothing there. `process.execPath` is `node`, the CLIs go by their names, `nice` in front becomes
//                 `low`; a name the protocol knows stays, a path must lie below the folder of the chat's copy. Anything else is refused.
//   the env       the caller's own values (inProject.js envAllowlist), never this server's. What is a secret here or names a folder here stays
//                 behind (KEPT_HERE) — whoever needs it on the machine needs another way there.
//   the texts     a program text behind `-e` of node that is too long for a start is stored there once and named by its checksum.
//   the streams   `stdio: "ignore"` holds as on the server: an input that is ended, an output that nobody has to fetch.
//   the rest      `inst.run` (machines/run.js) names the process of a turn: its key, what it is for, where it goes on. Without it the caller
//                 says what it is for (`purpose`; without a word: a tool) and how long it may take there (`deadlineMs` — the clock of the machine:
//                 a lost connection does not end what runs well there). `pty: { cols, rows }`: in a terminal.
// → a MachineProcess: a ChildProcess without `pid` (see machines/process.js).
import crypto from "node:crypto";
import { T } from "../i18n.js";
import { closeStdin } from "../providers/kind-stdin.js";

let seam = null;
/** `{ start(inst, frame, o), programs, tmp(inst), refusal(inst) }` — server.js. */
export function setMachineSeam(n) { seam = n; }

/** The folder for temporary files where git of `inst` runs, as its POSIX shell writes it; undefined = the usual one (git-run.js accessAsEnvironment). */
export const tmpThere = (inst) => (inst?.kind === "machine" ? seam.tmp(inst).replaceAll(inst.paths === "win32" ? "\\" : "/", "/") : undefined);

/** Why nothing can be asked of this instance now — an error to answer with, or null; always null for an instance of the server. */
export const refusalThere = (inst) => (inst?.kind === "machine" ? seam.refusal(inst) : null);

/** The no of a machine, or that it is not there: 409 with a code. It says nothing about what was asked for, so it is never "no such file" or
 *  "no repo" (refusedThere). `situation`: the same for whoever answers about git (git.js, devtools/code-route.js). */
export const noFromMachine = (code, text) => Object.assign(new Error(text), { code, status: 409, machine: true, situation: { code, error: text } });
export const refusedThere = (e) => e?.machine === true;

/** For everything that is one of a project container: stopping it, creating it anew, a preview link, its services, a VS Code window. */
export const onlyInContainer = () => noFromMachine("MACHINE_PLACE", T("This exists only for a project container on the server, not for a folder on a connected machine."));

/** A CLI started past machines/run.js and agent.js would lack its files and tools there, and nobody would know its process. */
export const notPrepared = () => noFromMachine("MACHINE_PLACE", T("This agent was not prepared for a connected machine."));

const KEPT_HERE = /^(CBASE_TOKEN|CBASE_AIRLOCK|CBASE_LFS_\w+|CBASE_MCP_HEADER_\w+|GIT_LFS_\w+|CLAUDE_CONFIG_DIR|CLAUDE_SECURESTORAGE_CONFIG_DIR|CODEX_HOME|HOME|PATH)$/i;
export const environmentThere = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !KEPT_HERE.test(name)));

// A CLI at work is prepared for the machine first (machines/run.js, `inst.run`): unprepared it would carry paths of this server and run without
// its tools. In a terminal it is only a command of the person.
const AGENTS = new Set(["claude", "codex"]);
function programThere(inst, cmd, args) {
  if (cmd === "nice" && args[0] === "-n") return { ...programThere(inst, args[2], args.slice(3)), low: true };
  const named = cmd === process.execPath ? "node" : cmd === (process.env.CLAUDE_BIN || "claude") ? "claude" : cmd === (process.env.CODEX_BIN || "codex") ? "codex" : cmd;
  const separator = inst.paths === "win32" ? "\\" : "/";
  const below = named.startsWith(inst.root.endsWith(separator) ? inst.root : inst.root + separator);
  if (!seam.programs.includes(named) && !below) throw new Error(`no program for a connected machine: ${cmd}`);
  return { program: named, args, low: false };
}

// What an attaching start names: the machine takes the key and passes this over. If the key is gone there, at least nothing is done twice.
const NOTHING = Object.freeze({ program: "node", args: ["-e", "0"], low: false });

// Node takes no stored text anywhere else. Short ones stay readable in the log of the machine.
const STORED_FROM = 4096;
function storeTexts(call, texts) {
  if (call.program !== "node") return call;
  return { ...call, args: call.args.map((a, i) => {
    if (call.args[i - 1] !== "-e" || a.length < STORED_FROM) return a;
    const sha256 = crypto.createHash("sha256").update(a).digest("hex");
    texts.set(sha256, a);
    return { text: sha256 };
  }) };
}

const ignores = (stdio, i) => stdio === "ignore" || (Array.isArray(stdio) && stdio[i] === "ignore");

export function onMachine(inst, cmd, args, { cwd, env, stdio, purpose = "tool", deadlineMs = null, pty = null }) {
  if (!seam) throw new Error("onMachine: without a seam — server.js sets it at start (setMachineSeam)");
  const { attach = false, keep = false, env: extra = {}, ...run } = inst.run?.next() || { key: `${purpose}:${crypto.randomUUID()}`, purpose, deadlineMs, pty };
  const texts = new Map();
  const call = attach ? NOTHING : storeTexts(programThere(inst, cmd, args || []), texts);
  if (!inst.run && purpose !== "terminal" && AGENTS.has(call.program)) throw notPrepared();
  const child = seam.start(inst, {
    chatId: null, runId: null, workspaceId: inst.workspaceId, projectId: inst.projectId || null, pty: null, deadlineMs: null, out: "0", err: "0",
    // "/" as the folder of a start means "any" to its caller; here that is the folder of the chat.
    ...call, cwd: cwd && cwd !== "/" ? cwd : inst.root, env: { ...environmentThere(env), ...extra }, ...run,
  }, { attach, keep, identifier: inst.identifier, texts });
  if (ignores(stdio, 0)) closeStdin(child);
  if (ignores(stdio, 1)) child.stdout.resume();
  if (ignores(stdio, 2)) child.stderr.resume();
  inst.run?.began(child);
  return child;
}
