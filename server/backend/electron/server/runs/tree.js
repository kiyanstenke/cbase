// What a run carries of its chat's family — the parent chat and the child chats its agents started. A leaf: runs/ does not import the
// domain side (chats/tree.js), it registers here (server.js, setTreeSource), the same setter pattern as setTurnPreamble in do-run.js.
//
//   familyPrompt(chat, toolset)   the FIXED part, for the system prompt: how a child chat reports, and the chat's role. It changes only
//                                 when a person changes the role or detaches the chat — nothing volatile may stand here (prompt cache).
//   treeDigest(chat, toolset)     the volatile part, for the INPUT of a turn (like runs/hints.js): what happened in the tree since this
//                                 chat's last turn. → `{ text, carried() }` or null; `carried` once the turn really begins with it.
//   digestSeen(chatId)            the turn that carried it is over: only now does its watermark count — a turn that dies with the
//                                 server is repeated and carries the same digest again.
// Unset or throwing: nothing is carried (logged), the run goes on.

let source = null;
export function setTreeSource(s) { source = s && typeof s === "object" ? s : null; }

function ask(what, chatId, fn, otherwise) {
  if (!source) return otherwise;
  try { return fn() ?? otherwise; } catch (e) { console.error(`[tree] ${what}:`, chatId, e?.message || e); return otherwise; }
}
export const familyPrompt = (chat, toolset = "") => ask("prompt", chat?.id, () => source.prompt(chat, toolset || ""), "");
export const treeDigest = (chat, toolset = "") => ask("digest", chat?.id, () => source.digest(chat, toolset || ""), null);
export const digestSeen = (chatId) => { ask("watermark", chatId, () => source.seen(chatId), null); };
