// What an AGENT does with the connected machines: the route of the tool cbase_machine (mcp/tools/machine.js), and the machine of a child chat it starts
// (child-place.js). Who may go where is decided in place.js, for an agent as for a person; here is what holds for an agent beyond that.
//
//   POST /api/chats/:id/agent-machine   { action: "list" } → { here, moving?, machines, note? }; `moving`: where the chat goes as soon as its turn is over
//                                       { action: "move", machine?, folder? } → { changed, place, state, hint }, or { error, code } where the words stand below
//   machinesFor(chat)                   what `list` says
//   machineOfChild(parent, name, provider)   the machine a child chat of `parent` is to work on; throws like machineForAgent
//   machineStays(parent, id, provider)       the same machine later on, whatever it is called by then; throws if the child may not begin there any more
//   machineOfPerson(id, fields)         the same for a chat a person sets up (a scheduled job)
//   beginOnMachine(chat, id, { from?, by })   that chat begins there: nothing of it runs before its copy stands
//
// ONLY THE MAIN AGENT of a coding chat (communication/sender.js), and of a chat with a job nobody but the person: every later occurrence would move with it.
// It names machines, never ids, and hears only of those that are allowed for its project (place.js machineForAgent).
//
// A FOLDER an agent names, for its chat or for a child it starts, is the person's own, nothing is copied and nothing comes back: so the person is asked every time, on a card like that of any other
// approval (runs/permissions.js), also in a chat that otherwise runs without asking, and no rule remembers it. The call stands open meanwhile, so its answer
// is a stream (airlock-routes.js holdingStream): the status is 200 from the beginning, and a no is `{ error, code }` in the one line it ends with.
//
// THE MOVE begins behind the turn that asks for it: the agent ends it and is woken at the new place (`by: "agent"` in place.js and copies.js). If it cannot be
// done after all, the agent is woken where it is, for nobody else knows what it was about to do. Until then it may think better of it: to ask for the place the
// chat is at takes the move back, whoever began it.
import { senderOf } from "../communication/sender.js";
import { inEnglish, inUiLanguage, T } from "../i18n.js";
import { providerForChat } from "../providers/index.js";
import { machineCopyOf } from "../runs/instance.js";
import { JOB_ONLY_HUMAN } from "../runs/instance-switch.js";
import { requestPermission } from "../runs/permissions.js";
import { NEXT, readBody, send } from "../runtime/http.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { CARDS_DEADLINE_MS, holdingStream } from "../toolchain/airlock-routes.js";
import { machineOnline } from "./channel.js";
import { copyOf, leavingOf, madeFor, newCopy } from "./copies.js";
import { folderChosen } from "./folders.js";
import { holdersOf } from "./gate.js";
import { allowed, changePlace, machineForAgent, mayGoThere, refusalAt, scopeOf } from "./place.js";
import { systemText } from "./prompt.js";

const no = (status, code, text) => Object.assign(new Error(text), { status, code });
export const SERVER = "server";

// ── list ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CLI = { claude: "Claude Code", codex: "Codex" };
/** What is missing there, as the machine measured it last. What nobody could measure is not missing. */
function missingOn({ checks }, providerId) {
  const cli = checks?.cli?.[providerId];
  return [
    ...(checks?.tools || []).filter((t) => t.found === false).map((t) => t.name),
    ...(checks?.docker?.running === false ? ["docker is not running"] : []),
    ...(cli && !cli.version ? [`${CLI[providerId] || providerId} is not installed`] : cli?.signedIn === false ? [`nobody is signed in to ${CLI[providerId] || providerId}`] : []),
  ];
}
export function machinesFor(chat) {
  const scope = scopeOf({ chat });
  const all = store.listMachines();
  const mine = all.filter((m) => allowed(m, scope) === "yes");
  const standard = scope.projectId ? store.machineProject(scope.projectId).defaultMachine : null;
  const copy = store.getMachineCopy(machineCopyOf(chat.instance)), making = copyOf(chat.id);
  const moving = making ? store.getMachine(making.machineId)?.name || "?" : leavingOf(copy, chat.id) ? SERVER : null;
  const providerId = providerForChat(chat);
  return {
    here: copy ? { machine: store.getMachine(copy.machineId)?.name || "", folder: copy.root, copyOfTheProject: copy.kind === "copy" } : { machine: SERVER, instance: chat.instance || "main" },
    ...(moving ? { moving: { to: moving } } : {}),
    machines: mine.map((m) => ({
      name: m.name, system: systemText(m), connected: machineOnline(m.id), ...(m.state === "stopped" ? { stoppedByTheHuman: true } : {}),
      can: m.can, missing: missingOn(m, providerId), places: { used: holdersOf(m.id).length, max: m.maxChats }, ...(m.id === standard ? { default: true } : {}),
    })),
    ...(mine.length ? {} : { note: all.some((m) => machineOnline(m.id)) ? "A machine is connected but not allowed for this project; the human can allow it at the chat's place menu." : "No machine of the human is connected." }),
  };
}

// ── move ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What the person is told of a child that is to work where its project may and the project of the chat that starts it may not (child-place.js `asks`). */
const opened = (machine, project) => T`Its project “${project}” may use ${machine.name}, the project of the chat that starts it may not.`;
/** The word of the person for this folder, or an error. `child`: the title of a new child chat of this one, which is to work there (child-place.js). */
export function askForFolder(chat, machine, folder, signal, { child = null, project } = {}) {
  return askPerson(chat, signal, {
    tool: child === null ? "cbase_machine" : "cbase_child_chat", input: { machine: machine.name, folder, ...(child === null ? {} : { title: child }), ...(project ? { project } : {}) },
    description: () => T`Work in ${folder} on ${machine.name}? Nothing is copied, what the agent changes is changed there at once.` + (child === null ? "" : ` ${T`This is for a new child chat: “${child}”.`}`) + (project ? ` ${opened(machine, project)}` : ""),
    refused: (why) => no(403, "FOLDER_REFUSED", `The human did not allow this folder: ${why}. ${child === null ? "The chat stays where it is." : "No child chat was started."}`),
  });
}
/** The same for a machine the project of the chat that starts the child may not use. */
export function askForMachine(chat, machine, signal, { child, project }) {
  return askPerson(chat, signal, {
    tool: "cbase_child_chat", input: { machine: machine.name, project, title: child },
    description: () => `${T`Start the new child chat “${child}” on ${machine.name}?`} ${opened(machine, project)}`,
    refused: (why) => no(403, "MACHINE_REFUSED", `The project of this chat may not use "${machine.name}", so the human was asked, and did not allow it: ${why}. No child chat was started.`),
  });
}
async function askPerson(chat, signal, { tool, input, description, refused }) {
  const minutes = Math.round(CARDS_DEADLINE_MS() / 60_000);
  const card = new AbortController();
  const further = () => card.abort(signal.reason);
  signal.addEventListener("abort", further, { once: true });
  const clock = setTimeout(() => card.abort(Object.assign(new Error(`The human has not answered within ${minutes} minutes.`), { deadline: true })), CARDS_DEADLINE_MS());
  try {
    const said = await requestPermission(chat.id, { toolName: `mcp__cbase__${tool}`, input, airlock: { server: "cbase", tool, description: inUiLanguage(description), writing: true }, signal: card.signal });
    if (said?.behavior !== "allow") throw refused(said?.message || "declined");
  } finally { clearTimeout(clock); signal.removeEventListener("abort", further); }
}

const HINTS = {
  stays: (where) => `This chat already works ${where}; nothing changed.`,
  building: (name) => `The copy on "${name}" is made as soon as your turn is over. End it now: you are woken there with the new working folder. If the copy cannot be made, you are woken here with the reason.`,
  takenBack: (where) => `The move that was under way is taken back: this chat stays ${where}. Go on with your task.`,
  leaves: () => "Your work is fetched as soon as your turn is over. End it now: you are woken on the server.",
  leavesFolder: () => "From the next turn on this chat works on the server. End your turn now: you are woken there.",
  folder: (name) => `From the next turn on this chat works on "${name}". End your turn now: you are woken there.`,
};
async function move(chat, { machine: name = "", folder = "" }, signal) {
  const now = store.getMachineCopy(machineCopyOf(chat.instance));
  if (name.trim().toLowerCase() === SERVER) {
    if (folder) throw no(400, "FOLDER_INVALID", "Only a place on a machine has a `folder`.");
    if (!now && !copyOf(chat.id) && !madeFor(chat.id)) return { changed: false, place: SERVER, state: "now", hint: HINTS.stays("on the server") };
    const { state } = await changePlace(chat.id, { place: SERVER, by: "agent" });
    return { changed: true, place: SERVER, state, hint: !now ? HINTS.takenBack("on the server") : now.kind === "copy" ? HINTS.leaves() : HINTS.leavesFolder() };
  }
  const machine = machineForAgent(chat, name);
  if (now?.machineId === machine.id && !folder) {
    const where = `on "${machine.name}" in ${now.root}`;
    if (!leavingOf(now, chat.id)) return { changed: false, place: machine.name, state: "now", hint: HINTS.stays(where) };
    await changePlace(chat.id, { place: machine.id, by: "agent" });
    return { changed: true, place: machine.name, state: "now", hint: HINTS.takenBack(where) };
  }
  let there = "";
  if (folder) {
    try { there = await folderChosen(machine, folder, scopeOf({ chat })); } catch (e) {
      if (!e?.ours || now?.machineId !== machine.id || now.root !== folder) throw e; // the copy it works in already
      there = now.root;
    }
    if (now?.machineId === machine.id && now.root === there) return { changed: false, place: machine.name, state: "now", hint: HINTS.stays(`on "${machine.name}" in ${now.root}`) };
    mayGoThere(chat.id, machine.id); // nobody is asked about something that cannot be
    await askForFolder(chat, machine, there, signal);
  }
  const { state } = await changePlace(chat.id, { place: machine.id, by: "agent", ...(there ? { folder: there } : {}) });
  return { changed: true, place: machine.name, state, hint: there ? HINTS.folder(machine.name) : HINTS.building(machine.name) };
}

// ── The place of a child chat ─────────────────────────────────────────────────────────────────────────────────────────────
export const machineOfChild = (parent, name, providerId) => machineStays(parent, machineForAgent(parent, name).id, providerId);
export function machineStays(parent, id, providerId) {
  const refusal = refusalAt(id, scopeOf({ chat: parent }));
  if (refusal) throw refusal;
  const machine = store.getMachine(id);
  const cli = machine.checks?.cli?.[providerId];
  if (cli && (!cli.version || cli.signedIn === false)) throw noFromMachine("MACHINE_SIGNIN", `${missingOn(machine, providerId).at(-1)} on "${machine.name}". The human can change that at the chat's place menu.`);
  return machine;
}

// ── The place of a new chat a person sets up (a scheduled job) ────────────────────────────────────────────────────────────
/** `machineId` for a chat with these fields, or an error in the language of the person. */
export function machineOfPerson(machineId, { workspaceId, projectId = null }) {
  if (typeof machineId !== "string") throw no(400, "PLACE_INVALID", T("`machine` is the id of a machine."));
  const refusal = refusalAt(machineId, { workspaceId, projectId });
  if (refusal) throw refusal;
  if (!projectId) throw noFromMachine("MACHINE_PLACE", T("This chat belongs to no project, so there is nothing to copy. Choose a folder on the machine."));
  return store.getMachine(machineId);
}
/** A chat that has not begun yet begins there: its copy is made now, and no turn of it starts before that stands (copies.js beginsIn). `from`: the chat whose
 *  code it gets; without it the project folder. */
export const beginOnMachine = (chat, machineId, { from = "", by }) => newCopy(chat, machineId, { begins: true, by, ...(from ? { from } : {}) });

// ── The route ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const FIELDS = ["action", "machine", "folder", "ofProfile", "workflowAgent", "outerLoop"];
function asked(chat, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw no(400, "BODY", "The body is not a JSON object");
  const unknown = Object.keys(b).filter((k) => !FIELDS.includes(k));
  if (unknown.length) throw no(400, "BODY", `unknown fields: ${unknown.join(", ")} (allowed: action, machine, folder)`);
  if (!["list", "move"].includes(b.action)) throw no(400, "BODY", "action must be one of list, move");
  for (const f of ["machine", "folder"]) if (b[f] !== undefined && typeof b[f] !== "string") throw no(400, "BODY", `${f} must be text`);
  if (senderOf(chat, b) !== "coding") throw no(403, "ROLE", "rejected: only the main agent of a coding chat chooses the place of its chat.");
  if (b.action === "move" && chat.jobId) throw no(409, "JOB_ONLY_HUMAN", JOB_ONLY_HUMAN);
}
const refusalOf = ({ message, code, open, machines }) => ({ error: message, ...(code ? { code } : {}), ...(open ? { open } : {}), ...(machines ? { machines } : {}) });

export async function agentMachineRoute(ctx) {
  const hit = ctx.m === "POST" && /^\/api\/chats\/([0-9a-f-]+)\/agent-machine$/.exec(ctx.p);
  if (hit) return agentMachine(ctx, hit[1]);
  return NEXT;
}
async function agentMachine({ req, res }, chatId) {
  const b = await readBody(req);
  // Only the agent reads the answer: English, whatever the language of the interface.
  return inEnglish(async () => {
    const chat = store.getChat(chatId);
    let held = null;
    try {
      if (!chat) throw no(404, "NOT_FOUND", "chat not found");
      asked(chat, b);
      if (b.action === "list") return send(res, 200, machinesFor(chat));
      if (b.folder) held = holdingStream(res);
      const done = await move(chat, b, held?.signal);
      return held ? held.end(done) : send(res, 200, done);
    } catch (e) {
      if (!Number.isInteger(e?.status)) { if (!held) throw e; console.error("[machines] agent-machine:", e); }
      return held ? held.end(refusalOf(e)) : send(res, e.status, refusalOf(e));
    }
  });
}
