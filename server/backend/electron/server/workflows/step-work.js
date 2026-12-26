// What the graph step a chat stands at still has open once its turn is over. A turn of a step holds for the step's agents and dynamic
// workflows (runs/do-run.js heldByWork) — but not for those that wait for a person to sign in: that can take days, and nobody keeps a
// process for it. They outlive the turn, and the step is through only when the last of them is (gates.js stepWithoutTurn).
import * as store from "../store.js";
import { stopDynWorkflow } from "../dynworkflows/run.js";
import { backgroundWork } from "../runs/background.js";
import { coreOfLiving } from "../runs/agents.js";
import { withdrawLogins } from "../runs/logins.js";

/**
 * → `{ logins, owed, alive }`: the open sign-ins of the step, the oldest first (its main agent's, its subagents', those of its dynamic
 * workflows) · is an answer still on its way to one of them · does anything of the step live without its turn.
 */
export function stepWork(chatId) {
  const work = backgroundWork(chatId), rows = work.filter((h) => h.step && !h.left);
  const agents = new Set(rows.filter((h) => h.kind === "agent").map((h) => h.agentId)), runs = new Set(rows.filter((h) => h.kind === "dynworkflow").map((h) => h.runId));
  // An agent, or the workflow of one, that waits or is owed an answer and does not live is on its way back from a restart (vault/waking.js).
  // Until then the records say when it began.
  const back = (l) => {
    if (work.some((h) => (l.dynRun ? h.runId === l.dynRun : h.agentId === l.agentId))) return false;
    const now = l.dynRun ? store.readDynRun(l.dynRun) : store.subagentHeader(chatId, l.agentId), since = store.openStepSince(chatId);
    return since > 0 && (now?.begunAt || now?.startedAt || 0) >= since;
  };
  const ofTheStep = (l) => !l.agentId || agents.has(l.agentId) || runs.has(l.dynRun) || back(l);
  return {
    logins: store.openLogins(chatId).filter(ofTheStep),
    owed: store.loginsToTell().some((l) => l.chatId === chatId && ofTheStep(l)),
    alive: rows.length > 0,
  };
}

/**
 * Did an agent of the step end in the middle of its work when the server did, and the main agent has not read it yet (the hint of
 * runs/agent-restart.js goes with its next turn)? Then nobody has decided what becomes of that work.
 */
export function stepWorkLost(chatId) {
  const since = store.openStepSince(chatId);
  return since > 0 && store.openHints(chatId).some((h) => h.source === "agent-orphaned")
    && store.subagentsOf(chatId).some((a) => a.state === "orphaned" && (a.begunAt || a.startedAt) >= since);
}

/**
 * The step ends or halts: nobody of it waits any more, and its agents that outlived the turn stop, and so does a dynamic workflow all of
 * whose agents wait for a sign-in. Those of a running turn end with it; a workflow that works goes on, as after every turn that is stopped.
 * `done`: the run came to its end by itself; an agent the server's end left behind (`left`) then goes on, as it held nobody.
 */
export function stopStep(chatId, { done = false } = {}) {
  withdrawLogins(chatId, "");
  for (const h of backgroundWork(chatId)) {
    if (done && h.left) continue;
    if (h.step && h.kind === "dynworkflow" && h.waitsFor) stopDynWorkflow(chatId, h.runId, { from: "agent" });
    const core = h.step && h.kind === "agent" ? coreOfLiving(chatId, h.agentId) : null;
    if (core && !core.inTurn()) core.stop(h.agentId);
  }
}
