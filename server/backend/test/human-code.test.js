// The one-time code of a sign-in a person has begun at the browser, and how the browser is given back that waits for one (electron/server/vault/human.js). World as in human-login.test.js.
//
//   (1) Beside the password the browser waits for the code, on a page of its own it goes in there; both times the same request, for which only the code is asked now. Nothing is sent twice. After it
//       the password has signed somebody in, too: the gateway hears that of it.
//   (2) The browser is given back, and nothing is left in the page: cancelled and declined. An agent does not wait for a code either. The keeper of the cookies hears of every end but a
//       success: nobody finishes that sign-in any more.
//   (3) A code is often in another app, and a phone that goes there watches no more: the request waits on, and whoever comes back can answer it. One that nobody has answered yet ends when the last
//       viewer has been gone for a while. What ended meanwhile a viewer hears when it joins, until somebody steps into the next field.
//
// Sabotages, each seen red in the test of its number: the code recognised by the purpose alone (fill.js `forCode`), OUTCOMES_OPEN not looked for in carry() (1); `releaseHeld` left out, `stays` always true, `settled` left out of `over` (2);
// `leaving` ends one that waits for a code as well, no `leaving` timer, `joined` without `ended`, `ended` kept over the next field (3).
//
// Run:  node --test --test-reporter=tap server/backend/test/human-code.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { browserLocked } from "../electron/server/browsers.js";
import { openedRequest } from "../../gateway/vault-grants.js";
import { person, posts, site, skip, waitFor } from "./human-world.mjs";
import { CODE, LOGIN } from "./signin-site.mjs";

const ADA = () => ({ username: "ada", password: site.right });

test("(1) the code, for the same request", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/three`);
  let from = site.seen.length;
  const id = await p.take(await p.into(t, "[name=password]"));
  await p.gate.approve(id, ADA());
  assert.equal((await p.state(id, "code")).status, "code_needed");
  assert.deepEqual([browserLocked(p.s.id), posts(from)], [true, []], "it waits, and nothing was sent");
  const o = await p.gate.open(id);
  assert.deepEqual([o.json.purpose, o.json.fields], ["human", ["code"]]);
  assert.ok(openedRequest(id, o.json));
  await p.gate.deliver(id, p.gate.sealed(o, { code: "246 810" }));
  assert.equal((await p.over(id)).status, "signed_in");
  assert.deepEqual([posts(from), browserLocked(p.s.id)], [["/session-three"], false]);
  assert.deepEqual((await p.gate.outcomes(id)).map((x) => [x.status, x.domains]), [["signed_in", ["example.com"]], ["signed_in", ["example.com"]]], "of the password as well: its login learns where it has led");
  await p.s.cdp.send("Storage.clearCookies");
  const own = await p.tab(`${LOGIN}/form-mfa`);
  from = site.seen.length;
  const next = await p.take(await p.into(own, "[name=password]"));
  await p.gate.approve(next, ADA());
  await p.state(next, "code");
  assert.equal(browserLocked(p.s.id), false, "a page of its own needs no lock");
  assert.equal((await p.gate.approve(next, { code: CODE })).status, 200);
  assert.equal((await p.over(next)).status, "signed_in");
  assert.deepEqual(posts(from), ["/session-mfa", "/code-check"]);
});

test("(2) the browser is given back", { skip }, async () => {
  const p = await person({ project: true });
  const t = await p.tab(`${LOGIN}/three`);
  const atCode = async () => {
    const id = await p.take(await p.into(t, "[name=password]"));
    await p.gate.approve(id, ADA());
    await p.state(id, "code");
    assert.equal(browserLocked(p.s.id), true);
    assert.notEqual(p.s.logins.form, null, "starting point: it is still that sign-in");
    return id;
  };
  const free = () => waitFor(() => !browserLocked(p.s.id), "the browser is free");
  let id = await atCode();
  assert.deepEqual(await p.ask("DELETE", "/login"), { status: 200, json: { ok: true } });
  assert.equal((await p.over(id)).status, null);
  await free();
  assert.equal(await p.value(t, "[name=password]"), "", "nothing is left in the page");
  assert.deepEqual([p.s.logins.underWay, p.s.logins.form, p.s.logins.held], [false, null, true], "the keeper of the cookies knows that nobody waits any more: what is done by hand now is no part of it");
  id = await atCode();
  assert.deepEqual((await p.gate.decline(id)).json, { origin: LOGIN, chatId: p.chat.id });
  await free();
  id = await atCode();
  let hold = p.agent();
  assert.equal((await p.over(id)).status, null);
  await free();
  hold.approve();
  // It comes while the form is being filled in: nobody waits for a code then.
  await waitFor(() => p.side().ear, "somebody listens");
  id = await p.take(await p.into(t, "[name=password]"));
  await p.gate.approve(id, ADA());
  hold = p.agent();
  await p.over(id);
  await free();
  assert.deepEqual([await p.value(t, "[name=password]"), p.said("login").filter((l) => l.requestId === id).map((l) => l.state)], ["", ["filling", "over"]]);
  hold.approve();
});

test("(3) nobody watches for a while", { skip }, async () => {
  const p = await person();
  const t = await p.tab(`${LOGIN}/three`);
  const begin = async () => p.take(await p.into(t, "[name=password]"));
  const atCode = async () => { const id = await begin(); await p.gate.approve(id, ADA()); await p.state(id, "code"); return id; };
  /** The last viewer goes, and the while is over at once: what is put behind it in the queue comes after it. */
  const away = async () => { process.env.CBASE_LOGIN_LEFT_MS = "0"; try { p.viewer.close(); } finally { delete process.env.CBASE_LOGIN_LEFT_MS; } let behind = false; setTimeout(() => { behind = true; }, 0); await waitFor(() => behind, "what is put behind it in the queue"); };
  /** Somebody watches again. → what they hear of a sign-in */
  const back = async () => { const from = p.said("login").length; await p.watch(); return p.said("login").slice(from); };
  let id = await atCode();
  await away();
  const o = await p.gate.open(id);
  assert.deepEqual([o.status, o.json.fields, browserLocked(p.s.id)], [200, ["code"], true], "it waits on");
  assert.deepEqual([await back(), p.last("hello").locked], [[{ requestId: id, state: "code", status: "code_needed" }], true]);
  await p.gate.approve(id, { code: "246 810" });
  assert.equal((await p.over(id)).status, "signed_in");
  await p.s.cdp.send("Storage.clearCookies");
  await p.go(t, `${LOGIN}/three`);
  // Over while nobody looked.
  id = await atCode();
  await away();
  await p.gate.decline(id);
  await waitFor(() => !browserLocked(p.s.id), "the browser is free");
  assert.deepEqual([await back(), p.last("hello").locked], [[{ requestId: id, state: "over", status: null }], false]);
  await p.go(t, `${LOGIN}/three`);
  await p.into(t, "[name=password]");
  p.viewer.close();
  assert.deepEqual(await back(), [], "read by whoever has stepped into the next field");
  // One that nobody has answered yet.
  id = await begin();
  await away();
  assert.equal((await p.gate.open(id)).json.code, "OVER");
  // An agent is not kept waiting for a code either.
  await back();
  id = await atCode();
  await away();
  const hold = p.agent();
  await waitFor(() => !browserLocked(p.s.id), "the browser is free");
  assert.equal((await p.gate.open(id)).json.code, "OVER");
  hold.approve();
});
