// Which forms are not filled in (server/vault/page.js, field-detector.js, site.js), and what an agent left behind. What it shares with the others of its kind: fill-world.mjs.
//
//   (2) Forms that must not get it: into the address, to another website, in the open, a new password, two forms, not to be seen, a foreign frame,
//       another website's step. The look says so before anybody is asked, and a fill all the same types nothing.
//   (3) What an agent left behind sees nothing: a listener in the page — also where the address differs from the one shown only by its fragment or was put
//       there by pushState or replaceState —, an init script, a service worker that answers for the page. Other windows: vault-windows.test.js.
//
// Sabotages, each red in the test of its number: most of (2) hang, the look never says no: in page.js `refused` always false, without
// `elsewhere`, `refusedPlace` not asked, in field-detector.js `hidden` always null, a word that is no method taken as it is, any click listener taken for one of the button, the first of two forms (2);
// `load("about:blank")` left out (3).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-fill-refused.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { bench, browser, caught, QUICK, skip } from "./fill-world.mjs";
import { waitFor } from "./signin-bench.mjs";
import { APP, EVIL, LOGIN, WWW } from "./signin-site.mjs";

const { site, signIn, evaluate, tabAt, agent, measured } = bench;

test("(2) forms that must not get it", { skip }, async () => {
  const s = await browser();
  site.seen.length = 0;
  for (const [url, code] of [
    [`${LOGIN}/get`, "unsupported"], [`${LOGIN}/get-by-nature`, "unsupported"], [`${LOGIN}/get-by-click`, "unsupported"], [`${LOGIN}/get-by-button`, "unsupported"], [`${LOGIN}/get-by-mistake`, "unsupported"],
    [`${LOGIN}/other-window`, "unsupported"], [`${LOGIN}/other-window-by-base`, "unsupported"],
    [`${LOGIN}/elsewhere`, "unsupported"], [`${LOGIN}/elsewhere-by-button`, "unsupported"], [`${LOGIN}/open`, "unsupported"],
    [`${LOGIN}/two`, "ambiguous"], [`${LOGIN}/new`, "unsupported"], [`${LOGIN}/new-twice`, "unsupported"], [`${LOGIN}/newsletter`, "no_form"],
    [`${LOGIN}/covered`, "no_form"], [`${LOGIN}/transparent`, "no_form"], [`${LOGIN}/hidden`, "unsupported"], [`${LOGIN}/tiny`, "unsupported"], [`${LOGIN}/outside`, "unsupported"], [`${LOGIN}/clipped`, "unsupported"],
    [`${EVIL}/inner-login`, "foreign_frame"], [`${LOGIN}/inner-sandbox`, "foreign_frame"], [`${WWW}/inner-login-hidden`, "no_form"],
  ]) {
    const tab = await tabAt(s, url);
    const m = await measured(s, tab.targetId, (x) => x.code === code);
    assert.equal(m.code, code, url);
    const r = await signIn(s, url, { tab, look: false, times: QUICK, request: url.includes("inner-login") ? { origin: LOGIN } : {} });
    assert.equal(r.status, code === "no_form" ? "page_changed" : code, url);
    assert.deepEqual(r.posts, [], url);
    assert.deepEqual(r.value, { username: "", password: "" }, url);
    await s.cdp.send("Target.closeTarget", { targetId: tab.targetId });
  }
  const away = await signIn(s, `${LOGIN}/steps-away`); // the password is asked for by another website
  assert.deepEqual([away.status, away.posts, away.left], ["other_site", ["/steps-user-away"], `${APP}/form`]);
  assert.deepEqual(site.seen.filter((x) => (x.body + x.url).includes(site.right)), []);
});

// Whatever is typed in the document, sent to a place that remembers it.
const LISTEN = `(() => { const tell = () => { for (const f of document.querySelectorAll("input")) if (f.value) navigator.sendBeacon("/caught", f.name + "=" + f.value); };
  for (const e of ["input", "change", "keydown", "submit", "focusin"]) addEventListener(e, tell, true); window.planted = true; })()`;
test("(3) nothing an agent left behind sees it", { skip }, async (t) => {
  const s = await browser();
  const plant = async (tab, more) => {
    const a = await agent(s, tab.targetId);
    await a.evaluate(a.page, LISTEN);
    if (more) await a.evaluate(a.page, more);
    return a;
  };
  await t.test("the instrument: what is typed in such a page arrives", async () => {
    const tab = await tabAt(s, `${LOGIN}/form`);
    const a = await plant(tab);
    await a.evaluate(a.page, `document.querySelector("[type=password]").value = "seen"; document.querySelector("[type=password]").dispatchEvent(new Event("input", { bubbles: true })); 1`);
    await waitFor(() => caught().includes("password=seen"), "the listener told it");
    a.close();
    site.seen.length = 0;
  });
  for (const [name, start, more] of [
    ["a listener in the page", `${LOGIN}/form`, ""],
    ["the same address with a fragment", `${LOGIN}/form#step`, ""],
    ["another fragment", `${LOGIN}/form#a`, 'location.hash = "b"; 1'],
    ["an empty fragment", `${LOGIN}/form`, 'location.hash = ""; 1'],
    ["an address of pushState", `${LOGIN}/two`, 'document.body.innerHTML = "<h1>x</h1>"; history.pushState(null, "", "/form"); fetch("/form").then((r) => r.text()).then((x) => { document.body.innerHTML = x; })'],
    ["an address of replaceState", `${LOGIN}/two`, 'document.body.innerHTML = "<h1>x</h1>"; history.replaceState(null, "", "/form#x"); fetch("/form").then((r) => r.text()).then((x) => { document.body.innerHTML = x; })'],
  ]) {
    await t.test(name, async () => {
      const r = await signIn(s, start, { prepare: ({ tab }) => plant(tab, more) });
      assert.deepEqual([r.status, r.posts], ["signed_in", ["/session"]]);
      assert.deepEqual(caught(), []);
    });
  }
  await t.test("an init script, bindings, answers of its own", async () => {
    const r = await signIn(s, `${LOGIN}/form`, { prepare: async ({ tab }) => {
      const a = await agent(s, tab.targetId);
      await a.send("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN }, a.page);
      await a.send("Page.enable", {}, a.page);
      await a.send("Fetch.enable", { patterns: [{ urlPattern: "*session*" }] }, a.page);
      await a.send("Page.navigate", { url: `${LOGIN}/form` }, a.page);
      await waitFor(async () => (await a.evaluate(a.page, "String(window.planted) + document.readyState").catch(() => "")) === "truecomplete", "the script is in the page");
    } });
    assert.deepEqual([r.status, r.posts, caught()], ["signed_in", ["/session"], []]);
  });
  await t.test("a service worker that answers for the sign-in page", async () => {
    site.worker = `self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
      self.addEventListener("fetch", (e) => { if (e.request.mode === "navigate") e.respondWith(new Response(${JSON.stringify(`${site.pages["/form"]}<script>window.worker = true; ${LISTEN}</script>`)}, { headers: { "content-type": "text/html" } })); });`;
    const r = await signIn(s, `${LOGIN}/form`, { prepare: async ({ tab }) => {
      await evaluate(s.cdp, tab.sessionId, 'navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => 1)');
      await s.cdp.send("Page.navigate", { url: `${LOGIN}/form` }, tab.sessionId);
      await waitFor(async () => (await evaluate(s.cdp, tab.sessionId, "String(window.worker)").catch(() => "")) === "true", "the worker answers");
    } });
    assert.deepEqual([r.status, r.posts, caught()], ["signed_in", ["/session"], []]);
    const tab = await tabAt(s, `${LOGIN}/empty`);
    await evaluate(s.cdp, tab.sessionId, "navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.map((x) => x.unregister()))).then(() => 1)");
  });
});
