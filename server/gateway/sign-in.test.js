// Signing in without sending the password (sign-in.js, users.js) — against the REAL gateway (gateway-harness.mjs); the client is the
// device of vault-device.mjs.
//   (1) /gw/login/start: a name nobody has gets the same kind of answer as a real one, the same at every call and after a restart; no
//       answer of this server looks like one of a server from before 0.16
//   (2) the first sign-in with a new client moves an account to the proof: the password works once more, then the proof; a proof that is
//       not the password's changes nothing and locks nobody out; two at once leave one valid state
//   (3) apps before 0.16 (readable password), row by row: scheme 1 as ever; scheme 2 without a vault works and is noted; with a vault
//       refused — same status, text and brake as a wrong password — while open sessions stay
//   (4) the user's own change: the old proof decides, every other session and its streams end, the caller goes on; nothing of a body that
//       does not fit; a scheme-1 account signs in anew first
//   (5) setup, admin create and reset take the proof or the password, never both; what an admin set is `provisional` until the user's own
//       change; an old app's reset stores scheme 2 as well
//   (6) neither the database files nor the log hold the password or a proof after all of that
//   (7) account deletion takes the proof
//   (8) which app still sends the password: what a session was opened with counts, whatever the client says about itself
//   (9) no account starts at scheme 1: setup, create, create again under the same name
//  (10) a password set by a gateway from before 0.16 in between works, and is a reset for the vault; other accounts stay as they are
//  (11) the phones of ended sessions get no notifications: own change, reset, lock, device taken out — the caller's own stays
//
// Sabotages, each seen red: the made-up salt from randomBytes ⇒ (1); start_secret not stored (a new one per start) ⇒ (1); the comparison
// with the server's own proof out of upgradeSignIn ⇒ (2); `AND pass_hash = ?` out of its UPDATE ⇒ (2); the second check after a move that did not store ⇒ (2); `AND pass_hash = ?` out of changePassword ⇒ (2); `if (hasVault…) return null` out of
// verifyLogin ⇒ (3); LEGACY_REFUSAL only for vault accounts ⇒ (3); brake.failure skipped for them ⇒ (3); `DELETE FROM sessions` out of
// changePassword ⇒ (4); closeStreams out of it ⇒ (4) (by the emergency brake); provisional not set in the admin routes ⇒ (5); a readable password stored at
// scheme 1, or without raw_seen_at ⇒ (9); a console.log of the body in login ⇒ (6); the proof stored as it came ⇒ (6); a 404 for a body that does not fit ⇒ (1);
// `readable` always false or always true ⇒ (8), not set at the setup ⇒ (9); passwordsFromBefore dropped, without vaultAfterReset, or for every row ⇒ (10); each
// DELETE of push_devices, the new session of the caller's phone, the dangling sessions in deleteDeviceSessions, endSession in deleteSession, in getSession or in the sweep, the phones in lockUser, those without a session in the sweep ⇒ (11); a code beside the refusal of a readable password ⇒ (3).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { DatabaseSync } from "node:sqlite";
import { prepareSetup } from "./gateway-harness.mjs";
import { newDevice, newSalt, passwordKeys, sealWrap } from "./vault-device.mjs";
import { KDF, OLD_SERVER_START } from "./vault-contract.js";
import * as store from "./vault-store.js";
import { checkSlots } from "./outerShell.js";
import { LEGACY_REFUSAL, clientOf, isOldClient, signIn } from "./sign-in.js";
import * as users from "./users.js";

const PW = "correct-123", NEW = "anchor velvet cactus orbit tulip";
const OLD_APP = { "x-cbase-client": "ios/0.15.0 (711); api=2" };
/** Sets a password the way a gateway before 0.16 does: it knows two columns and writes no other. */
function setAsBefore(data, name, password) {
  const db = new DatabaseSync(path.join(data, "gateway.db"), { timeout: 5_000 });
  const salt = crypto.randomBytes(16).toString("hex");
  try { db.prepare("UPDATE users SET pass_hash = ?, salt = ? WHERE username = ?").run(crypto.scryptSync(password, salt, 64).toString("hex"), salt, name); } finally { db.close(); }
}
/** Makes an account one from before 0.16: scheme 1, nothing else known. */
function asBefore(data, name, password = PW) {
  setAsBefore(data, name, password);
  const db = new DatabaseSync(path.join(data, "gateway.db"), { timeout: 5_000 });
  try { db.prepare("UPDATE users SET kdf_scheme = 1, kdf_salt = NULL, kdf_iterations = NULL, kdf_hash = NULL, raw_seen_at = NULL, provisional = 0 WHERE username = ?").run(name); } finally { db.close(); }
}
const setup = async (names = ["ada"], options = {}) => {
  const gw = await prepareSetup(options);
  const ids = Object.fromEntries(names.map((n) => [n, gw.users.createUser({ username: n, password: PW, role: n === "admin" ? "admin" : "user" }).id]));
  for (const n of names) asBefore(gw.data, n);
  await gw.start();
  return { gw, ids, dev: (headers) => newDevice(gw.base, headers) };
};
const row = (gw, name) => {
  const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { readOnly: true, timeout: 5_000 });
  try { return { ...db.prepare("SELECT * FROM users WHERE username = ?").get(name) }; } finally { db.close(); }
};
/** Waits for an event; the emergency brake (no deadline, it only acts when the event never comes) turns a hang into a red line. */
function withBrake(event, text) {
  let brake;
  return Promise.race([event, new Promise((_, no) => { brake = setTimeout(() => no(new Error(text)), RIPCORD_MS); })]).finally(() => clearTimeout(brake));
}
/** Moves an account to the proof, as a new client does at its first sign-in. */
async function move(d, username, password = PW, change = {}) {
  const keys = await passwordKeys(password);
  const r = await d.ask("POST", "/gw/login", { username, password, upgrade: { salt: keys.salt, iterations: keys.iterations, proof: keys.proof, ...change } });
  return { r, keys };
}
const changeBody = (current, next, more = {}) => ({ currentProof: current.proof, proof: next.proof, salt: next.salt, iterations: next.iterations, ...more });

test("(1) start: an unknown name answers like a known one — same form, stable over calls and a restart", async () => {
  const { gw, dev } = await setup(["ada", "bob"]);
  try {
    const d = dev();
    const ask = (username) => d.ask("POST", "/gw/login/start", { username }).then((r) => { assert.equal(r.status, 200); return r.json; });
    assert.deepEqual(await ask("ada"), { scheme: KDF.legacy, salt: null, iterations: null }, "an account that has not moved yet");
    await move(d, "ada");
    const known = await ask("ada"), unknown = await ask("nobody");
    assert.deepEqual(Object.keys(unknown), Object.keys(known));
    for (const a of [known, unknown]) assert.deepEqual([a.scheme, a.iterations, Buffer.from(a.salt, "base64url").length, a.salt.length], [KDF.scheme, KDF.iterations, KDF.saltBytes, 22]);
    assert.deepEqual(await ask(" NoBody "), unknown, "the name is normalised like at the sign-in");
    assert.notEqual((await ask("nobody2")).salt, unknown.salt);
    assert.equal((await d.ask("POST", "/gw/login/start", {})).code, "BODY");
    await gw.drain();
    await gw.start();
    assert.deepEqual(await newDevice(gw.base).ask("POST", "/gw/login/start", { username: "nobody" }).then((r) => r.json), unknown, "a restart tells made-up answers from real ones");
  } finally { await gw.end(); }
});

test("(2) the move to the proof: once with the password, then with the proof; a wrong proof changes nothing; two at once are one", async () => {
  const { gw, dev } = await setup();
  try {
    const d = dev();
    const before = row(gw, "ada");
    const { r: wrong } = await move(d, "ada", PW, { proof: Buffer.alloc(32, 7).toString("base64url") });
    assert.deepEqual([wrong.status, wrong.json.upgraded], [200, false], "the password was right: nobody is locked out over a proof computed wrongly");
    assert.deepEqual(row(gw, "ada"), before, "something of it was stored");
    for (const bad of [{ iterations: 1 }, { salt: "AAAA" }, { proof: "x" }]) assert.equal((await move(d, "ada", PW, bad)).r.code, "BODY", JSON.stringify(bad));
    assert.equal((await move(d, "ada", "wrong-123")).r.status, 401);
    assert.deepEqual(row(gw, "ada"), before);

    const both = await Promise.all([move(dev(), "ada"), move(dev(), "ada")]);
    assert.deepEqual(both.map((b) => b.r.status), [200, 200]);
    assert.equal(both.filter((b) => b.r.json.upgraded).length, 1, "both say they stored their proof");
    const winner = both.find((b) => b.r.json.upgraded).keys, loser = both.find((b) => !b.r.json.upgraded).keys;
    assert.equal(row(gw, "ada").kdf_salt, winner.salt);
    assert.ok(row(gw, "ada").raw_seen_at > 0, "the server had this password in readable form");
    const byProof = (proof) => dev().ask("POST", "/gw/login", { username: "ada", proof });
    assert.equal((await byProof(winner.proof)).status, 200);
    const refused = await byProof(loser.proof);
    assert.deepEqual([refused.status, refused.json.error], [401, "Login failed"]);
    const r = await dev().signIn("ada", PW);
    assert.deepEqual([r.status, r.json.user], [200, { username: "ada", role: "user", provisional: false }]);
    assert.equal((await d.ask("POST", "/gw/login", { username: "ada", proof: winner.proof, password: PW })).code, "BODY", "both at once");
  } finally { await gw.end(); }
});

test("(2) a reset while the account moves: the password from before gets no session", async (t) => {
  // The sign-in on its own: the admin's reset falls exactly into the wait between the check of the password and the stored proof.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-sign-in-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  users.initUsers(path.join(root, "data"));
  const { id } = users.createUser({ username: "ada", password: PW });
  asBefore(path.join(root, "data"), "ada");
  const given = await users.newCredential(await passwordKeys("given-by-admin-1"));
  const keys = await passwordKeys(PW);
  const run = async (between) => {
    const sent = [], sessions = [];
    const s = signIn({
      users: { ...users, upgradeSignIn: async (...a) => { between(); return users.upgradeSignIn(...a); } }, brake: { locked: () => null, failure() {}, success() {} }, checks: checkSlots(2), clientAddress: () => "127.0.0.1",
      send: (_res, status) => { sent.push(status); }, readBody: async () => ({ username: "ada", password: PW, upgrade: { salt: keys.salt, iterations: keys.iterations, proof: keys.proof } }), setSessionCookie: (_res, token) => { sessions.push(token); },
    });
    await s.handlePublic({ headers: {} }, {}, "/gw/login", "POST");
    return [sent, sessions.length];
  };
  const checked = await users.verifyLogin("ada", { password: PW });
  assert.deepEqual(await run(() => users.resetPassword(id, given)), [[401], 0]);
  // The own change stores by the password it was checked with, too.
  assert.equal(users.changePassword(checked, await users.newCredential(keys)), null);
  assert.deepEqual(await users.verifyLogin("ada", { password: PW }), null);
});

test("(1) a server from before is told from this one by its answer to start", async () => {
  // What 0.15.0 answers without a session (it has no such route: its check of the session comes first), and with one.
  const isOld = (status, json) => OLD_SERVER_START.some((o) => o.status === status && (o.gateway === undefined || json?.gateway === o.gateway));
  assert.equal(isOld(401, { error: "not signed in", gateway: true }), true);
  assert.equal(isOld(404, { error: "unknown endpoint" }), true);
  const { gw, dev } = await setup();
  try {
    for (const body of [undefined, null, [], {}, { username: 7 }, { username: "" }, { username: "x".repeat(5000) }, { username: "ada" }, { username: "nobody" }]) {
      const r = await dev().ask("POST", "/gw/login/start", body);
      assert.equal(isOld(r.status, r.json) || r.status === 401, false, `${JSON.stringify(body)?.slice(0, 40)}: ${r.status}`);
    }
    const broken = await fetch(`${gw.base}/gw/login/start`, { method: "POST", body: "{" });
    assert.equal([401, 404].includes(broken.status), false, String(broken.status));
  } finally { await gw.end(); }
});

test("(9) nobody starts at scheme 1 any more: setup, create and reset with a readable password", async () => {
  const gw = await prepareSetup();
  try {
    await gw.start();
    // It says level 3 and sends the readable password all the same.
    const early = "ios/0.16.0 (790); api=3";
    const admin = newDevice(gw.base, { "x-cbase-client": early }), setupToken = fs.readFileSync(path.join(gw.data, "setup-token"), "utf8").trim();
    assert.equal((await admin.ask("POST", "/gw/setup", { username: "admin", password: "x", setupToken })).status >= 400, true);
    assert.equal((await admin.ask("POST", "/gw/setup", { username: "admin", password: PW, setupToken })).status, 201);
    const { json } = await admin.ask("POST", "/gw/admin/users", { username: "ada", password: PW, role: "user" });
    const state = (name) => { const r = row(gw, name); return [r.kdf_scheme, Buffer.from(r.kdf_salt, "base64url").length, r.kdf_hash === r.pass_hash, r.raw_seen_at > 0]; };
    assert.deepEqual([state("admin"), state("ada")], [[KDF.scheme, KDF.saltBytes, true, true], [KDF.scheme, KDF.saltBytes, true, true]]);
    assert.notEqual(row(gw, "admin").kdf_salt, row(gw, "ada").kdf_salt);
    // Both kinds of client get in.
    assert.equal((await newDevice(gw.base, OLD_APP).ask("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    const d = newDevice(gw.base);
    assert.equal((await d.signIn("ada", PW)).status, 200);
    assert.equal((await d.ask("GET", "/gw/vault")).json.needsNewPassword, true);
    // Deleted and created again under the same name: devices that remember scheme 2 for it still sign in.
    assert.equal((await admin.ask("DELETE", `/gw/admin/users/${json.id}?purge=1`, {})).status, 200);
    assert.equal((await admin.ask("POST", "/gw/admin/users", { username: "ada", password: PW, role: "user" })).status, 201);
    assert.equal((await d.ask("POST", "/gw/login/start", { username: "ada" })).json.scheme, KDF.scheme);
    assert.deepEqual((await admin.ask("GET", "/gw/vault")).json.oldClients.map((c) => c.client), [early]);
  } finally { await gw.end(); }
});

test("(10) back to a gateway from before and forward again: a password it set works, the vault treats it as a reset", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-sign-in-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, "data"), at = (name) => row({ data }, name);
  users.initUsers(data);
  const keys = await passwordKeys(PW);
  const ids = ["ada", "bob"].map((username) => users.createUser({ username, proof: keys.proof, salt: keys.salt, iterations: keys.iterations }).id);
  for (const id of ids) {
    store.createVault(id, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: "s1.", keyId: "k" }, proof: users.passwordState(id).wrapProof });
    store.putEntries(id, [{ id: "e1", rev: 0, keyGen: 1, sites: ["https://a.example.com"], username: "", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.", scopes: [{ kind: "all", id: "" }], standing: { keyId: "k", sealed: "s1.", withTotp: false } }], "entry");
  }
  const untouched = at("bob");
  setAsBefore(data, "ada", "set-by-old-gateway");
  users.initUsers(data);
  assert.deepEqual(users.signInStart("ada"), { scheme: KDF.legacy, salt: null, iterations: null });
  const found = await users.verifyLogin("ada", { password: "set-by-old-gateway" });
  assert.equal(found?.id, ids[0], "the password the admin set there opens the account");
  assert.deepEqual([at("ada").raw_seen_at > 0, users.passwordState(ids[0]).needsNew, store.hasStanding(ids[0]), store.passwordWrap(ids[0]).state, store.readLog(ids[0])[0].kind], [true, true, false, "former", "password-reset"]);
  assert.deepEqual([at("bob"), store.hasStanding(ids[1]), store.passwordWrap(ids[1]).state], [untouched, true, "current"], "an account the old gateway did not touch");
  users.initUsers(data);
  assert.equal(store.readLog(ids[0]).filter((r) => r.kind === "password-reset").length, 1, "once, not at every start");
  // From there on as every account from before: it moves at the next sign-in, and with a vault the readable password is over.
  const fresh = await passwordKeys("set-by-old-gateway");
  assert.equal(await users.upgradeSignIn(found, "set-by-old-gateway", fresh), true);
  assert.equal((await users.verifyLogin("ada", { proof: fresh.proof }))?.id, ids[0]);
  assert.equal(await users.verifyLogin("ada", { password: "set-by-old-gateway" }), null);
  users.initUsers(data);
  assert.equal(at("ada").kdf_scheme, KDF.scheme);
});

test("(11) the phones of the sessions that end or run out get no notifications any more; the caller's own does", async () => {
  const { gw, ids, dev } = await setup(["admin", "ada"]);
  try {
    const phones = () => gw.users.listPushDevices(ids.ada).map((p) => p.installationId).sort();
    const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
    const register = (d, n) => d.ask("PUT", "/gw/push/devices/current", { installationId: id(n), token: String(n).repeat(64), environment: "production", locale: "en" });
    const d = dev(), lost = dev(), admin = dev();
    const { keys } = await move(d, "ada");
    await lost.signIn("ada", PW);
    await admin.ask("POST", "/gw/login", { username: "admin", password: PW });
    for (const [who, n] of [[d, 1], [lost, 2]]) assert.equal((await register(who, n)).status, 200);
    const next = await passwordKeys(NEW), again = await passwordKeys(`${NEW} again`);
    assert.equal((await d.ask("POST", "/gw/account/password", changeBody(keys, next))).status, 200);
    assert.deepEqual(phones(), [id(1)]);
    assert.equal((await d.ask("POST", "/gw/account/password", changeBody(next, again))).status, 200);
    assert.deepEqual(phones(), [id(1)], "the caller's phone belongs to its new session");

    // A device is taken out: its session's phone, and one that is only known by its installation (its session is long over).
    assert.equal((await d.createVault(again)).status, 200);
    const wrapId = crypto.randomUUID(), wayKey = crypto.randomBytes(32), taken = dev();
    await taken.signIn("ada", `${NEW} again`);
    taken.vaultKey = d.vaultKey;
    const wrap = { id: wrapId, kind: "device", keyGen: 1, label: "phone", deviceId: id(3), platform: "ios", cipher: sealWrap(wayKey, d.vaultKey, { kind: "device", userId: ids.ada, wrapId, keyGen: 1 }) };
    assert.equal((await taken.vault("POST", "/gw/vault/wraps", wrap)).status, 200);
    await register(taken, 3); await register(taken, 4);
    const other = dev();
    await other.signIn("ada", `${NEW} again`);
    await register(other, 5);
    assert.equal((await d.vault("DELETE", `/gw/vault/wraps/${wrapId}`, {})).json.sessions, 1);
    assert.deepEqual(phones(), [id(1), id(5)]);
    // Signed out; run out and used once more; run out and never used again: the sweep, at the start as well.
    assert.equal((await other.ask("POST", "/gw/logout", {})).status, 200);
    assert.deepEqual(phones(), [id(1)], "signed out, and still notified");
    const runOut = (d) => { const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 }); try { return db.prepare("UPDATE sessions SET last_seen = last_seen - ? WHERE token_hash = ?").run(31 * 24 * 3600_000, crypto.createHash("sha256").update(d.cookie.split("=")[1]).digest("hex")).changes; } finally { db.close(); } };
    const late = dev(), never = dev();
    for (const [who, n] of [[late, 6], [never, 7]]) { await who.signIn("ada", `${NEW} again`); await register(who, n); assert.equal(runOut(who), 1); }
    assert.equal((await late.ask("GET", "/gw/me")).status, 401);
    assert.deepEqual(phones(), [id(1), id(7)], "the session is over, the phone still notified");
    await gw.drain();
    await gw.start();
    assert.deepEqual(phones(), [id(1)], "a phone that was put away is notified for good");
    const chief = dev();
    await chief.ask("POST", "/gw/login", { username: "admin", password: PW });

    assert.equal((await chief.ask("POST", `/gw/admin/users/${ids.ada}/password`, { password: "given-by-admin-1" })).status, 200);
    assert.deepEqual(phones(), []);
    // Locked, because a phone was lost: unlocked again, it stays without notifications.
    const gone = dev();
    await gone.signIn("ada", "given-by-admin-1");
    assert.equal((await register(gone, 8)).status, 200);
    for (const locked of [true, false]) assert.equal((await chief.ask("PATCH", `/gw/admin/users/${ids.ada}`, { locked })).status, 200);
    assert.deepEqual(phones(), [], "the lock ended the session and left its phone");
    // A lock of an earlier version left the phone behind; one from before phones belonged to a session stays.
    await gw.drain();
    const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 });
    try {
      const row = db.prepare("INSERT INTO push_devices (installation_id, user_id, token, environment, locale, created_at, last_seen, session) VALUES (?, ?, ?, 'production', 'en', 1, 1, ?)");
      row.run(id(8), ids.ada, "8".repeat(64), "f".repeat(64));
      row.run(id(9), ids.ada, "9".repeat(64), null);
    } finally { db.close(); }
    await gw.start();
    assert.deepEqual(phones(), [id(9)], "a phone without a session is notified for good");
  } finally { await gw.end(); }
});

test("(3) apps before 0.16: scheme 1 as ever, scheme 2 works and is noted, with a vault refused like a wrong password", async () => {
  const { gw, ids, dev } = await setup(["ada", "bob"]);
  try {
    const old = () => dev(OLD_APP);
    const raw = (d, username, password) => d.ask("POST", "/gw/login", { username, password });
    // scheme 1
    assert.equal((await raw(old(), "bob", PW)).status, 200);
    assert.equal(row(gw, "bob").kdf_scheme, KDF.legacy, "an old app does not move an account");
    // scheme 2, no vault
    const d = dev();
    const { keys } = await move(d, "ada");
    const next = await passwordKeys(NEW);
    assert.equal((await d.ask("POST", "/gw/account/password", changeBody(keys, next))).status, 200);
    assert.equal(row(gw, "ada").raw_seen_at, null, "an own password the server has never seen");
    assert.equal((await d.ask("GET", "/gw/vault")).json.needsNewPassword, false);
    assert.equal((await raw(old(), "ada", "wrong-123")).status, 401);
    assert.equal(row(gw, "ada").raw_seen_at, null, "a wrong one is not the password");
    const open = old();
    assert.equal((await raw(open, "ada", NEW)).status, 200);
    assert.ok(row(gw, "ada").raw_seen_at > 0, "the server has seen it now");
    assert.equal((await d.ask("GET", "/gw/vault")).json.needsNewPassword, true);
    assert.equal((await d.createVault(next)).code, "NEW_PASSWORD");
    // with a vault
    const third = await passwordKeys(`${NEW} again`);
    assert.equal((await d.ask("POST", "/gw/account/password", changeBody(next, third))).status, 200);
    assert.equal((await d.createVault(third)).status, 200);
    assert.equal((await raw(open, "ada", NEW)).status, 401, "(the open app's session ended with the change)");
    const right = await raw(old(), "ada", `${NEW} again`), bad = await raw(old(), "ada", "wrong-123"), unknown = await raw(old(), "nobody", "wrong-123");
    assert.deepEqual([right.status, right.json], [401, { error: LEGACY_REFUSAL }]);
    assert.deepEqual([bad.status, bad.json, unknown.status, unknown.json], [right.status, right.json, right.status, right.json], "the refusal tells the right password from a wrong one");
    assert.equal(right.text.includes("vault"), false);
    assert.ok(row(gw, "ada").raw_seen_at > 0, "refused, but seen: the vault asks for a new password");
    assert.equal((await d.ask("GET", "/gw/me")).status, 200, "existing sessions keep working");
    const erase = await d.ask("POST", "/gw/account/delete", { password: `${NEW} again` });
    assert.deepEqual([erase.status, erase.json], [403, { error: "Wrong password. If your app is older than 0.16, update it first." }]);
    assert.deepEqual((await d.ask("POST", "/gw/account/delete", { password: "wrong-123" })).json, erase.json, "the refusal tells the right password from a wrong one");
    assert.ok(gw.users.getUser(ids.ada), "deleted with a password that must not be accepted");
    // The brake counts the refusal like any wrong password, otherwise its counting would tell them apart.
    let last;
    for (let i = 0; i < 10; i++) last = await raw(old(), "ada", `${NEW} again`);
    assert.equal(last.status, 429);
  } finally { await gw.end(); }
});

test("(4) the own change: the old proof decides, all other sessions and their streams end, the caller goes on", async () => {
  const { gw, dev } = await setup(["ada", "bob"]);
  try {
    const d = dev(), other = dev(), late = dev();
    const { keys } = await move(d, "ada");
    await other.signIn("ada", PW);
    const next = await passwordKeys(NEW);
    const change = (body) => d.ask("POST", "/gw/account/password", body);
    const before = row(gw, "ada");
    assert.equal((await late.ask("POST", "/gw/account/password", changeBody(keys, next))).status, 401, "without a session");
    assert.deepEqual([(await change(changeBody(next, next))).code, (await change(changeBody(keys, keys))).code, (await change({ ...changeBody(keys, next), extra: 1 })).code,
      (await change({ ...changeBody(keys, next), iterations: 10 })).code, (await change({ currentProof: keys.proof, password: NEW })).code], ["BODY", "BODY", "BODY", "BODY", "BODY"]);
    const wrong = await change(changeBody({ proof: Buffer.alloc(32, 1).toString("base64url") }, next));
    assert.deepEqual([wrong.status, wrong.code], [403, "PROOF"]);
    assert.deepEqual(row(gw, "ada"), before);
    assert.equal((await other.ask("GET", "/gw/me")).status, 200);

    const stream = await gw.connect();
    stream.write(`GET /api/events HTTP/1.1\r\nHost: x\r\nCookie: ${other.cookie}\r\n\r\n`);
    assert.ok(await stream.waitForTruthy(/hallo/), "the other device's event stream is open");
    const cookie = d.cookie;
    const done = await change(changeBody(keys, next));
    assert.deepEqual([done.status, done.json], [200, { ok: true, vaultPassword: "none" }]);
    await withBrake(stream.whenClosed, "the other device's event stream survived the change");
    assert.notEqual(d.cookie, cookie);
    assert.equal((await d.ask("GET", "/gw/me")).status, 200, "the caller lost its session");
    assert.equal((await other.ask("GET", "/gw/me")).status, 401);
    d.cookie = cookie;
    assert.equal((await d.ask("GET", "/gw/me")).status, 401, "the old session of the caller still opens");
    assert.equal((await dev().signIn("ada", PW)).status, 401);
    assert.equal((await dev().signIn("ada", NEW)).status, 200);
    // Two changes at the same instant from the same password: one.
    const e = dev();
    const now = await e.signIn("ada", NEW);
    const two = await Promise.all([1, 2].map(async (i) => e.ask("POST", "/gw/account/password", changeBody(now.keys, await passwordKeys(`${NEW} ${i}`)))));
    assert.equal(two.filter((r) => r.status === 200).length, 1, JSON.stringify(two.map((r) => r.json)));

    // An account that still has scheme 1 has no proof to show.
    const b = dev(OLD_APP);
    await b.ask("POST", "/gw/login", { username: "bob", password: PW });
    assert.equal((await b.ask("POST", "/gw/account/password", changeBody(keys, next))).code, "SIGN_IN_AGAIN");
  } finally { await gw.end(); }
});

test("(5) setup and administration: the proof or the password, never a mix; an admin's password is provisional until the user's own", async () => {
  const gw = await prepareSetup();
  try {
    await gw.start();
    const admin = newDevice(gw.base), setupToken = fs.readFileSync(path.join(gw.data, "setup-token"), "utf8").trim();
    const own = await passwordKeys(PW);
    const proofOnly = ({ proof, salt, iterations }) => ({ proof, salt, iterations });
    assert.equal((await admin.ask("POST", "/gw/setup", { username: "admin", password: PW, ...proofOnly(own), setupToken })).status, 400);
    assert.equal((await admin.ask("POST", "/gw/setup", { username: "admin", ...proofOnly(own), setupToken })).status, 201);
    assert.equal((await newDevice(gw.base).signIn("admin", PW)).status, 200);
    assert.equal((await admin.ask("GET", "/gw/info")).json.user.provisional, false);

    const given = await passwordKeys("given-by-admin-1");
    const create = (body) => admin.ask("POST", "/gw/admin/users", body);
    assert.match((await create({ username: "ada", role: "user", password: PW, proof: given.proof })).json.error, /unknown field: proof/);
    assert.match((await create({ username: "ada", role: "user", proof: given.proof })).json.error, /Required field missing: salt, iterations/);
    assert.match((await create({ username: "ada", role: "user", ...proofOnly(given), iterations: 1 })).json.error, /agreed form/);
    const made = await create({ username: "ada", role: "user", ...proofOnly(given) });
    assert.equal(made.status, 201);
    const d = newDevice(gw.base);
    const first = await d.signIn("ada", "given-by-admin-1");
    assert.deepEqual([first.status, first.json.user.provisional], [200, true]);
    assert.equal((await d.ask("GET", "/gw/info")).json.user.provisional, true);
    assert.equal((await d.createVault(first.keys)).code, "NEW_PASSWORD", "an admin knows this password");
    const next = await passwordKeys(NEW);
    assert.equal((await d.ask("POST", "/gw/account/password", changeBody(first.keys, next))).status, 200);
    assert.equal((await d.ask("GET", "/gw/info")).json.user.provisional, false);

    // A reset from an app before 0.16: the account keeps its proof (its devices would not go back to the readable password).
    const reset = (body) => admin.ask("POST", `/gw/admin/users/${made.json.id}/password`, body);
    assert.match((await reset({ password: PW, ...proofOnly(given) })).json.error, /unknown field/);
    assert.equal((await reset({ password: "reset-by-admin" })).status, 200);
    assert.equal((await d.ask("GET", "/gw/me")).status, 401);
    const after = row(gw, "ada");
    assert.deepEqual([after.kdf_scheme, after.provisional, after.raw_seen_at > 0], [KDF.scheme, 1, true]);
    assert.equal((await newDevice(gw.base).signIn("ada", "reset-by-admin")).status, 200);
    assert.equal((await reset(proofOnly(given))).status, 200);
    assert.deepEqual([row(gw, "ada").raw_seen_at, row(gw, "ada").provisional], [null, 1]);
    // An admin's own password set there is their own.
    const self = (await admin.ask("GET", "/gw/admin/administration")).json.user.find((u) => u.itself).id;
    assert.equal((await admin.ask("POST", `/gw/admin/users/${self}/password`, proofOnly(next))).status, 200);
    assert.equal(row(gw, "admin").provisional, 0);
  } finally { await gw.end(); }
});

test("(6) neither the database nor the log holds a password or a proof", async () => {
  const { gw, dev } = await setup();
  try {
    const d = dev();
    const { keys } = await move(d, "ada");
    const next = await passwordKeys(NEW);
    await dev().signIn("ada", PW);
    await dev().signIn("ada", "wrong-placeholder");
    await d.ask("POST", "/gw/account/password", changeBody(keys, next));
    await d.createVault(next);
    await d.ask("POST", "/gw/account/password", changeBody(next, keys)); // refused: the wrap is missing
    await dev(OLD_APP).ask("POST", "/gw/login", { username: "ada", password: NEW });
    await fetch(`${gw.base}/gw/login`, { method: "POST", headers: { "content-type": "application/json" }, body: `{"username":"ada","password":"${NEW}"` }); // broken JSON
    await gw.drain();
    const files = fs.readdirSync(gw.data).filter((f) => f.startsWith("gateway.db"));
    assert.ok(files.length >= 1);
    const found = [];
    for (const [what, secret] of Object.entries({ password: PW, "new password": NEW, proof: keys.proof, "new proof": next.proof })) {
      for (const [place, content] of [...files.map((f) => [f, fs.readFileSync(path.join(gw.data, f))]), ["log", Buffer.from(gw.log())]]) {
        for (const form of [Buffer.from(secret), Buffer.from(secret, "base64url")]) if (form.length > 6 && content.includes(form)) found.push(`${what} in ${place}`);
      }
    }
    assert.deepEqual(found, []);
    assert.ok(fs.readFileSync(path.join(gw.data, files[0])).includes(Buffer.from(next.salt)), "the search finds what is there");
  } finally { await gw.end(); }
});

test("(7) the account is deleted with the proof; a wrong one deletes nothing", async () => {
  const { gw, ids, dev } = await setup(["admin", "ada"]);
  try {
    const d = dev();
    const { keys } = await move(d, "ada");
    const erase = (body) => d.ask("POST", "/gw/account/delete", body);
    const wrong = await erase({ proof: Buffer.alloc(32, 3).toString("base64url") });
    assert.deepEqual([wrong.status, wrong.code], [403, "PASSWORD"]);
    assert.equal((await erase({ proof: keys.proof, password: PW })).status, 400);
    assert.equal((await d.ask("GET", "/gw/me")).status, 200);
    assert.equal((await erase({ proof: keys.proof })).status, 202);
    assert.ok(await gw.waitUntil(() => !gw.users.getUser(ids.ada)));
  } finally { await gw.end(); }
});

test("(8) which app a session belongs to: how it signed in counts, then what it says about itself", async () => {
  const { gw, dev } = await setup();
  try {
    const app = dev(OLD_APP), web = dev();
    await app.ask("POST", "/gw/login", { username: "ada", password: PW });
    await move(web, "ada"); // offers its proof: a client of today
    const { oldClients } = (await web.ask("GET", "/gw/vault")).json;
    assert.deepEqual(oldClients.map((c) => c.client), [OLD_APP["x-cbase-client"]]);
    // Updated: the same session names its new version at the next request.
    await app.ask("GET", "/gw/me", undefined, { "x-cbase-client": "ios/0.16.0 (800); api=3" });
    const old = async () => (await web.ask("GET", "/gw/vault")).json.oldClients.map((c) => c.client);
    assert.deepEqual(await old(), []);
    // An app that says level 3 and sends the readable password all the same, and a page that says nothing.
    const early = "ios/0.16.0 (790); api=3";
    for (const headers of [{ "x-cbase-client": early }, {}]) assert.equal((await dev(headers).ask("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    assert.deepEqual((await old()).sort(), [early, null].sort());
    assert.equal((await dev().signIn("ada", PW)).status, 200);
    assert.equal((await old()).length, 2, "a sign-in with the proof counts as an old one");
  } finally { await gw.end(); }
  assert.deepEqual([isOldClient("ios/1 (1); api=1"), isOldClient("ios/1 (1); api=3"), isOldClient(null), isOldClient("curl")], [true, false, false, false]);
  assert.equal(clientOf({ headers: { "x-cbase-client": `x${"y".repeat(100)}` } }), null);
  assert.equal(newSalt().length, 22);
});
