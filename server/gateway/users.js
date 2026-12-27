// Users & sessions of the gateway — its own small SQLite DB (node:sqlite, like the backend).
// Passwords: scrypt (salt per user) — over the readable password (scheme 1) or, since a client sends only a proof of it, over that
// proof (scheme 2, vault-contract.js KDF); sessions: random token, only the SHA-256 hash is stored in the DB.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ROLES } from "./administration-contract.js";
import { forgetMachinesOf, initMachines, machinesAfterReset, machinesRestored, machinesStopped } from "./machines.js";
import { KDF } from "./vault-contract.js";
import { proofOf, proofOfAtOnce, sameSecret } from "./vault-crypto.js";
import { deleteVault, endStanding, hasVault, initVaultStore, logRow, markPasswordFormer, rewrapPassword, transaction, vaultsRestored } from "./vault-store.js";

let db;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days since last activity

export function initUsers(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  db = new DatabaseSync(path.join(dataDir, "gateway.db"));
  // A second connection to the same file: without a wait at the lock SQLite answers IMMEDIATELY with SQLITE_BUSY ("database is
  // locked") as soon as the other one is writing — in rollback-journal mode a commit blocks every reader too. In operation only
  // the gateway opens the file; in the gateway tests the test process (users.js via the harness) reads and writes next to the
  // gateway child, and under load a `getUser` while waiting and a read after a request hit the child's commit. Same number as in
  // the backend (runs/episodes-count.js).
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS push_devices (
      installation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL,
      environment TEXT NOT NULL,
      locale TEXT NOT NULL DEFAULT 'en',
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      PRIMARY KEY (user_id, installation_id)
    );
    CREATE INDEX IF NOT EXISTS idx_push_user ON push_devices(user_id);
    CREATE TABLE IF NOT EXISTS push_cursors (
      user_id TEXT PRIMARY KEY,
      notice_id INTEGER NOT NULL DEFAULT 0
    );
    -- ingest_tokens and tunnel_tokens belonged to features that no longer exist (machine token of the extractors for
    -- /api/ingest/*; bearer token for an SSH path): the tables are dropped so no token stays behind that no route checks.
    DROP TABLE IF EXISTS ingest_tokens;
    DROP TABLE IF EXISTS tunnel_tokens;
    -- Public file links (public-links.js): one row per link; revoking deletes it. The token is kept as it is (a link grants reading
    -- ONE file its owner made public, and the share dialog copies it again); expires_at NULL = until revoked.
    CREATE TABLE IF NOT EXISTS public_links (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_public_links_user ON public_links(user_id);
  `);
  // An APNs token identifies an app installation, not a cbase account. If someone logs in to another account with the same
  // iPhone, the old account must not keep the token. Clean existing data down to the last-seen owner and enforce the
  // protection at database level too (the earlier index was unique per user only).
  db.exec(`
    DELETE FROM push_devices
    WHERE rowid NOT IN (
      SELECT rowid FROM push_devices AS keep
      WHERE keep.rowid = (
        SELECT candidate.rowid FROM push_devices AS candidate
        WHERE candidate.token = keep.token AND candidate.environment = keep.environment
        ORDER BY candidate.last_seen DESC, candidate.rowid DESC LIMIT 1
      )
    );
    DROP INDEX IF EXISTS idx_push_token;
    CREATE UNIQUE INDEX idx_push_token ON push_devices(token, environment);
  `);
  // Last APNs response per device — so "nothing arrives on my device" can be answered without logging in to the gateway.
  for (const column of [
    "ALTER TABLE push_devices ADD COLUMN last_status INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE push_devices ADD COLUMN last_reason TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE push_devices ADD COLUMN last_push_at INTEGER NOT NULL DEFAULT 0",
  ]) {
    try { db.exec(column); } catch { /* column already exists */ }
  }
  // The password of a public file link (public-links.js), salted and hashed like a sign-in password; NULL = open to anyone with the link.
  for (const column of ["ALTER TABLE public_links ADD COLUMN pass_hash TEXT", "ALTER TABLE public_links ADD COLUMN pass_salt TEXT"]) {
    try { db.exec(column); } catch { /* column already exists */ }
  }
  // Schedule wakeup: the earliest upcoming schedule occurrence per user as the backend last reported it (GET
  // /api/schedules/next on the container port). Persisted because the container may be ASLEEP at the occurrence — then
  // the value is the only trace from which the gateway knows it must wake it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_termine (
      user_id TEXT PRIMARY KEY,
      next_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);
  // The lock BEFORE deleting. Deleting a user takes a while (snapshot, stop project containers, stop B, remove) — without the
  // lock their sessions would keep working in that time, and a request would create a new B via ensureBackend. Locked means: no
  // session, no login, no ensureBackend; the row stays until the container is really gone (otherwise a failed delete could not
  // be repeated).
  try { db.exec("ALTER TABLE users ADD COLUMN locked_at INTEGER NOT NULL DEFAULT 0"); } catch { /* column already exists */ }
  // A user who deleted their own account (POST /gw/account/delete): the row is marked BEFORE the teardown, which runs in the
  // background (a purge can outlast the tunnel's ~100 s). A marked row stays locked, cannot be unlocked and is erased again at every
  // gateway start and in the periodic tick until the container and both volumes are really gone.
  try { db.exec("ALTER TABLE users ADD COLUMN erase_requested_at INTEGER NOT NULL DEFAULT 0"); } catch { /* column already exists */ }
  // From which connection (outerShell.js addressKey: IPv4 address or IPv6 /64) a name last logged in successfully — the exception
  // from the login brake's name limit. Kept in the DB so it survives every gateway restart (otherwise a guesser could lock the
  // name for every address after each restart). `name` is the normalised login name (like verifyLogin); the brake sweeps rows
  // older than 30 days, at most 64 per name.
  db.exec(`
    CREATE TABLE IF NOT EXISTS login_proven (
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (name, address)
    );
  `);
  // The resources per user container: the source of truth, not the HostConfig — the gateway creates a container anew in three
  // ways (unhealthy, broken leftover, missing), and a value set only via `docker update` would be lost silently there. Every
  // user has one row with all three values (no per-field "default" state); `cpu_max` NULL means "no hard limit". `changed_of`
  // NULL: written by the initial fill or from the template at creation, not set by an admin.
  db.exec(`
    CREATE TABLE IF NOT EXISTS container_resources (
      user_id TEXT PRIMARY KEY,
      ram_gib INTEGER NOT NULL,
      cpu_prio TEXT NOT NULL,
      cpu_max INTEGER,
      changed_at INTEGER,
      changed_of TEXT
    );
  `);
  // How the password is stored. `kdf_scheme` 1: `pass_hash` is over the readable password (every row from before). 2: over the proof a
  // client derives with `kdf_salt` and `kdf_iterations`, and `kdf_hash` is that same `pass_hash`: a gateway from before 0.16 writes a new
  // `pass_hash` and knows nothing of the rest (passwordsFromBefore). `raw_seen_at`: the server had this password in readable form (NULL = never;
  // under scheme 1 it has it at every sign-in). `provisional`: an admin set it, the user has not chosen an own one yet.
  for (const column of [
    `ALTER TABLE users ADD COLUMN kdf_scheme INTEGER NOT NULL DEFAULT ${KDF.legacy}`,
    "ALTER TABLE users ADD COLUMN kdf_salt TEXT",
    "ALTER TABLE users ADD COLUMN kdf_iterations INTEGER",
    "ALTER TABLE users ADD COLUMN kdf_hash TEXT",
    "ALTER TABLE users ADD COLUMN raw_seen_at INTEGER",
    "ALTER TABLE users ADD COLUMN provisional INTEGER NOT NULL DEFAULT 0",
    // Which client a session belongs to (its `X-Cbase-Client`) and which device: a device taken out of the vault loses its sessions.
    "ALTER TABLE sessions ADD COLUMN client TEXT",
    "ALTER TABLE sessions ADD COLUMN device_id TEXT",
    // 1: opened with the readable password by an app that offered no proof, 0: not, NULL: from before, or by another version of the app.
    "ALTER TABLE sessions ADD COLUMN readable INTEGER",
    // When the client got its cookie last; NULL: when the session was opened.
    "ALTER TABLE sessions ADD COLUMN cookie_at INTEGER",
    // The session that registered this phone last (its token_hash): a session that is ended takes its notifications along.
    "ALTER TABLE push_devices ADD COLUMN session TEXT",
  ]) {
    try { db.exec(column); } catch { /* column already exists */ }
  }
  // Values of the gateway itself. `start_secret`: what the made-up salts of unknown names are computed from (signInStart) — kept, so
  // that a restart does not tell them from real ones.
  db.exec("CREATE TABLE IF NOT EXISTS gateway_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.prepare("INSERT OR IGNORE INTO gateway_meta (key, value) VALUES ('start_secret', ?)").run(crypto.randomBytes(32).toString("hex"));
  initVaultStore(db);
  initMachines(db);
  passwordsFromBefore();
}

/** After a way back to a gateway from before 0.16 and forward again: where it set a password, the row says scheme 2, but the hash is over the
 *  readable password — neither that nor a proof would open the account. Such a row is what the old gateway meant: scheme 1, known to the
 *  server, and the vault treats it as the reset it was. */
function passwordsFromBefore() {
  transaction(db, () => {
    for (const { id } of db.prepare("SELECT id FROM users WHERE kdf_scheme <> ? AND kdf_hash IS NOT pass_hash").all(KDF.legacy)) {
      db.prepare("UPDATE users SET kdf_scheme = ?, kdf_salt = NULL, kdf_iterations = NULL, kdf_hash = NULL, raw_seen_at = ? WHERE id = ?").run(KDF.legacy, Date.now(), id);
      afterReset(id);
    }
  });
}
/** Someone else set the password: no working sign-ins with it, nothing runs on the user's machines, and the vault stays with the password from
 *  before or a device. */
function afterReset(userId) {
  machinesAfterReset(userId);
  endStanding([userId]);
  markPasswordFormer(userId);
  if (hasVault(userId)) logRow(userId, "password-reset");
}

/** An older gateway.db was put back (vault-recovery.js). What was taken from someone since is in it again: every session and the
 *  notifications of every phone end, every standing permission of the vaults, and every connected machine is stopped. */
export function afterRestore() {
  transaction(db, () => {
    db.exec("DELETE FROM sessions; DELETE FROM push_devices");
    vaultsRestored();
    machinesRestored();
  });
}

const PASSWORD_COLUMNS = "pass_hash = ?, salt = ?, kdf_scheme = ?, kdf_salt = ?, kdf_iterations = ?, kdf_hash = ?, raw_seen_at = ?, provisional = ?";
// Every password written from here on is scheme 2; scheme 1 are the rows from before that have not moved yet.
const passwordRow = (p, provisional) => [p.hash, p.salt, KDF.scheme, p.kdfSalt, p.kdfIterations, p.hash, p.rawSeenAt, provisional ? 1 : 0];
const loginName = (username) => String(username || "").trim().toLowerCase();

const PROVEN_PER_NAME = 64;
export const loginProbation = Object.freeze({
  read(name, address) {
    return Number(db.prepare("SELECT at FROM login_proven WHERE name = ? AND address = ?").get(String(name), String(address))?.at) || 0;
  },
  remember(name, address, at) {
    db.prepare(`INSERT INTO login_proven (name, address, at) VALUES (?, ?, ?)
                ON CONFLICT(name, address) DO UPDATE SET at = excluded.at`).run(String(name), String(address), Number(at) || 0);
    db.prepare(`DELETE FROM login_proven WHERE name = ? AND address NOT IN
                (SELECT address FROM login_proven WHERE name = ? ORDER BY at DESC LIMIT ${PROVEN_PER_NAME})`).run(String(name), String(name));
  },
  sweep(before) {
    db.prepare("DELETE FROM login_proven WHERE at < ?").run(Number(before) || 0);
  },
});

export function setScheduleOccurrence(userId, nextAt) {
  db.prepare(`INSERT INTO schedule_termine (user_id, next_at, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET next_at = excluded.next_at, updated_at = excluded.updated_at`)
    .run(userId, Number(nextAt) || 0, Date.now());
}
export function getScheduleOccurrence(userId) {
  return Number(db.prepare("SELECT next_at FROM schedule_termine WHERE user_id = ?").get(userId)?.next_at) || 0;
}
export function listScheduleTermine() {
  return db.prepare("SELECT user_id AS userId, next_at AS nextAt, updated_at AS updatedAt FROM schedule_termine WHERE next_at > 0").all();
}

const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString("hex");
// Asynchronous for login: scryptSync costs ≈ 22 ms and would block the gateway's event loop on EVERY attempt — also for unknown
// names (timing dummy). With changing addresses of a /64 a requester without an account could keep it saturated. Creating a user
// and setting a password (admin) stay synchronous.
const hashPwAsync = (pw, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(String(pw), salt, 64, (error, key) => (error ? reject(error) : resolve(key)));
});
export const PASSWORD_MIN = 8;
/** A password to store without blocking the event loop: { hash, salt }. */
export async function newPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { hash: (await hashPwAsync(password, salt)).toString("hex"), salt };
}
/** Whether `password` is the one behind hash and salt. */
export async function passwordMatches(password, hash, salt) {
  const got = await hashPwAsync(password, salt);
  const want = Buffer.from(hash, "hex");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const hashToken = (t) => crypto.createHash("sha256").update(t).digest("hex");

export function countUsers() {
  return db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
}

// `credential`: what newCredential has computed off the event loop. Without it the values themselves (`password`, or `proof`, `salt`,
// `iterations`) and everything in one step. `provisional`: an admin chose the password.
export function createUser({ username, credential = null, password, proof, salt: kdfSalt, iterations, role = "user", provisional = false }) {
  const name = loginName(username);
  if (!/^[a-z0-9._-]{2,40}$/.test(name)) throw new Error("Username: 2-40 characters (a-z, 0-9, . _ -)");
  if (!ROLES.includes(role)) throw new Error(`Role must be one of ${ROLES.join(", ")}`);
  const u = { id: crypto.randomUUID(), username: name, role, createdAt: Date.now() };
  let p = credential;
  if (!p) {
    const from = derivation({ password, proof, salt: kdfSalt, iterations });
    const salt = crypto.randomBytes(16).toString("hex");
    p = { ...from, hash: hashPw(proof ?? proofOfAtOnce(password, from.kdfSalt, from.kdfIterations), salt), salt };
  }
  db.prepare(`INSERT INTO users (id, username, role, created_at, pass_hash, salt, kdf_scheme, kdf_salt, kdf_iterations, kdf_hash, raw_seen_at, provisional)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(u.id, u.username, u.role, u.createdAt, ...passwordRow(p, provisional));
  return u;
}

/** What a client needs before it can derive the proof: `{ scheme, salt, iterations }`. A name nobody has gets a made-up answer — always
 *  the same one, computed on every call so both ways cost the same. An account that has not signed in with a new client yet says
 *  scheme 1; that it exists can be seen until then (a made-up "1" would make a client send the readable password to a typo). */
export function signInStart(username) {
  const name = loginName(username);
  const row = db.prepare("SELECT kdf_scheme, kdf_salt, kdf_iterations FROM users WHERE username = ?").get(name);
  const secret = db.prepare("SELECT value FROM gateway_meta WHERE key = 'start_secret'").get().value;
  const madeUp = crypto.createHmac("sha256", Buffer.from(secret, "hex")).update(name).digest().subarray(0, KDF.saltBytes).toString("base64url");
  if (!row) return { scheme: KDF.scheme, salt: madeUp, iterations: KDF.iterations };
  if (row.kdf_scheme === KDF.legacy) return { scheme: KDF.legacy, salt: null, iterations: null };
  return { scheme: row.kdf_scheme, salt: row.kdf_salt, iterations: row.kdf_iterations };
}

// What of a credential goes into scrypt for this row — `null` when it cannot be the right one.
async function secretFor(row, { password, proof }) {
  if (proof !== undefined) return row?.kdf_scheme === KDF.scheme ? String(proof) : null;
  if (row?.kdf_scheme === KDF.legacy) return String(password ?? "");
  // The readable password for an account that has a proof (an app from before), or for a name nobody has: the server derives it. Both
  // cost the same, otherwise the time would tell the names apart that signInStart does not.
  const derived = await proofOf(password ?? "", row?.kdf_salt ?? Buffer.alloc(KDF.saltBytes).toString("base64url"), row?.kdf_iterations ?? KDF.iterations);
  return row ? derived : null;
}

/** Checks a sign-in: `{ proof }`, or `{ password }` from an app that knows no proofs. The user, or null. `checked` names the state the
 *  answer belongs to (upgradeSignIn, changePassword compare it). The readable password never opens an account at scheme 2 with a vault:
 *  the server has seen it then, notes that, and refuses like any wrong one. */
export async function verifyLogin(username, credential) {
  const name = loginName(username);
  const read = () => db.prepare("SELECT * FROM users WHERE username = ?").get(name);
  let row = read();
  for (let again = true; ; again = false) {
    const secret = await secretFor(row, credential);
    if (secret === null) { await hashPwAsync("x", "timing-dummy"); return null; } // same cost, no user enumeration
    const right = await passwordMatches(secret, row.pass_hash, row.salt);
    // While scrypt ran, the admin may have locked or deleted the user or set the password — the state AFTER the check counts. Stored
    // anew meanwhile (another device just moved this account to the proof): checked once more against what stands there now.
    const now = db.prepare("SELECT * FROM users WHERE id = ?").get(row.id);
    if (!now) return null;
    if (now.pass_hash !== row.pass_hash) {
      if (!again) return null;
      row = now;
      continue;
    }
    if (!right || now.locked_at) return null; // the lock is checked after the password — same cost as a wrong password
    if (credential.proof === undefined && now.kdf_scheme !== KDF.legacy) {
      db.prepare("UPDATE users SET raw_seen_at = ? WHERE id = ? AND pass_hash = ?").run(Date.now(), now.id, now.pass_hash);
      if (hasVault(now.id)) return null;
    }
    return { id: now.id, username: now.username, role: now.role, scheme: now.kdf_scheme, provisional: !!now.provisional, checked: now.pass_hash };
  }
}

/** How the proof of a new password is derived: as the client says that sent one, or anew for a readable password — which the server has seen
 *  then. A readable one never becomes scheme 1 again: devices that know the account at scheme 2 would refuse to sign in. */
function derivation({ password, proof, salt, iterations }) {
  if (proof !== undefined) return { kdfSalt: salt, kdfIterations: iterations, rawSeenAt: null };
  if (String(password || "").length < PASSWORD_MIN) throw new Error(`Password: at least ${PASSWORD_MIN} characters`);
  return { kdfSalt: crypto.randomBytes(KDF.saltBytes).toString("base64url"), kdfIterations: KDF.iterations, rawSeenAt: Date.now() };
}
/** The stored form of a password, computed off the event loop: `password`, or `proof`, `salt`, `iterations` in the form resources.js has
 *  checked. Throws for a password that is too short. */
export async function newCredential({ password, proof, salt: kdfSalt, iterations }) {
  const from = derivation({ password, proof, salt: kdfSalt, iterations });
  const salt = crypto.randomBytes(16).toString("hex");
  const secret = proof ?? await proofOf(password, from.kdfSalt, from.kdfIterations);
  return { ...from, hash: (await hashPwAsync(secret, salt)).toString("hex"), salt };
}

/** The account's first proof, at the sign-in that still brought the readable password. The server derives it itself and compares: a
 *  client that computes wrongly must not lock anyone out. true = stored. Two at once: the second changes nothing. */
export async function upgradeSignIn(user, password, { salt: kdfSalt, iterations, proof }) {
  if (user.scheme !== KDF.legacy || !sameSecret(await proofOf(password, kdfSalt, iterations), String(proof))) return false;
  const p = { ...(await newCredential({ proof, salt: kdfSalt, iterations })), rawSeenAt: Date.now() };
  return db.prepare(`UPDATE users SET ${PASSWORD_COLUMNS} WHERE id = ? AND pass_hash = ?`).run(...passwordRow(p, user.provisional), user.id, user.checked).changes > 0;
}

/** An admin sets a password (`credential`: newCredential), `provisional` unless it is their own. It ends every session with its
 *  notifications, takes the standing copies away — otherwise the reset would hand out working sign-ins —, stops the connected machines and
 *  takes every permission on them back, and leaves the vault to the password from before or a device. */
export function resetPassword(userId, credential, { provisional = true } = {}) {
  transaction(db, () => {
    db.prepare(`UPDATE users SET ${PASSWORD_COLUMNS} WHERE id = ?`).run(...passwordRow(credential, provisional), userId);
    // A password change invalidates the user's existing sessions.
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM push_devices WHERE user_id = ?").run(userId);
    afterReset(userId);
  });
}

/** The user's own change, in one step: the password, the wrap that belongs to it (`wrap`, vault-store.js rewrapPassword; without one an
 *  existing wrap stays with the former password), all sessions with their notifications, and a new one for the caller (`session`: its
 *  token so far). Returns the new token, null when the checked password is no longer the current one. */
export function changePassword(user, credential, { wrap = null, client = null, deviceId = null, session = "" } = {}) {
  return transaction(db, () => {
    const changed = db.prepare(`UPDATE users SET ${PASSWORD_COLUMNS} WHERE id = ? AND pass_hash = ?`).run(...passwordRow(credential, false), user.id, user.checked).changes;
    if (!changed) return null;
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    if (wrap) rewrapPassword(user.id, { ...wrap, ...wrapProof(credential) });
    else markPasswordFormer(user.id);
    const token = createSession(user.id, { client, deviceId });
    db.prepare("DELETE FROM push_devices WHERE user_id = ? AND session IS NOT ?").run(user.id, hashToken(session));
    db.prepare("UPDATE push_devices SET session = ? WHERE user_id = ?").run(hashToken(token), user.id);
    return token;
  });
}
const wrapProof = (c) => ({ hash: c.hash, salt: c.salt, kdfSalt: c.kdfSalt, kdfIterations: c.kdfIterations });

/** What the vault has to know about the sign-in password: `needsNew` — the server had it in readable form, or an admin chose it. */
export function passwordState(userId) {
  const r = db.prepare("SELECT kdf_scheme, raw_seen_at, provisional, pass_hash, salt, kdf_salt, kdf_iterations FROM users WHERE id = ?").get(userId);
  if (!r) return null;
  return {
    needsNew: r.kdf_scheme === KDF.legacy || r.raw_seen_at !== null || !!r.provisional, provisional: !!r.provisional, checked: r.pass_hash,
    wrapProof: wrapProof({ hash: r.pass_hash, salt: r.salt, kdfSalt: r.kdf_salt, kdfIterations: r.kdf_iterations }),
  };
}

export function listUsers() {
  return db.prepare("SELECT id, username, role, created_at AS createdAt, locked_at AS lockedAt FROM users ORDER BY created_at")
    .all().map(({ lockedAt, ...u }) => ({ ...u, locked: Number(lockedAt) > 0 }));
}

// Also a LOCKED user (for the admin: a failed delete must be repeatable). Whoever wants to know whether the user may act asks
// isActive.
export function getUser(userId) {
  const r = db.prepare("SELECT id, username, role, created_at AS createdAt, locked_at AS lockedAt FROM users WHERE id = ?").get(userId);
  if (!r) return null;
  const { lockedAt, ...u } = r;
  return { ...u, locked: Number(lockedAt) > 0 };
}

// May this user do anything (session, start container, push)? No if they do not exist or are locked.
export function isActive(userId) {
  const u = getUser(userId);
  return !!u && !u.locked;
}

// Lock BEFORE the container is torn down — the sessions drop at once, with the notifications of their phones (an open request that has
// already passed authentication is then stopped by ensureBackend, see index.js). Idempotent; a second call does not change the timestamp.
export function lockUser(userId) {
  transaction(db, () => {
    db.prepare("UPDATE users SET locked_at = ? WHERE id = ? AND locked_at = 0").run(Date.now(), userId);
    db.prepare("DELETE FROM push_devices WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    machinesStopped(userId); // what runs on the user's machines ends, those away at their next contact
  });
}

// Lift the lock. Sessions do not come back — they dropped when locking; the user logs in again, and starts their machines again at the machine. After a failed delete ("delete
// incomplete") this is also the way back — but never for a row whose owner deleted their account (eraseRequested): that one only
// goes forward. true = unlocked.
export function unlockUser(userId) {
  return transaction(db, () => {
    if (db.prepare("SELECT 1 FROM users WHERE id = ? AND locked_at > 0 AND erase_requested_at = 0").get(userId)) machinesStopped(userId);
    return db.prepare("UPDATE users SET locked_at = 0 WHERE id = ? AND erase_requested_at = 0").run(userId).changes > 0;
  });
}

// The user deleted their own account: mark the row and lock it (sessions drop at once) in one step, before anything is torn down.
export function requestErase(userId) {
  db.prepare("UPDATE users SET erase_requested_at = ? WHERE id = ? AND erase_requested_at = 0").run(Date.now(), userId);
  lockUser(userId);
}

export function eraseRequested(userId) {
  return Number(db.prepare("SELECT erase_requested_at AS at FROM users WHERE id = ?").get(userId)?.at) > 0;
}

/** The marked rows whose erasure is still outstanding (gateway start, periodic tick). */
export function listEraseRequested() {
  return db.prepare("SELECT id FROM users WHERE erase_requested_at > 0 ORDER BY erase_requested_at").all().map((r) => r.id);
}

/** How many users besides this one stay — a row already marked for erasure does not count. */
export function countRemainingOthers(userId) {
  return db.prepare("SELECT COUNT(*) AS n FROM users WHERE id <> ? AND erase_requested_at = 0").get(userId).n;
}

// Change the role. Who the last active admin is, the route decides (resources.js lastAdmin) — only the row is written here.
// The session does not carry the role: getSession reads the user fresh per request, the new role applies at once.
export function setRole(userId, role) {
  if (!ROLES.includes(role)) throw new Error(`Role must be one of ${ROLES.join(", ")}`);
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
}

// ── Resources per user container ───────────────────────────────────────────────────────────────────────────────────────────
// Validation happens BEFORE writing (resources.js checkResources); only the rows are written here.
const resourcesFrom = (r) => (r ? { ramGiB: Number(r.ram_gib), cpuPrio: r.cpu_prio, cpuMax: r.cpu_max === null ? null : Number(r.cpu_max) } : null);

export function getResources(userId) {
  return resourcesFrom(db.prepare("SELECT ram_gib, cpu_prio, cpu_max FROM container_resources WHERE user_id = ?").get(userId));
}

// Both write ONLY for a user that exists — in the same statement, not in a check before. Otherwise a PUT whose target was
// deleted during the request would create an orphaned row (the route answered 200 with `null`); deleteUser never removes it,
// and a later user with the same name gets a new id — the row would stay forever. true = written (for setResources also:
// overwritten).
export function setResources(userId, { ramGiB, cpuPrio, cpuMax }, ofUserId = null) {
  return db.prepare(`INSERT INTO container_resources (user_id, ram_gib, cpu_prio, cpu_max, changed_at, changed_of)
              SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
              ON CONFLICT(user_id) DO UPDATE SET ram_gib = excluded.ram_gib, cpu_prio = excluded.cpu_prio, cpu_max = excluded.cpu_max,
                changed_at = excluded.changed_at, changed_of = excluded.changed_of`)
    .run(userId, ramGiB, cpuPrio, cpuMax ?? null, Date.now(), ofUserId ?? null, userId).changes > 0;
}

// Only if there is no row yet (initial fill): an admin who saves between gateway start and the end of the initial fill is not
// overwritten. And only for a user that still exists (the initial fill asks docker per user — a delete in that time would
// otherwise leave an orphaned row). true = written.
export function supplementResources(userId, { ramGiB, cpuPrio, cpuMax }) {
  return db.prepare(`INSERT INTO container_resources (user_id, ram_gib, cpu_prio, cpu_max, changed_at, changed_of)
                     SELECT ?, ?, ?, ?, ?, NULL WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
                     ON CONFLICT(user_id) DO NOTHING`).run(userId, ramGiB, cpuPrio, cpuMax ?? null, Date.now(), userId).changes > 0;
}

// Only rows of existing users — an orphaned row would otherwise count in the sum of allocated limits and in resources-desired.json.
export function listResources() {
  return db.prepare(`SELECT r.user_id, r.ram_gib, r.cpu_prio, r.cpu_max FROM container_resources r JOIN users u ON u.id = r.user_id
                     ORDER BY u.created_at`).all().map((r) => ({ userId: r.user_id, ...resourcesFrom(r) }));
}

export function deleteUser(userId) {
  // The proof hangs on the name: a user later created with the same name does not inherit it.
  db.prepare("DELETE FROM login_proven WHERE name = (SELECT username FROM users WHERE id = ?)").run(userId);
  db.prepare("DELETE FROM container_resources WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM schedule_termine WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM push_cursors WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM push_devices WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM public_links WHERE user_id = ?").run(userId);
  deleteVault(userId);
  forgetMachinesOf(userId);
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
}

/** `session`: the token of the session that registers this phone. */
export function upsertPushDevice(userId, { installationId, token, environment, locale = "en", session = null }) {
  const now = Date.now();
  // Logging in to another account transfers this app installation atomically to the new owner, so a failed logout can never
  // cause notifications of the old account.
  db.prepare("DELETE FROM push_devices WHERE token = ? AND environment = ? AND (user_id <> ? OR installation_id <> ?)")
    .run(token, environment, userId, installationId);
  db.prepare(`
    INSERT INTO push_devices (installation_id, user_id, token, environment, locale, created_at, last_seen, session)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, installation_id) DO UPDATE SET
      token = excluded.token,
      environment = excluded.environment,
      locale = excluded.locale,
      last_seen = excluded.last_seen,
      session = excluded.session
  `).run(installationId, userId, token, environment, locale, now, now, session && hashToken(session));
  return { installationId, environment };
}

export function removePushDevice(userId, installationId) {
  return db.prepare("DELETE FROM push_devices WHERE user_id = ? AND installation_id = ?")
    .run(userId, installationId).changes > 0;
}

export function removePushToken(userId, token, environment) {
  db.prepare("DELETE FROM push_devices WHERE user_id = ? AND token = ? AND environment = ?")
    .run(userId, token, environment);
}

export function listPushDevices(userId) {
  return db.prepare(`
    SELECT installation_id AS installationId, token, environment, locale, last_seen AS lastSeen,
           created_at AS createdAt, last_status AS lastStatus, last_reason AS lastReason, last_push_at AS lastPushAt
    FROM push_devices WHERE user_id = ? ORDER BY last_seen DESC
  `).all(userId);
}

// What APNs last said about this device. Without these three columns a silent push cannot be told from a switched-off one — the
// answer would only land in console.error, a place a user cannot reach.
export function notePushResult(userId, token, environment, { status = 0, reason = "" } = {}) {
  db.prepare(`UPDATE push_devices SET last_status = ?, last_reason = ?, last_push_at = ?
              WHERE user_id = ? AND token = ? AND environment = ?`)
    .run(Number(status) || 0, String(reason || "").slice(0, 200), Date.now(), userId, token, environment);
}

export function getPushCursor(userId) {
  const row = db.prepare("SELECT notice_id AS noticeId FROM push_cursors WHERE user_id = ?").get(userId);
  return row ? Number(row.noticeId) : null;
}

export function setPushCursor(userId, noticeId) {
  db.prepare(`
    INSERT INTO push_cursors (user_id, notice_id) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET notice_id = MAX(push_cursors.notice_id, excluded.notice_id)
  `).run(userId, Number(noticeId) || 0);
}

// Explicitly RESET the cursor — the only place allowed past the MAX clamp above. The clamp protects normal delivery from a
// late catch-up turning back the live stream's position; but it also makes the cursor blind to an event sequence that restarted
// in the backend (e.g. notices 1..53 against cursor 192). Without this second path the reconciliation in push.js would be a
// no-op.
export function resetPushCursor(userId, noticeId) {
  db.prepare(`
    INSERT INTO push_cursors (user_id, notice_id) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET notice_id = excluded.notice_id
  `).run(userId, Number(noticeId) || 0);
}

/** `readable`: opened with the readable password by a client that offered no proof. */
export function createSession(userId, { client = null, deviceId = null, readable = false } = {}) {
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, last_seen, client, device_id, readable) VALUES (?,?,?,?,?,?,?)")
    .run(hashToken(token), userId, now, now, client, deviceId, readable ? 1 : 0);
  return token;
}

/** `client`: what the request says about its app (`X-Cbase-Client`) — kept with the session when it is another one than before; how the app
 *  from before signed in says nothing about it. */
export function getSession(token, client = null) {
  if (!token) return null;
  const row = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(hashToken(token));
  if (!row) return null;
  const now = Date.now();
  if (now - row.last_seen > SESSION_TTL_MS) {
    endSession(row.token_hash);
    return null;
  }
  // Write last_seen throttled (at most once a minute) — SSE/polling must not flood the DB.
  if (now - row.last_seen > 60_000 || (client && client !== row.client)) {
    const other = client && client !== row.client;
    db.prepare("UPDATE sessions SET last_seen = ?, client = ?, readable = ? WHERE token_hash = ?").run(now, other ? client : row.client, other ? null : row.readable, row.token_hash);
  }
  const user = getUser(row.user_id);
  return user && !user.locked ? { user, deviceId: row.device_id ?? null } : null;
}

/** What another row may remember of a session, and whether the session behind such a mark still stands for this user. */
export const sessionMark = (token) => hashToken(token);
export const sessionStands = (mark, userId) => !!db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = ? AND last_seen >= ?").get(mark, userId, Date.now() - SESSION_TTL_MS);

/** The cookie carries its own end (thirty days), the session one that moves with its use: once a day the cookie is given out anew.
 *  true = now, and it is noted; false as well for a session that is no longer there. After getSession, which ends what has run out. */
export function cookieDue(token) {
  const now = Date.now();
  return db.prepare("UPDATE sessions SET cookie_at = ? WHERE token_hash = ? AND COALESCE(cookie_at, created_at) <= ?").run(now, hashToken(token), now - 24 * 60 * 60 * 1000).changes > 0;
}

/** This session belongs to that device from now on. */
export function bindSession(token, deviceId) {
  db.prepare("UPDATE sessions SET device_id = ? WHERE token_hash = ?").run(deviceId, hashToken(token));
}
/** The sessions of a device that was taken out, and its notifications — not the caller's own (`except`). A phone whose session is long over
 *  is found by its installation, or by having no session at all. */
export function deleteDeviceSessions(userId, deviceId, except = "") {
  return transaction(db, () => {
    const own = hashToken(except);
    const { changes } = db.prepare("DELETE FROM sessions WHERE user_id = ? AND device_id = ? AND token_hash <> ?").run(userId, deviceId, own);
    db.prepare(`DELETE FROM push_devices WHERE user_id = ? AND session IS NOT ?
                AND (installation_id = ? OR (session IS NOT NULL AND session NOT IN (SELECT token_hash FROM sessions)))`).run(userId, own, deviceId);
    return Number(changes);
  });
}
/** The apps on this account's sessions: `[{ client, readable, lastSeen }]`. `client` null: it does not name itself. */
export function sessionClients(userId) {
  return db.prepare("SELECT client, MAX(COALESCE(readable, 0)) AS readable, MAX(last_seen) AS lastSeen FROM sessions WHERE user_id = ? AND last_seen > ? GROUP BY client ORDER BY lastSeen DESC")
    .all(userId, Date.now() - SESSION_TTL_MS);
}

export function deleteSession(token) {
  if (token) endSession(hashToken(token));
}
/** A session ends and takes the notifications of the phone along that registered with it. */
const endSession = (hash) => transaction(db, () => {
  db.prepare("DELETE FROM push_devices WHERE session = ?").run(hash);
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash);
});
/** The sessions that ran out without being used again: a phone that was put away goes on showing notifications otherwise. */
export function sweepSessions(now = Date.now()) {
  for (const { token_hash: hash } of db.prepare("SELECT token_hash FROM sessions WHERE last_seen < ?").all(now - SESSION_TTL_MS)) endSession(hash);
  // What a lock left behind before it took the phones along. Without a session at all: registered by a version from before 0.16.
  db.exec("DELETE FROM push_devices WHERE session IS NOT NULL AND session NOT IN (SELECT token_hash FROM sessions)");
}

// ── Public file links (public-links.js) ──
export const publicLinkStore = {
  create(row) {
    db.prepare("INSERT INTO public_links (id, token, user_id, source, name, created_at, expires_at, pass_hash, pass_salt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(row.id, row.token, row.user_id, row.source, row.name, row.created_at, row.expires_at, row.pass_hash ?? null, row.pass_salt ?? null);
  },
  list(userId) {
    return db.prepare("SELECT * FROM public_links WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  },
  byToken(token) {
    return db.prepare("SELECT * FROM public_links WHERE token = ?").get(token) ?? null;
  },
  /** Sets the link's password (`{ hash, salt }`) or takes it away (null). */
  setPassword(userId, id, password) {
    return db.prepare("UPDATE public_links SET pass_hash = ?, pass_salt = ? WHERE user_id = ? AND id = ?")
      .run(password?.hash ?? null, password?.salt ?? null, userId, id).changes > 0;
  },
  remove(userId, id) {
    return db.prepare("DELETE FROM public_links WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
  },
  /** Expired rows go (called now and then; an expired link is dead before that anyway). */
  prune(now) {
    db.prepare("DELETE FROM public_links WHERE expires_at IS NOT NULL AND expires_at <= ?").run(now);
  },
};
