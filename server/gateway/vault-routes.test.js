// The routes of the password vault (vault-routes.js, vault-store.js) against the REAL gateway; the device is vault-device.mjs.
//   (1) THE LIST: every changing route of vault-contract.js, asked with a valid session but without what it needs — nothing, a wrong
//       header, another user's header, a wrong proof — is refused and leaves every vault table as it was. A route without a line in
//       BODIES here is red, so a new one is covered the day it is added.
//   (2) without a session 401; with the session gone while the body was under way 401; unknown keys and ids in another form 400
//   (3) set-up, sync and the entry's life: revisions, `since`, tombstones, a stale `rev` ⇒ 409 with the row as it is, all or none in an
//       import; another vault or a restored backup ⇒ the full state
//       `accessRev` counts every change of the places and of the permission, also by the write itself and by an admin's reset, and nothing else; a write that
//       saw another one is refused like a stale `rev`, alone and in a batch, and leaves every table as it was
//   (4) another user's entry, wrap and grant ⇒ 404
//   (5) the password wrap: only against the proof it was made with; sealed in the file; after an admin's reset the former password opens it, and
//       neither a new wrap nor a rotation takes the password the admin knows
//   (6) a password change with a vault: without the wrap 409 and NOTHING changed; with it the new password opens the vault, the old one does not
//   (7) standing copies: gone from the file when switched off, ended by a new revision, by an admin's reset (with a line in the log for each), by deleting the entry
//   (8) the key file missing ⇒ no new one, standing off, `locked`; the change of the password still goes through
//   (9) a device taken out loses its sessions and streams, not the caller's; rotation needs the whole vault and ends every other way in
//  (10) limits, each reached and one more; every value at its limit in one entry; bodies that are too large; the vault goes with the account
//  (11) rotation, reset and password change are one step each: a failing last write leaves every table as it was
//  (12) the sweep runs at the start; rows of a user an older gateway deleted go
//  (13) the check of answers against the sheet (newDevice.ask, so in every test here) notices a key too many or too few
//
// Sabotages, each seen red: `if (!open()) return locked()` out of handle ⇒ (1); authMatches always true ⇒ (1); needs "session" for `scopes` in the
// contract ⇒ (1) (through the list's own rule in vault-vectors.test.js); signedIn() after the body dropped, or after the check of the password, or the comparison of `checked` there ⇒ (2); `row.rev !== rev` out of put
// ⇒ (3); the transaction out of putEntries ⇒ (3); `row.access_rev !== accessRev` out of put, countingAccess out of put, setScopes or setStanding, the permission or the
// code out of accessOf, the count or the new revision out of dropStanding, the rule for `accessRev` out of entryFault ⇒ (3); `user_id = ?` out of rowOf ⇒ (4); former.proof_hash replaced by the account's ⇒ (5); the seal
// around the wrap left out ⇒ (5); the VAULT_REWRAP refusal dropped ⇒ (6); secure_delete off ⇒ (7); endStanding out of vaultAfterReset, or dropStanding in its place (no line in the log) ⇒ (7);
// `writeStanding` skipped in put ⇒ (7); deleteDeviceSessions without `except` ⇒ (9); the completeness check out of rotate ⇒ (9); deleteVault out of
// deleteUser ⇒ (10); NEW_PASSWORD out of rewrap or rotate ⇒ (5); `tooLong` out of putEntry ⇒ (10); LIMITS.entries not asked ⇒ (10); the epoch, or pruned_revision, not
// compared ⇒ (3); ids in any case ⇒ (2); requestId out of the log ⇒ (3); the transaction out of rotate, resetPassword, changePassword ⇒ (11); closeStreams out of
// removeWrap, bindSession out of usedWrap ⇒ (9); no sweep at the start, orphaned rows kept ⇒ (12); `useless` out of putEntry or standingOn ⇒ (7); the state of the key not asked in the tick, or no farewell ⇒ (8b).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { DatabaseSync } from "node:sqlite";
import { prepareSetup } from "./gateway-harness.mjs";
import { CODES, LIMITS, ROUTES, VAULT_HEADER } from "./vault-contract.js";
import { serverKey } from "./vault-key.js";
import { vaultRoutes } from "./vault-routes.js";
import * as store from "./vault-store.js";
import { authHash, passwordWraps } from "./vault-wraps.js";
import * as users from "./users.js";
import { answerFault, newDevice, openEntry, openWrap, passwordKeys, sealAside, sealEntry, sealWrap, vaultAuthOf } from "./vault-device.mjs";

const PW = "anchor velvet cactus orbit tulip";
const TABLES = ["vaults", "vault_wraps", "vault_entries", "vault_scopes", "vault_standing", "vault_log", "vault_never", "vault_aside"];
/** Creates users that sign in with a proof (the server has never seen the password). */
async function setup(names, options) {
  const gw = await prepareSetup(options);
  const keys = await passwordKeys(PW);
  const ids = {};
  for (const n of names) ids[n] = gw.users.createUser({ username: n, proof: keys.proof, salt: keys.salt, iterations: keys.iterations, role: n === "admin" ? "admin" : "user" }).id;
  await gw.start();
  const signIn = async (name, password = PW) => { const d = newDevice(gw.base); const r = await d.signIn(name, password); assert.equal(r.status, 200); d.keys = r.keys; d.userId = ids[name]; return d; };
  return { gw, ids, keys, signIn, async withVault(name) { const d = await signIn(name); assert.equal((await d.createVault(d.keys)).status, 200); return d; } };
}
function dump(gw) {
  const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { readOnly: true, timeout: 5_000 });
  try { return Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }))])); } finally { db.close(); }
}
const secretFile = (gw) => Buffer.concat(fs.readdirSync(gw.data).filter((f) => f.startsWith("gateway.db")).map((f) => fs.readFileSync(path.join(gw.data, f))));
const deviceWrap = (d, over = {}) => {
  const id = crypto.randomUUID(), wayKey = crypto.randomBytes(32);
  return { wayKey, body: { id, kind: "device", keyGen: d.keyGen, label: "phone", deviceId: "device-0001", platform: "ios", cipher: sealWrap(wayKey, d.vaultKey, { kind: "device", userId: d.userId, wrapId: id, keyGen: d.keyGen }), ...over } };
};
const wrapFor = (d, keys, vaultKey = d.vaultKey, keyGen = d.keyGen) => { const id = crypto.randomUUID(); return { id, cipher: sealWrap(keys.kek, vaultKey, { kind: "password", userId: d.userId, wrapId: id, keyGen }) }; };

test("(1) every changing route of the contract refuses a session that shows nothing else, and changes nothing", async (t) => {
  const { gw, withVault } = await setup(["ada", "bob"]);
  try {
    const d = await withVault("ada"), bob = await withVault("bob");
    const { id } = await d.add();
    const wrap = deviceWrap(d).body;
    assert.equal((await d.vault("POST", "/gw/vault/wraps", wrap)).status, 200);
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/standing`, { rev: 1, password: "placeholder-secret", totp: null })).status, 200);
    const next = d.entryBody(id, { rev: 1, accessRev: 2, password: "placeholder-new" }); // 2: the permission was switched on
    const newKey = crypto.randomBytes(32);
    // A body that would succeed with the vault open. `proof` is put in below.
    const BODIES = {
      create: { vaultAuth: vaultAuthOf(newKey), wrap: wrapFor(d, d.keys) },
      deleteAll: {}, rewrap: { wrap: wrapFor(d, d.keys) },
      rotate: { keyGen: 2, vaultAuth: vaultAuthOf(newKey), wrap: wrapFor(d, d.keys, newKey, 2), entries: [{ id, rev: 1, cipher: next.cipher }] },
      addWrap: deviceWrap(d, { deviceId: "device-0002" }).body, usedWrap: {}, removeWrap: {}, putEntry: next, deleteEntry: { rev: 1 },
      importEntries: { entries: [{ id: crypto.randomUUID(), ...d.entryBody(crypto.randomUUID()) }] }, scopes: { scopes: [{ kind: "workspace", id: "w1" }] },
      domains: { domains: ["example.com"] }, standingOn: { rev: 1, password: "placeholder-secret", totp: null }, standingOff: {}, exported: { count: 1 },
      approve: { entryId: id, sealed: "v1.AAAA" }, declineRequest: {},
      never: { origin: "https://shop.example.com", on: true }, dropAside: {},
      putAside: { kind: "new", entryId: null, origin: "https://shop.example.com", username: "ada", keyGen: d.keyGen, cipher: sealAside(d.vaultKey, "placeholder", { userId: d.userId, id, keyGen: d.keyGen, kind: "new", origin: "https://shop.example.com", entryId: null }) },
    };
    const target = (r) => r.path.replace(":id", r.path.includes("/wraps/") ? wrap.id : id);
    const before = dump(gw);
    const wrongProof = Buffer.alloc(32, 5).toString("base64url");
    const changing = ROUTES.filter((r) => r.changes);
    for (const r of changing) {
      assert.ok(Object.hasOwn(BODIES, r.id), `${r.id}: a changing route without a body in this test`);
      if (r.needs === "session") { assert.ok(r.why, r.id); continue; }
      const headers = r.needs.includes("vault") ? [{}, { [VAULT_HEADER]: vaultAuthOf(newKey) }, { [VAULT_HEADER]: vaultAuthOf(bob.vaultKey) }, { [VAULT_HEADER]: "" }] : [{}];
      for (const header of headers) {
        // Where a proof counts too: a wrong one. (vault+proof with the right proof: the header alone is missing.)
        const proofs = !r.needs.includes("proof") ? [undefined] : r.needs === "vault+proof" ? [d.keys.proof] : [wrongProof];
        for (const proof of proofs) {
          const a = await d.ask(r.method, target(r), { ...BODIES[r.id], ...(proof ? { proof } : {}) }, header);
          assert.equal(a.status, 403, `${r.id} with ${JSON.stringify(header)}: ${a.status} ${a.text}`);
          assert.ok(["VAULT_LOCKED", "PROOF"].includes(a.code), `${r.id}: ${a.text}`);
        }
      }
      if (r.needs === "vault+proof") assert.equal((await d.vault(r.method, target(r), { ...BODIES[r.id], proof: wrongProof })).code, "PROOF", `${r.id}: the header alone was enough`);
      assert.deepEqual(dump(gw), before, `${r.id} changed something`);
    }
    // The other side: the same bodies are good, it is the missing key that refused them.
    for (const rid of ["putEntry", "scopes", "domains", "standingOff", "exported", "addWrap", "usedWrap", "putAside", "dropAside"]) {
      const r = changing.find((x) => x.id === rid);
      const body = rid === "putEntry" ? next : BODIES[rid];
      assert.equal((await d.vault(r.method, target(r), body)).status, 200, rid);
    }
    t.diagnostic(`${changing.length} changing routes`);
  } finally { await gw.end(); }
});

test("(2) no session, a session that ended while the body was under way, unknown keys and methods", async () => {
  const { gw, withVault } = await setup(["admin", "ada"]);
  try {
    const d = await withVault("ada");
    for (const r of ROUTES) {
      const a = await newDevice(gw.base).ask(r.method, r.path.replace(":id", crypto.randomUUID()), r.method === "GET" ? undefined : {});
      assert.equal(a.status, 401, r.id);
      if (r.method === "GET") continue;
      const odd = await d.vault(r.method, r.path.replace(":id", crypto.randomUUID()), { ...Object.fromEntries(r.body.map((k) => [k, null])), surprise: 1 });
      assert.deepEqual([odd.status, odd.code], [400, "BODY"], r.id);
    }
    assert.equal((await d.ask("PATCH", "/gw/vault", {})).status, 405);
    // An id in another spelling is no entry of somebody else: Swift writes UUIDs in upper case, and the bound data would keep that.
    const upper = crypto.randomUUID().toUpperCase();
    for (const [m, p, body] of [["PUT", "/gw/vault/entries/not-an-id/scopes", { scopes: [] }], ["PUT", `/gw/vault/entries/${upper}`, d.entryBody(upper)], ["DELETE", `/gw/vault/wraps/${upper}`, {}], ["GET", `/gw/vault/grants/${upper}`],
      ["POST", "/gw/vault/requests/short/open", {}], ["POST", "/gw/vault/import", { entries: [{ id: upper, ...d.entryBody(upper) }] }]]) {
      const r = await d.vault(m, p, body);
      assert.deepEqual([r.status, r.code], [400, "BODY"], p);
      assert.match(r.json.error, /lower case|16 to 64/, p);
    }
    const before = dump(gw);
    // halfRequest sends no vault header, so this one takes the proof: the check would succeed, the session is gone.
    const half = await gw.halfRequest("DELETE", "/gw/vault", d.cookie.split("=")[1], { proof: d.keys.proof });
    assert.equal((await d.ask("POST", "/gw/logout", {})).status, 200);
    const late = await half.rest();
    assert.equal(late.status, 401);
    assert.deepEqual(dump(gw), before, "a request whose session ended went on");
  } finally { await gw.end(); }
});

test("(2) what was found out before a wait is asked again after it: the body, the check of the password", async (t) => {
  // The route table on its own: the test ends the session, or sets another password, exactly while the gateway waits.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-vault-wait-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  users.initUsers(path.join(root, "data"));
  const keys = await passwordKeys(PW), auth = vaultAuthOf(crypto.randomBytes(32));
  const { id: uid } = users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
  const key = serverKey({ file: path.join(root, "secrets", "k"), dataDir: path.join(root, "data"), sealedKeyIds: store.sealedKeyIds });
  const wraps = passwordWraps({ key });
  const make = () => store.createVault(uid, { authHash: authHash(auth), wrap: wraps.sealed(uid, { id: "w", cipher: "v1." }, 1), proof: users.passwordState(uid).wrapProof });
  let session, duringBody, duringCheck;
  const handle = vaultRoutes({
    users, key, wraps, sessionOf: () => session, sessionTokenOf: () => "t", closeStreams() {}, grants: { forget() {}, ownedChanged() {} },
    send: (res, status, json) => { res.push([status, json.code ?? null]); },
    readBody: async (req) => { duringBody?.(); return req.body; },
    prove: async (_req, res, _name, check) => { const right = await check(); duringCheck?.(); if (!right) res.push([403, "PROOF"]); return right; },
  });
  const ask = async (method, pathname, body, headers = {}, change = {}) => {
    session = { user: { id: uid, username: "ada" } };
    ({ duringBody, duringCheck } = { duringBody: null, duringCheck: null, ...change });
    const res = [];
    await handle({ method, headers, body }, res, new URL(pathname, "http://gateway"), session);
    assert.equal(res.length, 1);
    return res[0];
  };
  const over = () => { session = null; }, open = { [VAULT_HEADER]: auth };
  assert.equal(make().revision, 1);
  assert.deepEqual(await ask("POST", "/gw/vault/exported", { count: 1 }, open, { duringBody: over }), [401, null], "signed out while the body was under way");
  assert.equal(store.readLog(uid).length, 1);
  assert.deepEqual(await ask("DELETE", "/gw/vault", { proof: keys.proof }, {}, { duringCheck: over }), [401, null], "signed out while the password was checked");
  const next = await users.newCredential(await passwordKeys("another placeholder"));
  assert.deepEqual(await ask("DELETE", "/gw/vault", { proof: keys.proof }, {}, { duringCheck: () => users.resetPassword(uid, next) }), [403, "PROOF"], "an admin set another password while the old one was checked");
  assert.equal(store.hasVault(uid), true);
  assert.deepEqual(await ask("POST", "/gw/vault/exported", { count: 1 }, open), [200, null], "the other side: without a change it goes through");
});

test("(3) the life of an entry: revisions, what changed since, a stale write, an import that is all or none", async () => {
  const { gw, signIn } = await setup(["ada"]);
  try {
    const d = await signIn("ada");
    assert.deepEqual((await d.ask("GET", "/gw/vault")).json, { exists: false, userId: d.userId, needsNewPassword: false, standing: { key: "none" }, oldClients: [] });
    assert.deepEqual([(await d.ask("GET", "/gw/vault/log")).code, (await d.vault("POST", "/gw/vault/exported", { count: 1 })).code], ["NO_VAULT", "NO_VAULT"]);
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${crypto.randomUUID()}`, {})).status, 400);
    assert.equal((await d.createVault(d.keys)).status, 200);
    assert.equal((await d.ask("POST", "/gw/vault", { proof: d.keys.proof, vaultAuth: vaultAuthOf(crypto.randomBytes(32)), wrap: wrapFor(d, d.keys) })).code, "VAULT_EXISTS");
    const { id, status, json } = await d.add({ sites: ["https://shop.example.com", "https://a.example.com"], username: "ada@example.com" });
    assert.deepEqual([status, json.entry.rev, json.entry.sites], [200, 1, ["https://a.example.com", "https://shop.example.com"]]);
    let epoch = "";
    const read = async (since) => (await d.ask("GET", `/gw/vault${since ? `?since=${since}&epoch=${epoch}` : ""}`)).json;
    const all = await read();
    assert.equal(all.full, true);
    epoch = all.epoch;
    const e = all.entries[0];
    assert.equal(openEntry(d.vaultKey, e.cipher, { ...e, userId: all.userId, entryId: e.id }).password, "placeholder-secret");
    assert.deepEqual((await read(all.revision)).entries, []);

    const second = await d.vault("PUT", `/gw/vault/entries/${id}`, d.entryBody(id, { rev: 1, password: "placeholder-2" }));
    assert.equal(second.json.entry.rev, 2);
    const stale = await d.vault("PUT", `/gw/vault/entries/${id}`, d.entryBody(id, { rev: 1, password: "placeholder-3" }));
    assert.deepEqual([stale.status, stale.code, stale.json.current.rev, stale.json.current.cipher], [409, "REV", 2, second.json.entry.cipher]);
    assert.deepEqual((await read()).entries, [second.json.entry], "a stale write changed the row");
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${crypto.randomUUID()}`, d.entryBody(id, { rev: 3 }))).code, "NOT_FOUND");
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}`, { ...d.entryBody(id, { rev: 2 }), keyGen: 2 })).code, "KEY_GEN");

    // Scopes and domains stand beside the ciphertext: the revision it is bound to stays.
    const scoped = await d.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p1" }, { kind: "workspace", id: "w1" }] });
    assert.deepEqual([scoped.json.entry.rev, scoped.json.entry.scopes.length], [2, 2]);
    const since = await read(second.json.revision);
    assert.deepEqual([since.full, since.entries.map((x) => x.id)], [false, [id]]);

    const batch = (n, last = {}) => Array.from({ length: n }, (_, i) => { const x = crypto.randomUUID(); return { id: x, ...d.entryBody(x, { username: `u${i}` }), ...(i === n - 1 ? last : {}) }; });
    const before = dump(gw);
    const failed = await d.vault("POST", "/gw/vault/import", { entries: batch(3, { id }) }); // the last one exists
    assert.deepEqual([failed.status, failed.code, failed.json.id], [409, "REV", id]);
    assert.deepEqual(dump(gw), before, "half an import stayed");
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: batch(3, { rev: 1 }) })).code, "BODY");
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: batch(LIMITS.importBatch + 1) })).code, "BODY");
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: batch(LIMITS.importBatch) })).status, 200);
    assert.equal((await read()).entries.length, LIMITS.importBatch + 1);

    const point = (await read()).revision;
    assert.equal((await d.vault("DELETE", `/gw/vault/entries/${id}`, { rev: 1 })).code, "REV");
    assert.equal((await d.vault("DELETE", `/gw/vault/entries/${id}`, { rev: 2 })).status, 200);
    assert.deepEqual((await read(point)).entries, [{ id, rev: 3, deleted: true }]);
    assert.equal((await read(point + 1000)).full, true, "a server older than the device (a restored backup) sends everything");
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "all", id: "" }] })).code, "NOT_FOUND");
    assert.equal((await d.ask("GET", `/gw/vault?since=${point}`)).json.full, true, "a device that does not say which vault it knows");
    const log = (await d.ask("GET", "/gw/vault/log")).json.rows;
    assert.deepEqual(log.slice(0, 3).map((r) => r.kind), ["entry-deleted", "imported", "scopes"]);
    assert.equal(log[1].count, LIMITS.importBatch);
    // Deleted and set up again, and past the revision the other device knows: another vault, so all of it.
    assert.equal((await d.vault("DELETE", "/gw/vault", {})).status, 200);
    assert.equal((await d.createVault(d.keys)).status, 200);
    for (let i = 0; i < 6; i++) await d.add({ username: `again${i}` });
    const other = (await d.ask("GET", `/gw/vault?since=4&epoch=${epoch}`)).json;
    assert.deepEqual([other.keyGen, other.revision > 4, other.epoch !== epoch, other.full, other.entries.length], [1, true, true, true, 6]);
  } finally { await gw.end(); }
});

test("(3) accessRev: a write on an old state of the places or the permission is refused and changes nothing", async () => {
  const { gw, ids, signIn, withVault } = await setup(["admin", "ada"]);
  try {
    const TOTP = { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 }, P1 = [{ kind: "project", id: "p1" }], W1 = [{ kind: "workspace", id: "w1" }], EVERYWHERE = [{ kind: "all", id: "" }];
    const d = await withVault("ada"), { id, json } = await d.add({ totp: TOTP }), at = `/gw/vault/entries/${id}`;
    assert.equal(json.entry.accessRev, 1);
    const put = (rev, accessRev, more = {}) => d.vault("PUT", at, d.entryBody(id, { rev, accessRev, totp: TOTP, note: "a note", ...more }));
    /** Refused as REV with the entry as it is, and every table stands as before. */
    const stale = async (...write) => {
      const before = dump(gw), a = await put(...write);
      assert.deepEqual([a.status, a.code], [409, "REV"]);
      assert.deepEqual(a.json.current, (await d.ask("GET", "/gw/vault")).json.entries[0]);
      assert.deepEqual(dump(gw), before, "a refused write left something");
      return a.json.current;
    };
    const access = (r) => { assert.equal(r.status, 200, r.text); const { rev, accessRev, scopes, standing, standingTotp } = r.json.entry; return [rev, accessRev, scopes[0].kind, standing, standingTotp]; };
    const on = (totp) => d.vault("PUT", `${at}/standing`, { rev: 1, password: "placeholder-secret", totp }), copy = { password: "placeholder-secret", totp: null };
    // The permission: on, with the code, the same once more, off, off once more.
    assert.deepEqual(access(await on(null)), [1, 2, "all", true, false]);
    assert.deepEqual(access(await on(TOTP)), [1, 3, "all", true, true]);
    assert.deepEqual(access(await on(TOTP)), [1, 3, "all", true, true], "nothing changed");
    assert.equal((await stale(1, 2, { standing: copy })).standingTotp, true, "the code would fall out unnoticed");
    assert.deepEqual(access(await d.vault("DELETE", `${at}/standing`, {})), [1, 4, "all", false, false]);
    assert.deepEqual(access(await d.vault("DELETE", `${at}/standing`, {})), [1, 4, "all", false, false]);
    assert.equal((await stale(1, 3, { standing: copy })).standing, false, "switched off elsewhere, on again by a note");
    // The places, in another order the same ones.
    assert.deepEqual(access(await d.vault("PUT", `${at}/scopes`, { scopes: P1 })), [1, 5, "project", false, false]);
    assert.deepEqual((await stale(1, 4)).scopes, P1, "restricted elsewhere, everywhere again by a note");
    assert.deepEqual(access(await d.vault("PUT", `${at}/scopes`, { scopes: [...W1, ...P1] })).slice(0, 2), [1, 6]);
    assert.deepEqual(access(await d.vault("PUT", `${at}/scopes`, { scopes: [...P1, ...W1] })).slice(0, 2), [1, 6]);
    // Domains are nobody's right to anything; one from the future is no better than an old one.
    assert.equal((await d.vault("PUT", `${at}/domains`, { domains: ["example.com"] })).json.entry.accessRev, 6);
    await stale(1, 7);
    // The write itself counts when it changes one of the two, and only then.
    assert.deepEqual(access(await put(1, 6, { scopes: [...P1, ...W1] })), [2, 6, "project", false, false]);
    assert.deepEqual(access(await put(2, 6, { standing: copy })), [3, 7, "all", true, false]);
    assert.deepEqual(access(await put(3, 7, { standing: copy })), [4, 7, "all", true, false]);
    assert.deepEqual(access(await put(4, 7)), [5, 8, "all", false, false]);
    // Taken away by the server: an admin's new password. The devices learn of it.
    assert.deepEqual(access(await put(5, 8, { standing: copy })), [6, 9, "all", true, false]);
    const { revision, epoch } = (await d.ask("GET", "/gw/vault")).json, admin = await signIn("admin");
    assert.equal((await admin.ask("POST", `/gw/admin/users/${ids.ada}/password`, { password: "given-by-admin-1" })).status, 200);
    const back = newDevice(gw.base);
    assert.equal((await back.signIn("ada", "given-by-admin-1")).status, 200);
    assert.deepEqual((await back.ask("GET", `/gw/vault?since=${revision}&epoch=${epoch}`)).json.entries.map((e) => [e.rev, e.accessRev, e.standing]), [[6, 10, false]]);
    // The form: with a revision it has to be there, for a new entry it must not. An import brings new ones only.
    back.vaultKey = d.vaultKey;
    const body = d.entryBody(id, { rev: 6, accessRev: 10 }), { accessRev: _drop, ...without } = body, fresh = crypto.randomUUID();
    for (const wrong of [without, { ...body, accessRev: 0 }, { ...body, accessRev: "10" }, { ...body, accessRev: null }]) assert.deepEqual([(await back.vault("PUT", at, wrong)).code], ["BODY"]);
    assert.equal((await back.vault("PUT", `/gw/vault/entries/${fresh}`, { ...d.entryBody(fresh), accessRev: 1 })).code, "BODY");
    assert.equal((await back.vault("POST", "/gw/vault/import", { entries: [{ id: fresh, ...d.entryBody(fresh), accessRev: 1 }] })).code, "BODY");
    // Deleting asks for `rev` alone: the latest word of the person.
    assert.equal((await back.vault("DELETE", at, { rev: 6 })).status, 200);
  } finally { await gw.end(); }
});

test("(3) accessRev in a batch of the store: one outdated entry takes all of them back", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-vault-access-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, "data");
  users.initUsers(data);
  const { id: uid } = users.createUser({ username: "ada", proof: Buffer.alloc(32, 7).toString("base64url"), salt: Buffer.alloc(16, 7).toString("base64url"), iterations: 600_000 });
  store.createVault(uid, { authHash: "x", wrap: { id: "w1", keyGen: 1, wrap: "s1.", keyId: "k" }, proof: users.passwordState(uid).wrapProof });
  const entry = (id, more) => ({ id, rev: 0, keyGen: 1, sites: ["https://a.example.com"], username: "", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.old", scopes: [{ kind: "all", id: "" }], ...more });
  store.putEntries(uid, [entry("e1"), entry("e2")], "entry");
  store.setScopes(uid, "e2", [{ kind: "project", id: "p1" }]);
  const db = new DatabaseSync(path.join(data, "gateway.db"), { timeout: 5_000 });
  t.after(() => db.close());
  const all = () => TABLES.map((name) => db.prepare(`SELECT * FROM ${name}`).all().map((r) => ({ ...r }))), before = all();
  const r = store.putEntries(uid, [entry("e1", { rev: 1, accessRev: 1, cipher: "v1.new" }), entry("e2", { rev: 1, accessRev: 1, cipher: "v1.new" })], "entry");
  assert.deepEqual([r.code, r.id, r.current.accessRev, r.current.scopes], ["REV", "e2", 2, [{ kind: "project", id: "p1" }]]);
  assert.deepEqual(all(), before);
  assert.deepEqual(store.putEntries(uid, [entry("e1", { rev: 1, accessRev: 1 }), entry("e2", { rev: 1, accessRev: 2 })], "entry").entries.map((e) => [e.rev, e.accessRev]), [[2, 1], [2, 3]]);
});

test("(3) tombstones go after their time; a device that never saw one gets everything", async () => {
  const gw = await prepareSetup();
  try {
    const { id: uid } = gw.users.createUser({ username: "ada", password: "correct-123" });
    store.createVault(uid, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: "s1.", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } }, 0);
    const entry = (id) => ({ id, rev: 0, keyGen: 1, sites: ["https://a.example.com"], username: "", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.", scopes: [{ kind: "all", id: "" }] });
    const day = 24 * 3600_000;
    const { revision } = store.putEntries(uid, [entry("e1"), entry("e2")], "entry", 0);
    store.deleteEntry(uid, "e1", 1, 1);
    store.logRow(uid, "fill", { at: 1, requestId: "r", grantId: "g", outcome: "sent" });
    store.sweepVaults(LIMITS.tombstoneDays * day);
    const { epoch } = store.vaultOf(uid);
    assert.deepEqual(store.changesSince(uid, revision, epoch), { full: false, entries: [{ id: "e1", rev: 2, deleted: true }] });
    assert.equal(store.readLog(uid)[0].outcome, "unknown", "a fill nobody reported on is over");
    store.sweepVaults(LIMITS.tombstoneDays * day + 2);
    const after = store.changesSince(uid, revision, epoch);
    assert.deepEqual([after.full, after.entries.map((e) => e.id)], [true, ["e2"]]);
    assert.equal(store.changesSince(uid, revision + 1, epoch).full, false, "a device that saw the deletion goes on");
    // A restored backup that is written to again gets past the revision a device knows. What the operator runs after the restore
    // (vault-recovery.js after-restore) makes every device ask for everything, and no revision goes backwards.
    const known = store.vaultOf(uid).revision;
    gw.users.afterRestore();
    assert.ok(store.vaultOf(uid).revision > known);
    for (const since of [1, known, known + 50]) assert.equal(store.changesSince(uid, since, epoch).full, true);
    const next = store.putEntries(uid, [entry("e3")], "entry", 0).revision;
    assert.equal(store.changesSince(uid, next - 1, epoch).full, false, "from then on as ever");
    // The log: old rows and rows above the cap go, the uses of the last day never (the caps count them).
    store.logRow(uid, "fill", { at: 200 * day, standing: true, entryId: "e2", purpose: "login" });
    for (let i = 0; i < LIMITS.logRows + 20; i++) store.logRow(uid, "exported", { at: 200 * day + 1 });
    assert.equal(store.standingUses(uid, "e2", "login", 200 * day + 2).user, 1, "a flood of rows washed a use out of the count");
    assert.ok(store.readLog(uid, { limit: 10_000 }).length <= LIMITS.logRows + 1);
  } finally { await gw.end(); }
});

test("(4) what belongs to someone else is not found", async () => {
  const { gw, withVault } = await setup(["ada", "bob"]);
  try {
    const d = await withVault("ada"), bob = await withVault("bob");
    const { id } = await d.add();
    const wrap = deviceWrap(d).body;
    await d.vault("POST", "/gw/vault/wraps", wrap);
    const before = dump(gw);
    for (const [m, p, b] of [["PUT", `/gw/vault/entries/${id}`, bob.entryBody(id, { rev: 1 })], ["DELETE", `/gw/vault/entries/${id}`, { rev: 1 }], ["PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "all", id: "" }] }],
      ["PUT", `/gw/vault/entries/${id}/domains`, { domains: [] }], ["PUT", `/gw/vault/entries/${id}/standing`, { rev: 1, password: "x", totp: null }], ["DELETE", `/gw/vault/entries/${id}/standing`, {}],
      ["DELETE", `/gw/vault/wraps/${wrap.id}`, {}], ["POST", `/gw/vault/wraps/${wrap.id}/used`, {}], ["POST", `/gw/vault/grants/${crypto.randomUUID()}/approve`, { entryId: id, sealed: "v1.AAAA" }]]) {
      const r = await bob.vault(m, p, b);
      assert.deepEqual([r.status, r.code], [404, "NOT_FOUND"], `${m} ${p}`);
    }
    assert.deepEqual(dump(gw), before);
    const seen = (await bob.ask("GET", "/gw/vault")).json;
    assert.deepEqual([seen.entries, seen.wraps], [[], []]);
    assert.equal((await bob.add({ id })).status, 200, "the same id in another vault is another entry");
    assert.equal(dump(gw).vault_entries.length, 2);
  } finally { await gw.end(); }
});

test("(5) the password wrap: against the proof it was made with, sealed in the file, open to the former password after a reset", async () => {
  const { gw, ids, signIn, withVault } = await setup(["admin", "ada"]);
  try {
    const d = await withVault("ada"), admin = await signIn("admin");
    const fetchWrap = (device, proof) => device.ask("POST", "/gw/vault/password-wrap", { proof });
    const opens = (r, keys) => openWrap(keys.kek, r.json.cipher, { kind: "password", userId: d.userId, wrapId: r.json.id, keyGen: r.json.keyGen });
    const wrong = await fetchWrap(d, Buffer.alloc(32, 1).toString("base64url"));
    assert.deepEqual([wrong.status, wrong.code], [403, "PROOF"]);
    assert.equal((await fetchWrap(d, "short")).code, "PROOF");
    const state = (await d.ask("GET", "/gw/vault")).json;
    assert.equal(JSON.stringify(state).includes("s1."), false, "the sealed wrap is given out with the list");
    assert.deepEqual([state.password.state, state.password.salt, state.wraps], ["current", d.keys.salt, []]);
    const good = await fetchWrap(d, d.keys.proof);
    assert.deepEqual(opens(good, d.keys), d.vaultKey);
    assert.equal(secretFile(gw).includes(good.json.cipher), false, "a stolen database holds something to guess the password on");

    // The admin sets a password: whoever has it signs in, but does not get at the vault with it.
    const given = await passwordKeys("given-by-admin-1");
    const body = { proof: given.proof, salt: given.salt, iterations: given.iterations };
    assert.equal((await admin.ask("POST", `/gw/admin/users/${ids.ada}/password`, body)).status, 200);
    const a = await signIn("ada", "given-by-admin-1");
    const now = (await a.ask("GET", "/gw/vault")).json;
    assert.deepEqual([now.password.state, now.password.salt, now.needsNewPassword], ["former", d.keys.salt, true]);
    assert.equal((await fetchWrap(a, given.proof)).code, "PROOF");
    // Neither a new wrap nor a rotation with a password the admin knows: with it the admin would have the vault key.
    const asRead = async (device, proof, keys) => {
      const before = dump(gw), key2 = crypto.randomBytes(32);
      Object.assign(device, { vaultKey: d.vaultKey, keyGen: 1 });
      const answers = [await device.vault("PUT", "/gw/vault/password-wrap", { proof, wrap: wrapFor(device, keys) }),
        await device.vault("POST", "/gw/vault/rotate", { proof, keyGen: 2, vaultAuth: vaultAuthOf(key2), wrap: wrapFor(device, keys, key2, 2), entries: [] })];
      assert.deepEqual(answers.map((r) => [r.status, r.code]), [[409, "NEW_PASSWORD"], [409, "NEW_PASSWORD"]]);
      assert.deepEqual(dump(gw), before);
    };
    await asRead(a, given.proof, given);
    assert.deepEqual(opens(await fetchWrap(a, d.keys.proof), d.keys), d.vaultKey, "the former password opens the vault");
    // An own password again, then the wrap follows.
    const next = await passwordKeys(`${PW} two`);
    const changed = await a.ask("POST", "/gw/account/password", { currentProof: given.proof, proof: next.proof, salt: next.salt, iterations: next.iterations });
    assert.deepEqual([changed.status, changed.json.vaultPassword], [200, "former"]);
    a.vaultKey = d.vaultKey; a.keyGen = 1;
    assert.equal((await a.vault("PUT", "/gw/vault/password-wrap", { proof: next.proof, wrap: wrapFor(a, next) })).status, 200);
    assert.deepEqual(opens(await fetchWrap(a, next.proof), next), d.vaultKey);
    assert.equal((await fetchWrap(a, d.keys.proof)).code, "PROOF", "the former password still fetches the wrap");
    // The same once an app from before has sent this password in readable form — and the way out is an own new one.
    assert.equal((await newDevice(gw.base).ask("POST", "/gw/login", { username: "ada", password: `${PW} two` })).status, 401);
    await asRead(a, next.proof, next);
    const third = await passwordKeys(`${PW} three`);
    assert.equal((await a.vault("POST", "/gw/account/password", { currentProof: next.proof, proof: third.proof, salt: third.salt, iterations: third.iterations, vaultWrap: wrapFor(a, third) })).json.vaultPassword, "current");
    // Guessing goes through the brake of the sign-in.
    let last;
    for (let i = 0; i < 11; i++) last = await fetchWrap(a, Buffer.alloc(32, i).toString("base64url"));
    assert.deepEqual([last.status, last.code], [429, "BRAKE"]);
  } finally { await gw.end(); }
});

test("(6) changing the password with a vault: without the new wrap nothing changes, with it the new password opens the vault", async () => {
  const { gw, signIn, withVault } = await setup(["ada"]);
  try {
    const d = await withVault("ada"), other = await signIn("ada");
    const next = await passwordKeys(`${PW} two`);
    const body = { currentProof: d.keys.proof, proof: next.proof, salt: next.salt, iterations: next.iterations };
    const before = dump(gw);
    assert.deepEqual([(await d.vault("POST", "/gw/account/password", body)).code, (await d.ask("POST", "/gw/account/password", { ...body, vaultWrap: wrapFor(d, next) })).code,
      (await d.vault("POST", "/gw/account/password", { ...body, vaultWrap: { id: "x", cipher: "v1.AA" } })).code], ["VAULT_REWRAP", "VAULT_LOCKED", "BODY"]);
    assert.deepEqual(dump(gw), before);
    assert.equal((await other.ask("GET", "/gw/me")).status, 200, "a refused change ended a session");
    assert.equal((await signIn("ada")).keys.proof, d.keys.proof, "a refused change changed the password");
    const done = await d.vault("POST", "/gw/account/password", { ...body, vaultWrap: wrapFor(d, next) });
    assert.deepEqual([done.status, done.json.vaultPassword], [200, "current"]);
    assert.equal((await other.ask("GET", "/gw/me")).status, 401);
    const r = await d.ask("POST", "/gw/vault/password-wrap", { proof: next.proof });
    assert.deepEqual(openWrap(next.kek, r.json.cipher, { kind: "password", userId: d.userId, wrapId: r.json.id, keyGen: 1 }), d.vaultKey);
    assert.equal((await d.ask("POST", "/gw/vault/password-wrap", { proof: d.keys.proof })).code, "PROOF");
  } finally { await gw.end(); }
});

test("(7) a standing copy leaves the file with the permission, a new revision, a reset, the entry", async () => {
  const { gw, ids, signIn, withVault } = await setup(["admin", "ada"]);
  try {
    const d = await withVault("ada"), admin = await signIn("admin");
    const { id } = await d.add({ totp: { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 } });
    const on = (rev, totp = null) => d.vault("PUT", `/gw/vault/entries/${id}/standing`, { rev, password: "placeholder-secret", totp });
    const copy = () => dump(gw).vault_standing[0]?.sealed ?? null;
    const entry = async () => (await d.ask("GET", "/gw/vault")).json.entries.find((e) => e.id === id);
    assert.equal((await on(2)).code, "REV");
    assert.equal((await on(1, { secret: "1089", algorithm: "SHA1", digits: 6, period: 30 })).code, "BODY");
    const r = await on(1, { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 });
    assert.deepEqual([r.json.entry.standing, r.json.entry.standingTotp], [true, true]);
    assert.equal(secretFile(gw).includes("placeholder-secret"), false);
    const first = copy();
    assert.ok(secretFile(gw).includes(first), "the search finds what is there");
    assert.equal((await d.vault("DELETE", `/gw/vault/entries/${id}/standing`, {})).json.entry.standing, false);
    assert.equal(copy(), null);
    assert.equal(secretFile(gw).includes(first), false, "the copy is unlinked, but still in the file");

    await on(1);
    const write = async (fields) => d.vault("PUT", `/gw/vault/entries/${id}`, d.entryBody(id, { accessRev: (await entry()).accessRev, ...fields }));
    await write({ rev: 1, password: "placeholder-2" });
    assert.deepEqual([(await entry()).standing, copy()], [false, null], "the old password is still handed out");
    // Where no website of the entry could ever use one, there is none, on neither way; one that can is enough.
    const http = await d.add({ sites: ["http://wiki.example.com"] }), before = dump(gw), values = { password: "placeholder-secret", totp: null };
    for (const r of [await d.vault("PUT", `/gw/vault/entries/${http.id}/standing`, { rev: 1, ...values }),
      await d.vault("PUT", `/gw/vault/entries/${crypto.randomUUID()}`, d.entryBody(crypto.randomUUID(), { sites: ["http://wiki.example.com", "http://192.0.2.7"], standing: values }))]) assert.deepEqual([r.status, r.code], [400, "STANDING_HTTP"]);
    assert.deepEqual(dump(gw).vault_entries, before.vault_entries, "something was written");
    const mixed = await d.add({ sites: ["http://wiki.example.com", "https://wiki.example.com"] });
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${mixed.id}/standing`, { rev: 1, ...values })).json.entry.standing, true);
    await d.vault("DELETE", `/gw/vault/entries/${mixed.id}/standing`, {});
    const kept = await write({ rev: 2, password: "placeholder-3", standing: { password: "placeholder-3", totp: null } });
    assert.equal(kept.json.entry.standing, true, "a write that brings the new copy keeps the permission");
    assert.equal((await admin.ask("POST", `/gw/admin/users/${ids.ada}/password`, { password: "given-by-admin-1" })).status, 200);
    assert.equal(copy(), null, "an admin's reset hands out working sign-ins");
    assert.deepEqual(dump(gw).vault_log.slice(-2).map((r) => [r.kind, r.entry_id]), [["standing-off", id], ["password-reset", null]], "the log does not say that the permission ended");
  } finally { await gw.end(); }
});

test("(8) the key file missing: no new one, standing off, the password way locked — and back with the file", async () => {
  const { gw, withVault } = await setup(["ada", "bob"]);
  try {
    const d = await withVault("ada");
    const { id } = await d.add();
    await d.vault("PUT", `/gw/vault/entries/${id}/standing`, { rev: 1, password: "placeholder-secret", totp: null });
    const file = path.join(gw.tmp, "secrets", "vault-key"), aside = path.join(gw.tmp, "aside");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    await gw.drain();
    fs.renameSync(file, aside);
    await gw.start();
    assert.ok(await gw.waitForLog(/WARNING: the vault key .* is missing/));
    const e = newDevice(gw.base);
    const { keys } = await e.signIn("ada", PW);
    Object.assign(e, { vaultKey: d.vaultKey, keyGen: 1, userId: d.userId });
    const state = (await e.ask("GET", "/gw/vault")).json;
    assert.deepEqual([state.standing.key, state.password.state], ["missing", "locked"]);
    assert.equal((await e.ask("POST", "/gw/vault/password-wrap", { proof: keys.proof })).code, "VAULT_KEY");
    assert.equal((await e.vault("PUT", `/gw/vault/entries/${id}/standing`, { rev: 1, password: "placeholder-secret", totp: null })).code, "VAULT_KEY");
    const b = newDevice(gw.base);
    assert.equal((await b.createVault((await b.signIn("bob", PW)).keys)).code, "VAULT_KEY");
    const write = await e.vault("PUT", `/gw/vault/entries/${id}`, e.entryBody(id, { rev: 1, accessRev: 2, standing: { password: "placeholder-secret", totp: null } }));
    assert.deepEqual([write.status, write.json.standing, write.json.entry.standing], [200, "VAULT_KEY", false], "the entry is written, and the answer says that the permission is off");
    const next = await passwordKeys(`${PW} two`);
    const changed = await e.ask("POST", "/gw/account/password", { currentProof: keys.proof, proof: next.proof, salt: next.salt, iterations: next.iterations });
    assert.equal(changed.status, 200, "without the key file nobody can change a password");
    assert.equal(fs.existsSync(file), false, "a new key was created");
    fs.renameSync(aside, file);
    assert.equal((await e.ask("GET", "/gw/vault")).json.password.state, "former");
    assert.equal((await e.ask("POST", "/gw/vault/password-wrap", { proof: keys.proof })).status, 200);
  } finally { await gw.end(); }
});

test("(8b) the key file gone while the gateway runs: the log says so without anybody asking, and once more when it is told to stop", async () => {
  const { gw, withVault } = await setup(["ada"], { env: { GW_TICK_MS: "50" } });
  try {
    const d = await withVault("ada");
    assert.equal((await d.add({ standing: { password: "placeholder-secret", totp: null } })).status, 200);
    const said = () => gw.log().match(/WARNING: the vault key .* is gone or was replaced/g)?.length ?? 0;
    assert.equal(said(), 0);
    fs.rmSync(path.join(gw.tmp, "secrets", "vault-key"));
    const since = Date.now();
    assert.ok(await gw.waitUntil(() => said() > 0 || Date.now() - since > RIPCORD_MS) && said() > 0, "nobody was told");
    await gw.drain("SIGTERM");
    assert.equal(said(), 2);
  } finally { await gw.end(); }
});

test("(9) a device taken out loses its sessions, not the caller's; a rotation takes the whole vault and ends the other ways in", async () => {
  const { gw, signIn, withVault } = await setup(["ada"]);
  try {
    const d = await withVault("ada"), phone = await signIn("ada");
    Object.assign(phone, { vaultKey: d.vaultKey, keyGen: 1 });
    const w = deviceWrap(phone);
    assert.equal((await phone.vault("POST", "/gw/vault/wraps", w.body)).status, 200);
    const mine = deviceWrap(d, { deviceId: "device-0002", label: "laptop" }).body;
    assert.equal((await d.vault("POST", "/gw/vault/wraps", mine)).status, 200);
    assert.equal((await d.vault("POST", "/gw/vault/wraps", { ...deviceWrap(d).body, credentialId: "AAAA" })).code, "BODY", "a device with the fields of a passkey");
    const again = deviceWrap(phone).body;
    assert.equal((await phone.vault("POST", "/gw/vault/wraps", again)).status, 200);
    const listed = (await d.ask("GET", "/gw/vault")).json.wraps;
    assert.deepEqual(listed.map((x) => x.id).sort(), [mine.id, again.id].sort(), "a device that enrols again has two wraps");
    assert.deepEqual(openWrap(w.wayKey, w.body.cipher, { kind: "device", userId: d.userId, wrapId: w.body.id, keyGen: 1 }), d.vaultKey);
    // Signed in anew with its device id: bound without touching the vault.
    const { json } = await d.ask("POST", "/gw/login/start", { username: "ada" });
    const second = newDevice(gw.base);
    assert.equal((await second.ask("POST", "/gw/login", { username: "ada", proof: (await passwordKeys(PW, json.salt, json.iterations)).proof, deviceId: "device-0001" })).status, 200);
    // What the device has open goes with its session.
    const stream = await gw.connect();
    stream.write(`GET /api/events HTTP/1.1\r\nHost: x\r\nCookie: ${phone.cookie}\r\n\r\n`);
    assert.ok(await stream.waitForTruthy(/hallo/));
    const third = await signIn("ada"); // an app that signed in before it was enrolled: bound when it uses its wrap
    third.vaultKey = d.vaultKey;
    assert.equal((await third.vault("POST", `/gw/vault/wraps/${again.id}/used`, {})).status, 200);
    const gone = await d.vault("DELETE", `/gw/vault/wraps/${again.id}`, {});
    let brake;
    await Promise.race([stream.whenClosed, new Promise((_, no) => { brake = setTimeout(() => no(new Error("the device that was taken out keeps its event stream")), RIPCORD_MS); })]).finally(() => clearTimeout(brake));
    assert.deepEqual([gone.status, gone.json.sessions, (await third.ask("GET", "/gw/me")).status], [200, 3, 401]);
    assert.deepEqual([(await phone.ask("GET", "/gw/me")).status, (await second.ask("GET", "/gw/me")).status, (await d.ask("GET", "/gw/me")).status], [401, 401, 200]);
    assert.deepEqual([(await d.vault("DELETE", `/gw/vault/wraps/${mine.id}`, {})).json.sessions, (await d.ask("GET", "/gw/me")).status], [0, 200], "taking out the own device signs the caller out");

    const ids = [(await d.add()).id, (await d.add({ username: "two" })).id];
    await d.vault("PUT", `/gw/vault/entries/${ids[0]}/standing`, { rev: 1, password: "placeholder-secret", totp: null });
    await d.vault("POST", "/gw/vault/wraps", mine);
    const newKey = crypto.randomBytes(32);
    const { entries } = (await d.ask("GET", "/gw/vault")).json;
    const fresh = entries.map((e) => { const b = { userId: d.userId, entryId: e.id, keyGen: 2, rev: e.rev, sites: e.sites, username: e.username }; return { id: e.id, rev: e.rev, cipher: sealEntry(newKey, openEntry(d.vaultKey, e.cipher, { ...b, keyGen: 1 }), b) }; });
    const rotate = (over = {}) => d.vault("POST", "/gw/vault/rotate", { proof: d.keys.proof, keyGen: 2, vaultAuth: vaultAuthOf(newKey), wrap: wrapFor(d, d.keys, newKey, 2), entries: fresh, ...over });
    const before = dump(gw);
    assert.deepEqual([(await rotate({ entries: fresh.slice(1) })).code, (await rotate({ entries: [fresh[0], { ...fresh[1], rev: 2 }] })).code, (await rotate({ keyGen: 3 })).code, (await rotate({ vaultAuth: vaultAuthOf(d.vaultKey) })).code],
      ["REV", "REV", "KEY_GEN", "BODY"]);
    assert.deepEqual(dump(gw), before, "a rotation that did not fit changed something");
    assert.equal((await rotate()).status, 200);
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${ids[0]}/domains`, { domains: [] })).code, "VAULT_LOCKED", "the old key still opens");
    d.vaultKey = newKey; d.keyGen = 2;
    const after = (await d.ask("GET", "/gw/vault")).json;
    assert.deepEqual([after.keyGen, after.wraps, after.entries.map((e) => e.standing)], [2, [], [true, false]]);
    assert.equal(openEntry(newKey, after.entries[1].cipher, { ...after.entries[1], userId: d.userId, entryId: after.entries[1].id }).password, "placeholder-secret");
  } finally { await gw.end(); }
});

test("(10) limits, a body that is too large, deleting the vault and the account", async () => {
  const { gw, ids, signIn, withVault } = await setup(["admin", "ada", "bob"]);
  try {
    const d = await withVault("ada"), bob = await withVault("bob"), admin = await signIn("admin");
    const id = crypto.randomUUID();
    const put = (fields, over = {}) => d.vault("PUT", `/gw/vault/entries/${id}`, { ...d.entryBody(id, fields), ...over });
    for (const [what, over] of Object.entries({
      "a path": { sites: ["https://shop.example.com/login"] }, "upper case": { sites: ["https://Shop.example.com"] }, "default port": { sites: ["https://shop.example.com:443"] }, "another scheme": { sites: ["ftp://shop.example.com"] },
      "no website": { sites: [] }, "twice": { sites: ["https://a.example.com", "https://a.example.com"] }, "too many": { sites: Array.from({ length: LIMITS.sites + 1 }, (_, i) => `https://s${i}.example.com`) },
      "a line break in the name": { username: "a\nb" }, "a long name": { username: "x".repeat(LIMITS.username + 1) }, "not a scope": { scopes: [{ kind: "team", id: "1" }] }, "everywhere with an id": { scopes: [{ kind: "all", id: "1" }] },
      "no scope": { scopes: [] }, "half a letter in the name": { username: "a\ud83d" }, "a short cipher": { cipher: "v1.AAAA" }, "plain text": { cipher: "placeholder" }, "standing without a value": { hasPassword: false, standing: { password: "x", totp: null } },
    })) assert.equal((await put({}, over)).code, "BODY", what);
    const large = await d.vault("PUT", `/gw/vault/entries/${id}`, { ...d.entryBody(id), label: "x".repeat(130 * 1024) });
    assert.deepEqual([large.status, large.code], [413, "TOO_LARGE"]);
    const long = `v1.${"A".repeat(LIMITS.cipher)}`, x = crypto.randomUUID();
    assert.equal((await put({}, { cipher: long })).code, "TOO_LARGE");
    const batch = await d.vault("POST", "/gw/vault/import", { entries: [{ id, ...d.entryBody(id) }, { id: x, ...d.entryBody(x), cipher: long }] });
    assert.deepEqual([batch.code, batch.json.id], ["TOO_LARGE", x], "the refusal says which one");
    assert.equal(dump(gw).vault_entries.length, 0);
    for (let i = 0; i < LIMITS.wraps - 1; i++) assert.equal((await d.vault("POST", "/gw/vault/wraps", deviceWrap(d, { deviceId: `device-${i}` }).body)).status, 200);
    const full = await d.vault("POST", "/gw/vault/wraps", deviceWrap(d, { deviceId: "one-more" }).body);
    assert.deepEqual([full.status, full.code], [409, "FULL"]);
    assert.equal((await d.vault("POST", "/gw/vault/wraps", deviceWrap(d, { deviceId: "device-3" }).body)).status, 200, "a full list keeps a device from enrolling anew");

    // An entry with every value at its limit, in a script of three bytes a letter, on its own and a hundred at once.
    const wide = "\u5bc6", most = { username: wide.repeat(LIMITS.username), password: wide.repeat(LIMITS.password), note: wide.repeat(LIMITS.note), totp: { secret: "A".repeat(LIMITS.totpSecret), algorithm: "SHA512", digits: 8, period: 300 },
      sites: Array.from({ length: LIMITS.sites }, (_, i) => `https://${`${i}${"x".repeat(56)}.`.repeat(4)}example`), scopes: Array.from({ length: LIMITS.scopes }, (_, i) => ({ kind: "project", id: `${10 + i}${wide.repeat(LIMITS.id - 2)}` })) };
    const widest = await d.vault("PUT", `/gw/vault/entries/${id}`, d.entryBody(id, { ...most, standing: { password: most.password, totp: most.totp } }));
    assert.deepEqual([widest.status, widest.json.entry?.standingTotp], [200, true], widest.text.slice(0, 200));
    assert.equal(openEntry(d.vaultKey, widest.json.entry.cipher, { ...widest.json.entry, userId: d.userId, entryId: id }).note, most.note);
    const hundred = Array.from({ length: LIMITS.importBatch }, () => { const y = crypto.randomUUID(); return { id: y, ...d.entryBody(y, most) }; });
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: hundred })).status, 200);
    for (const y of [id, ...hundred.map((h) => h.id)]) assert.equal((await d.vault("DELETE", `/gw/vault/entries/${y}`, { rev: 1 })).status, 200);

    // Everything a big entry needs is counted together: the 8 Mi characters are reached long before 2,000 entries.
    const big = () => { const x = crypto.randomUUID(); return { id: x, ...d.entryBody(x), cipher: `v1.${crypto.randomBytes(24_000).toString("base64url")}` }; };
    let answer, rounds = 0;
    do { answer = await d.vault("POST", "/gw/vault/import", { entries: Array.from({ length: 80 }, big) }); rounds++; } while (answer.status === 200 && rounds < 10);
    assert.deepEqual([answer.code, rounds], ["FULL", 4]);
    const live = () => dump(gw).vault_entries.filter((r) => !r.deleted_at).length;
    assert.equal(live(), 3 * 80, "the batch that did not fit left something");
    // And counted one by one: entry 2,001.
    assert.equal((await d.vault("DELETE", "/gw/vault", {})).status, 200);
    assert.equal((await d.createVault(d.keys)).status, 200);
    const small = (n) => ({ entries: Array.from({ length: n }, () => { const y = crypto.randomUUID(); return { id: y, ...d.entryBody(y) }; }) });
    for (let n = 0; n < LIMITS.entries; n += LIMITS.importBatch) assert.equal((await d.vault("POST", "/gw/vault/import", small(LIMITS.importBatch))).status, 200);
    assert.deepEqual([live(), (await d.add()).code, live()], [LIMITS.entries, "FULL", LIMITS.entries]);

    assert.equal((await d.ask("DELETE", "/gw/vault", { proof: d.keys.proof })).status, 200, "whoever lost every key can start again with the password");
    assert.equal((await d.ask("GET", "/gw/vault")).json.exists, false);
    assert.deepEqual(new Set(TABLES.flatMap((t) => dump(gw)[t].map((r) => r.user_id))), new Set([ids.bob]));
    assert.equal((await d.createVault(d.keys)).status, 200);
    await bob.add();
    assert.equal((await admin.ask("DELETE", `/gw/admin/users/${ids.bob}?purge=1`, {})).status, 200);
    assert.deepEqual(new Set(TABLES.flatMap((t) => dump(gw)[t].map((r) => r.user_id))), new Set([ids.ada]));
  } finally { await gw.end(); }
});

test("(11) a rotation, a reset and a password change are one step: an error in the middle leaves everything as it was", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-vault-atomic-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, "data");
  users.initUsers(data);
  const keys = await passwordKeys(PW), next = await users.newCredential(await passwordKeys(`${PW} two`));
  const { id: uid } = users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
  const wrap = (id) => ({ id, keyGen: 1, wrap: "s1.", keyId: "k" }), proof = users.passwordState(uid).wrapProof;
  store.createVault(uid, { authHash: "x", wrap: wrap("w1"), proof });
  store.putEntries(uid, [{ id: "e1", rev: 0, keyGen: 1, sites: ["https://a.example.com"], username: "", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.old", scopes: [{ kind: "all", id: "" }], standing: { keyId: "k", sealed: "s1.", withTotp: false } }], "entry");
  users.createSession(uid);
  users.upsertPushDevice(uid, { installationId: "phone", token: "aa", environment: "production" });
  const db = new DatabaseSync(path.join(data, "gateway.db"), { timeout: 5_000 });
  t.after(() => db.close());
  const all = () => [...TABLES, "users", "sessions", "push_devices"].map((name) => db.prepare(`SELECT * FROM ${name}`).all().map((r) => ({ ...r })));
  const before = all();
  // The last thing each of them writes fails.
  for (const [what, table, when, run] of [
    ["rotate", "vault_log", "NEW.kind = 'rotated'", () => store.rotate(uid, { keyGen: 2, authHash: "y", wrap: { ...wrap("w2"), keyGen: 2 }, proof, entries: [{ id: "e1", rev: 1, cipher: "v1.new" }] })],
    ["reset", "vault_log", "NEW.kind = 'password-reset'", () => users.resetPassword(uid, next)],
    ["change", "sessions", "1", () => users.changePassword({ id: uid, checked: users.passwordState(uid).checked }, next, { wrap: wrap("w3") })],
  ]) {
    db.exec(`CREATE TRIGGER stop BEFORE INSERT ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    assert.throws(run, /stopped/, what);
    db.exec("DROP TRIGGER stop");
    assert.deepEqual(all(), before, `${what}: half of it stayed`);
    assert.doesNotThrow(() => { db.exec("BEGIN IMMEDIATE"); db.exec("ROLLBACK"); }, `${what}: the database stayed locked`);
  }
});

test("(12) what is over goes at the start of the gateway already; a vault without its user too", async () => {
  const gw = await prepareSetup();
  try {
    const { id: uid } = gw.users.createUser({ username: "ada", password: "correct-123" });
    store.logRow(uid, "exported", { at: Date.now() - (LIMITS.logDays + 1) * 24 * 3600_000 });
    store.logRow(uid, "exported", { at: Date.now() });
    // A gateway from before 0.16 deleted this user: it knows none of the tables.
    const gone = gw.users.createUser({ username: "bob", password: "correct-123" }).id;
    store.createVault(gone, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: "s1.", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
    const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 });
    try { db.prepare("DELETE FROM users WHERE id = ?").run(gone); } finally { db.close(); }
    await gw.start();
    assert.equal(store.readLog(uid).length, 1, "the log keeps what is over");
    assert.deepEqual(TABLES.filter((t) => dump(gw)[t].some((r) => r.user_id === gone)), []);
  } finally { await gw.end(); }
});

test("(13) an answer that is not on the sheet is noticed: a key more, a key less, another status", () => {
  const entry = { id: "e", rev: 1, deleted: true };
  assert.equal(answerFault("DELETE", "/gw/vault/entries/x", 200, { ok: true, revision: 1 }), null);
  for (const [path, status, json] of [["/gw/vault/entries/x", 200, { ok: true }], ["/gw/vault/entries/x", 200, { ok: true, revision: 1, more: 1 }], ["/gw/vault/entries/x", 409, { error: "x", code: "REV", current: { ...entry, extra: 1 } }],
    ["/gw/vault/entries/x", 400, { error: "x", code: "REV" }], ["/gw/vault/entries/x", CODES.REV, { code: "REV" }]]) assert.ok(answerFault("DELETE", path, status, json), JSON.stringify(json));
  assert.equal(answerFault("DELETE", "/gw/vault/entries/x", 409, { error: "x", code: "REV", current: entry }), null);
});
