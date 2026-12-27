// What the agenda keeper has looked at among the OLD open items of a chat (agenda/old-points.js): one row per item.
//   since     the item's last touch at the moment of the check — an item touched afterwards counts as unchecked again
//   at        when it was checked; until_id = the newest row of the history then
//   hint_row  the row of the history the main agent was last told about for this item (0 = never) — the same finding is not told twice
// Without it a restart would begin at the oldest item again and tell the main agent the same things once more.
//
// Delete paths (no foreign keys): with the chat (chats/erase.js tidyUp), with the workspace (store/workspaces.js deleteWorkspace). A fork
// copies no row: its history is its own. Registration "agenda-checks" in store.js.
import { db } from "./db.js";

function initAgendaChecksSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agenda_checks (
      chat_id TEXT NOT NULL,
      point_id TEXT NOT NULL,
      since INTEGER NOT NULL,
      at INTEGER NOT NULL,
      until_id INTEGER NOT NULL DEFAULT 0,
      hint_row INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chat_id, point_id)
    );
  `);
}

/** The checks of a chat — Map id → `{ since, at, untilId, hintRow }`. */
function agendaChecks(chatId) {
  return new Map(db.prepare("SELECT * FROM agenda_checks WHERE chat_id = ?").all(String(chatId ?? ""))
    .map((r) => [r.point_id, { since: Number(r.since), at: Number(r.at), untilId: Number(r.until_id), hintRow: Number(r.hint_row) }]));
}

/** Remember checks — `rows` = `[{ pointId, since, at, untilId, hintRow? }]`; without `hintRow` the last one stays. */
function enterAgendaChecks(chatId, rows) {
  const st = db.prepare(`INSERT INTO agenda_checks (chat_id, point_id, since, at, until_id, hint_row) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (chat_id, point_id) DO UPDATE SET since = excluded.since, at = excluded.at, until_id = excluded.until_id,
      hint_row = MAX(hint_row, excluded.hint_row)`);
  for (const r of rows || []) st.run(String(chatId), String(r.pointId), Number(r.since) || 0, Number(r.at) || 0, Number(r.untilId) || 0, Number(r.hintRow) || 0);
}

const deleteAgendaChecks = (chatId) => db.prepare("DELETE FROM agenda_checks WHERE chat_id = ?").run(String(chatId ?? "")).changes;

// Wrapper export: via the facade (store.js `export *`), never imported directly (import-direction.test.js).
export { initAgendaChecksSchema, agendaChecks, enterAgendaChecks, deleteAgendaChecks };
