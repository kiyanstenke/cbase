// Whose account does the work of a chat use WHERE IT RUNS? On this server the one its workspace has chosen (providers/accounts.js accountFor).
// On a connected machine a CLI uses the sign-in of that machine, whatever the workspace has chosen: an account of its own,
// `<provider>@<machine>` (accounts.js machineAccount). Nothing about it is stored here, no login, no folder, no choice. What thinks in the
// engine of this server (OpenRouter) has the key here and follows the workspace, wherever its tools run.
//
// One-off calls (a title, a verdict, a compaction) run beside the backend, also for a chat on a machine: accountFor answers for them.
//
// MEASURED HERE, VALID THERE. The windows of a machine's account cannot be asked for from here. They are those of an account of this server only
// if exactly that one is signed in there too (`measuredAs`): then its limits and its usage speak for both. Otherwise no measurement says anything,
// neither "full" nor "free", and none of the machine's limits is one of this server's.
import { accountFor, accountProvider, machineAccount, machineOfAccount } from "../providers/accounts.js";
import * as store from "../store.js";
import { instanceNameFromIdentifier, machineCopyOf, machineNameOfChat } from "./instance.js";
import { accountHere } from "./machine-run.js";

/** Does this provider sign in where the work runs? The other one has a key, and it stays here. */
export const signsInThere = (provider) => provider !== "openrouter";

// The machine of a place, null = this server. A copy whose row is gone is still no place of this server.
function machineAt({ instance, identifier, chatId }) {
  if (instance !== undefined) return instance?.kind === "machine" ? String(instance.machineId || "") : null;
  const copy = machineCopyOf(identifier !== undefined ? instanceNameFromIdentifier(identifier) : machineNameOfChat(chatId));
  return copy === null ? null : store.getMachineCopy(copy)?.machineId || "";
}

/**
 * The account of work at this provider. Its place, the first that is given counts: `instance` (the object, null = this server), `identifier`
 * (likewise), otherwise where the chat `chatId` works NOW. The workspace, where it matters: `workspaceId` or that of the chat.
 */
export function accountAt({ instance, identifier, chatId = null, workspaceId = null, provider }) {
  const machine = signsInThere(provider) ? machineAt({ instance, identifier, chatId }) : null;
  return machine === null ? accountFor({ workspaceId, chatId, provider }) : machineAccount(provider, machine);
}

/** The account of this server whose measurements speak for `account`: itself, or the same one signed in on the machine. "" = none does. */
export function measuredAs(account) {
  const machine = machineOfAccount(account);
  return machine === null ? account : accountHere(machine, accountProvider(account));
}
