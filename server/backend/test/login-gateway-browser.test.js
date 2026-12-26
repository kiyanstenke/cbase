// The whole way of a sign-in in two processes (login-world.mjs), with the real browser half: a real Chromium in front of signin-site.mjs. What
// restarts, a person and a no do to it: login-gateway.test.js.
//   (8) to (11) the browser of the chat: signed in with one submit; the code on a page of its own and beside the password; refused once, then approved
//       with the right one; nothing left, not in the browser's profile either
//
// Sabotage seen red: no `setLoginBrowser` in server.js ⇒ (8).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { browserLocked, closeBrowser, ensureUserBrowser, getBrowser } from "../electron/server/browsers.js";
import { chatBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { loginBrowserHalf } from "../electron/server/vault/login-browser.js";
import { TOTP, VALUE, leftBehind, world } from "./login-world.mjs";
import { startSite } from "./signin-site.mjs";

const WRONG = "placeholder-no-longer-right";
const site = await startSite({ folder: fs.mkdtempSync(path.join(os.tmpdir(), "cbase-login-site-")) });
test.after(() => site.close());

test("a sign-in through both processes with a real browser, in front of a website that wants the password", { skip: site.there ? false : "Chromium missing" }, async (t) => {
  await world(null, async (w) => { // none is put in its place: the server registers its own
    const { gw, ctx, url, grace, add, STANDING, signIn, answer, quiet, woken, fills, booked, entry, approve, outcomeOf } = w;
    site.right = VALUE;
    const { id: browser } = await ensureUserBrowser(chatBrowserTarget(store.getChat(ctx.chat.id)));
    const s = getBrowser(browser);
    const tab = await ctx.waitForTruthy(() => [...s.tabs.values()].find((x) => x.sessionId), "a tab");
    // The agent goes to a page and asks.
    const at = async (name, page) => {
      site.seen.length = 0;
      await ctx.waitForTruthy(() => tab.sessionId, "B is in the tab");
      await s.cdp.send("Page.navigate", { url: url(name) + page }, tab.sessionId);
      await ctx.waitForTruthy(async () => { const m = await loginBrowserHalf.measure({ chatId: ctx.chat.id, agentId: "", url: url(name) + page }); return m.origin === url(name); }, `${name} shows a form`);
      await signIn(name);
    };
    const posts = () => site.posts().map((x) => x.path);
    // The code of the vault is the one of this minute; the website takes any six digits.
    const inside = { "set-cookie": "sid=1; Secure; Path=/" };
    for (const host of ["paged", "together"]) {
      for (const p of ["/code-check", "/session-three"]) {
        site.swap.set(`${host}.example.com${p}`, (_q, _r, { html, to }) => {
          const sent = new URLSearchParams(site.seen.at(-1).body);
          return /^\d{6}$/.test(sent.get("code") ?? sent.get("otp")) && (p === "/code-check" || sent.get("password") === VALUE) ? to("/home", inside) : html("no", 403);
        });
      }
    }

    await t.test("(8) a standing permission: one call, one submit, the page behind it", async () => {
      grace(3_600_000);
      const id = await add("own", STANDING);
      await at("own", "/form");
      assert.equal((await answer("own")).status, "signed_in");
      await booked("own", "signed_in");
      assert.deepEqual([(await entry(id)).domains, posts()], [["example.com"], ["/session"]]);
      await quiet();
      assert.deepEqual([tab.url, browserLocked(browser)], [`${url("own")}/home`, false]);
    });
    await t.test("(9) with a one-time code, on a page of its own and beside the password: two requests, one call", async () => {
      for (const [name, page, sent] of [["paged", "/form-mfa", ["/session-mfa", "/code-check"]], ["together", "/three", ["/session-three"]]]) {
        await add(name, { totp: TOTP, standing: { password: VALUE, totp: TOTP } });
        await at(name, page);
        assert.equal((await answer(name)).status, "signed_in", name);
        await booked(name, "code_needed", "signed_in");
        assert.deepEqual(posts(), sent, name);
        await quiet();
      }
    });
    await t.test("(10) a wrong password: refused once, then a person has the right one", async () => {
      const id = await add("old", { password: WRONG, standing: { password: WRONG, totp: null } });
      await at("old", "/form");
      await booked("old", "rejected");
      assert.equal((await answer("old")).status, "waiting");
      assert.deepEqual(posts(), ["/session"]);
      assert.ok((await entry(id)).rejectedAt);
      grace(0);
      await quiet();
      const grant = await approve("old", id);
      await outcomeOf(grant, "signed_in");
      await woken("old", "signed_in");
      assert.deepEqual([posts(), (await fills("old")).map((r) => r.standing)], [["/session", "/session"], [true, false]]);
      await quiet();
    });
    await t.test("(11) no value anywhere, the browser's profile included", async () => {
      const profile = s.profileDir;
      closeBrowser(browser);
      await s.end;
      await gw.drain();
      const texts = leftBehind(w, [ctx.dataRoot, profile]);
      assert.ok(texts.some(([p]) => p.startsWith(profile)) && texts.some(([p]) => /automater\.db/.test(p)));
      for (const [where, text] of texts) for (const v of [VALUE, WRONG]) assert.equal(text.includes(v), false, where);
      assert.ok(!site.seen.some((x) => x.url.includes(VALUE)));
    });
  });
});
