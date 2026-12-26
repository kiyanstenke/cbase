// The outbox on its way out: which rows of `board_wakes` (written by ./change.js) may go, whether their reason still holds, and what is said.
// Getting it into a chat is not decided here (../chats/child-reports.js settles a chat, ../chats/wake.js writes the message); what the
// PERSON is told of: ./person.js.
//
//   boardTurnOver(chatId)          the turn of a chat is over, however it ended: what it held back may go
//   boardParts(chatId)             what this chat is to hear now, as parts of ./board-message.js; rows whose reason is over fall
//   boardPartsDelivered(chat, …)   it has them: the rows are done, and a child its parent asked for something owes a result
//   partsNow(parts, chatId)        those of a message still unread as they stand now, without the ones whose reason is over
//   freeLeavers()                  the tasks of chats that left their tree are free
//
// A REASON IS LOOKED AT WHEN IT GOES, not when it was written: a task given to A and then to B in one turn calls only B, one that was `done`
// for a moment sets nobody free, and one that is opened again takes back the `free` of what waits for it. What falls is read in the digest.
// What is said of it is looked at again in the same way: until the message is read, title and text are those of now.
// Only the person's word is not taken back by anybody but the person, nor reworded: it reaches the chat it was said to although a chat deleted
// or reworded it in between, and although that chat has left the tree.
//
// `read`: view.js boardReader; who looks at many chats in one go hands the same one to all.

import * as store from "../store.js";
import { isAgentChild, treeRoot } from "../chats/genus.js";
import { boardChange, freeTasksOf, isTaken } from "./change.js";
import { HUMAN, SYSTEM, effective } from "./rules.js";
import { EXCERPT_MAX } from "./board-message.js";
import { boardReader } from "./view.js";
import { cut, whoOf } from "./wire.js";

export const boardTurnOver = (chatId) => { store.releaseBoardWakes(chatId); };

/** The log row of a wake with the reply it is about, as that stands now. */
function what(w) {
  const log = store.boardLogRow(w.logId);
  return { log, reply: log?.replyN ? store.boardReply(w.entryId, log.replyN) : null };
}
const inTree = (w, ctx) => treeRoot(w.target) === ctx.rootId;
/** Said to this chat by the person: it does not matter where the chat stands now. */
const isWord = (reason, actor) => actor === HUMAN && ["answer", "mentioned"].includes(reason);
/** `w`: `{ reason, target, actor, entryId, logId }`. */
function holds(w, ctx) {
  const e = ctx.byId.get(w.entryId);
  if (!e || (!isWord(w.reason, w.actor) && !inTree(w, ctx))) return false;
  const { log, reply } = what(w);
  const over = (row) => Boolean(row?.deletedAt) && (w.actor !== HUMAN || row.deletedBy === HUMAN);
  if (w.reason === "answer") return !over(reply);
  if (w.reason === "mentioned") return !over(e) && !over(reply);
  if (w.reason === "followed") return !e.deletedAt || (log?.kind === "delete" && !log.detail.reply);
  const { assignee, takeable, waitsFor } = effective(e, ctx.members, ctx.byId);
  if (!e.status || e.status === "done" || e.deletedAt || waitsFor.length) return false;
  return assignee === w.target || (w.reason === "free" && takeable);
}

/** `{ text, by }`: what is shown of it, and whose words that is — of what is no text, cbase says what happened. */
function shown(w, e, ctx) {
  const entry = { text: e.text, by: e.wordsBy };
  if (w.reason === "assigned" || w.reason === "free") return entry;
  const { log, reply } = what(w);
  if (reply) {
    // The person's words as the person wrote them last, whatever a chat has made of them since: reworded or deleted.
    const words = w.actor !== HUMAN || reply.deletedBy === HUMAN ? undefined
      : reply.wordsBy === HUMAN ? reply.text : store.boardLog(w.entryId).findLast((r) => r.replyN === reply.n && r.wordsBy === HUMAN && r.text !== null)?.text;
    if (words !== undefined) return { text: words, by: HUMAN };
    return reply.deletedAt ? { text: `reply ${reply.n} is deleted`, by: SYSTEM } : { text: reply.text, by: reply.wordsBy };
  }
  if (w.reason === "mentioned") return entry;
  const said = (text) => ({ text, by: SYSTEM });
  const name = (a) => (a === HUMAN ? "the person" : a ? `chat:${a}` : "nobody");
  switch (log?.kind) {
    case "status": return said(`status is now ${log.detail.to}`);
    case "assign": case "freed": return said(`now assigned to ${name(log.detail.to)}`);
    case "delete": return said(log.detail.reply ? `reply ${log.detail.reply} is deleted` : "it is in the trash");
    case "restore": return said("it is back from the trash");
    default: return entry;
  }
}

/** Which questions an answer was given to (./change.js Board.asked), as `w.target` is to hear it: README.md, "The waking message". */
function askedOf(w, log, ctx) {
  const all = w.reason === "answer" ? (log?.detail.asked || []).map((a) => ({ ...a, name: ctx.members.get(a.by)?.title ?? a.name })) : [];
  if (!all.length) return {};
  const own = all.find((a) => a.by === w.target)?.texts || [];
  const instead = log.detail.instead === w.target ? all.filter((a) => a.archived) : [];
  return { asked: { own, instead: instead.map(({ name, texts }) => ({ name, texts })), others: all.filter((a) => a.by !== w.target && !instead.includes(a)).map((a) => a.name) } };
}

function partOf(w, ctx) {
  const e = ctx.byId.get(w.entryId);
  const { text, by } = shown(w, e, ctx);
  const log = store.boardLogRow(w.logId);
  const who = (actor, name = "") => { const { kind, chatId, title } = whoOf(actor, ctx.members, name); return { kind, chatId, title }; };
  const spoken = w.actor === HUMAN && by === HUMAN;
  return {
    kind: "board", reason: w.reason, entryId: w.entryId, title: e.title, titleBy: who(e.wordsBy, e.authorName), actor: who(w.actor, log?.actor === w.actor ? log.actorName : ""),
    text: spoken ? text : cut(text, EXCERPT_MAX), textBy: who(by, e.authorName), wakeId: w.id, logId: w.logId, ...(w.reason === "free" ? { assignedBy: e.assignedBy } : {}),
    ...askedOf(w, log, ctx), ...(inTree(w, ctx) ? {} : { elsewhere: true }),
  };
}

/** What the chat is to hear now, the oldest first. */
export function boardParts(chatId, read = boardReader()) {
  const parts = [], over = [];
  for (const w of store.openBoardWakes({ target: chatId, held: false })) {
    const ctx = read(w.rootId);
    if (holds(w, ctx)) parts.push(partOf(w, ctx)); else over.push(w.id);
  }
  store.dropBoardWakes(over);
  return parts;
}

/** Does this part ask something of `chat` in the name of its parent? */
const asks = (p, parentId) => (["assigned", "mentioned"].includes(p.reason) && p.actor.chatId === parentId) || (p.reason === "free" && p.assignedBy === parentId);
export function boardPartsDelivered(chat, parts) {
  if (!parts.length) return;
  store.boardWakesDelivered(parts.map((p) => p.wakeId));
  if (isAgentChild(chat) && parts.some((p) => asks(p, chat.parentChatId))) store.setOwes(chat.id);
}

const LINE = /^- \[b(\d+)\] (?:(?:assigned|mentioned) by "[^"]*" \(chat:([^)\s]+)\)|(free), by (?:"[^"]*" \(chat:[^)\s]+\)|the person|cbase)) — /;
/** Does the text of a message with kind "board" ask something of `chat` in the name of its parent? cbase wrote how its lines begin. */
export const boardAsksChild = (chat, text) => String(text).split("\n").some((l) => {
  const m = LINE.exec(l);
  if (!m) return false;
  return m[3] ? store.boardEntry(Number(m[1]))?.assignedBy === chat.parentChatId : m[2] === chat.parentChatId;
});

/**
 * The parts of a message that lies unread in the queue of `chatId`, as they stand now → `{ parts, over }`: `over` = those whose reason holds no
 * longer. One that says the same as before is the same object.
 */
export function partsNow(parts, chatId, read = boardReader()) {
  const over = [];
  const now = parts.map((p) => {
    if (p.kind !== "board") return p;
    const actor = p.actor.kind === "chat" ? p.actor.chatId : p.actor.kind;
    const w = { id: p.wakeId, reason: p.reason, target: chatId, actor, entryId: p.entryId, logId: p.logId };
    const root = store.boardEntry(p.entryId)?.rootId;
    if (!root && isWord(p.reason, actor)) return p; // the whole board is gone; the word was given
    if (!root || !holds(w, read(root))) { over.push(p); return p; }
    const fresh = asSent(p, partOf(w, read(root)));
    return JSON.stringify(fresh) === JSON.stringify(p) ? p : fresh;
  });
  return { parts: now.filter((p) => !over.includes(p)), over };
}
const isSpoken = (p) => p.actor.kind === "human" && p.textBy.kind === "human";
/** `fresh`, but the person's words as they were sent, under the title they were sent to: only the person rewords either. */
function asSent(p, fresh) {
  if (isSpoken(p) && !isSpoken(fresh)) return { ...p, ...(fresh.elsewhere ? { elsewhere: true } : {}) };
  return (isSpoken(p) || p.reason === "answer") && fresh.titleBy.kind !== "human" ? { ...fresh, title: p.title, titleBy: p.titleBy } : fresh;
}

/**
 * The tasks a child owes its parent a result for and could go on with: given by the parent, or taken by itself where nothing else makes the
 * debt; unfinished, not blocked, waiting for nothing. `family`: store.familyOf.
 */
export function tasksOwed(chat, { owedByTake }, read = boardReader()) {
  const tasks = store.boardTasksOf(chat.id).filter((e) => e.status !== "blocked" && (e.assignedBy === chat.parentChatId || (owedByTake && isTaken(e, chat.id))));
  if (!tasks.length) return [];
  const ctx = read(treeRoot(chat.id));
  return tasks.filter((e) => e.rootId === ctx.rootId && !effective(e, ctx.members, ctx.byId).waitsFor.length);
}

/**
 * What a chat still has to wait for that has unfinished tasks of its parent, every one of them waiting → `{ ids, comes }`, or null: something of
 * it could be done. `comes`: is each in the hands of somebody else, the person or a chat, down to what nothing stands before any more? Then the
 * parent has nothing to do about it, and the child is woken by itself. Otherwise the parent has to hear of it: nobody works on it, or it is its own.
 */
export function waitsOnOthers(chat, read = boardReader()) {
  const tasks = store.boardTasksOf(chat.id).filter((e) => e.assignedBy === chat.parentChatId);
  if (!tasks.length) return null;
  const ctx = read(treeRoot(chat.id));
  const stands = (e) => effective(e, ctx.members, ctx.byId);
  const ids = tasks.map((e) => (e.rootId === ctx.rootId ? stands(e).waitsFor : []));
  if (ids.some((w) => !w.length)) return null;
  const comes = (id) => {
    const { assignee, takeable, waitsFor } = stands(ctx.byId.get(id));
    return waitsFor.length ? waitsFor.every(comes) : assignee !== null && !takeable && assignee !== chat.parentChatId && assignee !== chat.id;
  };
  const all = [...new Set(ids.flat())];
  return { ids: all, comes: all.every(comes) };
}

/** One query, if nobody left. */
export function freeLeavers() {
  const byRoot = Map.groupBy(store.boardLeavers(), (l) => l.rootId);
  for (const [rootId, left] of byRoot) {
    const { refused } = boardChange(rootId, SYSTEM, (b) => freeTasksOf(b, left.map((l) => l.chatId)));
    if (refused) console.error("[board] freeing the tasks of chats that left:", rootId, refused.code);
  }
}

