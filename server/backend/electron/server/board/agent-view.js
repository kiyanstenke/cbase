// What an AGENT reads of a board (action `read`, and the entry in a refusal): the forms of README.md. Chats are addresses here, so that what
// is read can be written back; the reader itself is "me". One answer has at most BOARD_CAP.read characters, measured the way the tool hands
// it to the model, and what does not fit is said in `more` with the `offset` to read on with — nothing is left out in silence.

import { branchNow, ownWorktree } from "../runs/own-worktree.js";
import * as store from "../store.js";
import { BOARD_CAP, HUMAN, SYSTEM, effective, entryKey, inOrder, tagKey, versionOf } from "./rules.js";
import { EARLIER_MAX, cut } from "./wire.js";
import { BOARD_NOTE, MORE } from "./wording.js";
import { lastReplies, repliesThen } from "./view.js";

const MORE_MAX = 250; // room for `more`, which is written last
const CHATS_MAX = 6000; // of the list: what the chats may take at most
const NAME_MAX = 60;
const ROLE_MAX = 100;
const size = (x) => JSON.stringify(x, null, 2).length; // as mcp/cbase-mcp.js writes a result
const fits = (answer, spare = 0) => size(answer) <= BOARD_CAP.read - MORE_MAX - spare;
const some = (list) => (list.length ? list : undefined); // an empty list is no field
/** The most of 0 … `max` for which `ok` holds; `ok` holds up to some number and no further. */
function most(max, ok) {
  let low = 0, high = max;
  while (low < high) { const n = Math.ceil((low + high) / 2); if (ok(n)) low = n; else high = n - 1; }
  return low;
}

/** An actor as an agent writes it: "me", "human", "chat:<id>" — or, no longer in the tree, only its name. null = nobody. */
export function addressOf(actor, ctx, me, name = "") {
  if (!actor) return null;
  if (actor === me) return "me";
  if (actor === HUMAN) return HUMAN;
  if (actor === SYSTEM) return "cbase";
  return ctx.members.has(actor) ? `chat:${actor}` : `${name ? JSON.stringify(cut(name, NAME_MAX)) : "a chat"} (no longer in this tree)`;
}
/** Where the paths among the references are found, if their author works in a worktree of its own. */
function placeOf(actor, refs, me) {
  const w = refs.length && actor !== me ? ownWorktree(store.getChat(actor)) : null;
  return w ? { branch: branchNow(w), dir: w.dir } : undefined;
}
const byId = (ctx) => new Map(ctx.entries.map((e) => [e.id, e]));

/** `read` without `id`. `assignee`: an actor, null = nobody, undefined = all. */
export function agentList(ctx, me, { status, assignee, tag, trash = false, offset = 0 } = {}) {
  const all = byId(ctx);
  const stands = (e) => effective(e, ctx.members, all);
  const wanted = ctx.entries.filter((e) => Boolean(e.deletedAt) === trash && (status === undefined || e.status === status)
    && (assignee === undefined || (stands(e).assignee === assignee && Boolean(e.status))) && (tag === undefined || e.tags.some((t) => tagKey(t) === tagKey(tag))));
  const rows = (trash ? wanted.sort((a, b) => b.deletedAt - a.deletedAt || b.id - a.id) : inOrder(wanted, lastReplies(ctx))).slice(offset);
  const chats = [...ctx.members.values()].map((m) => ({ address: `chat:${m.id}`, title: cut(m.title, NAME_MAX), ...(m.id === me ? { you: true } : {}), ...(m.role ? { role: cut(m.role, ROLE_MAX) } : {}), state: m.archived ? "archived" : m.state }));
  const listed = most(chats.length, (n) => size(chats.slice(0, n)) <= CHATS_MAX);
  const answer = { note: BOARD_NOTE, more: "", version: ctx.version, entries: [], chats: chats.slice(0, listed), trash: ctx.entries.filter((e) => e.deletedAt).length };
  for (const e of rows) {
    const { assignee: who, waitsFor } = stands(e);
    answer.entries.push({
      id: entryKey(e.id), title: e.title, ...(e.status ? { status: e.status } : {}), ...(who ? { assignee: addressOf(who, ctx, me) } : {}), waitsFor: some(waitsFor.map(entryKey)),
      ...(e.pinned ? { pinned: true } : {}), tags: some(e.tags), replies: ctx.replyCounts.get(e.id)?.count || 0, by: addressOf(e.author, ctx, me, e.authorName), version: versionOf(e),
    });
    if (!fits(answer)) { answer.entries.pop(); break; }
  }
  const left = rows.length - answer.entries.length;
  answer.more = [left ? MORE.entries(left, offset + answer.entries.length) : "", listed < chats.length ? MORE.chats(chats.length - listed) : ""].filter(Boolean).join(" ");
  return answer;
}

/**
 * `read` with `id`. `offset` is a place in what there is to read: first the characters of the text, then the replies, the newest first.
 * Only an answer that has some of the text carries the other fields; the ones after it have the replies alone. `spare`: characters to
 * leave for what the caller puts around it.
 */
export function agentEntry(e, ctx, me, offset = 0, spare = 0) {
  const who = (actor, name) => addressOf(actor, ctx, me, name);
  const text = [...e.text];
  const all = store.boardReplies(e.id);
  const replies = all.filter((r) => !r.deletedAt).reverse();
  const then = repliesThen(e.id, all);
  const { assignee, waitsFor } = effective(e, ctx.members, byId(ctx));
  const answer = {
    note: BOARD_NOTE, more: "",
    entry: {
      id: entryKey(e.id), title: e.title,
      ...(offset === 0 || offset < text.length ? {
        text: "", words: e.humanWords ? "human" : "agent", ...(e.restoredBy ? { restoredBy: who(e.restoredBy) } : {}), status: e.status, assignee: who(assignee), assignedBy: who(e.assignedBy),
        after: e.after.map(entryKey), waitsFor: waitsFor.map(entryKey), refs: e.refs, refsBy: who(e.refsBy), place: placeOf(e.refsBy, e.refs, me), tags: e.tags, pinned: e.pinned, pinnedBy: who(e.pinnedBy),
      } : {}),
      by: who(e.author, e.authorName), version: versionOf(e), replies: [],
    },
  };
  let at = offset;
  if (at < text.length) {
    const upTo = (k) => { answer.entry.text = text.slice(offset, offset + k).join(""); return fits(answer, spare); };
    const n = most(text.length - offset, upTo);
    upTo(n);
    at += n;
  }
  const more = [];
  if (at < text.length) more.push(MORE.text(at));
  else for (const r of replies.slice(at - text.length)) {
    const asked = r.toVersion < e.textVersion ? store.boardWordingAt(e.id, r.toVersion) : null;
    const reply = {
      n: r.n, by: who(r.author, r.authorName), words: r.humanWords ? "human" : "agent", text: r.text, ...(r.state ? { state: r.state } : {}), refs: some(r.refs), place: placeOf(r.author, r.refs, me),
      version: r.version, at: new Date(r.at).toISOString(), ...(r.changedAt ? { changedAt: new Date(r.changedAt).toISOString() } : {}),
      ...(asked ? { earlier: { title: asked.title, text: cut(asked.text, EARLIER_MAX) } } : {}), earlierReplies: some((then.get(r.n) || []).map((x) => ({ n: x.n, text: cut(x.text, EARLIER_MAX) }))),
    };
    answer.entry.replies.push(reply);
    if (!fits(answer, spare)) {
      if (at > offset) { answer.entry.replies.pop(); break; } // the next answer begins with it
      // Not even alone: it is cut, or nobody could ever read on.
      const whole = [...r.text];
      const first = (k) => { reply.text = `${whole.slice(0, k).join("")}…`; return fits(answer, spare); };
      if (!first(0)) delete reply.refs;
      first(most(whole.length, first));
      more.push(MORE.cut(r.n));
    }
    at += 1;
  }
  const left = text.length + replies.length - at;
  if (at >= text.length && left > 0) more.push(MORE.replies(left, at));
  answer.more = more.join(" ");
  return answer;
}
