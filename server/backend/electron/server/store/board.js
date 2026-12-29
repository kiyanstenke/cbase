// The board of a tree of chats: what all its chats and the person write down together. Here are only rows; what may be done with them and
// who is woken: ../board/ (README.md there holds the forms). Everything hangs on `root_id`, the topmost chat of the tree, and on nothing
// else: no column on `chats`, no workspace or project (the delete lists of those do not know a board).
//
//   boards          one row per board, born with its first entry. `version` is its ONE clock: every change takes the next number.
//   board_entries   `id` is shown as `b<id>`, runs over ALL boards and is never given twice — a key an agent remembers from another
//                   tree can never mean a different entry. `status` NULL = no task. `after`: the ids it waits for.
//                   Two versions, both from the clock: `text_version` (title, text) and `meta_version` (all the rest), so a child that
//                   moves the status does not make the text stale somebody is editing. `ask_version`: when a chat last asked the person
//                   there; it makes nobody's change stale, but a question can only be closed by who has seen it. `deleted_at` = in the
//                   trash, with everything.
//                   People: `assignee`, `assigned_by`, `refs_by`, `pinned_by`, `restored_by`, `deleted_by` hold a chat id or `human`;
//                   `words_by`: whose words title and text are, taken together — `human` only if both are (objects also say `humanWords`).
//   board_replies   (`entry_id`, `n`); `to_version` = the `text_version` it was written to; `state` only on a report.
//   board_asks      the questions of chats to the person that are still open; `version`: when it was asked last.
//   board_log       append only: what happened, by whom — and with `title`/`text` the earlier wordings.
//   board_follows   a chat follows an entry (`tag` '') or a tag (`entry_id` 0).
//   board_wakes     the outbox: who is to hear of it and why. Written in the SAME transaction as the change; `held` until the turn of the
//                   chat that caused it is over; `delivered_at` once the target has it.
//   board_seen      what a chat has been told: up to which log row, which pinned entries and in what form (../board/digest.js); `own`:
//                   its unfinished tasks and open questions; `pending`: what was left out because a wake or a report was on its way;
//                   `forgotten`: its session was compacted since, it knows none of it for certain any more; `head`: its session has the
//                   explanation in front of the block; `inherited`: a child that begins with its parent's session, not told yet that the
//                   tasks and questions in there are not its own; `row`: the newest message of the chat when it was told.
//   board_refused   what a provider did not take from a chat (../board/digest.js), entry id → the `text_version`: `last` = what the last input it
//                   refused quoted, `held` = what is only named to the chat since; `model`: the provider and model that refused. The words of
//                   other chats beside it, `r<report id>`, `c<chat id>` (title), `o<chat id>` (role): ../chats/tree.js `words`.
//
// WHAT GOES WITH A CHAT LIVES IN THE DATABASE, on every path: `board_gone` — a deleted root takes its board along, but not the `board_seen`
// of the others (they still have to hear that it is gone); any deleted chat takes its follows, questions and wakes along, and what it had
// still held back is held no longer, for its turn never ends. `board_archived` — what was still on its way to a chat that goes into the
// archive falls; back again it reads the board.
//
// Reached via the facade `store.js` (`export *`); the names here are a wrapper (`export { … };`).

import { db, inOneTransaction } from "./db.js";
import { NOT_GRAPH_CHILD } from "./child-chats.js";

/** How many wordings stay per entry and per reply — the person's and the chats' counted apart —, and how many other log rows per entry. */
const BOARD_WORDINGS_KEPT = 50;
const BOARD_LOG_KEPT = 200;
/** How many delivered wakes stay per target. */
const BOARD_WAKES_KEPT = 50;

function initBoardSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (root_id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS board_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_id TEXT NOT NULL,
      title TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      words_by TEXT NOT NULL,
      status TEXT,
      after TEXT NOT NULL DEFAULT '[]',
      refs TEXT NOT NULL DEFAULT '[]',
      refs_by TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      pinned_by TEXT,
      assignee TEXT,
      assigned_by TEXT,
      author TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      changed_by TEXT NOT NULL,
      changed_name TEXT NOT NULL DEFAULT '',
      restored_by TEXT,
      text_version INTEGER NOT NULL,
      meta_version INTEGER NOT NULL,
      ask_version INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      changed_at INTEGER NOT NULL,
      deleted_at INTEGER,
      deleted_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_board_entries_root ON board_entries(root_id);
    CREATE INDEX IF NOT EXISTS idx_board_entries_assignee ON board_entries(assignee);
    CREATE TABLE IF NOT EXISTS board_replies (
      entry_id INTEGER NOT NULL,
      n INTEGER NOT NULL,
      root_id TEXT NOT NULL,
      to_version INTEGER NOT NULL,
      author TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      words_by TEXT NOT NULL,
      text TEXT NOT NULL,
      refs TEXT NOT NULL DEFAULT '[]',
      mentions TEXT NOT NULL DEFAULT '[]',
      state TEXT,
      version INTEGER NOT NULL,
      at INTEGER NOT NULL,
      changed_at INTEGER,
      deleted_at INTEGER,
      deleted_by TEXT,
      PRIMARY KEY (entry_id, n)
    );
    CREATE INDEX IF NOT EXISTS idx_board_replies_root ON board_replies(root_id);
    CREATE TABLE IF NOT EXISTS board_asks (
      entry_id INTEGER NOT NULL,
      chat_id TEXT NOT NULL,
      root_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (entry_id, chat_id)
    );
    CREATE INDEX IF NOT EXISTS idx_board_asks_chat ON board_asks(chat_id);
    CREATE TABLE IF NOT EXISTS board_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_id TEXT NOT NULL,
      entry_id INTEGER NOT NULL,
      reply_n INTEGER,
      version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL,
      title TEXT,
      text TEXT,
      words_by TEXT,
      detail TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_board_log_entry ON board_log(entry_id, id);
    CREATE INDEX IF NOT EXISTS idx_board_log_root ON board_log(root_id, id);
    CREATE TABLE IF NOT EXISTS board_follows (
      chat_id TEXT NOT NULL,
      entry_id INTEGER NOT NULL DEFAULT 0,
      tag TEXT NOT NULL DEFAULT '',
      root_id TEXT NOT NULL,
      PRIMARY KEY (chat_id, entry_id, tag),
      CHECK ((entry_id = 0) <> (tag = ''))
    );
    CREATE INDEX IF NOT EXISTS idx_board_follows_root ON board_follows(root_id);
    CREATE TABLE IF NOT EXISTS board_wakes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_id TEXT NOT NULL,
      target TEXT NOT NULL,
      actor TEXT NOT NULL,
      log_id INTEGER NOT NULL,
      entry_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      held INTEGER NOT NULL DEFAULT 0,
      at INTEGER NOT NULL,
      delivered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_board_wakes_target ON board_wakes(target, id);
    CREATE INDEX IF NOT EXISTS idx_board_wakes_open ON board_wakes(held, target) WHERE delivered_at IS NULL;
    CREATE TABLE IF NOT EXISTS board_seen (
      chat_id TEXT PRIMARY KEY,
      root_id TEXT NOT NULL,
      log_id INTEGER NOT NULL DEFAULT 0,
      pinned TEXT NOT NULL DEFAULT '{}',
      own TEXT NOT NULL DEFAULT '[]',
      pending TEXT NOT NULL DEFAULT '[]',
      forgotten INTEGER NOT NULL DEFAULT 0,
      head INTEGER NOT NULL DEFAULT 0,
      inherited INTEGER NOT NULL DEFAULT 0,
      row INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS board_refused (
      chat_id TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      last TEXT NOT NULL DEFAULT '{}',
      held TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TRIGGER IF NOT EXISTS board_gone AFTER DELETE ON chats
    BEGIN
      DELETE FROM board_follows WHERE chat_id = OLD.id OR root_id = OLD.id;
      DELETE FROM board_asks WHERE chat_id = OLD.id OR root_id = OLD.id;
      DELETE FROM board_wakes WHERE target = OLD.id OR root_id = OLD.id;
      UPDATE board_wakes SET held = 0 WHERE actor = OLD.id AND held = 1;
      DELETE FROM board_seen WHERE chat_id = OLD.id;
      DELETE FROM board_refused WHERE chat_id = OLD.id;
      DELETE FROM board_log WHERE root_id = OLD.id;
      DELETE FROM board_replies WHERE root_id = OLD.id;
      DELETE FROM board_entries WHERE root_id = OLD.id;
      DELETE FROM boards WHERE root_id = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS board_archived AFTER UPDATE OF archived_at ON chats
    WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL
    BEGIN
      DELETE FROM board_wakes WHERE target = NEW.id AND delivered_at IS NULL;
    END;
  `);
}

// ── Rows ↔ objects ──────────────────────────────────────────────────────────────────────────────────────────────────────
const JSON_KEYS = new Set(["after", "refs", "tags", "mentions", "detail"]);
const FLAGS = new Set(["pinned", "held"]);
const snake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (column) => column.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const toColumn = (key, v) => (JSON_KEYS.has(key) ? JSON.stringify(v) : FLAGS.has(key) ? (v ? 1 : 0) : v ?? null);
const fromColumn = (key, v) => (JSON_KEYS.has(key) ? JSON.parse(v) : FLAGS.has(key) ? v === 1 : v);
/** Every column under its name in camelCase; lists and `detail` parsed, flags as booleans; beside `wordsBy` its short form `humanWords`. */
const read = (row) => (row ? { ...Object.fromEntries(Object.entries(row).map(([c, v]) => [camel(c), fromColumn(camel(c), v)])), ...("words_by" in row ? { humanWords: row.words_by === "human" } : {}) } : null);
const readAll = (rows) => rows.map(read);
function insert(table, values) {
  const keys = Object.keys(values).filter((k) => values[k] !== undefined);
  return Number(db.prepare(`INSERT INTO ${table} (${keys.map(snake).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => toColumn(k, values[k]))).lastInsertRowid);
}
const assignments = (values) => [Object.keys(values).map((k) => `${snake(k)} = ?`).join(", "), Object.entries(values).map(([k, v]) => toColumn(k, v))];

/** One change of a board: all of it is written, or nothing. Synchronous. */
const boardTransaction = (fn) => inOneTransaction(fn);

// ── The clock ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** 0 = this chat has no board (yet). */
const boardVersion = (rootId) => db.prepare("SELECT version FROM boards WHERE root_id = ?").get(String(rootId))?.version || 0;
/** The number of the change being written; the first one makes the board. */
const nextBoardVersion = (rootId) => db.prepare("INSERT INTO boards (root_id, version) VALUES (?, 1) ON CONFLICT(root_id) DO UPDATE SET version = version + 1 RETURNING version").get(String(rootId)).version;

// ── Entries ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `stamp` everywhere: `{ version, by, name, at }` — the number from nextBoardVersion, who, the title of that chat, when.
/** A new entry: `rootId`, `title` and what else of the columns is known. The stamp's `by` is its author, and the words are its own. */
function addBoardEntry(values, { version, by, name = "", at }) {
  return boardEntry(insert("board_entries", { wordsBy: by, ...values, author: by, authorName: name, changedBy: by, changedName: name, textVersion: version, metaVersion: version, createdAt: at, changedAt: at }));
}
/** An entry by its number, in the trash or not. */
const boardEntry = (id) => read(db.prepare("SELECT * FROM board_entries WHERE id = ?").get(Number(id)));
/** All entries of a board, the trash included (`deletedAt`), oldest first. */
const boardEntries = (rootId) => readAll(db.prepare("SELECT * FROM board_entries WHERE root_id = ? ORDER BY id").all(String(rootId)));
/** The unfinished tasks of a chat, oldest first, on whatever board. */
const boardTasksOf = (chatId) => readAll(db.prepare("SELECT * FROM board_entries WHERE assignee = ? AND status IS NOT NULL AND status <> 'done' AND deleted_at IS NULL ORDER BY id").all(String(chatId)));
const isWording = (key) => key === "title" || key === "text";
/**
 * Writes the fields of `patch` and takes the stamp into the version they belong to: title and text, or all the rest. `wordsBy` goes with the
 * wording it comes with. Whoever changes title or text writes the new wording into the log at the same version (boardWordingAt).
 */
function changeBoardEntry(id, patch, { version, by, name = "", at }) {
  const keys = Object.keys(patch);
  const wording = keys.some(isWording);
  const [sql, values] = assignments({
    ...patch, changedBy: by, changedName: name, changedAt: at,
    ...(wording ? { textVersion: version } : {}), ...(keys.some((k) => !isWording(k) && !(wording && k === "wordsBy")) ? { metaVersion: version } : {}),
  });
  db.prepare(`UPDATE board_entries SET ${sql} WHERE id = ?`).run(...values, Number(id));
  return boardEntry(id);
}
/**
 * `by` makes an unfinished task its own — if it still belongs to `from` (null = nobody), as the caller has read. Of two only one gets it.
 * → the entry, or null: somebody was faster.
 */
function takeBoardEntry(id, from, { version, by, name = "", at }) {
  const { changes } = db.prepare(`UPDATE board_entries SET assignee = ?, assigned_by = ?, status = 'in_progress', meta_version = ?, changed_by = ?, changed_name = ?, changed_at = ?
    WHERE id = ? AND deleted_at IS NULL AND status <> 'done' AND assignee IS ?`).run(by, by, version, by, name, at, Number(id), from ?? null);
  return changes === 1 ? boardEntry(id) : null;
}
/** Gone for good, with its replies, its history and everything on its way. Its number is never given again. */
function dropBoardEntry(id) {
  return inOneTransaction(() => {
    for (const t of ["board_replies", "board_asks", "board_log", "board_follows", "board_wakes"]) db.prepare(`DELETE FROM ${t} WHERE entry_id = ?`).run(Number(id));
    return db.prepare("DELETE FROM board_entries WHERE id = ?").run(Number(id)).changes > 0;
  });
}
/** The chats of every tree whose board has an entry outside the trash (a Set of ids), for the chat lists: ONE query. */
function chatsWithBoard() {
  return new Set(db.prepare(`WITH RECURSIVE t(id) AS (SELECT root_id FROM board_entries WHERE deleted_at IS NULL
      AND root_id NOT IN (SELECT id FROM chats WHERE parent_chat_id IS NOT NULL AND ${NOT_GRAPH_CHILD})
    UNION SELECT c.id FROM chats c JOIN t ON c.parent_chat_id = t.id WHERE c.${NOT_GRAPH_CHILD}) SELECT id FROM t`).all().map((r) => r.id));
}

// ── Replies ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A reply to `entry` as it stands now; its number counts on, over deleted ones too. The entry keeps both its versions. */
function addBoardReply(entry, values, { version, by, name = "", at }) {
  const n = db.prepare("SELECT COALESCE(MAX(n), 0) + 1 AS n FROM board_replies WHERE entry_id = ?").get(entry.id).n;
  insert("board_replies", { wordsBy: by, ...values, entryId: entry.id, n, rootId: entry.rootId, toVersion: entry.textVersion, author: by, authorName: name, version, at });
  return boardReply(entry.id, n);
}
const boardReply = (entryId, n) => read(db.prepare("SELECT * FROM board_replies WHERE entry_id = ? AND n = ?").get(Number(entryId), Number(n)));
/** All replies of an entry, deleted ones included, oldest first. */
const boardReplies = (entryId) => readAll(db.prepare("SELECT * FROM board_replies WHERE entry_id = ? ORDER BY n").all(Number(entryId)));
/** `changedAt` says that its TEXT is another one now. */
function changeBoardReply(entryId, n, patch, { version, at }) {
  const [sql, values] = assignments({ ...patch, version, ...("text" in patch ? { changedAt: at } : {}) });
  db.prepare(`UPDATE board_replies SET ${sql} WHERE entry_id = ? AND n = ?`).run(...values, Number(entryId), Number(n));
  return boardReply(entryId, n);
}
/** Entry id → `{ count, lastAt }` of the replies that are not deleted. */
const boardReplyCounts = (rootId) => new Map(db.prepare("SELECT entry_id, COUNT(*) AS n, MAX(at) AS last FROM board_replies WHERE root_id = ? AND deleted_at IS NULL GROUP BY entry_id")
  .all(String(rootId)).map((r) => [r.entry_id, { count: r.n, lastAt: r.last }]));

// ── Open questions to the person ────────────────────────────────────────────────────────────────────────────────────────
/** `chatId` asks the person at `entry`, or asks once more. → false: its question was open already; it only counts as asked now. */
function addBoardAsk(entry, chatId, { version, at }) {
  db.prepare("UPDATE board_entries SET ask_version = ? WHERE id = ?").run(version, entry.id);
  if (db.prepare("UPDATE board_asks SET version = ? WHERE entry_id = ? AND chat_id = ?").run(version, entry.id, String(chatId)).changes) return false;
  insert("board_asks", { entryId: entry.id, chatId: String(chatId), rootId: entry.rootId, version, at });
  return true;
}
/** `[{ entryId, chatId, rootId, version, at }]`, the oldest first. */
const boardAsks = (rootId) => readAll(db.prepare("SELECT * FROM board_asks WHERE root_id = ? ORDER BY at, rowid").all(String(rootId)));
const boardAsksOf = (chatId) => readAll(db.prepare("SELECT * FROM board_asks WHERE chat_id = ? ORDER BY at, rowid").all(String(chatId)));
/** The questions at an entry are over — of one chat, or of all; `upTo`: only those asked up to that version. → how many. */
const dropBoardAsks = (entryId, chatId = null, upTo = null) => Number(db.prepare("DELETE FROM board_asks WHERE entry_id = :e AND (:c IS NULL OR chat_id = :c) AND (:v IS NULL OR version <= :v)").run({ e: Number(entryId), c: chatId, v: upTo }).changes);

// ── The log ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * One row more; one with a `text` says `wordsBy` too. → its id. Then the oldest rows of its kind fall: wordings of the entry, wordings of
 * EACH reply, the rest. The person's wordings and those of chats are counted apart, so that no chat, however often it writes, pushes out
 * what the person had said. Never do fall: a reply as it was first written, and what an answer of the person was given to — the wording of
 * the entry, and that of every reply before it. A "yes" must stay with what was asked.
 */
function addBoardLog(values) {
  const id = insert("board_log", values);
  const wording = (values.text ?? null) !== null;
  const which = wording ? "l.text IS NOT NULL AND l.reply_n IS :n AND (l.words_by = 'human') = :h" : "l.text IS NULL";
  db.prepare(`DELETE FROM board_log WHERE id IN (
    SELECT l.id FROM board_log l WHERE l.entry_id = :e AND ${which} AND l.id NOT IN (SELECT l.id FROM board_log l WHERE l.entry_id = :e AND ${which} ORDER BY l.id DESC LIMIT ${wording ? BOARD_WORDINGS_KEPT : BOARD_LOG_KEPT})
      AND (l.text IS NULL OR NOT (l.kind IN ('reply', 'report')
        OR (l.reply_n IS NULL AND l.version IN (SELECT to_version FROM board_replies WHERE entry_id = :e AND author = 'human'))
        OR (l.reply_n IS NOT NULL AND EXISTS (SELECT 1 FROM board_log a WHERE a.entry_id = :e AND a.kind = 'reply' AND a.actor = 'human' AND a.id > l.id
          AND NOT EXISTS (SELECT 1 FROM board_log b WHERE b.entry_id = :e AND b.reply_n = l.reply_n AND b.text IS NOT NULL AND b.id > l.id AND b.id < a.id))))))`)
    .run({ e: Number(values.entryId), ...(wording ? { n: values.replyN ?? null, h: values.wordsBy === "human" ? 1 : 0 } : {}) });
  return id;
}
/** What happened to an entry, oldest first. */
const boardLog = (entryId) => readAll(db.prepare("SELECT * FROM board_log WHERE entry_id = ? ORDER BY id").all(Number(entryId)));
/** What happened on a board after the log row `logId`, oldest first. */
const boardLogSince = (rootId, logId) => readAll(db.prepare("SELECT * FROM board_log WHERE root_id = ? AND id > ? ORDER BY id").all(String(rootId), Number(logId)));
const boardLogRow = (id) => read(db.prepare("SELECT * FROM board_log WHERE id = ?").get(Number(id)));
/** The newest row of a board's log, 0 without one. */
const newestBoardLog = (rootId) => db.prepare("SELECT MAX(id) AS id FROM board_log WHERE root_id = ?").get(String(rootId))?.id || 0;
/** Title and text of an entry as they stood at `version` — null when that wording has fallen. */
const boardWordingAt = (entryId, version) => read(db.prepare("SELECT * FROM board_log WHERE entry_id = ? AND reply_n IS NULL AND text IS NOT NULL AND version = ? ORDER BY id DESC LIMIT 1").get(Number(entryId), Number(version)));

// ── Following ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// A tag stands here as board/rules.js tagKey writes it, so that upper and lower case are the same.
/** `what` = `{ entryId }` or `{ tag }`. → whether that changed anything. */
function setBoardFollow(rootId, chatId, { entryId = 0, tag = "" }, on = true) {
  const r = on ? db.prepare("INSERT OR IGNORE INTO board_follows (chat_id, entry_id, tag, root_id) VALUES (?, ?, ?, ?)").run(String(chatId), Number(entryId), tag, String(rootId))
    : db.prepare("DELETE FROM board_follows WHERE chat_id = ? AND entry_id = ? AND tag = ?").run(String(chatId), Number(entryId), tag);
  return r.changes > 0;
}
const boardFollowsOf = (chatId) => readAll(db.prepare("SELECT * FROM board_follows WHERE chat_id = ? ORDER BY rowid").all(String(chatId)));
/** The chats that follow this entry or one of its tags. */
const boardFollowers = (rootId, entryId, tags = []) => [...new Set(db.prepare("SELECT chat_id, entry_id, tag FROM board_follows WHERE root_id = ? ORDER BY rowid").all(String(rootId))
  .filter((f) => f.entry_id === entryId || tags.includes(f.tag)).map((f) => f.chat_id))];

// ── The outbox ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** `{ rootId, target, actor, logId, entryId, reason, held, at }` → its id. Belongs into the transaction of the change. */
const addBoardWake = (values) => insert("board_wakes", values);
/** The turn of `actor` is over: what it caused may go. → how many rows. */
const releaseBoardWakes = (actor) => Number(db.prepare("UPDATE board_wakes SET held = 0 WHERE actor = ? AND held = 1 AND delivered_at IS NULL").run(String(actor)).changes);
/** Who still holds something back: the chats whose turn has not ended, or ended without this server (a crash). */
const boardWakesHeldBy = () => db.prepare("SELECT DISTINCT actor FROM board_wakes WHERE held = 1 AND delivered_at IS NULL").all().map((r) => r.actor);
/** When `actor` last gave `target` a task or spoke to it, among what still counts; 0 = never. */
const boardLastWord = (actor, target) => db.prepare("SELECT MAX(at) AS at FROM board_wakes WHERE actor = ? AND target = ? AND reason IN ('assigned', 'mentioned')").get(String(actor), String(target)).at || 0;
/** Has the person answered, mentioned one of these chats or given it something on the board since `since`? */
const boardPersonSpoke = (chatIds, since) => chatIds.length > 0 && Boolean(db.prepare(`SELECT 1 FROM board_wakes WHERE actor = 'human' AND reason IN ('answer', 'mentioned', 'assigned')
  AND at >= ? AND target IN (${chatIds.map(() => "?").join(", ")}) LIMIT 1`).get(Number(since) || 0, ...chatIds.map(String)));
/** What has not been delivered, oldest first: held or not (`held` null = both), for one target or by one actor. */
const openBoardWakes = ({ target = null, actor = null, held = null } = {}) => readAll(db.prepare(`SELECT * FROM board_wakes WHERE delivered_at IS NULL
  AND (:t IS NULL OR target = :t) AND (:a IS NULL OR actor = :a) AND (:h IS NULL OR held = :h) ORDER BY id`).all({ t: target, a: actor, h: held === null ? null : held ? 1 : 0 }));
/** The targets something may go to right now — chats, or `human`. */
const boardTargetsDue = () => db.prepare("SELECT DISTINCT target FROM board_wakes WHERE delivered_at IS NULL AND held = 0").all().map((r) => r.target);
function boardWakesDelivered(ids, now = Date.now()) {
  for (const id of ids) {
    const target = db.prepare("UPDATE board_wakes SET delivered_at = ? WHERE id = ? RETURNING target").get(now, id)?.target;
    if (target) db.prepare(`DELETE FROM board_wakes WHERE target = ? AND delivered_at IS NOT NULL AND id NOT IN (SELECT id FROM board_wakes WHERE target = ? AND delivered_at IS NOT NULL ORDER BY id DESC LIMIT ${BOARD_WAKES_KEPT})`).run(target, target);
  }
}
/** Their reason no longer holds. */
function dropBoardWakes(ids) { for (const id of ids) db.prepare("DELETE FROM board_wakes WHERE id = ?").run(id); }
/** The log rows a chat was or will be woken for — its digest does not name them again. */
const boardWokenFor = (chatId) => new Set(db.prepare("SELECT log_id FROM board_wakes WHERE target = ?").all(String(chatId)).map((r) => r.log_id));

// ── Who left the tree ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** The chats that have an unfinished task, a question or something they follow on a board whose tree they are no longer in, or that are gone: `[{ rootId, chatId }]`. ONE query. Not of a board in the archive: nothing is written there. */
const boardLeavers = () => db.prepare(`WITH RECURSIVE
    p(root, chat) AS (SELECT root_id, assignee FROM board_entries WHERE assignee IS NOT NULL AND assignee <> 'human' AND status IS NOT NULL AND status <> 'done' AND deleted_at IS NULL
      UNION SELECT root_id, chat_id FROM board_asks UNION SELECT root_id, chat_id FROM board_follows),
    up(root, chat, at) AS (SELECT root, chat, chat FROM p UNION SELECT u.root, u.chat, c.parent_chat_id FROM up u JOIN chats c ON c.id = u.at WHERE c.parent_chat_id IS NOT NULL AND c.${NOT_GRAPH_CHILD})
  SELECT root AS rootId, chat AS chatId FROM p WHERE NOT EXISTS (SELECT 1 FROM up JOIN chats c ON c.id = up.at WHERE up.root = p.root AND up.chat = p.chat AND up.at = p.root)
    AND root IN (SELECT id FROM chats WHERE archived_at IS NULL) ORDER BY root, chat`).all();
/** Entries with all that hangs on them go to another board. Its version is above both: what somebody had read of them still counts. */
function moveBoardEntries(ids, from, to) {
  const version = Math.max(boardVersion(from), boardVersion(to)) + 1;
  for (const id of ids) {
    db.prepare("UPDATE board_entries SET root_id = ? WHERE id = ?").run(String(to), Number(id));
    for (const table of ["board_replies", "board_asks", "board_log", "board_follows", "board_wakes"]) db.prepare(`UPDATE ${table} SET root_id = ? WHERE entry_id = ?`).run(String(to), Number(id));
  }
  nextBoardVersion(from);
  db.prepare("INSERT INTO boards (root_id, version) VALUES (?, ?) ON CONFLICT(root_id) DO UPDATE SET version = excluded.version").run(String(to), version);
  return version;
}
/** What a chat that left asks and follows there is over. → how many questions. */
function dropBoardPerson(rootId, chatId) {
  db.prepare("DELETE FROM board_follows WHERE root_id = ? AND chat_id = ?").run(String(rootId), String(chatId));
  return Number(db.prepare("DELETE FROM board_asks WHERE root_id = ? AND chat_id = ?").run(String(rootId), String(chatId)).changes);
}

// ── What a chat has been told ───────────────────────────────────────────────────────────────────────────────────────────
/** `{ rootId, logId, pinned, own?, pending?, forgotten?, head?, inherited?, row? }`, `pinned` = entry id → the form it was told in, `own` = entry ids, `pending` = `[entry id, log id]` of what a wake or a report not delivered yet will say; null = nothing yet. */
function boardSeen(chatId) {
  const r = db.prepare("SELECT * FROM board_seen WHERE chat_id = ?").get(String(chatId));
  return r ? { rootId: r.root_id, logId: r.log_id, pinned: JSON.parse(r.pinned), ...(r.own === "[]" ? {} : { own: JSON.parse(r.own) }), ...(r.pending === "[]" ? {} : { pending: JSON.parse(r.pending) }), ...(r.forgotten ? { forgotten: true } : {}),
    ...(r.head ? { head: true } : {}), ...(r.inherited ? { inherited: true } : {}), ...(r.row ? { row: r.row } : {}) } : null;
}
function setBoardSeen(chatId, { rootId, logId, pinned, own = [], pending = [], forgotten = false, head = false, inherited = false, row = 0 }) {
  db.prepare("INSERT OR REPLACE INTO board_seen (chat_id, root_id, log_id, pinned, own, pending, forgotten, head, inherited, row) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(String(chatId), String(rootId), Number(logId), JSON.stringify(pinned), JSON.stringify(own), JSON.stringify(pending), forgotten ? 1 : 0, head ? 1 : 0, inherited ? 1 : 0, Number(row));
}
/** `{ model, last, held }`, both entry id → version of the wording (and the keys of the tree); null = its provider refused nothing. */
function boardRefused(chatId) {
  const r = db.prepare("SELECT * FROM board_refused WHERE chat_id = ?").get(String(chatId));
  return r ? { model: r.model, last: JSON.parse(r.last), held: JSON.parse(r.held) } : null;
}
function setBoardRefused(chatId, { model, last, held }) {
  db.prepare("INSERT OR REPLACE INTO board_refused (chat_id, model, last, held) VALUES (?, ?, ?, ?)").run(String(chatId), String(model), JSON.stringify(last), JSON.stringify(held));
}

export {
  initBoardSchema, boardTransaction, boardVersion, nextBoardVersion, addBoardEntry, boardEntry, boardEntries, boardTasksOf, changeBoardEntry, takeBoardEntry, dropBoardEntry, chatsWithBoard,
  addBoardReply, boardReply, boardReplies, changeBoardReply, boardReplyCounts, addBoardAsk, boardAsks, boardAsksOf, dropBoardAsks,
  addBoardLog, boardLog, boardLogRow, boardLogSince, newestBoardLog, boardWordingAt, setBoardFollow, boardFollowsOf, boardFollowers,
  addBoardWake, releaseBoardWakes, boardWakesHeldBy, boardLastWord, boardPersonSpoke, openBoardWakes, boardLeavers, moveBoardEntries, dropBoardPerson, boardTargetsDue, boardWakesDelivered, dropBoardWakes, boardWokenFor, boardSeen, setBoardSeen,
  boardRefused, setBoardRefused,
};
