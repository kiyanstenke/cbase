// What web and iOS are told about a board: the forms of README.md, built from the rows of store/board.js. PURE, like ./rules.js. The
// fixture server/backend/test/fixtures/board-wire/ holds one of every kind for the tests of both clients, and
// server/backend/test/board-wire.test.js holds the fixture to this file.
//
// `ctx` is a board as it was read: `{ rootId, version, entries, members, asks, replyCounts }`
//   entries      ALL of its entries, the trash included          members   Map chat id → `{ id, title, role, state, archived }`, root first
//   asks         store.boardAsks                                 replyCounts   store.boardReplyCounts

import { BOARD_CAP, HUMAN, SYSTEM, answerTargets, effective, entryKey, inOrder, isForPerson, tagKey, versionOf } from "./rules.js";

const EXCERPT_MAX = 200;
export const EARLIER_MAX = 500;
export const cut = (s, max) => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("")}…` : s; };
const wordsOf = (row) => (row.humanWords ? "human" : "agent");

/** An actor as the clients show it. `name`: what the chat was called when it acted — shown when it is no longer in the tree (`gone`). */
export function whoOf(actor, members, name = "") {
  if (actor === HUMAN || actor === SYSTEM) return { kind: actor, chatId: null, title: "", archived: false, gone: false };
  const m = members.get(actor);
  return { kind: "chat", chatId: actor, title: m ? m.title : name, archived: Boolean(m?.archived), gone: !m };
}
const whoOrNull = (actor, members) => (actor ? whoOf(actor, members) : null);
const askersOf = (entry, ctx) => ctx.asks.filter((a) => a.entryId === entry.id).map((a) => a.chatId);

function heads(entries, ctx) {
  const byId = new Map(ctx.entries.map((e) => [e.id, e]));
  const who = (actor, name) => whoOf(actor, ctx.members, name);
  return entries.map((e) => {
    const { assignee, waitsFor } = effective(e, ctx.members, byId);
    return {
      id: entryKey(e.id), title: e.title, excerpt: cut(e.text.replace(/\s+/g, " ").trim(), EXCERPT_MAX), words: wordsOf(e), restoredBy: whoOrNull(e.restoredBy, ctx.members),
      author: who(e.author, e.authorName), status: e.status, assignee: whoOrNull(assignee, ctx.members), after: e.after.map(entryKey), waitsFor: waitsFor.map(entryKey),
      refs: e.refs, refsBy: whoOrNull(e.refsBy, ctx.members), tags: e.tags, pinned: e.pinned, pinnedBy: whoOrNull(e.pinnedBy, ctx.members),
      replies: ctx.replyCounts.get(e.id)?.count || 0, forYou: isForPerson(e, askersOf(e, ctx), waitsFor),
      version: versionOf(e), createdAt: e.createdAt, changedAt: e.changedAt, changedBy: who(e.changedBy, e.changedName),
    };
  });
}
export const headOf = (entry, ctx) => heads([entry], ctx)[0];

/** One reply. `asked`: the wording it answers (store.boardWordingAt) if the entry reads differently today, else null. `then`: ./view.js repliesThen. */
function replyOf(r, asked, then, ctx) {
  const gone = Boolean(r.deletedAt);
  return {
    n: r.n, author: whoOf(r.author, ctx.members, r.authorName), words: wordsOf(r), text: gone ? "" : r.text, state: r.state, refs: gone ? [] : r.refs,
    mentions: gone ? [] : r.mentions.map((a) => whoOf(a, ctx.members)), earlier: asked && !gone ? { title: asked.title, text: cut(asked.text, EARLIER_MAX) } : null,
    earlierReplies: gone ? [] : then.map((x) => ({ n: x.n, text: cut(x.text, EARLIER_MAX) })),
    version: r.version, at: r.at, changedAt: r.changedAt, deleted: gone,
  };
}
/**
 * One entry in full. `replies`: store.boardReplies; `wordingAt(version)`: store.boardWordingAt of this entry; `then`,
 * `followers`: ./view.js repliesThen, followersOf. In place of the number of replies stand the replies themselves. `asks`: who asks the
 * person here and since which version; what an answer that carries the `version` it was written at leaves open is what was asked after it.
 */
export function entryOf(entry, replies, wordingAt, ctx, { then, followers }) {
  const answer = answerTargets(entry, askersOf(entry, ctx), ctx);
  const who = (actor) => whoOf(actor, ctx.members);
  return {
    ...headOf(entry, ctx), text: entry.text, assignedBy: whoOrNull(entry.assignedBy, ctx.members), answerGoesTo: answer.to.map(who), unreachable: answer.unreachable.map(who), followers: followers.map(who),
    asks: ctx.asks.filter((a) => a.entryId === entry.id).map((a) => ({ who: who(a.chatId), version: a.version })),
    replies: replies.map((r) => replyOf(r, r.toVersion < entry.textVersion ? wordingAt(r.toVersion) : null, then.get(r.n) || [], ctx)),
  };
}

/** `GET …/board`, also of a chat that has none yet (`version` 0). `writable`: neither the open chat nor the root is in the archive. */
export function boardOf(ctx, writable) {
  const live = ctx.entries.filter((e) => !e.deletedAt);
  const lastAt = new Map([...ctx.replyCounts].map(([id, r]) => [id, r.lastAt]));
  const tags = new Map();
  for (const t of live.flatMap((e) => e.tags)) if (!tags.has(tagKey(t))) tags.set(tagKey(t), t);
  return {
    rootId: ctx.rootId, rootTitle: ctx.members.get(ctx.rootId)?.title || "", version: ctx.version, writable, entries: heads(inOrder(live, lastAt), ctx),
    members: [...ctx.members.values()].map(({ id, title, role, state, archived }) => ({ id, title, role, state, archived })),
    tags: [...tags.values()].sort((a, b) => tagKey(a).localeCompare(tagKey(b), "en")), trash: ctx.entries.length - live.length, limits: { ...BOARD_CAP },
  };
}
/** `GET …/board/trash`: what was thrown away last stands first. */
export function trashOf(ctx) {
  const gone = ctx.entries.filter((e) => e.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt || b.id - a.id);
  return { entries: heads(gone, ctx).map((h, i) => ({ ...h, deletedAt: gone[i].deletedAt, deletedBy: whoOf(gone[i].deletedBy, ctx.members) })) };
}
/** `GET …/board/:e/versions` out of store.boardLog, the newest first: the wordings, and what else happened. */
export function versionsOf(log, ctx) {
  const newest = [...log].reverse();
  const by = (r) => whoOf(r.actor, ctx.members, r.actorName);
  const detail = ({ kind, detail: { asked, instead, start, ...d } }) => (kind === "assign" || kind === "freed" ? { ...d, from: whoOrNull(d.from, ctx.members), to: whoOrNull(d.to, ctx.members) } : d); // without what only the server reads
  return {
    versions: newest.filter((r) => r.text !== null).map((r) => ({ version: r.version, at: r.at, by: by(r), words: wordsOf(r), title: r.title, text: r.text, ...(r.replyN === null ? {} : { replyN: r.replyN }) })),
    events: newest.filter((r) => r.text === null && r.kind !== "moved").map((r) => ({ at: r.at, by: by(r), kind: r.kind, detail: detail(r) })),
  };
}
/** What every writing answers with. `woken`: actors. */
export const writtenOf = (entry, version, woken, ctx) => ({ entry, version, woken: woken.map((a) => whoOf(a, ctx.members)) });
/** The event of the global stream: read the board again, if one of these chats is open. */
export const boardEvent = (ctx) => ({ type: "board", rootId: ctx.rootId, version: ctx.version, chatIds: [...ctx.members.keys()] });
