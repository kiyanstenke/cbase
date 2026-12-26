// The source of runs/queue.js setInputHolds (registered in server.js): a queued AGENT MESSAGE (cause "message") stays in the
// queue while a question card (cbase_ask) or the approval card of a dynamic workflow is open in the chat — it goes after the
// human's answer, which passes it. EXCEPTION: a message from another chat (address `chat:<id>`, communication/target-chat.js; a report of several child chats, kind "report", and what comes from the board, kind "board", may name none)
// is never held — it goes in like any agent input, and the open card stays open and waits for the human
// (runs/question-history.js closesCard: an agent message closes no card).

import { openAskOf } from "../runs/ask.js";
import { openCard } from "../dynworkflows/approval.js";
import { readMessage } from "../runs/message-marker.js";

export function messageInputHolds(chatId, entry) {
  if (entry?.cause !== "message") return false;
  const message = readMessage(entry.display);
  if (["report", "board"].includes(message?.kind) || String(message?.address || "").startsWith("chat:")) return false;
  return Boolean(openAskOf(chatId) || openCard(chatId));
}
