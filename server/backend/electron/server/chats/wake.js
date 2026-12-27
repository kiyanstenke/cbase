// How something of its tree gets into a chat: ONE way, with one message, for whatever wakes a chat by itself — today the reports of its
// child chats and what happens on the board of its tree (./child-reports.js decides which and when).
//
//   wakeChat(chat, parts, told)    `told` marks them as told, in one commit with the message (runs/queue.js `together`). `parts` in the form of ./report-message.js or, of the board, of ../board/board-message.js. A message the
//                                  chat has not read yet (it stands in its queue) is added to, not joined by a second one. → false:
//                                  refused, nothing was delivered.
//   recheckUnread()                what stands on the board has moved on: of messages nobody has read yet, parts whose reason is over go, and
//                                  the others say how it stands now
//   messageSent(fromId, target)    a chat wrote to another: a message of the direct parent makes a child owe a result
//
// Every delivery is counted for the hint against chats that only keep waking each other (./tree-notice.js); adding to a message is none,
// nor is a message of nothing but what the person did on the board.

import * as store from "../store.js";
import { inEnglish } from "../i18n.js";
import { boardMessage } from "../board/board-message.js";
import { partsNow } from "../board/wakes.js";
import { amendReport, deliverUserPrompt } from "../runs/queue.js";
import { pendingRunInputs } from "../runs/state.js";
import { messageFrame } from "../workflows/graph-message.js";
import { isAgentChild } from "./genus.js";
import { messageOf } from "./report-message.js";
import { nextWake } from "./tree-notice.js";

/** A chat wrote to another (communication/target-chat.js): if it is the direct parent, the child owes a result from now on. */
export function messageSent(fromId, target) {
  if (isAgentChild(target) && target.parentChatId === fromId) store.setOwes(target.id);
}

// The frame of every message, and what a report is — the state is an attribute, the text does not repeat it.
const reportFrame = () => `${messageFrame()} ${"This one is a report of child chats of this chat: `state` on the block, or the word in front of each line, says how the work stands — done, blocked, question or error; silent = no report, the text says how the child stands."}`;
const isBoard = (p) => p.kind === "board";
/** One message for all of it. Parts of a queue older than the board carry no `kind`: they are reports. */
const messageFor = (parts) => boardMessage(parts) || (() => { const text = messageOf(parts.filter((p) => !isBoard(p))); return { prompt: `${reportFrame()}\n${text}`, display: text }; })();
const inputOf = (parts, sentence) => {
  // The person reads the server's own words in their language, the model in English.
  const { prompt } = inEnglish(() => messageFor(parts.map((p) => (p.english ? { ...p, text: p.english } : p))));
  return { prompt: `${prompt}${sentence ? `\n${sentence}` : ""}`, display: messageFor(parts).display, report: { parts, sentence } };
};

export function wakeChat(chat, parts, told = () => {}) {
  // Added to a message nobody read yet: no wake more, so nothing is counted.
  if (store.inOneTransaction(() => amendReport(chat.id, (r) => inputOf([...r.parts, ...parts], r.sentence)) && (told(), true))) return true;
  const wake = parts.every((p) => isBoard(p) && p.actor.kind === "human") ? { sentence: "", count() {} } : nextWake(chat.id);
  const r = deliverUserPrompt(chat, { ...inputOf(parts, wake.sentence), cause: "message", together: told });
  if (r?.ok === false) { console.log(`[child-reports] ${chat.id}: not delivered — ${r.error || "refused"}`); return false; }
  try { wake.count(); } catch (e) { console.error(`[child-reports] ${chat.id}: not counted:`, e?.message || e); } // it has the message all the same
  return true;
}

/** `read`: ../board/view.js boardReader. */
export function recheckUnread(read) {
  for (const chatId of [...pendingRunInputs.keys()]) {
    amendReport(chatId, (r) => {
      const { parts, over } = partsNow(r.parts, chatId, read);
      if (!over.length && parts.every((p, i) => p === r.parts[i])) return r;
      store.dropBoardWakes(over.map((p) => p.wakeId)); // so its digest names what it was not told
      return parts.length ? inputOf(parts, r.sentence) : null;
    });
  }
}
