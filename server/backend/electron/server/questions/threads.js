// The question threads of the code map (FK1–FK16): a thread is a chat row of kind 'question' bound to a project and an instance;
// its questions and references live in store/questions.js. This module is what the routes (./routes.js) and the hooks
// (server.js) call — every function returns `{ status, body }` or a value, never writes a response itself.
//
// A turn: the context chips go into the turn as a SILENT HINT (runs/hints.js — fenced in front of the input, no history row), the
// question is the visible user row. After the turn (settled on the next read, settleThread) the answer's final text and its
// references (chips + citations, references.js) are stored.

import crypto from "node:crypto";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { getActiveProviderId, getConnector, isProviderId, providerForChat } from "../providers/index.js";
import { defaultModelFor } from "../account/providers.js";
import { accountFor } from "../providers/accounts.js";
import { deleteChatPermanently } from "../chats/erase.js";
import { ultracodeFollowUp } from "../chats/ultracode.js";
import { effortSavable } from "../workflows.js";
import { InstanceChoiceError, instanceChoice } from "../runs/instance-switch.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { depositHint } from "../runs/hints.js";
import { pendingRunInputs, running, runStreamText, stopRun } from "../runs/state.js";
import { autoContinueView, cancelAutoContinue, parkedAfterSwitch } from "../runs/auto-continue.js";
import { isLockReason } from "../runs/project-lock.js";
import { maybeAutoTitle, switchChatProvider } from "../runs/post-run.js";
import { instanceForChat } from "../runs/instance.js";
import {
  CONTEXT_SOURCE, PREFS_DEFAULT, PREFS_SETTING, PREVIEW_MAX, QUESTION_KIND, QUESTION_MAX, TITLE_MAX, chipFunctionIds, chipsFrom, chipsText,
} from "./contract.js";
import { citedFunctions, functionDigests, indexFunctions, questionTarget, staleOf } from "./references.js";
import { isQuestionChat } from "./run-kind.js";

const iso = (ms) => new Date(Number(ms) || 0).toISOString();
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

// ── Settings per user (FK8) ──
/** The user's question settings — the default where nothing (or something broken) is stored. */
export function questionPrefs() {
  let v = null;
  try { v = JSON.parse(store.getSetting(PREFS_SETTING, "") || "null"); } catch { v = null; }
  if (!v || typeof v !== "object") return { ...PREFS_DEFAULT };
  const provider = isProviderId(v.provider) ? v.provider : PREFS_DEFAULT.provider;
  const model = typeof v.model === "string" && v.model ? v.model : provider === PREFS_DEFAULT.provider ? PREFS_DEFAULT.model : defaultModelFor(provider);
  const effort = effortSavable(v.effort).kind === "level" || v.effort === "" ? v.effort : PREFS_DEFAULT.effort;
  return { provider, model, effort };
}

/** The default model of a provider with the account the workspace of the question works with. */
const modelIn = (workspaceId, provider) => defaultModelFor(provider, accountFor({ workspaceId, provider }));

/** Validate `{ provider, model, effort }` (all three required; `partial`: only those present). → `{ values }` or `{ error }`. */
function runValues(b, { partial = false } = {}) {
  const out = {};
  if (b.provider !== undefined || !partial) {
    if (!isProviderId(b.provider)) return { error: T("Unknown provider") };
    out.provider = b.provider;
  }
  if (b.model !== undefined || !partial) {
    if (typeof b.model !== "string" || b.model.length > 200) return { error: T("model must be a string") };
    // "" = the provider's default (the picker's top entry); without a provider here (a partial PATCH) the caller resolves it.
    out.model = b.model.trim() || (out.provider ? defaultModelFor(out.provider) : "");
  }
  if (b.effort !== undefined || !partial) {
    const e = effortSavable(b.effort);
    if (e.kind === "unknown" || e.kind === "missing") return { error: e.error || T("effort is missing") };
    out.effort = e.level;
  }
  return { values: out };
}

export function putQuestionPrefs(b) {
  const r = runValues(b || {});
  if (r.error) return fail(400, r.error);
  store.setSetting(PREFS_SETTING, JSON.stringify(r.values));
  return { status: 200, body: questionPrefs() };
}

// ── The thread as the clients see it ──
/** The instance identifier of a thread (`<projectId>/<name>`), null = the project's main instance. */
function instanceOfThread(chat) {
  const r = instanceForChat(chat);
  return r.name && r.name !== "main" ? `${chat.projectId}/${r.name}` : null;
}

/** A thread view (contract QuestionThread). `stale` from the references against the index (FK3). */
export async function threadView(chat) {
  await settleThread(chat);
  const asks = store.questionAsks(chat.id);
  const refs = store.questionRefs(chat.id);
  const fns = [...new Set(refs.map((r) => r.fn))];
  let stale = false;
  if (refs.length) {
    const target = questionTarget(chat);
    const indexed = indexFunctions(target).length > 0;
    if (indexed) {
      const now = await functionDigests(target, fns);
      stale = staleOf(refs, now, { indexed });
      // A reference recorded while the index lagged behind: its digest follows with the first one that is known.
      for (const fn of new Set(refs.filter((r) => r.digest === null && now.get(r.fn)).map((r) => r.fn))) store.fillQuestionDigest(chat.id, fn, now.get(fn));
    }
  }
  return {
    id: chat.id, title: chat.title, pinned: Boolean(chat.pinned), archived: Boolean(chat.archivedAt),
    updatedAt: iso(chat.updatedAt), createdAt: iso(chat.createdAt),
    provider: providerForChat(chat), model: chat.model || "", effort: chat.effort || "", instance: instanceOfThread(chat),
    fns, stale, running: running.has(chat.id), preview: String(asks[0]?.question || "").slice(0, PREVIEW_MAX),
  };
}

/** `GET /api/projects/:pid/questions` */
export async function listThreads(project, { archived = false, q = "", fn = "" } = {}) {
  const ids = store.questionChatIds(project.id, { archived, q, fn });
  const threads = [];
  for (const id of ids) { const c = store.getChat(id); if (c) threads.push(await threadView(c)); }
  return { status: 200, body: { threads } };
}

export async function threadMarks(project) {
  for (const id of store.openQuestionChatIds(project.id)) { const c = store.getChat(id); if (c) await settleThread(c); }
  return { status: 200, body: { counts: store.questionMarks(project.id) } };
}

/** The thread of an id — 404 for an unknown chat or one of another kind (a coding chat is never a thread). */
export function threadOf(id) {
  const chat = store.getChat(String(id || ""));
  return isQuestionChat(chat) ? chat : null;
}

// ── Asking ──
function questionText(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { error: T("text is missing") };
  if (text.length > QUESTION_MAX) return { error: T`the question is longer than ${QUESTION_MAX} characters` };
  return { text };
}

/** Start a turn of `chat` with `text` and the context chips (already normalised). */
function startTurn(chat, text, chips) {
  const askId = store.addQuestionAsk(chat.id, { question: text, context: chips });
  // The notes people wrote on the chips' functions go along (store/notes.js, per project).
  const block = chipsText(chips, chips.length && chat.projectId ? store.codeNotes(chat.projectId) : []);
  if (block) depositHint(chat.id, block, { source: CONTEXT_SOURCE });
  store.updateChat(chat.id, { updatedAt: Date.now() });
  const r = deliverUserPrompt(store.getChat(chat.id), { prompt: text, display: text, cause: "user" });
  if (r?.ok === false) {
    store.endQuestionAsk(askId, { status: "failed", answer: "" });
    return fail(409, r.error || T("The question could not be started"));
  }
  return null;
}

/** `POST /api/projects/:pid/questions` — a new thread with its first question. */
export async function createThread(project, b) {
  const q = questionText(b?.text);
  if (q.error) return fail(400, q.error);
  const c = chipsFrom(b?.context);
  if (c.error) return fail(400, c.error);
  const prefs = questionPrefs();
  const r = runValues({ provider: b?.provider ?? prefs.provider, model: b?.model ?? (b?.provider && b.provider !== prefs.provider ? modelIn(project.workspaceId, b.provider) : prefs.model), effort: b?.effort ?? prefs.effort });
  if (r.error) return fail(400, r.error);
  // The instance the map shows (FK9): an identifier "<projectId>/<name>" or a bare name; null or "main" = the main instance.
  let raw = b?.instance ?? null;
  if (typeof raw === "string" && raw.includes("/")) {
    if (!raw.startsWith(`${project.id}/`)) return fail(400, T("instance does not belong to this project"), { code: "INSTANCE_INVALID" });
    raw = raw.slice(project.id.length + 1);
  }
  let instance = null;
  try { instance = instanceChoice(project.id, raw); }
  catch (e) { if (e instanceof InstanceChoiceError) return fail(e.status || 400, e.message, { code: e.code }); throw e; }
  const now = Date.now();
  const chat = store.createChat({
    id: crypto.randomUUID(), workspaceId: project.workspaceId, projectId: project.id, kind: QUESTION_KIND,
    title: q.text.replace(/\s+/g, " ").slice(0, TITLE_MAX), provider: r.values.provider || getActiveProviderId(),
    model: r.values.model, effort: r.values.effort, instance, createdAt: now, updatedAt: now,
  });
  const refused = startTurn(chat, q.text, c.chips);
  if (refused) {
    // Nothing was answered: the thread goes again instead of lying in the list with one failed question.
    deleteChatPermanently(store.getChat(chat.id));
    store.deleteQuestionRows(chat.id);
    return refused;
  }
  void maybeAutoTitle(store.getChat(chat.id), q.text, "").catch(() => {});
  return { status: 201, body: { thread: await threadView(store.getChat(chat.id)) } };
}

/** `POST /api/questions/:id/ask` — a follow-up question (409 while a turn runs or waits for its continuation, 409 in the archive). */
export function askThread(chat, b) {
  const q = questionText(b?.text);
  if (q.error) return fail(400, q.error);
  const c = chipsFrom(b?.context);
  if (c.error) return fail(400, c.error);
  if (chat.archivedAt) return fail(409, T("The thread is archived — restore it first."), { archived: true });
  if (busy(chat.id)) return fail(409, T("The thread is still answering"), { running: true });
  const refused = startTurn(chat, q.text, c.chips);
  return refused || { status: 200, body: { ok: true } };
}

/** `PATCH /api/questions/:id` */
export async function patchThread(chat, b) {
  const body = b && typeof b === "object" ? b : {};
  const fields = {};
  if (body.title !== undefined) {
    const t = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
    if (!t) return fail(400, T("title must be a non-empty string"));
    fields.title = t.slice(0, TITLE_MAX);
    fields.titled = 1;
  }
  if (body.pinned !== undefined) {
    if (typeof body.pinned !== "boolean") return fail(400, T("pinned must be a boolean"));
    fields.pinned = body.pinned ? 1 : 0;
  }
  const run = runValues(body, { partial: true });
  if (run.error) return fail(400, run.error);
  if (run.values.provider !== undefined && run.values.provider !== providerForChat(chat)) {
    // The session is the provider's: the thread goes over with a summary of what was asked and answered, as every chat does
    // (post-run.js switchChatProvider) — not beside a turn, which still writes its session for the old provider.
    if (running.has(chat.id)) return fail(409, T("The thread is still answering"), { running: true });
    const provider = run.values.provider;
    try { await switchChatProvider(chat, { provider, model: run.values.model || modelIn(chat.workspaceId, provider) }); }
    catch (e) { return fail(409, e?.message || String(e), { code: "PROVIDER_NOT_SWITCHED" }); }
    await parkedAfterSwitch(store.getChat(chat.id));
  } else if (run.values.model !== undefined) fields.model = run.values.model || modelIn(chat.workspaceId, providerForChat(chat));
  if (run.values.effort !== undefined) fields.effort = run.values.effort;
  if (body.archived !== undefined) {
    if (typeof body.archived !== "boolean") return fail(400, T("archived must be a boolean"));
    if (body.archived && !chat.archivedAt) {
      if (running.has(chat.id)) return fail(409, T("The thread is still answering"), { running: true });
      store.archiveChat(chat.id, Date.now(), "user");
    } else if (!body.archived && chat.archivedAt) store.fetchChatBack(chat.id);
  }
  if (Object.keys(fields).length) store.updateChat(chat.id, ultracodeFollowUp(chat, fields));
  return { status: 200, body: { thread: await threadView(store.getChat(chat.id)) } };
}

/** `DELETE /api/questions/:id` — only from the archive (FK4). */
export function deleteThread(chat, erase) {
  if (!chat.archivedAt) return fail(409, T("Only an archived thread can be deleted"), { code: "NOT_ARCHIVED" });
  erase(chat);
  store.deleteQuestionRows(chat.id);
  return { status: 204, body: null };
}

/** `POST /api/questions/:id/stop` — also ends an answer whose turn waits at a limit (its continuation goes with it). */
export function stopThread(chat) {
  const ask = store.openQuestionAsk(chat.id);
  if (!running.has(chat.id)) {
    if (!parkedTurn(chat.id)) return { status: 200, body: { ok: false, note: T("no run is running") } };
    // Settled before the row goes: whoever reads in between must not find a turn that is over and call it failed.
    if (ask) {
      const asks = store.questionAsks(chat.id);
      store.endQuestionAsk(ask.id, { status: "stopped", answer: finalText(rowsOf(chat.id, asks, asks.findIndex((a) => a.id === ask.id))) });
    }
    cancelAutoContinue(chat.id, { by: "human" });
    return { status: 200, body: { ok: true } };
  }
  if (ask) stoppedByHuman.add(ask.id);
  return { status: 200, body: { ok: stopRun(chat.id, { by: "human" }) !== false } };
}

/** The hook "beforeRunBroadcast" (server.js), every end of a run: a question keeps what the run said when it failed, with the
 *  provider that was asked — the clients show it under the question. */
export function questionRunEnded({ chat, error, parked, aborted }) {
  if (!error || parked || aborted || !isQuestionChat(chat)) return;
  const ask = store.openQuestionAsk(chat.id);
  if (ask) store.setQuestionError(ask.id, `${getConnector(providerForChat(chat))?.label || ""}: ${error}`);
}

/** `GET /api/questions/:id/turns` — the plain question/answer pairs; a running turn shows what has arrived so far. `note` (only where
 *  there is something to say): why a failed one failed; for a running one that waits at a limit, for what and until when. */
export async function threadTurns(chat) {
  await settleThread(chat);
  const asks = store.questionAsks(chat.id);
  const wait = autoContinueView(parkedTurn(chat.id)); // null while the chat runs
  // The project lock is no limit: its sentence alone says what the turn waits for.
  const waiting = wait ? { note: isLockReason(wait.reason) ? wait.text : `${wait.limitText} — ${wait.text}` } : {};
  const turns = asks.map((a, i) => {
    if (a.status !== "running") return { question: a.question, context: a.context, answer: a.answer, at: iso(a.createdAt), status: a.status, ...(a.status === "failed" && a.error ? { note: a.error } : {}) };
    const sofar = [finalText(rowsOf(chat.id, asks, i)), String(runStreamText.get(chat.id) || "")].filter(Boolean).join("\n\n");
    return { question: a.question, context: a.context, answer: sofar, at: iso(a.createdAt), status: "running", ...waiting };
  });
  return { status: 200, body: { turns } };
}

/** `POST /api/projects/:pid/questions/warm` (FK14) — see questions/README.md: no provider runtime holds a started process
 *  without its first input, so nothing is pre-started (`warmed: false`). The body is checked like a question's run values. */
export function warmThread(project, b) {
  const prefs = questionPrefs();
  const r = runValues({ provider: b?.provider ?? prefs.provider, model: b?.model ?? prefs.model, effort: b?.effort ?? prefs.effort });
  if (r.error) return fail(400, r.error);
  return { status: 200, body: { ok: true, warmed: false } };
}

// ── The end of a turn, settled on read ──
// No hook: the turn's end is settled when a reader first looks after it (list, view, turns, marks) — the web polls the turns while
// a turn runs, so that is right after the end. An ask is SETTLED when its user row stands (the turn started), the chat runs no turn,
// holds no queued input and no parked continuation. Answer = the assistant rows after its last question or tool row (the final text, tool calls
// left out); none ⇒ "failed", unless the human stopped it ("stopped", with what had streamed). Two readers at once: only the one
// whose endQuestionAsk changed the row records the references.
const stoppedByHuman = new Set(); // ask ids stopped through POST …/stop (in memory: after a restart a stop reads as "failed")

/** The messages of one ask: rows from its creation up to the next ask's. */
function rowsOf(chatId, asks, i) {
  const from = asks[i].createdAt;
  const until = asks[i + 1]?.createdAt ?? Infinity;
  return store.messagesOf(chatId, ["assistant", ...BREAKS], { since: from, until });
}
// The rows that end a stretch of the answer: the question itself and every tool call with its result. What the model wrote after the
// last of them is the final text; thinking, meta and hint rows in between do not count either way.
const BREAKS = new Set(["user", "tool", "tool_result"]);
/** The final text of a turn: the assistant rows after its last question or tool row. */
function finalText(rows) {
  let from = 0;
  rows.forEach((r, k) => { if (BREAKS.has(r.role)) from = k + 1; });
  return rows.slice(from).filter((r) => r.role === "assistant").map((r) => String(r.text || "")).join("\n\n").trim();
}
/** The wait row of a turn that goes on later (usage limit, credit gate, project lock) — not that of a compaction. */
const parkedTurn = (chatId) => { const row = store.getPendingResume(chatId); return row && (row.kind || "run") === "run" ? row : null; };
const busy = (chatId) => running.has(chatId) || Boolean(pendingRunInputs.get(chatId)?.length) || Boolean(parkedTurn(chatId));

/** Settle the open asks of a chat if its turn is over (see above) — an older one too, left open by a turn that never came to its end. */
export async function settleThread(chat) {
  const asks = store.questionAsks(chat.id);
  for (let i = 0; i < asks.length; i++) if (asks[i].status === "running") await settleAsk(chat, asks, i);
}
async function settleAsk(chat, asks, i) {
  if (busy(chat.id)) return;
  const ask = asks[i];
  const rows = rowsOf(chat.id, asks, i);
  if (i === asks.length - 1 && !rows.some((r) => r.role === "user")) return; // not started yet
  const answer = finalText(rows);
  const status = stoppedByHuman.has(ask.id) ? "stopped" : answer ? "done" : "failed";
  stoppedByHuman.delete(ask.id);
  if (!store.endQuestionAsk(ask.id, { status, answer })) return;
  if (status === "done") await recordReferences(chat, ask, answer);
}

/** The references of one answered question: chip functions + cited functions, each with its digest now (references.js) — null while the
 *  index is behind the file; threadView fills it in. */
export async function recordReferences(chat, ask, answer) {
  const target = questionTarget(chat);
  const functions = indexFunctions(target);
  if (!functions.length) return;
  const known = new Map(functions.map((fn) => [fn.id, fn]));
  const ids = [...new Set([...chipFunctionIds(ask.context), ...citedFunctions(answer, functions)])].filter((id) => known.has(id));
  const digests = await functionDigests(target, ids, { fresh: true });
  store.setQuestionRefs(chat.id, ask.id, ids.filter((id) => digests.get(id) !== null).map((id) => ({ fn: id, file: known.get(id).file, digest: digests.get(id) ?? null })));
}
