// Target `chat:<id>` of cbase_agent_send: a message straight into another chat — like Claude Code's SendMessage, without a
// connection object in between. Write permission "free" (the main agent of a coding chat, also the node agent of a graph
// child chat, sender.js); every other role 403.
//
//   target                     a coding chat of the same workspace the sender may read (visibility.js readableReason) —
//                              foreign workspace, special chat 403; unknown 404; the own chat 400; archived 409 (no agent
//                              brings a chat back from the archive, nothing waits in the background)
//   child chat of a graph run  open run: the node path (workflows/graph-message.js messageToNode — into the running node
//                              turn, otherwise earmarked for the next node, never a turn of its own); ended run 409;
//                              only the run's starting chat or a chat the node agent wrote to, every other one 403
//   text only                  `files` with entries ⇒ 400 (a path can stand in the text)
//   delivery                   runs/queue.js deliverUserPrompt with cause "message" and `toolLimit`: with Claude into the
//                              RUNNING turn at the next tool boundary, otherwise (Codex, loop engine) right after the turn;
//                              an idle chat starts a turn, a parked or locked one takes it when it goes on (the answer says so,
//                              delivery-answer.js). An open question or approval card does NOT hold it and the
//                              message never closes or answers one (runs/question-history.js closesCard). The one wait:
//                              a workflow chat at its gate (queue.js — the message comes after the human's answer).
//   sender's card              a `message_out` row in the SENDING chat (sent-card.js), live as harness/message_out.
// No loop brake: turn and token limits bound a back and forth, as in Claude Code. Within a tree of chats it is counted and noted
// (chats/tree-notice.js), never held. A message of the direct parent makes a child chat owe a result (chats/wake.js).

import * as store from "../store.js";
import { T } from "../i18n.js";
import { sse } from "../runtime/sse.js";
import { senderRefusal } from "../runs/machine-run.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { buildMessage } from "../runs/message-marker.js";
import { isChildChat } from "../chats/genus.js";
import { messageSent } from "../chats/wake.js";
import { nextWake, sameTree } from "../chats/tree-notice.js";
import { graphChildRun, graphResponseText, messageFrame, messageToNode } from "../workflows/graph-message.js";
import { writePermissionToChats } from "./sender.js";
import { readableReason } from "./visibility.js";
import { childChatEnd, runningNotMore } from "./child-chat-end.js";
import { MESSAGE_OUT, buildSentCard } from "./sent-card.js";
import { lastExchange } from "./chat-status.js";
import { deliveryAnswer } from "./delivery-answer.js";

const denied = (status, text) => ({ status, body: { ok: false, state: "denied", error: text, text } });
/** A chat on a machine of the person takes a word only from where the person allowed it (machines/place.js). → the answer, or null */
export function deniedThere(from, target) {
  const text = senderRefusal(from, target);
  return text ? { status: 403, body: { ...denied(403, text).body, code: "MACHINE_SENDER" } } : null;
}
const sent = (state, text) => ({ status: 200, body: { ok: true, state, text } });

/** The sender's card in its own history and live. */
function writeSentCard(from, target, text) {
  const card = buildSentCard(target, text);
  store.addMessage(from.id, MESSAGE_OUT, JSON.stringify(card), card.at);
  sse(from.id, { type: "harness", subtype: MESSAGE_OUT, card });
}

/** `from` is the sender's chat row, `role` its role (sender.js). → `{ status, body }`. */
export async function sendToChat({ from, role, chatId, text, files }) {
  if (writePermissionToChats(role) === "no") {
    return denied(403, T("rejected: this run does not write to other chats — cbase_agent_send only reaches your own subagents."));
  }
  if (Array.isArray(files) ? files.length : files !== undefined && files !== null) {
    return denied(400, T("rejected: a message to a chat carries text only — name a file's path in the text instead."));
  }
  const target = chatId ? store.getChat(String(chatId)) : null;
  if (!target) return denied(404, T("rejected: chat not found"));
  if (target.id === from.id) return denied(400, T("rejected: that is your own chat"));
  const content = String(text ?? "").trim();
  if (!content) return denied(400, T("message missing"));
  const block = buildMessage({ from: (from.title || "Chat").trim(), kind: "agent", address: `chat:${from.id}`, text: content });
  const prompt = `${messageFrame()}\n${block}`;

  // The child chat of a graph run is readable only through its run — but it can be written to: a reply to its node agent.
  // Only the chat that started the run, or one the node agent wrote to (a `message_out` row in the child chat), may reply;
  // any other chat gets the same 403 as an unreadable chat and learns nothing about the run.
  if (target.workspaceId === from.workspaceId && isChildChat(target)) {
    const start = store.graphStartOfChild(target.id);
    if (start?.chatId !== from.id && !lastExchange(target, from.id)) return denied(403, `rejected: ${readableReason(from, target) || "not readable"}`);
    if (target.archivedAt) return denied(409, T("rejected: the chat is archived — no agent brings it back"));
    const ended = childChatEnd(target.id);
    if (ended) return denied(409, runningNotMore(ended.workflowName));
    const row = graphChildRun(target.id);
    if (row) {
      const no = deniedThere(from, target);
      if (no) return no;
      const state = messageToNode(target, row, { prompt, display: block, source: "agent", ofChatId: from.id });
      writeSentCard(from, target, content);
      return sent(state, graphResponseText(state));
    }
  }
  const reason = readableReason(from, target);
  if (reason) return denied(403, `rejected: ${reason}`);
  if (target.archivedAt) return denied(409, T("rejected: the chat is archived — no agent brings it back"));
  const no = deniedThere(from, target);
  if (no) return no;

  // Between two chats of one tree the delivery is counted, and a long back and forth carries a sentence (chats/tree-notice.js).
  const wake = sameTree(from.id, target.id) ? nextWake(target.id) : null;
  const r = deliverUserPrompt(target, { prompt: wake?.sentence ? `${prompt}\n${wake.sentence}` : prompt, display: block, cause: "message", toolLimit: true });
  if (!r?.ok) {
    if (r?.archived || r?.onlyReadable) return denied(409, String(r.error || T("rejected: the chat accepts nothing")));
    return denied(400, String(r?.error || T("rejected: not delivered")));
  }
  wake?.count();
  messageSent(from.id, target);
  writeSentCard(from, target, content);
  const { state, text: waits } = deliveryAnswer(target.id, r);
  if (waits) return sent(state, waits);
  if (state === "after_turn") return sent(state, T("will be delivered right after its current turn"));
  return sent(state, r.injected ? T("delivered into its running turn") : T("delivered — the other chat reads it as a turn of its own"));
}
