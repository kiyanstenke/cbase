// The vault behind the chip in the native browser: client/vault/forms.js over the real gateway, and its page in a DOM (vault-page-bench.mjs). What the page of the website is, says the
// job; here `put` writes down what would have gone into it.
//
// The promises and what breaks them (each seen red):
//  (1) one click, one confirmation: the vault is opened anew each time and shut after it. Sabotages: `v.lock("person")` out of formFill; `v.lock("used")` out.
//  (2) only a login that belongs to the website and the place the main process measured, by what is written in the ciphertext. Sabotages: `e.sites.includes(origin)` out; `candidates(job).includes(e)` out.
//  (3) what goes in is what the form has fields for, and nothing of it ever reaches the window. Sabotages: `password` also at the first step; the values in formFill's answer.
//  (4) the job on the screen and no other. Sabotage: `mine(form)` after the opening out.
//  (5) the screen names website and user name before it asks, says why nothing went in, and closes when it is done. Sabotages: MOVED out of errorText; `V.finish` out of `ended`.
//  (6) a click on the chip never makes the window forget an agent that waits there, nor a typed login that waits for its yes. Sabotages: the notice out of `open` in page.js; `call("close")` for V.finish at the end
//      of a filling and at its Cancel; `!V.holding` out of `wanted`.
import assert from "node:assert/strict";
import test from "node:test";
import { bench, claims, NEW, ready, shop, SHOP, WORDS } from "./vault-bench.mjs";
import { withPage } from "./vault-page-bench.mjs";

const SEED = "placeholderplaceholderplaceholder".replace(/[^a-z2-7]/g, "a").toUpperCase();
/** A Mac whose browser waits with a form. `job(more)`: another click. */
function clicked(device, name = "one", more = {}) {
  const at = { now: null, put: [], answer: { code: null }, n: 0 };
  const m = device(name, { job: () => at.now, ...more });
  at.job = (change = {}) => { at.now = { id: `job-${++at.n}`, kind: "login", origin: SHOP, projectId: "p1", workspaceId: "w1", name: null, put: async (values) => { at.put.push(values); return at.answer; }, ...change }; return at.now; };
  return { m, at };
}

test("(1)(3) a click fills once: the vault is asked each time, is shut after it, and the window hears nothing of the value", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop();
  await m.do("save", e);
  await m.no("FORM_GONE", "formAsk");
  at.job({ name: "ada" });
  const { form } = await m.do("formAsk");
  assert.deepEqual({ ...form, candidates: form.candidates.map(({ id, username }) => ({ id, username })) }, { id: "job-1", kind: "login", name: "ada", site: { origin: SHOP, host: "shop.example.com", readable: null, unprotected: false }, chosen: e.id, candidates: [{ id: e.id, username: "ada" }] });
  const fill = { form: "job-1", entryId: e.id, username: "ada" };
  await m.no("PROOF", "formFill", { ...fill, password: "wrong words entirely here" });
  assert.deepEqual(at.put, []);
  const r = await m.do("formFill", { ...fill, password: WORDS });
  assert.deepEqual(at.put, [{ username: "ada", password: "placeholder-shop" }]);
  assert.ok(!JSON.stringify([r, m.events]).includes("placeholder-shop"), "the value came back to the window");
  await m.no("LOCKED", "reveal", { id: e.id, what: "password" });
  assert.equal((await m.call("formFill", { ...fill, password: null })).ok, false, "a second time without a question");
  assert.equal(at.put.length, 1);
}));

test("(1) with Touch ID the prompt names website and user name, and a cancelled one puts nothing in", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop();
  await m.do("save", e);
  await m.do("enrol");
  at.job();
  m.touch.reasons.length = 0;
  const fill = { form: "job-1", entryId: e.id, username: "ada" };
  await m.do("formFill", fill);
  assert.deepEqual(m.touch.reasons, ["fill in ada at shop.example.com"]);
  await m.do("unlock", { password: WORDS });
  m.touch.answer = "cancelled";
  await m.no("CANCELLED", "formFill", fill);
  await m.no("LOCKED", "reveal", { id: e.id, what: "password" });
  assert.deepEqual([m.touch.reasons.length, at.put.length], [2, 1], "an open vault is no answer to a new click");
}));

test("(2) another website, another place, another name than on the row: nothing goes in, whatever the server says about the login", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop(), far = shop({ sites: ["https://other.example.com"], username: "eve" }), there = shop({ username: "tom", scopes: [{ kind: "project", id: "p2" }] });
  for (const x of [e, far, there]) await m.do("save", x);
  at.job();
  assert.deepEqual((await m.do("formAsk")).form.candidates.map((c) => c.username), ["ada"]);
  const fill = (x, username = x.username) => ({ form: "job-1", entryId: x.id, username, password: WORDS });
  await m.no("OTHER_SITE", "formFill", fill(far));
  await m.no("ENTRY", "formFill", fill(there));
  await m.no("ENTRY", "formFill", fill(e, "somebody"));
  // The server moves the login of another website here: the ciphertext knows better.
  m.change = claims(far.id, { sites: [SHOP] });
  await m.do("state");
  await m.do("formAsk");
  const r = await m.call("formFill", fill(far));
  assert.equal(r.ok, false);
  assert.deepEqual(at.put, []);
}));

test("(3) the first step of two gets the name alone, a form for a code the code alone, and a login with a code all three", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ totp: SEED }), plain = shop({ username: "bob" });
  for (const x of [e, plain]) await m.do("save", x);
  const fill = async (kind, x = e) => { const { id } = at.job({ kind }); await m.do("formFill", { form: id, entryId: x.id, username: x.username, password: WORDS }); return at.put.at(-1); };
  assert.deepEqual(await fill("username"), { username: "ada" });
  const code = await fill("code");
  assert.deepEqual(Object.keys(code), ["code"]);
  assert.match(code.code, /^\d{6}$/);
  assert.deepEqual(await fill("login"), { username: "ada", password: "placeholder-shop", code: code.code });
  at.job({ kind: "code" });
  assert.deepEqual((await m.do("formAsk")).form.candidates.map((c) => c.username), ["ada"], "a login without a code answers for one");
}));

test("(4) another click while the vault is being opened: the first one gets nothing", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop();
  await m.do("save", e);
  await m.do("enrol");
  const first = at.job();
  let finger;
  m.touch.answer = new Promise((r) => { finger = r; });
  const asked = m.call("formFill", { form: first.id, entryId: e.id, username: "ada" });
  while (!m.touch.reasons.at(-1)?.startsWith("fill in")) await new Promise((r) => { setImmediate(r); });
  const second = at.job({ origin: "https://evil.example.net" });
  finger("ok");
  assert.equal((await asked).code, "FORM_GONE");
  await m.no("FORM_GONE", "formFill", { form: first.id, entryId: e.id, username: "ada", password: WORDS });
  await m.no("OTHER_SITE", "formFill", { form: second.id, entryId: e.id, username: "ada", password: WORDS });
  assert.deepEqual(at.put, []);
}));

const PAGE = { page: "fill", requestId: null };
test("(5) the page: one login is asked for at once, several first; it closes when it is done and says what went wrong", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  at.job({ name: "ada" });
  const p = await open(m, [shop(), shop({ username: "bob", password: "placeholder-bob" })], PAGE);
  await p.sees("Fill in on this website:");
  assert.match(p.text(), /shop\.example\.com ?ada/);
  const password = "Your cbase password, to open the vault";
  p.type({ [password]: "not the one at all" });
  p.press("Fill in");
  await p.until(() => p.text().includes("The password is wrong."), "the wrong password is not said");
  assert.deepEqual([at.put, p.closed], [[], 0]);
  p.type({ [password]: WORDS });
  await p.again("Fill in");
  await p.until(() => p.closed === 1, "it stays open");
  assert.deepEqual(at.put, [{ username: "ada", password: "placeholder-shop" }]);

  at.job();
  p.event("open", PAGE);
  await p.sees("Which login?");
  p.row("bob");
  await p.sees("Fill in on this website:");
  at.answer = { code: "MOVED" };
  p.type({ [password]: WORDS });
  await p.again("Fill in");
  await p.sees("Nothing was filled in");
  assert.match(p.text(), /The page has changed in the meantime/);
  assert.deepEqual([at.put.at(-1), p.closed], [{ username: "bob", password: "placeholder-bob" }, 1]);
  p.press("Close");
  await p.until(() => p.closed === 2, "Close does nothing");

  at.job({ origin: "https://nobody.example.com" });
  p.event("open", PAGE);
  await p.sees("The vault has no login for this website.");
}));

test("(5) the page takes no screen away on which somebody is typing, and with Touch ID it asks by itself", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  const p = await open(m, [shop()]);
  await p.sees("shop.example.com");
  await m.do("enrol");
  p.press("Add");
  p.type({ Website: "new.example.com" });
  at.job();
  p.event("open", PAGE);
  await p.idle();
  assert.match(p.notice(), /A form in the browser waits for a login/);
  assert.equal(p.field("Website").value, "new.example.com");
  assert.deepEqual(at.put, []);
}));

const AGENT = /An agent waits for you/, ASKED = "Your cbase password, to open the vault";
test("(6) an unanswered sign-in of an agent goes onto the bar when the chip takes the screen, and the window stays for it afterwards", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, at } = clicked(device), id = gate.wait(1), p = await open(m, [shop()], { page: "confirm", requestId: id });
  const show = async () => { p.press("Show"); await p.sees("An agent wants to sign in to:"); assert.equal(p.notice(), ""); };
  await p.sees("An agent wants to sign in to:");
  at.job();
  p.event("open", PAGE);
  await p.sees("Fill in on this website:");
  assert.match(p.notice(), AGENT);
  p.type({ [ASKED]: WORDS });
  p.press("Fill in");
  await p.sees("Filled in");
  assert.deepEqual([at.put.length, p.closed], [1, 0]);
  assert.match(p.notice(), AGENT);
  await show();

  // Cancelled: the same.
  at.job();
  p.event("open", PAGE);
  await p.sees("Fill in on this website:");
  p.press("Cancel");
  await p.sees("Nothing was filled in");
  assert.equal(p.closed, 0);
  await show();

  // "Save this login?" takes the screen by the same kind of click.
  at.job({ offer: { username: "eve", password: "placeholder-typed" } });
  p.event("open", { page: "keep", requestId: null });
  await p.sees("Save this login?");
  assert.match(p.notice(), AGENT);
  p.press("Do not save");
  await p.sees("Not saved");
  assert.equal(p.closed, 0);
  await show();
  assert.deepEqual([gate.got, gate.declined], [[], []], "answered by nobody");
}));

test("(6) an agent that asks while the page is being filled in: the window does not close over it", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, at } = clicked(device);
  let filled;
  at.job({ put: () => new Promise((r) => { filled = r; }) });
  const p = await open(m, [shop()], PAGE);
  await p.sees("Fill in on this website:");
  p.type({ [ASKED]: WORDS });
  p.press("Fill in");
  await p.until(() => filled);
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  assert.match(p.notice(), AGENT);
  filled({ code: null });
  await p.sees("Filled in");
  assert.equal(p.closed, 0);
  assert.match(p.notice(), AGENT);
  // The session is over, and the person does not sign in for it.
  at.job();
  p.event("open", PAGE);
  await p.sees("Fill in on this website:");
  p.type({ [ASKED]: WORDS });
  m.signOut();
  p.press("Fill in");
  await p.sees("Sign in as ada to go on.");
  p.press("Cancel");
  await p.sees("Nothing was filled in");
  assert.equal(p.closed, 0);
  assert.match(p.notice(), AGENT);
}));

test("(6) what was typed for an agent waits for its yes: the next click on the chip does not take that question away", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, at } = clicked(device), p = await open(m, [shop(), shop({ username: "bob" })], { page: "confirm", requestId: gate.wait(1, NEW, "second_step") });
  await p.sees("new.example.com");
  p.type({ "User name": "eve", "Password for this website": "placeholder-typed" });
  p.document.querySelector("input[type=checkbox]").click();
  p.press("Sign in");
  await p.sees("Signing in");
  at.job();
  p.event("open", PAGE);
  await p.sees("Which login?");
  // The website wants a second step: nobody knows, so the person is asked.
  await m.outcome(1);
  await p.sees("Save this login?");
  at.job();
  p.event("open", PAGE);
  await p.idle();
  assert.match(p.text(), /Save this login\?/);
  assert.match(p.notice(), /A form in the browser waits for a login/);
}));
