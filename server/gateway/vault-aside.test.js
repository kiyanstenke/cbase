// What stands beside the entries of a vault (vault-store.js, vault-routes.js): the websites a person is never asked for, and the passwords set aside.
//   (1) never: switched on and off, twice is once, one line in the log; a website in another form is refused; the session is enough; the limit
//   (2) a password set aside comes back in every read and opens on the device; the same again changes nothing, another content under its id is refused; only its owner drops it
//   (3) refused: `former` without an entry, an entry that is not there, another generation of the key, a value that is too long
//   (4) a rotation takes them along with their new ciphertexts, and only the whole of them; from an app that does not know them they are deleted, never left unreadable
//   (5) they go by themselves: `former` after 30 days and with its entry, `new` after 90; what is over is not handed out before the sweep either, and stands in no rotation's way
//   (6) at the limit the oldest `former` makes room; where there is none, FULL
//   (7) places written with an outdated `accessRev` are refused with the entry as it is; without the number (an app from before) the latest word counts
//   (8) both go with the vault
//
// Sabotages, each seen red: the `includes` out of setNever, its log row for `on` false too ⇒ (1); the comparison of `there` out of putAside ⇒ (2); `former` with entryId null let through, the comparison
// of keyGen out of putAside ⇒ (3); the completeness of `aside` out of rotate, its DELETE by key_gen ⇒ (4); the filter by `until`, the sweep of vault_aside, the DELETE in deleteEntry ⇒ (5); the search for a
// `former` one replaced by FULL ⇒ (6); the comparison out of setScopes ⇒ (7); vault_aside or vault_never out of TABLES ⇒ (8).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { prepareSetup } from "./gateway-harness.mjs";
import { LIMITS } from "./vault-contract.js";
import { openAside, passwordKeys, newDevice, sealAside, sealWrap, vaultAuthOf } from "./vault-device.mjs";
import * as store from "./vault-store.js";
import * as users from "./users.js";

const PW = "anchor velvet cactus orbit tulip", SHOP = "https://shop.example.com", DAY = 86_400_000;
let gw, keys;
before(async () => { gw = await prepareSetup(); keys = await passwordKeys(PW); await gw.start(); });
after(() => gw.end());
/** A user of its own per test, with a vault. */
async function person(name) {
  gw.users.createUser({ username: name, proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
  const d = newDevice(gw.base);
  assert.equal((await d.signIn(name, PW)).status, 200);
  assert.equal((await d.createVault(keys)).status, 200);
  d.read = async () => (await d.ask("GET", "/gw/vault")).json;
  return d;
}

test("(1) websites a person is never asked for", async () => {
  const d = await person("never");
  assert.deepEqual((await d.read()).never, []);
  for (let i = 0; i < 2; i++) assert.equal((await d.ask("PUT", "/gw/vault/never", { origin: SHOP, on: true })).status, 200, "the session is enough");
  assert.deepEqual((await d.read()).never, [SHOP]);
  for (const body of [{ origin: `${SHOP}/`, on: true }, { origin: "javascript:alert(1)", on: true }, { origin: null, on: true }, { origin: SHOP, on: 1 }]) assert.equal((await d.ask("PUT", "/gw/vault/never", body)).code, "BODY", JSON.stringify(body));
  for (let i = 0; i < 2; i++) assert.equal((await d.ask("PUT", "/gw/vault/never", { origin: SHOP, on: false })).status, 200);
  assert.deepEqual((await d.read()).never, []);
  const rows = (await d.ask("GET", "/gw/vault/log")).json.rows.filter((r) => r.kind === "never");
  assert.deepEqual(rows.map((r) => r.site), [SHOP]);
  for (let i = 0; i < LIMITS.never; i++) assert.equal(store.setNever(d.userId ?? (await d.read()).userId, `https://s${i}.example.com`, true).code, undefined);
  assert.equal((await d.ask("PUT", "/gw/vault/never", { origin: SHOP, on: true })).code, "FULL");
  assert.equal((await d.ask("PUT", "/gw/vault/never", { origin: "https://s0.example.com", on: true })).status, 200, "what is there already is no new one");
});

test("(2) a password set aside: handed out every time, written once, dropped by its owner", async () => {
  const d = await person("aside-ada"), other = await person("aside-bob"), { id: entryId } = await d.add();
  const suggested = await d.setAside({ password: "placeholder \u5bc6" }), former = await d.setAside({ kind: "former", entryId, password: "placeholder-before" });
  assert.deepEqual([suggested.status, former.status], [200, 200], suggested.text);
  const state = await d.read(), again = (await d.ask("GET", `/gw/vault?since=${state.revision}&epoch=${state.epoch}`)).json;
  assert.equal(again.full, false);
  assert.deepEqual(again.aside, state.aside, "only what changed, but these always");
  assert.deepEqual(state.aside.map((a) => [a.id, a.kind, a.entryId, openAside(d.vaultKey, a.cipher, { ...a, userId: state.userId }), (a.until - a.createdAt) / DAY]).sort(),
    [[suggested.id, "new", null, "placeholder \u5bc6", LIMITS.asideNewDays], [former.id, "former", entryId, "placeholder-before", LIMITS.asideFormerDays]].sort());
  const row = state.aside.find((a) => a.id === suggested.id), body = Object.fromEntries(["kind", "entryId", "origin", "username", "keyGen", "cipher"].map((k) => [k, row[k]]));
  assert.equal((await d.vault("PUT", `/gw/vault/aside/${row.id}`, body)).status, 200, "sent again after a lost answer");
  for (const over of [{ cipher: state.aside.find((a) => a.id === former.id).cipher }, { username: "eve" }, { origin: "https://evil.example" }]) assert.equal((await d.vault("PUT", `/gw/vault/aside/${row.id}`, { ...body, ...over })).code, "REV", Object.keys(over)[0]);
  assert.deepEqual((await d.read()).aside, state.aside);
  assert.equal((await other.vault("DELETE", `/gw/vault/aside/${row.id}`, {})).code, "NOT_FOUND");
  assert.equal((await d.vault("DELETE", `/gw/vault/aside/${row.id}`, {})).status, 200);
  assert.deepEqual((await d.read()).aside.map((a) => a.id), [former.id]);
});

test("(3) refused: a former password of nothing, another key, a value that is too long", async () => {
  const d = await person("aside-eve"), { id: entryId } = await d.add();
  for (const [over, code] of [[{ kind: "former" }, "BODY"], [{ kind: "old", entryId }, "BODY"], [{ entryId: crypto.randomUUID() }, "NOT_FOUND"], [{ entryId: "x" }, "BODY"], [{ keyGen: 2 }, "KEY_GEN"], [{ cipher: `v1.${"A".repeat(LIMITS.sealed)}` }, "BODY"], [{ cipher: "x" }, "BODY"], [{ origin: "shop" }, "BODY"], [{ username: "a\nb" }, "BODY"]]) {
    assert.equal((await d.setAside(over)).code, code, JSON.stringify(over).slice(0, 60));
  }
  assert.deepEqual((await d.read()).aside, []);
});

test("(4) a rotation takes the whole of them along, or deletes them", async () => {
  const d = await person("aside-turn"), kept = [await d.setAside({ password: "placeholder-one" }), await d.setAside({ password: "placeholder-two" })].map((r) => r.id);
  const state = await d.read(), newKey = crypto.randomBytes(32), wrapId = crypto.randomUUID();
  const wrap = (keyGen, key) => ({ id: wrapId, cipher: sealWrap(keys.kek, key, { kind: "password", userId: state.userId, wrapId, keyGen }) });
  const aside = state.aside.map((a) => ({ id: a.id, cipher: sealAside(newKey, openAside(d.vaultKey, a.cipher, { ...a, userId: state.userId }), { ...a, userId: state.userId, keyGen: 2 }) }));
  const rotate = (more, keyGen = 2, key = newKey) => d.vault("POST", "/gw/vault/rotate", { proof: keys.proof, keyGen, vaultAuth: vaultAuthOf(key), wrap: wrap(keyGen, key), entries: [], ...more });
  assert.equal((await rotate({ aside: aside.slice(1) })).code, "REV", "one would have been lost without a word");
  assert.equal((await rotate({ aside: [aside[0], aside[0]] })).code, "BODY");
  assert.equal((await rotate({ aside: [aside[0], { ...aside[1], id: crypto.randomUUID() }] })).code, "REV");
  assert.deepEqual((await d.read()).aside, state.aside);
  assert.equal((await rotate({ aside })).status, 200);
  d.vaultKey = newKey; d.keyGen = 2;
  const after = (await d.read()).aside;
  assert.deepEqual(after.map((a) => [a.id, a.keyGen, a.createdAt, openAside(newKey, a.cipher, { ...a, userId: state.userId })]).sort(), state.aside.map((a) => [a.id, 2, a.createdAt, a.id === kept[0] ? "placeholder-one" : "placeholder-two"]).sort());
  assert.equal((await rotate({}, 3, crypto.randomBytes(32))).status, 200, "an app that does not know them can still rotate");
  assert.deepEqual((await d.read()).aside, []);
});

test("(7) the places of an entry with the number they were read at", async () => {
  const d = await person("places"), { id } = await d.add(), places = (scopes, accessRev) => d.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes, ...(accessRev === undefined ? {} : { accessRev }) });
  const one = [{ kind: "project", id: "p1" }], two = [{ kind: "project", id: "p2" }], seen = (await d.read()).entries[0].accessRev;
  assert.equal((await places(one, seen)).status, 200);
  const late = await places(two, seen);
  assert.deepEqual([late.code, late.json.current.scopes, late.json.current.accessRev], ["REV", one, seen + 1]);
  assert.deepEqual((await d.read()).entries[0].scopes, one, "a list from before was written back");
  for (const wrong of [0, "2", null]) assert.equal((await places(two, wrong)).code, "BODY", String(wrong));
  assert.equal((await places(two, seen + 1)).status, 200);
  assert.equal((await places(one)).status, 200, "an app from before");
});

/** The store alone, with a clock of the test. It opens a store of its own in this process: nothing of the running gateway can be asked after it. */
function bench(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-aside-"));
  users.initUsers(path.join(root, "data"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const uid = users.createUser({ username: "ada", password: "correct-123" }).id, now = 1_800_000_000_000;
  store.createVault(uid, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: "s", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
  store.putEntries(uid, [{ id: "e", rev: 0, keyGen: 1, sites: [SHOP], username: "ada", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.", scopes: [{ kind: "all", id: "" }], standing: null }], "entry", now);
  const put = (id, kind = "new", at = now) => store.putAside(uid, { id, kind, entryId: kind === "former" ? "e" : null, origin: SHOP, username: "ada", keyGen: 1, cipher: `v1.${id}` }, at);
  const count = (table) => { const db = new DatabaseSync(path.join(root, "data", "gateway.db"), { readOnly: true, timeout: 5_000 }); try { return db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n; } finally { db.close(); } };
  return { uid, now, put, count, ids: (at = now) => store.asideOf(uid, at).map((a) => a.id) };
}

test("(5) the time of a password set aside", (t) => {
  const b = bench(t), last = (days) => b.now + days * DAY - 1;
  b.put("former", "former"); b.put("new");
  assert.deepEqual(b.ids(last(LIMITS.asideFormerDays)), ["former", "new"]);
  assert.deepEqual([b.ids(last(LIMITS.asideFormerDays) + 1), b.count("vault_aside")], [["new"], 2], "over, and the sweep has not been there yet");
  const turn = (aside, at) => store.rotate(b.uid, { keyGen: 2, authHash: "y", wrap: { id: "w2", keyGen: 2, wrap: "s", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 }, entries: [{ id: "e", rev: 1, cipher: "v1.n" }], aside }, at);
  assert.equal(turn([{ id: "new", cipher: "v1.n" }, { id: "former", cipher: "v1.n" }], last(LIMITS.asideFormerDays) + 1).code, "REV", "what is over is not written back");
  store.sweepVaults(last(LIMITS.asideFormerDays) + 1);
  assert.deepEqual([b.ids(), b.count("vault_aside")], [["new"], 1]);
  store.sweepVaults(last(LIMITS.asideNewDays));
  assert.equal(b.count("vault_aside"), 1);
  store.sweepVaults(last(LIMITS.asideNewDays) + 1);
  assert.equal(b.count("vault_aside"), 0);
  b.put("former", "former"); b.put("new"); b.put("other");
  assert.equal(turn([{ id: "new", cipher: "v1.n" }, { id: "other", cipher: "v1.o" }], last(LIMITS.asideFormerDays) + 1).code, undefined, "one that is over stood in the way");
  assert.equal(b.count("vault_aside"), 2);
});
test("(5) deleting an entry takes its former passwords along, not a suggestion the website may have taken", (t) => {
  const b = bench(t);
  b.put("former", "former");
  assert.equal(store.putAside(b.uid, { id: "new", kind: "new", entryId: "e", origin: SHOP, username: "ada", keyGen: 1, cipher: "v1.new" }, b.now).code, undefined);
  assert.equal(store.deleteEntry(b.uid, "e", 1, b.now).code, undefined);
  assert.deepEqual(b.ids(), ["new"]);
});

test("(6) at the limit the oldest former one makes room; without one it is full", (t) => {
  const b = bench(t);
  for (let i = 0; i < LIMITS.aside; i++) assert.equal(b.put(`a${i}`, i === 3 || i === 7 ? "former" : "new", b.now + i).code, undefined);
  assert.deepEqual([b.put("x").code, b.put("y").code, b.put("z").code], [undefined, undefined, "FULL"]);
  assert.deepEqual([b.ids().length, ["a3", "a7", "x", "y", "z"].filter((id) => b.ids().includes(id))], [LIMITS.aside, ["x", "y"]]);
  assert.equal(b.put("x").code, undefined, "one that is there needs no room");
});

test("(8) both go with the vault", (t) => {
  const b = bench(t);
  b.put("new"); store.setNever(b.uid, SHOP, true);
  store.deleteVault(b.uid);
  assert.deepEqual([b.count("vault_aside"), b.count("vault_never")], [0, 0]);
});
