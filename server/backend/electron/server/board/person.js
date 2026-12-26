// What the PERSON is told of a board: the rows of the outbox with the target `human` (./change.js) become notices of kinds that exist
// already, `question` for what waits for them (rules.js isForPerson) and `info` for a task of theirs that has nobody any more.
//
// A notice goes out when an entry begins to wait for the person, or when another chat asks there; a second reason while it waits already is
// silent. It is settled as soon as the entry waits for them no longer, whoever saw to that: they answered, the chat took its question
// back, the task went to somebody else, the entry or its tree is gone, or the tree is in the archive, where nobody can answer.
// It leads to the entry on the board of the TOPMOST chat, whichever chat asked (the text names that one): a chat below may be moved out of
// the tree, deleted or archived while the entry goes on waiting, and the way through it would end nowhere. `requestId` "board:3" ties the two together and is no question
// card, so nothing that answers a card of the chat touches it (services.js resolveNotices).

import * as store from "../store.js";
import { T } from "../i18n.js";
import { openNotices, recordNotice, resolveNotices } from "../services.js";
import { HUMAN, effective, entryKey, isForPerson } from "./rules.js";
import { boardReader } from "./view.js";
import { cut } from "./wire.js";

const BODY_MAX = 200;
const requestOf = (entryId) => `board:${entryId}`;

const isArchived = (ctx) => ctx.members.get(ctx.rootId).archived;
/** `{ e, ctx, stands, askers, forPerson }` of an entry, null when it is gone. */
function standing(entryId, board) {
  const e = store.boardEntry(entryId);
  if (!e || !store.getChat(e.rootId)) return null;
  const ctx = board(e.rootId);
  const askers = ctx.asks.filter((a) => a.entryId === e.id).map((a) => a.chatId);
  const stands = effective(e, ctx.members, ctx.byId);
  return { e, ctx, stands, askers, forPerson: isForPerson(e, askers, stands.waitsFor) };
}

/** Tells the person what is due and settles what waits for them no longer. */
export function tellPerson(board = boardReader()) {
  const read = (entryId) => standing(entryId, board);
  const rows = store.openBoardWakes({ target: HUMAN, held: false });
  for (const w of rows) {
    try { tell(w, read(w.entryId)); } catch (x) { console.error("[board] notice:", entryKey(w.entryId), x?.message || x); }
    store.boardWakesDelivered([w.id]); // a notice that cannot be made is not made at the next look either
  }
  for (const requestId of openNotices("question")) {
    const id = /^board:(\d+)$/.exec(requestId)?.[1];
    const now = id && read(Number(id));
    if (id && (!now?.forPerson || isArchived(now.ctx))) resolveNotices({ requestId, kinds: ["question"] });
  }
}

function tell(w, now) {
  if (!now || isArchived(now.ctx)) return;
  const { e, ctx, stands, askers } = now;
  // Who asks and gives the entry to the person in ONE change has one row for both, with the stronger reason.
  const asked = w.reason === "mentioned" || ctx.asks.some((a) => a.entryId === e.id && a.chatId === w.actor && a.at === w.at);
  const mine = asked ? askers.includes(w.actor) : now.forPerson && stands.assignee === HUMAN;
  const nobodys = w.reason === "free" && stands.takeable && !stands.waitsFor.length;
  if (!mine && !nobodys) return;
  if (mine && !asked && openNotices("question").has(requestOf(e.id))) return;
  const log = store.boardLogRow(w.logId);
  const said = asked && log?.replyN ? store.boardReply(e.id, log.replyN)?.text : e.text;
  const who = ctx.members.get(w.actor)?.title || log?.actorName || "";
  const chat = store.getChat(ctx.rootId);
  const text = mine ? [who, String(said || "").replace(/\s+/g, " ").trim()].filter(Boolean).join(": ") : T("Nobody works on it.");
  recordNotice({
    kind: mine ? "question" : "info", title: mine ? T`For you: ${e.title}` : T`Free on the board: ${e.title}`, body: cut(text, BODY_MAX),
    chatTitle: chat.title || "", chatId: chat.id, projectId: chat.projectId || null, workspaceId: chat.workspaceId || null,
    collapseId: `board-${e.id}`, boardEntry: entryKey(e.id), ...(mine ? { requestId: requestOf(e.id) } : {}),
  });
}
