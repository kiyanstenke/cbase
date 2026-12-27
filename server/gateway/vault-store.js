// The rows of the password vaults, in the gateway's own database (users.js opens it and hands over the handle). What is readable here
// and what is not: websites, user names, scopes, the three `has_*` flags, times and the log are; every value is a ciphertext the
// gateway has no key for — except the standing copies and the password wraps, which are sealed with the server's key file
// (vault-key.js). Every row carries the user, every query asks for it: a foreign id is "not found", never "not allowed".
// Nothing here waits: a call is one step for everyone else in the process, a change of several rows is one transaction.
import crypto from "node:crypto";
import { LIMITS, OUTCOMES_OPEN } from "./vault-contract.js";

let db;

/** Runs `fn` as one transaction; a throw takes everything back. */
export function transaction(handle, fn) {
  handle.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    handle.exec("COMMIT");
    return result;
  } catch (e) {
    try { handle.exec("ROLLBACK"); } catch { /* SQLite has already ended it */ }
    throw e;
  }
}
const atOnce = (fn) => transaction(db, fn);

export function initVaultStore(handle) {
  db = handle;
  // A deleted value is overwritten, not only unlinked: switching a standing permission off has to take the copy out of the file.
  // (It does not reach older backups.)
  db.exec("PRAGMA secure_delete = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS vaults (
      user_id TEXT PRIMARY KEY,
      epoch TEXT NOT NULL,
      key_gen INTEGER NOT NULL,
      auth_hash TEXT NOT NULL,
      revision INTEGER NOT NULL,
      pruned_revision INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      changed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vault_wraps (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      kind TEXT NOT NULL,
      key_gen INTEGER NOT NULL,
      wrap TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_used_at INTEGER,
      state TEXT,
      key_id TEXT,
      kdf_salt TEXT,
      kdf_iterations INTEGER,
      proof_hash TEXT,
      proof_salt TEXT,
      credential_id TEXT,
      prf_salt TEXT,
      rp_id TEXT,
      device_id TEXT,
      platform TEXT,
      PRIMARY KEY (user_id, id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_vault_password_wrap ON vault_wraps(user_id) WHERE kind = 'password';
    CREATE TABLE IF NOT EXISTS vault_entries (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      rev INTEGER NOT NULL,
      access_rev INTEGER NOT NULL DEFAULT 1,
      key_gen INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      sites TEXT NOT NULL,
      username TEXT NOT NULL,
      has_password INTEGER NOT NULL,
      has_totp INTEGER NOT NULL,
      has_note INTEGER NOT NULL,
      domains TEXT NOT NULL DEFAULT '[]',
      rejected_at INTEGER,
      rejected_purpose TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      cipher TEXT NOT NULL, -- last: whoever does not ask for it does not read past it
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_vault_entries_revision ON vault_entries(user_id, revision);
    CREATE TABLE IF NOT EXISTS vault_scopes (
      user_id TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      scope_id TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (user_id, entry_id, kind, scope_id)
    );
    CREATE TABLE IF NOT EXISTS vault_standing (
      user_id TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      entry_rev INTEGER NOT NULL,
      key_id TEXT NOT NULL,
      sealed TEXT NOT NULL,
      with_totp INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, entry_id)
    );
    CREATE TABLE IF NOT EXISTS vault_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      entry_id TEXT,
      entry_rev INTEGER,
      site TEXT,
      username TEXT,
      chat_id TEXT,
      agent_id TEXT,
      device TEXT,
      purpose TEXT,
      standing INTEGER NOT NULL DEFAULT 0,
      request_id TEXT,
      grant_id TEXT,
      outcome TEXT,
      count INTEGER
    );
    CREATE TABLE IF NOT EXISTS vault_never (
      user_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, origin)
    );
    -- Beside the entries and no field of theirs: an app from before writes an entry back with the fields it knows, a new one would be gone without a word.
    CREATE TABLE IF NOT EXISTS vault_aside (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      kind TEXT NOT NULL,
      entry_id TEXT,
      origin TEXT NOT NULL,
      username TEXT NOT NULL,
      key_gen INTEGER NOT NULL,
      cipher TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_vault_log_user ON vault_log(user_id, id);
    CREATE INDEX IF NOT EXISTS idx_vault_log_request ON vault_log(user_id, request_id) WHERE request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_vault_log_grant ON vault_log(user_id, grant_id) WHERE grant_id IS NOT NULL;
  `);
  try { db.exec("ALTER TABLE vault_entries ADD COLUMN rejected_purpose TEXT"); } catch { /* column already exists */ }
  // An older gateway knows none of these tables: a user it deleted leaves everything here.
  for (const table of TABLES) db.exec(`DELETE FROM ${table} WHERE user_id NOT IN (SELECT id FROM users)`);
}
const TABLES = ["vault_never", "vault_aside", "vault_standing", "vault_scopes", "vault_entries", "vault_wraps", "vault_log", "vaults"];

export const hasVault = (userId) => !!db.prepare("SELECT 1 FROM vaults WHERE user_id = ?").get(userId);

export const vaultOf = (userId) => db.prepare("SELECT * FROM vaults WHERE user_id = ?").get(userId) ?? null;
export const passwordWrap = (userId) => db.prepare("SELECT * FROM vault_wraps WHERE user_id = ? AND kind = 'password'").get(userId) ?? null;
/** The ids of the server keys anything is sealed with (vault-key.js: a file that opens none of it is the wrong one). */
export const sealedKeyIds = () => db.prepare("SELECT key_id AS id FROM vault_standing UNION SELECT key_id FROM vault_wraps WHERE key_id IS NOT NULL").all().map((r) => r.id);

// ── What the sign-in calls (users.js), inside ITS transaction ────────────────────────────────────────────────────────────────
/** The vault key wrapped with the current password, in place of the wrap from before. `hash` and `salt`: the stored form of the proof
 *  that will fetch it. */
export function rewrapPassword(userId, { id, keyGen, wrap, keyId, hash, salt, kdfSalt, kdfIterations }, now = Date.now()) {
  db.prepare("DELETE FROM vault_wraps WHERE user_id = ? AND kind = 'password'").run(userId);
  db.prepare(`INSERT INTO vault_wraps (user_id, id, kind, key_gen, wrap, created_at, state, key_id, kdf_salt, kdf_iterations, proof_hash, proof_salt)
              VALUES (?, ?, 'password', ?, ?, ?, 'current', ?, ?, ?, ?, ?)`)
    .run(userId, id, keyGen, wrap, now, keyId, kdfSalt, kdfIterations, hash, salt);
}
/** The sign-in password is another one now, the wrap still belongs to the one from before (it carries its own salt and proof). */
export function markPasswordFormer(userId) {
  db.prepare("UPDATE vault_wraps SET state = 'former' WHERE user_id = ? AND kind = 'password'").run(userId);
}
/** All standing copies of a user. The devices learn of it with their next read. */
export function dropStanding(userId, now = Date.now()) {
  if (hasStanding(userId)) db.prepare("UPDATE vault_entries SET access_rev = access_rev + 1, revision = ? WHERE user_id = ? AND id IN (SELECT entry_id FROM vault_standing WHERE user_id = ?)").run(bump(userId, now), userId, userId);
  return Number(db.prepare("DELETE FROM vault_standing WHERE user_id = ?").run(userId).changes);
}
/** The standing permissions of these users, each as if it had been switched off: also in their log. */
export function endStanding(userIds, now = Date.now()) {
  for (const userId of userIds) {
    const rows = db.prepare("SELECT e.id, e.sites, e.username FROM vault_standing s JOIN vault_entries e ON e.user_id = s.user_id AND e.id = s.entry_id WHERE s.user_id = ? ORDER BY e.id").all(userId);
    for (const e of rows) logRow(userId, "standing-off", { at: now, entryId: e.id, site: JSON.parse(e.sites)[0] ?? null, username: e.username });
    dropStanding(userId, now);
  }
}
/** The server keys `keyIds` are lost for good (vault-recovery.js): what only they open goes, so that a new key can take their place. */
export function giveUpKeys(keyIds, now = Date.now()) {
  const lost = JSON.stringify(keyIds), sealed = "key_id IN (SELECT value FROM json_each(?))";
  atOnce(() => {
    endStanding(db.prepare(`SELECT DISTINCT user_id AS id FROM vault_standing WHERE ${sealed}`).all(lost).map((r) => r.id), now);
    db.prepare(`DELETE FROM vault_wraps WHERE ${sealed}`).run(lost);
  });
}
/** The database is an older one that was put back (users.js afterRestore, in ITS transaction): every device fetches its vault as a whole, and a
 *  permission that was switched off since does not come back. */
export function vaultsRestored(now = Date.now()) {
  endStanding(db.prepare("SELECT DISTINCT user_id AS id FROM vault_standing").all().map((r) => r.id), now);
  db.exec("UPDATE vaults SET revision = revision + 1000000, pruned_revision = revision + 1000000");
}
export function deleteVault(userId) {
  for (const table of TABLES) db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
}

// ── Log ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const DAY = 24 * 3600_000;
export function logRow(userId, kind, { at = Date.now(), entryId = null, entryRev = null, site = null, username = null, chatId = null, agentId = null, device = null, purpose = null, standing = false, requestId = null, grantId = null, outcome = null, count = null } = {}) {
  db.prepare(`INSERT INTO vault_log (user_id, at, kind, entry_id, entry_rev, site, username, chat_id, agent_id, device, purpose, standing, request_id, grant_id, outcome, count)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, at, kind, entryId, entryRev, site, username, chatId, agentId, device, purpose, standing ? 1 : 0, requestId, grantId, outcome, count);
  // The uses of the last day stay whatever comes after them: they are what the caps count.
  db.prepare(`DELETE FROM vault_log WHERE user_id = ? AND NOT (standing = 1 AND at > ?)
              AND id <= (SELECT id FROM vault_log WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${LIMITS.logRows})`).run(userId, at - DAY, userId);
}
const LOG_VIEW = "id, at, kind, entry_id AS entryId, site, username, chat_id AS chatId, agent_id AS agentId, device, purpose, standing, request_id AS requestId, grant_id AS grantId, outcome, count";
/** Newest first; `before`: the id to go on from. */
export function readLog(userId, { before = Number.MAX_SAFE_INTEGER, limit = 100 } = {}) {
  return db.prepare(`SELECT ${LOG_VIEW} FROM vault_log WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT ?`).all(userId, before, limit)
    .map((r) => ({ ...r, standing: !!r.standing }));
}
/** Old rows go, and tombstones; a device that was away longer gets everything (`pruned_revision`). A fill the backend never reported
 *  on is over after a day. */
export function sweepVaults(now = Date.now()) {
  atOnce(() => {
    db.prepare("DELETE FROM vault_log WHERE at < ?").run(now - LIMITS.logDays * DAY);
    db.prepare("UPDATE vault_log SET outcome = 'unknown' WHERE outcome = 'sent' AND at < ?").run(now - LIMITS.outcomeHours * 3600_000);
    const old = "deleted_at IS NOT NULL AND deleted_at < ?";
    db.prepare(`UPDATE vaults SET pruned_revision = MAX(pruned_revision, COALESCE((SELECT MAX(revision) FROM vault_entries e WHERE e.user_id = vaults.user_id AND ${old}), 0))`)
      .run(now - LIMITS.tombstoneDays * DAY);
    db.prepare(`DELETE FROM vault_entries WHERE ${old}`).run(now - LIMITS.tombstoneDays * DAY);
    for (const [kind, days] of Object.entries(ASIDE_DAYS)) db.prepare("DELETE FROM vault_aside WHERE kind = ? AND created_at <= ?").run(kind, now - days * DAY);
  });
}

// ── The vault and its wraps ──────────────────────────────────────────────────────────────────────────────────────────────────
// A refusal of the store: a code of the contract, with what belongs to it.
const no = (code, more = {}) => ({ code, ...more });
const bump = (userId, now) => Number(db.prepare("UPDATE vaults SET revision = revision + 1, changed_at = ? WHERE user_id = ? RETURNING revision").get(now, userId).revision);

/** `wrap` and `proof` as in rewrapPassword. */
export function createVault(userId, { authHash, wrap, proof }, now = Date.now()) {
  return atOnce(() => {
    if (hasVault(userId)) return no("VAULT_EXISTS");
    const epoch = crypto.randomUUID(); // of this vault: one set up later for the same user starts at the same revision and key generation
    db.prepare("INSERT INTO vaults (user_id, epoch, key_gen, auth_hash, revision, created_at, changed_at) VALUES (?, ?, 1, ?, 1, ?, ?)").run(userId, epoch, authHash, now, now);
    rewrapPassword(userId, { ...wrap, ...proof }, now);
    logRow(userId, "created", { at: now });
    return { epoch, revision: 1 };
  });
}
export function removeVault(userId) { return atOnce(() => { deleteVault(userId); return {}; }); }
export function rewrap(userId, { wrap, proof }, now = Date.now()) {
  return atOnce(() => {
    rewrapPassword(userId, { ...wrap, ...proof }, now);
    logRow(userId, "rewrapped", { at: now });
    return {};
  });
}

const wrapView = (r) => ({
  id: r.id, kind: r.kind, keyGen: r.key_gen, cipher: r.wrap, label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at,
  ...(r.kind === "device" ? { deviceId: r.device_id, platform: r.platform } : { credentialId: r.credential_id, prfSalt: r.prf_salt, rpId: r.rp_id }),
});
/** Devices and passkeys — the password wrap is not among them (vault-wraps.js). */
export const listWraps = (userId) => db.prepare("SELECT * FROM vault_wraps WHERE user_id = ? AND kind <> 'password' ORDER BY created_at, id").all(userId).map(wrapView);
export const wrapOf = (userId, id) => db.prepare("SELECT * FROM vault_wraps WHERE user_id = ? AND id = ? AND kind <> 'password'").get(userId, id) ?? null;
export const deviceLabel = (userId, deviceId) => (deviceId ? db.prepare("SELECT label FROM vault_wraps WHERE user_id = ? AND device_id = ?").get(userId, deviceId)?.label ?? null : null);

/** A device that enrols again (new Face ID, reinstalled app) replaces its own wrap. */
export function addWrap(userId, w, now = Date.now()) {
  return atOnce(() => {
    if (w.keyGen !== vaultOf(userId).key_gen) return no("KEY_GEN");
    const own = w.kind === "device" ? db.prepare("SELECT id FROM vault_wraps WHERE user_id = ? AND kind = 'device' AND device_id = ?").get(userId, w.deviceId)?.id ?? null : null;
    const others = db.prepare("SELECT id FROM vault_wraps WHERE user_id = ? AND id <> ?").all(userId, own ?? "");
    if (others.some((o) => o.id === w.id)) return no("REV");
    if (others.length >= LIMITS.wraps) return no("FULL");
    if (own) db.prepare("DELETE FROM vault_wraps WHERE user_id = ? AND id = ?").run(userId, own);
    db.prepare(`INSERT INTO vault_wraps (user_id, id, kind, key_gen, wrap, label, created_at, last_used_at, credential_id, prf_salt, rp_id, device_id, platform)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId, w.id, w.kind, w.keyGen, w.cipher, w.label, now, now, w.credentialId ?? null, w.prfSalt ?? null, w.rpId ?? null, w.deviceId ?? null, w.platform ?? null);
    logRow(userId, "wrap-added", { at: now, device: w.label });
    return {};
  });
}
export function usedWrap(userId, id, now = Date.now()) {
  db.prepare("UPDATE vault_wraps SET last_used_at = ? WHERE user_id = ? AND id = ?").run(now, userId, id);
  return {};
}
export function removeWrap(userId, id, now = Date.now()) {
  return atOnce(() => {
    const row = wrapOf(userId, id);
    if (!row) return no("NOT_FOUND");
    db.prepare("DELETE FROM vault_wraps WHERE user_id = ? AND id = ?").run(userId, id);
    logRow(userId, "wrap-removed", { at: now, device: row.label });
    return { deviceId: row.device_id };
  });
}

// ── Entries ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const rowOf = (userId, id) => db.prepare("SELECT * FROM vault_entries WHERE user_id = ? AND id = ?").get(userId, id) ?? null;
/** The standing copy as it counts: only the one of the current revision. */
export function standingOf(userId, id) {
  return db.prepare(`SELECT s.* FROM vault_standing s JOIN vault_entries e ON e.user_id = s.user_id AND e.id = s.entry_id AND e.rev = s.entry_rev AND e.deleted_at IS NULL
                     WHERE s.user_id = ? AND s.entry_id = ?`).get(userId, id) ?? null;
}
export const hasStanding = (userId) => !!db.prepare("SELECT 1 FROM vault_standing WHERE user_id = ? LIMIT 1").get(userId);
// The rows as the clients see them. Scopes and standing copies are read once for the whole list.
function views(userId, rows) {
  if (!rows.length) return [];
  const one = rows.length === 1 ? rows[0].id : null;
  const joined = (sql) => (one ? db.prepare(`${sql} AND entry_id = ?`).all(userId, one) : db.prepare(sql).all(userId));
  const scopes = new Map();
  for (const s of joined("SELECT entry_id, kind, scope_id FROM vault_scopes WHERE user_id = ?")) scopes.set(s.entry_id, [...(scopes.get(s.entry_id) ?? []), { kind: s.kind, id: s.scope_id }]);
  const standing = new Map(joined("SELECT entry_id, entry_rev, with_totp FROM vault_standing WHERE user_id = ?").map((s) => [s.entry_id, s]));
  return rows.map((r) => {
    if (r.deleted_at) return { id: r.id, rev: r.rev, deleted: true };
    const copy = standing.get(r.id)?.entry_rev === r.rev ? standing.get(r.id) : null;
    return {
      id: r.id, rev: r.rev, accessRev: r.access_rev, keyGen: r.key_gen, sites: JSON.parse(r.sites), username: r.username, hasPassword: !!r.has_password, hasTotp: !!r.has_totp, hasNote: !!r.has_note,
      cipher: r.cipher, scopes: scopes.get(r.id) ?? [], domains: JSON.parse(r.domains), standing: !!copy, standingTotp: !!copy?.with_totp,
      rejectedAt: r.rejected_at, rejectedPurpose: r.rejected_at ? r.rejected_purpose : null, createdAt: r.created_at, updatedAt: r.updated_at,
    };
  });
}
const view = (r) => views(r.user_id, [r])[0];
/** The entry as the clients see it, null for a foreign, unknown or deleted one. */
export function entryOf(userId, id) { const r = rowOf(userId, id); return r && !r.deleted_at ? view(r) : null; }
const liveEntries = (userId) => views(userId, db.prepare("SELECT * FROM vault_entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, id").all(userId));

/** What has this website (an exact origin), without the ciphertexts: a container may ask often, and a large vault is megabytes. */
export const entriesFor = (userId, origin) => views(userId, db.prepare(`SELECT user_id, id, rev, access_rev, key_gen, revision, sites, username, has_password, has_totp, has_note, domains, rejected_at, rejected_purpose,
    created_at, updated_at, deleted_at FROM vault_entries WHERE user_id = ? AND deleted_at IS NULL AND instr(sites, ?) > 0 ORDER BY created_at, id`).all(userId, JSON.stringify(origin)));

/** The websites whose logins are allowed for a project: `[{ projectId, names }]`, hosts, in a fixed order. An entry that is allowed for the workspace too counts for the project all the same; one that
 *  is only allowed there, or everywhere, does not. */
export function ownedNames(userId) {
  const names = new Map();
  const rows = db.prepare(`SELECT s.scope_id AS projectId, e.sites, e.domains FROM vault_scopes s JOIN vault_entries e ON e.user_id = s.user_id AND e.id = s.entry_id
    WHERE s.user_id = ? AND s.kind = 'project' AND e.deleted_at IS NULL ORDER BY s.scope_id, e.created_at, e.id`).all(userId);
  for (const { projectId, sites, domains } of rows) {
    if (!names.has(projectId)) names.set(projectId, new Set());
    for (const name of [...JSON.parse(sites).map((s) => new URL(s).hostname), ...JSON.parse(domains)]) names.get(projectId).add(name);
  }
  return [...names].map(([projectId, all]) => ({ projectId, names: [...all].sort() }));
}

/** What changed after `since`: `{ full, entries }`. `full` = the list is the whole state, whatever the device held before: at the first
 *  call, when `since` is from another vault (`epoch`), when tombstones it never saw are gone, and when the server is older than the
 *  device (a restored backup). */
export function changesSince(userId, since, epoch) {
  const vault = vaultOf(userId);
  const full = !since || epoch !== vault.epoch || since < vault.pruned_revision || since > vault.revision;
  if (full) return { full, entries: liveEntries(userId) };
  return { full, entries: views(userId, db.prepare("SELECT * FROM vault_entries WHERE user_id = ? AND revision > ? ORDER BY revision, id").all(userId, since)) };
}

function writeScopes(userId, id, scopes) {
  db.prepare("DELETE FROM vault_scopes WHERE user_id = ? AND entry_id = ?").run(userId, id);
  for (const s of scopes) db.prepare("INSERT INTO vault_scopes (user_id, entry_id, kind, scope_id) VALUES (?, ?, ?, ?)").run(userId, id, s.kind, s.id);
}
function writeStanding(userId, id, rev, standing, now) {
  db.prepare("DELETE FROM vault_standing WHERE user_id = ? AND entry_id = ?").run(userId, id);
  if (standing) db.prepare("INSERT INTO vault_standing (user_id, entry_id, entry_rev, key_id, sealed, with_totp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(userId, id, rev, standing.keyId, standing.sealed, standing.withTotp ? 1 : 0, now);
}

/** Who may use the entry, as one text: its places and what of it is given without asking. */
function accessOf(userId, id) {
  const scopes = db.prepare("SELECT kind, scope_id FROM vault_scopes WHERE user_id = ? AND entry_id = ? ORDER BY kind, scope_id").all(userId, id);
  return JSON.stringify([scopes.map((s) => [s.kind, s.scope_id]), standingOf(userId, id)?.with_totp ?? null]);
}
/** Runs `change`; if somebody else may use the entry afterwards, or somebody less, `access_rev` moves on. Every change of a place or of a
 *  standing permission goes through here (dropStanding takes them away for all entries at once). */
function countingAccess(userId, id, change) {
  const before = accessOf(userId, id);
  change();
  if (accessOf(userId, id) !== before) db.prepare("UPDATE vault_entries SET access_rev = access_rev + 1 WHERE user_id = ? AND id = ?").run(userId, id);
}

// One entry; `rev` names the revision it replaces (0 = new), the row gets the next one. `standing`: the sealed copy of the NEW revision —
// without it a permission from before ends, its copy would be the old password. The write brings all places and the permission along, so it
// also names the `accessRev` it saw them with: otherwise a device with an old list would give back what another one has just taken away.
function put(userId, vault, revision, { id, rev, accessRev, keyGen, sites, username, hasPassword, hasTotp, hasNote, cipher, scopes, standing = null }, now) {
  if (keyGen !== vault.key_gen) return no("KEY_GEN");
  const row = rowOf(userId, id);
  if (rev > 0 && !row) return no("NOT_FOUND");
  if (row && (row.deleted_at || row.rev !== rev || row.access_rev !== accessRev)) return no("REV", { current: view(row) });
  if (!row) {
    db.prepare(`INSERT INTO vault_entries (user_id, id, rev, key_gen, revision, sites, username, has_password, has_totp, has_note, cipher, created_at, updated_at)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, id, keyGen, revision, JSON.stringify(sites), username, +hasPassword, +hasTotp, +hasNote, cipher, now, now);
  }
  const write = () => {
    // A person changed the entry: a password the website refused is behind us.
    if (row) db.prepare(`UPDATE vault_entries SET rev = rev + 1, key_gen = ?, revision = ?, sites = ?, username = ?, has_password = ?, has_totp = ?, has_note = ?, cipher = ?,
                  rejected_at = NULL, rejected_purpose = NULL, updated_at = ? WHERE user_id = ? AND id = ?`).run(keyGen, revision, JSON.stringify(sites), username, +hasPassword, +hasTotp, +hasNote, cipher, now, userId, id);
    writeScopes(userId, id, scopes);
    writeStanding(userId, id, rev + 1, standing, now);
  };
  if (row) countingAccess(userId, id, write); else write();
  return {};
}
const full = (userId) => {
  const { n, size } = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(cipher)), 0) AS size FROM vault_entries WHERE user_id = ? AND deleted_at IS NULL").get(userId);
  return n > LIMITS.entries || size > LIMITS.totalCipher;
};
/** Writes all of `entries` or none. The refusal of one names it (`id`). */
export function putEntries(userId, entries, kind, now = Date.now()) {
  // A refusal in the middle has to take back what came before it, so it leaves the transaction as a throw.
  const stop = (refusal) => Object.assign(new Error("refused"), { refusal });
  try {
    return atOnce(() => {
      const revision = bump(userId, now), vault = vaultOf(userId);
      for (const e of entries) {
        const r = put(userId, vault, revision, e, now);
        if (r.code) throw stop({ ...r, id: e.id });
      }
      if (full(userId)) throw stop(no("FULL"));
      if (kind === "imported") logRow(userId, kind, { at: now, count: entries.length });
      else for (const e of entries) logRow(userId, e.rev ? "entry-changed" : "entry-added", { at: now, entryId: e.id, site: e.sites[0], username: e.username });
      return { revision, entries: entries.map((e) => entryOf(userId, e.id)) };
    });
  } catch (e) {
    if (e?.refusal) return e.refusal;
    throw e;
  }
}
/** What stays is the row without content, so that the other devices learn of it. */
export function deleteEntry(userId, id, rev, now = Date.now()) {
  return atOnce(() => {
    const row = rowOf(userId, id);
    if (!row || row.deleted_at) return no("NOT_FOUND");
    if (row.rev !== rev) return no("REV", { current: view(row) });
    const revision = bump(userId, now);
    db.prepare("UPDATE vault_entries SET rev = rev + 1, revision = ?, sites = '[]', username = '', cipher = '', domains = '[]', has_password = 0, has_totp = 0, has_note = 0, deleted_at = ? WHERE user_id = ? AND id = ?")
      .run(revision, now, userId, id);
    writeScopes(userId, id, []);
    writeStanding(userId, id, 0, null, now);
    // What the entry had before goes with it. A suggestion stays: the website may have taken it, and then nobody else knows it.
    db.prepare("DELETE FROM vault_aside WHERE user_id = ? AND entry_id = ? AND kind = 'former'").run(userId, id);
    logRow(userId, "entry-deleted", { at: now, entryId: id, site: JSON.parse(row.sites)[0] ?? null, username: row.username });
    return { revision };
  });
}

// A change of what stands beside the ciphertext: the entry keeps its revision (the ciphertext is bound to it), the vault moves on.
function beside(userId, id, kind, change, now) {
  return atOnce(() => {
    const row = rowOf(userId, id);
    if (!row || row.deleted_at) return no("NOT_FOUND");
    const refusal = change(row);
    if (refusal) return refusal;
    const revision = bump(userId, now);
    db.prepare("UPDATE vault_entries SET revision = ? WHERE user_id = ? AND id = ?").run(revision, userId, id);
    logRow(userId, kind, { at: now, entryId: id, site: JSON.parse(row.sites)[0] ?? null, username: row.username });
    return { revision, entry: entryOf(userId, id) };
  });
}
/** `accessRev`: of the entry the change was made from; null = an app from before, for it the latest word counts. */
export const setScopes = (userId, id, scopes, accessRev = null, now = Date.now()) => beside(userId, id, "scopes", (row) => {
  if (accessRev !== null && row.access_rev !== accessRev) return no("REV", { current: view(row) });
  countingAccess(userId, id, () => writeScopes(userId, id, scopes));
  return null;
}, now);
/** A workspace is gone (workspace-gone.js): the entries lose it and its projects as places. One without any place left stays in the vault and
 *  is given to nobody — and its standing permission ends, it would come back to life with the next place. → whether one lost anything. */
export function dropPlaces(userId, { workspaceId, projectIds = [] }, now = Date.now()) {
  const gone = (s) => (s.kind === "workspace" ? s.scope_id === workspaceId : s.kind === "project" && projectIds.includes(s.scope_id));
  const of = new Map();
  for (const s of db.prepare("SELECT entry_id, kind, scope_id FROM vault_scopes WHERE user_id = ?").all(userId)) of.set(s.entry_id, [...(of.get(s.entry_id) ?? []), s]);
  let lost = false;
  for (const [id, scopes] of of) {
    const left = scopes.filter((s) => !gone(s));
    if (left.length === scopes.length) continue;
    lost = true;
    beside(userId, id, "scopes", (row) => countingAccess(userId, id, () => {
      writeScopes(userId, id, left.map((s) => ({ kind: s.kind, id: s.scope_id })));
      if (!left.length) writeStanding(userId, id, row.rev, null, now);
    }), now);
  }
  return lost;
}
export const setDomains = (userId, id, domains, now = Date.now()) => beside(userId, id, "domains", () => { db.prepare("UPDATE vault_entries SET domains = ? WHERE user_id = ? AND id = ?").run(JSON.stringify(domains), userId, id); }, now);
/** `standing`: `{ keyId, sealed, withTotp }` for exactly `rev`, or null = off. Either way a person has acted: the block after a refused
 *  password ends. */
export const setStanding = (userId, id, rev, standing, now = Date.now()) => beside(userId, id, standing ? "standing-on" : "standing-off", (row) => {
  if (standing && row.rev !== rev) return no("REV", { current: view(row) });
  countingAccess(userId, id, () => writeStanding(userId, id, row.rev, standing, now));
  db.prepare("UPDATE vault_entries SET rejected_at = NULL, rejected_purpose = NULL WHERE user_id = ? AND id = ?").run(userId, id);
  return null;
}, now);
export const logExport = (userId, count, device, now = Date.now()) => { logRow(userId, "exported", { at: now, count, device }); return {}; };

/** A new vault key: every entry encrypted anew, one new password wrap, all other wraps gone — whoever had the old key has nothing more
 *  to open. `entries` has to be the whole vault as it stands (`{ id, rev, cipher }`), otherwise one would be lost. Standing copies
 *  stay: they are sealed with the server's key, for a revision that does not change here. `aside`: all that is set aside, likewise
 *  (`{ id, cipher }`); null = an app from before, which does not know of it: it goes, nobody could read it any more. */
export function rotate(userId, { keyGen, authHash, wrap, proof, entries, aside = null }, now = Date.now()) {
  return atOnce(() => {
    const vault = vaultOf(userId);
    if (keyGen !== vault.key_gen + 1) return no("KEY_GEN");
    const live = db.prepare("SELECT id, rev FROM vault_entries WHERE user_id = ? AND deleted_at IS NULL").all(userId);
    const given = new Map(entries.map((e) => [e.id, e]));
    if (given.size !== entries.length || live.length !== given.size || live.some((r) => given.get(r.id)?.rev !== r.rev)) return no("REV");
    const kept = asideOf(userId, now);
    if (aside && (aside.length !== kept.length || kept.some((r) => !aside.some((a) => a.id === r.id)))) return no("REV");
    const revision = bump(userId, now);
    db.prepare("UPDATE vaults SET key_gen = ?, auth_hash = ? WHERE user_id = ?").run(keyGen, authHash, userId);
    for (const e of entries) db.prepare("UPDATE vault_entries SET cipher = ?, key_gen = ?, revision = ? WHERE user_id = ? AND id = ?").run(e.cipher, keyGen, revision, userId, e.id);
    for (const a of aside ?? []) db.prepare("UPDATE vault_aside SET cipher = ?, key_gen = ? WHERE user_id = ? AND id = ?").run(a.cipher, keyGen, userId, a.id);
    db.prepare("DELETE FROM vault_aside WHERE user_id = ? AND key_gen <> ?").run(userId, keyGen);
    db.prepare("DELETE FROM vault_wraps WHERE user_id = ?").run(userId);
    rewrapPassword(userId, { ...wrap, ...proof }, now);
    logRow(userId, "rotated", { at: now });
    return { revision };
  });
}

// ── Beside the entries ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The websites (origins) a person is never asked to save a login for. */
export const neverAsked = (userId) => db.prepare("SELECT origin FROM vault_never WHERE user_id = ? ORDER BY created_at, origin").all(userId).map((r) => r.origin);
export function setNever(userId, origin, on, now = Date.now()) {
  return atOnce(() => {
    if (!on) { db.prepare("DELETE FROM vault_never WHERE user_id = ? AND origin = ?").run(userId, origin); return {}; }
    const all = neverAsked(userId);
    if (all.includes(origin)) return {};
    if (all.length >= LIMITS.never) return no("FULL");
    db.prepare("INSERT INTO vault_never (user_id, origin, created_at) VALUES (?, ?, ?)").run(userId, origin, now);
    logRow(userId, "never", { at: now, site: origin });
    return {};
  });
}
const ASIDE_DAYS = { former: LIMITS.asideFormerDays, new: LIMITS.asideNewDays };
const asideRows = (userId) => db.prepare("SELECT * FROM vault_aside WHERE user_id = ? ORDER BY created_at, id").all(userId);
/** What is set aside. One whose time is over is not handed out, whether the sweep has been there or not. */
export const asideOf = (userId, now = Date.now()) => asideRows(userId)
  .map((r) => ({ id: r.id, kind: r.kind, entryId: r.entry_id, origin: r.origin, username: r.username, keyGen: r.key_gen, cipher: r.cipher, createdAt: r.created_at, until: r.created_at + ASIDE_DAYS[r.kind] * DAY }))
  .filter((r) => r.until > now);
/** The same again changes nothing; another content under a known id is refused, or a kept password could be written over. */
export function putAside(userId, { id, kind, entryId, origin, username, keyGen, cipher }, now = Date.now()) {
  return atOnce(() => {
    if (keyGen !== vaultOf(userId).key_gen) return no("KEY_GEN");
    const rows = asideRows(userId), there = rows.find((r) => r.id === id);
    if (there) return there.cipher === cipher && there.kind === kind && there.entry_id === entryId && there.origin === origin && there.username === username ? {} : no("REV");
    if (entryId !== null && !entryOf(userId, entryId)) return no("NOT_FOUND");
    if (rows.length >= LIMITS.aside) {
      const oldest = rows.find((r) => r.kind === "former");
      if (!oldest) return no("FULL");
      db.prepare("DELETE FROM vault_aside WHERE user_id = ? AND id = ?").run(userId, oldest.id);
    }
    db.prepare("INSERT INTO vault_aside (user_id, id, kind, entry_id, origin, username, key_gen, cipher, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(userId, id, kind, entryId, origin, username, keyGen, cipher, now);
    return {};
  });
}
export const dropAside = (userId, id) => (db.prepare("DELETE FROM vault_aside WHERE user_id = ? AND id = ?").run(userId, id).changes ? {} : no("NOT_FOUND"));

// ── Fills ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What was used without asking: `entry` within the last hour for this purpose, `user` within the last day. */
export function standingUses(userId, entryId, purpose, now = Date.now()) {
  const count = (where, ...values) => Number(db.prepare(`SELECT COUNT(*) AS n FROM vault_log WHERE user_id = ? AND standing = 1 AND ${where}`).get(userId, ...values).n);
  return { entry: count("entry_id = ? AND purpose = ? AND at > ?", entryId, purpose, now - 3600_000), user: count("at > ?", now - DAY) };
}
/** Whether this request has been answered without asking before (an event may come twice, a reconnect repeats it). */
export const answeredBefore = (userId, requestId) => !!db.prepare("SELECT 1 FROM vault_log WHERE user_id = ? AND request_id = ? AND standing = 1").get(userId, requestId);
/** What became of one fill: `{ id, requestId, outcome }`, null when nothing was given under this id. */
export const fillOf = (userId, grantId) => db.prepare("SELECT grant_id AS id, request_id AS requestId, outcome FROM vault_log WHERE user_id = ? AND grant_id = ?").get(userId, grantId) ?? null;
/** Whether anything was given for this request (its outcome is worth asking for). */
export const hasFill = (userId, requestId) => !!db.prepare("SELECT 1 FROM vault_log WHERE user_id = ? AND request_id = ? AND kind = 'fill' LIMIT 1").get(userId, requestId);
/** The fills the backend has not reported on (of one entry): the ids of their requests. */
export const openFills = (userId, entryId = null) => db.prepare(`SELECT request_id AS request FROM vault_log WHERE user_id = ? AND outcome = 'sent' AND (? IS NULL OR entry_id = ?)
    GROUP BY request_id ORDER BY MAX(id) DESC LIMIT 50`).all(userId, entryId, entryId).map((r) => r.request);
/** A person confirmed this entry for a website: what was refused before no longer stands in the way — the password or the code (`purpose`),
 *  whichever it was. */
export function clearRejected(userId, id, purpose, now = Date.now()) {
  const row = rowOf(userId, id);
  if (row?.rejected_at && row.rejected_purpose === purpose) atOnce(() => db.prepare("UPDATE vault_entries SET rejected_at = NULL, rejected_purpose = NULL, revision = ? WHERE user_id = ? AND id = ?").run(bump(userId, now), userId, id));
}
/** Nothing will be reported on these any more. */
export function closeFills(userId, requestId) { db.prepare("UPDATE vault_log SET outcome = 'unknown' WHERE user_id = ? AND request_id = ? AND outcome = 'sent'").run(userId, requestId); }
export function fillFailed(userId, grantId) { db.prepare("UPDATE vault_log SET outcome = 'failed' WHERE user_id = ? AND grant_id = ? AND outcome = 'sent'").run(userId, grantId); }

/** What became of a fill, once per grant: into the log, a refused password or code blocks the entry (if it is still the one that was used), the
 *  domains of a successful sign-in are added to the entry. A refused password counts whatever stands there already — that a fill counted
 *  as failed or over does not make the password right. And one that had left it open (OUTCOMES_OPEN) may be told to have worked after all. false = nothing to report on under this grant. */
export function reportOutcome(userId, { requestId, grantId, status, domains }, now = Date.now()) {
  return atOnce(() => {
    const fill = db.prepare("SELECT * FROM vault_log WHERE user_id = ? AND grant_id = ? AND request_id = ? AND kind = 'fill'").get(userId, grantId, requestId);
    const late = status === "rejected" ? fill?.outcome !== "rejected" : status === "signed_in" && OUTCOMES_OPEN.includes(fill?.outcome);
    if (!fill || (fill.outcome !== "sent" && !late)) return false;
    db.prepare("UPDATE vault_log SET outcome = ? WHERE id = ?").run(status, fill.id);
    const row = fill.entry_id ? rowOf(userId, fill.entry_id) : null;
    if (!row || row.deleted_at) return true;
    // A refused password blocks more than a refused code, so the code does not take its place.
    const purpose = fill.purpose === "code" ? "code" : "login";
    if (status === "rejected" && row.rev === fill.entry_rev && (purpose === "login" || !row.rejected_at || row.rejected_purpose === "code")) {
      db.prepare("UPDATE vault_entries SET rejected_at = ?, rejected_purpose = ?, revision = ? WHERE user_id = ? AND id = ?").run(now, purpose, bump(userId, now), userId, row.id);
    }
    if (status === "signed_in") {
      const known = JSON.parse(row.domains);
      const all = [...new Set([...known, ...domains])].slice(0, LIMITS.domains);
      if (all.length > known.length) db.prepare("UPDATE vault_entries SET domains = ?, revision = ? WHERE user_id = ? AND id = ?").run(JSON.stringify(all), bump(userId, now), userId, row.id);
    }
    return true;
  });
}
