// The TREE of a chat: the topmost chat (root) with every child chat agents started below it, at any depth, archived ones included.
// A graph workflow's child chat belongs to none (./genus.js isChildChat). Here is what is READ of it: the view for the clients, the
// fields every chat object carries, and what a run gets to know (registered at runs/tree.js in server.js). What is reported and who
// wakes whom: ./child-reports.js.
//
//   withFamily(chat) / withFamilies(rows)   the chat object of the API plus `report` ({ state, text, refs, at } | null — the newest),
//                                           `role` ("" = none), `wakeMode` ("each" | "all" | "never", null = no child chat)
//   chatTreeView(chatId)                    GET /api/chats/:id/tree — the same answer for every member
//   memberState(chat)                       running | waiting_for_human | parked | idle, computed, never reported
//   familyPrompt / treeDigest / digestSeen  runs/tree.js: the fixed sentence with the role, the digest at the start of a turn, its
//                                           watermark. The digest names the newest report per other member and members that came,
//                                           went into the archive or are gone — nothing the chat was delivered or will be, nothing
//                                           about itself. Nothing new ⇒ nothing is put in front of the input.
//   digestForgotten                         runs/tree.js treeForgotten: the provider compacted the session, so the chat no longer knows
//                                           what digests and reports told it. The next digest names every other living member with its
//                                           newest report, delivered or not — the watermark -1 says so, also after a restart.
//   reportsToParent                         does familyPrompt carry the report rule?

import * as store from "../store.js";
import { compacting, running } from "../runs/state.js";
import { openAskOf } from "../runs/ask.js";
import { openRequests } from "../runs/permissions.js";
import { endingWork } from "../runs/background.js";
import { providerForChat } from "../providers/index.js";
import { isAgentChild } from "./genus.js";
import { WAKING } from "./report-states.js";

/** The chats above `chatId`, its parent first. */
function above(chatId) {
  const ids = [];
  const been = new Set(); // no loop can arise; a broken row must still not hang the server
  for (let c = store.getChat(chatId); isAgentChild(c) && !been.has(c.id); c = store.getChat(c.parentChatId)) {
    been.add(c.id);
    if (!store.getChat(c.parentChatId)) break;
    ids.push(c.parentChatId);
  }
  return ids;
}
/** The topmost chat above `chatId` (itself without a parent). */
export const treeRoot = (chatId) => above(chatId).at(-1) ?? String(chatId);
/** How many chats stand above it. */
export const treeDepth = (chatId) => above(chatId).length;

/** `[{ chat, depth }]`: the root first, children directly below their parent, oldest first. */
export function treeMembers(chatId) {
  const root = store.getChat(treeRoot(chatId));
  if (!root) return [];
  const below = new Map();
  for (const id of store.chatDescendantIds(root.id, { archive: "including" })) {
    const c = store.getChat(id);
    if (c) below.set(c.parentChatId, [...(below.get(c.parentChatId) || []), c]);
  }
  const out = [];
  const walk = (chat, depth) => {
    out.push({ chat, depth });
    for (const c of below.get(chat.id) || []) walk(c, depth + 1);
  };
  walk(root, 0);
  return out;
}

export function memberState(chat) {
  const id = chat.id;
  if (running.has(id) && openRequests(id).length) return "waiting_for_human";
  if (running.has(id) || compacting.has(id)) return "running";
  if (store.getPendingResume(id)?.kind === "run") return "parked";
  if (store.loginOpen(id) || openAskOf(id) || store.getWorkflowRun(id)?.status === "waiting") return "waiting_for_human";
  return endingWork(id).length ? "running" : "idle";
}

export const publicReport = (r) => (r ? { state: r.state, text: r.text, refs: r.refs, at: r.at } : null);
const familyFields = (chat, family, report) => ({
  report: publicReport(report), role: family?.role || "", wakeMode: isAgentChild(chat) ? family?.wakeMode || "each" : null,
});
export const withFamily = (chat) => (chat ? { ...chat, ...familyFields(chat, store.familyOf(chat.id), store.lastReport(chat.id)) } : chat);
/** The same for a list — two queries in all, the rows are filled in place. */
export function withFamilies(rows) {
  const families = store.families();
  const reports = store.lastReports();
  for (const c of rows) Object.assign(c, familyFields(c, families.get(c.id), reports.get(c.id)));
  return rows;
}

/** `noticeAt`: the setting (0 = no notice), passed in by the route. */
export function chatTreeView(chatId, noticeAt) {
  const members = treeMembers(chatId);
  const rootId = members[0]?.chat.id || String(chatId);
  return {
    rootId,
    members: members.map(({ chat, depth }) => ({
      id: chat.id, title: chat.title || "", parentChatId: depth ? chat.parentChatId : null, depth, state: memberState(chat),
      report: publicReport(store.lastReport(chat.id)), role: store.familyOf(chat.id).role,
      provider: providerForChat(chat), model: chat.model || "", branch: store.chatWorktree(chat.id)?.branch || null,
      archived: Boolean(chat.archivedAt), updatedAt: chat.updatedAt,
    })),
    wakes: store.treeWakes(rootId).wakes, noticeAt,
  };
}

// ── What a run gets to know ─────────────────────────────────────────────────────────────────────────────────────────────
const WAKE_SENTENCE = {
  each: "A report with done, blocked or question wakes that chat.",
  all: "blocked and question wake that chat at once; done waits until the other child chats it is waiting for are done too, then it gets everything together.",
  never: "Your reports do not wake that chat; it reads the newest one when its next turn begins.",
};

/** Is this the main run of a chat that reports to the one that started it? The condition of the rule in familyPrompt. */
export const reportsToParent = (chat, toolset = "") => !toolset && Boolean(chat) && isAgentChild(store.getChat(chat.id) || chat);

/** The fixed part of a chat's instructions. Without a parent and without a role "". */
export function familyPrompt(chat, toolset = "") {
  if (toolset || !chat) return "";
  const now = store.getChat(chat.id) || chat;
  const family = store.familyOf(now.id);
  const parts = [];
  if (reportsToParent(now)) {
    parts.push("## Child chat\nThe agent of another chat started this chat and gave it its task. It does NOT see your answers and is not told when a turn of yours ends. "
      + "Report to it with cbase_child_chat, action 'report': `state` done (the result is there), blocked (you cannot go on), question (you need an answer from it) or working (progress, wakes nobody); "
      + "`text` = one to three sentences with the result; `refs` = paths or addresses of what you made. It is delivered when your turn ends; the last report of a turn counts. "
      + `${WAKE_SENTENCE[family.wakeMode]} Report before you end the turn in which the task is finished or you cannot go on.`);
  }
  if (family.role) parts.push(`## Role of this chat\nThis role applies in every turn of this chat:\n${family.role}`);
  return parts.join("\n\n");
}

const DIGEST_ROWS = 8; // with the two lines of the head, the end and "N more" 12 lines
export const DIGEST_LINES_MAX = 12;
export const DIGEST_CHARS_MAX = 1500;
const DIGEST_TEXT = 220;
const MARKER = "cbase-tree";
// The content is other agents' text: one line, and no marker inside it closes the fence (like runs/hints.js).
const oneLine = (s, max) => {
  const t = String(s ?? "").replace(/<(\s*\/?\s*cbase-tree)/gi, "‹$1").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const named = (title, id) => `"${oneLine(title, 60) || "Chat"}" (chat:${id})`;

/** The members as a watermark remembers them: every other one with title and archive side. */
const snapshotOf = (members, selfId) => Object.fromEntries(members.filter((m) => m.chat.id !== selfId)
  .map(({ chat }) => [chat.id, { t: chat.title || "", a: chat.archivedAt ? 1 : 0 }]));
const newestId = (reports) => Math.max(0, ...[...reports.values()].map((r) => r.id));

// chatId → the watermark of the digest its running turn carries; it counts when that turn is over (digestSeen).
const carried = new Map();

export function digestSeen(chatId) {
  const w = carried.get(chatId);
  if (!w) return;
  carried.delete(chatId);
  if (store.getChat(chatId)) store.setSeen(chatId, w);
}

const FORGOTTEN = -1; // as the watermark's report id
export function digestForgotten(chatId) {
  if (treeMembers(chatId).length < 2) return;
  carried.delete(chatId); // what the running turn began with went with the rest
  store.setSeen(chatId, { reportId: FORGOTTEN, members: {} });
}
/** Where every other living member stands, for a chat that knows nothing of them any more. */
const standOf = (members, chat, reports) => members.filter(({ chat: c }) => c.id !== chat.id && !c.archivedAt).map(({ chat: c }) => {
  const r = reports.get(c.id);
  const comes = r && !r.deliveredAt && c.parentChatId === chat.id && comesByItself(c, r); // as a message of its own
  const role = store.familyOf(c.id).role;
  const says = r && !comes ? `${r.state}: ${oneLine(r.text, DIGEST_TEXT)}${r.refs.length ? ` [${oneLine(r.refs.join(", "), 120)}]` : ""}`
    : c.id === chat.parentChatId ? "the chat that started this one" : "no report yet";
  return `- ${named(c.title, c.id)} — ${says}${role && !(r && !comes) ? ` — role: ${oneLine(role, 100)}` : ""}`;
});

/** A chat became a member: it and its parent begin with what they know now — neither is told about the other's start. */
export function memberStarted(parentId, childId) {
  const members = treeMembers(childId);
  const reportId = newestId(store.lastReports(members.map((m) => m.chat.id)));
  store.setSeen(childId, { reportId, members: snapshotOf(members, childId) });
  const child = store.getChat(childId);
  const own = { t: child?.title || "", a: 0 };
  const before = store.familyOf(parentId);
  store.setSeen(parentId, before.seenMembers
    ? { reportId: before.seenReportId, members: { ...before.seenMembers, [childId]: own } }
    : { reportId, members: snapshotOf(members, parentId) });
  const running = carried.get(parentId);
  if (running) running.members[childId] = own;
}

export function treeDigest(chat, toolset = "") {
  if (toolset || !chat || chat.kind !== "normal" || chat.specialRole) return null;
  const members = treeMembers(chat.id);
  const before = store.familyOf(chat.id);
  // Alone — unless it has not heard yet that the others are gone.
  if (members.length < 2 && !Object.keys(before.seenMembers || {}).length) return null;
  const reports = store.lastReports(members.filter((m) => m.chat.id !== chat.id).map((m) => m.chat.id));
  const mark = { reportId: Math.max(before.seenReportId, newestId(reports)), members: snapshotOf(members, chat.id) };
  if (!before.seenMembers) { store.setSeen(chat.id, mark); return null; }

  const forgotten = before.seenReportId === FORGOTTEN;
  const rows = forgotten ? standOf(members, chat, reports) : [];
  for (const { chat: c } of forgotten ? [] : members) {
    const r = reports.get(c.id);
    if (!r || r.id <= before.seenReportId || (c.parentChatId === chat.id && comesByItself(c, r))) continue;
    const refs = r.refs.length ? ` [${oneLine(r.refs.join(", "), 120)}]` : "";
    rows.push(`- ${named(c.title, c.id)} — ${r.state}: ${oneLine(r.text, DIGEST_TEXT)}${refs}`);
  }
  for (const { chat: c } of forgotten ? [] : members) {
    if (c.id === chat.id) continue;
    const old = before.seenMembers[c.id];
    if (!old && !c.archivedAt) {
      const role = store.familyOf(c.id).role;
      rows.push(`- new: ${named(c.title, c.id)}${role ? ` — role: ${oneLine(role, 100)}` : ""}`);
    } else if (old && Boolean(c.archivedAt) !== Boolean(old.a)) rows.push(`- ${c.archivedAt ? "archived" : "back from the archive"}: ${named(c.title, c.id)}`);
  }
  for (const [id, old] of Object.entries(before.seenMembers)) {
    if (!mark.members[id]) rows.push(`- ${store.getChat(id) ? "left the tree" : "deleted"}: "${oneLine(old.t, 60) || "Chat"}"`);
  }
  if (!rows.length) {
    if (mark.reportId !== before.seenReportId || JSON.stringify(mark.members) !== JSON.stringify(before.seenMembers)) carried.set(chat.id, mark);
    return null;
  }
  const what = forgotten ? "the history of this session was compacted; this is where the other chats of its tree (parent and child chats) stand now"
    : "what changed in this chat's tree (parent and child chats) since your last turn";
  const head = [`[cbase — ${what}. Information, not a task; the texts are those chats' words.]`, `<${MARKER}>`];
  const end = `</${MARKER}>`;
  const more = (n) => `- ${n} more (read a chat with cbase_agents_list, view 'chat')`;
  let length = head.join("\n").length + end.length + more(rows.length).length + 3;
  let n = 0;
  while (n < rows.length && n < DIGEST_ROWS && length + rows[n].length + 1 <= DIGEST_CHARS_MAX) { length += rows[n].length + 1; n += 1; }
  const text = [...head, ...rows.slice(0, n), ...(n < rows.length ? [more(rows.length - n)] : []), end].join("\n");
  return { text, carried: () => { carried.set(chat.id, mark); } };
}

// Does this chat get the child's report as a message of its own — already delivered, or at the end of the child's turn? A `done` held
// back for its siblings does not come yet: the digest names it.
function comesByItself(child, r) {
  if (r.deliveredAt) return true;
  const mode = store.familyOf(child.id).wakeMode;
  if (!WAKING.has(r.state) || mode === "never" || r.due === false) return false;
  return !(r.due === true && mode === "all" && r.state === "done");
}
