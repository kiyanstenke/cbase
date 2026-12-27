// What runs/queue.js deliverUserPrompt did with a message, as the answer to the agent that sent it — ONE reading for every target
// that delivers into a chat (target-chat.js, target-main.js).
//
// deliveryAnswer(chatId, r) → { state, text }   `r` an accepted delivery; `state` ∈ send.js STATES:
//   delivered    into the running turn or as a turn of its own                                          (text "")
//   after_turn   the chat runs a turn and takes the message right after it                              (text "")
//                the chat compacts its context, or its workflow waits for the human's answer            (text says so)
//   parked       NO turn runs that it could follow: the chat waits at the usage limit, or its project or the server is not
//                ready — it can take hours, and the text says until when if that is known
// An empty text leaves the wording to the caller, who knows how sender and target stand to each other.

import * as store from "../store.js";
import { T, clockText } from "../i18n.js";
import { isLockReason } from "../runs/project-lock.js";

const notReady = () => T("The chat cannot begin a turn right now (its project or the server is not ready yet) — the message goes in as soon as it can.");

export function deliveryAnswer(chatId, r) {
  if (r.afterGate) return { state: "after_turn", text: T("will be delivered after the human answers the workflow's gate in that chat") };
  if (r.parked) {
    const row = store.getPendingResume(chatId);
    if (row?.reason === "machine") return { state: "parked", text: T("The machine this chat works on takes no turn right now — the message goes in as soon as it does.") };
    if (isLockReason(row?.reason)) return { state: "parked", text: notReady() };
    // Without a known reset the row only checks back — a time would be a promise the next look breaks.
    if (row?.resetsAt > 0) return { state: "parked", text: T`The chat is waiting at the usage limit until ${clockText(row.dueAt || row.resetsAt)} — the message goes with its next turn.` };
    return { state: "parked", text: T("The chat is waiting (limit/credit) — the message goes with its next turn.") };
  }
  if (r.locked) return { state: "parked", text: notReady() };
  if (r.compacting) return { state: "after_turn", text: T("The chat is compacting its context — the message goes in right after.") };
  return { state: r.queued && !r.injected ? "after_turn" : "delivered", text: "" };
}
