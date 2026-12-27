// Stopping a chat, meant as that: by a person or by the chat that started it, in the middle of a turn or at rest. Whoever was stopped
// waits for no sign-in any more — answering it later would start the work again. A turn that is stopped runs through stopRun
// (runs/state.js), which withdraws its sign-in itself; "steer" does not, that turn goes on with the next message. The same holds for a move to or
// from a connected machine the agent had asked for (runs/machine-run.js moveStopped).
import * as store from "../store.js";
import { withdrawLogins } from "../runs/logins.js";
import { moveStopped } from "../runs/machine-run.js";
import { nextTurnHas, owedTurn } from "../runs/next-turn.js";
import { closeTurn } from "../runs/resume.js";
import { running, stopRun } from "../runs/state.js";
import { haltStep } from "./gates.js";

/** → `{ stopped, halted, withdrawn, moveEnded }`: did a turn run · does a graph step that waited without one stand still now · how many sign-ins fell · was its
 *  chat at rest and on the way to another place, as its agent had asked. */
export function stopChat(chat, by) {
  const before = store.openLogins(chat.id).length;
  const turn = running.has(chat.id);
  // The server ended in the middle of its turn, and the restart is about to take that up: it ends here, like one that is stopped.
  const owed = nextTurnHas(chat.id) === "owed" ? owedTurn(chat.id) : null;
  if (owed) { withdrawLogins(chat.id, ""); closeTurn(owed, { by }); }
  const stopped = Boolean(owed) || (turn && stopRun(chat.id, { by }));
  const halted = !turn && !owed && haltStep(chat);
  if (!turn && !owed && !halted) withdrawLogins(chat.id, "");
  const moveEnded = !turn && moveStopped(chat.id);
  return { stopped, halted, withdrawn: before - store.openLogins(chat.id).length, moveEnded };
}
