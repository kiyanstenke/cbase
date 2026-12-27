// Which account is being used right now, and may this start use its account at all? The one passage of `runChat` and `runOnce`
// (index.js). In memory: what this process has started and what has not ended yet. A leaf over accounts.js.
//
// SIGNED OUT. A start whose FURTHER account has no login (or no key) is stopped here, with a sentence for the person, and nothing takes
// its place — another account would spend what nobody chose. The login is read at this moment (accountUsable): a remembered state would
// go on refusing somebody who has just signed in. Unknown is no refusal, and the first account is never refused: there the provider
// answers for itself, as it always did. Only the account of the run's OWN provider is asked.
import { accountLabel, accountUsable, isFirstAccount } from "./accounts.js";
import { T } from "../i18n.js";

/** The sentence that stops a start with this account, "" when it may go. */
export function signedOutText(account) {
  if (isFirstAccount(account) || accountUsable(account) !== false) return "";
  return T`The account “${accountLabel(account)}” of this workspace is signed out. Sign in under Settings → Providers or choose another account in the workspace settings.`;
}

const running = new Map(); // account → Set of { chatId }
/** Something begins to run with `account`; returns the function that says it has ended. */
export function beginsWith(account, chatId = "") {
  const entry = { chatId: String(chatId || "") };
  if (!running.has(account)) running.set(account, new Set());
  running.get(account).add(entry);
  return () => {
    const set = running.get(account);
    set?.delete(entry);
    if (set && !set.size) running.delete(account);
  };
}
/** What runs with this account now — turns, agents and one-off calls, one entry each: `[{ chatId }]`, "" for work without a chat. */
export const runningWith = (account) => [...(running.get(account) || [])].map((e) => ({ ...e }));

/** The chat a run belongs to: its own field, else what its MCP server is told. */
export const chatOfSpec = (spec) => String(spec?.chatId || spec?.mcpServers?.cbase?.env?.CBASE_CHAT_ID || "");
