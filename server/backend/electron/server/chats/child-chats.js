// Child chats an AGENT starts (MCP cbase_child_chat, mcp/tools/childchats.js): a full coding chat of its own, linked to the
// chat whose agent started it through `chats.parent_chat_id` (store/child-chats.js) and shown indented under it. Spec decisions
// KC1–KC17 (14.12.2026). Here: start, list, stop, and the own worktree.
//
//   startChildChat(parent, body)   the main agent of a coding chat (communication/sender.js role "coding", the same write
//                                  permission as `chat:<id>`) creates a child: SAME workspace, project, folder, instance, persona,
//                                  permissions and browser as the parent; provider, model and effort level too unless `model`/`effort`
//                                  name others (the rule of cbase_agent, providers/model-choice.js). The task is its first
//                                  message — a `<cbase-message>` from the parent (runs/message-marker.js, address `chat:<parentId>`),
//                                  so the child knows who asks and can answer —, and it starts at once (KC3). `wake` = when it wakes
//                                  the parent, `role` = fixed instructions (./tree.js familyPrompt). `fork: true` = a fork of the
//                                  parent with its history (./fork.js) — at the same provider, the session belongs to it.
//                                  `worktree: true` = an own git worktree (workflows/worktree.js, kind "child") in which it works
//                                  for good (runs/system-prompt.js resolveCwd). No count or depth cap of its own (KC6): the limit
//                                  and storage gates of every run apply.
//   childChatsView(parent)         its DIRECT children with state, newest report, role, model and whether they still owe a result.
//   stopChildChat(parent, id)      stops the run of one of its descendants (KC11). Archiving and deleting stay the human's.
//   reportChildChat(child, body)   the other direction: a child reports to its parent. What becomes of it — and that the end of a
//                                  turn alone tells the parent nothing — is in ./child-reports.js.
//   childWorktreeClosed(payload)   hook "chatClosed": the child chat is deleted — its worktree goes if unchanged; with work in
//                                  it, it stays (folder and branch, for the human).
//
// Follow-up messages go through cbase_agent_send `chat:<childId>` — no second messaging path. A graph workflow's child chat
// (chats/genus.js isChildChat) is never handled here: it reports through its run.

import crypto from "node:crypto";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { providerForChat, resolveModelRef, agentHosts } from "../providers/index.js";
import { chooseModel, hostsHint } from "../providers/model-choice.js";
import { defaultModelFor } from "../account/providers.js";
import { broadcast } from "../runtime/sse.js";
import { effortSavable } from "../workflows.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { buildMessage } from "../runs/message-marker.js";
import { running } from "../runs/state.js";
import { maybeAutoTitle } from "../runs/post-run.js";
import { focusedProject } from "../runs/system-prompt.js";
import { instanceOfChat } from "../runs/instance.js";
import { locationForProject, worktreeRoot } from "../runs/runtime-location.js";
import { messageFrame } from "../workflows/graph-message.js";
import { createGraphWorktree, removeGraphWorktree } from "../workflows/worktree.js";
import { stopChat } from "../workflows/stop-chat.js";
import { senderOf } from "../communication/sender.js";
import { forkRefusal } from "./genus.js";
import { forkChat } from "./fork.js";
import { forkTooEarly, runningSession } from "../runs/session-wait.js";
import { deleteChatPermanently } from "./erase.js";
import { ultracodeFollowUp } from "./ultracode.js";
import { parentStopped, reportFromChild } from "./child-reports.js";
import { memberStarted, memberState, publicReport, withFamily } from "./tree.js";

// The task: the same cap as a workflow input (16,000 characters). The title: shorter than 60 (KC16).
export const CHILD_TASK_MAX = 16000;
export const CHILD_TITLE_MAX = 59;
// The role: fixed instructions in every turn of the chat.
export const ROLE_MAX = 2000;
// The body fields of the start; anything else is a 400 (a typo must not silently become a default).
const START_FIELDS = ["task", "title", "fork", "worktree", "wake", "role", "model", "effort", "ofProfile", "workflowAgent", "outerLoop"];

const refused = (status, error, reason = "") => ({ status, body: { error, ...(reason ? { reason } : {}) } });

/** The checked text of a role: `{ role }` ("" = none) or `{ error }`. */
export function roleSavable(value) {
  if (typeof value !== "string") return { error: T("role must be text") };
  const role = value.trim();
  return role.length > ROLE_MAX ? { error: T`role is too long (at most ${ROLE_MAX} characters)` } : { role };
}

/** The role check of every action: only the main agent of a coding chat (the same as for `chat:<id>`, communication/sender.js). */
function roleRefusal(parent, b) {
  const role = senderOf(parent, { ofProfile: b?.ofProfile || "", workflowAgent: b?.workflowAgent || "", outerLoop: b?.outerLoop || "" });
  return role === "coding" ? null : refused(403, T("rejected: only the main agent of a coding chat starts and leads child chats."), "role");
}

/**
 * Start a child chat. `b` = `{ task, title?, fork?, worktree?, wake?, role?, model?, effort? }` plus the run's markers. → `{ status, body }`; 201 carries
 * `{ chat, delivery, branch, hint }`.
 */
export async function startChildChat(parent, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return refused(400, T("The body is not a JSON object"));
  const unknown = Object.keys(b).filter((k) => !START_FIELDS.includes(k));
  if (unknown.length) return refused(400, T`unknown fields: ${unknown.join(", ")}`);
  const denied = roleRefusal(parent, b);
  if (denied) return denied;
  const task = typeof b.task === "string" ? b.task.trim() : "";
  if (!task) return refused(400, T("task missing — the child chat's first message"), "task");
  if (task.length > CHILD_TASK_MAX) return refused(400, T`task is too long (at most ${CHILD_TASK_MAX} characters)`, "task");
  if (b.title !== undefined && typeof b.title !== "string") return refused(400, T("title must be text"), "title");
  const title = typeof b.title === "string" ? b.title.trim().replace(/\s+/g, " ") : "";
  if (title.length > CHILD_TITLE_MAX) return refused(400, T`title is too long (shorter than ${CHILD_TITLE_MAX + 1} characters)`, "title");
  for (const f of ["fork", "worktree"]) {
    if (b[f] !== undefined && typeof b[f] !== "boolean") return refused(400, T`${f} must be true or false`, f);
  }
  if (b.wake !== undefined && !store.WAKE_MODES.includes(b.wake)) return refused(400, T`wake must be one of ${store.WAKE_MODES.join(", ")}`, "wake");
  const role = b.role === undefined ? { role: "" } : roleSavable(b.role);
  if (role.error) return refused(400, role.error, "role");
  const run = runValues(parent, b);
  if (run.error) return refused(400, run.error, run.reason);
  // A graph run's child chat is not forked (chats/genus.js) — not by an agent either.
  if (b.fork === true) {
    const r = forkRefusal(parent);
    if (r) return refused(400, r, "fork");
    if (run.provider !== providerForChat(parent)) {
      return refused(400, T("A fork continues the parent's session, which belongs to its provider — name a model of the same provider, or start without fork."), "model");
    }
    // The agent forks from inside its own turn: its session may not have been read yet (runs/session-wait.js).
    if (!(await runningSession(parent.id))) return refused(409, forkTooEarly(), "fork");
  }
  const project = b.worktree === true ? focusedProject(parent) : null;
  if (b.worktree === true && !project) return refused(400, T("A separate worktree needs a project — this chat has none. Start without worktree."), "project");

  // The title: the agent's, or for now the task's first line (the title model renames it afterwards, KC16).
  const interim = title || task.split("\n").map((l) => l.trim()).find(Boolean).slice(0, CHILD_TITLE_MAX);
  const child = b.fork === true
    ? forkChat(parent, { child: { title: interim, parentChatId: parent.id } })
    : createFresh(parent, interim, run);
  // `titled`: an agent's title stays (no title model renames it later); without one the title model names it (below).
  store.updateChat(child.id, ultracodeFollowUp(child, { titled: title ? 1 : 0, ...(b.fork === true ? { model: run.model, effort: run.effort } : {}) }));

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

  // Before its first turn: the turn's instructions name the wake mode and the role.
  store.setWakeMode(child.id, b.wake || "each");
  store.setChatRole(child.id, role.role);
  store.setOwes(child.id);
  memberStarted(parent.id, child.id);
  const block = buildMessage({ from: (parent.title || "Chat").trim(), kind: "agent", address: `chat:${parent.id}`, text: task });
  const delivery = deliverUserPrompt(store.getChat(child.id), { prompt: `${messageFrame()}\n${block}`, display: block, cause: "message" });
  if (!title) void maybeAutoTitle(store.getChat(child.id), task, "").catch(() => {});
  return {
    status: 201,
    body: {
      chat: withFamily(store.getChat(child.id)), delivery: { ok: delivery?.ok !== false, queued: Boolean(delivery?.queued) }, branch,
      hint: startHint(child.id, b.wake || "each"),
    },
  };
}

function startHint(id, wake) {
  const comes = wake === "never"
    ? T("It does not wake you; its newest report is in front of your next turn's input.")
    : wake === "all"
      ? T("Its result arrives here by itself together with those of the other children started with wake 'all', once none is missing; blocked, a question or an error arrives at once.")
      : T("It reports here by itself when it is done, blocked, has a question or fails.");
  return T`The child chat ${id} runs on its own — do not poll. ${comes} The end of a turn alone is not reported. Follow-up messages: cbase_agent_send to "chat:${id}". Its state: cbase_child_chat with action "list"; stop it with action "stop".`;
}

/** Provider, model and level of the child: the named ones, otherwise the parent's. → also `{ error, reason }`. */
function runValues(parent, b) {
  const own = { provider: providerForChat(parent), model: parent.model || "", effort: parent.effort };
  const out = { ...own };
  if (b.model !== undefined) {
    if (typeof b.model !== "string") return { error: T("model must be text"), reason: "model" };
    if (b.model.trim()) {
      try {
        Object.assign(out, chooseModel(b.model.trim(), own, {
          resolveRef: resolveModelRef, defaultModel: (p) => { try { return defaultModelFor(p) || ""; } catch { return ""; } },
          hint: () => hostsHint(agentHosts(), own.provider),
        }));
      } catch (e) { return { error: String(e?.message || e), reason: "model" }; }
    }
  }
  if (b.effort !== undefined && b.effort !== "") {
    const u = effortSavable(b.effort);
    if (u.kind !== "level") return { error: u.error || T("effort must be a level"), reason: "effort" };
    out.effort = u.level;
  }
  return out;
}

// A fresh child: the parent's place, through the ONE ultracode rule.
function createFresh(parent, title, run) {
  const now = Date.now();
  return store.createChat(ultracodeFollowUp(null, {
    id: crypto.randomUUID(), workspaceId: parent.workspaceId, projectId: parent.projectId || null, folderId: parent.folderId || null,
    title, profile: parent.profile, kind: "normal", model: run.model, permissionMode: parent.permissionMode,
    effort: run.effort, ultracode: parent.ultracode, provider: run.provider, browserMode: parent.browserMode,
    instance: parent.instance || null, parentChatId: parent.id, createdAt: now, updatedAt: now,
  }));
}

/** The direct children of `parent` with their state. */
export function childChatsView(parent, markers = {}) {
  const role = roleRefusal(parent, markers);
  if (role) return role;
  const children = store.childChatIds(parent.id).map((id) => store.getChat(id)).filter(Boolean).map((c) => {
    const wt = store.chatWorktree(c.id);
    const family = store.familyOf(c.id);
    return {
      chatId: c.id, title: c.title, address: `chat:${c.id}`,
      state: c.archivedAt ? "archived" : memberState(c),
      report: publicReport(store.lastReport(c.id)), wake: family.wakeMode, owes: family.owes,
      ...(family.role ? { role: family.role } : {}), provider: providerForChat(c), model: c.model || "",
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
  if (!running.has(childId)) parentStopped(childId);
  const { stopped, halted, withdrawn } = stopChat(store.getChat(childId), "parent");
  const signIn = withdrawn ? T("The sign-in it waited for was withdrawn.") : "";
  if (stopped) return { status: 200, body: { ok: true, stopped: true, ...(signIn ? { note: signIn } : {}) } };
  return { status: 200, body: { ok: true, stopped: halted, note: halted ? T("The workflow halts at this step.") : signIn || T("no run is running") } };
}

/** A child reports to its parent. `b` = `{ state, text, refs? }` plus the run's markers. */
export function reportChildChat(child, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return refused(400, T("The body is not a JSON object"));
  return roleRefusal(child, b) || reportFromChild(child, b);
}

/** A person sets the role of a chat ("" takes it away). It applies from the next turn. */
export function chatRoleSet(chatId, role) {
  if (store.familyOf(chatId).role === role) return;
  store.setChatRole(chatId, role);
  broadcast({ type: "chat_meta", chatId });
}

/** Hook "chatClosed": the own worktree of a deleted child chat goes if unchanged; with work in it, it stays. */
export function childWorktreeClosed({ chatId } = {}) {
  const info = chatId ? store.chatWorktree(chatId) : null;
  if (!info) return;
  store.deleteChatWorktree(chatId);
  void removeGraphWorktree(info).then((r) => {
    if (r.changed) console.log(`[child-chats] ${chatId}: the worktree ${info.dir} carries work — it stays (branch ${info.branch})`);
    else if (r.error.length) console.error(`[child-chats] ${chatId}: worktree not removed:`, r.error.join(" · "));
  }).catch((e) => console.error(`[child-chats] ${chatId}: worktree removal:`, e?.message || e));
}
