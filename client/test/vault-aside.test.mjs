// The passwords that stand beside the logins, and the page "keep": client/vault/aside.js, forms.js and vault.js over the real gateway, and the window's own scripts in a DOM (vault-page-bench.mjs).
//
// The promises and what breaks them (each seen red):
//  (1) a suggested password stands in the vault before it is in the page, and goes again when it never got there; one that a field refused stays, because the person is told to copy it. Sabotages: `job.put` before
//      `aside.put`; the `drop` after a refusal out; `REFUSED_THERE` dropped as well.
//  (2) what a person typed becomes a login after one question, or the new password of the one there is; the same password writes nothing. Sabotage: `had === mine.password` out; `job.offer` kept after it was handed over.
//      Where the form named nobody the person says whose it is, with one login there as with several: only without any it is saved without a name, and the screen says so. Sabotages: `kind === "login"` as a
//      login of its own in offerOf; the names only from two on in offerOf; the hint for one without a name out.
//  (3) every password that is replaced through an offer is set aside before, bound to its login, also for what was typed for an agent, and only if it was really replaced. Sabotages: the `former` line out of
//      keepTyped; its `drop` after a refused write out.
//  (4) a suggested one that became a login is no longer open. Sabotages: `aside.used` out of `settle`; its `try` out.
//  (5) a new key takes them all along, and one nobody can open does not stand in its way. Sabotages: `aside` out of the body of rotate; `lost` never dropped.
//  (6) a server of before: nothing of it is sent, and replacing works as it did. Sabotage: `aside.supported()` out of keepTyped.
//  (7) the answer of the server is checked like any other. Sabotage: asideView for a former one without a login.
//  (8) the window: whose password, where allowed, the list of the suggested ones, the former one at its login. Sabotages: `picker` auto-saved; `V.dirty` out of the question whose it is.
//      Also what a page left of a suggested password, and where that one is. Sabotages: `r.typed` out of page-fill.js; its sentence about the vault out.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { vaultView } from "../vault/answers.js";
import { bench, everywhere, isPut, ready, shop, SHOP, WORDS } from "./vault-bench.mjs";
import { withPage } from "./vault-page-bench.mjs";

const TYPED = "placeholder-typed";
/** A Mac whose browser has something for the vault. */
function clicked(device, name = "one") {
  const at = { now: null, put: [], asideThen: null, answer: { code: null }, n: 0 };
  const m = device(name, { job: () => at.now });
  const base = { origin: SHOP, projectId: "p1", workspaceId: "w1" };
  /** A click on "Suggest a password", and on "Save". */
  at.suggest = (more = {}) => (at.now = { ...base, id: `job-${++at.n}`, page: "fill", kind: "new", name: "eve", limits: { min: null, max: null }, put: async (values) => { at.asideThen = m.sent.filter((r) => /aside/.test(r.target)).length; at.put.push(values); return at.answer; }, ...more });
  at.keep = (offer = {}, more = {}) => (at.now = { ...base, id: `job-${++at.n}`, page: "keep", kind: "login", offer: { username: "eve", password: TYPED, ...offer }, ...more });
  return { m, at };
}
const stands = async (m, kind) => (await m.do("state")).aside.filter((a) => a.kind === kind);
/** As the page does it: the offer, then the yes to what it says. */
const names = async (m, { requestId }, username) => (await m.do("offerName", { requestId, username })).offer;
/** `whose`: what the person says where the form named nobody. */
const saves = async (m, more = {}, whose = null) => { const asked = await m.do("offerAsk"), { scopes } = asked, offer = whose === null ? asked.offer : await names(m, asked.offer, whose); return m.do("keepTyped", { requestId: offer.requestId, scopes, replaces: offer.replaces, elsewhere: offer.elsewhere, ...more }); };
const passwordOf = async (m, id) => (await m.do("reveal", { id, what: "password" })).password;
/** A gateway of before: it neither tells of what is set aside nor takes it. */
const before = (m) => { m.change = (method, target, json) => { if (method === "GET" && target === "/gw/vault" && json) { const { aside: _a, never: _n, ...rest } = json; return rest; } return json; }; };

test("(1) a suggested password is in the vault before it goes into the page, under the name of the form, and the vault is shut again", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const { id } = at.suggest();
  assert.deepEqual((await m.do("formAsk")).form.candidates, []);
  await m.do("formSuggest", { form: id, password: WORDS });
  const [{ fresh }] = at.put;
  assert.match(fresh, /^[A-Za-z0-9-]{20}$/);
  assert.equal(at.asideThen, 1, "it went into the page first");
  const [a] = await stands(m, "new");
  assert.deepEqual([a.origin, a.username, a.entryId], [SHOP, "eve", null]);
  await m.no("LOCKED", "asideReveal", { id: a.id });
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("asideReveal", { id: a.id })).password, fresh);
  assert.ok(!JSON.stringify(m.sent).includes(fresh), "the server read it");
  assert.ok(!JSON.stringify(m.events).includes(fresh));
}));

test("(1) one that never got into the page is not left behind; one that may be there is; without a place for it nothing is typed", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  at.answer = { code: "MOVED", typed: false };
  await m.no("MOVED", "formSuggest", { form: at.suggest().id, password: WORDS });
  assert.deepEqual(await stands(m, "new"), []);
  at.answer = { code: "MOVED", typed: true };
  await m.no("MOVED", "formSuggest", { form: at.suggest().id, password: WORDS });
  assert.equal((await stands(m, "new")).length, 1);
  for (const typed of [false, true]) { at.answer = { code: "REFUSED_THERE", typed }; const r = await m.call("formSuggest", { form: at.suggest().id, password: WORDS }); assert.deepEqual([r.code, r.typed, r.kept], ["REFUSED_THERE", typed, true]); }
  const n = at.put.length, before = (await stands(m, "new")).length;
  assert.equal(before, 3, "somebody is told to copy what is no longer there");
  m.answer = (method, target) => (/aside/.test(target) ? { status: 409, json: { code: "FULL", error: "full" } } : null);
  await m.no("ASIDE_FULL", "formSuggest", { form: at.suggest().id, password: WORDS });
  m.answer = (method, target) => (/aside/.test(target) ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "formSuggest", { form: at.suggest().id, password: WORDS });
  m.answer = null;
  // The answer is lost and it stands there all the same.
  m.lose = (method, target) => method === "PUT" && /aside/.test(target);
  at.answer = { code: null };
  await m.do("formSuggest", { form: at.suggest().id, password: WORDS });
  m.lose = null;
  assert.equal(at.put.length, n + 1, "typed although nobody keeps it");
  assert.equal((await stands(m, "new")).length, before + 1);
}));

test("(2) what was typed becomes a login for this place; the offer is there once, and holds the password for the vault alone", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const job = at.keep(), asked = await m.do("offerAsk");
  assert.deepEqual(asked.offer, { requestId: job.id, kind: "login", sure: true, username: "eve", site: asked.offer.site, names: [], replaces: null, elsewhere: null });
  assert.deepEqual(asked.scopes, [{ kind: "project", id: "p1" }]);
  assert.ok(!JSON.stringify(asked).includes(TYPED));
  assert.equal(job.offer, null, "it stays in the browser's hands as well");
  await m.no("TYPED_GONE", "offerAsk");
  const r = await m.do("keepTyped", { requestId: job.id, scopes: asked.scopes });
  const [e] = r.state.entries;
  assert.deepEqual([e.sites, e.username, e.scopes.map(({ kind, id }) => [kind, id])], [[SHOP], "eve", [["project", "p1"]]]);
  assert.equal(await passwordOf(m, e.id), TYPED);
  assert.deepEqual(r.state.aside, []);
}));

test("(2)(3) the login that is there gets the password, and what it had stands beside it for a while; the same password writes nothing", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ username: "eve" });
  await m.do("save", e);
  at.keep();
  const { offer } = await m.do("offerAsk");
  assert.equal(offer.replaces, e.id);
  await m.no("REPLACES", "keepTyped", { requestId: offer.requestId, scopes: everywhere });
  const from = m.sent.length, r = await m.do("keepTyped", { requestId: offer.requestId, scopes: null, replaces: e.id });
  assert.deepEqual(m.sent.slice(from).filter((x) => x.method === "PUT").map((x) => /aside/.test(x.target)), [true, false], "replaced before the old one was safe");
  assert.equal(await passwordOf(m, e.id), TYPED);
  const [former] = r.state.aside;
  assert.deepEqual([former.kind, former.entryId, former.origin, (await m.do("asideReveal", { id: former.id })).password], ["former", e.id, SHOP, "placeholder-shop"]);
  // Once more the same: nothing to write, nothing set aside.
  at.keep();
  const n = m.sent.length, again = await saves(m);
  assert.equal(again.nothing, true);
  assert.deepEqual(m.sent.slice(n).filter((x) => x.method !== "GET"), []);
}));

test("(3) also for what was typed for an agent, and not when the write is refused; after a lost answer it is set aside once", () => bench(async ({ mac, gate }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ username: "eve" });
  await m.do("save", e);
  await m.ask(gate.wait(1));
  await m.do("approveTyped", { ...m.asked, username: "eve", password: TYPED, keep: true });
  const { offer } = await m.outcome(1);
  await m.do("unlock", { password: WORDS });
  const refused = (status, json) => { let left = 1; m.answer = (method, target) => (isPut(method, target) && left-- > 0 ? { status, json } : null); };
  refused(400, { code: "TOO_LARGE", error: "x" });
  await m.no("TOO_LARGE", "keepTyped", { requestId: offer.requestId, scopes: everywhere, replaces: e.id });
  assert.deepEqual(await stands(m, "former"), [], "nothing was replaced");
  refused(0, null);
  await m.no("OFFLINE", "keepTyped", { requestId: offer.requestId, scopes: everywhere, replaces: e.id });
  m.answer = null;
  await m.do("keepTyped", { requestId: offer.requestId, scopes: everywhere, replaces: e.id });
  assert.equal((await stands(m, "former")).length, 1);
  assert.equal(await passwordOf(m, e.id), TYPED);
  assert.equal(at.now, null);
}));

test("(4) the suggested one becomes the login's password and is no longer open; by hand out of the list as well; discarded it is gone", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ username: "eve" });
  await m.do("save", e);
  await m.do("formSuggest", { form: at.suggest().id, password: WORDS });
  await m.do("unlock", { password: WORDS });
  const { fresh } = at.put[0];
  // The form for a new password named nobody: the person says whose it is.
  at.keep({ username: "", password: fresh }, { kind: "new" });
  const r = await saves(m, {}, "eve");
  assert.deepEqual([r.id, r.state.aside.map((a) => a.kind)], [e.id, ["former"]]);
  assert.equal(await passwordOf(m, e.id), fresh);

  for (let i = 0; i < 2; i++) { await m.do("formSuggest", { form: at.suggest().id, password: WORDS }); await m.do("unlock", { password: WORDS }); }
  const [one, two] = await stands(m, "new"), { password } = await m.do("asideReveal", { id: one.id }), { offer } = await m.do("asideUse", { id: one.id });
  assert.deepEqual([offer.requestId, offer.kind, offer.sure, offer.username, offer.replaces], [one.id, "aside", false, "eve", e.id]);
  await m.do("keepTyped", { requestId: one.id, scopes: everywhere, replaces: e.id });
  assert.equal(await passwordOf(m, e.id), password);
  assert.deepEqual((await stands(m, "new")).map((a) => a.id), [two.id]);
  await m.do("asideCopy", { id: two.id });
  assert.match(m.clip, /^[A-Za-z0-9-]{20}$/);
  assert.deepEqual((await m.do("asideDrop", { id: two.id })).aside.map((a) => a.kind), ["former", "former"]);
  await m.do("asideDrop", { id: two.id }); // gone is gone, whoever did it
}));

test("(4) locked right after the login was written: it is saved, and says so; the suggested one stays in its list", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  await m.do("formSuggest", { form: at.suggest().id, password: WORDS });
  await m.do("unlock", { password: WORDS });
  at.keep({ password: at.put[0].fresh }, { kind: "new" });
  m.after = (method, target) => { if (isPut(method, target)) m.vault.lock("screen"); };
  const r = await saves(m);
  assert.deepEqual([r.state.entries.length, r.state.open, r.state.aside.map((a) => a.kind)], [1, false, ["new"]]);
}));

test("(4) a form that names nobody, with several logins there: the names are asked about", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const [a, b] = [shop({ username: "ada" }), shop({ username: "bob" })];
  for (const x of [a, b]) await m.do("save", x);
  at.keep({ username: "" }, { kind: "new" });
  const { offer } = await m.do("offerAsk");
  assert.deepEqual([offer.username, offer.names.sort(), offer.replaces], ["", ["ada", "bob"], null]);
  const named = (await m.do("offerName", { requestId: offer.requestId, username: "bob" })).offer;
  assert.deepEqual([named.username, named.names, named.replaces], ["bob", [], b.id]);
  assert.deepEqual([(await names(m, offer, "eve")).replaces, (await names(m, offer, "ada")).replaces], [null, a.id]);
  // At a sign-in the same: a website that remembers who was there asks for the password alone.
  at.keep({ username: "" });
  assert.deepEqual((await m.do("offerAsk")).offer.names.sort(), ["ada", "bob"]);
}));

test("(2) a sign-in that asked for the password alone: the login there is, once the person has said so, and nothing is written when it has this password; without any it is saved without a name", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ username: "bob", password: TYPED });
  await m.do("save", e);
  at.keep({ username: "" });
  const { offer: asked, scopes } = await m.do("offerAsk");
  assert.deepEqual([asked.username, asked.replaces, asked.names], ["", null, ["bob"]], "nobody is guessed");
  const offer = await names(m, asked, "bob");
  assert.equal(offer.replaces, e.id);
  const n = m.sent.length, r = await m.do("keepTyped", { requestId: offer.requestId, scopes, replaces: offer.replaces });
  assert.deepEqual([r.nothing, r.state.entries.map((x) => x.username), m.sent.slice(n).filter((x) => x.method !== "GET")], [true, ["bob"], []], "a second login beside the one that is right");
  at.keep({ username: "", password: "placeholder-later" });
  await saves(m, {}, "bob");
  assert.equal(await passwordOf(m, e.id), "placeholder-later");
  at.keep({ username: "" }, { origin: "https://new.example.com" });
  const none = await m.do("offerAsk");
  assert.deepEqual([none.offer.username, none.offer.names, none.offer.replaces], ["", [], null]);
  const s = await m.do("keepTyped", { requestId: none.offer.requestId, scopes: none.scopes });
  assert.deepEqual(s.state.entries.map((x) => x.username).sort(), ["", "bob"]);
}));

test("(5) a new key for the vault takes all of them along; one that cannot be opened is left behind and does not stand in the way", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  await ready(m);
  const e = shop({ username: "eve" });
  await m.do("save", e);
  at.keep();
  await saves(m);
  await m.do("formSuggest", { form: at.suggest().id, password: WORDS });
  await m.do("unlock", { password: WORDS });
  const broken = crypto.randomUUID(), { keyGen } = (await m.request("GET", "/gw/vault")).json;
  const headers = m.sent.find((r) => /aside/.test(r.target)).headers;
  assert.equal((await m.request("PUT", `/gw/vault/aside/${broken}`, { kind: "new", entryId: null, origin: SHOP, username: "eve", keyGen, cipher: `v1.${"A".repeat(400)}` }, headers)).status, 200);
  assert.equal((await m.do("state")).aside.length, 3);
  const s = await m.do("rotate", { password: WORDS });
  assert.deepEqual(s.aside.map((a) => a.kind).sort(), ["former", "new"]);
  const read = Object.fromEntries(await Promise.all(s.aside.map(async (a) => [a.kind, (await m.do("asideReveal", { id: a.id })).password])));
  assert.deepEqual(read, { former: "placeholder-shop", new: at.put[0].fresh });
}));

test("(6) an older server: no suggestion, nothing set aside is sent, and replacing works as it did", () => bench(async ({ mac }) => {
  const { m, at } = clicked(mac);
  before(m);
  await ready(m);
  assert.equal((await m.do("state")).aside, null);
  const e = shop({ username: "eve" });
  await m.do("save", e);
  await m.no("FORM_GONE", "formSuggest", { form: at.suggest().id, password: WORDS });
  assert.deepEqual(at.put, []);
  await m.do("unlock", { password: WORDS });
  at.keep();
  await saves(m);
  assert.equal(await passwordOf(m, e.id), TYPED);
  await m.do("rotate", { password: WORDS });
  assert.ok(!m.sent.some((r) => /aside/.test(r.target) || Object.hasOwn(r.body ?? {}, "aside")));
}));

test("(7) an answer about them in another form is no answer", () => {
  const id = crypto.randomUUID(), row = { id, kind: "new", entryId: null, origin: SHOP, username: "eve", keyGen: 1, cipher: "v1.placeholder", createdAt: 1, until: 2 };
  const view = (aside) => vaultView({ exists: true, userId: "u1", needsNewPassword: false, standing: { key: "none" }, oldClients: [], epoch: id, keyGen: 1, revision: 1, password: { state: "none" }, wraps: [], entries: [], never: [], ...(aside === undefined ? {} : { aside }) });
  assert.deepEqual([view(undefined).aside, view(undefined).placesByState, view([]).placesByState], [null, false, true]);
  assert.deepEqual(view([{ ...row, extra: "x" }]).aside, [row]);
  for (const wrong of [{ kind: "other" }, { kind: "former" }, { entryId: "x" }, { origin: "shop" }, { username: 1 }, { keyGen: -1 }, { cipher: "x" }, { cipher: `v1.${"A".repeat(9_000)}` }, { createdAt: "1" }, { until: null }, { id: "x" }]) assert.equal(view([{ ...row, ...wrong }]), null, JSON.stringify(wrong));
  for (const wrong of [{}, "x", [row, row], [null], Array.from({ length: 101 }, () => ({ ...row, id: crypto.randomUUID() }))]) assert.equal(view(wrong), null);
});

const PAGE = { page: "keep", requestId: null };

test("(8) the page: website, name and place are read before it is saved, the place it came from is ticked, and it closes when it is done", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  at.keep();
  const p = await open(m, [], PAGE);
  await p.sees("Save this login?");
  await p.sees("Storefront");
  assert.match(p.text(), /shop\.example\.com ?eve/);
  assert.equal(m.sent.filter((r) => isPut(r.method, r.target)).length, 0, "saved before anybody said yes");
  assert.equal(p.leaving(), true, "the only place where it still is");
  p.press("Save in the vault");
  await p.until(() => p.closed === 1, "it stays open");
  const s = await m.do("state");
  assert.deepEqual(s.entries.map((e) => [e.username, e.scopes.map(({ kind, id }) => `${kind} ${id}`)]), [["eve", ["project p1"]]]);

  at.keep({ password: "placeholder-later" });
  p.event("open", PAGE);
  await p.sees("Replace the stored password?");
  await p.sees("The one it had is kept for 30 days.");
  p.press("Do not save");
  await p.until(() => p.closed === 2, "it stays open");
  assert.equal(await passwordOf(m, s.entries[0].id), TYPED);
}));

test("(8) whose password it is, asked when the form did not say; the former one stands at its login", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  at.keep({ username: "", password: "placeholder-new" }, { kind: "new" });
  const p = await open(m, [shop(), shop({ username: "bob", password: "placeholder-bob" })], PAGE);
  await p.sees("Whose new password is it?");
  assert.equal(p.leaving(), true);
  p.row("bob");
  await p.sees("Replace the stored password?");
  p.press("Replace");
  await p.until(() => p.closed === 1, "it stays open");
  await p.list();
  p.row("bob");
  await p.sees("Former password, kept until");
  const former = [...p.document.querySelectorAll(".row")].find((r) => r.textContent.includes("Former password"));
  former.querySelector("button").click();
  await p.until(() => former.textContent.includes("placeholder-bob"), "the former one is not shown");
  await m.do("lock");
  await p.until(() => !former.textContent.includes("placeholder-bob"), "it stays on the screen of a shut vault");
}));

test("(8) a sign-in without a name: whose password it is, also with one login there, or that it is saved without a name", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  at.keep({ username: "" });
  const p = await open(m, [shop(), shop({ username: "bob", password: "placeholder-bob" }), shop({ username: "tom", sites: ["https://one.example.com"] })], PAGE);
  await p.sees("Whose password is it?");
  p.row("bob");
  await p.sees("The vault already has a login with this user name. It gets the new password.");
  p.press("Do not save");
  await p.until(() => p.closed === 1, "it stays open");
  at.keep({ username: "" }, { origin: "https://one.example.com" });
  p.event("open", PAGE);
  await p.sees("Whose password is it?");
  assert.match(p.text(), /one\.example\.com ?tom/);
  p.type({ "User name": "zoe" });
  p.press("Continue");
  await p.sees("Save this login?");
  assert.doesNotMatch(p.text(), /with this user name/);
  p.press("Do not save");
  await p.until(() => p.closed === 2, "it stays open");
  at.keep({ username: "" }, { origin: "https://new.example.com" });
  p.event("open", PAGE);
  await p.sees("The form named no user name, so this login has none.");
}));

test("(8) a field that did not take the suggested password: what stands in the page is said, and where the password is", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device), p = await open(m, []);
  const said = async (answer) => { at.answer = answer; at.suggest(); p.event("open", { page: "fill", requestId: null }); await p.sees("A new password for this website:"); p.type({ "Your cbase password, to open the vault": WORDS }); await p.again("Suggest"); await p.sees("filled in"); return p.text(); };
  const where = /The new password is in the vault: Logins, More, “Suggested, not confirmed”\./;
  const partly = await said({ code: "REFUSED_THERE", typed: true });
  assert.match(partly, /Not everything was filled in/);
  assert.match(partly, where);
  const unknown = await said({ code: "MOVED", typed: true });
  assert.match(unknown, /Look at the form before you send it/);
  assert.doesNotMatch(unknown, /othing was filled in/);
  assert.match(unknown, where);
  const never = await said({ code: "MOVED", typed: false });
  assert.match(never, /Nothing was filled in/);
  assert.doesNotMatch(never, where);
}));

test("(8) under More: the suggested ones, to use and to discard", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  const p = await open(m, []);
  for (const name of ["eve", "tom"]) { await m.do("formSuggest", { form: at.suggest({ name }).id, password: WORDS }); await m.do("unlock", { password: WORDS }); }
  await p.list();
  p.press("More");
  p.row("Suggested, not confirmed");
  await p.sees("They are kept for 90 days.");
  const row = (name) => [...p.document.querySelectorAll(".row")].find((r) => r.textContent.includes(name)), press = (name, label) => [...row(name).querySelectorAll("button")].find((b) => b.textContent === label).click();
  assert.match(row("eve").textContent, /Suggested \w.*\d, kept until \w.*\d/, "a row says when it goes");
  press("eve", "Discard");
  await p.until(() => !row("eve"), "it is still there");
  press("tom", "Use");
  await p.sees("Nobody knows whether the website accepted the password.");
  p.press("Save in the vault");
  await p.sees("None.");
  assert.equal(p.closed, 0, "the list was left");
  const s = await m.do("state");
  assert.deepEqual([s.entries.map((e) => e.username), s.aside], [["tom"], []]);
  assert.equal(await passwordOf(m, s.entries[0].id), at.put[1].fresh);
}));

test("(8) the page for a suggested password says what happens before it asks", () => withPage(async ({ mac: device, open }) => {
  const { m, at } = clicked(device);
  at.suggest();
  const p = await open(m, [shop({ username: "eve" })], { page: "fill", requestId: null });
  await p.sees("A new password for this website:");
  assert.match(p.text(), /You send the form yourself/);
  assert.match(p.text(), /stays as it is until the website has taken the new password/);
  p.type({ "Your cbase password, to open the vault": WORDS });
  p.press("Suggest");
  await p.until(() => p.closed === 1, "it stays open");
  assert.equal(at.put.length, 1);
}));
