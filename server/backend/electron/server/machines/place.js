// Where a chat works, chosen: this server, a copy of its project on one of the person's machines, or a folder there. Every no comes before anything ends or changes, with its
// code and a text for a person. What cannot be done yet says so; nothing goes on here instead.
//
// WHO MAY. The gateway names the wishes (`grants`), the machine says which of them it has noted (`confirmed`); both must be there. A permission
// for a workspace holds for all its projects and for its chats without one. The machine checks every start once more itself.
//
//   scopeOf({ chat, project })         → { projectId, workspaceId }
//   allowed(machine, scope)            → "yes" | "unconfirmed" | "no"
//   refusalAt(machineId, scope)        why nothing of this scope may go there now (error with `code` and `status`), or null
//   machineForAgent(chat, name)        → the machine an agent means; names only machines that are allowed
//   machineNameOf(chatId)              the name of the machine it works on, or ""
//   senderRefusal(from, target)        may the agent of one chat write to another that works on a machine? → why not, or ""
//   changePlace(chatId, wish)          → { chat, place, state, copy?, fetched? }   the switch, for a person: POST /api/chats/:id/place; `by: "agent"`: for the
//                                      agent itself (move.js), which is told so and is woken too when it did not work out
//   refusedThere(chat, machineId, { folder, endWork })   what speaks against this place now, asked before anything is looked up or anybody is asked: throws
//   beginInFolder(chat, machineId, measured)   a new chat of an agent begins in a folder there (child-place.js)
//   bind(chatId, instance, own, o)     the place itself; `o.line` instead of the usual words in the history, `o.goesBack`: it is not chosen by anybody (away.js)
//   setReturner(fn)                    away.js: fn(copy) brings the chats of this copy back now, because somebody chose its machine
//   turnStopped(chatId)                its turn was stopped, by a person or by the chat above it (runs/state.js stopRun) → was a move taken back?
//
// TO A COPY (a machine without `folder`): `state: "building"` with `copy: { id }`; the chat works on here until the copy stands and moves then
// (copies.js), told by the event `machine_copy`. `place: "server"` meanwhile ends the making. FROM A COPY: its work is fetched first, then the chat moves;
// `fetched` names what came. While a turn runs there `state` is "afterTurn" and both happen behind it. With its machine away that is a 409
// MACHINE_OFFLINE; `lastState: true` goes back without waiting for it, with what was fetched last, and the rest follows at its next contact.
//
// BACK goes to where the chat came from on this server, or to `instance` ("main", "copy-<name>"), which must be one when it is asked for; if it is gone by the
// time a turn has ended, the chat goes to where it came from. A chat that is on the server already changes its instance with a PATCH as ever.
//
// A RUNNING TURN stays where it began (runs/instance.js pinTurn) and ends there, or is stopped with `when: "now"` — then nobody waits for a machine
// that is away. `state` is "now" only if no turn works at the old place any more. The next one begins at the new place, and a wake call makes
// it begin. Background work does not travel: it is named (OPEN_WORK) or, with `endWork`, ended.
//
// STOP takes back what the agent asked for: nobody has said that it should go on over there. A place a person chose stays chosen, and a folder they allowed on a card
// too, but no turn begins there by itself; the agent reads of it with its next one.
import { treeRoot } from "../chats/genus.js";
import { closeChatBrowser } from "../devtools/user-browser.js";
import { stopDynWorkflow } from "../dynworkflows/run.js";
import { T, inUiLanguage } from "../i18n.js";
import { endChatTerminals } from "../projectbox/idle.js";
import { waitsForAccount } from "../runs/account-switch.js";
import { stopBackgroundAgents } from "../runs/agents.js";
import { backgroundWork } from "../runs/background.js";
import { depositHint } from "../runs/hints.js";
import { machineCopyOf, machineNameOfChat } from "../runs/instance.js";
import { chatInstanceSet, instanceChoice, instancePinned, instanceSeparatorText, instanceSwitchHint, instanceSwitchWakeText, placeFailedText, placeNews } from "../runs/instance-switch.js";
import { stopMonitor } from "../runs/monitors.js";
import { deliverUserPrompt, withdrawQueued } from "../runs/queue.js";
import { compacting, running, waitForRunEnd } from "../runs/state.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { stopGraphStart } from "../workflows/graph-start.js";
import { stopChat } from "../workflows/stop-chat.js";
import { letGo } from "./adopt.js";
import { machineOnline, refusalOf } from "./channel.js";
import { awayCopyOf, beginsHere, beginsIn, branchesOf, cancelCopy, chatLeft, copyOf, endAway, endLeaving, endWith, goesBackInto, homeOf, leaveCopy, leavingOf, letWaysGo, namesOf, newCopy, setMover, settle, staysHere, stillWanted } from "./copies.js";
import { folderApproved, folderChosen, folderRow } from "./folders.js";
import { allowed, refusalAt, scopeOf } from "./permission.js";

const no = noFromMachine;
const bad = (code, text) => Object.assign(new Error(text), { status: 400, code });

export { allowed, refusalAt, scopeOf };

const machineOf = (chatId) => { const id = machineCopyOf(machineNameOfChat(chatId)); return id === null ? null : store.getMachine(store.getMachineCopy(id)?.machineId); };
export const machineNameOf = (chatId) => machineOf(chatId)?.name || "";

/** Who writes to an agent there has it act on the person's machine. That is for the chats of its tree, and for those the person has allowed there. */
export function senderRefusal(from, target) {
  const machine = machineOf(target.id);
  if (!machine || from.id === target.id || treeRoot(from.id) === treeRoot(target.id) || allowed(machine, scopeOf({ chat: from })) === "yes") return "";
  return T("rejected: this chat works on a machine of the human. Only a chat of the same tree, or one whose project is allowed on that machine, may write to it.");
}

// ── What an agent may choose ──────────────────────────────────────────────────────────────────────────────────────────────
// Its texts are English like every answer of a tool. A machine that is not allowed is mentioned, never named.
export function machineForAgent(chat, name = "") {
  const scope = scopeOf({ chat });
  const all = store.listMachines();
  const mine = all.filter((m) => allowed(m, scope) === "yes");
  if (!mine.length) {
    throw all.some((m) => machineOnline(m.id))
      ? no("MACHINE_NOT_ALLOWED", "A machine is connected but not allowed for this project; the human can allow it at the chat's place menu.")
      : no("MACHINE_OFFLINE", "No machine of the human is connected.");
  }
  const wanted = String(name || "").trim().toLowerCase();
  const standard = scope.projectId ? store.machineProject(scope.projectId).defaultMachine : null;
  const named = mine.filter((m) => m.name.toLowerCase() === wanted);
  const chosen = wanted ? (named.length === 1 ? named[0] : null) : mine.length === 1 ? mine[0] : mine.find((m) => m.id === standard);
  if (!chosen) {
    const list = mine.map((m) => ({ name: m.name, connected: machineOnline(m.id) }));
    const text = `${wanted ? "No single allowed machine has this name" : "Several machines are allowed here and the project has no default"}: ${list.map((m) => `"${m.name}"${m.connected ? "" : " (not connected)"}`).join(", ")}. Ask the human with cbase_ask.`;
    throw Object.assign(no("MACHINE_CHOOSE", text), { machines: list });
  }
  const refusal = refusalAt(chosen.id, scope);
  if (refusal) throw refusal;
  return chosen;
}

// ── The switch ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NAMES = { agent: (z) => z.name || z.description || z.agentId, dynworkflow: (z) => z.name || z.runId, graphWorkflow: (z) => z.name || z.startId, monitor: (z) => z.description || z.taskId };
export const openWorkOf = (chatId) => backgroundWork(chatId).map((z) => ({ kind: z.kind, name: String(NAMES[z.kind]?.(z) || z.kind) }));

export async function endWorkOf(chat) {
  const work = backgroundWork(chat.id);
  if (work.some((z) => z.kind === "agent")) stopBackgroundAgents(chat.id, { ofHuman: true });
  for (const z of work) {
    if (z.kind === "dynworkflow") stopDynWorkflow(chat.id, z.runId, { from: "human" });
    else if (z.kind === "monitor") stopMonitor(chat.id, z.taskId, { through: "human" });
    else if (z.kind === "graphWorkflow") await stopGraphStart(chat, z.startId, { from: "human" });
  }
}
const openWorkError = (open) => Object.assign(no("OPEN_WORK", T`Work of this chat is still running and does not move with it: ${open.map((o) => o.name).join(", ")}`), { open });

/** The row of the chat as it is now, if its place may change at all. */
function movable(chatId) {
  const chat = store.getChat(chatId);
  if (!chat) throw Object.assign(new Error("chat not found"), { status: 404 });
  if (chat.archivedAt) throw no("MACHINE_PLACE", T("This chat is in the archive. Take it out first, then choose its place."));
  instancePinned(chatId); // the child chat of a graph run
  if (compacting.has(chatId)) throw no("MACHINE_PLACE", T("The context of this chat is being compacted. Choose its place afterwards."));
  return chat;
}
const placeNow = (chat) => {
  const id = machineCopyOf(chat.instance);
  return id === null ? { place: "server" } : { place: store.getMachineCopy(id)?.machineId || "", copy: store.getMachineCopy(id) };
};

/** The instance on the server it came from, if that is still one; null: the main one. */
export function backOnServer(chat, copy) {
  if (!copy?.fromInstance) return null;
  try { return instanceChoice(chat.projectId, copy.fromInstance); } catch { return null; }
}
/** `to`: the one a person chose for it, or undefined. */
function backTo(chat, copy, to) {
  if (to === undefined) return backOnServer(chat, copy);
  try { return instanceChoice(chat.projectId, to); } catch { return backOnServer(chat, copy); }
}

// The turn that is running, as long as it is this one: the row of the next has another beginning.
export const turnOf = (chatId) => (running.has(chatId) ? store.listActiveRuns().find((r) => r.chatId === chatId)?.startedAt ?? 0 : null);
const stopping = new Set(); // chats whose turn is stopped for the sake of their move
/** → is the turn `turn` of this chat over? */
async function stopTurn(chatId, turn) {
  if (turnOf(chatId) !== turn) return true;
  stopping.add(chatId);
  try { stopChat(store.getChat(chatId), "human"); } finally { stopping.delete(chatId); }
  letGo(chatId);
  return waitForRunEnd(chatId, undefined, () => turnOf(chatId) === turn);
}

/** The place itself: whatever begins from here on, a queued message too, begins there. What a person reads of it is in the language of the interface,
 *  whoever asked for it. `own`: the folder of its own it goes on in here (home.js). → the services that end because this chat leaves their folder */
export function bind(chatId, instance, own = null, { line = "", goesBack = false, by = "human" } = {}) {
  return inUiLanguage(() => {
    const left = machineCopyOf(store.chatInstance(chatId) || ""), goesOn = waitsForAccount(chatId);
    const ended = left ? endWith(left, chatId) : [];
    if (!goesBack) endAway(awayCopyOf(chatId)?.id, chatId, by);
    const { stays, ...tree } = store.chatWorktree(chatId) || {};
    if (stays && machineCopyOf(instance || "") !== null) store.setChatWorktree(chatId, tree); // it was to stay on the server, and now it does not
    const separator = line || (own?.dir ? `${instanceSeparatorText(instance)} ${T`Its work is in a folder of its own there, on the branch ${own.branch}. The project folder is as it was.`}` : true);
    chatInstanceSet(chatId, instance, { ofHuman: true, separator });
    if (left) chatLeft(left);
    endChatTerminals(chatId, T("The chat changed its place."));
    void closeChatBrowser(chatId);
    goesOn();
    return ended;
  });
}
/** The agent learns of it: called to its work again if a turn was open (`wake`), otherwise with its next one. `carried`: what came along. `by`: "agent",
 *  it asked for this itself. `ended`: the services that end with its leaving. `later`: only written now, told when the answer is called. */
export function tellAgent(chatId, instance, { from, wake, carried, by, ended, order = "", later = false }) {
  const text = (wake ? instanceSwitchWakeText : instanceSwitchHint)(instance, { from, carried, by, ended, order });
  const tell = () => {
    newsTaken(chatId); // of a place it has left again before a turn began there
    if (wake) wakeWith(chatId, text); else depositHint(chatId, text, { source: "instance-switch" });
  };
  return later ? tell : tell();
}
/** The wakes with news of a place that still wait in the queue of this chat → what they would have said */
const newsTaken = (chatId) => withdrawQueued(chatId, "event", (e) => placeNews(e.prompt) !== null).map(placeNews);
const wakeWith = (chatId, text) => inUiLanguage(() => deliverUserPrompt(store.getChat(chatId), { prompt: text, display: text, cause: "event" }));
function moveChat(chatId, instance, { wake, carried, by, agent, own }) {
  const from = store.getChat(chatId).instance;
  const ended = bind(chatId, instance, own, { by: agent ? "agent" : by });
  tellAgent(chatId, instance, { from, wake, carried, by: agent ? "agent" : by, ended });
}

/** → was a move taken back? */
export function turnStopped(chatId) {
  if (stopping.has(chatId)) return false;
  const back = (id, where) => {
    const name = store.getMachine(store.getMachineCopy(id).machineId)?.name || "?";
    inUiLanguage(() => store.addMessage(chatId, "hint", where === "there" ? T`The chat stays here: its agent had asked to continue on ${name}, and that ended with the stopped turn.` : T`The chat stays on ${name}: its agent had asked to go back to the server, and that ended with the stopped turn.`));
    depositHint(chatId, "You had asked with cbase_machine for another place of this chat. That was taken back when your turn was stopped: the chat stays where it is.", { source: "instance-switch" });
  };
  const making = copyOf(chatId);
  if (making?.about.by === "agent") { void cancelCopy(making.id); back(making.id, "there"); }
  else if (making && !making.about.begins) store.changeMachineCopy(making.id, { about: { ...making.about, wake: false, agent: false } });
  const { copy } = placeNow(store.getChat(chatId) || {});
  const wish = leavingOf(copy, chatId);
  if (wish?.by === "agent") { endLeaving(copy.id, chatId); back(copy.id, "here"); }
  else if (wish) store.changeMachineCopy(copy.id, { about: { ...copy.about, leaving: { ...copy.about.leaving, [chatId]: { ...wish, wake: false, agent: false } } } });
  for (const text of newsTaken(chatId)) depositHint(chatId, text, { source: "instance-switch" });
  return [making?.about.by, wish?.by].includes("agent");
}
export const some = (names) => names.slice(0, 20).join(", ") + (names.length > 20 ? ` and ${names.length - 20} more` : "");
/** What an agent has to know of its copy: the code is there, and what of the project is not. */
function carriedOut({ about }) {
  const notes = about.notes || [];
  const left = notes.filter((n) => ["left-out", "extra", "pointer", "worktree", "broken"].includes(n.kind)).map((n) => [n.repo, n.path].filter(Boolean).join("/"));
  left.unshift(...notes.filter((n) => n.kind === "stash").map((n) => `${n.count} ${n.count === 1 ? "stash" : "stashes"}${n.repo ? ` of ${n.repo}` : ""}`), ...(notes.some((n) => n.kind === "more") ? ["more files outside Git than are listed"] : []));
  return "The code came along: every branch, the open changes and the untracked files, as a working copy of its own. Installed packages, builds, running services, terminals "
    + `and ignored files did not${left.length ? `, nor did ${some(left)}` : ""}. Your commits and open changes here go back to the server as branches when a turn ends; push nothing for that.`;
}
/** What a fetch could not bring, as the end of a sentence. */
export const stayedOf = (came) => {
  const stayed = (came?.notes || []).filter((n) => ["refused", "left-out", "worktree", "broken"].includes(n.kind)).map((n) => `${[n.repo, n.path].filter(Boolean).join("/")}${n.reason ? ` (${n.reason.split("\n")[0].slice(0, 120)})` : ""}`);
  return stayed.length ? `; this stayed on the machine: ${some(stayed)}` : "";
};
const lateOf = (came) => (came ? "" : ", in the state that was fetched last: the machine is not connected, and what is newer follows when it is");
/** Branches of its folder that its work did not go on from. */
const notFrom = (before) => (before.length ? `It did not go on from ${some(before.map((x) => `${x.branch}${x.repo ? ` (in ${x.repo})` : ""}`))}, the branch of this folder until now: that one stays as it is, and what was committed on it here is not in your work. ` : "");
function homeAgain(copy, { dir, branch, left, former: before }, names) {
  const own = store.getProject(copy.projectId)?.path;
  return `Your work is on the branch ${branch}, in a working folder of its own: ${dir}. It stands there as you left it, with your open changes open again. ${notFrom(before)}The project folder ${own} is as it was: when the human wants the work there, commit it here and merge `
    + `${branch} there with Git${names ? `. The states that were fetched stand beside it as ${names}` : ""}${left.length ? `; not in this folder, for ${left[0].reason}: ${some(left.map((x) => x.repo || "the project"))}` : ""}`;
}
function carriedBack(copy, came, { home, to, folder }) {
  const names = namesOf(branchesOf(copy));
  if (folder?.dir) return `${homeAgain(copy, folder, names)}${stayedOf(came)}${lateOf(came)}. Installed packages of the old place stay there, and its paths mean nothing here.`;
  const where = to === home ? "here" : `of the instance ${home || "main"}, where it came from, and not in the one you work in now,`;
  const what = names ? `The work done there stands in the repositories ${where} as ${names}` : "Nothing was changed there";
  return `${what}${stayedOf(came)}${lateOf(came)}. Nothing was merged: the working folder here is as it was${folder?.left.length ? `, for ${folder.left[0].reason}` : ""}. `
    + "Bring it in with Git if the task goes on here; installed packages of the old place stay there, and its paths mean nothing here.";
}
setMover({
  openWork: openWorkOf, endWork: endWorkOf, backTo,
  arrive: (chatId, copy) => moveChat(chatId, `machine-${copy.id}`, { wake: copy.about.wake && !store.getChat(chatId).archivedAt, by: copy.about.by, agent: copy.about.agent, carried: carriedOut(copy) }),
  leave: (chatId, copy, { to, ...o }) => leaveTo(store.getChat(chatId), copy, to, o),
  failed: (chatId, agent, reason) => { if (agent) wakeWith(chatId, placeFailedText(store.getChat(chatId).instance, reason)); },
});
function leaveTo(chat, copy, to, { wake, came, by, agent, home: folder }) {
  const instance = backTo(chat, copy, to);
  moveChat(chat.id, instance, { wake, by, agent, own: folder, carried: carriedBack(copy, came, { home: backOnServer(chat, copy), to: instance, folder }) });
}

/** A new chat begins in a folder of the person, who has said yes to it (child-place.js) → the row */
export function beginInFolder(chat, machineId, measured, { carried = "" } = {}) {
  const copy = folderRow(chat, machineId, measured);
  bind(chat.id, `machine-${copy.id}`);
  tellAgent(chat.id, `machine-${copy.id}`, { from: chat.instance, wake: false, carried, by: "parent", ended: [] });
  return copy;
}

let returner = null;
export function setReturner(fn) { returner = fn; }

const changing = new Set();
const busyChanging = () => no("MACHINE_PLACE", T("This chat is changing its place already."));
export function refusedThere(chat, machineId, { folder = false, endWork = false } = {}) {
  const refusal = refusalAt(machineId, scopeOf({ chat }));
  if (refusal) throw refusal;
  const { copy } = placeNow(chat);
  // Its code lies on that machine: it comes back first, then it can go elsewhere.
  if (copy?.kind === "copy" || (copy && !folder)) throw no("MACHINE_PLACE", T("Bring the chat back to the server first, then choose its new place."));
  const open = openWorkOf(chat.id);
  if (open.length && !endWork) throw openWorkError(open);
}
/** The same for an agent, before a person is asked about a folder: whatever holds the chat where it is. */
export function mayGoThere(chatId, machineId) {
  if (changing.has(chatId)) throw busyChanging();
  refusedThere(movable(chatId), machineId, { folder: true });
}
export async function changePlace(chatId, { place, folder = "", when = "afterTurn", endWork = false, lastState = false, instance: to, by = "human" }) {
  if (changing.has(chatId)) throw busyChanging();
  changing.add(chatId);
  try {
    let chat = movable(chatId);
    const before = placeNow(chat);
    let instance;
    if (place === "server") {
      if (before.place === "server") {
        const waited = Boolean(beginsIn(chatId));
        await staysHere(chatId, by); // also when its machine is back, and when a new copy is being made for its folder
        const making = copyOf(chatId); // one for this chat alone
        await beginsHere(chatId);
        await cancelCopy(making?.id);
        // It ended its turn to be woken there.
        if (making?.about.agent && by !== "agent") depositHint(chatId, "The human took back the move you had asked for with cbase_machine: this chat stays on the server.", { source: "instance-switch" });
        if (waited) settle(chatId); // it was to begin there: now it may here
        return { chat, place, state: "now" };
      }
      if (to !== undefined) instanceChoice(chat.projectId, to); // one that is none is said before anything ends
      if (before.copy?.kind === "copy") return await backFromCopy(chat, before.copy, { when, endWork, lastState, to, by });
      instance = backTo(chat, before.copy, to);
    } else {
      if (before.copy?.kind === "copy" && !folder && before.place === place) {
        const refusal = refusalAt(place, scopeOf({ chat }));
        if (refusal) throw refusal;
        endLeaving(before.copy.id, chatId);
        return { chat, place, state: "now" };
      }
      refusedThere(chat, place, { folder: Boolean(folder), endWork });
      const left = folder ? null : goesBackInto(chatId, place);
      if (left) {
        // Into the copy it worked in before its machine went away, with what it did here.
        const turn = turnOf(chatId);
        if (turn !== null && when === "now") await stopTurn(chatId, turn);
        returner(left);
        return { chat: store.getChat(chatId), place, state: left.state === "building" ? "building" : "afterTurn", copy: { id: left.id } };
      }
      await staysHere(chatId, by, { goes: true });
      if (!folder) return await toCopy(chat, place, { when, endWork, by });
      if (!beginsIn(chatId)) await cancelCopy(copyOf(chatId)?.id); // one it is to begin in counts until the folder does: without either it would begin here
    }
    const open = openWorkOf(chatId);
    if (open.length && !endWork) throw openWorkError(open);
    if (place !== "server") {
      // The folder by the name its disk gives it: two spellings of one folder are one place. An agent brings the real path its person said yes to.
      const { projectId } = chat;
      const real = await folderChosen(store.getMachine(place), folder, scopeOf({ chat }));
      const measured = await folderApproved(place, by === "agent" ? folder : real);
      // It took a while: whatever was true before is asked again, now that nothing waits any more.
      chat = movable(chatId);
      const refusal = refusalAt(place, scopeOf({ chat }));
      if (refusal) throw refusal;
      if (placeNow(chat).copy?.kind === "copy") throw busyChanging();
      if ((projectId || null) !== (chat.projectId || null)) throw no("MACHINE_PLACE", T("The project of this chat changed meanwhile. Choose its place again."));
      const late = openWorkOf(chatId);
      if (late.length && !endWork) throw openWorkError(late);
      instance = `machine-${folderRow(chat, place, measured).id}`;
      if (instance === chat.instance) return { chat, place, state: "now" };
    }
    const turn = turnOf(chatId);
    const from = chat.instance;
    const waited = Boolean(beginsIn(chatId));
    if (waited) await beginsHere(chatId);
    const ended = bind(chatId, instance, null, { by }); // the place first
    if (endWork) await endWorkOf(chat);
    const over = turn === null || (when === "now" && await stopTurn(chatId, turn));
    tellAgent(chatId, instance, { from, wake: turn !== null, by, ended });
    if (waited) settle(chatId);
    return { chat: store.getChat(chatId), place, state: over ? "now" : "afterTurn" };
  } finally { changing.delete(chatId); }
}

async function toCopy(chat, machineId, { when, endWork, by }) {
  if (!chat.projectId) throw no("MACHINE_PLACE", T("This chat belongs to no project, so there is nothing to copy. Choose a folder on the machine."));
  const present = copyOf(chat.id);
  const now = turnOf(chat.id);
  if (present?.machineId === machineId) {
    // Whoever asks for it once more is answered like the first: with its turn ended, woken there.
    if (!present.about.begins) stillWanted(present, { by, endWork, wake: now !== null });
    if (now !== null && when === "now") await stopTurn(chat.id, now);
    return { chat: store.getChat(chat.id), place: machineId, state: "building", copy: { id: present.id } };
  }
  const first = beginsIn(chat.id)?.about; // it has not begun yet: it is to begin there instead
  await beginsHere(chat.id);
  await cancelCopy(present?.id);
  const turn = turnOf(chat.id);
  const copy = newCopy(store.getChat(chat.id), machineId, { endWork, wake: turn !== null, by, ...(first ? { begins: true, from: first.from, by: first.by } : {}) });
  if (turn !== null && when === "now") await stopTurn(chat.id, turn);
  return { chat: store.getChat(chat.id), place: machineId, state: "building", copy: { id: copy.id } };
}

async function backFromCopy(chat, copy, { when, endWork, lastState, to, by }) {
  const open = openWorkOf(chat.id);
  if (open.length && !endWork) throw openWorkError(open);
  const refusal = refusalOf(copy.machineId);
  if (refusal && !lastState) throw refusal;
  const turn = turnOf(chat.id), asked = leavingOf(copy, chat.id);
  const wish = { chatId: chat.id, endWork, wake: turn !== null, to, by };
  const done = (state, came) => ({ chat: store.getChat(chat.id), place: "server", state, ...(came ? { fetched: came } : {}) });
  if (refusal) {
    // Nobody waits for the machine: what runs there ends at its next contact, and what it holds is fetched then.
    if (endWork) await endWorkOf(chat);
    letWaysGo(copy.id);
    store.changeMachineCopy(copy.id, { dirty: true }); // a person may have written there since the last turn: nobody has looked
    const home = await homeOf(copy.id, chat, to);
    endLeaving(copy.id, chat.id);
    // An agent that ended its turn for this move is woken by it; a turn that runs there is not waited for, and does not begin again here.
    leaveTo(store.getChat(chat.id), copy, to, { wake: turn === null && Boolean(asked?.agent && asked.wake), by, agent: asked?.agent, came: null, home });
    if (turn !== null) await stopTurn(chat.id, turn);
    return done("now");
  }
  if (turn !== null && (when !== "now" || !(await stopTurn(chat.id, turn)))) { void leaveCopy(copy.id, wish); return done("afterTurn"); }
  const came = await leaveCopy(copy.id, wish, { wait: true });
  return done(machineCopyOf(store.getChat(chat.id).instance) === copy.id ? "afterTurn" : "now", came); // a queued message may have begun a turn
}

/** The fields of the body of the route, checked. */
export function wishOf(b) {
  const allowedKeys = ["place", "folder", "when", "endWork", "lastState", "instance"];
  if (!b || typeof b !== "object" || Array.isArray(b)) throw bad("PLACE_INVALID", T("The body is not a JSON object"));
  const unknown = Object.keys(b).filter((k) => !allowedKeys.includes(k));
  if (unknown.length) throw bad("PLACE_INVALID", `unknown fields: ${unknown.join(", ")} (allowed: ${allowedKeys.join(", ")})`);
  if (typeof b.place !== "string" || !b.place) throw bad("PLACE_INVALID", T("`place` is \"server\" or the id of a machine."));
  if (b.folder !== undefined && typeof b.folder !== "string") throw bad("FOLDER_INVALID", T("`folder` is a path on the machine."));
  if (b.folder && b.place === "server") throw bad("FOLDER_INVALID", T("Only a place on a machine has a folder."));
  if (b.instance !== undefined && (typeof b.instance !== "string" || b.place !== "server")) throw bad("PLACE_INVALID", T("`instance` is the instance on the server the chat goes back to: \"main\" or \"copy-<name>\"."));
  if (b.when !== undefined && !["afterTurn", "now"].includes(b.when)) throw bad("PLACE_INVALID", T("`when` is \"afterTurn\" or \"now\"."));
  if (b.endWork !== undefined && typeof b.endWork !== "boolean") throw bad("PLACE_INVALID", T("`endWork` is true or false."));
  if (b.lastState !== undefined && typeof b.lastState !== "boolean") throw bad("PLACE_INVALID", T("`lastState` is true or false."));
  return b;
}
