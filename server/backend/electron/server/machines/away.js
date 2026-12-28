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
// THE CHOICE BELONGS TO THE FOLDER, not to one chat. Several chats can work in one copy (a parent and its children do): they leave together, into ONE folder here, and go back
// together. Two folders here would be two lines of work that nobody could bring back into the one copy without mixing them; and a child left behind there
// would stand still until the machine is back, while its parent waits for it here.
//
// AWAY  The machine has had no connection for `awayMinutes` (project, or CBASE_MACHINE_AWAY_MS), counted from the end of the last one or from the start of this
//   server, and one of the chats has something to do: a turn that stands there, or one that is to begin. Then: the folder here with the state fetched last,
//   the place of every chat, the end of the turns and agents there. The place changes in one go, and only if the machine is still away in that moment.
//   NOT AWAY is a machine whose agents a person has stopped, and one that may not be used any more: that is somebody's word, and the chat waits.
//   WHO STAYS  a chat with an open workflow (its steps are bound to the folder there), one whose provider has nobody signed in here, one whose state cannot be put into a
//   folder here. The history says so once. A usage limit here holds nobody: the turn waits for it like any other, or for the machine.
// THERE  the processes of the chats count as ended from the moment they leave. The first thing the service hears when it is back is that they end (channel.js `welcome`), and
//   nothing else of this begins before they are gone. As long as the machine is without a connection but awake, they may work on: their work is what `kept` is for.
// BACK  The machine has been there for `backMinutes` without a break. The next turn waits (`onItsWay`), the running one and its agents end by themselves, monitors
//   are ended; what was not fetched is fetched; the copy there takes up the state of here (code-again.js), or a new one is made when it cannot. A connection that breaks in the middle
//   leaves the chats here, and the next one begins anew.
// NO PING-PONG  after MOST moves within WITHIN_MS the chats stay here, and the history says it.
// WHAT STANDS IN THE ROW  `about.away` = { chats, lead, since, instance, state: "going"|"here", from, began, left, branch, owed: { <chat>: what it has not heard yet }, stays, ended }
//   from the moment the chats leave until they are back; `about.moves`: when they left; `about.said`: what was said once.
import { inUiLanguage, T } from "../i18n.js";
import { claudeStatus, codexStatus, readAccount } from "../account/account-status.js";
import { accountFor, accountProvider } from "../providers/accounts.js";
import { providerForChat } from "../providers/index.js";
import { wakeChat } from "../projectbox/idle.js";
import { backgroundWork } from "../runs/background.js";
import { lastTaskList } from "../runs/compaction-attachments.js";
import { instanceForProject, switchAfterTurn } from "../runs/instance.js";
import { stopMonitor } from "../runs/monitors.js";
import { ownTree, shareTree } from "../runs/own-worktree.js";
import { compacting, pendingRunInputs, running, stopRun, waitForRunEnd } from "../runs/state.js";
import { broadcast } from "../runtime/sse.js";
import * as store from "../store.js";
import { letGo, turnsAway } from "./adopt.js";
import { time } from "./backup.js";
import { endsThere, leftOverOf, machineOnline, machineRoots, onArrival, onChange, onDeparture } from "./channel.js";
import { codeAgain } from "./code-again.js";
import { ask, wasAway } from "./code-way.js";
import { awayCopyOf, endAway, endLeaving, fetchCode, homeOf, leavingOf, letWaysGo, namesOf, newCopy, sourceOf, withCopy } from "./copies.js";
import { lastKnown } from "./home.js";
import { allowed, bind, endWorkOf, openWorkOf, refusalAt, scopeOf, setReturner, some, stayedOf, tellAgent } from "./place.js";

export const AWAY_MS = 5 * 60_000, BACK_MS = 2 * 60_000;
/** What stood against a move is asked again after this long: a sign-in, a merge or a workflow may be done with by then. */
export const AGAIN_MS = 5 * 60_000;
export const MOST = 3, WITHIN_MS = 6 * 3600_000;
const ORDER_MAX = 60_000, SAID_MAX = 4_000;
const fromEnvironment = (name, usual) => { const n = Number(process.env[name]); return Number.isFinite(n) && process.env[name] ? n : usual; };

let over = true;
const gone = new Map();      // machine → since when it has no connection, as this server run knows
const there = new Map();     // machine → { at }: this connection, and since when it stands
const plans = new Map();     // copy → ends its clock
const moving = new Set();    // copies on which something is being done now
export const onTheMove = (id) => moving.has(id);
const asked = new Set();     // chats whose turn is just finding its machine away
const telling = new Set();   // chats that have come here and have not heard of it yet: their next turn is to begin with that
const returning = new Map(); // chat → the name of the machine it is on its way to

const minutesOr = (n, ms) => (Number.isFinite(n) && n !== null ? n * 60_000 : ms);
const timesOf = ({ projectId }) => {
  const p = projectId ? store.machineProject(projectId) : {};
  return { away: minutesOr(p.awayMinutes, fromEnvironment("CBASE_MACHINE_AWAY_MS", AWAY_MS)), back: minutesOr(p.backMinutes, fromEnvironment("CBASE_MACHINE_BACK_MS", BACK_MS)) };
};
const nameOf = (copy) => store.getMachine(copy.machineId)?.name || copy.machineId;
const chatsThere = (id) => store.chatsInMachineCopy(id).map((c) => store.getChat(c)).filter((c) => c && !c.archivedAt);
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
const sinceOf = (copy) => gone.get(copy.machineId) ?? time.now();
const dueIn = (copy) => sinceOf(copy) + timesOf(copy).away - time.now();
const turnStandsThere = (chatId) => turnsAway().some((t) => t.chatId === chatId);
/** A turn there that is to go on: one somebody has stopped only waits for its end. */
const cutOffThere = (chatId) => turnStandsThere(chatId) && !store.getActiveRun(chatId)?.machineStop;
const hasToDo = ({ id }) => (asked.has(id) && running.has(id)) || cutOffThere(id) || store.getPendingResume(id)?.reason === "machine" || Boolean(pendingRunInputs.get(id)?.length);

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
  asked.add(chatId);
  if (!moving.has(copy.id) && !plans.has(copy.id)) planAway(copy.id); // its time is over already, only nobody had anything to do
  return true;
}

/** What binds these chats to the folder there → { code, text } or null */
function heldThere(copy, chats) {
  const flow = chats.find((c) => store.graphStartOfChild(c.id) || store.workflowOpenFor(c.id) || backgroundWork(c.id).some((w) => ["dynworkflow", "graphWorkflow"].includes(w.kind)));
  return flow ? { code: "workflow", text: T`${nameOf(copy)} is away. The chat waits for it, because a workflow is open that works there.` } : null;
}
async function cannotGoOn(copy, chats) {
  const held = heldThere(copy, chats);
  if (held) return held;
  for (const c of chats) {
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
    if (mayLeave(id)) sayOnce(id, chatsThere(id).map((c) => c.id), "failed", T`${nameOf(store.getMachineCopy(id))} is away. The chat waits for it, because its state could not be put into a folder here: ${String(e?.message || e).split("\n")[0].slice(0, 300)}`);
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
    if (no) { if (mayLeave(id)) sayOnce(id, chats.map((c) => c.id), no.code, no.text); return; }
    letWaysGo(id); // a fetch that waits for this machine would hold the line
    // A turn that is only beginning finds its machine away and waits; it is not cut off.
    const starting = () => mayLeave(id) && chats.some((c) => compacting.has(c.id) || (running.has(c.id) && !turnStandsThere(c.id)));
    await waitForRunEnd("", Infinity, starting);
    const lead = chats.find((c) => c.id === copy.chatId) || chats[0];
    const home = mayLeave(id) && await homeOf(id, lead, undefined, { always: true });
    if (!mayLeave(id)) return; // it came back, or somebody chose
    if (!home?.dir) throw new Error(home?.left[0]?.reason || "the project here does not have the commits of the copy");
    const now = chatsThere(id);
    if (starting() || now.length !== chats.length || now.some((c, i) => c.id !== chats[i].id)) continue;
    // Nothing waits from here on: what is true now is true when they leave.
    depart(store.getMachineCopy(id), now, lead, home);
    break;
  }
  await settle(id);
}

const statesOf = (copy) => Object.fromEntries(copy.repos.filter((e) => !e.bundle).map((e) => [e.rel, lastKnown(e)]));
/** What an agent whose session ends before this turn has to hear of it: the order, and what it had said since. The memory of OpenRouter is here and has both. */
function orderOf(chat) {
  const row = store.getActiveRun(chat.id);
  if (!row?.prompt) return "";
  if (providerForChat(chat) === "openrouter") return "";
  const said = store.listMessages(chat.id).filter((m) => m.role === "assistant" && m.ts >= row.startedAt).map((m) => m.text).join("\n\n");
  return `This is what you were working on; your memory may not have it:\n\n${row.prompt.slice(0, ORDER_MAX)}${said ? `\n\nAnd this is the last of what you had said meanwhile:\n\n${said.slice(-SAID_MAX)}` : ""}`;
}
function depart(copy, chats, lead, home) {
  const away = {
    chats: chats.map((c) => c.id), lead: lead.id, since: time.now(), state: "going", from: statesOf(copy), began: store.chatWorktree(lead.id)?.stood?.repos || {}, left: home.left, branch: home.branch,
    owed: Object.fromEntries(chats.map((c) => [c.id, { turn: cutOffThere(c.id), order: cutOffThere(c.id) ? orderOf(c) : "", work: openWorkOf(c.id).map((w) => w.name) }])),
    // Somebody had asked for the server already: then it is no loan.
    stays: chats.filter((c) => leavingOf(copy, c.id)).map((c) => c.id), ended: [],
  };
  const moves = [...(copy.about.moves || []).filter((t) => time.now() - t < WITHIN_MS), time.now()];
  store.changeMachineCopy(copy.id, { dirty: true });
  setAbout(copy.id, { away, moves, said: undefined });
  arriveHere(copy.id);
}
/** The chats of `about.away` are bound to the folder here, those of a server that ended in the middle of it too. */
function arriveHere(id) {
  const copy = store.getMachineCopy(id), { away } = copy.about;
  const lead = store.getChat(away.lead);
  const order = [away.lead, ...away.chats.filter((c) => c !== away.lead)].map((c) => store.getChat(c)).filter((c) => c?.instance === `machine-${id}`);
  const ended = [];
  for (const chatId of Object.keys(away.owed)) telling.add(chatId);
  for (const c of order) {
    const services = bind(c.id, copy.fromInstance, null, { goesBack: true, line: T`${nameOf(copy)} is away. The chat goes on on the server, with the state that was fetched last, on the branch ${away.branch}.` });
    ended.push(...services);
    if (c.id !== away.lead && lead) shareTree(store.getChat(away.lead), c.id, copy.fromInstance || "main");
    endLeaving(id, c.id);
    asked.delete(c.id);
  }
  changeAway(id, { state: "here", instance: copy.fromInstance || null, ended: [...away.ended, ...ended] });
  told(away.chats);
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
  for (const c of away.stays) endAway(id, c);
}
function tellGone(copy, { missed = [], away }, chatId, { turn, order, work }, lacks) {
  const at = copy.fetchedAt ? `that was fetched on ${new Date(copy.fetchedAt).toISOString()}` : "that went there when the copy was made";
  const open = missed.filter((n) => n.kind === "unfinished").map((n) => n.reason);
  const carried = [
    `You work in ${ownTree(store.getChat(chatId))?.dir || "the project folder"}, on the branch ${away.branch}, with the state of the copy there ${at}: its commits, and its open changes open again. What was done there later may be missing: look before you rely on it.`,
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
export function onItsWay(chatId) {
  if (telling.has(chatId)) return T("The chat is moving to the server. It goes on there in a moment.");
  return returning.has(chatId) && !worksOn(chatId) ? T`The chat is going back to ${returning.get(chatId)}. It goes on there.` : "";
}
/** Work beside the turn that comes to its end here; its report belongs to a turn, which it may have here. */
const worksOn = (chatId) => backgroundWork(chatId).some((w) => w.kind !== "monitor");

/** The chats that go back now: whoever was put elsewhere, into the archive or away meanwhile does not, and children that began in the folder here do. */
function group(copy) {
  const { away } = copy.about;
  const at = (c) => c && !c.archivedAt && (c.instance || null) === away.instance && c.projectId === copy.projectId;
  const dir = store.chatWorktree(away.lead)?.dir;
  const mine = away.chats.map((c) => store.getChat(c)).filter(at);
  return mine.length ? [...mine, ...(dir ? store.chatsInWorktree(dir) : []).filter((c) => !away.chats.includes(c)).map((c) => store.getChat(c)).filter((c) => at(c) && !store.graphStartOfChild(c.id))] : [];
}
const planBack = (id, ms = null) => {
  const copy = store.getMachineCopy(id);
  if (!copy?.about.away || !machineOnline(copy.machineId)) { plan(id, null); return; }
  plan(id, ms ?? (there.get(copy.machineId)?.at ?? time.now()) + timesOf(copy).back - time.now(), () => comeBack(id));
};

async function comeBack(id, { chosen = false } = {}) {
  if (moving.has(id)) return;
  const copy = store.getMachineCopy(id);
  if (copy?.state !== "ready" || copy.about.away?.state !== "here" || !machineOnline(copy.machineId)) return;
  const chats = group(copy);
  if (!chats.length) { endAway(id); return; }
  if (!chosen && (copy.about.moves || []).filter((t) => time.now() - t < WITHIN_MS).length >= MOST) {
    for (const c of chats) line(c.id, T`The connection to ${nameOf(copy)} came and went several times. The chat stays on the server. Choose ${nameOf(copy)} at the place of the chat to go back.`);
    endAway(id);
    return;
  }
  const no = cannotGoBack(copy, chats);
  if (no) { sayOnce(id, chats.map((c) => c.id), no.code, T`${nameOf(copy)} is connected again, but the chat stays on the server: ${no.text}`); planBack(id, AGAIN_MS); return; }
  moving.add(id);
  const link = there.get(copy.machineId), held = new Set();
  try { await backNow(id, held, () => there.get(copy.machineId) === link && machineOnline(copy.machineId)); } catch (e) {
    if (!wasAway(e) && store.getMachineCopy(id)?.about.away) {
      console.warn(`[machine] copy ${id}: its chats do not go back: ${e?.message || e}`);
      sayOnce(id, group(store.getMachineCopy(id)).map((c) => c.id), `back:${e?.code || "failed"}`, T`${nameOf(copy)} is connected again, but the chat stays on the server: ${String(e?.message || e).split("\n")[0].slice(0, 300)}`);
    }
  } finally {
    moving.delete(id);
    for (const c of held) { returning.delete(c); wakeSoon(c); }
    if (!plans.has(id)) planBack(id, AGAIN_MS); // nothing, unless they are still here
  }
}
const wakeSoon = (chatId) => queueMicrotask(() => { if (!running.has(chatId)) wakeChat(chatId, time.now()); });
function cannotGoBack(copy, chats) {
  const no = refusalAt(copy.machineId, scopeOf({ chat: chats[0] }));
  if (no) return { code: no.code, text: no.message };
  const cli = store.getMachine(copy.machineId).checks?.cli || {};
  if (chats.some((c) => cli[providerForChat(c)]?.signedIn === false)) return { code: "MACHINE_SIGNIN", text: T("nobody is signed in there any more.") };
  if (chats.some((c) => leftOverOf(copy.machineId, c.id))) return { code: "MACHINE_LEFTOVER", text: T("something an earlier turn started may still be running there.") };
  return null;
}

async function backNow(id, held, steady) {
  const goes = () => { const c = store.getMachineCopy(id); return !over && steady() && c?.state === "ready" && c.about.away?.state === "here" && group(c).length ? c : null; };
  for (;;) {
    let copy = goes();
    if (!copy) return;
    const chats = group(copy), ids = chats.map((c) => c.id);
    for (const c of ids) { held.add(c); returning.set(c, nameOf(copy)); }
    // First of all what these chats had running there: it was told to end with the first word of this server, and nothing is looked at before it has.
    await waitForRunEnd("", Infinity, () => goes() && (endsThere(copy.machineId, ids) || group(goes()).some((c) => running.has(c.id) || compacting.has(c.id) || worksOn(c.id))));
    if (!goes()) return;
    const came = await fetchCode(id);
    copy = goes();
    if (!copy) return;
    const { away } = copy.about, one = chats.find((c) => c.id === away.lead) || chats[0];
    const source = sourceOf(store.getChat(one.id)), tree = ownTree(one), unseen = JSON.stringify(statesOf(copy)) !== JSON.stringify(away.from);
    const homeBranch = tree?.fromMachine ? Object.fromEntries(tree.repos.map((r) => [r.relPath || "", r.now || tree.branch])) : null;
    const done = await withCopy(id, (row, signal) => codeAgain({ copy: row, machine: store.getMachine(row.machineId), copies: machineRoots(row.machineId).copies, source, homeBranch, began: away.began, from: away.from, signal }));
    copy = goes();
    if (!copy) return;
    const now = group(copy);
    if (now.length !== chats.length || now.some((c) => !ids.includes(c.id) || running.has(c.id) || worksOn(c.id))) continue;
    // Nothing waits from here on.
    if (done.state === "unfit") { anew(copy, now, done); return; }
    store.changeMachineCopy(id, { repos: done.repos });
    // Of the chat whose folder it is, also when that one stays here.
    const owner = tree?.shared && store.chatWorktree(tree.shared) ? tree.shared : one.id;
    if (tree?.fromMachine) store.setChatWorktree(owner, { ...store.chatWorktree(owner), stood: { copyId: id, repos: { ...(tree.stood?.copyId === id ? tree.stood.repos : {}), ...done.stood } } });
    arriveThere(store.getMachineCopy(id), now, { came, done, unseen });
    return;
  }
}

/** Its old copy cannot take the state: a new one is made like for anybody who goes there, and all of them go into it. The old one stays with what is in it. */
function anew(copy, chats, { reason, repo }) {
  console.log(`[machine] copy ${copy.id} cannot take the state of here (${repo || "."}: ${reason}): a new one is made`);
  const { whenAway, moves } = copy.about, [lead, ...others] = chats;
  endAway(copy.id);
  for (const c of chats) returning.delete(c.id);
  const fresh = newCopy(store.getChat(lead.id), copy.machineId, { by: "back", endWork: true, wake: chats.some(leftSomething), with: others.map((c) => c.id) });
  setAbout(fresh.id, { whenAway, moves });
  for (const c of chats) { line(c.id, T`${nameOf(copy)} is connected again. The copy there could not take the state of here, so a new one is made; the old one stays as it is.`); wakeSoon(c.id); }
}
/** Did the agent leave something open on its task list? Then it is woken there. */
const leftSomething = ({ id }) => (lastTaskList(store.listMessages(id)) || []).some((t) => t.status !== "completed");

function arriveThere(copy, chats, { came, done, unseen }) {
  const { away } = copy.about, instance = `machine-${copy.id}`;
  const kept = done.kept.map((k) => `${k.branch}${k.repo ? ` (in ${k.repo})` : ""}${k.open ? ", its open changes" : ""}`);
  const here = namesOf(came.branches.filter((b) => b.state !== "same"));
  for (const c of chats) {
    const from = c.instance;
    const monitors = backgroundWork(c.id).filter((w) => w.kind === "monitor");
    for (const m of monitors) stopMonitor(c.id, m.taskId, { through: "human" });
    returning.delete(c.id);
    const wake = leftSomething(c) && !store.getPendingResume(c.id) && !pendingRunInputs.get(c.id)?.length;
    bind(c.id, instance, null, { goesBack: true, line: kept.length ? T`${nameOf(copy)} is connected again. The chat goes on there, with its commits and open changes. What had not been fetched from there stands beside it: ${kept.join("; ")}.` : T`${nameOf(copy)} is connected again. The chat goes on there, with its commits and open changes.` });
    const carried = [
      `This is the copy you worked in before, with its installed packages, ignored files and data as they were. ${done.sent ? "Your commits and open changes from the server are in it" : "Nothing was changed on the server, so it is as it was"}.`,
      kept.length ? `Work of this copy the server had never seen is not mixed into yours; it stands here on ${some(kept)}${here ? `, and in the project on the server as ${here}` : ""}. Look whether you need it.` : unseen ? "It may hold work of your cut off turn that you did not know of on the server: look at its state first." : "",
      done.stayed.length ? `Not brought here: ${some(done.stayed.map((s) => `${s.repo || "the project"} (${s.reason})`))}.` : "",
      monitors.length ? `Ended with the move: ${some(monitors.map((m) => m.name || m.taskId))}.` : "",
      away.ended?.length ? `These services ran here before and do not any more: ${some(away.ended)}.` : "",
      "Take up what you had left for this place.",
    ].filter(Boolean).join(" ");
    tellAgent(c.id, instance, { from, wake, carried, by: "back", ended: [] });
    wakeSoon(c.id);
  }
  setAbout(copy.id, { away: undefined, said: undefined });
  told(away.chats);
}

// ── The choice, and what is shown ─────────────────────────────────────────────────────────────────────────────────────────
export function setWhenAway(copy, word) {
  setAbout(copy.id, { whenAway: word === "server" ? word : undefined, said: undefined });
  if (word !== "server") { plan(copy.id, null); endAway(copy.id); } else planAway(copy.id);
  told(store.chatsInMachineCopy(copy.id));
}
const copyOfChat = (chat) => store.listMachineCopies().find((c) => c.kind === "copy" && c.state === "ready" && `machine-${c.id}` === chat.instance) || awayCopyOf(chat.id);
export { copyOfChat as awayChoiceOf };
export function awayOf(chat) {
  const copy = copyOfChat(chat);
  if (!copy) return null;
  const { away, whenAway } = copy.about, connected = machineOnline(copy.machineId), { away: awayMs, back } = timesOf(copy);
  return {
    copyId: copy.id, machine: { id: copy.machineId, name: nameOf(copy), connected }, whenAway: whenAway === "server" ? whenAway : "wait", awayMinutes: awayMs / 60_000, backMinutes: back / 60_000,
    onServerSince: away ? away.since : null, goingBack: returning.has(chat.id),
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
    if (copy.about.away.state === "going") arriveHere(copy.id);
    void inUiLanguage(() => settle(copy.id)).catch((e) => console.error(`[machine] copy ${copy.id}: a move of the last server run:`, e?.message || e));
    planBack(copy.id);
  }
}

export function watchAway() {
  over = false;
  for (const m of store.listMachines()) if (!machineOnline(m.id)) gone.set(m.id, time.now());
  for (const copy of store.listMachineCopies()) planAway(copy.id);
  setReturner((copy) => { void inUiLanguage(() => comeBack(copy.id, { chosen: true })); });
  const offs = [
    onArrival((id) => {
      gone.delete(id); there.set(id, { at: time.now() });
      for (const c of copiesAt(id)) { plan(c.id, null); if (c.about.said) setAbout(c.id, { said: undefined }); for (const chatId of store.chatsInMachineCopy(c.id)) asked.delete(chatId); }
      steady(id);
    }),
    onDeparture((id) => {
      there.delete(id);
      if (!gone.has(id)) gone.set(id, time.now());
      for (const c of copiesAt(id)) { if (c.about.said) setAbout(c.id, { said: undefined }); if (c.about.away) { plan(c.id, null); letWaysGo(c.id); } else planAway(c.id); }
    }),
    onChange((id) => { if (machineOnline(id)) steady(id); }),
  ];
  return () => {
    over = true;
    for (const off of offs) off();
    for (const end of plans.values()) end();
    for (const m of [plans, gone, there, moving, asked, telling, returning]) m.clear();
    setReturner(null);
  };
}
