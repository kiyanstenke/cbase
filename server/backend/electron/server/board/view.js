// What is READ of a board: the rows of a whole tree at once, in the form ./wire.js works on. The routes, the tool, the export and every
// change read through here, so all of them see the same tree.

import * as store from "../store.js";
import { T } from "../i18n.js";
import { treeRoot } from "../chats/genus.js";
import { memberState, treeMembers } from "../chats/tree.js";
import { HUMAN, SYSTEM, tagKey } from "./rules.js";
import { entryOf } from "./wire.js";

/**
 * The board `chatId` belongs to, as `ctx` of ./wire.js; without one `version` 0 and no entries. `states`: also role and state of every
 * chat, which cost queries per chat — only who shows them asks. A question of a chat that left the tree is none any more.
 */
export function readBoard(chatId, { states = false } = {}) {
  const rootId = treeRoot(chatId);
  const members = new Map(treeMembers(chatId).map(({ chat }) => [chat.id, {
    id: chat.id, title: chat.title || "", archived: Boolean(chat.archivedAt), ...(states ? { role: store.familyOf(chat.id).role, state: memberState(chat) } : {}),
  }]));
  return {
    rootId, version: store.boardVersion(rootId), entries: store.boardEntries(rootId), members,
    asks: store.boardAsks(rootId).filter((a) => members.has(a.chatId)), replyCounts: store.boardReplyCounts(rootId),
  };
}

/**
 * Boards for one look at many chats: `read(rootId)` → readBoard's `ctx` with `byId` (Map entry id → entry), read ONCE and again only when the
 * board has changed. For one synchronous pass, not to be kept: that a chat was moved or renamed raises no version.
 */
export function boardReader() {
  const boards = new Map();
  return (rootId) => {
    const known = boards.get(rootId);
    if (known && known.version === store.boardVersion(rootId)) return known;
    const ctx = readBoard(rootId);
    boards.set(rootId, Object.assign(ctx, { byId: new Map(ctx.entries.map((e) => [e.id, e])) }));
    return ctx;
  };
}

/** Who hears of a change of `entry` because it follows it or one of `tags`: chats of the tree outside the archive. The waking and what a person reads before they answer ask HERE. */
export const followersOf = (entry, { rootId, members }, tags = entry.tags) =>
  store.boardFollowers(rootId, entry.id, [...new Set(tags.map(tagKey))]).filter((id) => members.get(id)?.archived === false);

/** Entry id → time of its newest reply, for `inOrder`. */
export const lastReplies = (ctx) => new Map([...ctx.replyCounts].map(([id, r]) => [id, r.lastAt]));

const THEN_MAX = 5;
/**
 * What the person had before them when they answered: Map number of a reply of theirs → `[{ n, text }]`, the replies before it that a chat
 * has reworded or deleted since, as they read then, the newest first. At most five; that a reply was reworded, it says itself (`changedAt`).
 */
export function repliesThen(entryId, replies) {
  const gone = (r) => Boolean(r.deletedAt) && r.deletedBy !== HUMAN;
  const answers = replies.filter((r) => r.author === HUMAN && !r.deletedAt);
  if (!answers.length || !replies.some((r) => gone(r) || (r.changedAt && !r.deletedAt))) return new Map();
  const log = store.boardLog(entryId).filter((x) => x.replyN !== null && x.text !== null);
  return new Map(answers.map((a) => {
    const said = log.find((x) => x.replyN === a.n); // a reply as it was first written never falls from the log
    const then = said ? replies.filter((r) => r.n < a.n && (gone(r) ? r.version > said.version : !r.deletedAt))
      .map((r) => ({ n: r.n, now: r.deletedAt ? null : r.text, text: log.findLast((x) => x.replyN === r.n && x.id < said.id)?.text }))
      .filter((r) => r.text !== undefined && r.text !== r.now) : [];
    return [a.n, then.reverse().slice(0, THEN_MAX).map(({ n, text }) => ({ n, text }))];
  }));
}

/** One entry in full, as web and iOS get it. */
export function entryView(entry, ctx) {
  const replies = store.boardReplies(entry.id);
  return entryOf(entry, replies, (v) => store.boardWordingAt(entry.id, v), ctx, { then: repliesThen(entry.id, replies), followers: followersOf(entry, ctx) });
}

/** How an actor is called in a sentence. `reader`: who reads it (what an agent reads is English); `name`: what a chat was called when it acted. */
export function nameOf(actor, ctx, { reader = null, name = "" } = {}) {
  if (actor === HUMAN) return reader === HUMAN ? T("you##board") : "the person";
  if (actor === SYSTEM) return "cbase";
  return (ctx.members.get(actor)?.title ?? name) || T("Untitled");
}
