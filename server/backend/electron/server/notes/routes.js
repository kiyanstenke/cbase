// Routes of the code map's notes on functions (contract in ./README.md; rows in ../store/notes.js):
//   GET    /api/projects/:pid/notes   → { notes } all notes of the project, newest updated first
//   POST   /api/projects/:pid/notes   { fn, file, name, text } → 201 { note } (400: fn missing, text empty or too long)
//   PATCH  /api/notes/:id             { text } → { note } (404 unknown)
//   DELETE /api/notes/:id             → 204 (404 unknown)
// Only people write notes: no MCP tool calls these routes, and the fence rejects them from a project container (rows "code-notes",
// projectbox/fence-table.js). Agents read them through cbase_codemap and the context block of a question thread.

import crypto from "node:crypto";
import { NEXT, readBody, send } from "../runtime/http.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { FN_MAX, LABEL_MAX, NOTE_MAX } from "./contract.js";

const str = (v) => (typeof v === "string" ? v : "");

/** The text of a note: trimmed, 1 to NOTE_MAX characters. → `{ text }` or `{ error }`. */
export function noteText(raw) {
  const text = str(raw).trim();
  if (!text) return { error: T("the note is empty") };
  if (text.length > NOTE_MAX) return { error: T`the note is longer than ${NOTE_MAX} characters` };
  return { text };
}

/** The fields of a new note. → `{ fields }` or `{ error }`. */
export function noteFields(b) {
  const fn = str(b?.fn).trim();
  if (!fn) return { error: T("fn is missing: the function id of the code map") };
  if (fn.length > FN_MAX) return { error: T`fn is longer than ${FN_MAX} characters` };
  const t = noteText(b?.text);
  if (t.error) return t;
  // The file and the name default to the id's parts (`<file>#<name>`), so an orphaned note still says what it was about.
  const hash = fn.indexOf("#");
  const file = (str(b?.file).trim() || (hash > 0 ? fn.slice(0, hash) : "")).slice(0, LABEL_MAX);
  const name = (str(b?.name).trim() || (hash >= 0 ? fn.slice(hash + 1) : fn)).slice(0, LABEL_MAX);
  return { fields: { fn, file, name, text: t.text } };
}

const view = ({ projectId: _p, ...note }) => note;

export async function noteRoutes(ctx) {
  const { req, res, p, m } = ctx;
  const inProject = /^\/api\/projects\/([^/]+)\/notes$/.exec(p);
  if (inProject) {
    const project = store.getProject(decodeURIComponent(inProject[1]));
    if (!project) return send(res, 404, { error: T("Project not found") });
    if (m === "GET") return send(res, 200, { notes: store.codeNotes(project.id).map(view) });
    if (m === "POST") {
      const f = noteFields(await readBody(req));
      if (f.error) return send(res, 400, { error: f.error });
      return send(res, 201, { note: view(store.addCodeNote(project.id, { id: crypto.randomUUID(), ...f.fields })) });
    }
    return send(res, 405, { error: "method not allowed" });
  }
  const one = /^\/api\/notes\/([^/]+)$/.exec(p);
  if (!one) return NEXT;
  const id = decodeURIComponent(one[1]);
  if (!store.codeNote(id)) return send(res, 404, { error: T("note not found") });
  if (m === "PATCH") {
    const t = noteText((await readBody(req))?.text);
    if (t.error) return send(res, 400, { error: t.error });
    return send(res, 200, { note: view(store.updateCodeNote(id, t.text)) });
  }
  if (m === "DELETE") { store.deleteCodeNote(id); res.writeHead(204); res.end(); return; }
  // Another method on a note: not ours — the next route function (and in the end the 404) answers.
  return NEXT;
}
