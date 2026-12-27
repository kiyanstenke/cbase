// A CLI session belongs to the account it was led under. After a workspace has chosen another account of the provider
// (./account-switch.js) the same session is resumed there, and usually that works. Where the provider refuses it, the turn begins once
// more at once without the session, with the history as text — in the chat (./turn-session.js) and in a subagent
// (../providers/agent-runtime.js). Without this rule that would only happen after the second refusal in a row, and an agent has no second.
//
// It takes all of these, because a session given up is tool results given up:
//   - the session last answered under ANOTHER account (store/accounts.js session_accounts; nothing noted = the first account),
//   - the model has not answered in this turn (the callers ask that),
//   - the refusal is STATED (providers/input-refused.js inputRefusedStated) or is one of the two sentences the CLIs have for exactly
//     this. A wording nobody knows proves nothing: it may be a disturbance that passes, and there the rule for every session holds.
import { T } from "../i18n.js";
import { accountLabel, firstAccount, accountProvider } from "../providers/accounts.js";
import { isPromptTooLong } from "../providers/too-long.js";
import * as store from "../store.js";
import { measuredAs } from "./place-account.js";

const SAID = /\bfrom another organization\b|\bdifferent ChatGPT account or workspace\b/i;

/** Did the provider refuse this session because another account led it? `stated`, `words`: of the failed turn. Never throws. */
export function refusedElsewhere({ session, account, stated = false, words = "" }) {
  if (!session || !account || !(SAID.test(words) || (stated && !isPromptTooLong(words)))) return false;
  try {
    const led = store.sessionAccount(session) || firstAccount(accountProvider(account));
    return led !== account && (measuredAs(led) || led) !== (measuredAs(account) || account); // a machine can be signed in with the same one
  } catch { return false; }
}
/** The model has answered in this session under this account. Never throws. */
export function answeredUnder(session, account) {
  if (!session || !account) return;
  try { store.noteSessionAccount(session, account); } catch (e) { console.error("[accounts] session not noted:", e?.message || e); }
}
/** The row the person reads. */
export const elsewhereText = (account) =>
  T`The provider does not go on with this session under the account “${accountLabel(account)}” — the agent goes on with the history of this chat as text; the oldest part may be missing.`;
