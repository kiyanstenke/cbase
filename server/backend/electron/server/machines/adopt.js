// After a restart of the server: the turns whose process lives on a machine. The process went on meanwhile, so nothing is repeated — the new
// server run takes the old place at its output. From before the server listens until the machine is back its chat counts as running (it is:
// messages queue), and nothing of the turn is deleted. What hello says then decides (`placeOfTurn`):
//   "adopt"    the process has its whole order: the run begins with the same key, the output comes again from the beginning of the turn —
//              also its end, if it came meanwhile. The partial output goes only when the machine answers that it is still there
//   "repeat"   the order never arrived whole, so nothing was done: this process ends, the turn starts anew as on the server
//   "go-on"    the machine knows nothing of it any more, or no longer has its output from the beginning: what is written stays, the session
//              goes on (go-on.js)
//
// A TURN STAYS WHERE IT WORKED. The row names machine and folder, and as long as cbase knows that folder its process goes on there, also when the
// person has chosen another place for the chat meanwhile: "after this turn" holds across a restart. But nothing begins there anew then — what
// would be repeated or go on with the session ends visibly instead, and the chat goes on at its new place. The same when the folder is gone
// (the project was deleted, the machine forgotten). It never goes on on the server.
// EVERYTHING STOPPED on the machine (`halted`): no process lives through that and no channel comes before somebody starts it again, so its turns end
// at once, those of an earlier server run too. A machine that is away hears of it at its next contact and ends them before anything else.
// A TURN WHOSE LOOP RAN HERE (OpenRouter, engine-run.js) has ended with this server; only the command it had running is still there. It waits like the
// others, for its machine and then for that command (engine-again.js), and goes on with one sentence. Nothing begins at a place its chat has left.
// STOPPED: a turn that waits here has nobody to wait for, so it ends at once; the row goes, and with it the process at the next hello
// (`wantedKey`). A stop the server could not deliver before it ended stands in the row and counts as well.
import crypto from "node:crypto";
import { broadcast } from "../runtime/sse.js";
import { attemptOpen, closeTurn, dropPartialOutput, giveUpTurn, goOnWithTurn, goalTurnDropped, orderRead, repeatTurn } from "../runs/resume.js";
import { GO_ON_WITH_IT } from "../runs/active-turn.js";
import { drainQueue } from "../runs/auto-continue.js";
import { instanceForChat } from "../runs/instance.js";
import { placeGone, runsThere } from "../runs/machine-run.js";
import { enqueueRunInput } from "../runs/queue.js";
import { abortedRuns, running, stopRun, tryAgain } from "../runs/state.js";
import { keepSessionAfterLoss, sessionAfterLoss } from "../runs/turn-session.js";
import { LOOK_BACK } from "../providers/transcript.js";
import { T } from "../i18n.js";
import * as store from "../store.js";
import { restGone, machineKnows, machineOnline, dismiss } from "./channel.js";
import { endCommands, isEngineTurn, settleCalls } from "./engine-again.js";
import { alsoGiven, goingOn } from "./go-on.js";
import { machineInstance } from "./instance.js";
import { keyParts } from "./run.js";

const waiting = new Map(); // chatId → the machine it waits for
const settling = new Map(); // chatId → the open calls of its turn, whose results are still awaited (of those in `waiting`)
const leaving = new Set(); // runs whose folder is gone, being ended on their machine
let deciding = false;      // the resumption has not run yet: whatever arrives only waits

export function placeOfTurn(row, proc) {
  if (!proc || row.machineAt < 0) return "go-on";
  if (Number(proc.in) >= row.machineIn) return "adopt";
  // Ended without the whole order: of the first turn that end is the answer. A later one that nobody took up never reached
  // the process, which ended for a reason of its own. (A machine that lost its power may not know any more how much arrived.)
  return proc.state === "ended" && (!row.turnAfter || row.machineBegan) ? "adopt" : "repeat";
}
/** What went into the middle of the turn and never arrived there goes back into the queue: its row stands in the history, and the turn has the rest.
 *  Throws when that cannot be written: then the turn stands as it was, and all of it is tried again (holdForMachine). */
function queueWhatNeverArrived(r, proc) {
  const lost = r.machineGiven.picked.filter((p) => Number(proc.in) < p.end);
  if (!lost.length) return;
  const given = { ...r.machineGiven, picked: r.machineGiven.picked.filter((p) => !lost.includes(p)) };
  store.inOneTransaction(() => {
    store.setActiveRunGiven(r.chatId, given);
    for (const p of lost) enqueueRunInput(r.chatId, { id: crypto.randomUUID(), prompt: p.prompt, display: p.prompt, attachments: [], cause: p.cause, causeSpecified: p.cause, silent: true, inputFrom: 0 });
  });
  r.machineGiven = given;
}
/** The turn that has to go on where no process is left: that of the row, or, if that is answered, what of it the CLI had not (run.js `leaves`). */
function unanswered(r) {
  const { left } = r.machineGiven;
  if (!left) return r;
  orderRead(r);
  return { ...r, prompt: left.prompt || GO_ON_WITH_IT, attachments: left.attachments.length ? left.attachments : null, announcements: left.announcements, machineBegan: Boolean(left.begun), limited: left.limited ?? r.limited,
    turnAfter: 0, inputFrom: left.inputFrom || 0, settled: r.settled || 1, machineGiven: { ...r.machineGiven, picked: [] } };
}

const rowOf = (chatId) => store.listActiveRuns().find((r) => r.chatId === chatId && r.machineKey);
const endThere = (r) => { if (isEngineTurn(r)) endCommands(r); else if (machineOnline(r.machineId)) dismiss(r.machineId, r.machineKey); };

function wait(r) { waiting.set(r.chatId, r.machineId); running.add(r.chatId); }
function waitNoLonger(chatId) {
  waiting.delete(chatId); running.delete(chatId);
  settling.get(chatId)?.stop();
  settling.delete(chatId);
}

const gone = (r) => instanceForChat(store.getChat(r.chatId)).instance?.copyId !== r.machineCopy;
/** The turn of a loop that ended with the server before: first what it had begun there, then on. Nobody took its input up yet: then it is given anew. */
function goOnAfterLoop(r) {
  if (gone(r)) { endThere(r); closeTurn(r, { error: placeGone() }); return; }
  if (goalTurnDropped(r)) { endThere(r); drainQueue(r.chatId); return; }
  if (!r.machineBegan) { endThere(r); repeatTurn(r); return; }
  const calls = settleCalls(r, machineInstance(r.machineCopy));
  wait(r);
  settling.set(r.chatId, calls);
  broadcast({ type: "run", chatId: r.chatId, running: true });
  calls.over.catch((e) => console.error(`[machine] ${r.chatId}: the open calls of the turn:`, e?.message || e)).then(() => {
    if (settling.get(r.chatId) !== calls) return; // stopped meanwhile
    settling.delete(r.chatId);
    waitNoLonger(r.chatId);
    if (!store.getChat(r.chatId)) return;
    if (gone(r)) { closeTurn(r, { error: placeGone() }); return; }
    // Without a connection again it waits in front of its preparation, like every turn (runs/do-run.js `lockAgain`): each call has its result.
    const next = goingOn({ session: LOOK_BACK, order: r.prompt, began: true, attempts: r.attempts });
    if (!next) { giveUpTurn(r); drainQueue(r.chatId); return; }
    orderRead(r);
    goOnWithTurn(r, next.text, { onward: { ...next, order: r.prompt } }); // with its attachments: the history only names an image, the model is to see it
  });
}

function goOnHere(row) {
  if (isEngineTurn(row)) { goOnAfterLoop(row); return; }
  let r = row;
  const proc = machineKnows(r.machineId, r.machineKey), place = placeOfTurn(r, proc);
  const verdict = place === "repeat" && r.machineGiven.left ? "go-on" : place; // it had arrived once, or nothing could have been answered
  console.log(`[machine] ${r.chatId}: the turn ${r.machineKey} after the restart: ${verdict}`);
  if (verdict === "adopt") {
    queueWhatNeverArrived(r, proc);
    const upTo = store.newestRowId(r.chatId);
    const { resumed, attempt, ...given } = r.machineGiven;
    repeatTurn(r, { attempt: attemptOpen(r) ? attempt : null, adopt: { place: machineInstance(r.machineCopy), key: r.machineKey, at: r.machineAt, startedAt: r.startedAt, began: r.machineBegan, ...given,
      ...(r.turnAfter && !attemptOpen(r) ? {} : { resumed }), here: () => dropPartialOutput(r, { upTo }) } });
    return;
  }
  endThere(r);
  if (gone(r)) { closeTurn(r, { error: placeGone() }); return; }
  if (goalTurnDropped(r)) { drainQueue(r.chatId); return; } // nothing works for it any more, and nothing new begins for a goal that is gone
  if (verdict === "repeat") { repeatTurn(r); return; }
  r = unanswered(r);
  const chat = store.getChat(r.chatId);
  // An attempt after a refusal nobody has answered: the chat still has its own session, and the turn begins once more there, as after a restart on the server.
  const open = attemptOpen(r), began = r.machineBegan && !open;
  const after = open ? {} : sessionAfterLoss(chat, r.session, began);
  const session = after.claudeSessionId || chat.claudeSessionId || (open ? r.session : "");
  const next = goingOn({ session, order: r.prompt, began, attempts: r.attempts });
  if (!next) { giveUpTurn(r); drainQueue(r.chatId); return; }
  keepSessionAfterLoss(r.chatId, after);
  if (!next.again) orderRead(r);
  goOnWithTurn(r, next.again ? next.text : next.text + alsoGiven(r.machineGiven.picked), { onward: { ...next, order: r.prompt }, ...(next.again ? {} : { attachments: null }) });
}

/** For runs/resume.js: the row is taken care of, now or when the machine is back. What goes wrong with one turn concerns no other: it waits on. */
export function holdForMachine(r) {
  try { decide(r); } catch (e) {
    console.error(`[machine] ${r.chatId}:`, e?.message || e);
    wait(r);
    tryAgain(`machine:${r.chatId}`, () => { if (machineOnline(waiting.get(r.chatId))) goOnNow(r.chatId); }); // it may be here already, and then nothing else would ask
  }
  return true;
}
function goOnNow(chatId) {
  if (deciding || !waiting.has(chatId) || settling.has(chatId)) return;
  waitNoLonger(chatId); // the run sets it again in the same tick
  const r = rowOf(chatId);
  if (r && store.getChat(chatId)) holdForMachine(r);
  else broadcast({ type: "run", chatId, running: false, answered: false });
}
function decide(r) {
  const error = machineInstance(r.machineCopy) ? "" : placeGone();
  if (r.machineStop || error) { endThere(r); closeTurn(r, r.machineStop ? { by: r.machineStop } : { error }); return; }
  if (store.getMachine(r.machineId)?.state === "stopped") { closeHalted(r); return; }
  if (machineOnline(r.machineId)) { goOnHere(r); return; }
  wait(r);
  broadcast({ type: "run", chatId: r.chatId, running: true });
}

/** Before the server listens: no message, no wakeup and no returning machine may begin anything beside these turns. */
export function holdAll() {
  deciding = true;
  for (const r of store.listActiveRuns()) if (r.machineKey && !running.has(r.chatId)) wait(r);
}
/** The resumption takes over, in one go: it asks `holdForMachine` for every row it lets go on. */
export function holdNone() {
  deciding = false;
  for (const chatId of [...waiting.keys()]) waitNoLonger(chatId);
}

export function machineArrived(machineId) {
  for (const [chatId, id] of [...waiting]) if (id === machineId) goOnNow(chatId);
}

export function stopHeld(chatId, by) {
  if (!waiting.has(chatId)) return false;
  waitNoLonger(chatId);
  const r = rowOf(chatId);
  if (r) { endThere(r); closeTurn(r, { by: by || "-" }); }
  return true;
}

/** The turn of this chat was stopped, and nobody waits for its machine: one that is away, now or before the process has ended, may never come
 *  back. The process ends there at the next contact, because no row wants it any more. */
export function letGo(chatId) {
  const run = runsThere.get(chatId);
  if (run?.away) run.giveUp(); else if (run) leaving.add(run);
}

const sayHalted = (chatId, machineId) => store.addMessage(chatId, "hint", T`All agents on ${store.getMachine(machineId)?.name || machineId} were stopped, and this turn with them.`);
function closeHalted(r) { sayHalted(r.chatId, r.machineId); closeTurn(r, { by: "human" }); }
/** Somebody stopped everything on this machine (routes.js `known`): its turns end here as if a person had stopped each of them. */
export function halted(machineId) {
  for (const [chatId, id] of [...waiting]) {
    if (id !== machineId || deciding) continue; // before the resumption: `decide` sees it
    const r = rowOf(chatId);
    waitNoLonger(chatId);
    if (r) closeHalted(r);
  }
  for (const [chatId, run] of [...runsThere]) {
    if (run.inst.machineId !== machineId) continue;
    if (!abortedRuns.has(chatId)) { sayHalted(chatId, machineId); stopRun(chatId, { by: "human" }); }
    letGo(chatId);
  }
  restGone(machineId);
}

/** Folders on a machine are gone (store/machines.js): what these chats have running in one of them ends now, there and here. */
export function released(chatIds) {
  for (const chatId of chatIds) {
    if (!store.getChat(chatId)) continue; // deleted with it: its own way ends it
    const r = rowOf(chatId);
    if (waiting.has(chatId)) { if (!r || !machineInstance(r.machineCopy)) { waitNoLonger(chatId); if (r) { endThere(r); closeTurn(r, { error: placeGone() }); } } continue; }
    const run = runsThere.get(chatId);
    if (!run || machineInstance(run.inst.copyId)) continue; // its turn works elsewhere
    store.addMessage(chatId, "hint", placeGone());
    stopRun(chatId);
    letGo(chatId);
  }
}
export function machineLeft(machineId) {
  for (const run of leaving) if (run.inst.machineId === machineId) { leaving.delete(run); run.giveUp(); }
}

/** The chats whose turn works on this machine. */
export const turnsOn = (machineId) => [...new Set([...[...waiting].filter(([, id]) => id === machineId).map(([chatId]) => chatId),
  ...[...runsThere].filter(([, run]) => run.inst.machineId === machineId).map(([chatId]) => chatId)])];

/** The turns whose machine is not connected: they need nothing of this server now. */
export function turnsAway() {
  const all = [...waiting, ...[...runsThere].filter(([, run]) => run.away).map(([chatId, run]) => [chatId, run.inst.machineId])];
  return all.filter(([, id]) => !machineOnline(id)).map(([chatId, machineId]) => {
    const m = store.getMachine(machineId);
    return { chatId, machineId, machine: m?.name || machineId, since: m?.lastSeenAt || 0 };
  });
}

/** Is a process of an earlier server run still somebody's? Its run stands in `active_runs` — also a later process of the same run: the row
 *  names it only a moment after its start — and was not stopped. */
export const wantedKey = (_machineId, key) => store.listActiveRuns().some((r) => r.machineKey && !r.machineStop && keyParts(r.machineKey).base === keyParts(key).base);

export function dropWaiting() { for (const id of waiting.keys()) running.delete(id); waiting.clear(); settling.clear(); leaving.clear(); deciding = false; }
