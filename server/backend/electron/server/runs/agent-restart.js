// The subagents after a restart: who is orphaned, who is picked up again. The owner of the running ones is agents.js.
import * as store from "../store.js";
import { parkedGoesOn } from "../providers/agent-image.js";
import { subscriptionBooking, meteredBooking } from "../providers/connectors/consumption.js";
import { connectionsWithoutTurn, coreWithAgent } from "./agents.js";
import { depositHint } from "./hints.js";
import { managerLocked } from "./manager-lock.js";

// A subagent still recorded as running (or parked) when the server starts was running when the last server run ended
// — crash, swap with --force or an orderly end (see agentsAtServerEnd). Unlike a dynamic workflow it is NOT continued:
// it becomes "orphaned", and its chat learns it as a silent hint (runs/hints.js) in the next turn — no turn, no queue
// entry. The main agent decides whether to continue it via cbase_agent_send (fromInventory). The marking is
// conditional (only running ⇒ orphaned): a second restart reports none twice. Registered as the restart hook in
// server.js — a throw is a [hooks] line there.
export const orphanedText = (a) => `orphaned: ${a.agentId} — The subagent "${a.name || a.description || a.agentId}" (${a.provider}`
  + `${a.model ? `/${a.model}` : ""}) was still running when cbase restarted and was ended in the middle of its work. It is`
  + ` not continued on its own. If the subtask is still needed, cbase_agent_send with agentId "${a.agentId}"`
  + " continues it with its previous context — its report then arrives as a system message under the same agentId. What it"
  + " had until the restart is in its output file.";

//
// A PARKED one with a stored continuation time is NOT orphaned: it is picked up from the records in a core without a
// turn (connectionsWithoutTurn().openCore, one per chat) and keeps parking there — it counts as open background work as before, and
// its wakeup continues it (immediately if the time has passed). A parked one WITHOUT a continuation time cannot be
// guessed (unless it waits for a sign-in, `parkReason`: that has none): it is reported as orphaned, as is every one whose pick-up fails.
//
// Then the deferred verdicts: a chat whose last turn ended with open background work has none after the restart
// (orphaned means ended) — its verdict comes now, exactly once.
//
// The subagent of a MANAGER chat (runs/manager-lock.js) is LEFT as it is: not picked up (its core would run past the
// lock with the run-kind default — `bypassPermissions`, full catalog), not orphaned, no hint. The idle gate does not count one left standing: `agents`/`busy` of /api/runs/active
// read only LIVE cores, never the records.
function parkedPickUp(a, cores) {
  const { openCore } = connectionsWithoutTurn();
  if (!parkedGoesOn(a) || !openCore) return false;
  const chat = store.getChat(a.chatId);
  if (!chat || managerLocked(chat)) return false;
  try {
    let core = cores.get(a.chatId);
    if (!core) {
      core = openCore(a.chatId);
      if (!core) return false;
      cores.set(a.chatId, core);
    }
    const image = store.readSubagent(a.chatId, a.agentId) || a;
    return core.pickUpParked(image).status === "parked";
  } catch (e) {
    console.error(`[agent] parked subagent ${a.agentId} not picked up again:`, e?.message || e);
    return false;
  }
}

// The not yet booked consumption of a PARKED one that is not picked up again: its last turn ended at the limit, a
// parked one is booked only at its end (agent-runtime.js deposit image `open`) — orphaned it has none any more, and
// runs/lateBooking.js skips parked ones because their rest is in the image. Without this booking the turn before
// parking would be missing forever. An orderly server end has booked it already and taken `open` out of the image
// (bookConsumption) — then there is nothing left here. Exactly once: only if orphaning succeeded (conditional), and an orphaned image
// carries its `open` into no continuation. The same shape as bookConsumption in the core.
function bookOpenImage(a) {
  const u = a?.open;
  if (!u || typeof u !== "object") return false;
  if (!u.input && !u.output && !u.cached && !(Array.isArray(u.generations) && u.generations.length)) return false;
  const metered = a.billing === "metered";
  store.addUsageEvent({
    chatId: a.chatId, runId: "", step: 0, agentId: a.agentId, provider: a.provider, account: a.account || "", model: a.model || "",
    ...(metered ? meteredBooking(u) : subscriptionBooking(u)), kind: "sub", secs: 0, upstream: metered ? u.upstream || "" : "",
  });
  return true;
}

export function reportOrphaned() {
  let n = 0;
  let parked = 0;
  const cores = new Map(); // chatId → core without a turn of this restart
  const chats = new Set();
  for (const a of store.runningSubagents()) {
    // If it lives in THIS process, it is not orphaned (never in production: a restart is a new process).
    if (coreWithAgent(a.chatId, a.agentId)?.alive(a.agentId)) continue;
    if (managerLocked(store.getChat(a.chatId))) continue; // stays untouched (see above)
    if (parkedPickUp(a, cores)) { parked++; continue; }
    if (!store.orphanSubagent(a.chatId, a.agentId)) continue;
    if (a.state === "parked") {
      try { bookOpenImage(a); } catch (e) { console.error(`[agent] consumption of the parked ${a.agentId} not booked:`, e?.message || e); }
    }
    n++;
    if (!store.getChat(a.chatId)) continue; // a chat deleted past the closing path gets no hint
    depositHint(a.chatId, orphanedText(a), { source: "agent-orphaned" });
    chats.add(a.chatId);
  }
  if (n) console.log(`[agent] ${n} orphaned subagent(s) reported after the restart`);
  if (parked) console.log(`[agent] ${parked} parked subagent(s) picked up again after the restart`);
  const { catchUp } = connectionsWithoutTurn();
  if (catchUp) {
    for (const chatId of chats) {
      try { catchUp(chatId); } catch (e) { console.error("[agent] deferred verdict not caught up:", chatId, e?.message || e); }
    }
  }
  return n;
}
