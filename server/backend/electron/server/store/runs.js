// Runs (a run = one turn of a chat): active runs, rows waiting at the limit (pendingRow), queue.
// Answers: which chat is waiting for what, and what is in the queue.

import { TS } from "./_util.js";
import { db, inOneTransaction } from "./db.js";
import { rowsHeld, writeHeldRows } from "./chats.js";

/** Behind the rows of the history the database has not taken yet (store/chats.js holdRow), in one commit: a turn does not end or give way before its answer stands. */
const behindItsRows = (chatId, fn) => (rowsHeld(chatId) ? inOneTransaction(() => { writeHeldRows(chatId); return fn(); }) : fn());


// ── Active runs (crash persistence + auto-resume) ────────────────────────────
// The column `todos` (active_runs like pending_resumes) is legacy: the DDL stays (store/db.js), it is no longer
// written or read — new rows carry the default 0, old ones are not evaluated.
// `announcements`: the announcements of the inputs the run began with (runs/human-input.js announcementsFrom) — so
// that the resume after a restart carries them again (runs/resume.js). Stored as a JSON list, an empty list as ''.
// The shape is checked by the reader in runs/, not by this layer (store/ is domain-free).
// `machine: true`: the turn goes on in the process the row already names (setActiveRunMachine), from the same beginning — otherwise the name
// falls with the old turn. `inputFrom`: the history row the input begins with (runs/active-turn.js inputFromOf), 0 = unknown.
// `limited`: see setActiveRunLimited.
const NO_MACHINE = "machine_key='', machine_at=0, machine_in=0, machine_id='', machine_copy='', machine_began=0, machine_stop='', machine_given=''";
export function setActiveRun(chatId, { kind = "chat", prompt = "", goalDepth = 0, attachments = null, announcements = null, startedAt = Date.now(), inputFrom = 0, machine = false, limited = null } = {}) {
  behindItsRows(chatId, () => db.prepare(`INSERT INTO active_runs (chat_id, kind, prompt, goal_depth, attachments, announcements, attempts, started_at, input_from, limited)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
              ON CONFLICT(chat_id) DO UPDATE SET kind=excluded.kind, prompt=excluded.prompt,
                goal_depth=excluded.goal_depth, attachments=excluded.attachments, announcements=excluded.announcements,
                started_at=excluded.started_at, input_from=excluded.input_from, limited=excluded.limited, spent=''${machine ? "" : `, turn_after=0, settled=0, ${NO_MACHINE}`}`)
    .run(chatId, kind, prompt || "", goalDepth | 0, attachments ? JSON.stringify(attachments) : "",
      Array.isArray(announcements) && announcements.length ? JSON.stringify(announcements) : "", startedAt, Number(inputFrom) || 0, limited ? JSON.stringify(limited) : ""));
}
/**
 * Another turn begins in the process of the running one (runs/active-turn.js): the row now names THIS turn. `started_at` stays the
 * start of the process (the late booking counts the consumption from it, runs/lateBooking.js); `turn_after` is the newest history
 * row before the turn — what comes after it is its partial output. The attempts start anew: the turn before went through.
 * `kind` and `goal_depth` stay: they belong to the RUN, and its end asks them whatever its last turn was (a scheduled run is
 * concluded by its cause). A missing row is not created. Returns whether set.
 */
const setActiveRunTurn = (chatId, { prompt = "", attachments = null, announcements = null } = {}) =>
  behindItsRows(chatId, () => db.prepare(`UPDATE active_runs SET prompt = ?, attachments = ?, announcements = ?, attempts = 0,
                turn_after = (SELECT COALESCE(MAX(id), 0) FROM messages WHERE chat_id = ?) WHERE chat_id = ?`)
    .run(prompt || "", attachments ? JSON.stringify(attachments) : "",
      Array.isArray(announcements) && announcements.length ? JSON.stringify(announcements) : "", chatId, chatId).changes > 0);
/** Beside the turn the row names, its process has others in hand that stand at the usage limit (runs/active-turn.js): { prompt, attachments, announcements,
 *  inputFrom, begun, words }, `words` the evidence of the limit. null = none. */
const setActiveRunLimited = (chatId, limited) => { db.prepare("UPDATE active_runs SET limited = ? WHERE chat_id = ?").run(limited ? JSON.stringify(limited) : "", chatId); };
/** What stands in the history up to here says what the running turn goes on without (runs/turn-session.js goesOnWithout): no partial output of it, so a repetition keeps it. */
const settleActiveRun = (chatId) =>
  db.prepare("UPDATE active_runs SET settled = (SELECT COALESCE(MAX(id), 0) FROM messages WHERE chat_id = ?) WHERE chat_id = ?").run(chatId, chatId).changes > 0;
/** An input picked up in the middle of the running turn: added to its prompt, attachments and announcements. */
const extendActiveRunTurn = (chatId, { prompt = "", attachments = null, announcements = null } = {}) => {
  const r = getActiveRun(chatId);
  if (!r) return false;
  const files = [...(r.attachments || []), ...(attachments || [])];
  const known = [...r.announcements, ...(announcements || [])];
  return db.prepare("UPDATE active_runs SET prompt = ?, attachments = ?, announcements = ? WHERE chat_id = ?")
    .run([r.prompt, prompt].filter(Boolean).join("\n\n"), files.length ? JSON.stringify(files) : "", known.length ? JSON.stringify(known) : "", chatId).changes > 0;
};
/**
 * The process of the running turn on a connected machine (machines/run.js): its key, the position of its stdout at the beginning of the
 * turn (−1: no longer kept there, it cannot be read once more), and how much of its stdin holds the turn's message — what arrived there with
 * less never got its order. A row without a key runs on the server. `place`: { machineId, copyId } the turn works in, whatever its chat is
 * bound to later. `began`: the CLI took the message up. `attempts`: how often this turn went on after a loss. `given`: what only the server
 * run that started the process knows and the next one has to: { settings: the chat's at the start (runs/turn-settings.js), hints: the ids of
 * the silent hints that went in with the order (runs/hints.js), resumed: the session the process was to resume, "" = none, attempt: what the turn leaves
 * out after a refusal (runs/turn-session.js; it is open until `settled` is set), digest: what went in of the tree and its board (runs/tree.js digestKept),
 * relay: the key with which its MCP relays find the next server (machines/mcp-host.js), tools: { address, node, relay } where they are }. A missing
 * row is not created.
 */
const setActiveRunMachine = (chatId, { key, at, input, attempts, place, began, given = {} }) =>
  db.prepare(`UPDATE active_runs SET machine_key = ?, machine_at = ?, machine_in = ?, attempts = ?, machine_id = ?, machine_copy = ?, machine_began = ?, machine_given = ? WHERE chat_id = ?`)
    .run(key, at, input, attempts, place.machineId, place.copyId, began ? 1 : 0, JSON.stringify(given), chatId).changes > 0;
const setActiveRunGiven = (chatId, given) => { db.prepare("UPDATE active_runs SET machine_given = ? WHERE chat_id = ? AND machine_key <> ''").run(JSON.stringify(given), chatId); };
const setActiveRunBegan = (chatId) => { db.prepare("UPDATE active_runs SET machine_began = 1 WHERE chat_id = ?").run(chatId); };
/** The turn was stopped while its process may be out of reach: `by` as in runs/state.js stopRun. A restart then closes it instead of going on.
 *  Only a turn on a machine: one on the server has ended with it. */
const setActiveRunStop = (chatId, by) => { db.prepare("UPDATE active_runs SET machine_stop = ? WHERE chat_id = ? AND machine_key != ''").run(by || "-", chatId); };
export const clearActiveRun = (chatId) => behindItsRows(chatId, () => db.prepare("DELETE FROM active_runs WHERE chat_id = ?").run(chatId).changes);
// Broken JSON in `announcements` yields `[]` — the resume then runs without an announcement instead of not at all.
const announcementsRead = (raw) => {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
};
const jsonRead = (raw) => { try { return JSON.parse(raw || "null"); } catch { return null; } };
// Several inputs as one, as runs/active-turn.js `together` makes them.
const inputsRead = (v) => (typeof v?.prompt === "string" ? { attachments: [], announcements: [], ...v } : null);
const givenRead = (raw) => {
  let v = null;
  try { v = JSON.parse(raw || "null"); } catch { /* as if nothing had been noted */ }
  return {
    settings: typeof v?.settings === "string" ? v.settings : "", hints: Array.isArray(v?.hints) ? v.hints : [],
    ...(typeof v?.resumed === "string" ? { resumed: v.resumed } : {}), ...(typeof v?.relay === "string" ? { relay: v.relay } : {}), attempt: v?.attempt || null, digest: v?.digest || null,
    ...(["address", "node", "relay"].every((k) => typeof v?.tools?.[k] === "string") ? { tools: v.tools } : {}),
    picked: Array.isArray(v?.picked) ? v.picked.filter((p) => typeof p?.prompt === "string") : [], // what went into the middle of the turn (machines/run.js picksUp)
    left: inputsRead(v?.left), // all of the turn that has no answer yet (machines/run.js leaves)
    steps: v?.steps && typeof v.steps === "object" ? v.steps : {}, // how far the open calls of a loop are (machines/engine-run.js)
    asking: Array.isArray(v?.asking) ? v.asking : [], // calls that wait for a person (machines/run.js)
  };
};
// `session`/`provider`/`model`/`account` (schema "active-runs-consumption"; `account`: whose it is, store/accounts.js, "" = the first): the session the running turn reported — a main
// turn books its consumption only at its end (runs/booking.js); if the process dies before, the restart books the
// turn from this session file afterwards (runs/lateBooking.js), from `started_at`. Without the columns they read
// empty. `turnAfter` (schema "active-runs-turn"): 0 for the turn the run began with and for every row written before the column —
// then `startedAt` is the turn's start.
const activeRun = (r) => ({
  chatId: r.chat_id, kind: r.kind, prompt: r.prompt, goalDepth: r.goal_depth, attempts: r.attempts, startedAt: r.started_at,
  attachments: r.attachments ? JSON.parse(r.attachments) : null, announcements: announcementsRead(r.announcements), limited: inputsRead(jsonRead(r.limited)),
  session: r.session || "", provider: r.provider || "", model: r.model || "", account: r.account || "", spent: jsonRead(r.spent), turnAfter: Number(r.turn_after) || 0, settled: Number(r.settled) || 0, inputFrom: Number(r.input_from) || 0,
  machineKey: r.machine_key || "", machineAt: Number(r.machine_at) || 0, machineIn: Number(r.machine_in) || 0,
  machineId: r.machine_id || "", machineCopy: r.machine_copy || "", machineBegan: Boolean(r.machine_began), machineStop: r.machine_stop || "", machineGiven: givenRead(r.machine_given),
});
export const listActiveRuns = () => db.prepare("SELECT * FROM active_runs").all().map(activeRun);
/** The row of this chat, or null. */
const getActiveRun = (chatId) => { const r = db.prepare("SELECT * FROM active_runs WHERE chat_id = ?").get(chatId); return r ? activeRun(r) : null; };
/**
 * Record the session of the running turn (see listActiveRuns) — a missing row is not created. Returns whether set.
 * `startedAt`: only the row with THIS start (the clearing after a turn is booked, runs/booking.js — the row of a
 * retry with a new `started_at` stays untouched).
 */
const setActiveRunSession = (chatId, { session = "", provider = "", model = "", account = "" } = {}, { startedAt = null } = {}) =>
  (startedAt === null
    ? db.prepare("UPDATE active_runs SET session = ?, provider = ?, model = ?, account = ? WHERE chat_id = ?")
      .run(String(session || ""), String(provider || ""), String(model || ""), String(account || ""), chatId)
    : db.prepare("UPDATE active_runs SET session = ?, provider = ?, model = ?, account = ? WHERE chat_id = ? AND started_at = ?")
      .run(String(session || ""), String(provider || ""), String(model || ""), String(account || ""), chatId, Number(startedAt))).changes > 0;
/** What the running turn of the loop engine has consumed until now, as it will be booked (runs/booking.js); null: it is booked. */
const setActiveRunSpent = (chatId, spent, startedAt) => { db.prepare("UPDATE active_runs SET spent = ? WHERE chat_id = ? AND started_at = ?").run(spent ? JSON.stringify(spent) : "", chatId, Number(startedAt)); };
export const bumpActiveRunAttempts = (chatId) =>
  db.prepare("UPDATE active_runs SET attempts = attempts + 1 WHERE chat_id = ?").run(chatId).changes;

// ── Runs waiting at the usage limit (auto-continue) ──────────────────────────
// One row per chat: a chat cannot have more than one waiting run (a chat only ever runs one turn). A new wait state
// overwrites the old one but keeps the counters — otherwise a chat could start over without limit.
const PENDING_COLS = `chat_id AS chatId, kind, payload, prompt, goal_depth AS goalDepth, attachments,
  provider, limit_group AS limitGroup, limit_label AS limitLabel, reason, evidence,
  resets_at AS resetsAt, due_at AS dueAt, attempts, probes, workflow,
  created_at AS createdAt, updated_at AS updatedAt`;
const pendingRow = (r) => (r ? {
  ...r,
  workflow: !!r.workflow,
  attachments: r.attachments ? JSON.parse(r.attachments) : null,
  // A broken payload must not make a waiting row unreadable — it is only the re-entry.
  payload: (() => { try { return r.payload ? JSON.parse(r.payload) : null; } catch { return null; } })(),
} : null);

export function setPendingResume(chatId, {
  kind = "run", payload = null, prompt = "", goalDepth = 0, attachments = null, provider = "",
  limitGroup = "", limitLabel = "", reason = "reset", evidence = "",
  resetsAt = 0, dueAt = Date.now(), workflow = false, now = Date.now(),
} = {}) {
  db.prepare(`INSERT INTO pending_resumes (chat_id, kind, payload, prompt, goal_depth, attachments, provider,
                limit_group, limit_label, reason, evidence, resets_at, due_at, attempts, probes,
                workflow, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
              ON CONFLICT(chat_id) DO UPDATE SET kind=excluded.kind, payload=excluded.payload,
                prompt=excluded.prompt, goal_depth=excluded.goal_depth,
                attachments=excluded.attachments, provider=excluded.provider,
                limit_group=excluded.limit_group, limit_label=excluded.limit_label,
                reason=excluded.reason, evidence=excluded.evidence, resets_at=excluded.resets_at,
                due_at=excluded.due_at, workflow=excluded.workflow, updated_at=excluded.updated_at`)
    .run(chatId, kind || "run", payload ? JSON.stringify(payload) : "", prompt || "", goalDepth | 0,
      attachments ? JSON.stringify(attachments) : "",
      provider || "", limitGroup || "", limitLabel || "", reason || "reset",
      String(evidence || "").slice(0, 200), TS(resetsAt), TS(dueAt), workflow ? 1 : 0, TS(now), TS(now));
  return getPendingResume(chatId);
}
export const getPendingResume = (chatId) =>
  pendingRow(db.prepare(`SELECT ${PENDING_COLS} FROM pending_resumes WHERE chat_id = ?`).get(chatId));
export const listPendingResumes = () =>
  db.prepare(`SELECT ${PENDING_COLS} FROM pending_resumes ORDER BY due_at`).all().map(pendingRow);
export const clearPendingResume = (chatId) =>
  db.prepare("DELETE FROM pending_resumes WHERE chat_id = ?").run(chatId).changes;
// Next attempt postponed (the limit still stood when it became due, or the reset was unknown).
export function reschedulePendingResume(chatId, { dueAt, resetsAt = null, reason = null, limitGroup = null, limitLabel = null, probe = false, now = Date.now() }) {
  return db.prepare(`UPDATE pending_resumes SET due_at = ?, updated_at = ?,
      resets_at = COALESCE(?, resets_at), reason = COALESCE(?, reason),
      limit_group = COALESCE(?, limit_group), limit_label = COALESCE(?, limit_label),
      probes = probes + ?
    WHERE chat_id = ?`)
    .run(TS(dueAt), TS(now), resetsAt == null ? null : TS(resetsAt), reason, limitGroup, limitLabel, probe ? 1 : 0, chatId).changes;
}
// The chat has another provider now (runs/auto-continue.js parkedAfterSwitch): the row belongs to it, and attempts and probes at the
// old one's limit do not count there.
const movePendingResume = (chatId, { provider, dueAt, now = Date.now() }) =>
  db.prepare("UPDATE pending_resumes SET provider = ?, due_at = ?, attempts = 0, probes = 0, updated_at = ? WHERE chat_id = ?")
    .run(provider || "", TS(dueAt), TS(now), chatId).changes;
export const bumpPendingResumeAttempts = (chatId) =>
  db.prepare("UPDATE pending_resumes SET attempts = attempts + 1, updated_at = ? WHERE chat_id = ?")
    .run(Date.now(), chatId).changes;

// ── The queue per chat ───────────────────────────────────────────────────────
// Image of the in-memory queue (`pendingRunInputs` in server.js), contract see table.
// All chats at once, in list order — the caller fills its map from it at start.
export function listRunInputs() {
  const out = new Map();
  for (const r of db.prepare("SELECT chat_id AS chatId, seq, json FROM run_inputs ORDER BY chat_id, seq").all()) {
    let entry;
    // A broken row must not make the whole queue unreadable — it falls alone.
    try { entry = JSON.parse(r.json); } catch { continue; }
    if (!entry || typeof entry !== "object") continue;
    if (!out.has(r.chatId)) out.set(r.chatId, []);
    out.get(r.chatId).push(entry);
  }
  return [...out].map(([chatId, entries]) => ({ chatId, entries }));
}
// Replace the list of ONE chat — DELETE plus INSERT in one transaction, so that a crash in between does not leave
// half a list. An empty list is a delete.
export function replaceRunInputs(chatId, entries) {
  const del = db.prepare("DELETE FROM run_inputs WHERE chat_id = ?");
  if (!entries?.length) return del.run(chatId).changes;
  const intoThe = db.prepare("INSERT INTO run_inputs (chat_id, seq, json) VALUES (?, ?, ?)");
  inOneTransaction(() => {
    del.run(chatId);
    entries.forEach((entry, seq) => intoThe.run(chatId, seq, JSON.stringify(entry)));
  });
  return entries.length;
}

// ── Silent hints to the next turn ────────────────────────────────────────────
// A hint wakes nothing: it lies here until the NEXT turn of the chat starts (whatever the cause), travels along
// there once, fenced, before the input and is deleted afterwards (runs/hints.js). In the database, not in the
// process: a deploy (restart) must not swallow the very notice about orphans that it produces itself. No history
// row — a hint is not a message. Registration "chat-hints" in store.js.
function initHintSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_hints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_hints_chat ON chat_hints(chat_id, id);
  `);
}
// The announcements of an active run: column `active_runs.announcements` (see setActiveRun). Registration
// "active-runs-announcements" in store.js — without it every setActiveRun would fail (no such column, silently
// caught in do-run.js), and no run would survive a restart.
function initAnnouncementsSchema() {
  try { db.exec("ALTER TABLE active_runs ADD COLUMN announcements TEXT NOT NULL DEFAULT ''"); } catch { /* column already exists */ }
}
// The session of the running turn (registration "active-runs-consumption" in store.js): PRAGMA-checked ADD COLUMN,
// idempotent. Without the columns setActiveRunSession would fail (silently caught) and a crashed turn would stay
// unbooked.
function initActiveRunConsumptionSchema() {
  const have = new Set(db.prepare("PRAGMA table_info(active_runs)").all().map((c) => c.name));
  for (const col of ["session", "provider", "model", "spent"]) {
    if (!have.has(col)) db.exec(`ALTER TABLE active_runs ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
  }
}
// The running turn of a process that carries several: column `active_runs.turn_after` (see setActiveRunTurn), and the history row its
// input begins with: `input_from` (see setActiveRun); `limited`: see setActiveRunLimited; `settled`: see settleActiveRun. Registration "active-runs-turn" in store.js.
function initActiveRunTurnSchema() {
  const have = new Set(db.prepare("PRAGMA table_info(active_runs)").all().map((c) => c.name));
  for (const col of ["turn_after", "input_from", "settled"]) {
    if (!have.has(col)) db.exec(`ALTER TABLE active_runs ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
  }
  if (!have.has("limited")) db.exec("ALTER TABLE active_runs ADD COLUMN limited TEXT NOT NULL DEFAULT ''");
}
// The process of a turn on a connected machine (see setActiveRunMachine). Registration "active-runs-machine" in store.js.
function initActiveRunMachineSchema() {
  const have = new Set(db.prepare("PRAGMA table_info(active_runs)").all().map((c) => c.name));
  for (const [name, type] of [["machine_key", "TEXT NOT NULL DEFAULT ''"], ["machine_at", "INTEGER NOT NULL DEFAULT 0"], ["machine_in", "INTEGER NOT NULL DEFAULT 0"],
    ["machine_id", "TEXT NOT NULL DEFAULT ''"], ["machine_copy", "TEXT NOT NULL DEFAULT ''"], ["machine_began", "INTEGER NOT NULL DEFAULT 0"], ["machine_stop", "TEXT NOT NULL DEFAULT ''"], ["machine_given", "TEXT NOT NULL DEFAULT ''"]]) {
    if (!have.has(name)) db.exec(`ALTER TABLE active_runs ADD COLUMN ${name} ${type}`);
  }
}
function createHint(chatId, text, { source = "", at = Date.now() } = {}) {
  return Number(db.prepare("INSERT INTO chat_hints (chat_id, source, text, created_at) VALUES (?, ?, ?, ?)")
    .run(chatId, String(source || ""), String(text), at).lastInsertRowid);
}
// The open hints of ONE chat in the order of their arrival (the id grows, the clock not reliably).
const openHints = (chatId) =>
  db.prepare("SELECT id, source, text, created_at AS createdAt FROM chat_hints WHERE chat_id = ? ORDER BY id").all(chatId);
// Exactly THESE hints (the ones a turn carried) — one that arrived in the meantime stays for the next.
function deleteHints(ids) {
  const del = db.prepare("DELETE FROM chat_hints WHERE id = ?");
  let n = 0;
  for (const id of ids || []) n += del.run(id).changes;
  return n;
}
const deleteChatHints = (chatId) =>
  db.prepare("DELETE FROM chat_hints WHERE chat_id = ?").run(chatId).changes;
export { setActiveRunSpent, initAnnouncementsSchema, initActiveRunConsumptionSchema, initActiveRunTurnSchema, initActiveRunMachineSchema, setActiveRunMachine, setActiveRunGiven, setActiveRunBegan, setActiveRunStop, setActiveRunTurn, setActiveRunLimited, getActiveRun, extendActiveRunTurn, settleActiveRun, movePendingResume, setActiveRunSession, initHintSchema, createHint, openHints, deleteHints, deleteChatHints };
