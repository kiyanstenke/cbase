// What a tree of chats keeps in the database: the parent chat an agent works in and the child chats it started (the link itself is
// `chats.parent_chat_id`, ./child-chats.js). Three tables of their own, no column on `chats` (the golden fixtures record every one):
//
//   chat_family    one row per chat that has something to keep: `wake_mode` (when this child wakes its parent: each | all | never),
//                  `role` (its fixed instructions), `owes` (0/1: its parent waits for a result) with `owed_from` (the newest
//                  report when it began to owe — a report from BEFORE does not settle it) and `owed_by_take` (1: only because it took
//                  a task on the board; giving that back ends the debt, clearTakenOwes), and the watermark of the digest at the
//                  start of a turn: `seen_report_id`, `seen_members` (JSON id → { t: title, a: archived }; NULL = never set).
//                  No row reads as: each, no role, owes nothing.
//   chat_reports   append only, capped per chat. `state`: working | done | blocked | question (the agent), error | stopped (the
//                  server). The newest per chat is its reported state. `due`: NULL = the turn that wrote it still runs, 1 = goes to
//                  the parent (or waits for its siblings), 0 = only shown. `delivered_at`: when the parent got it.
//   chat_trees     one row per root: `wakes` (automatic deliveries since the last progress or human input), `wakes_total` (since
//                  the last human input), `noticed_at_wakes` (the `wakes` of the last notice).
//
// THE END OF A DEBT LIVES IN THE DATABASE, like the archive rule: archiving cascades through a trigger, so whoever archives a chat
// need not know its descendants. `chat_family_archived`: a chat in the archive owes nothing, and what its own children had not
// delivered to it yet is only shown — brought back weeks later it reads that in its digest, it does not wake for it. `chat_family_detached`: neither does one
// that left its family, and what it had not delivered yet is only shown. A child that merely moves UP (its parent was deleted,
// childChatsMoveUp) keeps both: its new parent waits for it now. `chat_family_gone`: the rows go with the chat, on every path.
//
// Reached via the facade `store.js` (`export *`); the names here are a wrapper (`export { … };`).

import { NOT_GRAPH_CHILD } from "./child-chats.js";
import { columnWithBackfill, db } from "./db.js";

const WAKE_MODES = Object.freeze(["each", "all", "never"]);
/** How many reports a chat keeps; one that is still to be delivered is never dropped. */
const REPORTS_KEPT = 50;

function initChatFamilySchema() {
  const first = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_family'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_family (
      chat_id TEXT PRIMARY KEY,
      wake_mode TEXT NOT NULL DEFAULT 'each',
      role TEXT NOT NULL DEFAULT '',
      owes INTEGER NOT NULL DEFAULT 0,
      owed_from INTEGER NOT NULL DEFAULT 0,
      seen_report_id INTEGER NOT NULL DEFAULT 0,
      seen_members TEXT
    );
    CREATE TABLE IF NOT EXISTS chat_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      state TEXT NOT NULL,
      text TEXT NOT NULL,
      refs TEXT NOT NULL DEFAULT '[]',
      at INTEGER NOT NULL,
      due INTEGER,
      delivered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_chat_reports_chat ON chat_reports(chat_id, id);
    CREATE INDEX IF NOT EXISTS idx_chat_reports_open ON chat_reports(chat_id) WHERE delivered_at IS NULL AND due IS NOT 0;
    CREATE TABLE IF NOT EXISTS chat_trees (
      root_id TEXT PRIMARY KEY,
      wakes INTEGER NOT NULL DEFAULT 0,
      wakes_total INTEGER NOT NULL DEFAULT 0,
      noticed_at_wakes INTEGER NOT NULL DEFAULT 0
    );
    CREATE TRIGGER IF NOT EXISTS chat_family_archived AFTER UPDATE OF archived_at ON chats
    WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL
    BEGIN
      UPDATE chat_family SET owes = 0 WHERE chat_id = NEW.id AND owes = 1;
      UPDATE chat_reports SET due = 0 WHERE delivered_at IS NULL AND due IS NOT 0
        AND chat_id IN (SELECT id FROM chats WHERE parent_chat_id = NEW.id);
    END;
    CREATE TRIGGER IF NOT EXISTS chat_family_detached AFTER UPDATE OF parent_chat_id ON chats
    WHEN NEW.parent_chat_id IS NULL AND OLD.parent_chat_id IS NOT NULL
    BEGIN
      UPDATE chat_family SET owes = 0 WHERE chat_id = NEW.id AND owes = 1;
      UPDATE chat_reports SET due = 0 WHERE chat_id = NEW.id AND delivered_at IS NULL AND due IS NOT 0;
    END;
    CREATE TRIGGER IF NOT EXISTS chat_family_gone AFTER DELETE ON chats
    BEGIN
      DELETE FROM chat_family WHERE chat_id = OLD.id;
      DELETE FROM chat_reports WHERE chat_id = OLD.id;
      DELETE FROM chat_trees WHERE root_id = OLD.id;
    END;
  `);
  columnWithBackfill("chat_family", "owed_by_take", "ALTER TABLE chat_family ADD COLUMN owed_by_take INTEGER NOT NULL DEFAULT 0", null);
  // The children that were at work when these tables came: until then every turn end told the parent, so it counts on hearing from
  // them. At work = interrupted, parked at a limit, or with something in the queue.
  if (first) {
    db.exec(`INSERT INTO chat_family (chat_id, owes) SELECT id, 1 FROM chats
      WHERE parent_chat_id IS NOT NULL AND archived_at IS NULL AND ${NOT_GRAPH_CHILD} AND (
        id IN (SELECT chat_id FROM active_runs) OR id IN (SELECT chat_id FROM run_inputs)
        OR id IN (SELECT chat_id FROM pending_resumes WHERE kind IN ('run', 'judge')))`);
  }
}

const key = (id) => String(id ?? "");
const jsonOr = (text, or) => { try { return JSON.parse(text) ?? or; } catch { return or; } };

// ── The family row ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** `{ wakeMode, role, owes, owedFrom, owedByTake, seenReportId, seenMembers }` — without a row the defaults (`seenMembers` null). */
function familyOf(chatId) {
  const r = db.prepare("SELECT * FROM chat_family WHERE chat_id = ?").get(key(chatId));
  return {
    wakeMode: WAKE_MODES.includes(r?.wake_mode) ? r.wake_mode : "each",
    role: r?.role || "", owes: r?.owes === 1, owedFrom: r?.owed_from || 0, owedByTake: r?.owes === 1 && r.owed_by_take === 1,
    seenReportId: r?.seen_report_id || 0, seenMembers: r?.seen_members ? jsonOr(r.seen_members, null) : null,
  };
}
/** Every family row at once, for a list: chatId → `{ wakeMode, role }`. */
function families() {
  return new Map(db.prepare("SELECT chat_id, wake_mode, role FROM chat_family").all()
    .map((r) => [r.chat_id, { wakeMode: WAKE_MODES.includes(r.wake_mode) ? r.wake_mode : "each", role: r.role || "" }]));
}
function writeFamily(chatId, column, value) {
  db.prepare(`INSERT INTO chat_family (chat_id, ${column}) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET ${column} = excluded.${column}`).run(key(chatId), value);
}
function setWakeMode(chatId, mode) {
  if (!WAKE_MODES.includes(mode)) throw new Error(`setWakeMode: ${JSON.stringify(mode)}`);
  writeFamily(chatId, "wake_mode", mode);
}
/** An empty role of a chat without a row writes none. */
function setChatRole(chatId, role) {
  if (!role && !familyOf(chatId).role) return;
  writeFamily(chatId, "role", String(role || ""));
}
/**
 * The parent waits for a result from now on; only a report written after this one settles it. `byTake`: nobody asked for it, the chat took
 * a task by itself — a debt it has already stays what it is.
 */
function setOwes(chatId, { byTake = false } = {}) {
  const newest = db.prepare("SELECT MAX(id) AS id FROM chat_reports WHERE chat_id = ?").get(key(chatId))?.id || 0;
  db.prepare(`INSERT INTO chat_family (chat_id, owes, owed_from, owed_by_take) VALUES (?, 1, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET owes = 1, owed_from = excluded.owed_from,
      owed_by_take = CASE WHEN chat_family.owes = 1 THEN MIN(chat_family.owed_by_take, excluded.owed_by_take) ELSE excluded.owed_by_take END`).run(key(chatId), newest, byTake ? 1 : 0);
}
/** → whether it did owe. */
function clearOwes(chatId) {
  return db.prepare("UPDATE chat_family SET owes = 0 WHERE chat_id = ? AND owes = 1").run(key(chatId)).changes > 0;
}
/** It gave back what it had taken: a debt that came from nothing else is over. */
function clearTakenOwes(chatId) {
  db.prepare("UPDATE chat_family SET owes = 0 WHERE chat_id = ? AND owes = 1 AND owed_by_take = 1").run(key(chatId));
}
function setSeen(chatId, { reportId, members }) {
  db.prepare(`INSERT INTO chat_family (chat_id, seen_report_id, seen_members) VALUES (?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET seen_report_id = excluded.seen_report_id, seen_members = excluded.seen_members`)
    .run(key(chatId), Number(reportId) || 0, JSON.stringify(members || {}));
}
/** The parents that may have something to settle: a child that owes, or a report nobody delivered. For the sweep. */
function parentsToSettle() {
  return db.prepare(`SELECT DISTINCT c.parent_chat_id AS id FROM chats c WHERE c.parent_chat_id IS NOT NULL AND (
      c.id IN (SELECT chat_id FROM chat_family WHERE owes = 1)
      OR c.id IN (SELECT chat_id FROM chat_reports WHERE delivered_at IS NULL AND due IS NOT 0))`).all().map((r) => r.id);
}

// ── The reports ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const mapReport = (r) => (r ? {
  id: r.id, chatId: r.chat_id, state: r.state, text: r.text, refs: jsonOr(r.refs, []), at: r.at, due: r.due === null ? null : r.due === 1, deliveredAt: r.delivered_at,
} : null);
function addReport(chatId, { state, text, refs = [], due = null, at = Date.now() }) {
  const id = Number(db.prepare("INSERT INTO chat_reports (chat_id, state, text, refs, at, due) VALUES (?, ?, ?, ?, ?, ?)")
    .run(key(chatId), String(state), String(text), JSON.stringify(refs), at, due === null ? null : due ? 1 : 0).lastInsertRowid);
  db.prepare(`DELETE FROM chat_reports WHERE chat_id = ? AND (delivered_at IS NOT NULL OR due = 0)
    AND id NOT IN (SELECT id FROM chat_reports WHERE chat_id = ? ORDER BY id DESC LIMIT ${REPORTS_KEPT})`).run(key(chatId), key(chatId));
  return id;
}
function lastReport(chatId) {
  return mapReport(db.prepare("SELECT * FROM chat_reports WHERE chat_id = ? ORDER BY id DESC LIMIT 1").get(key(chatId)));
}
/** chatId → newest report, for a list (ONE query). */
function lastReports(chatIds = null) {
  const rows = db.prepare("SELECT * FROM chat_reports WHERE id IN (SELECT MAX(id) FROM chat_reports GROUP BY chat_id)").all();
  const wanted = chatIds ? new Set(chatIds) : null;
  return new Map(rows.filter((r) => !wanted || wanted.has(r.chat_id)).map((r) => [r.chat_id, mapReport(r)]));
}
/** The reports of the turn still running (oldest first). */
function openTurnReports(chatId) {
  return db.prepare("SELECT * FROM chat_reports WHERE chat_id = ? AND due IS NULL ORDER BY id").all(key(chatId)).map(mapReport);
}
/** The chats with a report whose turn never ended (a crash) — the caller knows which of them still run. */
function chatsWithOpenReports() {
  return db.prepare("SELECT DISTINCT chat_id AS id FROM chat_reports WHERE due IS NULL").all().map((r) => r.id);
}
/** The turn is over: the reports `dueIds` go to the parent, all others of this chat not delivered yet are only shown. `null` = nothing of this turn goes, what waited before it stays. */
function closeTurnReports(chatId, dueIds = null) {
  if (dueIds === null) { db.prepare("UPDATE chat_reports SET due = 0 WHERE chat_id = ? AND due IS NULL").run(key(chatId)); return; }
  const goes = new Set(dueIds);
  for (const r of openReports(chatId)) db.prepare("UPDATE chat_reports SET due = ? WHERE id = ?").run(goes.has(r.id) ? 1 : 0, r.id);
}
/** What may still go to the parent, oldest first: the reports of the turn still running (`due` null) and those that wait for their delivery. */
function openReports(chatId) {
  return db.prepare("SELECT * FROM chat_reports WHERE chat_id = ? AND delivered_at IS NULL AND due IS NOT 0 ORDER BY id").all(key(chatId)).map(mapReport);
}
/** The reports of a chat that wait for their delivery, oldest first: one per entry of the board, and one without an entry (chats/report-states.js reportsThatCount). */
function dueReports(chatId) {
  return openReports(chatId).filter((r) => r.due);
}
/** The reports of these chats that their parents have as messages. */
function deliveredReports(chatIds) {
  return chatIds.flatMap((id) => db.prepare("SELECT * FROM chat_reports WHERE chat_id = ? AND delivered_at IS NOT NULL ORDER BY id").all(key(id)).map(mapReport));
}
function reportsDelivered(ids, now = Date.now()) {
  for (const id of ids) db.prepare("UPDATE chat_reports SET delivered_at = ? WHERE id = ?").run(now, id);
}

// ── The tree's counters ─────────────────────────────────────────────────────────────────────────────────────────────────
function treeWakes(rootId) {
  const r = db.prepare("SELECT * FROM chat_trees WHERE root_id = ?").get(key(rootId));
  return { wakes: r?.wakes || 0, wakesTotal: r?.wakes_total || 0, noticedAtWakes: r?.noticed_at_wakes || 0 };
}
/** One delivery more; `noticed` = a notice went out at this count. */
function countTreeWake(rootId, { noticed = false } = {}) {
  db.prepare(`INSERT INTO chat_trees (root_id, wakes, wakes_total) VALUES (?, 1, 1)
    ON CONFLICT(root_id) DO UPDATE SET wakes = wakes + 1, wakes_total = wakes_total + 1`).run(key(rootId));
  if (noticed) db.prepare("UPDATE chat_trees SET noticed_at_wakes = wakes WHERE root_id = ?").run(key(rootId));
}
/** Progress: `wakes` begins anew. `human`: the total too. Without a row nothing. */
function resetTreeWakes(rootId, { human = false } = {}) {
  db.prepare(`UPDATE chat_trees SET wakes = 0, noticed_at_wakes = 0${human ? ", wakes_total = 0" : ""} WHERE root_id = ?`).run(key(rootId));
}

export { WAKE_MODES, REPORTS_KEPT, initChatFamilySchema, familyOf, families, setWakeMode, setChatRole, setOwes, clearOwes, clearTakenOwes, setSeen, parentsToSettle, addReport, lastReport, lastReports, openTurnReports, chatsWithOpenReports, closeTurnReports, openReports, dueReports, deliveredReports, reportsDelivered, treeWakes, countTreeWake, resetTreeWakes };
