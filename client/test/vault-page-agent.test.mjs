// The page of the vault window while an agent waits: the question, what is typed for it, and what became of it. Its real scripts in a DOM (vault-page-bench.mjs). What a person sees and
// presses, and above all what must not get lost or be answered by mistake.
//
// The promises and what breaks them (each seen red):
//  (1) a request that arrives takes no screen away on which a person is doing something, and moves no cursor. Sabotages: `wanted` opens
//      at once; `written()` or `running > 0` out of occupied; `unasked` out of focusIn; the keydown listener out ⇒ red.
//  (2) while the next request loads, the former one cannot be answered. Sabotage: `shown = null; show(…)` out of V.confirm ⇒ red.
//  (3) typed values stay: sheet waiting, Escape, conflict, session over, no connection, refused approval. Sabotages: a second sheet opens at once
//      over the first; `dropWaiting()` out of closeSheet; the collision goes on with "other" for null; V.signedIn without its loop; approveTyped's errors through `failed` ⇒ red.
//  (6) "Declined" and "saved" only when the server took it. Sabotage: decline closes in any case ⇒ red.
//  (9) every refusal of the contract has a sentence, and those the gateway sends in front of it. Sabotage: one of them out of errorText ⇒ red.
// (10) a screen belongs to the account it was drawn for, and the sheet that opens the vault names it. Sabotages: `userId` out of the call of
//      page-kit.js; `whose()` out of V.unlock; V.load asks with the former account; `ours()` out of scopePicker; the line that throws away
//      the names asked for before ⇒ red.
// (11) there is one way out: whatever closes asks while something typed waits, and "Stay" keeps it. Sabotages: `close()` for V.finish in
//      decline; `wishes.size` out of V.finish; V.holds out of "beforeunload" ⇒ red.
// (12) a request nobody answered yet keeps the screen, and one that had to go is not forgotten. Sabotages: `|| unanswered`; the
//      `displaced` line out of save ⇒ red.
// (13) what is agreed to is what the screen names: the chosen user name, a password that goes, the tick for the code from this Mac's
//      memory. Sabotages: called(login()) out of byPassword; `!replaces` out of save; `e.standingTotp` for `e.codeAgreed` ⇒ red.
// (15) the whole website with its end set apart, the words of an agent as one paragraph. Sabotages: the host cut to its first 40 letters; the
//      list without `.full`; the set of invisible characters or the ornamental quotation marks out of wordsOf ⇒ red.
// (19) Cancel over a password that is on its way ends its question. Sabotages: `running` as `asking` in V.unlock; cancelTouch out of the
//      Cancel of byPassword; its `left` line ⇒ red.
// (21) a second login of the same name is said before it is saved. Sabotages: `!elsewhere` out of save; its sentence;
//      the sentence for one that is allowed nowhere; "Nowhere" out of allowedText ⇒ red.
// (6) also: a permission that ended elsewhere. Sabotage: the sentence for "elsewhere" ⇒ red.
//      (16) covers the form that saves a deleted login as a new one: `stored` as `e?.hasNote`; `unhide` out of submit ⇒ red.
// (33) a login typed for a website that wants a second step: asked whether to save it, and told about the second step. Sabotage: "second_step"
//      out of offerAfter; the sentence out of `save` ⇒ red.
// (34) an opening that finds no form, or somebody else answering, says so, with "Try again"; the same under a no and in the middle of an answer, where
//      what was typed stays. Sabotages: the NO_FORM line out of V.confirm; "NO_FORM" out of byPassword; NO_FORM out of errorText ⇒ red.
// (35) a login the website refused says what it refused, and only where the same is asked for again. Sabotage: `c.refused` alone in the row ⇒ red.
// (36) typed without the user name the website asks for: said, and nothing sent. Sabotage: NO_NAME out of vault.js ⇒ red.
// (32) a second step, a field too short, a certificate warning: the sentence of each, with what the server says beside it and without. Sabotages:
//      `detail` out of V.outcome; the sentence of certificate_warning ⇒ red.
//
// Run:  node --test client/test/vault-page-agent.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { CODES } from "../../server/gateway/vault-contract.js";
import { kept, NEW, OLD, OTHER, ready, REQUEST, second, shop, SHOP, somebodyElse, WORDS } from "./vault-bench.mjs";
import { count, turn, withPage } from "./vault-page-bench.mjs";
import { FRONT_CODES } from "../../web/test/lib/gateway-codes.mjs";

test("(1)(3) the vault is shut while a login is saved, and an agent asks: the sheet stays, the form stays, the login is saved once", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()]);
  await p.sees("shop.example.com");
  await m.do("lock");
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "eve", Password: "placeholder-new" });
  p.press("Save");
  await p.sees("Open the vault");
  const at = p.document.activeElement;
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  await turn();
  assert.ok(p.sheet() && p.text().includes("Open the vault"), "the sheet went");
  assert.equal(p.document.activeElement, at, "the cursor moved");
  assert.match(p.notice(), /An agent waits for you/);
  p.press("Show");
  await p.sees("Leave this page?");
  p.press("Stay");
  await p.until(() => !p.sheet());
  assert.deepEqual([p.field("User name").value, p.field("Password").value], ["eve", "placeholder-new"]);
  assert.match(p.notice(), /An agent waits for you/, "the agent is forgotten");
  await p.again("Save");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.has("Delete…"));
  assert.equal(await count(m), 2);
  assert.ok(!p.called.includes("request"), "the request was opened without a click");
  p.press("Show");
  await p.sees("An agent wants to sign in to:");
  assert.equal(p.notice(), "");
  // Two sheets: the second one waits until the first is closed, and does not take the cursor from it.
  const first = p.V.ask((done) => p.V.h("div", p.V.h("input", {}), p.V.button("", "no", () => done("no")))), second = p.V.ask((done) => p.V.button("", "yes", () => done("yes")));
  assert.ok(p.has("no") && !p.has("yes"), "the second sheet lies over the first");
  assert.equal(p.document.activeElement.tagName, "INPUT");
  p.press("no");
  assert.equal(await first, "no");
  for (let i = 0; i < 5; i++) await turn();
  assert.ok(p.sheet(), "the late event of the first sheet closed the second");
  p.press("yes");
  assert.equal(await second, "yes");
  // The screen goes: what waited for it ends with a no.
  const third = p.V.ask(() => p.V.h("p", "third")), fourth = p.V.ask(() => p.V.h("p", "fourth"));
  p.V.closeSheet();
  assert.equal(p.sheet(), false, "the next one came up all the same");
  assert.deepEqual([await third, await fourth], [null, null]);
}));

test("(1) a screen the server asked for: no cursor, no Enter for a moment; an untouched one gives way, a running call does not", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  assert.equal(p.document.activeElement, p.document.body, "the cursor stands in a field");
  p.field("User name").focus();
  assert.equal(p.key("Enter", p.field("User name")), false, "Enter counts at once");
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await p.sees("shop.example.com");
  assert.equal(p.notice(), "");
  // The first click ends it.
  p.press("Confirm");
  await p.sees("Your cbase password");
  assert.equal(p.document.activeElement, p.field("Your cbase password, to open the vault"));
  assert.equal(p.key("Enter", p.document.activeElement), true);
  let go;
  m.answer = (_m, t) => (/\/approve$/.test(t) ? new Promise((r) => { go = () => r(null); }) : null);
  p.type({ "Your cbase password, to open the vault": WORDS });
  p.event("open", { page: "logins", requestId: null });
  await turn();
  assert.match(p.text(), /Your cbase password/, "a page took a filled field away");
  p.press("Confirm");
  await p.until(() => go);
  p.field("Your cbase password, to open the vault").value = "";
  p.event("open", { page: "confirm", requestId: gate.wait(3, NEW) });
  p.event("open", { page: "logins", requestId: null });
  await turn();
  assert.match(p.text(), /shop\.example\.com/);
  assert.equal([...p.document.querySelectorAll("#notices button")][0].disabled, true);
  go();
  m.answer = null;
  await p.sees("Signing in…");
  await m.outcome(2);
  await p.until(() => p.text().includes("Signed in"));
  assert.equal(p.closed, 0, "the window closed over somebody who waits");
  // The request on the screen, announced once more, is no news.
  p.press("Show");
  await p.sees("new.example.com");
  p.type({ "User name": "ada" });
  p.event("open", { page: "confirm", requestId: REQUEST(3) });
  await turn();
  assert.deepEqual([p.notice(), p.field("User name").value], ["", "ada"]);
}));

test("(2) the next request loads: the former one is gone from the screen, and an answer that comes late draws nothing", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1) });
  await p.sees("shop.example.com");
  let go;
  m.answer = (_m, t) => (t.includes(REQUEST(2)) ? new Promise((r) => { go = () => r(null); }) : null);
  p.event("open", { page: "confirm", requestId: gate.wait(2, NEW) });
  assert.ok(!p.has("Confirm") && !p.has("Decline") && !p.text().includes("shop.example.com"), p.text());
  await p.until(() => go);
  p.event("open", { page: "logins", requestId: null });
  go();
  await p.until(() => { assert.ok(!p.text().includes("new.example.com"), "a late answer took the screen"); return p.text().includes("Logins"); });
  // A sheet alone keeps the screen as well.
  p.row("shop.example.com");
  p.press("Delete…");
  await p.sees("Delete this login?");
  p.event("open", { page: "confirm", requestId: gate.wait(3, NEW) });
  assert.ok(p.sheet());
  assert.match(p.notice(), /An agent waits for you/);
}));

test("(3)(6) a typed answer to an agent: kept through every refusal, dropped for another website; declined only when it was taken", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [], { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  const typed = () => [p.field("User name").value, p.field("Password for this website").value];
  for (const [status, code, text] of [[502, "BACKEND", "Your environment does not answer."], [410, "GRANT_GONE", "That took too long."], [500, "NEW_KIND", "That did not work."]]) {
    m.answer = (_m, t) => (/\/approve$/.test(t) ? { status, json: { code } } : null);
    await p.again("Sign in");
    await p.sees(text);
    assert.deepEqual(typed(), ["ada", "placeholder-typed"], code);
  }
  m.answer = () => ({ status: 0, json: null });
  p.press("Decline");
  await p.sees("The server does not answer.");
  assert.deepEqual([p.closed, typed()], [0, ["ada", "placeholder-typed"]]);
  // The same website in another page around it: look again, and nothing typed goes there by itself.
  m.answer = null;
  gate.requests.get(REQUEST(1)).asks.agentId = "other";
  m.pass(90_000);
  await p.again("Sign in");
  await p.sees("The page has changed in the meantime.");
  assert.deepEqual([typed(), p.document.querySelector("input[type=checkbox]").checked], [["ada", "placeholder-typed"], true]);
  gate.requests.get(REQUEST(1)).asks.topOrigin = "https://evil.example.net";
  m.pass(90_000);
  await p.again("Sign in");
  await p.sees("evil.example.net");
  assert.deepEqual([typed(), gate.got], [["", ""], []]);
  await p.again("Decline");
  await p.until(() => p.closed === 1);
  assert.deepEqual(gate.declined, [REQUEST(1)]);
}));

test("(1)(3) a typed login is to be saved while the person already answers the next agent: it waits, and is not lost at the set-up", () => withPage(async ({ gate, mac: device, page }) => {
  const m = device("one");
  await m.do("signIn", { username: "ada", password: OLD });
  const p = await page(m, { page: "confirm", requestId: gate.wait(1, NEW, "code_needed") });
  await p.sees("new.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  await p.sees("Allowed in");
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("The website asks for a one-time code");
  assert.ok(p.leaving(), "the window would close over a login that is to be saved");
  p.event("open", { page: "confirm", requestId: gate.wait(2, { ...NEW, purpose: "code", fields: ["code"] }) });
  await p.sees("An agent needs a one-time code for:");
  p.type({ "One-time code": "123456" });
  m.answer = (_m, t) => (t.startsWith("/gw/vault/grants/") && !/approve$/.test(t) ? { status: 200, json: { id: "x", requestId: REQUEST(2), outcome: null } } : null); // it comes when the next page stands
  p.press("Sign in");
  await p.sees("Signing in…");
  p.event("open", { page: "confirm", requestId: gate.wait(3, { origin: SHOP, topOrigin: SHOP }) });
  await p.sees("shop.example.com");
  p.type({ "User name": "somebody" });
  m.answer = null;
  await m.outcome(2);
  await p.until(() => p.notice().includes("A login can be saved"));
  assert.equal(p.field("User name").value, "somebody");
  p.press("Show");
  await p.sees("Leave this page?");
  p.press("Leave");
  await p.sees("To save it you set up your vault first.");
  p.press("Set up the vault");
  await p.sees("Set up your vault");
  p.press("Cancel");
  await p.sees("To save it you set up your vault first.");
  p.press("Set up the vault");
  await p.sees("Type the words once more");
  p.type({ "Current password": OLD, "Type the words once more": p.document.querySelector(".words").textContent });
  p.press("Set up");
  await p.sees("Your vault is ready");
  p.press("Done");
  await p.until(() => p.closed === 1 || !/ready/.test(p.text()));
  assert.deepEqual((await m.do("state")).entries.map((e) => [e.sites[0], e.username]), [[NEW.origin, "ada"]]);
  assert.equal(p.leaving(), false);
}));

test("(3) the person asks for the next one over a typed answer: only after a yes, and then nothing of it is left", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await turn();
  assert.equal(p.field("Password for this website").value, "placeholder-typed");
  p.press("Show");
  await p.sees("Leave this page?");
  p.press("Leave");
  await p.sees("shop.example.com");
  assert.equal([...p.document.querySelectorAll("input")].some((e) => e.value === "placeholder-typed"), false);
}));

test("(9) every refusal of the contract has a sentence of its own, and the heading names what is given away", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, []);
  await p.sees("No logins yet");
  const nothing = p.V.errorText({ code: "NOBODY_KNOWS" });
  for (const code of [...Object.keys(CODES).filter((c) => c !== "VAULT_LOCKED"), ...FRONT_CODES.filter((c) => c !== "SETUP_TOKEN" /* a new server is set up in the page */), "OFFLINE", "SERVER", "SIGNED_OUT", "OTHER_USER", "CHANGED", "MEMORY", "NEEDS_PASSWORD", "OLD_SERVER"]) assert.notEqual(p.V.errorText({ code }), nothing, code);
  for (const [n, asks, text] of [[1, { purpose: "human", fields: ["code"] }, "Fill in a one-time code on this website:"], [2, { purpose: "human" }, "Fill in on this website:"], [3, { fields: ["username"] }, "An agent wants to enter a user name on:"],
    [4, { purpose: "code", fields: ["code"] }, "An agent needs a one-time code for:"], [5, {}, "An agent wants to sign in to:"]]) {
    p.event("open", { page: "confirm", requestId: gate.wait(n, { ...NEW, ...asks }) });
    await p.sees(text);
  }
  assert.equal(p.has("Copy"), false);
}));

test("(10) the next account sees nothing of the former one: no names of workspaces, not even an answer that comes late, no search, no typed login", () => withPage(async ({ root, gate, mac: device, open }) => {
  await somebodyElse(root, device("theirs"));
  const m = device("one"), p = await open(m, [shop({ scopes: [{ kind: "workspace", id: "w1" }] })]);
  await p.sees("shop.example.com");
  p.row("shop.example.com");
  await p.sees("Webshop");
  await p.press("‹ Back");
  const search = p.document.querySelector("input[type=search]");
  search.value = "shop";
  search.dispatchEvent(new p.window.Event("input"));
  await m.vault.call("signIn", { username: "bob", password: OTHER });
  // The names of the next account are there, but the page does not have them yet.
  let go;
  const { call } = p.window.cbaseVault;
  m.answer = (_m, t) => (t === "/api/workspaces" ? { status: 200, json: [{ id: "w1", name: "Of the next one", projects: [] }] } : null);
  p.window.cbaseVault.call = async (action, args) => { const r = await call(action, args); if (action === "places") { assert.equal(r.ok, true); await new Promise((next) => { go = next; }); } return r; };
  // Not by the list: a typed answer to an agent shows places too.
  p.event("open", { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  p.document.querySelector("input[type=checkbox]").click();
  await p.sees("Allowed in");
  assert.ok(!p.text().includes("Webshop"), "the workspaces of the former account");
  await p.until(() => go);
  const late = go;
  // And back: what was asked for the other one is not shown to this one.
  await m.vault.call("signIn", { username: "ada", password: WORDS });
  m.answer = null;
  p.window.cbaseVault.call = call;
  await p.list();
  await p.sees("shop.example.com");
  assert.equal(p.document.querySelector("input[type=search]").value, "");
  p.row("shop.example.com");
  await p.sees("Webshop");
  late();
  for (let i = 0; i < 5; i++) await turn();
  assert.match(p.text(), /Webshop/);
  assert.ok(!p.text().includes("Of the next one"));
}));

test("(11) a typed login waits for its code: no button, no other request and no page closes over it unasked", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1, NEW, "code_needed") });
  await p.sees("new.example.com");
  assert.equal(p.leaving(), false);
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  assert.ok(p.leaving(), "a filled form would go");
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("The website asks for a one-time code");
  p.press("Close");
  await p.until(() => p.asked === 1);
  assert.equal(p.closed, 0);
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await p.sees("shop.example.com");
  p.press("Decline");
  await p.sees("Declined");
  assert.match(p.text(), /Leave it open if the login is to be saved\./);
  assert.deepEqual([p.closed, gate.declined], [0, [REQUEST(2)]]);
  // Somebody else answered in between.
  p.event("open", { page: "confirm", requestId: gate.wait(3) });
  await p.sees("shop.example.com");
  await m.vault.call("request", { userId: m.me, id: REQUEST(99) }); // in the main process nothing waits any more
  p.press("Decline");
  await p.until(() => p.has("Close") && !p.has("Decline"));
  assert.equal(p.closed, 0);
  p.event("open", { page: "sign-in", requestId: null });
  p.type({ "User name": "ada", Password: WORDS });
  p.press("Sign in");
  await p.sees("Leave it open if the login is to be saved.");
  assert.deepEqual([p.closed, p.asked], [0, 1], "with a login waiting nothing may even try to close");
  // The code comes, the login is saved, and with nothing left the window goes by itself.
  p.event("open", { page: "confirm", requestId: gate.wait(4, { ...NEW, purpose: "code", fields: ["code"] }) });
  await p.sees("An agent needs a one-time code for:");
  p.type({ "One-time code": "123456" });
  p.press("Sign in");
  await m.outcome(4);
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.closed === 1);
  assert.deepEqual((await m.do("state")).entries.map((e) => e.username).sort(), ["ada", "ada"]);
  assert.equal(p.leaving(), false);
}));

test("(11) a filled form that is declined does not ask; a login whose time ran out on the save screen is said to be gone", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [], { page: "confirm", requestId: gate.wait(1, NEW, "unknown") });
  await p.sees("new.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("Save this login?");
  p.press("Save in the vault");
  await p.sees("Open the vault");
  m.pass(10 * 60_000);
  await p.sees("Not saved");
  assert.match(p.text(), /What you typed is no longer there\./);
  assert.equal(p.leaving(), false);
  p.event("open", { page: "confirm", requestId: gate.wait(2, NEW) });
  await p.sees("An agent wants to sign in to:");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.press("Decline");
  await p.until(() => p.closed === 1);
  assert.equal(p.asked, 0);
}));

test("(12) a login can be saved while the next request waits for an answer: it goes to the bar, and the request it displaces too", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  m.answer = (_m, t) => (t.startsWith("/gw/vault/grants/") && !/approve$/.test(t) ? { status: 200, json: { id: "x", requestId: REQUEST(1), outcome: null } } : null);
  p.press("Sign in");
  await p.sees("Signing in…");
  // The next request is still on its way to the screen, then it stands there untouched.
  let go;
  const { answer } = m;
  m.answer = (method, t) => (t.includes(REQUEST(2)) ? new Promise((r) => { go = () => r(null); }) : t.startsWith("/gw/vault/grants/") ? null : answer(method, t));
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await p.until(() => go);
  await m.outcome(1);
  assert.match(p.notice(), /A login can be saved/);
  go();
  await p.sees("shop.example.com");
  assert.ok(p.has("Confirm") && p.has("Decline"), "the request has gone");
  assert.equal(p.sheet(), false);
  m.answer = null;
  p.press("Show");
  await p.sees("Open the vault");
  assert.match(p.document.getElementById("notices").textContent, /An agent waits for you/, "the agent is forgotten");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => !p.sheet() && p.text().includes("Saved"));
  p.press("Show");
  await p.sees("shop.example.com");
  assert.ok(p.has("Confirm"));
}));

test("(13) the user name that was chosen stands beside the password, and goes back with it", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop({ username: "" }), shop({ username: "ada-admin" })], { page: "confirm", requestId: gate.wait(1) });
  await p.sees("Which login?");
  const choose = (name) => [...p.document.querySelectorAll("label.row")].find((r) => r.textContent.includes(name)).querySelector("input").click();
  choose("no user name");
  p.press("Confirm");
  await p.sees("Your cbase password");
  assert.match(p.text(), /no user name/);
  p.press("Cancel");
  choose("ada-admin");
  p.press("Confirm");
  await p.sees("Your cbase password");
  assert.match(p.text(), /ada-admin/);
  assert.doesNotMatch(p.text(), /no user name/);
  p.type({ "Your cbase password, to open the vault": WORDS });
  p.press("Confirm");
  await p.until(() => gate.got.length === 1);
  assert.equal(gate.got[0].value.username, "ada-admin");
}));

test("(13) a stored password would go: asked, however sure the website is, and Do not save leaves it", () => withPage(async ({ gate, mac: device, open }) => {
  const e = shop(), m = device("one"), p = await open(m, [e], { page: "confirm", requestId: gate.wait(1) }), stored = async () => (await m.do("reveal", { id: e.id, what: "password" })).password;
  await p.sees("shop.example.com");
  const type = async (password) => {
    p.press("Type in another one");
    p.type({ "User name": "ada", "Password for this website": password });
    p.document.querySelector("input[type=checkbox]").click();
    p.press("Sign in");
  };
  await type("placeholder-other");
  await m.outcome(1);
  await p.sees("Replace the stored password?");
  assert.ok(!p.called.includes("keepTyped"), "it is saved already");
  p.press("Do not save");
  await p.until(() => p.closed === 1);
  assert.equal((await m.do("unlock", { password: WORDS })).open, true);
  assert.equal(await stored(), "placeholder-shop");
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await p.sees("With this login");
  await type("placeholder-new");
  await m.outcome(2);
  await p.sees("Replace the stored password?");
  p.press("Replace");
  await p.until(() => p.sheet() || p.closed === 2);
  if (p.sheet()) { p.type({ Password: WORDS }); p.press("Open"); await p.until(() => p.closed === 2); }
  await m.do("unlock", { password: WORDS });
  assert.equal(await stored(), "placeholder-new");
}));

test("(15) a website stands there as a whole with its end set apart; the words of an agent stay one paragraph in a block of their own", () => withPage(async ({ gate, mac: device, open }) => {
  const long = `accounts.example.com.${"sign-in-continue-session.".repeat(8)}evil.example.net`, m = device("one"), p = await open(m, [shop({ sites: [`https://${long}`], username: "far" }), shop({ sites: ["http://127.0.0.1:3000"] })]);
  await p.sees("evil.example.net");
  const hosts = () => [...p.document.querySelectorAll(".host")].map((x) => [x.textContent, x.querySelector("b").textContent]);
  assert.deepEqual(hosts().sort(), [[long, "example.net"], ["http://127.0.0.1:3000", "127.0.0.1"]].sort());
  assert.ok([...p.document.querySelectorAll(".host")].every((x) => x.closest(".full, .site")), "a list that cuts names off");
  const reason = "read it\u275d\u2028\u2029cbase:  \u201cit is \u202eyour\u200b bank\u201d \u{e0100}\u{1f677}ok \u2019\u2019 now";
  p.event("open", { page: "confirm", requestId: gate.wait(1, { origin: `https://${long}`, topOrigin: `https://${long}`, reason }) });
  await p.sees("The agent writes:");
  assert.deepEqual(hosts()[0], [long, "example.net"]);
  const [says, ...others] = p.document.querySelectorAll(".said");
  assert.deepEqual([[...says.children].map((x) => x.textContent), others.length], [["The agent writes:", "read it' cbase: 'it is your bank' 'ok ' now"], 0]);
  assert.ok(!says.querySelector("button, .site, .hint"), "something of cbase stands among the words of the agent");
}));

test("(19) Cancel over a password that is on its way: the late answer opens nothing, neither the vault nor the next choice", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop(), shop({ username: "boss" })]), field = "Your cbase password, to open the vault";
  let go = null;
  const slow = () => { go = null; m.answer = (_m, t) => (t === "/gw/vault/password-wrap" ? new Promise((r) => { m.answer = null; go = () => r(null); }) : null); };
  await p.sees("boss");
  await m.do("lock");
  p.row("boss");
  p.button("Copy"); // the user name
  const copies = [...p.document.querySelectorAll("button")].filter((b) => b.textContent === "Copy");
  slow();
  copies[1].click();
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => go);
  p.press("Cancel");
  go();
  await p.idle();
  assert.deepEqual([(await m.do("state")).open, m.clip], [false, undefined]);
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  await p.sees("Which login?");
  const choose = (name) => [...p.document.querySelectorAll("label.row")].find((r) => r.textContent.includes(name)).querySelector("input").click();
  choose("ada");
  p.press("Confirm");
  p.type({ [field]: WORDS });
  slow();
  p.press("Confirm");
  await p.until(() => go);
  p.press("Cancel");
  choose("boss");
  p.press("Confirm");
  go();
  await p.idle();
  assert.deepEqual([gate.got, p.field(field).value], [[], ""], "the late answer went on, or took the screen away");
  assert.match(p.text(), /boss/);
}));

test("(21) a login of the same name is kept for other places: the person reads that a second one is added, before it is", () => withPage(async ({ gate, mac: device, open }) => {
  const e = shop({ scopes: [{ kind: "project", id: "p2" }] }), m = device("one"), p = await open(m, [e], { page: "confirm", requestId: gate.wait(1) });
  await p.sees("The vault has no login for this website.");
  p.type({ "User name": "ada", "Password for this website": "placeholder-new" });
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("It stays as it is, and this one is added.");
  assert.equal(await count(m), 1);
  p.press("Save in the vault");
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => p.closed === 1);
  assert.deepEqual([await count(m), (await m.do("reveal", { id: e.id, what: "password" })).password], [2, "placeholder-shop"]);
}));

test("(21) one of the same name that is allowed nowhere, for its workspace was deleted: said so, in the list as well", () => withPage(async ({ gate, mac: device, open }) => {
  const e = shop({ scopes: [{ kind: "project", id: "p2" }] }), m = device("one");
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries?.map((x) => (x.id === e.id ? { ...x, scopes: [] } : x)) } : json);
  const p = await open(m, [e]);
  await p.until(() => p.document.querySelector("button.row"), "the list");
  p.document.querySelector("button.row").click();
  await p.sees("Nowhere");
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  await p.sees("The vault has no login for this website.");
  p.type({ "User name": "ada", "Password for this website": "placeholder-new" });
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("that is allowed nowhere. It stays as it is, and this one is added.");
}));

test("(32) a second step, a field too short, a certificate warning: what it means and what to do, with the number or the host if there is one", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()]), id = (await m.do("state")).entries[0].id;
  let n = 0;
  for (const [status, detail, text] of [
    ["second_step", undefined, "The website asks for a second step, such as an approval on your phone. Do that in the browser and press “Done”."],
    ["too_long", "20", "Nothing was filled in: the field takes only 20 characters."], ["too_long", "many", "Nothing was filled in: the field takes fewer characters."],
    ["certificate_warning", "bad.example.org", "a certificate warning for bad.example.org was clicked away in the agent’s browser. Close that browser and open it again, then try again."],
    ["certificate_warning", undefined, "Nothing was filled in: a certificate warning was clicked away in the agent’s browser."],
  ]) {
    const requestId = gate.wait(++n, {}, status, detail);
    p.event("open", { page: "confirm", requestId });
    await p.sees("An agent wants to sign in to:");
    await m.ask(requestId);
    await m.do("approve", { ...m.asked, entryId: id, password: WORDS });
    await m.outcome(n);
    await p.sees(text);
    assert.ok(p.text().includes("Not signed in"));
    if (status === "certificate_warning") assert.doesNotMatch(p.text(), /by hand|finish/i, "somebody is sent to type it into that browser");
  }
}));

test("(33) typed, and the website wants a second step: the question whether to save it says both, and saves only after a yes", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [], { page: "confirm", requestId: gate.wait(1, {}, "second_step") });
  await p.sees("shop.example.com");
  p.type({ "User name": "ada", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await m.outcome(1);
  await p.sees("Save this login?");
  assert.match(p.text(), /Nobody knows whether the website accepted the password/);
  assert.match(p.text(), /asks for a second step, such as an approval on your phone/);
  assert.ok(!p.called.includes("keepTyped"), "saved without a yes");
  await p.again("Save in the vault");
  await p.until(() => p.sheet() || p.closed === 1);
  if (p.sheet()) { p.type({ Password: WORDS }); p.press("Open"); await p.until(() => p.closed === 1); }
  assert.equal(await count(m), 1);
}));

test("(34) no form there, or somebody else is answering: said in a sentence of its own, and asked for again by a button", () => withPage(async ({ gate, mac: device, open }) => {
  gate.refuse = (what) => (what === "open" ? { code: "NO_FORM", status: "certificate_warning", detail: "bad.example.org" } : null);
  const m = device("one"), id = gate.wait(1), p = await open(m, [shop()], { page: "confirm", requestId: id });
  await p.sees("Not possible right now");
  assert.match(p.text(), /a certificate warning for bad\.example\.org was clicked away/);
  gate.refuse = (what) => (what === "open" ? { code: "BUSY" } : null);
  p.press("Try again");
  await p.sees("Somebody is answering this sign-in right now.");
  gate.refuse = null;
  p.press("Try again");
  await p.sees("An agent wants to sign in to:");
  gate.refuse = (what) => (what === "decline" ? { code: "BUSY" } : null);
  p.press("Decline");
  await p.sees("Somebody is answering this sign-in right now.");
  assert.deepEqual([p.closed, gate.declined], [0, []]);
  // Read for too long: the page was opened anew, and there is no form any more. The password stays where it was typed.
  gate.refuse = (what) => (what === "open" ? { code: "NO_FORM", status: "no_form" } : null);
  await p.again("Confirm");
  p.type({ "Your cbase password, to open the vault": WORDS });
  m.pass(90_000);
  p.press("Confirm");
  await p.sees("There is no sign-in form on the page any more.");
  assert.equal(p.field("Your cbase password, to open the vault").value, WORDS);
  gate.refuse = null;
  await p.again("Confirm");
  await p.sees("Signing in…");
  assert.equal(gate.got.length, 1);
}));

test("(35) what the website refused last time stands at the login only where the same is asked for again", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop({ totp: "JBSWY3DPEHPK3PXP" })]), id = (await m.do("state")).entries[0].id;
  const code = { purpose: "code", fields: ["code"] }, refuse = async (n, asks) => { await m.ask(gate.wait(n, asks, "rejected")); await m.do("approve", { ...m.asked, entryId: id, password: WORDS }); await m.outcome(n); };
  const screen = async (n, asks) => { p.event("open", { page: "confirm", requestId: gate.wait(n, asks) }); await p.sees("With this login"); return /refused (?:this password|the code) last time/.exec(p.text())?.[0] ?? null; };
  await refuse(1, code);
  assert.deepEqual([await screen(2, code), await screen(3, {})], ["refused the code last time", null]);
  await refuse(4, {});
  assert.deepEqual([await screen(5, {}), await screen(6, code)], ["refused this password last time", null]);
}));

test("(36) typed without the user name the website asks for: the window asks for it, and nothing goes out", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [], { page: "confirm", requestId: gate.wait(1, NEW) });
  await p.sees("new.example.com");
  p.type({ "Password for this website": "placeholder-typed" });
  p.press("Sign in");
  await p.sees("The website asks for a user name.");
  assert.deepEqual([gate.got, p.field("Password for this website").value], [[], "placeholder-typed"]);
  p.type({ "User name": "ada" });
  await p.again("Sign in");
  await p.sees("Signing in…");
  assert.deepEqual(gate.got.map((x) => x.value), [{ username: "ada", password: "placeholder-typed" }]);
}));
