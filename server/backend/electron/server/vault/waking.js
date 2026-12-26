// Telling an agent that its sign-in is over, once it is no longer in its call. Everybody waits without a process: the main agent has
// ended its turn, a subagent and a workflow agent are parked (providers/agent-runtime.js park, reason "login"), a graph step is held
// (workflows/gates.js, pending "agent_login"). Registered in server.js as `setLoginWake`.
import * as store from "../store.js";
import { depositHint } from "../runs/hints.js";
import { deliverUserPrompt, withdrawQueued } from "../runs/queue.js";
import { parkedGoesOn } from "../providers/agent-image.js";
import { coreOfLiving } from "../runs/agents.js";
import { loginAnswered } from "../workflows/gates.js";
import { withdrawLogins } from "./requests.js";

/** After a restart a parked agent is picked up by a hook, one of a workflow (`interrupted` until then) when its script has come to it again. */
const comesBack = (row) => (row.dynRun ? ["running", "interrupted"].includes(store.readDynRun(row.dynRun)?.status) : parkedGoesOn(store.subagentHeader(row.chatId, row.agentId)));

/** → whether it reached somebody. A throw leaves the answer owed (it is tried again after the next start). */
export async function wakeLogin(row, text) {
  const chat = store.getChat(row.chatId);
  if (!chat) return false;
  // Its core delivers it: into the running turn, or as the input it resumes with. One that no longer lives has nobody to tell.
  if (row.agentId) {
    const core = coreOfLiving(row.chatId, row.agentId);
    if (!core && comesBack(row)) throw new Error("its agent is not back yet"); // stays owed: told when it is picked up (runs/agents.js pickUpParked)
    loginAnswered(chat, row); // the held step runs on, with this agent
    return Boolean(await core?.answer(row.agentId, text));
  }
  loginAnswered(chat, row); // before the delivery, which would wait behind a held step
  // Silent: the card shows what happened, a line of its own would say it twice.
  const r = deliverUserPrompt(store.getChat(row.chatId), { prompt: text, display: text, cause: "login", silent: true });
  if (r?.ok) return true;
  if (r?.onlyReadable || r?.archived) return false;
  throw new Error(r?.error || "not delivered");
}

/**
 * Nobody waits any more (runs/logins.js). An answer that stands in the queue for the main agent would begin the work that was just stopped:
 * it learns it from a silent hint in its next turn instead, whatever that begins with.
 */
export function endLoginWait(chatId, agentId = null) {
  if (agentId === "") for (const text of withdrawQueued(chatId, "login")) depositHint(chatId, text, { source: "login" });
  return withdrawLogins(chatId, agentId);
}

/** Does the agent a request waits for still exist after a restart? A parked one was picked up, a workflow goes on by its journal. */
export const loginAgentAlive = (row) => (row.dynRun
  ? store.dynRunsOpen(row.chatId).some((run) => run.runId === row.dynRun)
  : Boolean(coreOfLiving(row.chatId, row.agentId)));
