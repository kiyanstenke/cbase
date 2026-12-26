// A turn that ended before its input reached the model: its process died, was stopped or never started. The message stands in the chat, but in
// no session the next turn has. Asked by turn-session.js (withoutAnswer) and do-run.js (a stop before the first word, a throw) and by the project lock that ends a
// start (limit-gate.js), and where a waiting message is given up that never got that far (auto-continue.js cancelAutoContinue).
//
//   inputLost(chatId, { provider, live })   without a session the next turn gets the conversation as text (`forkPending`), one that goes on
//                                with an earlier session learns that a message may be missing (hints.js earmarkLostInput).
//                                `provider`: the one the turn was for — after a switch nothing is said. `live`: the session the CLI
//                                named in this turn; is it the chat's now, the input counts as standing in it.
//                                → true: the input is lost, and with it the hints it carried — they stay open for the next turn.
import { PROVIDERS, providerForChat } from "../providers/index.js";
import * as store from "../store.js";
import { LIMITED_TURN_SOURCE, RESTARTED_TURN_SOURCE, earmarkLostInput, withdrawHints } from "./hints.js";

export function inputLost(chatId, { provider, live = "" }) {
  const now = store.getChat(chatId);
  if (!now || providerForChat(now) !== provider) return false;
  if (PROVIDERS[provider]?.caps?.ownsAgentLoop !== false) { // the loop engine's look-back has every message
    if (!now.claudeSessionId) store.updateChat(chatId, { forkPending: 1 });
    else if (now.claudeSessionId === live) return false;
    else earmarkLostInput(chatId);
  }
  withdrawHints(chatId, [LIMITED_TURN_SOURCE, RESTARTED_TURN_SOURCE]); // they speak of this input, not of the next one
  return true;
}
