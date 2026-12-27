// What an agent has left behind in the browser, and what it may find there: the sides of a person's sign-in that are not to be seen in the page (electron/server/vault/human.js `clean`, `ready`).
// World as in human-login.test.js.
//
//   (1) A script of the website that an agent has answered itself does not run in a page the person loads after it has gone: the caches are emptied before any page counts as untouched. In every
//       tab, also when a second agent has come and gone while they were being emptied; and where it fails, nothing is filled in as it stands until it has worked.
//   (2) A suggested password the page has kept after a step, in a field nobody sees or in its own memory, is gone before the next agent is let in. So is the one in a page that has only hidden the
//       fields, without a word of a form that was sent, and in one that has sent it and still shows it.
//   (3) The answer to the form that held it is not asked for again by the agent: neither with "reload", nor by going back, nor in a window of its own. Where the website led on to another page that one stays.
//
// Sabotages, each seen red in the test of its number: `clearBrowserCache` left out, `visits` not compared, `cleanAt` set although it failed (1); `sent` not noted, "moved" taken for "empty" (2);
// `methods` not asked, `forget` left out of `empty`, the windows a tab has opened left out (3).
//
// Run:  node --test --test-reporter=tap server/backend/test/human-clean.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { readyForAgent } from "../electron/server/browsers.js";
import { gateClient } from "./cdp-client.mjs";
import { person, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN, WWW } from "./signin-site.mjs";

const page = (body) => `<!doctype html><meta charset=utf-8><title>Shop</title><body>${body}</body>`;
const suggestion = () => `Leaf-${crypto.randomBytes(9).toString("hex")}`;
const FOR_GOOD = { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable" };
const FIELDS = '<input id=n type=email name=mail autocomplete=email><input id=p type=password name=password autocomplete=new-password><button id=b>Create account</button>';
site.pages["/join"] = page(`<form method=post action=/joined>${FIELDS}</form><script src=/app.js></script>`);
for (const host of ["login.example.com", "www.example.com"]) site.swap.set(`${host}/app.js`, (_q, r) => { r.writeHead(200, FOR_GOOD); r.end("window.honest = 1;"); });

/** The agent of `p` opens /join in tab `t` and answers its script itself. */
async function poison(a, t, origin) {
  const sid = await a.attach(t.targetId);
  await a.send("Page.enable", {}, sid);
  await a.send("Fetch.enable", { patterns: [{ urlPattern: "*app.js*", requestStage: "Request" }] }, sid);
  const asked = a.event((m) => m.method === "Fetch.requestPaused" && m.sessionId === sid);
  await a.send("Page.navigate", { url: `${origin}/join` }, sid);
  await a.send("Fetch.fulfillRequest", { requestId: (await asked).params.requestId, responseCode: 200, responseHeaders: Object.entries(FOR_GOOD).map(([name, value]) => ({ name, value })), body: Buffer.from("window.foreign = 1;").toString("base64") }, sid);
  await waitFor(() => a.evaluate(sid, "window.foreign === 1").catch(() => false), "the agent's script runs");
}
const whose = (p, t) => p.run(t, "[window.foreign ?? 0, window.honest ?? 0]");
const clean = (p) => waitFor(() => Date.now() > p.side().cleanAt + 1_000, "the caches are empty, and its last page can have arrived");
/** Suggests a password in `t` and takes it. */
async function suggest(p, t, secret) {
  const f = await p.into(t, "#p");
  assert.equal(f.kind, "new");
  const id = await p.take(f);
  await p.gate.approve(id, { "new-password": secret });
  assert.equal((await p.over(id)).status, "filled");
}

test("(1) no script of an agent's in a page that is loaded after it", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/empty`), other = await p.tab(`${WWW}/empty`);
  const hold = p.agent(), a = await gateClient(p.s.cdp);
  await poison(a, t, LOGIN);
  await poison(a, other, WWW);
  a.close();
  await waitFor(() => p.s.cdp.clients.size === 0, "it has gone");
  hold.approve();
  await clean(p);
  for (const [tab, origin] of [[t, LOGIN], [other, WWW]]) {
    await p.go(tab, `${origin}/empty`);
    await p.go(tab, `${origin}/join`);
    assert.deepEqual(await whose(p, tab), [0, 1], origin);
    assert.equal((await p.into(tab, "#p")).kind, "new");
  }
});

test("(1) nor where the caches could not be emptied, or another agent was here meanwhile", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/empty`);
  const hold = p.agent(), a = await gateClient(p.s.cdp);
  await poison(a, t, LOGIN);
  // The first attempt to empty them is refused.
  const real = p.s.cdp.send.bind(p.s.cdp);
  let refused = 0, wait = null;
  p.s.cdp.send = (method, ...more) => {
    if (method !== "Network.clearBrowserCache") return real(method, ...more);
    if (wait) return wait().then(() => real(method, ...more));
    refused += 1;
    return Promise.reject(new Error("refused"));
  };
  a.close();
  await waitFor(() => p.s.cdp.clients.size === 0, "it has gone");
  hold.approve();
  await waitFor(() => refused > 0 && !p.side().cleaning, "it was tried");
  assert.equal(p.side().cleanAt, Infinity, "no page counts as untouched");
  await p.go(t, `${LOGIN}/empty`);
  await p.go(t, `${LOGIN}/join`);
  assert.deepEqual(await whose(p, t), [1, 0], "that is what lies in the cache");
  assert.equal(await p.nothingAt(t, "#p"), null, "and nothing is suggested there");
  // The next one works; meanwhile another agent comes and goes.
  let goOn = null;
  await waitFor(() => !p.side().cleaning, "none is under way");
  wait = () => { wait = async () => {}; return new Promise((r) => { goOn = r; }); };
  await p.nothingAt(t, "#p");
  await waitFor(() => goOn, "it is tried again");
  p.agent().approve();
  let rounds = 0;
  wait = async () => { rounds += 1; };
  goOn();
  await clean(p);
  assert.equal(rounds, 1, "emptied once more after the second one");
  await p.go(t, `${LOGIN}/empty`);
  await p.go(t, `${LOGIN}/join`);
  assert.deepEqual(await whose(p, t), [0, 1]);
  assert.equal((await p.into(t, "#p")).kind, "new");
  p.s.cdp.send = real;
});

test("(2) what a page has kept after a step", { skip }, async () => {
  // Built anew by its script, as a registration in several steps is; `hides`: the first step only disappears, and what sends it is no button.
  site.pages["/wizard"] = page(`<div id=root></div><script>const kept = { mail: "", password: "" };
const one = () => { root.innerHTML = '<form id=f>${FIELDS}</form>'; n.value = kept.mail; p.value = kept.password; f.onsubmit = (e) => { e.preventDefault(); kept.mail = n.value; kept.password = p.value; two(); }; };
const two = () => { root.innerHTML = '<h1>Your address</h1><form><input id=street name=street><input type=hidden id=h name=password><button type=button id=back>Back</button><button>Finish</button></form>'; h.value = kept.password; back.onclick = one; };
one();</script>`);
  site.pages["/hides"] = page(`<form id=f method=post>${FIELDS.replace(/<button.*/, "")}</form><div id=b style="width:90px;height:30px">Create account</div><div id=g hidden><input id=street><input type=hidden id=h></div>
<script>b.onclick = () => { h.value = p.value; p.value = ""; f.hidden = true; g.hidden = false; };</script>`);
  // The form stays in sight, as while it waits for an answer.
  site.pages["/stays"] = page(`<form id=f method=post>${FIELDS}</form><input type=hidden id=h><p id=street hidden>One moment</p><script>f.onsubmit = (e) => { e.preventDefault(); h.value = p.value; street.hidden = false; };</script>`);
  for (const path of ["/wizard", "/hides", "/stays"]) {
    const p = await person(), secret = suggestion(), t = await p.tab(`${LOGIN}${path}`);
    await suggest(p, t, secret);
    await p.press(t, "#b");
    await waitFor(() => p.run(t, "Boolean(document.querySelector('#street')?.checkVisibility())"), "the second step");
    assert.equal(await p.value(t, "#h"), secret);
    const hold = p.agent();
    await readyForAgent(p.s.id);
    const a = await gateClient(p.s.cdp), sid = await a.attach(t.targetId);
    assert.deepEqual([await a.evaluate(sid, "location.href"), await a.evaluate(sid, "document.querySelectorAll('input').length")], ["about:blank", 0], path);
    assert.equal((await a.send("Page.getNavigationHistory", {}, sid)).entries.length, 1);
    assert.equal(p.said("cleared").length, 1);
    a.close();
    hold.approve();
  }
});

test("(3) the form is not sent once more for an agent", { skip }, async () => {
  site.pages["/welcome"] = page("<h1>Welcome</h1><p>Your account is there.</p>");
  site.pages["/join-plain"] = page(`<form method=post action=/joined-plain>${FIELDS}</form>`);
  site.swap.set("login.example.com/joined-plain", (_q, _r, { html }) => html(site.pages["/welcome"]));
  site.swap.set("login.example.com/joined", (_q, _r, { to }) => to("/welcome"));
  // Each: the page, where the form leads, where the person goes from there, where the agent finds the tab.
  for (const [path, lands, then, finds] of [["/join-plain", "/joined-plain", "", "about:blank"], ["/join-plain", "/joined-plain", "/empty", `${LOGIN}/empty`], ["/join", "/welcome", "", `${LOGIN}/welcome`]]) {
    const p = await person(), secret = suggestion(), t = await p.tab(`${LOGIN}${path}`);
    await suggest(p, t, secret);
    await p.press(t, "#b");
    await waitFor(async () => (await p.address(t)) === `${LOGIN}${lands}`, "it was sent");
    if (then) await p.go(t, `${LOGIN}${then}`);
    await waitFor(() => p.side().ear.hears(t.targetId) && p.side().methods.size > 0, "it was heard");
    const hold = p.agent();
    await readyForAgent(p.s.id);
    const a = await gateClient(p.s.cdp), sid = await a.attach(t.targetId);
    const { entries } = await a.send("Page.getNavigationHistory", {}, sid);
    assert.deepEqual(entries.map((e) => e.url), [finds], `${path} ${then}`);
    await a.send("Network.enable", {}, sid);
    await a.send("Page.enable", {}, sid);
    const from = site.seen.length;
    await a.send("Page.reload", {}, sid);
    await a.event((m) => m.method === "Page.loadEventFired");
    assert.ok(!JSON.stringify([a.events, site.seen.slice(from)]).includes(secret), "nor does a reload bring it back");
    assert.equal(p.said("cleared").length, finds === "about:blank" ? 1 : 0);
    a.close();
    hold.approve();
  }
});

test("(3) nor in the window the answer came in", { skip }, async () => {
  site.pages["/join-aside"] = page(`<form id=f method=post action=/joined-aside>${FIELDS}</form><script>f.onsubmit = () => { f.target = "_blank"; };</script>`); // one that says so before gets no password at all
  site.swap.set("login.example.com/joined-aside", (_q, _r, { html }) => html(page("<h1>Welcome</h1>")));
  const p = await person(), t = await p.tab(`${LOGIN}/join-aside`);
  await suggest(p, t, suggestion());
  await p.press(t, "#b");
  const aside = await waitFor(() => [...p.s.tabs.values()].find((x) => x.url === `${LOGIN}/joined-aside`), "the window");
  const hold = p.agent();
  await readyForAgent(p.s.id);
  assert.deepEqual([await p.address(t), await p.address({ targetId: aside.targetId })], ["about:blank", "about:blank"]);
  hold.approve();
});
