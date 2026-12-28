// A sign-in that is disturbed (server/vault/fill.js): whatever happens, the value is let go of, nothing is sent a second time, no tab keeps the
// password, and the browser is open again — or gone. Real Chromium against signin-site.mjs.
//
//   (1) Nobody answers: at the address, or after the form was sent.
//   (2) The tab crashes, is closed or hangs; the browser ends; the caller gives up; the time is over — before and after the value was typed.
//   (3) Dialogs without end.
//   (4) Another sign-in holds the browser, or there is no browser.
//   (5) A one-time code is waited for and the browser ends, or the caller gives up while it is typed.
//   (6) The time is over while the page is just being read: what had stood there for seconds counts all the same.
//   (7) The page cannot be read for a moment after the last value is in it: the form is sent all the same, once.
//
// Sabotages, each red in the test of its number: `look` without `until` (1); no targetCrashed, no targetDestroyed, no `abort`, no `deadline`, `throwAway` not
// called (2); a look that was cut off taken for one that shows nothing (6); dialogs not answered (3); `forget` left out where the lock is refused (4); `letGo` without deleting (5);
// `look` instead of `lookAgain` in `sentItself`, or in `send` (7).
//
// Waits for states, never for a duration.
// Run:  node --test --test-reporter=tap server/backend/test/vault-fill-broken.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { CODE, LOGIN } from "./signin-site.mjs";
import { startBench, waitFor } from "./signin-bench.mjs";

const bench = await startBench();
const { site, B, signIn, tabAt, enterCode, inside, measureHeld, fillForm, readable } = bench;
const skip = site.there ? false : "Chromium missing";
test.after(() => bench.close());
let shared = null;
const browser = async () => (shared && B.getBrowser(shared.id) ? shared : (shared = await bench.browser()));
const never = (_q, r) => { site.holding.add(r); };
const posted = (p) => waitFor(() => site.posts(p).length > 0, `${p} is asked`);
const EMPTY = { username: "", password: "" };
const SHORT = { load: 1_500, form: 3_000, answer: 1_500 };
test.beforeEach(() => { site.seen.length = 0; site.swap.clear(); });

async function harmless(s, r, name) {
  assert.deepEqual(r.value, EMPTY, `${name}: the value is let go of`);
  assert.equal(B.browserLocked(s.id), false, name);
  assert.ok(!(await readable(s)).includes(site.right), `${name}: nothing to read any more`);
}

test("(1) nobody answers", { skip }, async () => {
  const s = await browser();
  const before = await signIn(s, `${LOGIN}/form`, { between: () => { site.swap.set("login.example.com/form", never); }, times: SHORT });
  assert.deepEqual([before.status, before.posts], ["timeout", []]);
  site.swap.clear();
  await harmless(s, before, "at the address");
  site.swap.set("login.example.com/session", never);
  const after = await signIn(s, `${LOGIN}/form`, { times: SHORT });
  assert.deepEqual([after.status, after.posts], ["unknown", ["/session"]], "sent is sent: nobody can say that nothing has happened");
  await harmless(s, after, "after sending");
});

test("(2) the tab, the browser or the caller goes", { skip }, async (t) => {
  for (const [name, does, status, { page = "/form", asks = "/session", ...options } = {}] of [
    ["the tab crashes", async (s) => { void (await inside(s))("Page.crash").catch(() => {}); }, "unknown", { page: "/spa", asks: "/api/login" }], // not while a document is being fetched: Chromium holds commands back then
    ["the tab is closed", async (s, tab) => { await s.cdp.request(s.cdp.holder, "Target.closeTarget", { targetId: tab.targetId }); }, "unknown"],
    ["the caller gives up", async (_s, _tab, control) => { control.abort(); }, "unknown"],
    ["the time is over", async () => {}, "unknown", { times: { whole: 4_000 } }],
  ]) {
    await t.test(`${name}, after the password was sent`, async () => {
      const s = await browser();
      const control = new AbortController();
      await tabAt(s, `${LOGIN}/empty`);
      site.swap.set(`login.example.com${asks}`, never);
      const r = await signIn(s, `${LOGIN}${page}`, { ...options, request: { signal: control.signal }, during: async ({ tab }) => { await posted(asks); await does(s, tab, control); } });
      assert.deepEqual([r.status, r.posts], [status, [asks]]);
      await harmless(s, r, name);
    });
  }
  for (const [name, does] of [
    ["the tab crashes", async (s) => { void (await inside(s))("Page.crash").catch(() => {}); }],
    ["the caller gives up", async (_s, control) => { control.abort(); }],
  ]) {
    await t.test(`${name}, before anything was typed`, async () => {
      const s = await browser();
      const control = new AbortController();
      const tab = await tabAt(s, `${LOGIN}/form`);
      site.seen.length = 0;
      site.swap.set("login.example.com/form", never);
      const r = await signIn(s, `${LOGIN}/form`, { tab, look: false, times: SHORT, request: { signal: control.signal }, during: async () => { await waitFor(() => site.seen.some((x) => x.path === "/form"), "it is being loaded"); await does(s, control); } });
      site.swap.clear();
      assert.ok(["page_changed", "timeout"].includes(r.status), r.status); // the load may go on in a new process of the tab
      assert.deepEqual(r.posts, []);
      await harmless(s, r, name);
    });
  }
  await t.test("the caller has already given up", async () => {
    const s = await browser();
    const r = await signIn(s, `${LOGIN}/form`, { request: { signal: AbortSignal.abort() } });
    assert.deepEqual([r.status, r.posts], ["page_changed", []]);
    await harmless(s, r, "given up");
  });
  await t.test("the page hangs for good with the password in it", async () => {
    const s = await browser();
    await tabAt(s, `${LOGIN}/empty`);
    const r = await signIn(s, `${LOGIN}/hangs`, { times: { answer: 1_500, whole: 5_000, leave: 1_500 } });
    assert.equal(r.status, "unknown");
    assert.equal(r.posts.length, 1);
    await harmless(s, r, "hangs");
  });
  await t.test("the browser ends", async () => {
    const s = await browser();
    site.swap.set("login.example.com/session", never);
    const r = await signIn(s, `${LOGIN}/form`, { during: async () => { await posted("/session"); s.proc.kill("SIGKILL"); } });
    assert.deepEqual([r.status, r.value, B.getBrowser(s.id)], ["unknown", EMPTY, null]);
    await s.end;
  });
});

test("(3) dialogs without end", { skip }, async () => {
  const s = await browser();
  const r = await signIn(s, `${LOGIN}/storm`, { look: false, times: { whole: 15_000 } });
  assert.ok(["signed_in", "page_changed", "timeout", "unknown"].includes(r.status), r.status);
  assert.ok(r.posts.length <= 1);
  await s.cdp.send("Target.createTarget", { url: "about:blank" });
  for (const x of (await s.cdp.send("Target.getTargets")).targetInfos) if (x.url.endsWith("/storm")) await s.cdp.send("Target.closeTarget", { targetId: x.targetId });
  await harmless(s, r, "dialogs");
});

test("(4) no browser to be had", { skip }, async () => {
  const s = await browser();
  const lock = await B.lockBrowser(s.id);
  for (const [id, status] of [[s.id, "timeout"], ["00000000-0000-4000-8000-000000000000", "page_changed"]]) {
    const value = { username: "ada", password: site.right };
    assert.deepEqual(await fillForm(id, { purpose: "login", url: `${LOGIN}/form`, origin: LOGIN, topOrigin: LOGIN, fields: ["username", "password"] }, value), { status, domains: [] });
    assert.deepEqual(value, EMPTY);
  }
  await lock.unlock();
});

test("(5) while a one-time code is waited for", { skip }, async (t) => {
  await t.test("the caller gives up when it is there", async () => {
    const s = await browser();
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal(r.status, "code_needed");
    const { status } = await enterCode(s, measureHeld(s.id), CODE, { tab: r.tab, signal: AbortSignal.abort() });
    assert.equal(status, "unknown");
    assert.equal(measureHeld(s.id), null);
    await harmless(s, r, "given up");
  });
  await t.test("the browser ends", async () => {
    const s = await browser();
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal(r.status, "code_needed");
    s.proc.kill("SIGKILL");
    await s.end;
    const { status } = await enterCode(s, { url: `${LOGIN}/three`, origin: LOGIN, topOrigin: LOGIN }, CODE, { tab: r.tab });
    assert.equal(status, "unknown");
    assert.equal(measureHeld(s.id), null);
  });
});

// A page that asks its server something new all the time never comes to rest, so the verdict is given at the end of the time. The tenth reading of what it says never
// comes back: the time ends in the middle of it.
test("(6) the time is over in the middle of a look", { skip }, async (t) => {
  const s = await browser(), request = s.cdp.request.bind(s.cdp);
  site.swap.set("login.example.com/session", (_q, r) => r.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=1; Secure; HttpOnly; Path=/" })
    .end(`<!doctype html><title>Harbour</title><a href=/logout>Sign out</a><h1>Hello</h1><script>setInterval(() => fetch("/tick", { method: "POST", body: performance.now() }), 200)</script>`));
  site.swap.set("login.example.com/tick", (_q, r) => r.writeHead(200).end("{}"));
  let looks = 0;
  t.mock.method(s.cdp, "request", (who, method, params, sessionId) => {
    const reads = method === "Runtime.callFunctionOn" && params.arguments?.[0]?.value === "text" && site.posts("/session").length > 0;
    return reads && ++looks === 10 ? new Promise(() => {}) : request(who, method, params, sessionId);
  });
  const r = await signIn(s, `${LOGIN}/form`, { times: { answer: 6_000, stood: 500 } });
  assert.deepEqual([r.status, looks >= 10], ["signed_in", true]);
  await harmless(s, r, "cut off");
});

// A page that builds itself anew just when it is read: the browser has no answer about it at that moment. That is no sign that the form has gone out.
test("(7) the page cannot be read for a moment when the password is in it", { skip }, async (t) => {
  for (const [name, nth] of [["when it is asked whether it has sent the form itself", 1], ["right before the button is pressed", 2]]) await t.test(name, async (t) => {
    const s = await browser(), request = s.cdp.request.bind(s.cdp);
    let typed = false, looks = 0;
    t.mock.method(s.cdp, "request", async (who, method, params, sessionId) => {
      if (method === "DOM.getFlattenedDocument" && typed && ++looks === nth) throw new Error("the document was just replaced");
      const r = await request(who, method, params, sessionId);
      if (method === "Runtime.callFunctionOn" && params.arguments?.[0]?.value === "put" && params.arguments[1].value.last) typed = true;
      return r;
    });
    const r = await signIn(s, `${LOGIN}/form`);
    assert.deepEqual([r.status, r.posts.filter((p) => p !== "/tick"), looks > nth], ["signed_in", ["/session"], true]); // (6) may still ask in another tab
    await harmless(s, r, name);
  });
});
