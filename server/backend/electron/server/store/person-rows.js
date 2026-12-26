// "A person has written": ONE rule over the user rows of chats. The role alone does not say it — the server writes under it too: a turn's
// cause decides (runs/queue.js). A row whose cause does not belong in the chat search is remembered there (`messages_fts_exempt`, chat-search.js).
// What does belong there and still is no person at the keyboard — the line of a scheduled run, the start command of a workflow — is
// remembered here. A row without a cause (old data) counts by its text: completion notices and messages of other agents carry a marker.
//
// `messages_fts_unattended`, `messages_fts_typed`: like the table beside them named so that the recorded runs, which read every column of
// the data tables, leave them out. A row falls with its message, and goes along when a history is copied (copyRowMarks).
//   messages_fts_typed   when a person typed a row that waited in the queue; without one it was typed when it was written
import { db } from "./db.js";
import { CHAT_SEARCH_EXEMPT, exemptChatSearch } from "./chat-search.js";

function initPersonRowsSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages_fts_unattended (id INTEGER PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS messages_unattended_gone AFTER DELETE ON messages BEGIN
      DELETE FROM messages_fts_unattended WHERE id = old.id;
    END;
    CREATE TABLE IF NOT EXISTS messages_fts_typed (id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS messages_typed_gone AFTER DELETE ON messages BEGIN
      DELETE FROM messages_fts_typed WHERE id = old.id;
    END;
  `);
}
/** The user row `id` was written by the server, although it reads like a person's. */
const rowUnattended = (id) => { db.prepare("INSERT OR IGNORE INTO messages_fts_unattended (id) VALUES (?)").run(Number(id)); };
/** The user row `id` was typed at `at`, before it was written. */
const rowTyped = (id, at) => { db.prepare("INSERT OR REPLACE INTO messages_fts_typed (id, at) VALUES (?, ?)").run(Number(id), Number(at)); };
/** The history of `from` was copied row by row into the empty chat `to`: what is remembered of its rows holds for the copies. In the caller's transaction. */
function copyRowMarks(from, to) {
  const rows = db.prepare(`WITH a AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n FROM messages WHERE chat_id = ?),
      b AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n FROM messages WHERE chat_id = ?)
    SELECT b.id, x.id AS exempt, u.id AS unattended, t.at AS typed FROM a JOIN b ON b.n = a.n LEFT JOIN messages_fts_exempt x ON x.id = a.id
      LEFT JOIN messages_fts_unattended u ON u.id = a.id LEFT JOIN messages_fts_typed t ON t.id = a.id
    WHERE x.id IS NOT NULL OR u.id IS NOT NULL OR t.id IS NOT NULL`).all(String(from), String(to));
  for (const r of rows) {
    if (r.exempt) exemptChatSearch(r.id);
    if (r.unattended) rowUnattended(r.id);
    if (r.typed) rowTyped(r.id, r.typed);
  }
}
/** Has a person written into one of these chats after the row `after` and since the time `since`? (The copy of a history has new rows of old times.) */
const personWrote = (chatIds, { after = 0, since = 0 } = {}) => chatIds.length > 0 && Boolean(db.prepare(`SELECT 1 FROM messages m
  WHERE m.id > ? AND COALESCE((SELECT t.at FROM messages_fts_typed t WHERE t.id = m.id), m.created_at) >= ? AND m.role = 'user' AND m.chat_id IN (${chatIds.map(() => "?").join(", ")})
    AND ${CHAT_SEARCH_EXEMPT.map(() => "instr(m.text, ?) <> 1").join(" AND ")}
    AND NOT EXISTS (SELECT 1 FROM messages_fts_exempt x WHERE x.id = m.id)
    AND NOT EXISTS (SELECT 1 FROM messages_fts_unattended x WHERE x.id = m.id) LIMIT 1`).get(Number(after) || 0, Number(since) || 0, ...chatIds.map(String), ...CHAT_SEARCH_EXEMPT));

export { copyRowMarks, initPersonRowsSchema, personWrote, rowTyped, rowUnattended };
