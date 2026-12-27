// "Save this login?" for a person who signs in by hand in the streamed browser (electron/server/vault/save-offer.js, field-detector.js `LISTEN`). World as in human-login.test.js.
//
//   (1) Offered once the form is gone: by the button, by Enter, in a page that never loads anew; with the name of the step before. The event names the website and the name, never the password;
//       a device gets that sealed, once, and with it website, name and place. The cookies of that sign-in are kept as those of one nobody has an entry for.
//   (2) None: a wrong password, also where the page answers without a form; a form that is still there; a password that was only typed.
//   (3) None: an agent held the browser between the typing and the sending, or what stands in the field was there before anybody listened; a page that sends a form by itself; what cbase has filled in.
//   (4) Over: taken, turned down, a newer one, an agent, nobody watches; a key that is none changes nothing.
//   (5) The routes: once the offer is over 410; an unknown browser has none.
//
// Sabotages, each seen red in the test of its number: `name` not remembered, the password in the event, `end` left out of `take`, `what` left out of its answer (1); `wrong` ignored, `stillThere` always false (2);
// `foreign` ignored in the page, the question for a press left out, `own` always true (3); `drop` empty (4).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-offer.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { newReceiver } from "../electron/server/vault/sealed.js";
import { marker, newKey, person, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN } from "./signin-site.mjs";

process.env.CBASE_LOGIN_GONE_MS = "120000"; // a test that waits for an offer waits for that, not for a clock
const typed = marker();
site.right = typed;
const offered = (p, before = 0) => waitFor(() => p.said("offer").length > before && p.last("offer").id && p.last("offer"), "it is offered");
const forgets = (p) => p.s.cdp.send("Storage.clearCookies");
/** It was sent, and nothing is looked after any more. */
async function givenUp(p, what) {
  await waitFor(() => p.side().offers.pending, `${what}: it is looked after`);
  await waitFor(() => !p.side().offers.pending, `${what}: it is given up`);
}

test("(1) offered once the website has taken it", { skip }, async () => {
  const p = await person({ project: true });
  const t = await p.tab(`${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": typed });
  assert.equal(p.said("offer").length, 0);
  await p.press(t, "button");
  const offer = await offered(p);
  const what = { origin: LOGIN, username: "ada", kind: "login", workspaceId: p.ws.id, projectId: p.project.id };
  assert.deepEqual({ ...offer, id: "", until: 0 }, { id: "", ...what, until: 0 });
  assert.ok(!JSON.stringify(p.events).includes(typed), "no password in what a viewer hears");
  await waitFor(() => p.s.logins.signedInAt.has("example.com"), "the keeper of the cookies knows of it");
  const device = newKey();
  const key = device.getPublicKey().toString("base64url");
  const got = await p.ask("POST", `/offers/${offer.id}/take`, { publicKey: key });
  const { sealed, ...told } = got.json;
  assert.deepEqual([got.status, told], [200, what], "a device that was told nothing but the id hears the rest from here");
  const reader = newReceiver(device.getPrivateKey(), "save");
  assert.deepEqual(reader.open(sealed, { offerId: offer.id, origin: LOGIN, username: "ada" }), { password: typed });
  assert.equal(reader.open(sealed, { offerId: offer.id, origin: LOGIN, username: "eve" }), null, "bound to the name");
  assert.deepEqual((await p.ask("POST", `/offers/${offer.id}/take`, { publicKey: key })).json.code, "OVER", "once");
  assert.deepEqual(p.last("offer"), { id: null });
  // By Enter, in a page that stays where it is.
  await forgets(p);
  await p.go(t, `${LOGIN}/spa`);
  await waitFor(() => p.run(t, "Boolean(document.querySelector('#p'))"), "the form is built");
  await p.fillIn(t, { "#u": "bea", "#p": typed });
  let n = p.said("offer").length;
  await waitFor(() => p.run(t, "!document.querySelector('#b').disabled"), "it can be sent");
  await p.enter(t);
  assert.equal((await offered(p, n)).username, "bea");
  // The name of the step before.
  await forgets(p);
  await p.go(t, `${LOGIN}/steps`);
  await p.fillIn(t, { "[name=user]": "cleo@example.com" });
  await p.press(t, "button");
  await waitFor(async () => (await p.address(t)) === `${LOGIN}/steps-password`, "the second step");
  await waitFor(() => p.run(t, "document.readyState === 'complete' && Boolean(document.querySelector('[name=password]'))"), "it is loaded");
  await p.fillIn(t, { "[name=password]": typed });
  n = p.said("offer").length;
  await p.press(t, "button");
  assert.equal((await offered(p, n)).username, "cleo@example.com");
  assert.ok(!JSON.stringify(p.events).includes(typed));
});

test("(2) not while the website has not taken it", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": "placeholder-wrong" });
  await p.press(t, "button");
  await givenUp(p, "refused");
  // The answer is a page without a form.
  site.pages["/refused"] = "<!doctype html><title>Sign in</title><h1>Sign in</h1><p class=error>Wrong user name or password.</p><a href=/form>Back</a>";
  site.swap.set("login.example.com/session-refused", (_q, _r, { to }) => to("/refused"));
  site.pages["/form-refused"] = site.pages["/form"].replace("/session", "/session-refused");
  await p.go(t, `${LOGIN}/form-refused`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": "placeholder-wrong" });
  await p.press(t, "button");
  await givenUp(p, "refused on another page");
  // The page asks for something, and the form stays.
  process.env.CBASE_LOGIN_GONE_MS = "2500";
  await p.go(t, `${LOGIN}/spa-silent`);
  await waitFor(() => p.run(t, "Boolean(document.querySelector('#p'))"), "the form is built");
  await p.fillIn(t, { "#u": "ada", "#p": typed });
  await p.enter(t);
  await givenUp(p, "still there");
  process.env.CBASE_LOGIN_GONE_MS = "120000";
  // Typed and left.
  await p.go(t, `${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": typed });
  await p.go(t, `${LOGIN}/empty`);
  assert.deepEqual([p.said("offer"), p.side().offers.pending], [[], null]);
});

test("(3) not what somebody else has typed or sent", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": typed });
  p.agent().approve();
  await p.press(t, "button");
  await waitFor(async () => (await p.address(t)) === `${LOGIN}/home`, "it was sent and answered");
  assert.equal(p.side().offers.pending, null, "an agent was here in between");
  // By hand into a field that was full.
  await forgets(p);
  const other = await p.tab(`${LOGIN}/form`);
  const hold = p.agent();
  await p.run(other, "document.querySelector('[name=password]').value = 'left-by-an-agent-'");
  hold.approve();
  await p.fillIn(other, { "[name=user]": "ada", "[name=password]": "x" });
  await p.press(other, "button");
  await waitFor(() => p.run(other, "document.body.innerText.includes('Wrong')").catch(() => false), "it was sent");
  assert.equal(p.side().offers.pending, null, "nor what stood there before");
  // The page sends it, nobody has pressed anything for a while.
  await p.go(t, `${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": typed });
  const heard = [], real = p.side().offers.sent;
  p.side().offers.sent = function (at, m, ear) { heard.push(m.by); return real.call(this, at, m, ear); };
  p.s.humanAt = Date.now() - 60_000;
  await p.run(t, "document.forms[0].requestSubmit()");
  await waitFor(() => heard.includes("submit"), "the page has told of it");
  assert.equal(p.side().offers.pending, null, "nor what a page sends by itself");
  await waitFor(async () => (await p.address(t)) === `${LOGIN}/home`, "it is answered");
  // What cbase has filled in.
  await forgets(p);
  await p.go(t, `${LOGIN}/form`);
  const id = await p.take(await p.into(t, "[name=password]"));
  await p.gate.approve(id, { username: "ada", password: typed });
  assert.equal((await p.over(id)).status, "signed_in");
  assert.deepEqual([p.said("offer"), p.side().offers.pending], [[], null]);
});

test("(4) and (5) when it is over", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  const once = async () => {
    await forgets(p);
    await p.go(t, `${LOGIN}/form`);
    await p.fillIn(t, { "[name=user]": "ada", "[name=password]": typed });
    const n = p.said("offer").length;
    await p.press(t, "button");
    return offered(p, n);
  };
  const key = newKey().getPublicKey().toString("base64url");
  const taken = async (o) => { const r = await p.ask("POST", `/offers/${o.id}/take`, { publicKey: key }); return r.json.code ?? r.status; };
  let o = await once();
  assert.deepEqual((await p.ask("POST", `/offers/${o.id}/take`, { publicKey: "AAAA" })).status, 400);
  assert.deepEqual((await p.ask("POST", `/offers/${o.id}/take`, {})).status, 400, "a key that is none, and it stays");
  assert.deepEqual(await p.ask("DELETE", `/offers/${o.id}`), { status: 200, json: { ok: true } });
  assert.deepEqual([p.last("offer"), await taken(o)], [{ id: null }, "OVER"]);
  o = await once();
  const next = await once();
  assert.deepEqual([o.id === next.id, await taken(o)], [false, "OVER"], "one at a time");
  p.agent().approve();
  assert.deepEqual([p.last("offer"), await taken(next)], [{ id: null }, "OVER"], "an agent has come");
  o = await once();
  p.viewer.close();
  assert.equal(await taken(o), "OVER", "nobody watches");
  await p.watch();
  o = await once();
  assert.equal(await taken(o), 200);
  const r = await fetch(`${p.base}/api/browsers/00000000-0000-0000-0000-000000000000/offers/${o.id}/take`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(r.status, 410);
});
