// Work that waits at the limit of an account goes on at once when another account is the one that counts for it: its workspace chose another
// (continueWithAccount), or its chat moved to a place where another one is signed in (waitsForAccount).
//
// THE CHOICE has one entry point, called by the route that stored it (../workspaces/accounts-routes.js) and by nobody else: nothing changes an
// account by itself, a limit least of all. What RUNS is not touched — a turn ends on the account it began with, and the next message
// starts a new process (./turn-settings.js).
//
//   - the wait rows of the workspace's chats (pending_resumes) whose ROW names this provider: a verdict of Claude in a Codex chat waits for
//     Claude. Not a row that waits for its project container or a restart of the server (./project-lock.js): it waits for exactly that.
//     Attempts and probes were spent on the old account's limit and begin anew.
//     Not a turn on a connected machine either: it waits for the sign-in of that machine, which nobody chose here (./place-account.js). Its
//     verdicts and compactions run on this server and go on.
//   - everyone parked in memory at a limit or at the credit gate (./agents.js wakeAtAccount): subagents, workflow agents, outer-loop runs.
//
// Whoever meets the limit of the OLD account only after this call does not wait either: ./auto-continue.js maybeAutoContinue,
// ./agents.js agentLimitChoice and the gate (./limit-gate.js gateVerdict) compare the account that failed with the choice of that moment.
import { providerForChat } from "../providers/index.js";
import * as store from "../store.js";
import { wakeAtAccount } from "./agents.js";
import { machineOfAccount } from "../providers/accounts.js";
import { accountAt, measuredAs } from "./place-account.js";
import { fireAutoContinue, scheduleAutoContinue } from "./auto-continue.js";
import { isLockReason } from "./project-lock.js";
import { running } from "./state.js";

function rowGoesOn(row, chat, provider) {
  if (isLockReason(row.reason) || (row.provider || providerForChat(chat)) !== provider) return false;
  const turn = (row.kind || "run") === "run";
  if (turn && machineOfAccount(accountAt({ chatId: row.chatId, provider })) !== null) return false;
  const busy = running.has(row.chatId);
  // The row of a running turn is its own: it carries the attempts, the turn is the continuation.
  if (busy && turn) return false;
  goesOn(row, provider, busy);
  return true;
}
function goesOn(row, provider, busy = false) {
  store.movePendingResume(row.chatId, { provider, dueAt: Date.now() });
  const byItself = () => scheduleAutoContinue(store.getPendingResume(row.chatId));
  // A verdict or a compaction waits for the end of the turn: its timer asks again.
  if (busy) { byItself(); return; }
  // Not awaited: a verdict or a compaction would hold the answer to the person until it is through. "in-flight": the row's own timer is
  // just asking the old account; it steps back, for the row has changed, and the timer set here starts it.
  fireAutoContinue(row.chatId, { manual: true, switched: "account" })
    .then((r) => { if (r.reason === "in-flight") byItself(); })
    .catch((e) => console.error("[accounts] continuation:", row.chatId, e?.message || e));
}

/** → how much waiting work goes on because of it. Never throws: the choice itself is stored. */
export function continueWithAccount(workspaceId, provider) {
  let n = 0;
  const ours = (chatId) => store.getChat(chatId)?.workspaceId === workspaceId;
  try {
    for (const row of store.listPendingResumes()) {
      try { if (ours(row.chatId) && rowGoesOn(row, store.getChat(row.chatId), provider)) n += 1; }
      catch (e) { console.error("[accounts] waiting row:", row.chatId, e?.message || e); }
    }
    n += wakeAtAccount(ours, provider);
  } catch (e) { console.error("[accounts] what waits does not go on:", workspaceId, provider, e?.message || e); }
  if (n) console.log(`[accounts] ${workspaceId} uses another account of ${provider} — ${n} waiting go on`);
  return n;
}

/**
 * Asked before a chat changes its place (../machines/place.js bind) → to be called when it has. If its turn waits at a limit and the account at
 * the new place is another one, that limit is none there: the turn goes on in a moment, with attempts from the beginning. The same account
 * signed in at both places has the same limit, and it goes on waiting. A verdict and a compaction run on this server, wherever the chat is.
 */
export function waitsForAccount(chatId) {
  const of = () => {
    const row = store.getPendingResume(chatId);
    if (!row || (row.kind || "run") !== "run" || isLockReason(row.reason)) return null;
    const provider = row.provider || providerForChat(store.getChat(chatId)), account = accountAt({ chatId, provider });
    return { provider, account: measuredAs(account) || account };
  };
  let before = null;
  try { before = of(); } catch (e) { console.error("[accounts] what waits:", chatId, e?.message || e); }
  return () => {
    // After whoever moves it is through: the turn would begin in the middle of that.
    if (before) queueMicrotask(() => {
      try {
        const now = of();
        if (now && now.account !== before.account && !running.has(chatId)) goesOn(store.getPendingResume(chatId), now.provider);
      } catch (e) { console.error("[accounts] waiting row at its new place:", chatId, e?.message || e); }
    });
  };
}
