// The verdict at the end of work: what follows once a run is over (do-run.js, its finally) or once the background work it left has ended without another turn.
//
// Autocompact: if the context reached the configured threshold, cbase compacts NOW, between two turns — the same for
// every provider, for the summary plus fresh session is the harness's business. The queue stays put meanwhile:
// compactChatContext starts it in its finally itself, and the follow-up turn then sees the summary instead of the
// full history.
// Open background work — ONE question to the ONE query (runs/background.js), asked AFTER closeAgents: if the run kind
// holds the turn (default, special chats, graph chats via the switch "hold"), nothing is ever open here. If
// background work survives the turn (the Coding chat), the turn has ended, the WORK has not: then the two hanging on
// "end of work" do not judge yet — the target gate (it would judge without the report) and the end hook. Compaction
// does not wait (the session afterwards carries the background work as an attachment, runs/after-compaction.js). The
// two run at the end of the turn after which nothing is open any more — usually the one that processed the last
// completion notice.
// The deferred verdict is STORED (deferVerdict): if the background work ends without a later turn (the human stops
// the last agent, orphans after a restart), the owner catches it up — with THIS function (catchUpVerdict), exactly
// once. If a turn begins before that, it lapses (doRun), and that turn's end judges with its own answer.
// `u`: { runCleanEnded, lastResponse, error, parked, runBegin, target: { text, resultText, goalDepth } | null,
// workflowStarted? }. Returns the follow-up run the caller starts (startFollowUpRun), or null.
// `workflowStarted`: the turn completion has just started a graph workflow — then this end does NOT judge:
// compaction, queue, end hooks, verdict deferral and target gate would otherwise run against driveWorkflow (whose
// first step already runs) or judge the start turn. The driver compacts between the nodes itself.
import { autocompactPercent, autoCompactionDue, compactChatContext, goalGateAfterRun } from "./post-run.js";
import * as store from "../store.js";
import { startFollowUpRun } from "./auto-continue.js";
import { backgroundWork } from "./background.js";
import { fireHooks } from "./hooks.js";
import { owedTurn } from "./next-turn.js";
import { startLock } from "./project-lock.js";
import { controlActive, takeNextRunInput } from "./queue.js";
import { compacting, pendingRunInputs, running, workflowDecides } from "./state.js";

export function workEnd(chat, chatNow, u) {
  if (u.workflowStarted) return null;
  const backgroundOpen = backgroundWork(chat.id).length > 0;
  // Compact with open background work too — the session afterwards learns of it from the attachments
  // (runs/after-compaction.js), the completion notice wakes the chat as usual.
  const autoCompact = u.runCleanEnded && autoCompactionDue(chatNow);
  // Normally the queue was emptied at every result within the same run. If the provider ended before that
  // (error/abort/spawn race), rescue the oldest entry as a new run.
  // `controlActive`: the abort came from "steer" — then steering delivers itself, and a rescued entry would run as a
  // second run against it.
  // If a run waiting row stands after this run (it ended parked), "parked is like running" holds: the queue waits
  // behind the continuation, whose finally empties it — an entry started now would only run into the same limit.
  const parkedContinue = store.getPendingResume(chat.id)?.kind === "run";
  // If the graph workflow decides now without a turn (afterRun has just triggered its gate synchronously — state.js
  // workflowDecides), its end starts the queue (auto-continue.js).
  const queuedFollowup = autoCompact || controlActive.has(chat.id) || parkedContinue || workflowDecides.has(chat.id) ? null : takeNextRunInput(chat.id);
  // Event "end" (hook; subscribers outer loop and scheduled end): only real end states. In the middle of a
  // workflow and before a queue follow-up turn starting at once the loop is silent. WHEN "end" is, the run decides,
  // not the subscriber.
  if (!queuedFollowup) {
    const flowNow = store.getWorkflowRun(chat.id);
    if (!store.workflowOpen(flowNow)) {
      // With open background work only what belongs to the TURN: "turnEnd" (the outer loop's
      // trigger after the turn). What hangs on "end" waits for the turn after which nothing is open any more.
      const outcome = { chat, lastResponse: u.lastResponse, error: u.error, parked: u.parked, durationS: Math.max(1, Math.round((Date.now() - u.runBegin) / 1000)) };
      if (backgroundOpen) fireHooks("turnEnd", outcome); else fireHooks("end", outcome);
    }
    // Deferred: store what the verdict needs — a follow-up turn from the queue judges itself.
    if (backgroundOpen) {
      try { store.deferVerdict(chat.id, u); } catch (e) { console.error("[work-end] verdict not stored:", chat.id, e?.message || e); }
    }
  }
  const targetGate = u.target ? () => goalGateAfterRun(chat, u.target.text, u.target.resultText, u.target.goalDepth, { since: u.turnBegan }) : null;
  if (autoCompact) {
    // The target gate only AFTERWARDS: its continuation should see the fresh session with the summary, not the old
    // one next to the running compaction. A failed compaction does not stop the gate — the target is independent of it.
    compactChatContext(chatNow, { auto: true, percent: autocompactPercent(chatNow) })
      .catch((e) => console.error("[autocompact]", chat.id, e?.message || e))
      .then(() => { if (!backgroundOpen) targetGate?.(); });
  } else if (!backgroundOpen) {
    targetGate?.();
  }
  return queuedFollowup;
}

/**
 * Catch up a chat's deferred verdict — called by the subagents' owner (runs/agents.js, via setWithoutTurn) when the
 * chat's background work becomes empty WITHOUT a turn, and by the restart after the orphans. Only if nothing is open
 * any more, no turn runs or compacts and none is pending: otherwise that one's end judges. The verdict is TAKEN (read
 * and deleted in one go) — a second call finds none.
 * @returns {boolean} whether a verdict was caught up
 */
export function catchUpVerdict(chatId) {
  if (running.has(chatId) || compacting.has(chatId) || pendingRunInputs.get(chatId)?.length || owedTurn(chatId)) return false;
  if (backgroundWork(chatId).length) return false;
  // The workspace is being deleted, and its work was ended for that: judged is after a refusal, at the end of the next turn.
  if (startLock(chatId, "between")?.reason === "workspace") return false;
  const u = store.takeVerdict(chatId);
  if (!u) return false;
  const chat = store.getChat(chatId);
  if (!chat) return false;
  console.log(`[work-end] ${chatId}: background work ended without a turn — deferred verdict caught up`);
  startFollowUpRun(chatId, workEnd(chat, chat, u));
  return true;
}
