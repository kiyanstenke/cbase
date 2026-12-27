// The web's sign-in and vault (web/src/lib/vault) as they run in a page, against the REAL gateway (fixtures/gateway-page.mjs: every request
// and answer is held against the sheet server/gateway/vault-contract.js).
//   (1) sign-in: an account from before 0.16 moves to the proof with its next sign-in; from then on the readable password is in no request —
//       not at the sign-in, not when it is changed, not when a user is created or reset, not when the account is deleted; the page is no old client
//   (2) set-up: refused with a password the server knows, then with a new one; a lost answer is found again; a session from before moves first
//   (3) entries: write, read, change, scopes, standing permission along with a change, delete; what another page did arrives; a change on an
//       old state is refused with the entry as it is now; what the server shows changed does not open
//   (4) a passkey: added after two equal answers, opens in a fresh page; a manager without the extension or with another answer every time is
//       refused; cancelled; known; an address of another name has none
//   (5) a new password carries the vault along (open or not); after an admin's reset the former password still opens it and the change brings
//       both together; without it the vault stays with the former one
//   (6) a new key: every entry readable, every other way in gone, the old key opens nothing, a lost answer is found again
//   (7) an import in batches: all in, a refusal in the middle says how many are in, a batch whose answer was lost counts
//   (8) export: the server is told, every value is there; delete everything with the password alone, then set up again
//   (9) a proxy answers 502 although the gateway did it: every step that changes something looks at the state and counts as done; a 502 instead of
//       the change is told as no answer, never as a refusal
// Sabotages (in memory, each red): an error of a proxy taken for a refusal · the readable password in the sign-in · the wrap left out of a password change · `standing` not sent along
// · the old revision bound · no second question to a new passkey.
//
// Run:  node --test web/test/vault-flows.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareSetup } from "../../server/gateway/gateway-harness.mjs";
import { closePages, newPage, passwordManager } from "./fixtures/gateway-page.mjs";
import { vaultLib } from "./fixtures/vault-lib.mjs";

const lib = await vaultLib();
const { M } = lib;
after(() => { closePages(); lib.drop(); });

const PW = "correct-123", GOOD = "anchor velvet cactus orbit tulip", NEXT = "ladder pigment orchard mosaic tundra";
const ALL = [{ kind: "all", id: "" }];
/** As a gateway before 0.16 left an account: scheme 1, nothing else known. */
function asBefore(data, name) {
  const db = new DatabaseSync(path.join(data, "gateway.db"), { timeout: 5_000 }), salt = crypto.randomBytes(16).toString("hex");
  try {
    db.prepare("UPDATE users SET pass_hash = ?, salt = ?, kdf_scheme = 1, kdf_salt = NULL, kdf_iterations = NULL, kdf_hash = NULL, raw_seen_at = NULL, provisional = 0 WHERE username = ?")
      .run(crypto.scryptSync(PW, salt, 64).toString("hex"), salt, name);
  } finally { db.close(); }
}
async function server(names = ["ada"], { before = [] } = {}) {
  const gw = await prepareSetup();
  for (const n of names) gw.users.createUser({ username: n, password: PW, role: n === "admin" ? "admin" : "user" });
  for (const n of before) asBefore(gw.data, n);
  await gw.start();
  return gw;
}
/** A page signed in as `name`, with a vault behind GOOD. */
async function withVault(gw, name = "ada", m = M, options = {}) {
  const p = newPage(gw, m, options);
  await p.do(async () => {
    await m.signIn(name, PW, p.memory);
    await p.vault.load();
    await p.vault.changePassword({ username: name, current: PW, fresh: GOOD });
    await p.vault.setUp(name, GOOD);
  });
  assert.ok(p.open);
  return p;
}
const signedIn = async (gw, password, name = "ada", options = {}, m = M) => { const p = newPage(gw, m, options); await p.do(async () => { await m.signIn(name, password, p.memory); await p.vault.load(); }); return p; };
const draft = (over = {}) => ({ id: M.newId(), rev: 0, sites: ["https://shop.example.com"], username: "ada", secret: { password: "placeholder-secret", note: "", totp: null }, scopes: ALL, standing: null, ...over });
const add = async (p, over) => { const d = draft(over); await p.do(() => p.vault.save(d)); return p.state.entries.find((e) => e.id === d.id); };
const read = (p, e) => p.do(() => p.vault.read(e));
const gone = (work, code) => assert.rejects(work, (e) => { assert.equal(e.code, code, e.message); return true; });

test("(1) an old account moves with its next sign-in; from then on the readable password is in no request", async () => {
  const gw = await server(["admin", "ada"], { before: ["admin", "ada"] });
  try {
    const p = newPage(gw, M);
    await p.do(() => gone(M.signIn("ada", "wrong-123", p.memory), null).catch((e) => { assert.match(String(e.message), /401|Login failed/); }));
    assert.deepEqual(await p.do(() => M.signIn("Ada", PW, p.memory)), { username: "ada", role: "user", provisional: false });
    const once = p.readable(PW);
    assert.equal(once, 1, "the server has to see it once more");
    assert.deepEqual(p.storage.all(), { "cbase-sign-in-proof": '{"ada":2}' });
    await p.do(async () => {
      await M.signIn(" ADA ", PW, p.memory);
      await p.vault.load();
      assert.deepEqual(p.state.oldClients, [], "this page counts as an app that sends the password");
      await p.vault.changePassword({ username: "ada", current: PW, fresh: NEXT });
      await M.deleteAccount("ada", NEXT, p.memory);
    });
    assert.deepEqual([p.readable(PW), p.readable(NEXT)], [once, 0]);

    const admin = newPage(gw, M);
    await admin.do(async () => {
      await M.signIn("admin", PW, admin.memory);
      await M.createUser({ username: "bob", password: "first-password", role: "user" }, admin.memory);
      const b = gw.users.listUsers().find((u) => u.username === "bob");
      await M.resetPassword({ id: b.id, username: "bob" }, "second-password", admin.memory);
    });
    assert.deepEqual([admin.readable("first-password"), admin.readable("second-password")], [0, 0]);
    const bob = newPage(gw, M);
    assert.equal((await bob.do(() => M.signIn("bob", "second-password", bob.memory))).provisional, true, "an admin chose it");
  } finally { await gw.end(); }
});

test("(1) the first account of a server sends no readable password either", async () => {
  const gw = await prepareSetup();
  try {
    await gw.start();
    const token = (await import("node:fs")).readFileSync(path.join(gw.data, "setup-token"), "utf8").trim();
    const p = newPage(gw, M);
    assert.equal((await p.do(() => M.setUpServer("ada", GOOD, token, p.memory))).role, "admin");
    assert.equal(p.readable(GOOD), 0);
    await p.do(() => p.vault.load());
    assert.equal(p.state.needsNewPassword, false, "nobody but this page has seen it");
  } finally { await gw.end(); }
});

test("(2) set-up takes a password the server never saw; a lost answer is found again", async () => {
  const gw = await server(["ada", "bob"], { before: ["bob"] });
  try {
    const p = await signedIn(gw, PW);
    assert.equal(p.state.is, "none");
    assert.equal(p.state.needsNewPassword, true);
    await p.do(() => gone(p.vault.setUp("ada", PW), "NEW_PASSWORD"));
    assert.equal(p.open, false);
    await p.do(() => gone(p.vault.changePassword({ username: "ada", current: PW, fresh: PW }), "SAME_PASSWORD"));
    await p.do(() => gone(p.vault.changePassword({ username: "ada", current: "wrong-123", fresh: GOOD }), "PRESENT_PASSWORD"));
    await p.do(() => p.vault.changePassword({ username: "ada", current: PW, fresh: GOOD }));
    p.between = (method, path) => (method === "POST" && path === "/gw/vault" ? "lose" : null);
    await p.do(() => p.vault.setUp("ada", GOOD));
    p.between = null;
    assert.ok(p.open && p.state.is === "there" && p.state.judgement === "ok", "the vault is there, only its answer was lost");
    const e = await add(p);
    const other = await signedIn(gw, GOOD);
    await other.do(() => other.vault.openWithPassword(GOOD));
    assert.equal((await read(other, other.state.entries.find((x) => x.id === e.id))).password, "placeholder-secret");
    await other.do(() => gone(other.vault.setUp("ada", GOOD), "VAULT_EXISTS"));

    // A session from before 0.16 is still open: the account moves on the way.
    const q = newPage(gw, M);
    q.cookie = `cbase_gw=${await old(gw, "bob")}`;
    await q.do(async () => { await q.vault.load(); await q.vault.changePassword({ username: "bob", current: PW, fresh: GOOD }); await q.vault.setUp("bob", GOOD); });
    assert.ok(q.open);
    assert.equal(q.readable(GOOD), 0);
  } finally { await gw.end(); }
});
/** Signs in like a page from before 0.16. */
async function old(gw, name) {
  const r = await fetch(`${gw.base}/gw/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: name, password: PW }) });
  return r.headers.get("set-cookie").split(";")[0].split("=")[1];
}

/** `m`: also with a sabotaged client. Throws where a promise is broken. */
async function entries(gw, m = M) {
  const p = await withVault(gw, "ada", m);
  const totp = { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
  const e = await add(p, { sites: ["https://www.example.com", "https://example.com"], secret: { password: "pl\u00e5ceholder", note: "two\nlines", totp }, standing: { totp: true } });
  assert.deepEqual([e.rev, e.sites, e.hasPassword, e.hasTotp, e.hasNote, e.standing, e.standingTotp], [1, ["https://example.com", "https://www.example.com"], true, true, true, true, true]);
  assert.deepEqual(await read(p, e), { password: "pl\u00e5ceholder", note: "two\nlines", totp });

  const other = await signedIn(gw, GOOD, "ada", {}, m);
  await other.do(() => gone(other.vault.read(e), "LOCKED"));
  await other.do(() => other.vault.openWithPassword(GOOD));
  // Changed here, with the permission: the server's copy is of the new revision.
  await p.do(() => p.vault.save({ ...draft({ sites: e.sites, secret: { password: "placeholder-second", note: "", totp } }), id: e.id, rev: 1, accessRev: e.accessRev, standing: { totp: false } }));
  const now = p.state.entries[0];
  assert.deepEqual([now.rev, now.standing, now.standingTotp, now.hasNote], [2, true, false, false]);
  // There it is an old state.
  const refusal = await other.do(() => other.vault.save({ ...draft(), id: e.id, rev: 1, accessRev: e.accessRev }).then(() => null, (x) => x));
  assert.equal(refusal?.code, "REV");
  assert.equal(refusal.current.rev, 2);
  await other.do(() => other.vault.load());
  assert.equal((await read(other, other.state.entries[0])).password, "placeholder-second");
  const f = await add(other, { username: "bob" });
  await p.do(() => p.vault.setScopes(now, [{ kind: "workspace", id: "w1" }, { kind: "project", id: "p7" }]));
  await p.do(() => p.vault.load());
  assert.deepEqual(p.state.entries.map((x) => x.username).sort(), ["ada", "bob"], "what the other page did between two own changes");
  await p.do(() => p.vault.standingOff(now));
  assert.equal(p.state.entries.find((x) => x.id === e.id).standing, false);
  await p.do(() => p.vault.standingOn(p.state.entries.find((x) => x.id === e.id), true));
  assert.deepEqual([p.state.entries.find((x) => x.id === e.id)].map((x) => [x.rev, x.standing, x.standingTotp, x.scopes.length]), [[2, true, true, 2]]);
  await p.do(() => p.vault.remove(f));
  await other.do(() => other.vault.load());
  assert.deepEqual(other.state.entries.map((x) => x.id), [e.id]);
  // A server that shows the login under another website: the values do not come out.
  for (const lie of [{ sites: ["https://evil.example"] }, { username: "eve" }, { rev: 1 }]) await p.do(() => gone(p.vault.read({ ...p.state.entries[0], ...lie }), "UNREADABLE"));
  assert.equal(p.sent.filter((s) => s.body?.standing).length, 2);
  p.vault.lock(); other.vault.lock();
}
test("(3) entries: write, read, change with a permission, scopes, delete, another page, an old state, a lying list", async () => {
  const gw = await server();
  try { await entries(gw); } finally { await gw.end(); }
});

test("(4) a passkey opens in a fresh page; managers that cannot are refused", async () => {
  const gw = await server();
  try {
    const p = await withVault(gw);
    const e = await add(p);
    await p.do(() => p.vault.addPasskey("Laptop", "ada"));
    assert.deepEqual(p.manager.log, ["create", "get", "get"]);
    assert.deepEqual(p.state.waysIn.map((w) => [w.kind, w.label, w.rpId]), [["passkey", "Laptop", "cbase.example.com"]]);
    await p.do(() => gone(p.vault.addPasskey("Laptop", "ada"), "PASSKEY_KNOWN"));

    const q = await signedIn(gw, GOOD, "ada", { manager: p.manager });
    await q.do(() => q.vault.openWithPasskey());
    assert.equal((await read(q, q.state.entries[0])).password, "placeholder-secret");
    q.vault.lock();
    q.manager.cancelled = true;
    await q.do(() => gone(q.vault.openWithPasskey(), "PASSKEY_CANCELLED"));
    q.manager.cancelled = false;

    for (const manager of [passwordManager({ prf: false }), passwordManager({ moody: true })]) {
      const r = await signedIn(gw, GOOD, "ada", { manager, host: "other.example.com" });
      await r.do(() => gone(r.vault.openWithPasskey(), "PASSKEY_NONE"));
      await r.do(() => r.vault.openWithPassword(GOOD));
      await r.do(() => gone(r.vault.addPasskey("x", "ada"), "PASSKEY_UNFIT"));
      assert.equal(r.state.waysIn.length, 1, "a passkey that opens nothing is stored");
      r.vault.lock();
    }
    // Several passkeys at this address: each with its own salt.
    const second = await signedIn(gw, GOOD);
    await second.do(async () => { await second.vault.openWithPassword(GOOD); await second.vault.addPasskey("Desk", "ada"); });
    second.vault.lock();
    await second.do(() => second.vault.openWithPasskey());
    assert.equal((await read(second, second.state.entries.find((x) => x.id === e.id))).password, "placeholder-secret");
    await second.do(() => second.vault.removeWay(second.state.waysIn.find((w) => w.label === "Laptop").id));
    await q.do(() => q.vault.load());
    await q.do(() => gone(q.vault.openWithPasskey(), "PASSKEY_CANCELLED"));
    p.vault.lock(); second.vault.lock();
  } finally { await gw.end(); }
});

async function newPassword(gw, m = M) {
  const p = await withVault(gw, "ada", m);
  await add(p);
  p.vault.lock();
  // The vault is closed: the current password opens it on the way.
  assert.deepEqual(await p.do(() => p.vault.changePassword({ username: "ada", current: GOOD, fresh: NEXT })), { opensVault: true });
  assert.equal(p.open, false, "the vault stays closed");
  await p.do(() => gone(p.vault.openWithPassword(GOOD), "PROOF"));
  await p.do(() => p.vault.openWithPassword(NEXT));
  assert.equal((await read(p, p.state.entries[0])).password, "placeholder-secret");
  p.vault.lock();
  return p;
}
test("(5) a new password carries the vault along; after a reset the former one brings both together", async () => {
  const gw = await server(["admin", "ada"]);
  try {
    await newPassword(gw);
    const admin = await signedIn(gw, PW, "admin"), id = gw.users.listUsers().find((u) => u.username === "ada").id;
    const reset = () => admin.do(() => M.resetPassword({ id, username: "ada" }, "given-by-admin", admin.memory));
    await reset();
    const p = await signedIn(gw, "given-by-admin");
    assert.deepEqual([p.state.password.state, p.state.needsNewPassword], ["former", true]);
    await p.do(() => p.vault.openWithPassword(NEXT));
    await p.do(() => gone(p.vault.rewrap("ada", "given-by-admin"), "NEW_PASSWORD"));
    p.vault.lock();
    await p.do(() => gone(p.vault.changePassword({ username: "ada", current: "given-by-admin", fresh: GOOD, former: "wrong-one" }), "FORMER_PASSWORD"));
    assert.deepEqual(await p.do(() => p.vault.changePassword({ username: "ada", current: "given-by-admin", fresh: GOOD, former: NEXT })), { opensVault: true });
    await p.do(() => p.vault.openWithPassword(GOOD));
    p.vault.lock();
    // An answer that got lost: the salt tells that the new password counts.
    p.between = (method, url) => (url === "/gw/account/password" ? "lose" : null);
    assert.deepEqual(await p.do(() => p.vault.changePassword({ username: "ada", current: GOOD, fresh: NEXT })), { opensVault: true });
    p.between = null;
    await p.do(async () => { await M.signIn("ada", NEXT, p.memory); await p.vault.changePassword({ username: "ada", current: NEXT, fresh: GOOD }); }); // the new session was in the lost answer

    await reset();
    const q = await signedIn(gw, "given-by-admin");
    assert.deepEqual(await q.do(() => q.vault.changePassword({ username: "ada", current: "given-by-admin", fresh: PW })), { opensVault: false });
    assert.equal(q.state.password.state, "former");
    await q.do(async () => { await q.vault.openWithPassword(GOOD); await q.vault.rewrap("ada", PW); });
    assert.equal(q.state.password.state, "current");
    q.vault.lock();
    await q.do(() => q.vault.openWithPassword(PW));
    q.vault.lock();
  } finally { await gw.end(); }
});

test("(6) a new key: everything readable, every other way in gone, a lost answer found again", async () => {
  const gw = await server();
  try {
    const p = await withVault(gw);
    for (const username of ["one", "two", "three"]) await add(p, { username, standing: { totp: false } });
    await p.do(() => p.vault.addPasskey("Laptop", "ada"));
    const other = await signedIn(gw, GOOD);
    await other.do(() => other.vault.openWithPassword(GOOD));
    await p.do(() => gone(p.vault.rotate("ada", "wrong-123"), "PROOF"));
    await p.do(() => p.vault.rotate("ada", GOOD));
    assert.ok(p.open);
    assert.deepEqual([p.state.keyGen, p.state.waysIn, p.state.entries.map((e) => [e.rev, e.keyGen, e.standing])], [2, [], Array(3).fill([1, 2, true])]);
    for (const e of p.state.entries) assert.equal((await read(p, e)).password, "placeholder-secret");
    await other.do(() => gone(other.vault.save(draft()), "VAULT_LOCKED"));
    assert.equal(other.open, false, "a key that is over stays in the page");
    p.between = (method, path) => (path === "/gw/vault/rotate" ? "lose" : null);
    await p.do(() => p.vault.rotate("ada", GOOD));
    p.between = null;
    assert.deepEqual([p.open, p.state.keyGen, p.state.judgement], [true, 3, "ok"]);
    assert.equal((await read(p, p.state.entries[0])).password, "placeholder-secret");
    await p.do(() => p.vault.addPasskey("Laptop", "ada")).catch((e) => assert.equal(e.code, "PASSKEY_KNOWN"));
    p.vault.lock();
  } finally { await gw.end(); }
});

test("(7) an import in batches: all in; stopped in the middle it says how many; a lost answer counts", async () => {
  const gw = await server();
  try {
    const p = await withVault(gw);
    const rows = (n, name) => Array.from({ length: n }, (_, i) => ({ id: M.newId(), sites: [`https://${name}${i}.example.com`], username: "ada", secret: { password: `placeholder-${i}`, note: "", totp: null } }));
    const seen = [];
    let batch = 0;
    p.between = (method, path) => (path === "/gw/vault/import" && ++batch === 2 ? "lose" : null);
    assert.deepEqual(await p.do(() => p.vault.importRows(rows(230, "a"), [{ kind: "project", id: "p1" }], (n) => seen.push(n))), { done: 230, stopped: null });
    assert.deepEqual([seen, p.state.entries.length, batch], [[100, 200, 230], 230, 3]);
    assert.deepEqual(p.state.entries[0].scopes, [{ kind: "project", id: "p1" }]);
    batch = 0;
    p.between = (method, path) => (path === "/gw/vault/import" && ++batch === 2 ? new Response('{"error":"x","code":"FULL"}', { status: 409, headers: { "content-type": "application/json" } }) : null);
    const r = await p.do(() => p.vault.importRows(rows(150, "b"), ALL, () => {}));
    assert.deepEqual([r.done, r.stopped.code], [100, "FULL"]);
    p.between = (method, path) => (path === "/gw/vault/import" ? new Response("<html>", { status: 524 }) : null);
    assert.equal((await p.do(() => p.vault.importRows(rows(2, "c"), ALL, () => {}))).done, 0);
    p.vault.lock();
  } finally { await gw.end(); }
});

test("(8) export tells the server and holds every value; everything deleted with the password alone, then set up again", async () => {
  const gw = await server();
  try {
    const p = await withVault(gw);
    await add(p, { sites: ["https://a.example.com", "https://b.example.com"], secret: { password: 'pl"ace,holder', note: "two\nlines", totp: { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA256", digits: 8, period: 60 } } });
    const all = await p.do(() => p.vault.readAll());
    const { columns, complete } = M.columnsOf(M.parseCsv(M.csvOf(all.map((x) => ({ ...x.entry, secret: x.secret }))))[0]);
    assert.ok(complete);
    const back = M.loginsFrom(M.parseCsv(M.csvOf(all.map((x) => ({ ...x.entry, secret: x.secret })))).slice(1), columns, []);
    assert.deepEqual(back.logins.map((l) => [l.sites, l.secret]), all[0].entry.sites.map((s) => [[s], all[0].secret]));
    assert.deepEqual((await p.do(() => M.readLog(null, 5))).map((r) => [r.kind, r.count])[0], ["exported", 1]);
    p.vault.lock();
    await p.do(() => gone(p.vault.deleteAll("ada", "wrong-123"), "PROOF"));
    await p.do(() => p.vault.deleteAll("ada", GOOD));
    assert.deepEqual([p.state.is, p.state.gone, p.storage.all()["cbase-vault-seen"]], ["none", false, "{}"]);
    await p.do(() => p.vault.setUp("ada", GOOD));
    assert.deepEqual([p.open, p.state.judgement, p.state.entries.length], [true, "ok", 0]);
    p.vault.lock();
  } finally { await gw.end(); }
});

const spoiled = async (gw, m) => {
  const p = await signedIn(gw, PW, "ada", {}, m), t = (k, x) => k.replace("{status}", x?.status);
  await p.do(() => p.vault.changePassword({ username: "ada", current: PW, fresh: GOOD }));
  /** The gateway does it, a proxy answers. */
  const spoil = async (method, path, work) => {
    let hit = 0;
    p.between = (m2, u) => (m2 === method && path.test(u) && !hit++ ? "spoil" : null);
    try { return await p.do(work); } finally { p.between = null; assert.equal(hit, 1, `${method} ${path}`); }
  };
  const { vault } = p, entry = (id) => p.state.entries.find((e) => e.id === id);
  await spoil("POST", /^\/gw\/vault$/, () => vault.setUp("ada", GOOD));
  assert.ok(p.open && p.state.is === "there");
  const d = draft();
  await spoil("PUT", /\/entries\/[^/]+$/, () => vault.save(d));
  assert.equal(entry(d.id).rev, 1);
  await spoil("PUT", /\/scopes$/, () => vault.setScopes(entry(d.id), [{ kind: "project", id: "p1" }]));
  assert.deepEqual(entry(d.id).scopes, [{ kind: "project", id: "p1" }]);
  await spoil("PUT", /\/standing$/, () => vault.standingOn(entry(d.id), false));
  assert.deepEqual([entry(d.id).standing, vault.standingByHand(entry(d.id))], [true, { totp: false }]);
  await spoil("DELETE", /\/standing$/, () => vault.standingOff(entry(d.id)));
  assert.equal(entry(d.id).standing, false);
  await spoil("POST", /\/wraps$/, () => vault.addPasskey("Laptop", "ada"));
  assert.equal(p.state.waysIn.length, 1);
  await spoil("DELETE", /\/wraps\//, () => vault.removeWay(p.state.waysIn[0].id));
  assert.equal(p.state.waysIn.length, 0);
  assert.deepEqual(await spoil("POST", /\/import$/, () => vault.importRows([{ id: m.newId(), sites: ["https://i.example.com"], username: "i", secret: d.secret }], ALL, () => {})), { done: 1, stopped: null });
  await spoil("DELETE", /\/entries\/[^/]+$/, () => vault.remove(entry(d.id)));
  assert.equal(entry(d.id), undefined);
  await spoil("POST", /\/rotate$/, () => vault.rotate("ada", GOOD));
  assert.deepEqual([p.open, p.state.keyGen, (await read(p, p.state.entries[0])).password], [true, 2, "placeholder-secret"]);
  assert.deepEqual(await spoil("POST", /\/account\/password$/, () => vault.changePassword({ username: "ada", current: GOOD, fresh: NEXT })), { opensVault: true });
  // The new session was in the spoiled answer.
  await p.do(async () => { await m.signIn("ada", NEXT, p.memory); await vault.load(); await vault.openWithPassword(NEXT); });
  await spoil("PUT", /\/password-wrap$/, () => vault.rewrap("ada", NEXT));
  // Not done: said as what it is, and nothing changed.
  p.between = (m2) => (m2 === "PUT" ? new Response("<html>", { status: 502 }) : null);
  await p.do(() => assert.rejects(vault.save(draft()), (e) => { assert.match(m.faultText(e, t), /^No proper answer came from the server \(error 502\)/); return true; }));
  p.between = null;
  assert.equal(p.state.entries.length, 1);
  await spoil("DELETE", /^\/gw\/vault$/, () => vault.deleteAll("ada", NEXT));
  assert.equal(p.state.is, "none");
};
test("(9) a proxy's error after the change is no refusal", async () => { const gw = await server(); try { await spoiled(gw, M); } finally { await gw.end(); } });

test("sabotages: each wrong client breaks one of these promises", async () => {
  const run = async (file, change, work) => {
    const { M: wrong, drop } = await vaultLib({ replace: { [`lib/vault/${file}`]: [change] } });
    const gw = await server();
    try { await assert.rejects(work(gw, wrong), undefined, `unnoticed: ${change[0]}`); } finally { await gw.end(); drop(); }
  };
  await run("fault.ts", ["noAnswer(e) || onTheWay(e) ||", "noAnswer(e) ||"], spoiled);
  await run("vault.ts", ["body.vaultWrap = {", "headers = {}; const unused = {"], newPassword);
  await run("vault.ts", ["...(standing ? { standing } : {}) }", "}"], entries);
  await run("vault.ts", ["rev: d.rev + 1, sites", "rev: d.rev, sites"], entries);
  await run("passkey.ts", ["if (!same ||", "if ("], async (gw, m) => {
    const p = await withVault(gw, "ada", m, { manager: passwordManager({ moody: true }) });
    try { await p.do(() => gone(p.vault.addPasskey("x", "ada"), "PASSKEY_UNFIT")); } finally { p.vault.lock(); }
  });
  await run("sign-in.ts", ['{ username, proof: await proofOf(password, start) }', "{ username, password }"], async (gw, m) => {
    const p = await signedIn(gw, PW, "ada", {}, m);
    assert.equal(p.readable(PW), 0);
  });
});
