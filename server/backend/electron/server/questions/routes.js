// Routes of the code map's question threads (./threads.js; contract in ./README.md):
//   GET    /api/projects/:pid/questions?archived=0|1&q=&fn=   → { threads }
//   GET    /api/projects/:pid/questions/marks                 → { counts }
//   POST   /api/projects/:pid/questions                       { text, context, instance, provider?, model?, effort? } → 201 { thread }
//   POST   /api/projects/:pid/questions/warm                  { instance, provider, model, effort } → { ok, warmed }
//   GET    /api/questions/prefs                               → QuestionPrefs
//   PUT    /api/questions/prefs                               QuestionPrefs → QuestionPrefs
//   POST   /api/questions/:id/ask                             { text, context } → { ok } (409 while running)
//   PATCH  /api/questions/:id                                 { title?, pinned?, archived?, provider?, model?, effort? } → { thread }
//   DELETE /api/questions/:id                                 → 204 (409 unless archived)
//   GET    /api/questions/:id/turns                           → { turns }
//   POST   /api/questions/:id/stop                            → { ok }
//   POST   /api/questions/:id/http                            the MCP tool cbase_instance_http (./http.js)

import { NEXT, readBody, readBodyOrEmpty, send } from "../runtime/http.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { deleteChatPermanently } from "../chats/erase.js";
import {
  askThread, createThread, deleteThread, listThreads, patchThread, putQuestionPrefs, questionPrefs, stopThread, threadMarks, threadOf, threadTurns, warmThread,
} from "./threads.js";
import { instanceHttp } from "./http.js";

const answer = (res, r) => {
  if (r.status === 204) { res.writeHead(204); res.end(); return; }
  return send(res, r.status, r.body);
};

export async function questionRoutes(ctx) {
  const { req, res, url, p, m } = ctx;
  const inProject = /^\/api\/projects\/([^/]+)\/questions(\/marks|\/warm)?$/.exec(p);
  if (inProject) {
    const project = store.getProject(decodeURIComponent(inProject[1]));
    if (!project) return send(res, 404, { error: T("Project not found") });
    const tail = inProject[2] || "";
    if (tail === "" && m === "GET") {
      const fn = url.searchParams.get("fn") || "";
      return answer(res, await listThreads(project, { archived: url.searchParams.get("archived") === "1", q: url.searchParams.get("q") || "", fn }));
    }
    if (tail === "" && m === "POST") return answer(res, await createThread(project, await readBody(req)));
    if (tail === "/marks" && m === "GET") return answer(res, await threadMarks(project));
    if (tail === "/warm" && m === "POST") return answer(res, warmThread(project, await readBodyOrEmpty(req)));
    return send(res, 405, { error: "method not allowed" });
  }
  if (!p.startsWith("/api/questions/")) return NEXT;
  if (p === "/api/questions/prefs") {
    if (m === "GET") return send(res, 200, questionPrefs());
    if (m === "PUT") return answer(res, putQuestionPrefs(await readBody(req)));
    return send(res, 405, { error: "method not allowed" });
  }
  const one = /^\/api\/questions\/([^/]+)(\/ask|\/turns|\/stop|\/http)?$/.exec(p);
  if (!one) return NEXT;
  const id = decodeURIComponent(one[1]);
  const sub = one[2] || "";
  // The HTTP tool checks the chat itself (403 for a chat that is no running question thread — the caller is a run, not the UI).
  if (sub === "/http" && m === "POST") return answer(res, await instanceHttp(id, await readBody(req)));
  const chat = threadOf(id);
  if (!chat) return send(res, 404, { error: T("question thread not found") });
  if (sub === "" && m === "PATCH") return answer(res, await patchThread(chat, await readBody(req)));
  if (sub === "" && m === "DELETE") return answer(res, deleteThread(chat, deleteChatPermanently));
  if (sub === "/ask" && m === "POST") return answer(res, askThread(chat, await readBody(req)));
  if (sub === "/turns" && m === "GET") return answer(res, await threadTurns(chat));
  if (sub === "/stop" && m === "POST") return answer(res, stopThread(chat));
  if (m !== "GET") return send(res, 405, { error: "method not allowed" });
  return NEXT;
}
