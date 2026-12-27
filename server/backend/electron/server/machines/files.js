// Files, git and terminal of a chat that works on a connected machine: `/api/chats/:id/code/<path of the code view>` — the paths and answers of
// `/api/projects/:id/<path>` (devtools/code-route.js), for a chat without a project too. The chat says where, nothing else does.
// `?instance=machine-<copy>`: the folder the asking view was opened on. If the chat works elsewhere by now, that is a 409: a tab that still shows
// the old folder must neither show nor write a file of the new one under its name.
//   machineCodeRoutes(ctx)   sub-slice of chats/routes.js
import { codeRoute, liesUnderCodeRoute, notThere } from "../devtools/code-route.js";
import { T } from "../i18n.js";
import { instanceOfChat, placeOf } from "../runs/instance.js";
import { NEXT, send } from "../runtime/http.js";

export async function machineCodeRoutes(ctx) {
  const { req, res, url, m, id, sub, chat } = ctx;
  if (!sub.startsWith("/code/")) return NEXT;
  const way = sub.slice("/code".length);
  if (!liesUnderCodeRoute(way)) return NEXT;
  let inst;
  try { inst = instanceOfChat(chat); } catch (e) { return send(res, Number(e?.status) || 409, { ...(e?.code ? { code: e.code } : {}), error: String(e?.message || e) }); }
  if (placeOf(inst) !== "machine") { const no = notThere(T("This chat does not work on a connected machine.")); return send(res, no.status, { code: no.code, error: no.message }); }
  const meant = url.searchParams.get("instance");
  if (meant !== null && meant !== chat.instance) { const no = notThere(T("This chat works in another folder by now.")); return send(res, no.status, { code: no.code, error: no.message }); }
  const itself = `chat:${id}`;
  const answered = await codeRoute(inst.root, way, m, req, res, url, {
    workspaceId: chat.workspaceId,
    projectId: chat.projectId || null,
    instance: inst,
    instanceForChat: (chatId) => {
      if (String(chatId) !== id) throw Object.assign(new Error(T("This way belongs to another chat.")), { status: 400 });
      return inst;
    },
    sessionTag: () => itself,
  });
  if (answered) return undefined;
  return NEXT;
}
