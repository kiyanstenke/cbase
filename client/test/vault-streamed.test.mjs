// The vault window for a person who sits at a STREAMED browser: a sign-in they began at a field there, a new password for it, and what they typed there and want to keep. The page's real scripts over
// the real vault.js and the real gateway (vault-page-bench.mjs); the backend's end of the offer is its real sealing (server/backend/electron/server/vault/sealed.js).
//
//  (1) with the one login there is the finger is asked for at once, and the window goes; after a no it stands with the choice. Not where the person should read something first. Sabotages: the last
//      line of `choose` out; `!q.top &&` out of it ⇒ red.
//  (2) an agent's sign-in is never answered without a click. Sabotage: `straight = true` ⇒ red.
//  (3) a new password is set aside before it goes out, and is in the page's hands nowhere; a refused one leaves nothing behind; none for a field that takes less than 12 characters.
//      Sabotages: `aside.put` after `send`; the third argument of that `send` out; `limits` out of `suggestPassword`; the password in the answer of approveFresh ⇒ red.
//  (4) an offer is fetched by its two ids: website, name and place come from the server with the sealed password, and the login is allowed where it was typed. Once: a second time says that it is gone.
//      Sabotages: `placeOf(offer)` as everywhere; `username: offer.username` out of `receiver.open`; `refuse("TYPED_GONE")` out; the form for a new login out of `named`; the names only from two on in offerOf ⇒ red.
//  (5) the offer is a wish of the server's page: it takes no screen on which a person is doing something, and not the form of the native browser either. Sabotage: `&& !offerId` out of page.js ⇒ red.
//
// Run:  node --test client/test/vault-streamed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { sealTo } from "../../server/backend/electron/server/vault/sealed.js";
import { shop, SHOP, WORDS } from "./vault-bench.mjs";
import { turn, withPage } from "./vault-page-bench.mjs";

const HUMAN = { purpose: "human", chatId: null, agentId: null, reason: "" }, FRESH = { ...HUMAN, fields: ["new-password"] };
const OFFER = "offer-0123456789abcdef", TYPED = "placeholder-typed-7";
/** The page of a Mac whose vault opens with the finger, with nothing asked yet. */
async function finger(device, open, entries) {
  const m = device("one"), p = await open(m, entries, { page: "logins", requestId: null });
  await p.sees(entries.length ? "shop.example.com" : "No logins yet");
  await m.do("unlock", { password: WORDS });
  await m.do("enrol");
  await p.list(); // the page hears that the finger is there
  await m.do("lock");
  m.touch.reasons.length = 0;
  return { m, p };
}
/** The take route of the backend; `what` is what the offer is about. */
const offers = (m, what = {}) => {
  const taken = [], is = { origin: SHOP, username: "eve", kind: "login", workspaceId: "w1", projectId: "p1", ...what };
  m.answer = async (method, target, body) => {
    const hit = /^\/api\/browsers\/([^/]+)\/offers\/([^/]+)\/take$/.exec(target);
    if (!hit) return null;
    if (method !== "POST" || hit[1] !== "b1" || hit[2] !== OFFER || taken.length) return { status: 410, json: { error: "over", code: "OVER" } };
    taken.push(Object.keys(body));
    return { status: 200, json: { sealed: sealTo(body.publicKey, { password: TYPED }, { offerId: OFFER, origin: is.origin, username: is.username }), ...is } };
  };
  return taken;
};
const KEEP = { page: "keep", requestId: null, browserId: "b1", offerId: OFFER };

test("(1) one login: the finger at once, and the window goes", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  p.event("open", { page: "confirm", requestId: gate.wait(1, HUMAN) });
  await p.until(() => p.closed === 1, "it closes by itself");
  assert.deepEqual([gate.got[0].value, m.touch.reasons.length], [{ username: "ada", password: "placeholder-shop" }, 1]);
  assert.match(m.touch.reasons[0], /shop\.example\.com as ada/);
  // A no is a no: the choice stands there, and nobody asks a second time.
  m.touch.answer = "cancelled";
  p.event("open", { page: "confirm", requestId: gate.wait(2, HUMAN) });
  await p.sees("With this login");
  await p.idle();
  assert.deepEqual([m.touch.reasons.length, gate.got.length, p.has("Confirm with Touch ID"), /agent/i.test(p.text())], [2, 1, true, false]);
  p.press("Cancel");
  await p.until(() => p.closed === 2, "given up");
  assert.equal(gate.declined.length, 1, "the browser is not kept waiting");
}));
test("(1) what a person should read first keeps the button", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  p.event("open", { page: "confirm", requestId: gate.wait(1, { ...HUMAN, topOrigin: "https://portal.example.net" }) });
  await p.sees("The form stands inside a page of portal.example.net.");
  await p.idle();
  assert.deepEqual([m.touch.reasons.length, gate.got.length], [0, 0]);
}));
test("(2) an agent's sign-in waits for a click", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  p.event("open", { page: "confirm", requestId: gate.wait(1) });
  await p.sees("An agent wants to sign in to:");
  await p.idle();
  assert.deepEqual([m.touch.reasons.length, gate.got.length], [0, 0]);
}));

const asides = async (m) => (await m.do("state")).aside.map((a) => [a.kind, a.origin, a.entryId]);
test("(3) a new password: in the vault, then in the page", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  const order = [];
  m.after = (method, target) => { if (/\/aside\/|\/approve$/.test(target)) order.push(`${method} ${target.split("/")[3]}`); };
  let answers = "";
  const { call } = p.window.cbaseVault;
  p.window.cbaseVault.call = async (...a) => { const r = await call(...a); answers += JSON.stringify(r); return r; };
  p.event("open", { page: "confirm", requestId: gate.wait(1, { ...FRESH, limits: { min: 1, max: 16 } }, "filled") });
  await p.until(() => p.closed === 1, "it closes by itself");
  const password = gate.got[0].value["new-password"];
  assert.deepEqual([order, password.length, Object.keys(gate.got[0].value)], [["PUT aside", "POST grants"], 16, ["new-password"]]);
  assert.ok(!answers.includes(password) && !p.text().includes(password), "the page of the window has it nowhere");
  assert.match(m.touch.reasons[0], /keep a new password for shop\.example\.com/);
  assert.deepEqual(await asides(m), [["new", SHOP, null]]);
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("asideReveal", { id: (await m.do("state")).aside[0].id })).password, password);
}));
test("(3) a refused one leaves nothing behind, and a short field gets none", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, []);
  gate.refuse = (what) => (what === "deliver" ? { code: "NO_FORM", status: "page_changed" } : null);
  p.event("open", { page: "confirm", requestId: gate.wait(1, FRESH) });
  await p.sees("No longer waiting");
  assert.deepEqual([await asides(m), gate.got.length], [[], 0]);
  gate.refuse = null;
  p.event("open", { page: "confirm", requestId: gate.wait(2, { ...FRESH, limits: { min: 1, max: 11 } }) });
  await p.sees("This website takes only short passwords.");
  assert.deepEqual([p.has("Suggest"), p.has("Confirm with Touch ID"), m.touch.reasons.length], [false, false, 1]);
}));
test("(3) without the finger: the password of the account", () => withPage(async ({ gate, mac: device, open }) => {
  const m = device("one"), p = await open(m, [shop()], { page: "confirm", requestId: gate.wait(1, FRESH, "filled") });
  await p.sees("A new password for this website:");
  p.press("Suggest");
  await p.sees("Your cbase password, to open the vault");
  p.type({ "Your cbase password, to open the vault": WORDS });
  p.press("Suggest");
  await p.until(() => p.closed === 1, "filled in");
  assert.deepEqual(await asides(m), [["new", SHOP, null]]);
}));

test("(4) an offer by its ids: what it is about comes from the server, and it is kept where it was typed", () => withPage(async ({ mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]), taken = offers(m);
  p.event("open", KEEP);
  await p.sees("Save this login?");
  await p.sees("eve");
  assert.deepEqual(taken, [["publicKey"]]);
  await p.again("Save in the vault");
  await p.until(() => p.closed === 1, "saved");
  const s = await m.do("state"), e = s.entries.find((x) => x.username === "eve");
  assert.deepEqual([e.sites, e.scopes], [[SHOP], [{ kind: "project", id: "p1" }]]);
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("reveal", { id: e.id, what: "password" })).password, TYPED);
  assert.ok(!JSON.stringify(m.sent.map((r) => r.body ?? null)).includes(TYPED), "never readable on the way");
  p.event("open", KEEP);
  await p.sees("What you typed is no longer there.");
}));
test("(4) a new password without a name goes to the login the person picks; the former one is kept", () => withPage(async ({ mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  offers(m, { username: "", kind: "new" });
  p.event("open", KEEP);
  await p.sees("Whose new password is it?");
  p.row("ada");
  await p.sees("The vault already has a login with this user name. It gets the new password.");
  await p.again("Replace");
  await p.until(() => p.closed === 1, "replaced");
  await m.do("unlock", { password: WORDS });
  const s = await m.do("state");
  assert.deepEqual([(await m.do("reveal", { id: s.entries[0].id, what: "password" })).password, s.aside.map((a) => [a.kind, a.entryId])], [TYPED, [["former", s.entries[0].id]]]);
}));
test("(4) of several logins the person says which, or that it is a new one", () => withPage(async ({ mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop(), shop({ username: "second@example.com" })]);
  offers(m, { username: "", kind: "new" });
  p.event("open", KEEP);
  await p.sees("Whose new password is it?");
  p.type({ "User name": "third@example.com" });
  p.press("Continue");
  await p.sees("Save this login?");
  await p.again("Save in the vault");
  await p.until(() => p.closed === 1, "saved");
  assert.deepEqual((await m.do("state")).entries.map((e) => e.username).sort(), ["ada", "second@example.com", "third@example.com"]);
}));
const secondAccount = async (m, p, password, saved) => {
  await p.sees("Whose new password is it?");
  p.type({ "User name": "zoe" });
  p.press("Continue");
  await p.sees("Save this login?");
  await p.again("Save in the vault");
  await saved();
  await m.do("unlock", { password: WORDS });
  const has = {};
  for (const e of (await m.do("state")).entries) has[e.username] = (await m.do("reveal", { id: e.id, what: "password" })).password;
  assert.deepEqual(has, { ada: "placeholder-shop", zoe: password });
};
test("(4) with one login there it can be that of a second account, and the first one stays as it is", () => withPage(async ({ mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  offers(m, { username: "", kind: "new" });
  p.event("open", KEEP);
  await secondAccount(m, p, TYPED, () => p.until(() => p.closed === 1, "saved"));
}));
test("(4) and the same out of the list of the suggested ones, which never have a name from there", () => withPage(async ({ gate, mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]);
  p.event("open", { page: "confirm", requestId: gate.wait(1, FRESH, "filled") });
  await p.until(() => p.closed === 1, "filled in");
  await p.list();
  p.press("More");
  p.row("Suggested, not confirmed");
  await p.sees("They are kept for 90 days.");
  p.press("Use");
  await secondAccount(m, p, gate.got[0].value["new-password"], () => p.sees("None."));
}));
test("(5) it takes nobody's screen", () => withPage(async ({ mac: device, open }) => {
  const { m, p } = await finger(device, open, [shop()]), taken = offers(m);
  p.press("Add");
  p.type({ Website: "new.example.com", "User name": "zoe" });
  p.event("open", KEEP);
  await turn();
  assert.equal(p.field("User name").value, "zoe");
  assert.match(p.notice(), /A login from the browser waits to be saved/);
  assert.deepEqual(taken, [], "and nothing is fetched before the person looks");
  p.press("Show"); await p.sees("Leave this page?"); p.press("Leave"); await p.sees("Save this login?");
  assert.equal(taken.length, 1);
}));
test("(5) nor the form somebody has just clicked at in the native browser", () => withPage(async ({ mac: device, open }) => {
  const job = { id: "job-1", kind: "login", origin: SHOP, projectId: "p1", workspaceId: "w1", name: "ada", put: async () => ({}) };
  const m = device("one", { job: () => job }), taken = offers(m), p = await open(m, [shop()], { page: "fill", requestId: null }), label = "Your cbase password, to open the vault";
  await p.sees(label);
  p.type({ [label]: "half a pass" });
  p.event("open", KEEP);
  await turn();
  assert.deepEqual([p.field(label).value, taken], ["half a pass", []]);
  assert.match(p.notice(), /A login from the browser waits to be saved/);
}));
