// "Save this login?" goes by what the website has answered (electron/server/vault/save-offer.js `follow`, page-listen.js `after`). World as in human-login.test.js; everything else about the
// offer: login-offer.test.js; a website that checks for a while: login-offer-checking.test.js.
//
//   (1) None where the answer was a refusal or an error, whatever the page says and although the form is gone: neither for a login nor for a suggested password. Nor where the page says that something
//       else is amiss, nor where nothing was sent, nor where the form was still there when the person went elsewhere.
//   (2) A page that keeps asking its server for news over a POST after the sign-in is no reason against it, in a page of its own and in one that never loads anew.
//   (3) The keeper of the cookies hears "rejected" only where the website has said so. Where nobody knows, the sign-in counts as open, and the browser of a project gives nothing to the workspace for a while.
//
// Sabotages, each seen red in the test of its number: `bad` ignored, `amiss` ignored, `led` ignored, alone and together with the question whether anything was answered (1); `late` always false (2); the time that
// has run out reported as "rejected" (3).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-offer-answers.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { marker, person, posts, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN } from "./signin-site.mjs";

process.env.CBASE_LOGIN_GONE_MS = "120000";
site.right = marker();
const page = (body, title = "Shop") => `<!doctype html><meta charset=utf-8><title>${title}</title><body>${body}</body>`;
const HOST = "login.example.com";
// It says yes, and the form is still there.
site.pages["/form-stays"] = page(`${site.pages["/form"]}<script>document.forms[0].addEventListener("submit", (e) => { e.preventDefault(); fetch("/session-stays", { method: "POST", body: "{}" }); });</script>`);
site.swap.set(`${HOST}/session-stays`, (_q, r) => { r.writeHead(200, { "set-cookie": "sid=mine; Secure; HttpOnly; Path=/" }); r.end("{}"); });
const never = () => { /* never answered, like a long poll */ };
const offers = (p, from = 0) => p.said("offer").slice(from).filter((o) => o.id).map((o) => o.kind);
/** What was sent is looked after no more. */
const settled = (p, what) => waitFor(() => !p.side().offers.pending, `${what}: it is over`);
async function send(p, t, button) {
  await waitFor(() => p.side().free, "the browser is the person's again"); // right after something was filled in it may still be locked
  await p.press(t, button);
  await waitFor(() => p.side().offers.pending, "it is looked after");
}
async function typeIn(p, t, password) { await p.fillIn(t, { "[name=user]": "ada", "[name=password]": password }); }
/** Notes what the keeper of the cookies hears. */
function keeper(p) {
  const heard = [], l = p.s.logins;
  for (const what of ["typed", "settled"]) { const real = l[what]; l[what] = function (...a) { heard.push([what, a[1]]); return real.apply(this, a); }; }
  return heard;
}

test("(1) an error is no yes", { skip }, async () => {
  const p = await person(), t = await p.tab(`${LOGIN}/empty`);
  const answers = [[500, "<h1>Internal Server Error</h1>"], [419, "<h1>Page Expired</h1>"], [429, "<p>Too many attempts with a wrong password. Try again later.</p>"], [200, "<h1>Your account has been locked</h1>"]];
  for (const [i, [status, body]] of answers.entries()) {
    site.swap.set(`${HOST}/answer-${i}`, (_q, _r, { html }) => html(page(body), status));
    site.pages[`/in-${i}`] = site.pages["/form"].replace("/session", `/answer-${i}`);
    site.pages[`/new-${i}`] = page(`<form method=post action=/answer-${i}><label>Current password <input id=c type=password name=old></label><label>New password <input id=p type=password name=fresh autocomplete=new-password></label><button id=b>Change password</button></form>`);
  }
  process.env.CBASE_LOGIN_GONE_MS = "4000"; // for the one that is never clear; the others end by themselves
  for (const [i, [status]] of answers.entries()) {
    await p.go(t, `${LOGIN}/in-${i}`);
    await typeIn(p, t, "placeholder-wrong");
    await send(p, t, "button");
    await settled(p, `login ${status}`);
    await p.go(t, `${LOGIN}/new-${i}`);
    const id = await p.take(await p.into(t, "#p"));
    await p.gate.approve(id, { "new-password": `Leaf-${crypto.randomBytes(9).toString("hex")}` });
    assert.equal((await p.over(id)).status, "filled");
    await send(p, t, "#b");
    await settled(p, `new ${status}`);
    assert.deepEqual(offers(p), [], `${status}`);
  }
  process.env.CBASE_LOGIN_GONE_MS = "120000";
  // It was sent and answered, and the form was still there when the person went elsewhere.
  await p.go(t, `${LOGIN}/form-stays`);
  await typeIn(p, t, "placeholder-wrong");
  await send(p, t, "button");
  await waitFor(() => p.side().ear.after(t.targetId, p.side().offers.pending).answers.length, "it is answered");
  await p.s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/empty`);
  await settled(p, "left");
  assert.deepEqual(offers(p), []);
  // The browser itself has stopped the form, and the person goes elsewhere.
  site.pages["/needs"] = site.pages["/form"].replace("name=user", "name=user required");
  await p.go(t, `${LOGIN}/needs`);
  await p.fillIn(t, { "[name=password]": "placeholder-wrong" });
  const from = site.seen.length;
  await send(p, t, "button");
  await p.go(t, `${LOGIN}/empty`);
  await settled(p, "never sent");
  assert.deepEqual([posts(from), offers(p)], [[], []]);
});

test("(2) a page that waits for news", { skip }, async () => {
  site.swap.set(`${HOST}/news`, never);
  site.pages["/inside"] = page("<h1>Hello Ada</h1><p>Your reports</p><a href=/logout>Sign out</a><script>fetch('/news', { method: 'POST', body: '{}' });</script>");
  site.swap.set(`${HOST}/session-news`, (_q, _r, { to }) => to("/inside", { "set-cookie": "sid=mine; Secure; HttpOnly; Path=/" }));
  site.pages["/form-news"] = site.pages["/form"].replace("/session", "/session-news");
  site.pages["/spa-news"] = site.pages["/spa"].replace("root.innerHTML = '<h1>Hello</h1>", "fetch('/news', { method: 'POST', body: '{}' }); root.innerHTML = '<h1>Hello</h1>");
  const p = await person({ project: true }), heard = keeper(p), t = await p.tab(`${LOGIN}/form-news`);
  await typeIn(p, t, site.right);
  await send(p, t, "button");
  await settled(p, "a page of its own");
  assert.deepEqual([offers(p), heard], [["login"], [["typed", "signed_in"]]]);
  await waitFor(() => p.s.logins.held, "it may still be saved for the project");
  await p.s.cdp.send("Storage.clearCookies"); // the website leads somebody who is in past its form
  await p.go(t, `${LOGIN}/spa-news`);
  await waitFor(() => p.run(t, "Boolean(document.querySelector('#p'))"), "the form is built");
  await p.fillIn(t, { "#u": "ada", "#p": site.right });
  await waitFor(() => p.run(t, "!document.querySelector('#b').disabled"), "it can be sent");
  const from = p.said("offer").length, asked = site.seen.length;
  await send(p, t, "#b");
  await settled(p, "one that stays");
  assert.deepEqual([posts(asked), offers(p, from)], [["/api/login", "/news"], ["login"]]);
});

test("(3) unknown is not refused", { skip }, async () => {
  const p = await person({ project: true }), heard = keeper(p), t = await p.tab(`${LOGIN}/form`);
  await typeIn(p, t, "placeholder-wrong");
  await send(p, t, "button");
  await settled(p, "refused");
  await waitFor(() => heard.length === 1, "the keeper hears of it");
  assert.deepEqual(heard, [["typed", "rejected"]]);
  // Signed in, and the form is still there.
  process.env.CBASE_LOGIN_GONE_MS = "2500";
  await p.go(t, `${LOGIN}/form-stays`);
  await typeIn(p, t, site.right);
  await send(p, t, "button");
  await settled(p, "still there");
  await waitFor(() => heard.length === 2, "the keeper hears of it");
  assert.deepEqual([heard[1], offers(p)], [["settled", false], []]);
  await waitFor(() => p.s.logins.held, "what this browser changes waits");
  process.env.CBASE_LOGIN_GONE_MS = "120000";
});
