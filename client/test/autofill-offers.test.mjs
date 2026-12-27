// "Save this login?" and "Suggest a password" in the native browser: the decisions (client/autofill/offers.js, autofill.js), over tabs and a clock of this file. The page itself is in
// autofill-electron.test.mjs, what the vault makes of it in vault-aside.test.mjs.
//
// The promises and what breaks them (each seen red):
//  (1) the page is asked what it sends when a button goes down and at Enter, never with another key. Sabotage: `key === "Enter"` out of `key`.
//  (2) offered only when the form is gone, seen so several times in a row, within a quarter of a minute, and the website did not answer with an error. Sabotages: SURE = 1; `p.tab.loading()` out;
//      `/^https?:/` for the browser's own error page out; GONE_WITHIN_MS not asked; `status >= 400` out. And withdrawn when the form comes back after all, after a spinner for instance. Sabotages: `watch(offer)` out;
//      `sameWebsite` out of it; its `tab.document === o.document` out; `still === true` as `still !== false`.
//  (3) nothing for what cbase filled in, for what was answered before, without a vault, for a website on the "never" list, or where the list or the place is unknown. Sabotages: `tab.put?.has` out; `answered` out;
//      `state.never.includes` out; `Array.isArray(state.never)` out.
//  (4) the name of the step before counts for two minutes, in its tab and on its website. Sabotages: NAME_MS not asked; `sameWebsite` out; `name.tab === tab` out.
//  (5) one offer, for two minutes; the chip never gets the password; another place, server or account ends it. Sabotages: `over = later(end …)` out; `offers.drop()` out of `drop`; the offer itself given to the chip.
//  (6) a new password is suggested where it can be set aside first and is long enough. Sabotages: `state.keeps` out; LEAST = 8 in suggest.js.
import assert from "node:assert/strict";
import test from "node:test";
import { GONE_WITHIN_MS, NAME_MS, OFFER_MS } from "../autofill/offers.js";
import { suggestPassword, suggests } from "../vault/suggest.js";
import { bench, entry, settle, SHOP } from "./autofill-bench.mjs";

const PASSWORD = "placeholder-typed";
/** A person sends the form in `tab`; `gone`: it is not there any more afterwards. */
async function sends(b, tab, more = {}, gone = true) {
  tab.sent = { origin: tab.says, kind: "login", username: "eve", password: PASSWORD, ...more };
  tab.does.input({ type: "mouseDown", button: "left", x: 10, y: 10 });
  await settle();
  tab.sent = null;
  if (gone) tab.still = false;
}
const setUp = (more = {}) => { const b = bench({ entries: [], ...more }); return { b, tab: b.tab() }; };
const later = (b) => b.pass(2_500);

test("(1) the page is asked at the press of a button and at Enter, with the place in its own pixels, and never with another key", async () => {
  const { b, tab } = setUp(), key = (more) => tab.does.key({ type: "keyDown", key: "Enter", ...more });
  for (const k of ["a", "Tab", " ", "Backspace"]) { key({ key: k }); tab.does.input({ type: "keyDown", key: k }); tab.does.input({ type: "char", key: k }); }
  key({ isAutoRepeat: true });
  key({ isComposing: true });
  tab.does.input({ type: "mouseDown", button: "right", x: 1, y: 1 });
  tab.does.input({ type: "mouseMove", x: 1, y: 1 });
  assert.deepEqual(b.asked.filter((j) => j === "sent"), []);
  assert.equal(key(), false, "the page gets its Enter");
  tab.does.input({ type: "mouseDown", button: "left", x: 1, y: 1 });
  assert.deepEqual(b.asked.filter((j) => j === "sent"), ["sent", "sent"], "asked in the same turn as the input");
});

test("(2) the offer comes when the form is gone, and the chip learns the website and the name alone", async () => {
  const { b, tab } = setUp();
  await sends(b, tab);
  assert.equal(b.shown, null, "before anybody knows");
  await later(b);
  assert.deepEqual([b.shown.text, b.shown.note, b.shown.actions.map((a) => a.id), b.shown.field], ["Save this login for shop.example.com?", "eve", ["save", "later", "never"], null]);
  assert.ok(!JSON.stringify(b.shown).includes(PASSWORD), "the chip got the password");
  const change = setUp();
  await sends(change.b, change.tab, { kind: "new" });
  await later(change.b);
  assert.equal(change.b.text(), "shop.example.com took the new password. Save it?");
});

test("(2) no offer while the form stands, comes back, or nobody can say: refused, an error page, a page that is still loading, one that cannot be asked, too late", async () => {
  const no = {
    "the form stays": async ({ b, tab }) => { await sends(b, tab, {}, false); },
    "gone for a moment": async ({ b, tab }) => { await sends(b, tab); await b.pass(1_100); tab.still = true; },
    "the website says 401": async ({ b, tab }) => { await sends(b, tab); tab.go(`${SHOP}/login`, 401); },
    "the browser's own error page": async ({ b, tab }) => { await sends(b, tab); tab.does.loaded(); tab.says = "null"; },
    "it cannot be asked": async ({ b, tab }) => { await sends(b, tab, {}, false); tab.still = null; },
    "it loads and loads": async ({ b, tab }) => { await sends(b, tab); tab.busy = true; },
    "the tab is closed": async ({ b, tab }) => { await sends(b, tab); tab.does.closed(); },
  };
  for (const [why, how] of Object.entries(no)) { const all = setUp(); await how(all); await all.b.pass(GONE_WITHIN_MS + 5_000); assert.equal(all.b.shown, null, why); assert.equal(all.b.waiting(), 0, `${why}: it goes on looking`); }
  const { b, tab } = setUp();
  await sends(b, tab, {}, false);
  await b.pass(GONE_WITHIN_MS + 100);
  tab.still = false;
  await later(b);
  assert.equal(b.shown, null, "what the page looks like later says nothing about this sending");
});

test("(2) a form that comes back while the offer stands takes it away again: in the same document at any time, in another one only as long as it can be the answer", async () => {
  const offered = async () => { const all = setUp(); await sends(all.b, all.tab); await later(all.b); assert.ok(all.b.shown); return all; };
  const back = async (how, wait = 0) => { const all = await offered(); await all.b.pass(wait); await how(all); await all.b.pass(1_100); return all.b.shown === null; };
  assert.equal(await back(({ tab }) => { tab.still = true; }), true, "“Wrong password”, and the offer to save it stands");
  assert.equal(await back(({ tab }) => { tab.still = true; }, 60_000), true, "a website that takes its time");
  assert.equal(await back(({ tab }) => { tab.go(`${SHOP}/login?wrong`); tab.still = true; }), true, "sent back from a page in between");
  const no = {
    "it cannot be asked": [({ tab }) => { tab.still = null; }], "another website has a form of its own": [({ tab }) => { tab.go("https://other.example.org/login"); tab.still = true; }],
    "it is still loading": [({ tab }) => { tab.busy = tab.still = true; }], "a form on a later page": [({ tab }) => { tab.go(`${SHOP}/password`); tab.still = true; }, GONE_WITHIN_MS],
  };
  for (const [why, [how, wait]] of Object.entries(no)) assert.equal(await back(how, wait), false, why);
  const { b, tab } = await offered();
  tab.still = true;
  b.autofill.act("save");
  await b.pass(1_100);
  assert.deepEqual([b.opened.length, b.waiting()], [1, 0], "it goes on looking after the answer");
});

test("(2) over a page that follows, and only what a website that counts here got", async () => {
  const { b, tab } = setUp();
  await sends(b, tab, {}, false);
  tab.go(`${SHOP}/account`);
  tab.still = false;
  await later(b);
  assert.ok(b.shown);
  for (const at of ["http://shop.example.com/login", "http://localhost:3000/login"]) {
    const other = bench({ entries: [] }), page = other.tab(at);
    await sends(other, page);
    await later(other);
    assert.equal(other.shown, null, at);
  }
  const lies = setUp();
  await sends(lies.b, lies.tab, { origin: "https://evil.example.net" });
  await later(lies.b);
  assert.equal(lies.b.shown, null, "the page speaks for another website");
});

test("(3) nothing for what cbase filled in; the same name with another password is something new", async () => {
  const b = bench({ entries: [entry("ada")] }), tab = b.tab();
  await tab.click();
  b.autofill.act("go");
  await b.opened[0].put({ username: "ada", password: "placeholder-stored" });
  await sends(b, tab, { username: "ada", password: "placeholder-stored" });
  await later(b);
  assert.equal(b.shown, null);
  await sends(b, tab, { username: "ada" });
  await later(b);
  assert.equal(b.text(), "Save this login for shop.example.com?");
});

test("(3) a suggested password is offered once the website has taken it", async () => {
  const b = bench({ entries: [] }), tab = b.tab();
  Object.assign(tab.seen, { kind: "new", field: "fresh", name: "eve", min: null, max: 64 });
  await tab.click();
  assert.equal(b.text(), "Suggest a password");
  b.autofill.act("go");
  const [job] = b.opened;
  assert.deepEqual([job.page, job.kind, job.name, job.limits], ["fill", "new", "eve", { min: null, max: 64 }]);
  assert.deepEqual(await job.put({ fresh: "placeholder-new" }), { code: null });
  await sends(b, tab, { kind: "new", password: "placeholder-new" });
  await later(b);
  assert.equal(b.text(), "shop.example.com took the new password. Save it?");
});

test("(3) without a vault, on the list of those nobody wants to be asked about, on a server without that list, unknown: no offer", async () => {
  for (const change of [{ known: null }, { known: { exists: false, never: null, keeps: false, entries: [] } }, { known: { exists: true, never: [SHOP], keeps: true, entries: [] } }, { known: { exists: true, never: null, keeps: false, entries: [] } }, { workspaces: null }]) {
    const { b, tab } = setUp();
    Object.assign(b, change);
    await sends(b, tab);
    await later(b);
    assert.equal(b.shown, null, JSON.stringify(change));
  }
});

test("(3) each answer is one: Save opens the vault, Never reaches the list, and none of them is asked again for the same login", async () => {
  for (const what of ["save", "later", "never", "dismiss"]) {
    const { b, tab } = setUp();
    await sends(b, tab);
    await later(b);
    b.autofill.act(what);
    assert.equal(b.shown, null);
    assert.deepEqual(b.opened, what === "save" ? [{ page: "keep", kind: "login", origin: SHOP, projectId: "p1", workspaceId: "w1", offer: { username: "eve", password: PASSWORD } }] : [], what);
    assert.deepEqual(b.nevers, what === "never" ? [SHOP] : []);
    b.autofill.act("save");
    assert.equal(b.opened.length, what === "save" ? 1 : 0, "a chip that is gone was pressed");
    await sends(b, tab);
    await later(b);
    assert.equal(b.shown, null, `${what}: asked twice`);
    await sends(b, tab, { password: "placeholder-other" });
    await later(b);
    assert.ok(b.shown, what);
  }
});

test("(4) the name of the first step belongs to the password of the second: the same tab and website, for two minutes", async () => {
  const name = async (between) => {
    const { b, tab } = setUp(), other = b.tab();
    await sends(b, tab, { kind: "username", username: "tom", password: "" }, false);
    const page = (await between({ b, tab, other })) ?? tab;
    await sends(b, page, { username: "" });
    await later(b);
    return b.shown?.note;
  };
  assert.equal(await name(({ tab }) => tab.go("https://login.example.com/second")), "tom");
  assert.equal(await name(({ b }) => b.pass(NAME_MS + 1_000)), null);
  assert.equal(await name(({ tab }) => tab.go("https://other.example.org/")), null);
  assert.equal(await name(({ other }) => other), null);
});

test("(5) one offer, for two minutes, seen with its tab; a chip at a field stands in front of it for as long as it is there", async () => {
  const b = bench({ entries: [entry("ada")] }), tab = b.tab(), offer = "Save this login for shop.example.com?";
  await sends(b, tab);
  await later(b);
  await tab.click();
  assert.equal(b.text(), "Fill in as ada");
  tab.does.input({ type: "mouseWheel" });
  assert.equal(b.text(), offer);
  tab.area = null;
  tab.does.moved();
  assert.equal(b.shown, null);
  tab.area = { x: 0, y: 0, width: 800, height: 600 };
  tab.does.moved();
  assert.equal(b.text(), offer);
  tab.go(`${SHOP}/next`);
  assert.equal(b.text(), offer, "it goes with the next page");
  tab.still = false;
  await sends(b, tab, { username: "tom" });
  await later(b);
  assert.equal(b.shown.note, "tom", "the later one counts");
  await b.pass(OFFER_MS);
  assert.deepEqual([b.shown, b.waiting()], [null, 0]);
  b.autofill.act("save");
  assert.deepEqual(b.opened, []);
});

test("(5) another server or account, or a window that goes: nothing of it is left", async () => {
  for (const how of ["drop", "close"]) {
    const { b, tab } = setUp();
    await sends(b, tab);
    await later(b);
    b.autofill[how]();
    assert.deepEqual([b.shown, b.waiting()], [null, 0], how);
    await sends(b, tab);
    b.autofill[how]();
    await later(b);
    assert.equal(b.shown, null, `${how}: what was just sent`);
  }
});

test("(6) a password is suggested where it can be set aside before, in a field that takes twelve characters and has nothing in it", async () => {
  const text = async (seen, known = {}) => { const { b, tab } = setUp(); Object.assign(b.known, known); Object.assign(tab.seen, { kind: "new", field: "fresh", min: null, max: null, ...seen }); await tab.click(); return b.text(); };
  assert.equal(await text({}), "Suggest a password");
  assert.equal(await text({ max: 12 }), "Suggest a password");
  assert.equal(await text({ max: 11 }), null);
  assert.equal(await text({ empty: false }), null);
  assert.equal(await text({}, { keeps: false }), null, "the server cannot keep it: whoever closes the page has lost it");
});

test("(6) what is suggested: twenty characters or as many as the field takes, each kind in it, and never the same", () => {
  const all = new Set();
  for (const [limits, length] of [[{}, 20], [{ min: 8, max: 64 }, 20], [{ max: 16 }, 16], [{ max: 12 }, 12], [{ min: 30 }, 30], [{ min: 24, max: 24 }, 24]]) for (let i = 0; i < 40; i++) {
    const s = suggestPassword(limits);
    assert.equal(s.length, length);
    for (const kind of [/[a-z]/, /[A-Z]/, /[0-9]/, /-/, /^[A-Za-z0-9].*[A-Za-z0-9]$/]) assert.match(s, kind);
    all.add(s);
  }
  assert.equal(all.size, 240);
  for (const limits of [{ max: 11 }, { min: 500 }, { min: 30, max: 20 }]) assert.deepEqual([suggests(limits), suggestPassword(limits)], [false, null]);
});
