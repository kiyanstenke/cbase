// What the graph step a chat stands at still has open once its turn is over. A turn of a step holds for the step's agents and dynamic
// workflows (runs/do-run.js heldByWork) — but not for those that wait for a person to sign in: that can take days, and nobody keeps a
// process for it. They outlive the turn, and the step is through only when the last of them is (gates.js stepWithoutTurn).
// So do the wakeup and the monitors the step has set to wait for something: "end your turn now" is what their tools say, and the turn they
// begin is one of the step. Only a persistent monitor is a standing watch that no step waits for (as in runs/background.js endingWork).
import * as store from "../store.js";
import { stopDynWorkflow } from "../dynworkflows/run.js";
import { backgroundWork } from "../runs/background.js";
import { coreOfLiving } from "../runs/agents.js";
import { depositHint } from "../runs/hints.js";
import { withdrawLogins } from "../runs/logins.js";
import { liveMonitors, stopMonitor } from "../runs/monitors.js";
import { stopWakeup, wakeupOf } from "../runs/wakeup.js";

/** What the step has set to be woken by: `{ wakeup, monitors }`. One from before the step is not its own. */
function wakesOfStep(chatId) {
  const since = store.openStepSince(chatId) || Infinity;
  return { wakeup: (wakeupOf(chatId)?.providedAt || 0) >= since, monitors: liveMonitors(chatId).filter((m) => !m.persistent && m.startedAt >= since) };
}

/**
 * → `{ logins, owed, alive }`: the open sign-ins of the step, the oldest first (its main agent's, its subagents', those of its dynamic
 * workflows) · is an answer still on its way to one of them · does anything of the step live without its turn, or will wake it.
 */
export function stepWork(chatId) {
  const work = backgroundWork(chatId), rows = work.filter((h) => h.step && !h.left), wakes = wakesOfStep(chatId);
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
    alive: rows.length > 0 || wakes.wakeup || wakes.monitors.length > 0,
  };
}

/**
 * Did an agent of the step end in the middle of its work when the server did, or a monitor it waited for, and the main agent has not read it
 * yet (the hints of runs/agent-restart.js and runs/monitors.js go with its next turn)? Then nobody has decided what becomes of that work.
 */
export function stepWorkLost(chatId) {
  const since = store.openStepSince(chatId), hints = since > 0 ? store.openHints(chatId) : [];
  if (hints.some((h) => h.source === "agent-orphaned") && store.subagentsOf(chatId).some((a) => a.state === "orphaned" && (a.begunAt || a.startedAt) >= since)) return true;
  const ended = hints.filter((h) => h.source === "monitor-orphaned");
  return ended.length > 0 && store.messagesOf(chatId, ["monitor"], { since }).some((m) => {
    try { const r = JSON.parse(m.text); return r.event === "started" && ended.some((h) => h.text.includes(`(${r.taskId},`)); } catch { return false; }
  });
}

/**
 * The step ends or halts: nobody of it waits any more, and its agents that outlived the turn stop, and so does a dynamic workflow all of
 * whose agents wait for a sign-in. Those of a running turn end with it; a workflow that works goes on, as after every turn that is stopped.
 * Its wakeup and monitors go too: they would wake whatever stands there then. The agent was promised to be woken, so its next turn hears of it.
 * `done`: the run came to its end by itself; an agent the server's end left behind (`left`) then goes on, as it held nobody.
 */
export function stopStep(chatId, { done = false } = {}) {
  withdrawLogins(chatId, "");
  const wakes = wakesOfStep(chatId);
  const gone = wakes.monitors.filter((m) => stopMonitor(chatId, m.taskId)).map((m) => `the monitor "${m.description}" (${m.taskId})`);
  if (wakes.wakeup && stopWakeup(chatId).cancelled) gone.unshift("your wakeup");
  if (gone.length) depositHint(chatId, `The workflow step in which you set it was ended or stopped before it came: ${gone.join(", ")}. Nothing of it will wake you any more.`, { source: "step-ended" });
  for (const h of backgroundWork(chatId)) {
    if (done && h.left) continue;
    if (h.step && h.kind === "dynworkflow" && h.waitsFor) stopDynWorkflow(chatId, h.runId, { from: "agent" });
    const core = h.step && h.kind === "agent" ? coreOfLiving(chatId, h.agentId) : null;
    if (core && !core.inTurn()) core.stop(h.agentId);
  }
}
