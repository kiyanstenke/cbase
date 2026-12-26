// Stopping a chat, meant as that: by a person or by the chat that started it, in the middle of a turn or at rest. Whoever was stopped
// waits for no sign-in any more — answering it later would start the work again. A turn that is stopped runs through stopRun
// (runs/state.js), which withdraws its sign-in itself; "steer" does not, that turn goes on with the next message.
import * as store from "../store.js";
import { withdrawLogins } from "../runs/logins.js";
import { running, stopRun } from "../runs/state.js";
import { haltStep } from "./gates.js";

/** → `{ stopped, halted, withdrawn }`: did a turn run · does a graph step that waited without one stand still now · how many sign-ins fell. */
export function stopChat(chat, by) {
  const before = store.openLogins(chat.id).length;
  const turn = running.has(chat.id);
  const stopped = turn && stopRun(chat.id, { by });
  const halted = !turn && haltStep(chat);
  if (!turn && !halted) withdrawLogins(chat.id, "");
  return { stopped, halted, withdrawn: before - store.openLogins(chat.id).length };
}
