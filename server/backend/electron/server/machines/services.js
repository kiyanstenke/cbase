// The services of a project in its copy on a connected machine. The same buttons and tools as on the server (projects/routes.js asks here when the
// instance is one of a machine); the start command runs directly there, one that calls Compose with the Docker of the machine (compose.js).
//
//   startThere(instance, service, { chatId })   → { mode:"simple", pid:null, key } · { …, waits:"data" }: a person has to say first what becomes of its data (data.js).
//                                                 `chatId`: the agent that asked; it is told how it went on
//   statusThere(instance, service)              { running, holdsStart, mode, pid:null, since, chatId:null, hasLog, away, address, machine, exposed, waits }
//                                               `away`: its machine is not connected, so what it says is the last that was known
//   stopThere(instance, service)                { killed, stopped, error? } · logThere(instance, service, lines) → text
//   servicesIn(chatId)                          for the interface: { machine, services:[{ id, name, port, …status }] } or null
//   endServices(copyId)                         everything of a copy ends, what is being copied into it too; its data stays
//   watchServices()                             server.js: takes the services of an earlier server run up again → ends that
//
// NO is said before anything starts, with its code: MACHINE_NEEDS { missing } (Docker, a program), IMAGE_ARCH (no image for this processor), PORT_OCCUPIED
// { port, program, by } (`by`: the copy of this project whose service it is, so it can be stopped there), COMPOSE_OUTSIDE, COMPOSE_COMMAND, COMPOSE_SERVICE.
// Nothing is installed.
//
// A SERVICE OUTLIVES the turn, the connection and this server. Its process is named by `run_key` in machine_services; the machine keeps the last 10 MiB of its
// output. A new server attaches to it at the next contact; what nobody has a row for any more is ended there. It ends with a stop, with the last chat of its
// copy, with the permission, with "stop everything" and with the machine; one that ends by itself is told in the bell. When cbase on the machine began anew (an
// update, a crash) its processes are gone with it: they are started again, once; the second loss in a row is told instead.
//
// THE VALUES of a project (its credentials) are the environment of the start and stand in no file there; so is the adapted Compose model, which is read from
// stdin (docker-there.js).
//
// WITH COMPOSE a process `up` stands for the services it names and all they need. The machine kills after three seconds what does not end by itself, which would
// leave the containers running, so a stop asks Docker first and the process ends with them. For the same reason a stop without a connection sends nothing: it
// is written down ("stopping") and done at the next contact.
// A COMMAND THAT CALLS COMPOSE ITSELF (`make up`, a script) cannot be read here. It gets the name of the copy in its environment (docker-there.js inCopy), and the
// containers of the copy that begin while it runs and belong to nobody else count as brought along by it: they end with it, and when it hands its work on and
// ends well, a process that waits for them stands for the service.
//
// ROWS: `<service>`: state "running" | "stopping" | "again" (to be started once more at the next contact) | "stopped"; `run:<service>`: what belongs to it, so that it can
// be stopped after a restart too; `run:` without a name: everything in this copy is to end, noted while the machine was away. `data:…`: data.js.
import { T } from "../i18n.js";
import { depositHint } from "../runs/hints.js";
import { machineCopyOf } from "../runs/instance.js";
import { absIn, relIn } from "../runtime/machine-paths.js";
import { noFromMachine } from "../runtime/onMachine.js";
import { broadcast } from "../runtime/sse.js";
import { recordNotice } from "../services.js";
import * as store from "../store.js";
import { dismiss, machineKnows, machineOnline, machineRoots, onArrival, onChange, operate, serviceKeys } from "./channel.js";
import { adapted, composeCommand, composeName, dockerEnv, leadsOut } from "./compose.js";
import { onRemoved, setServices } from "./copies.js";
import { DATA, askAbout, beingFilled, dropWork, endData, questionOf, setAsked, settleData, undecided } from "./data.js";
import { begin, composeModel, containersIn, containersOf, linksOut, makeKnown, stopContainers, stopServices, takeDown, unlessOff, up, varsThere, volumesOf } from "./docker-there.js";
import { machineInstance } from "./instance.js";
import { refusalAt } from "./place.js";
import { hear, look, setWatched } from "./service-ports.js";

/** A machine whose cbase began anew this long after the start of a service has lost it for the first time. Tests change it. */
export const LOSSES = { apartMs: 600_000 };
const LOG = 1024 * 1024;

const services = new Map(); // `<copyId>:<serviceId>` → what is known of the service since this server runs
const starting = new Set(); // the same, while it is being looked whether it can start
const ending = new Map(); // the same → the promise of its end
const lines = new Map(); // copyId → what is started there again, one after the other
const idOf = (copyId, serviceId) => `${copyId}:${serviceId}`;
const nameOf = (inst) => store.getMachine(inst.machineId)?.name || inst.machineId;
const no = (code, text, more = {}) => Object.assign(noFromMachine(code, text), more);
const said = (inst, service) => T`${service.name} on ${nameOf(inst)}`;
const runsNow = (e) => Boolean(e?.child && !e.child.end);
/** Whoever shows them reads them again. */
const changed = (copyId) => { for (const chatId of store.chatsInMachineCopy(copyId)) broadcast({ type: "machine_services", chatId }); };

/** The folder of the chat there, if this machine can be asked now; throws the reason otherwise. */
function placeOf(instance) {
  const inst = machineInstance(machineCopyOf(instance));
  if (!inst) throw Object.assign(no("MACHINE_GONE", T("This folder on a machine is no longer known.")), { status: 404 });
  return inst;
}
function workable(instance) {
  const inst = placeOf(instance);
  const refusal = refusalAt(inst.machineId, { projectId: inst.projectId, workspaceId: inst.workspaceId });
  if (refusal) throw refusal;
  return inst;
}

// ── The log ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Log {
  #parts = []; #size = 0;
  add(d) { this.#parts.push(d); this.#size += d.length; while (this.#size - this.#parts[0].length >= LOG) this.#size -= this.#parts.shift().length; }
  text() { return Buffer.concat(this.#parts).toString("utf8"); }
  get size() { return this.#size; }
}
const COLOR = /\u001b\[[0-9;?]*[A-Za-z]/g; // eslint-disable-line no-control-regex
const lastLines = (text, n) => text.replace(COLOR, "").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").slice(-n).join("\n");

// ── What is missing ───────────────────────────────────────────────────────────────────────────────────────────────────────
// What a shell knows itself.
const BUILT_IN = new Set(["cd", "export", "exec", "source", ".", "test", "[", "[[", "]", "]]", "if", "then", "elif", "else", "fi", "for", "while", "until", "do", "done", "case", "esac", "in", "select", "function", "echo", "printf",
  "set", "unset", "eval", "true", "false", "time", "command", "builtin", "exit", "return", "break", "continue", "wait", "trap", "read", "shift", "umask", "ulimit", "alias", "type", "hash", "let", "local", "declare",
  "typeset", "readonly", "pushd", "popd", "jobs", "fg", "bg", "coproc"]);
/** The programs a start command begins its steps with, as far as that can be read from it. */
export function programsOf(command) {
  const steps = command.replace(/'[^']*'|"[^"]*"/g, "_").split(/&&|\|\||[;|&\n]/);
  const first = steps.map((s) => s.trim().split(/\s+/).find((w) => !/^\w+=/.test(w)) || "");
  return [...new Set(first)].filter((w) => /^[\w.+-]+$/.test(w) && !BUILT_IN.has(w) && !/^_+$/.test(w)).slice(0, 50);
}
const needs = (inst, missing) => no("MACHINE_NEEDS", T`This is missing on ${nameOf(inst)}: ${missing.join(", ")}. Install it there, then start again.`, { missing });
const checksOf = async (inst, project) => (await operate(inst.machineId, "checks", { project: { programs: [], images: [], ...project } })).checks;

async function dockerReady(inst, images) {
  let checks = await checksOf(inst, { images: images.slice(0, 20) });
  if (!checks.docker) throw needs(inst, ["Docker"]);
  if (checks.tools?.find((t) => t.name === "docker compose")?.found === false) throw needs(inst, ["Docker Compose"]);
  if (!checks.docker.running) throw no("MACHINE_NEEDS", T`Docker is not running on ${nameOf(inst)}. Start it there, then start again.`, { missing: ["Docker"] });
  const all = [...checks.project.images];
  for (let i = 20; i < images.length; i += 20) { checks = await checksOf(inst, { images: images.slice(i, i + 20) }); all.push(...checks.project.images); }
  const none = all.filter((i) => i.runs === "no").map((i) => i.name);
  if (none.length) throw no("IMAGE_ARCH", T`There is no image for the processor of ${nameOf(inst)} (${checks.docker.platform}): ${none.join(", ")}`, { missing: none });
  return all.filter((i) => i.runs === "translated").map((i) => i.name);
}

/** Whose port it is, if a service of cbase holds it on this machine. */
function holderOf(inst, port) {
  for (const e of services.values()) {
    if (!runsNow(e) || e.inst.machineId !== inst.machineId || !e.ports.includes(port)) continue;
    const copy = store.getMachineCopy(e.inst.copyId);
    const chatId = copy?.chatId || store.chatsInMachineCopy(e.inst.copyId)[0] || null;
    return { instance: e.inst.identifier, projectId: e.inst.projectId, serviceId: e.service.id, service: e.service.name, chatId, chat: (chatId && store.getChat(chatId)?.title) || "" };
  }
  return null;
}
async function portsFree(inst, ports) {
  if (!ports.length) return;
  const { listeners } = await operate(inst.machineId, "ports", { ports });
  const [first] = listeners;
  if (!first) return;
  const by = holderOf(inst, first.port);
  throw no("PORT_OCCUPIED", by
    ? T`Port ${first.port} on ${nameOf(inst)} is taken by ${by.service} of the chat "${by.chat}". Stop it there, then start again.`
    : T`Port ${first.port} on ${nameOf(inst)} is taken by ${first.program}.`, { port: first.port, program: first.program, by });
}

// ── Starting ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const rowOf = (inst, service) => store.machineService(inst.copyId, service.id);
const RUN = "run:";
/** What belongs to a start: { compose: { services, named }|null, before: [ids of the containers that ran already], brought: [those it brought along], losses } */
function runOf(copyId, serviceId) {
  const row = store.machineService(copyId, RUN + serviceId);
  return row ? JSON.parse(row.state) : { compose: null, before: [], brought: [], losses: 0 };
}
const saveRun = (e) => store.saveMachineService(e.inst.copyId, RUN + e.service.id, { state: JSON.stringify({ compose: e.compose && { services: e.compose.services, named: e.compose.named }, before: [...e.before], brought: [...e.brought], losses: e.losses }) });
/** It runs no more, as far as its row goes. A folder that is forgotten has none. */
function clear(copyId, serviceId) {
  if (store.machineService(copyId, serviceId)) store.saveMachineService(copyId, serviceId, { state: "stopped", runKey: null });
  store.dropMachineServices(copyId, RUN + serviceId);
  changed(copyId);
}
/** Can Docker be asked about its containers? Whether it runs is found out by asking. */
const dockerThere = (inst) => Boolean(store.getMachine(inst.machineId)?.checks?.docker) && machineOnline(inst.machineId);
/** The services of the Compose file a service of the project stands for; none: it is not started with Compose, or its command cannot be read. */
function composed(service) { try { return composeCommand(service.startCommand)?.services || []; } catch { return []; } }
/** What runs a service: its own process, or the one of another that brought it along. */
function runner(copyId, service) {
  const own = services.get(idOf(copyId, service.id));
  if (runsNow(own)) return own;
  const names = composed(service);
  return (names.length && [...services.values()].find((e) => runsNow(e) && e.inst.copyId === copyId && e.compose && names.every((n) => e.compose.services.includes(n) && !e.compose.gone.has(n)))) || null;
}
/** What the other processes of Compose in this copy stand for. */
const claimed = (copyId, but) => [...services.values()].filter((x) => runsNow(x) && x.inst.copyId === copyId && x.compose && idOf(copyId, x.service.id) !== but).flatMap((x) => x.compose.services);

/** The containers that began in the copy while this command ran and that nobody else has → those that run now. */
async function broughtBy(e) {
  if (e.compose || !dockerThere(e.inst)) return [];
  const { copyId } = e.inst;
  const running = (await containersIn(e.inst)).filter((c) => c.running);
  const theirs = [...claimed(copyId, idOf(copyId, e.service.id)), ...beingFilled(copyId)], others = [...services.values()].filter((x) => x !== e && runsNow(x) && x.inst.copyId === copyId);
  const mine = running.filter((c) => !e.before.has(c.id) && !(theirs.includes(c.service)) && !others.some((x) => x.brought.has(c.id)));
  const news = mine.filter((c) => !e.brought.has(c.id));
  if (news.length) {
    for (const c of news) e.brought.add(c.id);
    if (rowOf(e.inst, e.service)) saveRun(e);
    await noted(e.inst).catch((error) => console.warn(`[machine] what ${e.key} brought along: ${error?.message || error}`));
  }
  return mine;
}
/** The machine learns the name, and the volumes hold the copy as the databases do that a person was asked about. */
async function noted(inst) {
  await makeKnown(inst);
  const prefix = `cbase-${inst.copyId}_`;
  for (const v of await volumesOf(inst)) if (store.getMachineCopy(inst.copyId)) store.saveMachineService(inst.copyId, `${DATA}volume ${v.startsWith(prefix) ? v.slice(prefix.length) : v}`, { state: "there", data: "volume" });
}
/** What of a Compose start has ended by itself or was stopped: it can be started again on its own. */
async function refreshed(e) {
  if (!dockerThere(e.inst)) return [];
  const all = await containersOf(e.inst);
  for (const n of e.compose.services) {
    const own = all.filter((c) => c.service === n);
    if (own.some((c) => c.running)) e.compose.gone.delete(n); else if (own.length) e.compose.gone.add(n);
  }
  return [];
}

export async function startThere(instance, service, { chatId = null, losses = 0 } = {}) {
  const inst = workable(instance);
  const id = idOf(inst.copyId, service.id);
  const running = () => no("SERVICE_RUNNING", T`"${service.name}" is already running.`);
  if (starting.has(id)) throw running();
  if (!service.startCommand) throw Object.assign(no("NO_START_COMMAND", T("No start command stored — use the agent start.")), { status: 400 });
  starting.add(id);
  try {
    if (rowOf(inst, service)?.state === "stopping") await endRun(inst, service.id); // a stop that is still to be done comes first
    if (runner(inst.copyId, service) || rowOf(inst, service)?.runKey) throw running();
    if (!composeCommand(service.startCommand)) {
      const cwd = folderIn(inst, inst.root, service.dir || "");
      const missing = (await checksOf(inst, { programs: programsOf(service.startCommand) })).project.programs.filter((p) => !p.found).map((p) => p.name);
      if (missing.length) throw needs(inst, missing);
      const ports = service.port == null ? [] : [service.port];
      await portsFree(inst, ports);
      const before = new Set(dockerThere(inst) ? (await containersIn(inst).catch(() => [])).filter((c) => c.running).map((c) => c.id) : []);
      const env = { ...varsOf(inst), ...composeName(inst.copyId) };
      return answer(launch(inst, service, { ports, before, chatId, losses, start: (run) => begin(inst, "shell", [service.startCommand], { cwd, env, run, deadlineMs: null }) }));
    }
    const { plan, env, flags } = await planOf(inst, service);
    const translated = await dockerReady(inst, plan.images);
    const there = new Set((await containersOf(inst)).filter((c) => c.running).map((c) => c.service));
    await portsFree(inst, plan.ports.filter((p) => p.protocol === "tcp" && !there.has(p.service)).map((p) => p.port));
    const open = await undecided(inst, plan);
    if (open.length) {
      someoneThere(inst);
      await askAbout(inst, { service, chatId, plan });
      if (rowOf(inst, service)?.state === "again") clear(inst.copyId, service.id);
      return { mode: "simple", pid: null, waits: "data" };
    }
    return { ...answer(launch(inst, service, {
      ports: plan.ports.map((p) => p.port), compose: { services: plan.services, named: plan.named }, chatId, losses,
      start: (run) => up(inst, plan.model, { flags, services: plan.named, env, run, deadlineMs: null }),
    })), ...(translated.length ? { translated } : {}) };
  } finally { starting.delete(id); }
}
const varsOf = (inst) => varsThere(store.effectiveProjectVars(inst.projectId, inst.workspaceId));
/** What Compose is to begin for this service, as the project has it now. */
async function planOf(inst, service) {
  const command = composeCommand(service.startCommand);
  const env = { ...dockerEnv(varsOf(inst)), ...command.env };
  const cwd = folderIn(inst, folderIn(inst, inst.root, service.dir || ""), command.dir);
  const model = await composeModel(inst, { config: command.config, cwd, env }).catch((e) => { throw e?.code === "PROGRAM_MISSING" ? needs(inst, ["Docker"]) : e; });
  const plan = adapted(model, { services: command.services, profiles: command.profiles, root: inst.root, paths: inst.paths, alone: command.up.includes("--no-deps") });
  leadsOut(await linksOut(inst, plan.paths));
  // Where the Compose file lies below the folder of the project: by that its containers on the server are found (data.js).
  const folder = relIn(inst, inst.root, folderIn(inst, cwd, command.folder)) || "";
  return { env, flags: command.up, plan: { ...plan, folder } };
}
const answer = (e) => ({ mode: "simple", pid: null, key: e.key });
function folderIn(inst, root, rel) {
  try { return absIn(inst, root, rel.replaceAll("\\", "/")); } catch { throw no("COMPOSE_OUTSIDE", T`This does not start on a connected machine, because it leads out of the copy: ${rel}`, { outside: [rel] }); }
}

/** What nobody is left for does not begin: it would end with the last chat, and that has gone. */
function someoneThere(inst) { if (!store.chatsInMachineCopy(inst.copyId).length) throw no("MACHINE_GONE", T("No chat works in this folder any more.")); }
function launch(inst, service, { ports, compose = null, before = new Set(), brought = new Set(), chatId, losses = 0, log = new Log(), handed = false, start }) {
  someoneThere(inst);
  const since = Date.now(), key = ["service", inst.copyId, service.id, since, inst.workspaceId, inst.projectId].join(":");
  const e = entry({ inst, service, key, since, ports, compose, chatId, log, before, brought, losses, handed });
  store.saveMachineService(inst.copyId, service.id, { state: "running", port: service.port ?? null, runKey: key, startedAt: since });
  saveRun(e);
  try { follow(e, start({ key, purpose: "service", keep: true, deadlineMs: null })); } catch (error) { clear(inst.copyId, service.id); throw error; }
  return e;
}
/** `before`: the containers that ran already, `brought`: those this start brought along · `handed`: its command has ended, a process waits for them. */
const entry = (o) => ({ ...o, compose: o.compose && { ...o.compose, gone: new Set() }, said: new Set(), told: new Set(), exposed: [], listened: null, child: null });
function follow(e, child) {
  e.child = child;
  services.set(idOf(e.inst.copyId, e.service.id), e);
  const says = (d) => { if (e.handed) return; e.log.add(d); hear(e, d); }; // `docker wait` prints only numbers
  child.stdout.on("data", says);
  child.stderr.on("data", says);
  child.on("error", (error) => { e.log.add(Buffer.from(`${error?.message || error}\n`)); e.error = error; });
  child.once("close", (code) => over(e, code));
  void look(e);
  changed(e.inst.copyId);
}

/** It is over: by itself, by a stop, or because its machine, copy or permission is gone. Only the first is news. */
function over(e, code) {
  const { inst, service, child } = e, how = child.end?.ended;
  child.forget();
  e.wake?.();
  changed(inst.copyId);
  const row = rowOf(inst, service);
  if (!machineInstance(inst.copyId) || row?.runKey !== e.key) return;
  if (row.state === "stopping") { void endRun(inst, service.id).catch(later(e.key)); return; }
  if (how === "stopped") { clear(inst.copyId, service.id); return; } // there: "stop everything", the permission; its containers went with it
  if (how === "lost") { lost(inst, service, { since: e.since, losses: e.losses }); return; }
  if (e.compose) finished(e, code); else void handedOn(e, code);
}
const later = (key) => (e) => console.warn(`[machine] ${key}: not ended yet: ${e?.message || e}`);
function finished(e, code) {
  const { inst, service } = e;
  clear(inst.copyId, service.id);
  if (e.compose) { // one of them could not begin, or all have ended: what else began for it does not go on alone
    const theirs = claimed(inst.copyId, idOf(inst.copyId, service.id));
    void unlessOff(inst, () => stopServices(inst, e.compose.services.filter((n) => !theirs.includes(n))), 0).catch((error) => console.warn(`[machine] containers of ${e.key}: ${error?.message || error}`));
  }
  // Compose has only begun the containers it was to begin, or a command that hands its work on: with 0 nothing went wrong.
  if (code === 0 && !e.compose && !e.handed && !e.listened && service.port == null) return;
  notice(e, "down", T`${said(inst, service)} has ended`, [e.error || e.handed ? "" : T`The start command exited with code ${code}.`, lastLines(e.log.text(), 5).slice(-400)].filter(Boolean).join("\n"));
}
/** A command has ended by itself. What it brought along goes on under a process that waits for it, or ends too when the command failed. */
async function handedOn(e, code) {
  const { inst, service } = e, mine = () => rowOf(inst, service)?.runKey === e.key && rowOf(inst, service).state === "running";
  try {
    const left = await broughtBy(e);
    if (!mine()) return; // a stop came meanwhile and has it now
    if (left.length && code === 0 && store.chatsInMachineCopy(inst.copyId).length) {
      e.log.add(Buffer.from(`[cbase] The command has ended, its containers go on: ${left.map((c) => c.name).join(", ")}\n`));
      launch(inst, service, { ports: e.ports, before: e.before, brought: e.brought, chatId: e.chatId, losses: e.losses, log: e.log, handed: true, start: (run) => begin(inst, "docker", ["wait", ...left.map((c) => c.id)], { run, deadlineMs: null }) });
      return;
    }
    if (left.length) await stopContainers(inst, left);
  } catch (error) { console.warn(`[machine] what ${e.key} brought along: ${error?.message || error}`); }
  if (mine()) finished(e, code);
}

/** cbase there began anew, and the process went with it. */
function lost(inst, service, { since, losses }) {
  const now = Date.now() - since > LOSSES.apartMs ? 1 : losses + 1;
  clear(inst.copyId, service.id);
  if (!store.chatsInMachineCopy(inst.copyId).length || store.getMachine(inst.machineId)?.state === "stopped") return;
  if (now > 1) { notice({ inst }, "down", T`${said(inst, service)} has ended`, T("cbase on the machine ended twice in a row, and the service with it.")); return; }
  store.saveMachineService(inst.copyId, service.id, { state: "again" });
  store.saveMachineService(inst.copyId, RUN + service.id, { state: JSON.stringify({ compose: null, before: [], brought: [], losses: now }) });
  changed(inst.copyId);
  startAgain(inst, service);
}
/** One after the other: what one brings along the next does not have to start. */
function startAgain(inst, service) {
  const { copyId } = inst;
  const next = (lines.get(copyId) || Promise.resolve()).then(async () => {
    if (rowOf(inst, service)?.state !== "again") return;
    try { await startThere(inst.instance, service, { losses: runOf(copyId, service.id).losses }); } catch (e) {
      if (rowOf(inst, service)?.state !== "again" || !machineOnline(inst.machineId)) return; // away again: at the next contact
      clear(copyId, service.id);
      if (e?.code !== "SERVICE_RUNNING") notice({ inst }, "down", T`${said(inst, service)} has ended`, T`cbase on the machine began anew, and the service could not be started again: ${e?.message || e}`);
    }
  });
  lines.set(copyId, next);
}
function notice(e, kind, title, body) {
  const project = store.getProject(e.inst.projectId);
  recordNotice({ kind, title, body, chatId: null, projectId: e.inst.projectId, projectName: project?.name || null, workspaceId: e.inst.workspaceId, instance: e.inst.identifier });
}

setWatched({
  runs: runsNow, changed: (e) => changed(e.inst.copyId), containers: (e) => (e.compose ? refreshed(e) : broughtBy(e)),
  exposed(e, open) {
    const text = T`${open.map((o) => `${o.program} (${o.port})`).join(", ")} listens on all addresses of ${nameOf(e.inst)}: everybody in its network can reach it. Have it listen on 127.0.0.1 only.`;
    notice(e, "info", T`${said(e.inst, e.service)} can be reached from the network`, text);
    if (e.chatId) depositHint(e.chatId, `The service "${e.service.name}" you started listens on all addresses of the human's machine (${open.map((o) => `port ${o.port}`).join(", ")}), so everybody in its network can reach it. Have it listen on 127.0.0.1 only.`, { source: "machine-service" });
  },
});

// ── State, log, stop ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function statusThere(instance, service) {
  const inst = placeOf(instance);
  const e = runner(inst.copyId, service), last = services.get(idOf(inst.copyId, service.id)), row = rowOf(inst, service);
  // Until a stop is done, a loss made good, or the machine is back after a restart of this server, the row says what runs there.
  const running = Boolean(e) || Boolean(row?.runKey) || row?.state === "again";
  const port = service.port ?? (e?.service.id === service.id ? e.listened : null) ?? null;
  return {
    running, holdsStart: false, mode: running ? "simple" : null, pid: null, since: running ? e?.since ?? row?.startedAt ?? null : null, chatId: null, hasLog: Boolean((e || last)?.log.size),
    away: !machineOnline(inst.machineId), machine: { id: inst.machineId, name: nameOf(inst) }, address: running && port ? `localhost:${port}` : null, exposed: running ? e?.exposed || [] : [],
    waits: questionOf(inst.copyId)?.serviceId === String(service.id) ? "data" : null,
  };
}

export function logThere(instance, service, lines) {
  const inst = placeOf(instance);
  const e = runner(inst.copyId, service) || services.get(idOf(inst.copyId, service.id));
  if (!e) return "";
  let text = e.log.text();
  if (e.compose && e.service.id !== service.id) { // the lines of one service out of the output of several
    const names = composed(service);
    text = text.replace(COLOR, "").split("\n").filter((l) => names.some((n) => new RegExp(`^${n.replace(/[^\w-]/g, "\\$&")}-\\d+\\s*\\|`).test(l))).join("\n");
  }
  return lastLines(text, lines);
}

export async function stopThere(instance, service) {
  const inst = placeOf(instance);
  const e = runner(inst.copyId, service), row = rowOf(inst, service);
  const own = runsNow(services.get(idOf(inst.copyId, service.id))) || row?.runKey;
  if (!own && row?.state === "again") { clear(inst.copyId, service.id); return { killed: 0, stopped: true }; }
  if (!own && !e) return { killed: 0, stopped: true };
  try {
    if (!own) { // the one that brought it along goes on without it
      if (!machineOnline(inst.machineId)) return { killed: 0, stopped: false, error: T`${nameOf(inst)} is not connected.` };
      const names = composed(service), killed = await unlessOff(inst, () => stopServices(inst, names), 0);
      without(inst.copyId, names);
      return { killed, stopped: true };
    }
    if (row) store.saveMachineService(inst.copyId, service.id, { state: "stopping" });
    if (!machineOnline(inst.machineId)) { changed(inst.copyId); return { killed: 0, stopped: false, error: T`${nameOf(inst)} is not connected. "${service.name}" ends there when it is back.` }; }
    await endRun(inst, service.id);
    return { killed: 1, stopped: true };
  } catch (error) { return { killed: 0, stopped: false, error: error?.message || String(error) }; }
}
/** These containers were stopped on purpose: whoever brought them along does not stand for them any more. */
function without(copyId, names) {
  for (const e of services.values()) if (e.inst.copyId === copyId && e.compose) for (const n of names) if (e.compose.services.includes(n)) e.compose.gone.add(n);
  changed(copyId);
}

/** The end of a start, once: its containers and its process, whether this server began it or an earlier one. If it fails the row still says "stopping", and
 *  the next contact, a Docker that begins to run there, or a person who presses stop tries again. */
function endRun(inst, serviceId, e = services.get(idOf(inst.copyId, serviceId))) {
  const id = idOf(inst.copyId, serviceId);
  if (!ending.has(id)) ending.set(id, ended(inst, String(serviceId), e).finally(() => ending.delete(id)));
  return ending.get(id);
}
async function ended(inst, serviceId, e) {
  const { copyId, machineId } = inst, live = runsNow(e);
  const { compose, brought } = live ? e : runOf(copyId, serviceId);
  const theirs = claimed(copyId, idOf(copyId, serviceId)), names = compose ? [...new Set([...compose.named, ...compose.services.filter((n) => !theirs.includes(n))])] : [];
  const down = async () => { if (names.length) await unlessOff(inst, () => stopServices(inst, names), 0); };
  await down();
  without(copyId, names);
  const mine = new Set(brought);
  const more = async () => { if (live && !compose) for (const c of await broughtBy(e).catch(() => [])) mine.add(c.id); };
  await more();
  const key = store.machineService(copyId, serviceId)?.runKey;
  if (live) await gone(e.child); else if (key) dismiss(machineId, key);
  await more(); // what began while it ended
  if (live) await down();
  if (mine.size) await unlessOff(inst, async () => stopContainers(inst, (await containersIn(inst)).filter((c) => c.running && mine.has(c.id))), 0);
  clear(copyId, serviceId);
}
/** The machine ends hard what does not end by itself, so this comes to an end; without a connection nobody waits. */
const gone = (child) => new Promise((resolve, reject) => {
  if (child.end) { resolve(); return; }
  child.once("close", resolve);
  child.once("away", (errorOf) => reject(errorOf(true)));
  child.kill("SIGTERM");
});

/** For the interface, by the chat. */
export function servicesIn(chatId) {
  const inst = machineInstance(machineCopyOf(store.chatInstance(chatId) || ""));
  if (!inst?.projectId) return null;
  return { machine: { id: inst.machineId, name: nameOf(inst) }, instance: inst.identifier, services: store.listProjectServices(inst.projectId).map((s) => {
    const status = statusThere(inst.instance, s);
    // Its data was decided about once: a person can decide anew while it stands (POST …/machine/data { ask }).
    return { id: s.id, name: s.name, kind: s.kind, port: s.port, startCommand: Boolean(s.startCommand), ...status, data: !status.running && isCompose(s) && store.machineDatabases(inst.copyId).length > 0 };
  }) };
}

// ── The next contact, and the ends ────────────────────────────────────────────────────────────────────────────────────────
const serviceRows = (copyId) => store.listMachineServices(copyId).filter((r) => !r.serviceId.startsWith(DATA) && !r.serviceId.startsWith(RUN));
function isCompose(service) { try { return composeCommand(service.startCommand) !== null; } catch { return false; } }
const serviceNamed = (inst, id) => store.listProjectServices(inst.projectId).find((s) => String(s.id) === id);

function arrived(machineId) {
  const wanted = new Set(), copies = store.listMachineCopies({ machineId }).map((c) => machineInstance(c.id)).filter(Boolean);
  // First everything that goes on, so that a stop knows what others still use.
  for (const inst of copies) {
    for (const row of serviceRows(inst.copyId)) {
      if (!row.runKey) continue;
      const known = services.get(idOf(inst.copyId, row.serviceId));
      wanted.add(row.runKey);
      if (row.state === "stopping" || (runsNow(known) && known.key === row.runKey)) continue; // of this server: process.js has gone on with it
      takeUp(inst, row);
    }
  }
  for (const inst of copies) { settled(inst); for (const row of serviceRows(inst.copyId)) if (row.state === "again" && serviceNamed(inst, row.serviceId)) startAgain(inst, serviceNamed(inst, row.serviceId)); }
  for (const key of serviceKeys(machineId)) if (!wanted.has(key)) void orphaned(machineId, key); // its copy or its row went while the machine was away
}
/** What was left to do there: half a database, a stop, the end of everything. */
function settled(inst) {
  void settleData(inst);
  for (const row of serviceRows(inst.copyId)) if (row.state === "stopping") void endRun(inst, row.serviceId).catch(later(row.runKey));
  if (store.machineService(inst.copyId, RUN)) void endServices(inst.copyId).catch(later(inst.copyId));
}
/** Its Docker may run again, and what it could not do then it can now. */
function altered(machineId) {
  if (!machineOnline(machineId) || !store.getMachine(machineId)?.can.includes("docker")) return;
  for (const c of store.listMachineCopies({ machineId })) { const inst = machineInstance(c.id); if (inst) settled(inst); }
}
/** Its key says for whom it ran: the containers Compose began for it would otherwise go on without it. */
async function orphaned(machineId, key) {
  const [, copyId, , , workspaceId, projectId] = key.split(":");
  const inst = { kind: "machine", machineId, copyId, workspaceId, projectId, identifier: key, root: machineRoots(machineId).copies, paths: store.getMachine(machineId)?.paths };
  await endContainers(inst).catch((e) => console.warn(`[machine] containers of ${key}: ${e?.message || e}`));
  if (machineOnline(machineId)) dismiss(machineId, key);
}
/** All that stand in this copy and belong to no service that goes on; without Docker there are none. */
async function endContainers(inst) {
  if (!dockerThere(inst)) return;
  const theirs = claimed(inst.copyId, null), brought = [...services.values()].filter((x) => runsNow(x) && x.inst.copyId === inst.copyId).flatMap((x) => [...x.brought]);
  await unlessOff(inst, async () => stopContainers(inst, (await containersIn(inst)).filter((c) => c.running && !theirs.includes(c.service) && !brought.includes(c.id))), 0);
}
function takeUp(inst, row) {
  const service = serviceNamed(inst, row.serviceId), run = runOf(inst.copyId, row.serviceId);
  if (!service) { void endRun(inst, row.serviceId).catch(later(row.runKey)); return; }
  const there = machineKnows(inst.machineId, row.runKey);
  if (!there) { lost(inst, service, { since: row.startedAt || 0, losses: run.losses }); return; }
  const e = entry({ inst, service, key: row.runKey, since: row.startedAt, ports: service.port == null ? [] : [service.port], compose: run.compose, chatId: null, log: new Log(), before: new Set(run.before), brought: new Set(run.brought), losses: run.losses, handed: false });
  // As much of both streams as the log holds; where the machine keeps less, from there (process.js).
  const from = (end) => String(Math.max(0, Number(end) - LOG / 2));
  follow(e, begin(inst, "shell", [], { cwd: inst.root, run: { key: row.runKey, purpose: "service", attach: true, keep: true, deadlineMs: null, out: from(there.out), err: from(there.err) } }));
}

export async function endServices(copyId) {
  await endData(copyId);
  const inst = machineInstance(copyId);
  if (!inst) return;
  const online = machineOnline(inst.machineId);
  if (store.listMachineServices(copyId).length) store.saveMachineService(copyId, RUN, { state: "stopping" });
  for (const row of serviceRows(copyId)) {
    if (row.state === "again") { clear(copyId, row.serviceId); continue; }
    if (!row.runKey) continue;
    store.saveMachineService(copyId, row.serviceId, { state: "stopping" });
    if (online) await endRun(inst, row.serviceId).catch(later(row.runKey));
  }
  changed(copyId);
  if (!online) return; // at the next contact
  // What no row names: containers somebody began by hand in the copy.
  if (store.getMachineCopy(copyId)?.kind === "copy") await endContainers(inst);
  store.dropMachineServices(copyId, RUN);
}
/** A folder of the person is only forgotten, so what cbase has put into Docker for it goes first. */
async function leaveFolder(copyId) {
  await endServices(copyId);
  const inst = machineInstance(copyId);
  if (inst && store.listMachineServices(copyId).some((r) => r.data)) await takeDown(inst);
}
/** The folders are gone from the database (their project or workspace was deleted): what is known of their services here is all there is left to end them by. */
function dropped(copyIds) {
  for (const copyId of copyIds) void endData(copyId);
  for (const [id, e] of [...services]) {
    if (!copyIds.includes(e.inst.copyId)) continue;
    services.delete(id);
    // Without a connection its key alone says at the next contact that nobody wants it any more (orphaned).
    if (runsNow(e) && machineOnline(e.inst.machineId)) void endRun(e.inst, e.service.id, e).catch(later(e.key));
  }
}
store.setMachineServicesObserver(dropped);
setServices({
  end: endServices, leave: leaveFolder,
  names: (copyId) => { const inst = machineInstance(copyId); return inst ? serviceRows(copyId).filter((r) => r.state === "again" || (r.runKey && r.state !== "stopping")).map((r) => serviceNamed(inst, r.serviceId)?.name).filter(Boolean) : []; },
});
onRemoved((copyId) => {
  void endData(copyId);
  for (const [id, e] of [...services]) if (e.inst.copyId === copyId) services.delete(id);
  store.dropMachineServices(copyId);
});
setAsked({
  plan: planOf, start: (inst, service, o) => startThere(inst.instance, service, o),
  user: (inst, name) => [...services.values()].find((e) => runsNow(e) && e.inst.copyId === inst.copyId && e.compose?.services.includes(name) && !e.compose.gone.has(name))?.service.name || null,
});

export function watchServices() {
  const offs = [onArrival(arrived), onChange(altered)];
  return () => { for (const off of offs) off(); services.clear(); starting.clear(); ending.clear(); lines.clear(); dropWork(); };
}
