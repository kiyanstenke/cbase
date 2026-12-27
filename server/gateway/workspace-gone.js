// A workspace was deleted in the user's container: what the GATEWAY keeps for it goes too — the places of the vault's entries
// (vault-store.js dropPlaces), the public links to files of its chats and chat folders (public-links.js), and what was wished for or allowed for it
// and its projects on the connected machines (machines.js dropGrants). Nothing on a machine is deleted by this: it only starts nothing for them any more.
//
// The container says what fell (`workspace_deleted` on its event stream, server/backend/electron/server/workspaces/erase.js), and what a
// container says is a claim: it counts only for a workspace whose deletion a signed-in person sent through this gateway (`asked`).
// Then it can take away nothing but places, links and permissions of this one user — never give any. The event and not the answer to the request: a
// deletion may outlast the connection it was asked on. After a restart of the gateway in between, what was asked is forgotten: a place that
// no longer exists stays in the entry and lets nobody in, a link to a deleted file is dead by itself, and so is a permission for what is gone.
import { checkSource } from "./public-links.js";

const DELETE_PATH = /^\/api\/workspaces\/([0-9a-f-]{1,64})\/?$/;
const ASKED_MAX = 50; // per user; the oldest go
const ids = (v) => new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === "string"));

/** `links`: users.js publicLinkStore; `dropPlaces(userId, { workspaceId, projectIds })`: vault-store.js; `dropGrants`, the same: machine-routes.js; `placesChanged(userId)`:
 *  some places went, and the container hears which websites are a project's own now (vault-grants.js ownedChanged): a login allowed in a project that stays had its places
 *  written anew. */
export function workspaceGone({ links, dropPlaces, dropGrants, placesChanged = () => {} }) {
  const asked = new Map(); // userId → the workspaces whose deletion was sent
  return {
    /** A signed-in person's request on its way to the container. */
    request(userId, method, pathname) {
      const id = method === "DELETE" ? DELETE_PATH.exec(pathname)?.[1] : null;
      if (!id) return;
      const mine = asked.get(userId) ?? new Set();
      mine.delete(id);
      mine.add(id);
      while (mine.size > ASKED_MAX) mine.delete(mine.values().next().value);
      asked.set(userId, mine);
    },
    /** An event of the user's container (push.js). */
    event(userId, event) {
      if (event?.type !== "workspace_deleted" || !asked.get(userId)?.delete(event.workspaceId)) return;
      const gone = { workspaceId: event.workspaceId, projectIds: [...ids(event.projectIds)] };
      if (dropPlaces(userId, gone)) placesChanged(userId);
      dropGrants(userId, gone);
      const chats = ids(event.chatIds), folders = ids(event.folderIds);
      for (const row of links.list(userId)) {
        let s = null;
        try { s = checkSource(JSON.parse(row.source)); } catch { /* unreadable: it leads nowhere anyway */ }
        if (s && (chats.has(s.chatId) || chats.has(s.from) || folders.has(s.folderId))) links.remove(userId, row.id);
      }
    },
  };
}
