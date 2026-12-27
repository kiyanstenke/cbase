// The sign-ins of the agents' browsers, with the real server and real Chromium (electron/server/logins/, browsers.js). The rules on their own: login-rules.test.js; against the state of the gateway:
// login-start.test.js. The websites are on this machine: `<name>.localhost` with the port of a small server that writes down who came with what.
//   (1) every kind of cookie goes through the stock unchanged; one Chromium does not take costs only itself. A profile whose browser has ended carries none, after a crash neither
//   (2) a chat's sign-in is there for the next chat of the workspace and of its projects; a project keeps those of its own websites to itself, its tab "Browser" included
//   (3) the saved tabs open only after the sign-ins are there: their first request carries them already. Order and active tab stay
//   (4) Local Storage and IndexedDB: shared up to a project's first own website. From then on it has its own: what was there comes along, without the own website, which addresses those are is read from the files Chromium writes; an old profile gives up what it had;
//       nothing goes back to the workspace. What is due is done before anybody is in the browser, and no request goes out for it
//   (5) from an older version: the cookies of the workspace's two profiles come once, the newer one wins, those of a project's profile never; one that is in use is asked again at the next start
//   (6) the browser that should read them does not come up, and the workspace's own one starts on that very profile: they are read the next time all the same. If they cannot even be set aside, it starts as it is
//
// Sabotages, each seen red: the batch of setCookies not taken apart, `dropCookies` out of over() ⇒ (1); projectId out of chatBrowserTarget or userBrowserTarget ⇒ (2); the tabs
// opened before logins.start, the first tab not made the active one, the empty tab left ⇒ (3); dropSiteData, clearInLine, `whole`, either dropDatabases or `chore >= at` out of site-data.js, giveBack without the question for its line
// or for how far it is, doChores out of start(), Fetch.enable out of browser-steps.js ⇒ (4); setSeeded always or never, the order of the files, `gone` not asked, the throwaway profile left ⇒ (5); nothing set aside, the
// profile read again in place of what was set aside, that left lying, `stillUnread` not asked ⇒ (6).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { closeBrowser, closeUserBrowser, getBrowser, listBrowsers, resolveChromium } from "../electron/server/browsers.js";
import { launchBrowser } from "../electron/server/browser-launch.js";
import { byHandProfile, siteDataDir, unreadProfile, workspaceProfiles } from "../electron/server/logins/forget.js";
import { originsIn } from "../electron/server/logins/site-data.js";
import { readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { noDownloads } from "./no-downloads.mjs";
import { json, makeProject, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";
import * as store from "../electron/server/store.js";

const skip = resolveChromium() ? false : "Chromium missing";
const seen = []; // { host, url, cookie }
const web = http.createServer((req, res) => {
  const host = req.headers.host.split(":")[0];
  if (req.url !== "/favicon.ico") seen.push({ host, url: req.url, cookie: req.headers.cookie ?? "" });
  const sid = /^\/login\?(\w+)$/.exec(req.url)?.[1];
  res.writeHead(200, { "Content-Type": "text/html", ...(sid ? { "Set-Cookie": `sid=${sid}; Path=/; Max-Age=86400` } : {}) });
  res.end("<!doctype html><title>page</title>");
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const PORT = web.address().port, SHOP = "shop.localhost", OTHER = "other.localhost";
const at = (host, rest = "/") => `http://${host}:${PORT}${rest}`;
test.after(() => { web.closeAllConnections(); web.close(); for (const b of listBrowsers()) closeBrowser(b.id); });

/** Runs `expression` in a new tab on `url` → its value. */
async function inPage(s, url, expression = "1") {
  const { targetId } = await s.cdp.send("Target.createTarget", { url });
  const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const say = async (e) => { try { return (await s.cdp.send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }, sessionId)).result?.value; } catch { return undefined; } };
  await waitFor(async () => await say(`location.href === ${JSON.stringify(url)} && document.readyState`) === "complete", `${url} is loaded`);
  const value = await say(expression);
  await s.cdp.send("Target.closeTarget", { targetId });
  return value;
}
const STORE = (v) => `(async () => { localStorage.setItem("who", ${JSON.stringify(v)}); const db = await new Promise((r, x) => { const o = indexedDB.open("d", 1); o.onupgradeneeded = () => o.result.createObjectStore("s"); o.onsuccess = () => r(o.result); o.onerror = x; });
  await new Promise((r, x) => { const t = db.transaction("s", "readwrite"); t.objectStore("s").put(${JSON.stringify(v)}, "who"); t.oncomplete = r; t.onerror = x; }); db.close(); return "stored"; })()`;
const LOOK = `(async () => { const names = (await indexedDB.databases()).map((d) => d.name); let v = null; if (names.includes("d")) { const db = await new Promise((r) => { const o = indexedDB.open("d", 1); o.onsuccess = () => r(o.result); });
  v = await new Promise((r) => { const g = db.transaction("s").objectStore("s").get("who"); g.onsuccess = () => r(g.result); }); db.close(); } return [localStorage.getItem("who"), v].join(); })()`;

async function world(fn) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "LL", wsPath), w = `ws:${ws.id}`;
    const project = async (name) => (await makeProject(base, ws.id, path.join(wsPath, name), name)).id;
    const chat = async (projectId = null) => { const c = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId, provider: "claude" }) }); store.addMessage(c.id, "user", "x"); return c.id; };
    const started = async (way) => { const r = await json(`${base}${way}/browser/ensure`, { method: "POST" }); assert.ok(r.status === 200 && r.body.id, JSON.stringify(r.body)); const s = await noDownloads(getBrowser(r.body.id)); return Object.assign(s, { finish: () => closeUserBrowser(s.scopeKey) }); };
    const open = (chatId) => started(`/api/chats/${chatId}`);
    const place = (of) => stock.cookiesOf(of).map((r) => `${r.cookie.name}=${r.cookie.value}`).sort();
    await fn({ base, ws, w, project, chat, open, started, place });
  });
}
const cookiesOf = async (s) => (await s.cdp.send("Storage.getCookies")).cookies.map((c) => `${c.name}=${c.value}`).sort();
const noCookies = (dir) => ["Cookies", "Cookies-journal", "Network/Cookies"].every((f) => !fs.existsSync(path.join(dir, "Default", f)));

test("(1) every kind of cookie, there and back", { skip }, () => world(async ({ w, chat, open }) => {
  const expires = Math.floor(Date.now() / 1000) + 86_400, one = await chat();
  const kinds = [
    { name: "host", url: "https://shop.example.com/", secure: true },
    { name: "wide", domain: ".example.com", secure: true, httpOnly: true, sameSite: "Lax" },
    { name: "__Host-strict", url: "https://shop.example.com/", secure: true, path: "/", sameSite: "Strict" },
    { name: "none", domain: ".example.com", secure: true, sameSite: "None", priority: "High" },
    { name: "framed", url: "https://widget.example.org/", secure: true, sameSite: "None", partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: true } },
    { name: "plain", url: "http://127.0.0.1/", path: "/deep" },
    { name: "empty", url: "http://port.example.net:8080/", value: "" },
    { name: "session", url: "https://shop.example.com/", expires: undefined },
  ].map((c) => ({ value: `v-${c.name}`, expires, ...c }));
  const told = async (s) => (await s.cdp.send("Storage.getCookies")).cookies.sort((a, b) => a.name.localeCompare(b.name));
  const a = await open(one), dir = a.profileDir;
  await a.cdp.send("Storage.setCookies", { cookies: kinds });
  const before = await told(a);
  assert.equal(before.length, kinds.length, "starting point: the browser took them all");
  await a.finish();
  assert.ok(noCookies(dir), "a resting profile has cookies");
  // One that Chromium refuses, among the good ones.
  stock.saveCookies(w, { put: [{ name: "__Host-broken", value: "x", domain: ".example.com", path: "/", expires, secure: false, httpOnly: false }] });
  const b = await open(await chat());
  assert.deepEqual(await told(b), before.filter((c) => c.name !== "session"));
  b.proc.kill("SIGKILL");
  await b.end;
  assert.ok(noCookies(b.profileDir), "after a crash the profile has cookies");
  assert.equal(stock.cookiesOf(w).length, kinds.length, "a crash is no sign-out");
}));

test("(2) shared in the workspace, a project's own to itself", { skip }, () => world(async ({ w, project, chat, open, started, place }) => {
  const p = await project("own"), q = await project("other");
  const visit = async (s, url) => { seen.length = 0; await inPage(s, url); return seen.find((r) => r.url === new URL(url).pathname + new URL(url).search).cookie; };
  const a = await open(await chat());
  await visit(a, at(SHOP, "/login?shared"));
  await a.finish();
  assert.deepEqual(place(w), ["sid=shared"]);
  takeOwned([{ projectId: p, names: [`www.${SHOP}`] }]);
  const mine = await open(await chat(p)), theirs = await open(await chat(q));
  assert.deepEqual([await visit(mine, at(SHOP)), await visit(theirs, at(SHOP))], ["", "sid=shared"]);
  await visit(mine, at(SHOP, "/login?mine"));
  await visit(mine, at(OTHER, "/login?free"));
  await readAllLogins(); // while it runs
  assert.deepEqual([place(`proj:${p}`), place(w)], [["sid=free", "sid=mine"], ["sid=shared"]], "also what it is signed in to anywhere else");
  const tab = await started(`/api/projects/${p}`), space = await started(`/api/workspaces/${store.getProject(p).workspaceId}`);
  assert.deepEqual([await visit(tab, at(SHOP)), await visit(tab, at(OTHER)), await visit(space, at(SHOP)), await visit(space, at(OTHER))], ["sid=mine", "sid=free", "sid=shared", ""]);
  for (const s of [mine, theirs, tab, space]) await s.finish();
  assert.deepEqual([place(`proj:${p}`), place(w)], [["sid=free", "sid=mine"], ["sid=shared"]]);
}));

test("(3) saved tabs open signed in", { skip }, () => world(async ({ chat, open }) => {
  const id = await chat(), a = await open(id), urls = ["/first", "/second", "/third"].map((p) => at(SHOP, p));
  const empty = [...a.tabs.keys()];
  await inPage(a, at(SHOP, "/login?tabs"));
  for (const url of urls) await a.cdp.send("Target.createTarget", { url });
  for (const targetId of empty) await a.cdp.send("Target.closeTarget", { targetId });
  await waitFor(async () => { try { return urls.every((u) => JSON.parse(fs.readFileSync(path.join(a.profileDir, "cbase-tabs.json"), "utf8")).urls.includes(u)); } catch { return false; } }, "the tabs are written down");
  const saved = JSON.parse(fs.readFileSync(path.join(a.profileDir, "cbase-tabs.json"), "utf8")).urls;
  await a.finish();
  seen.length = 0;
  const b = await open(id);
  await waitFor(async () => urls.every((u) => seen.some((r) => at(r.host, r.url) === u)), "all of them were asked for");
  assert.deepEqual([...new Set(seen.map((r) => r.cookie))], ["sid=tabs"], "a page saw somebody who is not signed in");
  await waitFor(async () => [...b.tabs.values()].every((t) => t.url !== "about:blank"), "no empty tab is left");
  assert.equal(b.tabs.size, urls.length);
  assert.equal(b.tabs.get(b.activeTargetId).url, saved[0], "the first one is the one in front");
  await b.finish();
}));

test("(4) Local Storage and IndexedDB", { skip }, () => world(async ({ ws, w, project, chat, open, started }) => {
  const p = await project("own"), old = await chat(p);
  const put = async (s, v) => { for (const h of [SHOP, OTHER]) assert.equal(await inPage(s, at(h), STORE(v)), "stored"); };
  const look = async (s) => [await inPage(s, at(SHOP), LOOK), await inPage(s, at(OTHER), LOOK)];
  const BOTH = (v) => `${v},${v}`, NONE = ",";
  // Shared: a project's chat, and the next one in the workspace. The project's own browser takes part: login-goes-on.test.js (5).
  const a = await open(old);
  await put(a, "shared");
  await a.finish();
  const mark = path.join(a.profileDir, "Default", "IndexedDB", "https_mark.example_0.indexeddb.leveldb", "MARK"); // only this profile has it
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, "x");
  const b = await open(await chat());
  assert.deepEqual(await look(b), [BOTH("shared"), BOTH("shared")]);
  await b.finish();
  // A website of its own, and what the workspace had there is cleared: only there.
  const between = await open(await chat(p));
  takeOwned([{ projectId: p, names: [SHOP] }]);
  const c = await open(await chat(p));
  assert.ok(fs.existsSync(siteDataDir(p)));
  assert.deepEqual(await look(c), [NONE, BOTH("shared")], "the first browser on the line of its own");
  assert.equal(await inPage(between, at(SHOP), STORE("nobody's")), "stored"); // it began while the website was shared
  await between.finish();
  await put(c, "mine");
  await c.finish();
  const d = await open(old);
  assert.equal(d.logins.line, `proj:${p}`);
  assert.deepEqual(await look(d), [BOTH("mine"), BOTH("mine")], "a profile from before");
  assert.ok(!fs.existsSync(mark), "it kept what it had from the workspace");
  await d.finish();
  // For which addresses there is something, out of the files a real Chromium has written, with the port. More may stand there: what was cleared stays in the files for a while.
  const origins = [SHOP, OTHER].map((h) => at(h).slice(0, -1)), read = originsIn(d.profileDir);
  assert.deepEqual(origins.filter((o) => !read.includes(o)), []);
  const tab = await started(`/api/projects/${p}`);
  assert.deepEqual(await look(tab), [BOTH("mine"), BOTH("mine")], "the tab \"Browser\" of the project is on its line as well");
  await tab.finish();
  const e = await open(await chat());
  assert.deepEqual(await look(e), [BOTH("shared"), BOTH("shared")], "something came back to the workspace");
  // It becomes the project's own no more: the workspace's again, and nothing of what it had goes along. Set back, it is there.
  takeOwned([]);
  const f = await open(await chat(p)), f2 = await open(old);
  assert.deepEqual([f.logins.line, await look(f), await look(f2)], [w, [BOTH("shared"), BOTH("shared")], [BOTH("shared"), BOTH("shared")]]);
  await f.finish(); await f2.finish();
  takeOwned([{ projectId: p, names: [SHOP] }]);
  const f3 = await open(old);
  assert.deepEqual([f3.logins.line, await look(f3)], [`proj:${p}`, [BOTH("mine"), BOTH("mine")]]);
  await f3.finish();
  takeOwned([]);
  await e.finish();

  // What a person changes: set and cleared in every profile of the line, one after the other, and no request goes out.
  stock.addChores(w, [{ kind: "clear", origin: at(SHOP).slice(0, -1) }, { kind: "set", origin: at(OTHER).slice(0, -1), items: [["who", "imported"], ["quote", "\u2028 \"x\" </script>"]] }]);
  seen.length = 0;
  const g = await open(await chat());
  assert.deepEqual(seen, [], "a request went out");
  assert.equal(g.tabs.size, 1);
  assert.deepEqual(await look(g), [NONE, "imported,shared"]);
  assert.equal(await inPage(g, at(OTHER), `localStorage.getItem("quote")`), "\u2028 \"x\" </script>");
  await g.finish();
  // One that is behind does not bring back what was cleared: `h` began before the next chore and ends after it was done elsewhere.
  const behind = await chat(), h = await open(behind);
  await inPage(h, at(SHOP), STORE("behind"));
  stock.addChores(w, [{ kind: "clear", origin: at(OTHER).slice(0, -1) }]);
  const i = await open(await chat());
  assert.deepEqual(await look(i), [NONE, NONE]);
  // One of the stocks is in use meanwhile: it stays behind.
  const lock = path.join(workspaceProfiles(ws.id)[1], "SingletonLock");
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
  await i.finish();
  await h.finish();
  fs.rmSync(lock);
  const k = await open(await chat());
  assert.deepEqual(await look(k), [NONE, NONE], "an older state came back");
  await k.finish();
  const again = await open(behind);
  // A Local Storage cannot be divided: it takes over the whole one of the line. Of its databases only the cleared ones go.
  assert.deepEqual(await look(again), [",behind", NONE], "the one that was behind still has what was cleared");
  await again.finish();
}));

const expires = Math.floor(Date.now() / 1000) + 86_400;
/** A profile as an older version left it: with its cookies in it. */
const leave = async (profileDir, cookies) => {
  fs.mkdirSync(profileDir, { recursive: true });
  const { proc, gate } = await launchBrowser({ profileDir, window: { w: 800, h: 600 } });
  const over = new Promise((r) => proc.once("exit", r));
  await noDownloads(gate);
  await gate.send("Storage.setCookies", { cookies: cookies.map(([name, value]) => ({ name, value, url: "https://shop.example.com/", expires })) });
  await gate.send("Browser.close").catch(() => {});
  await over;
  assert.ok(!noCookies(profileDir), "starting point: the profile has its cookies");
};

test("(5) what an older version left", { skip }, () => world(async ({ ws, w, project, chat, open, place }) => {
  const [own] = workspaceProfiles(ws.id), byHand = byHandProfile(ws.id);
  const p = await project("own"), id = await chat(p), probe = await open(id), dir = probe.profileDir;
  await probe.finish();
  assert.ok(stock.seededAt(w), "nothing there: asked, and done");
  stock.dropPlace(w);
  await leave(byHand, [["sid", "old"], ["hand", "1"]]);
  await leave(own, [["sid", "newer"], ["own", "1"]]);
  await leave(dir, [["sid", "mixed"], ["project", "1"]]);
  // In use: somebody works in it by hand.
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(byHand, "SingletonLock"));
  const a = await open(id);
  assert.deepEqual([await cookiesOf(a), stock.seededAt(w)], [["own=1", "sid=newer"], null]);
  await a.cdp.send("Storage.clearCookies");
  await a.cdp.send("Storage.setCookies", { cookies: [{ name: "sid", value: "newer", url: "https://shop.example.com/", expires }] }); // signed out of "own"
  await a.finish();
  fs.rmSync(path.join(byHand, "SingletonLock"));
  const b = await open(await chat());
  assert.deepEqual(await cookiesOf(b), ["hand=1", "sid=newer"], "what was signed out of meanwhile came back");
  assert.ok(stock.seededAt(w));
  await b.cdp.send("Storage.clearCookies");
  await b.finish();
  const c = await open(await chat());
  assert.deepEqual([await cookiesOf(c), place(w)], [[], []], "signed out, and it came back from the old files");
  await c.finish();
  // Both at once: the newer file wins, whichever stands first.
  stock.dropPlace(w);
  const d = await open(await chat());
  assert.deepEqual(await cookiesOf(d), ["hand=1", "own=1", "sid=newer"]);
  await d.finish();
  assert.deepEqual(fs.readdirSync(path.dirname(path.dirname(siteDataDir("x")))).filter((n) => n.startsWith("seed-")), []);
}));

test("(6) what an older version left, and the browser that should read it does not come up", { skip }, () => world(async ({ ws, w, started, place }) => {
  const [own] = workspaceProfiles(ws.id), way = `/api/workspaces/${ws.id}`, real = resolveChromium(), folder = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-flaky-")), flaky = path.join(folder, "chromium"), prior = process.env.CBASE_CHROMIUM;
  const failing = (on) => fs.writeFileSync(path.join(folder, "fail"), on ? "seed-" : "nothing"); // the throwaway browser alone
  fs.writeFileSync(flaky, `#!/bin/bash\ncase "$*" in *"$(cat "${folder}/fail")"*) exit 1;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  try {
    await leave(own, [["sid", "old"], ["rest", "1"]]);
    process.env.CBASE_CHROMIUM = flaky;
    failing(true);
    const a = await started(way);
    assert.deepEqual([await cookiesOf(a), stock.seededAt(w)], [[], null]);
    await a.cdp.send("Storage.setCookies", { cookies: [{ name: "sid", value: "new", url: "https://shop.example.com/", expires }] });
    await a.finish();
    assert.ok(noCookies(own), "at rest without cookies all the same");
    failing(false);
    const b = await started(way);
    assert.deepEqual([await cookiesOf(b), place(w), Boolean(stock.seededAt(w)), fs.existsSync(unreadProfile(ws.id))], [["rest=1", "sid=new"], ["rest=1", "sid=new"], true, false]);
    await b.finish();
    // Nor can they be set aside: something stands in the way there.
    stock.dropPlace(w);
    await leave(own, [["sid", "old"]]);
    failing(true);
    fs.mkdirSync(path.dirname(unreadProfile(ws.id)), { recursive: true });
    fs.writeFileSync(unreadProfile(ws.id), "in the way");
    const c = await started(way);
    assert.deepEqual(await cookiesOf(c), ["sid=old"], "it starts as it is");
    await c.finish();
    assert.ok(!noCookies(own));
    fs.rmSync(unreadProfile(ws.id));
    failing(false);
    const d = await started(way);
    assert.deepEqual([await cookiesOf(d), place(w)], [["sid=old"], ["sid=old"]]);
    await d.finish();
  } finally { if (prior === undefined) delete process.env.CBASE_CHROMIUM; else process.env.CBASE_CHROMIUM = prior; fs.rmSync(folder, { recursive: true, force: true }); }
}));
