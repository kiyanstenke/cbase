// Wakes agents parked at a USAGE LIMIT before their reset, as soon as a newer measurement shows the limit free. Without it they
// wait for the clock alone: a limit that falls earlier (a redeemed reset, an account switch) left a dynamic workflow standing for
// hours on its last agent while the provider was free again.
//
// Applies to every agent that parks itself (runs/agents.js: subagents, workflow agents, outer-loop runs in the middle of a run).
// The credit gate has its own early wake (dynworkflows/gate-wakeup.js, outerloop/run.js wakeOuterLoopAtGate); the wait rows of
// the CHATS stay with their reset (runs/auto-continue.js gateRowFree).
//
// Called on the tick of the wait-row sweeper (server.js). Whether the limit is free answers runs/limit-gate.js
// limitFreeByMeasurement; it asks the provider at most once per span, and only while someone is parked there. An agent wakes early
// at most once per reset (providers/agent-runtime.js alarm).
import { parkedAtLimit } from "./agents.js";
import { limitFreeByMeasurement } from "./limit-gate.js";

let checking = null;

async function check() {
  let woken = 0;
  // One after the other: the first question fills the measurement in memory, the others read it.
  for (const p of parkedAtLimit()) {
    let free = false;
    try { free = await limitFreeByMeasurement(p); } catch { /* not readable: the reset stays */ }
    if (free && p.wake()) woken += 1;
  }
  if (woken) console.log(`[limit] free before the reset — ${woken} parked agent(s) continue`);
  return woken;
}

/** → Promise: how many parked agents were woken. A tick that meets a running check joins it. */
export function wakeParkedIfFree() {
  checking ??= check().finally(() => { checking = null; });
  return checking;
}
