// The tick of the scheduled jobs: who is due — catch up, book as missed, repeat or start, and move the occurrence on. After a
// break (machine off, container asleep) a job catches up with ONE run at most: the latest due occurrence, if it is not too late;
// the older ones are booked as missed, in one row with their number, and a repetition only runs if no newer occurrence does and it is not too late either.
// An occurrence whose predecessor is still working is queued (FIFO in THE SAME chat), and if one is already waiting,
// scheduled/run.js startRun books the new one as `failed`. Every due occurrence goes to startRun. The names of the
// environment variables are fixed (golden runs and tests set them).
//
// Plus the cleanup at start (scheduledAtStart): an open run stays open when its chat has an active_runs entry
// (resumeInterruptedWork picks it up again right away), is parked at the limit (parked is like running — the wait row
// is its persistence), its entry is in the restored queue (runInputsRestartGrace starts it), or its occurrence turn is over
// and the work it waited for survives the restart (workGoesOn); otherwise it ends `error` "Server restarted".

import * as store from "../store.js";
import { T } from "../i18n.js";
import { wallTimeText } from "../cron.js";
import { parkedGoesOn } from "../providers/agent-image.js";
import { broadcast } from "../runtime/sse.js";
import { pendingRunInputs } from "../runs/state.js";
import { graphNoticeOwed } from "../workflows/graph-background.js";
import { closeWithWorkflow, endRun, occurrenceFailed, settleOneTimeJob, startRun, waitForWork, waitingInTheQueue, wakeupToCome, workflowGoesOn } from "./run.js";
import { lastOccurrence, nextOccurrence, occurrenceCount, periodMs } from "./cadence.js";
import { runEndNotification } from "./notification.js";

// The knobs: tick 30 s, catch-up threshold 5 min.
export const SCHEDULED_CHECK_MS = () => Math.max(200, Number(process.env.CBASE_SCHEDULE_TICK_MS || 30_000));
const CATCH_UP_THRESHOLD_MS = () => Math.max(0, Number(process.env.CBASE_SCHEDULE_CATCH_UP_MS || 5 * 60_000));

// Test seam: how many ticks have run completely (counted at the end). The counter does not change behavior.
let ticks = 0;
export const scheduledTicks = () => ticks;

/** What is not made up for, from `first` to `occurrence`: ONE row `missed` — the machine was not reachable. Its error costs no run. */
function missed(a, cause, occurrence, now, first = occurrence) {
  try {
    const count = occurrenceCount(a, first, occurrence);
    const text = count > 1
      ? T`Missed ${count} runs from ${wallTimeText(first, a.timeZone)} to ${wallTimeText(occurrence, a.timeZone)} — the machine was not reachable`
      : T`Missed ${wallTimeText(occurrence, a.timeZone)} — the machine was not reachable`;
    const run = store.createScheduledRun({ jobId: a.id, workspaceId: a.workspaceId, chatId: a.chatId || "", cause, scheduledAt: occurrence, startedAt: now, status: "missed", error: text });
    store.updateScheduledRun(run.id, { endedAt: now });
    broadcast({ type: "scheduled", workspaceId: a.workspaceId, jobId: a.id, runId: run.id, chatId: a.chatId || null, status: "missed" });
    console.log(`[scheduled] ${a.id}: ${count} missed, the last ${new Date(occurrence).toISOString()} (${Math.round((now - occurrence) / 60_000)} min)`);
  } catch (e) { console.error("[scheduled] booking a missed occurrence:", e?.message || e); }
}

/** Deliver what is due. The job has already moved on, so a throw is booked here (unless startRun did) — otherwise the occurrence is gone. */
function start(a, cause, scheduledAt) {
  try { startRun(a, cause, { scheduledAt }); }
  catch (e) {
    if (!e?.booked) occurrenceFailed(a, { cause, scheduledAt, error: String(e?.message || e), repeatable: !e?.status });
    throw e;
  }
}

/** The tick: every due job once. An error with one job does not hold up the others. */
export function scheduledTick(now = Date.now()) {
  for (const a of store.dueScheduledJobs(now)) {
    try {
      const oldest = a.nextAt > 0 && a.nextAt <= now ? a.nextAt : 0;
      const latest = oldest && lastOccurrence(a, oldest, now);
      const retry = a.retryAt <= now ? a.retryAt : 0;
      // Limit for catching up: half the period, six hours for one-time occurrences.
      const period = periodMs(a, now);
      const inTime = (t) => t > 0 && now - t <= (period ? period / 2 : 6 * 3600_000);
      // Move the occurrence on and clear the repetition first — a throw at start must not make the tick try the same attempt
      // every half minute.
      const fresh = { ...(oldest ? { nextAt: nextOccurrence(a, now) } : {}), ...(retry ? { retryAt: 0 } : {}) };
      store.updateScheduledJob(a.id, { ...fresh, updatedAt: now });
      const job = { ...a, ...fresh };
      const lost = !inTime(latest) ? latest : latest > oldest ? lastOccurrence(a, oldest, latest - 1) : 0;
      if (lost) missed(a, "tick", lost, now, oldest);
      if (inTime(latest)) { start(job, now - latest > CATCH_UP_THRESHOLD_MS() ? "caughtUp" : "tick", latest); continue; }
      if (inTime(retry)) { start(job, "repetition", retry); continue; }
      if (retry) {
        missed(a, "repetition", retry, now);
        // The notice of the first error was held back for this repetition.
        runEndNotification(a, { chatId: a.chatId }, { status: "error", reason: a.lastError });
      }
      store.updateScheduledJob(a.id, { lastStatus: "missed" });
      settleOneTimeJob(a.id);
    } catch (e) {
      console.error("[scheduled] tick", a.id, String(e?.message || e).slice(0, 300));
    }
  }
  ticks += 1;
}

/**
 * The cleanup at start: open runs of an earlier server life that nobody picks up any more end `error`
 * "Server restarted" — without repetition (the turn may already have had an effect). Runs BEFORE
 * resumeInterruptedWork (server.js, in the listen callback; the queue is already loaded from the DB then).
 */
export function scheduledAtStart() {
  // The turn a chat continues: the interrupted one (active_runs) or the parked one — with cause "schedule" it is an occurrence,
  // and it belongs to the chat's run that began last (an earlier one has had its turn and waits for its work).
  const turn = new Map(store.listActiveRuns().map((r) => [r.chatId, r.kind === "chat:schedule"]));
  for (const pr of store.listPendingResumes()) {
    if ((pr.kind || "run") === "run" && !turn.has(pr.chatId)) turn.set(pr.chatId, pr.payload?.cause === "schedule");
  }
  // In the queue an entry that only carries its marker counts too (run.js waitingInTheQueue).
  const begun = store.allOpenScheduledRuns().filter((l) => !waitingInTheQueue(l));
  const last = new Map();
  for (const l of begun) if (!last.has(l.chatId) || l.startedAt >= last.get(l.chatId).startedAt) last.set(l.chatId, l);
  for (const l of begun) {
    // resumeInterruptedWork picks it up — or gives it up, then it ends there (scheduled/run.js).
    if (turn.get(l.chatId) === true && last.get(l.chatId) === l) continue;
    if (l.chatId && (turn.has(l.chatId) || workGoesOn(l))) { waitForWork(l); continue; }
    if (closeWithWorkflow(l)) continue;
    endRun(l.id, { error: T("Server restarted"), repeatable: false });
  }
  // A one-time job nothing more comes for, still active: an earlier version, or a server that fell between an end and this rule.
  for (const a of store.activeOneTimeJobs()) settleOneTimeJob(a.id);
}

// Does work this run waits for go on after the restart? Its own graph workflow, its wakeup (runs/wakeup.js loadWakeup has read it), the chat's graph workflows in the background, its
// dynamic workflows (their journal), a subagent parked at the limit or for a sign-in — and a completion notice (or a fired wakeup) that already stands in the queue or is
// still owed: its workflow ended when the server fell, the restart hooks make up for it. A subagent that was running is orphaned: nobody brings its report any more. A persistent monitor is not waited for (run.js).
function workGoesOn(l) {
  return workflowGoesOn(l) || wakeupToCome(l) || store.graphRunsOpenOf(l.chatId).length > 0
    || store.dynRunsInChat(l.chatId, 50).runs.some((r) => r.status === "running" || r.status === "interrupted")
    || store.subagentsOf(l.chatId).some(parkedGoesOn)
    || (pendingRunInputs.get(l.chatId) || []).some((e) => e.cause === "agent" || e.cause === "wakeup")
    || graphNoticeOwed(l.chatId) || store.dynNoticesOwed().some((r) => r.chatId === l.chatId);
}
