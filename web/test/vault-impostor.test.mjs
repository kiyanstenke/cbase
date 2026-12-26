// A server that is not what it says: names, keys and lists held against what this browser typed, opened and wrote itself. Against the real gateway;
// `v.between` puts another answer in the place of the real one.
//   (1) the name in the answer to a sign-in and to the first account is the typed one, or it is no answer; at a start the server names the one who
//       signed in here last, or the sign-in page stands there and says why, and nothing is looked up under the other name
//   (2) somebody who is signed in sends no readable password to a server that takes proofs, under whatever name: deleting the account, a new password,
//       signing in again on the spot, the passwords of the administration
//   (3) a vault with the known epoch and generation that opens with another key is a vault set up anew: nothing is opened or written, until the person
//       has said yes. A key made here, and one that is seen for the first time, is remembered
//   (4) one's own write counts at once: a list read right after it that shows the state from before is an older one, also for the standing permission
//       and for a login that was deleted or added
// Sabotages (in memory, each red): the last test names them.
//
// Run:  node --test web/test/vault-impostor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ALL, GOOD, ID, SECRET, noticed, vaultPage, vaultUi, withGateway } from "./fixtures/vault-ui.mjs";

const NEXT = "placeholder-next-2", SECOND = "10000000-0000-4000-8000-000000000001", OTHER = "ada\u2060.";
const within = (work, options) => async (more = {}) => { const w = await vaultPage({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };
const json = (body, status = 200) => Response.json(body, { status });
const isList = (m, p) => m === "GET" && /^\/gw\/vault(\?|$)/.test(p);
const LIB = 'export * from "@/lib/vault/sign-in"; export * from "@/lib/vault/accounts"; export { sealWrap, passwordKeys } from "@/lib/vault/crypto";';
const readable = (v, text) => v.log.filter((l) => l.includes(`"password":${JSON.stringify(text)}`)).length;

const names = (more = {}) => withGateway(async (gw) => {
  await gw.start();
  const v = await vaultUi({ gw, more: LIB, ...more }), { b } = v, { M } = b;
  try {
    const renamed = (at) => async (m, p, body) => { if (p !== at) return null; const a = await (await v.pass(m, p, body)).json(); return json({ ...a, user: { ...a.user, username: OTHER } }); };
    gw.users.createUser({ username: "ada", password: GOOD });
    v.between = renamed("/gw/login");
    await assert.rejects(M.signIn("Ada ", GOOD), (e) => e.code === "OTHER_NAME");
    assert.equal(M.memory.knowsProof(OTHER), false);
    v.between = (m, p) => (p === "/gw/setup" ? json({ user: { username: OTHER, role: "admin" } }) : null);
    await assert.rejects(M.setUpServer("ada", GOOD, "token"), (e) => e.code === "OTHER_NAME");
    [v.between, v.cookie] = [null, ""]; // the real answer had brought a session
    // The page: signed in as ada, then the server says somebody else.
    b.render(b.h(M.GatewayGate, null, b.h("p", null, "the app")));
    const [name, pass] = await b.until(() => { const all = b.doc.querySelectorAll("form input"); return all.length === 2 && all; }, "the sign-in");
    b.type(name, "ADA"); b.type(pass, GOOD);
    await v.press("Sign in");
    await v.see("the app");
    assert.equal(M.memory.lastName(), "ada");
    const start = async () => { b.render(b.h(M.GatewayGate, { key: Math.random() }, b.h("p", null, "the app"))); };
    await start();
    await v.see("the app");
    v.log.length = 0;
    v.between = renamed("/gw/info");
    await start();
    assert.match((await b.until(() => b.doc.querySelector("[data-vault-renamed]"), "said")).textContent, /signed in here as \u201cada\u201d/);
    await b.settle();
    assert.ok(!b.doc.body.textContent.includes("the app") && !b.doc.body.textContent.includes(OTHER) && !v.log.some((l) => l.includes("/gw/vault") || l.includes("/gw/env")), "the page went on under the other name");
  } finally { await v.end(); await gw.end(); }
});
test("(1) another name in an answer is no answer", () => names());

const proofs = within(async (w) => {
  const { v, b, vault } = w, { M } = b;
  await vault.load();
  v.between = (m, p) => (p === "/gw/login/start" ? json({ scheme: 1, salt: null, iterations: null }) : null);
  v.log.length = 0;
  for (const work of [() => M.deleteAccount(OTHER, GOOD), () => vault.changePassword({ username: OTHER, current: GOOD, fresh: `${GOOD} x` }), () => vault.deleteAll(OTHER, GOOD), () => vault.rewrap(OTHER, GOOD), () => M.signIn(OTHER, GOOD, M.memory, true)]) await assert.rejects(work(), (e) => e.code === "SCHEME_DOWN");
  v.between = (m, p) => (p === "/gw/login/start" ? json({ error: "x" }, 404) : null);
  await assert.rejects(M.createUser({ username: "carl", password: GOOD, role: "user" }), (e) => e.code === "SCHEME_DOWN");
  assert.deepEqual([readable(v, GOOD), v.sent(GOOD)], [0, 0]);
}, { more: LIB });
test("(2) nobody who is signed in sends a readable password to a server that takes proofs", () => proofs());

const anothers = within(async (w) => {
  const { v, b, vault } = w, { M } = b, { memory } = M, s = vault.snapshot().state, seen = () => memory.seen(s.userId);
  // The value itself, computed apart from the client: the key is the one in the vault right now.
  const expected = (key) => Buffer.from(crypto.hkdfSync("sha256", key, "", "cbase/vault/known/v1", 32)).toString("base64url");
  assert.equal(seen().print, expected(vault.key), "set up here");
  await vault.rotate("ada", GOOD);
  assert.deepEqual([seen().keyGen, seen().print], [2, expected(vault.key)], "a new key made here");
  vault.lock();
  // The server has learned the password and makes a vault of its own, with every number as it was.
  const own = crypto.randomBytes(32), wrapId = "30000000-0000-4000-8000-000000000001";
  const { password } = vault.snapshot().state, keys = await M.passwordKeys(GOOD, password);
  const cipher = await M.sealWrap(keys.kek, new Uint8Array(own), { kind: "password", userId: s.userId, wrapId, keyGen: 2 });
  v.between = async (m, p) => {
    if (p === "/gw/vault/password-wrap") return json({ id: wrapId, keyGen: 2, cipher });
    if (!isList(m, p)) return null;
    const j = await (await v.pass(m, "/gw/vault")).json();
    return json({ ...j, revision: j.revision + 1, entries: [], password: { ...j.password, id: wrapId } });
  };
  await vault.load();
  assert.equal(vault.snapshot().state.judgement, "ok", "nothing to see yet");
  v.log.length = 0;
  await assert.rejects(vault.openWithPassword(GOOD), (e) => e.code === "OTHER_VAULT");
  await v.see("The vault was set up again");
  await vault.load();
  assert.deepEqual([vault.snapshot().open, vault.snapshot().state.judgement], [false, "other"], "forgotten with the next list");
  await assert.rejects(vault.changePassword({ username: "ada", current: GOOD, fresh: `${GOOD} x` }), (e) => e.code === "OTHER_VAULT");
  assert.ok(!v.log.some((l) => /^(PUT|DELETE) |^POST \/gw\/(vault |account)/.test(l)), "something was written");
  // After a yes it is the known one.
  vault.acceptState();
  await vault.openWithPassword(GOOD);
  assert.deepEqual([vault.snapshot().open, seen().print], [true, expected(own)]);
  vault.lock();
  // A memory from before has none: the next opening brings it, and a generation made elsewhere cannot be compared.
  v.between = null;
  memory.replace(s.userId, { epoch: s.epoch, keyGen: 1, revision: 1 }, "ada");
  await vault.load();
  await vault.openWithPassword(GOOD);
  assert.deepEqual([vault.snapshot().open, seen().print], [true, expected(vault.key)]);
}, { more: LIB });
test("(3) the known vault with another key is another one", () => anothers());

const behind = within(async (w) => {
  const { v, vault } = w, judged = () => vault.snapshot().state.judgement;
  const list = async () => (await v.pass("GET", "/gw/vault")).json();
  const draft = (e, password) => ({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { password, note: "", totp: null }, scopes: e.scopes, standing: null });
  /** `change` counts as done; the list after it, with its true revision, holds `held` of before. */
  const after = async (what, change, keep) => {
    const before = await list();
    v.between = null;
    await change();
    v.between = async (m, p) => { if (!isList(m, p)) return null; const now = await list(); return json({ ...now, entries: keep(now.entries, before.entries) }); };
    await vault.load();
    assert.equal(judged(), "older", what);
    v.between = async (m, p) => (isList(m, p) ? json(await list()) : null);
    await vault.load();
    assert.equal(judged(), "ok", `${what}: the true list`);
  };
  const former = (now, before) => now.map((e) => before.find((x) => x.id === e.id) ?? e);
  await vault.load();
  await after("a new password", () => vault.save(draft(w.entry(), NEXT)), former);
  await after("the permission on", () => vault.standingOn(w.entry(), false), former);
  await after("the permission off", () => vault.standingOff(w.entry()), former);
  await after("one that was added", () => vault.save({ ...draft(w.entry(), SECRET), id: SECOND, rev: 0, accessRev: undefined, scopes: ALL }), (now) => now.filter((e) => e.id !== SECOND));
  const deleted = vault.entry(SECOND);
  await after("one that was deleted", () => vault.remove(vault.entry(SECOND)), (now, before) => [...now, before.find((e) => e.id === SECOND)]);
  // Back again, and the person has said yes to it.
  v.between = async (m, p) => { if (!isList(m, p)) return null; const now = await list(); return json({ ...now, entries: [...now.entries, deleted] }); };
  await vault.load();
  assert.equal(judged(), "older");
  vault.acceptState();
  await vault.load();
  assert.equal(judged(), "ok");
  assert.deepEqual([(await vault.read(w.entry())).password, vault.entry(ID).standing], [NEXT, false]);
});
test("(4) a list behind one's own write is an older state", () => behind());

test("sabotages: each believed server is noticed", async () => {
  const vault = "lib/vault/vault.ts", memory = "lib/vault/memory.ts", signIn = "lib/vault/sign-in.ts", gate = "lib/gateway.tsx";
  for (const [file, change, work] of [
    [signIn, ['if (typeof a?.user?.username !== "string" || signInName(a.user.username) !== signInName(typed)) throw new VaultFault("OTHER_NAME");', ""], names],
    [gate, ['if (!memory.isLast(j.user.username)) { setLast(memory.lastName()); return setPhase("login"); }', ""], names], [gate, ["    memory.signedInAs(u.username);\n", ""], names],
    [signIn, ['if (start.by !== "proof" && known.takesProofs()) throw', "if (false) throw"], proofs], [signIn, ['if (known.takesProofs()) throw new VaultFault("SCHEME_DOWN");\n  return { password };', "return { password };"], proofs],
    [signIn, ["const start = await startAgain(username, known);\n  return", "const start = await startSignIn(username, known);\n  return"], proofs], [vault, ["let start = await startAgain(", "let start = await startSignIn("], proofs],
    [memory, ["return !s.print || s.print === print;", "return true;"], anothers], [memory, ["if (s?.print && next.keyGen === s.keyGen) next.print = s.print;", ""], anothers], [vault, [", print: await printOf(key) }", " }"], anothers],
    [vault, ["          this.known.knowsKey(s.userId, { epoch: s.epoch, keyGen }, await printOf(key));\n", ""], anothers], [vault, ['this.strange.keyGen === a.keyGen) judgement = "other";', "this.strange.keyGen === a.keyGen) { /* */ }"], anothers],
    [vault, ["    this.strange = null;\n", ""], anothers], [memory, ["if (!s.print) this.replace(userId, { ...s, print });", ""], anothers], [vault, ["      await this.recognise(key, s);\n      return", "      return"], anothers],
    [vault, ["else this.newest.set(e.id,", "else if (n) (() => {})(); else this.newest.set(e.id,"], behind], [vault, ["n?.accessRev ?? 0), at: next }", "n?.accessRev ?? 0), at: 0 }"], behind],
    [vault, ["this.newest.set(e.id, { rev: e.rev, accessRev: 0, at: next, gone: true });", "this.newest.delete(e.id);"], behind],
  ]) await noticed(() => work({ replace: { [file]: [change] } }), change[0]);
});
