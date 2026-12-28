// May a turn of this chat begin on its machine now? Asked where the lock of a project is asked (runs/project-lock.js), before it, with the same answers:
//   null             nothing speaks against it, or the chat does not work on a machine
//   "error"          it ends at once with its reason: not allowed, not confirmed, stopped, removed, not connected, nobody signed in there, something of an
//                    earlier turn of this chat still alive there (`code` as in place.js)
//   "wait"           the machine is not connected; all its places are taken; it is about to take another version of cbase (update.js); the copy a new chat is to
//                    begin in is still being made (copies.js beginsIn; `away`: that waits for the machine itself). If that could not be made: an error, for nothing begins on the server instead
// ONE ANSWER HAS TWO FACES (`typed`): when the machine is not connected, a message a person has just typed ends at once with that reason, because
// the person stands in front of it and can choose to go on here. Everything else waits — the end of a usage limit, a wakeup, the report of a monitor
// or an agent, the message of another chat, a job, the next step of a workflow: nobody would send it a second time. For a moment after the start of
// this server a typed message waits too (`until`), because the machines come back within seconds.
// A PLACE belongs to the chat, from the moment its turn is past this gate until that turn is over, also while the machine is away. The agents and
// commands of the chat take none of their own. Asking and taking is one step: `running` holds the chat already when doRun asks.
// SET TO GO ON HERE (away.js): then a typed message waits too, for one of the two happens. While such a chat goes back, its next turn waits and begins there.
// WHAT WAKES a turn that waits: the end of any turn (whichever held the place by then), the machine that comes or says that something about it changed,
// another number of places (`machineWoken`). The clock of the wait row only stands behind that. Two that wait and one place: the first takes it, and
// its end wakes the second.
import { claudeIdentity } from "../account/usage.js";
import { T } from "../i18n.js";
import { wakeChat } from "../projectbox/idle.js";
import { accountsOf } from "../providers/accounts.js";
import { PROVIDERS, providerForChat } from "../providers/index.js";
import { instanceFromIdentifier, instanceNameForChat, instanceNameFromIdentifier, machineCopyOf, machineNameOfChat, turnIdentifier } from "../runs/instance.js";
import { isHalted, rememberHalted } from "../runs/project-lock.js";
import { onRunEnd, running } from "../runs/state.js";
import * as store from "../store.js";
import { leftOverOf, machineOnline } from "./channel.js";
import { goesOnHere, onItsWay } from "./away.js";
import { beginsIn } from "./copies.js";
import { refusalAt, scopeOf } from "./place.js";
import { UPDATE_LOOK_MS, holdsForUpdate } from "./update.js";

/** How long a server that has just started waits for its machines: they come back within seconds. */
export const ARRIVAL_MS = 30_000;
let begun = Date.now();
/** server.js, when it listens. */
export const machinesExpected = (now = Date.now()) => { begun = now; };

const machineOfCopy = (name) => { const id = machineCopyOf(name); return id === null ? null : store.getMachineCopy(id)?.machineId || ""; };
/** Where the turn of a running chat works: what its row says, then what is pinned, then where the chat is about to begin. */
function placeOfRunning(chatId, rows) {
  const row = rows.get(chatId);
  if (row?.machineId) return row.machineId;
  const pinned = turnIdentifier(chatId);
  if (pinned) return machineOfCopy(instanceNameFromIdentifier(pinned));
  return machineOfCopy(machineNameOfChat(chatId));
}
/** The chats that hold a place on this machine. */
export function holdersOf(machineId, except = "") {
  const rows = new Map(store.listActiveRuns().map((r) => [r.chatId, r]));
  return [...running].filter((id) => id !== except && placeOfRunning(id, rows) === machineId);
}

const error = (projectId, { code, message }) => ({ kind: "error", reason: "machine", state: code, code, projectId, text: message });
const wait = (projectId, state, text, until = 0) => ({ kind: "wait", reason: "machine", state, projectId, text, ...(until ? { until } : {}) });

/** `purpose` and `core` as in runs/project-lock.js startLock. */
export function machineLock(chatId, purpose, core = null, now = Date.now()) {
  if (purpose !== "turn" && purpose !== "agent") return null; // the rest works beside the backend
  const chat = chatId ? store.getChat(chatId) : null;
  const name = core?.identifier ? instanceNameFromIdentifier(core.identifier) : chat ? instanceNameForChat(chat.id, chat.projectId) : "main";
  const machineId = machineOfCopy(name);
  const projectId = chat?.projectId || null;
  const moves = purpose === "turn" && chat ? onItsWay(chat.id) : null;
  if (moves) return moves.error ? error(projectId, { code: "MACHINE_PLACE", message: moves.error }) : wait(projectId, "moves", moves.text);
  if (machineId === null) {
    const copy = chat && !core ? beginsIn(chat.id) : null;
    if (!copy) return null;
    const at = store.getMachine(copy.machineId)?.name || copy.about.gone || "?";
    if (copy.state === "building") {
      return machineOnline(copy.machineId) ? wait(projectId, "copy", T`The copy of the project on ${at} is being made. The chat begins there when it stands.`)
        : { ...wait(projectId, "copy", T`${at} is not connected. The copy of the project is made there when it is, then the chat begins.`), away: true };
    }
    return error(projectId, { code: "MACHINE_COPY", message: T`The copy of the project on ${at} could not be made, so nothing begins: ${copy.error.replace(/\.$/, "")}. Choose the place of this chat.` });
  }
  const no = (code, message) => error(projectId, { code, message });
  if (!machineId || !store.getMachine(machineId)) return no("MACHINE_GONE", T("cbase does not know this machine any more."));
  const machine = store.getMachine(machineId);
  const refusal = refusalAt(machineId, scopeOf({ chat }));
  if (refusal?.code === "MACHINE_OFFLINE") {
    const waits = wait(projectId, "MACHINE_OFFLINE", T`${machine.name} is not connected. The chat goes on as soon as it is.`);
    if (purpose === "agent") return { ...waits, text: refusal.message };
    if (!core && goesOnHere(chat.id)) return wait(projectId, "MACHINE_OFFLINE", T`${machine.name} is not connected. If it does not come back soon, the chat goes on on the server.`);
    const comes = begun + ARRIVAL_MS;
    return { ...waits, typed: now < comes ? wait(projectId, "MACHINE_OFFLINE", T`${machine.name} is not connected again yet. The chat goes on as soon as it is.`, comes) : error(projectId, refusal) };
  }
  if (refusal) return error(projectId, refusal);
  const providerId = core?.provider || providerForChat(chat);
  if (machine.checks?.cli?.[providerId]?.signedIn === false) return no("MACHINE_SIGNIN", T`Nobody is signed in to ${PROVIDERS[providerId]?.label || providerId} on ${machine.name}.`);
  if (purpose === "agent") return null; // its chat holds the place
  if (leftOverOf(machineId, chat.id)) {
    return no("MACHINE_LEFTOVER", T`Something an earlier turn of this chat started may still be running on ${machine.name}. "Stop everything on ${machine.name}" ends it.`);
  }
  if (holdsForUpdate(machineId, now)) return { ...wait(projectId, "update", T`${machine.name} is about to take a new version of cbase. The chat goes on right after.`), lookAt: now + UPDATE_LOOK_MS };
  const holders = holdersOf(machineId, chat.id);
  if (holders.length < machine.maxChats) return null;
  return wait(projectId, "places", T`Waits for a free place on ${machine.name} (${holders.length} of ${machine.maxChats}).`);
}

/** The place a new chat was to begin in stands, or will not: what waits for it asks again (copies.js onSettled). */
export function placeSettled(chatId, now = Date.now()) {
  const row = store.getPendingResume(chatId);
  if (row?.reason === "machine" && !running.has(chatId)) wakeChat(chatId, now);
}

/** The lock of a project, with the machines in front. A database that cannot be read is the matter of the project's lock, which has an answer for it. */
export const withMachines = (projectLock) => (...asked) => {
  let machine = null;
  try { machine = machineLock(...asked); } catch (e) { console.warn(`[machine] ${asked[0]}: not to be asked whether it may begin there: ${e?.message || e}`); }
  return machine || projectLock(...asked);
};

const waitsOn = (machineId) => store.listPendingResumes().filter((r) => (r.kind || "run") === "run" && !running.has(r.chatId) && machineOfCopy(machineNameOfChat(r.chatId)) === machineId);
/** Something may have become free or possible there: the turns that wait for this machine ask again, the oldest first and no more than there are places.
 *  One that goes on after a usage limit keeps the reason of its row; it waits for the machine if it was held here, or if its limit is over. */
export function machineWoken(machineId, now = Date.now()) {
  const machine = store.getMachine(machineId);
  if (!machine) return 0;
  const waiting = waitsOn(machineId).filter((r) => r.reason === "machine" || isHalted(r.chatId) || (r.resetsAt > 0 && r.resetsAt <= now));
  const free = machineOnline(machineId) ? machine.maxChats - holdersOf(machineId).length : waiting.length;
  return waiting.sort((a, b) => a.createdAt - b.createdAt).slice(0, Math.max(0, free)).filter((r) => { if (r.reason !== "machine") rememberHalted(r.chatId); return wakeChat(r.chatId, now); }).length;
}
/** server.js: the end of every turn wakes whoever waits for a place, also after a restart. → ends that */
export const wakeAtRunEnds = () => onRunEnd(() => {
  try { for (const { id } of store.listMachines()) if (machineOnline(id)) machineWoken(id); } catch (e) { console.warn(`[machine] who waits was not woken: ${e?.message || e}`); }
});

/** The account of this server that is also the one this machine is signed in with, "" without one: only then does what this server measures of its limits
 *  say anything about the work there (runs/place-account.js measuredAs). One address can have a plan of its own and that of a team: the organisation has
 *  to be the same too, and exactly one account may match. Not to be told is another one. Codex does not say who is signed in there. */
export function accountHere(machineId, providerId) {
  if (providerId !== "claude") return "";
  const there = store.getMachine(machineId)?.checks?.cli?.claude;
  if (!there?.signedIn || !there.account || !there.org) return "";
  const same = accountsOf("claude").filter((id) => { const { address, org } = claudeIdentity(id); return org === there.org && address.toLowerCase() === there.account.toLowerCase(); });
  return same.length === 1 ? same[0] : "";
}
