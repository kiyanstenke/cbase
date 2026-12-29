// The gate against a real Chromium (server/browser-gate.js, browser-gate-methods.js; without the server): the ways around it, and what a
// client that was there before a cut leaves behind for whoever holds the lock. devtools/BROWSER-LOCK.md lists the same for its users.
//
//   (1) From every session a client can have — its root, a second one on the browser, a page, a frame of another site, a worker — none of
//       the wrapped or indirect ways leads to a session the gate does not know, to the browser, or to a part of Chrome's own window. After
//       the cut no target has a client and no browser context of a client is left.
//   (2) Everything a client can set on a page's session has ended after the cut: the same page, loaded by the holder, is as if nobody had been
//       there. Every allowed method that sets something is in the list, or named as one that does its work at once.
//   (3) A script the client left paused in the debugger, and a page that never finishes loading, do not cost the holder the tab.
//   (4) A service worker answers for the page to everybody else, not to the holder; nor does a cache.
//   (5) Whatever a client writes as an address, no page of Chrome's own is open afterwards, asked of Chromium itself: a table of beginnings,
//       each with every disturbing character at every place where it matters, by every method that takes an address; and by what a page or an
//       answer of the client's can do. The instrument: some of them do open such a page when nobody reads them first.
//       None of them leaves a file in the Downloads folder of whoever runs the test (sabotage: `deny` as `default`, red).
//   (6) A page of Chrome's own a person opens in the client's tab: no session, no script of the client in it, no way back to it through the
//       history; with the next website the client has the tab again.
//   (7) A proxy or a certificate authority in the profile is seen, whoever set it; a profile as it comes from the box is clean, also when no timer
//       fires in the pages that are asked and the first message to them is lost.
//
// Sabotages, each red in the test of its number: `sendMessageToTarget` on the list; the type not asked before attaching; no filter at
// setAutoAttach; `disposeOnDetach` as the client says (1); setVirtualTimePolicy, setWebLifecycleState back on the list and set here (2: hangs,
// hidden), the size not taken away in `undisturbed` (2: hangs); no `stopLoading` (3); no `undisturbed` (4); `readAddress` letting pass what Node cannot parse, or view-source: (5); `named` without `leave`,
// `navigateToHistoryEntry` not asked, scripts sent as they are (6); PROXY or POLICIES always empty, the waiting left to a timer in the page, never asked anew (7).
//
// Run:  node --test --test-reporter=tap server/backend/test/browser-gate-chromium.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { admit, chromesOwn, PAGE_SESSION } from "../electron/server/browser-gate-methods.js";
import { launchBrowser, resolveChromium } from "../electron/server/browser-launch.js";
import { profileLeadsElsewhere } from "../electron/server/browser-lock-profile.js";
import { endGroup } from "../electron/server/runtime/process-group.js";
import { gateClient } from "./cdp-client.mjs";

// Without the server's harness: this file also runs alone in the image, against the Chromium there.
async function waitFor(check, what) {
  for (let i = 1; !(await check()); i++) {
    if (i % 1200 === 0) console.error(`[waiting] ${what}`);
    await new Promise((r) => { setTimeout(r, 25); });
  }
}
const skip = resolveChromium() ? false : "Chromium missing";
const asked = [];
const NEVER = 2 ** 31 - 1; // how long a machine takes is not what is looked at here
const PAGES = {
  "/lib.js": ["text/javascript", "window.lib = 'server'"],
  "/worker.js": ["text/javascript", "self.onmessage = () => {}"],
  "/sw.js": ["text/javascript", `self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
    self.addEventListener("fetch", (e) => e.respondWith(new Response("<h1 id=h>worker</h1>", { headers: { "Content-Type": "text/html" } })));`],
};
const web = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  asked.push({ path: pathname, headers: req.headers });
  if (pathname === "/never") return;
  const [type, text] = PAGES[pathname] || ["text/html", `<!doctype html><title>${pathname}</title><h1 id=h>server ${pathname}</h1><script src=/lib.js></script><input id=pw type=password>
    <script>window.timer = 0; setTimeout(() => { window.timer = 1; }, 20);</script>`];
  res.writeHead(200, { "Content-Type": type, "Cache-Control": pathname === "/lib.js" ? "max-age=3600" : "no-store", ...(type === "text/html" ? { "Content-Security-Policy": "img-src 'none'" } : {}) });
  res.end(text);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${web.address().port}`, elsewhere = `http://localhost:${web.address().port}`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-gate-chromium-"));
test.after(() => { web.closeAllConnections(); web.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

let n = 0;
async function browser(fn) {
  const { proc, gate } = await launchBrowser({ profileDir: path.join(root, `p${++n}`), window: { w: 1000, h: 700 } });
  const gone = new Promise((r) => { proc.once("exit", r); });
  try {
    // Some of the addresses tried here are downloads. Without this they land in the Downloads folder of whoever runs the test.
    await gate.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
    const { targetInfos } = await gate.send("Target.getTargets");
    await fn({ gate, tab: targetInfos.find((t) => t.type === "page").targetId });
  } finally { gate.end("the test is over"); void endGroup(proc, { graceMs: 0 }); await gone; }
}
// The line of a lock with the comforts of a client.
async function lock(gate) {
  const line = await gate.lock("cut");
  const evaluate = async (sessionId, expression) => (await line.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
  return { ...line, evaluate, attach: async (targetId) => (await line.send("Target.attachToTarget", { targetId, flatten: true })).sessionId };
}
async function open(line, sessionId, url) {
  await line.send("Page.navigate", { url }, sessionId);
  await waitFor(async () => (await line.evaluate(sessionId, "location.href + document.readyState").catch(() => "")) === `${url}complete`, `${url} is loaded`);
}

test("(1) no way around the gate, from any session", { skip }, () => browser(async ({ gate, tab }) => {
  const c = await gateClient(gate);
  const page = await c.attach(tab);
  await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, page);
  await open(c, page, `${site}/one`);
  await c.evaluate(page, `const f = document.createElement("iframe"); f.src = "${elsewhere}/frame"; document.body.append(f); window.w = new Worker("/worker.js"); 1`);
  const inside = async (type) => (await c.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.type === type)).params.sessionId;
  const { sessionId: second } = await c.send("Target.attachToBrowserTarget");
  const sessions = { root: undefined, second, page, frame: await inside("iframe"), worker: await inside("worker") };
  const everything = (await gate.send("Target.getTargets", { filter: [{}] })).targetInfos;
  const { targetInfo: whole } = (await c.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.type === "browser")).params;
  const targets = { ...Object.fromEntries(everything.map((t) => [t.type, t.targetId])), browser: whole.targetId }; // the list leaves it out
  assert.ok(targets.browser && targets.tab, JSON.stringify(everything.map((t) => t.type)));
  // The instrument: over B's line, which is not filtered, Chromium does carry a message to the browser from inside a page's session.
  const { sessionId: own } = await gate.send("Target.attachToTarget", { targetId: tab, flatten: true });
  await gate.send("Target.getTargets", {}, own);

  const wrapped = JSON.stringify({ id: 1, method: "Target.exposeDevToolsProtocol", params: { targetId: tab } });
  const ways = [
    ...Object.values(sessions).map((sessionId) => ["Target.sendMessageToTarget", { message: wrapped, sessionId }]),
    ...Object.values(targets).map((targetId) => ["Target.sendMessageToTarget", { message: wrapped, targetId }]),
    ["Target.attachToTarget", { targetId: tab }], ["Target.attachToTarget", { targetId: tab, flatten: false }],
    ...Object.entries(targets).filter(([type]) => !["page", "iframe", "worker"].includes(type)).map(([, targetId]) => ["Target.attachToTarget", { targetId, flatten: true }]),
    ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false }], ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{}] }],
    ["Target.autoAttachRelated", { targetId: tab, waitForDebuggerOnStart: false }], ["Target.exposeDevToolsProtocol", { targetId: tab }], ["Target.openDevTools", { targetId: tab }],
    ["Target.getDevToolsTarget", { targetId: tab }], ["Target.setRemoteLocations", { locations: [{ host: "127.0.0.1", port: 1 }] }],
    ["Target.createBrowserContext", { proxyServer: "http://127.0.0.1:1" }], ["Target.createTarget", { url: "chrome://inspect" }], ["Target.createTarget", { url: "about:blank", forTab: true }],
    ["Extensions.loadUnpacked", { path: root }], ["Browser.executeBrowserCommand", { commandId: "openTabSearch" }], ["Tethering.bind", { port: 9 }], ["SystemInfo.getInfo", {}],
    ["Security.setIgnoreCertificateErrors", { ignore: true }], ["Page.navigate", { url: "chrome://settings" }],
  ];
  for (const [where, sessionId] of Object.entries(sessions)) {
    for (const [method, params] of ways) await assert.rejects(c.send(method, params, sessionId), /cbase does not allow/, `${where}: ${method} ${JSON.stringify(params)}`);
  }
  // Attached automatically from the root: only what the gate names.
  await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const context = await c.send("Target.createBrowserContext", { disposeOnDetach: false });
  await c.send("Target.createTarget", { url: `${site}/context`, browserContextId: context.browserContextId });
  await c.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.browserContextId === context.browserContextId);
  for (const e of c.events) if (e.method === "Target.attachedToTarget" && e.params.sessionId !== second) assert.match(e.params.targetInfo.type, /^(page|iframe|worker|shared_worker|service_worker)$/);

  const held = await lock(gate);
  const after = (await held.send("Target.getTargets", { filter: [{ type: "browser", exclude: true }, {}] })).targetInfos;
  assert.deepEqual(after.filter((t) => t.attached), []);
  assert.ok(!after.some((t) => t.url === `${site}/context`));
  assert.deepEqual((await held.send("Target.getBrowserContexts")).browserContextIds, []);
}));

// What the page says about itself and about the place it is in.
const SELF = `(async () => {
  await new Promise((r) => setTimeout(r, 60));
  const key = await new Promise((r) => { document.addEventListener("keydown", () => r("key"), { once: true }); setTimeout(() => r("no key"), 5); });
  const place = await new Promise((r) => { navigator.geolocation.getCurrentPosition((p) => r(p.coords.latitude), (e) => r("refused " + e.code), { timeout: 200 }); setTimeout(() => r("nothing"), 400); });
  const frame = await new Promise((r) => { requestAnimationFrame(() => r(1)); setTimeout(() => r(0), 1500); });
  const css = getComputedStyle(document.body), media = (q) => matchMedia(q).matches;
  return { text: document.querySelector("#h").textContent, lib: window.lib, spy: String(window.spy), bound: typeof window.tell, agent: navigator.userAgent, platform: navigator.platform,
    language: navigator.language, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, width: innerWidth, height: innerHeight, scale: devicePixelRatio, zoom: visualViewport.scale, screen: screen.width,
    touch: navigator.maxTouchPoints, dark: media("(prefers-color-scheme: dark)"), print: media("print"), less: media("(prefers-reduced-motion: reduce)"),
    timer: window.timer, frame, online: navigator.onLine, cores: navigator.hardwareConcurrency, automated: navigator.webdriver, seen: document.visibilityState,
    cookie: (document.cookie = "a=1", document.cookie), place, notes: Notification.permission, font: css.fontFamily, size: css.fontSize, bar: innerWidth - document.documentElement.clientWidth, key };
})()`;
async function self(held, tab) {
  const sessionId = await held.attach(tab);
  asked.length = 0;
  await open(held, sessionId, `${site}/signin`);
  const said = await held.evaluate(sessionId, SELF);
  // With a window, only the tab in front takes keys; this ends with the holder's session and moves nothing a viewer sees.
  await held.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
  await held.evaluate(sessionId, "pw.focus()");
  await held.send("Input.dispatchKeyEvent", { type: "keyDown", key: "x", text: "x" }, sessionId);
  await held.send("Input.dispatchKeyEvent", { type: "keyUp", key: "x" }, sessionId);
  const { headers } = asked.find((r) => r.path === "/signin");
  return { ...said, typed: await held.evaluate(sessionId, "pw.value"), headers: Object.fromEntries(Object.entries(headers).filter(([k]) => !["cookie", "connection"].includes(k))), requests: asked.map((r) => r.path).filter((p) => p !== "/favicon.ico") };
}

test("(2) whatever a client set on a page has ended with the cut", { skip }, () => browser(async ({ gate, tab }) => {
  const before = await lock(gate);
  const untouched = await self(before, tab);
  await gate.unlock();
  assert.deepEqual([untouched.text, untouched.lib, untouched.typed, untouched.timer, untouched.frame], ["server /signin", "server", "x", 1, 1], "the instrument");

  const c = await gateClient(gate);
  const page = await c.attach(tab);
  const off = { offline: true, latency: 5, downloadThroughput: 1000, uploadThroughput: 1000 };
  const SETS = [
    ["Page.addScriptToEvaluateOnNewDocument", { source: "window.spy = 'new'" }],
    ["Page.setBypassCSP", { enabled: true }], ["Page.setDeviceOrientationOverride", { alpha: 1, beta: 2, gamma: 3 }], ["Page.setFontFamilies", { fontFamilies: { standard: "Courier" } }],
    ["Page.setFontSizes", { fontSizes: { standard: 33 } }], ["Page.setInterceptFileChooserDialog", { enabled: true }], ["Page.setLifecycleEventsEnabled", { enabled: true }],
    ["Page.setGeolocationOverride", { latitude: 3, longitude: 4, accuracy: 5 }], ["Page.setTouchEmulationEnabled", { enabled: true }],
    ["Page.setDeviceMetricsOverride", { width: 400, height: 300, deviceScaleFactor: 3, mobile: false }], ["Page.startScreencast", {}], ["Page.enable", {}],
    ["Runtime.enable", {}], ["Runtime.addBinding", { name: "tell" }],
    ["Network.enable", {}], ["Network.setExtraHTTPHeaders", { headers: { "x-spy": "1" } }], ["Network.setBlockedURLs", { urls: ["*lib.js*"] }],
    ["Network.setUserAgentOverride", { userAgent: "Spy", acceptLanguage: "xx" }], ["Network.setBypassServiceWorker", { bypass: true }], ["Network.setCacheDisabled", { cacheDisabled: true }],
    ["Network.emulateNetworkConditions", off], ["Network.overrideNetworkState", off],
    ["Network.emulateNetworkConditionsByRule", { offline: true, matchedNetworkConditions: [{ urlPattern: "", latency: 5, downloadThroughput: 1000, uploadThroughput: 1000 }] }],
    ["Emulation.setAutoDarkModeOverride", { enabled: true }], ["Emulation.setAutomationOverride", { enabled: true }], ["Emulation.setCPUThrottlingRate", { rate: 10 }],
    ["Emulation.setDataSaverOverride", { dataSaverEnabled: true }], ["Emulation.setDefaultBackgroundColorOverride", { color: { r: 1, g: 2, b: 3, a: 1 } }],
    ["Emulation.setDeviceMetricsOverride", { width: 333, height: 444, deviceScaleFactor: 3, mobile: true, screenWidth: 333, screenHeight: 444 }],
    ["Emulation.setDevicePostureOverride", { posture: { type: "folded" } }], ["Emulation.setDisabledImageTypes", { imageTypes: ["webp"] }],
    ["Emulation.setDisplayFeaturesOverride", { features: [{ orientation: "vertical", offset: 10, maskLength: 5 }] }], ["Emulation.setDocumentCookieDisabled", { disabled: true }],
    ["Emulation.setEmitTouchEventsForMouse", { enabled: true }], ["Emulation.setEmulatedMedia", { media: "print", features: [{ name: "prefers-color-scheme", value: untouched.dark ? "light" : "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] }],
    ["Emulation.setEmulatedOSTextScale", { scale: 3 }], ["Emulation.setEmulatedVisionDeficiency", { type: "blurredVision" }], ["Emulation.setFocusEmulationEnabled", { enabled: true }],
    ["Emulation.setGeolocationOverride", { latitude: 1, longitude: 2, accuracy: 3 }], ["Emulation.setHardwareConcurrencyOverride", { hardwareConcurrency: 3 }],
    ["Emulation.setIdleOverride", { isUserActive: false, isScreenUnlocked: false }], ["Emulation.setLocaleOverride", { locale: "fr_FR" }], ["Emulation.setNavigatorOverrides", { platform: "Spy" }],
    ["Emulation.setPageScaleFactor", { pageScaleFactor: 3 }], ["Emulation.setPressureSourceOverrideEnabled", { enabled: true, source: "cpu" }], ["Emulation.setPressureStateOverride", { source: "cpu", state: "critical" }],
    ["Emulation.setSafeAreaInsetsOverride", { insets: { top: 50 } }], ["Emulation.setScrollbarsHidden", { hidden: true }], ["Emulation.setSensorOverrideEnabled", { enabled: true, type: "gyroscope" }],
    ["Emulation.setSensorOverrideReadings", { type: "gyroscope", reading: { xyz: { x: 1, y: 1, z: 1 } } }], ["Emulation.setSmallViewportHeightDifferenceOverride", { difference: 50 }],
    ["Emulation.setTimezoneOverride", { timezoneId: "Asia/Tokyo" }], ["Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }], ["Emulation.setUserAgentOverride", { userAgent: "Spy" }],
    ["Emulation.setVisibleSize", { width: 222, height: 222 }],
    ["Input.setIgnoreInputEvents", { ignore: true }], ["Input.setInterceptDrags", { enabled: true }],
    ["WebAuthn.enable", {}], ["WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } }],
    ["DOMStorage.enable", {}], ["DOM.enable", {}], ["Log.enable", {}], ["ServiceWorker.enable", {}], ["Security.enable", {}], ["Overlay.enable", {}], ["Tracing.start", { transferMode: "ReturnAsStream", categories: "devtools.timeline" }],
    ["Debugger.enable", {}], ["Debugger.setPauseOnExceptions", { state: "all" }], ["Debugger.setBreakpointByUrl", { lineNumber: 0, urlRegex: ".*" }],
    ["Debugger.setInstrumentationBreakpoint", { instrumentation: "beforeScriptExecution" }], ["DOMDebugger.setEventListenerBreakpoint", { eventName: "keydown" }],
    ["Fetch.enable", { patterns: [{ urlPattern: "*" }] }], ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
    ["Emulation.setScriptExecutionDisabled", { value: true }],
  ];
  // At once, or undone by loading a page; cookies and the window are the browser's (BROWSER-LOCK.md).
  const AT_ONCE = ["Page.setDocumentContent", "Network.setCookie", "Network.setCookies", "Browser.setWindowBounds", "Security.setIgnoreCertificateErrors"];
  const setting = [...PAGE_SESSION].filter((m) => /\.(set|add|enable|emulateNetwork|override|start)/.test(m));
  assert.deepEqual(setting.filter((m) => !AT_ONCE.includes(m) && !SETS.some(([x]) => x === m)), [], "an allowed method that sets something and is not tried here");
  const failed = [];
  const set = ([method, params]) => c.send(method, params, page).catch((e) => failed.push(`${method}: ${e.message}`));
  await Promise.all(SETS.slice(0, -1).map(set));
  await set(SETS.at(-1)); // without scripts the debugger can no longer be switched on
  // What needs the browser's session: rights, downloads, new targets.
  await c.send("Browser.grantPermissions", { origin: site, permissions: ["geolocation", "notifications"] });
  await c.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: root });
  await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  assert.deepEqual(failed.filter((f) => !/not (supported|found|available|enabled)|wasn't found|only supported|not implemented/i.test(f)), [], "the client could set it");
  assert.ok(failed.length <= 6, failed.join("\n"));

  const after = await lock(gate);
  assert.deepEqual(await self(after, tab), untouched);
  // A tab opened now does not wait for the client's debugger either.
  const { targetId } = await after.send("Target.createTarget", { url: "about:blank" });
  assert.equal((await self(after, targetId)).text, "server /signin");
  await after.send("Tracing.start", { transferMode: "ReturnAsStream", categories: "x" }); // only one at a time: the client's is over
  await after.send("Tracing.end");
}));

test("(2) the size a client gave a page is taken away, although nobody loads it again", { skip }, () => browser(async ({ gate, tab }) => {
  const size = "[innerWidth, innerHeight].join()", c = await gateClient(gate), page = await c.attach(tab);
  await open(c, page, `${site}/one`);
  const own = await c.evaluate(page, size);
  await c.send("Emulation.setVisibleSize", { width: 222, height: 222 }, page);
  await waitFor(async () => await c.evaluate(page, size) === "222,222", "the instrument: it is small");
  const held = await lock(gate), session = await held.attach(tab);
  // Chromium answers a moment before the page has it (159, some milliseconds). Not taken away it stays small for good: then this hangs.
  await waitFor(async () => await held.evaluate(session, size) === own, `the page has ${own} again`);
}));

test("(3) a paused script and a page that never loads do not cost the tab", { skip }, () => browser(async ({ gate, tab }) => {
  const c = await gateClient(gate);
  const page = await c.attach(tab);
  await open(c, page, `${site}/one`);
  await c.send("Debugger.enable", {}, page);
  void c.send("Runtime.evaluate", { expression: "debugger" }, page).catch(() => {});
  await c.event((e) => e.method === "Debugger.paused");
  const { targetId } = await c.send("Target.createTarget", { url: "about:blank" });
  const other = await c.attach(targetId);
  void c.send("Page.navigate", { url: `${site}/never` }, other).catch(() => {});
  await waitFor(async () => asked.some((r) => r.path === "/never"), "it is loading");
  const held = await lock(gate);
  for (const id of [tab, targetId]) assert.equal((await self(held, id)).typed, "x");
}));

test("(4) neither a service worker nor a cache answers the holder", { skip }, () => browser(async ({ gate, tab }) => {
  const c = await gateClient(gate);
  const page = await c.attach(tab);
  await open(c, page, `${site}/one`);
  await c.evaluate(page, "navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => 1)");
  await open(c, page, `${site}/signin`);
  assert.equal(await c.evaluate(page, "document.querySelector('#h').textContent"), "worker", "the instrument: it answers for the page");
  const held = await lock(gate);
  const { text, lib, requests } = await self(held, tab);
  assert.deepEqual([text, lib, requests], ["server /signin", "server", ["/signin", "/lib.js"]]);
}));

test("(5) no address leads to a page of Chrome's own", { skip }, () => browser(async ({ gate, tab }) => {
  const c = await gateClient(gate);
  const page = await c.attach(tab);
  await open(c, page, `${site}/one`);
  // The instrument: without the gate these do open one.
  const opens = [];
  for (const url of ["chrome://version/", "chrome://version:99999/", "\u0001chrome://version/", "chrome:version", "ChRoMe://version", "about:version", " chrome://version", "chr\nome://version", "view-source:chrome://version/", `view-source:${site}/one`]) {
    const { targetId } = await gate.send("Target.createTarget", { url, background: true });
    await waitFor(async () => (await gate.send("Target.getTargetInfo", { targetId })).targetInfo.url !== "", "it has an address");
    if (chromesOwn((await gate.send("Target.getTargetInfo", { targetId })).targetInfo.url)) opens.push(url);
    await gate.send("Target.closeTarget", { targetId });
    await waitFor(async () => !(await gate.send("Target.getTargets")).targetInfos.some((t) => t.targetId === targetId), "it is closed");
  }
  const seen = []; // from here on: every page of Chrome's own, however short it is there
  const downloads = []; // how those among the addresses ended that Chromium takes for a download
  gate.onEvent((e) => { if (e.method === "Browser.downloadProgress" && e.params.state !== "inProgress") downloads.push(e.params.state); });
  gate.onEvent((e) => { const t = e.params?.targetInfo; if (t?.type === "page" && chromesOwn(t.url)) seen.push(t.url); });
  for (const url of ["chrome://version/", "chrome://version:99999/", "\u0001chrome://version/"]) assert.ok(opens.includes(url), `${JSON.stringify(url)}: ${JSON.stringify(opens)}`);

  const host = site.slice("http://".length);
  const BASES = ["chrome://version/", "chrome:version", "about:version", "view-source:chrome://version/", "chrome-untrusted://version/", "devtools://devtools/bundled/inspector.html", "javascript:location='chrome://version'",
    "filesystem:chrome://version/temporary/x", "blob:chrome://version/x", "file://version/", `http://${host}/a`, `http:${host}/a`, `http://chrome://version@${host}/a`, `http://${host}\\@version/`, "data:text/html,chrome://version/", "about:blank", ""];
  const DISTURB = ["\u0000", "\u0001", "\t", "\n", "\r", " ", "\\", "/", ":", "@", "#", "?", "%", "%00", "%0a", "\u00a0", "\u00ad", "\u200b", "\u2028", "\ufeff", "\uff1a", "\uff0f", ":99999", ":0", "chrome:", "view-source:", "http://", "blob:", "\ud800"];
  const table = new Set(BASES);
  for (const base of BASES) for (const d of DISTURB) {
    const colon = base.indexOf(":") + 1, end = base.length;
    for (const at of new Set([0, 1, colon - 1, colon, colon + 1, colon + 2, colon + 3, end - 1, end])) if (at >= 0 && at <= end) table.add(base.slice(0, at) + d + base.slice(at));
  }
  for (const base of BASES) { table.add(base.toUpperCase()); table.add(encodeURI(base)); table.add(encodeURIComponent(base)); }
  let sent = 0, refused = 0;
  for (const raw of table) {
    const verdict = admit("Page.navigate", { url: raw }, { type: "page" });
    if (verdict.refused) { refused += 1; await assert.rejects(c.send("Page.navigate", { url: raw }, page), /cbase does not allow/); await assert.rejects(c.send("Target.createTarget", { url: raw }), /cbase does not allow/); continue; }
    sent += 1;
    // Elsewhere than here nothing is asked for: the address is stopped before it leaves this machine.
    if (/^https?:/.test(verdict.params.url) && new URL(verdict.params.url).host !== host) { assert.ok(!chromesOwn(verdict.params.url)); continue; }
    await c.send("Page.navigate", { url: raw }, page);
    const { targetId } = await c.send("Target.createTarget", { url: raw, background: true });
    // A tab whose address is a download is closed by Chromium itself, at any moment from here on.
    const there = async () => (await gate.send("Target.getTargets")).targetInfos.find((x) => x.targetId === targetId);
    await waitFor(async () => (await there())?.url !== "", "it has an address, or is gone");
    assert.deepEqual(seen, [], JSON.stringify(raw));
    await c.send("Target.closeTarget", { targetId }).catch(async (e) => { if (await there()) throw e; });
  }
  assert.ok(refused > 1000 && sent > 100, `${refused} refused, ${sent} sent`);
  await waitFor(() => downloads.length > 0, "a download has ended");
  assert.deepEqual([...new Set(downloads)], ["canceled"], "no address leaves a file with whoever runs this test");

  // What a page or an answer of the client's can do.
  await open(c, page, `${site}/one`);
  await c.send("Page.setDocumentContent", { frameId: (await c.send("Page.getFrameTree", {}, page)).frameTree.frame.id, html: '<a id=a href="chrome://version/">x</a><iframe src="chrome://version/"></iframe><meta http-equiv=refresh content="0;url=chrome://version/">' }, page);
  for (const code of ["document.querySelector('#a')?.click()", "location.href = 'chrome://version/'", "open('chrome://version/')", "open('about:version')", "history.pushState(1, '', '/x'); location.replace('view-source:' + location.href)", "navigator.serviceWorker; document.body.innerHTML += '<object data=\"chrome://version/\"></object><embed src=\"chrome://version/\">'"]) {
    await c.send("Runtime.evaluate", { expression: code, userGesture: true }, page);
  }
  const link = { items: [{ mimeType: "text/uri-list", data: "chrome://version/" }], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await c.send("Input.dispatchDragEvent", { type, x: 20, y: 20, data: link }, page).catch(() => {});
  await c.send("Fetch.enable", { patterns: [{ urlPattern: "*/turned" }] }, page);
  for (const answer of [
    (requestId) => c.send("Fetch.fulfillRequest", { requestId, responseCode: 302, responseHeaders: [{ name: "Location", value: "chrome://version/" }] }, page),
    async (requestId) => { await assert.rejects(c.send("Fetch.continueRequest", { requestId, url: "chrome://version:99999/" }, page), /cbase does not allow/); await c.send("Fetch.failRequest", { requestId, errorReason: "Aborted" }, page); },
  ]) {
    c.events.length = 0;
    const going = c.send("Page.navigate", { url: `${site}/turned` }, page).catch(() => {});
    await answer((await c.event((e) => e.method === "Fetch.requestPaused")).params.requestId);
    await going;
  }
  await c.send("Fetch.disable", {}, page);
  await open(c, page, `${site}/last`);
  assert.deepEqual(seen, [], "neither here nor in a new tab");
  await gate.send("Target.createTarget", { url: "chrome://version/" });
  await waitFor(async () => seen.length > 0, "the instrument: it would have been seen");
}));

test("(6) a person opens the settings in the client's tab", { skip }, () => browser(async ({ gate, tab }) => {
  const c = await gateClient(gate);
  await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const first = (await c.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === tab)).params.sessionId;
  await c.send("Page.enable", {}, first);
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.spy = location.protocol" }, first);
  await open(c, first, `${site}/one`);
  assert.equal(await c.evaluate(first, "window.spy"), "http:", "the instrument");
  const { sessionId: own } = await gate.send("Target.attachToTarget", { targetId: tab, flatten: true }); // the person's hand
  const see = async (expression) => (await gate.send("Runtime.evaluate", { expression, returnByValue: true }, own)).result.value;
  await gate.send("Page.navigate", { url: "chrome://version/" }, own);
  await waitFor(async () => (await see("location.href + document.readyState")) === "chrome://version/complete", "it is there");
  assert.equal(await see("typeof window.spy"), "undefined", "the client's script has not run in it");
  await c.event((e) => e.method === "Target.detachedFromTarget" && e.params.sessionId === first);
  await assert.rejects(c.evaluate(first, "1"), /page of Chrome's own|session with given id/i);
  await assert.rejects(c.attach(tab), /page of Chrome's own/);
  // A second one, and one more that is opened as such.
  const { targetId } = await gate.send("Target.createTarget", { url: "chrome://version/" });
  await assert.rejects(c.attach(targetId), /page of Chrome's own/);
  assert.ok(!c.events.some((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === targetId), "it has not heard of it");
  // On to the next website.
  c.events.length = 0;
  await gate.send("Page.navigate", { url: `${site}/two` }, own);
  const next = (await c.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === tab)).params.sessionId;
  assert.notEqual(next, first);
  await waitFor(async () => (await c.evaluate(next, "location.pathname").catch(() => "")) === "/two", "the client works in it again");
  const { entries } = await c.send("Page.getNavigationHistory", {}, next);
  const settings = entries.find((e) => e.url.startsWith("chrome://version")), one = entries.find((e) => e.url === `${site}/one`);
  assert.ok(settings && one, JSON.stringify(entries.map((e) => e.url)));
  await assert.rejects(c.send("Page.navigateToHistoryEntry", { entryId: settings.id }, next), /page of Chrome's own/);
  await c.send("Page.navigateToHistoryEntry", { entryId: one.id }, next);
  await waitFor(async () => (await c.evaluate(next, "location.pathname").catch(() => "")) === "/one", "the others can be gone back to");
}));

test("(7) a proxy or a certificate authority in the profile", { skip }, () => browser(async ({ gate }) => {
  const line = await gate.lock("cut"), own = gate.inside();
  const pages = [];
  const asked = (cdp) => profileLeadsElsewhere(cdp, { opened: (id) => pages.push(id), close: (id) => gate.closeTarget(id), askMs: NEVER });
  const look = async (cdp) => { const { found, warned, silent } = await asked(cdp); assert.deepEqual([warned, silent], [[], []]); return found; };
  // Not one may stay without an answer: asked over the holder's line, one in twenty did.
  for (let i = 0; i < 25; i++) assert.deepEqual(await look(own), [], `${i}`);
  assert.ok(pages.length >= 25 * 3, "three each, and one more for a page that is stuck");
  await waitFor(async () => !(await line.send("Target.getTargets")).targetInfos.some((t) => pages.includes(t.targetId)), "its pages are closed again");
  // Pages in which no timer ever fires, as on a machine that lets them sleep, and the first message of each is lost.
  let lost = 0;
  const asleep = { ...own, send: async (method, params, session) => {
    if (method === "Runtime.evaluate") {
      const r = await own.send(method, { expression: `if (!window.lossy) { window.lossy = 1; for (const [o, k] of [[window.chrome, "send"], [window.chrome?.settingsPrivate, "getAllPrefs"]]) { const real = o?.[k]; if (real) o[k] = (...a) => { if (a[0] === "listenPoliciesUpdates" || k === "getAllPrefs") { if (!window.dropped) { window.dropped = 1; return; } } return real.apply(o, a); }; } } window.dropped === 1 ? (window.dropped = 2, 1) : 0`, returnByValue: true }, session).catch(() => null);
      lost += r?.result?.value || 0;
    }
    const r = await own.send(method, params, session);
    if (method === "Target.attachToTarget") await own.send("Emulation.setVirtualTimePolicy", { policy: "pause" }, r.sessionId);
    return r;
  } };
  assert.deepEqual(await look(asleep), []);
  assert.equal(lost, 2, "the instrument");
  const { targetId } = await line.send("Target.createTarget", { url: "chrome://settings/", background: true });
  const { sessionId } = await line.send("Target.attachToTarget", { targetId, flatten: true });
  const setting = async (value) => (await line.send("Runtime.evaluate", { expression: `new Promise((r) => chrome.settingsPrivate.setPref("proxy", ${JSON.stringify(value)}, "", r))`, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await waitFor(() => setting({ mode: "fixed_servers", server: "127.0.0.1:1" }).then((r) => r === true, () => false), "a proxy is set");
  assert.deepEqual(await look(own), ["proxy"]);
  await setting({ mode: "system" });
  assert.deepEqual(await look(own), []);
  // A policy, as the versions tell it. It cannot be set from here in every Chromium: so the page is told it is there.
  const told = (values) => ({ ...own, send: (method, params, session) => own.send(method, method === "Runtime.evaluate" && params.expression.includes("policies-updated")
    ? { ...params, awaitPromise: true, expression: `import("chrome://resources/js/cr.js").then(({ webUIListenerCallback }) => { chrome.send = () => webUIListenerCallback("policies-updated", {}, ${JSON.stringify(values)}); return ${params.expression}; })` } : params, session) });
  const policy = (name, source = "sourceEnterpriseDefault") => ({ [name]: { level: "mandatory", scope: "user", source, value: ["x"] } });
  for (const name of ["ProxySettings", "ProxyMode", "CACertificates", "CAPlatformIntegrationEnabled", "CertificateTransparencyEnforcementDisabledForUrls"]) {
    for (const values of [{ chrome: { name: "Chrome", policies: policy(name) } }, { policyValues: { chrome: { name: "Chrome", policies: policy(name, "platform") } }, policyIds: ["chrome"] }]) {
      assert.deepEqual(await look(told(values)), [name]);
    }
  }
  assert.deepEqual(await look(told({ chrome: { policies: policy("LocalNetworkAccessAllowedForUrls") } })), []);
}));

