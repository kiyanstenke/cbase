// A chat whose machine went away goes on on the server, and goes back when the machine is there again: for chats in a copy of their project whose `about.whenAway` is
// "server". Nobody asks for these two moves, so every choice of a person ends them. What moves is what moves anybody (place.js, copies.js, home.js); here is WHEN.
//
//   watchAway()                      server.js → ends it. SIGN_IN.of(account) → false: nobody is signed in to it on this server (tests answer for it)
//   awayAgain()                      server.js, behind the resumption of the turns: what the last server run had begun of a move is brought to its end
//   goesOnHere(chatId)               asked by gate.js for a turn that finds its machine away: does the chat go on here, now or later? Then the turn waits for that
//   onItsWay(chatId)                 also asked by gate.js: why its next turn waits a moment, because the chat is on its way, or ""
//   setWhenAway(copy, word)          "server" | "wait"; "wait" also ends what is under way: the chats stay where they are now
//   awayKnown(machineId)             the gateway said something new of it (routes.js `known`)
//   onTheMove(copyId)                is something being done with this copy at this moment?
//   awayOf(chat)                     → what the interface shows of it (routes.js), or null: no copy
//
// AT MOST ONE PLACE OF A COPY IS WORKED IN AT ANY TIME: its folder there, or the folder here its chats went on in (`about.away.folder`). As far as this server knows of a turn, that is: a
//   machine that is awake without a connection works on until its next contact, and what it did then is kept (code-again.js). What holds it up:
//   · ALL CHATS OF THE COPY LEAVE TOGETHER, one in the archive too, into ONE folder here, and all in that folder go back together. Two folders would be two lines of work nobody could
//     bring back into the one copy without mixing them. Only the child chat of a workflow has a fixed place: it waits as long as the others are here.
//   · A chat that is bound to the copy all the same while the others are here goes to them before its next turn (`onItsWay`, `join`).
//   · THE WAY BACK BEGINS WHEN ALL ARE QUIET in both places (`quiet`), those included that stay here. From that moment until the chats are bound there no turn begins in either (`closed`), and that
//     nobody works is asked again before every folder that changes (code-again.js `still`).
// AWAY  The machine has had no connection for `awayMinutes` (project, or CBASE_MACHINE_AWAY_MS), counted from the end of the last one or from the start of this
//   server, by a clock nobody sets, and one of the chats has something to do: a turn that stands there, or one that is to begin. Then: a folder here with the state fetched last,
//   the place of every chat, the end of the turns and agents there. The place changes in one go, and only if the machine is still away in that moment.
//   NOT AWAY is a machine whose agents a person has stopped, and one that may not be used any more: that is somebody's word, and the chat waits.
//   WHO STAYS  a chat with an open workflow (its steps are bound to the folder there), one whose provider has nobody signed in here, one whose state cannot be put into a
//   folder here. The history says so once. A usage limit here holds nobody: the turn waits for it like any other, or for the machine.
// THERE  the processes of the chats count as ended from the moment they leave. The first thing the service hears when it is back is that they end (channel.js `welcome`), and
//   nothing else of this begins before they are gone.
// BACK  The machine has been there for `backMinutes` without a break, and nobody works in the folder here. As long as one of several chats does, the others are answered here; the next turn of the
//   last one waits. Monitors are ended; what was not fetched is fetched; the copy there takes up the state of here (code-again.js), or a new one is made when it cannot. A connection
//   that breaks in the middle leaves the chats here, and the next one begins anew. ONLY WHAT STANDS IN THE FOLDER OF THE DEPARTURE GOES BACK: is it gone, the chats stay and say so.
// WHAT DOES NOT TRAVEL and was made here (ignored files, those left out, stashes) is named in the history and to the agent, never its content.
// THE WORD OF A PERSON or of an agent for one chat (another place, "server") stands with that chat (copies.js `endAway`), and holds until its machine is chosen again.
// NO PING-PONG  after MOST moves within WITHIN_MS the chats stay here, and the history says it. The way back stays open for who chooses the machine.
// WHAT STANDS IN THE ROW  `about.away` = { chats, lead, folder, since, instance, state: "going"|"here"|"back", began: what the folder here took up, given: what a way back that broke may have
//   put there, branches, beside: what lay beside Git then, left, branch, owed: { <chat>: what it has not heard yet }, stays, ended, often } from the moment the chats leave until they are back;
//   `about.moves`: when they left; `about.said`: what was said once.
import fs from "node:fs";
import path from "node:path";
import { inUiLanguage, T } from "../i18n.js";
import { claudeStatus, codexStatus, readAccount } from "../account/account-status.js";
import { accountFor, accountProvider } from "../providers/accounts.js";
import { providerForChat } from "../providers/index.js";
import { wakeChat } from "../projectbox/idle.js";
import { backgroundWork } from "../runs/background.js";
import { lastTaskList } from "../runs/compaction-attachments.js";
import { instanceForProject, machineCopyOf, switchAfterTurn } from "../runs/instance.js";
import { stopMonitor } from "../runs/monitors.js";
import { joinTree } from "../runs/own-worktree.js";
import { compacting, pendingRunInputs, running, stopRun, waitForRunEnd } from "../runs/state.js";
import { broadcast } from "../runtime/sse.js";
import * as store from "../store.js";
import { letGo, turnsAway } from "./adopt.js";
import { time } from "./backup.js";
import { endsThere, leftOverOf, machineOnline, machineRoots, onArrival, onChange, onDeparture } from "./channel.js";
import { codeAgain } from "./code-again.js";
import { placeThere, repoAt } from "./code-out.js";
import { CodeError, ask, wasAway } from "./code-way.js";
import { awayCopyOf, containerReady, endAway, endLeaving, fetchCode, goesAlong, homeOf, leavingOf, letWaysGo, namesOf, newCopy, withCopy, worksNow } from "./copies.js";
import { allowed, bind, endWorkOf, openWorkOf, refusalAt, scopeOf, setReturner, some, stayedOf, tellAgent } from "./place.js";

export const AWAY_MS = 5 * 60_000, BACK_MS = 2 * 60_000;
/** What stood against a move is asked again after this long: a sign-in, a merge or a workflow may be done with by then. */
export const AGAIN_MS = 5 * 60_000;
export const MOST = 3, WITHIN_MS = 6 * 3600_000;
/** So often the way back begins anew because something was saved in the folder here during it. After that the chats go, and it is named. */
export const LATE = 3;
const ORDER_MAX = 60_000, SAID_MAX = 4_000;
const fromEnvironment = (name, usual) => { const n = Number(process.env[name]); return Number.isFinite(n) && process.env[name] ? n : usual; };

let over = true;
const gone = new Map();      // machine → since when it has no connection, as this server run knows
const there = new Map();     // machine → { at }: this connection, and since when it stands
const plans = new Map();     // copy → ends its clock
const moving = new Set();    // copies on which something is being done now
export const onTheMove = (id) => moving.has(id);
const asked = new Set();     // chats whose turn is just finding its machine away
const wanting = new Set();   // copies whose machine is there long enough: their chats go back at the next moment nobody works
const closed = new Set();    // copies on whose folders, there and here, no turn begins now
/** Does no turn begin now in the places of this copy? */
export const isClosed = (id) => closed.has(id);
const telling = new Set();   // chats that have come here and have not heard of it yet: their next turn is to begin with that

const minutesOr = (n, ms) => (Number.isFinite(n) && n !== null ? n * 60_000 : ms);
const timesOf = ({ projectId }) => {
  const p = projectId ? store.machineProject(projectId) : {};
  return { away: minutesOr(p.awayMinutes, fromEnvironment("CBASE_MACHINE_AWAY_MS", AWAY_MS)), back: minutesOr(p.backMinutes, fromEnvironment("CBASE_MACHINE_BACK_MS", BACK_MS)) };
};
const nameOf = (copy) => store.getMachine(copy.machineId)?.name || copy.machineId;
/** One in the archive leaves with the others and has nothing to do: taken out again it works where they work. */
const chatsThere = (id) => store.chatsInMachineCopy(id).filter((c) => !pinned(c)).map((c) => store.getChat(c)).filter(Boolean);
const active = (chats) => chats.filter((c) => !c.archivedAt);
/** The child chat of a workflow works where its run began, whatever its row says. */
const pinned = (chatId) => Boolean(store.graphStartOfChild(chatId));
/** Everybody whose turn would run in the copy or in the folder here, also in the archive, also who stays. */
const everyone = (copy) => [...new Set([...store.chatsInMachineCopy(copy.id), ...(copy.about.away?.folder ? store.chatsInWorktree(copy.about.away.folder).filter((c) => (store.chatInstance(c) || null) === copy.about.away.instance) : [])])];
/** Work beside the turn that comes to its end by itself; its report belongs to a turn, which it may have where it is. */
const worksOn = (chatId) => backgroundWork(chatId).some((w) => w.kind !== "monitor");
/** Does somebody work in either place of this copy? `but`: this one is just asking whether its turn may begin. */
const busy = (copy, but = null) => worksNow(copy.id) || everyone(copy).some((c) => (c !== but && (running.has(c) || compacting.has(c))) || worksOn(c));
/** Nobody does, and nothing they had begun there is still being ended. */
const quiet = (copy) => !busy(copy) && !endsThere(copy.machineId, everyone(copy));
const setAbout = (id, fields) => { const { about } = store.getMachineCopy(id); store.changeMachineCopy(id, { about: { ...about, ...fields } }); };
const changeAway = (id, fields) => { const away = store.getMachineCopy(id)?.about.away; if (away) setAbout(id, { away: { ...away, ...fields } }); };
const told = (chats) => broadcast({ type: "machine_away", chats });
const line = (chatId, text) => { if (store.getChat(chatId)) store.addMessage(chatId, "hint", text); };
/** Said once, until the machine comes or goes. */
function sayOnce(id, chats, code, text) {
  if (store.getMachineCopy(id)?.about.said === code) return;
  setAbout(id, { said: code });
  for (const c of chats) line(c, text);
}

// ── Away ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The row of a copy whose chats may leave it by themselves while its machine is away, or null. */
function mayLeave(id) {
  const copy = store.getMachineCopy(id);
  if (copy?.kind !== "copy" || copy.state !== "ready" || copy.about.whenAway !== "server" || copy.about.away) return null;
  const machine = store.getMachine(copy.machineId);
  return machine && machine.state !== "stopped" && !machineOnline(machine.id) && allowed(machine, { projectId: copy.projectId, workspaceId: copy.workspaceId }) === "yes" ? copy : null;
}
const sinceOf = (copy) => gone.get(copy.machineId) ?? time.tick();
const dueIn = (copy) => sinceOf(copy) + timesOf(copy).away - time.tick();
const turnStandsThere = (chatId) => turnsAway().some((t) => t.chatId === chatId);
/** A turn there that is to go on: one somebody has stopped only waits for its end. */
const cutOffThere = (chatId) => turnStandsThere(chatId) && !store.getActiveRun(chatId)?.machineStop;
const hasToDo = ({ id, archivedAt }) => !archivedAt && ((asked.has(id) && running.has(id)) || cutOffThere(id) || store.getPendingResume(id)?.reason === "machine" || Boolean(pendingRunInputs.get(id)?.length));

function plan(id, ms, fn) {
  plans.get(id)?.();
  plans.delete(id);
  if (!over && ms !== null) plans.set(id, time.after(Math.max(0, ms), () => { plans.delete(id); void inUiLanguage(fn); }));
}
const planAway = (id) => { const copy = mayLeave(id); plan(id, copy ? dueIn(copy) : null, () => leave(id)); };

export function goesOnHere(chatId) {
  const chat = store.getChat(chatId);
  const copy = store.listMachineCopies().find((c) => chat?.instance === `machine-${c.id}`);
  if (over || !copy || !mayLeave(copy.id) || heldThere(copy, [chat])) return false;
  if (!asked.has(chatId)) told([chatId]);
  asked.add(chatId);
  if (!moving.has(copy.id) && !plans.has(copy.id)) planAway(copy.id); // its time is over already, only nobody had anything to do
  return true;
}

/** What binds these chats to the folder there → { code, text } or null */
function heldThere(copy, chats) {
  const flow = active(chats).find((c) => store.graphStartOfChild(c.id) || store.workflowOpenFor(c.id) || backgroundWork(c.id).some((w) => ["dynworkflow", "graphWorkflow"].includes(w.kind)));
  return flow ? { code: "workflow", text: T`${nameOf(copy)} is away. The chat waits for it, because a workflow is open that works there.` } : null;
}
async function cannotGoOn(copy, chats) {
  const held = heldThere(copy, chats);
  if (held) return held;
  for (const c of active(chats)) {
    const provider = providerForChat(c);
    if (await SIGN_IN.of(accountFor({ workspaceId: c.workspaceId, chatId: null, provider })) === false) return { code: `signin:${provider}`, text: T`${nameOf(copy)} is away. The chat waits for it, because nobody is signed in to its provider on the server.` };
  }
  return null;
}

async function leave(id) {
  if (moving.has(id) || !mayLeave(id)) return;
  if (!chatsThere(id).some(hasToDo)) { // the next that is to do something there asks (goesOnHere), but for a message behind a turn somebody has stopped
    if (chatsThere(id).some((c) => turnStandsThere(c.id))) plan(id, timesOf(store.getMachineCopy(id)).away, () => leave(id));
    return;
  }
  moving.add(id);
  try { await leaveNow(id); } catch (e) {
    console.error(`[machine] copy ${id}: its chats do not go on here: ${e?.message || e}`);
    if (mayLeave(id)) sayOnce(id, active(chatsThere(id)).map((c) => c.id), "failed", T`${nameOf(store.getMachineCopy(id))} is away. The chat waits for it, because its state could not be put into a folder here: ${String(e?.message || e).split("\n")[0].slice(0, 300)}`);
  } finally {
    moving.delete(id);
    if (mayLeave(id) && !plans.has(id)) plan(id, AGAIN_MS, () => leave(id));
  }
}
async function leaveNow(id) {
  for (;;) {
    const chats = chatsThere(id), copy = store.getMachineCopy(id);
    if (!chats.some(hasToDo)) return;
    const no = await cannotGoOn(copy, chats);
    if (no) { if (mayLeave(id)) sayOnce(id, active(chats).map((c) => c.id), no.code, no.text); return; }
    letWaysGo(id); // a fetch that waits for this machine would hold the line
    // A turn that is only beginning finds its machine away and waits; it is not cut off.
    const starting = () => mayLeave(id) && chats.some((c) => compacting.has(c.id) || (running.has(c.id) && !turnStandsThere(c.id)));
    await waitForRunEnd("", Infinity, starting);
    const lead = chats.find((c) => c.id === copy.chatId && !c.archivedAt) || active(chats)[0];
    const home = mayLeave(id) && await homeOf(id, lead, undefined, { always: { together: chats.map((c) => c.id) } });
    if (!mayLeave(id)) return; // it came back, or somebody chose
    if (!home?.dir) throw new Error(home?.left[0]?.reason || "the project here does not have the commits of the copy");
    const beside = await besideOf(store.getMachineCopy(id), home.dir).catch((e) => { console.warn(`[machine] copy ${id}: not looked at what lies beside Git: ${e?.message || e}`); return null; });
    if (!mayLeave(id)) return;
    const now = chatsThere(id);
    if (starting() || now.length !== chats.length || now.some((c, i) => c.id !== chats[i].id)) continue;
    // Nothing waits from here on: what is true now is true when they leave.
    depart(store.getMachineCopy(id), now, lead, home, beside);
    break;
  }
  await settle(id);
}

/** The folder the chats of this copy worked in here, for the programs that look at it. */
const hereOf = (copy, folder) => ({ inst: instanceForProject(copy.projectId, copy.fromInstance || undefined), cwd: folder });
const innerOf = (rels, rel) => rels.filter((x) => x !== rel && (rel === "" || x.startsWith(`${rel}/`))).map((x) => (rel ? x.slice(rel.length + 1) : x));
/** What lies beside Git in the folder here → { <repo>: { files: { path: mark }, more, stashes } } */
async function besideOf(copy, folder) {
  const here = hereOf(copy, folder), rels = copy.repos.map((e) => e.rel), all = {};
  for (const rel of rels) if (fs.existsSync(path.join(folder, ...rel.split("/"), ".git"))) all[rel] = await ask(here, { do: "beside", repo: repoAt(here, folder, rel).repo, inner: innerOf(rels, rel) });
  return all;
}
/** What was made here and does not travel → names. `there`: the copy, which may have the same files. `beside`: what lay here at the departure, null: nobody looked */
async function onlyHere(copy, folder, { beside: before, branches }, there = null) {
  const names = [];
  for (const [rel, now] of Object.entries(await besideOf(copy, folder))) {
    const old = before?.[rel] || { files: {}, stashes: [] };
    let files = Object.keys(now.files).filter((n) => now.files[n] !== old.files[n]);
    if (files.length && there) {
      const its = await ask(there, { do: "beside", repo: repoAt(there, copy.root, rel).repo, names: files }).catch((e) => { if (wasAway(e)) throw e; return { files: {} }; });
      files = files.filter((n) => its.files[n] !== now.files[n]);
    }
    names.push(...files.map((n) => ({ file: rel ? `${rel}/${n}` : n })), ...(now.more ? [{ more: rel || "." }] : []));
    // The stashes of a repository are those of all its working folders: of this one is what names its branch.
    const mine = [branches?.[rel], now.branch].filter(Boolean);
    names.push(...now.stashes.filter((x) => !old.stashes.some((o) => o.oid === x.oid) && (mine.some((b) => x.text.includes(` on ${b}:`) || x.text.startsWith(`On ${b}:`)) || x.text.includes("(no branch)"))).map((x) => ({ stash: x.text, repo: rel || "." })));
  }
  return names;
}
/** The same for the agent, and for a person in the language of the interface. */
const inWords = (names) => some(names.map((n) => n.file ?? (n.changed ? `what was saved in ${n.changed} at the last moment` : n.stash === undefined ? `more ignored files in ${n.more}` : `the stash ${JSON.stringify(n.stash)} of ${n.repo}`)));
const forThePerson = (names) => names.slice(0, 20).map((n) => n.file ?? (n.changed ? T`what was saved in ${n.changed} at the last moment` : n.stash === undefined ? T`more ignored files in ${n.more}` : T`the stash “${n.stash}”`)).join(", ") + (names.length > 20 ? T` and ${names.length - 20} more` : "");
/** What an agent whose session ends before this turn has to hear of it: the order, and what it had said since. The memory of OpenRouter is here and has both. */
function orderOf(chat) {
  const row = store.getActiveRun(chat.id);
  if (!row?.prompt) return "";
  if (providerForChat(chat) === "openrouter") return "";
  const said = store.messagesOf(chat.id, ["assistant"], { since: row.startedAt }).map((m) => m.text).join("\n\n");
  return `This is what you were working on; your memory may not have it:\n\n${row.prompt.slice(0, ORDER_MAX)}${said ? `\n\nAnd this is the last of what you had said meanwhile:\n\n${said.slice(-SAID_MAX)}` : ""}`;
}
const owedTo = (c) => { const turn = cutOffThere(c.id); return { turn, order: turn ? orderOf(c) : "", work: openWorkOf(c.id).map((w) => w.name) }; };
function depart(copy, chats, lead, home, beside) {
  const tree = store.chatWorktree(lead.id);
  const away = {
    chats: chats.map((c) => c.id), lead: lead.id, since: time.now(), state: "going", folder: home.dir, began: home.took, given: {}, beside,
    branches: Object.fromEntries(tree.repos.map((r) => [r.relPath || "", r.now || tree.branch])), left: home.left, branch: home.branch,
    owed: Object.fromEntries(chats.map((c) => [c.id, owedTo(c)])),
    // Somebody had asked for the server already: then it is no loan.
    stays: chats.filter((c) => leavingOf(copy, c.id)).map((c) => ({ chat: c.id, by: leavingOf(copy, c.id).by })), ended: [],
  };
  const moves = [...(copy.about.moves || []).filter((t) => Math.abs(time.now() - t) < WITHIN_MS), time.now()];
  store.changeMachineCopy(copy.id, { dirty: true });
  setAbout(copy.id, { away, moves, said: undefined });
  arriveHere(copy.id);
}
/** The chats of `about.away` are bound to the folder here, those of a server that ended in the middle of it too. */
function arriveHere(id) {
  const copy = store.getMachineCopy(id), { away } = copy.about;
  const tree = store.chatWorktree(away.lead);
  const order = [away.lead, ...away.chats.filter((c) => c !== away.lead)].map((c) => store.getChat(c)).filter((c) => c?.instance === `machine-${id}`);
  const ended = [];
  for (const chatId of Object.keys(away.owed)) telling.add(chatId);
  for (const c of order) {
    const services = bind(c.id, copy.fromInstance, null, { goesBack: true, line: T`${nameOf(copy)} is away. The chat goes on on the server, with the state that was fetched last, on the branch ${away.branch}.` });
    ended.push(...services);
    if (c.id !== away.lead && tree?.dir === away.folder) joinTree(tree, away.lead, c.id, away.chats);
    endLeaving(id, c.id);
    asked.delete(c.id);
  }
  changeAway(id, { state: "here", instance: copy.fromInstance || null, ended: [...away.ended, ...ended] });
  told(away.chats);
}

/** A chat that is bound to the copy although the others are here goes to them, before anything of it begins there. */
function join(id, chatId) {
  const { away } = store.getMachineCopy(id)?.about || {}, chat = store.getChat(chatId);
  if (over || !away || chat?.instance !== `machine-${id}`) { telling.delete(chatId); wakeSoon(chatId); return; }
  changeAway(id, { chats: [...new Set([...away.chats, chatId])], owed: { ...away.owed, [chatId]: owedTo(chat) } });
  arriveHere(id);
  void inUiLanguage(() => settle(id)).catch((e) => console.error(`[machine] copy ${id}: a chat that follows the others: ${e?.message || e}`));
}

/** The turns there are over for this server, and every chat hears where it is. Whatever of it a server that ended had not done is done by the next. */
async function settle(id) {
  const ids = Object.keys(store.getMachineCopy(id)?.about.away?.owed || {});
  try { await settleNow(id); } finally { for (const c of ids) if (telling.delete(c)) wakeSoon(c); }
}
async function settleNow(id) {
  const { away, ...about } = store.getMachineCopy(id)?.about || {};
  if (!away) return;
  const lacks = await lackingHere(store.getMachineCopy(id)).catch(() => []);
  for (const chatId of Object.keys(away.owed)) {
    const chat = store.getChat(chatId);
    if (chat) {
      // Told in the row before anything ends: a crash repeats an end, never a turn.
      if (store.getActiveRun(chatId)?.machineCopy === id) { stopRun(chatId); letGo(chatId); }
      await endWorkOf(chat);
      await waitForRunEnd(chatId, Infinity, () => running.has(chatId) && store.getActiveRun(chatId)?.machineCopy === id);
    }
    const now = store.getMachineCopy(id)?.about.away, { [chatId]: its, ...owed } = now?.owed || {};
    if (!its) continue;
    switchAfterTurn(chatId); // it is told here, and better
    changeAway(id, { owed });
    if (chat && (store.getChat(chatId)?.instance || null) === now.instance) tellGone(store.getMachineCopy(id), { ...about, away: now }, chatId, its, lacks);
  }
  // Once: from here on the word stands with the chat, and a newer one of the person is not taken back by the next server.
  for (const { chat, by } of store.getMachineCopy(id)?.about.away?.stays || []) endAway(id, chat, by);
  changeAway(id, { stays: [] });
}
function tellGone(copy, { missed = [], away }, chatId, { turn, order, work }, lacks) {
  const at = copy.fetchedAt ? `that was fetched on ${new Date(copy.fetchedAt).toISOString()}` : "that went there when the copy was made";
  const open = missed.filter((n) => n.kind === "unfinished").map((n) => n.reason);
  const carried = [
    `You work in ${away.folder}, on the branch ${away.branch}, with the state of the copy there ${at}: its commits, and its open changes open again. What was done there later may be missing: look before you rely on it.`,
    turn ? "Your last turn there was cut off." : "",
    open.length ? `A ${open[0]} was not finished there: its files are here as they were, conflicts included, but git here does not know of it.` : "",
    away.left?.length ? `Not brought here: ${some(away.left.map((x) => `${x.repo || "the project"} (${x.reason})`))}.` : "",
    `${stayedOf({ notes: missed }).replace(/^; /, "Known to be only there: ").replace("this stayed on the machine: ", "")}`,
    work.length ? `Ended with the move: ${some(work)}.` : "",
    "Installed packages, builds and ignored files of the machine are not here.",
    lacks.length ? `The machine reported these, and this place does not have them: ${some(lacks)}.` : "",
    "What can only be done there you do not work around: put it on your task list (cbase_task_list) as an open entry, and on the agenda if the human should know. When the machine is back, this chat goes back there with your commits and open changes, and you are woken for it.",
  ].filter(Boolean).join(" ");
  telling.delete(chatId);
  const waits = Boolean(store.getPendingResume(chatId)) || Boolean(pendingRunInputs.get(chatId)?.length);
  tellAgent(chatId, copy.fromInstance, { from: `machine-${copy.id}`, wake: turn && !waits, carried, by: "away", ended: away.ended, order });
  wakeSoon(chatId);
}

// What the machine reported and this place lacks. The names are the machine's own: nothing here knows what any of them is good for.
const ALWAYS_HERE = new Set(["terminal", "browser"]), OF_THE_PERSON = new Set(["confirm", "notify", "awake", "hardware-key"]);
async function lackingHere(copy) {
  const { can = [], checks = {} } = store.getMachine(copy.machineId) || {};
  const inst = instanceForProject(copy.projectId, copy.fromInstance || undefined);
  const programs = [...(checks.tools || []), ...(checks.project?.programs || [])].filter((t) => t.found && /^[\w.+-]+$/.test(t.name)).map((t) => t.name);
  const absent = new Set(programs.length ? (await ask({ inst, cwd: store.getProject(copy.projectId).path }, { do: "lacks", names: [...new Set(programs)] })).names : []);
  return [...new Set([...can.filter((c) => !ALWAYS_HERE.has(c) && !OF_THE_PERSON.has(c) && !(c === "docker" && inst)), ...programs.filter((p) => absent.has(p) && !(p === "docker" && inst))])];
}

// ── Back ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Why the turn of this chat does not begin now → { text }: it waits; { error }: it ends with that; or null */
export function onItsWay(chatId) {
  if (over) return null;
  const comes = { text: T("The chat is moving to the server. It goes on there in a moment.") };
  if (telling.has(chatId)) return comes;
  const bound = machineCopyOf(store.chatInstance(chatId) || "");
  const copy = bound === null ? awayCopyOf(chatId, { anyway: true }) : store.getMachineCopy(bound);
  if (!copy) return null;
  const goes = { text: T`The chat is going back to ${nameOf(copy)}. It goes on there.` };
  if (closed.has(copy.id)) return bound !== null || goesBack(copy, store.getChat(chatId)) ? goes : { text: T`The other chats of this folder are going back to ${nameOf(copy)}. This one goes on in a moment.` };
  if (!copy.about.away) return null;
  if (bound !== null) {
    if (pinned(chatId)) return { text: T`The other chats of this copy work on the server until ${nameOf(copy)} is back. This one waits for them.` };
    telling.add(chatId);
    queueMicrotask(() => join(copy.id, chatId));
    return comes;
  }
  if (!goesBack(copy, store.getChat(chatId))) return null;
  // Never what a chat without a folder of its own works in: the project folder of the person.
  if (!fs.existsSync(copy.about.away.folder)) return { error: T`The folder this chat worked in on the server is gone. Choose the place of this chat: ${nameOf(copy)}, or the server to go on in the project folder.` };
  // It is the last one: what it waits for is its machine, not itself.
  if (wanting.has(copy.id) && !busy(copy, chatId)) { close(copy.id); return goes; }
  return null;
}
/** From here on no turn begins in either place of this copy, until `open`. */
function close(id) { closed.add(id); told(everyone(store.getMachineCopy(id))); }

/** Is this chat here only until its machine is back? Whoever was put elsewhere, or is to stay, is not; one that began in the folder here is. */
const goesBack = ({ projectId, about: { away } }, c) => Boolean(away) && goesAlong(c, { projectId, instance: away.instance });
function group(copy) {
  const { away } = copy.about;
  const mine = away.chats.map((c) => store.getChat(c)).filter((c) => goesBack(copy, c));
  return mine.length ? [...mine, ...store.chatsInWorktree(away.folder).filter((c) => !away.chats.includes(c)).map((c) => store.getChat(c)).filter((c) => goesBack(copy, c))] : [];
}
const planBack = (id, ms = null) => {
  const copy = store.getMachineCopy(id);
  if (!copy?.about.away || !machineOnline(copy.machineId)) { plan(id, null); return; }
  plan(id, ms ?? (there.get(copy.machineId)?.at ?? time.tick()) + timesOf(copy).back - time.tick(), () => comeBack(id));
};

async function comeBack(id, { chosen = false } = {}) {
  if (chosen && store.getMachineCopy(id)?.about.away?.paused) changeAway(id, { paused: undefined });
  if (moving.has(id) || wanting.has(id)) return;
  const copy = store.getMachineCopy(id);
  if (copy?.state !== "ready" || copy.about.away?.state !== "here" || copy.about.away.paused || !machineOnline(copy.machineId)) return;
  const chats = group(copy);
  if (!chats.length) { endAway(id); return; }
  if (!active(chats).length) { planBack(id, AGAIN_MS); return; } // all are in the archive: taken out again, they go
  if (!chosen && (copy.about.moves || []).filter((t) => Math.abs(time.now() - t) < WITHIN_MS).length >= MOST) {
    changeAway(id, { paused: true }); // the way into the copy they come from stays open
    for (const c of active(chats)) line(c.id, T`The connection to ${nameOf(copy)} came and went several times. The chat stays on the server. Choose ${nameOf(copy)} at the place of the chat to go back into its copy there.`);
    told(chats.map((c) => c.id));
    return;
  }
  const no = cannotGoBack(copy, chats);
  if (no) { sayOnce(id, active(chats).map((c) => c.id), no.code, T`${nameOf(copy)} is connected again, but the chat stays on the server: ${no.text}`); planBack(id, AGAIN_MS); return; }
  const link = there.get(copy.machineId), held = new Set();
  const goes = () => {
    const c = store.getMachineCopy(id);
    return !over && there.get(copy.machineId) === link && machineOnline(copy.machineId) && c?.state === "ready" && c.about.away?.state === "here" && !c.about.away.paused && group(c).length ? c : null;
  };
  wanting.add(id);
  try {
    while (goes() && !closed.has(id)) { if (quiet(goes())) close(id); else await waitForRunEnd("", Infinity, () => goes() && !closed.has(id) && !quiet(goes())); }
    if (!goes()) return;
    moving.add(id);
    for (const c of everyone(goes())) held.add(c);
    await backNow(id, goes);
  } catch (e) {
    if (!wasAway(e) && store.getMachineCopy(id)?.about.away) {
      console.warn(`[machine] copy ${id}: its chats do not go back: ${e?.message || e}`);
      sayOnce(id, active(group(store.getMachineCopy(id))).map((c) => c.id), `back:${e?.code || "failed"}`, T`${nameOf(copy)} is connected again, but the chat stays on the server: ${String(e?.message || e).split("\n")[0].slice(0, 300)}`);
    }
  } finally {
    const same = there.get(copy.machineId) === link;
    moving.delete(id); wanting.delete(id);
    if (closed.delete(id) && !over) { for (const c of everyone(store.getMachineCopy(id) || copy)) held.add(c); told([...held]); for (const c of held) wakeSoon(c); }
    if (!plans.has(id)) planBack(id, same ? AGAIN_MS : null); // nothing, unless they are still here
  }
}
const wakeSoon = (chatId) => queueMicrotask(() => { if (!over && !running.has(chatId)) wakeChat(chatId, time.now()); });
function cannotGoBack(copy, chats) {
  if (!fs.existsSync(copy.about.away.folder)) return { code: "folder", text: T("the folder it worked in is gone, and nothing else goes there in its stead.") };
  const no = refusalAt(copy.machineId, scopeOf({ chat: chats[0] }));
  if (no) return { code: no.code, text: no.message };
  const cli = store.getMachine(copy.machineId).checks?.cli || {};
  if (active(chats).some((c) => cli[providerForChat(c)]?.signedIn === false)) return { code: "MACHINE_SIGNIN", text: T("nobody is signed in there any more.") };
  if (chats.some((c) => leftOverOf(copy.machineId, c.id))) return { code: "MACHINE_LEFTOVER", text: T("something an earlier turn started may still be running there.") };
  return null;
}

const BUSY = new Error("somebody works in one of the two places");
/** The way back itself; the copy is closed. `goes()`: its row as long as nothing speaks against it. */
async function backNow(id, goes) {
  for (let looked = 0, late = 0; ;) {
    // First of all what these chats had running there: it was told to end with the first word of this server, and nothing is looked at before it has.
    await waitForRunEnd("", Infinity, () => goes() && !quiet(goes()));
    if (!goes()) return;
    store.changeMachineCopy(id, { dirty: true }); // what stood there before, somebody may have changed since
    const came = await fetchCode(id);
    if (!goes()) return;
    const { away } = goes().about, before = goes().repos;
    const still = () => { if (!goes()) throw new CodeError("ABORTED", "its chats do not go back now"); if (!quiet(goes())) throw BUSY; };
    still();
    let done;
    try {
      done = await withCopy(id, async (row, signal) => {
        const { inst } = hereOf(row, away.folder);
        await containerReady(inst, signal);
        const copies = machineRoots(row.machineId).copies, machine = store.getMachine(row.machineId);
        const result = await codeAgain({
          copy: row, machine, copies, source: { inst, root: away.folder, own: true }, branches: away.branches, began: away.began, given: away.given, still, signal,
          onWay: (states) => changeAway(id, { given: Object.fromEntries([...new Set([...Object.keys(away.given), ...Object.keys(states)])].map((rel) => [rel, [...(away.given[rel] || []), ...(states[rel] ? [states[rel]] : [])].slice(-20)])) }),
          onKept: (kept) => { if (kept.length) changeAway(id, { kept: [...(store.getMachineCopy(id).about.away.kept || []).filter((k) => !kept.some((x) => x.repo === k.repo && x.branch === k.branch)), ...kept] }); },
        });
        if (result.state !== "done") return result;
        const names = await onlyHere(row, away.folder, away, { ...placeThere(machine, { copyId: row.id, workspaceId: row.workspaceId, projectId: row.projectId }, copies), signal });
        // Nobody works here, but a person may have saved a file meanwhile.
        const last = await ask({ inst, cwd: away.folder, signal }, { do: "look", root: away.folder, worktrees: true });
        const changed = last.repos.filter((r) => result.stood[r.rel]?.head !== r.head || (result.stood[r.rel]?.open || null) !== (r.open.commit || null)).map((r) => r.rel);
        // A file git could not read counts as open work nobody has seen.
        const unread = last.repos.flatMap((r) => r.leftOut.filter((x) => x.reason === "unreadable").map((x) => (r.rel ? `${r.rel}/${x.path}` : x.path))).filter((f) => !names.some((n) => n.file === f));
        return { ...result, names: [...names, ...unread.map((file) => ({ file })), ...changed.map((rel) => ({ changed: rel || "." }))], late: changed.length + unread.length > 0 };
      });
    } catch (e) { if (e === BUSY) continue; throw e; }
    if (!goes()) return;
    if (!quiet(goes())) continue;
    if (done.state === "unfit" && done.reason === "changed" && !looked++) continue; // since the fetch: once more, with what stands there now
    if (done.late && late++ < LATE) continue;
    // Nothing waits from here on.
    if (done.state === "unfit") { anew(goes(), group(goes()), done); return; }
    for (const c of store.chatsInWorktree(away.folder)) { const tree = store.chatWorktree(c); store.setChatWorktree(c, { ...tree, stood: { copyId: id, repos: { ...(tree.stood?.copyId === id ? tree.stood.repos : {}), ...done.stood } } }); }
    const copy = goes(), now = copy.about.away;
    // What had happened there beside what the chats knew here, and is in what they go on with.
    const unseen = before.some((e) => { const known = [away.began[e.rel], ...(away.given[e.rel] || [])]; return known[0] && !known.some((x) => x.head === e.head && (x.open || null) === (e.open || null)); });
    store.changeMachineCopy(id, { repos: done.repos, about: { ...copy.about, away: { ...now, state: "back", back: {
      chats: group(copy).map((c) => c.id), sent: done.sent, stayed: done.stayed, names: done.names, unseen, here: namesOf(came.branches.filter((b) => b.state !== "same")),
    } } } });
    arriveThere(id);
    return;
  }
}

/** Its old copy cannot take the state: a new one is made like for anybody who goes there, and all of them go into it. The old one stays with what is in it. */
function anew(copy, chats, { reason, repo }) {
  console.log(`[machine] copy ${copy.id} cannot take the state of here (${repo || "."}: ${reason}): a new one is made`);
  const { whenAway, moves, away } = copy.about, lead = active(chats).find((c) => c.id === away.lead) || active(chats)[0];
  if (!lead) { changeAway(copy.id, { paused: true }); return; } // all of them are in the archive: nobody needs a new copy now
  endAway(copy.id);
  const fresh = newCopy(store.getChat(lead.id), copy.machineId, { by: "back", endWork: true, wake: chats.some(leftSomething), with: chats.filter((c) => c.id !== lead.id).map((c) => c.id), folder: away.folder });
  setAbout(fresh.id, { whenAway, moves });
  for (const c of active(chats)) line(c.id, T`${nameOf(copy)} is connected again. The copy there could not take the state of here, so a new one is made; the old one stays as it is.`);
}
/** Did the agent leave something open on its task list? Then it is woken there. */
const leftSomething = ({ id, archivedAt }) => !archivedAt && (lastTaskList(store.messagesOf(id, ["tool", "tool_result"], { after: store.newestMessage(id, ["clear"])?.id })) || []).some((t) => t.status !== "completed");

/** The chats of `away.back` are bound to the copy, one after the other; each leaves that list when it has heard of it. A server that ended in the middle goes on here. */
function arriveThere(id) {
  const { back } = store.getMachineCopy(id).about.away, instance = `machine-${id}`;
  for (const chatId of back.chats) {
    const copy = store.getMachineCopy(id), { away } = copy.about, { [chatId]: _, ...owed } = away.owed || {};
    const c = store.getChat(chatId);
    const rest = () => changeAway(id, { owed, back: { ...back, chats: store.getMachineCopy(id).about.away.back.chats.filter((x) => x !== chatId) } });
    if (!c || (c.instance !== instance && !goesBack(copy, c))) { rest(); continue; }
    const kept = (away.kept || []).map((k) => `${k.branch}${k.repo ? ` (in ${k.repo})` : ""}`);
    const why = (k) => `${k.branch}${k.repo ? ` (in ${k.repo})` : ""}: ${k.open ? "open changes" : "commits"} ${k.seen ? "this chat went on without" : "the server had never seen"}`;
    const monitors = backgroundWork(chatId).filter((w) => w.kind === "monitor");
    for (const m of monitors) stopMonitor(chatId, m.taskId, { through: "human" });
    const wake = leftSomething(c) && !store.getPendingResume(chatId) && !pendingRunInputs.get(chatId)?.length;
    const text = [
      T`${nameOf(copy)} is connected again. The chat goes on there, with its commits and open changes.`,
      kept.length ? T`What was in the copy and is not in what the chat goes on with stands beside it: ${kept.join("; ")}.` : "",
      back.names.length ? T`Made on the server and not brought along: ${forThePerson(back.names)}. It is still in ${away.folder}.` : "",
    ].filter(Boolean).join(" ");
    if (c.instance !== instance) bind(chatId, instance, null, { goesBack: true, line: text });
    const carried = [
      `This is the copy you worked in before, with its installed packages, ignored files and data as they were. ${back.sent ? "Your commits and open changes from the server are in it" : "Nothing was changed on the server, so it is as it was"}.`,
      kept.length ? `Work of this copy that is not in yours is not mixed into it; it stands here on branches of its own: ${some(away.kept.map(why))}${back.here ? `. In the project on the server the states that were fetched stand as ${back.here}` : ""}. Look whether you need it.` : back.unseen ? "It may hold work of your cut off turn that you did not know of on the server: look at its state first." : "",
      back.stayed.length ? `Not brought here: ${some(back.stayed.map((s) => `${s.repo || "the project"} (${s.reason})`))}.` : "",
      back.names.length ? `Made on the server, outside what Git carries, and not here: ${inWords(back.names)}. It is still in ${away.folder} on the server; make it anew here if you need it.` : "",
      monitors.length ? `Ended with the move: ${some(monitors.map((m) => m.name || m.taskId))}.` : "",
      away.ended?.length ? `These services ran here before and do not any more: ${some(away.ended)}.` : "",
      "Take up what you had left for this place.",
    ].filter(Boolean).join(" ");
    tellAgent(chatId, instance, { from: away.instance, wake, carried, by: "back", ended: [] });
    rest();
    wakeSoon(chatId);
  }
  const { chats } = store.getMachineCopy(id).about.away;
  setAbout(id, { away: undefined, said: undefined });
  told(chats);
}

// ── The choice, and what is shown ─────────────────────────────────────────────────────────────────────────────────────────
export function setWhenAway(copy, word) {
  setAbout(copy.id, { whenAway: word === "server" ? word : undefined, said: undefined });
  if (word !== "server") { plan(copy.id, null); endAway(copy.id); } else planAway(copy.id);
  told(store.chatsInMachineCopy(copy.id));
}
const copyOfChat = (chat) => store.listMachineCopies().find((c) => c.kind === "copy" && c.state === "ready" && `machine-${c.id}` === chat.instance) || awayCopyOf(chat.id);
export { copyOfChat as awayChoiceOf };
/** When this chat, whose machine is away, goes on on the server, by the clock of the wall; null: it does not, or it has nothing to do. */
const goesAt = (copy, chat) => (!over && mayLeave(copy.id) && hasToDo(chat) && !heldThere(copy, chatsThere(copy.id)) && !copy.about.said ? time.now() + Math.max(0, dueIn(copy)) : null);
export function awayOf(chat) {
  const copy = copyOfChat(chat);
  if (!copy) return null;
  const { away, whenAway } = copy.about, connected = machineOnline(copy.machineId), { away: awayMs, back } = timesOf(copy);
  return {
    copyId: copy.id, machine: { id: copy.machineId, name: nameOf(copy), connected }, whenAway: whenAway === "server" ? whenAway : "wait", awayMinutes: awayMs / 60_000, backMinutes: back / 60_000,
    onServerSince: away ? away.since : null, goingBack: Boolean(away) && closed.has(copy.id), paused: Boolean(away?.paused), goesAt: goesAt(copy, chat),
  };
}

// ── When it is asked ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const SIGN_IN = { of: async (account) => {
  const provider = accountProvider(account);
  if (provider === "claude") { const s = await claudeStatus(account); return s.status === null ? null : s.connected; } // a CLI that says nothing says nothing against it
  return (provider === "codex" ? await codexStatus(account) : await readAccount(account)).connected;
} };
const copiesAt = (machineId) => store.listMachineCopies({ machineId }).filter((c) => c.kind === "copy" && c.state === "ready");

const steady = (machineId) => { for (const c of copiesAt(machineId)) if (c.about.away) planBack(c.id); };
/** Somebody has allowed or taken back something, or started its agents again. */
export function awayKnown(machineId) { if (over) return; if (machineOnline(machineId)) steady(machineId); else for (const c of copiesAt(machineId)) planAway(c.id); }

export function awayAgain() {
  for (const copy of store.listMachineCopies()) {
    if (!copy.about.away) continue;
    if (copy.about.away.state === "back") { inUiLanguage(() => arriveThere(copy.id)); continue; }
    if (copy.about.away.state === "going") arriveHere(copy.id);
    void inUiLanguage(() => settle(copy.id)).catch((e) => console.error(`[machine] copy ${copy.id}: a move of the last server run:`, e?.message || e));
    planBack(copy.id);
  }
}

export function watchAway() {
  over = false;
  for (const m of store.listMachines()) if (!machineOnline(m.id)) gone.set(m.id, time.tick());
  for (const copy of store.listMachineCopies()) planAway(copy.id);
  setReturner((copy) => { void inUiLanguage(() => comeBack(copy.id, { chosen: true })); });
  const offs = [
    onArrival((id) => {
      gone.delete(id); there.set(id, { at: time.tick() });
      for (const c of copiesAt(id)) { plan(c.id, null); if (c.about.said) setAbout(c.id, { said: undefined }); for (const chatId of store.chatsInMachineCopy(c.id)) asked.delete(chatId); }
      steady(id);
    }),
    onDeparture((id) => {
      there.delete(id);
      if (!gone.has(id)) gone.set(id, time.tick());
      for (const c of copiesAt(id)) { if (c.about.said) setAbout(c.id, { said: undefined }); if (c.about.away) { plan(c.id, null); letWaysGo(c.id); } else planAway(c.id); }
    }),
    onChange((id) => { if (machineOnline(id)) steady(id); }),
  ];
  return () => {
    over = true;
    for (const off of offs) off();
    for (const end of plans.values()) end();
    for (const m of [plans, gone, there, moving, asked, telling, wanting, closed]) m.clear();
    setReturner(null);
  };
}
