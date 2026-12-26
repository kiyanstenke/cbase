// One-time codes (server/vault/fill.js), and the browser that is kept for them. What it shares with the others of its kind: fill-world.mjs.
//
//   (6) One-time codes: on a page of its own; in the document that had the password (the browser stays locked); beside the password; wrong; never;
//       sent once by a page that sends it itself, also when it asks for something first or waits a moment; a field that turns up beside the password.
//
// Sabotages, each red in the test of its number: `clean` always true, `blind` never set, `sentItself` without waiting for what is still loading, a code with the quiet of a password, `went` not asked again right before the click,
// the password the page has emptied not missed (6).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-fill-codes.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { bench, browser, QUICK, skip } from "./fill-world.mjs";
import { waitFor } from "./signin-bench.mjs";
import { CODE, EVIL, LOGIN } from "./signin-site.mjs";

const { site, B, signIn, agent, measured, enterCode, measureHeld, releaseHeld, fillForm } = bench;

test("(6) one-time codes", { skip }, async (t) => {
  const s = await browser();
  for (const [name, page, posts, codePosts, stays] of [
    ["on a page of its own", "/form-mfa", ["/session-mfa"], ["/code-check"], false],
    ["on the page that answered the password", "/form-mfa-200", ["/session-mfa-200"], ["/code-check"], true],
    ["in the same document, one box per digit, sent with the last", "/spa-mfa", ["/api/always-200"], ["/api/code"], true],
    ["beside the password: nothing is sent before it is there", "/three", [], ["/session-three"], true],
  ]) {
    for (const [code, outcome] of [[CODE, "signed_in"], ["135790", "rejected"]]) {
      await t.test(`${name}: ${outcome}`, async () => {
        const r = await signIn(s, `${LOGIN}${page}`);
        assert.deepEqual([r.status, r.posts, r.value], ["code_needed", posts, { username: "", password: "" }]);
        assert.equal(B.browserLocked(s.id), stays, "what still holds the password stays locked");
        const m = stays ? measureHeld(s.id) : await measured(s, r.tab.targetId);
        assert.deepEqual([m.origin, m.topOrigin, m.fields], [LOGIN, LOGIN, ["code"]]);
        const from = site.seen.length;
        const { status } = await enterCode(s, m, code, { tab: r.tab });
        assert.deepEqual([status, site.seen.slice(from).filter((x) => x.method === "POST").map((x) => x.path)], [outcome, codePosts]);
        assert.deepEqual([B.browserLocked(s.id), measureHeld(s.id)], [false, null]);
        await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
      });
    }
  }
  await t.test("the page sends it itself with the last sign, after it has asked for something: once", async () => {
    site.pages["/code-itself"] = `<!doctype html><title>Two-factor authentication</title><form id=f method=post><label>Verification code <input id=c name=code maxlength=6 autocomplete=one-time-code></label><p id=n></p><button>Verify</button></form><script>
      const go = async () => { await fetch("/ask-first"); const r = await fetch("/code-itself-check", { method: "POST", body: c.value }); if (r.ok) location.href = "/home"; else n.textContent = "Invalid code"; };
      c.addEventListener("input", () => { if (c.value.length === 6) go(); }); f.addEventListener("submit", (e) => { e.preventDefault(); go(); });</script>`;
    site.pages["/form-code-itself"] = site.pages["/form"].replace('"/session"', '"/session-code-itself"');
    let used = 0, asked = 0;
    site.swap.set("login.example.com/session-code-itself", (_q, _r, { to }) => to("/code-itself"));
    site.swap.set("login.example.com/ask-first", (_q, res) => { asked += 1; setTimeout(() => res.end("{}"), 900); }); // longer than anybody waits without a reason
    site.swap.set("login.example.com/code-itself-check", (_q, res) => { used += 1; res.writeHead(used === 1 ? 200 : 400, used === 1 ? { "set-cookie": "sid=1; Secure; Path=/" } : {}).end("{}"); });
    const r = await signIn(s, `${LOGIN}/form-code-itself`);
    assert.equal(r.status, "code_needed");
    assert.deepEqual([(await enterCode(s, await measured(s, r.tab.targetId), CODE, { tab: r.tab })).status, asked, used], ["signed_in", 1, 1]);
    site.swap.clear();
    await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
  });
  // The second page sends it when the wait is over and the last look before the click is under way: a foreign frame that is busy makes that one long.
  for (const [name, after, frame] of [["the page waits a moment after the last digit before it sends it itself: once", 700, ""], ["it waits longer, until right before the click: once", 2_300, `<iframe id=o src="${EVIL}/busy"></iframe>`]]) await t.test(name, async () => {
    let used = 0;
    site.pages["/busy"] = "<script>onmessage = () => { const from = Date.now(); while (Date.now() - from < 4000); }</script>";
    site.pages["/code-soon"] = `<!doctype html><title>Two-factor authentication</title><form id=f method=post><label>Verification code <input id=c name=code autocomplete=one-time-code></label><p id=n></p><button>Verify</button></form>${frame}<script>
      let t; const go = async () => { const r = await fetch("/code-soon-check", { method: "POST", body: c.value }); if (r.ok) setTimeout(() => { location.href = "/home"; }, 900); else n.textContent = "Invalid code"; };
      c.addEventListener("input", () => { clearTimeout(t); if (c.value.length === 6) { t = setTimeout(go, ${after}); window.o?.contentWindow.postMessage(1, "*"); } }); f.addEventListener("submit", (e) => { e.preventDefault(); go(); });</script>`;
    site.pages["/form-code-soon"] = site.pages["/form"].replace('"/session"', '"/session-code-soon"');
    site.swap.set("login.example.com/session-code-soon", (_q, _r, { to }) => to("/code-soon"));
    site.swap.set("login.example.com/code-soon-check", (_q, res) => { used += 1; res.writeHead(used === 1 ? 200 : 400, used === 1 ? { "set-cookie": "sid=1; Secure; Path=/" } : {}).end("{}"); });
    const r = await signIn(s, `${LOGIN}/form-code-soon`);
    assert.deepEqual([r.status, (await enterCode(s, await measured(s, r.tab.targetId), CODE, { tab: r.tab })).status, used], ["code_needed", "signed_in", 1]);
    site.swap.clear();
    await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
  });
  // The field turns up beside name and password when those have been sent.
  const turnsUp = (empties) => `${site.pages["/form"]}<script>const f = document.forms[0]; f.addEventListener("submit", async (e) => { e.preventDefault();
    const r = await fetch("/turns-up-check", { method: "POST", body: JSON.stringify({ password: f.password.value, otp: f.otp?.value }) });
    if (r.status === 200) { document.body.innerHTML = "<h1>Hello</h1><button>Sign out</button>"; return; } ${empties ? 'f.password.value = "";' : ""}
    if (!f.otp) f.insertAdjacentHTML("beforeend", "<label>One-time code <input name=otp autocomplete=one-time-code></label>"); });</script>`;
  await t.test("the code field turns up beside the password: the browser is kept for it", async () => {
    site.swap.set("login.example.com/turns-up-check", async (_q, res) => { const { body } = site.seen.at(-1), ok = body.includes(`"otp":"${CODE}"`) && body.includes(site.right); res.writeHead(ok ? 200 : 202, ok ? { "set-cookie": "sid=1; Secure; Path=/" } : {}).end("{}"); });
    site.pages["/turns-up"] = turnsUp(false);
    const r = await signIn(s, `${LOGIN}/turns-up`);
    assert.deepEqual([r.status, B.browserLocked(s.id)], ["code_needed", true]);
    assert.equal((await enterCode(s, measureHeld(s.id), CODE, { tab: r.tab })).status, "signed_in");
    assert.equal(B.browserLocked(s.id), false);
    // The page has emptied the password: all three would have to go in again, and nobody has it any more.
    site.pages["/turns-up"] = turnsUp(true);
    const gone = await signIn(s, `${LOGIN}/turns-up`, { times: { answer: 4_000 } });
    assert.deepEqual([gone.status, B.browserLocked(s.id)], ["second_step", false]);
    site.swap.clear();
  });
  await t.test("the website then puts the password into its address: it is not left there", async () => {
    site.swap.set("login.example.com/session-three", (_q, _r, { to }) => to(`/home?password=${encodeURIComponent(site.right)}`, { "set-cookie": "sid=1; Secure; Path=/" }));
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal((await enterCode(s, measureHeld(s.id), CODE, { tab: r.tab })).status, "signed_in");
    site.swap.clear();
    assert.ok(site.seen.some((x) => x.url.includes(site.right)), "the instrument: it was there");
    assert.equal(await bench.addressOf(s, r.tab.targetId), `${LOGIN}/home`);
    assert.ok(!(await bench.readable(s)).includes(site.right));
    await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
  });
  await t.test("nobody waits any more: the page is left, then the browser is open", async () => {
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal(r.status, "code_needed");
    await releaseHeld(s.id);
    assert.equal(B.browserLocked(s.id), false);
    const a = await agent(s, r.tab.targetId);
    assert.equal(await waitFor(() => a.evaluate(a.page, '[...document.querySelectorAll("input")].map((x) => x.value).join("|") || "none"').catch(() => ""), "the page is there"), "||");
    a.close();
  });
  await t.test("the code never comes", async () => {
    const r = await signIn(s, `${LOGIN}/three`, { codeWaitMs: 200 });
    assert.equal(r.status, "code_needed");
    await waitFor(() => !B.browserLocked(s.id), "it is handed back by itself");
    const { status } = await enterCode(s, { url: `${LOGIN}/three`, origin: LOGIN, topOrigin: LOGIN }, CODE, { tab: r.tab, times: QUICK });
    assert.equal(status, "page_changed"); // the password would have to be typed again: that needs a new approval
  });
  await t.test("another sign-in begins: the one that waits is given up first", async () => {
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal(r.status, "code_needed");
    const value = { username: "ada", password: site.right };
    const { status } = await fillForm(s.id, { purpose: "login", url: `${LOGIN}/three`, origin: LOGIN, topOrigin: LOGIN, fields: ["username", "password"] }, value, { tab: r.tab.targetId });
    assert.equal(status, "code_needed");
    await releaseHeld(s.id);
  });
});
