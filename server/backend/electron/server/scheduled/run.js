// The run of a scheduled job: deliver an occurrence (startRun), the run end (row, repetition, one-time done) and the
// subscribers of the hooks that server.js registers. A run is NOT a new chat: every occurrence is a message to THE SAME
// Coding chat the job carries (`chats.job_id`) — cause "schedule", through the ordinary delivery (runs/queue.js
// deliverUserPrompt). If the chat is busy, compacting, parked or locked, the occurrence is queued and runs in FIFO order
// with the human's entries; an occurrence goes alone (headerBundle) and never into an open process (runs/state.js
// inputFitsIntoTheRun), a scheduled turn takes in nothing else (`causeBound`, do-run.js).
// One `doRun` therefore carries at most ONE scheduled run.
//
// The mapping turn ↔ run: the occurrence carries the id of its run as the marker `scheduledRun` — in the queue entry and in
// the turn's input (runs/queue.js deliverUserPrompt, runs/human-input.js inputOf; if a gate holds the turn back behind a
// foreign wait row, it travels in the new entry, runs/limit-gate.js parkOrQueue). Run start ("turnStart") and run end
// ("beforeRunBroadcast") read it from the inputs. Without a marker — the resume after a restart (runs/resume.js) and the
// continuation of a wait row carry no inputs — the run that the start of this turn took over applies (`runInTurn`), and
// only where that is missing too, the OLDEST open run that is not waiting in the queue: after a restart exactly the one
// scheduledAtStart left open. A run without a turn does not stay open, because EVERY path on which a turn ends without
// the finally of doRun reports its end: the throw in the gate (runs/limit-gate.js clearAwayGateWithoutTurn) and the
// abandoned resume (scheduledAbandoned). A parked turn (limit, credit gate) ends only with its continuation.
//
// The subscribers (registered in server.js; hooks.js throws on a duplicate name):
//   turnStart             "scheduled"      scheduledTurnStart       the real start: `startedAt`, open question
//   beforeRunBroadcast    "scheduled-end"  scheduledEndHook         run end (cause "schedule", not parked); if background work of
//                                                                   the chat or the occurrence's own graph workflow goes on, the
//                                                                   run waits for it
//   end                   "scheduled"      scheduledWorkEnd         the end of work: a run that waited for it
//   turnEnd (composed)                     scheduledTurnEnd         the same when only a standing watch (persistent monitor) is left
//   (no hook)                              scheduledWorkflowSeen    every change of a graph workflow (the two observers, server.js)
//   (no hook)                              scheduledWorkEmpty       background work ended without a turn, a standing watch goes on
//   afterLimitCancel      "scheduled-end"  scheduledDismissedHook   the parked continuation is dismissed ⇒ `aborted` (the human)
//                                                                   or `error` with the wording (attempt cap, switch off, situation)
//   restartGraceAbandoned "scheduled"      scheduledAbandoned       the resume after the restart is given up ⇒ `error`
//   chatClosed            "scheduled"      scheduledChatClosed      the job falls with its chat (the reverse direction; after the row)
//   inputDismissed        "scheduled"      scheduledInputDismissed  the human dismisses the queued occurrence ⇒ `dismissed`
// A chat that is not `kind = normal` gets no occurrence.

import * as store from "../store.js";
import { T } from "../i18n.js";
import { wallTimeText } from "../cron.js";
import { broadcast } from "../runtime/sse.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { compacting, pendingRunInputs, running } from "../runs/state.js";
import { backgroundWork, endingWork } from "../runs/background.js";
import { dismissAsk, openAskOf } from "../runs/ask.js";
import { waitsForPerson, withdrawLogins } from "../runs/logins.js";
import { observeWakeup, wakeupOf } from "../runs/wakeup.js";
import { coreOfLiving } from "../runs/agents.js";
import { getMonitorEvents, resolveNotices } from "../services.js";
import { firstLines, lastOutput } from "../workflows/run-state.js";
import { announcementText, graphSlash } from "../workflows/slash-workflow.js";
import { cadenceText } from "./cadence.js";
import { runEndNotification, waitsForMachineNotification } from "./notification.js";

// The repetition after the first error (golden runs and tests set the knob).
export const SCHEDULED_REPETITION_MS = () => Math.max(200, Number(process.env.CBASE_SCHEDULE_RETRY_MS || 5 * 60_000));

/** The plain text of the cadence in the UI language — for the system prompt (runs/system-prompt.js setScheduledCadenceText). */
export const cadencePlainText = (a) => cadenceText(a);

const errorWith = (status, text) => Object.assign(new Error(text), { status });
const hint = (chatId, text) => { try { store.addMessage(chatId, "hint", text); } catch (e) { console.error("[scheduled] hint:", e?.message || e); } };
const report = (a, run, status) => broadcast({ type: "scheduled", workspaceId: a.workspaceId, jobId: a.id, runId: run?.id ?? null, chatId: run?.chatId || a.chatId || null, status });

/**
 * Is this run waiting in its chat's queue? Its entry is the one whose id it remembered (`entryId`), or one that carries
 * its marker (`scheduledRun` — the entry a gate created anew behind a foreign wait row). ONE answer for dropout,
 * run end, restart (tick.js) and the state of the UI (routes.js).
 */
export function waitingInTheQueue(l) {
  if (!l?.chatId) return false;
  return (pendingRunInputs.get(l.chatId) || []).some((e) => (l.entryId && e.id === l.entryId) || e.scheduledRun === l.id);
}

/** Is an occurrence of this job already waiting in the queue? Only occurrences count — the human's entries do not. */
const waitingRun = (jobId) => store.openScheduledRuns(jobId).find(waitingInTheQueue) || null;

/** The occurrence message: fixed and short, never with "/" at the start (the CLI would otherwise read a slash command). */
function occurrenceText(a, name, cause, when) {
  const time = `${wallTimeText(when, a.timeZone)} (${a.timeZone})`;
  const addition = cause === "caughtUp" ? T(" · caught up")
    : cause === "repetition" ? T(" · retry after an error")
      : cause === "hand" ? T(" · started by hand") : "";
  return T`Scheduled run "${name}" — ${time}${addition}`;
}

/**
 * Deliver an occurrence. `cause`: "tick" (due), "hand" ("Run now"), "caughtUp", "repetition"; `scheduledAt` the
 * occurrence (ms, default now). Returns `{ run }` — also for a dropped or refused run. Throws (409) when the chat is
 * missing or not one for Scheduled, and for "Run now" while an occurrence of this job is waiting.
 */
export function startRun(job, cause = "tick", { scheduledAt = 0 } = {}) {
  const now = Date.now();
  const chat = job?.chatId ? store.getChat(job.chatId) : null;
  if (!chat) throw errorWith(409, T("The chat of this task is missing"));
  if (chat.kind !== "normal") throw errorWith(409, T("A scheduled task only runs in a coding chat"));
  const when = scheduledAt || now;
  const base = { jobId: job.id, workspaceId: job.workspaceId, chatId: chat.id, cause, scheduledAt: when };

  // 1. Dropout: an occurrence of this job is already waiting — the tick books the new one as failed, "Run now" is 409.
  const waiting = waitingRun(job.id);
  if (waiting) {
    if (cause === "hand") throw errorWith(409, T("A run of this task is already queued"));
    const text = T`Run at ${wallTimeText(when, job.timeZone)} dropped — the one from ${wallTimeText(waiting.scheduledAt, job.timeZone)} is still queued`;
    const run = store.createScheduledRun({ ...base, status: "failed", error: text });
    store.updateScheduledRun(run.id, { endedAt: now });
    hint(chat.id, text);
    report(job, run, "failed");
    return { run: store.getScheduledRun(run.id) };
  }

  // 2. An open question is closed only by the START of the occurrence (scheduledTurnStart), not by its delivery: a queued
  // occurrence waits behind a turn whose card the human can still answer.

  store.updateScheduledJob(job.id, { lastRunAt: now, retryAt: 0, updatedAt: now });
  const run = store.createScheduledRun({ ...base, queuedAt: now });

  let r;
  try {
    // 3. The announcement: `/workflow:` in the instructions works as in a typed message. A refusal ends as an error with
    // its wording; only 409 `open` is repeated — only that can heal within five minutes.
    const g = graphSlash(chat, { text: job.instructions || "" });
    if (g && g.status) {
      endRun(run.id, { error: String(g.body?.error || g.status), repeatable: g.status === 409 && g.body?.reason === "open" });
      return { run: store.getScheduledRun(run.id) };
    }

    // 4. Deliver. `human` is the occurrence message plus the instructions: what the human wrote for this occurrence.
    const display = occurrenceText(job, chat.title || "", cause, when);
    const prompt = g ? announcementText(g.hits, display) : display;
    waitsForMachineNotification(job, chat);
    r = deliverUserPrompt(chat, { prompt, display, cause: "schedule", human: `${display}\n\n${job.instructions || ""}`.trim(), scheduledRun: run.id, ...(g ?{ announcement: g.announcement } : {}) });
  } catch (e) {
    endRun(run.id, { error: String(e?.message || e) });
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { booked: true });
  }
  if (!r?.ok) endRun(run.id, { error: String(r?.error || T("Delivery refused")) });
  else if (r.entryId) store.updateScheduledRun(run.id, { entryId: r.entryId });
  else if (store.getScheduledRun(run.id)?.status === "open") store.updateScheduledRun(run.id, { startedAt: now });
  const nowRun = store.getScheduledRun(run.id);
  // "running" is reported only by the start of the turn (scheduledTurnStart) — a directly delivered occurrence has passed
  // the gate only there; reporting it here too would put "running" on the stream twice for the same run. Only the
  // queued occurrence reports here.
  if (nowRun?.status === "open" && r?.entryId) report(job, nowRun, "queued");
  return { run: nowRun };
}

/**
 * The short version of a response: its FIRST PARAGRAPH (up to the first blank line), its lines joined with " · ", capped
 * at 200 characters with an ellipsis (firstLines). The job block in the system prompt promises this (the first paragraph
 * of the answer to an occurrence becomes the notification, runs/system-prompt.js). A function of its own: firstLines
 * stays as it is for the notices of the workflows (workflows/gates.js).
 */
export function summary(text) {
  const paragraph = String(text || "").trim().split(/\r?\n[ \t]*\r?\n/)[0] || "";
  return firstLines(paragraph, 200);
}

// The short version of the last response — the notification to the human and `short` of the run row.
function shortOf(chatId, resultText = "") {
  let text = String(resultText || "").trim();
  if (!text) {
    try { text = store.newestMessage(chatId, ["assistant"])?.text || ""; } catch { /* no text, no teaser */ }
  }
  return summary(text);
}

/**
 * THE rule when a one-time job is finished: active, and nothing is still to come — no occurrence (a new time given meanwhile, or
 * the planned one that "Run now" came before), no repetition, no open run. Asked after everything that can be the last thing to
 * happen to it: the end of a run, a dismissed, a missed and an undeliverable occurrence.
 */
export function settleOneTimeJob(jobId) {
  const a = store.getScheduledJob(jobId);
  if (a?.cadence !== "oneTime" || a.status !== "active" || a.nextAt > 0 || a.retryAt > 0 || store.openScheduledRuns(a.id).length) return;
  store.updateScheduledJob(a.id, { status: "done" });
}

/**
 * An occurrence whose delivery threw before it had a run (startRun, called by the tick, which has already moved the job on): booked
 * as an error with the usual repetition. A refusal with a status (chat missing or of the wrong kind) does not heal by waiting. If
 * even the row cannot be written, the job alone carries the error and the repetition.
 */
export function occurrenceFailed(a, { cause, scheduledAt, error, repeatable = true }) {
  let run = { id: null, chatId: a.chatId, cause };
  try { run = store.createScheduledRun({ jobId: a.id, workspaceId: a.workspaceId, chatId: a.chatId || "", cause, scheduledAt, queuedAt: Date.now() }); }
  catch (e) { console.error("[scheduled] booking a failed occurrence:", e?.message || e); }
  if (run.id) endRun(run.id, { error, repeatable });
  else jobAfterRun(run, a.id, { status: "error", reason: String(error).slice(0, 300), repeatable });
}

/**
 * Close a run and update the job: `aborted` (stop, steering, dismissed continuation) is not repeated; the FIRST error
 * sets `retry_at` = now + 5 min, unless `repeatable` is false, it already was the repetition, or the job is paused or finished ("Run
 * now": the tick would never come to it, and its notice would wait for nothing); a one-time job becomes
 * `done` as soon as nothing more follows (settleOneTimeJob). A run already closed stays as it is.
 */
export function endRun(runId, { error = "", resultText = "", aborted = false, repeatable = true } = {}) {
  const run = store.getScheduledRun(runId);
  if (!run || run.status !== "open") return null;
  const now = Date.now();
  const status = aborted ? "aborted" : error ? "error" : "ok";
  const reason = String(error || "").slice(0, 300);
  const short = status === "ok" ? shortOf(run.chatId, resultText) : "";
  store.updateScheduledRun(run.id, {
    endedAt: now, status, error: reason, short,
    question: waitsForPerson(run.chatId), ...(run.startedAt ? {} : { startedAt: run.queuedAt || now }),
  });
  jobAfterRun(run, run.jobId, { status, reason, short, repeatable });
  return store.getScheduledRun(run.id);
}

// What the end of a run changes on its job: repetition, last state, finished or not — and the notice.
function jobAfterRun(run, jobId, { status, reason, short = "", repeatable }) {
  const a = store.getScheduledJob(jobId);
  if (!a) return;
  const now = Date.now();
  const again = a.status === "active" && status === "error" && repeatable && run.cause !== "repetition";
  store.updateScheduledJob(a.id, {
    retryAt: again ? now + SCHEDULED_REPETITION_MS() : 0, lastStatus: status, lastError: status === "ok" ? "" : reason, updatedAt: now,
  });
  settleOneTimeJob(a.id);
  report(a, run, status);
  // The notice — its error does not cost the run end.
  try { runEndNotification(a, run, { status, reason, short, again }); } catch (e) { console.error("[scheduled] notification:", e?.message || e); }
}

// Runs whose occurrence turn ended while its work goes on, per chat as `[{ id, startId, background }]`. Two kinds of work:
//   · background work of the chat (subagents, dynamic workflows, graph workflows in the background — runs/background.js). The
//     main agent never waits for a subagent: an occurrence that delegates ends with an interim text, and the report only
//     arrives as a turn of its own (cause "agent"). The run closes at the end of work — like target gate, compaction and "end"
//     (runs/do-run.js), also when the work ends without a turn — with the response that processed the reports. A graph workflow
//     that was dismissed or stopped brings no result to process: that is the run's end (`background`: the starts of the
//     occurrence's turn). A persistent monitor is no work to wait for: it never ends by itself (endingWork).
//   · the graph workflow the occurrence started in ITS chat (`startId`, `/workflow:` in the instructions): it begins only after
//     the turn, and its end is the run's end (outcomeOf).
//   · a wakeup set since the run began ("still running, I look again in 20 minutes"): the turn it starts has the result. Asked
//     here and not in endingWork: a chat that waits for a clock is not busy.
// In memory only: scheduledAtStart rebuilds it from what a restart continues.
const waitsForWork = new Map();
/** Will a wakeup of this run still start a turn? */
export const wakeupToCome = (run) => (wakeupOf(run.chatId)?.providedAt || 0) >= (run.startedAt || Infinity);
const waiting = (run) => (waitsForWork.get(run.chatId) || []).some((w) => w.id === run.id);

// The graph workflows the turn of a run's occurrence started: the one in its own chat (at most one) and those in the background.
// One the agent stopped itself in that turn is its own decision — its answer counts.
function startsOf(run) {
  const rows = run?.chatId && run.startedAt ? store.graphStartsOfTheTurn(run.chatId, run.startedAt).filter((z) => z.stoppedOf !== "agent") : [];
  return { startId: rows.find((z) => !z.background)?.id || "", background: rows.filter((z) => z.background).map((z) => z.id) };
}
// Is it still to come, running or waiting?
const ownStart = (run) => store.graphStart(startsOf(run).startId);
const startOpen = (z) => Boolean(z) && (["earmarked", "waiting_lock", "waiting_storage"].includes(z.status)
  || (z.status === "started" && store.workflowOpen(store.getWorkflowRunById(z.runId))));

/**
 * The end of a run by the workflows its occurrence started (startsOf): the one in its own chat IS the run, with its error and its
 * last output. Of those in the background only one that never ran or was stopped counts — how the others ended is told by the
 * response that evaluated their notices.
 */
function outcomeOf({ startId = "", background = [] }, resultText) {
  const starts = [startId, ...background].map((id) => (id ? store.graphStart(id) : null)).filter(Boolean)
    .map((z) => ({ z, flow: z.runId ? store.getWorkflowRunById(z.runId) : null }));
  const own = starts.find((s) => s.z.id === startId);
  const dismissed = starts.find((s) => s.z.status === "dismissed");
  if (dismissed) return { error: dismissed.z.reason || T("The workflow did not start.") };
  if (own?.flow?.status === "failed") return { error: own.flow.note || T("The workflow failed.") };
  if (starts.some((s) => s.z.status === "stopped" || s.flow?.status === "cancelled")) return { aborted: true };
  return { resultText: (own?.flow && lastOutput(own.flow.id)) || resultText };
}

/** The occurrence turn of this run is over, its work is not: it closes with the work. */
export function waitForWork(run) {
  if (waiting(run)) return;
  waitsForWork.set(run.chatId, [...(waitsForWork.get(run.chatId) || []), { id: run.id, chatId: run.chatId, startedAt: run.startedAt, ...startsOf(run) }]);
}

/**
 * Restart: a workflow this run's occurrence started ended with the last server life without the run learning it — close it
 * now with that end. Returns whether that was so.
 */
export function closeWithWorkflow(run) {
  const starts = startsOf(run);
  const end = outcomeOf(starts, "");
  if (startOpen(store.graphStart(starts.startId)) || !(starts.startId || end.error || end.aborted)) return false;
  endRun(run.id, { ...end, repeatable: false });
  return true;
}

/** Restart: does the workflow this run's occurrence started go on? */
export const workflowGoesOn = (run) => startOpen(ownStart(run));

/**
 * A graph workflow of this chat changed (workflows/run-state.js emitWorkflowRun, workflows/graph-start.js row change; both via
 * server.js): a run that only waited for it closes with its end. With background work still open the end of work closes it.
 */
export function scheduledWorkflowSeen(chatId) {
  const list = waitsForWork.get(chatId);
  if (!list?.some((w) => w.startId && !startOpen(store.graphStart(w.startId))) || endingWork(chatId).length) return;
  scheduledWorkEnd({ chat: { id: chatId } });
}

/**
 * A piece of the chat's background work ended (runs/agents.js setWorkEmptyObserver, via server.js). Without a turn that evaluates
 * it, "end" comes as soon as nothing is open any more (runs/work-end.js catchUpVerdict) — but never next to a persistent monitor:
 * then it is said here. In a microtask like there, after the caller; a turn that runs or is due closes the run itself.
 */
export function scheduledWorkEmpty(chatId) {
  if (waitsForWork.has(chatId)) queueMicrotask(() => {
    if (!backgroundWork(chatId).length || running.has(chatId) || compacting.has(chatId) || pendingRunInputs.get(chatId)?.length || store.getPendingResume(chatId)) return;
    scheduledTurnEnd({ chat: { id: chatId } });
  });
}

// The wakeup went without a turn (cancelled by the human or the agent, taken by the archive): nothing more comes, the run closes with the
// last answer. Fired, its turn runs or waits by the time this is asked, and closes the run itself.
observeWakeup((chatId) => {
  if (waitsForWork.has(chatId)) queueMicrotask(() => {
    if (endingWork(chatId).length || running.has(chatId) || compacting.has(chatId) || pendingRunInputs.get(chatId)?.length || store.getPendingResume(chatId)) return;
    scheduledWorkEnd({ chat: { id: chatId } });
  });
});

// The run that the start of a turn took over, per chat (a chat has at most one turn, a turn at most one occurrence).
// In memory only: after a restart no turn is running any more, and a resume takes over its run anew.
const runInTurn = new Map();

/** The marker `scheduledRun` from a turn's inputs (see header) — `null` when none carries it. */
function runFromInputs(inputs) {
  const e = (Array.isArray(inputs) ? inputs : []).find((x) => Number.isInteger(x?.scheduledRun) && x.scheduledRun > 0);
  return e ? e.scheduledRun : null;
}

/**
 * The run of a turn in this chat (see header): that of its marker, otherwise the one taken over at the start, otherwise
 * the oldest open one not waiting in the queue. Only an OPEN run of THIS job — a marker whose run is already closed hits no other.
 */
function runOfTheTurns(chatId, inputs) {
  const a = store.jobOfTheChat(chatId);
  if (!a) return null;
  const matches = (l) => (l && l.status === "open" && l.jobId === a.id ? l : null);
  const id = runFromInputs(inputs);
  if (id) return matches(store.getScheduledRun(id));
  const takenOver = runInTurn.get(chatId);
  if (takenOver) { const l = matches(store.getScheduledRun(takenOver)); if (l) return l; }
  return store.openScheduledRuns(a.id).find((l) => !waitingInTheQueue(l) && !waiting(l)) || null;
}

// If a question card is open when the next occurrence BEGINS, it is done — without inventing an answer. The occurrence's
// row of role user has already closed it (runs/ask.js openAskOf), but its bell notice would stay open forever: every open
// `question` notice of this chat whose card is no longer open is resolved. A card the row does NOT close (running
// workflow) is closed by dismissAsk. A hint in the history when something happened.
function questionClose(chatId, since) {
  let closed = 0;
  if (openAskOf(chatId) && store.newestMessage(chatId, ["ask"]).ts < since) { dismissAsk(chatId, "scheduled"); closed += 1; }
  // A sign-in waits at most until the plan comes round again. An agent of the earlier occurrence that waits for one ends with it.
  let logins = 0;
  for (const l of store.openLogins(chatId)) if (l.beganAt < since && (l.agentId ? coreOfLiving(chatId, l.agentId)?.stop(l.agentId) : withdrawLogins(chatId, ""))) logins += 1;
  const open = openAskOf(chatId)?.requestId || null;
  const leftOver = new Set(getMonitorEvents(0)
    .filter((n) => n.kind === "question" && !n.resolved && n.chatId === chatId && n.requestId && n.requestId !== open)
    .map((n) => n.requestId));
  for (const requestId of leftOver) closed += resolveNotices({ id: chatId, requestId, kinds: ["question"] });
  if (closed) hint(chatId, T("The open question was closed — the next scheduled run begins."));
  if (logins) hint(chatId, T("The open sign-in was withdrawn — the next scheduled run begins."));
}

// turnStart/"scheduled": a turn with cause "schedule" in a job chat has passed the gate (runs/do-run.js behind turnBegins) —
// its run begins NOW: `startedAt` is the real start (a queued occurrence carried none until then, a directly delivered one
// the time of delivery), and an open question closes. A resume without a marker takes over its run without moving the
// start. On a resume retry the hook fires a second time for the same turn — then nothing changes.
export function scheduledTurnStart({ chat, cause, inputs }) {
  if (!chat?.id || cause !== "schedule") return;
  try {
    const run = runOfTheTurns(chat.id, inputs);
    if (!run || runInTurn.get(chat.id) === run.id) return;
    runInTurn.set(chat.id, run.id);
    const now = Date.now();
    if (runFromInputs(inputs)) store.updateScheduledRun(run.id, { startedAt: now });
    // A turn without the marker goes on with an occurrence (after a restart, at the reset): what that one asked itself since it began stays.
    const since = runFromInputs(inputs) ? now : run.startedAt || now;
    const a = store.getScheduledJob(run.jobId);
    if (a) report(a, store.getScheduledRun(run.id), "running");
    questionClose(chat.id, since);
  } catch (e) { console.error("[scheduled] run start:", e?.message || e); }
}

// beforeRunBroadcast/"scheduled-end": in the finally of doRun (and at the three ends in the gate, runs/limit-gate.js: stop,
// project lock, throw) — BEFORE the broadcast, so the list already sees the final state when refreshing. Responsible only
// for a turn with cause "schedule" in a job chat; a parked run has not ended (its takeover stays — the continuation
// carries no inputs and finds it again that way). `final`: trying again in five minutes changes nothing, a machine refused it.
export function scheduledEndHook({ chat, error = "", resultText = "", parked = false, cause, aborted = false, inputs = [], final = false }) {
  if (!chat?.id || cause !== "schedule" || parked) return;
  try {
    const run = runOfTheTurns(chat.id, inputs);
    runInTurn.delete(chat.id);
    if (!run) return;
    // The turn has ended, its work has not (see waitsForWork): an error or abort closes immediately, otherwise its end.
    if (error || aborted) { endRun(run.id, { error, resultText, aborted: Boolean(aborted), repeatable: !final }); return; }
    if (endingWork(chat.id).length || startOpen(ownStart(run)) || wakeupToCome(run)) { waitForWork(run); return; }
    endRun(run.id, { ...outcomeOf(startsOf(run), resultText), repeatable: false });
  } catch (e) { console.error("[scheduled] run end:", e?.message || e); }
}

// end/"scheduled": the end of the chat's work (runs/do-run.js — after the turn after which nothing is open any more, or
// without a turn). A run whose occurrence turn ended with open work closes now — with the last response (which processed the
// reports) or the end of its workflow, and without repetition: the occurrence has already had its effect. A parked end keeps
// waiting (parked is like running — the end of the continuation comes back here), and so does a run whose workflow is still
// to begin (it waits for its lock) or whose wakeup is still set.
export function scheduledWorkEnd({ chat, lastResponse = "", error = "", parked = false }) {
  const list = chat?.id ? waitsForWork.get(chat.id) : null;
  if (!list?.length || parked) return;
  const goesOn = list.filter((w) => (w.startId && startOpen(store.graphStart(w.startId))) || wakeupToCome(w));
  if (goesOn.length) waitsForWork.set(chat.id, goesOn); else waitsForWork.delete(chat.id);
  try {
    for (const w of list) {
      if (!goesOn.includes(w)) endRun(w.id, { ...(error ? { error } : outcomeOf(w, lastResponse)), repeatable: false });
    }
  } catch (e) { console.error("[scheduled] run end (end of work):", e?.message || e); }
}

// turnEnd: a turn ended with background work still open. If that is only a standing watch, it is the end of work for a run.
export function scheduledTurnEnd(payload) {
  if (payload.chat?.id && !endingWork(payload.chat.id).length) scheduledWorkEnd(payload);
}

// afterLimitCancel/"scheduled-end": the wait row of the parked occurrence is dismissed. If the HUMAN dismissed it (`kind`
// "cancel": strip, steering, clearing the chat, aborted workflow), the run ends `aborted` — without a notification, they
// know. If the MACHINE gave up (attempt cap "gave-up", switch "off", situation "credits"/"too-long"), it ends `error` with
// the row's wording — with a notification (scheduled/notification.js) and without repetition (it would run into the
// same limit). Only a run row carries a run.
export function scheduledDismissedHook({ chat, row, note = "", kind = "cancel", reason = "" }) {
  if (!chat?.id || (row?.kind || "run") !== "run" || row?.payload?.cause !== "schedule") return;
  try {
    const run = runOfTheTurns(chat.id, []);
    runInTurn.delete(chat.id);
    if (!run) return;
    const text = reason || note || T("Continuation discarded");
    if (kind === "cancel") endRun(run.id, { error: text, aborted: true });
    else endRun(run.id, { error: text, repeatable: false });
  } catch (e) { console.error("[scheduled] run end (wait row dismissed):", e?.message || e); }
}

// restartGraceAbandoned/"scheduled": the resume of an occurrence after the restart is given up (runs/resume.js, after
// MAX_RESUME_ATTEMPTS) — no doRun runs there, so no finally. Without this end the run would stay open forever (DELETE
// 409), and the end of the next occurrence would close it instead of itself. `error` without repetition: the turn may
// already have had an effect.
export function scheduledAbandoned({ chat, cause }) {
  if (!chat?.id || cause !== "schedule") return;
  try {
    const run = runOfTheTurns(chat.id, []);
    runInTurn.delete(chat.id);
    if (run) endRun(run.id, { error: T("Resume after the restart given up"), repeatable: false });
  } catch (e) { console.error("[scheduled] run end (resume given up):", e?.message || e); }
}

// chatClosed/"scheduled": deleting the chat deletes its job with its runs (the reverse direction: deleting the job leaves
// the chat). The hook fires AFTER the chat row (chats/erase.js closeChats), the binding `chats.job_id` is gone by then —
// so every job without a chat is deleted (store/scheduled.js deleteOrphanedScheduledJobs).
export function scheduledChatClosed({ chatId }) {
  waitsForWork.delete(chatId);
  try {
    for (const a of store.deleteOrphanedScheduledJobs()) {
      broadcast({ type: "scheduled", workspaceId: a.workspaceId, jobId: a.id, runId: null, chatId, status: "deleted" });
    }
  } catch (e) { console.error("[scheduled] chat closed:", e?.message || e); }
}

// inputDismissed/"scheduled": the human dismissed the queued occurrence — its run becomes `dismissed` (no error, no
// repetition; a one-time job without anything else to come is done). It is found in the same two ways as in waitingInTheQueue: by the id it
// remembered, or by the marker `scheduledRun` of the entry a gate created ANEW (whose id the run does not know).
export function scheduledInputDismissed({ chatId, entry }) {
  try {
    const a = entry?.id ? store.jobOfTheChat(chatId) : null;
    const run = a ? store.openScheduledRuns(a.id).find((l) => (l.entryId && l.entryId === entry.id) || (entry.scheduledRun && entry.scheduledRun === l.id)) : null;
    if (!run) return;
    store.updateScheduledRun(run.id, { status: "dismissed", endedAt: Date.now() });
    settleOneTimeJob(a.id);
    report(a, run, "dismissed");
  } catch (e) { console.error("[scheduled] entry dismissed:", e?.message || e); }
}
