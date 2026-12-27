// THE DOOR to a chat's next turn. The row of a turn (`active_runs`) is the only owner of what a model still owes: as long as it stands, no other turn begins
// in its chat. So whatever wants to begin one asks here first, and only here: the person's message, a wakeup, a report, the notice of a workflow or a
// monitor, a scheduled occurrence (all queue.js deliverUserPrompt), the queue when something ends (queue.js nextFromTheQueue, auto-continue.js drainQueue),
// "steer", compaction and Stop. What finds somebody there waits in the queue, and the end of that turn hands it on.
//
//   nextTurnHas(chatId)   who has it, "" = nobody. The order is that of the words: "compacting" · "running" · "starting" (an entry has just left the queue)
//                         · "workflow" (its graph workflow decides between two turns) · "parked" (at the usage limit, in front of a gate) ·
//                         "owed" (its row stands and nobody runs it: the server ended in it, and the restart takes it up)
//   owedTurn(chatId)      the row of such a turn, or null. It never stays: runs/resume.js takes it up behind the start, and whatever it finds later
//   noTurnComes(chatId)   the row goes without a turn. A database that refuses that is asked again; meanwhile the row owes nothing any more
import * as store from "../store.js";
import { compacting, followUpStarts, running, tryAgain, workflowDecides } from "./state.js";

const settled = new Map(); // chatId → `startedAt` of a row that is only still there because it could not be cleared

export function owedTurn(chatId) {
  if (running.has(chatId)) return null;
  const row = store.getActiveRun(chatId);
  return row && settled.get(chatId) !== row.startedAt ? row : null;
}

export function nextTurnHas(chatId) {
  if (compacting.has(chatId)) return "compacting";
  if (running.has(chatId)) return "running";
  if (followUpStarts.has(chatId)) return "starting";
  if (workflowDecides.has(chatId)) return "workflow";
  if (store.getPendingResume(chatId)?.kind === "run") return "parked";
  return owedTurn(chatId) ? "owed" : "";
}

export function noTurnComes(chatId) {
  try { store.clearActiveRun(chatId); settled.delete(chatId); } catch (e) {
    console.error(`[run] ${chatId}: the row of a turn that does not come is still there, it is tried again:`, e?.message || e);
    try { settled.set(chatId, store.getActiveRun(chatId)?.startedAt); } catch { /* not readable either: the next try asks */ }
    tryAgain(`row:${chatId}`, () => {
      let row = null;
      try { row = store.getActiveRun(chatId); } catch { /* as if it stood there */ }
      if (!running.has(chatId) && (!row || settled.get(chatId) === row.startedAt)) noTurnComes(chatId);
    });
  }
}
