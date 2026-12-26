// What the page makes of the answers to its own changes and questions, against the real gateway: `v.between` puts another answer in the place of the
// real one.
//   (1) an answer is about the login that was asked for: another id, an older state or another ciphertext is none. What the server really did is looked
//       up, and nothing of such an answer gets into the list
//   (2) a refusal that says "changed meanwhile" is believed by the list alone: what it carries about another login deletes nothing here, and an older
//       state is never put together with what was typed
//   (3) a permission is switched on for the login the person has before them: nothing readable goes out for one that is another by now
//   (4) a key that arrives after the vault got another one opens nothing
//   (5) a browser that has seen a vault keeps its rule for passwords, also when the server says there is none
//   (6) after an admin's reset it is said that the vault stays with the former password, and nobody promises otherwise before; a vault that no password
//       opens says so, and gets one. A passkey still opens it, too, and the way to bring both together is named
//   (7) a lost answer to deleting vault or account: looked up, and then what this browser remembers of the vault goes too, but not how the name signs
//       in; before that it is said that the vault goes with the account; a lost answer to a change of the password that nobody can look up is said as what it is
// Sabotages (in memory, each red): the last test names them.
//
// Run:  node --test web/test/vault-answers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL, GOOD, ID, PW, SECRET, SITE, TOTP, noticed, vaultPage } from "./fixtures/vault-ui.mjs";

const NEXT = "placeholder-next-2", OTHER = "10000000-0000-4000-8000-000000000001";
const within = (work, options) => async (more = {}) => { const w = await vaultPage({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };
const lost = () => { throw new TypeError("Failed to fetch"); };
const json = (body, status = 200) => Response.json(body, { status });
const isList = (m, p) => m === "GET" && /^\/gw\/vault(\?|$)/.test(p);
const other = (vault) => vault.save({ id: OTHER, rev: 0, sites: ["https://b.example.com"], username: "eve", secret: { password: "placeholder-b", note: "", totp: null }, scopes: ALL, standing: null });

const asked = within(async (w) => {
  const { v, vault } = w;
  await other(vault);
  const eve = JSON.stringify(vault.entry(OTHER));
  // Done, but the answer speaks of another login: the list tells that it was done.
  v.between = async (m, p, body) => { if (m !== "PUT") return null; v.between = null; const a = await (await v.pass(m, p, body)).json(); return json({ ...a, entry: { ...a.entry, id: OTHER } }); };
  await w.edit();
  await v.submit();
  await w.closed();
  assert.deepEqual([(await vault.read(w.entry())).password, JSON.stringify(vault.entry(OTHER))], [NEXT, eve]);
  // Not done, and the answer shows the login as it was, or as it would be with somebody else's ciphertext.
  const before = (await (await v.pass("GET", "/gw/vault")).json()).entries.find((e) => e.id === ID);
  for (const [password, more] of [["placeholder-third-3", 0], ["placeholder-fourth-4", 1]]) {
    v.between = (m) => (m === "PUT" ? json({ entry: { ...before, rev: before.rev + more }, revision: 99, standing: "off" }) : null);
    await w.edit(password);
    await v.submit();
    await v.see("The server sent something that is not an answer of the vault.");
    assert.deepEqual([w.entry().rev, w.value()], [before.rev, password], "taken for saved");
    v.between = null;
    await v.submit();
    await w.closed();
    Object.assign(before, { rev: w.entry().rev, cipher: w.entry().cipher });
  }
  // The places of one, answered with the other.
  v.between = async (m, p, body) => { if (!p.endsWith("/scopes")) return null; const a = await (await v.pass(m, p, body)).json(); return json({ ...a, entry: { ...a.entry, id: OTHER, username: "mallory" } }); };
  await vault.setScopes(w.entry(), [{ kind: "workspace", id: "w2" }]);
  assert.deepEqual([w.entry().scopes, JSON.stringify(vault.entry(OTHER))], [[{ kind: "workspace", id: "w2" }], eve]);
  // An import answered with a login nobody sent.
  v.between = async (m, p, body) => { if (!p.endsWith("/import")) return null; const a = await (await v.pass(m, p, body)).json(); return json({ ...a, entries: [...a.entries, { ...a.entries[0], id: OTHER }] }); };
  const row = { id: "10000000-0000-4000-8000-000000000009", sites: [SITE], username: "row", secret: { password: "placeholder-r", note: "", totp: null } };
  assert.equal((await vault.importRows([row], ALL, () => {})).stopped, null, "it is in the vault, and the list says so");
  assert.equal(JSON.stringify(vault.entry(OTHER)), eve);
});
test("(1) an answer about another login, or an older state, is none", () => asked());

const refusals = within(async (w) => {
  const { v, b, vault } = w, puts = () => v.log.filter((l) => l.startsWith("PUT ")).length;
  await other(vault);
  await w.edit();
  v.between = (m) => (m === "PUT" ? json({ error: "x", code: "REV", current: { id: OTHER, rev: 5, deleted: true } }, 409) : null);
  await v.submit();
  await v.see("This login was changed on another device in the meantime.");
  assert.deepEqual([w.value(), b.doc.body.textContent.includes("Deleted in the meantime")], [NEXT, false], "another login's end taken for this one's");
  // Back to what the person replaced: the old password would be written as the newest, under the note typed now.
  const old = (await (await v.pass("GET", "/gw/vault")).json()).entries.find((e) => e.id === ID);
  v.between = null;
  await v.submit();
  await w.closed();
  await w.edit("");
  await b.until(() => w.value() === NEXT, "the form");
  b.type(w.sheet().querySelector("textarea"), "my note");
  const at = puts();
  v.between = async (m, p) => {
    if (m === "PUT") return json({ error: "x", code: "REV", current: old }, 409);
    if (!isList(m, p)) return null;
    const j = await (await v.pass(m, "/gw/vault")).json();
    return json({ ...j, revision: j.revision + 5, entries: j.entries.map((e) => (e.id === ID ? old : e)) });
  };
  await v.submit();
  await v.see("The server shows an older state of this login than this page has seen.");
  assert.equal(puts() - at, 1, "the old values went out again");
  await assert.rejects(vault.complete(ID, { note: "from a file" }).then(() => vault.complete(ID, { note: "from a file" })), "a file completes an older state");
});
test("(2) a refusal is believed by the list alone, and never leads back", () => refusals());

const readable = within(async (w) => {
  const { v, vault } = w, before = w.entry();
  await w.elsewhere((o) => o.save({ id: ID, rev: before.rev, accessRev: before.accessRev, sites: before.sites, username: before.username, secret: { password: NEXT, note: "", totp: null }, scopes: before.scopes, standing: null }));
  v.log.length = 0;
  await assert.rejects(vault.standingOn(before, false), (e) => e.code === "REV");
  assert.deepEqual([v.sent(SECRET), w.entry().rev], [0, 2], "the password from before went out in readable form");
  await vault.standingOn(w.entry(), false);
  assert.deepEqual([v.sent(NEXT), w.entry().standing], [1, true]);
});
test("(3) nothing readable goes out for a login that is another one by now", () => readable());

const lateKey = within(async (w) => {
  const { v, b, vault } = w, get = v.manager.get;
  vault.lock();
  let go, opened = false;
  v.manager.get = async function (o) { await new Promise((r) => { go = r; }); return get.call(this, o); };
  const opening = assert.rejects(vault.openWithPasskey(), (e) => e.code === "KEY_GEN");
  await b.until(() => go, "the password manager");
  await w.elsewhere((o) => o.rotate("ada", GOOD));
  await vault.load();
  const off = vault.subscribe(() => { opened ||= vault.snapshot().open; });
  go();
  await opening;
  off();
  assert.equal(opened, false, "open for a moment, with a key that is worth nothing");
});
test("(4) a key from before a new one opens nothing", () => lateKey());

const rule = within(async (w) => {
  const { v, b, vault } = w, { userId } = vault.snapshot().state;
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.EnvironmentSettings)));
  v.between = (m, p) => (isList(m, p) ? json({ userId, needsNewPassword: false, exists: false, standing: { key: "ready" }, oldClients: [] }) : null);
  await vault.load();
  await v.press('[data-account-action="password"]');
  await v.fill("current", GOOD); await v.fill("fresh", "tulip-orbit"); await v.fill("again", "tulip-orbit");
  await v.see("At least 14 characters.");
  await b.settle();
  assert.ok(b.doc.querySelector("[data-vault-submit]").disabled);
  await v.press("[data-vault-close]"); await v.press("[data-vault-throw]");
  // Understood that it is gone: the account is one without a vault again.
  await vault.forgetVault();
  await v.press('[data-account-action="password"]');
  await v.fill("current", GOOD); await v.fill("fresh", "tulip-orbit"); await v.fill("again", "tulip-orbit");
  await b.until(() => !b.doc.querySelector("[data-vault-submit]").disabled, "good enough to sign in");
});
test("(5) the rule of a vault holds where one was seen", () => rule());

const reset = within(async (w) => {
  const { v, b, vault, gw } = w, TOO = "The vault opens with the new password, too.", GIVEN = "given-by-admin", OWN = "violet harbor magnet quiet ladder";
  gw.users.createUser({ username: "root", password: PW, role: "admin" });
  vault.lock();
  // The admin's session is another browser's; this one signs in again with what it was given.
  const mine = v.cookie, { id } = gw.users.listUsers().find((u) => u.username === "ada");
  v.cookie = "";
  assert.equal((await v.pass("POST", "/gw/login", { username: "root", password: PW })).status, 200);
  await b.M.resetPassword({ id, username: "ada" }, GIVEN);
  v.cookie = mine;
  await b.M.signIn("ada", GIVEN);
  await vault.load();
  await v.see("The vault opens with a former password");
  await v.press("Change password\u2026");
  await v.fill("current", GIVEN); await v.fill("former", GOOD); await v.fill("fresh", OWN); await v.fill("again", OWN);
  await v.see(TOO);
  await v.press('[role="switch"][title="I no longer know it. The vault stays as it is."]');
  await b.until(() => !b.doc.body.textContent.includes(TOO), "no promise that is not kept");
  await v.submit();
  await b.until(() => b.doc.querySelector("[data-vault-stays]")?.textContent.includes("Your former password, your passkeys and apps still do. Open the vault in Settings → Logins"), "what still opens it, and the way to bring both together");
  await v.press("[data-vault-close]");
  // No password at all.
  v.between = async (m, p) => { if (!isList(m, p)) return null; const j = await (await v.pass(m, "/gw/vault")).json(); return json({ ...j, password: { state: "none" } }); };
  await vault.load();
  await v.see("No password opens the vault");
  assert.ok(!b.doc.body.textContent.includes("The vault opens with a former password") && !b.doc.querySelector("[data-vault-repair]"), "a repair that needs the open vault");
  await vault.openWithPasskey();
  await v.press("[data-vault-repair]");
  await v.see("Until now no password opens it.");
  v.between = null;
  await v.fill("password", OWN);
  await v.submit();
  await w.closed();
  await b.until(() => vault.snapshot().state.password.state === "current", "it opens with the password again");
  assert.ok(!b.doc.body.textContent.includes("No password opens the vault"));
}, { more: 'export { resetPassword } from "@/lib/vault/accounts"; export { signIn } from "@/lib/vault/sign-in";' });
test("(6) after a reset: what opens the vault is said, and can be repaired", () => reset());

const deleted = within(async (w) => {
  const { v, b, vault, gw } = w, { userId } = vault.snapshot().state, remembered = () => [!!b.M.memory.seen(userId), !!b.M.memory.switchedOn(userId, ID), b.M.memory.knowsProof("ada")];
  await vault.standingOn(w.entry(), false);
  assert.deepEqual(remembered(), [true, true, true]);
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.EnvironmentSettings)));
  await v.press('[data-account-action="delete"]');
  b.type(await b.until(() => b.doc.querySelector('[data-account-action="delete-password"]'), "the password"), GOOD);
  await v.see("and your vault with all its logins");
  // It did not arrive: the account is there, and so is what is known.
  v.between = (_m, p) => (p === "/gw/account/delete" ? lost() : null);
  await v.press('[data-account-action="delete-confirm"]');
  await v.see("The server did not answer.");
  assert.deepEqual(remembered(), [true, true, true]);
  // It arrived, and the answer did not.
  v.between = async (m, p, body) => { if (p !== "/gw/account/delete") return null; await v.pass(m, p, body); return lost(); };
  await v.press('[data-account-action="delete-confirm"]');
  await b.until(() => !remembered()[0], "found out");
  assert.deepEqual([remembered(), vault.snapshot().open], [[false, false, true], false]);
  await b.until(() => !gw.users.listUsers().length, "the account is gone");
  await b.settle();
  assert.ok(!b.doc.body.textContent.includes("The server did not answer."));
}, { secret: { totp: TOTP } });
test("(7) an account whose deletion went unanswered is looked up, and forgotten with its vault", () => deleted());

const emptied = within(async (w) => {
  const { v, b, vault } = w, { userId } = vault.snapshot().state;
  await vault.standingOn(w.entry(), false);
  v.between = async (m, p, body) => { if (m !== "DELETE") return null; v.between = null; await v.pass(m, p, body); return lost(); };
  await vault.deleteAll("ada", GOOD);
  assert.deepEqual([vault.snapshot().state.is, vault.snapshot().state.gone, b.M.memory.switchedOn(userId, ID), b.M.memory.knowsProof("ada")], ["none", false, null, true]);
});
test("(7) a vault whose deletion went unanswered is looked up, too", () => emptied());

const unknown = within(async (w) => {
  const { v, b, vault } = w, OWN = "violet harbor magnet quiet ladder", t = (k) => k;
  let cut = false;
  v.between = async (m, p, body) => { if (p === "/gw/account/password") { cut = true; await v.pass(m, p, body); } return cut ? lost() : null; };
  await assert.rejects(vault.changePassword({ username: "ada", current: GOOD, fresh: OWN }), (e) => /nobody can tell yet whether the password was changed/.test(b.M.faultText(e, t)));
  // Reading and signing in are not known by halves: they failed.
  await vault.load();
  assert.match(b.M.faultText(vault.snapshot().failure, t), /^The server did not answer\. Check the connection and try again\.$/);
}, { more: 'export { faultText } from "@/lib/vault/texts";' });
test("(7) a change of the password nobody can look up is said as what it is", () => unknown());

test("sabotages: each wrong page or client is noticed", async () => {
  const vault = "lib/vault/vault.ts", requests = "lib/vault/requests.ts", entry = "components/vault/EntrySheet.tsx", password = "components/vault/ChangePassword.tsx", page = "components/settings/VaultSettings.tsx", accounts = "lib/vault/accounts.ts";
  for (const [file, change, work] of [
    [requests, ["return e.id === asked.id && rev", "return rev"], asked], [requests, ["e.rev === asked.rev + 1 && e.cipher === cipher", "true"], asked], [requests, [" && e.cipher === cipher", ""], asked], 
    [requests, ["all.length === ids.length && all.every(", "all.some("], asked],
    [entry, ["if (!vault.entry(b.id)) {", "if ((e as { current?: { deleted?: unknown } }).current?.deleted) {"], refusals], [vault, ['throw new VaultFault("OLDER_ENTRY");', "return now;"], refusals],
    [vault, ["await this.fetchState(); this.stillOpen(key); this.standsOn(e);", ""], readable],
    [vault, ['{ wipe(key); throw refusal("KEY_GEN"); }', "{ /* */ }"], lateKey],
    [password, ['const strict = there || (state?.is === "none" && state.gone);', "const strict = there;"], rule],
    [password, ['carries = there && (open || by === "current" || (asksFormer && !lost));', "carries = there;"], reset], [password, ["if (r.opensVault) onClose(); else setDone(r);", "onClose();"], reset],
    [page, ['none = !inApp && password.state === "none"', "none = false"], reset], [page, ['none={known.current?.password.state === "none"}', "none={false}"], reset],
    [password, ['state?.is === "there" && state.waysIn.length ?', "false ?"], reset], ["components/settings/EnvironmentSettings.tsx", ["are deleted, and your vault with all its logins. This", "are deleted. This"], deleted],
    [accounts, ["const now = unanswered(e) ?", "const now = false ?"], deleted], [accounts, ["now.authenticated !== false", "false"], deleted], [accounts, ["  vault.forgetAccount(username);\n", ""], deleted],
    [vault, ["this.lock(); this.forgetIts(this.owner, username); };", "this.lock(); this.known.forgetServer(); };"], deleted],
    [vault, ['if (unanswered(e) || codeOf(e) === "NO_VAULT") await', 'if (codeOf(e) === "NO_VAULT") await'], emptied],
    [vault, ['.catch(() => { throw new VaultFault("PASSWORD_UNKNOWN"); })', ".catch(() => null)"], unknown],
  ]) await noticed(() => work({ replace: { [file]: [change] } }), change[0]);
});
