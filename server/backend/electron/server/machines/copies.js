// The copies of projects on connected machines: making one, fetching its work, bringing that into a folder here, removing it. code-out.js and code-back.js
// carry the code; here is WHEN it happens, what the rows say, and that nothing of it is lost.
//
//   newCopy(chat, machineId, about)   a row in state "building" and the work on it → row; the chat moves when it is ready
//   leaveCopy(id, wish)               the way back of the chat `wish.chatId`: its turn there ends, its work is fetched, the chat moves → what came.
//                                     leavingOf(copy, chatId) → its wish, or null · endLeaving(id, chatId)
//   copyOf(chatId)                    the copy that is being made for this chat, or null · cancelCopy(id) · stillWanted(copy, o)   somebody asks for it once more
//   beginsIn(chatId)                  the copy a new chat is to begin in (`about.begins`, `about.from`: the chat whose code it gets) · beginsHere(chatId)
//   onSettled(fn) · settle(chatId)    fn(chatId) when the place a chat was to begin in stands, will not, or was chosen anew → ends it
//   makingLost(machineId)             before a machine is forgotten: what was being made there will not be → call it when the machine is gone
//   homeOf(id, chat, to)              the folder of its own the chat goes on in here with its work (home.js), or null
//   codeInto(id, chat, { still, signal })   what stands there now, open changes too, in a folder of its own here for a chat that is to be (child-place.js)
//                                     → { dir, branch, left, came }, `came` as of `fetchCode`. `still()` throws when nobody wants it any more, `signal` ends the way;
//                                     an error leaves no folder
//   worksWithin(machineId, root)      does a chat work in a folder of the person at or below `root`?
//   setMover({ openWork, endWork, backTo, arrive, leave, failed })   place.js: what moves a chat; `about` is handed through to it ({ endWork, wake, by, … })
//   fetchCode(id, o)                  `quiet(copy, signal)`: in the middle of a turn (backup.js), the look at the copy or null when nothing has changed; nobody is told of the steps
//                                     → { branches, news, notes, fetchedAt }; one at a time per copy. `branches`: all that stands here of it now
//                                     [{ repo, branch, commits, open, aside, state:"new"|"moved"|"same" }], `open`: the one with the open changes
//   agentWorks(id)                    an agent beside a turn works in this copy → call it when it is over
//   workOf(chatId)                    → { coming, machine, names } for whoever tells of a chat that works in a copy, else null: `names` of what stands here of its
//                                     work, `coming`: more of it is on its way or being made. onFetched(fn): fn() whenever one of them has arrived, or cannot
//   bringCode(id, { as, repo })       what was fetched, into the project folder here (code-back.js bringIn); 409 FOLDER_BUSY while an agent works in it
//   removeCopy(id, { force })         409 COPY_IN_USE · NOT_FETCHED { left } · COPY_LEFT { left }
//   setServices({ end, leave, names }), onRemoved(fn)   services.js: what ends with a copy
//   letWaysGo(id)                     what is on its way from or to a machine that is away ends here, as if the connection had said so
//   worksNow(id), onWorkBegan(fn)     does a turn or an agent work in this copy? · fn(id) when one begins (backup.js)
//   awayCopyOf(chatId)                the copy whose machine went away while this chat worked in it and that it goes back to by itself (away.js), or null
//   endAway(id, chatId?)              it does not go back by itself any more: somebody chose · staysHere(chatId, by)   the same word, also while a new copy is made for its folder
//   goesAlong(chat, { projectId, instance })   may this chat go to the machine together with the others of its folder? The one place that says who does
//   madeFor(chatId)                   the new copy that is being made for the chats of its folder (`about.folder`, `about.with`), or null
//   turnBegan, turnEnded, machineIsBack, copiesIdle   what server.js tells
//   holdCopies(workspaceId), copiesGoOn(workspaceId)   its workspace is being deleted: nothing is carried for its copies · it was not, or it is gone
//
// EVENT `{ type: "machine_copy", id, machineId, chatId, state, step?, repo?, done?, total?, fetchedAt, error, waits? }` whenever one changes. `state` is that of
// the row; `step` "look" | "send" | "build" | "files" | "fetch" while something is on its way, `done` of `total` bytes; `waits`: for the machine.
//
// MAKING ONE  outlives the request, the connection, the service there and this server: the row says that it is wanted, and `machineIsBack` goes on with
// it. A turn that runs here ends first; one that began meanwhile (a queued message) makes the copy old, so it is made once more — what the mirror there has
// does not travel twice. The chat moves in the same tick in which nothing has run since.
// FOR SEVERAL (`about.folder`, away.js)  who goes is asked anew in that very tick (`goersOf`), never remembered from the beginning: whoever was put on the server meanwhile stays, those in
// the archive go along, and any of them may lead. Work beside a turn that ends by itself is waited for, whichever of them it belongs to.
// WHO ASKED  stands in the row (`about`, and each wish in `about.leaving`): `by` "human" as soon as a person did, "agent" if only the agent of the chat did, "parent" or
// "start" for one the chat begins in; `agent`: its agent has asked too, so it ended its turn for this and is woken either way.
// FETCHING  at the end of every turn there, and of an agent beside it that outlived its turn, before one leaves, before one goes, and when somebody asks. `dirty` stands from the beginning of a turn until a
// fetch behind it has succeeded, and when a chat leaves without one: with the machine away it is made up for at its next contact.
// REMOVING  fetches everything first, then asks the machine what no fetch brings. Whatever is left is a no with its list; `force` is the word of a person. The
// folder goes to the trash there.
import path from "node:path";
import { T, inUiLanguage } from "../i18n.js";
import { backgroundWork } from "../runs/background.js";
import { depositHint } from "../runs/hints.js";
import { instanceForProject, instanceIdentifierOf, instanceOfChat, machineCopyOf, instanceNameFromIdentifier, turnIdentifier, turnProject } from "../runs/instance.js";
import { createOutputLocation } from "../runs/outputs.js";
import { ownTree } from "../runs/own-worktree.js";
import { startLock } from "../runs/project-lock.js";
import { running, waitForRunEnd } from "../runs/state.js";
import { absIn } from "../runtime/machine-paths.js";
import { broadcast } from "../runtime/sse.js";
import { followWork } from "../runtime/work-ends.js";
import * as store from "../store.js";
import { machineOnline, machineRoots, operate, refusalOf } from "./channel.js";
import { bringIn, codeBack } from "./code-back.js";
import { codeOut, filesOutside, hiddenRefs, mirrorKey, placeThere, repoAt } from "./code-out.js";
import { CodeError, ask, wasAway } from "./code-way.js";
import { insideThere } from "./folders.js";
import { comeHome, comeHomeOrNot } from "./home.js";

/** The program runs in the container of the project: one that is stopped or being worked on is waited for, a stopped one is started by the question. */
export async function containerReady(inst, signal = null) {
  if (!inst) return;
  let verdict = null;
  const waits = () => {
    verdict = startLock("", "oneshot", { projectId: inst.projectId, identifier: inst.identifier, inContainer: true });
    return verdict?.kind === "wait" && !signal?.aborted;
  };
  await waitForRunEnd("", Infinity, waits);
  if (verdict && verdict.kind !== "wait") throw new CodeError("PROJECT_NOT_READY", verdict.text);
}
const slug = (s, most) => String(s || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, most).replace(/-+$/, "");
const nameOf = (machineId) => store.getMachine(machineId)?.name || machineId;

let mover = null;
export function setMover(m) { mover = m; }

// ── Its workspace is being deleted (workspaces/erase.js) ──────────────────────────────────────────────────────────────────
// What is carried writes into the folders that may go: into the repositories here, and into the outputs of the chat. So it is ended first, and nothing of it
// begins as long as the deletion stands. The rows stay as they are: after a refusal everything goes on where it was, and after the deletion they are gone.
const held = new Set(); // workspaces
const carried = new Set(); // { workspaceId, cancel: AbortController, held, run } of every way that is on now
const HELD = "WORKSPACE_HELD";
const refusedHeld = () => new CodeError(HELD, T("The workspace is being deleted right now."));
/** `fn(signal)`: carries something for this copy. Whoever deletes its workspace waits for it. */
async function carries(copy, fn, cancel = new AbortController()) {
  if (held.has(copy.workspaceId)) throw refusedHeld();
  const way = { copyId: copy.id, workspaceId: copy.workspaceId, cancel, held: false, away: false, run: null };
  carried.add(way);
  way.run = (async () => {
    try { return await fn(cancel.signal); } catch (e) { throw way.held ? refusedHeld() : way.away ? refusalOf(copy.machineId) || e : e; } finally { carried.delete(way); }
  })();
  followWork(`ws:${copy.workspaceId}`, way.run, { kill: () => cancel.abort() });
  return way.run;
}
/** Nobody waits for a machine that may not come back for hours; what it still sends is asked for anew at its next contact. */
export function letWaysGo(id) {
  for (const way of carried) if (way.copyId === id) { way.away = true; way.cancel.abort(); }
}
const waysOf = (workspaceId) => [...carried].filter((w) => w.workspaceId === workspaceId);
export function holdCopies(workspaceId) {
  held.add(workspaceId);
  for (const way of waysOf(workspaceId)) { way.held = true; way.cancel.abort(); }
}
export async function copiesGoOn(workspaceId) {
  if (!held.delete(workspaceId)) return;
  const copies = () => store.listMachineCopies().filter((c) => c.workspaceId === workspaceId);
  // One that did not end in time (its machine said nothing) comes first.
  await Promise.allSettled([...waysOf(workspaceId).map((w) => w.run), ...copies().map((c) => making.get(c.id)?.over)]);
  if (!held.has(workspaceId)) goOn(copies().filter((c) => machineOnline(c.machineId)));
}
/** It ended because something else has to be over first, and begins again by itself. */
const later = (e) => wasAway(e) || e?.code === HELD;
const openWork = (open) => new CodeError("OPEN_WORK", T`Work of this chat is still running and does not move with it: ${open.map((o) => o.name).join(", ")}`, { open });

// ── What everybody hears ──────────────────────────────────────────────────────────────────────────────────────────────────
const steps = new Map(); // copy → what is on its way now
function tell(id) {
  const c = store.getMachineCopy(id);
  if (c) broadcast({ type: "machine_copy", id, machineId: c.machineId, chatId: c.chatId, state: c.state, ...(steps.get(id) || {}), fetchedAt: c.fetchedAt, error: c.error });
}
/** Told once per step, repository and percent. */
function teller(id) {
  let last = "";
  return (step) => {
    const now = `${step.step} ${step.repo ?? ""} ${step.total ? Math.floor((step.done / step.total) * 100) : ""}`;
    if (now === last) return;
    last = now;
    steps.set(id, step);
    tell(id);
  };
}
export const stepOf = (id) => steps.get(id) || null;

// ── Turns ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const turnsOver = new Map(); // chat → how many of its turns have ended in this server run
const worksIn = new Map();   // chat → the copy its running turn works in
const begun = new Map();     // copy → how many turns began in it in this server run
const agents = new Map();    // copy → how many agents beside a turn work in it now
const fetching = new Map();  // chat → the promise of the fetch behind its last turn, until it is over
const arrivals = new Set();
/** services.js: `end(id)` ends the services of a copy, `leave(id)` also takes what stands in Docker for a folder of the person, `names(id)` run there. */
let services = { end: async () => {}, leave: async () => {}, names: () => [] };
export const setServices = (o) => { services = o; };
/** The services that end when this chat leaves the folder; the agent is told of them. */
export const endWith = (id, chatId) => (store.chatsInMachineCopy(id).some((c) => c !== chatId) ? [] : services.names(id));
/** A chat has left this folder. With the last one its services end: nobody there would see them or use their ports. */
const lefts = new Set();
/** fn(id) when the last chat has left this folder. */
export function onLeft(fn) { lefts.add(fn); return () => lefts.delete(fn); }
export const chatLeft = (id) => { if (store.chatsInMachineCopy(id).length) return; for (const fn of lefts) fn(id); void services.end(id).catch((e) => console.warn(`[machine] services of ${id}: ${e?.message || e}`)); };
const removals = new Set();
/** fn(id) when a copy is gone, or a folder of the person forgotten. */
export function onRemoved(fn) { removals.add(fn); return () => removals.delete(fn); }
function removed(id) {
  store.changeMachineCopy(id, { state: "removed" });
  for (const fn of removals) fn(id);
}
export function onFetched(fn) { arrivals.add(fn); return () => arrivals.delete(fn); }
/** The work in this copy is no longer what was fetched last. */
const beginnings = new Set();
export function onWorkBegan(fn) { beginnings.add(fn); return () => beginnings.delete(fn); }
function soiled(id) { for (const fn of beginnings) fn(id); begun.set(id, (begun.get(id) || 0) + 1); store.changeMachineCopy(id, { dirty: true }); }
export function turnBegan({ chatId, identifier }) {
  const id = machineCopyOf(instanceNameFromIdentifier(identifier || ""));
  if (id === null || store.getMachineCopy(id)?.kind !== "copy") return;
  worksIn.set(chatId, id);
  soiled(id);
}
export function turnEnded({ chatId }) {
  turnsOver.set(chatId, (turnsOver.get(chatId) || 0) + 1);
  const id = worksIn.get(chatId);
  if (!id) return;
  worksIn.delete(chatId);
  const way = fetchBehind(id);
  fetching.set(chatId, way);
  void way.then(() => { if (fetching.get(chatId) === way) fetching.delete(chatId); for (const fn of arrivals) fn(); });
}
/** It may outlive the turn that started it, and nothing else tells that it is over. */
export function agentWorks(id) {
  if (store.getMachineCopy(id)?.kind !== "copy") return () => {};
  agents.set(id, (agents.get(id) || 0) + 1);
  soiled(id);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    agents.set(id, agents.get(id) - 1);
    if (!worksNow(id)) void fetchBehind(id);
  };
}
export const worksNow = (id) => agents.get(id) > 0 || [...worksIn.values()].includes(id);
export function workOf(chatId) {
  const copy = store.getMachineCopy(machineCopyOf(store.chatInstance(chatId) || ""));
  if (copy?.kind !== "copy") return null;
  return { coming: worksIn.has(chatId) || fetching.has(chatId), machine: nameOf(copy.machineId), names: namesOf(branchesOf(copy).filter((b) => b.open || b.commits > 0)) };
}

/** A fetch nobody waits for: what goes wrong stands in the row, and the next contact or turn tries again. */
const fetchBehind = (id) => fetchCode(id).catch((e) => {
  if (!later(e)) console.warn(`[machine] copy ${id}: not fetched: ${e?.message || e}`);
  if (store.getMachineCopy(id)?.state === "ready") { store.changeMachineCopy(id, { error: later(e) ? "" : String(e?.message || e).slice(0, 500) }); tell(id); }
  return null;
});

/** The service there died in the middle and is back before anybody here noticed: no contact comes that would go on with it, so it begins again here. */
async function again(machineId, fn) {
  for (let n = 1; ; n++) {
    try { return await fn(); } catch (e) { if (e?.code !== "MACHINE_LOST" || !machineOnline(machineId) || n === 5) throw e; }
  }
}

// ── Making one ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const making = new Map(); // copy → { over: promise, cancel: AbortController }

/** Where the code of a chat lies now: the project folder in its instance, or a worktree of its own. */
export function sourceOf(chat) {
  const own = ownTree(chat);
  const root = own ? own.dir : store.getProject(chat.projectId)?.path;
  if (!root) throw new CodeError("COPY_NO_REPO", T("This chat belongs to no project, so there is nothing to copy. Choose a folder on the machine."));
  return { inst: instanceOfChat(chat), root, own: Boolean(own) };
}
/** The copy a chat is to begin in: until it stands no turn of the chat begins (gate.js), and if it could not be made none does until somebody chooses its
 *  place. → the row, or null */
export const beginsIn = (chatId) => store.listMachineCopies({ chatId }).findLast((c) => c.kind === "copy" && ["building", "error"].includes(c.state) && c.about.begins) || null;
/** Somebody has chosen: what was to be made for its beginning counts no longer. */
export async function beginsHere(chatId) {
  for (let copy = beginsIn(chatId); copy; copy = beginsIn(chatId)) if (copy.state === "building") await cancelCopy(copy.id); else store.changeMachineCopy(copy.id, { state: "removed" });
}
const settled = new Set();
/** fn(chatId): the place this chat was to begin in stands, will not, or was chosen anew. */
export function onSettled(fn) { settled.add(fn); return () => settled.delete(fn); }
export function settle(chatId) { for (const fn of settled) fn(chatId); }
export const copyOf = (chatId) => store.listMachineCopies({ chatId }).find((c) => c.kind === "copy" && c.state === "building") || null;

/** Not the child chat of a workflow, which works where its run began, and nobody who is to stay on the server. */
export const goesAlong = (chat, { projectId, instance }) => Boolean(chat) && (chat.instance || null) === (instance || null) && chat.projectId === projectId && !store.graphStartOfChild(chat.id) && !store.chatWorktree(chat.id)?.stays;
const membersOf = ({ chatId, about }) => [...new Set([chatId, ...(about.with || []), ...store.chatsInWorktree(about.folder)])];
/** Those that go into this copy as things are now; whoever leads comes first, and one in the archive never does. */
function goersOf(copy) {
  const chats = membersOf(copy).map((c) => store.getChat(c)).filter((c) => goesAlong(c, { projectId: copy.projectId, instance: copy.fromInstance }));
  return [...chats.filter((c) => !c.archivedAt), ...chats.filter((c) => c.archivedAt)];
}
export const madeFor = (chatId) => store.listMachineCopies().find((c) => c.kind === "copy" && c.state === "building" && c.about.folder && (store.chatInstance(chatId) || null) === c.fromInstance && membersOf(c).includes(chatId)) || null;
const ledBy = (copy, [first, ...others]) => store.changeMachineCopy(copy.id, { chatId: first.id, about: { ...copy.about, with: others.map((c) => c.id) } });
/** The word of somebody that this chat stays on the server. `goes`: it only leaves this folder, for another place. */
export async function staysHere(chatId, by = "human", { goes = false } = {}) {
  endAway(awayCopyOf(chatId)?.id, chatId, by);
  const copy = madeFor(chatId);
  if (!copy) return;
  const tree = store.chatWorktree(chatId);
  if (tree?.dir === copy.about.folder) store.setChatWorktree(chatId, { ...tree, stays: by });
  const rest = goersOf(copy).filter((c) => c.id !== chatId);
  if (!goes) inUiLanguage(() => store.addMessage(chatId, "hint", T("The chat stays on the server.")));
  if (rest[0] && !rest[0].archivedAt) { ledBy(copy, rest); tell(copy.id); } else await cancelCopy(copy.id);
}

export function newCopy(chat, machineId, about = {}) {
  const fromInstance = String(chat.instance || "").startsWith("copy-") ? chat.instance : null;
  const { whenAway } = (about.from && store.getMachineCopy(machineCopyOf(store.chatInstance(about.from) || ""))?.about) || (chat.projectId ? store.machineProject(chat.projectId) : {});
  const copy = store.createMachineCopy({
    machineId, workspaceId: chat.workspaceId, projectId: chat.projectId, chatId: chat.id, kind: "copy", root: "", fromInstance,
    about: { ...(about.by === "agent" ? { agent: true } : {}), ...(whenAway === "server" ? { whenAway } : {}), names: { machine: slug(nameOf(machineId), 30) || "machine", chat: chat.id.slice(0, 8), folder: { project: slug(store.getProject(chat.projectId)?.name, 30) || "project", chat: slug(chat.title, 30) || "chat" } }, ...about },
  });
  store.afterCommit(() => { void inUiLanguage(() => make(copy.id)); }); // whoever asked for it: what it says later is for the person
  return store.getMachineCopy(copy.id);
}

/** What two who want the same want together. */
const together = (old, { by, wake = false, endWork = false, to }) => ({
  ...old, by: by === "human" ? by : old.by, wake: Boolean(old.wake || wake), endWork: Boolean(old.endWork || endWork), ...(to === undefined ? {} : { to }), ...(by === "agent" ? { agent: true } : {}),
});
export const stillWanted = ({ id, about }, o) => store.changeMachineCopy(id, { about: together(about, o) });

/** The names of its folder there, as they were at the first try: half a folder is found again. */
const folderNames = ({ id, about: { names: { folder } } }) => ({ project: folder.project, chat: `${folder.chat}-${id.slice(0, 6)}` });
/** Below the folder of all copies there. */
export const folderOf = (copy) => { const { project, chat } = folderNames(copy); return `${project}/${chat}`; };

function make(id) {
  if (making.has(id)) return making.get(id).over;
  const cancel = new AbortController();
  const wanted = store.getMachineCopy(id);
  if (!wanted || held.has(wanted.workspaceId)) return Promise.resolve();
  const over = carries(wanted, (signal) => makeIt(id, signal), cancel).catch(async (e) => {
    const copy = store.getMachineCopy(id);
    if (!copy || copy.state !== "building" || e?.code === HELD) return;
    if (wasAway(e)) { steps.set(id, { waits: true }); tell(id); return; } // the next contact goes on with it
    store.changeMachineCopy(id, { state: "error", error: String(e?.message || e).slice(0, 1000) });
    notMade(copy, e?.message || e);
    if (!e?.code) console.error(`[machine] copy ${id}:`, e);
    await tidy(copy);
  }).finally(() => {
    making.delete(id);
    if (!steps.get(id)?.waits) steps.delete(id);
    tell(id);
    if (["ready", "error"].includes(store.getMachineCopy(id)?.state)) settle(wanted.chatId); // one that was cancelled: whoever did that goes on
  });
  making.set(id, { over, cancel });
  return over;
}

function notMade(copy, why) {
  for (const c of copy.about.folder ? goersOf(copy) : [store.getChat(copy.chatId)]) if (c) store.addMessage(c.id, "hint", T`The chat stays here. Its copy on ${nameOf(copy.machineId)} could not be made: ${why}`);
  if (!store.getChat(copy.chatId)) return;
  mover.failed(copy.chatId, copy.about.agent, `The copy on the machine could not be made: ${why}`);
}
/** The row of one a chat was to begin in outlives its machine (it names none any more, `about.gone` how it was called): without it the chat would begin here. */
export function makingLost(machineId) {
  const gone = nameOf(machineId), why = T`${gone} was removed from cbase.`;
  const lost = store.listMachineCopies({ machineId }).filter((c) => c.kind === "copy" && (c.state === "building" || (c.state === "error" && c.about.begins)));
  for (const c of lost) {
    store.changeMachineCopy(c.id, { state: "error", ...(c.state === "building" ? { error: why } : {}), ...(c.about.begins ? { machineId: "", about: { ...c.about, gone } } : {}) });
    making.get(c.id)?.cancel.abort();
  }
  return () => inUiLanguage(() => {
    for (const c of lost) if (c.state === "building") { notMade({ ...c, machineId: gone }, why); settle(c.chatId); }
  });
}

/** The list in the row has an end, and says so. */
const shortened = (notes) => (notes.length <= 200 ? notes : [{ kind: "more", repo: "" }, ...notes.filter((n) => n.kind !== "more").slice(0, 199)]);
async function makeIt(id, signal) {
  for (let ended = false; ;) {
    let copy = store.getMachineCopy(id);
    if (!copy || copy.state !== "building" || signal.aborted) return;
    const folder = copy.about.folder || null; // of chats that go together (away.js): what any of them does in it meanwhile has to be in the copy too
    /** Who goes, as the rows are now: asked before the work and once more when it is done. */
    const goers = () => {
      const now = store.getMachineCopy(id), only = store.getChat(now.chatId);
      const all = folder ? goersOf(now) : only && only.projectId === now.projectId && (only.instance || null) === now.fromInstance ? [only] : [];
      if (!all.length || all[0].archivedAt) throw new CodeError("MACHINE_PLACE", T("The place or the project of this chat changed meanwhile."));
      return all;
    };
    const works = () => {
      const now = store.getMachineCopy(id);
      if (now?.state !== "building") return false;
      return (folder ? store.chatsInWorktree(folder) : [now.chatId]).some((c) => running.has(c)) || (folder !== null && goersOf(now).some((c) => mover.openWork(c.id).some((w) => w.kind !== "monitor")));
    };
    goers();
    await waitForRunEnd("", Infinity, () => !signal.aborted && works());
    copy = store.getMachineCopy(id);
    if (copy?.state !== "building" || signal.aborted) return;
    const first = goers(), [chat] = first;
    if (chat.id !== copy.chatId) copy = ledBy(copy, first); // whoever led is in the archive, or gone
    const marks = () => (folder ? store.chatsInWorktree(folder) : [chat.id]).map((c) => `${c} ${turnsOver.get(c) || 0}`).join();
    const mark = marks();
    const no = refusalOf(copy.machineId);
    if (no) throw no;
    if (copy.about.endWork) for (const c of first) await mover.endWork(c);
    // One that begins there gets the code of the chat that started it, as it is now: that one's turn goes on meanwhile. If it has gone elsewhere, that of
    // the place both had.
    const parent = copy.about.from ? store.getChat(copy.about.from) : null;
    const source = sourceOf(parent && (parent.instance || null) === (chat.instance || null) && parent.projectId === chat.projectId ? parent : chat);
    // Never what else the chat would work in: the project folder of the person, say.
    if (folder && source.root !== folder) throw new CodeError("MACHINE_PLACE", T("The folder this chat worked in on the server is gone."));
    await containerReady(source.inst, signal);
    const done = await again(copy.machineId, () => codeOut({
      copy, machine: store.getMachine(copy.machineId), copies: machineRoots(copy.machineId).copies, source, signal, told: teller(id),
      name: folderNames(copy),
      about: { projectId: copy.projectId, chatId: chat.id }, extraFiles: store.machineProject(copy.projectId).extraFiles,
    }));
    // Nothing waits from here on: what is true now is true when the chat moves.
    copy = store.getMachineCopy(id);
    if (copy?.state !== "building" || signal.aborted) return;
    const now = goers();
    if (works() || marks() !== mark) continue;
    const open = now.flatMap((c) => mover.openWork(c.id));
    if (open.length) { if (!copy.about.endWork || ended) throw openWork(open); ended = true; continue; }
    store.changeMachineCopy(id, { state: "ready", error: "", root: done.root, caseSensitive: done.caseSensitive, repos: done.repos, about: { ...copy.about, ownTree: source.own, files: done.files, notes: shortened(done.notes) } });
    for (const c of now) mover.arrive(c.id, store.getMachineCopy(id));
    return;
  }
}

// ── The way back ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// `about.leaving` = { <chat>: { endWork?, wake?, to?, by, agent? } }: the wish of every chat that is on its way out stands in the row, so a restart or a lost
// connection only delays it. Several chats may work in one copy; each goes by itself.
const leaving = new Map(); // chat → the promise of what is under way
export const leavingOf = (copy, chatId) => copy?.about.leaving?.[chatId] || null;
function wishLeaving(id, chatId, wish) {
  const { leaving: all = {}, ...about } = store.getMachineCopy(id).about;
  const { [chatId]: _, ...others } = all;
  const now = { ...others, ...(wish ? { [chatId]: wish } : {}) };
  store.changeMachineCopy(id, { about: { ...about, ...(Object.keys(now).length ? { leaving: now } : {}) } });
}
/** It stays: also the word of a person who thought better of it. */
export const endLeaving = (id, chatId) => { if (leavingOf(store.getMachineCopy(id), chatId)) wishLeaving(id, chatId, null); };

/** `wish`: { chatId, endWork?, wake?, to?, by }; without `by` the one in the row. `wait`: somebody waits for the answer, so an error is theirs and the chat stays;
 *  without it the chat is told. */
export async function leaveCopy(id, { chatId, ...wish }, { wait = false } = {}) {
  if (wish.by) wishLeaving(id, chatId, together(leavingOf(store.getMachineCopy(id), chatId) || { by: wish.by }, wish));
  if (leaving.has(chatId)) return wait ? leaving.get(chatId) : null; // whoever began it tells the chat
  const way = inUiLanguage(() => leaveIt(id, chatId));
  way.catch(() => {});
  leaving.set(chatId, way);
  try { return await way; } catch (e) {
    if (!wait && later(e)) return null; // the next contact goes on with it
    const { agent } = leavingOf(store.getMachineCopy(id), chatId) || {};
    endLeaving(id, chatId);
    if (wait && !agent) throw e;
    if (store.getChat(chatId)) {
      inUiLanguage(() => store.addMessage(chatId, "hint", T`The chat stays on ${nameOf(store.getMachineCopy(id).machineId)}. Its work could not be fetched: ${e?.message || e}`));
      mover.failed(chatId, agent, `Its work there could not be fetched: ${e?.message || e}`);
    }
    if (wait) throw e;
    return null;
  } finally { leaving.delete(chatId); tell(id); }
}
async function leaveIt(id, chatId) {
  for (let ended = false; ;) {
    // Asked for once more, or taken back, while this waits: what the row says counts, from its beginning to its end.
    const wish = () => { const c = store.getMachineCopy(id); return c?.state === "ready" ? leavingOf(c, chatId) : null; };
    const stands = () => { const c = store.getChat(chatId); return c && machineCopyOf(c.instance) === id && wish() ? c : null; };
    if (!stands()) { endLeaving(id, chatId); return null; }
    await waitForRunEnd(chatId, Infinity);
    const mark = turnsOver.get(chatId) || 0;
    if (stands() && wish().endWork) await mover.endWork(stands());
    if (!stands()) continue;
    const came = await fetchCode(id);
    const { to } = wish() || {};
    const home = stands() && await homeOf(id, stands(), to);
    const chat = stands();
    if (!chat || running.has(chat.id) || (turnsOver.get(chat.id) || 0) !== mark || wish().to !== to) continue;
    const open = mover.openWork(chat.id);
    if (open.length) { if (!wish().endWork || ended) throw openWork(open); ended = true; continue; }
    const asked = wish();
    endLeaving(id, chatId);
    mover.leave(chat.id, store.getMachineCopy(id), { ...asked, came, home });
    return came;
  }
}

/** The folder the chat goes on in here, as far as its work is here (home.js), or null: where it was before. `to`: the instance somebody chose. */
export function homeOf(id, chat, to, { always = null } = {}) {
  const copy = readyCopy(id);
  const target = targetOf(copy);
  const name = target?.inst?.instance || "main";
  // The branches stand in the instance the copy came from: from another one they cannot be reached.
  if (!target || (mover.backTo(chat, copy, to) || "main") !== name) return null;
  return inLine(id, () => carries(copy, async (signal) => {
    try { await containerReady(target.inst, signal); } catch (e) { if (signal.aborted || always) throw e; return null; } // its work stands on its branches; a chat that would go on there hears why it cannot
    return comeHomeOrNot({ chat, copy: readyCopy(id), project: store.getProject(copy.projectId), inst: target.inst, always });
  }));
}

// ── Away and back (away.js) ───────────────────────────────────────────────────────────────────────────────────────────────
/** The copy whose chats work on the server because its machine is away, and this one with them: also one that began in their folder here. One somebody has put on the server
 *  (`stays` in the row of its folder) is not among them any more; `anyway`: it counts too. */
export function awayCopyOf(chatId, { anyway = false } = {}) {
  const tree = store.chatWorktree(chatId);
  if (tree?.stays && !anyway) return null;
  return store.listMachineCopies().find((c) => c.about.away && (c.about.away.chats.includes(chatId) || (tree?.dir === c.about.away.folder && (store.chatInstance(chatId) || null) === c.about.away.instance))) || null;
}
/** The word of `by` ("human", "agent"): this chat stays on the server, until somebody chooses its machine again. It stands with the chat, not with the copy: what becomes of the others
 *  changes nothing about it. Without `chatId`: all of them stay, and none goes back by itself. */
export function endAway(id, chatId = null, by = "human") {
  const copy = store.getMachineCopy(id);
  if (!copy?.about.away) return;
  const { away, ...about } = copy.about, tree = chatId && store.chatWorktree(chatId);
  if (tree?.dir === away.folder) store.setChatWorktree(chatId, { ...tree, stays: by });
  const chats = chatId === null ? [] : away.chats.filter((c) => c !== chatId);
  store.changeMachineCopy(id, { about: chats.length ? { ...about, away: { ...away, chats } } : about });
  broadcast({ type: "machine_away", chats: away.chats });
  if (!chats.length && copy.state === "ready" && machineOnline(copy.machineId)) goOn([store.getMachineCopy(id)]);
}
/** The machine chosen for a chat that is here because it was away → the copy it goes back into with the others, or null. An earlier word that it stays is taken back. */
export function goesBackInto(chatId, machineId) {
  const copy = awayCopyOf(chatId, { anyway: true }) || madeFor(chatId);
  if (copy?.machineId !== machineId) return null;
  const tree = store.chatWorktree(chatId);
  if (tree?.stays) {
    const { stays: _, ...row } = tree;
    store.setChatWorktree(chatId, row);
    if (copy.state === "building") inUiLanguage(() => store.addMessage(chatId, "hint", T`The chat goes into the new copy on ${nameOf(machineId)} when that is made.`));
  }
  const { away, ...about } = copy.about;
  if (away) store.changeMachineCopy(copy.id, { about: { ...about, away: { ...away, chats: [...new Set([...away.chats, chatId])], stays: away.stays.filter((s) => s.chat !== chatId) } } }); // the newer word counts
  return store.getMachineCopy(copy.id);
}
/** `fn(copy, signal)` in the line of this copy: no fetch comes in between. */
export const withCopy = (id, fn) => inLine(id, () => carries(readyCopy(id), (signal) => fn(readyCopy(id), signal)));

/** One way from the look at the copy to the folder here: a fetch in between (the end of a turn, another child) would bring a state nobody has looked at. */
export function codeInto(id, chat, { still, signal: wanted }) {
  const cancel = new AbortController(), end = () => cancel.abort();
  return inLine(id, () => {
    if (wanted.aborted) end(); else wanted.addEventListener("abort", end, { once: true });
    return carries(readyCopy(id), async (signal) => {
      const came = await fetchIt(id, { signal });
      still(came);
      const copy = readyCopy(id), target = targetOf(copy);
      if (!target || (target.inst?.instance || "main") !== (chat.instance || "main")) throw new CodeError("MACHINE_PLACE", T("The place or the project of this chat changed meanwhile."));
      await containerReady(target.inst, signal);
      const home = await comeHome({ chat, copy, project: store.getProject(copy.projectId), inst: target.inst, given: { still } });
      if (!home?.dir) throw new CodeError("CODE_FAILED", "The commits of the copy are not in the project here.");
      return { ...home, came };
    }, cancel);
  }).finally(() => wanted.removeEventListener("abort", end));
}

/** The person wants it no longer: what lies there of it goes. */
export async function cancelCopy(id) {
  const copy = id ? store.getMachineCopy(id) : null;
  if (copy?.state !== "building") return;
  if (copy.about.folder) inUiLanguage(() => { for (const c of goersOf(copy)) store.addMessage(c.id, "hint", T`The new copy on ${nameOf(copy.machineId)} is not made any more. The chat stays on the server.`); });
  store.changeMachineCopy(id, { state: "removed" });
  const m = making.get(id);
  m?.cancel.abort();
  await m?.over;
  await tidy(copy);
}

const everything = (copy, copies) => placeThere(store.getMachine(copy.machineId), { copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId }, copies);
/** What a copy leaves behind that nobody works in any more: half a folder there, the mirrors when it was the last one, the hidden refs here. Never throws. */
async function tidy(copy) {
  const quiet = (p) => p.catch((e) => { if (!wasAway(e) && e?.reason !== "GIT") console.warn(`[machine] copy ${copy.id}: ${e?.message || e}`); });
  const repos = copy.repos.length ? copy.repos.map((r) => r.rel) : [""];
  const target = targetOf(copy);
  if (target) {
    const here = { inst: target.inst, cwd: target.root };
    for (const rel of repos) {
      const { repo } = repoAt(here, target.root, rel);
      await quiet(ask(here, { do: "forget", repo, hidden: hiddenRefs(copy.id), but: ["stash", "head", "lost", "tag", "former"], name: `out-${copy.id}` }));
    }
  }
  if (!machineOnline(copy.machineId)) return;
  const { copies } = machineRoots(copy.machineId);
  const there = everything(copy, copies);
  if (copy.state === "building") await quiet(clearHalf(copy, there, copies));
  if (store.listMachineCopies({ machineId: copy.machineId, projectId: copy.projectId }).some((c) => c.kind === "copy" && c.state !== "error")) return;
  for (const rel of repos) await quiet(ask(there, { do: "clear", root: copies, folder: absIn(there.inst, copies, `.mirror/${mirrorKey(copy.projectId, rel)}`) }));
}
const clearHalf = async (copy, there, copies) => {
  const { root } = await operate(copy.machineId, "place", { copyId: copy.id }).catch((e) => { if (e.code === "NOT_FOUND") return { root: null }; throw e; });
  if (root) await ask(there, { do: "clear", root: copies, folder: root, copyId: copy.id });
};

// ── Fetching ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Where the work of a copy goes: the project folder in the instance it came from, or in the main one if that is gone. null: the project is gone. */
export function targetOf(copy) {
  const project = store.getProject(copy.projectId);
  if (!project) return null;
  return { inst: (copy.fromInstance && instanceForProject(project.id, copy.fromInstance)) || instanceForProject(project.id), root: project.path };
}
const lines = new Map(); // copy → the end of what runs for it: one after the other
function inLine(id, fn) {
  const run = (lines.get(id) || Promise.resolve()).then(fn);
  const end = run.catch(() => {}).then(() => { if (lines.get(id) === end) lines.delete(id); });
  lines.set(id, end);
  return run;
}
const readyCopy = (id) => {
  const copy = store.getMachineCopy(id);
  if (copy?.kind !== "copy" || copy.state !== "ready") throw new CodeError("NOT_FOUND", T("There is no such copy."), { status: 404 });
  return copy;
};

export const fetchCode = (id, o) => inLine(id, () => carries(readyCopy(id), (signal) => fetchIt(id, { ...o, signal })));
async function fetchIt(id, { all = false, signal, quiet = null }) {
  const copy = readyCopy(id);
  const no = refusalOf(copy.machineId);
  if (no) throw no;
  const target = targetOf(copy);
  if (!target) throw new CodeError("NOT_FOUND", T("The project of this copy is gone."), { status: 404 });
  const seen = quiet && await quiet(copy, signal);
  if (quiet && !seen) return null; // nothing has changed there: nothing here is woken for it
  await containerReady(target.inst, signal);
  const works = worksNow(id), turns = begun.get(id);
  const chat = copy.chatId && store.getChat(copy.chatId);
  const bundles = chat ? { inst: target.inst, cwd: target.root, root: path.join(createOutputLocation(chat.id), "repositories") } : null;
  let result;
  try {
    result = await again(copy.machineId, () => codeBack({ copy, machine: store.getMachine(copy.machineId), copies: machineRoots(copy.machineId).copies, target, names: copy.about.names, bundles, everything: all, told: quiet ? () => {} : teller(id), signal, seen }));
  } finally { steps.delete(id); }
  const files = new Map(result.news.map((n) => [n.repo, `repositories/${path.basename(n.file)}`]));
  const missed = shortened(result.notes.map((n) => (n.kind === "new-repo" && files.has(n.repo) ? { ...n, file: files.get(n.repo) } : n)));
  const fetchedAt = Date.now();
  // Whoever worked in it while this was looking has a fetch of their own behind them.
  store.changeMachineCopy(id, { repos: result.repos, fetchedAt, error: "", about: { ...readyCopy(id).about, missed }, ...(works || begun.get(id) !== turns ? {} : { dirty: false }) });
  tell(id);
  return { branches: branchesOf(store.getMachineCopy(id), result), news: result.news, notes: result.notes, fetchedAt };
}
/** Everything that stands here of a copy. `result`: of the fetch that just ran, it knows what was new. */
export function branchesOf(copy, result = { branches: [], open: [] }) {
  const states = new Map([...result.branches, ...result.open].map((b) => [`${b.repo}\n${b.ref}`, b.state]));
  return copy.repos.flatMap((r) => [...Object.values(r.last?.heads || {}).map((h) => ({ ...h, open: false })), ...[r.last?.open, ...Object.values(r.last?.trees || {})].filter(Boolean).map((o) => ({ ...o, commits: 0, open: true }))].filter((h) => !h.gone).map((h) => {
    const branch = h.ref.replace(/^refs\/heads\//, "");
    return { repo: r.rel, branch, commits: h.commits, open: h.open, aside: h.aside === true, state: states.get(`${r.rel}\n${branch}`) || "same" };
  }));
}

/** The chats whose turn, subagents or workflows write in this folder now. */
function chatsAtWork({ inst, root }, projectId) {
  const writing = new Set([...running, ...backgroundWork(null).filter((w) => w.kind !== "monitor").map((w) => w.chatId)]);
  return [...writing].map((id) => store.getChat(id)).filter((chat) => {
    if (chat?.projectId !== projectId) return false;
    if ((ownTree(chat)?.dir || store.getProject(projectId).path) !== root) return false;
    // A turn stays where it began, wherever its chat has gone meanwhile.
    return (turnProject(chat.id) ? turnIdentifier(chat.id) : instanceIdentifierOf(instanceOfChat(chat))) === instanceIdentifierOf(inst);
  });
}
export const bringCode = (id, o) => inLine(id, () => carries(readyCopy(id), () => bringIt(id, o)));
async function bringIt(id, { as, repo = null }) {
  const copy = readyCopy(id);
  const target = targetOf(copy);
  if (!target) throw new CodeError("NOT_FOUND", T("The project of this copy is gone."), { status: 404 });
  const title = store.getChat(copy.chatId)?.title || store.getProject(copy.projectId).name;
  await containerReady(target.inst);
  // A chat that has worked in a worktree of its own since its start took its code from there, so there it goes. One it only got on its way back is not
  // what a person means by "here".
  const own = copy.chatId && ownTree(store.getChat(copy.chatId), copy.fromInstance);
  const intoOwn = Boolean(own && !own.fromMachine);
  if (intoOwn) target.root = own.dir;
  const busy = chatsAtWork(target, copy.projectId);
  if (busy.length) throw new CodeError("FOLDER_BUSY", T`An agent is working in this folder: ${busy.map((c) => c.title).join(", ")}. Bring the work in when it is done.`);
  return { repos: await bringIn({ copy, target, as, repo, title, machine: nameOf(copy.machineId), history: copy.about.ownTree === true && !intoOwn }) };
}

/** The names of what stands here, one line for an agent. */
export const namesOf = (branches) => branches.map((b) => `${b.branch}${b.repo ? ` (in ${b.repo})` : ""}`).join(", ");

// ── The next contact ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function machineIsBack(machineId) {
  goOn(store.listMachineCopies({ machineId }));
  copiesIdle(store.idleMachineCopies().filter((id) => store.getMachineCopy(id).machineId === machineId));
}
function goOn(copies) {
  for (const copy of copies) {
    if (copy.kind !== "copy") continue;
    if (copy.state === "building") { steps.delete(copy.id); void make(copy.id); }
    if (copy.state === "ready" && copy.about.leaving) { for (const chatId of Object.keys(copy.about.leaving)) void leaveCopy(copy.id, { chatId }); continue; }
    if (copy.state !== "ready" || !copy.dirty || worksNow(copy.id) || copy.about.away) continue;
    void fetchBehind(copy.id).then((r) => {
      // Its chat went back with the state it had then: what came now is news to it.
      const chat = copy.chatId && store.getChat(copy.chatId);
      const news = r?.branches.filter((b) => b.state !== "same") || [];
      if (chat && machineCopyOf(chat.instance) !== copy.id && news.length) depositHint(chat.id, `More work of this chat came from the human's machine after it had left: ${namesOf(news)}. Nothing was merged.`, { source: "machine-copy" });
    });
  }
}

// ── Removing ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Nobody works in them any more and their chats are gone: they go, if nothing is lost by it. */
export function copiesIdle(ids) {
  for (const id of ids) void removeCopy(id).catch((e) => {
    // It stays for what is only there. Its services do not: nobody is left who would use or end them.
    if (e?.code === "NOT_FETCHED") void services.end(id).catch(() => {});
    if (!["NOT_FETCHED", "MACHINE_OFFLINE", "MACHINE_LOST", "MACHINE_STOPPED"].includes(e?.code)) console.warn(`[machine] copy ${id} stays: ${e?.message || e}`);
  });
}

/** Also while its chats work on the server until its machine is back: they return into it. */
const workIn = (id) => store.chatsInMachineCopy(id).length > 0 || Boolean(store.getMachineCopy(id)?.about.away) || store.listActiveRuns().some((r) => r.machineCopy === id);
/** Nobody can choose a folder in a copy any more, but one may have been chosen before. */
export const worksWithin = (machineId, root) => Boolean(root) && Boolean(store.getMachine(machineId)) && store.listMachineCopies({ machineId }).some((c) => c.kind === "folder" && insideThere(machineId, root, c.root, c.caseSensitive) && workIn(c.id));
export async function removeCopy(id, { force = false } = {}) {
  const copy = store.getMachineCopy(id);
  if (!copy || copy.state === "removed") throw new CodeError("NOT_FOUND", T("There is no such folder."), { status: 404 });
  const used = () => workIn(id) || (copy.kind === "copy" && worksWithin(copy.machineId, copy.root));
  const inUse = () => new CodeError("COPY_IN_USE", T("A chat works in this folder."));
  if (used()) throw inUse();
  // Its row is all that keeps the chat from beginning on this server: only another place takes that away (place.js).
  if (copy.about.begins && ["building", "error"].includes(copy.state) && store.getChat(copy.chatId)) throw new CodeError("COPY_IN_USE", T("A chat is to begin in this copy. Choose the place of that chat first."));
  if (copy.kind !== "copy") {
    const data = dataIn(copy);
    if (data.length && !force) throw new CodeError("NOT_FETCHED", T`This is only on ${nameOf(copy.machineId)} and would go with it: ${data.map((x) => x.name).join(", ")}`, { left: data });
    await services.leave(id);
    if (used()) throw inUse();
    removed(id); tell(id); return;
  }
  if (copy.state === "error") { await tidy(copy); removed(id); tell(id); return; }
  if (copy.state === "building") { await cancelCopy(id); tell(id); settle(copy.chatId); return; }
  const no = refusalOf(copy.machineId);
  if (no) throw no;
  if (!force) {
    const { left, more } = await leftIn(copy);
    if (left.length) throw new CodeError("NOT_FETCHED", T`This is only in the copy on ${nameOf(copy.machineId)} and would go with it: ${left.slice(0, 10).map((x) => x.name).join(", ")}${left.length > 10 || more ? " …" : ""}`, { left });
  }
  await inLine(id, async () => {
    if (used()) throw inUse(); // looking took a while
    const { left } = await operate(copy.machineId, "remove", { copyId: id });
    if (left.length) throw new CodeError("COPY_LEFT", T`Something of this copy is still there: ${left.map((x) => x.name).join(", ")}`, { left });
    removed(id);
  });
  tell(id);
  await tidy(store.getMachineCopy(id));
}

/** The databases of its services that have data there (data.js), by the name they have in the project. */
const dataIn = (copy) => store.machineDatabases(copy.id).map((name) => ({ kind: "data", name }));

/** What would be lost with it → { left:[{ kind:"file"|"worktree"|"repo"|"data"|"code", name, size? }], more } */
async function leftIn(copy) {
  let fetchedNow;
  try { fetchedNow = await fetchCode(copy.id, { all: true }); } catch (e) {
    if (wasAway(e) || e?.status === 404) throw e;
    return { left: [{ kind: "code", name: String(e?.message || e) }], more: false };
  }
  // A bundle counts only if this very fetch has seen it: an earlier one may be older, or gone with its chat.
  const news = new Set(fetchedNow.news.map((n) => n.repo));
  const left = fetchedNow.notes.filter((n) => ["new-repo", "gone", "broken"].includes(n.kind) && !news.has(n.repo)).map((n) => ({ kind: "repo", name: n.repo || "." }));
  left.push(...fetchedNow.notes.filter((n) => n.kind === "refused").map((n) => ({ kind: "code", name: [n.repo, n.path].filter(Boolean).join("/") })), ...fetchedNow.notes.filter((n) => n.kind === "worktree").map((n) => ({ kind: "worktree", name: n.path })));
  left.push(...dataIn(copy));
  const { copies } = machineRoots(copy.machineId);
  const r = await ask(everything(copy, copies), { do: "left", root: copy.root, known: copy.about.files || [] });
  return { left: [...left, ...r.left], more: r.more };
}

// ── For the routes ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const sizeOfCopy = async (copy) => (copy.kind === "copy" && copy.state === "ready" && machineOnline(copy.machineId)
  ? (await ask(everything(copy, machineRoots(copy.machineId).copies), { do: "size", root: copy.root })).size : null);
/** The files outside Git of a project, for the dialog → { files:[{ path, size, secret, chosen }], more, asked } */
export async function machineFiles(project) {
  const { extraFiles } = store.machineProject(project.id);
  await containerReady(instanceForProject(project.id));
  return { ...(await filesOutside({ inst: instanceForProject(project.id), root: project.path }, extraFiles)), asked: extraFiles !== null };
}
