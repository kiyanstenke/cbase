// Child chats an AGENT starts (MCP cbase_child_chat, mcp/tools/childchats.js): a full coding chat of its own, linked to the
// chat whose agent started it through `chats.parent_chat_id` (store/child-chats.js) and shown indented under it. Spec decisions
// KC1–KC17 (14.12.2026). Here: start, list, stop, the report at every turn end, and the own worktree.
//
//   startChildChat(parent, body)   the main agent of a coding chat (communication/sender.js role "coding", the same write
//                                  permission as `chat:<id>`) creates a child: SAME workspace, project, folder, instance;
//                                  ALWAYS the parent's provider, model, effort level, ultracode, persona, permissions and
//                                  browser (KC12). The task is its first message — a `<cbase-message>` from the parent
//                                  (runs/message-marker.js, address `chat:<parentId>`), so the child knows who asks and can
//                                  answer —, and it starts at once (KC3). `fork: true` = a fork of the parent with its
//                                  history (./fork.js). `worktree: true` = an own git worktree (workflows/worktree.js, kind
//                                  "child") in which it works for good (runs/system-prompt.js resolveCwd). No count or depth
//                                  cap of its own (KC6): the limit and storage gates of every run apply.
//   childChatsView(parent)         its DIRECT children with their run state (KC11).
//   stopChildChat(parent, id)      stops the run of one of its descendants (KC11). Archiving and deleting stay the human's.
//   reportToParent(payload)        hooks "end" and "turnEnd" (server.js): at every turn end of an agent's child chat its last
//                                  answer goes to its DIRECT parent as a message (cause "message", address `chat:<childId>`,
//                                  the delivery of communication/target-chat.js) — an idle parent wakes up (KC4). With an own
//                                  worktree the note names the branch (KC13). An archived or deleted parent gets nothing.
//   childWorktreeClosed(payload)   hook "chatClosed": the child chat is deleted — its worktree goes if unchanged; with work in
//                                  it, it stays (folder and branch, for the human).
//
// Follow-up messages go through cbase_agent_send `chat:<childId>` — no second messaging path. A graph workflow's child chat
// (chats/genus.js isChildChat) is never handled here: it reports through its run.

import crypto from "node:crypto";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { providerForChat } from "../providers/index.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { buildMessage } from "../runs/message-marker.js";
import { running, stopRun } from "../runs/state.js";
import { openAskOf } from "../runs/ask.js";
import { maybeAutoTitle } from "../runs/post-run.js";
import { focusedProject } from "../runs/system-prompt.js";
import { instanceOfChat } from "../runs/instance.js";
import { locationForProject, worktreeRoot } from "../runs/runtime-location.js";
import { messageFrame } from "../workflows/graph-message.js";
import { createGraphWorktree, removeGraphWorktree } from "../workflows/worktree.js";
import { senderOf } from "../communication/sender.js";
import { forkRefusal, isChildChat } from "./genus.js";
import { forkChat } from "./fork.js";
import { forkTooEarly, runningSession } from "../runs/session-wait.js";
import { deleteChatPermanently } from "./erase.js";
import { ultracodeFollowUp } from "./ultracode.js";

// The task: the same cap as a workflow input (16,000 characters). The title: shorter than 60 (KC16).
export const CHILD_TASK_MAX = 16000;
export const CHILD_TITLE_MAX = 59;
// How much of the child's last answer the report carries — the rest it reads with cbase_agents_list (view 'chat').
export const CHILD_REPORT_MAX = 8000;
// The body fields of the start; anything else is a 400 (a typo must not silently become a default).
const START_FIELDS = ["task", "title", "fork", "worktree", "ofProfile", "workflowAgent", "outerLoop"];

const refused = (status, error, reason = "") => ({ status, body: { error, ...(reason ? { reason } : {}) } });

/** Is this an agent's child chat (not a graph run's)? */
export const isAgentChild = (chat) => Boolean(chat?.parentChatId) && !isChildChat(chat);

/** The role check of every action: only the main agent of a coding chat (the same as for `chat:<id>`, communication/sender.js). */
function roleRefusal(parent, b) {
  const role = senderOf(parent, { ofProfile: b?.ofProfile || "", workflowAgent: b?.workflowAgent || "", outerLoop: b?.outerLoop || "" });
  return role === "coding" ? null : refused(403, T("rejected: only the main agent of a coding chat starts and leads child chats."), "role");
}

/**
 * Start a child chat. `b` = `{ task, title?, fork?, worktree? }` plus the run's markers. → `{ status, body }`; 201 carries
 * `{ chat, delivery, branch, hint }`.
 */
export async function startChildChat(parent, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return refused(400, T("The body is not a JSON object"));
  const unknown = Object.keys(b).filter((k) => !START_FIELDS.includes(k));
  if (unknown.length) return refused(400, T`unknown fields: ${unknown.join(", ")}`);
  const role = roleRefusal(parent, b);
  if (role) return role;
  const task = typeof b.task === "string" ? b.task.trim() : "";
  if (!task) return refused(400, T("task missing — the child chat's first message"), "task");
  if (task.length > CHILD_TASK_MAX) return refused(400, T`task is too long (at most ${CHILD_TASK_MAX} characters)`, "task");
  if (b.title !== undefined && typeof b.title !== "string") return refused(400, T("title must be text"), "title");
  const title = typeof b.title === "string" ? b.title.trim().replace(/\s+/g, " ") : "";
  if (title.length > CHILD_TITLE_MAX) return refused(400, T`title is too long (shorter than ${CHILD_TITLE_MAX + 1} characters)`, "title");
  for (const f of ["fork", "worktree"]) {
    if (b[f] !== undefined && typeof b[f] !== "boolean") return refused(400, T`${f} must be true or false`, f);
  }
  // A graph run's child chat is not forked (chats/genus.js) — not by an agent either.
  if (b.fork === true) {
    const r = forkRefusal(parent);
    if (r) return refused(400, r, "fork");
    // The agent forks from inside its own turn: its session may not have been read yet (runs/session-wait.js).
    if (!(await runningSession(parent.id))) return refused(409, forkTooEarly(), "fork");
  }
  const project = b.worktree === true ? focusedProject(parent) : null;
  if (b.worktree === true && !project) return refused(400, T("A separate worktree needs a project — this chat has none. Start without worktree."), "project");

  // The title: the agent's, or for now the task's first line (the title model renames it afterwards, KC16).
  const interim = title || task.split("\n").map((l) => l.trim()).find(Boolean).slice(0, CHILD_TITLE_MAX);
  const child = b.fork === true
    ? forkChat(parent, { child: { title: interim, parentChatId: parent.id } })
    : createFresh(parent, interim);
  // `titled`: an agent's title stays (no title model renames it later); without one the title model names it (below).
  store.updateChat(child.id, { titled: title ? 1 : 0 });

  let branch = null;
  if (b.worktree === true) {
    try {
      const inst = instanceOfChat(child);
      const info = await createGraphWorktree({ startId: child.id, project, root: worktreeRoot(locationForProject(project.id), inst?.instance), instance: inst, kind: "child" });
      store.setChatWorktree(child.id, info);
      branch = info.branch;
    } catch (e) {
      deleteChatPermanently(child);
      return refused(400, T`The worktree could not be created: ${String(e?.message || e).slice(0, 400)}`, e?.reason === "repo" ? "repo" : "worktree");
    }
  }

  const block = buildMessage({ from: (parent.title || "Chat").trim(), kind: "agent", address: `chat:${parent.id}`, text: task });
  const delivery = deliverUserPrompt(store.getChat(child.id), { prompt: `${messageFrame()}\n${block}`, display: block, cause: "message" });
  if (!title) void maybeAutoTitle(store.getChat(child.id), task, "").catch(() => {});
  return {
    status: 201,
    body: {
      chat: store.getChat(child.id), delivery: { ok: delivery?.ok !== false, queued: Boolean(delivery?.queued) }, branch,
      hint: T`The child chat ${child.id} runs on its own. At the end of each of its turns its last answer arrives here as a message from chat:${child.id} — do not poll. Follow-up messages: cbase_agent_send to "chat:${child.id}". Its state: cbase_child_chat with action "list"; stop it with action "stop".`,
    },
  };
}

// A fresh child: the parent's place and run values, through the ONE ultracode rule.
function createFresh(parent, title) {
  const now = Date.now();
  return store.createChat(ultracodeFollowUp(null, {
    id: crypto.randomUUID(), workspaceId: parent.workspaceId, projectId: parent.projectId || null, folderId: parent.folderId || null,
    title, profile: parent.profile, kind: "normal", model: parent.model, permissionMode: parent.permissionMode,
    effort: parent.effort, ultracode: parent.ultracode, provider: providerForChat(parent), browserMode: parent.browserMode,
    instance: parent.instance || null, parentChatId: parent.id, createdAt: now, updatedAt: now,
  }));
}

/** The direct children of `parent` with their state. */
export function childChatsView(parent, markers = {}) {
  const role = roleRefusal(parent, markers);
  if (role) return role;
  const children = store.childChatIds(parent.id).map((id) => store.getChat(id)).filter(Boolean).map((c) => {
    const wt = store.chatWorktree(c.id);
    return {
      chatId: c.id, title: c.title, address: `chat:${c.id}`,
      state: c.archivedAt ? "archived" : running.has(c.id) ? "running" : openAskOf(c.id) ? "waiting_for_human" : "idle",
      children: store.childChatIds(c.id).length,
      ...(wt ? { branch: wt.branch, worktree: wt.dir } : {}),
      createdAt: c.createdAt,
    };
  });
  return { status: 200, body: { children } };
}

/** Stop the run of a descendant of `parent`. */
export function stopChildChat(parent, childId, markers = {}) {
  const role = roleRefusal(parent, markers);
  if (role) return role;
  if (!store.chatDescendantIds(parent.id, { archive: "including" }).includes(String(childId || ""))) {
    return refused(404, T("rejected: not a child chat of this chat"), "unknown");
  }
  if (!running.has(childId)) return { status: 200, body: { ok: true, stopped: false, note: T("no run is running") } };
  stopRun(childId, { by: "parent" });
  return { status: 200, body: { ok: true, stopped: true } };
}

// The id of the newest history row already reported per child — "end" after a "turnEnd" without a new turn (background
// work ended on its own) must not send the same answer twice. In memory: after a restart at most one repetition.
const reportedUntil = new Map();

/** Hooks "end"/"turnEnd": the child's last answer to its direct parent — only an answer of THIS turn (after its input). */
export function reportToParent({ chat, error, parked } = {}) {
  const child = chat?.id ? store.getChat(chat.id) : null;
  if (!isAgentChild(child)) return;
  const parent = store.getChat(child.parentChatId);
  if (!parent || parent.archivedAt) return; // deleted or archived: nothing is delivered (no agent brings it back)
  const last = store.messageStats(child.id).lastId;
  if (!last || reportedUntil.get(child.id) === last) return;
  reportedUntil.set(child.id, last);
  // The newest assistant row counts only if it is newer than the newest user row (the turn's input): a turn that failed
  // or parked before answering must not pass off the previous turn's answer — or, in a `fork: true` child, the parent's
  // own copied one — as its result.
  const answerRow = store.lastLimitUntil(child.id, Number.MAX_SAFE_INTEGER, ["assistant"]);
  const answerId = answerRow > store.lastLimitUntil(child.id, Number.MAX_SAFE_INTEGER, ["user"]) ? answerRow : 0;
  const answer = answerId ? String(store.getMessageRow(child.id, answerId)?.text || "").trim() : "";
  const cut = answer.length > CHILD_REPORT_MAX;
  const wt = store.chatWorktree(child.id);
  const text = [
    T("The child chat ended its turn."),
    ...(parked ? [T("It stopped at a usage limit and continues on its own once the limit resets.")] : []),
    ...(error && !parked ? [T`It ended with an error: ${String(error).slice(0, 500)}`] : []),
    ...(wt ? [T`It works in its own worktree on the branch ${wt.branch} (${wt.dir}) — merge it if your task needs that.`] : []),
    answer ? `${T("Its last answer")}:\n${cut ? `${answer.slice(0, CHILD_REPORT_MAX)}\n${T("[… cut — read the rest with cbase_agents_list, view 'chat']")}` : answer}` : T("It gave no final answer."),
  ].join("\n");
  const block = buildMessage({ from: (child.title || "Chat").trim(), kind: "agent", address: `chat:${child.id}`, text });
  const r = deliverUserPrompt(parent, { prompt: `${messageFrame()}\n${block}`, display: block, cause: "message", toolLimit: true });
  if (r?.ok === false) console.log(`[child-chats] ${child.id}: report to ${parent.id} not delivered — ${r.error || "refused"}`);
}

/** Hook "chatClosed": the own worktree of a deleted child chat goes if unchanged; with work in it, it stays. */
export function childWorktreeClosed({ chatId } = {}) {
  const info = chatId ? store.chatWorktree(chatId) : null;
  reportedUntil.delete(chatId);
  if (!info) return;
  store.deleteChatWorktree(chatId);
  void removeGraphWorktree(info).then((r) => {
    if (r.changed) console.log(`[child-chats] ${chatId}: the worktree ${info.dir} carries work — it stays (branch ${info.branch})`);
    else if (r.error.length) console.error(`[child-chats] ${chatId}: worktree not removed:`, r.error.join(" · "));
  }).catch((e) => console.error(`[child-chats] ${chatId}: worktree removal:`, e?.message || e));
}
