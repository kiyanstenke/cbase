// What becomes of the chat's session with a turn, and what a turn that ended without an answer leaves behind. One `turnSession` per attempt
// at a turn (./do-run.js doRun), which tells it what it hears of the CLI; it writes `claudeSessionId`, `forkPending` and `contextSummary`.
//
// The chat's session is kept from the first moment it is known (`init`), not only at a clean end: a turn that dies, runs into
// a limit or is forked while it runs must not cost the memory. Where something else still carries the memory — the session
// a fork branches off, the summary of a compaction in this input —, the new session replaces it only once the model has
// answered in it: a process that dies before that may have written nothing, and the next start would find an empty one.
// Not after a provider switch in between: the id would belong to a foreign CLI.
//
// REFUSED FOR GOOD. An input the provider refuses stays in the session of its CLI, and every later request sends it again (measured with Claude
// Code 2.1.354 and Codex 0.177.3 and 0.180.0-alpha.5.1): a chat whose session had answers would fail with every further turn. The same with the look-back of the
// loop engine, and with a history that goes out as text and holds what the provider does not take. So after the SECOND refusal in a row in one session
// (look-back, text) the turn begins once more at once, without what may be the reason, one part after the other (./refused-attempts.js), until the model answers.
// Not after the first: the reason may be passing, and the CLI may still shorten what was too long. An answer in the session ends the row; a stop, a limit, an
// overload or a dead process neither counts nor ends it.
//   The chat keeps its session until an attempt is ANSWERED (`goesOnWithout`). If none is, the reason is the input itself, or none cbase can know (a sign-in in words
//   nobody has read before): then nothing is lost, and the next message begins in the old session.
//   What costs more than the refused inputs (the history, a notice, words of the board) goes only for a refusal the provider has STATED: words nobody knows may be a
//   disturbance that passes (../providers/input-refused.js).
//   Refused in the last attempt as well, and STATED again (a certificate or a line that broke is none), the person reads what is left to do, /clear, once
//   per row of refusals (`told` in its markers).
//   The count is the markers in the history, so it outlives a restart and goes along into a fork. The one of the input that is sent once more stays while the attempts
//   run, behind its newest row: whatever ends them, the next message meets a refused input that is marked.
//   `input` row `{ refused, answers, begun?, open?, session?, apart?, doubt?, told?, hints? }`   behind the rows of a refused input: how many rows of the person it had, and how many
//                    answers behind them go with it (the error the Claude CLI wrote as one). `begun`: refused in the MIDDLE of the turn, for what a tool brought in, say;
//                    then the whole turn goes. No history that goes out as text has them again, a line says so in their place (../providers/transcript.js).
//                    `open`: it counts. `session`: where it stands and is sent again (`LOOK_BACK` at the loop engine), "" = nowhere; `apart`: in the session that
//                    was branched off that one, and is given up. `doubt`: refused only beside another refused input, so it may be sound: the first attempt has it again.
//                    `hints`: what it carried, if the refusal was stated. Once the model answers in that session, it has read the input, and the
//                    marker goes; every other one is closed, at a compaction by cbase and at /clear all of them (./post-run.js).
//   `input` row `{ lost }`   the model answered only without the conversation: what stood before the input it answered, `lost` rows of the person long, is sent to
//                    nobody again (./history-boundary.js).
//   A restart in the middle of an attempt that is being answered keeps `{ lost }` and what the person reads of it (`settled`, ../store/runs.js).
// What the CLI itself takes out (../providers/input-refused.js droppedByTheCli) is not sent again: its marker names no session. The second of those in a row
// counts all the same, for then the reason may be what was said before.
// REFUSED BECAUSE OF THE ACCOUNT. After another account was chosen for the workspace the provider may refuse the session itself: then the turn begins once more
// after the FIRST refusal, without the session, with the conversation as text (./account-session.js, `elsewhere`).
// A model's answer is one the model gave: the Claude CLI writes an API error as an assistant message of the model "<synthetic>".
import { T } from "../i18n.js";
import { providerForChat } from "../providers/index.js";
import { LOOK_BACK } from "../providers/transcript.js";
import * as store from "../store.js";
import { answeredUnder, refusedElsewhere } from "./account-session.js";
import { summaryBefore } from "./fork-history.js";
import { COMPACTION_SOURCE, LIMITED_TURN_SOURCE, LOST_INPUT_SOURCE, RESTARTED_TURN_SOURCE, SESSION_TRANSFER_SOURCE, earmarkLostInput, hintsConsumed, ownWords, withHints, withdrawHints } from "./hints.js";
import { inputLost } from "./input-lost.js";
import { nextAttempt } from "./refused-attempts.js";
import { sessionSettled } from "./session-wait.js";
import { digestCarried, inputTakenBack, treeForgotten } from "./tree.js";

const OF_THE_SESSION = [COMPACTION_SOURCE, SESSION_TRANSFER_SOURCE, LOST_INPUT_SOURCE]; // hints that speak of a session, untrue in a new one that has the conversation as text
/** Which open hints an attempt does not carry (hints.js hintPreamble `skip`). */
export const hintSkipped = (attempt) => (h) => Boolean(attempt) && ((attempt.extras === "none" && !ownWords(h)) || attempt.heldHints.includes(h.id) || (attempt.anew && OF_THE_SESSION.includes(h.source)));

/**
 * `chat`: the row the turn began with. `ownsLoop`: a CLI with sessions of its own. `injectSummary`: this input carries the summary of a
 * compaction. `inputFrom()`: the history row the input of the RUNNING turn begins with, 0 = unknown. `from`: the session it resumes or branches off, "" without one.
 * `hintIds`: the hints its input carries, without cbase's own words. `text`: it carries the conversation, as text or as a look-back. `agenda`: … and the agenda.
 * `attempt`: the turn begins once more after a refusal. `account`: whose account the process works with (../providers/accounts.js).
 */
export function turnSession({ chat, providerId, ownsLoop, injectSummary, inputFrom, from = "", hintIds = [], text = false, agenda = false, attempt = null, account = "" }) {
  let trying = attempt; // until the model has answered in it
  const memoryElsewhere = Boolean(chat.forkPending || injectSummary || (attempt && ownsLoop));
  let live = ""; // the session the CLI named in this turn
  let kept = false; // … and it is the chat's
  const noted = new Map(); // the turns whose refusal stands in the history → does it say something about what cbase put in front of the input?
  let stuck = null; // the refused input after which the turn begins once more, or was given up: `{ marker, begins, again, doubtful, stated, hints }`
  let repeated = []; // hints that stood in an earlier refused input as well, where nothing else can be the reason
  let unsaid = false; // refused in the last attempt too, and the person has not read it yet
  let answers = false; // has the model answered since the last refusal?
  let everAnswered = false;
  const errors = []; // the rows of answers no model gave
  const lastAnswer = newestAnswer(chat.id);
  // The session that has the input of the running turn, or that the next one begins at once more. "" = none: the CLI never took the input.
  const standsIn = () => (!ownsLoop ? LOOK_BACK : !live ? "" : kept ? live : from || live);
  const isApart = (session) => Boolean(ownsLoop && session && session !== live);
  // The history row the input of the running turn begins with. Unknown (a step of a workflow): the newest message nobody has answered or refused, else behind everything
  // that stood there when the turn began.
  const unanswered = store.newestMessage(chat.id, ["user"])?.id || 0;
  const probably = unanswered > Math.max(lastAnswer, store.openRefusals(chat.id).at(-1)?.id || 0) ? unanswered : store.newestRowId(chat.id) + 1;
  const inputBegins = () => inputFrom() || probably;
  const messagesFrom = (begins) => store.countMessages(chat.id, ["user"], begins - 1); // how many rows of the person that input has
  /** Write the marker of a refused input behind everything that stands there, in the place of the `earlier` ones of the same input. */
  const mark = (fields, earlier) => {
    const id = store.addMessage(chat.id, "input", JSON.stringify(fields));
    store.deleteInputs(chat.id, earlier);
    return { id, fields };
  };
  const dropHints = (ids) => {
    const gone = ids.length ? store.openHints(chat.id).filter((h) => ids.includes(h.id)) : [];
    if (!gone.length) return;
    hintsConsumed(gone.map((h) => h.id));
    const names = gone.slice(0, HINTS_NAMED).map((h) => `"${h.text.replace(/\s+/g, " ").slice(0, HINT_CHARS)}${h.text.length > HINT_CHARS ? "…" : ""}"`).join(", ") + (gone.length > HINTS_NAMED ? " …" : "");
    store.addMessage(chat.id, "hint", T`The provider refused messages that carried notices of cbase for the agent, so it was not given these: ${names}`);
  };
  // The model answered in an attempt: what was left out in it was the reason, and stays out.
  const goesOnWithout = () => {
    const { step, text: withText, marker, anew, givesUp, heldHints, heldWords } = trying;
    trying = null;
    store.deleteInputs(chat.id, [marker.id]);
    const open = store.openRefusals(chat.id), isRead = (r) => step === "doubtful" && r.doubt; // it was in there
    store.deleteInputs(chat.id, open.filter(isRead).map((r) => r.id));
    const left = open.filter((r) => !isRead(r));
    if (!withText) store.addMessage(chat.id, "input", JSON.stringify({ lost: messagesFrom(inputBegins()) }));
    store.closeRefusals(chat.id, left);
    if (anew) withdrawHints(chat.id, OF_THE_SESSION);
    if (!heldWords) dropHints(heldHints); // else those are the first to be the reason: they are held from now on (../board/digest.js), and the notices come again
    if (!withText) store.addMessage(chat.id, "hint", historyRefusedText());
    else if (givesUp) store.addMessage(chat.id, "hint", left.some((r) => r.begun) ? turnGivenUpText() : sessionGivenUpText());
    store.settleActiveRun(chat.id);
  };
  const keep = (answered = false) => {
    if (kept || !live) return;
    try {
      const now = store.getChat(chat.id);
      if (!now || providerForChat(now) !== providerId) return;
      store.updateChat(chat.id, { claudeSessionId: live, ...(answered ? { forkPending: 0, contextSummary: "" } : {}) });
      kept = true;
      sessionSettled(chat.id); // a fork may be waiting for it
    } catch (e) { console.error("[run] session not stored:", chat.id, e?.message || e); }
  };
  // The provider refused the session: it was led under another account (./account-session.js).
  let foreign = false;
  const missing = () => {
    store.deleteAnswers(chat.id, errors.filter((id) => id >= inputBegins())); // the error the Claude CLI wrote as its answer: the input goes out once more
    const contextSummary = chat.contextSummary || summaryBefore(chat.id);
    store.updateChat(chat.id, { claudeSessionId: null, forkPending: 1, contextSummary });
    treeForgotten(chat.id); // digests are no rows: the text does not have them
    return { claudeSessionId: null, contextSummary, forkPending: true };
  };
  // Does the end write this session's id — unless the chat has another provider by now (then it is a foreign one)?
  const stands = (res) => {
    const now = store.getChat(chat.id);
    return Boolean(res.sessionId && now && providerForChat(now) === providerId);
  };
  return {
    get live() { return live; },
    /** The attempt nobody has answered yet, or null. */
    get attempt() { return trying; },
    /** The CLI named its session (`init`). */
    named(id) {
      if (id && id !== live) { live = String(id); kept = false; }
      if (!memoryElsewhere) keep();
    },
    /** The model is about to give an answer: its row is not in the history yet. */
    answered() {
      stuck = null;
      if (!answers) {
        if (ownsLoop && !everAnswered) answeredUnder(live || from, account);
        answers = everAnswered = true;
        try {
          if (trying) goesOnWithout();
          else {
            const session = standsIn(), open = store.openRefusals(chat.id), begins = open.length ? inputBegins() : 0;
            const isRead = (r) => r.id >= begins || (Boolean(session) && r.session === session && !r.apart); // also one of this very input, from an earlier try
            store.deleteInputs(chat.id, open.filter(isRead).map((r) => r.id));
            store.closeRefusals(chat.id, open.filter((r) => !isRead(r)));
          }
        } catch (e) { console.error("[run] refused inputs not settled:", chat.id, e?.message || e); }
      }
      if (memoryElsewhere) keep(true);
    },
    /** The Claude CLI wrote an error as an answer: its row. */
    wroteError(row) { if (row) errors.push(row); },
    /** The loop engine sent the input out and stored its wording: the marker of an attempt goes behind it. */
    inputStored() { if (trying) trying.marker = mark(trying.marker.fields, [trying.marker.id]); },
    /**
     * The provider refused the input of `turn`, or (`begun`) a later request of it. `stated`: it said so. `dropped`: the CLI takes the input out of its session. Told once
     * per turn, also of one whose process goes on with the next.
     * → may the words cbase put in front of the input be the reason? Not where a refused input already stood in the same request, nor in an attempt.
     */
    refused({ turn, stated = false, dropped = false, begun = false, words = "" }) {
      if (this.elsewhere({ stated: stated && !dropped, words })) return false;
      if (noted.has(turn)) return noted.get(turn);
      noted.set(turn, false);
      answers = false;
      try {
        const now = store.getChat(chat.id);
        if (!now || providerForChat(now) !== providerId) return false;
        const begins = inputBegins();
        const [open, earlier] = [store.openRefusals(chat.id), []], told = open.some((r) => r.told);
        while (open.at(-1)?.id >= begins) earlier.push(open.pop().id); // of this very input: before an attempt, a restart, a wait at the limit
        const session = trying ? trying.session : dropped ? "" : standsIn();
        const before = session ? open.filter((r) => r.session === session) : [];
        const fresh = ownsLoop && !from && !everAnswered && noted.size === 1; // the session holds nothing but this input
        const doubt = trying ? trying.step === "doubtful" : before.length > 0;
        const marker = mark({
          refused: messagesFrom(begins), answers: begun ? store.countMessages(chat.id, ["assistant", "tool"], begins - 1) : errors.filter((id) => id >= begins).length, ...(begun ? { begun } : {}),
          open: true, session, ...((trying ? trying.apart : isApart(session)) ? { apart: true } : {}), ...(doubt && !begun ? { doubt } : {}), ...(told ? { told } : {}), hints: trying || !stated ? [] : hintIds,
        }, trying ? [trying.marker.id, ...earlier] : earlier);
        if (begun) return false;
        const stoodIn = (some) => hintIds.filter((id) => some.some((r) => r.hints.includes(id)));
        // `droppedBefore`: the CLI has taken out the one before as well, so what the two have in common is the session.
        const droppedBefore = dropped && open.some((r) => !r.session);
        if (trying || before.length || droppedBefore || (fresh && stated && (text || agenda) && open.length)) stuck = { marker, begins, session, again: !fresh, doubtful: open.some((r) => r.doubt), stated, hints: stoodIn(open) };
        else if (stated) {
          repeated = stoodIn(open.filter((r) => !r.session || r.session !== session));
          noted.set(turn, true);
        }
        return noted.get(turn);
      } catch (e) { console.error("[run] refused input not noted:", chat.id, e?.message || e); return false; }
    },
    /** Did the provider refuse the session the turn resumed because another account led it? Then the turn begins once more without it. */
    elsewhere({ stated = false, words = "" }) {
      return (foreign ||= Boolean(ownsLoop && from && !everAnswered) && refusedElsewhere({ session: from, account, stated, words }));
    },
    /** Was the input of the running turn the second in a row, or refused in an attempt, or the session refused? Then nothing more goes into this session. */
    get stuck() { return stuck !== null || foreign; },
    /**
     * The next attempt at the turn whose input was just refused, or null: it is over. `had`: what stood in front of that input: `{ words, hints, extras }`, words of the board and
     * the tree, hints, anything at all (refused-attempts.js nextAttempt). The error the Claude CLI wrote as its answer goes, for the input goes out once more.
     * → `{ attempt, chat, inputFrom }`, `chat`: what is different in the chat row the turn begins with.
     */
    again({ words, hints: carried, extras }) {
      const next = stuck && nextAttempt(trying, { again: stuck.again, doubtful: stuck.doubtful, stated: stuck.stated, had: { text, holdable: words || (carried && hintIds.length > 0), extras } });
      if (!next) {
        if (stuck?.stated && !stuck.marker.fields.told) {
          stuck.marker = mark({ ...stuck.marker.fields, told: true }, [stuck.marker.id]);
          unsaid = true;
        }
        return null;
      }
      const { begins, hints } = stuck;
      const session = trying || stuck.again ? stuck.session : "";
      const givesUp = trying ? trying.givesUp : stuck.again, apart = trying ? trying.apart : isApart(session);
      const anew = givesUp && ownsLoop;
      const marker = mark({ ...stuck.marker.fields, answers: 0 }, [stuck.marker.id]);
      store.deleteAnswers(chat.id, errors.filter((id) => id >= begins));
      if (anew || !next.text) treeForgotten(chat.id); // digests are no rows: the text does not have them
      const held = next.step === "held";
      return { attempt: { ...next, marker, session, apart, givesUp, anew, heldHints: !held ? [] : hints.length ? hints : hintIds, heldWords: held && words }, chat: rowOfAttempt(chat, { text: next.text, anew }), inputFrom: begins };
    },
    /** Behind the row of the failure: cbase has left out what it could, and the turn was refused all the same. */
    adviseAnew() {
      if (!unsaid) return;
      unsaid = false;
      store.addMessage(chat.id, "hint", keepsRefusingText());
    },
    /**
     * The turn failed and the model never answered. Three cases (at the loop engine only the second: its look-back has every message):
     *   refused  The provider refused the input itself (RunResult `inputRefused`). The session the turn opened holds nothing else — kept,
     *            every further message would resume it and fail the same way: the value from before the turn comes back, and the model
     *            learns that a message is missing, by a hint where no text says so. A resumed session is kept with the input in it: the next turn may be
     *            answered, and a second refusal in a row is what `again` is for.
     *   failed   The request failed for another reason (overload, network, sign-in, the limit): the input is sound and stands in the
     *            session, which is kept — also where the memory was elsewhere, it went into this session with the input. Should the CLI not
     *            have it, `sessionMissing` (do-run.js) starts the next turn with the conversation as text.
     *   died     The process ended without a word from the provider. A session opened for this turn is kept as well, but where the memory is
     *            elsewhere it may be empty (./input-lost.js).
     * An attempt nobody answered changes nothing at all.
     * The hints of a refused input, and of one that is not in the next turn's session, stay open. Those that were refused twice, each time with nothing else in
     * the request that could be the reason, go, and the person reads which.
     * `inputStored`: the loop engine sent an input out. → true: the hints this turn carried stay open.
     */
    withoutAnswer({ res, limited, resultFailed, inputStored }) {
      const now = store.getChat(chat.id);
      if (!now || providerForChat(now) !== providerId) return false;
      if (trying) return true;
      const refused = res.inputRefused && !limited;
      if (!ownsLoop) {
        if (inputStored) keep(true);
        return Boolean(refused);
      }
      if (refused) {
        withdrawHints(chat.id, [LIMITED_TURN_SOURCE, RESTARTED_TURN_SOURCE]); // they speak of this input
        dropHints(repeated);
        if (kept && live === chat.claudeSessionId) return true;
        if (kept && now.claudeSessionId === live) store.updateChat(chat.id, { claudeSessionId: chat.claudeSessionId || null });
        if (!text || from || !chat.forkPending) earmarkLostInput(chat.id, { refused: true });
        return true;
      } else if (live && (resultFailed || res.providerError)) keep(true);
      else return inputLost(chat.id, { provider: providerId, live: live === chat.claudeSessionId ? "" : live });
      return false;
    },
    /**
     * Aborted on purpose: save the session (as far as known) so a follow-up prompt can continue.
     * If the model has answered, the summary of the last compaction this turn carried stands in the saved session and
     * goes. Before the first answer it stays next to the session until a turn has ended cleanly in it (`ended`) — if the
     * CLI had written nothing yet, the retry without a session still begins with it. A fork aborted that early
     * branches off its source once more.
     */
    aborted(res) {
      if (trying) return void store.updateChat(chat.id, { updatedAt: Date.now() });
      if (!chat.forkPending || kept) store.updateChat(chat.id, { ...(stands(res) ? { claudeSessionId: res.sessionId, forkPending: 0 } : {}), ...(injectSummary && kept ? { contextSummary: "" } : {}), updatedAt: Date.now() });
    },
    /** The turn ended cleanly, its context `contextTokens` large (0 = unknown). */
    ended(res, contextTokens) {
      if (trying) this.answered();
      store.updateChat(chat.id, { ...(stands(res) ? { claudeSessionId: res.sessionId, forkPending: 0 } : {}), ...(chat.forkPending ? { forkPending: 0 } : {}), ...(contextTokens ? { contextTokens } : {}), ...(injectSummary || chat.contextSummary ? { contextSummary: "" } : {}), updatedAt: Date.now() });
    },
    /**
     * The CLI does not know the session it was to resume (RunResult `sessionMissing`).
     * The memory goes on without it, like in a fork whose session cannot be branched off (chats/fork.js): the marker stays on
     * the chat until the model has answered, and until then every start carries the conversation as text, with the last summary.
     * → what is different in the chat row the turn begins with once more.
     */
    missing,
  };
}

const newestAnswer = (chatId) => store.newestMessage(chatId, ["assistant", "tool"])?.id || 0;

const HINTS_NAMED = 3, HINT_CHARS = 80;

/** The rows the person reads: the chat goes on without the refused inputs, without a turn that was refused in the middle, or without everything that was said before. */
export const sessionGivenUpText = () => T("The provider refused messages in a row. What it refused before this one would be sent again with every further message, so the agent goes on without it: it has the rest of this chat as text, and the oldest part may be missing. If what was refused still matters, write it in other words.");
export const turnGivenUpText = () => T("The provider refused a turn of this chat in the middle, and the message after it as well. The agent goes on without that whole turn: it has the rest of this chat as text, but does not know what you asked for there, nor what it said and did for it. What it did stays: file changes, commands, messages it sent. Say what is still to be done.");
export const historyRefusedText = () => T("The provider refused messages of this chat, and the history of the chat along with them. The agent goes on without that history: it does not know what was said before your last message, but can look it up in this chat. Say again what still matters. /clear begins without it for good.");
export const keepsRefusingText = () => T("The provider keeps refusing this chat, although cbase has left out what may be the reason. Try other words first; if this goes on, begin anew with /clear: the work in the folder stays, but the agent then no longer knows this conversation.");

/**
 * The provider refused the input of the running turn. `inputs`: the rows of the loop engine nobody has answered. Its look-back sends them again with the next
 * request, so what cbase put in front of them goes: tree and board, and the hints (`preamble`). All of it comes again by itself.
 */
export function refusedInput(chatId, inputs, preamble = "") {
  const told = digestCarried(chatId);
  const without = (words) => (words ? inputs.filter((id) => store.changeInput(chatId, id, (text) => text.replace(withHints(words, ""), () => ""))).length > 0 : false);
  if (without(told)) inputTakenBack(chatId);
  without(preamble);
}

/** What is different in the row of a chat for an attempt: without the conversation, or with it as text in a session of its own. */
const rowOfAttempt = (chat, { text, anew }) => (!text ? { claudeSessionId: null, contextSummary: "", forkPending: false }
  : anew ? { claudeSessionId: null, contextSummary: chat.contextSummary || summaryBefore(chat.id), forkPending: true } : {});

/**
 * The row of a chat as the turn began with it that a new server finds again in its process on a connected machine (../machines/adopt.js). `resumed`: the
 * session that process was to resume, "" = none: by now the row may name the one it opened itself, with nothing but this input in it. undefined: the
 * process has gone on to a later turn, and the row is right. `attempt`: the turn is one, and nobody has answered it yet.
 */
export function chatAtTurnBegin(chat, { resumed, attempt = null }) {
  const then = resumed === undefined ? chat : { ...chat, claudeSessionId: resumed || null };
  return attempt ? { ...then, ...rowOfAttempt(then, attempt) } : then;
}

/**
 * A turn on a connected machine goes on after a loss (../machines/go-on.js): with which session? `chat`: its row NOW, `named`: the session the
 * CLI named in this turn, `began`: it had taken the input up. While something else still carries the memory (see the head), a session that never
 * got the input holds nothing: the turn begins once more from where it began. An attempt nobody answered is not asked for here: it changes
 * nothing. → what changes in the row of the chat.
 */
export function sessionAfterLoss(chat, named, began) {
  if (!named || (!began && (chat.forkPending || chat.contextSummary))) return {};
  return { claudeSessionId: named, forkPending: 0 };
}
/** And that written down; nothing where nothing changes. */
export function keepSessionAfterLoss(chatId, { claudeSessionId } = {}) {
  if (claudeSessionId) store.updateChat(chatId, { claudeSessionId, forkPending: 0 });
}

// Why a turn ended without an answer, as a row of the history: the event reaches only the clients that have the chat open, and after a
// reload the question stood there without an answer and without a reason. The row itself is not sent live — `run_error` names it (`rowId`),
// and a client keeps its own error only as long as it does not show the row. No row (the database does not answer): the event alone, as before.
export function rowOfFailure(chatId, text) {
  try { return { rowId: store.addUnreportedRow(chatId, "hint", text) }; } catch (e) { console.error("[run] reason of the failure:", chatId, e?.message || e); return {}; }
}
