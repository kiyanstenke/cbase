// The page of the vault window: the list and its forms, signing in, setting up, a new password. Its real scripts in a DOM (vault-page-bench.mjs). What a person sees and
// presses, and above all what must not get lost or be answered by mistake.
// Beside it: vault-page-agent.test.mjs, an agent that waits.
//
// The promises and what breaks them (each seen red):
//  (3) typed values stay: sheet waiting, Escape, conflict, session over, no connection, refused approval. Sabotages: a second sheet opens at once
//      over the first; `dropWaiting()` out of closeSheet; the collision goes on with "other" for null; V.signedIn without its loop; approveTyped's errors through `failed` ⇒ red.
//  (4) nothing of a form goes to another account. Sabotage: `stranger` out of V.signedIn ⇒ red.
//  (5) a lost answer costs nothing: one login, and a vault that is there is ready. Sabotages: a new id per attempt in `edit`; the VAULT_EXISTS
//      line out of V.setUp ⇒ red.
//  (6) "Declined" and "saved" only when the server took it. Sabotage: decline closes in any case ⇒ red.
//  (7) an object of an answer never becomes properties of an element. Sabotage: the `foreign.has` line out of h ⇒ red.
//  (8) the list waits for no names. Sabotage: `await loadPlaces()` in V.logins ⇒ red.
// (10) a screen belongs to the account it was drawn for, and the sheet that opens the vault names it. Sabotages: `userId` out of the call of
//      page-kit.js; `whose()` out of V.unlock; V.load asks with the former account; `ours()` out of scopePicker; the line that throws away
//      the names asked for before ⇒ red.
// (13) what is agreed to is what the screen names: the chosen user name, a password that goes, the tick for the code from this Mac's
//      memory. Sabotages: called(login()) out of byPassword; `!replaces` out of save; `e.standingTotp` for `e.codeAgreed` ⇒ red.
// (14) an ended session asks for the sign-in at every button of a login. Sabotage: as (17) of vault-account.test.mjs ⇒ red.
// (16) a lock takes the note out of an open form, and the form can still be saved. Sabotages: `hide()` out of V.onlock; the hidden note
//      sent as an empty one ⇒ red.
// (17) what both devices changed is named, everything else is put together. Sabotages: an unchanged note sent along; `others` out; the
//      sheet left open at a lock ⇒ red.
// (18) a changed password is said to be changed, also when its answer is lost. Sabotage: the SIGN_IN_NEW line out ⇒ red.
// (20) taking the code out of a permission the server claims asks first. Sabotage: `standingAsked` out of `turn` ⇒ red.
// (22) a way in by password that is the former one, or gone, is said. Sabotages: one of the two hints; the sentence for a lost one ⇒ red.
// (23) while an order is on its way its screen takes nothing, and a lock in between ends the order. Sabotages: `page.inert = true` out;
//      `r.meanwhile` out of V.opened ⇒ red.
// (24) an older state in the middle of an order is said over the form, and the person can go on. Sabotage: `goesOn` out ⇒ red.
// (25) beside a new password the refusal says which field is wrong. Sabotage: `which` out of V.setUp, of V.changePassword ⇒ red.
// (6) also: a permission that ended elsewhere. Sabotage: the sentence for "elsewhere" ⇒ red.
//      (16) covers the form that saves a deleted login as a new one: `stored` as `e?.hasNote`; `unhide` out of submit ⇒ red.
// (26) another name from the server: said on the page that signs in, and that name stands nowhere. Sabotage: OTHER_NAME out of V.blocked ⇒ red.
// (27) a vault of the server's making is told where the password was typed, over the form. Sabotage: TROUBLE out of V.unlock ⇒ red.
// (28) the words last on the screen are the words that were set. Sabotages: `V.busy()` out of `suggested`; V.signedIn without V.ordered ⇒ red.
// (29) the question about two versions names a permission that ended. Sabotage: that sentence ⇒ red.
// (37) a refused code is no refused password: in the list, at the login and in the log. Sabotages: `e.refused` as "login" in one of the three; `x.purpose`
//      out of the log ⇒ red.
// (38) a standing permission says what it means: who could get at the password, and which websites go on asking; over http alone it cannot be
//      switched on. Sabotages: `!usable.length` out of the button; `asking` as []; the sentence for "http" ⇒ red.
// (39) the page "password" opens by itself, says whose password stands there, and ends with the window: also after an administrator's reset, with
//      the password the vault still opens with, or without opening it. Sabotages: its line out of page.js; `without` out of the call; the
//      sentence for "former" out of V.changed ⇒ red.
// (40) the page "delete-account": what goes, one password, one button; a wrong one deletes nothing; afterwards nothing is left to close over.
//      Sabotages: its line out of page.js; the sentence about the vault without its condition; `V.state = null` with the notice left ⇒ red.
// (41) a server that no longer serves this app: said on the page, and in the form of the sign-in. Sabotage: OLD_APP out of V.blocked ⇒ red.
// (30) every attempt that says something brings it into view. Sabotage: `scrollIntoView` out of `tell`, out of `form` ⇒ red.
// (31) set up by somebody signed in since before the update, the line breaking once: one form, nothing typed twice. Sabotage: `enter` out of
//      currentKeys ⇒ red.
//
// Run:  node --test client/test/vault-page.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { newVaultKey, passwordKeys, sealWrap } from "../vault/crypto.js";
import { benchOfTheUpdate, claims, OLD, OTHER, ready, shop, SHOP, somebodyElse, WORDS } from "./vault-bench.mjs";
import { count, turn, withPage } from "./vault-page-bench.mjs";

test("(3) changed on another device: Escape goes back to what was typed; the other version only when somebody says so", () => withPage(async ({ mac: device, open }) => {
  const a = device("one"), e = shop({ totp: "GEZDGNBVGY3TQOJQ" }), p = await open(a, [e]), b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await p.sees("shop.example.com");
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ "User name": "from-a", Password: "placeholder-a" });
  await b.do("save", { ...e, rev: 1, username: "from-b" });
  p.press("Save");
  await p.sees("Changed on another device");
  p.escape();
  await p.until(() => !p.sheet());
  assert.deepEqual([p.field("User name").value, p.field("Password").value], ["from-a", "placeholder-a"]);
  await p.again("Save");
  await p.sees("Changed on another device");
  p.press("My version");
  await p.until(() => p.has("Delete…"));
  assert.equal((await a.do("state")).entries[0].username, "from-a");
  // A deletion over a newer state does not happen; the screen shows what is there now.
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await b.do("save", { ...e, rev: 3, username: "from-b-again" });
  p.press("Delete…");
  await p.sees("Delete this login?");
  p.press("Delete");
  await p.sees("This was changed on another device in the meantime.");
  assert.match(p.text(), /from-b-again/);
  assert.equal(await count(a), 1);
}));

test("(3)(4) the session is over: signed in above the form, the same is sent once more — for the same account only", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, []);
  await p.sees("No logins yet");
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "eve", Password: "placeholder-new" });
  m.signOut();
  p.press("Save");
  await p.sees("Sign in as ada to go on.");
  p.type({ "User name": "root", Password: OLD });
  p.press("Sign in");
  await p.until(() => !p.sheet() && p.text().includes("Another account"), "the other account is not named");
  await p.again("Save");
  await p.sees("Sign in as ada to go on.");
  p.type({ "User name": "ada", Password: WORDS });
  p.press("Sign in");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual((await m.do("state")).entries.map((x) => x.username), ["eve"]);
  assert.ok(!m.sent.some((r) => r.method === "PUT" && JSON.stringify(r).includes("root")));
}));

test("(5) answers that never came: one login after two attempts, and a vault that is there is ready", () => withPage(async ({ mac: device, page }) => {
  const m = device("one");
  await m.do("signIn", { username: "ada", password: OLD });
  let away = false;
  m.answer = () => (away ? { status: 0, json: null } : null);
  m.lose = (method, t) => { if ((method === "POST" && t === "/gw/vault") || method === "PUT") away = true; return away; };
  const p = await page(m, { page: "setup", requestId: null });
  await p.sees("Set up your vault");
  assert.ok(!p.has("Copy"), "the suggested password can be copied");
  const words = p.document.querySelector(".words").textContent;
  p.type({ "Current password": OLD, "Type the words once more": words });
  p.press("Set up");
  await p.sees("No connection");
  away = false;
  p.press("Try again");
  await p.sees("Your vault is ready");
  await m.do("unlock", { password: words });
  p.event("open", { page: "logins", requestId: null });
  await p.sees("No logins yet");
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "eve", Password: "placeholder-new" });
  p.press("Save");
  await p.sees("Nobody knows whether the change arrived");
  away = false;
  m.lose = null;
  await p.again("Save");
  await p.until(() => p.has("Delete…"));
  assert.equal(await count(m), 1);
  // Set up elsewhere while the page still offers it.
  p.V.state = { ...p.V.state, exists: false };
  p.V.setUp(p.V.logins);
  p.type({ "Current password": words });
  p.press("Set up");
  await p.sees("Your vault is ready");
  assert.match(p.text(), /Your vault is already set up\./);
}));

test("(6) a standing permission nobody switched on here: asked in the form, and said when it is off", () => withPage(async ({ mac: device, page }) => {
  const m = device("one"), e = shop();
  await ready(m);
  await m.do("save", e);
  await m.do("standing", { id: e.id, on: true });
  const other = device("two");
  await other.do("signIn", { username: "ada", password: WORDS });
  await other.do("state");
  await other.do("unlock", { password: WORDS });
  const q = await page(other);
  await q.sees("shop.example.com");
  q.row("shop.example.com");
  q.press("Edit");
  q.type({ Password: "placeholder-new" });
  q.press("Save");
  await q.sees("Keep the standing permission?");
  q.press("Cancel");
  await q.until(() => !q.sheet());
  assert.equal(q.field("Password").value, "placeholder-new");
  await q.again("Save");
  await q.sees("Keep the standing permission?");
  q.press("Switch off");
  await q.sees("Saved. The standing permission is off.");
  assert.equal((await other.do("state")).entries[0].standing, false);
}));

test("(7) an object where a text belongs: no element takes its properties from an answer", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()]);
  await p.sees("shop.example.com");
  const { call } = p.window.cbaseVault;
  p.window.cbaseVault.call = async (action, args) => (action === "log" ? { ok: true, rows: [{ text: { className: "taken", textContent: "taken" } }] } : call(action, args));
  const { rows } = await p.V.call("log", {});
  for (const v of [rows[0].text, rows[0], rows]) {
    if (Array.isArray(v)) assert.throws(() => p.V.h("p", v[0]), /no set of properties/); else assert.throws(() => p.V.h("p", v), /no set of properties/);
  }
  assert.equal(p.V.h("p", { className: "own" }, "text").className, "own");
  p.window.cbaseVault.call = call;
  // The whole way: the server sends such an answer, and the window shows nothing of it.
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((e) => ({ ...e, username: { textContent: "taken" } })) } : json);
  p.event("open", { page: "logins", requestId: null });
  await p.sees("The server answered in a way this app does not understand.");
  assert.ok(!p.text().includes("taken"));
}));

test("(8) the names of the workspaces come late: the list and a login stand without them, and fill in by themselves", () => withPage(async ({ mac: device, open }) => {
  const m = device("one");
  let go;
  m.answer = (_m, t) => (t === "/api/workspaces" ? new Promise((r) => { go = () => r(null); }) : null);
  const p = await open(m, [shop({ scopes: [{ kind: "project", id: "p1" }] })]);
  p.held = "places";
  await p.sees("shop.example.com");
  await p.until(() => go);
  p.row("shop.example.com");
  assert.match(p.text(), /Allowed in ?One moment…/);
  p.held = null;
  go();
  await p.sees("Webshop / Storefront");
}));

test("(3)(6) the vault locks while it is to be deleted: the password is asked for in the same form", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()]);
  await p.sees("shop.example.com");
  p.press("More");
  p.row("Delete the vault…");
  p.type({ "Type your user name to confirm": "ada" });
  assert.throws(() => p.field("Password"));
  await m.do("lock");
  assert.equal(p.field("Password").value, "", "no field for the password");
  assert.equal(p.field("Type your user name to confirm").value, "ada");
  p.press("Delete everything");
  await p.sees("The vault is locked. Enter your password as well.");
  p.type({ Password: "placeholder-wrong" });
  await p.again("Delete everything");
  await p.sees("The password is wrong.");
  p.type({ Password: WORDS });
  await p.again("Delete everything");
  await p.sees("No vault yet");
}));

test("(3) this Mac cannot read its notes at the sign-in: the way out is offered there", () => withPage(async ({ mac: device, page }) => {
  const m = device("one");
  fs.writeFileSync(m.file, "{ broken");
  const p = await page(m, { page: "sign-in", requestId: null });
  await p.sees("Sign in");
  p.type({ "User name": "ada", Password: OLD });
  p.press("Sign in");
  await p.sees("This Mac cannot read its notes");
  p.press("Start over");
  await p.until(() => p.called.includes("forgetServer") && p.has("Sign in"));
  p.type({ "User name": "ada", Password: OLD });
  p.press("Sign in");
  await p.sees("Choose a password of your own");
}));

test("(10) somebody else signs in at the main window while a form stands: the sheet names them never, and nothing is saved there", () => withPage(async ({ root, mac: device, open }) => {
  const theirs = await somebodyElse(root, device("theirs")), m = device("one"), p = await open(m, []);
  await p.sees("No logins yet");
  await m.do("lock");
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "eve", Password: "placeholder-new" });
  p.press("Save");
  await p.sees("Open the vault");
  assert.match(p.text(), /Vault of ada/);
  await m.vault.call("signIn", { username: "bob", password: OTHER }); // the session of the app is another one now
  p.type({ Password: OTHER });
  p.press("Open");
  await p.until(() => !p.sheet() && p.text().includes("Another account is signed in."), "nobody says that it is another account");
  assert.deepEqual([p.field("User name").value, p.field("Password").value], ["eve", "placeholder-new"]);
  // Once more: now the sign-in comes. Its state gets no answer, so nobody knows whose session it is.
  await p.again("Save");
  await p.sees("Sign in as ada to go on.");
  p.type({ "User name": "bob", Password: OTHER });
  let away = false;
  m.after = (_m, t) => { if (t === "/gw/login") away = true; };
  m.answer = () => (away ? { status: 0, json: null } : null);
  p.press("Sign in");
  await p.until(() => !p.sheet() && p.text().includes("The server does not answer."));
  m.answer = m.after = null;
  await p.again("Save");
  await p.sees("Sign in as ada to go on.");
  p.type({ "User name": "ada", Password: WORDS });
  p.press("Sign in");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual((await theirs.do("state")).entries, []);
  assert.deepEqual((await m.do("state")).entries.map((e) => e.username), ["eve"]);
}));

test("(13) the tick for the one-time code comes from this Mac's memory, never from the server", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ totp: "GEZDGNBVGY3TQOJQ" }), m = device("one"), p = await open(m, [e]);
  await p.sees("shop.example.com");
  const b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await b.do("standing", { id: e.id, on: true, withCode: true });
  const ticked = async () => {
    await p.list();
    p.row("shop.example.com");
    p.row("Standing permission");
    return p.document.querySelector("input[type=checkbox]");
  };
  const box = await ticked();
  assert.equal(box.checked, false, "a tick nobody at this Mac has set");
  box.click();
  p.press("Save");
  await p.sees("the server gets the password and the key for one-time codes");
  p.press("Keep it");
  await p.until(() => p.has("Delete…"));
  assert.equal((await ticked()).checked, true);
}));

test("(14) the session is over and the vault shut: Show, Copy and Edit ask for the sign-in and then do what they say", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ note: "placeholder-note", totp: "GEZDGNBVGY3TQOJQ" }), m = device("one"), p = await open(m, [e]);
  await p.sees("shop.example.com");
  const come = { Show: () => p.text().includes("placeholder-shop"), Copy: () => m.clip === "ada", Edit: () => p.has("Save") };
  for (const [name, there] of Object.entries(come)) {
    await p.list();
    p.row("shop.example.com");
    await m.do("lock");
    m.signOut();
    await m.vault.call("state", { userId: null }); // the app has learned it
    if (name === "Edit") p.press(name); else [...p.document.querySelectorAll("button")].find((b) => b.textContent === name).click();
    await p.sees("Sign in as ada to go on.");
    assert.ok(!p.behind().includes("no longer there"), name);
    p.type({ "User name": "ada", Password: WORDS });
    p.press("Sign in");
    if (name !== "Copy") { await p.sees("Open the vault"); p.type({ Password: WORDS }); p.press("Open"); }
    await p.until(there, `${name} does nothing after the sign-in`);
  }
}));

test("(16) the vault locks over an open form: the note out of it goes, what the person typed stays, and it can be saved", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ note: "placeholder-note" }), m = device("one"), p = await open(m, [e]), stored = async () => (await m.do("reveal", { id: e.id, what: "note" })).note;
  await p.sees("shop.example.com");
  const edit = async () => { await p.list(); p.row("shop.example.com"); p.press("Edit"); await p.until(() => p.has("Save")); };
  await edit();
  assert.equal(p.field("Note").value, "placeholder-note");
  p.type({ "User name": "eve" });
  await m.do("lock");
  assert.deepEqual([p.field("Note").value, p.field("Note").readOnly, p.field("User name").value], ["", true, "eve"]);
  assert.ok(p.leaving());
  p.press("Show the note");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => !p.sheet() && p.field("Note").value === "placeholder-note");
  // Shut once more and saved like that: the note nobody saw is not emptied.
  await m.do("lock");
  p.press("Save");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual([await stored(), (await m.do("state")).entries[0].username], ["placeholder-note", "eve"]);
  // A note the person changed is theirs.
  await edit();
  p.type({ Note: "placeholder-typed" });
  await m.do("lock");
  assert.equal(p.field("Note").value, "placeholder-typed");
}));

test("(16) no answer, then a lock, then a new key from another device: the form that stood open is saved after all", () => withPage(async ({ mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e]), b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await p.sees("shop.example.com");
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ "User name": "eve", Password: "placeholder-typed" });
  m.answer = () => ({ status: 502, json: null });
  p.press("Save");
  await p.sees("Nobody knows whether the change arrived");
  m.answer = null;
  await m.do("lock");
  await b.do("rotate", { password: WORDS });
  await p.again("Save");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual([(await m.do("state")).entries[0].username, (await m.do("reveal", { id: e.id, what: "password" })).password], ["eve", "placeholder-typed"]);
}));

test("(17) changed on two devices: what one side changed is put together without a word, what both changed is named", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ note: "old" }), m = device("one"), p = await open(m, [e]), b = device("two"), secret = async (what) => (await m.do("reveal", { id: e.id, what }))[what];
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  const edit = async (values) => { await p.list(); p.row("shop.example.com"); p.press("Edit"); await p.until(() => p.has("Save")); p.type(values); };
  await p.sees("shop.example.com");
  await edit({ Note: "mine", "User name": "somebody" });
  p.type({ "User name": "ada" }); // and back
  await b.do("save", { id: e.id, rev: 1, password: "placeholder-theirs", username: "theirs" });
  p.press("Save");
  await p.until(() => p.has("Delete…"));
  assert.ok(!p.sheet());
  assert.deepEqual([await secret("password"), await secret("note"), (await m.do("state")).entries[0].username], ["placeholder-theirs", "mine", "theirs"]);
  // Both changed password and note, here the name as well.
  for (const [rev, choice, password, note] of [[3, "The other version", "placeholder-b3", "of b3"], [5, "My version", "placeholder-a", "of a"]]) {
    await b.do("state");
    await edit({ Note: "of a", Password: "placeholder-a", "User name": `name-${rev}` });
    await b.do("save", { id: e.id, rev, password: `placeholder-b${rev}`, note: `of b${rev}` });
    p.press("Save");
    await p.sees("There and here changed: Password, Note.");
    assert.ok(!p.text().includes("placeholder"), "the sheet shows a password");
    p.press(choice);
    await p.until(() => p.has("Delete…"));
    assert.deepEqual([await secret("password"), await secret("note"), (await m.do("state")).entries[0].username], [password, note, `name-${rev}`], choice);
  }
  // The vault locks while the note of the other version stands there: it goes, the form stays.
  await b.do("state");
  await edit({ Note: "once more" });
  await b.do("save", { id: e.id, rev: 7, note: "placeholder-secret" });
  p.press("Save");
  await p.sees("placeholder-secret");
  await m.do("lock");
  await p.until(() => !p.sheet());
  assert.ok(!p.text().includes("placeholder-secret"));
  assert.equal(p.field("Note").value, "once more");
}));

test("(18) the answer to a changed password is lost and the session with it: the person hears that it is changed, and signs in with it", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, []);
  await p.sees("No logins yet");
  p.press("More");
  p.row("Change password…");
  await p.sees("Type the words once more");
  const words = p.document.querySelector(".words").textContent;
  p.type({ "Current password": WORDS, "Type the words once more": words });
  m.lose = (_m, t) => { if (t !== "/gw/account/password") return false; m.lose = null; m.signOut(); return 504; };
  p.press("Change password");
  await p.sees("Your password is changed");
  p.press("Sign in");
  p.type({ "User name": "ada", Password: words });
  p.press("Sign in");
  await p.until(() => !p.has("Sign in"));
  assert.equal((await m.do("state")).exists, true);
}));

test("(20) the code comes out of a permission the server claims: asked first, and Switch off ends it whole", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ totp: "GEZDGNBVGY3TQOJQ" }), m = device("one"), p = await open(m, [e]), b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await b.do("standing", { id: e.id, on: true, withCode: true });
  await p.list();
  p.row("shop.example.com");
  p.row("Standing permission");
  p.press("Save");
  await p.sees("That was not switched on at this Mac.");
  assert.ok(!m.sent.some((r) => /standing$/.test(r.target)));
  p.press("Switch off");
  await p.sees("Older backups of the server still hold the password.");
  assert.equal((await m.do("state")).entries[0].standing, false);
}));

test("(16) deleted elsewhere and saved as new: the stored note leaves that form too when the vault locks, and is saved all the same", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ note: "placeholder-note" }), m = device("one"), p = await open(m, [e]), b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await p.sees("shop.example.com");
  p.row("shop.example.com");
  p.press("Edit");
  await p.until(() => p.has("Save"));
  p.type({ "User name": "eve", Password: "placeholder-typed" });
  await b.do("remove", { id: e.id, rev: 1 });
  p.press("Save");
  await p.sees("Deleted on another device");
  p.press("Save as new");
  await p.sees("New login");
  assert.equal(p.field("Note").value, "placeholder-note");
  await m.do("lock");
  assert.deepEqual([p.field("Note").value, p.field("Password").value], ["", "placeholder-typed"]);
  p.press("Save");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  const [now] = (await m.do("state")).entries;
  assert.deepEqual([now.username, (await m.do("reveal", { id: now.id, what: "note" })).note], ["eve", "placeholder-note"]);
}));

test("(22) the way in by password: the former one after a reset and a lost one are said in the list, and the lost one can be stored anew", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()]), says = (state) => { m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, password: { ...json.password, state } }
    : t === "/gw/info" && state === "former" ? { ...json, user: { ...json.user, provisional: true } } : json); }; // as after a reset by an administrator
  await m.do("enrol");
  says("former");
  await p.list();
  assert.match(p.text(), /until then the vault opens with the one you had before/);
  says("none");
  await p.list();
  assert.match(p.text(), /Store it anew, or only your devices open the vault/);
  p.press("Devices");
  p.press("Take out…");
  assert.match(p.text(), /Store it anew first: without it and without this device your logins can be lost/);
  p.press("Cancel");
  await p.until(() => !p.sheet());
  p.press("Logins");
  p.press("Store anew…");
  p.type({ Password: WORDS });
  m.change = null;
  p.press("Store");
  await p.until(() => p.has("Add"));
  assert.ok(m.sent.some((r) => r.method === "PUT" && /password-wrap$/.test(r.target)) && !p.text().includes("Store it anew"));
}));

test("(23) an order is on its way: its screen takes nothing, and locked meanwhile it does not open the vault again by itself", () => withPage(async ({ mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e]);
  await m.do("standing", { id: e.id, on: true });
  await p.list();
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ "User name": "eve", Password: "placeholder-typed" });
  let go = null;
  m.answer = (method, t) => (method === "GET" && t === "/gw/vault" ? new Promise((r) => { m.answer = null; go = () => r(null); }) : null);
  p.press("Save");
  await p.until(() => go);
  assert.ok(p.busy(), "what is typed now would be lost");
  m.vault.lock("screen");
  go();
  await p.sees("The vault was locked in the meantime. Try once more.");
  assert.deepEqual([p.sheet(), p.busy(), p.field("User name").value, p.field("Password").value], [false, false, "eve", "placeholder-typed"]);
  assert.ok(!m.sent.some((r) => r.body?.standing));
  p.press("Save");
  await p.sees("Open the vault");
  assert.ok(p.busy());
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual([p.busy(), (await m.do("state")).entries[0].username], [false, "eve"]);
}));

test("(24) the list goes back while a login is saved: said over the form, Cancel keeps it, and Go on saves", () => withPage(async ({ mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e]);
  await m.do("standing", { id: e.id, on: true });
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((x) => ({ ...x, accessRev: 99 })) } : json);
  await p.list();
  m.change = null;
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ "User name": "eve" });
  p.press("Save");
  await p.sees("The server went back to an older state");
  p.press("Cancel");
  await p.until(() => !p.sheet());
  assert.equal(p.field("User name").value, "eve");
  await p.again("Save");
  await p.sees("The server went back to an older state");
  p.press("Go on");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  const [now] = (await m.do("state")).entries;
  assert.deepEqual([now.username, now.standing], ["eve", true]);
}));

test("(25) a wrong current password beside a new one: the refusal names the field", () => withPage(async ({ mac: device, page }) => {
  const m = device("one"), change = async (label) => {
    const words = p.document.querySelector(".words").textContent;
    p.type({ "Current password": "placeholder-wrong", "Type the words once more": words });
    p.press(label);
    await p.sees("The current password is wrong.");
  };
  await m.do("signIn", { username: "ada", password: OLD });
  const p = await page(m, { page: "setup", requestId: null });
  await p.sees("Set up your vault");
  await change("Set up");
  await m.do("setUp", { current: OLD, password: WORDS });
  p.V.load(() => p.V.changePassword(p.V.logins));
  await p.sees("Change your password");
  await p.until(() => p.document.querySelector(".words"));
  await change("Change password");
}));

test("(6) a standing permission that ended on another device while the form was open: said after saving", () => withPage(async ({ mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e]), b = device("two");
  await m.do("standing", { id: e.id, on: true });
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await p.list();
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ Password: "placeholder-new" });
  await b.do("standing", { id: e.id, on: false });
  p.press("Save");
  await p.sees("The standing permission is off by now: another device or an administrator ended it.");
}));

test("(26) the server names another account at the start: the sign-in page says it, and nothing of that account is shown", () => withPage(async ({ mac: device, page }) => {
  const m = device("one");
  await ready(m);
  m.change = (method, t, json) => (t === "/gw/info" ? { ...json, user: { ...json.user, username: "adah" } } : method === "GET" && t === "/gw/vault" ? { ...json, userId: crypto.randomUUID(), exists: false } : json);
  const p = await page(m);
  await p.sees("The server names another account than ada");
  assert.ok(!p.text().includes("adah") && !p.has("Set up"));
  p.type({ "User name": "ada", Password: WORDS });
  m.change = null;
  p.press("Sign in");
  await p.sees("No logins yet");
}));

test("(27) a vault around a key of the server's own: told as set up anew where the password was typed, and the form keeps everything", () => withPage(async ({ mac: device, open }) => {
  const m = device("one"), p = await open(m, []), keys = await passwordKeys(WORDS), id = crypto.randomUUID();
  const cipher = sealWrap(keys.kek, newVaultKey(), { kind: "password", userId: m.me, wrapId: id, keyGen: 1 });
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, revision: json.revision + 1, password: { ...json.password, id, salt: keys.salt, iterations: keys.iterations } } : json);
  m.answer = (_m, t) => (t === "/gw/vault/password-wrap" ? { status: 200, json: { id, keyGen: 1, cipher } } : null);
  await m.do("lock");
  await p.list();
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "eve", Password: "placeholder-new" });
  p.press("Save");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.sees("Your vault was set up anew");
  assert.ok(p.has("Use the new vault"));
  p.press("Cancel");
  await p.until(() => !p.sheet());
  assert.deepEqual([p.field("User name").value, p.field("Password").value], ["eve", "placeholder-new"]);
  assert.ok(!m.sent.some((r) => r.method === "PUT"));
}));

test("(28) new words are asked for just before the password is set: the ones on the screen stay, and they are the password", () => withPage(async ({ mac: device, page }) => {
  const m = device("one"), { call } = m.vault, words = () => p.document.querySelector(".words").textContent;
  await m.do("signIn", { username: "ada", password: OLD });
  let late = null, go = null;
  m.vault = { ...m.vault, call: (action, args) => (action === "suggest" && late ? new Promise((r) => { late = () => r(call(action, args)); }) : call(action, args)) };
  const p = await page(m, { page: "setup", requestId: null });
  await p.sees("Set up your vault");
  const first = words();
  p.type({ "Current password": OLD, "Type the words once more": first });
  late = () => {};
  p.press("Other words");
  m.answer = (_m, t) => (t === "/gw/account/password" ? new Promise((r) => { m.answer = null; go = () => r(null); }) : null);
  p.press("Set up");
  await p.until(() => go);
  assert.ok(p.busy(), "the words can be changed while they are being set");
  late();
  for (let i = 0; i < 5; i++) await turn();
  assert.equal(words(), first);
  go();
  await p.sees("Your vault is ready");
  await m.do("lock");
  assert.equal((await m.do("unlock", { password: first })).open, true);
}));

test("(29) my version against another one, and the permission ended by it: named in the question", () => withPage(async ({ mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e]), b = device("two");
  await m.do("standing", { id: e.id, on: true });
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await p.list();
  p.row("shop.example.com");
  p.press("Edit");
  p.type({ Password: "placeholder-mine" });
  await b.do("save", { id: e.id, rev: 1, password: "placeholder-theirs", standing: "drop" });
  p.press("Save");
  await p.sees("The standing permission has ended in the meantime");
  p.press("My version");
  await p.sees("The standing permission is off by now");
}));

test("(30) the same fault twice, in a form and beside a button: brought into view each time", () => withPage(async ({ mac: device, open }) => {
  const e = shop({ scopes: [{ kind: "workspace", id: "w1" }] }), m = device("one"), p = await open(m, [e]), seen = [];
  p.window.HTMLElement.prototype.scrollIntoView = function () { seen.push(this.textContent); };
  const twice = async (name, text) => { for (let i = 0; i < 2; i++) { seen.length = 0; await p.again(name); await p.until(() => seen.some((x) => x.includes(text)), `“${text}” stays out of view, attempt ${i + 1}`); } };
  await p.list();
  p.press("Add");
  p.type({ Website: "no address", "User name": "eve", Password: "placeholder-new" });
  await twice("Save", "is not a website address");
  p.press("Cancel");
  p.row("shop.example.com");
  m.answer = (method) => (method === "GET" ? null : { status: 503, json: { code: "VAULT_KEY" } });
  p.row("Standing permission");
  await twice("Switch on", "a key file is missing there");
}));

test("(31) signed in since before the update: the form that was filled in sets the vault up, also after the line broke in between", () => withPage(async ({ mac: device, page }) => {
  const m = device("one"), p = await page(m, { page: "setup", requestId: null });
  await p.sees("Set up your vault");
  const chosen = p.document.querySelector(".words").textContent;
  p.type({ "Current password": OLD, "Type the words once more": chosen });
  let over = false;
  m.after = (_m, t) => { over ||= t === "/gw/login"; };
  m.answer = () => (over ? { status: 0, json: null } : null);
  p.press("Set up");
  await p.until(() => over && !p.busy() && p.document.querySelector(".hint.bad"));
  assert.ok(!p.text().includes("Sign out"));
  assert.deepEqual([p.field("Current password").value, p.document.querySelector(".words").textContent], [OLD, chosen]);
  m.answer = m.after = null;
  await p.again("Set up");
  await p.sees("Your vault is ready");
  await m.do("lock");
  assert.equal((await m.do("unlock", { password: chosen })).open, true);
}, benchOfTheUpdate));

test("(37) a refused code is called one: in the list, at the login and in the log", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop({ totp: "JBSWY3DPEHPK3PXP" })]), id = (await m.do("state")).entries[0].id;
  const refuse = async (n, asks) => { await m.ask(gate.wait(n, asks, "rejected")); await m.do("approve", { ...m.asked, entryId: id, password: WORDS }); await m.outcome(n); await p.list(); };
  await refuse(1, { purpose: "code", fields: ["code"] });
  await p.sees("code refused last time");
  p.row("shop.example.com");
  await p.sees("The website refused the code last time.");
  assert.doesNotMatch(p.text(), /refused this password/);
  await p.list();
  p.press("Log");
  await p.sees("the website refused the code");
  assert.doesNotMatch(p.text(), /refused the password/);
  p.press("Logins");
  await refuse(2, {});
  await p.sees("refused last time");
  assert.doesNotMatch(p.text(), /code refused/);
  p.row("shop.example.com");
  await p.sees("The website refused this password last time.");
  await p.list();
  p.press("Log");
  await p.sees("the website refused the password");
}));

test("(38) the standing permission: who could get at the password, which websites go on asking, and none over http", () => withPage(async ({ mac: device, open }) => {
  const wiki = "http://wiki.example.com", m = device("one"), p = await open(m, [shop({ sites: [wiki], username: "alone" }), shop({ sites: [SHOP, wiki], username: "both" })]);
  const reach = /Any of your agents that runs commands on this server could get at it, not only those in the chosen places\./;
  await p.sees("wiki.example.com");
  p.row("alone");
  await p.sees("Only for websites over https.");
  p.row("Standing permission");
  assert.deepEqual([p.button("Switch on").disabled, reach.test(p.text()), p.text().includes("keep asking")], [true, false, false]);
  await p.list();
  p.row("both");
  await p.sees("Off. You are asked each time.");
  p.row("Standing permission");
  assert.match(p.text(), reach);
  assert.match(p.text(), /Agents sign in to shop\.example\.com with this login without asking you, at most 3 times an hour\. You are told each time\./);
  assert.match(p.text(), /Agents keep asking you for: http:\/\/wiki\.example\.com\./);
  p.press("Switch on");
  await p.sees("On. Agents sign in without asking you.");
  p.press("Edit");
  await p.sees("Edit login");
  p.type({ Website: wiki });
  p.press("Save");
  await p.sees("The standing permission is off: only for websites over https.");
}));

test("(39) the page for a new password: after a reset by an administrator, without a vault, and closed again", () => withPage(async ({ mac: device, page }) => {
  const m = device("one"), NEXT = "copper meadow lantern orbit velvet";
  await m.do("signIn", { username: "ada", password: OLD });
  const p = await page(m, { page: "password", requestId: null });
  await p.sees("Change your password");
  assert.match(p.text(), /An administrator set your current password and knows it\./);
  p.press("Cancel");
  assert.equal(p.closed, 1);
  p.type({ "Current password": OLD, "New password": NEXT, "New password once more": NEXT });
  p.press("Change password");
  await p.sees("Your password is changed");
  p.press("Done");
  assert.equal(p.closed, 2);
  p.event("open", { page: "password", requestId: null });
  await p.sees("Change your password");
  assert.doesNotMatch(p.text(), /administrator/);
}));

test("(39) the vault still opens with the password from before the reset: both are asked for, or the vault stays as it is", () => withPage(async ({ root, mac: device, page }) => {
  const m = device("one"), NEXT = "copper meadow lantern orbit velvet";
  await ready(m);
  const reset = async () => { assert.equal((await root.ask("POST", `/gw/admin/users/${m.me}/password`, { password: OLD })).status, 200); };
  await reset();
  const b = device("two");
  await b.do("signIn", { username: "ada", password: OLD, readable: true });
  const p = await page(b, { page: "password", requestId: null });
  await p.sees("Enter that one as the current password.");
  const fill = async () => {
    p.press("Choose my own");
    p.type({ "Current password": OLD, "New password": NEXT, "New password once more": NEXT });
    p.press("Change password");
  };
  await fill();
  await p.sees("Former password");
  p.press("Cancel");
  await p.idle();
  assert.deepEqual([p.field("Current password").value, p.field("New password").value], [OLD, NEXT]);
  p.document.querySelector("input[type=checkbox]").click();
  await p.again("Change password");
  await p.sees("Your password is changed");
  assert.match(p.text(), /The vault still opens with the password you had before\./);
  assert.ok(!p.has("New key…"));
  // The list says it as well, and brings the two together: with the present password, and the former one to open.
  await p.list();
  assert.doesNotMatch(p.text(), /administrator/i);
  p.press("Use the present one…");
  p.type({ Password: NEXT });
  p.press("Store");
  await p.sees("Former password");
  p.type({ "Former password": WORDS });
  p.press("Open");
  await p.until(() => !p.sheet() && !p.busy() && p.text().includes("Logins"));
  assert.equal((await b.do("state")).password, "current");
}));

test("(40) the page that deletes the account: what goes, one password, and nothing left afterwards", () => withPage(async ({ gate, mac: device, page }) => {
  const a = device("one"), p = await page(a, { page: "delete-account", requestId: null });
  await p.sees("Sign in"); // nobody is signed in: that comes first
  assert.match(p.text(), /Type your password only here\. If a page of the server asks you for it in this app, do not enter it there\./);
  p.type({ "User name": "ada", Password: OLD });
  p.press("Sign in");
  await p.sees("Choose a password of your own");
  p.press("Later");
  await p.sees("Delete your account?");
  assert.match(p.text(), /ada on gateway\.test/);
  assert.match(p.text(), /All your workspaces, chats, projects and provider logins on this server are deleted\.This cannot be undone\./);
  await a.do("setUp", { current: OLD, password: WORDS });
  p.event("open", { page: "delete-account", requestId: null });
  await p.sees("So is your vault with all its logins.");
  p.press("Delete account");
  await p.sees("Something is missing.");
  p.type({ Password: OLD });
  await p.again("Delete account");
  await p.sees("The password is wrong.");
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  assert.match(p.notice(), /An agent waits for you/);
  p.type({ Password: WORDS });
  await p.again("Delete account");
  await p.sees("Your account is deleted");
  assert.equal(p.notice(), "");
  p.press("Close");
  assert.equal(p.closed, 1);
}));

test("(41) a server that no longer serves this app: the page says so instead of a form, and the sign-in before it sends anything", () => withPage(async ({ mac: device, page }) => {
  const m = device("one");
  m.change = (_m, t, json) => (t === "/gw/info" ? { ...json, api: { level: 9, oldest: 9 } } : json);
  const p = await page(m);
  await p.sees("Update the app");
  assert.deepEqual([p.document.querySelector("h1").textContent, p.has("Try again"), p.document.querySelector("input")], ["Update the app", false, null]);
  p.event("open", { page: "sign-in", requestId: null });
  await p.sees("Sign in");
  p.type({ "User name": "ada", Password: OLD });
  p.press("Sign in");
  await p.sees("This server no longer works with this version of the app.");
  assert.deepEqual(m.sent.filter((r) => r.body !== undefined), []);
}));
