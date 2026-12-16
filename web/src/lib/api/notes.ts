// Notes on the code map's functions (spec "Notizen an Funktionen der Codekarte", NO1–NO4): the web's seam to the server. Short
// markdown notes per function, kept per project (not per instance); a note whose function left the graph stays (an orphan).
//
//   GET    /api/projects/:pid/notes                      -> { notes }  newest updated first
//   POST   /api/projects/:pid/notes  { fn, file, name, text } -> 201 { note }  (400 on empty or too long text, missing fn)
//   PATCH  /api/notes/:id            { text }             -> { note }  (404 unknown)
//   DELETE /api/notes/:id                                 -> 204
//
// The ONE place that knows these paths and shapes: every answer goes through `normCodeNote` (a note without its id or function
// drops). A leaf in lib/api: it imports only `./core.js` (web/test/codemap-notes.test.mjs compiles it alone).
import { api } from "./core.js";

export type CodeNote = { id: string; fn: string; file: string; name: string; text: string; createdAt: string; updatedAt: string };
/** The server's cap on a note's text (after trim). */
export const NOTE_MAX = 8000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function normCodeNote(raw: unknown): CodeNote | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id), fn = str(raw.fn);
  if (!id || !fn) return null;
  const createdAt = str(raw.createdAt);
  return { id, fn, file: str(raw.file), name: str(raw.name) || fn, text: str(raw.text), createdAt, updatedAt: str(raw.updatedAt) || createdAt };
}
export function normCodeNotes(raw: unknown): CodeNote[] {
  const list = isObj(raw) && Array.isArray(raw.notes) ? raw.notes : [];
  return list.map(normCodeNote).filter((x): x is CodeNote => x !== null);
}

export type NotesTransport = <T = unknown>(url: string, opts?: RequestInit) => Promise<T>;
let transport: NotesTransport = api;
/** Tests only: replace the way to the server (null = `api` again). */
export function setNotesTransport(t: NotesTransport | null): void { transport = t ?? api; }

const enc = encodeURIComponent;
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
const noteOf = (r: unknown): CodeNote => {
  const note = normCodeNote(isObj(r) ? r.note : null);
  if (!note) throw new Error("no note in the answer");
  return note;
};

export async function notesList(projectId: string): Promise<CodeNote[]> {
  return normCodeNotes(await transport(`/api/projects/${enc(projectId)}/notes`));
}
export async function notesCreate(projectId: string, body: { fn: string; file: string; name: string; text: string }): Promise<CodeNote> {
  return noteOf(await transport<unknown>(`/api/projects/${enc(projectId)}/notes`, json("POST", { fn: body.fn, file: body.file, name: body.name, text: body.text.trim() })));
}
export async function notesPatch(id: string, text: string): Promise<CodeNote> {
  return noteOf(await transport<unknown>(`/api/notes/${enc(id)}`, json("PATCH", { text: text.trim() })));
}
export async function notesDelete(id: string): Promise<void> {
  await transport(`/api/notes/${enc(id)}`, { method: "DELETE" });
}
