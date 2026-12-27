// What a run carries of its chat's family — the parent chat and the child chats its agents started. A leaf: runs/ does not import the
// domain side (chats/tree.js, board/digest.js), it registers here (server.js, setTreeSource), the same setter pattern as setTurnPreamble in do-run.js.
//
//   familyPrompt(chat, toolset)   the FIXED part, for the system prompt: how a child chat reports, and the chat's role. It changes only
//                                 when a person changes the role or detaches the chat — nothing volatile may stand here (prompt cache).
//   reportsToParent(chat, toolset) does that part tell the chat to report with cbase_child_chat? Then the loop engine offers the tool at
//                                 once (do-run.js, spec.promptedTools); in every other chat it stays behind ToolSearch.
//   digestOfTurn(chat, toolset, { resumed, typed, room, held })   the volatile part, for the INPUT of a turn (like runs/hints.js): what happened in
//                                 the tree and on its board since this chat's last turn. → `{ text, carried() }` or null; `carried` once
//                                 the turn really begins with it. EVERY beginning of a turn asks: a new run (do-run.js doRun), and inside the
//                                 running process the queue, an entry in the wait phase, a subagent's report and a wakeup (queue.js
//                                 digestOfNextTurn).
//                                 `resumed` false: the turn begins without what earlier ones were told (a fresh session, a look-back that
//                                 no longer reaches back); a compaction by the provider is reported by itself, treeForgotten. Missing =
//                                 true: a caller that does not know may not have everything told anew.
//                                 `typed`: something the person wrote is in this input, and its row is not in the history yet.
//                                 `held`: the same input was refused with these words in it: what may be the reason is only named (board/digest.js).
//                                 `room()`: how many bytes the provider still takes beside the rest of this input (providers/index.js).
//   inputAccepted(chatId)         the model has the input of the running turn. ONE signal for all providers, given by do-run.js: the first
//                                 answer of the model at a CLI (an error the Claude CLI writes as "<synthetic>" is none), or that the
//                                 request failed for a reason of its own and the session with the input is kept (not at a usage limit); at the
//                                 loop engine the stored `input` row, for the next look-back carries it whatever becomes of the request.
//                                 Every asking for a digest takes it back: it belongs to one turn, and to one attempt at it.
//   inputTakenBack(chatId)        the stored row went again (a limit before the model said a word to it): the model does not have it after all.
//   inputRefused(chatId)          the provider refused the input of the running turn (providers/input-refused.js), and nothing else in the request is known to be
//                                 the reason (turn-session.js refused). The board gets to know it with
//                                 `seen`, unless the model had the input all the same: then it was something later in the turn.
//   digestCarried(chatId)         the text of the digest the running turn was given, "" without one. `digestHoldable`: does it have words that can be left out?
//   digestSeen(chatId)            the turn that carried it is over: only now does its watermark count, and only if its input was accepted
//                                 — a CLI that did not start, a stop before the first answer, a rejected input, a usage limit: the next
//                                 turn is told again. A turn that dies with the server is repeated and carries the same digest again.
//   digestKept(chatId)            what the running turn was told, as JSON for its row: a process on a connected machine outlives the server, and the next one does
//                                 not give the turn its order again (../machines/run.js). null = nothing. `digestTaken(chatId, kept)`: that server knows it
//                                 again; digestSeen counts it at the end like its own. `digestRead(chatId, kept)`: the turn ends without a run, and its session has it.
//   treeForgotten(chatId)         the session was compacted, by the provider or by cbase (post-run.js), or is gone: what earlier digests and reports said the context has no more —
//                                 the next digest, in the same run or the next one, says the tree's state again.
//   boardAgain(chat, toolset, { said, room })   the same compaction at the loop engine, which puts the context together itself: the board as
//                                 a chat that knows nothing is told of it, for the rest of the RUNNING turn. "" if `said`, what stands there
//                                 word for word anyway, has it. It counts as nothing told: the next digest says it again.
// Unset or throwing: nothing is carried (logged), the run goes on.

let source = null;
export function setTreeSource(s) { source = s && typeof s === "object" ? s : null; }

function ask(what, chatId, fn, otherwise) {
  if (!source) return otherwise;
  try { return fn() ?? otherwise; } catch (e) { console.error(`[tree] ${what}:`, chatId, e?.message || e); return otherwise; }
}
export const familyPrompt = (chat, toolset = "") => ask("prompt", chat?.id, () => source.prompt(chat, toolset || ""), "");
export const reportsToParent = (chat, toolset = "") => ask("reports", chat?.id, () => source.reports?.(chat, toolset || ""), false) === true;
const accepted = new Set(); // the chats whose running turn the model has
const refused = new Set(); // … and those whose running turn has an input the provider refused
const carried = new Map(); // chatId → the digest in the input of the running turn
export const digestOfTurn = (chat, toolset = "", { resumed = true, typed = false, room = () => Infinity, held = false } = {}) => {
  for (const one of [accepted, refused, carried]) one.delete(chat?.id);
  const digest = ask("digest", chat?.id, () => source.digest(chat, toolset || "", { resumed: resumed !== false, typed, room, ...(held ? { held } : {}) }), null);
  if (digest?.text) carried.set(chat.id, digest);
  return digest;
};
export const boardAgain = (chat, toolset = "", { said = "", room = () => Infinity } = {}) => ask("board", chat?.id, () => source.again?.(chat, toolset || "", { said: said || "", room }), "");
export const inputAccepted = (chatId) => { accepted.add(chatId); };
export const inputTakenBack = (chatId) => { accepted.delete(chatId); };
export const inputRefused = (chatId) => { refused.add(chatId); };
export const digestCarried = (chatId) => carried.get(chatId)?.text || "";
export const digestHoldable = (chatId) => carried.get(chatId)?.holdable === true;
export const digestSeen = (chatId) => {
  const has = accepted.delete(chatId), no = refused.delete(chatId) && !has;
  carried.delete(chatId);
  ask("watermark", chatId, () => source.seen(chatId, { accepted: has, refused: no }), null);
};
export const digestKept = (chatId) => {
  const marks = ask("kept", chatId, () => source.kept?.(chatId), null), said = carried.get(chatId);
  return marks || said ? { ...(said ? { text: said.text, holdable: said.holdable === true } : {}), marks } : null;
};
export const digestTaken = (chatId, kept) => {
  for (const one of [accepted, refused, carried]) one.delete(chatId);
  if (kept?.text) carried.set(chatId, { text: kept.text, holdable: kept.holdable });
  if (kept?.marks) ask("taken", chatId, () => source.taken?.(chatId, kept.marks), null);
};
export const digestRead = (chatId, kept) => { digestTaken(chatId, kept); inputAccepted(chatId); digestSeen(chatId); };
export const treeForgotten = (chatId) => { ask("compaction", chatId, () => source.forgotten?.(chatId), null); };
