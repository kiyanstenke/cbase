// Which websites are a project's own, as the user's container hears it (vault-grants.js `ownedOf`, `ownedChanged`; vault-contract.js BACKEND_ROUTES.owned). What the container makes of it: server/backend/test/login-start.test.js.
//   (1) what is sent: the hosts of an entry's websites and learned domains, for each project it is allowed for. The workspace and "everywhere" count for none; a deleted entry, and
//       another user's, not at all. Of a project every host, however many
//   (2) the mark goes only with the answer: after 5 s, 30 s, then every minute again; a change while it is on the way is sent afterwards; a container that does not know the question is not asked again
//       before the next change; one that does not run is neither asked nor started; the end of the connection calls the next try off
//  (2a) while the event stream stands, a port docker did not name, a look that failed and the answer of another user's container are no news: it is tried again, and the port is looked up anew
//  (2b) a sign-in teaches an entry a domain: that is such a change
//  (2d) and before a login leaves that a project has by name the container has said yes once more, whatever it was told before: else it goes nowhere
//  (2c) so does one that ended well only after a code typed by hand: the container says it of the password once more, and only an outcome that had left it open is changed by that
//   (3) through the real gateway: after every connection, also without a vault, and after every change that can make a difference
//
// Sabotages, each seen red: `s.kind = 'project'` or `deleted_at IS NULL` or `s.user_id = ?` out of ownedNames, `domains` left out there, the names of a project cut off at 200 ⇒ (1); `owing.delete` before the answer, `o.again` not asked, the 4xx
// repeated, `stop` out of `disconnected`, always the first of OWNED_AGAIN_MS ⇒ (2); `running` not waited for, `listening` not asked, `user` out of `ask` ⇒ (2a); ownedChanged out of `connected`, out of handle() in vault-routes.js, ⇒ (3); out of what a sign-in teaches ⇒ (2b); `ready` always true, `own` always false or always true ⇒ (2d); OUTCOMES_OPEN not looked at in reportOutcome (never, or whatever stood there) ⇒ (2c).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareSetup } from "./gateway-harness.mjs";
import { BACKEND_ROUTES, LIMITS, OUTCOMES_OPEN } from "./vault-contract.js";
import { boundData, sealFill } from "./vault-crypto.js";
import { fillReceiver, newDevice, passwordKeys } from "./vault-device.mjs";
import { OWNED_AGAIN_MS, ownedOf, vaultGrants } from "./vault-grants.js";
import { serverKey } from "./vault-key.js";
import * as store from "./vault-store.js";
import * as users from "./users.js";

const OWNED = BACKEND_ROUTES.owned;
const project = (id) => ({ kind: "project", id });
const SHOP = "https://shop.example.com";

/** A store with two users; `put` writes an entry with these places. */
function bench(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-owned-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  users.initUsers(path.join(root, "data"));
  const [ada, bob] = ["ada", "bob"].map((username) => users.createUser({ username, password: "correct-123" }).id);
  const key = serverKey({ file: path.join(root, "secrets", "k"), dataDir: path.join(root, "data"), sealedKeyIds: store.sealedKeyIds });
  for (const uid of [ada, bob]) {
    const s = key.seal(Buffer.from("wrap"), []);
    store.createVault(uid, { authHash: "x", wrap: { id: `w-${uid}`, keyGen: 1, wrap: s.sealed, keyId: s.keyId }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
  }
  const put = (uid, id, scopes, sites = [`https://${id}.example.com`]) => {
    const r = store.putEntries(uid, [{ id, rev: 0, keyGen: 1, sites, username: id, hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.", scopes, standing: null }]);
    assert.equal(r.code, undefined);
  };
  return { ada, bob, key, put };
}

test("(1) the hosts of what is allowed for a project, and nothing else", (t) => {
  const { ada, bob, put } = bench(t);
  assert.deepEqual(ownedOf(ada), []);
  assert.deepEqual(ownedOf("nobody"), []);
  put(ada, "one", [project("p1")], ["https://shop.example.com", "https://login.example.com:8443"]);
  put(ada, "two", [project("p2"), project("p1"), { kind: "workspace", id: "w1" }], ["http://intranet.example.org"]);
  put(ada, "space", [{ kind: "workspace", id: "w1" }]);
  put(ada, "all", [{ kind: "all", id: "" }]);
  put(ada, "nowhere", []);
  put(bob, "foreign", [project("p1")]);
  store.setDomains(ada, "one", ["accounts.example.net"]);
  const both = [
    { projectId: "p1", names: ["accounts.example.net", "intranet.example.org", "login.example.com", "shop.example.com"] },
    { projectId: "p2", names: ["intranet.example.org"] },
  ];
  assert.deepEqual(ownedOf(ada), both);
  assert.deepEqual(ownedOf(bob), [{ projectId: "p1", names: ["foreign.example.com"] }]);
  store.deleteEntry(ada, "two", 1);
  assert.deepEqual(ownedOf(ada), [{ projectId: "p1", names: both[0].names.filter((n) => n !== "intranet.example.org") }]);

  const sites = Array.from({ length: 30 }, (_, i) => Array.from({ length: LIMITS.sites }, (__, j) => `https://m${String(i * LIMITS.sites + j).padStart(3, "0")}.example.com`));
  for (const [i, some] of sites.entries()) put(ada, `many-${i}`, [project("p3")], some);
  assert.deepEqual(ownedOf(ada).find((p) => p.projectId === "p3").names, sites.flat().map((s) => new URL(s).hostname), "every one");
});

test("(2) the container is told until it has said yes", async (t) => {
  const { ada, key, put } = bench(t);
  put(ada, "shop", [project("p1")]);
  const got = [];
  let answer = () => [200, { ok: true }], hold = null, reachable = true, started = 0;
  const srv = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    got.push({ m: req.method, url: req.url, body: JSON.parse(Buffer.concat(parts)) });
    const now = answer();
    await hold;
    if (!now) return req.socket.destroy();
    res.writeHead(now[0], { "content-type": "application/json" });
    res.end(JSON.stringify(now[1]));
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const planned = []; // { fn, ms, off }
  const grants = vaultGrants({
    key, isActive: users.isActive, notice() {}, running: async () => (reachable ? port : null), backend: async () => { started++; return { port }; },
    after: (ms, fn) => { const p = { fn, ms, off: false }; planned.push(p); return () => { p.off = true; }; },
  });
  await grants.connected(ada);
  assert.deepEqual(got, [{ m: OWNED.method, url: OWNED.path, body: { projects: [{ projectId: "p1", names: ["shop.example.com"] }] } }]);
  assert.equal(planned.length, 0);

  // No answer, an error, a yes that is none: again, and later each time.
  const failures = [() => null, () => [500, {}], () => [200, {}], () => [502, null]];
  answer = failures[0];
  await grants.ownedChanged(ada);
  for (const next of [...failures.slice(1), () => [200, { ok: true }]]) {
    answer = next;
    await planned.at(-1).fn();
  }
  assert.deepEqual(planned.map((p) => p.ms), [OWNED_AGAIN_MS[0], OWNED_AGAIN_MS[1], OWNED_AGAIN_MS[2], OWNED_AGAIN_MS[2]]);

  // A change while one is on the way: the new state follows, and only once.
  let go;
  hold = new Promise((r) => { go = r; });
  answer = () => [200, { ok: true }];
  const from = got.length, first = grants.ownedChanged(ada);
  while (got.length === from) await new Promise((r) => setImmediate(r));
  put(ada, "bank", [project("p2")]);
  void grants.ownedChanged(ada); void grants.ownedChanged(ada);
  hold = null; go();
  await first;
  assert.deepEqual(got.slice(from).map((g) => g.body.projects.map((p) => p.projectId)), [["p1"], ["p1", "p2"]]);

  // An older version does not know the question.
  const plans = planned.length;
  for (const status of [404, 405, 400]) { answer = () => [status, {}]; await grants.ownedChanged(ada); }
  assert.equal(planned.length, plans, "the same words again would not help");

  // The end of the connection.
  answer = () => [500, {}];
  await grants.ownedChanged(ada);
  assert.equal(planned.at(-1).off, false);
  grants.disconnected(ada);
  assert.equal(planned.at(-1).off, true);
  reachable = false;
  const n = got.length;
  await grants.ownedChanged(ada); await grants.connected(ada);
  assert.deepEqual([got.length, started], [n, 0], "a container was asked or started for it");
});

test("(2a) no port, or the wrong one, while the stream stands: tried again", async (t) => {
  const { ada, bob, key, put } = bench(t);
  put(ada, "shop", [project("p1")]);
  const got = [], planned = [];
  let names = {};
  const srv = http.createServer((req, res) => {
    got.push(req.url);
    req.resume();
    res.writeHead(200, { "content-type": "application/json", ...names });
    res.end('{"ok":true}');
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  let look = async () => null;
  const grants = vaultGrants({
    key, isActive: users.isActive, notice() {}, backend: async () => ({ port }), running: () => look(),
    after: (ms, fn) => { planned.push({ ms, fn }); return () => {}; },
  });
  await grants.connected(ada);
  look = async () => { throw new Error("docker does not answer"); };
  await planned.at(-1).fn();
  assert.deepEqual([got.length, planned.length], [0, 2], "the news was given up, or sent to nobody");
  look = async () => port;
  names = { "x-cbase-user": bob };
  await planned.at(-1).fn();
  assert.deepEqual([got.length, planned.length], [1, 3], "the yes of another user's container was taken for this one's");
  names = { "x-cbase-user": ada };
  await planned.at(-1).fn();
  assert.deepEqual([got.length, planned.length], [2, 3]);
  // Nobody listens any more: it hears it when it is connected.
  look = async () => null;
  grants.disconnected(ada);
  await grants.ownedChanged(ada);
  assert.deepEqual([got.length, planned.length], [2, 3]);
});

test("(2b) a website a sign-in went over and the entry did not know: the container hears it at once", async (t) => {
  const { ada, key, put } = bench(t);
  put(ada, "shop", [project("p1")], [SHOP]);
  const requestId = "request-000000000001", receiver = fillReceiver(), told = [];
  let grantId = null, heard = () => {};
  const hears = new Promise((r) => { heard = r; });
  const srv = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const say = (json) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
    if (req.url === OWNED.path) { told.push(JSON.parse(Buffer.concat(parts)).projects); say({ ok: true }); return told.length > 1 && heard(); }
    if (req.url.endsWith("/open")) return say({ requestId, purpose: "login", origin: SHOP, topOrigin: SHOP, workspaceId: "w1", projectId: "p1", chatId: "c1", agentId: null, reason: "", browser: "main", fields: ["username", "password"], publicKey: receiver.publicKey });
    if (req.url.endsWith("/outcomes")) return say({ outcomes: [{ grantId, status: "signed_in", domains: ["shop.example.com", "accounts.example.net"] }] });
    say({ accepted: true });
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const grants = vaultGrants({ key, isActive: users.isActive, notice() {}, running: () => port, backend: async () => ({ port }) });
  const o = await grants.openFor(ada, "s", requestId);
  grantId = o.grant.id;
  const sealed = sealFill({ username: "ada", password: "placeholder" }, o.request.publicKey, boundData("fill", { grantId, nonce: o.grant.nonce, origin: SHOP, entryId: "shop" }));
  assert.equal((await grants.approve(ada, "s", grantId, { entryId: "shop", sealed }, null)).ok, true);
  assert.deepEqual(told, [[{ projectId: "p1", names: ["shop.example.com"] }]], "with the login itself, see (2d)");
  await grants.event(ada, { type: "login-outcome", id: requestId });
  await hears;
  assert.deepEqual(told.slice(1), [[{ projectId: "p1", names: ["accounts.example.net", "shop.example.com"] }]]);
});

test("(2c) signed in after all", async (t) => {
  const { ada, key, put } = bench(t), LED = ["example.com", "example.net"];
  put(ada, "shop", [project("p1")], [SHOP]);
  const receiver = fillReceiver(), names = () => ownedOf(ada)[0].names;
  let fields = ["username", "password"], outcomes = [];
  const srv = http.createServer((req, res) => {
    req.resume();
    const say = (json) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
    if (req.url.endsWith("/open")) return say({ requestId: req.url.split("/").at(-2), purpose: fields[0] === "code" ? "code" : "login", origin: SHOP, topOrigin: SHOP, workspaceId: "w1", projectId: "p1", chatId: "c1", agentId: null, reason: "", fields, publicKey: receiver.publicKey });
    if (req.url.endsWith("/outcomes")) return say({ outcomes });
    say(req.url === OWNED.path ? { ok: true } : { accepted: true });
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const grants = vaultGrants({ key, isActive: users.isActive, notice() {}, running: () => port, backend: async () => ({ port }) });
  const report = async (id, grantId, status, domains) => { outcomes = [{ grantId, status, domains }]; await grants.event(ada, { type: "login-outcome", id }); return store.fillOf(ada, grantId).outcome; };
  const give = async (id, entryId, value) => {
    const o = await grants.openFor(ada, "s", id), grantId = o.grant.id;
    const sealed = sealFill(value, o.request.publicKey, boundData("fill", { grantId, nonce: o.grant.nonce, origin: SHOP, entryId: entryId ?? "-" }));
    assert.equal((await grants.approve(ada, "s", grantId, { entryId, sealed }, null)).ok, true);
    return grantId;
  };
  let n = 0;
  for (const status of OUTCOMES_OPEN) {
    store.setDomains(ada, "shop", []);
    const id = `request-00000000000${++n}`, password = await give(id, "shop", { username: "ada", password: "placeholder" });
    assert.equal(await report(id, password, status, []), status);
    assert.deepEqual(names(), ["shop.example.com"]);
    if (status === "code_needed") {
      fields = ["code"];
      const next = `request-1000000000${n}`, code = await give(next, null, { code: "123456" });
      fields = ["username", "password"];
      assert.equal(await report(next, code, "signed_in", LED), "signed_in");
      assert.deepEqual(names(), ["shop.example.com"], "starting point: the code belongs to no entry");
    }
    assert.equal(await report(id, password, "signed_in", LED), "signed_in");
    assert.deepEqual(names(), ["example.com", "example.net", "shop.example.com"], status);
  }
  store.setDomains(ada, "shop", []);
  const id = "request-200000000000", refused = await give(id, "shop", { username: "ada", password: "placeholder" });
  await report(id, refused, "rejected", []);
  assert.equal(await report(id, refused, "signed_in", LED), "rejected");
  assert.deepEqual(names(), ["shop.example.com"]);
});

test("(2d) a login of a project leaves only after the container knows whose it is", async (t) => {
  const { ada, key, put } = bench(t), receiver = fillReceiver(), asked = [], entry = { projectId: "p1" };
  put(ada, "shop", [{ kind: "workspace", id: "w1" }], [SHOP]);
  let owned = [200, { ok: true }], n = 0;
  const srv = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const what = req.url === OWNED.path ? "owned" : req.url.split("/").at(-1), say = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
    if (what === "open") return say(200, { requestId: req.url.split("/").at(-2), purpose: "login", origin: SHOP, topOrigin: SHOP, workspaceId: "w1", projectId: entry.projectId, chatId: "c1", agentId: null, reason: "", fields: ["username", "password"], publicKey: receiver.publicKey });
    asked.push(what === "owned" ? JSON.parse(Buffer.concat(parts)).projects.map((p) => p.projectId).join() : what);
    if (what === "owned") return owned ? say(...owned) : req.socket.destroy();
    say(200, { accepted: true });
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  // Its event stream does not stand, so nobody has told it anything.
  const grants = vaultGrants({ key, isActive: users.isActive, notice() {}, running: () => null, backend: async () => ({ port }) });
  const give = async () => {
    asked.length = 0;
    const o = await grants.openFor(ada, "s", `request-30000000000${++n}`), grantId = o.grant.id;
    const sealed = sealFill({ username: "ada", password: "placeholder" }, o.request.publicKey, boundData("fill", { grantId, nonce: o.grant.nonce, origin: SHOP, entryId: "shop" }));
    const r = await grants.approve(ada, "s", grantId, { entryId: "shop", sealed }, null);
    return [r.ok ?? r.code, store.fillOf(ada, grantId).outcome, ...asked];
  };
  assert.deepEqual(await give(), [true, "sent", "deliver"], "one of the workspace: nothing to say");
  put(ada, "late", [project("p1")], ["https://late.example.com"]);
  assert.deepEqual(await give(), [true, "sent", "deliver"]);
  store.deleteEntry(ada, "late", 1);
  store.setScopes(ada, "shop", [project("p1"), { kind: "workspace", id: "w1" }]);
  assert.deepEqual(await give(), [true, "sent", "p1", "deliver"], "first whose it is, then the value");
  for (const failed of [[500, {}], [200, {}], null]) { owned = failed; assert.deepEqual(await give(), ["BACKEND", "failed", "p1"], `${failed}`); }
  owned = [404, {}];
  assert.deepEqual(await give(), [true, "sent", "p1", "deliver"], "an older version");
  owned = null; entry.projectId = null;
  assert.deepEqual(await give(), [true, "sent", "deliver"], "in the workspace it is no project's");
});

test("(3) through the real gateway: with every connection, and with every change that can make a difference", async () => {
  const gw = await prepareSetup();
  const got = [];
  gw.echo.answer = (req, res) => {
    if (req.url !== OWNED.path) return false;
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => { got.push(JSON.parse(Buffer.concat(parts)).projects); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
    return true;
  };
  try {
    const keys = await passwordKeys("anchor velvet cactus orbit tulip");
    gw.users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
    await gw.start();
    const d = newDevice(gw.base);
    await d.signIn("ada", "anchor velvet cactus orbit tulip");
    assert.equal((await d.ask("GET", "/api/chats")).status, 200); // starts the container
    /** Waits until the container has this state, whatever came before. */
    const has = async (state, what) => assert.ok(await gw.waitUntil(() => JSON.stringify(got.at(-1)) === JSON.stringify(state)), `${what}: ${JSON.stringify(got.at(-1))}\n${gw.log()}`);
    await has([], "without a vault: nothing is a project's own, and that is said");
    assert.equal((await d.createVault(keys)).status, 200);
    const p1 = (...names) => [{ projectId: "p1", names }];

    const { id, json } = await d.add({ scopes: [project("p1")] });
    assert.ok(json.ok);
    await has(p1("shop.example.com"), "a new entry");
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/domains`, { domains: ["example.net"] })).status, 200);
    await has(p1("example.net", "shop.example.com"), "another domain");
    const { accessRev } = (await d.vault("GET", "/gw/vault")).json.entries[0];
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "workspace", id: "w1" }], accessRev })).status, 200);
    await has([], "for the workspace now");
    const imported = crypto.randomUUID();
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: [{ id: imported, ...d.entryBody(imported, { scopes: [project("p2")], sites: ["https://b.example.org"] }) }] })).status, 200);
    await has([{ projectId: "p2", names: ["b.example.org"] }], "an import");
    assert.equal((await d.vault("DELETE", `/gw/vault/entries/${imported}`, { rev: 1 })).status, 200);
    await has([], "deleted");

    await d.add({ scopes: [project("p1")], sites: ["https://c.example.org"] });
    await has(p1("c.example.org"), "another new entry");
    const before = got.length;
    await gw.drain();
    await gw.start();
    d.ask = Object.assign(newDevice(gw.base), { cookie: d.cookie }).ask;
    assert.equal((await d.ask("GET", "/api/chats")).status, 200);
    assert.ok(await gw.waitUntil(() => got.length > before), `nothing said after a new connection\n${gw.log()}`);
    assert.deepEqual(got.at(-1), p1("c.example.org"));
    assert.equal((await d.vault("DELETE", "/gw/vault", {})).status, 200);
    await has([], "the vault deleted");
  } finally { await gw.end(); }
});
