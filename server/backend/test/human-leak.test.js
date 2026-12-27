// Does a password turn up anywhere that belongs to a person at the streamed browser: one of the vault that is filled in for them, one that is suggested, one they type themselves and are asked to
// save? One random marker is all of them. Meanwhile and afterwards everything is searched that anybody but the website and the device could read (leak-search.mjs): the arguments of all
// processes, the output of the server, what a viewer hears, the event stream, the answers of every route, the pictures of the tabs, the files of the server and of the profile.
//
//   (1) Nothing is found, also where it goes wrong: refused, stopped while it waits for the code, a page that is gone, an offer nobody takes, an agent that comes.
//       What an agent reads that is let in afterwards is among it: the tabs with their fields, their history, the console.
//   (2) Nor has what was listening in the page kept anything.
//
// Sabotages, each seen red in the test of its number: the password in the event of an offer, `ready` without `takeOut` (1); `cbaseStop` that does not empty what a
// listener has kept (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/human-leak.test.js
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { DIRS } from "../electron/server/app-state.js";
import { captureTabScreenshot, closeUserBrowser, readyForAgent } from "../electron/server/browsers.js";
import { LISTEN } from "../electron/server/vault/field-detector.js";
import { gateClient } from "./cdp-client.mjs";
import { filesWith, watch } from "./leak-search.mjs";
import { newKey, person, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN } from "./signin-site.mjs";

process.env.CBASE_LOGIN_GONE_MS = "120000";
site.pages["/join"] = '<!doctype html><title>Shop</title><form method=post action=/joined><input id=n type=email name=mail><input id=p type=password name=password autocomplete=new-password><button>Create account</button></form>';

test("(1) nothing of it stands anywhere", { skip }, async () => {
  const p = await person(), secret = site.right, { s } = p;
  const eyes = watch(secret, null);
  const events = await fetch(`${p.base}/api/events`), reader = events.body.getReader();
  void (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; eyes.see("event stream", Buffer.from(value)); } })().catch(() => {});
  const gate = async (id, value) => { const r = await p.gate.approve(id, value); eyes.see("answer of a delivery", JSON.stringify(r)); eyes.see("answer of the outcomes", JSON.stringify(await p.gate.outcomes(id))); };
  const form = (t) => p.into(t, "[name=password]").then((f) => p.take(f));

  // Of the vault: taken, refused, and given up while the browser waits for the code.
  const t = await p.tab(`${LOGIN}/form`);
  let id = await form(t);
  await gate(id, { username: "ada", password: secret });
  assert.equal((await p.over(id)).status, "signed_in");
  site.right = "another-one";
  await s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/form`);
  id = await form(t);
  await gate(id, { username: "ada", password: secret });
  assert.equal((await p.over(id)).status, "rejected");
  await p.go(t, `${LOGIN}/three`);
  id = await form(t);
  await gate(id, { username: "ada", password: secret });
  await p.state(id, "code");
  await p.ask("DELETE", "/login");
  await p.over(id);
  await waitFor(() => p.side().ear, "the browser is free");
  site.right = secret;

  // Typed by hand: offered, taken once, and one nobody takes.
  await p.go(t, `${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": secret });
  await p.press(t, "button");
  let offer = await waitFor(() => p.last("offer")?.id && p.last("offer"), "it is offered");
  eyes.see("a sealed password", JSON.stringify((await p.ask("POST", `/offers/${offer.id}/take`, { publicKey: newKey().getPublicKey().toString("base64url") })).json));
  await s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/form`);
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": secret });
  await p.press(t, "button");
  offer = await waitFor(() => p.last("offer")?.id && p.last("offer"), "it is offered again");

  // Suggested, and still in the page when an agent comes.
  await s.cdp.send("Storage.clearCookies");
  const join = await p.tab(`${LOGIN}/join`);
  id = await p.take(await p.into(join, "#p"));
  await gate(id, { "new-password": secret });
  assert.equal((await p.over(id)).status, "filled");
  assert.equal(await p.value(join, "#p"), secret, "the instrument: it is in the page");
  for (const tab of s.tabs.values()) await captureTabScreenshot(s, tab).then((x) => eyes.see("a picture", JSON.stringify(x)), () => {});
  const hold = p.agent();
  await readyForAgent(s.id);
  const a = await gateClient(s.cdp);
  for (const target of await a.pages()) {
    const page = await a.attach(target.targetId);
    for (const m of ["Runtime.enable", "Log.enable"]) await a.send(m, {}, page);
    eyes.see("a tab", [target.url, target.title, JSON.stringify(await a.send("Page.getNavigationHistory", {}, page)),
      await a.evaluate(page, "[...document.querySelectorAll('input')].map((e) => e.value).join() + document.documentElement.outerHTML")].join("\n"));
  }
  eyes.see("what an agent heard", JSON.stringify(a.events));
  a.close();
  hold.approve();
  eyes.see("what a viewer heard", JSON.stringify(p.events));
  for (const where of ["/api/browsers", `/api/chats/${p.chat.id}`, `/api/chats/${p.chat.id}/logins`]) eyes.see(`answer of ${where}`, await (await fetch(`${p.base}${where}`)).text());
  eyes.see("files, while it runs", filesWith(s.profileDir, secret, [DIRS.data]).found.length ? secret : "");
  await closeUserBrowser(s.scopeKey);
  await reader.cancel();
  const { found, read } = filesWith(s.profileDir, secret, [DIRS.data, path.dirname(DIRS.scratch)]);
  assert.deepEqual([await eyes.stop(), found], [[], []]);
  assert.ok(read > 50 && eyes.samples() > 1, `${read} files, ${eyes.samples()} samples`);
});

test("(2) a listener that was stopped has kept nothing", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  // In a world of its own as in page-listen.js, but asked by hand: a form is sent while nobody asks.
  const { frameTree } = await p.send(t, "Page.getFrameTree");
  const { executionContextId: contextId } = await p.send(t, "Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "of-this-test" });
  const ask = async (expression) => (await p.send(t, "Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: true })).result.value;
  await ask(LISTEN);
  await p.run(t, "document.forms[0].addEventListener('submit', (e) => e.preventDefault())");
  await p.fillIn(t, { "[name=user]": "ada", "[name=password]": site.right });
  await p.press(t, "button");
  const told = await ask("cbaseNext()");
  assert.equal(told.filter((m) => m.what === "sent").at(-1).password, site.right, "the instrument: it is told");
  await p.press(t, "button");
  await ask("cbaseStop()");
  assert.equal(await ask("cbaseNext()"), null);
  await p.press(t, "button");
  assert.equal(await ask("cbaseNext()"), null, "and it hears nothing any more");
});
