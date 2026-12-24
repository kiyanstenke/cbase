// Where a chat's conversation begins: behind its newest /clear or compaction marker. Read without the history before it — that can be
// tens of megabytes (store/chats.js messagesOf).
import * as store from "../store.js";

/** That row, or null in a chat that has neither. */
export function historyBoundary(chatId) {
  const cleared = store.newestMessage(chatId, ["clear"]);
  const metas = store.messagesOf(chatId, ["meta"], { after: cleared?.id ?? 0 });
  return metas.findLast((r) => { try { return JSON.parse(r.text)?.compacted; } catch { return false; } }) ?? cleared;
}

/** The row id behind which the loop engine's look-back reads (providers/transcript.js). A question card may stand before a compaction
 *  and be closed after it: then from that card on. */
export function lookBackStart(chatId) {
  const boundary = historyBoundary(chatId)?.id ?? 0;
  const card = store.newestMessage(chatId, ["ask"], { before: boundary })?.id;
  return card ? card - 1 : boundary;
}
