// How a child chat reports to the chat that started it, and when that chat wakes. Only for agents' child chats (./genus.js
// isAgentChild); a graph workflow's child reports through its run. The rows: ../store/chat-family.js.
//
// THE RULES
//   A child reports by itself (cbase_child_chat, action 'report': reportFromChild). The end of a turn alone tells its parent nothing.
//   A report is delivered when the child's TURN is over, never in its middle; the last one of the turn counts, of reports on entries of
//   the board the last one per ENTRY (./report-states.js reportsThatCount). The server adds two states: `error` (the turn failed; it
//   carries what the child had reported before) and `stopped` (stopped by a person or the parent).
//   Who wakes is the child's `wake_mode`, chosen at its start: `each` — done, blocked, question and error go to the parent at once;
//   `all` — a `done` waits until no `all` sibling owes a result any more, then ONE message with all of them; the other three go at
//   once; `never` — nothing goes, the parent reads it in its digest (./tree.js). working and stopped never wake.
//   OWES: the parent waits for a result. Set at the start and by every message of the DIRECT parent; what a person writes in the child
//   sets nothing. Settled by done/blocked/question/error, a stop, the archive, leaving the family (the last two in the database) — and
//   by the net. A report from before the parent's newest message settles nothing, nor does one — or a stop — while such a message still
//   waits. One on an entry of the board speaks for that entry: the debt stays while the child has another task of the parent it could go
//   on with; one without an entry speaks for all.
//   A child put on a task of the board that still waits for somebody else owes nothing before it is free: nobody is woken because it ended its
//   turn, as it was told to. Where nobody has what it waits for, or the parent itself, it owes from the start, and the net says what it waits for.
//   What a child wrote in a copy of the project on a connected machine is named in its report, so the report waits until that work has arrived
//   here, or cannot (runs/machine-run.js workOnMachine). A parent in the same folder has it anyway and waits for nothing.
//   No end of the work: steering (the next turn goes on with it) and a usage limit (its turn goes on after the reset).
//   A chat another child started for the same parent (cbase_child_chat, `sibling`) is a child like any other from its beginning on; the parent hears
//   at once that it is there (siblingStarted).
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
//   settleSoon() then looks at every parent with something open — ONE computation (settleChat) for every event that can change the
//   answer: the end of a run, a stop, the archive, deletion, a detach, the end of background work. Coalesced on a microtask, so it sees
//   the state behind the event (queue started, chat out of `running`). The server's sweep calls it too: for what ends without an event
//   (a goal check, a wakeup taken back). Without an open debt or report it is one query.
//   Parents are settled from the bottom of the tree up: a report may set the chat above to work again.
//   How a report gets into the parent's chat — and that one it has not read yet is added to: ./wake.js.
//
// NOTHING WAKES TWICE. What wakes a chat here is a row that somebody's doing wrote: a report, a change of the board, a debt; given once, it is
// used up. So without a new report, a new change or a word nobody is woken any more, whatever the chats answer; a digest wakes nobody at all.
// That must not hang on the row alone: a chat woken again by the same row takes a turn, its end settles again, and so on without end, each
// time a run of a model. What was given but does not read as used up afterwards (the database refused the write) is remembered in this process
// (`handed`): it is marked again at the next look, never given again. What chats say to each other by their own doing is only counted
// (./tree-notice.js), not held.
//
// THE BOARD of the tree (../board/) goes the same way: whoever a change there concerns, parent or not, is settled here together with what
// its children report, in ONE message. What a chat caused in its turn goes at the turn's end like its report, but at EVERY end — also at a
// limit, for the parked turn goes on hours later. A target whose own turn the last server end interrupted waits until that is taken up
// again. An entry a child is put on ties the two together: its report moves the entry (reportOnBoard), and what it sets there itself is
// its report (board/change.js). For the net only a word TO the parent counts as heard: a task for it, or a mention.

import * as store from "../store.js";
import { T, inEnglish, inUiLanguage } from "../i18n.js";
import { broadcast } from "../runtime/sse.js";
import { controlActive, startableEntries } from "../runs/queue.js";
import { readMessage } from "../runs/message-marker.js";
import { compacting, followUpStarts, pendingRunInputs, runWaiting, running, targetCheck, workflowDecides } from "../runs/state.js";
import { endingWork } from "../runs/background.js";
import { wakeupOf } from "../runs/wakeup.js";
import { depositHint } from "../runs/hints.js";
import { folderOnMachine } from "../runs/instance-switch.js";
import { machineNameOf, workOnMachine } from "../runs/machine-run.js";
import { branchNow, ownWorktree } from "../runs/own-worktree.js";
import { waitsForPerson } from "../runs/logins.js";
import { owedTurn } from "../runs/next-turn.js";
import { pendingPermissions } from "../runs/permissions.js";
import { MESSAGE_OUT, sentCard } from "../communication/sent-card.js";
import { isAgentChild, treeRoot } from "./genus.js";
import { SILENT, STARTED, before, reportLine } from "./report-message.js";
import { AGENT_STATES, REPORT_REFS_MAX, REPORT_REF_MAX, REPORT_TEXT_MAX, WAKING, reportEntry, reportsThatCount } from "./report-states.js";
import { boardChange, boardRef, reportTask } from "../board/change.js";
import { quotable } from "../board/board-message.js";
import { boardUsed } from "../board/digest.js";
import { tellPerson } from "../board/person.js";
import { HUMAN, entryId, entryKey } from "../board/rules.js";
import { boardReader } from "../board/view.js";
import { boardAsksChild, boardParts, boardPartsDelivered, boardTurnOver, freeLeavers, tasksOwed, waitsOnOthers } from "../board/wakes.js";
import { HINTS, refusal } from "../board/wording.js";
import { digestMark, memberStarted, treeDepth } from "./tree.js";
import { wakesHuman, wakesProgress } from "./tree-notice.js";
import { recheckUnread, wakeChat } from "./wake.js";

export { REPORT_REFS_MAX, REPORT_REF_MAX, REPORT_TEXT_MAX };
/** How much of a silent child's last answer the net carries. */
export const LAST_ANSWER_MAX = 1500;

const refused = (status, error, reason = "") => ({ status, body: { error, ...(reason ? { reason } : {}) } });
/** The clients reload their chat list on it (web, iOS) — the report stands on the chat object. */
const listChanged = (chatId) => broadcast({ type: "chat_meta", chatId });

/** The child reports. `b` = `{ state, text, refs?, entry? }`, `entry`: "b3", or "none"; "" says nothing. The caller has checked the role. */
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
  if (refs.some((r) => /^\s*board:/i.test(r))) return refused(400, "A reference must not begin with “board:” — name the entry in `entry`.", "refs"); // the server's own (board/change.js boardRef)
  const board = reportOnBoard(chat, { state: b.state, text, refs: refs.map((r) => r.trim()) }, b.entry);
  if (board.status) return board;
  if (!running.has(chat.id) || runWaiting.has(chat.id)) { closeTurn(chat.id); settleSoon(); } // no turn whose end would deliver it
  listChanged(chat.id);
  const mode = store.familyOf(chat.id).wakeMode;
  const note = !WAKING.has(b.state) || mode === "never" ? "recorded — it wakes nobody; the parent chat reads it when its next turn begins"
    : mode === "all" && b.state === "done" ? "recorded — it goes to the parent chat together with the results of the other child chats, as soon as none of them is missing any more"
      : "recorded — it goes to the parent chat when this turn ends";
  return { status: 200, body: { ok: true, state: b.state, note, ...board } };
}

/**
 * Which entry is a report without a name about? The ONLY task the parent gave this chat that is in progress and waits for nothing; else the
 * only one it has reported with the same state in this turn; else, with none in progress, the only one it blocked itself or was started for and
 * that is free by now, though it never took it: its first message says that a report moves it. → its id or null.
 */
function meant(b, chat, state) {
  const only = (ids) => (ids.length === 1 ? ids[0] : null);
  const given = [...b.byId.values()].filter((e) => e.assignee === chat.id && e.assignedBy === chat.parentChatId && e.status && !e.deletedAt && !b.stands(e).waitsFor.length);
  const working = given.filter((e) => e.status === "in_progress").map((e) => e.id);
  if (working.length === 1) return working[0];
  const said = store.openTurnReports(chat.id).filter((r) => r.state === state && reportEntry(r)).map((r) => entryId(reportEntry(r).slice("board:".length)));
  const again = only([...new Set(said)].filter((id) => { const e = b.byId.get(id); return e?.status && !e.deletedAt && e.assignee === chat.id; }));
  if (again !== null || working.length) return again;
  const startedFor = (e) => store.boardLog(e.id).findLast((r) => r.kind === "assign")?.detail.start === true;
  return only(given.filter((e) => (e.status === "blocked" ? store.boardLog(e.id).findLast((r) => r.kind === "status")?.actor === chat.id : e.status === "open" && startedFor(e))).map((e) => e.id));
}
/**
 * Writes the report, and moves the entry it belongs to in the same step: the named one, or the one it must mean. → what the answer says of the
 * board: `entry` that moved, `notMoved` = its other unfinished tasks, `freed` = what waits for nothing any more; {} where there is nothing to
 * say — or a refusal, and nothing was written.
 */
function reportOnBoard(chat, report, named) {
  const plain = () => { store.addReport(chat.id, report); return {}; };
  const name = typeof named === "string" ? named.trim() : named ?? "";
  const id = name === "" || name === "none" ? null : entryId(name);
  if (id === null && name !== "" && name !== "none") return refused(400, "entry must be the key of a board entry like \"b3\", or \"none\"", "entry");
  if (id === null && !store.boardTasksOf(chat.id).length && !store.openTurnReports(chat.id).some(reportEntry)) return plain();
  const { refused: no, result, freed } = boardChange(chat.id, chat.id, (b) => {
    const mine = store.boardTasksOf(chat.id).filter((e) => e.rootId === b.rootId);
    const moves = id ?? (name === "none" ? null : meant(b, chat, report.state));
    const e = moves === null ? null : reportTask(b, moves, report);
    if (!e) store.addReport(chat.id, report);
    const left = mine.filter((x) => x.id !== moves).map((x) => entryKey(x.id));
    return { ...(e ? { entry: { id: entryKey(e.id), status: e.status } } : { entry: null }), ...(left.length ? { notMoved: left, hint: `Not moved: ${left.join(", ")}. A report on one of them names it in \`entry\`.` } : {}) };
  });
  if (!no) boardUsed(chat.id);
  if (!no && freed.length) {
    const own = freed.filter((n) => store.boardEntry(n).assignee === chat.id);
    return { ...result, freed: freed.map(entryKey), ...(own.length ? { hint: [HINTS.freed(own), result.hint].filter(Boolean).join(" ") } : {}) };
  }
  if (!no) return result;
  if (id === null) return plain(); // the board cannot be written right now (its root is in the archive): the report still counts
  const there = ["UNKNOWN_ENTRY", "NOT_YOURS"].includes(no.code) ? store.boardEntry(id) : null;
  if (there && there.rootId !== treeRoot(chat.id) && (there.assignee === chat.id || store.boardLog(id).some((r) => ["assign", "freed"].includes(r.kind) && [r.detail.from, r.detail.to].includes(chat.id)))) { // a person took this chat elsewhere meanwhile
    return { ...plain(), entry: null, hint: `${name} stands on the board of a tree this chat no longer belongs to, so nothing moved there. The report itself counts.` };
  }
  if (no.code === "NOT_YOURS") return refused(409, `${name} is not a task of this chat. Nothing was reported — take it first, or report without \`entry\`.`, "entry");
  if (no.code === "ARCHIVED") return refused(409, "The board of this tree is in the archive — read only. Report without `entry`.", "entry");
  return inEnglish(() => refusal(no.code, no.d));
}

/** What a change of the board means for the tree (board/change.js setBoardDelivery). */
export function boardChanged({ rootId, actor, finished = false, reported = null }) {
  if (actor === HUMAN) wakesHuman(rootId);
  else if (finished) wakesProgress(rootId);
  if (reported) {
    if (!running.has(reported) || runWaiting.has(reported)) inUiLanguage(() => closeTurn(reported)); // no turn whose end would deliver it
    listChanged(reported);
  }
  settleSoon();
}

// ── The end of a turn ───────────────────────────────────────────────────────────────────────────────────────────────────
const failed = new Map(); // chatId → `{ text, limit }`: the error its turn's result carried; `limit` = the turn stands at a usage limit
const resting = new Set(); // chats whose turn is through while their process still waits

const fromParent = (chat, display) => {
  const m = readMessage(display);
  return (m?.kind === "agent" && m.address === `chat:${chat.parentChatId}`) || (m?.kind === "board" && boardAsksChild(chat, m.text));
};
/** Is a message of the parent, or a task it gave on the board, still to be read — in the queue, or as the input of the turn that begins right now? */
const parentWaits = (chat, inputs) => (pendingRunInputs.get(chat.id) || []).some((e) => fromParent(chat, e.display)) || inputs.some((e) => fromParent(chat, e.text));

/** The turn of `chatId` is over: what it reported counts. `stopped`: ended by a person, the parent or a cancelled workflow. */
function closeTurn(chatId, { error = "", stopped = false, inputs = [] } = {}) {
  const through = resting.delete(chatId);
  const problem = error || failed.get(chatId)?.text || "";
  failed.delete(chatId);
  const chat = store.getChat(chatId);
  if (!chat) return;
  const open = store.openReports(chatId);
  const last = open.findLast((r) => r.due === null) || null;
  if (!isAgentChild(chat)) { if (last) store.closeTurnReports(chatId); return; }
  const family = store.familyOf(chatId);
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
  if (!last && !problem) return;
  const count = reportsThatCount(open), ofTurn = count.filter((r) => r.due === null);
  let goes = count.filter((r) => WAKING.has(r.state));
  if (problem) { // one word for all of this turn
    const error = { state: "error", text: [String(problem).slice(0, 500), ...ofTurn.map(before)].join("\n"), refs: [...new Set(ofTurn.flatMap((r) => r.refs))] };
    goes = [...goes.filter((r) => r.due && reportEntry(r)), { ...error, due: null, id: store.addReport(chatId, error) }];
    listChanged(chatId);
  }
  store.closeTurnReports(chatId, family.wakeMode === "never" ? [] : goes.map((r) => r.id));
  const settles = goes.filter((r) => r.due === null && r.id > family.owedFrom);
  const forAll = settles.some((r) => r.state === "error" || !reportEntry(r));
  if (settles.length && !parentWaits(chat, inputs) && (forAll || !tasksOwed(chat, family).length) && store.clearOwes(chatId) && settles.some((r) => r.state === "done")) wakesProgress(chatId);
  // It works again on what it had reported, and its parent had not heard yet (held back for a sibling): that is still to come.
  if (open.some((r) => r.due && !count.includes(r) && ofTurn.some((now) => now.state === "working" && reportEntry(now) === reportEntry(r)))) store.setOwes(chatId);
}

/** Observer of the turns inside a run (runs/human-input.js setTurnStepObserver). */
export function turnEvents({ chatId, event, inputs = [], follows = false, text = "", limit = false }) {
  if (event === "fails") { if (text) failed.set(chatId, { text, limit }); else failed.delete(chatId); return; }
  if (event === "works") { resting.delete(chatId); return; }
  if (event === "compacted") { settleSoon(); return; }
  // A turn at a usage limit is not over, although its process may stay open for a command in the background: it goes on after the
  // reset. Whether it does is known at the end of the run (runOver).
  const atLimit = failed.get(chatId)?.limit === true;
  if (event === "rests" || (event === "begins" && follows)) { boardTurnOver(chatId); settleSoon(); } // at a limit too: before anything below returns
  if (event === "rests") { if (!atLimit) { closeTurn(chatId); resting.add(chatId); } return; }
  if (event !== "begins") return;
  // The turn before it ended in the same run: no hook fired between the two.
  if (follows && !atLimit) closeTurn(chatId, { inputs });
  else { failed.delete(chatId); resting.delete(chatId); }
  if (inputs.some((e) => e.cause === "user")) wakesHuman(chatId);
}

/** Hook "beforeRunBroadcast": the run is over, at every outcome. Parked at a limit it is not: its turn goes on later. */
export function runOver({ chat, error = "", aborted = false, stoppedBy = "", parked = false } = {}) {
  if (!chat?.id) return;
  boardTurnOver(chat.id);
  if (parked) { failed.delete(chat.id); resting.delete(chat.id); }
  // "steer" stops a turn FOR the next message — the work goes on.
  else closeTurn(chat.id, { error: aborted ? "" : error, stopped: aborted && stoppedBy !== "steer" });
  settleSoon();
}

/** Hooks "end" and "turnEnd". `abandoned`: a turn the restart no longer repeats (runs/resume.js) — it never comes to an end of its own. */
export function runEnded({ chat, abandoned = false } = {}) {
  if (abandoned && chat?.id) boardTurnOver(chat.id);
  if (abandoned && chat?.id) closeTurn(chat.id, { error: T("The turn was interrupted by a restart and could not be resumed.") });
  settleSoon();
}

/** Hook "afterLimitCancel": the parked turn will not go on — cancelled by a person, given up by the server, or steered (as in runOver). */
export function parkedOver({ chat, row, kind = "cancel", reason = "", by = "" } = {}) {
  if (chat?.id && row?.kind === "run") closeTurn(chat.id, by === "steer" ? {} : kind === "cancel" ? { stopped: true } : { error: reason || T("The turn stopped at a usage limit and does not continue.") });
  settleSoon();
}

// ── Who owes ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The parent stopped a child that was not running: it waits for nothing any more — except for an answer to a message still to be read. */
export function parentStopped(childId) {
  const child = store.getChat(childId);
  if (child && !parentWaits(child, [])) store.clearOwes(childId);
  settleSoon();
}
/**
 * A child is about to leave its family for good (a move by a person, its deletion): what waits for its siblings, or for the end of its
 * running turn, goes to the parent now — afterwards nothing leads there any more. A parent whose turn a server end cut off has it in its queue, behind that
 * turn. The report of a child that wakes nobody stood only in the digest: what the parent has not read there it reads in front of its next turn.
 */
export function leavesFamily(child) {
  if (!isAgentChild(child)) return;
  const never = store.familyOf(child.id).wakeMode === "never";
  const waiting = reportsThatCount(store.openReports(child.id)).filter((r) => WAKING.has(r.state) && (r.due || !never));
  const parent = store.getChat(child.parentChatId);
  if (!parent || parent.archivedAt) return;
  const last = never ? store.lastReport(child.id) : null;
  if (last && last.id > Math.max(store.familyOf(parent.id).seenReportId, digestMark(parent.id)?.reportId ?? 0)) {
    depositHint(parent.id, `The last report of the chat "${quotable(child.title) || "Chat"}" (chat:${child.id}), which belonged to this one until now:\n${inEnglish(() => reportLine(reportPart(child, last)))}`, { source: "last-report" });
  }
  boardTurnOver(child.id);
  const { reports, board } = notGiven(parent, { reports: waiting, board: boardParts(parent.id), silent: [] });
  if ((!reports.length && !board.length) || !wakes(parent, [...reports.map((r) => reportPart(child, r)), ...board])) return;
  given(parent, { reports, board, silent: [] });
}

/** How much of a task and a role a parent is told of a chat somebody else started for it. */
const TASK_TOLD = 1000, ROLE_TOLD = 300;
const cutTo = (s, max) => (s.length > max ? `${s.slice(0, max)}…` : s);
/**
 * `starter` has started `chat` beside itself, for their parent `ownerId`: that one is told once, like of a report — a message of its own, or added
 * to one it has not read. If it cannot get one now, its digest names the new chat with its role (./tree.js).
 */
export function siblingStarted(ownerId, starter, chat, { role, task }) {
  const owner = store.getChat(ownerId);
  if (!owner || owner.archivedAt || interrupted(ownerId)) return;
  const name = quotable(starter.title) || "Chat";
  const said = () => [
    T`The chat "${name}" (${`chat:${starter.id}`}) started this chat beside itself. It belongs to this chat now and reports here, like the child chats this chat starts.`,
    ...(role ? [T`Role: ${cutTo(role, ROLE_TOLD)}`] : []), T`Task: ${cutTo(task, TASK_TOLD)}`,
  ].join("\n");
  inUiLanguage(() => wakes(owner, [{ chatId: chat.id, title: (chat.title || "Chat").trim(), state: STARTED, text: said(), english: inEnglish(said), refs: [], ...place(chat) }], () => memberStarted(ownerId, chat.id)));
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
  if (startableEntries(id, pendingRunInputs.get(id) || []).length || workGoesOn(id) || wakeupOf(id) || workOnMachine(id)?.coming) return false;
  if (store.getWorkflowRun(id)?.status === "running") return false;
  const waits = store.getPendingResume(id)?.kind;
  if (waits === "run" || waits === "judge") return false;
  return !owedTurn(id); // interrupted by a server end: it is repeated
}
/** Its turn was cut off by a server end and is not taken up again yet: a message now would begin another turn in its place. */
const interrupted = (id) => Boolean(owedTurn(id));
const subtreeRests = (id) => [id, ...store.chatDescendantIds(id)].every(chatRests);

/** Was the child's last word a message to its parent, or one to it on the board — after its newest input, and no `working` after it? */
function heardByMessage(child) {
  const input = store.newestMessage(child.id, ["user"]);
  const sent = store.messagesOf(child.id, [MESSAGE_OUT], { after: input?.id }).filter((r) => sentCard(r.text)?.to.chatId === child.parentChatId).at(-1)?.ts || 0;
  const onBoard = store.boardLastWord(child.id, child.parentChatId);
  const said = Math.max(sent, onBoard >= (input?.ts || 0) ? onBoard : 0);
  if (!said) return false;
  const report = store.lastReport(child.id);
  return !(report?.state === "working" && report.at >= said);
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
  handed.clear();
  asked = false;
  netWaits = new Set(store.parentsToSettle());
}
/** The restart pass is through: reports of turns nobody repeats count now, and the net is checked once. */
export function reportsRestartGrace() {
  const goesOn = (id) => running.has(id) || interrupted(id);
  for (const id of store.boardWakesHeldBy()) if (!goesOn(id)) boardTurnOver(id);
  for (const id of store.chatsWithOpenReports()) if (!goesOn(id) && store.getPendingResume(id)?.kind !== "run") closeTurn(id);
  netWaits.clear();
  settleSoon();
}

const handed = new Set(); // "<chat> report 7", "<chat> wake 3", "<chat> silent <child>": given, and its row did not take the mark
const keysOf = (id, { reports, board, silent }) => [...reports.map((r) => `${id} report ${r.id}`), ...board.map((p) => `${id} wake ${p.wakeId}`), ...silent.map((child) => `${id} silent ${child}`)];
/** `chat` has all of it (`reports`: rows, `board`: parts, `silent`: ids of children): it is used up. */
function given(chat, what) {
  const keys = keysOf(chat.id, what);
  for (const k of keys) handed.add(k);
  const attempt = (fn) => { try { fn(); } catch (e) { console.error(`[child-reports] ${chat.id}: given, but not marked — it is not given again:`, e?.message || e); } };
  attempt(() => store.reportsDelivered(what.reports.map((r) => r.id)));
  attempt(() => boardPartsDelivered(chat, what.board));
  for (const child of what.silent) attempt(() => store.clearOwes(child));
  attempt(() => {
    const open = new Set(keysOf(chat.id, {
      reports: what.reports.flatMap((r) => store.openReports(r.chatId)), board: store.openBoardWakes({ target: chat.id }).map((w) => ({ wakeId: w.id })), silent: what.silent.filter((child) => store.familyOf(child).owes),
    }));
    for (const k of keys) if (!open.has(k)) handed.delete(k);
  });
}
/** `what` without what the chat already has; the marks of that are made up for. */
function notGiven(chat, what) {
  if (!handed.size) return what;
  const has = (kind, one) => handed.has(keysOf(chat.id, { reports: [], board: [], silent: [], [kind]: [one] })[0]);
  const split = (is) => Object.fromEntries(Object.entries(what).map(([kind, list]) => [kind, list.filter((one) => has(kind, one) === is)]));
  const old = split(true), left = split(false); // both before `given`: it forgets what took its mark
  if (Object.values(old).some((list) => list.length)) given(chat, old);
  return left;
}
/** → does the chat have it? What throws after its turn has begun has reached it. */
function wakes(chat, parts, told) {
  try { return wakeChat(chat, parts, told); } catch (e) {
    if (!running.has(chat.id)) throw e;
    console.error(`[child-reports] ${chat.id}: woken, then`, e?.message || e);
    return true;
  }
}

export function settleSoon() {
  if (asked) return;
  asked = true;
  // What asks may be a call of the model, whose answer is English (i18n.js inEnglish): what the chats and the person get is not.
  queueMicrotask(() => inUiLanguage(() => {
    asked = false;
    const quiet = (what, fn, otherwise) => { try { return fn(); } catch (e) { console.error(`[child-reports] ${what}:`, e?.message || e); return otherwise; } };
    quiet("chats that left", freeLeavers);
    const read = boardReader(); // every board once, however many chats look at it
    quiet("unread messages", () => recheckUnread(read));
    quiet("the person", () => tellPerson(read));
    const chats = quiet("who hears", () => [...new Set([...store.parentsToSettle(), ...store.boardTargetsDue().filter((t) => t !== HUMAN)])], []);
    // From the bottom up: a report or a task that wakes a child is delivered before the chat above asks whether that child has come to rest.
    const depth = new Map(chats.map((id) => [id, treeDepth(id)]));
    chats.sort((a, b) => depth.get(b) - depth.get(a));
    for (const id of chats) quiet(`${id} not settled`, () => settleChat(id, read));
  }));
}

function settleChat(parentId, read) {
  const parent = store.getChat(parentId);
  if (!parent || parent.archivedAt) return; // no agent brings a chat back; what is open stays open
  if (interrupted(parentId)) return;
  const { board: due } = notGiven(parent, { reports: [], board: boardParts(parentId, read), silent: [] }); // first: what falls here has not been heard either
  const children = store.childChatIds(parentId).map((id) => store.getChat(id)).filter(Boolean)
    .map((chat) => ({ chat, ...store.familyOf(chat.id) }));
  const counted = children.filter((c) => !c.chat.archivedAt && c.wakeMode !== "never");
  const rests = new Map(counted.filter((c) => c.owes).map((c) => [c.chat.id, subtreeRests(c.chat.id)]));
  const known = !netWaits.has(parentId);
  if (known) for (const c of counted) if (c.owes && rests.get(c.chat.id) && heardByMessage(c.chat)) { store.clearOwes(c.chat.id); c.owes = false; }

  const held = (c) => c.wakeMode === "all" && c.report.state === "done";
  const waiting = notGiven(parent, { reports: children.flatMap((c) => store.dueReports(c.chat.id)), board: [], silent: [] }).reports;
  const open = children.flatMap((c) => waiting.filter((report) => report.chatId === c.chat.id).map((report) => ({ ...c, report })));
  const here = open.filter((c) => !workElsewhere(c.chat)?.coming);
  let ready = here.filter((c) => !held(c));
  let silent = [];
  if (!running.has(parentId) || runWaiting.has(parentId)) { // not in the middle of a turn of its own (header)
    const owing = counted.filter((c) => c.owes);
    // Of children that report together one whose task waits for others owes nothing yet, and is missing all the same.
    const toCome = open.some(held) ? counted.filter((c) => !c.owes && c.wakeMode === "all" && waitsOnOthers(c.chat, read)?.comes) : [];
    const allRest = owing.length + toCome.length > 0 && known && counted.every((c) => rests.get(c.chat.id) ?? subtreeRests(c.chat.id));
    if (allRest) {
      const left = notGiven(parent, { reports: [], board: [], silent: owing.map((c) => c.chat.id) }).silent;
      silent = owing.filter((c) => left.includes(c.chat.id));
    }
    if (silent.length || (allRest && !owing.length) || !(toCome.length || owing.some((c) => c.wakeMode === "all"))) ready = here;
  }
  // A report held back for its siblings will name its entry: that the child changed it is not told apart from it (as bundle in board-message.js).
  const later = new Set(open.filter((c) => !ready.includes(c)).map((c) => `${c.chat.id} ${c.report.refs[0]}`));
  const board = due.filter((p) => !(p.reason === "followed" && later.has(`${p.actor.chatId} ${boardRef(p.entryId)}`)));
  if (!ready.length && !silent.length && !board.length) return;
  ready.sort((a, b) => a.report.id - b.report.id);
  const parts = [...ready.map((c) => reportPart(c.chat, c.report)), ...silent.map((c) => silentPart(c.chat, { left: tasksOwed(c.chat, c, read), waits: waitsOnOthers(c.chat, read)?.ids || [] })), ...board];
  wakes(parent, parts, () => given(parent, { reports: ready.map((c) => c.report), board: due, silent: silent.map((c) => c.chat.id) }));
}

// ── The message ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Its work in a copy on a machine, unless the chat above works in the same one. */
const workElsewhere = (chat) => (store.chatInstance(chat.parentChatId) === chat.instance ? null : workOnMachine(chat.id));
function place(chat) {
  const project = chat.projectId && chat.projectId !== store.getChat(chat.parentChatId)?.projectId ? store.getProject(chat.projectId)?.name : "";
  return { ...(project ? { project } : {}), ...folderOfWork(chat) };
}
function folderOfWork(chat) {
  const { names, machine } = workElsewhere(chat) || {};
  const away = Boolean(machineNameOf(chat.parentChatId));
  if (names) return { came: names, machine, away };
  const folder = folderOnMachine(chat.id), above = folderOnMachine(chat.parentChatId);
  if (folder) return folder.machineId === above?.machineId && folder.root === above.root ? {} : { machine: folder.name, folder: folder.root };
  const wt = ownWorktree(chat);
  // In the folder of the chat above there is nothing it would not see itself.
  return wt && wt.dir !== ownWorktree(store.getChat(chat.parentChatId))?.dir ? { branch: branchNow(wt), dir: wt.dir, away } : {};
}
const reportPart = (chat, r) => ({ chatId: chat.id, title: (chat.title || "Chat").trim(), state: r.state, text: r.text, refs: r.refs, ...place(chat) });
/** A child that came to rest without a report: its last answer — only one it gave after its newest input. `left`: the tasks it still owes, `waits`: what
 *  stands before all of them. */
function silentPart(chat, { left, waits }) {
  const newest = (roles) => store.lastLimitUntil(chat.id, Number.MAX_SAFE_INTEGER, roles) || 0;
  const answerId = newest(["assistant"]);
  const answer = answerId > newest(["user"]) ? String(store.getMessageRow(chat.id, answerId)?.text || "").trim() : "";
  const said = () => [
    waitsForPerson(chat.id) || store.loginOpen(chat.id) || standsAtCard(chat.id) || store.boardAsksOf(chat.id).length ? T("It waits for an answer from the person.")
      : waits.length ? T`It waits on the board for: ${waits.map(entryKey).join(", ")}.` : T("It has stopped working."),
    ...(left.length ? [T`Unfinished on the board: ${left.map((e) => entryKey(e.id)).join(", ")}.`] : []),
    answer ? `${T("Its last answer")}: ${answer.length > LAST_ANSWER_MAX ? `${answer.slice(0, LAST_ANSWER_MAX)} ${T("[… cut — read the rest with cbase_agents_list, view 'chat']")}` : answer}` : T("It gave no final answer."),
  ].join("\n");
  return { chatId: chat.id, title: (chat.title || "Chat").trim(), state: SILENT, text: said(), english: inEnglish(said), refs: [], ...place(chat) };
}
