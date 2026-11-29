// A message to the child chat of an ENDED graph run in the background is refused — 409 "The workflow "…" is no longer
// running.", nothing is delivered and no turn of its own begins in the former child chat (never a turn
// outside the driver; its worktree may already be cleared). The question and its sentence live ONLY here;
// workflows/graph-message.js (graphTarget, the follow-up run) imports them:
//
//   childChatEnd(chatId)                      the background row whose child chat this is and whose run is NO LONGER open — otherwise null
//   runningNotMore(name)                     the refusal's sentence — ONE version, also for graphTarget and the follow-up run
//
// Who asks: communication/target-chat.js (a message to `chat:<child chat>`) and workflows/graph-message.js. Open means the
// same as everywhere:
// store.graphRunsOpenOf (waiting, or started with an open run).
//
// Leaf: data layer and language only.

import * as store from "../store.js";
import { T } from "../i18n.js";

/** The background row whose child chat is `chatId`, if its run has ended — otherwise `null` (no child chat, run open). */
export function childChatEnd(chatId) {
  if (!chatId) return null;
  const z = store.graphStartOfChild(chatId);
  if (!z || !z.background || !z.childChatId) return null;
  return store.graphRunsOpenOf(z.chatId).some((o) => o.id === z.id) ? null : z;
}

/** The refusal's sentence — for `graph:` (graphTarget) and for `chat:<child chat>`. */
export const runningNotMore = (name) => T`The workflow "${name}" is no longer running.`;
