// While something is on its way to the server, and right after it: the page against the real gateway.
//   (1) every form with a password is locked while it is sent, the suggestion included: the words last on the screen are the ones that were set. Changing,
//       setting up, the first account, signing in, signing in again, a user of the administration and their new password, deleting the account
//   (2) setting up goes on after signing in again with what stood there when it was pressed: the new password is not set a second time
//   (3) "Keep mine" says that a standing permission has ended meanwhile, in the question and after the save; switched on again it is no news
//   (4) every fault is brought into view, also the same one a second time
//   (5) two orders that read the state first are both carried out, with one question each, and end with the vault
// Sabotages (in memory, each red): the last test names them.
//
// Run:  node --test web/test/vault-sending.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL, GOOD, ID, PW, noticed, vaultPage, vaultUi, withGateway } from "./fixtures/vault-ui.mjs";

const NEXT = "placeholder-next-2", MINE = "placeholder-mine-3", OWN = "violet harbor magnet quiet ladder", SECOND = "10000000-0000-4000-8000-000000000001";
const within = (work, options) => async (more = {}) => { const w = await vaultPage({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };
const json = (body, status = 200) => Response.json(body, { status });
const isList = (m, p) => m === "GET" && /^\/gw\/vault(\?|$)/.test(p);
const LIB = 'export * from "@/lib/vault/sign-in";';

/** Presses, holds the first request that leaves, and looks: nothing in the form can be changed. */
async function locked(v, what, press) {
  const { b } = v;
  let go, held = false;
  v.between = async () => { if (!held) { held = true; await new Promise((r) => { go = r; }); } return null; };
  await press();
  await b.until(() => go, `${what}: on its way`);
  const form = [...b.doc.querySelectorAll("form")].at(-1), fields = [...form.querySelectorAll("input:not([hidden]), textarea, [role=switch], [role=radio], [data-vault-suggest]")];
  assert.ok(fields.length > 0, `${what}: no field`);
  for (const f of fields) assert.ok(f.matches(":disabled"), `${what}: ${f.outerHTML.slice(0, 160)} can be changed`);
  v.between = null;
  go();
}
const forms = (more = {}) => withGateway(async (gw) => {
  await gw.start();
  const v = await vaultUi({ gw, more: LIB, ...more }), { b } = v, { M } = b;
  const inside = (Page) => b.render(b.h(M.GatewayGate, { key: Math.random() }, b.h(Page)));
  const inputs = (n) => b.until(() => { const all = [...b.doc.querySelectorAll("form input:not([hidden])")]; return all.length === n && all; }, `${n} fields`);
  try {
    // The first account of a server; the token is the gateway's.
    b.render(b.h(M.SignIn, { setup: true, onDone: () => {}, look: async () => null }));
    let [name, pass, token] = await inputs(3);
    b.type(name, "ada"); b.type(pass, PW); b.type(token, "wrong");
    await locked(v, "first account", () => v.press("Create account"));
    await b.until(() => b.doc.querySelector('[role="alert"]'), "refused");
    gw.users.createUser({ username: "ada", password: PW, role: "admin" });
    b.render(null);
    inside(M.EnvironmentSettings);
    [name, pass] = await inputs(2);
    b.type(name, "ada"); b.type(pass, PW);
    await locked(v, "signing in", () => v.press("Sign in"));
    await v.press('[data-account-action="password"]');
    await v.fill("current", PW);
    await v.press("[data-vault-suggest]");
    const words = (await v.field("fresh")).value;
    await v.fill("again", words);
    await locked(v, "changing", v.submit);
    await b.until(() => !b.doc.querySelector('[role="dialog"]'), "changed");
    assert.equal((await M.signIn("ada", words)).username, "ada", "another password than the one on the screen");
    // The administration.
    inside(M.AdministrationSettings);
    await v.press("Create user");
    [name, pass] = await inputs(2);
    b.type(name, "carl"); b.type(pass, "given-by-admin");
    await locked(v, "a new user", () => v.press("Create", b.doc.querySelector("form")));
    await b.until(() => !b.doc.querySelector('[role="dialog"]'), "created");
    // Setting up, with a password the server has seen.
    inside(M.VaultSettings);
    await v.press("[data-vault-setup]");
    await v.fill("current", words);
    await locked(v, "setting up", v.submit);
    await v.see("Vault set up");
    // Deleting the account: with a wrong password nothing happens.
    inside(M.EnvironmentSettings);
    await v.press('[data-account-action="delete"]');
    b.type(await b.until(() => b.doc.querySelector('[data-account-action="delete-password"]'), "the password"), "wrong-one");
    await locked(v, "deleting", () => v.press('[data-account-action="delete-confirm"]'));
    await v.see("Wrong password.");
  } finally { await v.end(); await gw.end(); }
});
test("(1) nothing can be changed in a form with a password while it is sent", () => forms());

const resetting = (more = {}) => withGateway(async (gw) => {
  gw.users.createUser({ username: "root", password: PW, role: "admin" });
  gw.users.createUser({ username: "carl", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, more: LIB, ...more }), { b } = v, { M } = b;
  try {
    await M.signIn("root", PW);
    b.render(b.h(M.GatewayGate, null, b.h(M.AdministrationSettings)));
    await v.see("carl");
    await b.until(() => { const el = [...b.doc.querySelectorAll("button")].filter((x) => /password/i.test(x.textContent + x.title)).at(-1); if (el) b.click(el); else for (const x of b.doc.querySelectorAll("button[aria-expanded=false], button[aria-haspopup]")) b.click(x); return b.doc.querySelector('[role="dialog"] form'); }, "the form for a new password");
    b.type(b.doc.querySelector('[role="dialog"] form input'), "given-by-admin");
    await locked(v, "a reset", () => v.press("Save", b.doc.querySelector('[role="dialog"]')));
    await b.until(() => !b.doc.querySelector('[role="dialog"]'), "saved");
    assert.equal((await M.signIn("carl", "given-by-admin")).username, "carl");
  } finally { await v.end(); await gw.end(); }
});
test("(1) nor while an admin sets another one's password", () => resetting());

const goesOn = (more = {}) => withGateway(async (gw) => {
  gw.users.createUser({ username: "ada", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, more: LIB, ...more }), { b } = v, { M } = b;
  try {
    assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    b.render(b.h(M.GatewayGate, null, b.h(M.VaultSettings)));
    await v.press("[data-vault-setup]");
    await v.fill("current", PW); // the server has seen it
    await v.fill("fresh", OWN); await v.fill("again", OWN);
    let cut = false;
    v.between = (m, p) => { if (cut || m !== "POST" || p !== "/gw/vault") return null; cut = true; v.cookie = ""; return null; };
    await v.submit();
    await v.fill("session", "wrong-one");
    await locked(v, "signing in again", () => v.press("[data-vault-again-go]"));
    await v.see("Wrong password.");
    v.log.length = 0;
    await v.fill("session", OWN);
    await v.press("[data-vault-again-go]");
    await v.see("Vault set up");
    assert.equal(v.log.filter((l) => l.includes("/gw/account/password")).length, 0, "the password was changed once more");
    M.vault.lock();
    await M.vault.openWithPassword(OWN);
  } finally { await v.end(); await gw.end(); }
});
test("(2) setting up goes on with what stood there", () => goesOn());

const kept = within(async (w) => {
  const { v, b, vault } = w;
  const both = async (mine) => {
    await vault.standingOn(w.entry(), false);
    await w.edit(mine);
    await w.elsewhere((o) => { const e = o.entry(ID); return o.save({ id: ID, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { password: NEXT, note: "", totp: null }, scopes: e.scopes, standing: null }); });
    await v.submit();
    assert.match((await b.until(() => b.doc.querySelector("[data-vault-ended]"), "said in the question")).textContent, /^Its standing permission has ended with that\./);
    await v.submit(); // keep mine
    await b.until(() => w.value() === mine, "the form");
  };
  await both(MINE);
  await v.submit();
  await v.see("Its standing permission is off now.");
  assert.deepEqual([(await vault.read(w.entry())).password, w.entry().standing], [MINE, false]);
  await v.press("[data-vault-close]");
  await both("placeholder-mine-4");
  await v.press('[role="switch"][title="Standing permission"]');
  await v.submit();
  await w.closed();
  assert.equal(w.entry().standing, true);
});
test("(3) what a conflict ended is told with it", () => kept());

const seen = within(async (w) => {
  const { v, b } = w, shown = [];
  b.w.HTMLElement.prototype.scrollIntoView = function () { shown.push(this.textContent); };
  await w.edit();
  v.between = (m) => (m === "PUT" ? json({ error: "x", code: "FULL" }, 409) : null);
  for (const n of [1, 2, 3]) {
    await v.submit();
    await b.until(() => shown.filter((x) => x.includes("The vault is full.")).length === n, `brought into view, ${n}`);
    await b.until(() => !b.doc.querySelector("[data-vault-submit]").disabled, "ready again");
  }
});
test("(4) the second fault in a row is brought into view as well", () => seen());

const orders = within(async (w) => {
  const { v, b, vault } = w, asked = () => v.log.filter((l) => l.startsWith("GET /gw/vault")).length;
  await vault.save({ id: SECOND, rev: 0, sites: ["https://b.example.com"], username: "eve", secret: { password: "placeholder-b", note: "", totp: null }, scopes: ALL, standing: null });
  let waits = [];
  v.between = async (m, p) => { if (isList(m, p)) await new Promise((r) => { waits.push(r); }); return null; };
  const two = () => { v.log.length = 0; waits = []; return [vault.standingOn(w.entry(), false), vault.standingOn(vault.entry(SECOND), false)]; };
  let all = two();
  await b.until(() => waits.length === 1, "the first question"); waits[0]();
  await b.until(() => waits.length === 2, "the second one"); waits[1]();
  await Promise.all(all);
  assert.deepEqual([asked(), w.entry().standing, vault.entry(SECOND).standing], [2, true, true]);
  // Left while they wait: both end, and nothing is asked any more.
  all = two().map((x) => x.then(() => "done", (e) => e.code));
  await b.until(() => waits.length === 1, "the first question");
  vault.lock(); waits[0]();
  await b.until(() => waits.length === 2, "the second one"); waits[1]();
  assert.deepEqual(await Promise.all(all), ["LOCKED", "LOCKED"]);
  await b.settle();
  assert.deepEqual([asked(), v.log.filter((l) => l.startsWith("PUT ")).length], [2, 0]);
});
test("(5) two orders do not overtake each other", () => orders());

test("sabotages: each open form and each silence is noticed", async () => {
  const parts = "components/vault/parts.tsx", entry = "components/vault/EntrySheet.tsx", admin = "components/settings/AdministrationSettings.tsx", setUp = "components/vault/SetUp.tsx";
  for (const [file, change, work] of [
    [parts, ["<Fields sending={held}>", "<Fields sending={false}>"], forms], ["components/vault/SignIn.tsx", ["<fieldset disabled={busy}", "<fieldset"], forms], ["components/settings/EnvironmentSettings.tsx", ["<Fields sending={running}>", "<Fields sending={false}>"], forms],
    [admin, ["<Fields sending={running}>\n        <label", "<Fields sending={false}>\n        <label"], forms], [admin, ["<Fields sending={running}>\n        <SecretField", "<Fields sending={false}>\n        <SecretField"], resetting],
    [parts, ["<Fields sending={busy}>", "<Fields sending={false}>"], goesOn], [setUp, ["[password, renew] = [next, false];", "password = next;"], goesOn],
    [entry, ["{clash.ended && <Say>", "{false && <Say>"], kept], [entry, ["shown = promised.current ?? next.standing;", "shown = next.standing;"], kept], [entry, ["set({ standing: v.standing ? null : { totp: false } }); setAnswered(true); promised.current = null;", "set({ standing: null }); setAnswered(true);"], kept],
    [parts, ['setReads(!!how.reads); setError("");', "setReads(!!how.reads);"], seen], [parts, ['at.current?.scrollIntoView?.({ block: "nearest" });', ""], seen],
    ["lib/vault/vault.ts", ["await this.fetchState(); this.stillOpen(key); this.standsOn(e);", "await this.fetchState(); this.standsOn(e);"], orders],
  ]) await noticed(() => work({ replace: { [file]: [change] } }), change[0]);
});
