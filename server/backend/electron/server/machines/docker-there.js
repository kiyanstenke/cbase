// Programs for the services of a copy, on its machine or in the instance of the server its data comes from, and what cbase asks Docker there. Always
// through the one start function; everything a call reads or changes is named by the project of the copy (compose.js projectName), never by a name that a
// container of the person could have too.
//
//   begin(inst, program, args, o)     the process · varsThere(vars): what of a project's values may go along as its environment
//   output(inst, program, args, o)    → { code, stdout, stderr } when it is over; throws when the machine goes away meanwhile
//   composeModel(inst, o)             → the model of the project (`config --format json`) · up(inst, model, o): Compose, reading the model from its stdin
//   linksOut(inst, paths)             → those of these paths in the folder that really lie outside of it, as text for a person
//   containersOf(inst)                → [{ id, state, running, service, name, dir, project, ports:[{ port, open }] }], everything under the name of the copy; `open`: the
//                                     port is bound to more than this machine
//   containersIn(inst)                the same and what somebody started with Compose in a folder of the copy under another name
//   volumesOf(inst)                   → [name]
//   stopServices · discard            what they say; `discard` is only done when Docker names nothing of it any more
//   dockerRuns(inst)                  is there a Docker that answers? Without one nothing runs in it
//
// `signal` (AbortSignal) ends a program at once, `deadlineMs` after that time: on a machine its own clock does it, here the one of this server. Whoever ends
// `docker exec` ends only the command line: what it began in the container goes on, so a script given to it has to come to an end by itself.
import crypto from "node:crypto";
import { T } from "../i18n.js";
import { closeStdin, writeStdin } from "../providers/kind-stdin.js";
import { inProject } from "../runtime/inProject.js";
import { relIn } from "../runtime/machine-paths.js";
import { environmentThere } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { operate } from "./channel.js";
import { CodeError, wasAway } from "./code-way.js";
import { composeName, projectName } from "./compose.js";

/** How long Docker may take there: to look, to stop, and to begin containers whose images have to be loaded or built first. Tests change it. */
export const DOCKER_MS = { look: 60_000, stop: 120_000, begin: 30 * 60_000 };
const MOST = 8 * 1024 ** 2;

/** The frame of a start in a copy: whatever calls Compose in it gets the name of the copy, not the one its file says. In a folder of the person their own project
 *  stands, and what works there is to see it. */
export const inCopy = (inst, frame) => (store.getMachineCopy(inst.copyId)?.kind === "copy" ? { ...frame, env: { ...frame.env, ...composeName(inst.copyId) } } : frame);
export const varsThere = (vars) => environmentThere(Object.fromEntries(vars.filter((v) => /^[A-Za-z_]\w*$/.test(v.key)).map((v) => [v.key, String(v.value ?? "")])));

const cancelled = () => new CodeError("CANCELLED", T("It was ended before it was done."));
export const goesOn = (signal) => { if (signal?.aborted) throw cancelled(); };

/** `run`: { key, purpose, attach, keep, … } of runtime/onMachine.js; only for a machine. */
export function begin(inst, program, args, { cwd, env = {}, deadlineMs = DOCKER_MS.look, run = {}, signal = null } = {}) {
  goesOn(signal);
  const there = inst?.kind === "machine";
  const place = there ? { ...inst, run: { next: () => ({ key: `tool:${crypto.randomUUID()}`, purpose: "tool", deadlineMs, env, ...run }), began() {} } } : inst;
  const child = inProject(place, program, args, { cwd, env: there ? process.env : { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  // With its machine away it counts as ended here, and there it ends at the next contact.
  const abort = () => { child.cancelled = true; child.kill("SIGTERM"); if (child.unreachable) child.giveUp(); };
  signal?.addEventListener("abort", abort, { once: true });
  const clock = there || !deadlineMs ? null : setTimeout(() => { child.late = true; child.kill("SIGTERM"); }, deadlineMs);
  clock?.unref();
  child.once("close", () => { clearTimeout(clock); signal?.removeEventListener("abort", abort); });
  return child;
}

/** What a stream wrote, at most `most` bytes of it: the last ones. */
export function collected(stream, most = MOST) {
  const parts = [];
  let size = 0, cut = false;
  stream.on("data", (d) => { parts.push(d); size += d.length; while (size - parts[0].length >= most) { size -= parts.shift().length; cut = true; } });
  return { text: () => Buffer.concat(parts).toString("utf8"), get cut() { return cut; } };
}
/** Resolves with the exit code. A machine that goes away is said at once, and what waits for an answer there is taken back. */
export const ended = (child) => new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("away", (errorOf) => { reject(errorOf(child.withdraw({ input: true }))); });
  child.once("close", (code) => {
    if (child.cancelled) reject(cancelled());
    else if (child.late || child.end?.ended === "deadline") reject(new CodeError("TOO_LONG", T("This took too long there and was ended.")));
    else if (child.end && child.end.ended !== "self") reject(new CodeError("MACHINE_LOST", T("The connection or the machine was gone.")));
    else resolve(code);
  });
});

export async function output(inst, program, args, { input = "", ...o } = {}) {
  const child = begin(inst, program, args, o);
  const [out, err] = [collected(child.stdout), collected(child.stderr)];
  if (input) writeStdin(child, input, { close: true }); else closeStdin(child);
  const code = await ended(child);
  return { code, stdout: out.text(), stderr: err.text(), cut: out.cut };
}

/** The last words of a program that failed, without the values it was given. */
export function saidBy({ code, stderr, stdout }, vars = {}) {
  let text = (stderr.trim() || stdout.trim() || `exit ${code}`).split("\n").slice(-3).join(" ").slice(0, 600);
  for (const value of Object.values(vars)) if (value.length > 3) text = text.replaceAll(value, "…");
  return text;
}
const nameOf = (inst) => store.getMachine(inst.machineId)?.name || inst.machineId;
async function docker(inst, args, o) {
  const r = await output(inst, "docker", args, o);
  if (r.code !== 0) throw new CodeError("DOCKER_FAILED", inst?.kind === "machine" ? T`Docker on ${nameOf(inst)}: ${saidBy(r, o?.env)}` : T`Docker: ${saidBy(r, o?.env)}`);
  return r;
}
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

// ── Compose ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function composeModel(inst, { config, cwd, env }) {
  // It prints every value of the project: the machine keeps that in no file (protocol.js).
  const r = await docker(inst, ["compose", "-p", projectName(inst.copyId), ...config, "--profile", "*", "config", "--format", "json"], { cwd, env, run: { purpose: "secret" } });
  if (r.cut) throw new CodeError("DOCKER_FAILED", T("The Compose file of the project is too large."));
  return JSON.parse(r.stdout);
}
/** `docker compose … up`, with the model as its input: it is on no disk there. → the process */
export function up(inst, model, { flags = [], services, env, run, deadlineMs }) {
  const child = begin(inst, "docker", ["compose", "-p", projectName(inst.copyId), "--project-directory", inst.root, "-f", "-", "up", ...flags, ...services], { env, run, deadlineMs });
  writeStdin(child, JSON.stringify(model), { close: true });
  return child;
}
/** One service alone, in the background: it goes on when Compose has ended. */
export const projectUp = (inst, model, service, { env, signal }) => docker(inst, ["compose", "-p", projectName(inst.copyId), "--project-directory", inst.root, "-f", "-", "up", "-d", "--no-deps", service], { env, signal, input: JSON.stringify(model), deadlineMs: DOCKER_MS.begin });

// Runs there. Of a name that does not exist yet its folder counts, and of a link to nothing the place it names.
const LINKS = `const fs = require("node:fs"), path = require("node:path");
let text = "";
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  const real = (f, n = 0) => {
    try { return fs.realpathSync(f); } catch { /* not there */ }
    const up = path.dirname(f);
    if (up === f || n > 40) return f;
    let link = null;
    try { link = fs.readlinkSync(f); } catch { /* no link */ }
    return link === null ? path.join(real(up, n + 1), path.basename(f)) : real(path.resolve(up, link), n + 1);
  };
  const root = fs.realpathSync(".");
  const outside = (f) => { const rel = path.relative(root, f); return rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel); };
  process.stdout.write(JSON.stringify(JSON.parse(text).map((rel) => [rel, real(path.join(root, rel))]).filter(([, f]) => outside(f))));
});`;
export async function linksOut(inst, paths) {
  const names = [...new Set(paths.map((p) => relIn(inst, inst.root, p)))].filter(Boolean);
  if (!names.length) return [];
  const r = await output(inst, process.execPath, ["-e", LINKS], { cwd: inst.root, input: JSON.stringify(names) });
  if (r.code !== 0) throw new CodeError("DOCKER_FAILED", T`${nameOf(inst)}: ${saidBy(r)}`);
  return JSON.parse(r.stdout).map(([rel, real]) => `${rel} → ${real}`);
}

// ── What is there ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const LABEL = "com.docker.compose";
const ROWS = `{{.ID}}\t{{.State}}\t{{.Label "${LABEL}.service"}}\t{{.Names}}\t{{.Label "${LABEL}.project.working_dir"}}\t{{.Label "${LABEL}.project"}}\t{{.Ports}}`;
const ofCopy = (copyId) => ["--filter", `label=${LABEL}.project=${projectName(copyId)}`];
/** "0.0.0.0:3000->3000/tcp, [::]:3000-3001->3000-3001/tcp, 5432/tcp" → the published ports, each once: [{ port, open }], `open`: bound to more than this machine */
export function publishedPorts(text) {
  const found = new Map();
  for (const [, address, from, to = from] of String(text || "").matchAll(/(?:^|,\s*)(\S+):(\d+)(?:-(\d+))?->/g)) {
    const open = !/^\[?(127\.|::1\]?$)/.test(address);
    for (let port = Number(from); port <= Number(to); port++) found.set(port, found.get(port) || open);
  }
  return [...found].map(([port, open]) => ({ port, open }));
}
export async function containers(inst, filters, o) {
  const { stdout } = await docker(inst, ["ps", "-a", ...filters, "--format", ROWS], o);
  return stdout.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 6)
    .map(([id, state, service, name, dir, project, ports]) => ({ id: id.trim(), state, running: state === "running", service, name, dir, project, ports: publishedPorts(ports) }));
}
export const containersOf = (inst) => containers(inst, ofCopy(inst.copyId));
/** In a folder a person chose their own containers run too: there only the name counts. */
export async function containersIn(inst) {
  if (store.getMachineCopy(inst.copyId)?.kind !== "copy") return containersOf(inst);
  return (await containers(inst, ["--filter", `label=${LABEL}.project.working_dir`])).filter((c) => c.project === projectName(inst.copyId) || (c.dir && relIn(inst, inst.root, c.dir) !== null));
}
/** Throws when the machine cannot be asked. */
export const dockerRuns = async (inst) => (await operate(inst.machineId, "checks", {})).checks.docker?.running === true;
/** `fn()`; what a Docker that does not run cannot do is done: nothing runs in it. */
export async function unlessOff(inst, fn, otherwise) {
  try { return await fn(); } catch (e) {
    if (wasAway(e) || (await dockerRuns(inst))) throw e;
    return otherwise;
  }
}
export const volumesOf = async (inst) => lines((await docker(inst, ["volume", "ls", ...ofCopy(inst.copyId), "--format", "{{.Name}}"])).stdout);
export const volumeName = (inst, key) => `${projectName(inst.copyId)}_${key}`;

/** The containers of these services end in order; their data stays. */
export async function stopServices(inst, services) {
  return stopContainers(inst, (await containersOf(inst)).filter((c) => c.running && services.includes(c.service)));
}
export async function stopContainers(inst, some) {
  if (some.length) await docker(inst, ["stop", ...some.map((c) => c.id)], { deadlineMs: DOCKER_MS.stop });
  return some.length;
}
/** The containers of a service and its volumes go. */
export async function discard(inst, service, volumes) {
  const gone = async () => ({ ids: (await containersOf(inst)).filter((c) => c.service === service).map((c) => c.id), names: (await volumesOf(inst)).filter((v) => volumes.some((key) => volumeName(inst, key) === v)) });
  const first = await gone();
  if (first.ids.length) await docker(inst, ["rm", "-f", "-v", ...first.ids], { deadlineMs: DOCKER_MS.stop });
  if (first.names.length) await docker(inst, ["volume", "rm", ...first.names]);
  const left = await gone();
  if (left.ids.length || left.names.length) throw new CodeError("DATA_LEFT", T`Something of ${service} could not be removed on ${nameOf(inst)}: ${[...left.ids, ...left.names].join(", ")}`);
}
/** Everything of a copy goes, with its data and the images built for it. */
export const takeDown = (inst) => docker(inst, ["compose", "-p", projectName(inst.copyId), "down", "--remove-orphans", "--volumes", "--rmi", "local"], { deadlineMs: DOCKER_MS.stop });
/** Named once in this form the machine knows the project: it takes it down with "stop everything", at its next start and with the copy (machine/compose.js). */
export const makeKnown = (inst) => docker(inst, ["compose", "-p", projectName(inst.copyId), "ps", "-q"]);
export { docker };
