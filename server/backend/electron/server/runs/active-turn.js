// What a restart runs again: the turn that is running NOW. doRun writes the `active_runs` row for the turn it starts with — but a
// process can carry several turns: the queue's bundle handed over at the `result`, a subagent's report, a wakeup. If the row kept
// naming the first, a crash in the second would run the first, finished one again and lose the message of the second (its queue
// entry is gone with the handover).
//
//   turnTakesOver(chatId, turn)   a new turn begins in the running process: the row names its prompt, attachments and announcements,
//                                 and what stands in the history until now is no partial output of it. The cause stays that of
//                                 the run (store/runs.js).
//   turnPicksUp(chatId, extra)    an input goes into the MIDDLE of the running turn (tool boundary): the turn keeps its own prompt,
//                                 the input is added — a repetition begins with both.
//   runningTurn(chatId)           the turn the row names, or null: the usage limit parks THIS turn (do-run.js), not the one the
//                                 process began with.
//   inputFromOf(row)              the history row the turn's input begins with, 0 = unknown: when it is sent again, a message before it
//                                 that nobody answered stays in the history (providers/transcript.js `inputFrom`).
//
// Call BEFORE the entry leaves the queue's table: dying in between, the message stands twice rather than nowhere. A chat without a
// row (no run) stays without one. Never throws — losing restart safety must not end the turn.
import * as store from "../store.js";
import { announcementsFrom } from "./human-input.js";

export function turnTakesOver(chatId, { prompt, attachments = null, inputs = [] }) {
  try { store.setActiveRunTurn(chatId, { prompt, attachments: attachments?.length ? attachments : null, announcements: announcementsFrom(inputs) }); }
  catch (e) { console.error(`[run] ${chatId}: running turn not recorded:`, e?.message || e); }
}

export const inputFromOf = (row) => (row?.turnAfter ? row.turnAfter + 1 : row?.inputFrom || 0);

export function runningTurn(chatId) {
  try {
    const r = store.listActiveRuns().find((x) => x.chatId === chatId);
    return r ? { prompt: r.prompt, attachments: r.attachments || [], announcements: r.announcements, inputFrom: inputFromOf(r) } : null;
  } catch (e) { console.error(`[run] ${chatId}: running turn not readable:`, e?.message || e); return null; }
}

export function turnPicksUp(chatId, { prompt, attachments = null, inputs = [] }) {
  try { store.extendActiveRunTurn(chatId, { prompt, attachments: attachments?.length ? attachments : null, announcements: announcementsFrom(inputs) }); }
  catch (e) { console.error(`[run] ${chatId}: picked-up input not recorded:`, e?.message || e); }
}
