// What belongs to a chat beside its folder: the memory of its agent (the session), the files a person attached, the files it made for the person
// (outputs). They lie on the machine as long as the chat works there, in its own folder `chats/<chatId>` of the service, and what a turn made comes
// home behind it:
//   openFolder(chat, inst)       before the prompt is written: the folders there, and which files of instructions may lie on the way to it
//   layDown(chat, inst, …)       before the start: the session, the attachments, and what the input names of the outputs of this server
//   bringHome(chatId, inst)      behind a turn: session, then outputs. Never throws and never fails a turn
//   machineBack(machineId)       the machine is there again: what did not come home comes now
//   elsewhere(chatId, machineId) before a turn at another place: waits for what is on its way → the names of the machines whose rest is lost to it
//   outputRootsThere(chatId)     where its outputs lie on its machines, so that a path in an answer finds the file here
//
// THE RECORD (`<data>/machines/<machine>/chats/<chat>.json`) says what is still out: { copyId, outputs, session, files, laying, at, told }.
//   session, files: "out" from the start of a turn there until it came home. `laying`: a session on its way there; if it stands there at the next
//   start, it may not have arrived whole and goes again. `at`: when the chat last came home.
// THE SESSION COMES HOME ONLY WHILE THE CHAT WORKS THERE. Once a turn has begun elsewhere, that is where the chat's memory goes on; an end that
// arrives later would replace it with an older one, so it stays there ("left").
//
// Never fetched: what cbase itself keeps in the output location (KEPT). It would let a machine write the scripts and reports this server works with.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { T } from "../i18n.js";
import { providerForChat } from "../providers/index.js";
import { attachmentFolderToRead } from "../runs/runtime-location.js";
import { machineCopyOf, machineNameOfChat } from "../runs/instance.js";
import { runsThere } from "../runs/machine-run.js";
import { createOutputLocation, outputLocation } from "../runs/outputs.js";
import { OUTPUTS_INTERNAL, outputsList, relativeOutputPath } from "../runs/outputs-view.js";
import { machineMirror, machinesSeen } from "../runs/session-location.js";
import { copyInRuntimeFolder, readFromRuntimeFolder } from "../runs/runtime-write.js";
import { sse } from "../runtime/sse.js";
import { pathOf } from "../runtime/machine-paths.js";
import * as store from "../store.js";
import { machineOnline, machineRoots, onDeparture, put } from "./channel.js";
import { machineInstance } from "./instance.js";
import { askThere, filesFrom } from "./program-there.js";
import { placePrompt } from "./prompt.js";
import { bringSession, laySession } from "./sessions.js";

/** A turn takes at most this along and brings at most this home. Tests change it. */
export const BELONGINGS = { attachments: 200, outputs: 2000, bytes: 1024 ** 3 };
const KEPT = [...OUTPUTS_INTERNAL, "compactions"];
const ours = (rel) => KEPT.includes(rel.split("/")[0]) || /^graph-[^/]*\.json$/.test(rel); // workflows/graph-background.js

// ── The record ─────────────────────────────────────────────────────────
const folderOf = (machineId) => machineMirror(machineId, "chats");
function recordOf(machineId, chatId) {
  try { return JSON.parse(fs.readFileSync(path.join(folderOf(machineId), `${chatId}.json`), "utf8")); } catch { return null; }
}
function note(machineId, chatId, more) {
  const file = path.join(folderOf(machineId), `${chatId}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const next = { ...recordOf(machineId, chatId), ...more };
  fs.writeFileSync(`${file}.new`, JSON.stringify(next));
  fs.renameSync(`${file}.new`, file);
  return next;
}
const names = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
/** Every machine this chat has worked on → [[machineId, record]]. */
const recordsOf = (chatId) => [...machinesSeen()].map((id) => [id, recordOf(id, chatId)]).filter(([, r]) => r);
export const outputRootsThere = (chatId) => recordsOf(chatId).map(([, r]) => r.outputs).filter(Boolean);
/** The chat is deleted for good: nothing of it stays here (chats/erase.js; its sessions go by their ids). */
export function forgetBelongings(chatId) {
  for (const id of machinesSeen()) fs.rmSync(path.join(folderOf(id), `${chatId}.json`), { force: true });
}

// ── There ─────────────────────────────────────────────────────────────
function attached(chatId) {
  const seen = new Map();
  for (const dir of attachmentFolderToRead(chatId)) {
    for (const name of names(dir)) {
      if (seen.has(name)) continue;
      const file = path.join(dir, name);
      try { const s = fs.lstatSync(file); if (s.isFile()) seen.set(name, { name, file, size: s.size, at: s.mtimeMs }); } catch { /* gone meanwhile */ }
    }
  }
  let bytes = 0;
  return [...seen.values()].sort((a, b) => b.at - a.at).filter((f, i) => i < BELONGINGS.attachments && (bytes += f.size) <= BELONGINGS.bytes);
}
// A project container may put a link into its folders: read through the descriptor (runs/runtime-write.js).
const readSafely = (file) => readFromRuntimeFolder(file) ?? fs.readFileSync(file);

/** → { attachments, outputs, missing: [name], way: [folder], prompt } */
export async function openFolder(chat, inst) {
  const { join, dirname } = pathOf(inst);
  const folder = join(machineRoots(inst.machineId).chats, chat.id);
  const { missing, up } = await askThere(inst, { do: "ready", folder, attachments: attached(chat.id).map((f) => [f.name, f.size]) });
  const outputs = join(folder, "outputs");
  const way = [inst.root];
  for (let i = 0; i < up; i++) way.unshift(dirname(way[0]));
  note(inst.machineId, chat.id, { copyId: inst.copyId, outputs, way });
  return { attachments: join(folder, "attachments"), outputs, missing, way, prompt: placePrompt(inst, chat) };
}

/** The same for a process a new server found again: it has all of it, but the next one of its turn (Codex) is told it anew. Nothing is asked there. */
export function folderAgain(chat, inst) {
  const { join } = pathOf(inst), folder = join(machineRoots(inst.machineId).chats, chat.id), record = recordOf(inst.machineId, chat.id);
  return { attachments: join(folder, "attachments"), outputs: join(folder, "outputs"), missing: [], way: record?.copyId === inst.copyId && record.way || [inst.root], prompt: placePrompt(inst, chat) };
}

/** The files of a turn there: which lie in its folder, and how the paths of this server are called in what the agent reads. */
export class Files {
  #inst; #chatId; #place; #there = null;
  /** `there`: from openFolder; without it (a turn a new server found) nobody knows what lies there, and an input that names a file is no input for it. */
  constructor(inst, chatId, there = null) {
    this.#inst = inst; this.#chatId = chatId; this.#place = there;
    if (there) this.#there = new Set(attached(chatId).map((f) => f.name).filter((n) => !there.missing.includes(n)));
  }
  get #folders() { return attachmentFolderToRead(this.#chatId); }
  get #outputs() { return outputLocation(this.#chatId); }
  #wants(text) {
    const out = [];
    for (const dir of this.#folders) for (const name of names(dir)) if (text.includes(path.join(dir, name)) && !this.#there?.has(name)) out.push({ to: `attachments/${name}`, file: path.join(dir, name), name });
    if (text.includes(this.#outputs + path.sep)) {
      for (const { path: rel, size, changed } of outputsList({ id: this.#chatId }, { max: Infinity }).entries) {
        const file = path.join(this.#outputs, rel);
        const name = `${file} ${size} ${changed}`; // one that grew goes again
        if (text.includes(file) && !this.#there?.has(name)) out.push({ to: `outputs/${rel}`, file, name });
      }
    }
    return out;
  }
  /** Is everything there that this input names? */
  has(text) { return this.#wants(text).length === 0; }
  /** Every attachment that is not there yet (an older one is named by the history of the chat), and what this input names. */
  async bring(text) {
    this.#place ??= await openFolder({ id: this.#chatId }, this.#inst);
    this.#there ??= new Set(attached(this.#chatId).map((f) => f.name).filter((n) => !this.#place.missing.includes(n)));
    const old = attached(this.#chatId).filter((f) => !this.#there.has(f.name)).map((f) => ({ to: `attachments/${f.name}`, file: f.file, name: f.name }));
    for (const f of new Map([...old, ...this.#wants(text)].map((x) => [x.to, x])).values()) {
      await put(this.#inst.machineId, { in: "chats", rel: `${this.#chatId}/${f.to}`, bytes: readSafely(f.file), private: true });
      this.#there.add(f.name);
    }
  }
  /** Does it name a file of the chat, or its folders on this server? */
  names(text) { return text.includes(this.#outputs + path.sep) || this.#folders.some((dir) => text.includes(dir + path.sep)); }
  /** What a tool of this server answers: the files it names (the report of an agent, the script of a workflow) lie there when the answer arrives.
   *  → null: it names none. */
  carry(text) {
    if (!this.names(text)) return null;
    return (this.has(text) ? Promise.resolve() : this.bring(text)).then(() => this.named(text));
  }
  /** The same when they cannot be brought: the paths are those of the machine, and the answer says that nothing lies there. */
  without(text) {
    const missing = this.#wants(text).map((f) => f.to);
    this.#place ??= this.#folderThere;
    return `${this.named(text)}\n\ncbase could not copy to this machine what this answer names${missing.length ? `: ${missing.join(", ")}` : ""}. Do not expect it there.`;
  }
  get #folderThere() {
    const { join } = pathOf(this.#inst);
    const folder = join(machineRoots(this.#inst.machineId).chats, this.#chatId);
    return { attachments: join(folder, "attachments"), outputs: join(folder, "outputs"), missing: [] };
  }
  /** The input as it is read there: our paths become those of the machine. */
  named(text) {
    if (!this.#place) return text;
    const { sep } = pathOf(this.#inst);
    const swap = (s, from, to) => s.replaceAll(from + path.sep, to + sep);
    return swap(this.#folders.reduce((s, dir) => swap(s, dir, this.#place.attachments), text), this.#outputs, this.#place.outputs);
  }
  /** The other way round, for what is kept here: `named` makes the same of it again, there or on the next machine. */
  here(text) {
    const { sep } = pathOf(this.#inst), [folder] = this.#folders;
    const back = folder ? text.replaceAll(this.#place.attachments + sep, folder + path.sep) : text;
    return back.replaceAll(this.#place.outputs + sep, this.#outputs + path.sep);
  }
}

/** The session a turn goes on with, if there is one. The record says from now on that something is out there. Without a `provider`: a run whose loop is on
 *  this server (engine-run.js) has files there and no session, and what the record says of one belongs to a CLI of the same chat. */
export async function layDown(inst, chatId, { provider, sid } = {}) {
  await onItsWay(chatId);
  if (!provider) { note(inst.machineId, chatId, { copyId: inst.copyId, files: "out" }); return; }
  const before = recordOf(inst.machineId, chatId);
  if (sid) {
    await laySession(inst, { provider, sid }, { unsure: before?.laying === sid, begins: () => note(inst.machineId, chatId, { laying: sid }) });
  }
  note(inst.machineId, chatId, { copyId: inst.copyId, session: "out", files: "out", laying: null });
}

// ── Home ─────────────────────────────────────────────────────────────
const underway = new Map(); // chatId → the last way home begun
const onItsWay = (chatId) => underway.get(chatId) || Promise.resolve();

async function bringOutputs(inst, chatId) {
  const { entries } = outputsList({ id: chatId }, { max: Infinity });
  const folder = machineMirror(inst.machineId, "incoming");
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  let came = 0;
  const { left } = await filesFrom(inst, {
    do: "outputs", folder: pathOf(inst).join(machineRoots(inst.machineId).chats, chatId), skip: KEPT, maxFiles: BELONGINGS.outputs, maxBytes: BELONGINGS.bytes,
    have: Object.fromEntries(entries.map((e) => [e.path, [e.size, e.changed]])),
  }, {
    begin: ({ rel }) => (relativeOutputPath(rel) && !ours(rel) ? path.join(folder, crypto.randomUUID()) : null),
    each({ rel, changed }, part) {
      try {
        fs.utimesSync(part, changed / 1000, changed / 1000);
        const target = path.join(createOutputLocation(chatId), ...relativeOutputPath(rel));
        if (!copyInRuntimeFolder(part, target, { times: true })) {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(part, target);
          fs.utimesSync(target, changed / 1000, changed / 1000);
        }
        came++;
      } finally { fs.rmSync(part, { force: true }); }
    },
  });
  return { came, left };
}

const nameOf = (id) => store.getMachine(id)?.name || id;
async function home(chatId, inst) {
  const { machineId } = inst;
  const chat = store.getChat(chatId);
  const at = Date.now();
  if (!chat || !store.getMachine(machineId)) return; // deleted, or the machine is removed: nobody waits for it
  const worksThere = () => machineCopyOf(machineNameOfChat(chatId)) === inst.copyId;
  // Another turn of the chat may have begun there: then it is out again as soon as it is home.
  const still = () => (runsThere.has(chatId) ? "out" : "home");
  try {
    if (recordOf(machineId, chatId)?.session === "out" && worksThere()) {
      if (chat.claudeSessionId && ["claude", "codex"].includes(providerForChat(chat))) await bringSession(inst, providerForChat(chat), chat.claudeSessionId, () => recordOf(machineId, chatId)?.session === "out");
      if (recordOf(machineId, chatId)?.session === "out") note(machineId, chatId, { session: still() });
    }
    if (recordOf(machineId, chatId)?.files === "out") {
      const { came, left } = await bringOutputs(inst, chatId);
      if (!store.getChat(chatId)) return; // deleted for good meanwhile: nothing of it is written down any more
      if (left && recordOf(machineId, chatId)?.left !== left) {
        store.addMessage(chatId, "hint", T`${left} files of the outputs on ${nameOf(machineId)} were not fetched: at most ${BELONGINGS.outputs} files and 1 GB come at a time.`);
      }
      note(machineId, chatId, { files: still(), left });
      if (came) sse(chatId, { type: "harness", subtype: "outputs", count: came });
    }
    if (store.getChat(chatId)) note(machineId, chatId, { at, told: false });
  } catch (e) {
    console.warn(`[machine] ${machineId}: what belongs to chat ${chatId} did not come home: ${e?.message || e}`);
    // A stopped machine says so itself, and that is why the turn is over.
    if (!store.getChat(chatId) || (store.getMachine(machineId)?.state ?? "stopped") === "stopped" || runsThere.has(chatId) || recordOf(machineId, chatId)?.told) return;
    note(machineId, chatId, { told: true });
    store.addMessage(chatId, "hint", T`What this turn wrote last on ${nameOf(machineId)} is not here yet: the end of the agent's memory and new files among the outputs. cbase fetches it when the machine is connected again.`);
  }
}

export function bringHome(chatId, { run: _run, ...inst }) {
  const way = onItsWay(chatId).then(() => home(chatId, inst)).catch((e) => console.error(`[machine] ${chatId}:`, e?.message || e));
  underway.set(chatId, way);
  way.then(() => { if (underway.get(chatId) === way) underway.delete(chatId); });
  return way;
}

/** Of every chat whose turn is over there; one that still runs brings its things home itself. */
export function machineBack(machineId) {
  const rows = new Set(store.listActiveRuns().map((r) => r.chatId));
  return Promise.all(names(folderOf(machineId)).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).map((chatId) => {
    const record = recordOf(machineId, chatId);
    if (!record || (record.session !== "out" && record.files !== "out") || rows.has(chatId) || runsThere.has(chatId) || !machineOnline(machineId)) return null;
    const inst = machineInstance(record.copyId);
    return inst && bringHome(chatId, inst);
  }));
}

/** null: this chat has nothing out there. Otherwise → the names of the machines whose end of the memory does not come any more. */
export function elsewhere(chatId, machineId = null) {
  if (!recordsOf(chatId).some(([id, r]) => id !== machineId && r.session === "out") && !underway.has(chatId)) return null;
  // Nobody waits for a machine that has gone: it may not come back for hours, and what it sends then is not taken any more (`home`).
  let end = () => {};
  const went = new Promise((r) => { const left = () => { if (!recordsOf(chatId).some(([id]) => machineOnline(id))) r(); }; end = onDeparture(left); left(); });
  return Promise.race([onItsWay(chatId), went]).finally(() => end()).then(() => recordsOf(chatId).filter(([id, r]) => id !== machineId && r.session === "out").map(([id]) => {
    note(id, chatId, { session: "left" });
    return nameOf(id);
  }));
}
