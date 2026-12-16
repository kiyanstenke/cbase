// The notes a human writes on functions of the code map (notes/): several short markdown notes per function, per PROJECT (every
// instance and every device sees the same), written only by people (web, iOS) — agents read them (cbase_codemap, the context
// block of a question thread).
//   code_notes   ONE row per note: the function id of the code map (`<file>#<name>`), the file and the display name at creation,
//                the text (trimmed, notes/contract.js NOTE_MAX), created/updated in ms
// A note on a function the map no longer has stays (the clients list it as orphaned). No foreign keys: deleting a project or a
// workspace deletes its notes (store/workspaces.js, both delete paths). Registration "notes" in store.js.
import { db } from "./db.js";

function initNotesSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS code_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      fn TEXT NOT NULL,
      file TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_code_notes_project ON code_notes(project_id, fn);
  `);
}

const iso = (ms) => new Date(Number(ms) || 0).toISOString();
const mapNote = (r) => ({
  id: r.id, projectId: r.project_id, fn: r.fn, file: r.file, name: r.name, text: r.text, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
});
const NEWEST_FIRST = "ORDER BY updated_at DESC, created_at DESC, rowid DESC";

/** A new note (fields already checked, notes/contract.js noteFields). → the note. */
function addCodeNote(projectId, { id, fn, file = "", name = "", text, at = Date.now() }) {
  db.prepare("INSERT INTO code_notes (id, project_id, fn, file, name, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(String(id), String(projectId), String(fn), String(file), String(name), String(text), at, at);
  return codeNote(id);
}

/** One note, or null. */
function codeNote(id) {
  const r = db.prepare("SELECT * FROM code_notes WHERE id = ?").get(String(id));
  return r ? mapNote(r) : null;
}

/** The notes of a project, newest updated first. */
const codeNotes = (projectId) => db.prepare(`SELECT * FROM code_notes WHERE project_id = ? ${NEWEST_FIRST}`).all(String(projectId)).map(mapNote);

/** A new text for a note. → the note, or null for an unknown id. */
function updateCodeNote(id, text, at = Date.now()) {
  const changed = db.prepare("UPDATE code_notes SET text = ?, updated_at = ? WHERE id = ?").run(String(text), at, String(id)).changes > 0;
  return changed ? codeNote(id) : null;
}

/** Delete a note. → whether it existed. */
const deleteCodeNote = (id) => db.prepare("DELETE FROM code_notes WHERE id = ?").run(String(id)).changes > 0;

export { initNotesSchema, addCodeNote, codeNote, codeNotes, updateCodeNote, deleteCodeNote };
