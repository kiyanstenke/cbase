// The sign-ins agents wait for (vault/requests.js — nobody else writes here). NOTHING of a value ever stands in this file: no
// user name of the vault, no password, no code, no key (`account` is what the agent itself wrote in its call). Registration "login-requests" in store.js.
//
// `login_requests`: one row per REQUEST, the unit the gateway opens and answers. One sign-in can take several: the one-time code
// is a request of its own, so is a page that asks again somewhere else. They share `sign_in` (the id of the card in the chat); the
// newest row of a sign-in is what counts, an earlier one has ended as `followed`. A table and not read from the history like the
// question card: one chat can have several, and a message somebody types does not close them.
//   state  waiting · filling (a value was delivered, nobody knows the outcome yet) · ended (`ended` says how)
//   wake   ''   nobody is owed an answer: the agent still waits, or was told in its own call
//          due  over, and the agent has not been told — set in ONE write with the end, so a restart in between loses nothing
//          done it was told
//   card_row  the history row that last carried the card · noticed_at  when the person was called (bell, phone); 0 = not since the last
//   value was delivered, so a value that did not work calls them again
//   detail  what belongs to `status` (wire.js): a number or the name of a host, never anything of a value
//   work_origin  the chat the work began in that it was asked for (vault/origin.js); it stays when the chat goes on with something else
//   project_id  whose sign-ins the browser had when it was asked, "" = the workspace's; NULL in a row of an older version. A chat can be moved while its agents wait, and their browsers stay whose they are
//   asked_at  when the agent last called the tool for it: the turn that asked is not "finished", a later one is
// `login_outcomes`: one row per DELIVERY, written BEFORE the form is touched. `status` NULL = under way; after a restart nobody
// can know, then it becomes `unknown` and is never repeated. `detail` as above, for the device that follows its grant at the gateway.
//
// `login_origins`: the chats that work for another one right now, and the origin of that work. No row = the chat's own work.
//
// The rows fall with their chat (chats/erase.js). The outcomes are kept as long as the gateway asks.
import { db, inOneTransaction } from "./db.js";

function initLoginRequestsSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS login_requests (
      id TEXT PRIMARY KEY,
      sign_in TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      agent_id TEXT NOT NULL DEFAULT '',
      agent_name TEXT NOT NULL DEFAULT '',
      dyn_run TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT '',
      instance TEXT NOT NULL DEFAULT '',
      project_id TEXT,
      browser TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      origin TEXT NOT NULL,
      top_origin TEXT NOT NULL,
      purpose TEXT NOT NULL,
      fields TEXT NOT NULL,
      reason TEXT NOT NULL,
      account TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK (state IN ('waiting', 'filling', 'ended')),
      status TEXT,
      detail TEXT NOT NULL DEFAULT '',
      ended TEXT CHECK (ended IS NULL OR ended IN ('signed_in', 'declined', 'taken_over', 'withdrawn', 'followed')),
      wake TEXT NOT NULL DEFAULT '' CHECK (wake IN ('', 'due', 'done')),
      card_row INTEGER NOT NULL DEFAULT 0,
      noticed_at INTEGER NOT NULL DEFAULT 0,
      asked_at INTEGER NOT NULL DEFAULT 0,
      work_origin TEXT NOT NULL,
      began_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS login_requests_chat ON login_requests (chat_id, state);
    CREATE INDEX IF NOT EXISTS login_requests_sign_in ON login_requests (sign_in, created_at);
    CREATE TABLE IF NOT EXISTS login_outcomes (
      grant_id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      status TEXT,
      domains TEXT NOT NULL DEFAULT '[]',
      detail TEXT NOT NULL DEFAULT '',
      delivered_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS login_outcomes_request ON login_outcomes (request_id, delivered_at);
    CREATE INDEX IF NOT EXISTS login_requests_origin ON login_requests (work_origin);
    CREATE TABLE IF NOT EXISTS login_origins (chat_id TEXT PRIMARY KEY, origin TEXT NOT NULL);
  `);
  try { db.exec("ALTER TABLE login_requests ADD COLUMN project_id TEXT"); } catch { /* column already exists */ }
}

const COLUMNS = Object.freeze({
  id: "id", signIn: "sign_in", chatId: "chat_id", agentId: "agent_id", agentName: "agent_name", dynRun: "dyn_run", profile: "profile", instance: "instance", projectId: "project_id",
  browser: "browser", url: "url", origin: "origin", topOrigin: "top_origin", purpose: "purpose", fields: "fields", reason: "reason", account: "account",
  state: "state", status: "status", detail: "detail", ended: "ended", wake: "wake", cardRow: "card_row", noticedAt: "noticed_at", askedAt: "asked_at", workOrigin: "work_origin", beganAt: "began_at", createdAt: "created_at", updatedAt: "updated_at", endedAt: "ended_at",
});
const read = (r) => r && Object.fromEntries(Object.entries(COLUMNS).map(([key, column]) => [key, key === "fields" ? JSON.parse(r[column]) : r[column]]));
const value = (key, v) => (key === "fields" ? JSON.stringify(v) : v ?? null);
const all = (where, ...args) => db.prepare(`SELECT * FROM login_requests ${where}`).all(...args).map(read);

/** A new request; `row` with the keys of COLUMNS (what is missing takes the default of the column, the origin of the work is the chat itself). */
function addLoginRequest(given) {
  const row = { ...given, workOrigin: given.workOrigin || given.chatId };
  const keys = Object.keys(row).filter((k) => COLUMNS[k]);
  db.prepare(`INSERT INTO login_requests (${keys.map((k) => COLUMNS[k]).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => value(k, row[k])));
  return loginRequest(row.id);
}
const loginRequest = (id) => read(db.prepare("SELECT * FROM login_requests WHERE id = ?").get(String(id))) || null;
/** The newest request of a sign-in. */
const loginOf = (signIn) => read(db.prepare("SELECT * FROM login_requests WHERE sign_in = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(signIn))) || null;
/** Changes a request that has not ended; `null` when it has (whoever comes second changes nothing). */
function changeLoginRequest(id, patch) {
  const keys = Object.keys(patch).filter((k) => COLUMNS[k]);
  const r = db.prepare(`UPDATE login_requests SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(", ")} WHERE id = ? AND state <> 'ended'`).run(...keys.map((k) => value(k, patch[k])), String(id));
  return r.changes ? loginRequest(id) : null;
}
/** Ends a request as `followed` and puts `row` in its place, in one write; `null` when it was over. */
const followLoginRequest = (id, row, now) => inOneTransaction(() => (changeLoginRequest(id, { state: "ended", ended: "followed", updatedAt: now, endedAt: now }) ? addLoginRequest(row) : null));
const loginCardRow = (id, row) => { db.prepare("UPDATE login_requests SET card_row = ? WHERE id = ?").run(row, String(id)); };
/** The answer reached the agent — or nobody will ever hear it. */
const loginTold = (id) => db.prepare("UPDATE login_requests SET wake = 'done' WHERE id = ? AND wake = 'due'").run(String(id)).changes > 0;

/** The open requests, the oldest first: of all chats, of one, or of one caller in it (`agentId` "" = the chat's main agent). */
function openLogins(chatId = null, agentId = null) {
  if (chatId === null) return all("WHERE state <> 'ended' ORDER BY created_at, rowid");
  if (agentId === null) return all("WHERE chat_id = ? AND state <> 'ended' ORDER BY created_at, rowid", String(chatId));
  return all("WHERE chat_id = ? AND agent_id = ? AND state <> 'ended' ORDER BY created_at, rowid", String(chatId), String(agentId));
}
/** Does the chat's MAIN agent wait for a sign-in? What a question card holds, this holds too. */
const mainLoginOpen = (chatId) => Boolean(db.prepare("SELECT 1 FROM login_requests WHERE chat_id = ? AND agent_id = '' AND state <> 'ended' LIMIT 1").get(String(chatId)));
/** Does anybody in the chat wait for a sign-in (its subagents and workflow agents too)? */
const loginOpen = (chatId) => Boolean(db.prepare("SELECT 1 FROM login_requests WHERE chat_id = ? AND state <> 'ended' LIMIT 1").get(String(chatId)));
/** Is this agent waiting, or owed an answer that has not reached it? Then it does not end with its turn. */
const agentLoginPending = (chatId, agentId) => Boolean(db.prepare("SELECT 1 FROM login_requests WHERE chat_id = ? AND agent_id = ? AND (state <> 'ended' OR wake = 'due') LIMIT 1").get(String(chatId), String(agentId)));
/** Over, and the agent does not know yet. */
const loginsToTell = () => all("WHERE wake = 'due' ORDER BY ended_at, rowid");
const ofTheWork = (chatIds) => `(work_origin = ? OR chat_id IN (${chatIds.map(() => "?").join(", ")}))`;
/** What people declined in these chats or for work of this origin, the newest first. */
const declinedLogins = (chatIds, origin) => all(`WHERE ended = 'declined' AND ${ofTheWork(chatIds)} ORDER BY ended_at DESC, rowid DESC`, origin, ...chatIds);
/** The requests of these chats or this origin that a person was called for since `since` and that were withdrawn, the last call first. */
const withdrawnCalls = (chatIds, origin, since) => all(`WHERE ended = 'withdrawn' AND noticed_at > ? AND ${ofTheWork(chatIds)} ORDER BY noticed_at DESC`, since, origin, ...chatIds);
/** The newest sign-in of this caller that ended well at `since` or later. */
const loginEndedWell = (chatId, agentId, since) => all("WHERE chat_id = ? AND agent_id = ? AND ended IN ('signed_in', 'taken_over') AND ended_at >= ? ORDER BY ended_at DESC, rowid DESC LIMIT 1", String(chatId), String(agentId), since)[0] || null;
const loginOrigin = (chatId) => db.prepare("SELECT origin FROM login_origins WHERE chat_id = ?").get(String(chatId))?.origin || null;
/** `null`: the chat works for nobody else any more. */
function noteLoginOrigin(chatId, origin) {
  if (origin) db.prepare("INSERT OR REPLACE INTO login_origins (chat_id, origin) VALUES (?, ?)").run(String(chatId), String(origin));
  else db.prepare("DELETE FROM login_origins WHERE chat_id = ?").run(String(chatId));
}
const chatsOfLoginOrigin = (origin) => db.prepare("SELECT chat_id FROM login_origins WHERE origin = ?").all(String(origin)).map((r) => r.chat_id);
/** Was a value ever delivered for this sign-in? Then a person is at it. */
const loginDelivered = (signIn) => Boolean(db.prepare("SELECT 1 FROM login_outcomes o JOIN login_requests r ON r.id = o.request_id WHERE r.sign_in = ? LIMIT 1").get(String(signIn)));
/** Did the chat's main agent ask for the sign-in it still waits for since `since`? */
const mainLoginAskedSince = (chatId, since) => Boolean(db.prepare("SELECT 1 FROM login_requests WHERE chat_id = ? AND agent_id = '' AND state <> 'ended' AND asked_at >= ? LIMIT 1").get(String(chatId), since));
/** How many forms are being filled in right now: short work that nobody may cut off. */
const loginsFilling = () => db.prepare("SELECT COUNT(*) AS n FROM login_requests WHERE state = 'filling'").get().n;

/** One value for one request: waiting → filling, and the delivery stands in the table before anything is typed. false = too late. */
function takeLoginDelivery(id, grantId, now) {
  return inOneTransaction(() => {
    if (db.prepare("SELECT 1 FROM login_outcomes WHERE grant_id = ?").get(String(grantId))) return false;
    if (!db.prepare("UPDATE login_requests SET state = 'filling', noticed_at = 0, updated_at = ? WHERE id = ? AND state = 'waiting'").run(now, String(id)).changes) return false;
    db.prepare("INSERT INTO login_outcomes (grant_id, request_id, delivered_at) VALUES (?, ?, ?)").run(String(grantId), String(id), now);
    return true;
  });
}
/** The outcome of a delivery, once: what comes later (a fill given up as `unknown` that ends after all) changes nothing. */
const setLoginOutcome = (grantId, status, domains, detail = "") => db.prepare("UPDATE login_outcomes SET status = ?, domains = ?, detail = ? WHERE grant_id = ? AND status IS NULL").run(status, JSON.stringify(domains), detail, String(grantId)).changes > 0;
/** The end of a sign-in is known: the last password that was given for it, if it had left that open (its status is one of `open`), has signed somebody in. → its request, or null */
function loginSucceeded(signIn, domains, open) {
  const last = db.prepare("SELECT o.grant_id, o.request_id, o.status FROM login_outcomes o JOIN login_requests r ON r.id = o.request_id WHERE r.sign_in = ? AND r.purpose <> 'code' ORDER BY o.delivered_at DESC, o.rowid DESC LIMIT 1").get(String(signIn));
  if (!last || !open.includes(last.status)) return null;
  db.prepare("UPDATE login_outcomes SET status = 'signed_in', domains = ?, detail = '' WHERE grant_id = ?").run(JSON.stringify(domains), last.grant_id);
  return last.request_id;
}
/** The outcomes of a request that are known, in the order of the deliveries. */
const loginOutcomes = (id) => db.prepare("SELECT * FROM login_outcomes WHERE request_id = ? AND status IS NOT NULL ORDER BY delivered_at, rowid").all(String(id))
  .map((r) => ({ grantId: r.grant_id, status: r.status, domains: JSON.parse(r.domains), ...(r.detail ? { detail: r.detail } : {}) }));
/** The deliveries nobody has an outcome of. */
const loginDeliveriesUnderWay = () => db.prepare("SELECT grant_id, request_id FROM login_outcomes WHERE status IS NULL").all().map((r) => ({ grantId: r.grant_id, requestId: r.request_id }));
/** Outcomes fall when the LAST delivery of their request is older than `before`. */
const dropLoginOutcomes = (before) => db.prepare("DELETE FROM login_outcomes WHERE request_id IN (SELECT request_id FROM login_outcomes GROUP BY request_id HAVING MAX(delivered_at) < ?)").run(before).changes;

/** Takes the cards that are still open in `fromId` out of the history copied into `forkId`: nobody waits there. */
function dropOpenLoginCards(forkId, fromId) {
  const drop = db.prepare("DELETE FROM messages WHERE chat_id = ? AND role = 'login' AND json_extract(text, '$.id') = ?");
  for (const row of openLogins(fromId)) drop.run(String(forkId), row.signIn);
}

function deleteLogins(chatId) {
  db.prepare("DELETE FROM login_outcomes WHERE request_id IN (SELECT id FROM login_requests WHERE chat_id = ?)").run(String(chatId));
  noteLoginOrigin(chatId, null);
  return db.prepare("DELETE FROM login_requests WHERE chat_id = ?").run(String(chatId)).changes;
}

export { addLoginRequest, agentLoginPending, changeLoginRequest, chatsOfLoginOrigin, declinedLogins, deleteLogins, dropLoginOutcomes, dropOpenLoginCards, followLoginRequest, initLoginRequestsSchema, loginCardRow, loginDelivered, loginDeliveriesUnderWay, loginEndedWell, loginOf,
  loginOpen, loginOrigin, loginOutcomes, loginRequest, loginSucceeded, loginTold, loginsFilling, loginsToTell, mainLoginAskedSince, mainLoginOpen, noteLoginOrigin, openLogins, setLoginOutcome, takeLoginDelivery, withdrawnCalls };
