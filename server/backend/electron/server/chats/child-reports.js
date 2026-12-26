// How a child chat reports to the chat that started it, and when that chat wakes. Only for agents' child chats (./genus.js
// isAgentChild); a graph workflow's child reports through its run. The rows: ../store/chat-family.js.
//
// THE RULES
//   A child reports by itself (cbase_child_chat, action 'report': reportFromChild). The end of a turn alone tells its parent nothing.
//   A report is delivered when the child's TURN is over, never in its middle; the last one of the turn counts. The server adds two
//   states: `error` (the turn failed; it carries what the child had reported before) and `stopped` (stopped by a person or the parent).
//   Who wakes is the child's `wake_mode`, chosen at its start: `each` — done, blocked, question and error go to the parent at once;
//   `all` — a `done` waits until no `all` sibling owes a result any more, then ONE message with all of them; the other three go at
//   once; `never` — nothing goes, the parent reads it in its digest (./tree.js). working and stopped never wake.
//   OWES: the parent waits for a result. Set at the start and by every message of the DIRECT parent; what a person writes in the child
//   sets nothing. Settled by done/blocked/question/error, a stop, the archive, leaving the family (the last two in the database) — and
//   by the net. A report from before the parent's newest message settles nothing, nor does one — or a stop — while such a message still
//   waits. No end of the work: steering (the next turn goes on with it) and a usage limit (its turn goes on after the reset).
//   THE NET: all children (each/all) rest with everything below them, and one still owes ⇒ the parent is woken ONCE, with what was
//   held back and the last answer of the silent ones; after that they owe nothing. A silent child whose last word was a MESSAGE to the
//   parent has been heard: it owes nothing, and nobody is woken a second time.
//   RESTING (chatRests): nothing goes on by itself. Who waits for a person rests — a question or an approval card, a workflow at its gate.
//   LEAVING for good (a person moves or deletes the child): what the parent had not got yet goes to it first (leavesFamily). An archived
//   parent gets nothing; brought back it reads in its digest what waited.
//   A parent that is working on a turn itself gets nothing in its middle, at any provider: reports wait in its queue and become ONE
//   message, read when that turn is over. Whether "all" are done or have fallen silent is not even asked before — it may be about to
//   start the next child or to answer one.
//
// HOW IT RUNS
//   turnEvents (observer of runs/human-input.js) and runOver (hook "beforeRunBroadcast", every outcome) close a turn's reports;
//   settleSoon() then looks at every parent with something open — ONE computation (settleParent) for every event that can change the
//   answer: the end of a run, a stop, the archive, deletion, a detach, the end of background work. Coalesced on a microtask, so it sees
//   the state behind the event (queue started, chat out of `running`). The server's sweep calls it too: for what ends without an event
//   (a goal check, a wakeup taken back). Without an open debt or report it is one query.
//   Parents are settled from the bottom of the tree up: a report may set the chat above to work again.
//   A report the parent has not read yet (it stands in its queue) is added to, not joined by a second message.

import * as store from "../store.js";
import { T, inEnglish } from "../i18n.js";
import { broadcast } from "../runtime/sse.js";
import { amendReport, controlActive, deliverUserPrompt, startableEntries } from "../runs/queue.js";
import { readMessage } from "../runs/message-marker.js";
import { compacting, followUpStarts, pendingRunInputs, runWaiting, running, targetCheck, workflowDecides } from "../runs/state.js";
import { endingWork } from "../runs/background.js";
import { wakeupOf } from "../runs/wakeup.js";
import { waitsForPerson } from "../runs/logins.js";
import { pendingPermissions } from "../runs/permissions.js";
import { messageFrame } from "../workflows/graph-message.js";
import { MESSAGE_OUT, sentCard } from "../communication/sent-card.js";
import { isAgentChild } from "./genus.js";
import { SILENT, before, messageOf } from "./report-message.js";
import { AGENT_STATES, WAKING } from "./report-states.js";
import { treeDepth } from "./tree.js";
import { nextWake, wakesHuman, wakesProgress } from "./tree-notice.js";

export const REPORT_TEXT_MAX = 2000;
export const REPORT_REFS_MAX = 10;
export const REPORT_REF_MAX = 500;
/** How much of a silent child's last answer the net carries. */
export const LAST_ANSWER_MAX = 1500;

const refused = (status, error, reason = "") => ({ status, body: { error, ...(reason ? { reason } : {}) } });
/** The clients reload their chat list on it (web, iOS) — the report stands on the chat object. */
const listChanged = (chatId) => broadcast({ type: "chat_meta", chatId });

/** The child reports. `b` = `{ state, text, refs? }`. The caller has checked the role. */
export function reportFromChild(chat, b) {
  if (!isAgentChild(chat)) return refused(400, "This chat has no parent chat — nobody receives a report. Answer in the chat instead.", "parent");
  if (!AGENT_STATES.includes(b.state)) return refused(400, `state must be one of ${AGENT_STATES.join(", ")}`, "state");
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text) return refused(400, "text missing — one to three sentences with the result", "text");
  if (text.length > REPORT_TEXT_MAX) return refused(400, `text is too long (at most ${REPORT_TEXT_MAX} characters)`, "text");
  const refs = b.refs === undefined || b.refs === null ? [] : b.refs;
  if (!Array.isArray(refs) || refs.length > REPORT_REFS_MAX || !refs.every((r) => typeof r === "string" && r.trim() && r.length <= REPORT_REF_MAX)) {
    return refused(400, `refs must be a list of at most ${REPORT_REFS_MAX} paths or addresses`, "refs");
  }
  store.addReport(chat.id, { state: b.state, text, refs: refs.map((r) => r.trim()) });
  if (!running.has(chat.id) || runWaiting.has(chat.id)) { closeTurn(chat.id); settleSoon(); } // no turn whose end would deliver it
  listChanged(chat.id);
  const mode = store.familyOf(chat.id).wakeMode;
  const note = !WAKING.has(b.state) || mode === "never" ? "recorded — it wakes nobody; the parent chat reads it when its next turn begins"
    : mode === "all" && b.state === "done" ? "recorded — it goes to the parent chat together with the results of the other child chats, as soon as none of them is missing any more"
      : "recorded — it goes to the parent chat when this turn ends";
  return { status: 200, body: { ok: true, state: b.state, note } };
}

// ── The end of a turn ───────────────────────────────────────────────────────────────────────────────────────────────────
const failed = new Map(); // chatId → `{ text, limit }`: the error its turn's result carried; `limit` = the turn stands at a usage limit
const resting = new Set(); // chats whose turn is through while their process still waits

const fromParent = (chat, display) => { const m = readMessage(display); return m?.kind === "agent" && m.address === `chat:${chat.parentChatId}`; };
/** Is a message of the parent still to be read — in the queue, or as the input of the turn that begins right now? */
const parentWaits = (chat, inputs) => (pendingRunInputs.get(chat.id) || []).some((e) => fromParent(chat, e.display)) || inputs.some((e) => fromParent(chat, e.text));

/** The turn of `chatId` is over: its last report counts. `stopped`: ended by a person, the parent or a cancelled workflow. */
function closeTurn(chatId, { error = "", stopped = false, inputs = [] } = {}) {
  const through = resting.delete(chatId);
  const problem = error || failed.get(chatId)?.text || "";
  failed.delete(chatId);
  const chat = store.getChat(chatId);
  if (!chat) return;
  const reports = store.openTurnReports(chatId);
  if (!isAgentChild(chat)) { if (reports.length) store.closeTurnReports(chatId); return; }
  const family = store.familyOf(chatId);
  let last = reports.at(-1) || null;
  if (stopped) {
    // The stop of a process whose turn had come to its end (a command in the background) says nothing about the work.
    if (through && !last && !family.owes) return;
    const waits = parentWaits(chat, inputs); // a newer message of the parent follows the stop: its result is still due
    store.addReport(chatId, { state: "stopped", text: last ? last.text : T("Stopped before a report."), refs: last?.refs || [] });
    store.closeTurnReports(chatId);
    if (!waits) store.clearOwes(chatId);
    listChanged(chatId);
    return;
  }
  if (problem) {
    const text = [String(problem).slice(0, 500), ...(last ? [before(last)] : [])].join("\n");
    const id = store.addReport(chatId, { state: "error", text, refs: last?.refs || [] });
    last = { id, state: "error" };
    listChanged(chatId);
  }
  if (!last) return;
  const waking = WAKING.has(last.state);
  store.closeTurnReports(chatId, waking && family.wakeMode !== "never" ? last.id : null);
  if (waking && last.id > family.owedFrom && !parentWaits(chat, inputs) && store.clearOwes(chatId) && last.state === "done") wakesProgress(chatId);
}

/** Observer of the turns inside a run (runs/human-input.js setTurnStepObserver). */
export function turnEvents({ chatId, event, inputs = [], follows = false, text = "", limit = false }) {
  if (event === "fails") { if (text) failed.set(chatId, { text, limit }); else failed.delete(chatId); return; }
  if (event === "works") { resting.delete(chatId); return; }
  if (event === "compacted") { settleSoon(); return; }
  // A turn at a usage limit is not over, although its process may stay open for a command in the background: it goes on after the
  // reset. Whether it does is known at the end of the run (runOver).
  const atLimit = failed.get(chatId)?.limit === true;
  if (event === "rests") { if (atLimit) return; closeTurn(chatId); resting.add(chatId); settleSoon(); return; }
  if (event !== "begins") return;
  // The turn before it ended in the same run: no hook fired between the two.
  if (follows && !atLimit) { closeTurn(chatId, { inputs }); settleSoon(); }
  else { failed.delete(chatId); resting.delete(chatId); }
  if (inputs.some((e) => e.cause === "user")) wakesHuman(chatId);
}

/** Hook "beforeRunBroadcast": the run is over, at every outcome. Parked at a limit it is not: its turn goes on later. */
export function runOver({ chat, error = "", aborted = false, stoppedBy = "", parked = false } = {}) {
  if (!chat?.id) return;
  if (parked) { failed.delete(chat.id); resting.delete(chat.id); }
  // "steer" stops a turn FOR the next message — the work goes on.
  else closeTurn(chat.id, { error: aborted ? "" : error, stopped: aborted && stoppedBy !== "steer" });
  settleSoon();
}

/** Hooks "end" and "turnEnd". `abandoned`: a turn the restart no longer repeats (runs/resume.js) — it never comes to an end of its own. */
export function runEnded({ chat, abandoned = false } = {}) {
  if (abandoned && chat?.id) closeTurn(chat.id, { error: T("The turn was interrupted by a restart and could not be resumed.") });
  settleSoon();
}

/** Hook "afterLimitCancel": the parked turn will not go on — cancelled by a person, given up by the server, or steered (as in runOver). */
export function parkedOver({ chat, row, kind = "cancel", reason = "", by = "" } = {}) {
  if (chat?.id && row?.kind === "run") closeTurn(chat.id, by === "steer" ? {} : kind === "cancel" ? { stopped: true } : { error: reason || T("The turn stopped at a usage limit and does not continue.") });
  settleSoon();
}

// ── Who owes ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A chat wrote to another (communication/target-chat.js): if it is the direct parent, the child owes a result from now on. */
export function messageSent(fromId, target) {
  if (isAgentChild(target) && target.parentChatId === fromId) store.setOwes(target.id);
}
/** The parent stopped a child that was not running: it waits for nothing any more — except for an answer to a message still to be read. */
export function parentStopped(childId) {
  const child = store.getChat(childId);
  if (child && !parentWaits(child, [])) store.clearOwes(childId);
  settleSoon();
}
/**
 * A child is about to leave its family for good (a move by a person, its deletion): what waits for its siblings, or for the end of its
 * running turn, goes to the parent now — afterwards nothing leads there any more.
 */
export function leavesFamily(child) {
  if (!isAgentChild(child)) return;
  const said = store.openTurnReports(child.id).at(-1);
  const report = said && WAKING.has(said.state) && store.familyOf(child.id).wakeMode !== "never" ? said : store.dueReport(child.id);
  const parent = report ? store.getChat(child.parentChatId) : null;
  if (parent && !parent.archivedAt && deliver(parent, [reportPart(child, report)])) store.reportsDelivered([report.id]);
}

const cardsOf = (id) => [...pendingPermissions.values()].filter((p) => p.chatId === id);
/** Does it stand at an approval card? One of an agent in the background holds only that agent. */
const standsAtCard = (id) => cardsOf(id).some((p) => !p.agent?.background);
/** Background work that goes on by itself: not an agent at an approval card, not one (or a dynamic workflow of such) that waits for a person to
 *  sign in, not a graph workflow that waits for a person. */
function workGoesOn(id) {
  const held = new Set(cardsOf(id).map((p) => p.agent?.id));
  return endingWork(id).some((z) => !z.waitsFor && (z.kind === "agent" ? !held.has(z.agentId) : z.kind === "graphWorkflow" && z.childChatId ? !chatRests(z.childChatId) : true));
}
/** Does this chat do nothing more by itself? Waiting for a person counts as resting. */
function chatRests(id) {
  if (standsAtCard(id)) return true;
  // Its next turn is on its way: taken out of the queue, or held by a steering that waits for the end of the old one.
  if (followUpStarts.has(id) || controlActive.has(id)) return false;
  if (running.has(id) || compacting.has(id) || targetCheck.get(id) || workflowDecides.has(id)) return false;
  if (startableEntries(id, pendingRunInputs.get(id) || []).length || workGoesOn(id) || wakeupOf(id)) return false;
  if (store.getWorkflowRun(id)?.status === "running") return false;
  const waits = store.getPendingResume(id)?.kind;
  if (waits === "run" || waits === "judge") return false;
  return !store.listActiveRuns().some((r) => r.chatId === id); // interrupted by a server end: it is repeated
}
const subtreeRests = (id) => [id, ...store.chatDescendantIds(id)].every(chatRests);

/** Was the child's last word a message to its parent — after its newest input, and no `working` after it? */
function heardByMessage(child) {
  const input = store.lastLimitUntil(child.id, Number.MAX_SAFE_INTEGER, ["user"]) || 0;
  const sent = store.messagesOf(child.id, [MESSAGE_OUT], { after: input }).filter((r) => sentCard(r.text)?.to.chatId === child.parentChatId).at(-1);
  if (!sent) return false;
  const report = store.lastReport(child.id);
  return !(report?.state === "working" && report.at >= sent.ts);
}

// ── Settling: what goes to a parent now ─────────────────────────────────────────────────────────────────────────────────
// Parents that already had something open when this server began: until its restart pass is through, their children's work is not all
// back (runs, agents, workflows are continued there) — the net waits for it. Explicit reports do not.
let netWaits = new Set();
let asked = false;

/** Before the server listens. */
export function reportsAtServerStart() {
  failed.clear();
  resting.clear();
  asked = false;
  netWaits = new Set(store.parentsToSettle());
}
/** The restart pass is through: reports of turns nobody repeats count now, and the net is checked once. */
export function reportsRestartGrace() {
  const repeated = new Set(store.listActiveRuns().map((r) => r.chatId));
  for (const id of store.chatsWithOpenReports()) {
    if (!running.has(id) && !repeated.has(id) && store.getPendingResume(id)?.kind !== "run") closeTurn(id);
  }
  netWaits.clear();
  settleSoon();
}

export function settleSoon() {
  if (asked) return;
  asked = true;
  queueMicrotask(() => {
    asked = false;
    let parents = [];
    try { parents = store.parentsToSettle(); } catch (e) { console.error("[child-reports]", e?.message || e); }
    // From the bottom up: a report that wakes a child is delivered before the chat above asks whether that child has come to rest.
    const depth = new Map(parents.map((id) => [id, treeDepth(id)]));
    parents.sort((a, b) => depth.get(b) - depth.get(a));
    for (const id of parents) {
      try { settleParent(id); } catch (e) { console.error(`[child-reports] ${id}: not settled:`, e?.message || e); }
    }
  });
}

function settleParent(parentId) {
  const parent = store.getChat(parentId);
  if (!parent || parent.archivedAt) return; // no agent brings a chat back; what is open stays open
  const children = store.childChatIds(parentId).map((id) => store.getChat(id)).filter(Boolean)
    .map((chat) => ({ chat, ...store.familyOf(chat.id), report: store.dueReport(chat.id) }));
  const counted = children.filter((c) => !c.chat.archivedAt && c.wakeMode !== "never");
  const rests = new Map(counted.filter((c) => c.owes).map((c) => [c.chat.id, subtreeRests(c.chat.id)]));
  const known = !netWaits.has(parentId);
  if (known) for (const c of counted) if (c.owes && rests.get(c.chat.id) && heardByMessage(c.chat)) { store.clearOwes(c.chat.id); c.owes = false; }

  const held = (c) => c.wakeMode === "all" && c.report.state === "done";
  const open = children.filter((c) => c.report);
  let ready = open.filter((c) => !held(c));
  let silent = [];
  if (!running.has(parentId) || runWaiting.has(parentId)) { // not in the middle of a turn of its own (header)
    const owing = counted.filter((c) => c.owes);
    if (owing.length && known && counted.every((c) => rests.get(c.chat.id) ?? subtreeRests(c.chat.id))) silent = owing;
    if (silent.length || !owing.some((c) => c.wakeMode === "all")) ready = open;
  }
  if (!ready.length && !silent.length) return;
  ready.sort((a, b) => a.report.id - b.report.id);
  const parts = [...ready.map((c) => reportPart(c.chat, c.report)), ...silent.map((c) => silentPart(c.chat))];
  if (!deliver(parent, parts)) return;
  store.reportsDelivered(ready.map((c) => c.report.id));
  for (const c of silent) store.clearOwes(c.chat.id);
}

// ── The message ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const place = (chat) => { const wt = store.chatWorktree(chat.id); return wt ? { branch: wt.branch, dir: wt.dir } : {}; };
const reportPart = (chat, r) => ({ chatId: chat.id, title: (chat.title || "Chat").trim(), state: r.state, text: r.text, refs: r.refs, ...place(chat) });
/** A child that came to rest without a report: its last answer — only one it gave after its newest input. */
function silentPart(chat) {
  const newest = (roles) => store.lastLimitUntil(chat.id, Number.MAX_SAFE_INTEGER, roles) || 0;
  const answerId = newest(["assistant"]);
  const answer = answerId > newest(["user"]) ? String(store.getMessageRow(chat.id, answerId)?.text || "").trim() : "";
  const said = () => [
    waitsForPerson(chat.id) || store.loginOpen(chat.id) || standsAtCard(chat.id) ? T("It waits for an answer from the person.") : T("It has stopped working."),
    answer ? `${T("Its last answer")}: ${answer.length > LAST_ANSWER_MAX ? `${answer.slice(0, LAST_ANSWER_MAX)} ${T("[… cut — read the rest with cbase_agents_list, view 'chat']")}` : answer}` : T("It gave no final answer."),
  ].join("\n");
  return { chatId: chat.id, title: (chat.title || "Chat").trim(), state: SILENT, text: said(), english: inEnglish(said), refs: [], ...place(chat) };
}

// The frame of every message, and what a report is — the state is an attribute, the text does not repeat it.
const reportFrame = () => `${messageFrame()} ${"This one is a report of child chats of this chat: `state` on the block, or the word in front of each line, says how the work stands — done, blocked, question or error; silent = no report, the child has stopped working."}`;
const inputOf = (parts, sentence) => {
  const display = messageOf(parts);
  // The person reads the server's own words in their language, the model in English.
  const words = inEnglish(() => messageOf(parts.map((p) => ({ ...p, text: p.english || p.text }))));
  return { prompt: `${reportFrame()}\n${words}${sentence ? `\n${sentence}` : ""}`, display, report: { parts, sentence } };
};

function deliver(parent, parts) {
  // Added to a message nobody read yet: no wake more, so nothing is counted.
  if (amendReport(parent.id, (r) => inputOf([...r.parts, ...parts], r.sentence))) return true;
  const wake = nextWake(parent.id);
  const r = deliverUserPrompt(parent, { ...inputOf(parts, wake.sentence), cause: "message" });
  if (r?.ok === false) { console.log(`[child-reports] ${parent.id}: not delivered — ${r.error || "refused"}`); return false; }
  wake.count();
  return true;
}
