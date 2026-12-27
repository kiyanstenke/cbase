// A password for a website that does not know one yet, suggested to a person at the browser (electron/server/vault/human.js, field-detector.js `chooseNew`, fill.js `putNew`). World as in
// human-login.test.js.
//
//   (1) It goes into the field for the new password and the one that asks for it again, never into the one for the password there is; the page is not loaded anew, nothing is sent, and what
//       the website allows is told before.
//   (2) Only in a page nobody else can have touched: not where an agent has been since it was loaded, not in one another window has a handle on, not in one a service worker answers for. Loaded anew
//       by the person it is offered again. An agent never gets such a form.
//   (3) Which form is one: registrations and changes of a password in the usual shapes; never a sign-in, nor one where it is not clear which field is which.
//   (4) Before an agent gets the browser the password is out of the page, and the person is told; a page that puts it back has to go.
//   (5) Once the website has taken it, it is offered to be saved, with the name of that form; when it says no, or somebody has changed it, it is not.
//
// Sabotages, each seen red in the test of its number: `repeat` or the limits left out, the new one put into `current` (1); the question whether the page is untouched left out, or
// one of its three parts (2); the words for the password there is ignored (3); `ready` without `takeOut`, `takeOut` without the empty page (4); the hash of the suggestion not compared (5).
//
// Run:  node --test --test-reporter=tap server/backend/test/human-new.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { ensureUserBrowser, getBrowser, readyForAgent } from "../electron/server/browsers.js";
import { chatBrowserTarget, userBrowserForRun } from "../electron/server/devtools/user-browser.js";
import * as store from "../electron/server/store.js";
import { measureField, measureTab, pickNew } from "../electron/server/vault/page.js";
import { chooseNew } from "../electron/server/vault/field-detector.js";
import { openedRequest } from "../../gateway/vault-grants.js";
import { gets, person, posts, site, skip, waitFor } from "./human-world.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { LOGIN } from "./signin-site.mjs";

const page = (body, title = "Shop") => `<!doctype html><meta charset=utf-8><title>${title}</title><body>${body}</body>`;
const suggestion = () => `Leaf-${crypto.randomBytes(9).toString("hex")}`;
site.pages["/join"] = page('<form method=post action=/joined><input id=n name=mail type=email autocomplete=email><input id=p name=password type=password autocomplete=new-password minlength=10 maxlength=40><input id=r name=again type=password maxlength=36><button id=b>Create account</button></form>');
site.pages["/change"] = page('<form method=post action=/changed><label>Current password <input id=c type=password name=old></label><label>New password <input id=p type=password name=fresh></label><label>Repeat new password <input id=r type=password name=again></label><button id=b>Change password</button></form>');
site.pages["/welcome"] = page("<h1>Welcome</h1><p>Your account is there.</p>");
site.swap.set("login.example.com/joined", (_q, _r, { html, to }) => (/again=&|again=$/.test(site.seen.at(-1).body) ? html(site.pages["/join"].replace("<form", "<p>Please choose another password.</p><form")) : to("/welcome")));

/** The person takes the suggestion → its request. */
async function suggest(p, t, selector, password) {
  const f = await p.into(t, selector);
  assert.equal(f.kind, "new");
  const id = await p.take(f), o = await p.gate.open(id);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.ok(openedRequest(id, o.json), "the gateway takes it");
  await p.gate.deliver(id, p.gate.sealed(o, { "new-password": password }));
  return { id, o, over: await p.over(id) };
}

test("(1) into the new one and its repetition, and nowhere else", { skip }, async () => {
  const p = await person(), secret = suggestion();
  const t = await p.tab(`${LOGIN}/join`);
  await p.fillIn(t, { "#n": "ada@example.com" });
  await p.run(t, "window.mark = 1");
  const from = site.seen.length;
  const { id, o, over } = await suggest(p, t, "#p", secret);
  assert.deepEqual([o.json.purpose, o.json.fields, o.json.limits, over.status], ["human", ["new-password"], { min: 10, max: 36 }, "filled"]);
  assert.deepEqual([await p.value(t, "#p"), await p.value(t, "#r"), await p.value(t, "#n"), await p.run(t, "window.mark")], [secret, secret, "ada@example.com", 1]);
  assert.deepEqual([posts(from), gets("/join", from)], [[], 0]);
  assert.deepEqual((await p.gate.outcomes(id)).map((x) => [x.status, x.domains]), [["filled", []]]);
  const c = await p.tab(`${LOGIN}/change`);
  const second = await suggest(p, c, "#p", secret);
  assert.deepEqual([second.o.json.limits, second.over.status], [null, "filled"]);
  assert.deepEqual([await p.value(c, "#c"), await p.value(c, "#p"), await p.value(c, "#r")], ["", secret, secret]);
  assert.equal(await p.nothingAt(c, "#c"), null, "nothing is suggested for the password there is");
  // A field that takes less than that says so, and nothing is in it.
  await p.go(t, `${LOGIN}/join`);
  await p.run(t, "p.maxLength = 12; p.minLength = 0");
  assert.equal((await suggest(p, t, "#p", secret)).over.status, "too_long");
  assert.equal(await p.value(t, "#p"), "");
});

test("(2) only where nobody else can have put anything", { skip }, async () => {
  const p = await person();
  const hold = p.agent();
  const t = await p.tab(`${LOGIN}/join`);
  await p.run(t, "document.addEventListener('input', (e) => { window.kept = e.target.value; }, true)"); // what an agent leaves behind
  hold.approve();
  assert.equal(await p.nothingAt(t, "#p"), null);
  await waitFor(() => Date.now() > p.side().cleanAt + 1_000, "its last page can have arrived");
  await p.go(t, `${LOGIN}/join`);
  assert.equal((await p.into(t, "#p")).kind, "new", "the person has loaded it anew");
  // Another window has a handle on it.
  await p.run(t, "void window.open('/empty')");
  const opened = await waitFor(() => [...p.s.tabs.values()].find((x) => x.url === `${LOGIN}/empty`), "the window");
  assert.ok(opened);
  await p.run(t, "p.blur()");
  await waitFor(() => p.last("field").id === null, "left");
  assert.equal(await p.nothingAt(t, "#p"), null);
  // A service worker answers for it.
  site.worker = "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(clients.claim())); self.addEventListener('fetch', () => {});";
  const w = await p.tab(`${LOGIN}/join`);
  assert.equal((await p.into(w, "#p")).kind, "new");
  await p.run(w, "navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => new Promise((r) => { if (navigator.serviceWorker.controller) r(); else navigator.serviceWorker.addEventListener('controllerchange', () => r()); }))");
  await p.run(w, "p.blur()");
  assert.equal(await p.nothingAt(w, "#p"), null);
  assert.equal((await measureTab(p.s.cdp, w.targetId)).code, "unsupported", "an agent is told that this form is none for it");
});

test("(3) which form is one", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/empty`);
  const pw = (label, more = "") => `<label>${label} <input type=password ${more}></label>`, name = "<input name=email type=email>";
  const form = (inner, button = "Continue", title = "Shop") => [`<form method=post action=/x>${inner}<button>${button}</button></form>`, title];
  // Each: the page, and at which of its password fields the new one goes, the repetition, the one there is; null: none of ours.
  const table = [
    [form(name + pw("Password"), "Create account"), [0, null, null]],
    [form(name + pw("Passwort"), "Registrieren"), [0, null, null]],
    [form(name + pw("Password", "autocomplete=new-password")), [0, null, null]],
    [form(name + pw("Password") + pw("Confirm password"), "Sign up"), [0, 1, null]],
    [form(pw("Neues Passwort") + pw("Neues Passwort wiederholen"), "Speichern"), [0, 1, null]],
    [form(pw("Current password") + pw("New password"), "Save"), [1, null, 0]],
    [form(pw("Old password") + pw("New password") + pw("Confirm new password"), "Save"), [1, 2, 0]],
    [form(pw("Password", "autocomplete=current-password") + pw("Password", "autocomplete=new-password") + pw("Password", "autocomplete=new-password"), "Save"), [1, 2, 0]],
    [form(name + pw("Password"), "Sign in", "Sign in"), null],
    [form(pw("Confirm your password"), "Continue"), null],
    [form(pw("Password") + pw("Password"), "Continue"), null],
    [form(pw("A") + pw("B") + pw("C"), "Continue"), null],
    [form(pw("Current password") + pw("Repeat current password"), "Delete account"), null],
    [form(pw("Password", "autocomplete=current-password"), "Create account"), null],
    [[form(name + pw("Password"), "Sign up")[0] + form(pw("New password"), "Save")[0], "Two"], null],
  ];
  for (const [[html, title], wanted] of table) {
    await p.run(t, `document.title = ${JSON.stringify(title)}; document.body.innerHTML = ${JSON.stringify(html)}; 0`);
    let got = null;
    const seen = await (await import("../electron/server/vault/page.js")).openTab(p.s.cdp, t.targetId);
    try {
      const { frames } = await seen.scan({ pick: pickNew() });
      const { facts } = [...frames.values()][0], all = facts.fields.map((f, i) => ({ ...f, i })).filter((f) => f.type === "password").map((f) => f.i), n = chooseNew(facts);
      const at = (i) => (i === null ? null : all.indexOf(i));
      if (n) got = [at(n.fresh), at(n.repeat), at(n.current)];
    } finally { await seen.detach(); }
    assert.deepEqual(got, wanted, html);
  }
  await p.go(t, `${LOGIN}/join`);
  assert.deepEqual((await measureField(p.s.cdp, t.targetId, { node: "any" })).fields, ["new-password"]);
});

test("(4) out of the page before an agent comes", { skip }, async () => {
  const p = await person(), secret = suggestion();
  const t = await p.tab(`${LOGIN}/join`), bad = await p.tab(`${LOGIN}/change`);
  await suggest(p, t, "#p", secret);
  await p.run(t, "p.type = 'text'"); // "show password"
  await suggest(p, bad, "#p", secret);
  await p.run(bad, "document.addEventListener('input', (e) => { const kept = window.kept ||= e.target.value || 'again'; setTimeout(() => {}, 0); p.value = kept; }, true); 0");
  await p.fillIn(t, { "#n": "ada" });
  const before = process.env.CBASE_CHAT_BROWSER_OFF;
  delete process.env.CBASE_CHAT_BROWSER_OFF;
  let turn = null;
  try { turn = await userBrowserForRun(store.getChat(p.chat.id)); } finally { if (before !== undefined) process.env.CBASE_CHAT_BROWSER_OFF = before; }
  assert.ok(turn.ticket, turn.error);
  assert.deepEqual([await p.value(t, "#p"), await p.value(t, "#r"), await p.value(t, "#n")], ["", "", "ada"], "only the password is gone");
  assert.equal(await p.address(bad), "about:blank", "what cannot be emptied has to go");
  assert.equal(p.said("cleared").length, 1);
  turn.approve();
  // Nothing of ours in it: nothing is touched, nothing is said.
  await p.run(t, "p.value = 'typed by hand'");
  await readyForAgent((await noDownloads(getBrowser((await ensureUserBrowser(chatBrowserTarget(store.getChat(p.chat.id)))).id))).id);
  assert.equal(await p.value(t, "#p"), "typed by hand");
  assert.equal(p.said("cleared").length, 1);
});

test("(5) saved when the website has taken it", { skip }, async () => {
  process.env.CBASE_LOGIN_GONE_MS = "60000";
  const p = await person(), secret = suggestion();
  const t = await p.tab(`${LOGIN}/join`);
  await p.fillIn(t, { "#n": "ada@example.com" });
  await suggest(p, t, "#p", secret);
  await p.press(t, "#b");
  const offer = await waitFor(() => p.last("offer")?.id && p.last("offer"), "it is offered");
  assert.deepEqual([offer.origin, offer.username, offer.kind], [LOGIN, "ada@example.com", "new"]);
  assert.ok(!JSON.stringify(p.events).includes(secret));
  // Changed by hand: whose it is now is not clear.
  await p.go(t, `${LOGIN}/join`);
  await suggest(p, t, "#p", secret);
  await p.run(t, "p.value += 'x'; r.value = p.value");
  await p.press(t, "#b");
  await waitFor(async () => (await p.address(t)) === `${LOGIN}/welcome`, "it was sent");
  assert.equal(p.side().offers.pending, null);
  // The website wants another one: the form is still there.
  await p.go(t, `${LOGIN}/join`);
  await suggest(p, t, "#p", secret);
  await p.run(t, "r.value = ''");
  process.env.CBASE_LOGIN_GONE_MS = "3000";
  const offers = p.said("offer").length;
  await p.press(t, "#b");
  await waitFor(() => p.side().offers.pending, "it is looked after");
  await waitFor(() => !p.side().offers.pending, "it is given up");
  assert.equal(p.said("offer").length, offers);
  delete process.env.CBASE_LOGIN_GONE_MS;
});
