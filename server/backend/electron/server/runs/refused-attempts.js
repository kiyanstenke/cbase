// A turn whose input the provider refuses although the reason may stand somewhere else: in the session, in the history that goes out as text, or in
// what cbase puts in front of the input (hints, the block of the tree and the board, the agenda). Which of them it is, nobody says. So the same turn begins
// once more at once, each time without another part, until the model answers; what was left out then was the reason (./turn-session.js keeps the books).
//
//   the attempts, in this order, each only if it leaves out something the one before had:
//     doubtful  in a new session (the loop engine: with a look-back) without the refused inputs, but with those that were only refused beside another one (an attempt
//               at them was stopped or failed): they may be sound
//     all       the same without them as well; as a rule the first attempt, and the one that is answered
//     held      without the words that may be the reason: what stood in a refused input of this row before, or else all of them. They are
//               named instead (../board/digest.js), a hint is left out. Never what cbase itself says (hints.js ownWords)
//     none      with the conversation, but without anything cbase puts in front of the input
//     bare      nothing but the input. The agent is told that the conversation is missing, and how to read it
//   So two neighbours differ in one thing, and the conversation is only given up for what nothing else explains. After the last one it is the input itself.
//   Nothing is written until an attempt is answered: the chat keeps its session, and what a sign-in that is over made of the turn costs it nothing.
//
// Whatever goes further than the refused inputs takes a provider that SAYS it refuses the input (../providers/input-refused.js `inputRefusedStated`): a failure
// with words nobody knows may pass, and then the attempt after it would be answered whatever it left out.
import { lostHistoryNote } from "./fork-history.js";

const STEPS = ["doubtful", "all", "held", "none", "bare"], HELD = STEPS.indexOf("held");

/**
 * The attempt after `now` (null: the turn as it began). `again`: that turn stands in a session, or in a look-back, with other refused inputs; `doubtful`: some of them only stood
 * beside another one. `stated`: the provider said that it refused the input. `had`: what `now` had: `{ text, holdable, extras }`.
 * → `{ step, text, extras, has }`, `text`: with the conversation, or null: there is nothing left to leave out.
 */
export function nextAttempt(now, { again = false, doubtful = false, stated = true, had }) {
  const has = now?.has || had;
  const may = { doubtful, all: true, held: has.holdable, none: has.extras, bare: has.text };
  const at = STEPS.findIndex((step, i) => i >= (now ? STEPS.indexOf(now.step) + 1 : again ? 0 : HELD) && may[step]);
  if (at < 0 || (at >= HELD && !stated)) return null;
  const step = STEPS[at];
  // A new session has more in front of the input than the one before it (the agenda, every rule), so what there is to leave out is asked anew.
  return { step, text: step !== "bare", extras: at < HELD ? "all" : step === "held" ? "held" : "none", has: at < HELD ? null : has };
}

/** What the model reads in front of the input of an attempt, "" if nothing is to be said there. */
export function attemptNote(attempt, chatId) {
  if (!attempt) return "";
  const hidden = attempt.heldHints?.length || 0;
  return [
    ...(attempt.text ? [] : [lostHistoryNote(chatId)]),
    ...(hidden ? [`[cbase — ${hidden === 1 ? "a notice" : `${hidden} notices`} of cbase for you ${hidden === 1 ? "is" : "are"} left out here, because your provider refused an input with ${hidden === 1 ? "it" : "them"}. `
      + `${attempt.heldWords ? `${hidden === 1 ? "It comes" : "They come"} again with your next turn.` : "The human reads which. If something seems to be missing, ask."}]`] : []),
    ...(attempt.extras === "none" && attempt.has.extras ? ["[cbase — your agenda, open notices and what is new on the board and in the other chats of the tree are left out in this turn, because your provider refused an input with them. "
      + "Read what you need with the cbase tools, but only if you cannot go on without it: your turn may break off there.]"] : []),
  ].join("\n\n");
}
