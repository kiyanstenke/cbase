// The sign-ins agents wait for, as far as runs, workflows and schedules have to know them. The domain is vault/ (requests.js); it is
// not imported here (import-direction.test.js), its rows are read from the store and its two verbs come through a setter.
import * as store from "../store.js";
import { openAskOf } from "./ask.js";
import { lastTurnBegan } from "./human-input.js";

let withdraw = () => 0, tell = () => {};
/** server.js registers vault/waking.js endLoginWait and vault/requests.js tellLogins. */
export function setLoginVerbs(verbs) { withdraw = verbs?.withdraw || (() => 0); tell = verbs?.tell || (() => {}); }
/** This agent is there again after a restart: it hears what was answered in the meantime. Never throws. */
export function tellLogins(chatId, agentId) {
  try { tell(chatId, agentId); } catch (e) { console.error("[vault] answer not handed over:", chatId, agentId, e?.message || e); }
}
/** Nobody waits any more: this agent of the chat, its main agent ("") or everybody in it (null). Never throws. */
export function withdrawLogins(chatId, agentId = null) {
  try { return withdraw(chatId, agentId); } catch (e) { console.error("[vault] sign-in not withdrawn:", chatId, agentId, e?.message || e); return 0; }
}
/**
 * Has the chat's main agent ended its turn to wait for a person — for an answer to its question card or for a sign-in? Then nothing
 * goes on by itself: no goal verdict, no next step, no "finished". A sign-in, unlike a question, is not closed by a typed message.
 */
export const waitsForPerson = (chatId) => store.mainLoginOpen(chatId) || Boolean(openAskOf(chatId));
/**
 * Did the chat's last turn end for that? A turn after it, begun by a message a person typed past the open sign-in, is one like any other — also
 * when it ran in the same process: a run can carry several turns. `since`: the begin of the turn, for one remembered from an earlier time.
 */
export const turnWaitsForPerson = (chatId, since = lastTurnBegan(chatId)) => store.mainLoginAskedSince(chatId, since) || Boolean(openAskOf(chatId));
