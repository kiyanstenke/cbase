// The sender's card of a message to another chat: ONE history row `message_out` in the SENDING chat, text = JSON
// `{ to: { chatId, name }, text, at }`, live as SSE `harness/message_out` with the same object as `card`. The recipient's
// side is the `<cbase-message …>` row (runs/message-marker.js). The clients render both with the agent message card
// (web components/chat/AgentMessageCard.tsx, iOS Chat/AgentMessageCard.swift). The row is no input: no provider reads it
// as a turn, it closes no question card and it is not a user message. A leaf: no domain import.

export const MESSAGE_OUT = "message_out";

/** The card of a stored `message_out` row — `null` if the text is no such object. */
export function sentCard(text) {
  let o;
  try { o = JSON.parse(String(text ?? "")); } catch { return null; }
  if (!o || typeof o !== "object" || !o.to || typeof o.to.chatId !== "string") return null;
  return { to: { chatId: o.to.chatId, name: String(o.to.name ?? "") }, text: String(o.text ?? ""), at: Number(o.at) || 0 };
}

/** The card for `target` with `text` at `at`. */
export const buildSentCard = (target, text, at = Date.now()) => ({ to: { chatId: target.id, name: (target.title || "Chat").trim() }, text: String(text), at });
