// An import of sign-ins against real Chromium and the real server: what is taken is what a browser takes, and the browsers that are open (electron/server/logins/session.js `renew`, browsers.js `nobodyIn`).
// The rules with played browsers: logins-import.test.js. The website is on this machine: `shop.localhost` with the port of a small server that writes down who came with what.
//   (1) every kind of cookie an import takes, Chromium takes too, and calls it the same: at a start, and in a browser that is open. In that one the old ones are gone, and nothing else
//   (2) a page that is open: its next request is signed in, its Local Storage is the one that was brought. No request goes out for it, no tab stays, the tab in front stays in front
//   (3) an agent works in it, or a lock holds it: nothing changes under it, and as soon as it is free it does, also when the agent's client goes after its turn
//   (4) taken out: cookies, Local Storage and databases are gone in the browser that is open, in a new one, and in the profile that was at rest
//   (5) before the first browser after an update from an older version: nothing of what that had of the website joins what was brought, in cookies or Local Storage, and nothing comes back once it is taken out; also if
//       the old profile could not be read at that time
//   (6) many websites at once: when the person is through, their Local Storage is written once for the place, and the next browser finds it done. With a few it is not worth a browser
//
// Sabotages, each seen red: the source of the cookie left as it came in incoming.js, `expires: 1` out of swapCookies, clearCookies in its place ⇒ (1); `storage` left out, `Fetch.enable` out of browser-steps.js, the tab not closed ⇒ (2);
// agentInside out of nobodyIn, `maybeFree` left out where a client has left, where a turn is over, at the end of a lock ⇒ (3) (without `lock` it stays green: a browser that is locked does not say what it has either); choresFor without its clears, removeImport without siteReplaced ⇒ (4);
// `seeded` left out of an import, `cut` out of seed.js ⇒ (5); catchUp left out of forgetImport (never ends), or begun after every import ⇒ (6).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { issueBrowserTicket } from "../electron/server/browser-tickets.js";
import { closeBrowser, closeUserBrowser, getBrowser, holdForAgent, listBrowsers, lockBrowser, resolveChromium } from "../electron/server/browsers.js";
import { launchBrowser } from "../electron/server/browser-launch.js";
import { CATCH_UP_FROM, catchUp } from "../electron/server/logins/catch-up.js";
import { workspaceProfiles } from "../electron/server/logins/forget.js";
import { readAllLogins } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { cdpClient } from "./cdp-client.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { json, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";

const skip = resolveChromium() ? false : "Chromium missing";
const seen = []; // { url, cookie }
const web = http.createServer((req, res) => { if (req.url !== "/favicon.ico") seen.push({ url: req.url, cookie: req.headers.cookie ?? "" }); res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><title>page</title>"); });
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const SHOP = "shop.localhost", ORIGIN = `http://${SHOP}:${web.address().port}`;
test.after(() => { web.closeAllConnections(); web.close(); for (const b of listBrowsers()) closeBrowser(b.id); });

const expires = Math.floor(Date.now() / 1000) + 86_400, HOST = { "Content-Type": "application/json", "x-cbase-public-host": "cbase.example.org" };
const sid = (value) => ({ name: "sid", value, domain: SHOP, path: "/", expires, httpOnly: true, secure: false, sameSite: "Lax", priority: "Medium", sourceScheme: "NonSecure", sourcePort: web.address().port });

async function world(fn) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "LO", wsPath), w = `ws:${ws.id}`, scope = { kind: "workspace", id: ws.id };
    const chat = async () => { const c = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: null, provider: "claude" }) }); store.addMessage(c.id, "user", "x"); return c.id; };
    const open = async (id) => { const r = await json(`${base}/api/chats/${id}/browser/ensure`, { method: "POST" }); assert.ok(r.body.id, JSON.stringify(r.body)); const s = await noDownloads(getBrowser(r.body.id)); return Object.assign(s, { finish: () => closeUserBrowser(s.scopeKey) }); };
    // As behind a gateway: without one, the websites of this machine are this server's own.
    const ask = async (method, way, body) => {
      process.env.CBASE_CONTAINER = "1";
      try { const r = await json(`${base}/api/logins/${way}`, { method, headers: HOST, body: JSON.stringify(body) }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; } finally { delete process.env.CBASE_CONTAINER; }
    };
    /** An import of `websites` = [[site, cookies, storage]] → `{ answers, over() }`: it ends it. */
    const session = async (websites) => {
      const { importId, publicKey } = await ask("POST", "import", { scope }), answers = [];
      for (const [n, [site, cookies, storage = []]] of websites.entries()) {
        const value = { source: { browser: "chrome", profile: "Default", profileLabel: "", device: "" }, cookies, storage };
        answers.push(await ask("POST", `import/${importId}`, { n, site, sealed: sealFill(value, publicKey, boundData("import", { importId, n, site }), { kind: "import" }) }));
      }
      return { answers, over: () => ask("DELETE", `import/${importId}`) };
    };
    const bring = async (...website) => (await session([website])).answers[0];
    await fn({ base, ws, w, chat, open, session, bring, remove: (site) => ask("DELETE", "imports", { scope, site }) });
  });
}
const told = async (s) => (await s.cdp.send("Storage.getCookies")).cookies;
const named = async (s) => (await told(s)).map((c) => `${c.name}=${c.value}`).sort();
/** A tab on `url` that stays → `{ targetId, say(expression), go(url) }`. */
async function tab(s, url) {
  const { targetId } = await s.cdp.send("Target.createTarget", { url });
  const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const say = async (expression) => { try { return (await s.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value; } catch { return undefined; } };
  const loaded = (at) => waitFor(async () => await say(`location.href === ${JSON.stringify(at)} && document.readyState`) === "complete", `${at} is loaded`);
  await loaded(url);
  return { targetId, say, go: async (at) => { await s.cdp.send("Page.navigate", { url: at }, sessionId); await loaded(at); } };
}
const DATABASES = "indexedDB.databases().then((all) => all.length)", TOKEN = `localStorage.getItem("token")`;

test("(1) what an import takes, a browser takes", { skip }, () => world(async ({ w, chat, open, bring }) => {
  const c = (name, over = {}) => ({ name, value: `v-${name}`, domain: "shop.example.com", path: "/", expires, httpOnly: false, secure: true, priority: "Medium", sourceScheme: "Secure", sourcePort: 443, ...over });
  const kinds = [c("host"), c("wide", { domain: ".example.com", httpOnly: true, sameSite: "Lax", priority: "High" }), c("__Host-strict", { sameSite: "Strict" }), c("__Secure-a", { path: "/deep", sourcePort: 8443 }), c("empty", { value: "" }), c("", { value: "no-name" }),
    c("framed", { domain: "widget.example.org", sameSite: "None", partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: true } }), c("letters", { value: "\u00fc \u5bc6 \"q\"" }),
    c("as an old browser kept it", { sourceScheme: "Unset", sourcePort: -1 }), { name: "bare", value: "x", domain: "example.com", path: "/", secure: true }];
  const live = await open(await chat());
  await live.cdp.send("Storage.setCookies", { cookies: [...kinds.slice(0, 5).map(({ domain, ...k }) => ({ ...k, value: "old", ...(domain.startsWith(".") ? { domain } : { url: `https://${domain}/` }) })), { name: "gone", value: "old", url: "https://a.example.com/", expires },
    { name: "of-session", value: "old", url: "https://example.com/" }, { name: "stays", value: "1", url: "https://example.net/", expires }, { name: "stays-too", value: "1", url: "https://example.net/" }] });
  assert.deepEqual(await bring("example.com", kinds), { site: "example.com", cookies: { set: kinds.length, refused: 0 }, storage: { kept: 0, refused: 0 }, live: 1, waits: 0, over: 0 });
  const kept = stock.cookiesOf(w).filter((r) => !r.cookie.name.startsWith("stays")).map((r) => r.key).sort(), next = await open(await chat());
  for (const [s, others] of [[live, ["stays", "stays-too"]], [next, ["stays"]]]) {
    const all = await told(s);
    assert.deepEqual(all.filter((x) => !x.name.startsWith("stays")).map(stock.cookieKey).sort(), kept);
    assert.deepEqual([all.filter((x) => x.name.startsWith("stays")).map((x) => x.name).sort(), all.some((x) => x.value === "old"), all.find((x) => x.name === "letters").value], [others, false, "\u00fc \u5bc6 \"q\""]);
  }
  await live.finish(); await next.finish();
  assert.equal(stock.cookiesOf(w).length, kinds.length + 1, "two browsers have ended, and nothing was taken for a change");
}));

test("(2) a page that is open", { skip }, () => world(async ({ w, chat, open, bring }) => {
  const s = await open(await chat()), page = await tab(s, `${ORIGIN}/`), tabs = [...s.tabs.keys()], front = s.activeTargetId;
  await page.say(`localStorage.setItem("token", "old"); localStorage.setItem("rest", "old"); 1`);
  seen.length = 0;
  assert.deepEqual((await bring(SHOP, [sid("mine")], [{ origin: ORIGIN, items: [["token", "brought"], ["key", "x"]] }, { origin: `http://www.${SHOP}`, items: [["token", "www"]] }])).live, 1);
  assert.deepEqual([seen, await page.say(`JSON.stringify([${TOKEN}, localStorage.getItem("rest"), localStorage.length])`)], [[], `["brought",null,2]`]);
  await waitFor(() => s.tabs.size === tabs.length, "the tab that wrote is gone");
  assert.deepEqual([[...s.tabs.keys()], s.activeTargetId], [tabs, front]);
  await page.go(`${ORIGIN}/next`);
  assert.equal(seen.find((r) => r.url === "/next").cookie, "sid=mine");
  // It goes on from there: signed out in the browser, signed out in the place.
  await s.cdp.send("Storage.clearCookies");
  await readAllLogins();
  assert.deepEqual(stock.cookiesOf(w), []);
  await s.finish();
}));

test("(3) an agent in it, or a lock", { skip }, () => world(async ({ base, chat, open, bring }) => {
  const id = await chat(), s = await open(id), page = await tab(s, `${ORIGIN}/`), hold = holdForAgent(`chat:${id}`, id), client = await cdpClient(`${base.replace(/^http/, "ws")}/api/browsers/cdp/${issueBrowserTicket({ chatId: id, open: async () => s.id })}`);
  const first = await bring(SHOP, [sid("one")], [{ origin: ORIGIN, items: [["token", "one"]] }]);
  assert.deepEqual([first.live, first.waits, await named(s), await page.say(TOKEN)], [0, 1, [], null]);
  // Its turn is over, and its client is still there: that one goes a moment later.
  hold.approve();
  await readAllLogins();
  assert.deepEqual([await named(s), await page.say(TOKEN)], [[], null], "while its client is still in it");
  client.close();
  await waitFor(() => !s.cdp.clients.size, "its client is gone");
  await s.logins.reading; // begun with that; the next one would be two minutes later
  assert.deepEqual([await named(s), await page.say(TOKEN)], [["sid=one"], "one"], "it has it as soon as the agent is through");
  const lock = await lockBrowser(s.id), second = await bring(SHOP, [sid("two")]);
  assert.deepEqual([second.live, second.waits], [0, 1]);
  await lock.unlock();
  await s.logins.reading;
  assert.deepEqual(await named(s), ["sid=two"]);
  // Nobody but the turn is in it: then its end is the one that counts.
  const next = holdForAgent(`chat:${id}`, id);
  assert.equal((await bring(SHOP, [sid("three")])).waits, 1);
  next.approve();
  await s.logins.reading;
  assert.deepEqual(await named(s), ["sid=three"]);
  await s.finish();
}));

test("(4) taken out", { skip }, () => world(async ({ w, chat, open, bring, remove }) => {
  await bring(SHOP, [sid("mine")], [{ origin: ORIGIN, items: [["token", "brought"]] }]);
  const resting = await chat(), a = await open(resting), store1 = await tab(a, `${ORIGIN}/`);
  assert.equal(await store1.say(TOKEN), "brought");
  await store1.say(`new Promise((r, x) => { const o = indexedDB.open("d", 1); o.onsuccess = () => { o.result.close(); r(1); }; o.onerror = x; })`);
  await a.finish();
  const b = await open(await chat()), page = await tab(b, `${ORIGIN}/`);
  assert.deepEqual([await named(b), await page.say(TOKEN), await page.say(DATABASES)], [["sid=mine"], "brought", 1], "starting point");
  assert.deepEqual(await remove(SHOP), { ok: true, live: 1, waits: 0 });
  await page.go(`${ORIGIN}/after`);
  assert.deepEqual([await named(b), await page.say(TOKEN), await page.say(DATABASES), stock.cookiesOf(w)], [[], null, 0, []]);
  await b.finish();
  for (const id of [resting, await chat()]) {
    const s = await open(id), again = await tab(s, `${ORIGIN}/`);
    assert.deepEqual([await named(s), await again.say(TOKEN), await again.say(DATABASES)], [[], null, 0]);
    await s.finish();
  }
}));

const day = (name, value, host) => ({ name, value, url: `https://${host}/`, expires });
/** The workspace's profile as an older version left it: with cookies, and with Local Storage at `hosts`. */
async function leave(profileDir, cookies, hosts) {
  fs.mkdirSync(profileDir, { recursive: true });
  const { proc, gate } = await launchBrowser({ profileDir, window: { w: 800, h: 600 } }), over = new Promise((r) => { proc.once("exit", r); });
  await noDownloads(gate);
  await gate.send("Storage.setCookies", { cookies });
  for (const host of hosts) { const t = await tab({ cdp: gate }, `http://${host}:${web.address().port}/`); await t.say(`localStorage.setItem("token", "old"); 1`); }
  await gate.send("Browser.close").catch(() => {});
  await over;
}
test("(5) before the first browser after an update", { skip }, () => world(async ({ ws, w, chat, open, bring, remove }) => {
  const [own] = workspaceProfiles(ws.id), PORT = web.address().port, far = `http://far.${SHOP}:${PORT}/`;
  const old = [day("sid", "old", SHOP), day("account", "old", SHOP), { name: "far", value: "old", url: far, expires, sourceScheme: "NonSecure", sourcePort: PORT }, day("rest", "old", "other.example.org")];
  const again = async () => { stock.dropPlace(w); fs.rmSync(own, { recursive: true, force: true }); await leave(own, old, [`far.${SHOP}`]); };
  const first = async () => { const s = await open(await chat()), page = await tab(s, far), has = [await named(s), await page.say(TOKEN)]; await s.finish(); return has; };
  await again();
  assert.deepEqual(await first(), [["account=old", "far=old", "rest=old", "sid=old"], "old"], "starting point: this is what it takes over");
  await again();
  await bring(SHOP, [sid("mine")]);
  assert.deepEqual(await first(), [["rest=old", "sid=mine"], null], "two accounts at once");
  await again();
  await bring(SHOP, [sid("mine")]);
  await remove(SHOP);
  assert.deepEqual(await first(), [["rest=old"], null], "taken out, and the old one is back");
  // Somebody works in that profile, so it cannot be read before the first browser of all.
  const lock = path.join(own, "SingletonLock");
  for (const taken of [false, true]) {
    await again();
    fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
    await bring(SHOP, [sid("mine")]);
    if (taken) await remove(SHOP);
    assert.equal(stock.seededAt(w), null, "starting point");
    fs.rmSync(lock);
    assert.deepEqual((await first())[0], taken ? ["rest=old"] : ["rest=old", "sid=mine"]);
  }
}));

test("(6) many websites at once", { skip }, () => world(async ({ ws, w, chat, open, session }) => {
  const stocks = workspaceProfiles(ws.id), website = (i) => [`site${i}.example`, [{ name: "sid", value: "x", domain: `site${i}.example`, path: "/", expires, secure: true }], [{ origin: `https://site${i}.example`, items: [["token", `t${i}`]] }]];
  const few = await session(Array.from({ length: CATCH_UP_FROM - 1 }, (_, i) => website(i)));
  await few.over();
  assert.equal(await catchUp({ kind: "workspace", id: ws.id }), false, "a browser for a few");
  const many = await session([website(CATCH_UP_FROM - 1)]), due = stock.lastChore(w);
  await many.over();
  await waitFor(() => stocks.every((dir) => stock.profileOf(dir)?.chore === due), "it is written into both");
  assert.deepEqual(fs.readdirSync(path.join(path.dirname(stocks[0]), "..", "logins")).filter((f) => f.startsWith("seed-")), []);
  const s = await open(await chat());
  const { targetId } = await s.cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true }), say = (method, params = {}) => s.cdp.send(method, params, sessionId);
  const off = s.cdp.onEvent((m) => { if (m.method === "Fetch.requestPaused") void say("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, body: "" }); });
  await say("Fetch.enable");
  for (const i of [0, CATCH_UP_FROM - 1]) { await say("Page.navigate", { url: `https://site${i}.example/` }); assert.equal((await say("Runtime.evaluate", { expression: TOKEN })).result.value, `t${i}`); }
  off();
  await s.finish();
}));
