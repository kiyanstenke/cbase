// Forking a chat as ONE function — a new chat with the copied history and the inherited CLI session (`fork_pending` makes the
// first run split off a session of its own via --fork-session; the original stays untouched). Where the session cannot be branched off —
// a provider without `caps.fork`, or a child chat at another provider — the fork has no session, and its first input carries the copied
// history as text (runs/fork-history.js): the same marker, no session beside it. Two callers: the route
// `POST /api/chats/:id/fork` (runs/routes.js — the human's fork, with the genus check `forkRefusal` before it) and the start of
// an agent's child chat with `fork: true` (./child-chats.js). The checks stay with the callers; this only creates.

import crypto from "node:crypto";
import * as store from "../store.js";
import * as artifactStore from "../artifacts.js";
import { T } from "../i18n.js";
import { PROVIDERS, providerForChat } from "../providers/index.js";
import { instanceNameForChat, machineCopyOf } from "../runs/instance.js";
import { depositHint } from "../runs/hints.js";
import { summaryBefore } from "../runs/fork-history.js";
import { deleteChatPermanently } from "./erase.js";
import { treeRoot } from "./genus.js";
import { ultracodeFollowUp } from "./ultracode.js";

/** Can a fork of `chat` at `provider` branch off its session? Only then does it matter whether the session is known yet. */
export const branchesSession = (chat, provider = providerForChat(chat)) => provider === providerForChat(chat) && PROVIDERS[provider]?.caps?.fork === true;

/**
 * Fork `chat`. → the new chat row.
 * `child` (an agent's child chat, ./child-chats.js): `{ id, title, parentChatId, run }` — the fork then carries that title and parent, `run` =
 * its provider, model and effort (without it the original's), `instance` = where it begins, `asText`: without the session, which lies elsewhere,
 * and it says itself where it works (./child-chats.js), so no hint about a copy is deposited. Without it the human's
 * fork as before: title "Fork: …", no parent, it begins in main.
 */
export function forkChat(chat, { child = null } = {}) {
  const id = chat.id;
  const now = Date.now();
  // The memory FRESH from the row: an agent forks from inside its own turn (cbase_child_chat), and `chat` may be older than the
  // session that turn has opened meanwhile. After a compaction the memory is not a session but the summary the next one begins
  // with — it goes along (the original keeps its own).
  const parent = store.getChat(id) || chat;
  const branches = !child?.asText && branchesSession(chat, child?.run?.provider);
  const parentSession = branches ? parent.claudeSessionId || null : null;
  // The fork is a Coding chat like its original and stays in its folder — it keeps working on the same thing.
  // The schedule binding (`scheduleId`/`scheduleRunId`) does NOT go along: a fork is no run of the schedule —
  // otherwise it would stand as a second chat of the same run in its list, carry the clock marker and die
  // with the schedule. It stays in its folder as an ordinary conversation.
  // The folder goes along only if it is a Coding folder: a manager folder (legacy of a mixed folder) is not
  // continued — then the folder drops instead of refusing the fork (it was not chosen, only inherited).
  const inheritedFolder = chat.folderId ? store.getChatFolder(chat.folderId) : null;
  const forkFolder = inheritedFolder && inheritedFolder.kind !== "manager" ? inheritedFolder.id : null;
  // The fork inherits level and ultracode toggle each on its own — through the ONE rule.
  // Row, history and fork marker in ONE go (store/chats.js createFork): row by row in autocommit would be one
  // fsync per row, the event loop would stall linearly with the history's length, and an error midway would
  // leave half a fork without `fork_pending`.
  // The own choice of level goes along (`effortOwn`).
  // The target goes along with its pause (`goalPaused`): otherwise a paused target would wake in the fork at
  // the first run — in the system prompt, with judge and continuation — without the human having resumed it.
  const forked = store.createFork(id, ultracodeFollowUp(null, {
    id: child?.id || crypto.randomUUID(), workspaceId: chat.workspaceId, projectId: chat.projectId, folderId: forkFolder,
    title: child ? child.title : `Fork: ${chat.title}`.slice(0, 120), profile: chat.profile, kind: "normal",
    model: chat.model, permissionMode: chat.permissionMode, effort: chat.effort, ultracode: !!chat.ultracode,
    provider: providerForChat(chat), browserMode: child ? chat.browserMode : "",
    ...(child ? { ...child.run, instance: child.instance, parentChatId: child.parentChatId } : {}), createdAt: now, updatedAt: now,
  }), { claudeSessionId: parentSession, forkPending: parentSession || !branches || parent.forkPending ? 1 : 0, contextSummary: parent.contextSummary || (branches ? "" : summaryBefore(id)), goal: child ? "" : chat.goal || "", goalPaused: !child && chat.goalPaused && String(chat.goal || "").trim() ? 1 : 0, titled: 1, effortOwn: chat.effortOwn ? 1 : 0, updatedAt: now });
  store.dropOpenLoginCards(forked.id, id); // an open sign-in card belongs to the original, whose agent waits
  // The agenda goes along as a copy: the fork keeps working on the same plan, and from here each keeps its own. Not into a
  // child chat — like the target (goal) above: the child has its own task; the parent's goal and plan would let the goal
  // gate and the agenda's review gate drive it toward the parent's work.
  try { artifactStore.copyChatArtifacts(id, forked.id); if (!child) store.copyAgenda(id, forked.id); }
  catch (e) {
    // The half-created fork goes through the ONE closing path like every deleted chat — it has no shells and
    // no subagents yet, but a second, shorter list would be the one forgotten at the next attachment.
    deleteChatPermanently(forked);
    throw e;
  }
  const root = treeRoot(id);
  if (child) {
    // It may begin with its parent's session, but of the board it is told what every child is told first, and that what its parent was told
    // there of tasks and questions is not meant for it (../board/digest.js INHERITED).
    if (store.boardVersion(root)) store.setBoardSeen(forked.id, { rootId: root, logId: 0, pinned: {}, forgotten: true, inherited: true });
    return store.getChat(forked.id);
  }
  // Its role is part of what this chat is (a child gets its own at the start).
  store.setChatRole(forked.id, store.familyOf(id).role);
  // It has no part in the original's board, but its history tells of it: what the original was told goes along, and its first digest says
  // that none of it applies here (../board/digest.js LEFT_TREE).
  const from = store.boardVersion(root) ? root : store.boardSeen(id)?.rootId ?? root; // the original may not have heard yet that it left one
  if (from !== root || store.boardVersion(root)) store.setBoardSeen(forked.id, { rootId: from, logId: 0, pinned: {} });
  // A fork begins in main — even if the original works in a copy (it does not inherit `chats.instance`); the
  // silent hint says so (its files and git states are main's, not the copy's): where the original works, where
  // the fork works, and how it switches (cbase_switch_instance; the human via the instance choice in the chat).
  // A copy belongs to no chat — the fork agent must not take it for foreign property.
  try {
    const copy = instanceNameForChat(id, chat.projectId);
    if (machineCopyOf(copy)) depositHint(forked.id, () => T("This chat is a fork of a chat that works on a connected machine of the person. This fork works on the server: files, commits and open changes of the original's folder there are not here."));
    else if (copy !== "main") {
      const name = copy.replace(/^copy-/, "");
      depositHint(forked.id, () => T`This chat is a fork of a chat that works in ${copy} (the project's copy "${name}"). This fork works in main; what is in the copy shows up there only after fetching (copy/${name}/… in the main instance). Switching into the copy works with cbase_switch_instance (instance "${copy}").`, { source: "stack-copy" });
    }
  } catch (e) { console.error(`[fork] ${forked.id}: hint about the original's copy not deposited:`, e?.message || e); }
  return store.getChat(forked.id);
}
