// Whose browser a sign-in goes into (server/vault/login-browser.js), with the real server, real agent and chat browsers and a page on this machine.
//
//   (1) `measure` finds the browser of the agent by its profile and the one of the chat for its main agent, takes the tab the address names, and says why
//       there is nothing: no browser, no form, another sign-in in it. A look changes nothing and leaves nothing attached. It says what the address shows
//       to somebody who comes there anew, and that a form is only there after a click.
//   (2) `fill` types into the tab of the last look; without a browser it lets go of the value all the same.
//   (3) A browser that is gone comes back with `reopen`, at the address; without it, it does not.
//   (4) `hold` keeps the browser when the run ends; letting go gives up a sign-in that waits for its code, and the browser ends.
//  (4b) Kept for a code: `kept` says so, and `giveUp` ends it: the sign-in page stands there anew, for a person too, and the browser is locked no more.
//   (6) A dialog that stands open in the tab, for an agent alone and where a person watches: the look ends with `timeout`, the filling goes through.
//   (7) A warning somebody clicked away is known at the look.
//   (8) The keeper of the cookies hears of a sign-in before anything is typed, what came of it, also where it is not over yet, and that the card is over.
//   (9) The look says whose sign-ins the browser has, and a login for another place is not typed into it. A sign-in in a project that a person finishes on another page: nothing of it reaches the workspace, and it is the project's when the login is saved for it. That a code belongs to the password before it: login-start.test.js (4).
//   (5) The longest a filling can take, from the taking of the lock to the clean page, fits into what the asking side waits (requests.js).
//
// Sabotages, each red in the test of its number: `agentId` ignored in browserOf, pickTab taking the first, `s.agentTab` in place of `agentsTab`, no `s.lock` in measure, `detach` empty, measureAnew not asked, its tab not closed, `covered` not handed on (1);
// `measuredIn` not asked, the value kept without a browser (2); `reopen` ignored, always taken (3); `releaseHeld` left out (4), in `giveUp` (4b), the keeper not told there, or after it (4b);
// the look without its deadline (6); `warnedNow` not asked (7); `typing` after the filling, what came of it handed on only for a success, `settled` empty (8); `projectId` left out of the look, or not compared in fill, or `typing` without its hold (9).
//
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/vault-login-browser.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CLOSE_MS, LEAVE_MS } from "../electron/server/browser-lock-leave.js";
import { browserLocked, closeBrowser, ensureUserBrowser, getBrowser, LOCK_DEADLINE_MS, LOCK_GRACE_MS, LOCK_TAKING_MS, lockBrowser } from "../electron/server/browsers.js";
import { expireBrowserTicket } from "../electron/server/browser-tickets.js";
import { agentBrowserTicket, openAgentBrowser } from "../electron/server/devtools/agent-browser.js";
import { chatBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { loginStockRoot } from "../electron/server/toolchain/playwright.js";
import { TIMES } from "../electron/server/vault/fill.js";
import { loginBrowserHalf as half } from "../electron/server/vault/login-browser.js";
import { cdpClient, gateClient } from "./cdp-client.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { makeChat, makeProject, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";
import { BAD, startSite } from "./signin-site.mjs";

const site = await startSite({ folder: fs.mkdtempSync(path.join(os.tmpdir(), "cbase-half-")) });
site.right = "only-for-this-test";
const skip = site.there ? false : "Chromium missing";
test.after(() => site.close());

async function world(fn) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "LH", wsPath);
    const chat = await makeChat(base, ws.id);
    const run = (agentId) => ({ chatId: chat.id, agentId, profileKey: `${chat.id}-agent-${agentId}`, workspaceId: ws.id, root: loginStockRoot() });
    const target = (agentId, more = {}) => ({ chatId: chat.id, agentId, dynRun: "", profile: agentId ? `${chat.id}-agent-${agentId}` : "", instance: "", url: "", reopen: false, ...more });
    // An agent with its browser at `where`, attached as its Playwright is.
    const agent = async (agentId, ...where) => {
      const line = await cdpClient(`${base.replace(/^http/, "ws")}/api/browsers/cdp/${agentBrowserTicket(run(agentId))}`);
      const s = await noDownloads(getBrowser(await openAgentBrowser(run(agentId))));
      for (const w of where) await at(s, line, w);
      return { line, s };
    };
    const at = async (s, line, where) => {
      const { targetId } = await line.send("Target.createTarget", { url: site.machine + where });
      await waitFor(async () => s.tabs.get(targetId)?.url === site.machine + where, `${where} is open`);
      return targetId;
    };
    await fn({ chat, target, agent, at });
  });
}
const login = (target, seen) => ({ ...target, id: "r", grantId: "g", purpose: "login", url: seen.url, fields: seen.fields, origin: seen.origin, topOrigin: seen.topOrigin, signal: new AbortController().signal });
const formAt = (target) => waitFor(async () => { const m = await half.measure(target); return m.code === "no_form" ? null : m; }, "the form is there");

test("(1) whose browser, which tab, and why not", { skip }, () => world(async ({ chat, target, agent, at }) => {
  assert.deepEqual(await half.measure(target("a1")), { code: "browser_missing" });
  const { s } = await agent("a1", "/empty", "/form", "/two", "/covered");
  assert.deepEqual(await half.measure(target("a2")), { code: "browser_missing" }, "another agent's browser is not its own");
  assert.deepEqual(await half.measure(target("")), { code: "browser_missing" }, "nor the main agent's");
  const seen = await formAt(target("a1", { url: `${site.machine}/form` }));
  assert.deepEqual(seen, { browser: s.id, projectId: null, url: `${site.machine}/form`, origin: site.machine, topOrigin: site.machine, fields: ["username", "password"] });
  assert.deepEqual(await waitFor(async () => { const m = await half.measure(target("a1", { url: `${site.machine}/two` })); return m.code === "ambiguous" ? m : null; }, "two forms"), { code: "ambiguous" });
  assert.deepEqual(await half.measure(target("a1", { url: `${site.machine}/empty` })), { code: "no_form" });
  assert.deepEqual(await half.measure(target("a1", { url: `${site.machine}/covered` })), { code: "no_form", covered: true }, "something lies over it");
  const own = new Set([...s.tabs.values()].map((t) => t.sessionId));
  const left = [...s.cdp.owners].filter(([id, o]) => o.who === s.cdp.own && o.type === "page" && !own.has(id));
  assert.deepEqual(left, [], "no session is left behind");
  const lock = await lockBrowser(s.id);
  assert.deepEqual(await half.measure(target("a1", { url: `${site.machine}/form` })), { code: "timeout" });
  await lock.unlock();
  // The chat's own browser is its main agent's.
  const { id } = await ensureUserBrowser(chatBrowserTarget(store.getChat(chat.id)));
  await noDownloads(getBrowser(id));
  const form = await at(getBrowser(id), getBrowser(id).cdp, "/form");
  // Without an address: the tab the agent went back to in this turn, not the one the person has open.
  const main = await gateClient(getBrowser(id).cdp, { shared: true });
  await main.send("Page.bringToFront", {}, await main.attach(form));
  assert.equal((await formAt(target(""))).url, `${site.machine}/form`);
  main.close();
  assert.equal((await formAt(target("", { url: `${site.machine}/form` }))).browser, id);
  assert.deepEqual(await half.measure(target("a2")), { code: "browser_missing" }, "and nobody else's");
}));

test("(1) what is reported is what the fill will find: the address, loaded anew", { skip }, () => world(async ({ target, agent }) => {
  site.pages["/shop"] = `<!doctype html><title>Shop</title><h1>Shop</h1><button type=button id=o onclick="d.hidden = false">Log in</button><div id=d hidden>${site.pages["/form"]}</div>`;
  site.pages["/in-two"] = `<!doctype html><title>Sign in</title><form id=f><input id=u name=user autocomplete=username><input id=p name=password type=password hidden><button id=b>Next</button></form><script>
    f.addEventListener("submit", async (e) => { e.preventDefault(); if (p.hidden) { p.hidden = false; u.hidden = true; b.textContent = "Log in"; return; } await fetch("/api/login", { method: "POST", body: JSON.stringify({ password: p.value }) }); f.outerHTML = "<h1>Hello</h1><button>Sign out</button>"; });</script>`;
  const { s, line } = await agent("a1", "/shop", "/in-two");
  const tabOf = (path) => [...s.tabs.values()].find((t) => t.url === site.machine + path).targetId;
  const act = async (path, expression) => line.evaluate(await line.attach(tabOf(path)), expression);
  await waitFor(async () => (await act("/in-two", "document.readyState")) === "complete" && (await act("/shop", "document.readyState")) === "complete", "loaded");
  const targets = async () => (await s.cdp.send("Target.getTargets")).targetInfos.map((t) => t.targetId).sort();
  const before = await targets(), front = [s.agentTab, s.activeTargetId];
  assert.deepEqual(await half.measure(target("a1", { url: `${site.machine}/shop` })), { code: "no_form" });
  await act("/shop", "o.click(); window.mark = 1");
  assert.deepEqual(await half.measure(target("a1", { url: `${site.machine}/shop` })), { code: "after_a_step" }, "nobody is asked for a form that will not be found");
  assert.equal(await act("/shop", "window.mark"), 1, "the agent's page is as it was");
  assert.deepEqual([await targets(), s.agentTab, s.activeTargetId], [before, ...front], "and nothing is left of the look");
  // The first of two steps done by the agent: what the person is asked for are the fields of both.
  await act("/in-two", 'u.value = "ada"; b.click()');
  const seen = await half.measure(target("a1", { url: `${site.machine}/in-two` }));
  assert.deepEqual(seen.fields, ["username", "password"]);
  assert.equal((await half.fill(login(target("a1"), seen), { username: "ada", password: site.right })).status, "signed_in");
}));

test("(2) the fill goes into the tab that was looked at", { skip }, () => world(async ({ target, agent }) => {
  await agent("a1", "/form", "/empty");
  const seen = await formAt(target("a1", { url: `${site.machine}/form` }));
  const value = { username: "ada", password: site.right };
  site.seen.length = 0;
  assert.deepEqual(await half.fill(login(target("a1"), seen), value), { status: "signed_in", domains: ["localhost"] });
  assert.deepEqual([value, site.posts().map((x) => x.path)], [{ username: "", password: "" }, ["/session"]]);
  // Two tabs at one address: the one of the look, and if it has moved on none.
  const again = await agent("a2", "/form", "/form");
  const one = await formAt(target("a2", { url: `${site.machine}/form` }));
  const tabs = [...again.s.tabs.values()].filter((t) => t.url === `${site.machine}/form`);
  assert.equal(tabs.length, 2);
  const looked = tabs.find((t) => t.targetId === again.s.agentTab) || tabs.find((t) => t.targetId === again.s.activeTargetId) || tabs[0]; // the order of `measure`
  await again.line.send("Runtime.evaluate", { expression: "location.href = '/empty'" }, await again.line.attach(looked.targetId));
  await waitFor(async () => [...again.s.tabs.values()].filter((t) => t.url === `${site.machine}/form`).length === 1, "it has moved on");
  assert.deepEqual(await half.fill(login(target("a2"), one), { username: "ada", password: site.right }), { status: "page_changed", domains: [] });
  const last = { username: "ada", password: site.right };
  assert.deepEqual(await half.fill(login(target("nobody"), seen), last), { status: "page_changed", domains: [] });
  assert.deepEqual(last, { username: "", password: "" });
}));

test("(3) a browser that is gone comes back only when it may", { skip }, () => world(async ({ target, agent }) => {
  const { s, line } = await agent("a1", "/form");
  const where = { url: `${site.machine}/form` };
  line.close();
  closeBrowser(s.id);
  await s.end;
  assert.deepEqual(await half.measure(target("a1", where)), { code: "browser_missing" });
  const seen = await half.measure(target("a1", { ...where, reopen: true }));
  assert.deepEqual([seen.url, seen.fields], [where.url, ["username", "password"]]);
  assert.notEqual(seen.browser, s.id);
  assert.equal((await half.fill(login(target("a1"), seen), { username: "ada", password: site.right })).status, "signed_in");
}));

test("(4) held beyond the run, and let go", { skip }, () => world(async ({ chat, target, agent }) => {
  const { s, line } = await agent("a1", "/three");
  const seen = await formAt(target("a1", { url: `${site.machine}/three` }));
  assert.deepEqual(seen.fields, ["username", "password", "code"]);
  const letGo = half.hold(target("a1"));
  assert.equal((await half.fill(login(target("a1"), seen), { username: "ada", password: site.right })).status, "code_needed");
  assert.deepEqual(await half.measure(target("a1")), { browser: s.id, projectId: null, url: `${site.machine}/three`, origin: site.machine, topOrigin: site.machine, fields: ["code"] });
  line.close();
  expireBrowserTicket(chat.id, "a1");
  assert.ok(browserLocked(s.id), "the run is over, the browser waits for the code");
  letGo();
  await waitFor(async () => !getBrowser(s.id), "let go: the browser of a run that is over ends");
  assert.ok(!site.posts().some((x) => x.path === "/session-three"), "nothing was sent");
}));

test("(4b) kept for a code, and given up for a person who wants to sign in by hand", { skip }, () => world(async ({ target, agent }) => {
  const { s, line } = await agent("a1", "/three");
  const seen = await formAt(target("a1", { url: `${site.machine}/three` }));
  assert.equal(half.kept(s.id), false);
  assert.equal((await half.fill(login(target("a1"), seen), { username: "ada", password: site.right })).status, "code_needed");
  assert.deepEqual([half.kept(s.id), browserLocked(s.id)], [true, true]);
  const keeper = s.logins, said = [];
  s.logins = { startAnew: (host) => said.push([host, browserLocked(s.id)]) };
  await half.giveUp(s.id);
  s.logins = keeper;
  assert.deepEqual(said, [[new URL(site.machine).hostname, true]], "the keeper of the cookies hears of it before the browser is let go");
  assert.deepEqual([half.kept(s.id), browserLocked(s.id)], [false, false]);
  assert.deepEqual((await formAt(target("a1", { url: `${site.machine}/three` }))).fields, ["username", "password", "code"], "the page from the beginning");
  assert.ok(!site.posts().some((x) => x.path === "/session-three"), "nothing was sent");
  await half.giveUp(s.id); // nothing waits there: nothing happens
  line.close();
}));

// A dialog freezes the page, and everybody who asks it something. Where a person watches the display it is left to them, however long that takes.
test("(6) a dialog stands open in the tab", { skip }, () => world(async ({ chat, target, agent, at }) => {
  process.env.CBASE_BROWSER_DIALOG_DEADLINE_MS = "3600000"; // nobody answers for the agent either
  try {
    const watched = await noDownloads(getBrowser((await ensureUserBrowser(chatBrowserTarget(store.getChat(chat.id)))).id));
    await at(watched, watched.cdp, "/form");
    const viewer = { conn: { send: () => {}, sendBinary: () => {}, buffered: () => 0, close: () => {} } };
    for (const [who, s, me] of [["an agent alone", (await agent("a1", "/form")).s, "a1"], ["a person watches", watched, ""]]) {
      const url = `${site.machine}/form`, tab = [...s.tabs.values()].find((t) => t.url === url);
      if (!me) { s.display = ":nowhere"; s.captureFailures = 9; s.viewers.add(viewer); }
      const says = async () => {
        await waitFor(() => tab.sessionId, "B is attached");
        void s.cdp.send("Runtime.evaluate", { expression: "setTimeout(() => alert('Look here'), 0)" }, tab.sessionId).catch(() => {});
        await waitFor(() => tab.dialogRespond, "the dialog stands there");
      };
      const seen = await formAt(target(me, { url }));
      await says();
      assert.deepEqual(await half.measure(target(me, { url })), { code: "timeout" }, `${who}: an end, and a true one`);
      tab.dialogRespond(true);
      assert.deepEqual(await formAt(target(me, { url })), seen, `${who}: it is gone, and all is as before`);
      const mine = new Set([...s.tabs.values()].map((t) => t.sessionId));
      await waitFor(() => [...s.cdp.owners].every(([id, o]) => o.who !== s.cdp.own || o.type !== "page" || mine.has(id)), "no session of the look that hung is left");
      // After the look, before the approval: the lock closes it.
      await says();
      site.seen.length = 0;
      assert.equal((await half.fill(login(target(me), seen), { username: "ada", password: site.right })).status, "signed_in", who);
      assert.deepEqual(site.posts().map((x) => x.path), ["/session"]);
      s.viewers.delete(viewer);
    }
  } finally { delete process.env.CBASE_BROWSER_DIALOG_DEADLINE_MS; }
}));

test("(7) a certificate warning was clicked away: the agent hears it before anybody is asked", { skip }, () => world(async ({ chat, target, at }) => {
  const s = await noDownloads(getBrowser((await ensureUserBrowser(chatBrowserTarget(store.getChat(chat.id)))).id)), here = target("", { url: `${site.machine}/form` });
  await at(s, s.cdp, "/form");
  assert.equal((await formAt(here)).browser, s.id);
  const line = await gateClient(s.cdp), page = await line.attach(await at(s, s.cdp, "/empty"));
  await line.send("Page.navigate", { url: `${BAD}/form` }, page).catch(() => {});
  await waitFor(async () => {
    for (const key of "thisisunsafe") for (const type of ["keyDown", "keyUp"]) await line.send("Input.dispatchKeyEvent", { type, key, ...(type === "keyDown" ? { text: key } : {}), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }, page).catch(() => {});
    return (await line.evaluate(page, "document.forms.length").catch(() => 0)) === 1;
  }, "the instrument: the warning is gone");
  line.close();
  assert.deepEqual(await half.measure(here), { code: "certificate_warning", detail: "bad.example.org" });
}));

test("(5) the limits fit into each other", () => {
  const waits = Number(/"CBASE_LOGIN_FILL_MS", ([\d_]+)/.exec(fs.readFileSync(new URL("../electron/server/vault/requests.js", import.meta.url), "utf8"))[1].replaceAll("_", ""));
  assert.ok(waits > LOCK_TAKING_MS + TIMES.whole + TIMES.leave + TIMES.throwAway + LEAVE_MS + CLOSE_MS + LOCK_GRACE_MS, "else a filling that still runs counts as given up");
  assert.ok(TIMES.whole + TIMES.leave < LOCK_DEADLINE_MS, "else the browser is lost while it is being cleaned");
});

test("(8) the keeper of the cookies hears of every step", { skip }, () => world(async ({ target, agent }) => {
  const said = [], { s, line } = await agent("a1", "/form", "/three", "/form-confirm"), say = (what) => async (...a) => { said.push([what, ...a, site.posts().length]); };
  s.logins = { typing: say("typing"), typed: say("typed"), settled: say("settled"), end: async () => {}, over: async () => {} };
  const into = async (page, more, value) => {
    if (more.purpose !== "code") await s.cdp.send("Storage.clearCookies"); // else the page shows no form any more
    site.seen.length = said.length = 0;
    const me = target("a1", { url: `${site.machine}${page}` }), seen = await formAt(me);
    return (await half.fill({ ...login(me, seen), ...(more.purpose === "code" ? { fields: ["code"] } : {}), ...more }, value ?? { username: "ada", password: site.right })).status;
  };
  try {
    assert.equal(await into("/form", { login: true }, { username: "ada", password: "wrong" }), "rejected");
    assert.deepEqual(said, [["typing", "localhost", { login: true, code: false }, 0], ["typed", "localhost", "rejected", [], 1]]);
    assert.equal(await into("/form-confirm", { login: false }), "second_step");
    assert.deepEqual(said, [["typing", "localhost", { login: false, code: false }, 0], ["typed", "localhost", "second_step", [], 1]]);
    assert.equal(await into("/three", { login: false }), "code_needed");
    assert.equal(await into("/three", { login: true, purpose: "code" }, { code: "246810" }), "signed_in");
    assert.deepEqual(said.map((x) => x.slice(0, 3)), [["typing", "localhost", { login: true, code: true }], ["typed", "localhost", "signed_in"]]);
    said.length = 0;
    await half.settled(target("a1"), `${site.machine}`, true);
    await half.settled(target("nobody"), `${site.machine}`, true);
    assert.deepEqual(said.map((x) => x.slice(0, 3)), [["settled", "localhost", true]]);
  } finally { line.close(); }
}));

for (const how of ["by phone", "with a code"]) test(`(9) a second step finished by a person, in a project: ${how}`, { skip }, () => withServer(async ({ base, wsPath }) => {
  const ws = await makeWorkspace(base, "LP", wsPath), p = (await makeProject(base, ws.id, path.join(wsPath, "one"), "one")).id;
  stock.setSeeded(`ws:${ws.id}`);
  const chat = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: p, provider: "claude" }) });
  const s = await noDownloads(getBrowser((await ensureUserBrowser(chatBrowserTarget(store.getChat(chat.id)))).id)), me = { chatId: chat.id, agentId: "", dynRun: "", profile: "", instance: "", url: "", reopen: false };
  const kept = (place) => stock.cookiesOf(place).map((r) => `${r.cookie.name}=${r.cookie.value}`).sort(), all = () => [kept(`ws:${ws.id}`), kept(`proj:${p}`)];
  const lasting = (name, v) => ({ "set-cookie": `${name}=${v}; Path=/; Max-Age=86400` });
  site.answers = (host, where) => ({ "/session-phone": (q, r, { to }) => to("/confirm", lasting("half", "1")), "/approved": (q, r, { to }) => to("/empty", lasting("sid", "mine")), "/session-code": (q, r, { to }) => to("/code", lasting("half", "2")), "/code-check": (q, r, { to }) => to("/home", lasting("sid", "code")) })[where];
  site.pages["/by-phone"] = site.pages["/form"].replace("/session", "/session-phone");
  site.pages["/by-code"] = site.pages["/form"].replace("/session", "/session-code");
  const visit = async (where) => { const { targetId } = await s.cdp.send("Target.createTarget", { url: site.machine + where }); await waitFor(async () => s.tabs.get(targetId)?.url === `${site.machine}${where === "/approved" ? "/empty" : where}`, `${where} is open`); return targetId; };
  const at = async (where) => { await visit(where); return formAt({ ...me, url: site.machine + where }); };
  try {
    // Whose sign-ins the browser has is said with the look; a login of another place is not typed into it, wherever the chat has been moved.
    assert.equal((await at("/by-phone")).projectId, p);
    assert.deepEqual(await half.fill({ ...login(me, await at("/by-phone")), login: true, projectId: "" }, { username: "ada", password: site.right }), { status: "page_changed", domains: [] });
    if (how === "by phone") {
      const seen = await at("/by-phone");
      assert.equal((await half.fill({ ...login(me, seen), login: false }, { username: "ada", password: site.right })).status, "second_step");
      await visit("/approved");
      await readAllLogins();
      assert.deepEqual(all(), [[], []]);
      await half.settled(me, site.machine, true);
    } else {
      const two = await at("/by-code"); // the password by hand, the code from the vault
      assert.equal((await half.fill({ ...login(me, two), login: false }, { username: "ada", password: site.right })).status, "code_needed");
      const code = await formAt({ ...me, url: `${site.machine}/code` });
      assert.deepEqual(code.fields, ["code"]);
      assert.equal((await half.fill({ ...login(me, code), purpose: "code", login: true }, { code: "246810" })).status, "signed_in");
      await readAllLogins();
    }
    assert.deepEqual(all(), [[], []], "nobody knows yet whose it is");
    takeOwned([{ projectId: p, names: ["localhost"] }]);
    await readAllLogins();
    assert.deepEqual(all(), [[], how === "by phone" ? ["half=1", "sid=mine"] : ["half=2", "sid=code"]]);
  } finally { site.answers = null; closeBrowser(s.id); await s.end; }
}));
