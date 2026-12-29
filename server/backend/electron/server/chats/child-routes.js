// Routes of an agent's child chats (./child-chats.js) — the four actions of the MCP tool cbase_child_chat:
//   POST /api/chats/:id/child-chats                 start   { task, entry?, title?, sibling?, project?, fork?, worktree?, wake?, role?, model?, effort?, machine?, folder? } → 201 { chat, delivery, branch, machine?, folder?, project?, parent?, hint, entry? }
//                                                           Where somebody is waited for first (a card, a fetch) the answer is a stream: 200 from the beginning, and a no
//                                                           is `{ error, … }` in the one line it ends with (as machines/move.js)
//   GET  /api/chats/:id/child-chats                 list    → 200 { children: [{ chatId, title, address, state, report, wake, owes, role?, project?, provider, model,
//                                                                              children, branch?, worktree?, machine?, folder?, createdAt }] }
//   POST /api/chats/:id/child-chats/:child/stop     stop    → 200 { ok, stopped }
//   POST /api/chats/:id/child-chats/report          report  { state, text, refs?, entry? } → 200 { ok, state, note, entry?, notMoved? } — here `:id` is the CHILD
// `:id` is the PARENT (the calling chat). The run's markers (`ofProfile`, `workflowAgent`, `outerLoop`) come in the body or the
// query, as with cbase_agent_send — only the role "coding" passes (403 otherwise).
// What is refused or hinted here only an agent reads: English, whatever the language of the interface. What a call sets going does not
// (inUiLanguage in ./child-chats.js).
// A sub-slice of chatRoutes (./routes.js): the archive lock stands before it (an archived chat answers 409 to every POST); the
// start checks it a second time after its body (it writes).

import { NEXT, readBody, send } from "../runtime/http.js";
import * as store from "../store.js";
import { T, inEnglish } from "../i18n.js";
import { holdingStream } from "../toolchain/airlock-routes.js";
import { childChatsView, reportChildChat, startChildChat, stopChildChat } from "./child-chats.js";

const markersOf = (url) => ({
  ofProfile: url.searchParams.get("ofProfile") || "",
  workflowAgent: url.searchParams.get("workflowAgent") || "",
  outerLoop: url.searchParams.get("outerLoop") || "",
});

export async function childChatRoutes(ctx) {
  if (/^\/child-chats(?:\/|$)/.test(ctx.sub)) return inEnglish(() => forTheAgent(ctx));
  return NEXT;
}
async function forTheAgent(ctx) {
  const { req, res, url, m, id, sub, chat } = ctx;
  if (sub === "/child-chats" && m === "POST") {
    const b = await readBody(req);
    const now = store.getChat(id);
    if (!now) return send(res, 404, { error: "chat not found" });
    if (now.archivedAt) return send(res, 409, { error: T("The chat is archived — read only. Restore it first."), archived: true });
    let held = null;
    try {
      const r = await startChildChat(now, b, { hold: () => (held = holdingStream(res)).signal });
      return held ? held.end(r.body) : send(res, r.status, r.body);
    } catch (e) {
      if (!held) throw e;
      console.error("[child-chats] start:", e);
      return held.end({ error: String(e?.message || e) });
    }
  }
  if (sub === "/child-chats" && m === "GET") {
    const r = childChatsView(chat, markersOf(url));
    return send(res, r.status, r.body);
  }
  if (sub === "/child-chats/report" && m === "POST") {
    const b = await readBody(req);
    const now = store.getChat(id);
    if (!now) return send(res, 404, { error: "chat not found" });
    if (now.archivedAt) return send(res, 409, { error: T("The chat is archived — read only. Restore it first."), archived: true });
    const r = reportChildChat(now, b);
    return send(res, r.status, r.body);
  }
  const stop = m === "POST" && /^\/child-chats\/([0-9a-f-]+)\/stop$/.exec(sub);
  if (stop) {
    const b = await readBody(req); // archive: a stop starts nothing and writes no row of this chat
    const r = stopChildChat(chat, stop[1], { ofProfile: b?.ofProfile || "", workflowAgent: b?.workflowAgent || "", outerLoop: b?.outerLoop || "" });
    return send(res, r.status, r.body);
  }
  return NEXT;
}
