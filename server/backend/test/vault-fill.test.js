// Filling in a sign-in form (server/vault/fill.js, page.js, field-detector.js, outcome.js): honest pages. What it shares with the others of its kind: fill-world.mjs.
//
//   (1) Honest pages: one approval, one submit, the right outcome — plain forms, frameworks, shadow roots, frames of the same website, two steps, sign-in
//       elsewhere, dialogs. The value handed in is empty afterwards, the browser is open again, the page left is a harmless one.
//   (9) A new worker waits until it is listened to.
//
// Sabotages, each red in the test of its number: `send` twice, `forget` empty, the tree of the document instead of the flat list (1); nobody waits in page.js (9).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-fill.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { bench, browser, skip, strayed, welcomed } from "./fill-world.mjs";
import { waitFor } from "./signin-bench.mjs";
import { LOGIN, WWW } from "./signin-site.mjs";

const { site, B, signIn, evaluate, tabAt } = bench;
const { openTab } = await import("../electron/server/vault/page.js"); // after the bench has set up its folders

test("(1) honest pages: one submit and what came of it", { skip }, async (t) => {
  const s = await browser();
  const wrong = "not-the-password";
  for (const [url, options, status, posts, left, domains = ["example.com"]] of [
    [`${LOGIN}/form`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/form`, { password: wrong }, "rejected", ["/session"], `${LOGIN}/form`],
    [`${LOGIN}/form-200`, {}, "signed_in", ["/session-200"], `${LOGIN}/session-200`],
    [`${LOGIN}/form-200`, { password: wrong }, "rejected", ["/session-200"], `${LOGIN}/form-200`],
    [`${LOGIN}/form-quiet`, {}, "signed_in", ["/session-quiet"], `${LOGIN}/empty`], // the proof shows the way out
    [`${LOGIN}/form-quiet`, { password: wrong }, "unknown", ["/session-quiet"], `${LOGIN}/form-quiet`],
    [`${LOGIN}/form-429`, { password: wrong }, "unknown", ["/session-429"], `${LOGIN}/form-429`],
    [`${LOGIN}/form-locked`, {}, "unknown", ["/session-locked"], `${LOGIN}/locked`],
    [`${LOGIN}/form-confirm`, {}, "second_step", ["/session-confirm"], `${LOGIN}/confirm`], // it stays: the person goes on there
    [`${LOGIN}/form-sso`, {}, "signed_in", ["/session-sso"], "https://www.example.net/home", ["example.com", "example.net"]],
    [`${LOGIN}/form-silly`, {}, "signed_in", ["/session-silly"], `${LOGIN}/home`],
    [`${LOGIN}/hidden-names`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/two-known`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/beside`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/below`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/shadow`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/parts`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/deep`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/no-form`, {}, "signed_in", ["/api/login"], `${LOGIN}/home`],
    [`${LOGIN}/no-form`, { password: wrong }, "rejected", ["/api/login"], `${LOGIN}/no-form`],
    [`${LOGIN}/spa`, {}, "signed_in", ["/api/login"], `${LOGIN}/home`], // loaded again without the password in it
    [`${LOGIN}/spa`, { password: wrong }, "rejected", ["/api/login"], `${LOGIN}/spa`],
    [`${LOGIN}/spa-graphql`, {}, "signed_in", ["/api/always-200"], `${LOGIN}/reports`],
    [`${LOGIN}/spa-graphql`, { password: wrong }, "rejected", ["/api/always-200"], `${LOGIN}/spa-graphql`],
    [`${LOGIN}/spa-silent`, { times: { answer: 2_000 } }, "unknown", [], `${LOGIN}/spa-silent`],
    [`${LOGIN}/steps`, {}, "signed_in", ["/steps-user", "/session"], `${LOGIN}/home`],
    [`${LOGIN}/steps`, { password: wrong }, "unknown", ["/steps-user", "/session"], `${LOGIN}/steps`], // it answers with another form than the one that was sent
    [`${LOGIN}/steps-hidden`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${LOGIN}/dialogs`, { password: wrong, prepare: welcomed }, "rejected", ["/api/login"], `${LOGIN}/dialogs`],
    [`${LOGIN}/inner`, {}, "signed_in", ["/session"], `${LOGIN}/inner`],
    [`${LOGIN}/inner-srcdoc`, {}, "signed_in", ["/session"], `${LOGIN}/home`],
    [`${WWW}/inner-login`, {}, "signed_in", ["/session"], `${WWW}/inner-login`],
  ]) {
    const name = `${url}${options.password ? " (wrong)" : ""}`;
    const r = await signIn(s, url, options);
    assert.deepEqual([r.status, r.posts], [status, posts], name);
    assert.deepEqual(r.domains, status === "signed_in" ? domains : [], name);
    assert.deepEqual(r.value, { username: "", password: "" }, `${name}: the value is let go of`);
    assert.equal(r.left, left, name);
    assert.equal(B.browserLocked(s.id), false, name);
    assert.deepEqual(r.measured.fields, ["username", "password"], name);
    assert.equal(r.measured.origin, new URL(url).host === "www.example.com" ? LOGIN : new URL(url).origin, name);
    await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
  }
  assert.deepEqual(strayed().filter((x) => x !== "login.example.com/home"), [], "nobody else got it"); // the silly website puts it into its own address
  t.diagnostic(`${site.posts().length} requests with a body`);
});

test("(9) nothing a worker sends goes unheard, however quick it is", { skip }, async () => {
  const s = await browser();
  const tab = await tabAt(s, `${LOGIN}/empty`);
  const page = await openTab(s.cdp, tab.targetId, { watch: true });
  const heard = new Set(), many = 20;
  page.on((m) => { if (m.method === "Network.requestWillBeSent") heard.add(new URL(m.params.request.url).pathname); });
  site.seen.length = 0;
  await evaluate(s.cdp, tab.sessionId, `for (let i = 0; i < ${many}; i++) new Worker(URL.createObjectURL(new Blob(["fetch('${LOGIN}/quick-" + i + "', { method: 'POST', body: 'x' })"]))); 1`);
  const sent = () => site.seen.map((x) => x.path).filter((x) => x.startsWith("/quick-"));
  await waitFor(() => sent().length === many, "the instrument: all of them have arrived");
  await waitFor(async () => { await page.send("Runtime.evaluate", { expression: "1" }); return true; }, "what was on its way is here");
  assert.deepEqual(sent().filter((x) => !heard.has(x)), []);
  await page.detach();
});
