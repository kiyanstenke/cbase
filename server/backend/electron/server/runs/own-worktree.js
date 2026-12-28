// The worktree of its own a chat works in: that of a child chat (chats/child-chats.js), or the one a chat got on its way back from a connected machine
// (machines/home.js, `fromMachine`). It lies in ONE instance of ONE project: a chat that works anywhere else has none, although the row stays — with it the
// chat finds its folder again when it comes back there.
//
// SHARED. The code of a chat that came back is in its folder and nowhere else, so the child chats and background workflows it starts without a folder of
// their own work in that one, as they would in the project folder: their row names the same folder and, as `shared`, whose it is. The folder goes with
// the last of them (chats/child-chats.js childWorktreeClosed).
//
// ITS BRANCH is the one that is checked out there now, read from the folder (`branchNow`): the agent may have changed it, and so may a second way back.
// `info.branch` is only the name it was created with.
import fs from "node:fs";
import path from "node:path";
import { instanceFromIdentifier, instanceNameFromIdentifier } from "./instance.js";
import { readInRuntimeFolder } from "./runtime-limit.js";
import * as store from "../store.js";

/** What the row says (workflows/worktree.js `info`), or null: no row, or it belongs to another place. Whether the folder is there is not asked. */
export function ownWorktree(chat, instance = chat?.instance) {
  const info = chat ? store.chatWorktree(chat.id) : null;
  if (!info) return null;
  const its = info.identifier ? instanceNameFromIdentifier(info.identifier) : "main";
  // The child chat of a graph run works where its run began; its own column does not say so (runs/instance.js).
  const pinned = info.shared ? store.graphStartOfChild(chat.id) : null;
  const at = pinned ? instanceNameFromIdentifier(pinned.instance) : instance || "main";
  return its === at && (!info.projectId || info.projectId === chat.projectId) ? info : null;
}
/** The same, if its folder is there. */
export function ownTree(chat, instance) {
  const info = ownWorktree(chat, instance);
  return info && fs.existsSync(info.dir) ? info : null;
}

/** Chat `childId` works in the folder `parent` brought back from a machine, if it has one → that folder's `info`, or null */
export function shareTree(parent, childId, instance) {
  const tree = ownTree(parent, instance);
  if (!tree?.fromMachine) return null;
  joinTree(tree, parent.id, childId);
  return tree;
}
/** Chat `chatId` works in the folder `tree` of the chat `owner` from now on, whatever folder it had. */
export function joinTree(tree, owner, chatId, together = [chatId]) {
  const { stood: _, earlier: __, ...info } = tree;
  store.setChatWorktree(chatId, { ...info, shared: owner, ...earlierOf(chatId, together) });
}
/** The folder a chat leaves for another one stays in its row (`earlier`), so that it goes with the chat if nothing is in it (chats/child-chats.js). One in which somebody but
 *  `together` still works is theirs. → what the new row carries of it */
export function earlierOf(chatId, together = [chatId]) {
  const old = store.chatWorktree(chatId);
  if (!old) return {};
  const { earlier = [], stood: _, stays: __, shared, ...its } = old;
  const owned = !shared || store.chatWorktree(shared)?.dir !== old.dir;
  const all = [...earlier, ...(owned && store.chatsInWorktree(old.dir).every((c) => together.includes(c)) ? [its] : [])].slice(-20);
  return all.length ? { earlier: all } : {};
}

function headOf(info, target) {
  const instance = (info.identifier && instanceFromIdentifier(info.identifier)) || undefined; // undefined: the reader asks by the path
  const read = (p) => readInRuntimeFolder(p, { instance, encoding: "utf8", maxBytes: 4096 });
  const its = /^gitdir:\s*(.+)$/m.exec(read(path.join(target, ".git")))[1].trim();
  const head = read(path.join(path.resolve(target, its), "HEAD")).trim();
  return head.startsWith("ref: refs/heads/") ? head.slice("ref: refs/heads/".length) : `no branch, at ${head.slice(0, 12)}`;
}
/** The branch of this folder in words: of each repository where they differ. What cannot be read from here (a copy of the project has its repositories in its
 *  own container) is what the last way back found there (machines/home.js `now`), or what it was created with. */
export function branchNow(info) {
  const now = (info.repos || []).map((r) => {
    try { return [r.relPath || "", headOf(info, r.target)]; } catch { return [r.relPath || "", r.now || info.branch]; }
  });
  const names = [...new Set(now.map(([, name]) => name))];
  return names.length > 1 ? now.map(([rel, name]) => `${name} (in ${rel || "the project folder"})`).join(", ") : names[0] || info.branch;
}
