// A login of the vault for a person at the browser (electron/server/vault/human.js), with the real server, a real Chromium and websites that want the password; the gateway's place is taken by
// login-harness.mjs, its reading of an opening by its own code.
//
//   (1) What a viewer hears of a field: once the person has stepped into it, where it lies in the window, whose it is. Not when the page moves the focus, not for a field nobody can see, not
//       while an agent holds the browser or nobody watches; it is gone with the page, and a viewer that joins hears what stands.
//   (2) Filled in where it stands: the second of two steps, without loading the page anew, sent once; "back" is empty and what the value was typed into is gone.
//   (3) A page an agent has been near: the form its address shows is offered, and filled in there; one that is only there after a step is not.
//   (4) An agent that comes between the opening and the delivery, or a page that has gone elsewhere: nothing is typed.
//   (5) Where an agent waits for the same sign-in its request is the one that is answered, and it is woken.
//   (6) One request per browser; what is over is known as over, what never was as unknown; the routes say no in the contract's words.
//
// Sabotages, each seen red in the test of its number: every focus counts, `rect` without the frame around it (1); the page is loaded anew also when it is untouched, `cleanUp` left out (2); the
// question for an agent's page left out (`cleanAt` ignored) (3); no question for the agent in `deliver`, none for the document in `open` (4); the agent's row not looked for (5); one that is over
// stays in the list (6). The one-time code, and how the browser is given back: human-code.test.js.
//
// Run:  node --test --test-reporter=tap server/backend/test/human-login.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { attachDisplay, browserLocked } from "../electron/server/browsers.js";
import * as store from "../electron/server/store.js";
import { setLoginWake } from "../electron/server/vault/requests.js";
import { openedRequest } from "../../gateway/vault-grants.js";
import { gateClient } from "./cdp-client.mjs";
import { gets, person, posts, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN, WWW } from "./signin-site.mjs";

const ADA = () => ({ username: "ada", password: site.right });

test("(1) a field, once the person has stepped into it", { skip }, async () => {
  const p = await person({ project: true });
  const t = await p.tab(`${LOGIN}/form`);
  const side = p.side(), heard = [], real = side.said;
  side.said = function (at, m) { heard.push(m.what); return real.call(this, at, m); };
  await waitFor(() => side.ear.hears(t.targetId), "somebody listens");
  await p.run(t, "document.querySelector('[name=password]').blur(); document.querySelector('[name=password]').focus()");
  await waitFor(() => heard.includes("focus"), "the page has moved the focus");
  assert.deepEqual([side.wanted, side.looking, p.said("field")], [null, null, []], "the page alone brings nothing up");
  const f = await p.into(t, "[name=password]");
  const at = await p.run(t, "(() => { const b = document.querySelector('[name=password]').getBoundingClientRect(); return { x: b.x, y: b.y + outerHeight - innerHeight, w: b.width, h: b.height }; })()");
  for (const k of ["x", "y", "w", "h"]) assert.ok(Math.abs(f.rect[k] - at[k]) <= 1, `${k}: ${f.rect[k]} instead of ${at[k]}`);
  assert.deepEqual({ ...f, id: "", rect: 0 }, { id: "", kind: "login", origin: LOGIN, topOrigin: LOGIN, workspaceId: p.ws.id, projectId: p.project.id, rect: 0, requestId: null });
  const other = [];
  const late = await attachDisplay(p.s.id, { send: (x) => other.push(JSON.parse(x)), sendBinary() {}, buffered: () => 0, close() {} }, {});
  assert.deepEqual(other.filter((e) => e.event === "field").map((e) => e.data), [f], "a viewer that joins hears of it");
  late.close();
  // A press beside the page, in Chrome's own part of the window, or a shortcut may have changed the tab; copying has not.
  p.viewer.input({ t: "key", key: "v", meta: true });
  assert.equal(p.last("field").id, f.id);
  p.viewer.input({ t: "key", key: "Tab", ctrl: true });
  assert.deepEqual(p.last("field"), { id: null });
  assert.ok((await p.into(t, "[name=password]")).id);
  p.viewer.input({ t: "down", x: 200, y: 10 });
  assert.deepEqual(p.last("field"), { id: null });
  await p.into(t, "[name=password]");
  // An agent comes: gone at once, and nothing is offered while it is there.
  const hold = p.agent();
  assert.deepEqual(p.last("field"), { id: null });
  assert.equal((await p.ask("POST", "/login", { field: f.id })).json.code, "AGENT");
  hold.approve();
  // The page goes elsewhere: gone.
  await p.go(t, `${LOGIN}/empty`);
  const inner = await p.tab(`${WWW}/inner-login`);
  const box = await waitFor(async () => { try { return await p.run(inner, "(() => { const b = document.querySelector('iframe').getBoundingClientRect(); return { x: b.x, y: b.y + outerHeight - innerHeight }; })()"); } catch { return null; } }, "the frame");
  await waitFor(() => p.side().ear?.from, "it listens again");
  const framed = await intoFrame(p, inner);
  assert.ok(framed.rect.x > box.x && framed.rect.y > box.y + 5, "a field in a frame lies where the frame lies");
  assert.deepEqual([framed.origin, framed.topOrigin], [LOGIN, WWW]);
  await p.go(inner, `${LOGIN}/empty`);
  await waitFor(() => p.last("field").id === null, "gone with its page");
  const hidden = await p.tab(`${LOGIN}/transparent`);
  assert.equal(await p.nothingAt(hidden, "[name=password]"), null);
  p.viewer.close();
  assert.equal(p.side().ear, null, "nobody watches: nobody listens");
});
// Into the first field of the frame, by a click on the page around it.
async function intoFrame(p, t) {
  for (let i = 0; i < 20; i++) {
    const [x, y] = await p.run(t, "(() => { const b = document.querySelector('iframe').getBoundingClientRect(); return [b.x + 150, b.y + 22]; })()");
    p.viewer.input({ t: "down", x, y: y + 140, b: 0 });
    for (const type of ["mousePressed", "mouseReleased"]) await p.send(t, "Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    for (let n = 0; n < 80; n++) { if (p.last("field")?.id) return p.last("field"); await new Promise((r) => { setTimeout(r, 25); }); }
  }
  throw new Error("nothing was offered in the frame");
}

test("(2) the second of two steps, where it stands", { skip }, async () => {
  site.pages["/two-steps"] = `<!doctype html><title>Sign in</title><form method=post action=/session><input id=u name=user autocomplete=username><input id=p name=password type=password hidden><button id=b>Next</button></form><script>
    window.step = 1; document.forms[0].addEventListener("submit", (e) => { if (window.step === 2) return; e.preventDefault(); window.step = 2; p.hidden = false; u.hidden = true; b.textContent = "Sign in"; });</script>`;
  const p = await person();
  const t = await p.tab(`${LOGIN}/two-steps`);
  await p.fillIn(t, { "#u": "ada" });
  await p.press(t, "#b");
  await waitFor(() => p.run(t, "window.step === 2"), "the second step");
  const f = await p.into(t, "#p");
  const from = site.seen.length;
  const id = await p.take(f);
  const o = await p.gate.open(id);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.deepEqual({ ...o.json, publicKey: "" }, { requestId: id, purpose: "human", origin: LOGIN, topOrigin: LOGIN, workspaceId: p.ws.id, projectId: null, chatId: p.chat.id, agentId: null, reason: "", fields: ["password"], limits: null, publicKey: "" });
  assert.ok(openedRequest(id, o.json), "the gateway takes it");
  assert.deepEqual((await p.gate.deliver(id, p.gate.sealed(o, { password: site.right }))).json, { accepted: true });
  assert.equal((await p.state(id, "filling")).status, null);
  assert.equal((await p.over(id)).status, "signed_in");
  assert.deepEqual([posts(from), gets("/two-steps", from)], [["/session"], 0], "sent once, and never loaded anew before");
  assert.deepEqual([await p.history(t), browserLocked(p.s.id)], [[`${LOGIN}/home`], false]);
  assert.deepEqual((await p.gate.outcomes(id)).map((x) => [x.status, x.domains]), [["signed_in", ["example.com"]]]);
  // A wrong one: refused, and the page it was typed into is gone.
  await p.s.cdp.send("Storage.clearCookies");
  const t2 = await p.tab(`${LOGIN}/form`);
  await p.run(t2, "window.mark = 1");
  const again = await p.take(await p.into(t2, "[name=password]"));
  await p.gate.approve(again, { username: "ada", password: "placeholder-wrong" });
  assert.equal((await p.over(again)).status, "rejected");
  assert.deepEqual([await p.run(t2, "window.mark"), await p.value(t2, "[name=password]"), (await p.history(t2)).length], [undefined, "", 1]);
});

test("(2) and on this machine, over http", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${site.machine}/form`);
  await p.run(t, "window.mark = 1");
  const f = await p.into(t, "[name=password]"), from = site.seen.length;
  const id = await p.take(f);
  await p.gate.approve(id, { username: "ada", password: "placeholder-wrong" });
  assert.equal((await p.over(id)).status, "rejected");
  assert.equal(site.seen.slice(from).find((x) => x.path !== "/favicon.ico").method, "POST", "the first thing the website hears is the form");
});

test("(3) a page an agent has been near", { skip }, async () => {
  site.pages["/shop"] = `<!doctype html><title>Shop</title><button type=button id=o onclick="d.hidden = false">Log in</button><div id=d hidden>${site.pages["/form"]}</div>`;
  const p = await person();
  const hold = p.agent();
  const t = await p.tab(`${LOGIN}/form`), shop = await p.tab(`${LOGIN}/shop`);
  await p.run(t, "window.kept = []; document.addEventListener('input', (e) => window.kept.push(e.target.value), true)");
  await p.run(shop, "o.click()");
  hold.approve();
  assert.equal(await p.nothingAt(shop, "[name=password]"), null, "only there after a step");
  const f = await p.into(t, "[name=password]"), from = site.seen.length;
  const id = await p.take(f);
  await p.gate.approve(id, ADA());
  assert.equal((await p.over(id)).status, "signed_in");
  assert.ok(gets("/form", from) >= 1, "loaded anew");
  assert.deepEqual(posts(from), ["/session"]);
  assert.equal(await p.run(t, "window.kept"), undefined);
});

test("(4) an agent in between, a page that has gone elsewhere", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  const from = site.seen.length;
  const id = await p.take(await p.into(t, "[name=password]"));
  const o = await p.gate.open(id);
  const c = await gateClient(p.s.cdp); // at the gate itself: nobody has told the person's side
  assert.deepEqual((await p.gate.deliver(id, p.gate.sealed(o, ADA()))).json.code, "OVER");
  assert.equal((await p.over(id)).status, null);
  c.close();
  await waitFor(() => p.s.cdp.clients.size === 0, "it has left");
  const held = await p.take(await p.into(t, "[name=password]"));
  const hold = p.agent();
  assert.equal((await p.gate.open(held)).json.code, "OVER", "a turn that takes the browser ends it");
  hold.approve();
  const third = await p.take(await p.into(t, "[name=password]"));
  const early = await p.gate.open(third);
  await p.go(t, `${LOGIN}/form-200`);
  assert.equal((await p.gate.deliver(third, p.gate.sealed(early, ADA()))).status, 410);
  assert.equal((await p.over(third)).status, "page_changed");
  // The page replaces itself while nobody listens to it: the opening finds out.
  const fourth = await p.take(await p.into(t, "[name=password]"));
  p.viewer.close();
  await p.go(t, `${LOGIN}/form`);
  assert.deepEqual((await p.gate.open(fourth)).json, { error: "NO_FORM", code: "NO_FORM", status: "page_changed" });
  assert.deepEqual(posts(from), []);
});

test("(5) where an agent waits already", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`);
  const now = Date.now(), requestId = crypto.randomBytes(16).toString("hex");
  const asked = (over) => store.addLoginRequest({
    chatId: p.chat.id, workOrigin: p.chat.id, agentId: "", agentName: "", dynRun: "", profile: "", instance: "", browser: p.s.id, url: `${LOGIN}/form`, origin: LOGIN, topOrigin: LOGIN, purpose: "login", fields: ["username", "password"],
    id: requestId, signIn: crypto.randomBytes(16).toString("hex"), reason: "The report", account: "", state: "waiting", beganAt: now, createdAt: now, updatedAt: now, ...over,
  });
  asked({});
  const woken = [];
  setLoginWake(async (row, text) => { woken.push([row.id, JSON.parse(text.split("\n")[1]).status]); return true; });
  const f = await p.into(t, "[name=password]");
  assert.equal(f.requestId, requestId);
  assert.equal(await p.take(f), requestId);
  const done = await p.gate.approve(requestId, ADA());
  assert.equal(done.status, 200, JSON.stringify(done));
  await waitFor(() => woken.length, "the agent hears of it");
  assert.deepEqual(woken, [[requestId, "signed_in"]]);
  // For the code it waits for, too, in a page it has opened itself.
  await p.s.cdp.send("Storage.clearCookies");
  const hold = p.agent(), code = await p.tab(`${LOGIN}/code`), second = crypto.randomBytes(16).toString("hex");
  hold.approve();
  assert.equal(await p.nothingAt(code, "[name=code]"), null, "none waits, and the page is not the person's alone");
  asked({ id: second, signIn: crypto.randomBytes(16).toString("hex"), url: `${LOGIN}/code`, purpose: "code", fields: ["code"] });
  const c = await p.into(code, "[name=code]");
  assert.deepEqual([c.kind, c.requestId], ["code", second]);
});

test("(6) one at a time, and no in the words of the contract", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/form`), other = await p.tab(`${LOGIN}/form-200`);
  const f = await p.into(t, "[name=password]");
  const first = await p.take(f);
  assert.equal(await p.take(f), first, "the same field, the same request");
  const second = await p.take(await p.into(other, "[name=password]"));
  assert.equal((await p.over(first)).status, null, "another one takes its place");
  const code = async (what) => { const r = await what; return [r.status, r.json.code]; };
  assert.deepEqual(await code(p.gate.open(first)), [410, "OVER"]);
  assert.deepEqual(await code(p.gate.open("0".repeat(32))), [404, "UNKNOWN"]);
  assert.deepEqual(await code(p.ask("POST", "/login", { field: f.id })), [409, "GONE"]);
  const o = await p.gate.open(second);
  assert.deepEqual(await code(p.gate.deliver(second, p.gate.sealed(o, { password: site.right, code: "1" }))), [400, "SEALED"]);
  assert.deepEqual(await code(p.gate.deliver(second, p.gate.sealed(o, ADA()))), [410, "NONCE"], "a key opens one value");
  assert.ok(!(await p.gate.waiting()).includes(second), "it is not among those agents wait for");
  assert.deepEqual(await p.gate.outcomes(second), []);
  assert.deepEqual((await p.ask("GET", "/login")).status, 405);
});
