// The ONE place a board is written. `boardChange(chatId, actor, compute)` reads root, archive and entries anew, lets `compute` work on them
// and settles who is to hear of it, all in ONE transaction; what happens outside of the board comes after it. `compute` is one of the
// operations below, or several: they take the board `b` and throw a `Refused` for whatever does not go, which takes everything back.
//
// `actor`: a chat id, HUMAN or SYSTEM. It is the caller who knows who that is (./routes.js), never the body of a request. What a chat does
// is allowed like what the person does; whose words stand there afterwards is ./rules.js wordsByAfter and `restored`.
//
// WHO HEARS OF IT, the rows of the outbox (store.addBoardWake), the strongest reason per target and entry (`REASONS`):
//   answer     the person replied, or moved the status: who had asked there, and who gave the person the task (rules.js answerTargets)
//   assigned   the new assignee, once nothing stands before the task any more; until then no row — it becomes `free` later; and who has a
//              finished task that is opened again
//   mentioned  who is named in `mentions`; the person only by a chat that has no question open there yet
//   free       the last prerequisite is done or gone: the assignee; without one, or if it was given back: the next one (`reach`)
//   followed   who follows the entry or one of its tags: every change but of references, tags, prerequisites and pinning; and who had asked
//              the person there, when another chat deletes the entry
// Never the actor. `held`: what a chat causes in the middle of its turn waits for the end of the turn; only what it says to somebody other
// than its parent goes at once. When it goes, and whether the reason still holds then: ./wakes.js.
//
// ONE REPORT FOR STATUS AND BOARD: a child that moves a task it owes its parent to `done` or `blocked` has reported by that — the report
// (store/chat-family.js) is written in the same transaction, and one that comes by cbase_child_chat moves the entry (`reportTask`).

import * as store from "../store.js";
import { broadcast } from "../runtime/sse.js";
import { lastTurnBegan } from "../runs/human-input.js";
import { runWaiting, running } from "../runs/state.js";
import { canHaveBoard, isAgentChild, treeRoot } from "../chats/genus.js";
import { REPORT_REFS_MAX, REPORT_TEXT_MAX, WAKING, reportEntry } from "../chats/report-states.js";
import { BOARD_CAP, HUMAN, REASONS, SYSTEM, afterProblem, answerTargets, boardTooFull, effective, entryKey, isStale, reach, restored, tagKey, wordsByAfter } from "./rules.js";
import { boardEvent, cut } from "./wire.js";
import { followersOf, readBoard } from "./view.js";

/**
 * It does not go. `code`: one of ./wording.js, or "NO_CHAT", "ARCHIVED", "NOT_YOURS" (only `reportTask`). `d`: what the sentence needs (./wording.js `refusal`); a person or a
 * chat in it stands as `who` (an actor) and `name`, for only the caller knows who reads the sentence.
 */
export class Refused extends Error {
  constructor(code, d = {}) { super(code); this.code = code; this.d = d; }
}
const refuse = (code, d) => { throw new Refused(code, d); };
const refuseIf = (problem) => { if (problem) refuse(problem.code, problem); };

// What takes the outbox to its targets: set from outside, for the chats' queues are none of the board's business and open transactions of
// their own. Called after every change with `{ rootId, actor, finished, reported }` — `finished`: a task became done; `reported`: the child
// whose report this change wrote, or null. Unset nothing is delivered, and the rows wait.
let deliver = null;
export function setBoardDelivery(fn) { deliver = typeof fn === "function" ? fn : null; }

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Of one chat at one entry, the newest; and the characters of each. */
const QUESTIONS_MAX = 3;
const QUESTION_MAX = 200;
const isOpenTask = (e) => Boolean(e.status) && e.status !== "done" && !e.deletedAt;

/** The board in the hands of one change. */
class Board {
  constructor(chatId, actor) {
    const chat = store.getChat(chatId);
    if (!chat) refuse("NO_CHAT");
    if (!canHaveBoard(chatId)) refuse("NO_BOARD");
    Object.assign(this, readBoard(chatId), { actor, name: "" });
    if (chat.archivedAt || this.members.get(this.rootId).archived) refuse("ARCHIVED");
    this.byId = new Map(this.entries.map((e) => [e.id, e]));
    this.waited = new Set(this.entries.filter((e) => isOpenTask(e) && this.stands(e).waitsFor.length).map((e) => e.id));
    this.hadEntries = this.hasEntries();
    if (actor !== HUMAN && actor !== SYSTEM) {
      const me = store.getChat(actor);
      this.name = me?.title || "";
      this.inTurn = running.has(actor) && !runWaiting.has(actor);
      this.parent = isAgentChild(me) ? me.parentChatId : null;
    }
    this.stamped = null;
    this.lastLog = 0;
    this.wakes = new Map(); // "<target> <entry>" → the row to be
    this.later = []; // assigned to a task that still waits: said in the answer, no row
    this.freed = [];
    this.askChanged = false;
    this.finished = false;
    this.reported = null;
  }
  hasEntries() { return [...this.byId.values()].some((e) => !e.deletedAt); }
  stands(e) { return effective(e, this.members, this.byId); }
  /** Does `version`, what the caller says it has read, still count for `fields` (null = all)? One the board has not reached is none that was read. */
  read(e, version, fields) { if (version !== null && (version > this.version || isStale(e, version, fields))) stale(e, version, fields || ["status"]); }
  /** The person ends the questions at `e`: only those they have seen. */
  sawAsks(e, version) {
    const unseen = version === null || this.actor !== HUMAN ? null : store.boardAsks(this.rootId).filter((a) => a.entryId === e.id && this.members.has(a.chatId) && a.version > version).at(-1);
    if (unseen) refuse("STALE", { id: e.id, who: unseen.chatId });
  }
  /** Who asks the person at `e`; with `version` only who asked up to it, so what a person who had read `e` then has seen. */
  askers(e, version = null) { return store.boardAsks(this.rootId).filter((a) => a.entryId === e.id && this.members.has(a.chatId) && (version === null || a.version <= version)).map((a) => a.chatId); }
  /** The number of this change, taken with the first thing it writes. */
  stamp() { return (this.stamped ??= { version: store.nextBoardVersion(this.rootId), by: this.actor, name: this.name, at: Date.now() }); }
  put(e) { this.byId.set(e.id, e); return e; }
  full() { refuseIf(boardTooFull([...this.byId.values()])); }
  /** An entry of this board outside the trash (`trash`: in it). */
  entry(id, { trash = false } = {}) {
    const e = this.byId.get(id);
    if (!e || (e.deletedAt && !trash)) refuse("UNKNOWN_ENTRY", { id });
    if (trash && !e.deletedAt) refuse("NOT_IN_TRASH", { id });
    return e;
  }
  reply(e, n) { return store.boardReply(e.id, n) || refuse("UNKNOWN_ENTRY", { id: replyName(e, n) }); }
  /** Who is given a task or spoken to belongs to the tree and can be reached. */
  people(actors) {
    for (const a of actors) {
      if (!a || a === HUMAN) continue;
      if (!this.members.has(a)) refuse("UNKNOWN_CHAT", { id: a });
      if (this.members.get(a).archived) refuse("ARCHIVED_TARGET", { who: a });
    }
  }
  log(e, kind, more = {}) {
    const s = this.stamp();
    this.lastLog = store.addBoardLog({ rootId: this.rootId, entryId: e.id, version: s.version, kind, actor: s.by, actorName: s.name, at: s.at, ...more });
    return this.lastLog;
  }
  /** Somebody is to hear of `e`. The strongest reason stays; it is held only if every one of them is. */
  wake(target, reason, e, logId) {
    if (!target || target === this.actor) return;
    const key = `${target} ${e.id}`;
    const old = this.wakes.get(key);
    const held = Boolean(this.inTurn) && !(reason === "mentioned" && target !== this.parent);
    const row = old && REASONS.indexOf(old.reason) <= REASONS.indexOf(reason) ? old : { target, reason, entryId: e.id, logId };
    this.wakes.set(key, { ...row, held: held && (old?.held ?? true) });
  }
  assigned(e, logId) {
    if (!e.assignee || !isOpenTask(e)) return;
    if (this.stands(e).waitsFor.length) { if (e.assignee !== this.actor) this.later.push({ target: e.assignee, entryId: e.id }); } else this.wake(e.assignee, "assigned", e, logId);
  }
  /** It is to be done after all, finished or thrown away as it was: who has it hears of it as if it were new. → false: nobody who can be reached has it. */
  anew(e, logId) {
    const reachable = e.assignee === HUMAN || this.members.get(e.assignee)?.archived === false;
    if (reachable) this.assigned(e, logId);
    return reachable;
  }
  /**
   * Is the status `now` of the task `old`, which the child moved here itself, its report — and which one? What it finishes or cannot go on
   * with counts for a task its parent gave, or one whose taking alone made the debt: a step it wrote down for itself is not the result.
   * Going on after all takes back what it reported and its parent has not heard yet.
   */
  reportOf(old, now) {
    if (now === "done" || now === "blocked") return old.assignedBy === this.parent || (store.familyOf(this.actor).owedByTake && isTaken(old, this.actor)) ? now : null;
    const last = store.openReports(this.actor).findLast((r) => reportEntry(r) === boardRef(old.id));
    return last && WAKING.has(last.state) ? "working" : null;
  }
  /** Its text: the newest reply of the child there in this turn, else what it reported in this turn without naming the entry, else one sentence. */
  report(e, state) {
    const began = lastTurnBegan(this.actor);
    const said = (began ? store.boardReplies(e.id).findLast((r) => r.author === this.actor && !r.deletedAt && r.at >= began) : null)
      ?? store.openTurnReports(this.actor).findLast((r) => !reportEntry(r) && r.state === state);
    const text = [...(said?.text ?? `${e.title}: ${e.status}, set on the board.`)];
    store.addReport(this.actor, {
      state, text: text.length > REPORT_TEXT_MAX ? `${text.slice(0, REPORT_TEXT_MAX - 1).join("")}…` : text.join(""), refs: [boardRef(e.id), ...(said?.refs || []).slice(0, REPORT_REFS_MAX)],
    });
    this.reported = this.actor;
  }
  /** It has nobody any more: who comes next hears of it. `before`: the entry as it was, which still knows who assigned it. */
  returned(e, before, logId) {
    if (isOpenTask(e) && !this.stands(e).waitsFor.length) this.wake(reach({ ...e, assignedBy: before.assignedBy }, [], this.around()), "free", e, logId);
  }
  /** A chat no longer has a task it had taken by itself: without another such task it owes its parent nothing for it. */
  released(before) {
    const had = before.assignee;
    const taken = (e) => e.assignee === had && e.assignedBy === had && isOpenTask(e);
    if (this.members.has(had) && taken(before) && ![...this.byId.values()].some(taken)) store.clearTakenOwes(had);
  }
  around() { return { members: this.members, rootId: this.rootId, actor: this.actor }; }
  mentioned(e, actors, logId) {
    for (const a of actors) if (a !== HUMAN || this.ask(e)) this.wake(a, "mentioned", e, logId);
  }
  followed(e, logId, tags = e.tags) {
    for (const id of followersOf(e, this, tags)) this.wake(id, "followed", e, logId);
  }
  /**
   * What an answer of the person at `e` is given to, for its log row: every asker with its questions as they read at `version`, which the person
   * had before them (null: as they read now); `instead`: who hears it for those in the archive. A "yes" that does not say to what is taken by
   * whoever hears it, and one under a question reworded meanwhile would agree to what the person never read.
   */
  asked(e, askers, version = null) {
    if (this.actor !== HUMAN || !askers.length) return {};
    const asks = store.boardAsks(this.rootId).filter((a) => a.entryId === e.id && askers.includes(a.chatId));
    const replies = store.boardReplies(e.id);
    const log = version === null ? [] : store.boardLog(e.id).filter((r) => r.text !== null && r.version <= version);
    const read = (row, n = null) => log.findLast((r) => r.replyN === n) || row;
    const asked = asks.map((a) => {
      const own = replies.filter((r) => r.author === a.chatId && r.mentions.includes(HUMAN) && r.at >= a.at);
      const said = own.some((r) => !r.deletedAt) ? own.filter((r) => !r.deletedAt) : own;
      const texts = [...(own.some((r) => r.at === a.at) ? [] : [read(e).text || read(e).title]), ...said.map((r) => read(r, r.n).text)]; // asked with the entry itself, or with a reply
      const { title, archived } = this.members.get(a.chatId);
      return { by: a.chatId, name: title, ...(archived ? { archived } : {}), texts: texts.slice(-QUESTIONS_MAX).map((t) => cut(t.replace(/\s+/g, " ").trim(), QUESTION_MAX)) };
    });
    const { instead } = answerTargets(e, askers, this.around());
    return { asked, ...(instead ? { instead } : {}) };
  }
  /** The person answered: who waited for it hears it. `askers`: whose question it answers. */
  answered(e, logId, askers = this.askers(e)) { for (const a of answerTargets(e, askers, this.around()).to) this.wake(a, "answer", e, logId); }
  /** This chat asks the person. → false: it already does. */
  ask(e) {
    if (this.actor === HUMAN || this.actor === SYSTEM) return false;
    const isNew = store.addBoardAsk(e, this.actor, this.stamp());
    this.put(store.boardEntry(e.id)); // it has another version now
    if (isNew) this.askChanged = true;
    return isNew;
  }
  /** Questions at `e` are over: that of one chat, or all; `upTo`: only those asked up to that version. */
  endAsks(e, chatId = null, upTo = null) {
    if (!store.dropBoardAsks(e.id, chatId, upTo)) return;
    this.stamp();
    this.askChanged = true;
  }
  /** Which tasks this change set free, and the rows of the outbox. */
  settle() {
    for (const id of this.waited) {
      const e = this.byId.get(id);
      if (!e || !isOpenTask(e)) continue;
      const { assignee, waitsFor } = this.stands(e);
      if (waitsFor.length) continue;
      this.freed.push(id);
      if (assignee !== this.actor) this.wake(reach(e, [assignee], this.around()), "free", e, this.lastLog);
      // Its own next task: the answer says so instead of a message (`freed`), and as with one it is woken for, its parent waits for the result.
      else if (this.parent && e.assignedBy === this.parent) store.setOwes(this.actor);
    }
    for (const w of this.wakes.values()) store.addBoardWake({ rootId: this.rootId, actor: this.actor, at: this.stamp().at, ...w });
  }
}
/** How a report says which entry it belongs to, as its first reference. */
export const boardRef = (id) => `board:${entryKey(id)}`;
/** Did `chatId` make this task its own, one that was there already — not written down for itself? */
export const isTaken = (e, chatId) => e.assignee === chatId && e.assignedBy === chatId && store.boardLog(e.id).some((r) => r.kind === "assign" && r.actor === chatId && r.detail.to === chatId);
const replyName = (e, n) => `b${e.id}, reply ${n}`;

/**
 * → `{ refused }` (a Refused; nothing was written), or `{ result, rootId, entry?, unchanged, wakes, later, freed }`: `result` = what
 * `compute` gave back, `wakes` = `[{ target, reason, entryId, held }]`, `later` = who is told once the task is free, `freed` = the ids of the
 * tasks that wait for nothing any more, `reported` = did it count as the report of `actor`. Not to be called inside another transaction: the clients would hear of it before it stands.
 */
export function boardChange(chatId, actor, compute) {
  let b;
  let result;
  try {
    store.boardTransaction(() => {
      b = new Board(chatId, actor);
      result = compute(b);
      b.settle();
    });
  } catch (e) {
    if (e instanceof Refused) return { refused: e };
    throw e;
  }
  if (b.stamped) announce(b);
  return { result, rootId: b.rootId, unchanged: !b.stamped, wakes: [...b.wakes.values()], later: b.later, freed: b.freed, reported: Boolean(b.reported) };
}

function announce(b) {
  broadcast(boardEvent({ ...b, version: b.stamped.version }));
  // The chat lists carry whether there is a board and who waits for the person; reloading them for every change would cost too much.
  if (b.hadEntries !== b.hasEntries() || b.askChanged) broadcast({ type: "chat_meta", chatId: b.rootId });
  try { deliver?.({ rootId: b.rootId, actor: b.actor, finished: b.finished, reported: b.reported }); } catch (e) { console.error("[board] delivering:", b.rootId, e?.message || e); }
}

// ── The operations ──────────────────────────────────────────────────────────────────────────────────────────────────────
// `fields`: from rules.js readFields. `version`: what the caller had read; null = it does not matter (the server itself).

/** → the new entry. */
export function createEntry(b, { mentions = [], ...fields }) {
  const values = { text: "", after: [], refs: [], tags: [], ...fields };
  if (values.assignee && !values.status) values.status = "open";
  b.people([values.assignee, ...mentions]);
  refuseIf(afterProblem(null, values.after, b.entries));
  const by = (given) => (given ? b.actor : null);
  const e = b.put(store.addBoardEntry({ rootId: b.rootId, ...values, refsBy: by(values.refs.length), assignedBy: by(values.assignee), pinnedBy: by(values.pinned) }, b.stamp()));
  b.full();
  const row = b.log(e, "create", { title: e.title, text: e.text, wordsBy: e.wordsBy });
  b.assigned(e, row);
  b.mentioned(e, mentions, row);
  b.followed(e, row);
  return b.byId.get(e.id);
}

/**
 * The person says out loud that this wording is theirs: `ownWords`. `mentions: []` of a chat takes its open question back. `reporting`: this
 * comes from a report of the actor and is none itself. → the entry.
 */
export function changeEntry(b, id, { mentions, ownWords = false, ...fields }, version, { reporting = false } = {}) {
  const old = b.entry(id);
  const patch = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(old[k], v)));
  if (ownWords && b.actor === HUMAN && !old.humanWords) Object.assign(patch, { title: patch.title ?? old.title, text: patch.text ?? old.text });
  b.read(old, version, Object.keys(patch));
  if (patch.status === "done") b.sawAsks(old, version);
  b.people([patch.assignee, ...(mentions || [])]);
  if (patch.after) refuseIf(afterProblem(id, patch.after.filter((a) => !old.after.includes(a)), [...b.byId.values()]));

  if ("assignee" in patch) {
    patch.assignedBy = patch.assignee ? b.actor : null;
    if (patch.assignee && !old.status && !fields.status) patch.status = "open";
    if (!patch.assignee && old.status === "in_progress" && !fields.status) patch.status = "open"; // given back
  }
  if ("refs" in patch) patch.refsBy = patch.refs.length ? b.actor : null;
  if ("pinned" in patch) patch.pinnedBy = patch.pinned ? b.actor : null;
  const wording = "title" in patch || "text" in patch;
  if (wording) patch.wordsBy = wordsByAfter(old, b.actor, ownWords);

  const askers = b.askers(old);
  let e = old;
  let told = 0;
  if (Object.keys(patch).length) {
    e = b.put(store.changeBoardEntry(id, patch, b.stamp()));
    if (wording || patch.pinned) b.full();
    const row = (kind, detail) => { const r = b.log(e, kind, { detail }); told ||= r; return r; };
    if (wording) told = b.log(e, "text", { title: e.title, text: e.text, wordsBy: e.wordsBy });
    if ("status" in patch) {
      const r = row("status", { from: old.status, to: e.status, ...b.asked(old, askers, version) });
      if (e.status === "done") b.finished = true;
      const reported = !reporting && b.parent && old.assignee === b.actor && e.assignee === b.actor ? b.reportOf(old, e.status) : null;
      if (reported) b.report(e, reported);
      if (b.actor === HUMAN) b.answered(old, r);
      if (e.status === "done") b.endAsks(e, b.actor === HUMAN ? null : b.actor);
      if (old.status === "done" && e.assignee && !("assignee" in patch) && !b.anew(e, r)) b.returned(e, old, r);
    }
    if ("assignee" in patch) {
      const r = row("assign", { from: old.assignee, to: e.assignee });
      if (e.assignee) b.assigned(e, r);
      b.released(old);
      if (!e.assignee) b.returned(e, old, r);
    }
    const links = ["after", "refs", "tags"].filter((k) => k in patch);
    if (links.length) b.log(e, "links", { detail: { fields: links } });
    if ("pinned" in patch) b.log(e, e.pinned ? "pin" : "unpin");
    if (told) b.followed(e, told, [...old.tags, ...e.tags]);
  }
  if (mentions?.length) b.mentioned(e, mentions, told || newestLog(e));
  else if (mentions && askers.includes(b.actor)) b.endAsks(e, b.actor);
  return b.byId.get(id);
}
/** The row a mention without a word of its own stands at: the newest one of the ENTRY. At that of a reply it would show, and fall with, what somebody else said there. */
const newestLog = (e) => store.boardLog(e.id).findLast((r) => r.replyN === null && !r.detail.reply)?.id ?? 0;

/** Says who changed it since: the newest row of the log that concerns the same fields. */
function stale(e, version, fields) {
  const wording = fields.every((f) => f === "title" || f === "text");
  const row = store.boardLog(e.id).filter((r) => r.version > version && r.replyN === null && !r.detail.reply && (!wording || r.text !== null)).at(-1);
  refuse("STALE", { id: e.id, who: row?.actor ?? e.changedBy, name: row?.actorName ?? e.changedName });
}

/** The person says that the questions they see need no answer. Wakes nobody. */
export function closeQuestions(b, id, version) {
  const e = b.entry(id);
  b.read(e, version, ["title", "text"]);
  b.sawAsks(e, version);
  b.endAsks(e);
  return e;
}

/** `b.actor`, a chat, makes a task its own. One that already is, and could begin, is in progress by that. → the entry. */
export function takeEntry(b, id) {
  const old = b.entry(id);
  if (!old.status) refuse("NO_TASK", { id });
  if (old.status === "done") refuse("DONE", { id });
  if (old.assignee === b.actor) return old.status === "open" && !b.stands(old).waitsFor.length ? changeEntry(b, id, { status: "in_progress" }, null) : old;
  const { assignee, takeable } = b.stands(old);
  const e = takeable ? store.takeBoardEntry(id, old.assignee, b.stamp()) : null;
  if (!e) refuse("TAKEN", { id, who: assignee ?? store.boardEntry(id).assignee });
  b.put(e);
  const row = b.log(e, "assign", { detail: { from: old.assignee, to: e.assignee } });
  if (old.status !== e.status) b.log(e, "status", { detail: { from: old.status, to: e.status } });
  b.followed(e, row);
  // It promised a result: ends it in silence, its parent is woken (chats/child-reports.js, the net). Given back, it owes it no more.
  if (b.parent && store.familyOf(b.actor).wakeMode !== "never") store.setOwes(b.actor, { byTake: true });
  return e;
}

/**
 * `b.actor` starts the chat `childId` for this task (chats/child-chats.js): it must be free or the actor's own. The child reads it in its
 * first message, so it is not woken for it; while the task waits, it stays `open`, and its becoming free wakes the child. What the actor
 * had taken it still owes. `by`: the chat the new one reports to, in whose name it has the task. → the entry.
 */
export function putOn(b, id, childId, { by = b.actor } = {}) {
  const old = b.entry(id);
  if (old.status === "done") refuse("DONE", { id });
  const { assignee, waitsFor } = b.stands(old);
  if (assignee && assignee !== b.actor && !b.members.get(assignee)?.archived) refuse("TAKEN", { id, who: assignee });
  const status = waitsFor.length ? "open" : "in_progress";
  const e = b.put(store.changeBoardEntry(id, { assignee: childId, assignedBy: by, status }, b.stamp()));
  const row = b.log(e, "assign", { detail: { from: old.assignee, to: childId, start: true } });
  if (old.status !== status) b.log(e, "status", { detail: { from: old.status, to: status } });
  b.followed(e, row);
  return e;
}

const REPORTED = Object.freeze({ working: "in_progress", done: "done", blocked: "blocked", question: "blocked" });
/** The report of `b.actor` moves its own task `id`, and stands there as a reply; `working` only moves it. → the entry. */
export function reportTask(b, id, { state, text, refs }) {
  const e = b.entry(id);
  if (!e.status || b.stands(e).assignee !== b.actor) refuse("NOT_YOURS", { id });
  const now = changeEntry(b, id, { status: REPORTED[state] }, null, { reporting: true });
  // A full entry must not cost the report.
  if (state !== "working" && store.boardReplies(id).length < BOARD_CAP.replies) addReply(b, id, { text, refs }, { kind: "report", state });
  store.addReport(b.actor, { state, text, refs: [boardRef(id), ...refs] });
  return now;
}

/**
 * A person takes `chatIds` from the tree of `from` into that of `to` (../chats/team.js), in the transaction of the caller: the unfinished tasks they work on among themselves go
 * along, with all that was said there and under the same key, so whoever reports on one still finds it. Of a board of their own that is every task somebody has, with what stands
 * before it. Elsewhere it is what one of them wrote and gave to one of them; a task of the others stays, and becomes free. What once came from a board of their own (log row
 * `moved`) goes back to it, the finished ones too.
 */
export function tasksGoAlong(chatIds, from, to) {
  if (from === to) return;
  const going = new Set(chatIds), own = going.has(from);
  const byId = new Map(store.boardEntries(from).map((e) => [e.id, e]));
  const along = new Set();
  const origins = new Map(); // of what came here from a board of their own
  const goes = (e) => {
    if (!e || along.has(e.id) || !isOpenTask(e)) return;
    along.add(e.id);
    for (const id of e.after) goes(byId.get(id));
  };
  for (const e of byId.values()) {
    if (own) { if (going.has(e.assignee)) goes(e); continue; }
    const origin = store.boardLog(e.id).findLast((r) => r.kind === "moved")?.detail.origin;
    if (going.has(origin) && !e.deletedAt && (!e.assignee || going.has(e.assignee)) && (isOpenTask(e) || origin === to)) { origins.set(e.id, origin); along.add(e.id); }
    else if (isOpenTask(e) && [e.author, e.assignee, e.assignedBy].every((id) => going.has(id))) along.add(e.id);
  }
  if (!along.size) return;
  const version = store.moveBoardEntries([...along], from, to);
  for (const id of along) store.addBoardLog({ rootId: to, entryId: id, version, kind: "moved", actor: SYSTEM, actorName: "", at: Date.now(), detail: { origin: origins.get(id) ?? from } });
  // The board of one's own is that of nobody now: whoever still looks at it is in the tree of the other one.
  store.afterCommit(() => { for (const id of new Set([from, to].map(treeRoot))) broadcast(boardEvent(readBoard(id))); });
}

/** These chats are no longer in the tree: their unfinished tasks are free, their questions and what they follow is over. By the server. */
export function freeTasksOf(b, chatIds) {
  const gone = new Set(chatIds.filter((id) => !b.members.has(id)));
  for (const old of [...b.byId.values()].filter((e) => isOpenTask(e) && gone.has(e.assignee))) {
    const e = b.put(store.changeBoardEntry(old.id, { assignee: null, assignedBy: null, ...(old.status === "in_progress" ? { status: "open" } : {}) }, b.stamp()));
    const row = b.log(e, "freed", { detail: { from: old.assignee, to: null } });
    b.returned(e, old, row);
    b.followed(e, row);
  }
  for (const id of gone) if (store.dropBoardPerson(b.rootId, id)) { b.stamp(); b.askChanged = true; }
}

/**
 * `kind`, `state`: a report of a child chat stands here as a reply too. `version`: what the person had read when they wrote it. A question
 * asked after it is not answered by this reply and stays open; null: it answers all of them. → the reply.
 */
export function addReply(b, id, { text, refs = [], mentions = [] }, { kind = "reply", state = null, version = null } = {}) {
  const e = b.entry(id);
  b.read(e, version, []); // what others changed does not matter here, only that there was this version
  b.people(mentions);
  if (store.boardReplies(id).length >= BOARD_CAP.replies) refuse("LIMIT", { field: "replies", max: BOARD_CAP.replies });
  const r = store.addBoardReply(e, { text, refs, mentions, state }, b.stamp());
  const askers = b.actor === HUMAN ? b.askers(e, version) : [];
  const row = b.log(e, kind, { replyN: r.n, text: r.text, wordsBy: r.wordsBy, detail: b.asked(e, askers, version) });
  if (b.actor === HUMAN) { b.answered(e, row, askers); b.endAsks(e, null, version); }
  b.mentioned(e, mentions, row);
  b.followed(e, row);
  return r;
}

function freshReply(b, id, n, version) {
  const e = b.entry(id);
  const r = b.reply(e, n);
  if (r.deletedAt) refuse("UNKNOWN_ENTRY", { id: replyName(e, n) });
  if (version !== null && (r.version > version || version > b.version)) {
    const row = store.boardLog(id).filter((x) => x.version > version && (x.replyN === n || x.detail.reply === n)).at(-1);
    refuse("STALE", { id, who: row?.actor ?? r.author, name: row?.actorName ?? r.authorName });
  }
  return { e, r };
}
/** → the reply. */
export function changeReply(b, id, n, fields, version) {
  const { e, r } = freshReply(b, id, n, version);
  return rewordReply(b, e, r, Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(r[k], v))));
}
function rewordReply(b, e, r, patch) {
  if (!Object.keys(patch).length) return r;
  if ("text" in patch) patch.wordsBy ??= wordsByAfter(r, b.actor);
  const now = store.changeBoardReply(e.id, r.n, patch, b.stamp());
  if ("text" in patch) b.followed(e, b.log(e, "reply_text", { replyN: r.n, text: now.text, wordsBy: now.wordsBy }));
  if ("refs" in patch) b.log(e, "links", { detail: { fields: ["refs"], reply: r.n } });
  return now;
}

/** Into the trash. What waited for it waits no longer, and the questions to the person there are over: a chat whose question another chat deletes hears of it. */
export function deleteEntry(b, id, version) {
  const old = b.entry(id);
  b.read(old, version, null);
  b.sawAsks(old, version);
  const e = b.put(store.changeBoardEntry(id, { deletedAt: b.stamp().at, deletedBy: b.actor }, b.stamp()));
  const row = b.log(e, "delete");
  b.followed(e, row);
  if (b.actor !== HUMAN) for (const a of b.askers(e)) if (!b.members.get(a).archived) b.wake(a, "followed", e, row);
  b.endAsks(e);
  return e;
}
export function deleteReply(b, id, n, version) {
  const { e, r } = freshReply(b, id, n, version);
  const now = store.changeBoardReply(id, r.n, { deletedAt: b.stamp().at, deletedBy: b.actor }, b.stamp());
  b.followed(e, b.log(e, "delete", { detail: { reply: r.n } }));
  return now;
}

/** Out of the trash. In there it was left out of everything, so whoever has a task by it hears of it as if it were new. → the entry. */
export function restoreEntry(b, id) {
  const old = b.entry(id, { trash: true });
  const patch = restored(old, b.actor);
  const e = b.put(store.changeBoardEntry(id, patch, b.stamp()));
  if (patch.wordsBy) for (const r of store.boardReplies(id)) if (r.humanWords) store.changeBoardReply(id, r.n, { wordsBy: patch.wordsBy }, b.stamp());
  b.full();
  const row = b.log(e, "restore");
  if (!b.anew(e, row) && e.after.length) b.returned(e, old, row); // free by now, and nobody was told
  b.followed(e, row);
  return e;
}
/** A deleted reply comes back; with `toVersion` the wording it had then. → the reply. */
export function restoreReply(b, id, n, toVersion = null) {
  const e = b.entry(id);
  const r = b.reply(e, n);
  if (toVersion === null && !r.deletedAt) refuse("NOT_IN_TRASH", { id: replyName(e, n) });
  const then = toVersion === null ? null : store.boardLog(id).findLast((x) => x.replyN === n && x.version === toVersion && x.text !== null) || refuse("FIELD", { field: "toVersion" });
  let now = r;
  if (r.deletedAt) {
    now = store.changeBoardReply(id, n, restored(r, b.actor), b.stamp());
    b.followed(e, b.log(e, "restore", { detail: { reply: n } }));
  }
  return then ? rewordReply(b, e, now, wordingOf(now, then, ["text"])) : now;
}
/** The person brings back a wording of then as a new version; whose words it was, it is again. → the entry. */
export function restoreWording(b, id, then, version) {
  const old = b.entry(id);
  const row = store.boardWordingAt(id, then) || refuse("FIELD", { field: "version" });
  b.read(old, version, ["title", "text"]);
  const patch = wordingOf(old, row, ["title", "text"]);
  if (!Object.keys(patch).length) return old;
  const e = b.put(store.changeBoardEntry(id, patch, b.stamp()));
  b.full();
  b.followed(e, b.log(e, "text", { title: e.title, text: e.text, wordsBy: e.wordsBy }));
  return e;
}
/** The patch from `now` to the wording `then`; nothing if it reads the same and is the same one's. */
const wordingOf = (now, then, keys) => (keys.every((k) => now[k] === then[k]) && now.wordsBy === then.wordsBy ? {} : { ...Object.fromEntries(keys.map((k) => [k, then[k]])), wordsBy: then.wordsBy });

/** Out of the trash for good — `id` null: all of it. Only for the person. → how many. */
export function dropForGood(b, id = null) {
  const gone = id === null ? [...b.byId.values()].filter((e) => e.deletedAt) : [b.entry(id, { trash: true })];
  if (gone.length) b.stamp();
  for (const e of gone) { store.dropBoardEntry(e.id); b.byId.delete(e.id); }
  return gone.length;
}

/** `b.actor`, a chat, hears of every change of an entry or of entries with a tag — or no longer. → what it follows now. */
export function follow(b, { id = null, tag = null, on = true }) {
  if (id !== null && on) b.entry(id);
  // What it followed in a tree it has left is over.
  for (const f of store.boardFollowsOf(b.actor)) if (f.rootId !== b.rootId) store.setBoardFollow(f.rootId, b.actor, f, false);
  store.setBoardFollow(b.rootId, b.actor, id !== null ? { entryId: id } : { tag: tagKey(tag) }, on);
  const all = store.boardFollowsOf(b.actor);
  if (all.length > BOARD_CAP.follows) refuse("LIMIT", { field: "follows", max: BOARD_CAP.follows });
  return all;
}
