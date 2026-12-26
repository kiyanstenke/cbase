// Reading a chat for a model: the SITUATION without a model, the RAW HISTORY filtered by roles and capped, one row made
// readable — ONE version for cbase_agents_list (view "chat", summary on request: communication/read.js, retrieval.js) and the
// outer loop (outerloop/analysis.js, input.js, run.js, track.js).

import { wallTimeText } from "../cron.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { openAskOf } from "../runs/ask.js";
import { running } from "../runs/state.js";
import { MESSAGE_OUT, sentCard } from "./sent-card.js";

const chatDisplayName = (chat) => (chat?.title || "Chat").trim();

// The roles each filter keeps. The summary on request runs through the app-agent key `channel_status` (communication/
// retrieval.js) — a stored settings key, kept as it is.
const CHAT_STATUS_CONVERSATION = ["user", "assistant", "ask", "ask_answer", "goal", "clear", "limit", "workflow", MESSAGE_OUT];
const CHAT_STATUS_ROLES = {
  messages: new Set(CHAT_STATUS_CONVERSATION),
  tools: new Set([...CHAT_STATUS_CONVERSATION, "tool", "tool_result", "thinking", "sub_text", "meta", "monitor", "capture"]),
  questions: new Set(["ask", "ask_answer"]),
};
const CHAT_STATUS_RAW_MAX = 30_000;
// Generous per row (a long answer of the agent IS the state); the total is held by the raw cap, not by the row.
const CHAT_STATUS_ROW_MAX = 8_000;
// Make a history row readable — the JSON roles carry an object in the text field.
function chatStatusRow(r, cap = CHAT_STATUS_ROW_MAX) {
  const raw = String(r.text || "");
  const short = (s) => (s.length > cap ? s.slice(0, cap) + " …[truncated]" : s);
  if (!["tool", "tool_result", "ask", "ask_answer", "capture", MESSAGE_OUT].includes(r.role)) return short(raw);
  let o;
  try { o = JSON.parse(raw); } catch { return short(raw); }
  if (r.role === "tool") return short([o?.name, o?.detail].filter(Boolean).join(": "));
  if (r.role === "tool_result") return short(typeof o?.result === "string" ? o.result : raw);
  if (r.role === MESSAGE_OUT) return short(`[message → ${o?.to?.name || o?.to?.chatId || ""}] ${String(o?.text || "")}`);
  if (r.role === "ask") {
    const questions = Array.isArray(o?.questions) ? o.questions : [];
    return short(questions.map((q) => [q.header ? `${q.header}: ` : "", q.question || "", Array.isArray(q.options) && q.options.length ? ` (${q.options.map((x) => x.label || x).join(" | ")})` : ""].join("")).join(" · ") || raw);
  }
  if (r.role === "ask_answer") {
    const responses = o?.answers && typeof o.answers === "object" ? Object.values(o.answers).map(String) : [];
    return short((responses.length ? responses.join(" · ") : String(o?.text || raw)));
  }
  return short(raw);
}
// From when counting and reading start: explicitly, otherwise the last message the two chats exchanged (a `message_out` row
// on either side, communication/target-chat.js), otherwise the start of the chat. `reader` is the chat that reads.
export function lastExchange(fromChat, toChatId) {
  let last = 0;
  for (const r of store.messagesOf(fromChat.id, [MESSAGE_OUT])) {
    const o = sentCard(r.text);
    if (o?.to?.chatId === toChatId && (r.ts || 0) > last) last = r.ts || 0;
  }
  return last;
}
function chatStatusSince(reader, chat, sinceRaw) {
  if (sinceRaw !== undefined && sinceRaw !== null && sinceRaw !== "") {
    // A wall time without a zone would be read in the zone of this process; the tool resolves it (mcp/lib.js parseSince).
    const text = String(sinceRaw).trim();
    const ms = /^\d+$/.test(text) ? Number(text) : /\d(?:z|[+-]\d{2}:?\d{2})$/i.test(text) && text.includes(":") ? Date.parse(text) : NaN;
    if (!Number.isFinite(ms)) throw new Error(T("since: not a point in time (epoch ms, or ISO with a time zone)"));
    return { since: ms, source: "detail" };
  }
  const last = Math.max(lastExchange(reader, chat.id), lastExchange(chat, reader.id));
  return last ? { since: last, source: "message" } : { since: chat.createdAt || 0, source: "chat_begin" };
}
function chatStatusSituation(chat, since, tz) {
  const history = store.messagesSince(chat.id, since);
  const isRunning = running.has(chat.id);
  const run = isRunning ? store.listActiveRuns().find((r) => r.chatId === chat.id) : null;
  const card = openAskOf(chat.id);
  const last = history.last || chat.createdAt;
  return {
    chatId: chat.id, title: chatDisplayName(chat), projectId: chat.projectId || null,
    running: isRunning, runSinceS: isRunning ? Math.max(0, Math.round((Date.now() - (run?.startedAt || Date.now())) / 1000)) : null,
    waitingQuestion: Boolean(card),
    ...(store.loginOpen(chat.id) ? { waitingSignIn: store.openLogins(chat.id).map((l) => l.origin) } : {}),
    card: card ? { requestId: card.requestId, questions: card.questions.map((q) => q?.question || q?.header || "").filter(Boolean) } : null,
    lastActivity: last ? wallTimeText(last, tz) : null,
    since: wallTimeText(since, tz),
    rows: history.rows, rowsTotal: store.messageStats(chat.id).total,
    // Archive: ONLY for archived chats — they are read-only. No agent message brings them back (communication/target-chat.js
    // refuses an archived target).
    ...(chat.archivedAt ? { archived: true } : {}),
  };
}
// The filtered history since `since`. Above the cap the NEWEST rows stay — and the truncation is attached as an object,
// not as cut-off JSON.
// `fromId`: the waterline of an outer-loop run — only rows with `messages.id > fromId` (timestamps are not unique per
// millisecond), plus still `ts ≥ since` (the first run reads from activation on). The response then also carries `untilId`:
// the highest id of the selection BEFORE the cap (otherwise `fromId`) — the waterline of the next run; what the cap dropped
// thereby counts as read (the hint says so). Without `fromId` nothing changes.
// `ofFront` (only the timeline agent, outerloop/input.js): above the cap the OLDEST rows stay, and `untilId` is the id of
// the last row SEEN — nothing drops silently, the rest lies above the waterline and is read in the next run. Every row then
// carries its `row` (messages.id, the same as in cbase_chat_analysis). `max` (only with `ofFront`, outerloop/track.js): a
// smaller cap for a shortened stretch; default CHAT_STATUS_RAW_MAX.
function chatStatusHistory(chat, since, filter, { fromId, ofFront = false, max = CHAT_STATUS_RAW_MAX } = {}) {
  if (ofFront) return chatStatusHistoryOfFront(chat, since, filter, { fromId, max });
  const keep = CHAT_STATUS_ROLES[filter] || CHAT_STATUS_ROLES.messages;
  const withWaterline = fromId !== undefined && fromId !== null;
  const start = Number(fromId) || 0;
  const raw = store.messagesOf(chat.id, [...keep], { since, after: withWaterline ? start : 0 });
  const until = withWaterline ? { untilId: raw.reduce((m, r) => Math.max(m, Number(r.id) || 0), start) } : {};
  const all = raw.map((r) => ({ role: r.role, at: r.ts, text: chatStatusRow(r) }));
  const weight = (z) => z.text.length + 24;
  if (all.reduce((n, z) => n + weight(z), 0) <= CHAT_STATUS_RAW_MAX) return { rows: all, truncated: null, ...until };
  const rows = [];
  let sum = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    if (sum + weight(all[i]) > CHAT_STATUS_RAW_MAX) break;
    rows.unshift(all[i]);
    sum += weight(all[i]);
  }
  // If not even the newest row fits, it stays — cut off, but there.
  if (!rows.length && all.length) {
    const z = all[all.length - 1];
    rows.push({ ...z, text: z.text.slice(0, CHAT_STATUS_RAW_MAX - 200) + " …[truncated]" });
  }
  return {
    rows,
    ...until,
    truncated: {
      from: all.length, on: rows.length,
      hint: T`Truncated: ${rows.length} of ${all.length} lines (cap ${CHAT_STATUS_RAW_MAX} chars) — the oldest are missing; narrow with since=.`,
    },
  };
}
// The stretch above `fromId` from the FRONT (oldest first) up to the cap; `untilId` = id of the last row taken. If not even
// the oldest row fits, it stands there cut off — it counts as seen anyway (otherwise the waterline would stay before it forever).
function chatStatusHistoryOfFront(chat, since, filter, { fromId, max = CHAT_STATUS_RAW_MAX } = {}) {
  const cap = Math.max(1, Math.min(CHAT_STATUS_RAW_MAX, Number(max) || CHAT_STATUS_RAW_MAX));
  const keep = CHAT_STATUS_ROLES[filter] || CHAT_STATUS_ROLES.messages;
  const start = Number(fromId) || 0;
  const raw = store.messagesOf(chat.id, [...keep], { since, after: start });
  const all = raw.map((r) => ({ role: r.role, at: r.ts, row: Number(r.id) || 0, text: chatStatusRow(r) }));
  const weight = (z) => z.text.length + 24;
  const rows = [];
  let sum = 0;
  for (const z of all) {
    if (sum + weight(z) > cap) break;
    rows.push(z);
    sum += weight(z);
  }
  if (!rows.length && all.length) rows.push({ ...all[0], text: all[0].text.slice(0, Math.max(200, cap - 200)) + " …[truncated]" });
  const untilId = rows.reduce((m, z) => Math.max(m, z.row), start);
  if (rows.length === all.length) return { rows, truncated: null, untilId };
  return {
    rows,
    untilId,
    truncated: {
      from: all.length, on: rows.length,
      hint: T`Truncated: ${rows.length} of ${all.length} lines (cap ${cap} chars) — the newer ones follow in the next run.`,
    },
  };
}

export { CHAT_STATUS_RAW_MAX, CHAT_STATUS_ROLES, chatStatusSituation, chatStatusSince, chatStatusHistory, chatStatusRow };
