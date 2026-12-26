// The rows of the code map's questions (questions/): a question thread IS a chat row with `kind = 'question'`; what a thread
// needs beyond the chat lives in two tables of its own.
//   question_asks   ONE row per question (user turn): the text as typed, the context chips (JSON, questions/contract.js
//                   chipsFrom), the answer's final text once the turn ended, its status (running · done · failed · stopped),
//                   `error` = what the run said when it ended with an error
//   question_refs   ONE row per (question, function) the answer leans on: the chips' functions and the functions its
//                   citations name (questions/references.js), with the digest of the function's lines at answer time —
//                   `stale` compares it with the current one
// No foreign keys: every read JOINs `chats` (a row of a deleted chat is invisible), and deleting a thread
// (questions/threads.js deleteThread) deletes its rows. Registration "questions" in store.js.
import { db } from "./db.js";

const QUESTION_STATUS = Object.freeze(["running", "done", "failed", "stopped"]);

function initQuestionsSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_asks (
      id INTEGER PRIMARY KEY,
      chat_id TEXT NOT NULL,
      question TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '[]',
      answer TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      created_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_question_asks_chat ON question_asks(chat_id, id);
    CREATE TABLE IF NOT EXISTS question_refs (
      id INTEGER PRIMARY KEY,
      chat_id TEXT NOT NULL,
      ask_id INTEGER NOT NULL,
      fn TEXT NOT NULL,
      file TEXT NOT NULL DEFAULT '',
      digest TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_question_refs_chat ON question_refs(chat_id);
    CREATE INDEX IF NOT EXISTS idx_question_refs_fn ON question_refs(fn);
  `);
  if (!db.prepare("PRAGMA table_info(question_asks)").all().some((c) => c.name === "error")) {
    db.exec("ALTER TABLE question_asks ADD COLUMN error TEXT NOT NULL DEFAULT ''");
  }
}

const mapAsk = (r) => ({
  id: r.id, chatId: r.chat_id, question: r.question, context: parseList(r.context), answer: r.answer, status: r.status, error: r.error,
  createdAt: r.created_at, endedAt: r.ended_at ?? null,
});
function parseList(text) {
  try { const v = JSON.parse(text || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** A new question of `chatId` in state `running`. → its id. */
function addQuestionAsk(chatId, { question, context = [], at = Date.now() }) {
  return Number(db.prepare("INSERT INTO question_asks (chat_id, question, context, status, created_at) VALUES (?, ?, ?, 'running', ?)")
    .run(String(chatId), String(question), JSON.stringify(context || []), at).lastInsertRowid);
}

/** The questions of a chat, oldest first. */
const questionAsks = (chatId) => db.prepare("SELECT * FROM question_asks WHERE chat_id = ? ORDER BY id").all(String(chatId)).map(mapAsk);

/** The newest question of a chat that is still `running` (the turn that just ended), or null. */
function openQuestionAsk(chatId) {
  const r = db.prepare("SELECT * FROM question_asks WHERE chat_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1").get(String(chatId));
  return r ? mapAsk(r) : null;
}

/** End a question: its status, and the answer if one is given. Only a `running` row changes (an ended one stays as it is). */
function endQuestionAsk(id, { status, answer = null, at = Date.now() }) {
  if (!QUESTION_STATUS.includes(status) || status === "running") throw new Error(`endQuestionAsk: unknown end status "${status}"`);
  return db.prepare(`UPDATE question_asks SET status = ?, ended_at = ?${answer === null ? "" : ", answer = ?"} WHERE id = ? AND status = 'running'`)
    .run(...(answer === null ? [status, at, id] : [status, at, String(answer), id])).changes > 0;
}

/** Keep what the run of a question said when it ended with an error. */
const setQuestionError = (id, error) => db.prepare("UPDATE question_asks SET error = ? WHERE id = ?").run(String(error || ""), id);

/** The references of one question: `[{ fn, file, digest }]` (replaces the question's earlier rows). */
function setQuestionRefs(chatId, askId, refs) {
  db.prepare("DELETE FROM question_refs WHERE ask_id = ?").run(askId);
  const put = db.prepare("INSERT INTO question_refs (chat_id, ask_id, fn, file, digest) VALUES (?, ?, ?, ?, ?)");
  for (const r of refs) put.run(String(chatId), askId, String(r.fn), String(r.file || ""), r.digest ?? null);
}

/** Give the references of a function that were recorded without a digest theirs (a recorded one stays). */
function fillQuestionDigest(chatId, fn, digest) {
  db.prepare("UPDATE question_refs SET digest = ? WHERE chat_id = ? AND fn = ? AND digest IS NULL").run(String(digest), String(chatId), String(fn));
}

/** The references of a chat: `[{ askId, fn, file, digest }]` in insertion order. */
const questionRefs = (chatId) => db.prepare("SELECT ask_id, fn, file, digest FROM question_refs WHERE chat_id = ? ORDER BY id").all(String(chatId))
  .map((r) => ({ askId: r.ask_id, fn: r.fn, file: r.file, digest: r.digest ?? null }));

/**
 * The question chats of a project: `archived` true/false, `q` (LIKE over title, questions and answers), `fn` (only chats
 * referencing that function). Sorted pinned first, then the newest activity. → chat ids.
 */
function questionChatIds(projectId, { archived = false, q = "", fn = "" } = {}) {
  const where = ["c.kind = 'question'", "c.project_id = ?", archived ? "c.archived_at IS NOT NULL" : "c.archived_at IS NULL"];
  const args = [String(projectId)];
  const needle = String(q || "").trim();
  if (needle) {
    const like = `%${needle.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    where.push(`(c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM question_asks a WHERE a.chat_id = c.id AND (a.question LIKE ? ESCAPE '\\' OR a.answer LIKE ? ESCAPE '\\')))`);
    args.push(like, like, like);
  }
  if (fn) { where.push("EXISTS (SELECT 1 FROM question_refs r WHERE r.chat_id = c.id AND r.fn = ?)"); args.push(String(fn)); }
  return db.prepare(`SELECT c.id FROM chats c WHERE ${where.join(" AND ")} ORDER BY c.pinned DESC, c.updated_at DESC, c.rowid DESC`).all(...args).map((r) => r.id);
}

/** Per function id the number of non-archived question chats of the project that reference it. */
function questionMarks(projectId) {
  const out = {};
  for (const r of db.prepare(`SELECT r.fn AS fn, COUNT(DISTINCT r.chat_id) AS n FROM question_refs r JOIN chats c ON c.id = r.chat_id
      WHERE c.kind = 'question' AND c.project_id = ? AND c.archived_at IS NULL GROUP BY r.fn`).all(String(projectId))) out[r.fn] = Number(r.n) || 0;
  return out;
}

/** The question chats of a project with a question still `running` (settled on read, questions/threads.js settleThread). */
const openQuestionChatIds = (projectId) => db.prepare(`SELECT DISTINCT a.chat_id AS id FROM question_asks a JOIN chats c ON c.id = a.chat_id
  WHERE c.kind = 'question' AND c.project_id = ? AND a.status = 'running'`).all(String(projectId)).map((r) => r.id);

/** Delete what hangs on a chat (asks and references). */
function deleteQuestionRows(chatId) {
  db.prepare("DELETE FROM question_refs WHERE chat_id = ?").run(String(chatId));
  db.prepare("DELETE FROM question_asks WHERE chat_id = ?").run(String(chatId));
}

export {
  QUESTION_STATUS, initQuestionsSchema, addQuestionAsk, questionAsks, openQuestionAsk, endQuestionAsk, setQuestionError, setQuestionRefs, fillQuestionDigest, questionRefs,
  questionChatIds, questionMarks, openQuestionChatIds, deleteQuestionRows,
};
