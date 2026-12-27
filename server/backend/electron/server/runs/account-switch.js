// A workspace works with another account of a provider from now on: what waits at the limit of the old one goes on at once.
//
// ONE entry point, called by the route that stored the choice (../workspaces/accounts-routes.js) and by nobody else: nothing changes an
// account by itself, a limit least of all. What RUNS is not touched — a turn ends on the account it began with, and the next message
// starts a new process (./turn-settings.js).
//
//   - the wait rows of the workspace's chats (pending_resumes) whose ROW names this provider: a verdict of Claude in a Codex chat waits for
//     Claude. Not a row that waits for its project container or a restart of the server (./project-lock.js): it waits for exactly that.
//     Attempts and probes were spent on the old account's limit and begin anew.
//   - everyone parked in memory at a limit or at the credit gate (./agents.js wakeAtAccount): subagents, workflow agents, outer-loop runs.
//
// Whoever meets the limit of the OLD account only after this call does not wait either: ./auto-continue.js maybeAutoContinue,
// ./agents.js agentLimitChoice and the gate (./limit-gate.js gateVerdict) compare the account that failed with the choice of that moment.
import { providerForChat } from "../providers/index.js";
import * as store from "../store.js";
import { wakeAtAccount } from "./agents.js";
import { fireAutoContinue, scheduleAutoContinue } from "./auto-continue.js";
import { isLockReason } from "./project-lock.js";
import { running } from "./state.js";

function rowGoesOn(row, chat, provider) {
  if (isLockReason(row.reason) || (row.provider || providerForChat(chat)) !== provider) return false;
  const busy = running.has(row.chatId);
  // The row of a running turn is its own: it carries the attempts, the turn is the continuation.
  if (busy && (row.kind || "run") === "run") return false;
  store.movePendingResume(row.chatId, { provider, dueAt: Date.now() });
  const byItself = () => scheduleAutoContinue(store.getPendingResume(row.chatId));
  // A verdict or a compaction waits for the end of the turn: its timer asks again.
  if (busy) { byItself(); return true; }
  // Not awaited: a verdict or a compaction would hold the answer to the person until it is through. "in-flight": the row's own timer is
  // just asking the old account; it steps back, for the row has changed, and the timer set here starts it.
  fireAutoContinue(row.chatId, { manual: true, switched: "account" })
    .then((r) => { if (r.reason === "in-flight") byItself(); })
    .catch((e) => console.error("[accounts] continuation:", row.chatId, e?.message || e));
  return true;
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
