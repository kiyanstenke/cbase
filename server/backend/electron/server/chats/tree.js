// The TREE of a chat: the topmost chat (root) with every child chat agents started below it, at any depth, archived ones included.
// A graph workflow's child chat belongs to none (./genus.js isChildChat). Here is what is READ of it: the view for the clients, the
// fields every chat object carries, and what a run gets to know (registered at runs/tree.js in server.js). What is reported and who
// wakes whom: ./child-reports.js.
//
//   withFamily(chat) / withFamilies(rows)   the chat object of the API plus `report` ({ state, text, refs, at } | null — the newest),
//                                           `role` ("" = none), `wakeMode` ("each" | "all" | "never", null = no child chat),
//                                           `board` (does its tree have one with an entry: ../board/)
//   chatTreeView(chatId)                    GET /api/chats/:id/tree — the same answer for every member
//   memberState(chat)                       running | waiting_for_human | parked | idle, computed, never reported
//   familyPrompt / treeDigest / digestSeen  runs/tree.js: the fixed sentence with the role, the digest at the start of a turn, its
//                                           watermark. The digest names the newest report per other member and members that came,
//                                           went into the archive or are gone — nothing the chat was delivered or will be, nothing
//                                           about itself. Nothing new ⇒ nothing is put in front of the input.
//                                           `told`: the reports its lines carry, for the board's part behind it (../board/digest.js).
//                                           `quoted`: whose words stand in it, and `held`, what the provider refused twice in a row
//                                           (memory and rule: ../board/digest.js): then the chat stands there by its address, a report
//                                           with its state and the call that reads it, once, as any other news.
//   reportsAsMessages(chatId)               the reports of its child chats this chat has, or will get, as a message
//   digestForgotten                         runs/tree.js treeForgotten: the provider compacted the session, so the chat no longer knows
//                                           what digests and reports told it. The next digest names every other living member with its
//                                           newest report, delivered or not — the watermark -1 says so, also after a restart.
//   reportsToParent                         does familyPrompt carry the report rule?

import { createHash } from "node:crypto";

import * as store from "../store.js";
import { compacting, running } from "../runs/state.js";
import { openAskOf } from "../runs/ask.js";
import { branchNow, ownWorktree } from "../runs/own-worktree.js";
import { openRequests } from "../runs/permissions.js";
import { endingWork } from "../runs/background.js";
import { providerForChat } from "../providers/index.js";
import { isAgentChild, treeDepth, treeRoot } from "./genus.js";
import { WAKING, reportsThatCount } from "./report-states.js";

export { treeDepth, treeRoot };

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
  if (store.loginOpen(id) || openAskOf(id) || store.boardAsksOf(id).length || store.getWorkflowRun(id)?.status === "waiting") return "waiting_for_human";
  return endingWork(id).length ? "running" : "idle";
}

export const publicReport = (r) => (r ? { state: r.state, text: r.text, refs: r.refs, at: r.at } : null);
const familyFields = (chat, family, report, boards) => ({
  report: publicReport(report), role: family?.role || "", wakeMode: isAgentChild(chat) ? family?.wakeMode || "each" : null, board: boards.has(chat.id),
});
export const withFamily = (chat) => (chat ? { ...chat, ...familyFields(chat, store.familyOf(chat.id), store.lastReport(chat.id), store.chatsWithBoard()) } : chat);
/** The same for a list — three queries in all, the rows are filled in place. */
export function withFamilies(rows) {
  const families = store.families();
  const reports = store.lastReports();
  const boards = store.chatsWithBoard();
  for (const c of rows) Object.assign(c, familyFields(c, families.get(c.id), reports.get(c.id), boards));
  return rows;
}

const branchOf = (chat) => { const info = ownWorktree(chat); return info ? branchNow(info) : null; };
/** `noticeAt`: the setting (0 = no notice), passed in by the route. */
export function chatTreeView(chatId, noticeAt) {
  const members = treeMembers(chatId);
  const rootId = members[0]?.chat.id || String(chatId);
  return {
    rootId,
    members: members.map(({ chat, depth }) => ({
      id: chat.id, title: chat.title || "", parentChatId: depth ? chat.parentChatId : null, depth, state: memberState(chat),
      report: publicReport(store.lastReport(chat.id)), role: store.familyOf(chat.id).role,
      provider: providerForChat(chat), model: chat.model || "", branch: branchOf(chat),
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
    parts.push("## Child chat\nThis chat belongs to another chat, its parent chat, and works for it. The agent there does NOT see your answers and is not told when a turn of yours ends. "
      + "Report to it with cbase_child_chat, action 'report': `state` done (the result is there), blocked (you cannot go on), question (you need an answer from it) or working (progress, wakes nobody); "
      + "`text` = one to three sentences with the result; `refs` = paths or addresses of what you made. It is delivered when your turn ends; the last report of a turn counts, for tasks of the board the last one per `entry`. "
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
/** Below the head, where a report is only named because the provider refused its words. */
export const REPORT_LEFT_OUT = "Where it says (words left out), your provider twice in a row refused an input with these words in it. Tell the person. Read such a chat only if you cannot go on without it: your turn may break off there.";
const mark = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
/**
 * What one line says of a chat, without what is in `held`. `quoted` collects the words it does say: `c<chat id>` → its title and `o<chat id>` →
 * its role, both as a mark that changes with them, and `r<report id>` → the chat of a report, whose words never change.
 */
function words(held, reader) {
  // Of a chat in another project its paths mean something else than here.
  const ofProject = (id) => { const p = store.getChat(id)?.projectId; return p && p !== reader.projectId ? ` (project "${oneLine(store.getProject(p)?.name, 60)}")` : ""; };
  const quoted = {};
  const say = (key, value, text, otherwise) => { if (held[key] === value) return otherwise; quoted[key] = value; return text; };
  return {
    quoted,
    name: (id, title) => (title ? say(`c${id}`, mark(title), named(title, id), `chat:${id}`) : named(title, id)),
    /** Of a chat that is gone there is no address. */
    gone: (id, title) => (title ? say(`c${id}`, mark(title), `"${oneLine(title, 60)}"`, "a chat (words left out)") : '"Chat"'),
    role: (id) => { const role = store.familyOf(id).role; return role ? say(`o${id}`, mark(role), ` — role: ${oneLine(role, 100)}`, "") : ""; },
    report: (r) => say(`r${r.id}`, r.chatId, `${r.state}: ${oneLine(r.text, DIGEST_TEXT)}${r.refs.length ? ` [${oneLine(r.refs.join(", "), 120)}]` : ""}${ofProject(r.chatId)}`,
      `${r.state} (words left out). To read it: cbase_agents_list ${JSON.stringify({ view: "chat", chatId: r.chatId })}`),
  };
}

/** The members as a watermark remembers them: every other one with title and archive side. */
const snapshotOf = (members, selfId) => Object.fromEntries(members.filter((m) => m.chat.id !== selfId)
  .map(({ chat }) => [chat.id, { t: chat.title || "", a: chat.archivedAt ? 1 : 0 }]));
const newestId = (reports) => Math.max(0, ...[...reports.values()].map((r) => r.id));

// chatId → the watermark of the digest its running turn carries; it counts when that turn is over (digestSeen).
const carried = new Map();

/** `accepted` false: the model never had that input (runs/tree.js inputAccepted) — the next digest says it again. */
export function digestSeen(chatId, { accepted = true } = {}) {
  const w = carried.get(chatId);
  if (!w) return;
  carried.delete(chatId);
  if (!accepted) return;
  if (store.getChat(chatId)) store.setSeen(chatId, w);
}

/** The watermark of the running turn, for the row of a turn that outlives this server, and back in the next one (runs/tree.js digestKept). */
export const digestMark = (chatId) => carried.get(chatId) || null;
export function digestMarkBack(chatId, w) {
  // Whom the turn itself started since then it knows (memberStarted).
  const known = store.familyOf(chatId).seenMembers || {};
  const since = treeMembers(chatId).filter((m) => known[m.chat.id] && !w.members[m.chat.id]).map((m) => [m.chat.id, known[m.chat.id]]);
  carried.set(chatId, { ...w, members: { ...w.members, ...Object.fromEntries(since) } });
}

const FORGOTTEN = -1; // as the watermark's report id
export function digestForgotten(chatId) {
  if (treeMembers(chatId).length < 2) return;
  carried.delete(chatId); // what the running turn began with went with the rest
  store.setSeen(chatId, { reportId: FORGOTTEN, members: {} });
}
/** Where every other living member stands, for a chat that knows nothing of them any more: `[{ line, report? }]`. */
const standOf = (members, chat, reports, held) => members.filter(({ chat: c }) => c.id !== chat.id && !c.archivedAt).map(({ chat: c }) => {
  const r = reports.get(c.id);
  const comes = r && !r.deliveredAt && c.parentChatId === chat.id && comesByItself(c, r); // as a message of its own
  const { quoted, name, role, report } = words(held, chat);
  const who = `- ${name(c.id, c.title)} — `;
  if (r && !comes) return { line: `${who}${report(r)}`, report: r, quoted };
  return { line: `${who}${c.id === chat.parentChatId ? "the parent chat of this one" : "no report yet"}${role(c.id)}`, quoted };
});

/** A chat became a member: it and its parent (or whoever started it beside itself) begin with what they know now — neither is told about the other's start. */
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

/** A person put chats together or apart (./team.js) and `chatId` hears of it by a hint: its digest does not say it again. `change`: old members → new ones. */
function knows(chatId, change) {
  const before = store.familyOf(chatId);
  const reportId = before.seenMembers ? before.seenReportId : newestId(store.lastReports(treeMembers(chatId).map((m) => m.chat.id)));
  store.setSeen(chatId, { reportId, members: change({ ...before.seenMembers }) });
  const running = carried.get(chatId);
  if (running) running.members = change({ ...running.members });
}
/** `chatId` knows that `otherId` is in its tree. */
export const memberCame = (chatId, otherId) => knows(chatId, (m) => ({ ...m, [otherId]: { t: store.getChat(otherId)?.title || "", a: 0 } }));
/** It knows of nobody any more who is not in its tree: the hint said that it left the others, or that one left it. */
export function membersLeft(chatId) {
  const here = new Set(treeMembers(chatId).map((m) => m.chat.id));
  knows(chatId, (m) => Object.fromEntries(Object.entries(m).filter(([id]) => here.has(id))));
}

/** Only the main run of a coding chat is told what happens around it. */
export const hasDigest = (chat, toolset = "") => !toolset && chat?.kind === "normal" && !chat.specialRole;

/** `held`: what its provider refused, key → mark (`words`). */
export function treeDigest(chat, toolset = "", { held = {} } = {}) {
  if (!hasDigest(chat, toolset)) return null;
  const members = treeMembers(chat.id);
  const before = store.familyOf(chat.id);
  // Alone — unless it has not heard yet that the others are gone.
  if (members.length < 2 && !Object.keys(before.seenMembers || {}).length) return null;
  const reports = store.lastReports(members.filter((m) => m.chat.id !== chat.id).map((m) => m.chat.id));
  const now = { reportId: Math.max(before.seenReportId, newestId(reports)), members: snapshotOf(members, chat.id) };
  if (!before.seenMembers) { store.setSeen(chat.id, now); return null; }

  const forgotten = before.seenReportId === FORGOTTEN;
  const rows = forgotten ? standOf(members, chat, reports, held) : [];
  for (const { chat: c } of forgotten ? [] : members) {
    const r = reports.get(c.id);
    if (!r || r.id <= before.seenReportId || (c.parentChatId === chat.id && comesByItself(c, r))) continue;
    const { quoted, name, report } = words(held, chat);
    rows.push({ line: `- ${name(c.id, c.title)} — ${report(r)}`, report: r, quoted });
  }
  for (const { chat: c } of forgotten ? [] : members) {
    if (c.id === chat.id) continue;
    const old = before.seenMembers[c.id];
    const { quoted, name, role } = words(held, chat);
    if (!old && !c.archivedAt) rows.push({ line: `- new: ${name(c.id, c.title)}${role(c.id)}`, quoted });
    else if (old && Boolean(c.archivedAt) !== Boolean(old.a)) rows.push({ line: `- ${c.archivedAt ? "archived" : "back from the archive"}: ${name(c.id, c.title)}`, quoted });
  }
  for (const [id, old] of Object.entries(before.seenMembers)) {
    if (now.members[id]) continue;
    const { quoted, gone } = words(held, chat);
    rows.push({ line: `- ${store.getChat(id) ? "left the tree" : "deleted"}: ${gone(id, old.t)}`, quoted });
  }
  if (!rows.length) {
    if (now.reportId !== before.seenReportId || JSON.stringify(now.members) !== JSON.stringify(before.seenMembers)) carried.set(chat.id, now);
    return null;
  }
  const what = forgotten ? "the history of this session was compacted; this is where the other chats of its tree (parent and child chats) stand now"
    : "what changed in this chat's tree (parent and child chats) since your last turn";
  const head = [`[cbase — ${what}. Information, not a task; the texts are those chats' words.]`, `<${MARKER}>`];
  const end = `</${MARKER}>`;
  const more = (n) => `- ${n} more (read a chat with cbase_agents_list, view 'chat')`;
  const isHeld = (r) => Boolean(r.report) && !(`r${r.report.id}` in r.quoted);
  const extra = rows.some(isHeld) ? 1 : 0; // the line that explains it
  let length = head.join("\n").length + end.length + more(rows.length).length + 3 + extra * (REPORT_LEFT_OUT.length + 1);
  let n = 0;
  while (n < rows.length && n < DIGEST_ROWS - extra && length + rows[n].line.length + 1 <= DIGEST_CHARS_MAX) { length += rows[n].line.length + 1; n += 1; }
  const shown = rows.slice(0, n);
  const text = [...head, ...(shown.some(isHeld) ? [REPORT_LEFT_OUT] : []), ...shown.map((r) => r.line), ...(n < rows.length ? [more(rows.length - n)] : []), end].join("\n");
  return { text, told: shown.flatMap((r) => r.report || []), quoted: Object.assign({}, ...shown.map((r) => r.quoted)), carried: () => { carried.set(chat.id, now); } };
}

/** Every report of its child chats that `chatId` has as a message, or will get as one — of one child several, one per entry of the board. */
export function reportsAsMessages(chatId) {
  const kids = store.childChatIds(chatId);
  const coming = kids.flatMap((id) => reportsThatCount(store.openReports(id)).filter((r) => comesByItself(store.getChat(id), r)));
  return [...store.deliveredReports(kids), ...coming];
}

// Does this chat get the child's report as a message of its own — already delivered, or at the end of the child's turn? A `done` held
// back for its siblings does not come yet: the digest names it.
function comesByItself(child, r) {
  if (r.deliveredAt) return true;
  const mode = store.familyOf(child.id).wakeMode;
  if (!WAKING.has(r.state) || mode === "never" || r.due === false) return false;
  return !(r.due === true && mode === "all" && r.state === "done");
}
