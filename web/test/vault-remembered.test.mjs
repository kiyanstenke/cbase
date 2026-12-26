// What a browser knows of a vault from before, held against what the server says now, and steps that outlive the person who began them. Against the
// real gateway; `v.between` puts another answer in the place of the real one.
//   (1) whose vault a user name has is remembered: another userId is a vault set up anew, or one that is gone, and never one seen for the first
//       time; the rule for passwords stays, too. Confirmed, the former one is forgotten, and an account that was deleted and made again is a new one
//   (2) a list with an earlier state of a login, or without one that nobody deleted, is an older state, until the person has read it; a deletion
//       and a list that has come back to what was known are none
//   (3) once the vault was locked, no request follows in a step that has waited for one: no readable password, no file with every login, no further
//       batch of an import
//   (4) deleting the account forgets its vault by the name, also where the vault cannot be read at that moment
//   (5) while a save is on its way the fields are locked: nothing can be typed that would be lost
//   (6) a standing permission that ended on another device while the form still showed it as on is told
//   (7) of several passwords in one form the refusal names the wrong one
// Sabotages (in memory, each red): the last test names them.
//
// Run:  node --test web/test/vault-remembered.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL, GOOD, ID, PW, SECRET, SITE, noticed, vaultPage } from "./fixtures/vault-ui.mjs";

const NEXT = "placeholder-next-2", FOREIGN = "20000000-0000-4000-8000-000000000001", SECOND = "10000000-0000-4000-8000-000000000001";
const within = (work, options) => async (more = {}) => { const w = await vaultPage({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };
const json = (body, status = 200) => Response.json(body, { status });
const isList = (m, p) => m === "GET" && /^\/gw\/vault(\?|$)/.test(p);
/** The full list as the gateway has it, changed. */
const listed = (v, change) => async (m, p) => (isList(m, p) ? json(change(await (await v.pass(m, "/gw/vault")).json())) : null);
const second = (vault) => vault.save({ id: SECOND, rev: 0, sites: ["https://b.example.com"], username: "eve", secret: { password: "placeholder-b", note: "", totp: null }, scopes: ALL, standing: null });
/** The page once more, as after a reload: what it knows is in the storage alone. */
const reloaded = async (w) => { const { b } = w, fresh = new b.M.Vault(b.M.memory); fresh.signedInAs("Ada "); await fresh.load(); return fresh; };

const whose = within(async (w) => {
  const { v, b, vault } = w, { userId } = vault.snapshot().state, { memory } = b.M;
  await vault.load();
  assert.equal(memory.vaultOf("ada"), userId);
  // Gone, says the server, and names somebody nobody knows.
  v.between = (m, p) => (isList(m, p) ? json({ userId: FOREIGN, needsNewPassword: false, exists: false, standing: { key: "ready" }, oldClients: [] }) : null);
  const none = await reloaded(w);
  assert.deepEqual([none.snapshot().state.is, none.snapshot().state.gone], ["none", true]);
  // Or it has one, of somebody nobody knows.
  v.between = listed(v, (j) => ({ ...j, userId: FOREIGN }));
  const anew = await reloaded(w);
  assert.equal(anew.snapshot().state.judgement, "other");
  await assert.rejects(anew.openWithPassword(GOOD), (e) => e.code === "OTHER_VAULT");
  assert.deepEqual([memory.vaultOf("ada"), !!memory.seen(FOREIGN)], [userId, false], "believed without a word");
  // Under another name it is simply the vault of somebody else.
  const eve = new b.M.Vault(memory);
  eve.signedInAs("eve");
  await eve.load();
  assert.equal(eve.snapshot().state.judgement, "ok");
  memory.forgetVault(FOREIGN);
  // Read and confirmed: from now on it is this one, and nothing of the former is left.
  anew.acceptState();
  assert.deepEqual([memory.vaultOf("ada"), memory.seen(userId), (await reloaded(w)).snapshot().state.judgement], [FOREIGN, null, "ok"]);
  // "Understood" forgets the one that is gone, whoever the server names.
  v.between = (m, p) => (isList(m, p) ? json({ userId, needsNewPassword: false, exists: false, standing: { key: "ready" }, oldClients: [] }) : null);
  const understood = await reloaded(w);
  assert.equal(understood.snapshot().state.gone, true);
  await understood.forgetVault();
  assert.deepEqual([understood.snapshot().state.gone, memory.vaultOf("ada")], [false, null]);
});
test("(1) another user behind a known name is a vault set up anew, or one that is gone", () => whose());

const older = within(async (w) => {
  const { v, vault, b } = w, judged = () => vault.snapshot().state.judgement;
  const old = (await (await v.pass("GET", "/gw/vault")).json()).entries.find((e) => e.id === ID);
  await second(vault);
  await w.edit(); await v.submit(); await w.closed();
  await vault.load();
  assert.deepEqual([judged(), w.entry().rev], ["ok", 2]);
  // The former password under the present revision of the list.
  v.between = listed(v, (j) => ({ ...j, entries: j.entries.map((e) => (e.id === ID ? old : e)) }));
  await vault.load();
  assert.equal(judged(), "older");
  await v.see("The server went back to an older state");
  v.between = null;
  await vault.load();
  assert.equal(judged(), "older", "nothing has changed, and nobody has read it");
  // One that is missing, and the list says nothing of a deletion.
  v.between = listed(v, (j) => j);
  await vault.load();
  assert.equal(judged(), "ok", "it is back to what was known");
  v.between = listed(v, (j) => ({ ...j, entries: j.entries.filter((e) => e.id !== SECOND) }));
  await vault.load();
  assert.equal(judged(), "older");
  vault.acceptState();
  const without = v.between;
  v.between = listed(v, (j) => ({ ...j, entries: [] }));
  await vault.load();
  assert.equal(judged(), "older", "accepted is what stood there, not whatever comes next");
  v.between = without;
  await vault.load();
  assert.equal(judged(), "ok", "read is read");
  v.between = listed(v, (j) => j);
  await vault.load();
  // Deleted on another device: told as that, or by a list that has moved on.
  await w.elsewhere((o) => o.remove(o.entry(SECOND)));
  v.between = null;
  await vault.load();
  assert.deepEqual([judged(), vault.entry(SECOND)], ["ok", undefined]);
  await second(vault).catch(() => {}); // an id that was used stays used; the list is what counts
  await w.elsewhere((o) => o.remove(o.entry(ID)));
  v.between = listed(v, (j) => j);
  await vault.load();
  assert.deepEqual([judged(), w.entry()], ["ok", undefined]);
  assert.ok(!b.doc.body.textContent.includes("The server went back to an older state"));
});
test("(2) an earlier state of a login under an unchanged revision is an older state", () => older());

const left = within(async (w) => {
  const { v, b, vault } = w, before = w.entry(), row = { id: SECOND, sites: [SITE], username: "row", secret: { password: "placeholder-r", note: "", totp: null } };
  const stopped = async () => { const { done, stopped: why } = await vault.importRows([row], ALL, () => {}); assert.equal(done, 0); throw why; };
  for (const step of [() => vault.readAll(), stopped, () => vault.standingOn(before, false), () => vault.save({ id: ID, rev: before.rev, accessRev: before.accessRev, sites: before.sites, username: before.username, secret: { password: NEXT, note: "", totp: null }, scopes: before.scopes, standing: { totp: false } })]) {
    if (!vault.snapshot().open) await vault.openWithPasskey();
    await vault.load();
    v.log.length = 0;
    // It asks for the state first. The person leaves while that takes its time.
    let go;
    v.between = async (m, p) => { if (isList(m, p)) { v.between = null; await new Promise((r) => { go = r; }); } return null; };
    const refused = assert.rejects(step(), (e) => e.code === "LOCKED");
    await b.until(() => go, "the question for the state");
    vault.lock();
    go();
    await refused;
    assert.deepEqual([v.sent(SECRET), v.sent(NEXT), v.log.filter((l) => /^(PUT|POST) /.test(l)).length, vault.snapshot().open], [0, 0, 0, false]);
  }
});
test("(3) nobody there any more: the password does not go out behind their back", () => left());

const account = within(async (w) => {
  const { v, b, vault, gw } = w, { userId } = vault.snapshot().state;
  await vault.load();
  assert.ok(b.M.memory.seen(userId));
  // A page that never read the vault, and now cannot.
  v.between = (m, p) => (isList(m, p) ? json({ error: "x" }, 502) : null);
  const fresh = new b.M.Vault(b.M.memory);
  fresh.signedInAs("ada");
  await fresh.load();
  assert.equal(fresh.snapshot().state, null);
  await b.M.deleteAccount("Ada", GOOD, b.M.memory, fresh);
  await b.until(() => !gw.users.listUsers().length, "the account is gone");
  assert.deepEqual([b.M.memory.seen(userId), b.M.memory.vaultOf("ada"), b.M.memory.knowsProof("ada")], [null, null, true]);
}, { more: 'export { deleteAccount } from "@/lib/vault/accounts";' });
test("(4) the account goes, and so does what is known of its vault, by the name", () => account());

const fields = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit();
  let go;
  v.between = async (m) => { if (m === "PUT") { v.between = null; await new Promise((r) => { go = r; }); return json({ error: "x", code: "FULL" }, 409); } return null; };
  await v.submit();
  await b.until(() => go, "on its way");
  const all = () => [...w.sheet().querySelectorAll("input:not([type=hidden]), textarea, [role=switch]")];
  assert.ok(all().length > 3 && all().every((x) => x.matches(":disabled")), "a field that can be typed into");
  go();
  await v.see("The vault is full.");
  assert.ok(!w.sheet().querySelector('[data-vault-field="secret"]').matches(":disabled"));
  assert.equal(w.value(), NEXT);
  await v.submit();
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
});
test("(5) what is on its way cannot be typed over", () => fields());

const ended = within(async (w) => {
  const { v, vault } = w;
  await vault.standingOn(w.entry(), false);
  await w.edit();
  await w.elsewhere((o) => o.standingOff(o.entry(ID)));
  await v.submit();
  await v.see("Its standing permission is off now.");
  assert.deepEqual([(await vault.read(w.entry())).password, w.entry().standing], [NEXT, false]);
});
test("(6) a permission that ended elsewhere under an open form is told", () => ended());

const named = within(async (w) => {
  const { v, b, vault, gw } = w, GIVEN = "given-by-admin", OWN = "violet harbor magnet quiet ladder", { id } = gw.users.listUsers().find((u) => u.username === "ada"), mine = v.cookie;
  gw.users.createUser({ username: "root", password: PW, role: "admin" });
  vault.lock();
  v.cookie = "";
  assert.equal((await v.pass("POST", "/gw/login", { username: "root", password: PW })).status, 200);
  await b.M.resetPassword({ id, username: "ada" }, GIVEN);
  v.cookie = mine;
  await b.M.signIn("ada", GIVEN);
  await vault.load();
  await v.press("Change password\u2026");
  await v.fill("current", "wrong-one"); await v.fill("former", GOOD); await v.fill("fresh", OWN); await v.fill("again", OWN);
  await v.submit();
  await v.see("The present password is wrong.");
  await v.fill("current", GIVEN); await v.fill("former", "wrong-one");
  await v.submit();
  await v.see("The password from before the reset is wrong.");
  await v.fill("former", GOOD);
  await v.submit();
  await w.closed();
  assert.equal(vault.snapshot().state.password.state, "current");
}, { more: 'export { resetPassword } from "@/lib/vault/accounts"; export { signIn } from "@/lib/vault/sign-in";' });
test("(7) the refusal names the password that is wrong", () => named());

test("sabotages: each wrong client or page is noticed", async () => {
  const vault = "lib/vault/vault.ts", memory = "lib/vault/memory.ts", entry = "components/vault/EntrySheet.tsx";
  for (const [file, change, work] of [
    [memory, ['if (this.isForeign(userId, name)) return "other";', ""], whose], [vault, [" || this.known.isForeign(a.userId, this.name), ...known", ", ...known"], whose],
    [memory, ["[signInName(name)];\n    return typeof u", "[name];\n    return typeof u"], whose], [memory, ["if (this.isForeign(userId, name)) this.forgetVault(this.vaultOf(name)!);", ""], whose],
    [vault, ["    this.forgetIts(s.userId);\n", "    this.known.forgetVault(s.userId);\n"], whose],
    [vault, ['if (judgement === "ok" && this.wentBack(a, entries)) judgement = "older";', ""], older], [vault, ["e.rev < n.rev || ", ""], older], [vault, [": !n.gone && !ended.has(id) && !(a.full && a.revision > n.at)", ": false"], older],
    [vault, [": !n.gone && !ended.has(id) && !(a.full && a.revision > n.at)", ": !ended.has(id)"], older], [vault, ["!ended.has(id) && ", ""], older], [vault, ["    this.saw(s, s.entries);\n", ""], older],
    [vault, ["await this.fetchState(); this.stillOpen(key); this.standsOn(d);", "await this.fetchState(); this.standsOn(d);"], left], [vault, ["await this.fetchState(); this.stillOpen(key); this.standsOn(e);", "await this.fetchState(); this.standsOn(e);"], left],
    [vault, ["    this.stillOpen(key);\n    const s = this.mayOpen(), out: { entry", "    const s = this.mayOpen(), out: { entry"], left], [vault, ["          this.stillOpen(key);\n", ""], left],
    [vault, ["for (const u of [userId, this.known.vaultOf(name)])", "for (const u of [userId])"], account],
    ["components/vault/parts.tsx", ["<Fields sending={held}>", "<Fields sending={false}>"], fields],
    [entry, ["if (over) return setSaved(over);", ""], ended],
    [vault, ['codeOf(e) === "PROOF" ? new VaultFault("PRESENT_PASSWORD") : e', "e"], named],
  ]) await noticed(() => work({ replace: { [file]: [change] } }), change[0]);
});
