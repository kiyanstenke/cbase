// The connected machines of the users, in the gateway's own database (users.js opens it and hands over the handle): who may connect, what is
// wished for on them, and what the machines report. Rows and rules only; the routes are machine-routes.js, the words machine-contract.js.
// Every call is one step for everyone else in the process. A user's queries carry the user: a foreign machine is "not found".
//
//   machines            a removed machine stays as a row: whenever it comes back, it hears that it is removed and deletes its key.
//   machine_grants      wishes. `grant_id` is random and new after every off and on, so an old approval never fits again. `confirmed` is what the
//                       machine reports, only shown.
//   machine_approvers   iPhones on their way to the machine or known there (`known`, again its report). The verdict falls there.
//   machine_approvals   signatures on their way to the machine.
//   machine_pairings    `session`: the mark of the session that asked for it or confirmed it. It ends with that session.
//   machine_nonces      signed requests that were used; kept in the database, so a restart lets none through twice.
//   machine_log_heads   how far the log of a machine was, only ever appended to. `broken`: it did not go on from where it had been — seen here when
//                       it is not longer than before, told by the machine when it is.
//
// EVERY STOP IS ONE OF ITS OWN. `stop_id` is empty until the machine has named it, and a start lifts only the stop it names. So a start that was
// under way, or signed on an iPhone, before somebody pressed Stop changes nothing any more.
import crypto from "node:crypto";
import { CODE_LENGTH, CODE_LETTERS, GRANT_KINDS, LIMITS, requestText } from "./machine-contract.js";
import { transaction } from "./vault-store.js";

let db;
const atOnce = (fn) => transaction(db, fn);

export function initMachines(handle) {
  db = handle;
  db.exec(`
    CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      public_key TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '',
      max_chats INTEGER NOT NULL DEFAULT 2,
      state TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'stopped', 'removed')),
      stop_id TEXT,
      rev INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_machines_name ON machines(user_id, name COLLATE NOCASE) WHERE state <> 'removed';
    CREATE TABLE IF NOT EXISTS machine_grants (
      grant_id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('workspace', 'project')),
      ref TEXT NOT NULL,
      name TEXT NOT NULL,
      confirmed INTEGER NOT NULL DEFAULT 0,
      UNIQUE (machine_id, kind, ref)
    );
    CREATE TABLE IF NOT EXISTS machine_approvers (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      name TEXT NOT NULL,
      public_key TEXT NOT NULL,
      mac TEXT NOT NULL,
      known INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      UNIQUE (machine_id, public_key)
    );
    CREATE TABLE IF NOT EXISTS machine_approvals (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      approver_id TEXT NOT NULL,
      body TEXT NOT NULL,
      signature TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_machine_approvals ON machine_approvals(machine_id);
    CREATE TABLE IF NOT EXISTS machine_pairings (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      secret_hash TEXT NOT NULL,
      code TEXT UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK (state IN ('open', 'approved', 'used')),
      session TEXT NOT NULL DEFAULT '',
      machine_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS machine_nonces (
      machine_id TEXT NOT NULL,
      nonce TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (machine_id, nonce)
    );
    CREATE TABLE IF NOT EXISTS machine_log_heads (
      machine_id TEXT NOT NULL,
      count INTEGER NOT NULL,
      head TEXT NOT NULL,
      at INTEGER NOT NULL,
      broken INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_machine_log_heads ON machine_log_heads(machine_id);
  `);
}

// ── Forms ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const oneLine = (v, max) => (typeof v === "string" ? [...v.toWellFormed().normalize("NFC").replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
/** A name on one line, at most 40 characters, without anything invisible; "" when nothing is left. */
export const cleanName = (v) => oneLine(v, LIMITS.name);
const PLATFORM_PART = /^[a-z0-9_]{1,16}$/;
/** `{ os, arch, name }` as it is shown and as the package is chosen, null when it is not in the form. */
export const platformIn = (p) => (typeof p?.os === "string" && typeof p.arch === "string" && PLATFORM_PART.test(p.os) && PLATFORM_PART.test(p.arch) ? { os: p.os, arch: p.arch, name: oneLine(p.name, 60) } : null);
export const versionIn = (v) => (typeof v === "string" && /^[0-9A-Za-z.+-]{1,40}$/.test(v) ? v : "");
/** Bytes in base64 in their one spelling, null otherwise. */
export function fromBase64(v, bytes = null) {
  if (typeof v !== "string" || v.length > 1024) return null;
  const b = Buffer.from(v, "base64");
  return b.length && b.toString("base64") === v && (bytes === null || b.length === bytes) ? b : null;
}
/** The uncompressed P-256 point (65 bytes, base64) as a key, null when it is none. */
function pointKey(publicKey) {
  const point = fromBase64(publicKey, 65);
  if (point?.[0] !== 4) return null;
  try { return crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.toString("base64url", 1, 33), y: point.toString("base64url", 33) }, format: "jwk" }); } catch { return null; }
}
export const validKey = (publicKey) => pointKey(publicKey) !== null;
/** ECDSA with SHA-256 in DER, base64, over the UTF-8 bytes of `text`. The same verdict as signatureFits in machine/approval.js. */
export function signatureFits(publicKey, text, signature) {
  const key = pointKey(publicKey), sig = fromBase64(signature);
  try { return !!key && !!sig && crypto.verify("sha256", Buffer.from(text, "utf8"), key, sig); } catch { return false; }
}

const ID_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const letters = (from, n) => Array.from({ length: n }, () => from[crypto.randomInt(from.length)]).join("");
const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString("base64url");
const hashOf = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const rowOf = (id) => db.prepare("SELECT * FROM machines WHERE id = ?").get(String(id)) ?? null;
/** The machine of this user that is not removed, or null. */
export const ownMachine = (uid, id) => db.prepare("SELECT * FROM machines WHERE id = ? AND user_id = ? AND state <> 'removed'").get(String(id), uid) ?? null;
const grantsOf = (id) => db.prepare("SELECT grant_id AS \"grant\", kind, ref, name, confirmed FROM machine_grants WHERE machine_id = ? ORDER BY kind DESC, name COLLATE NOCASE, ref").all(id)
  .map((g) => ({ ...g, confirmed: g.confirmed === 1 }));
const approvalsOf = (id) => db.prepare("SELECT id, approver_id AS approver, body, signature FROM machine_approvals WHERE machine_id = ? ORDER BY rowid").all(id);
const said = (body) => { try { return JSON.parse(body); } catch { return null; } };
const lastHead = (id) => db.prepare("SELECT count, head, at, broken FROM machine_log_heads WHERE machine_id = ? ORDER BY rowid DESC LIMIT 1").get(id) ?? null;
const brokenAt = (id) => db.prepare("SELECT MAX(at) AS at FROM machine_log_heads WHERE machine_id = ? AND broken = 1").get(id).at ?? null;

const base = (r) => ({
  id: r.id, name: r.name, platform: JSON.parse(r.platform), version: r.version, maxChats: r.max_chats, state: r.state, stopId: r.stop_id, lastSeenAt: r.last_seen_at, createdAt: r.created_at,
});
/** A machine as its user sees it (MACHINE_FIELDS). `connected`: whether its channel stands (machine-routes.js). */
export function machineView(r, connected) {
  const waiting = approvalsOf(r.id).map((a) => said(a.body));
  const approved = new Set(waiting.flatMap((b) => (b?.what === "grants" ? b.items.map((i) => i.grant) : [])));
  const head = lastHead(r.id);
  return {
    ...base(r), connected, rev: r.rev,
    grants: grantsOf(r.id).map((g) => ({ ...g, approved: !g.confirmed && approved.has(g.grant) })),
    approvers: db.prepare("SELECT id, name, known, created_at AS createdAt FROM machine_approvers WHERE machine_id = ? ORDER BY created_at, rowid").all(r.id).map((a) => ({ ...a, known: a.known === 1 })),
    startApproved: r.state === "stopped" && waiting.some((b) => b?.what === "start" && b.stopId === r.stop_id),
    log: head && { count: head.count, at: head.at, brokenAt: brokenAt(r.id) },
  };
}
export const machinesOf = (uid) => db.prepare("SELECT * FROM machines WHERE user_id = ? AND state <> 'removed' ORDER BY name COLLATE NOCASE, id").all(uid);
/** What the user's container is told: every machine, a removed one too. Empty: this user never had one. */
export const knownOf = (uid) => db.prepare("SELECT * FROM machines WHERE user_id = ? ORDER BY created_at, rowid").all(uid).map((r) => ({ ...base(r), grants: grantsOf(r.id) }));

// ── Pairing ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const fresh = (r, now) => (r && now - r.created_at < LIMITS.pairingMs ? r : null);
/** `uid`: asked for by the person's own app, approved with it; `session`: the mark of its session, which has one at a time — a new one takes the
 *  place of the one before. Without: by the machine, open until somebody signed in confirms its code.
 *  → { pairing, secret, code|null, expiresAt }, null when too many are open that nobody has confirmed. */
export function openPairing({ uid = null, session = "", name = "", platform = null, now = Date.now() }) {
  db.prepare("DELETE FROM machine_pairings WHERE created_at <= ?").run(now - LIMITS.pairingMs);
  if (uid !== null) db.prepare("DELETE FROM machine_pairings WHERE session = ? AND state = 'approved' AND code IS NULL").run(session);
  else if (db.prepare("SELECT COUNT(*) AS n FROM machine_pairings WHERE user_id IS NULL").get().n >= LIMITS.openPairings) return null;
  const pairing = randomId(), secret = randomId(32);
  let code = null;
  if (uid === null) do code = letters(CODE_LETTERS, CODE_LENGTH); while (db.prepare("SELECT 1 FROM machine_pairings WHERE code = ?").get(code));
  db.prepare("INSERT INTO machine_pairings (id, user_id, secret_hash, code, name, platform, state, session, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(pairing, uid, hashOf(secret), code, name, platform ? JSON.stringify(platform) : "", uid === null ? "open" : "approved", session, now);
  return { pairing, secret, code, expiresAt: now + LIMITS.pairingMs };
}
export const codeIn = (v) => { const c = String(v ?? "").toUpperCase().replace(/[\s-]/g, ""); return c.length === CODE_LENGTH && [...c].every((x) => CODE_LETTERS.includes(x)) ? c : null; };
/** What waits under this code, as `uid` may see it: open, or confirmed by the same user already. */
export function pairingByCode(uid, code, now = Date.now()) {
  const r = fresh(db.prepare("SELECT * FROM machine_pairings WHERE code = ?").get(codeIn(code) ?? ""), now);
  return r && (r.state === "open" || r.user_id === uid) ? { id: r.id, name: r.name, platform: JSON.parse(r.platform), createdAt: r.created_at } : null;
}
export const approvePairing = (uid, id, session) => { db.prepare("UPDATE machine_pairings SET state = 'approved', user_id = ?, session = ? WHERE id = ? AND state = 'open'").run(uid, session, id); };

export const roomForMachine = (uid) => machinesOf(uid).length < LIMITS.machines;
const nameTaken = (uid, name, but = "") => !!db.prepare("SELECT 1 FROM machines WHERE user_id = ? AND name = ? COLLATE NOCASE AND id <> ? AND state <> 'removed'").get(uid, name, but);
function freeName(uid, wanted) {
  const name = wanted || "Machine";
  for (let n = 1; ; n++) {
    const tail = n === 1 ? "" : ` ${n}`;
    const candidate = `${[...name].slice(0, LIMITS.name - tail.length).join("").trim()}${tail}`;
    if (!nameTaken(uid, candidate)) return candidate;
  }
}
/**
 * The machine comes with its pairing. → { code } · { waits: true, userId|null } · { userId, id, name, created }
 * Without `publicKey` it only asks how it stands. The same request once more after a lost answer gets the same machine.
 * `sessionStands(mark, uid)`: whoever opened or confirmed it has to be signed in still — a new password or signing out takes it back.
 */
export const pair = ({ pairing, secret, name, platform, version, publicKey, isActive, sessionStands, now = Date.now() }) => atOnce(() => {
  const p = fresh(db.prepare("SELECT * FROM machine_pairings WHERE id = ?").get(String(pairing)), now);
  if (!p || !same(p.secret_hash, hashOf(secret)) || (p.user_id && !isActive(p.user_id))) return { code: "PAIRING_UNKNOWN" };
  if (p.state === "approved" && !sessionStands(p.session, p.user_id)) return { code: "PAIRING_UNKNOWN" };
  if (p.state === "open" || publicKey === null) return p.state === "used" ? { code: "PAIRING_UNKNOWN" } : { waits: true, userId: p.user_id };
  const before = db.prepare("SELECT * FROM machines WHERE public_key = ?").get(publicKey);
  if (p.state === "used") return before && before.id === p.machine_id ? { userId: p.user_id, id: before.id, name: before.name, created: false } : { code: "PAIRING_UNKNOWN" };
  const use = (id) => db.prepare("UPDATE machine_pairings SET state = 'used', code = NULL, machine_id = ? WHERE id = ?").run(id, p.id);
  // The key is here already: the machine lost only its number. What it was, stopped for instance, it stays.
  if (before) {
    if (before.user_id !== p.user_id || before.state === "removed") return { code: "KEY_USED" };
    use(before.id);
    return { userId: p.user_id, id: before.id, name: before.name, created: false };
  }
  if (!roomForMachine(p.user_id)) return { code: "FULL" };
  let id;
  do id = letters(ID_LETTERS, 8); while (rowOf(id));
  // With a code, the name and the system are the ones the person saw when confirming it.
  const shown = p.code === null ? { name, platform: JSON.stringify(platform) } : { name: p.name, platform: p.platform };
  const own = freeName(p.user_id, shown.name);
  db.prepare("INSERT INTO machines (id, user_id, name, public_key, platform, version, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, p.user_id, own, publicKey, shown.platform, version, now, now);
  use(id);
  return { userId: p.user_id, id, name: own, created: true };
});

// ── What a machine asks with its own signature ───────────────────────────────────────────────────────────────────────────
/** The machine that signed this, → { row } or { reason: "signature" | "clock" | "used" }. A request counts once. */
export function signedBy(purpose, { id, at, nonce, signature }, now = Date.now()) {
  const row = rowOf(id);
  if (!row || !signatureFits(row.public_key, requestText(purpose, { id, at, nonce }), signature)) return { reason: "signature" };
  if (Math.abs(now - at) > LIMITS.clockMs) return { reason: "clock" };
  db.prepare("DELETE FROM machine_nonces WHERE at < ?").run(now - LIMITS.clockMs);
  const { changes } = db.prepare("INSERT OR IGNORE INTO machine_nonces (machine_id, nonce, at) VALUES (?, ?, ?)").run(id, nonce, at);
  return changes ? { row } : { reason: "used" };
}

/**
 * What a machine reports about itself with every session. → { row, stopped, changed }: the row now, whether this report stopped it here,
 * whether the container has to hear of it. `log`: how far its log is; what stood here before is what `before` in the answer names. With
 * `broke` the machine says that the line it had named here before is another one now, or gone: a longer log only the machine can compare.
 */
export const reported = (id, { version, confirmed, takenBack, approvers, judged, stopId, log }, now = Date.now()) => atOnce(() => {
  const row = rowOf(id);
  let changed = 0;
  db.prepare("UPDATE machines SET last_seen_at = ?, version = CASE WHEN ? = '' THEN version ELSE ? END WHERE id = ?").run(now, version, version, id);
  if (version && version !== row.version) changed++;
  // Taken back at the machine: its id is dead there for ever, so the wish goes too. Whoever wants it again wishes anew.
  // `rev` goes up with it: a list somebody saw before must not bring the wish back unseen.
  let gone = 0;
  for (const g of takenBack) gone += Number(db.prepare("DELETE FROM machine_grants WHERE machine_id = ? AND grant_id = ?").run(id, g).changes);
  if (gone) db.prepare("UPDATE machines SET rev = rev + 1 WHERE id = ?").run(id);
  changed += gone;
  changed += follow("machine_grants", "grant_id", "confirmed", id, confirmed);
  follow("machine_approvers", "id", "known", id, approvers);
  // Whoever stopped it, and wherever: a machine that says it is stopped is stopped here too.
  const stopped = stopId !== null && row.state === "ok";
  if (stopId !== null && row.state !== "removed" && (stopped || row.stop_id !== stopId)) { db.prepare("UPDATE machines SET state = 'stopped', stop_id = ? WHERE id = ?").run(stopId, id); changed++; }
  for (const a of judged) db.prepare("DELETE FROM machine_approvals WHERE machine_id = ? AND id = ?").run(id, a);
  dropSettledApprovals(id);
  const before = lastHead(id);
  const another = log && (log.count !== before?.count || log.head !== before.head);
  if (another || (log?.broke && !before.broken)) {
    db.prepare("INSERT INTO machine_log_heads (machine_id, count, head, at, broken) VALUES (?, ?, ?, ?, ?)").run(id, log.count, log.head, now, log.broke || (before && log.count <= before.count) ? 1 : 0);
  }
  return { row: rowOf(id), stopped, changed: changed > 0, before };
});
/** `column` of the machine's rows says whether `reported` names them. → how many changed. Table and columns are constants of this file. */
function follow(table, key, column, id, reported) {
  const names = new Set(reported);
  const turned = db.prepare(`SELECT ${key} AS k, ${column} AS v FROM ${table} WHERE machine_id = ?`).all(id).filter((r) => names.has(r.k) !== (r.v === 1));
  for (const { k, v } of turned) db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(v === 1 ? 0 : 1, k);
  return turned.length;
}
// An approval whose every permission is confirmed or gone, or whose stop is over, says nothing any more.
function dropSettledApprovals(id) {
  const row = rowOf(id);
  const open = new Set(grantsOf(id).filter((g) => !g.confirmed).map((g) => g.grant));
  for (const a of approvalsOf(id)) {
    const b = said(a.body);
    const speaks = b?.what === "start" ? row.state === "stopped" && row.stop_id === b.stopId : b?.what === "grants" && b.items.some((i) => open.has(i.grant));
    if (!speaks) db.prepare("DELETE FROM machine_approvals WHERE id = ?").run(a.id);
  }
}

/** For the answer of a session. The approvers go along when it is stopped too: an iPhone that was taken off must not start it again. */
export const forTheMachine = (id) => ({
  grants: grantsOf(id).map(({ grant, kind, ref, name }) => ({ grant, kind, ref, name })),
  approvers: db.prepare("SELECT id, name, public_key AS publicKey, mac FROM machine_approvers WHERE machine_id = ? ORDER BY created_at, rowid").all(id),
  approvals: approvalsOf(id),
});

/** Started again, at the machine or by a signature it took. `stopId`: the stop it lifted there; another one, or one it has not named yet, stays.
 *  → null, or the code of a refusal */
export const started = (id, stopId) => atOnce(() => {
  const row = rowOf(id);
  if (row.state === "stopped" && row.stop_id !== stopId) return "STOP_OTHER";
  db.prepare("UPDATE machines SET state = 'ok', stop_id = NULL WHERE id = ? AND state = 'stopped'").run(id);
  dropSettledApprovals(id);
  return null;
});

// ── What a signed-in user changes ────────────────────────────────────────────────────────────────────────────────────────
/** `name` cleaned already. → null, or the code of a refusal */
export function change(uid, id, { rev, name, maxChats }) {
  return atOnce(() => {
    if (ownMachine(uid, id).rev !== rev) return "REV";
    if (name !== undefined && nameTaken(uid, name, id)) return "NAME";
    db.prepare("UPDATE machines SET name = COALESCE(?, name), max_chats = COALESCE(?, max_chats), rev = rev + 1 WHERE id = ?").run(name ?? null, maxChats ?? null, id);
    return null;
  });
}
/** The whole list of wishes. What stays keeps its id, what is new gets one — so off and on again is a new permission. */
export function setGrants(uid, id, rev, grants) {
  return atOnce(() => {
    if (ownMachine(uid, id).rev !== rev) return "REV";
    const now = new Map(grantsOf(id).map((g) => [`${g.kind} ${g.ref}`, g]));
    for (const g of grants) {
      const key = `${g.kind} ${g.ref}`, name = oneLine(g.name, LIMITS.grantName);
      if (now.has(key)) db.prepare("UPDATE machine_grants SET name = ? WHERE grant_id = ?").run(name, now.get(key).grant);
      else db.prepare("INSERT INTO machine_grants (grant_id, machine_id, kind, ref, name) VALUES (?, ?, ?, ?, ?)").run(randomId(), id, g.kind, g.ref, name);
      now.delete(key);
    }
    for (const gone of now.values()) db.prepare("DELETE FROM machine_grants WHERE grant_id = ?").run(gone.grant);
    db.prepare("UPDATE machines SET rev = rev + 1 WHERE id = ?").run(id);
    dropSettledApprovals(id);
    return null;
  });
}
/** A workspace is gone, with its projects: what was wished for or allowed for them on the machines of this user goes. → the machines it changed */
export function dropGrants(uid, { workspaceId, projectIds = [] }) {
  return atOnce(() => machinesOf(uid).filter(({ id }) => {
    const gone = grantsOf(id).filter((g) => (g.kind === "workspace" ? g.ref === workspaceId : projectIds.includes(g.ref)));
    for (const g of gone) db.prepare("DELETE FROM machine_grants WHERE grant_id = ?").run(g.grant);
    // `rev` goes up: a list somebody saw before must not bring it back unseen.
    if (gone.length) { db.prepare("UPDATE machines SET rev = rev + 1 WHERE id = ?").run(id); dropSettledApprovals(id); }
    return gone.length > 0;
  }).map((r) => r.id));
}
export const validGrant = (g) => !!g && typeof g === "object" && Object.keys(g).length === 3 && GRANT_KINDS.includes(g.kind)
  && typeof g.ref === "string" && g.ref.length <= LIMITS.ref && /^[A-Za-z0-9_-]+$/.test(g.ref) && oneLine(g.name, LIMITS.grantName) !== "";

/** An iPhone that scanned the code of the machine. Whether it did, only the machine can tell (`mac`). → { id } or { code } */
export function addApprover(id, { name, publicKey, mac }, now = Date.now()) {
  return atOnce(() => {
    const old = db.prepare("SELECT id, known FROM machine_approvers WHERE machine_id = ? AND public_key = ?").get(id, publicKey);
    if (old) {
      if (!old.known) db.prepare("UPDATE machine_approvers SET name = ?, mac = ?, created_at = ? WHERE id = ?").run(name, mac, now, old.id); // scanned once more
      return { id: old.id };
    }
    if (db.prepare("SELECT COUNT(*) AS n FROM machine_approvers WHERE machine_id = ?").get(id).n >= LIMITS.approvers) return { code: "FULL" };
    const approver = randomId();
    db.prepare("INSERT INTO machine_approvers (id, machine_id, name, public_key, mac, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(approver, id, name, publicKey, mac, now);
    return { id: approver };
  });
}
export const removeApprover = (id, approver) => atOnce(() => {
  db.prepare("DELETE FROM machine_approvals WHERE machine_id = ? AND approver_id = ?").run(id, approver);
  return db.prepare("DELETE FROM machine_approvers WHERE machine_id = ? AND id = ?").run(id, approver).changes > 0;
});

/** A signature on its way to the machine. What is refused here the machine would refuse as well; what passes here it still judges itself.
 *  → null, or the code of a refusal */
export function addApproval(row, { approver, body, signature }, now = Date.now()) {
  const known = db.prepare("SELECT public_key FROM machine_approvers WHERE machine_id = ? AND id = ?").get(row.id, String(approver));
  if (!known) return "APPROVER_UNKNOWN";
  if (typeof body !== "string" || body.length > LIMITS.approvalBody || !signatureFits(known.public_key, body, signature)) return "SIGNATURE";
  const b = said(body);
  if (b?.v !== 1 || b.machine !== row.id || !Number.isSafeInteger(b.at) || now - b.at > LIMITS.approvalMs || b.at - now > LIMITS.approvalAheadMs) return "BODY";
  if (b.what === "start") {
    if (row.state !== "stopped" || row.stop_id === null || b.stopId !== row.stop_id) return "STOP_OTHER";
  } else if (b.what === "grants" && Array.isArray(b.items) && b.items.length && b.items.length <= LIMITS.grants) {
    const wishes = grantsOf(row.id);
    if (!b.items.every((i) => wishes.some((w) => w.grant === i?.grant && w.kind === i.kind && w.ref === i.ref))) return "GRANT_OTHER";
  } else return "BODY";
  atOnce(() => {
    db.prepare("INSERT INTO machine_approvals (id, machine_id, approver_id, body, signature, at) VALUES (?, ?, ?, ?, ?, ?)").run(randomId(), row.id, approver, body, signature, b.at);
    db.prepare("DELETE FROM machine_approvals WHERE machine_id = ? AND rowid NOT IN (SELECT rowid FROM machine_approvals WHERE machine_id = ? ORDER BY rowid DESC LIMIT ?)").run(row.id, row.id, LIMITS.approvals);
  });
  return null;
}

/** Stopped from here: `stop_id` is empty until the machine names its stop. For one that is stopped already it is a stop of its own as well: a start
 *  that is on its way there or here, or waits with the signature of an iPhone, lifted the one before. */
export const stop = (id) => atOnce(() => {
  db.prepare("UPDATE machines SET state = 'stopped', stop_id = NULL WHERE id = ? AND state <> 'removed'").run(id);
  dropSettledApprovals(id);
});

const CHILDREN = ["machine_grants", "machine_approvers", "machine_approvals", "machine_nonces", "machine_log_heads"];
const removeRow = (id) => {
  for (const t of CHILDREN) db.prepare(`DELETE FROM ${t} WHERE machine_id = ?`).run(id);
  db.prepare("UPDATE machines SET state = 'removed', stop_id = NULL WHERE id = ?").run(id);
};
export const remove = (id) => atOnce(() => removeRow(id));

// ── What happens to the account (users.js, each inside its own transaction) ──────────────────────────────────────────────
/** Everything stops, for an account that is locked, and once more when it is unlocked: a start pressed or signed in between lifts nothing. What is allowed there
 *  stays allowed, nobody else can use it. */
export function machinesStopped(uid) {
  db.prepare("UPDATE machines SET state = 'stopped', stop_id = NULL WHERE user_id = ? AND state <> 'removed'").run(uid);
}
/** Somebody else set the password: everything stops, and nothing stays allowed. The known iPhones stay, their keys are nobody else's. */
export function machinesAfterReset(uid) {
  const own = "machine_id IN (SELECT id FROM machines WHERE user_id = ?)";
  db.prepare(`DELETE FROM machine_grants WHERE ${own}`).run(uid);
  db.prepare(`DELETE FROM machine_approvals WHERE ${own}`).run(uid);
  db.prepare("DELETE FROM machine_pairings WHERE user_id = ?").run(uid);
  db.prepare("UPDATE machines SET rev = rev + 1 WHERE user_id = ?").run(uid);
  machinesStopped(uid);
}
/** An older gateway.db was put back: what was taken away since is in it again, so nothing runs until a person starts it at the machine. */
export function machinesRestored() {
  db.exec("DELETE FROM machine_approvals; DELETE FROM machine_pairings; UPDATE machines SET state = 'stopped', stop_id = NULL WHERE state <> 'removed'");
}
/** The user is gone. The numbers and keys of the machines stay without a name, so that each of them still hears that it is removed. */
export function forgetMachinesOf(uid) {
  for (const { id } of db.prepare("SELECT id FROM machines WHERE user_id = ?").all(uid)) removeRow(id);
  db.prepare("DELETE FROM machine_pairings WHERE user_id = ?").run(uid);
  db.prepare("UPDATE machines SET user_id = '', name = '', platform = '{}', version = '' WHERE user_id = ?").run(uid);
}

export const noteSeen = (id, now = Date.now()) => { db.prepare("UPDATE machines SET last_seen_at = ? WHERE id = ?").run(now, id); };

export function sweepMachines(now = Date.now()) {
  atOnce(() => {
    db.prepare("DELETE FROM machine_pairings WHERE created_at <= ?").run(now - LIMITS.pairingMs);
    db.prepare("DELETE FROM machine_nonces WHERE at < ?").run(now - LIMITS.clockMs);
    db.prepare("DELETE FROM machine_approvals WHERE at < ?").run(now - LIMITS.approvalMs);
    db.prepare("DELETE FROM machine_approvers WHERE known = 0 AND created_at < ?").run(now - LIMITS.pendingApproverMs);
    // The last state of every log stays, however old: the next one is compared with it.
    db.prepare("DELETE FROM machine_log_heads WHERE at < ? AND rowid NOT IN (SELECT MAX(rowid) FROM machine_log_heads GROUP BY machine_id)").run(now - LIMITS.logMs);
  });
}
