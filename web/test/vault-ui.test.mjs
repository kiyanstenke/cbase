// Sign-in, passwords and the page of the logins as a person uses them: the real components (fixtures/vault-ui.mjs) against the real gateway.
//   (1) sign-in: refused, then through; the password stands in no attribute of the document, in no storage and in no request. A server that
//       wants the readable password again gets nothing, and "Forget this server" is offered
//   (2) set-up: a weak password is refused with its reason; after the set-up the same sheet leads on to the passkey; the page lists a login
//       that was added, with where it is allowed; its values are readable only while the vault is open and leave the page when it closes
//   (3) a change that comes too late asks which one counts, and nothing typed is lost — also when the login was deleted meanwhile
//   (4) an import: nothing preselected, no password in the preview, what is there is marked, the file's passwords are in no request
//   (5) in the Mac app: no password field on any of these pages, the app's window is asked for by its name, afterwards the server is asked
//       Changing the password, choosing one after an admin's reset and deleting the account open that window as well
//   (6) administration, own password and deleting the account through their sheets: no readable password in any request
//       Locking an account says first what ends on its machines, and nothing is locked before that is confirmed; unlocking asks nothing
//   (7) an address without https says so and offers neither set-up nor opening
// Sabotages (in memory, each red): a controlled field (`value`) for secrets · the values kept when the vault closes · everything selected in the
// preview · the app's window ignored · the set-up sheet in two places · an account locked without the question.
//
// Run:  node --test web/test/vault-ui.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { noticed, vaultUi, withGateway } from "./fixtures/vault-ui.mjs";

const PW = "correct-123", GOOD = "anchor velvet cactus orbit tulip", SECRET = "placeholder-secret-1";
const world = (options = {}, names = ["ada"]) => withGateway(async (gw) => {
  for (const n of names) gw.users.createUser({ username: n, password: PW, role: n === "root" ? "admin" : "user" });
  await gw.start();
  const v = await vaultUi({ gw, ...options });
  return { gw, v, b: v.b, async end() { await v.end(); await gw.end(); } };
});
/** Signed in through the gate; `page` is what stands behind it. */
async function inside(w, page, name = "ada", password = PW) {
  const { b, v } = w;
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M[page])));
  const [user, pass] = await b.until(() => { const i = b.doc.querySelectorAll("form input"); return i.length === 2 ? i : null; }, "the sign-in");
  b.type(user, name); b.type(pass, password);
  assert.deepEqual(v.leaks(password, true), [], "typed into the sign-in");
  b.click(b.doc.querySelector('button[type="submit"]'));
  await b.until(() => !b.doc.querySelector('input[autocomplete="username"]') || b.doc.querySelector("[role=alert]"), "the answer to the sign-in");
}

async function signIns(options) {
  const w = await world(options);
  const { b, v } = w;
  try {
    await inside(w, "VaultSettings", "ada", "wrong-123");
    await v.see("Login failed");
    b.type(b.doc.querySelector('input[type="password"]'), PW);
    b.click(b.doc.querySelector('button[type="submit"]'));
    await v.see("No vault yet");
    assert.deepEqual([v.sent(PW), v.sent("wrong-123"), v.leaks(PW, true)], [0, 0, []]);
  } finally { await w.end(); }
}
test("(1) sign-in: refused, then through; the password stays in the field", () => signIns());
test("(1) a server that wants the readable password again gets nothing", async () => {
  const w = await world({ storage: { "cbase-sign-in-proof": '{"ada":2}' } });
  const { b, v } = w;
  try {
    v.between = (m, path) => (path === "/gw/login/start" ? Response.json({ scheme: 1, salt: null, iterations: null }) : null);
    await inside(w, "VaultSettings");
    await v.see("Your password was not sent.");
    assert.equal(v.sent(PW), 0);
    await v.press("[data-vault-forget]");
    await b.until(() => !b.doc.querySelector("[data-vault-forget]"), "forgotten");
    assert.equal(b.w.localStorage.getItem("cbase-sign-in-proof"), null);
  } finally { await w.end(); }
});

async function setUp(w, passkey = true) {
  const { b, v } = w;
  await inside(w, "VaultSettings");
  await v.press("[data-vault-setup]");
  await v.fill("current", PW);
  await v.fill("fresh", "password1234");
  await v.see("At least 14 characters.");
  assert.ok(b.doc.querySelector("[data-vault-submit]").disabled);
  await v.fill("fresh", GOOD); await v.fill("again", GOOD);
  assert.deepEqual([v.leaks(GOOD, true), v.leaks(PW, true)], [[], []], "typed into the set-up");
  await v.submit();
  // What was typed is done with: leaving this step throws nothing away, so it does not ask.
  if (!passkey) { await b.until(() => b.doc.querySelector("[data-vault-passkey]"), "the next step"); await v.press("[data-vault-close]"); return b.until(() => !b.doc.querySelector('[role="dialog"] form'), "closed without a question"); }
  await v.press("[data-vault-passkey]");
  await b.until(() => !b.doc.querySelector("[data-vault-passkey]"), "the passkey is made");
  assert.deepEqual([v.sent(GOOD), v.sent(PW)], [0, 0]);
}
const leaving = async (options) => { const w = await world(options); try { await setUp(w, false); } finally { await w.end(); } };
test("(2) the vault is set up without a passkey: \"Done\" is done", () => leaving());
async function addLogin(w, site = "shop.example.com") {
  const { b, v } = w;
  await v.press("[data-vault-add]");
  b.type(await b.until(() => b.doc.querySelector('input[placeholder="shop.example.com"]'), "the form"), site);
  await v.fill("secret", SECRET);
  assert.deepEqual(v.leaks(SECRET, true), [], "typed into the login");
  await v.submit();
  await b.until(() => !b.doc.querySelector("[data-vault-submit]") && b.doc.querySelector("[data-vault-entry]"), "the login in the list");
}
async function logins(options) {
  const w = await world(options);
  const { b, v } = w;
  try {
    await setUp(w);
    await addLogin(w);
    assert.match(b.doc.querySelector("[data-vault-entry]").textContent, /shop\.example\.com.*Everywhere/);
    assert.equal(v.sent(SECRET), 0, "the login went out readable");
    await v.press("[data-vault-entry]");
    assert.deepEqual(v.leaks(SECRET, true), []);
    await v.press("[data-vault-show]");
    await v.see(SECRET);
    assert.deepEqual(v.leaks(SECRET), [], "shown as an attribute");
    await v.press('[data-vault-copy="password"]');
    await v.see("It stays in the clipboard");
    assert.deepEqual(v.clipboard, [SECRET]);
    b.M.vault.lock();
    await b.until(() => !b.doc.querySelector("[data-vault-show]"), "closed");
    assert.deepEqual(v.leaks(SECRET, true), [], "a value outlives the open vault");
    await v.press("Close");
    await v.press("[data-vault-open]");
    await b.until(() => b.doc.querySelector("[data-vault-lock]"), "open with the passkey");
  } finally { await w.end(); }
}
test("(2) set-up, passkey, a login; values only while the vault is open", () => logins());

test("(3) a change that comes too late asks which one counts", async () => {
  const w = await world();
  const { b, v } = w;
  try {
    await setUp(w);
    await addLogin(w);
    for (const deleted of [false, true]) {
      const mine = `placeholder-mine-${deleted}`;
      await v.press("[data-vault-entry]");
      await v.press("[data-vault-edit]");
      await v.fill("secret", mine);
      // Somebody else gets there first, with another password: right before ours, from another device.
      v.between = async (method) => {
        if (method !== "PUT") return null;
        v.between = null;
        const other = new b.M.Vault(new b.M.Memory(() => null));
        await other.load(); await other.openWithPassword(GOOD);
        const [e] = other.snapshot().state.entries;
        if (deleted) await other.remove(e);
        else await other.save({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: "theirs", secret: { password: "placeholder-theirs", note: "", totp: null }, scopes: e.scopes, standing: null });
        other.lock();
        return null;
      };
      await v.submit();
      await v.see(deleted ? "Deleted in the meantime" : "Changed in the meantime");
      await v.submit();
      assert.equal((await v.field("secret")).value, mine, "what was typed is lost");
      await v.submit();
      await b.until(() => !b.doc.querySelector("[data-vault-submit]") && b.M.vault.snapshot().state.entries.length === 1, "saved");
      const [e] = b.M.vault.snapshot().state.entries;
      assert.deepEqual([(await b.M.vault.read(e)).password, e.username], [mine, "theirs"], "what only the other one changed is theirs");
    }
  } finally { await w.end(); }
});

async function imports(options) {
  const w = await world(options);
  const { b, v } = w;
  try {
    await setUp(w);
    await addLogin(w);
    await v.press("[data-vault-import]");
    const input = await b.until(() => b.doc.querySelector("[data-vault-file]"), "the file");
    const text = `name,url,username,password,note\na,https://shop.example.com,,${SECRET},\nb,https://b.example.com,ada,placeholder-b,\nc,https://c.example.com,ada,placeholder-c,\nd,android://x/,ada,placeholder-d,\n`;
    Object.defineProperty(input, "files", { value: [{ name: "x.csv", size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer }] });
    input.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    const preview = await b.until(() => b.doc.querySelector("[data-vault-preview]"), "the preview");
    assert.equal(preview.querySelectorAll("input:checked").length, 0, "something is selected already");
    assert.match(preview.textContent, /shop\.example\.com.*already there/);
    for (const s of ["placeholder-b", SECRET]) assert.deepEqual(v.leaks(s, true), [], "a password in the preview");
    await v.see("1 line is left out");
    await v.press("[data-vault-all]");
    assert.equal(preview.querySelectorAll("input:checked").length, 2);
    await v.submit();
    await v.see("2 of 2 logins are in the vault now.");
    assert.equal(b.M.vault.snapshot().state.entries.length, 3);
    assert.equal(v.sent("placeholder-"), 0);
  } finally { await w.end(); }
}
test("(4) an import: preview without passwords, nothing selected, what is there is marked", () => imports());

async function inTheApp(options) {
  const asked = [];
  let shut;
  const shell = { vault: { open: (what) => { asked.push(what); return new Promise((r) => { shut = r; }); } } };
  const w = await world({ ...options, shell });
  const { b, v } = w;
  try {
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.VaultSettings)));
    const button = await b.until(() => b.doc.querySelector('button[type="submit"]'), "the sign-in");
    assert.equal(b.doc.querySelectorAll("input").length, 0, "the page asks for a password");
    b.click(button);
    await b.until(() => asked.length === 1, "the app's window");
    shut(); // closed without a sign-in
    await b.until(() => !b.doc.querySelector('button[type="submit"]').disabled, "ready again");
    b.click(b.doc.querySelector('button[type="submit"]'));
    await b.until(() => asked.length === 2, "the app's window again");
    // The app signs in in its own window; the session is the main window's too.
    const r = await v.pass("POST", "/gw/login", { username: "ada", password: PW });
    assert.equal(r.status, 200);
    shut();
    await v.press("[data-vault-setup]");
    await b.until(() => asked.length === 3, "the set-up of the app");
    assert.deepEqual(asked, [{ page: "sign-in" }, { page: "sign-in" }, { page: "setup" }]);
    assert.equal(b.doc.querySelectorAll("input").length, 0);
    const reads = v.log.filter((l) => l.startsWith("GET /gw/vault")).length;
    shut();
    await b.until(() => v.log.filter((l) => l.startsWith("GET /gw/vault")).length > reads, "the server is asked after the window closed");
  } finally { await w.end(); }
}
test("(5) in the Mac app the app's window asks for the password", () => inTheApp());

/** The page is the server's: in the app no field for the password of the account stands in it, wherever it is needed. */
async function noField(options) {
  const asked = [];
  let shut;
  const w = await world({ ...options, shell: { vault: { open: (what) => { asked.push(what.page); return new Promise((r) => { shut = r; }); } } } }, []);
  const { b, v, gw } = w, none = (where) => assert.equal(b.doc.querySelectorAll('input[type="password"], [data-vault-field], form input:not([hidden])').length, 0, where);
  gw.users.createUser({ username: "ada", password: PW, provisional: true });
  const own = () => { const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 }); try { db.prepare("UPDATE users SET provisional = 0").run(); } finally { db.close(); } };
  try {
    assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    b.M.memory.signedInAs("ada");
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.EnvironmentSettings), b.h(b.M.VaultSettings)));
    // After an admin's reset: the sheet says why, the app's window asks. Closed without a new one, the sheet stays.
    await v.see("Choose your own password");
    none("after an admin's reset");
    for (let i = 1; i <= 2; i++) {
      await v.press("[data-vault-submit]");
      await b.until(() => asked.length === i, "the app's window");
      none("while the window is open");
      if (i === 2) own(); // chosen there
      shut();
      if (i === 1) await b.until(() => !b.doc.querySelector("[data-vault-submit]")?.disabled, "ready again");
    }
    await b.until(() => !b.doc.querySelector('[role="dialog"]'), "closed once the password is one's own");
    for (const step of ["password", "delete"]) {
      const before = asked.length, looked = () => v.log.filter((l) => l.startsWith("GET /gw/info")).length, looks = looked();
      await v.press(`[data-account-action="${step}"]`);
      await b.until(() => asked.length > before, "the app's window");
      none(step);
      shut();
      await b.settle();
      assert.ok(!b.doc.querySelector('[role="dialog"]'), `${step}: a sheet of the page`);
      // Whether the account is still there, the server says: without it the page reloads into the sign-in.
      if (step === "delete") assert.equal(looked(), looks + 1);
    }
    assert.deepEqual(asked, ["password", "password", "password", "delete-account"]);
  } finally { await w.end(); }
}
test("(5) in the Mac app no page asks for the password: changing it, after a reset, deleting the account", () => noField());

test("(6) administration, own password, deleting the account: no readable password goes out", async () => {
  const w = await world({}, ["root"]);
  const { b, v } = w;
  try {
    await inside(w, "AdministrationSettings", "root");
    await v.press("Create user");
    const form = await b.until(() => b.doc.querySelector('[role="dialog"] form'), "the form");
    const [name, pass] = form.querySelectorAll("input");
    b.type(name, "carl"); b.type(pass, "given-by-admin");
    assert.deepEqual(v.leaks("given-by-admin", true), []);
    await v.press("Create", form);
    await v.see("carl");
    assert.ok(w.gw.users.listUsers().some((u) => u.username === "carl"));
    assert.equal(v.sent("given-by-admin"), 0);
  } finally { await w.end(); }
  const c = await world({}, ["root"]);
  c.gw.users.createUser({ username: "carl", password: PW });
  try {
    await inside(c, "EnvironmentSettings", "carl");
    await c.v.press('[data-account-action="password"]');
    await c.v.fill("current", PW); await c.v.fill("fresh", "tulip-orbit-9"); await c.v.fill("again", "tulip-orbit-9");
    await c.v.submit();
    await c.b.until(() => !c.b.doc.querySelector("[data-vault-submit]"), "changed");
    await c.v.press('[data-account-action="delete"]');
    c.b.type(await c.b.until(() => c.b.doc.querySelector('[data-account-action="delete-password"]'), "the password"), "tulip-orbit-9");
    assert.deepEqual(c.v.leaks("tulip-orbit-9", true), []);
    await c.v.press('[data-account-action="delete-confirm"]');
    await c.b.until(() => !c.gw.users.listUsers().some((u) => u.username === "carl"), "the account is gone");
    assert.deepEqual([c.v.sent(PW), c.v.sent("tulip-orbit-9")], [0, 0]);
  } finally { await c.end(); }
});

async function locking(options) {
  const w = await world(options, ["root", "carl"]);
  const { b, v } = w;
  try {
    const carl = w.gw.users.listUsers().find((u) => u.username === "carl").id, active = () => w.gw.users.isActive(carl);
    await inside(w, "AdministrationSettings", "root");
    await v.press(`[data-administration-row="${carl}"] button`);
    await v.press('[data-administration-action="lock"]');
    const said = await b.until(() => b.doc.querySelector('[role="dialog"]'), "the question");
    assert.match(said.textContent, /Lock “carl”\?.*What runs on its connected machines ends, on a machine that is not connected at the next contact\./);
    await b.settle();
    assert.equal(active(), true, "locked before the question was answered");
    await v.press('[data-administration-action="lock-confirm"]');
    await b.until(() => !active(), "locked");
    await b.until(() => /Unlock/.test(b.doc.querySelector('[data-administration-action="lock"]')?.textContent ?? ""), "the page knows it");
    await v.press('[data-administration-action="lock"]');
    await b.until(active, "unlocked at once");
  } finally { await w.end(); }
}
test("(6) locking an account says before what ends on its machines", () => locking());

test("(7) an address without https says so and offers nothing", async () => {
  const w = await world({ secure: false });
  try {
    await inside(w, "VaultSettings");
    await w.v.see("This address cannot open a vault");
    assert.ok(w.b.doc.querySelector("[data-vault-setup]").disabled);
  } finally { await w.end(); }
});

test("sabotages: each wrong page is noticed", async () => {
  for (const [file, change, work] of [
    ["components/vault/SecretField.tsx", ["ref={el} type={open", "ref={el} value={text} type={open"], signIns],
    ["components/vault/EntrySheet.tsx", ["if (!open) setShown(null);", ""], logins],
    ["components/vault/SetUp.tsx", ['key="done" ', ""], leaving],
    ["components/settings/VaultSettings.tsx", ['state && state.is !== "old" && <SetUpSheet', 'state?.is === "none" && <SetUpSheet'], logins],
    ["components/vault/ImportSheet.tsx", ["setFound({ ...r, logins:", "setChosen(new Set([0])); setFound({ ...r, logins:"], imports],
    ["lib/shell-bridge.ts", ['return typeof shellBridge(w)?.vault?.open === "function";', "return false;"], inTheApp],
    ["components/vault/ChangePassword.tsx", ["(hasShellVault(window) ? <InTheApp {...p} /> :", "(false ? <InTheApp {...p} /> :"], noField], ["components/vault/ChangePassword.tsx", ["if (!given || !await stillGiven()) onClose();", "onClose();"], noField],
    ["components/settings/EnvironmentSettings.tsx", ["(inApp ? void openShellVault(window, \"password\")", "(false ? void openShellVault(window, \"password\")"], noField],
    ["components/settings/EnvironmentSettings.tsx", [".then(reloadIfOver)", ""], noField],
    ["components/settings/EnvironmentSettings.tsx", ["(inApp ? void openShellVault(window, \"delete-account\")", "(false ? void openShellVault(window, \"delete-account\")"], noField],
    ["components/settings/AdministrationSettings.tsx", ["(locked ? setLockFor(n) : ", "(false ? setLockFor(n) : "], locking],
  ]) await noticed(() => work({ replace: { [file]: [change] } }), change[0]);
});
