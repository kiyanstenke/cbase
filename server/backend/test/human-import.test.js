// A person at the streamed browser is being offered a login, or signs in, while sign-ins from their own browser come in for the same place (electron/server/logins/import.js, session.js `renew`;
// electron/server/vault/human.js). World as in human-login.test.js.
//
//   (1) An import into the browser that is open, whose Local Storage a tab of its own writes, takes nothing away from the person: what is offered at the field stays, with the same id, and is filled in
//       where it stands, in the second of two steps.
//   (2) While the browser waits for a code nothing comes in, and as soon as the sign-in is over it does, beside the one the person has made; also when it is called off.
//
// Sabotages, each seen red in the test of its number: `background: true` left out of browser-steps.js `writingTab` (1); the reading at the end of session.js `signedIn` left out, `maybeFree` out of `unlockBrowser` (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/human-import.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { browserLocked } from "../electron/server/browsers.js";
import * as stock from "../electron/server/logins/stock.js";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { gets, person, site, skip, waitFor } from "./human-world.mjs";
import { ok } from "./server-harness.mjs";
import { LOGIN } from "./signin-site.mjs";

const OTHER = "www.example.net", TOKEN = "placeholder-brought";
/** One website into the workspace of `p` → the answer. */
async function bring(p) {
  const post = (way, body) => ok(`${p.base}/api/logins/${way}`, { method: "POST", body: JSON.stringify(body) });
  const { importId, publicKey } = await post("import", { scope: { kind: "workspace", id: p.ws.id } }), n = 0, at = "example.net";
  const value = {
    source: { browser: "chrome", profile: "Default", profileLabel: "", device: "" }, storage: [{ origin: `https://${OTHER}`, items: [["token", TOKEN]] }],
    cookies: [{ name: "brought", value: TOKEN, domain: OTHER, path: "/", secure: true, expires: Math.floor(Date.now() / 1000) + 86_400 }],
  };
  return post(`import/${importId}`, { n, site: at, sealed: sealFill(value, publicKey, boundData("import", { importId, n, site: at }), { kind: "import" }) });
}
const names = async (p) => (await p.s.cdp.send("Storage.getCookies")).cookies.map((c) => c.name).sort();
const kept = (p) => stock.cookiesOf(`ws:${p.ws.id}`).map((r) => r.cookie.name).sort();

test("(1) at a field", { skip }, async () => {
  const p = await person(), t = await p.tab(`${LOGIN}/steps`);
  await p.fillIn(t, { "[name=user]": "ada@example.com" });
  await p.enter(t);
  await waitFor(async () => (await p.run(t, "document.readyState + location.pathname").catch(() => "")) === "complete/steps-password", "the second step");
  const field = await p.into(t, "[name=password]"), told = p.said("field").length, loads = gets("/steps-password");
  const answer = await bring(p);
  assert.deepEqual([answer.live, answer.waits, answer.storage.kept, await names(p)], [1, 0, 1, ["brought"]]);
  await waitFor(() => p.s.tabs.size === 2, "the tab that wrote is gone"); // the empty one it began with, and the person's
  assert.deepEqual([p.said("field").length, p.last("field").id], [told, field.id], "it is still offered");
  const id = await p.take(field);
  await p.gate.approve(id, { password: site.right });
  assert.equal((await p.over(id)).status, "signed_in");
  assert.equal(gets("/steps-password"), loads, "where it stands: the page was not loaded anew");
  assert.deepEqual([await names(p), kept(p)], [["brought", "sid"], ["brought"]], "both are there; the one of the website ends with the browser");
});

test("(2) while it waits for a code", { skip }, async () => {
  const p = await person(), t = await p.tab(`${LOGIN}/three`);
  for (const { key } of stock.cookiesOf(`ws:${p.ws.id}`)) stock.saveCookies(`ws:${p.ws.id}`, { put: [], gone: [key] }, Date.now());
  await p.s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/three`);
  const id = await p.take(await p.into(t, "[name=password]"));
  await p.gate.approve(id, { username: "ada", password: site.right });
  await p.state(id, "code");
  const answer = await bring(p);
  assert.deepEqual([answer.live, answer.waits, browserLocked(p.s.id)], [0, 1, true]);
  await p.gate.approve(id, { code: "246810" });
  assert.equal((await p.over(id)).status, "signed_in");
  await p.s.logins.reading; // the one after the sign-in; the next would be two minutes later
  assert.deepEqual([await names(p), kept(p)], [["brought", "sid"], ["brought"]], "it has come in, and the person is signed in");
  // Called off instead: with the lock.
  await p.s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/three`);
  const next = await p.take(await p.into(t, "[name=password]"));
  await p.gate.approve(next, { username: "ada", password: site.right });
  await p.state(next, "code");
  assert.equal((await bring(p)).waits, 1);
  await p.ask("DELETE", "/login");
  await waitFor(() => !browserLocked(p.s.id), "the browser is given back");
  await p.s.logins.reading;
  assert.deepEqual(await names(p), ["brought"]);
});
