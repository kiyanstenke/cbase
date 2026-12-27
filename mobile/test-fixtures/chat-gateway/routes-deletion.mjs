// The list of the workspaces, their names and their deletion, in memory. The shapes, codes and events are the backend's
// (workspaces/erase.js, routes.js); web/test/ios-workspace-settings.test.mjs holds the two against each other.
//   POST /fixture/deletion { running?, stops?, terminals?, machines?, files?, unsaved?, leftBehind?, onMachines? }   what GET …/deletion and …/deletion/files say, laid over the seed
//   POST /fixture/deletion { language: "de" }               the language of the server's sentences, those of `running` and `stops` too
//   POST /fixture/deletion { deleted: "<id>" }              somebody else deletes this workspace
//   GET  /fixture/deletion                                  { calls: [{ method, id, body }] }: the renamings and deletions that came
import { T, setUiLang } from "../../../server/backend/electron/server/i18n.js";
import { choiceOf } from "./routes-accounts.mjs";
import { S, json, body, globalEvent, chatId, projectId, workspace, workspace2, NEXT } from "./state.mjs";

let names, gone, more, calls;
export function resetDeletion() {
  names = new Map();
  gone = new Set();
  more = {};
  calls = [];
}
resetDeletion();

/** The workspaces there are now, under the names they have now. */
export const listedWorkspaces = () => (S.secondWorkspace ? [workspace, workspace2] : [workspace]).filter((w) => !gone.has(w.id)).map((w) => ({ ...w, name: names.get(w.id) ?? w.name }));

const withChoice = (w) => ({ ...w, accounts: choiceOf(w.id) });
const said = (rows) => (rows ?? []).map((r) => ({ ...r, text: T(r.text) }));
const openWork = () => said(more.running);
const seed = (w) => ({
  id: w.id, name: w.name,
  counts: { projects: 1, chats: 12, archivedChats: 4, scheduledJobs: 1, workflows: 0, credentials: 3, importedWebsites: 2 },
  running: openWork(),
  stops: said(more.stops),
  terminals: more.terminals ?? 0,
  copies: [],
  machines: more.machines ?? [],
  files: { path: w.path, exists: true, deletable: true, code: null, reason: null, ...more.files, containers: more.files?.containers ?? true, outside: more.files?.outside ?? [] },
});
/** Its chats, folders and projects as the server names them in the event. */
const REPO = { path: "", branch: "main", remote: true, commits: 2, changes: 1, stashes: 0, ignored: [] };
const reading = () => {
  const now = { projects: [{ projectId, projectName: "Till", missing: false, unreadable: false, repos: [REPO], loose: [], closed: [] }], beside: { unreadable: false, repos: [], loose: [], closed: [] }, ...more.unsaved };
  return { seen: JSON.stringify(now), ...now };
};
const stayed = () => ({ ...(more.leftBehind ? { leftBehind: more.leftBehind } : {}), ...(more.onMachines ? { onMachines: more.onMachines } : {}) });
const event = (w) => ({ type: "workspace_deleted", workspaceId: w.id, name: w.name, projectIds: w.projects.map((p) => p.id), chatIds: w.id === workspace.id ? [chatId] : [], folderIds: [], ...stayed() });

export async function routesDeletion(ctx) {
  const { req, res, path, method } = ctx;
    if (path === "/fixture/deletion" && method === "GET") return json(res, 200, { calls });
    if (path === "/fixture/deletion" && method === "POST") {
      const b = (await body(req)) || {};
      const w = listedWorkspaces().find((x) => x.id === b.deleted);
      if (w) { gone.add(w.id); globalEvent(event(w)); return json(res, 200, { ok: true }); }
      const { language, ...rest } = b;
      if (language) setUiLang(language);
      more = { ...more, ...rest };
      return json(res, 200, { ok: true });
    }
    if (path === "/api/workspaces" && method === "GET") return json(res, 200, listedWorkspaces().map(withChoice));
    const at = path.match(/^\/api\/workspaces\/([^/]+)(\/deletion(?:\/files)?)?$/);
    if (!at) return NEXT;
    const w = listedWorkspaces().find((x) => x.id === at[1]);
    if (!w) return json(res, 404, { error: "workspace not found" });
    if (!at[2] && method === "GET") return json(res, 200, withChoice(w));
    if (at[2] === "/deletion" && method === "GET") return json(res, 200, seed(w));
    if (at[2] === "/deletion/files" && method === "GET") return json(res, 200, reading());
    if (at[2]) return NEXT;
    if (method === "PATCH") {
      const b = (await body(req)) || {};
      calls.push({ method, id: w.id, body: b });
      names.set(w.id, String(b.name));
      globalEvent({ type: "workspace_renamed", workspaceId: w.id, name: String(b.name) });
      return json(res, 200, { ok: true });
    }
    if (method === "DELETE") {
      const b = (await body(req)) || {};
      calls.push({ method, id: w.id, body: b });
      if (typeof b.name !== "string" || !b.name.trim()) return json(res, 400, { code: "NAME_REQUIRED", error: T("Send the name of the workspace along to delete it.") });
      const reads = (n) => n.normalize("NFC").trim().replace(/\s+/g, " ");
      if (reads(b.name) !== reads(w.name)) return json(res, 409, { code: "NAME_MISMATCH", name: w.name, error: T`The workspace is called “${w.name}” — nothing was deleted.` });
      if (b.files === true && b.seen !== null && typeof b.seen !== "string") return json(res, 400, { code: "SEEN_REQUIRED", error: T("Look first at what would be lost with the files (“seen”).") });
      const open = openWork();
      if (open.length) return json(res, 409, { error: T`The workspace cannot be deleted right now — open work in ${new Set(open.map((o) => o.chatId)).size} chat(s): ${open.map((o) => o.text).join(" · ")}`, open });
      if (b.files === true && b.seen !== null && b.seen !== reading().seen) return json(res, 409, { code: "FILES_CHANGED", error: ["The files have changed since you looked.", "Nothing was deleted.", "Look again at what would be lost, and delete again."].map((x) => T(x)).join(" "), unsaved: reading() });
      gone.add(w.id);
      globalEvent(event(w));
      return json(res, 200, { ok: true, removedChats: 0, ...(b.files === true ? { filesDeleted: true } : {}), ...stayed(), note: b.files === true ? T("The files on the server are deleted.") : T("The folder on disk is kept.") });
    }
    return NEXT;
}
