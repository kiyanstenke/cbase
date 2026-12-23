// The session of a chat whose turn is RUNNING, for whoever forks it (a human's fork, an agent's child chat, a subagent that
// inherits the context). The turn learns its session from the CLI's stdout, a fork asked for by the same turn arrives over HTTP:
// two ways into the event loop, and after a stall either can be read first. A fork that looks only at the row then starts without
// the conversation, and nothing says so.
//
//   sessionSettled(chatId)      do-run.js: the row now carries the turn's session — or the turn is over and brings none.
//   runningSession(chatId)      waits for exactly that, by event. → true: the row is as good as it gets (session, or no turn runs, or
//                               the memory before this turn: summary, a fork's source); false: a turn runs, the row carries no memory
//                               at all and none came within the limit — do not fork, say so (forkTooEarly).
import * as store from "../store.js";
import { T } from "../i18n.js";
import { running } from "./state.js";

const waiting = new Map(); // chatId → Set<fn>

export function sessionSettled(chatId) {
  for (const fn of [...(waiting.get(chatId) || [])]) fn();
}

// The CLI names its session right after its start, before the first model call. Tests set 0.
function waitMs() {
  const v = Number(process.env.CBASE_FORK_WAIT_MS || NaN);
  return Number.isFinite(v) && v >= 0 ? v : 10_000;
}

// A fork's own first turn still shows the SOURCE's session until the model has answered (do-run.js memoryElsewhere).
const settled = (chatId) => {
  const c = store.getChat(chatId);
  return !running.has(chatId) || Boolean(c?.claudeSessionId && !c.forkPending);
};

export async function runningSession(chatId) {
  if (!settled(chatId)) {
    await new Promise((resolve) => {
      let set = waiting.get(chatId);
      if (!set) waiting.set(chatId, (set = new Set()));
      const end = () => { clearTimeout(timer); set.delete(look); if (!set.size && waiting.get(chatId) === set) waiting.delete(chatId); resolve(); };
      const look = () => { if (settled(chatId)) end(); };
      const timer = setTimeout(end, waitMs());
      set.add(look);
    });
  }
  const c = store.getChat(chatId);
  return settled(chatId) || Boolean(c?.claudeSessionId || c?.contextSummary);
}

export const forkTooEarly = () => T("The running turn has not opened its session yet, so the fork would not know the conversation. Nothing was started — try again in a moment.");
