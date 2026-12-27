// Is the agenda keeper not getting through on this chat? The person sees it at the agenda itself (web and iOS, one line): in the settings
// of the outer loop the same error stands behind two taps, and an agenda nobody brings up to date looks like one that is.
//
// Only what the keeper WANTED to do counts: switched off, without a model or not active on this chat is the person's own choice, no trouble.

import * as store from "../store.js";
import { activation } from "../outerloop/activation.js";

const REASON_MAX = 300;

/** → `{ state: "error"|"parked", since, reason }` or null. */
export function keeperTrouble(chat) {
  const agent = chat && store.outerLoopAgendaKeeper(chat.workspaceId);
  if (!agent || !activation(agent, chat).active) return null;
  const t = store.outerLoopTrouble(agent.id, chat.id);
  return t ? { state: t.state, since: t.since, reason: [...String(t.reason || "")].slice(0, REASON_MAX).join("") } : null;
}
