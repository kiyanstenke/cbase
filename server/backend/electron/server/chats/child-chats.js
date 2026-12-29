// Child chats an AGENT starts (MCP cbase_child_chat, mcp/tools/childchats.js): a full coding chat of its own, linked to the
// chat whose agent started it through `chats.parent_chat_id` (store/child-chats.js) and shown indented under it. Spec decisions
// KC1–KC17 (14.12.2026). Here: start, list, stop, and the own worktree.
//
//   startChildChat(parent, body)   the main agent of a coding chat (communication/sender.js role "coding", the same write
//                                  permission as `chat:<id>`) creates a child: SAME workspace, project, folder, instance, persona,
//                                  permissions and browser as the parent; provider, model and effort level too unless `model`/`effort`
//                                  name others (the rule of cbase_agent, providers/model-choice.js). `project` = another project of the workspace, see below. The task is its first
//                                  message — a `<cbase-message>` from the parent (runs/message-marker.js, address `chat:<parentId>`),
//                                  so the child knows who asks and can answer —, and it starts at once (KC3). `wake` = when it wakes
//                                  the parent, `role` = fixed instructions (./tree.js familyPrompt). `fork: true` = a fork of the
//                                  parent with its history (./fork.js) — at another provider, or one that cannot branch a session
//                                  off, as text in its first input.
//                                  `worktree: true` = an own git worktree (workflows/worktree.js, kind "child") in which it works
//                                  for good (runs/system-prompt.js resolveCwd). A parent that came back from a machine has its
//                                  work in a folder of its own: the child works in that one too (runs/own-worktree.js
//                                  shareTree), and its own worktree begins at the commit the parent's stands at. `machine` and `folder` = where it
//                                  begins (../machines/child-place.js): in a copy on a connected machine of the person, made from the parent's
//                                  folder with its open changes — its first message waits until that stands, and is an error if it
//                                  cannot be made —, in an existing folder there, if the person says yes to it, or on this server
//                                  (`machine: "server"`) for a parent that works on a machine. Without them such a child works in the parent's folder there. `entry: "b3"` = put on that task of the board
//                                  (../board/): it becomes the child's, its title and text stand in the first message, and `task` may
//                                  be left out. No count or depth cap of its own (KC6): the limit
//                                  and storage gates of every run apply.
//                                  THE CHILD COMES LAST. Whatever is waited for (a card, a fetch, a folder of its own) comes before its row, and behind the
//                                  last wait everything is asked once more in the tick that creates it: is the turn that asked still on, its chat there and
//                                  active, the machine allowed, the task of the board free? Whoever says no then, and a crash, leaves no child: only its
//                                  folder, which goes at once or at the next start (../workflows/half-tree.js).
//                                  ANOTHER PROJECT (`project`: name or id). What a chat gets by its project it gets by the one in its row; so the child is made
//                                  as if by a chat without a place in that project (`base`): its main folder, no list folder, the machines allowed for IT.
//                                  Nothing of the parent's folder, branch and open changes goes along, and the answer says so. A fork cannot: the history and
//                                  its session belong to the other project.
//                                  A SIBLING (`sibling: true`): the new chat belongs to the parent of the chat that starts it and reports there. That one
//                                  is told at once (child-reports.js siblingStarted). Place, project, run values and rights are those of the chat that starts
//                                  it, and whatever ends the start for that one's own child does so here too; the parent must still be there, active, in its
//                                  project and its parent. A task of the board counts as given by the parent, for it is the parent that hears of it.
//   childChatsView(parent)         its DIRECT children with state, newest report, role, model and whether they still owe a result.
//   stopChildChat(parent, id)      stops the run of one of its descendants (KC11). Archiving and deleting stay the human's.
//   reportChildChat(child, body)   the other direction: a child reports to its parent. What becomes of it — and that the end of a
//                                  turn alone tells the parent nothing — is in ./child-reports.js.
//   childWorktreeClosed(payload)   hook "chatClosed": the child chat is deleted — its worktree goes if unchanged; with work in
//                                  it, it stays (folder and branch, for the human). One that others share is theirs from then on.
//
// Follow-up messages go through cbase_agent_send `chat:<childId>` — no second messaging path. A graph workflow's child chat
// (chats/genus.js isChildChat) is never handled here: it reports through its run.

import crypto from "node:crypto";
import * as store from "../store.js";
import { T, inUiLanguage } from "../i18n.js";
import { providerForChat, resolveModelRef, agentHosts } from "../providers/index.js";
import { chooseModel, hostsHint } from "../providers/model-choice.js";
import { defaultModelFor } from "../account/providers.js";
import { accountFor } from "../providers/accounts.js";
import { broadcast } from "../runtime/sse.js";
import { effortSavable } from "../workflows.js";
import { deliverUserPrompt } from "../runs/queue.js";
import { buildMessage } from "../runs/message-marker.js";
import { abortedRuns, running } from "../runs/state.js";
import { maybeAutoTitle } from "../runs/post-run.js";
import { focusedProject } from "../runs/system-prompt.js";
import { CopyLocked, instanceForProject, instanceOfChat } from "../runs/instance.js";
import { branchNow, ownTree, ownWorktree, shareTree } from "../runs/own-worktree.js";
import { locationForProject, worktreeRoot } from "../runs/runtime-location.js";
import { messageFrame } from "../workflows/graph-message.js";
import { createGraphWorktree, headsOf, removeGraphWorktree } from "../workflows/worktree.js";
import { stopChat } from "../workflows/stop-chat.js";
import { dropTree, halfTree, treeStands } from "../workflows/half-tree.js";
import { senderOf } from "../communication/sender.js";
import { begins, placeOfChild, placeStands, prepared, settles, takesTime } from "../machines/child-place.js";
import { stillGiven } from "../machines/home.js";
import { turnOf } from "../machines/place.js";
import { withOpen } from "../runs/git-post-work.js";
import { machineNameOf } from "../runs/machine-run.js";
import { folderOnMachine } from "../runs/instance-switch.js";
import { forkRefusal, isAgentChild } from "./genus.js";
import { branchesSession, forkChat } from "./fork.js";
import { forkTooEarly, runningSession } from "../runs/session-wait.js";
import { ultracodeFollowUp } from "./ultracode.js";
import { quotable } from "../board/board-message.js";
import { boardChange, putOn } from "../board/change.js";
import { boardUsed } from "../board/digest.js";
import { waitsOnOthers } from "../board/wakes.js";
import { breakSystemForms } from "../communication/foreign-text.js";
import { HUMAN, effective, entryId, entryKey } from "../board/rules.js";
import { nameOf, readBoard } from "../board/view.js";
import { refusal } from "../board/wording.js";
import { parentStopped, reportFromChild, siblingStarted } from "./child-reports.js";
import { memberStarted, memberState, publicReport, withFamily } from "./tree.js";

// The task: the same cap as a workflow input (16,000 characters). The title: shorter than 60 (KC16).
export const CHILD_TASK_MAX = 16000;
export const CHILD_TITLE_MAX = 59;
// The role: fixed instructions in every turn of the chat.
export const ROLE_MAX = 2000;
// The body fields of the start; anything else is a 400 (a typo must not silently become a default).
const START_FIELDS = ["entry", "task", "title", "sibling", "project", "fork", "worktree", "wake", "role", "model", "effort", "machine", "folder", "ofProfile", "workflowAgent", "outerLoop"];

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
 * Start a child chat. `b` = `{ task, entry?, title?, sibling?, project?, fork?, worktree?, machine?, folder?, wake?, role?, model?, effort? }` plus the run's markers. → `{ status, body }`; 201 carries
 * `{ chat, delivery, branch, machine?, folder?, project?, parent?, hint, entry? }`. `hold()`: called before somebody is waited for (a card, a fetch) → the signal that ends the wait.
 */
export async function startChildChat(parent, b, { hold = () => new AbortController().signal } = {}) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return refused(400, T("The body is not a JSON object"));
  const unknown = Object.keys(b).filter((k) => !START_FIELDS.includes(k));
  if (unknown.length) return refused(400, T`unknown fields: ${unknown.join(", ")}`);
  const denied = roleRefusal(parent, b);
  if (denied) return denied;
  const task = typeof b.task === "string" ? b.task.trim() : "";
  const entry = b.entry === undefined || b.entry === "" ? null : entryId(b.entry) ?? undefined;
  if (entry === undefined) return refused(400, T("entry must be the key of a board entry like \"b3\""), "entry");
  if (!task && entry === null) return refused(400, T("task missing — the child chat's first message"), "task");
  if (task.length > CHILD_TASK_MAX) return refused(400, T`task is too long (at most ${CHILD_TASK_MAX} characters)`, "task");
  if (b.title !== undefined && typeof b.title !== "string") return refused(400, T("title must be text"), "title");
  const title = typeof b.title === "string" ? b.title.trim().replace(/\s+/g, " ") : "";
  if (title.length > CHILD_TITLE_MAX) return refused(400, T`title is too long (shorter than ${CHILD_TITLE_MAX + 1} characters)`, "title");
  for (const f of ["sibling", "fork", "worktree"]) {
    if (b[f] !== undefined && typeof b[f] !== "boolean") return refused(400, T`${f} must be true or false`, f);
  }
  if (b.wake !== undefined && !store.WAKE_MODES.includes(b.wake)) return refused(400, T`wake must be one of ${store.WAKE_MODES.join(", ")}`, "wake");
  const role = b.role === undefined ? { role: "" } : roleSavable(b.role);
  if (role.error) return refused(400, role.error, "role");
  const owner = b.sibling === true ? parentOf(parent) : parent;
  if (!owner) return refused(400, NO_PARENT, "sibling");
  const id = crypto.randomUUID();
  const named = projectNamed(parent, b.project);
  if (named?.refused) return named.refused;
  const base = named ? { ...parent, id, projectId: named.project.id, folderId: null, instance: null } : parent;
  if (named && b.fork === true) return refused(400, "fork and another project exclude each other: the history and its session belong to the project of this chat. Start the child without `fork` and write into `task` what it needs to know of the history.", "fork");
  if (named && !focusedProject(base)) return refused(409, `The folder of the project "${named.project.name}" is not there. No child chat was started.`, "project");
  const run = runValues(parent, b);
  if (run.error) return refused(400, run.error, run.reason);
  const turn = turnOf(parent.id);
  let place = null;
  try { place = await placeOfChild(base, b, run.provider, { starter: parent }); } catch (e) { return noPlace(e); }
  // The newest part of a session lies on the machine its turn runs on: a fork that begins elsewhere reads the history as text.
  const asText = Boolean(place && machineNameOf(parent.id));
  // A graph run's child chat is not forked (chats/genus.js) — not by an agent either.
  if (b.fork === true) {
    const r = forkRefusal(parent);
    if (r) return refused(400, r, "fork");
    // The agent forks from inside its own turn: its session may not have been read yet (runs/session-wait.js).
    if (!asText && branchesSession(parent, run.provider) && !(await runningSession(parent.id))) return refused(409, forkTooEarly(), "fork");
  }
  const on = entry === null ? null : entryFree(parent, entry);
  if (on?.refused) return on.refused;
  const project = b.worktree === true ? focusedProject(base) : null;
  if (b.worktree === true && !project) return refused(400, T("A separate worktree needs a project — this chat has none. Name one in `project`, or start without worktree."), "project");

  // The title: the agent's, or for now the task's first line (the title model renames it afterwards, KC16).
  const interim = title || (task || on.title).split("\n").map((l) => l.trim()).find(Boolean).slice(0, CHILD_TITLE_MAX);
  const instance = place ? place.instance : base.instance || null;
  // What was true when the call came is asked again behind every wait. → why there is to be no child any more, or null
  let signal = null;
  const gone = () => {
    const now = store.getChat(parent.id);
    if (!now || now.archivedAt || now.projectId !== parent.projectId) return refused(409, "This chat was archived, deleted or moved to another project meanwhile. No child chat was started.", "parent");
    // A machine that is away hides the end of the call from this side, so the turn itself is asked too.
    if (signal?.aborted || (turn !== null && (turnOf(parent.id) !== turn || abortedRuns.has(parent.id)))) return refused(409, "The turn that asked for it was ended before the child chat began. None was started.", "parent");
    if (named && !projectsOf(parent).some((p) => p.id === base.projectId)) return refused(409, `The project "${named.project.name}" was deleted meanwhile. No child chat was started.`, "project");
    if (owner !== parent) {
      const above = parentOf(now);
      if (above?.id !== owner.id || above.archivedAt || above.projectId !== owner.projectId) return refused(409, "The parent chat of this chat was archived, deleted or moved meanwhile, or this chat belongs to another one now. No chat was started.", "sibling");
    }
    return entry === null ? null : entryFree(parent, entry).refused || null;
  };
  const still = () => { const answer = gone(); if (answer) throw Object.assign(new Error(answer.body.error), { status: answer.status, answer }); };
  let home = null;
  try {
    if (takesTime(place)) {
      signal = hold();
      await prepared(place, parent, { id, title: interim, workspaceId: parent.workspaceId, projectId: base.projectId || null, instance }, { still, signal });
    } else if (b.worktree === true) {
      home = ownTree(base);
      const inst = machineNameOf(base.id) ? instanceOfChat(base) : instanceForProject(project.id, instance || "main");
      if (instance && !inst) throw new CopyLocked(`The copy "${instance}" of the project this chat works in cannot be resolved.`);
      const info = await createGraphWorktree({ startId: id, project, root: worktreeRoot(locationForProject(project.id), inst?.instance), instance: inst, kind: "child", bases: home?.fromMachine ? await headsOf(home, inst) : null, plan: halfTree(id) });
      halfTree(id)(info);
    }
    still();
    if (place) placeStands(place);
  } catch (e) {
    await dropTree(id);
    if (e?.answer) return e.answer;
    if (place) return noPlace(e);
    return refused(400, T`The worktree could not be created: ${String(e?.message || e).slice(0, 400)}`, e?.reason === "repo" ? "repo" : "worktree");
  }
  // Nothing waits from here on, and all of it is ONE commit: the row of the child, its place, what it owes, and its first message with the turn that is to come. A server that
  // dies in the middle leaves no chat without a task that never begins, and whatever fails takes everything back.
  try { return store.inOneTransaction(() => childBegins()); } catch (e) {
    await dropTree(id);
    if (e?.answer) return e.answer;
    throw e;
  }

  function childBegins() {
    const child = b.fork === true
      ? forkChat(parent, { child: { id, title: interim, parentChatId: owner.id, run, instance, asText } })
      : createFresh(base, id, interim, run, instance, owner.id);
    // `titled`: an agent's title stays (no title model renames it later); without one the title model names it (below).
    store.updateChat(child.id, ultracodeFollowUp(child, { titled: title || !task ? 1 : 0 }));

    let branch = null, where = "";
    if (place) ({ branch = null, hint: where } = settles(place, parent, store.getChat(child.id)));
    else if (b.worktree === true) {
      ({ branch } = treeStands(id));
      if (home?.fromMachine) where = T`Its branch begins at the last commit of your folder ${home.dir}; what is open there is not in it.`;
    }

    // Also one that is to begin on a machine: if it begins here after all, it does so with the work of its parent.
    const shared = b.worktree === true || named ? null : shareTree(parent, child.id);
    if (shared && !place) where = T`It works in your folder ${shared.dir}, on your branch ${branchNow(shared)}.`;

    // Before its first turn: the turn's instructions name the wake mode and the role.
    store.setWakeMode(child.id, b.wake || "each");
    store.setChatRole(child.id, role.role);
    let given = null;
    if (on) {
      given = boardChange(parent.id, parent.id, (board) => putOn(board, entry, child.id, { by: owner.id }));
      if (given.refused) throw Object.assign(new Error("the task is taken"), { answer: entryRefused(parent, given.refused) }); // somebody was faster
      boardUsed(parent.id);
    }
    // A task that waits for others is no result yet: with its turn for it (`free`) comes the debt (../board/wakes.js boardPartsDelivered).
    if (!waitsOnOthers(store.getChat(child.id))?.comes) store.setOwes(child.id);
    memberStarted(parent.id, child.id);
    // Before its first message: that one finds that it has to wait (machines/gate.js).
    if (place) begins(place, parent, store.getChat(child.id));
    const text = on ? [task, entryText(parent, entry, CHILD_TASK_MAX - task.length)].filter(Boolean).join("\n\n") : task;
    const block = buildMessage({ from: (parent.title || "Chat").trim(), kind: "agent", address: `chat:${parent.id}`, text });
    const above = owner === parent ? "" : `\n[cbase — this chat belongs to chat:${owner.id}, not to the chat that wrote this: your reports go there. Both can write to you.]`;
    const delivery = inUiLanguage(() => deliverUserPrompt(store.getChat(child.id), { prompt: `${messageFrame()}\n${block}${above}`, display: block, cause: "message" }));
    if (owner !== parent) siblingStarted(owner.id, parent, store.getChat(child.id), { role: role.role, task: text });
    if (!title && task) store.afterCommit(() => { void inUiLanguage(() => maybeAutoTitle(store.getChat(child.id), task, "")).catch(() => {}); });
    return {
      status: 201,
      body: {
        chat: withFamily(store.getChat(child.id)), delivery: { ok: delivery?.ok !== false, queued: Boolean(delivery?.queued) }, branch, ...(place?.machine ? { machine: place.machine.name } : {}), ...(place?.measured ? { folder: place.measured.root } : {}),
        ...(b.project ? { project: { id: base.projectId, name: named?.project.name || store.getProject(base.projectId)?.name || "" } } : {}), ...(owner === parent ? {} : { parent: `chat:${owner.id}` }),
        hint: `${place?.kind === "copy" ? `${T`It begins on ${place.machine.name} as soon as the copy of the project stands there; its commits and open changes come back as branches, which its report names.`} ` : ""}${where ? `${where} ` : ""}${named ? `${elsewhereHint(parent, named.project)} ` : ""}${owner === parent ? startHint(child.id, b.wake || "each") : siblingHint(child.id, owner)}`, ...(given ? { entry: { id: entryKey(entry), status: given.result.status } } : {}),
      },
    };
  }
}

// ── Whose it is, and in which project ──────────────────────────────────────────────────────────────────────────────────────
const NO_PARENT = "This chat has no parent chat, so there is none a sibling could belong to. Start a child chat of your own (without `sibling`), or propose to the person to put this chat under another one.";
const parentOf = (chat) => (isAgentChild(chat) ? store.getChat(chat.parentChatId) : null);
const projectsOf = (chat) => store.getWorkspace(chat.workspaceId)?.projects || [];
const NAMED_MAX = 50;
/** `named`: the name or id of a project of this workspace. → null: none was named, or the one `chat` is in; `{ project }`; or `{ refused }` with those there are. */
function projectNamed(chat, named) {
  if (named === undefined) return null;
  if (typeof named !== "string") return { refused: refused(400, "project must be text: the name or id of a project of this workspace", "project") };
  const wanted = named.trim();
  if (!wanted) return null;
  const all = projectsOf(chat);
  const alike = all.filter((p) => p.name.trim().toLowerCase() === wanted.toLowerCase());
  const exact = alike.filter((p) => p.name.trim() === wanted);
  const project = all.find((p) => p.id === wanted) || (exact.length === 1 ? exact[0] : alike.length === 1 ? alike[0] : null);
  if (project) return project.id === chat.projectId ? null : { project };
  const from = alike.length ? alike : all;
  const list = from.slice(0, NAMED_MAX).map((p) => `"${quotable(p.name)}" (id ${p.id})`).join(", ");
  const text = alike.length ? `Several projects have this name — name the id: ${list}.` : all.length ? `This workspace has no such project. There are: ${list}${from.length > NAMED_MAX ? ` and ${from.length - NAMED_MAX} more (cbase_projects_list)` : ""}.` : "This workspace has no project. Start without `project`.";
  return { refused: { status: 400, body: { error: text, reason: "project", projects: from.map(({ id, name }) => ({ id, name })) } } };
}
const elsewhereHint = (chat, { name }) => `It works in the project "${quotable(name)}", with the accounts, skills, tools and machines allowed there${chat.projectId ? ". Nothing of your folder, your branch and your open changes is there: say in the task or in a message what it needs of them" : ""}.`;
const siblingHint = (id, owner) => `The chat ${id} runs on its own and belongs to the chat that started yours, "${quotable(owner.title) || "Chat"}" (chat:${owner.id}), which has been told of it: it reports there, not here. It is no child chat of yours: 'list' does not show it and 'stop' does not reach it. You can write to it with cbase_agent_send to "chat:${id}".`;

// ── A child for a task of the board ─────────────────────────────────────────────────────────────────────────────────────
function entryRefused(parent, r) {
  if (r.code === "ARCHIVED") return refused(409, T("The board of this tree is in the archive — read only."), "entry");
  const ctx = readBoard(parent.id);
  return refusal(r.code, { ...r.d, by: r.d.who ? nameOf(r.d.who, ctx, { reader: parent.id }) : "" });
}
/** Could `parent` start a child for this entry now? → `{ title }` or `{ refused }`: said before anything is created. */
function entryFree(parent, id) {
  const ctx = readBoard(parent.id);
  const e = ctx.entries.find((x) => x.id === id && !x.deletedAt);
  if (!e) return { refused: refusal("UNKNOWN_ENTRY", { id }) };
  if (e.status === "done") return { refused: refusal("DONE", { id }) };
  const { assignee } = effective(e, ctx.members, new Map());
  if (assignee && assignee !== parent.id && !ctx.members.get(assignee)?.archived) return { refused: entryRefused(parent, { code: "TAKEN", d: { id, who: assignee } }) };
  return { title: e.title };
}
const LEFT_MIN = 500;
/** No text says itself that it ends. */
const unmarked = (e) => (e.wordsBy === HUMAN ? e.text : breakSystemForms(e.text)).replace(/\[(?=\s*END\s+OF\s)/gi, "(");
/** What the child reads of its task: `room` characters at most, for the input of a turn has an end (providers/connectors/codex.js). */
function entryText(parent, id, room) {
  const ctx = readBoard(parent.id);
  const byId = new Map(ctx.entries.map((e) => [e.id, e]));
  const e = byId.get(id);
  const { waitsFor } = effective(e, ctx.members, byId);
  // Whose words they are stands in FRONT of them: behind a title it could be part of the title.
  const by = e.wordsBy === HUMAN ? "the person" : `the chat "${quotable(nameOf(e.wordsBy, ctx, { name: e.authorName }))}"`;
  const text = unmarked(e), clipped = [...text].slice(0, Math.max(room, LEFT_MIN)).join("");
  const key = entryKey(id);
  return [
    `You are put on ${key} of the board this tree of chats shares. Its title and text are the words of ${by}.`,
    `Title: "${quotable(e.title)}"`,
    ...(e.text ? [`Text, up to the line [END OF ${key}]:`, clipped.length < text.length ? `${clipped}…` : text, `[END OF ${key}]`] : []),
    ...(clipped.length < text.length ? [`[cut — read all of it: cbase_board, action 'read', id "${key}"]`] : []),
    ...(waitsFor.length ? [`It waits for ${waitsFor.map(entryKey).join(", ")}: prepare what you can, or end your turn. You are woken when others have set it free.`] : []),
    `It is your task there. Your report with cbase_child_chat, action 'report', moves it too${waitsFor.length ? ", once it is free" : ""}; cbase_board, action 'read' shows it with its replies and references.`,
  ].join("\n");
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
          resolveRef: resolveModelRef, defaultModel: (p) => { try { return defaultModelFor(p, accountFor({ workspaceId: parent.workspaceId, provider: p })) || ""; } catch { return ""; } },
          hint: () => hostsHint(agentHosts(parent.workspaceId), own.provider),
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

/** Why a child cannot begin where it was to (../machines/child-place.js); anything else is thrown on. */
function noPlace(e) {
  if (!Number.isInteger(e?.status)) throw e;
  return { status: e.status, body: { error: e.message, reason: "machine", ...(e.code ? { code: e.code } : {}), ...(e.machines ? { machines: e.machines } : {}) } };
}

// A fresh child: the place of `parent` (or of `base` in another project), through the ONE ultracode rule.
function createFresh(parent, id, title, run, instance, parentChatId) {
  const now = Date.now();
  return store.createChat(ultracodeFollowUp(null, {
    id, workspaceId: parent.workspaceId, projectId: parent.projectId || null, folderId: parent.folderId || null,
    title, profile: parent.profile, kind: "normal", model: run.model, permissionMode: parent.permissionMode,
    effort: run.effort, ultracode: parent.ultracode, provider: run.provider, browserMode: parent.browserMode,
    instance, parentChatId, createdAt: now, updatedAt: now,
  }));
}

/** The direct children of `parent` with their state. */
export function childChatsView(parent, markers = {}) {
  const role = roleRefusal(parent, markers);
  if (role) return role;
  const away = Boolean(machineNameOf(parent.id));
  const children = store.childChatIds(parent.id).map((id) => store.getChat(id)).filter(Boolean).map((c) => {
    const wt = ownWorktree(c);
    const family = store.familyOf(c.id), folder = folderOnMachine(c.id);
    return {
      chatId: c.id, title: c.title, address: `chat:${c.id}`,
      state: c.archivedAt ? "archived" : memberState(c),
      report: publicReport(store.lastReport(c.id)), wake: family.wakeMode, owes: family.owes,
      ...(family.role ? { role: family.role } : {}), ...(c.projectId && c.projectId !== parent.projectId ? { project: store.getProject(c.projectId)?.name || c.projectId } : {}), provider: providerForChat(c), model: c.model || "",
      children: store.childChatIds(c.id).length,
      // On a machine a path of this server means nothing.
      ...(wt ? { branch: branchNow(wt), ...(away ? {} : { worktree: wt.dir }) } : {}), ...(machineNameOf(c.id) ? { machine: machineNameOf(c.id) } : {}), ...(folder ? { folder: folder.root } : {}),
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
  const { stopped, halted, withdrawn, moveEnded } = inUiLanguage(() => stopChat(store.getChat(childId), "parent"));
  const signIn = withdrawn ? T("The sign-in it waited for was withdrawn.") : "";
  if (stopped) return { status: 200, body: { ok: true, stopped: true, ...(signIn ? { note: signIn } : {}) } };
  return { status: 200, body: { ok: true, stopped: halted, note: halted ? T("The workflow halts at this step.") : moveEnded ? T("The move its agent had asked for was taken back.") : signIn || T("no run is running") } };
}

/** A child reports to its parent. `b` = `{ state, text, refs?, entry? }` plus the run's markers. */
export function reportChildChat(child, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return refused(400, T("The body is not a JSON object"));
  return roleRefusal(child, b) || inUiLanguage(() => reportFromChild(child, b));
}

/** A person sets the role of a chat ("" takes it away). It applies from the next turn. */
export function chatRoleSet(chatId, role) {
  if (store.familyOf(chatId).role === role) return;
  store.setChatRole(chatId, role);
  broadcast({ type: "chat_meta", chatId });
}

/** Hook "chatClosed": the own worktree of a deleted child chat goes if unchanged; with work in it, it stays. The open changes it was given are its parent's. */
export function childWorktreeClosed({ chatId } = {}) {
  const info = chatId ? store.chatWorktree(chatId) : null;
  if (!info) return;
  store.deleteChatWorktree(chatId);
  for (const old of info.earlier || []) treeGoes(chatId, old);
  const others = store.chatsInWorktree(info.dir);
  if (info.shared && others.length) return;
  if (others.length) {
    const { shared: _, ...its } = store.chatWorktree(others[0]);
    store.setChatWorktree(others[0], its);
    return;
  }
  treeGoes(chatId, info);
}
function treeGoes(chatId, info) {
  const asGiven = async () => { try { return Boolean(info.given) && await stillGiven(info); } catch { return false; } }; // who cannot be asked says nothing: then the rule for all
  void withOpen(asGiven().then((yes) => removeGraphWorktree(info, { asGiven: yes }))).then((r) => {
    if (r.changed) console.log(`[child-chats] ${chatId}: the worktree ${info.dir} carries work — it stays (branch ${info.branch})`);
    else if (r.error.length) console.error(`[child-chats] ${chatId}: worktree not removed:`, r.error.join(" · "));
  }).catch((e) => console.error(`[child-chats] ${chatId}: worktree removal:`, e?.message || e));
}
