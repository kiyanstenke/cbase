// Resumption after a restart: resumeInterruptedWork, takeUpLeft; the turn of one row: repeatTurn, giveUpTurn, goOnWithTurn, closeTurn,
// goalTurnDropped (also machines/adopt.js).
// The file imports no domain: restart work, workflow locks and runs and closing an abandoned workflow run are the events
// restartGrace, restartGraceWorkflows and restartGraceAbandoned (subscribers at their domains, registered in
// server.js).

import * as store from "../store.js";
import { broadcast, sse } from "../runtime/sse.js";
import { resolveNotices } from "../services.js";
import { openAskOf } from "./ask.js";
import { stepTurnInterrupted } from "./background.js";
import { completionNotice } from "./completionNotice.js";
import { MAX_RESUME_ATTEMPTS, abortedRuns, causeFromRunKind, compacting, running } from "./state.js";
import { startRun } from "./do-run.js";
import { GO_ON_WITH_IT, inputFromOf } from "./active-turn.js";
import { fireHooks } from "./hooks.js";
import { nextTurnHas, noTurnComes } from "./next-turn.js";
import { serverEnds } from "./server-end.js";
import { clearAwayOnlyReadable, clearAwayRunRow, drainQueue, scheduleAutoContinue, sweepAutoContinues } from "./auto-continue.js";
import { STOPPED_TURN, STOPPED_TURN_SOURCE, depositHint, earmarkRestart, earmarkUnread, hintsConsumed, withdrawHints } from "./hints.js";
import { inputLost } from "./input-lost.js";
import { rowOfFailure } from "./turn-session.js";
import { digestRead } from "./tree.js";
import { providerForChat } from "../providers/index.js";
import { controlActive } from "./queue.js";
import { onlyReadable } from "./only-readable.js";
import { managerLocked } from "./manager-lock.js";
import { heldForMachine, letMachineTurnsGo } from "./machine-run.js";
import { targetResumptionDropped } from "./post-run.js";
import { T } from "../i18n.js";


// At backend start: continue persisted but orphaned runs (the in-memory state was lost in the restart). Makes chats
// crash- and restart-proof — together with the container restart policy (unless-stopped) work even survives a
// server reboot.
function resumeInterruptedWork() {
  let runs = [];
  // First clean up the locks: runs that did not survive the restart must not hold a key. A RESUMED run keeps its
  // own (it is still open) — which is why validity depends on the run and not on a deadline.
  try { const gone = store.reapStaleLocks(); if (gone) console.log(`[resume] ${gone} orphaned lock(s) released`); } catch {}
  try { runs = store.listActiveRuns(); } catch {}
  for (const r of runs) if (!r.machineKey && !running.has(r.chatId) && !store.stepOutlivesTurn(r.chatId)) stepTurnInterrupted(r.chatId);
  // Reschedule runs waiting at the usage limit. They have NO active_runs row (their turn was over) and would
  // otherwise lie there forever — a weekly limit can last days, a restart in that time is likely.
  try { sweepAutoContinues(); } catch (e) { console.error("[limit] rescheduling:", e?.message || e); }
  // The event "restartGrace" (subscribers at their domains, registered in server.js); all hooks here run without
  // waiting, i.e. synchronously at this place. The PLACE carries behaviour: a subscriber that starts a turn (… → doRun)
  // sets `running.add` synchronously before its first await — the filter right below reads exactly that. If the hook
  // fired only after the filter, such a chat would run TWICE: as that turn and as the resumption of its active_runs row
  // (held by restart-grace-hooks.test.js).
  fireHooks("restartGrace", {});
  // The turns on connected machines counted as running until here, so nobody began anything beside them; the loop below decides about each.
  letMachineTurnsGo();
  // If the chat is already running in THIS process, the row is not a leftover but the run in progress: the resume
  // comes 2.5 s after the start and would delete its fresh output and start it a second time. The run cleans up
  // such rows itself.
  runs = runs.filter((r) => !running.has(r.chatId));
  // A chat with a run wait row belongs to auto-continue, not to the resumption — as for `flows` below. Its
  // active_runs row is a leftover: the run is PARKED, not interrupted, and the wait row persists it. Started from
  // here, the same task would run a second time next to the continuation the sweeper scheduled above. A crash IN
  // THE MIDDLE of a continuation leaves both behind — then the row sits on the placeholder "six hours ahead"
  // (fireAutoContinueInner), and the continuation is made due NOW: it checks the limit itself before the start and
  // reschedules itself if it still stands. Nothing is lost, nothing runs twice, nothing waits six hours in vain.
  //
  // NOT a turn on a connected machine: its process went on meanwhile, also as a continuation. It goes on in that process (below), its end
  // clears the wait row; started from the row, the same order would be given again.
  runs = runs.filter((r) => {
    if (r.machineKey) return true;
    const row = store.getPendingResume(r.chatId);
    if (!row || (row.kind || "run") !== "run") return true;
    // The rows of a manager chat (runs/manager-lock.js) stay as they are — neither is the active_runs row dropped
    // nor the wait row moved forward. Both would write after the extract, and its fingerprint would differ. The
    // loop below skips the chat without writing.
    if (managerLocked(store.getChat(r.chatId))) return true;
    noTurnComes(r.chatId);
    const now = Date.now();
    if (row.dueAt > now) {
      try {
        store.reschedulePendingResume(r.chatId, { dueAt: now, now });
        scheduleAutoContinue(store.getPendingResume(r.chatId), { now });
      } catch (e) { console.error("[resume] moving the wait row forward:", e?.message || e); }
    }
    console.log(`[resume] ${r.chatId}: parked (wait row) — no resumption, the continuation takes over`);
    return false;
  });
  // Workflow runs that were interrupted between two steps: there is NO active_runs row for them (the turn was
  // finished), so they would otherwise silently stand still. Runs with a running turn are taken by the loop below,
  // waiting ones belong to the user.
  // `compacting` counts like `running`: during a /compact start command the chat is in `compacting`, its driver
  // waits in the `await` for the compaction and continues itself afterwards. Driven from here, a SECOND driver
  // would run next to it — it sees the command as not done, finds the compaction already running and executes the
  // node before the first one is back.
  let flows = [];
  try {
    flows = store.listOpenWorkflowRuns()
      .filter((r) => r.status === "running" && !running.has(r.chatId) && !compacting.has(r.chatId) && !runs.some((x) => x.chatId === r.chatId)
        // If the chat waits at the usage limit, it belongs to auto-continue. DRIVING it here would mean running
        // the step again at once against the same exhausted window.
        && !store.getPendingResume(r.chatId)
        // A manager chat's run is not driven — the driver would write to workflow_runs (step, completion) before
        // doRun locks it. It stays `running`.
        && !managerLocked(store.getChat(r.chatId)));
  } catch (e) { console.error("[resume] workflow runs:", e?.message || e); }
  if (!runs.length && !flows.length) return;
  console.log(`[resume] continuing ${runs.length} interrupted run(s), ${flows.length} workflow(s)`);

  // Workflow side of the resumption (event "restartGraceWorkflows", subscribers in workflows/gates.js, registered
  // in server.js in THIS order): first catch up the locks of all open runs, then drive the interrupted runs via
  // `flows` — gate or driver, depending on whether the turn of the cursor node was already finished. The list
  // `flows` is computed here: it depends on `running`, `compacting` and `runs`, the states of the hub. Before the
  // runs loop.
  fireHooks("restartGraceWorkflows", { flows });

  for (const r of runs) takeUp(r);
}

/** The turn of the row, whose server run ended in it. What goes wrong with one concerns no other: its row stands, and it is asked again (takeUpLeft). */
function takeUp(r) {
  try {
    const chat = store.getChat(r.chatId);
    if (!chat) { noTurnComes(r.chatId); return; }
    // A read-only chat (runs/only-readable.js) does not start again — the row is dropped, and BEFORE the partial
    // output is deleted: the history stays as it was (no resumption mark, no run_resumed).
    if (onlyReadable(chat)) { clearAwayOnlyReadable(r.chatId); return; }
    // A manager chat (runs/manager-lock.js) does not start again — and its row stays (no write after the extract).
    if (managerLocked(chat)) return;
    // Its process lives on a connected machine: it waits for that and goes on there (machines/adopt.js, which asks the next question itself:
    // what still runs works to its end). BEFORE the attempts: nothing is repeated.
    if (heldForMachine(r)) return;
    // The interrupted CONTINUATION of the target gate (`goalDepth > 0`) of a target that is paused or gone by now
    // does not start again (post-run.js targetResumptionDropped — doRun asks it too, but only AFTER the "resumed"
    // mark and the deletion of the partial output below). The partial output stays (the work happened), the row is
    // dropped, a separator says why, and the end of the run goes to the clients and to "end" as when giving up. The
    // chat's queue is started afterwards by server.js.
    if (goalTurnDropped(r)) return;
    repeatTurn(r);
  } catch (e) { console.error(`[resume] ${r.chatId}: not taken up, it is tried again:`, e?.message || e); }
}

/**
 * Now and then, once the resumption is through (server.js): a row nobody runs. Its turn could not be taken up, or its server was about to end and lives on
 * (server-end.js, the foreign mark). As long as it stands nothing begins in its chat (next-turn.js).
 */
function takeUpLeft() {
  if (serverEnds()) return;
  for (const r of store.listActiveRuns()) {
    if (nextTurnHas(r.chatId) !== "owed") continue;
    console.warn(`[resume] ${r.chatId}: its turn was left behind, it is taken up`);
    takeUp(r);
    drainQueue(r.chatId);
  }
}

/**
 * A turn ends without a run of this server: what do-run.js does at its end with the input and its hints. Is the input
 * in the session of the next turn (./input-lost.js)? Then the hints that went in with it are read, otherwise they stay open.
 */
function inputOfClosedTurn(r) {
  try {
    if (attemptOpen(r)) return; // it stands where the refused one stood, in the session the chat still has
    // On this server the CLI named the session with the input in it.
    if (!inputLost(r.chatId, { provider: providerForChat(store.getChat(r.chatId)), live: r.machineBegan || !r.machineKey ? r.session : "" })) orderRead(r);
  } catch (e) { console.error("[resume] input of the closed turn:", r.chatId, e?.message || e); }
}

/** Is the turn of the row an attempt after a refusal (./turn-session.js) that nobody had answered? `settled`: once somebody has, the row says so. */
const attemptOpen = (r) => Boolean(r.machineGiven.attempt) && !r.settled;
/** The session has the order of the turn on a machine, and with it the hints and the digest: they do not go in a second time. */
function orderRead(r) {
  hintsConsumed(r.machineGiven.hints);
  digestRead(r.chatId, r.machineGiven.digest);
}

/** The turn of the row was for a goal that does not apply any more: it ends here. → was it one? */
function goalTurnDropped(r) {
  if (!targetResumptionDropped(r.chatId, { goalDepth: r.goalDepth || 0, row: Boolean(r.machineKey) })) return false;
  if (r.machineBegan && !attemptOpen(r)) orderRead(r);
  noTurnComes(r.chatId);
  try {
    store.addMessage(r.chatId, "hint", T(
      "Restart during the goal gate's continuation — the goal is paused or gone, so it is not resumed."));
  } catch {}
  broadcast({ type: "run", chatId: r.chatId, running: false, answered: false });
  fireHooks("end", { chat: store.getChat(r.chatId) });
  return true;
}

// Failed too often → do not try again; mark as interrupted and release.
function giveUpTurn(r) {
  const chat = store.getChat(r.chatId);
  if (r.machineKey) inputOfClosedTurn(r);
  try { store.addMessage(r.chatId, "meta", JSON.stringify({ interrupted: true, at: Date.now(), gaveUp: true })); } catch {}
  noTurnComes(r.chatId);
  try { clearAwayRunRow(r.chatId); } catch {} // only a turn on a machine still has one here: it would give the order again hours later
  // A workflow run of this chat would otherwise stay on "running" as a zombie: the flows list above was
  // computed while the active_runs row still existed, so nobody drives it in this process — and its LOCK blocks
  // every further start of the same workflow until someone aborts by hand. Event "restartGraceAbandoned"
  // (subscriber in workflows/gates.js), BEFORE the broadcast.
  // `cause`: the cause of the abandoned turn — an occurrence (cause "schedule") ends on it (scheduled/);
  // without the event its run would stay open forever.
  fireHooks("restartGraceAbandoned", { chat, attempts: MAX_RESUME_ATTEMPTS, cause: causeFromRunKind(r.kind) });
  broadcast({ type: "run", chatId: r.chatId, running: false, answered: false });
  // This end of a run is the event "end" too — otherwise its subscribers would never learn that the run was
  // abandoned after the resume attempts were used up.
  fireHooks("end", { chat, abandoned: true });
}

/**
 * The turn of the row `r` ends here without a run: stopped (`by`, as in state.js stopRun, "-" for nobody) or with an `error`. What is written
 * stays. The same end as that of a run (do-run.js): a workflow, a scheduled job and the parent chat learn of it, the queue goes on.
 */
function closeTurn(r, { by = "", error = "" }) {
  const chat = store.getChat(r.chatId);
  const { chatId } = r;
  inputOfClosedTurn(r);
  if (error) {
    sse(chatId, { type: "harness", subtype: "run_error", code: null, stderr: error, ...rowOfFailure(chatId, error) });
  } else {
    const meta = { secs: Math.max(1, Math.round((Date.now() - r.startedAt) / 1000)), inTok: 0, outTok: 0, aborted: true };
    store.addMessage(chatId, "meta", JSON.stringify(meta));
    sse(chatId, { type: "harness", subtype: "run_aborted", meta });
    if (STOPPED_TURN[by] && (by === "workflow" || !store.workflowOpenFor(chatId))) {
      withdrawHints(chatId, [STOPPED_TURN_SOURCE]); // the last stop counts
      depositHint(chatId, STOPPED_TURN[by], { source: STOPPED_TURN_SOURCE });
    }
  }
  // What went into it and may not have been read (as in do-run.js endAborted), or, behind an answered turn, what came too late for that.
  const { left, picked } = r.machineGiven;
  earmarkUnread(chatId, (left && !left.begun ? [left] : picked.filter((p) => !left?.prompt.includes(p.prompt))).map((p) => p.prompt));
  // Reports this turn was to begin with (agent-restart.js reportsOwed): whatever comes next in this chat knows them.
  for (const a of store.subagentsOwed(chatId)) store.inOneTransaction(() => { depositHint(chatId, completionNotice(a.owed, { toolUseId: a.parentToolUseId || "" }), { source: "agent-report" }); store.subagentTold(chatId, a.agentId); });
  noTurnComes(chatId);
  clearAwayRunRow(chatId);
  running.delete(chatId);
  abortedRuns.delete(chatId);
  fireHooks("afterRunFailed", { chat, code: error ? "machine" : 0, aborted: !error });
  fireHooks("beforeRunBroadcast", { chat, error, resultText: "", parked: false, cause: causeFromRunKind(r.kind), aborted: !error, stoppedBy: by, inputs: [] });
  broadcast({ type: "run", chatId, running: false, answered: false, title: chat.title || "", workspaceId: chat.workspaceId || "", projectId: chat.projectId || "", push: false });
  fireHooks("end", { chat, error });
  if (!controlActive.has(chatId)) drainQueue(chatId);
}

/** What the interrupted turn of the row wrote — of the rows up to `upTo` — goes, because it comes again. */
function dropPartialOutput(r, { upTo } = {}) {
  // Remove the partial output of the aborted turn (everything from the run start on), then run it again cleanly.
  // Resume automatically uses the stored claudeSessionId (previous turn) if there is one — otherwise a fresh run
  // with the same prompt.
  // What it says of a conversation the turn goes on without stays (`settled`): the session it is resumed in does not have it.
  // If the process had already begun a later turn, only that one is repeated: the answers of the turns before stay.
  // A question card the turn had asked goes with it, and so does its notice: the repeated turn asks again.
  const asked = openAskOf(r.chatId)?.requestId || null;
  const which = { settled: r.settled, ...(upTo ? { upTo } : {}) };
  try { if (r.turnAfter) store.deleteMessagesAfter(r.chatId, r.turnAfter, which); else if (r.startedAt) store.deleteMessagesFrom(r.chatId, r.startedAt, which); } catch {}
  if (asked && openAskOf(r.chatId)?.requestId !== asked) resolveNotices({ id: r.chatId, requestId: asked, kinds: ["question"] });
  store.addMessage(r.chatId, "meta", JSON.stringify({ resumed: true, at: Date.now() }));
  sse(r.chatId, { type: "harness", subtype: "run_resumed" });
}

/** What stood at the usage limit beside the turn (store/runs.js setActiveRunLimited) comes with it, in one: if the limit still holds, all of it waits. */
function withLimited(r) {
  if (!r.limited) return r;
  const files = [...r.limited.attachments, ...(r.attachments || [])];
  return { ...r, prompt: `${r.limited.prompt || GO_ON_WITH_IT}\n\n${r.prompt}`, attachments: files.length ? files : null, announcements: [...r.limited.announcements, ...r.announcements], begins: r.limited.inputFrom || 0, limited: null };
}

/** The interrupted turn of the row `r` once more. `adopt` (machines/adopt.js): it is not repeated, its process goes on — only its output is
 *  read again, and what stands here goes when the machine says so (`adopt.here`). */
function repeatTurn(r, { adopt = null, attempt = null } = {}) {
  if (!adopt) {
    r = withLimited(r);
    if ((r.attempts || 0) >= MAX_RESUME_ATTEMPTS) { giveUpTurn(r); return; }
    dropPartialOutput(r);
    try { store.bumpActiveRunAttempts(r.chatId); } catch {}
    // The agent learns that it may meet its own half-done work — not on a machine: there a turn is repeated only if it never got its order.
    if (!r.machineKey) earmarkRestart(r.chatId);
  }
  startTurn(r, r.prompt || GO_ON_WITH_IT, adopt ? { adopt, attempt } : {});
}

/** Starts the turn of the row `r` with `prompt`; what the history holds of it stays. */
function goOnWithTurn(r, prompt, opts = {}) {
  store.addMessage(r.chatId, "meta", JSON.stringify({ resumed: true, at: Date.now() }));
  sse(r.chatId, { type: "harness", subtype: "run_resumed" });
  startTurn(r, prompt, opts);
}
function startTurn(r, prompt, opts) {
  // No await: start all runs again in parallel (as in normal operation).
  // The announcements of the interrupted run go along as inputs — under the cause "resumption", NOT "user":
  // ultracode and budget do not count the resumption as new human input (runs/human-input.js). Without an
  // announcement it stays a run without inputs.
  const inputs = (r.announcements || []).map((announcement) => ({ cause: "resumption", text: "", announcement }));
  // A continuation after a usage limit stays one (only on a machine, see the filter above): if the limit strikes again, it is the same wait.
  const row = r.machineKey ? store.getPendingResume(r.chatId) : null;
  const resumption = Boolean(row) && (row.kind || "run") === "run";
  startRun(store.getChat(r.chatId), prompt, { goalDepth: r.goalDepth || 0, attachments: r.attachments || null, cause: causeFromRunKind(r.kind), inputs, inputFrom: r.begins ?? inputFromOf(r), limited: r.limited, resumption, ...opts });
}

export { attemptOpen, orderRead, resumeInterruptedWork, takeUpLeft, repeatTurn, giveUpTurn, goOnWithTurn, closeTurn, dropPartialOutput, goalTurnDropped };
