// Child chats: the column `chats.parent_chat_id` (NULL = a top-level chat) and what hangs on it — the archive rule of a
// family, the descendants, and the own worktree of a child chat an agent started with `worktree: true`.
//
// Two kinds of child chat share the column:
//   · the child chat of a BACKGROUND GRAPH WORKFLOW (workflows/graph-start.js) — its link stays the row in `graph_starts`
//     (`child_chat_id`); the column only names its orchestrator. It is in no chat list, in no folder, never forked.
//     `store.graphStartOfChild` and `chats/genus.js:isChildChat` keep meaning exactly this kind.
//   · the child chat an AGENT started (chats/child-chats.js, MCP cbase_child_chat) — a full coding chat in the parent's
//     folder, shown indented under it. Only the column links it. The same is a chat a PERSON put under another one (chats/team.js).
//
// THE ARCHIVE RULE LIVES IN THE DATABASE (like the folder rule, store/chats.js initArchiveSchema): "an active chat has no
// archived ancestor". Two triggers keep it:
//   `chats_archive_takes_children`   AFTER UPDATE OF archived_at: a chat going into the archive takes every ACTIVE
//                                    descendant along — same timestamp, same reason (so the explicit restore of the
//                                    parent finds exactly those, fetchChatBack `{ children: true }`).
//   `chats_active_restores_parent`   AFTER UPDATE OF archived_at, parent_chat_id (and `…_new` AFTER INSERT): an active
//                                    chat brings its archived ancestors back. The way DOWN on a restore is NOT a trigger:
//                                    only the human's restore of the parent brings its children back (the route); a
//                                    parent waking for work (runs/archive.js fetchBack) does not resurrect them.
// SQLite fires no trigger recursively here (recursive_triggers is off), so both walk the family in ONE statement with a
// recursive CTE. The trigger names are a contract (child-chats.test.js reads them from `sqlite_master`).
//
// `chat_worktrees`: the own git worktree of an agent's child chat (`info` as workflows/worktree.js returns it). A table of
// its own, not a column: the golden fixtures record every column of `chats`.
//
// Reached via the facade `store.js` (`export *`); the names here are a wrapper (`export { … };`).

import { db, columnWithBackfill } from "./db.js";

// The epoch in ms inside a trigger (no `unixepoch('subsec')` — older SQLite builds lack it).
const NOW_MS_SQL = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
// A graph child (a row in graph_starts names it) is no agent child: it follows its orchestrator by its own rules — never
// archived (chats/genus.js `archivable`), so neither archive trigger walks through it.
const NOT_GRAPH_CHILD = "id NOT IN (SELECT child_chat_id FROM graph_starts WHERE child_chat_id IS NOT NULL)";
// Every agent-started descendant of `:root` (not the root itself), through archived ones too; a graph child and what
// hangs below it are not part of the walk (as in chatDescendantIds).
const descendantsSql = (root) => `WITH RECURSIVE d(id) AS (SELECT id FROM chats WHERE parent_chat_id = ${root} AND ${NOT_GRAPH_CHILD}
  UNION SELECT c.id FROM chats c JOIN d ON c.parent_chat_id = d.id WHERE c.${NOT_GRAPH_CHILD}) SELECT id FROM d`;
// Every ancestor of `:start` (the parent first), whatever its state; the walk stops at a graph child (its orchestrator is
// not an agent parent).
const ancestorsSql = (start) => `WITH RECURSIVE a(id) AS (SELECT ${start}
  UNION SELECT c.parent_chat_id FROM chats c JOIN a ON c.id = a.id WHERE c.parent_chat_id IS NOT NULL AND c.${NOT_GRAPH_CHILD}) SELECT id FROM a`;

function initChildChatSchema() {
  // The column, and in the SAME transaction the backfill: every background graph child names its orchestrator.
  columnWithBackfill("chats", "parent_chat_id", "ALTER TABLE chats ADD COLUMN parent_chat_id TEXT",
    `UPDATE chats SET parent_chat_id = (SELECT g.chat_id FROM graph_starts g WHERE g.child_chat_id = chats.id AND g.background = 1
       ORDER BY g.created_at LIMIT 1)
     WHERE parent_chat_id IS NULL AND id IN (SELECT child_chat_id FROM graph_starts WHERE child_chat_id IS NOT NULL AND background = 1)`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_chats_parent ON chats(parent_chat_id) WHERE parent_chat_id IS NOT NULL");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS chats_archive_takes_children AFTER UPDATE OF archived_at ON chats
    WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL
    BEGIN
      UPDATE chats SET archived_at = NEW.archived_at, archive_reason = NEW.archive_reason
      WHERE archived_at IS NULL AND id IN (${descendantsSql("NEW.id")});
    END;
    CREATE TRIGGER IF NOT EXISTS chats_active_restores_parent AFTER UPDATE OF archived_at, parent_chat_id ON chats
    WHEN NEW.archived_at IS NULL AND NEW.parent_chat_id IS NOT NULL
      AND NEW.id NOT IN (SELECT child_chat_id FROM graph_starts WHERE child_chat_id IS NOT NULL)
    BEGIN
      UPDATE chats SET archived_at = NULL, archive_reason = NULL, restored_at = ${NOW_MS_SQL}
      WHERE archived_at IS NOT NULL AND id IN (${ancestorsSql("NEW.parent_chat_id")});
    END;
    CREATE TRIGGER IF NOT EXISTS chats_active_restores_parent_new AFTER INSERT ON chats
    WHEN NEW.archived_at IS NULL AND NEW.parent_chat_id IS NOT NULL
      AND NEW.id NOT IN (SELECT child_chat_id FROM graph_starts WHERE child_chat_id IS NOT NULL)
    BEGIN
      UPDATE chats SET archived_at = NULL, archive_reason = NULL, restored_at = ${NOW_MS_SQL}
      WHERE archived_at IS NOT NULL AND id IN (${ancestorsSql("NEW.parent_chat_id")});
    END;
    CREATE TABLE IF NOT EXISTS chat_worktrees (
      chat_id TEXT PRIMARY KEY,
      info TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

/**
 * The agent-started descendants of a chat — children, grandchildren, … —, parents before their children, oldest first per
 * level. A graph workflow's child chat is NOT one of them, and the walk does not go below it (it goes with its orchestrator,
 * chats/erase.js). `archive`: "without" (only active, default) · "only" · "including". ONE function for the number a
 * confirmation names and the set a delete or a move touches.
 */
function chatDescendantIds(chatId, { archive = "without" } = {}) {
  const state = archive === "without" ? "c.archived_at IS NULL" : archive === "only" ? "c.archived_at IS NOT NULL" : archive === "including" ? "1 = 1" : null;
  if (!state) throw new Error(`chatDescendantIds: archive ${JSON.stringify(archive)} — allowed are "without", "only", "including"`);
  const rows = db.prepare(`WITH RECURSIVE d(id, depth) AS (
      SELECT id, 1 FROM chats WHERE parent_chat_id = ? AND ${NOT_GRAPH_CHILD}
      UNION SELECT c.id, d.depth + 1 FROM chats c JOIN d ON c.parent_chat_id = d.id WHERE c.${NOT_GRAPH_CHILD})
    SELECT d.id FROM d JOIN chats c ON c.id = d.id WHERE ${state} ORDER BY d.depth, c.created_at, c.rowid`).all(String(chatId ?? ""));
  return [...new Set(rows.map((r) => r.id))];
}

/** The DIRECT agent-started children of a chat (ids, oldest first), archived or not. */
function childChatIds(chatId) {
  return db.prepare(`SELECT id FROM chats WHERE parent_chat_id = ? AND ${NOT_GRAPH_CHILD} ORDER BY created_at, rowid`)
    .all(String(chatId ?? "")).map((r) => r.id);
}

/**
 * Before a chat row falls: its direct children move up one level — to the deleted chat's parent (NULL at the top). Run by
 * store.deleteChat in its transaction, so no row ever names a parent that does not exist.
 */
function childChatsMoveUp(chatId) {
  const parent = db.prepare("SELECT parent_chat_id AS p FROM chats WHERE id = ?").get(String(chatId ?? ""))?.p ?? null;
  return db.prepare("UPDATE chats SET parent_chat_id = ? WHERE parent_chat_id = ?").run(parent, String(chatId ?? "")).changes;
}

/**
 * A person puts a chat under another one (chats/team.js). The write itself asks whether both are there, active and in one workspace, and whether the new parent
 * stands below the chat: over EVERY link upwards, those of graph runs too. What it owed and had not delivered was meant for the old parent and is over
 * (as chat_family_detached does it for one that leaves for good). → written?
 */
function chatUnder(chatId, parentId) {
  const written = db.prepare(`WITH RECURSIVE a(id) AS (SELECT :parent UNION SELECT c.parent_chat_id FROM chats c JOIN a ON c.id = a.id WHERE c.parent_chat_id IS NOT NULL)
    UPDATE chats SET parent_chat_id = :parent WHERE id = :chat AND archived_at IS NULL AND id NOT IN (SELECT id FROM a)
      AND EXISTS (SELECT 1 FROM chats p WHERE p.id = :parent AND p.archived_at IS NULL AND p.workspace_id = chats.workspace_id)`).run({ chat: String(chatId), parent: String(parentId) }).changes > 0;
  if (written) {
    db.prepare("UPDATE chat_family SET owes = 0 WHERE chat_id = ? AND owes = 1").run(String(chatId));
    db.prepare("UPDATE chat_reports SET due = 0 WHERE chat_id = ? AND delivered_at IS NULL AND due IS NOT 0").run(String(chatId));
  }
  return written;
}

/** The descendants that went into the archive together with a chat archived at `archivedAt` (the same timestamp). */
function descendantsArchivedWith(chatId, archivedAt) {
  if (archivedAt == null) return [];
  return db.prepare(`SELECT id FROM chats WHERE archived_at = ? AND id IN (${descendantsSql("?")}) ORDER BY rowid`)
    .all(archivedAt, String(chatId)).map((r) => r.id);
}
/** Restore exactly those (descendantsArchivedWith) — same value, no second reading of the parent. Returns their ids. */
function fetchDescendantsBack(chatId, archivedAt, now) {
  const ids = descendantsArchivedWith(chatId, archivedAt);
  if (ids.length) {
    db.prepare(`UPDATE chats SET archived_at = NULL, archive_reason = NULL, restored_at = ? WHERE archived_at = ? AND id IN (${descendantsSql("?")})`)
      .run(now, archivedAt, String(chatId));
  }
  return ids;
}

/** The archived ancestors of a chat (ids) — read BEFORE a restore, so the caller can report what the trigger brought back. */
function archivedAncestorIds(chatId) {
  return db.prepare(`SELECT id FROM chats WHERE archived_at IS NOT NULL AND id IN (${ancestorsSql("(SELECT parent_chat_id FROM chats WHERE id = ?)")})`)
    .all(String(chatId ?? "")).map((r) => r.id);
}

// ── The own worktree of an agent's child chat ───────────────────────────────────────────────────────────────────────────
function setChatWorktree(chatId, info) {
  db.prepare("INSERT OR REPLACE INTO chat_worktrees (chat_id, info, created_at) VALUES (?, ?, ?)").run(String(chatId), JSON.stringify(info), Date.now());
}
/** `info` (workflows/worktree.js) or null. A row that does not parse is null — never a guessed folder. */
function chatWorktree(chatId) {
  const r = db.prepare("SELECT info FROM chat_worktrees WHERE chat_id = ?").get(String(chatId ?? ""));
  if (!r) return null;
  try {
    const v = JSON.parse(r.info);
    return v && typeof v === "object" && typeof v.dir === "string" && v.dir ? v : null;
  } catch { return null; }
}
/** The chats that work in this folder, the first one first. */
const chatsInWorktree = (dir) => db.prepare("SELECT chat_id AS id FROM chat_worktrees WHERE json_valid(info) AND json_extract(info, '$.dir') = ? ORDER BY created_at, rowid").all(String(dir)).map((r) => r.id);
/** Those of a chat that does not exist (workflows/half-tree.js). */
const worktreesWithoutChat = () => db.prepare("SELECT chat_id AS id FROM chat_worktrees WHERE chat_id NOT IN (SELECT id FROM chats) ORDER BY created_at, rowid").all().map((r) => r.id);
function deleteChatWorktree(chatId) {
  db.prepare("DELETE FROM chat_worktrees WHERE chat_id = ?").run(String(chatId ?? ""));
}

export { NOT_GRAPH_CHILD, initChildChatSchema, chatDescendantIds, childChatIds, childChatsMoveUp, chatUnder, descendantsArchivedWith, fetchDescendantsBack, archivedAncestorIds, setChatWorktree, chatWorktree, chatsInWorktree, worktreesWithoutChat, deleteChatWorktree };
