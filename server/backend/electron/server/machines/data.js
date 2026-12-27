// The data of a project's databases in its copy on a connected machine. The first start of a service that needs a database stops, and a person says what
// becomes of its data: copied from the server, or empty. Always a person, also when an agent has asked for the start. Only the data of PostgreSQL can be
// copied; every other database starts empty, and the question names it. Nothing of it ever comes back to the server.
//
//   undecided(inst, plan)              → the services of `plan.data` (compose.js) nothing was decided about yet
//   askAbout(inst, { service, chatId, plan })   the start of `service` waits; the size is measured, then the card is there
//   questionOf(copyId)                 → { serviceId, chatId, … } or null · dataOf(chatId) → for GET /api/chats/:id/machine/data, or null
//   chooseData(chatId, body)           POST: { services:[{ id, way:"copy"|"empty", replace? }], cancel? }; `cancel` also while it is being copied
//   askAgain(chatId, serviceId)        POST { ask }: the same question about data that was decided already, so a person can replace it
//   settleData(inst)                   what a lost server or machine left half done goes, at the next contact and when Docker begins to run there
//   endData(copyId)                    nobody works in the folder any more: what is being copied ends and goes, the question too
//   setAsked({ plan, start, user })    services.js: → { plan, env } of a service anew, its start, and the name of the running service that uses a database
//
// WHERE IT COMES FROM: the instance on the server the chat came from. Its container of this service is started when it stands, and stops again afterwards.
// A database that was never started there has nothing to copy, and the card says it starts empty. A project may have several Compose files with a service of
// the same name: the one from the same folder counts, then the one of the nearest folder above; when it stays open which one is meant, nothing is copied.
//
// THE WAY. `pg_dump` runs in the container there, `pg_restore` in the one here, and what the first writes the second reads through the channel: there is no dump
// on a disk (postgres.js). Every database of the server is carried, each made anew with its own name; meanwhile only the database runs. It is stopped when its
// data is there: the start of the service brings it up again, and if that fails nothing goes on running that nobody sees.
//
// NEVER HALF A DATABASE. `machine_services` says "copying" before the first byte and "there" after the last. Whatever goes wrong in between, the container and its
// volume are thrown away and the card comes back with the reason; when the machine is gone just then, that happens at its next contact, before anything else
// can start with it. A lost connection alone breaks nothing: both ends wait, and what was missing is sent again.
//
// ROWS: `data:<service of the Compose file>` with state "copying [volumes]" | "there" (`data`: "copied" | "empty", which also holds the copy until a person has said
// that its data may go), and `data:?`, the question itself, so that it outlives a restart. "copying" names its volumes: it is cleared without the question too.
import crypto from "node:crypto";
import path from "node:path";
import { T } from "../i18n.js";
import { machineCopyOf } from "../runs/instance.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { recordNotice } from "../services.js";
import { broadcast } from "../runtime/sse.js";
import * as store from "../store.js";
import { operate } from "./channel.js";
import { CodeError, wasAway } from "./code-way.js";
import { containerReady, targetOf } from "./copies.js";
import { DOCKER_MS, containers, containersOf, discard, docker, goesOn, projectUp, stopServices, volumeName, volumesOf } from "./docker-there.js";
import { machineInstance } from "./instance.js";
import { aboutSource, copyRoles, pour, ready } from "./postgres.js";
import { LIMITS } from "./protocol.js";

export const DATA = "data:";
const QUESTION = `${DATA}?`;
/** What stays free on the machine's disk, how long the card waits for the sizes, and how many seconds a database may take until it answers: the one of the server
 *  has run before, the new one prepares itself first. Tests change them. */
export const DATA_LIMITS = { free: LIMITS.freeDisk, measureMs: 60_000, source: 60, target: 600 };
const USERS = 50; // so many names of users stand on the card

let asked = null;
export const setAsked = (o) => { asked = o; };

const nameOf = (inst) => store.getMachine(inst.machineId)?.name || inst.machineId;
const rowOf = (copyId, name) => store.machineService(copyId, `${DATA}${name}`);
const saveRow = (copyId, name, fields) => store.saveMachineService(copyId, `${DATA}${name}`, fields);
const dropRow = (copyId, name) => store.dropMachineServices(copyId, `${DATA}${name}`);
const isHalf = (row) => Boolean(row?.state.startsWith("copying"));
/** The databases of a copy that are being filled now: they run for that, and for no service. */
export const beingFilled = (copyId) => store.listMachineServices(copyId).filter((r) => r.serviceId.startsWith(DATA) && isHalf(r)).map((r) => r.serviceId.slice(DATA.length));
const working = new Map(); // copyId → { stop: AbortController, quiet, over }: what this server does with the data of a copy now
const known = (copyId) => Boolean(store.getMachineCopy(copyId));
export const dropWork = () => { working.clear(); held.clear(); measuring.clear(); };
function work(copyId, fn) {
  const w = { stop: new AbortController(), quiet: false, over: null };
  working.set(copyId, w);
  w.over = fn(w).finally(() => { if (working.get(copyId) === w) working.delete(copyId); });
  return w.over;
}

// ── The question ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export function questionOf(copyId) {
  const row = store.machineService(copyId, QUESTION);
  return row ? JSON.parse(row.state) : null;
}
function say(copyId, question) {
  if (question) store.saveMachineService(copyId, QUESTION, { state: JSON.stringify(question) }); else store.dropMachineServices(copyId, QUESTION);
  for (const chatId of store.chatsInMachineCopy(copyId)) broadcast({ type: "machine_data", chatId });
}

async function present(inst, { name, volumes }) {
  const row = rowOf(inst.copyId, name);
  if (isHalf(row)) return false;
  if (row?.data === "empty" || !volumes.length) return row?.state === "there"; // decided: its volume comes with its first start
  const there = await volumesOf(inst);
  return volumes.some((key) => there.includes(volumeName(inst, key)));
}
export async function undecided(inst, plan) {
  const open = [];
  for (const d of plan.data) if (!(await present(inst, d))) open.push(d);
  return open;
}

export async function askAbout(inst, { service, chatId, plan }) {
  const { copyId } = inst;
  const before = questionOf(copyId);
  if (before && before.serviceId !== String(service.id)) throw new CodeError("DATA_WAITS", T("Another start in this copy waits for an answer about its data. Answer that first."));
  if (before) return;
  const services = [];
  for (const d of plan.data) services.push({ ...d, bytes: null, roles: [], there: await present(inst, d) });
  say(copyId, { id: crypto.randomUUID(), serviceId: String(service.id), service: service.name, folder: plan.folder, chatId: chatId && store.getChat(chatId) ? chatId : null, open: false, running: false, error: "", services });
  void measured(inst);
}
export async function askAgain(chatId, serviceId) {
  const inst = placeOf(chatId), service = inst && store.listProjectServices(inst.projectId).find((s) => String(s.id) === serviceId);
  if (!service) throw Object.assign(new CodeError("NOT_FOUND", T("This service is no longer registered.")), { status: 404 });
  const { plan } = await asked.plan(inst, service);
  if (!plan.data.length) throw Object.assign(new CodeError("NOT_FOUND", T`${service.name} has no database.`), { status: 404 });
  await askAbout(inst, { service, chatId: null, plan });
}
const measuring = new Set(); // questions whose sizes are being asked for
/** The card opens with the sizes, or without them when the server does not answer in time. */
async function measured(inst) {
  const { copyId } = inst, asked0 = questionOf(copyId), problems = [];
  if (measuring.has(asked0.id)) return;
  measuring.add(asked0.id);
  const open = (services) => { const q = questionOf(copyId); if (q && !q.open && q.id === asked0.id) say(copyId, { ...q, open: true, error: problems.join(" "), services: services || q.services }); };
  let clock;
  const late = new Promise((r) => { clock = setTimeout(r, DATA_LIMITS.measureMs, null); clock.unref?.(); });
  const sizes = Promise.all(asked0.services.map(async (s) => {
    if (s.copies !== "dump") return s;
    try {
      const about = await atSource(inst, s.name, asked0.folder, (source) => aboutSource(source, { rounds: DATA_LIMITS.source }));
      return about ? { ...s, bytes: about.bytes, roles: about.roles.slice(0, USERS) } : { ...s, copies: "none" };
    } catch (e) {
      console.warn(`[machine] the size of ${s.name} for ${copyId}: ${e?.message || e}`);
      if (e?.code !== "DATA_AMBIGUOUS") return s;
      problems.push(e.message);
      return { ...s, copies: "none" };
    }
  }));
  try { open(await Promise.race([sizes, late])); } finally { clearTimeout(clock); measuring.delete(asked0.id); }
}

const placeOf = (chatId) => machineInstance(machineCopyOf(store.chatInstance(chatId) || ""));
export function dataOf(chatId) {
  const inst = placeOf(chatId);
  const q = inst && questionOf(inst.copyId);
  if (!q?.open) return null;
  return { waits: !q.running, running: q.running, error: q.error, services: q.services.map(({ name, copies, bytes, roles, there }) => ({ id: name, name, copies, bytes, roles, there })) };
}

const bad = (text) => Object.assign(new CodeError("BODY", text), { status: 400 });
export function chooseData(chatId, body) {
  const inst = placeOf(chatId);
  const q = inst && questionOf(inst.copyId);
  if (!q?.open) throw Object.assign(new CodeError("NOT_FOUND", T("Nothing waits for an answer about data here.")), { status: 404 });
  if (body?.cancel === true) {
    const w = working.get(inst.copyId);
    if (w) { w.cancelled = true; w.stop.abort(); return; } // told when what is half there is gone
    say(inst.copyId, null);
    tell(q, `The human cancelled the start of the service "${q.service}". Nothing was started and no data was copied. Do not start it again unless they ask.`);
    return;
  }
  if (q.running) throw new CodeError("DATA_RUNNING", T("The data is being copied already."));
  const chosen = Array.isArray(body?.services) ? body.services : [];
  for (const c of chosen) {
    const s = q.services.find((x) => x.name === c?.id);
    if (!s || !["copy", "empty"].includes(c.way)) throw bad(T("This answer does not fit the question. Load the page again."));
    if (c.way === "copy" && s.copies !== "dump") throw bad(T`The data of ${s.name} cannot be copied.`);
    if (s.there && c.replace !== true) throw new CodeError("DATA_THERE", T`${s.name} has data on ${nameOf(inst)} already. Say that it is to be replaced.`);
    const user = asked.user(inst, s.name);
    if (user) throw new CodeError("DATA_IN_USE", T`${user} is running and uses the data of ${s.name}. Stop it first.`);
  }
  if (q.services.some((s) => !s.there && !chosen.some((c) => c.id === s.name))) throw bad(T("This answer does not fit the question. Load the page again."));
  const next = { ...q, running: true, error: "" };
  say(inst.copyId, next);
  void carry(inst, next, chosen);
}
function tell(q, text) {
  const chat = q.chatId && store.getChat(q.chatId);
  if (chat) deliverUserPrompt(chat, { prompt: text, display: text, cause: "event" });
}

// ── Carrying ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const carry = (inst, q, chosen) => work(inst.copyId, async (w) => {
  const { copyId } = inst, { signal } = w.stop;
  const done = [];
  let service = null, at = null;
  try {
    service = store.listProjectServices(inst.projectId).find((s) => String(s.id) === q.serviceId);
    if (!service) throw new CodeError("NOT_FOUND", T("This service is no longer registered."));
    const { plan, env } = await asked.plan(inst, service);
    for (const { id: name, way } of chosen) {
      goesOn(signal);
      at = { name, volumes: plan.data.find((d) => d.name === name)?.volumes || q.services.find((s) => s.name === name).volumes };
      await discard(inst, name, at.volumes); // what is replaced, or what is left of an attempt
      goesOn(signal);
      if (way === "empty") { saveRow(copyId, name, { state: "there", data: "empty" }); done.push(`${name} starts empty`); continue; }
      saveRow(copyId, name, { state: `copying ${JSON.stringify(at.volumes)}`, data: "" });
      const { roles } = await copied(inst, name, plan, env, signal);
      await stopServices(inst, [name]);
      goesOn(signal);
      saveRow(copyId, name, { state: "there", data: "copied" });
      done.push(`${name} was copied from the server${roles.length ? ` (its database users ${roles.slice(0, USERS).join(", ")} exist here too, without their passwords and without rights on tables: grant what the project needs)` : ""}`);
    }
    at = null;
    goesOn(signal);
  } catch (e) {
    let { message } = e;
    if (!signal.aborted) console.warn(`[machine] data of ${copyId}: ${message || e}`);
    if (at && rowOf(copyId, at.name)?.state !== "there") {
      try { await discard(inst, at.name, at.volumes); dropRow(copyId, at.name); } catch (left) {
        if (signal.aborted) console.warn(`[machine] half a database of ${copyId} is still there: ${left?.message || left}`);
        if (!wasAway(left) && left.message !== message) message = `${message} ${left.message}`;
      }
    }
    const now = questionOf(copyId);
    if (signal.aborted) {
      if (now?.id === q.id) say(copyId, null);
      if (w.cancelled && !w.quiet) tell(q, `The human cancelled the copying of the data for the service "${q.service}". Nothing of it was kept and the service was not started. Do not start it again unless they ask.`);
    } else if (now) say(copyId, { ...now, running: false, error: message, services: now.services.map((s) => ({ ...s, there: rowOf(copyId, s.name)?.state === "there" || (s.there && s.name !== at?.name) })) });
    return;
  }
  say(copyId, null);
  const about = `The human answered about the data of the service "${q.service}": ${done.join("; ")}.`;
  try {
    await asked.start(inst, service, { chatId: q.chatId });
    tell(q, `${about} The service has been started; read its output with cbase_service_log.`);
  } catch (e) {
    if (!known(copyId)) return;
    tell(q, `${about} The service was not started: ${e?.message || e}`);
    if (!q.chatId) recordNotice({ kind: "down", title: T`Start failed: ${q.service}`, body: String(e?.message || e), projectId: inst.projectId, workspaceId: inst.workspaceId, instance: inst.identifier });
  }
});

/** Whatever says "copying" while nobody copies is half a database: it goes, and the question is asked again. */
export async function settleData(inst) {
  const { copyId } = inst, q = questionOf(copyId);
  if (working.has(copyId)) return;
  if (q && !q.open) void measured(inst);
  const half = store.listMachineServices(copyId).filter((r) => r.serviceId.startsWith(DATA) && isHalf(r));
  if (!half.length && !q?.running) return;
  await work(copyId, async () => {
    const again = (error) => { const now = questionOf(copyId); if (now?.running) say(copyId, { ...now, running: false, error, services: now.services.map((s) => ({ ...s, there: rowOf(copyId, s.name)?.state === "there" })) }); };
    try {
      for (const r of half) {
        await discard(inst, r.serviceId.slice(DATA.length), JSON.parse(r.state.slice("copying ".length) || "[]"));
        dropRow(copyId, r.serviceId.slice(DATA.length));
      }
      again(T("The copying was interrupted. Nothing of it was kept; choose again."));
    } catch (e) {
      console.warn(`[machine] half a database of ${copyId} is still there: ${e?.message || e}`);
      // Gone again: the next contact. Otherwise a person can do something about it, and a new choice clears it first.
      if (!wasAway(e)) again(T`The copying was interrupted, and what had arrived could not be removed yet: ${e?.message || e}`);
    }
  });
}

/** Also for folders whose rows are gone already. Resolves when nothing of it goes on. */
export async function endData(copyId) {
  const w = working.get(copyId);
  if (w) { w.quiet = true; w.stop.abort(); }
  if (questionOf(copyId)) say(copyId, null);
  await w?.over.catch(() => {});
}

// ── The container on the server ───────────────────────────────────────────────────────────────────────────────────────────
const held = new Map(); // container → { users, begun }: how many read from it, and whether it was started for them. The last one stops it again.
async function holding(source, c, fn) {
  const o = { cwd: source.cwd };
  const h = held.get(c.id) || { users: 0, begun: null };
  held.set(c.id, h);
  h.users += 1;
  h.begun ??= c.running ? Promise.resolve(false) : docker(source.inst, ["start", c.id], o).then(() => true);
  try { await h.begun; return await fn(source); } finally {
    h.users -= 1;
    if (h.users === 0) {
      held.delete(c.id);
      if (await h.begun.catch(() => false)) await docker(source.inst, ["stop", c.id], { ...o, deadlineMs: DOCKER_MS.stop }).catch((e) => console.warn(`[machine] ${c.name} was started to copy its data and still runs: ${e?.message || e}`));
    }
  }
}
/** Which of the containers of this service a Compose file in `dir` made; null: none. */
function meant(name, found, dir) {
  let mine = found.filter((c) => c.dir === dir);
  if (!mine.length) {
    const [nearest] = found.map((c) => c.dir).filter((d) => dir.startsWith(`${d}/`)).sort((a, b) => b.length - a.length);
    mine = nearest === undefined ? found : found.filter((c) => c.dir === nearest);
  }
  const running = mine.filter((c) => c.running), left = running.length ? running : mine;
  const which = [...new Set(left.map((c) => `${c.project} (${c.dir})`))];
  if (which.length > 1) throw new CodeError("DATA_AMBIGUOUS", T`The server has several databases for ${name}, and it is not clear which one is meant: ${which.join(", ")}. Nothing can be copied.`);
  return left[0] || null;
}
/** `fn({ inst, id, cwd })` with the container of this service on the server, running → what it returns; null: there is none. */
async function atSource(inst, name, folder, fn) {
  const source = targetOf(store.getMachineCopy(inst.copyId));
  if (!source) throw new CodeError("NOT_FOUND", T("The project of this copy is gone."));
  await containerReady(source.inst);
  const all = await containers(source.inst, ["--filter", `label=com.docker.compose.service=${name}`, "--filter", "label=com.docker.compose.oneoff=False"], { cwd: source.root });
  const one = meant(name, all.filter(({ dir }) => dir === source.root || dir.startsWith(`${source.root}/`)), path.posix.join(source.root, folder || "."));
  return one && holding({ inst: source.inst, id: one.id, cwd: source.root }, one, fn);
}

async function copied(inst, name, plan, env, signal) {
  const found = await atSource(inst, name, plan.folder, async (source) => {
    const about = await aboutSource(source, { rounds: DATA_LIMITS.source, signal });
    const { checks } = await operate(inst.machineId, "checks", {});
    if (checks.disk.freeBytes - about.bytes < DATA_LIMITS.free) throw new CodeError("DISK_FULL", T`The disk of ${nameOf(inst)} has too little free space for this data.`);
    await projectUp(inst, plan.model, name, { env, signal });
    const one = (await containersOf(inst)).find((c) => c.service === name && c.running);
    if (!one) throw new CodeError("DATA_FAILED", T`${name} did not keep running on ${nameOf(inst)}.`);
    const target = { inst, id: one.id };
    await ready(target, { rounds: DATA_LIMITS.target, signal });
    await copyRoles(source, target, { signal });
    for (const db of about.dbs) await pour(source, target, db.name, { signal });
    return about;
  });
  if (!found) throw new CodeError("DATA_FAILED", T`${name} has no container on the server any more, so there is nothing to copy.`);
  return found;
}
