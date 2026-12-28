// The folder of its own a chat gets that does not exist yet (chats/child-chats.js; machines/home.js `given`). The folder comes first: whoever ends the call
// that wants the chat, and a crash in the middle, then leave no chat without a task and without its place, only a folder nobody ever worked in. So its row in
// `chat_worktrees` is there before the first `git worktree add`, marked `half`, and says what has to go.
//
//   halfTree(id)          → the `plan` of createGraphWorktree for the chat `id` that is to be; also called with what stands when it is done
//   treeStands(id)        there is the chat now, in the same tick → the `info` of its folder, or null: it has none
//   dropTree(id)          nobody wants it any more: folder, branch and row go. One that cannot go now keeps its row for the next start. Never throws
//   clearHalfTrees()      server.js, at the start: what the last run of the server left
import * as store from "../store.js";
import { removeGraphWorktree } from "./worktree.js";

const making = new Set(); // of this run of the server
export const halfTree = (id) => (info) => { making.add(id); store.setChatWorktree(id, { ...info, half: true }); };

export function treeStands(id) {
  making.delete(id);
  const row = store.chatWorktree(id);
  if (!row) return null;
  const { half: _, ...info } = row;
  store.setChatWorktree(id, info);
  return info;
}

export async function dropTree(id) {
  const info = store.chatWorktree(id);
  if (info) {
    const { removed, changed, postWork, error } = await removeGraphWorktree(info, { halfCreated: true });
    if (!removed || error.length) console.warn(`[child-chats] ${id}: the folder of a chat that did not begin (${info.dir})${removed ? "" : " stays"}: ${error.join(" · ") || (changed ? "its branch has commits" : "its container is stopped")}`);
    // With commits on it, it is somebody's work after all, and no later start asks again. `postWork`: noted there already.
    if (removed || changed || postWork) store.deleteChatWorktree(id);
  }
  making.delete(id);
}

export function clearHalfTrees() {
  const ids = store.worktreesWithoutChat().filter((id) => !making.has(id) && store.chatWorktree(id)?.half);
  return Promise.all(ids.map(dropTree)).then(() => ids.length);
}
