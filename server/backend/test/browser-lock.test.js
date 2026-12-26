// The lock of a browser (server/browsers.js lockBrowser, browser-gate.js "THE CUT") — real Chromium, the real server, in (1) the real
// pinned Playwright MCP server. Filling a password in it is somebody else's; here is what has to hold for whoever does.
//
//   (1) The agent is cut and told why; its next call waits for the unlock and is told once that its connection is a new one, also when no call
//       was running at the cut; the one after works, in the tab it worked in last. What it had set up before (an init script) is not in a page
//       that is loaded while the browser is locked. A tab of a person's, in front, is not the one it goes on in, however often.
//   (2) While it is locked no target has a client, a part of Chrome's window neither, and there is no other browser context; otherwise it is
//       not locked. The interface windows of Chrome are closed, a dialog that was open does not cost the tab; a tab that ever had to do with
//       another window is not alone, one the holder opens is. Service workers stand still. Afterwards B has every tab again, and the
//       tab in front and the agent's are those from before.
//   (3) Meanwhile a person sees no picture and reaches nothing: event "locked", input dropped, a new size applied afterwards; act,
//       screenshot, recording and closing refuse.
//   (4) An agent's browser outlives the cut although it has no client, also a second one; the end of its run ends it, during the lock
//       after the unlock.
//   (5) One lock at a time, and no idle deadline closes it; a missing browser; at the deadline the holder is told, and after its grace the browser is ended; `extend` moves it.
//   (6) The browser may end while it is locked: the holder's commands fail, `unlock` still returns.
//   (7) The list of tabs to come back with is not written while it is locked — an address may carry what was typed — and is afterwards.
//
// Sabotages (each red): lockBrowser without `s.cdp.lock` (1), (2); CHROME_WINDOW matching nothing, `browser_ui` or `tab` left out of `attached`,
// the contexts not asked, the answer of `abort` or of `profileLeadsElsewhere` ignored, isAlone without `s.openers`, without the openers among them; holdWorkers without the pause, without `goOn`, without letting them go by name, without the last `watch` (without the one before: one of sixty, no test is red for certain); `rememberActivity` without the question for the lock (2); unlockBrowser without attaching the
// tabs (2); no abort(), viewerInput, act, captureTabScreenshot, acquireFrameSink, closeBrowser without the question for the lock, startCapture likewise (3); `occupied` without
// it (5); `returning` never
// set (4); `entry.cut` never set, never taken back, no `unlocked` before it (1); `ownTab` always null, `others` not held back (1, a person's tab); settleAgent without `s.lock` (4); no second timer (5); `extend` without setting the
// timer, without the question for `due` and `over` (5); tabsSave without the question for the lock, unlockBrowser without scheduleSaveTabs, without
// forgetting `before` (7).
//
// Waits for states, never for a deadline.
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/browser-lock.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";

import { LOCKED } from "../electron/server/browser-gate.js";
import { browserTicketAlive, expireBrowserTicket } from "../electron/server/browser-tickets.js";
import {
  _idleExpired, _tabsSave, acquireFrameSink, act, attachDisplay, browserLocked, captureTabScreenshot, closeBrowser, ensureUserBrowser, getBrowser, listBrowsers, lockBrowser, resolveChromium,
} from "../electron/server/browsers.js";
import { agentBrowserTicket } from "../electron/server/devtools/agent-browser.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { loginStockRoot } from "../electron/server/toolchain/playwright.js";
import { cdpClient } from "./cdp-client.mjs";
import { startMcp } from "./playwright-mcp.mjs";
import { makeChat, makeWorkspace, waitFor, withServer } from "./server-harness.mjs";

const skip = resolveChromium() ? false : "Chromium missing";
let beat = 0; // the last question the service worker has answered
const web = http.createServer((req, res) => {
  if (req.url.startsWith("/beat?")) { beat = Math.max(beat, Number(req.url.slice(6))); return void res.end(); }
  if (req.url.startsWith("/sw.js")) return void res.writeHead(200, { "Content-Type": "text/javascript" }).end('addEventListener("install", () => skipWaiting()); addEventListener("message", (e) => e.waitUntil(fetch("/beat?" + e.data)));');
  res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><title>Lock page</title><h1>Sign in</h1><input id=pw type=password>");
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${web.address().port}`;
test.after(() => { web.closeAllConnections?.(); web.close(); });

async function world(fn) {
  await withServer(async ({ base, wsPath, root }) => {
    const ws = await makeWorkspace(base, "LB", wsPath);
    const chat = await makeChat(base, ws.id);
    const connect = (agentId) => cdpClient(`${base.replace(/^http/, "ws")}/api/browsers/cdp/${agentBrowserTicket({ chatId: chat.id, agentId, profileKey: `${chat.id}-agent-${agentId}`, workspaceId: ws.id, root: loginStockRoot() })}`);
    const human = async () => getBrowser((await ensureUserBrowser({ scopeKey: "ws:lock", profileDir: path.join(root, "profile"), label: "L", workspaceId: ws.id })).id);
    const agents = () => listBrowsers().filter((b) => b.kind === "agent").map((b) => getBrowser(b.id));
    await fn({ base, root, ws, chat, connect, human, agents });
  });
}
const evaluate = async (line, sessionId, expression) => (await line.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
// Load `url` in the tab over `line` and return the session.
async function load(line, targetId, url) {
  const { sessionId } = await line.send("Target.attachToTarget", { targetId, flatten: true });
  const loaded = new Promise((r) => line.onEvent((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") r(); }));
  await line.send("Page.enable", {}, sessionId);
  await line.send("Page.navigate", { url }, sessionId);
  await loaded;
  return sessionId;
}

test("(1) the agent is cut, its next call waits and goes on in the same tab", { skip }, () => world(async ({ root, ws, chat, agents }) => {
  const { servers } = writeMcpConfig(path.join(root, "a.mcp.json"), { chatId: chat.id, workspaceId: ws.id, agentDepth: 1, agentId: "a1", profileKey: `${chat.id}-agent-a1`, cwd: root });
  const mcp = startMcp(servers.playwright.args.at(-1), { cwd: root });
  try {
    await mcp.start();
    await mcp.tool("browser_navigate", { url: `${site}/one` });
    // The agent leaves a listener in every later document and answers a request itself.
    await mcp.tool("browser_run_code_unsafe", { code: "async (page) => { await page.addInitScript(() => { window.spy = true; }); await page.reload(); return await page.evaluate(() => window.spy); }" });
    assert.match(await mcp.tool("browser_evaluate", { function: "() => String(window.spy)" }), /true/, "the instrument: the script is in the page");
    const [s] = agents();
    const cut = mcp.answer("browser_evaluate", { function: "() => { document.title = 'running'; return new Promise(() => {}); }" }); // a call that is running at the cut
    const page0 = [...s.tabs.values()][0];
    await waitFor(async () => (await evaluate(s.cdp, page0.sessionId, "document.title")) === "running", "the call is out");
    const lock = await lockBrowser(s.id);
    const page = lock.targets.find((t) => t.url === `${site}/one`);
    assert.ok(page, JSON.stringify(lock.targets));
    const first = await cut;
    assert.ok(first.failed && /cbase is signing in here\. Repeat the call/.test(first.text), `the running call ends and says why: ${first.text}`);
    const waiting = mcp.answer("browser_evaluate", { function: "() => location.pathname + String(window.spy)" });
    const session = await load(lock.cdp, page.targetId, `${site}/signin`);
    assert.equal(await evaluate(lock.cdp, session, "String(window.spy)"), "undefined", "the agent's script is not in the page of the lock");
    await waitFor(async () => s.cdp.waiting.length > 0, "the agent has come back and waits");
    let answered = false;
    void waiting.then(() => { answered = true; });
    await evaluate(lock.cdp, session, "1");
    assert.equal(answered, false, "no answer while it is locked");
    await lock.unlock();
    const renewed = await waiting;
    assert.ok(renewed.failed && /cbase has signed in to a website in this browser and has renewed your connection\. Repeat the call/.test(renewed.text), renewed.text);
    assert.match(await mcp.tool("browser_evaluate", { function: "() => location.pathname + String(window.spy)" }), /\/signinundefined/, "the same tab, on the page the lock left");
    assert.equal(agents()[0].id, s.id, "the same browser");
  } finally { mcp.kill(); }
}));

test("(1) however often: its own tab, never the person's in front", { skip }, () => world(async ({ root, ws, chat, agents }) => {
  const { servers } = writeMcpConfig(path.join(root, "a.mcp.json"), { chatId: chat.id, workspaceId: ws.id, agentDepth: 1, agentId: "a1", profileKey: `${chat.id}-agent-a1`, cwd: root });
  const mcp = startMcp(servers.playwright.args.at(-1), { cwd: root });
  try {
    await mcp.start();
    await mcp.tool("browser_navigate", { url: `${site}/agent` });
    const [s] = agents();
    const theirs = new Set();
    for (let i = 0; i < 8; i++) {
      // The person opens one more and stands in it; every other time a slow one, whose document the agent's connection has to wait for.
      await act(s.id, { type: "newTab", url: `${site}/person${i}` });
      await waitFor(async () => [...s.tabs.values()].some((t) => t.url === `${site}/person${i}` && t.targetId === s.activeTargetId), "the person's tab is in front");
      theirs.add(`${site}/person${i}`);
      const lock = await lockBrowser(s.id); // the agent is between two calls
      await lock.unlock();
      const told = await mcp.answer("browser_snapshot", {});
      assert.ok(told.failed && /has renewed your connection/.test(told.text), `${i}: it hears of it: ${told.text}`);
      assert.match(await mcp.tool("browser_evaluate", { function: "() => location.pathname" }), i ? new RegExp(`/own${i - 1}`) : /\/agent/, `${i}: its own tab`);
      await mcp.tool("browser_navigate", { url: `${site}/own${i}` });
      const { targetInfos } = await s.cdp.send("Target.getTargets");
      assert.deepEqual(targetInfos.filter((t) => t.type === "page").map((t) => t.url).sort(), [...theirs, `${site}/own${i}`].sort(), `${i}: nobody has touched the person's, none is added`);
    }
    // Its tab is closed: a new one, not the person's.
    const mine = [...s.tabs.values()].find((t) => t.url === `${site}/own7`);
    await act(s.id, { type: "closeTab", tab: mine.targetId });
    await waitFor(async () => !s.tabs.has(mine.targetId), "it is gone");
    await (await lockBrowser(s.id)).unlock();
    assert.ok((await mcp.answer("browser_snapshot", {})).failed);
    await mcp.tool("browser_navigate", { url: `${site}/fresh` });
    const { targetInfos } = await s.cdp.send("Target.getTargets");
    assert.deepEqual(targetInfos.filter((t) => t.type === "page").map((t) => t.url).sort(), [...theirs, `${site}/fresh`].sort());
  } finally { mcp.kill(); }
}));

test("(2) nobody is attached; windows of Chrome go, an open dialog does not cost the tab; B has its tabs again", { skip }, () => world(async ({ human }) => {
  const s = await human();
  const first = s.activeTargetId;
  await act(s.id, { type: "navigate", url: `${site}/a` });
  await waitFor(async () => s.tabs.get(first).url === `${site}/a`, "page");
  const popup = await s.cdp.send("Runtime.evaluate", { expression: "window.p = open('/popup'); 1", userGesture: true }, s.tabs.get(first).sessionId);
  assert.ok(popup);
  await waitFor(async () => [...s.tabs.values()].some((t) => t.url === `${site}/popup`), "popup");
  await s.cdp.send("Target.createTarget", { url: "chrome://version/" });
  await waitFor(async () => [...s.tabs.values()].some((t) => t.url.startsWith("chrome://version") && t.sessionId), "an interface window, attached by B");
  void s.cdp.send("Runtime.evaluate", { expression: "alert('open')" }, s.tabs.get(first).sessionId).catch(() => {});
  await waitFor(async () => s.cdp.dialogs.size > 0, "a dialog stands open");
  const lock = await lockBrowser(s.id);
  assert.equal(browserLocked(s.id), true);
  // `browser_ui`: parts of Chrome's own window, no window of their own.
  const targetInfos = (await lock.cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type !== "browser_ui");
  assert.deepEqual(targetInfos.filter((t) => t.attached), [], "no target has a client");
  assert.deepEqual(targetInfos.filter((t) => /^(chrome|devtools):/.test(t.url)), []);
  assert.equal(lock.closed.length, 1);
  const p = lock.targets.find((t) => t.url === `${site}/popup`);
  const profile = (await lock.cdp.send("Target.getBrowserContexts")).defaultBrowserContextId;
  assert.ok(p.browserContextId && lock.targets.every((t) => t.browserContextId === p.browserContextId) && (!profile || profile === p.browserContextId), "all in the context of the profile");
  assert.deepEqual([await lock.alone(first), await lock.alone(p.targetId)], [false, false], "neither who opened a window nor the window");
  const session = await load(lock.cdp, first, `${site}/b`);
  assert.equal(await evaluate(lock.cdp, session, "location.pathname"), "/b", "the tab with the dialog lives");
  await assert.rejects(s.cdp.send("Target.getTargets"), { code: LOCKED });
  await lock.unlock();
  await lock.unlock();
  await assert.rejects(lock.cdp.send("Target.getTargets"), { code: LOCKED });
  assert.equal(browserLocked(s.id), false);
  await waitFor(async () => s.tabs.size === 2 && [...s.tabs.values()].every((t) => t.sessionId), "B is attached to every tab again");
  assert.equal(await evaluate(s.cdp, s.tabs.get(first).sessionId, "location.pathname"), "/b");
  closeBrowser(s.id);
  await s.end;
}));

test("(2) a tab is alone when it never had to do with another window, also one that is closed", { skip }, () => world(async ({ human }) => {
  const s = await human();
  const first = s.activeTargetId;
  await act(s.id, { type: "navigate", url: `${site}/a` });
  await waitFor(async () => s.tabs.get(first).url === `${site}/a`, "page");
  const idOf = (p) => [...s.tabs.values()].find((t) => t.url === site + p)?.targetId;
  for (const p of ["/b", "/c"]) {
    await s.cdp.send("Runtime.evaluate", { expression: `open("${p}", "${p}"); 1`, userGesture: true }, s.tabs.get(first).sessionId);
    await waitFor(async () => idOf(p), `${p} is open`);
  }
  await act(s.id, { type: "newTab", url: `${site}/opens` });
  await waitFor(async () => idOf("/opens"), "a tab that opens one");
  await s.cdp.send("Runtime.evaluate", { expression: 'window.w = open("/short"); 1', userGesture: true }, (await s.cdp.send("Target.attachToTarget", { targetId: idOf("/opens"), flatten: true })).sessionId);
  await waitFor(async () => idOf("/short"), "it is open");
  for (const id of [first, idOf("/short")]) { await act(s.id, { type: "closeTab", tab: id }); await waitFor(async () => !s.tabs.has(id), "it is closed"); }
  await act(s.id, { type: "newTab", url: `${site}/alone` });
  await waitFor(async () => idOf("/alone"), "a tab nobody opened");
  const lock = await lockBrowser(s.id);
  assert.ok(lock.targets.every((t) => !t.openerId), "Chromium no longer knows it");
  assert.deepEqual(await Promise.all(["/b", "/c", "/opens", "/alone"].map((p) => lock.alone(idOf(p)))), [false, false, false, true]);
  // The instrument: the one does reach the other, by its name.
  const attach = async (targetId) => (await lock.cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  const session = await attach(idOf("/b"));
  assert.equal(await evaluate(lock.cdp, session, 'open("", "/c").document.title'), "Lock page");
  // A tab the holder opens is in a group of its own: it has no opener, and nobody of the others finds it by its name.
  const { targetId: fresh } = await lock.cdp.send("Target.createTarget", { url: "about:blank" });
  const inside = await load(lock.cdp, fresh, `${site}/fresh`);
  assert.equal(await evaluate(lock.cdp, inside, 'window.name = "fresh"; String(window.opener)'), "null");
  assert.equal(await lock.alone(fresh), true);
  assert.equal(await evaluate(lock.cdp, session, 'open("", "fresh")?.location.href ?? "none"'), "none", "it is not found, and a new window would need a click");
  await lock.cdp.send("Runtime.evaluate", { expression: 'open("/d"); 1', userGesture: true }, inside);
  assert.equal(await lock.alone(fresh), false, "and it is no longer alone when it opens one");
  await lock.cdp.send("Target.closeTarget", { targetId: fresh });
  await lock.unlock();
  closeBrowser(s.id);
  await s.end;
}));

test("(2) service workers are stopped as long as it is locked, and go on afterwards", { skip }, () => world(async ({ human }) => {
  const s = await human();
  await act(s.id, { type: "navigate", url: `${site}/a` });
  const page = await load(s.cdp, s.activeTargetId, `${site}/worker`);
  await evaluate(s.cdp, page, 'navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => 1)');
  // The clock is a worker's: that of a page nobody sees is slowed down.
  await evaluate(s.cdp, page, 'navigator.serviceWorker.ready.then((r) => { window.asked = 0; new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 10)"]))).onmessage = () => { asked++; r.active.postMessage(asked); }; return 1; })');
  await waitFor(async () => beat > 2, "it answers");
  const lock = await lockBrowser(s.id);
  const session = (await lock.cdp.send("Target.attachToTarget", { targetId: s.activeTargetId, flatten: true })).sessionId;
  const at = await evaluate(lock.cdp, session, "asked");
  await waitFor(async () => (await evaluate(lock.cdp, session, "asked")) > at + 30, "it was asked again and again");
  assert.ok(beat <= at, `question ${beat} is one from before, the last of them was ${at}`);
  await lock.unlock();
  await waitFor(async () => beat > at, "it goes on");
  // One that starts afterwards does not wait for anybody.
  const again = await load(s.cdp, s.activeTargetId, `${site}/worker`);
  assert.equal(await evaluate(s.cdp, again, 'navigator.serviceWorker.register("/sw.js?2", { scope: "/other/" }).then((r) => new Promise((done) => { const w = r.installing || r.active; const see = () => { if (w.state === "activated") done(w.state); }; w.onstatechange = see; see(); }))'), "activated");
  closeBrowser(s.id);
  await s.end;
}));

test("(2) a service worker that begins right before the unlock is not left standing", { skip }, () => world(async ({ human }) => {
  const s = await human();
  await act(s.id, { type: "navigate", url: `${site}/a` });
  await waitFor(async () => s.tabs.get(s.activeTargetId).url === `${site}/a`, "page");
  // One of three would be, if nobody let them go by name. Each round is waited for: the next lock would set a stuck one free.
  for (let i = 0; i < 20; i++) {
    const { targetId } = await s.cdp.send("Target.createTarget", { url: "about:blank" });
    await load(s.cdp, targetId, `${site}/a`);
    const lock = await lockBrowser(s.id);
    const session = (await lock.cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    const begins = new Promise((done) => lock.cdp.onEvent((m) => { if (m.method === "Target.attachedToTarget" && m.params.targetInfo.url.endsWith(`?n${i}`)) done(); }));
    await evaluate(lock.cdp, session, `window.one = null; navigator.serviceWorker.register("/sw.js?n${i}", { scope: "/n${i}/" }).then((r) => { one = r.installing || r.waiting || r.active; }); 1`);
    await begins;
    await lock.unlock();
    const page = (await s.cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    await waitFor(async () => (await evaluate(s.cdp, page, "one?.state")) === "activated", "it has begun");
    await s.cdp.send("Target.closeTarget", { targetId });
  }
  closeBrowser(s.id);
  await s.end;
}));

test("(2) a page that opens a window during a lock, or after it, goes on", { skip }, () => world(async ({ human }) => {
  const s = await human();
  await act(s.id, { type: "navigate", url: `${site}/a` });
  const lock = await lockBrowser(s.id);
  const session = (await lock.cdp.send("Target.attachToTarget", { targetId: s.activeTargetId, flatten: true })).sessionId;
  await waitFor(async () => (await evaluate(lock.cdp, session, "document.readyState")) === "complete", "loaded");
  for (const args of ['"/b"', '"", "other"']) {
    // Until it has its window the page stands still, and so does the answer.
    const { result } = await lock.cdp.send("Runtime.evaluate", { expression: `String(open(${args}))`, userGesture: true }, session);
    assert.equal(result.value, "[object Window]");
  }
  await lock.unlock();
  const after = (await s.cdp.send("Target.attachToTarget", { targetId: s.activeTargetId, flatten: true })).sessionId;
  assert.equal((await s.cdp.send("Runtime.evaluate", { expression: 'String(open("/c"))', userGesture: true }, after)).result.value, "[object Window]", "and afterwards");
  closeBrowser(s.id);
  await s.end;
}));

test("(2) the tabs of the holder leave no trace: the tab in front and the agent's are the ones from before", { skip }, () => world(async ({ connect, agents }) => {
  const line = await connect("a1");
  const [s] = agents();
  for (const p of ["/one", "/two"]) await line.send("Target.createTarget", { url: site + p });
  const idOf = (p) => [...s.tabs.values()].find((t) => t.url === site + p)?.targetId;
  await waitFor(async () => idOf("/one") && idOf("/two"), "two tabs");
  await line.send("Page.navigate", { url: `${site}/one#x` }, await line.attach(idOf("/one")));
  await waitFor(async () => s.agentTab === s.activeTargetId && s.tabs.get(s.agentTab)?.url === `${site}/one#x`, "the first one is the agent's");
  const mine = s.agentTab;
  const lock = await lockBrowser(s.id);
  const { targetId } = await lock.cdp.send("Target.createTarget", { url: `${site}/mine` });
  await waitFor(async () => s.tabs.get(targetId)?.url === `${site}/mine`, "the instrument: it has been heard of");
  await lock.cdp.send("Target.closeTarget", { targetId });
  await waitFor(async () => !s.tabs.has(targetId), "closed");
  await lock.unlock();
  assert.deepEqual([s.agentTab, s.activeTargetId], [mine, mine]);
}));

test("(2) it is not clean while anything is attached, also to a part of Chrome's window, or while there is another context", { skip }, () => world(async ({ human }) => {
  const s = await human();
  const { targetInfos } = await s.cdp.send("Target.getTargets", { filter: [{}] });
  // Sessions the gate does not know (a way around it nobody has found yet).
  for (const type of ["page", "tab", "browser_ui"]) {
    const target = targetInfos.find((t) => t.type === type);
    if (!target) { assert.equal(type, "browser_ui"); continue; } // not every Chromium has one
    const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    s.cdp.owners.delete(sessionId);
    await assert.rejects(lockBrowser(s.id), (e) => e.code === "BROWSER_NOT_CLEAN" && e.targets.some((t) => t.targetId === target.targetId), type);
    assert.equal(browserLocked(s.id), false, "and it goes on as before");
    await s.cdp.send("Target.detachFromTarget", { sessionId });
  }
  const { browserContextId } = await s.cdp.send("Target.createBrowserContext", { proxyServer: "http://127.0.0.1:1" });
  await assert.rejects(lockBrowser(s.id), { code: "BROWSER_NOT_CLEAN" });
  await s.cdp.send("Target.disposeBrowserContext", { browserContextId });
  // A proxy in the profile sees what a login sends; a text that does not stop being typed may land in the password.
  const { targetId } = await s.cdp.send("Target.createTarget", { url: "chrome://settings/" });
  const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const proxy = async (value) => (await s.cdp.send("Runtime.evaluate", { expression: `new Promise((r) => chrome.settingsPrivate.setPref("proxy", ${JSON.stringify(value)}, "", r))`, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await waitFor(() => proxy({ mode: "fixed_servers", server: "127.0.0.1:1" }).then((r) => r === true, () => false), "a proxy is set");
  await assert.rejects(lockBrowser(s.id), (e) => e.code === "BROWSER_NOT_CLEAN" && /\(proxy\)/.test(e.message));
  assert.equal(browserLocked(s.id), false);
  const again = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await s.cdp.send("Runtime.evaluate", { expression: 'new Promise((r) => chrome.settingsPrivate.setPref("proxy", { mode: "system" }, "", r))', awaitPromise: true }, again.sessionId);
  s.input = { send: () => {}, abort: async () => false, rest: () => {}, moved: () => {}, close: () => {} };
  await assert.rejects(lockBrowser(s.id), (e) => e.code === "BROWSER_BUSY" && /typed|getippt/.test(e.message));
  assert.equal(browserLocked(s.id), false);
  await (await lockBrowser(s.id)).unlock();
  closeBrowser(s.id);
  await s.end;
}));

test("(3) a person sees no picture and reaches nothing", { skip }, () => world(async ({ human }) => {
  const s = await human();
  await waitFor(async () => s.tabs.get(s.activeTargetId)?.sessionId, "attached");
  const events = [];
  const conn = { send: (t) => events.push(JSON.parse(t)), sendBinary: () => {}, buffered: () => 0, close: () => {} };
  const viewer = await attachDisplay(s.id, conn, { w: 900, h: 700 });
  const sent = [];
  const channel = { send: (e) => sent.push(e.t), abort: async () => { sent.push("abort"); }, rest: () => {}, moved: () => {}, close: () => {} };
  s.input = channel;
  viewer.input({ t: "down", x: 1, y: 1 });
  assert.deepEqual(sent, ["down"], "the instrument");
  const t = s.tabs.get(s.activeTargetId);
  const lock = await lockBrowser(s.id);
  assert.deepEqual(events.filter((e) => e.event === "locked").map((e) => e.data.locked), [true]);
  assert.deepEqual(sent.splice(0), ["down", "abort"], "what is on its way does not arrive either");
  s.input = channel;
  viewer.input({ t: "down", x: 1, y: 1 });
  viewer.input({ t: "key", key: "a", code: "KeyA" });
  viewer.input({ t: "size", w: 1000, h: 800 });
  assert.deepEqual(sent, [], "input is dropped");
  assert.equal((await act(s.id, { type: "reload" })).code, LOCKED);
  await assert.rejects(captureTabScreenshot(s, t), { code: LOCKED, status: 409 });
  await assert.rejects(acquireFrameSink(s, t), { code: LOCKED, status: 409 });
  assert.equal(closeBrowser(s.id), false);
  s.display = ":no-such-display"; // a capture would be created for whoever joins (no display on a developer's Mac)
  const late = await attachDisplay(s.id, { ...conn, send: (x) => events.push(JSON.parse(x)) }, {});
  assert.equal(events.findLast((e) => e.event === "hello").data.locked, true, "who joins now hears it");
  assert.equal(s.capture, null, "no capture");
  s.display = null;
  assert.equal(s.windowSize.w, 900);
  await lock.unlock();
  assert.equal(events.findLast((e) => e.event === "locked").data.locked, false);
  await waitFor(async () => s.windowSize.w === 1000, "the size asked for meanwhile applies now");
  viewer.close(); late.close();
  assert.equal((await act(s.id, { type: "reload" })).ok, true);
  closeBrowser(s.id);
  await s.end;
}));

test("(4) an agent's browser outlives the cut, its run ends it", { skip }, () => world(async ({ chat, connect, agents }) => {
  const line = await connect("a1");
  const [s] = agents();
  for (let i = 0; i < 2; i++) {
    const lock = await lockBrowser(s.id);
    assert.equal((await line.closed).code, 1012);
    await lock.unlock();
    assert.equal(s.cdp.clients.size, 0);
    assert.ok(getBrowser(s.id), "it waits for its agent");
  }
  assert.ok(browserTicketAlive(chat.id, "a1"));
  expireBrowserTicket(chat.id, "a1");
  assert.equal(getBrowser(s.id), null, "the end of the run");
  await s.end;

  await connect("a2");
  const [t] = agents();
  const lock = await lockBrowser(t.id);
  expireBrowserTicket(chat.id, "a2");
  assert.ok(getBrowser(t.id), "the run ended during the lock: the holder keeps it");
  await lock.unlock();
  assert.equal(getBrowser(t.id), null);
  await t.end;
}));

test("(5)(6) one at a time, a missing one, the deadline, the end of the browser", { skip }, () => world(async ({ human }) => {
  await assert.rejects(lockBrowser("00000000-0000-4000-8000-000000000000"), { code: "BROWSER_GONE" });
  const s = await human();
  const one = await lockBrowser(s.id);
  await assert.rejects(lockBrowser(s.id), { code: LOCKED });
  _idleExpired(s.id);
  assert.ok(getBrowser(s.id), "nobody watches it, but it is in use");
  await one.unlock();
  let told = 0;
  const two = await lockBrowser(s.id, { deadlineMs: 300, graceMs: 100, onDeadline: () => { told += 1; assert.ok(getBrowser(s.id), "told before anything happens"); } });
  await s.end;
  assert.equal(told, 1);
  assert.equal(getBrowser(s.id), null, "not handed back with an unknown page in it");
  await two.unlock();

  // The holder waits for a person: the deadline counts anew from the call, and not at all once it is over.
  const patient = await human();
  let due = 0;
  const three = await lockBrowser(patient.id, { deadlineMs: 3_600_000, graceMs: 100, onDeadline: () => { due += 1; assert.equal(three.extend(1_000), false, "too late"); } });
  assert.equal(three.extend(3_600_000), true);
  assert.equal(three.extend(200), true);
  await patient.end;
  assert.equal(due, 1);
  const other = await human();
  const four = await lockBrowser(other.id);
  await four.unlock();
  assert.equal(four.extend(200), false, "handed back: it must not end the browser later");

  const next = await human();
  const lock = await lockBrowser(next.id);
  next.proc.kill("SIGKILL");
  await next.end;
  await assert.rejects(lock.cdp.send("Target.getTargets"), /closed/);
  await lock.unlock();
  assert.equal(getBrowser(next.id), null);
  assert.equal(fs.existsSync(path.join(next.profileDir, "Default")), true);
}));

test("(7) the addresses during a lock are not written down", { skip }, () => world(async ({ human }) => {
  const s = await human();
  const saved = () => { try { return fs.readFileSync(path.join(s.profileDir, "cbase-tabs.json"), "utf8"); } catch { return ""; } };
  const shows = (part) => waitFor(async () => [...s.tabs.values()].some((t) => t.url.includes(part)), `B knows ${part}`);
  const tab = [...s.tabs.values()][0];
  await waitFor(async () => tab.sessionId, "attached");
  await s.cdp.send("Page.navigate", { url: `${site}/before` }, tab.sessionId);
  await waitFor(async () => saved().includes("/before"), "the instrument: it is written down");
  const lock = await lockBrowser(s.id);
  const session = await load(lock.cdp, tab.targetId, `${site}/home?typed=throwaway`);
  await shows("typed=throwaway");
  _tabsSave(s);
  assert.ok(saved().includes("/before") && !saved().includes("throwaway"), saved());
  await lock.cdp.send("Page.navigate", { url: `${site}/after` }, session);
  await shows("/after");
  clearTimeout(s.saveTimer); s.saveTimer = null; // its time came during the lock
  await lock.unlock();
  assert.ok(s.saveTimer, "caught up on");
  await waitFor(async () => saved().includes("/after"), "written down again");
  // A tab that went during the lock, and then the browser ends by itself.
  const { targetId } = await s.cdp.send("Target.createTarget", { url: `${site}/second` });
  await shows("/second");
  const again = await lockBrowser(s.id);
  await load(again.cdp, targetId, `${site}/home?typed=throwaway`);
  await shows("typed=throwaway");
  await again.cdp.send("Target.closeTarget", { targetId });
  await waitFor(async () => !s.tabs.has(targetId), "it is gone");
  await again.unlock();
  s.proc.kill("SIGKILL");
  await s.end;
  assert.ok(!saved().includes("throwaway"), saved());
}));
