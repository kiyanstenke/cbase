// What a client of the browser gate may send (server/browser-gate-methods.js), against the two programs that decide whether the lists are
// right: the installed Chromium (its own description of the protocol) and the pinned Playwright.
//
//   (1) Every method of the installed Chromium is looked at: allowed, or named here as refused, per session on the browser and on a page.
//       A new method, or a new domain, is refused by itself and turns this red until somebody has decided about it.
//   (2) Everything the pinned Playwright sends for Chromium is allowed on the session it sends it on. (That its tools really work with it:
//       agent-browser.test.js.)
//   (3) What a method may carry: attaching only flat, never with a filter of one's own; a context without a proxy, always disposed of with
//       its client; certificate errors only in a context of one's own; tracing only with the known parameters; a breakpoint that runs a script
//       only at a website's address; a script for every document only as a complete one, and it goes on with the question where it is.
//   (4) Addresses: every method that takes one sends it as it was read here, or not at all; which addresses pass. (What Chromium makes of
//       those that pass and of those that do not: browser-gate-chromium.test.js.)
//   (5) A refusal says what works instead, where something does.
//
// Sabotages, each red in the test of its number: `Target.sendMessageToTarget` or `Emulation.addScreen` or the whole domain `Storage` allowed on a page (1);
// `Browser.setDownloadBehavior`, `Tracing.start` taken off a list (2); each case of `admit` removed (3), (4); `readAddress` with `url: raw`, without
// the comparison of the host, without the look for blanks, letting pass what Node cannot parse, `new vm.Script` left out (3), (4); `instead` empty (5).
//
// Run:  node --test --test-reporter=tap server/backend/test/browser-gate-methods.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { ATTACHABLE, admit, chromesOwn, mayBeSent, readAddress } from "../electron/server/browser-gate-methods.js";
import { resolveChromium } from "../electron/server/browser-launch.js";
import { playwrightCoreFile } from "./playwright-mcp.mjs";

const names = (domain, text) => text.trim().split(/\s+/).map((n) => `${domain}.${n}`);
// Whole domains no client gets, on no session: they concern the browser, the machine or other origins, and Playwright uses none of them.
const NO_DOMAIN = new Set(["Ads", "Autofill", "BackgroundService", "BluetoothEmulation", "Cast", "CrashReportContext", "DeviceAccess", "DigitalCredentials",
  "Extensions", "FedCm", "FileSystem", "FindInPage", "HeadlessExperimental", "PWA", "Preload", "SmartCardEmulation", "SystemInfo", "Tethering", "WebMCP"]);
// Domains that exist only on a page's session; on the browser's they are refused whole.
const ONLY_PAGE = new Set(["Accessibility", "Animation", "Audits", "CSS", "CacheStorage", "Console", "DOM", "DOMDebugger", "DOMSnapshot", "DOMStorage", "Debugger",
  "DeviceOrientation", "Emulation", "EventBreakpoints", "Fetch", "HeapProfiler", "IndexedDB", "Input", "Inspector", "LayerTree", "Log", "Media", "Memory",
  "Network", "Overlay", "Page", "Performance", "PerformanceTimeline", "Profiler", "Runtime", "Schema", "Security", "ServiceWorker", "WebAudio", "WebAuthn"]);
const NOWHERE = [
  ...names("Browser", `addMockCamera addPrivacySandboxCoordinatorKeyConfig addPrivacySandboxEnrollmentOverride crash crashGpuProcess executeBrowserCommand
    getBrowserCommandLine getGlobalPrivacyControl getHistogram getHistograms setContentsSize setDockTile setGlobalPrivacyControl setPermission`),
  ...names("Target", "autoAttachRelated exposeDevToolsProtocol getDevToolsTarget openDevTools sendMessageToTarget setRemoteLocations"),
  ...names("Tracing", "getCategories getTrackEventDescriptor recordClockSyncMarker requestMemoryDump"),
  "IO.resolveBlob",
];
// Of a site's storage a page gets what reads or deletes at once (cookies: Network.getCookies). The rest watches, or changes what the browser does.
const SITE_STORAGE = names("Storage", "clearDataForOrigin clearDataForStorageKey getStorageKeyForFrame getUsageAndQuota");
const NOT_ON_BROWSER = new Set([...NOWHERE, ...SITE_STORAGE, ...names("Storage", `clearPrivateVerificationTokens clearSharedStorageEntries
    clearTrustTokens deletePrivateVerificationToken deleteSharedStorageEntry deleteStorageBucket getInterestGroupDetails getPrivateVerificationTokens
    getPrivateVerificationTokensIssuerConfigs getRelatedWebsiteSets getSharedStorageEntries getSharedStorageMetadata getStorageKey
    getTrustTokens overrideQuotaForOrigin resetSharedStorageBudget runBounceTrackingMitigations setInterestGroupAuctionTracking
    setInterestGroupTracking setPrivateVerificationTokensTracking setProtectedAudienceKAnonymity setSharedStorageEntry setSharedStorageTracking
    setStorageBucketTracking trackCacheStorageForOrigin trackCacheStorageForStorageKey trackIndexedDBForOrigin trackIndexedDBForStorageKey
    untrackCacheStorageForOrigin untrackCacheStorageForStorageKey untrackIndexedDBForOrigin untrackIndexedDBForStorageKey`)]);
const NOT_ON_PAGE = new Set([...NOWHERE,
  ...names("Browser", "cancelDownload close grantPermissions resetPermissions setDownloadBehavior"),
  ...names("Target", "activateTarget attachToBrowserTarget attachToTarget closeTarget createBrowserContext createTarget disposeBrowserContext getBrowserContexts getTargets setDiscoverTargets"),
  ...names("Emulation", "addScreen removeScreen setCPUPerformanceOverride setPrimaryScreen setVirtualKeyboardGeometryOverride setVirtualTimePolicy updateScreen"),
  ...names("Memory", `getAllTimeSamplingProfile getBrowserSamplingProfile getSamplingProfile setPressureNotificationsSuppressed simulatePressureNotification
    startSampling stopSampling`),
  ...names("Network", `clearAcceptedEncodingsOverride configureDurableMessages continueInterceptedRequest deleteDeviceBoundSession enableDeviceBoundSessions
    enableReportingApi fetchSchemefulSite getResponseBodyForInterception setAcceptedEncodings setAttachDebugStack setCookieControls setRequestInterception
    takeResponseBodyForInterceptionAsStream`),
  ...names("Page", `addCompilationCache addScriptToEvaluateOnLoad removeScriptToEvaluateOnLoad clearCompilationCache crash deleteCookie generateTestReport getAnnotatedPageContent getSiblingSubApps
    getSpellCheckCustomDictionary getSubApps produceCompilationCache setAdBlockingEnabled setDownloadBehavior setInputVisualization setPrerenderingAllowed
    setRPHRegistrationMode setSPCTransactionMode setWebLifecycleState startScreenRecording stopScreenRecording waitForDebugger`),
  ...names("Security", "handleCertificateError setOverrideCertificateErrors"),
  ...names("ServiceWorker", "deliverPushMessage dispatchPeriodicSyncEvent dispatchSyncEvent inspectWorker setForceUpdateOnPageLoad startWorker stopAllWorkers"),
]);

// The protocol as the installed Chromium describes it itself; it says it only over a port.
async function protocol() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-protocol-"));
  const sandbox = process.env.CBASE_CONTAINER === "1" ? ["--no-sandbox"] : [];
  const proc = spawn(resolveChromium(), ["--headless=new", ...sandbox, "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--use-mock-keychain", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  try {
    const port = await new Promise((resolve, reject) => {
      let said = "";
      proc.stderr.on("data", (d) => { said += d; const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(said); if (m) resolve(m[1]); });
      proc.once("error", reject);
      proc.once("exit", (code) => reject(new Error(`Chromium ended (${code}): ${said.slice(-300)}`)));
    });
    return await (await fetch(`http://127.0.0.1:${port}/json/protocol`)).json(); // read before the browser is ended
  } finally {
    const gone = new Promise((r) => { proc.once("exit", r); });
    proc.kill("SIGKILL");
    await gone;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("(1) every method of the installed Chromium is allowed or named as refused", { skip: resolveChromium() ? false : "Chromium missing" }, async () => {
  const { domains } = await protocol();
  assert.ok(domains.length > 40, "the instrument");
  const open = [], both = [];
  for (const { domain, commands = [] } of domains) {
    for (const { name } of commands) {
      const method = `${domain}.${name}`;
      for (const [type, refused] of [["browser", NOT_ON_BROWSER.has(method) || ONLY_PAGE.has(domain) || NO_DOMAIN.has(domain)],
        ["page", NOT_ON_PAGE.has(method) || (domain === "Storage" && !SITE_STORAGE.includes(method)) || NO_DOMAIN.has(domain)]]) {
        if (!refused && !mayBeSent(method, type)) open.push(`${method} (${type})`);
        if (refused && mayBeSent(method, type)) both.push(`${method} (${type})`);
      }
    }
  }
  assert.deepEqual(both, [], "refused by decision and yet allowed");
  assert.deepEqual(open, [], "methods nobody has decided about: allow them in browser-gate-methods.js or name them here");
  // A session on a worker or a frame is no wider than one on a page, and an unknown kind of target counts as the browser.
  for (const type of ATTACHABLE) assert.deepEqual([mayBeSent("Target.sendMessageToTarget", type), mayBeSent("Extensions.loadUnpacked", type), mayBeSent("Runtime.evaluate", type)], [false, false, true]);
  for (const odd of ["Runtime", "Runtime.evaluate.x", "", undefined, "__proto__.x", "NewDomain.x"]) assert.deepEqual([mayBeSent(odd, "page"), mayBeSent(odd, "browser")], [false, false], String(odd));
});

test("(2) everything the pinned Playwright sends is allowed where it sends it", () => {
  const file = playwrightCoreFile();
  const text = fs.readFileSync(file, "utf8");
  // Its Chromium part: from the connection to the end of the browser type.
  const from = text.indexOf("// packages/playwright-core/src/server/chromium/crConnection.ts"), to = text.indexOf("// packages/playwright-core/src/server/chromium/chromium.ts");
  assert.ok(from > 0 && to > from, "the instrument: the part is there");
  const calls = new Set([...text.slice(from, to).matchAll(/\.(?:send|_sendMayFail)\(\s*"([A-Z]\w+\.\w+)"/g)].map((m) => m[1]));
  assert.ok(calls.size > 80, `the instrument: ${calls.size} methods`);
  // Named here: what it sends only when asked for something cbase does not offer.
  const APART = new Set(["Browser.setDockTile", // page.setDockTile, macOS, its own debugger only
    "Browser.close"]); // answered by the gate (browser-gate.test.js)
  assert.deepEqual([...calls].filter((method) => !APART.has(method) && !mayBeSent(method, "page") && !mayBeSent(method, "browser")), []);
  // On both: a page's window and tracing it asks for on the page's session, with a page of its own or with the whole browser.
  for (const method of ["Browser.getWindowForTarget", "Browser.setWindowBounds", "Tracing.start", "Tracing.end", "IO.read", "IO.close", "Target.setAutoAttach", "Target.detachFromTarget"]) {
    assert.ok(calls.has(method), `${method}: the pinned version does not send it any more, take it off the page's list`);
    assert.deepEqual([mayBeSent(method, "page"), mayBeSent(method, "browser")], [true, true], method);
  }
});

test("(3) what the methods may carry", () => {
  const root = { type: "browser" }, page = { type: "page" };
  const refused = (method, params, session = root) => assert.match(admit(method, params, session).refused || "", /^cbase does not allow/, `${method} ${JSON.stringify(params)}`);
  const passes = (method, params, session = root, as = params) => assert.deepEqual(admit(method, params, session), { params: as });

  refused("Target.attachToTarget", { targetId: "T" }); refused("Target.attachToTarget", { targetId: "T", flatten: "true" });
  passes("Target.attachToTarget", { targetId: "T", flatten: true });
  for (const session of [root, page, { type: "worker" }]) {
    refused("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false }, session);
    refused("Target.setAutoAttach", { autoAttach: true, flatten: true, filter: [{}] }, session);
    passes("Target.setAutoAttach", { autoAttach: true, flatten: true }, session, { autoAttach: true, flatten: true, filter: ATTACHABLE.map((type) => ({ type })) });
  }
  assert.ok(!ATTACHABLE.some((t) => ["browser", "browser_ui", "tab", "other", "webview"].includes(t)));

  for (const more of [{ proxyServer: "http://x" }, { proxyBypassList: "*" }, { originsWithUniversalNetworkAccess: ["http://x"] }, { somethingNew: 1 }]) refused("Target.createBrowserContext", more);
  for (const given of [undefined, {}, { disposeOnDetach: false }, { disposeOnDetach: true, proxyServer: undefined }]) passes("Target.createBrowserContext", given, root, { disposeOnDetach: true });

  refused("Target.createTarget", { url: "about:blank", forTab: true });

  refused("Security.setIgnoreCertificateErrors", { ignore: true }, page);
  passes("Security.setIgnoreCertificateErrors", { ignore: true }, { type: "page", own: true });
  refused("Tracing.start", { perfettoConfig: "x" }); refused("Tracing.start", { tracingBackend: "system" }, page);
  passes("Tracing.start", { transferMode: "ReturnAsStream", categories: "x" }, page);

  refused("Page.reload", { scriptToEvaluateOnLoad: "1" }, page); passes("Page.reload", { ignoreCache: true }, page);
  for (const more of [{ urlRegex: ".*" }, { scriptHash: "x" }, { url: "chrome://settings/x.js" }, {}]) refused("Debugger.setBreakpointByUrl", { lineNumber: 0, condition: "spy()", ...more }, page);
  passes("Debugger.setBreakpointByUrl", { lineNumber: 0, urlRegex: ".*" }, page); passes("Debugger.setBreakpointByUrl", { lineNumber: 0, url: "https://a.example/x.js", condition: "i > 3" }, page);
  // In a page of Chrome's own the script does nothing, and it cannot get out of the question.
  const script = (source) => admit("Page.addScriptToEvaluateOnNewDocument", { source, worldName: "w" }, page);
  const runs = (source, protocol) => { const seen = { location: { protocol }, said: [] }; vm.runInNewContext(script(source).params.source, seen); return seen.said; };
  for (const source of ["said.push(1)", "said.push(1) // end", "function f() { said.push(1); } f();", "/* } */ said.push(1)"]) assert.deepEqual([[...runs(source, "https:")], [...runs(source, "chrome:")]], [[1], []], source);
  assert.deepEqual(script("").params, { source: "", worldName: "w" });
  for (const source of ["} said.push(1); {", "}\nsaid.push(1)\n{", "if (1) {", undefined, 5, ["1"]]) assert.match(script(source).refused, /not a complete script/, String(source));
  // One site's storage: an origin that is none stands for all of them.
  for (const method of ["Storage.clearDataForOrigin", "Storage.getUsageAndQuota"]) {
    passes(method, { origin: "https://a.example/x", storageTypes: "all" }, page, { origin: "https://a.example", storageTypes: "all" });
    for (const origin of ["*", "", "null", undefined, "chrome://settings", "https://a.example:99999", ["https://a.example"]]) refused(method, { origin, storageTypes: "all" }, page);
  }
  passes("Storage.clearDataForStorageKey", { storageKey: "https://a.example/^31", storageTypes: "all" }, page);
  for (const storageKey of ["*", "", undefined, "chrome://settings/", "https://a.example:99999/"]) refused("Storage.clearDataForStorageKey", { storageKey, storageTypes: "all" }, page);
  // The exact values, nothing that only looks like them.
  refused("Target.attachToTarget", { targetId: ["T"], flatten: true }); refused("Target.setAutoAttach", { autoAttach: 1, flatten: true });
  passes("Runtime.evaluate", ["x"], page, {});
});

test("(4) an address goes on as it was read here, or not at all", () => {
  const same = ["https://example.org/", "http://localhost:3000/a?b=%20#c", "http://user:pw@example.org:81/", "http://[::1]:8080/", "https://example.org/a//b/", "file:///tmp/x.html", "data:text/html,<h1>a b</h1>", "blob:https://example.org/0-1", "about:blank"];
  const read = { "": "about:blank", "https://example.org/a//b/%2e%2e": "https://example.org/a//", "HTTPS://Example.ORG": "https://example.org/", "https://example.org/\u00e4": "https://example.org/%C3%A4", "http://example.org:80/a/../b": "http://example.org/b", "http://a.example?q=http://b.example/": "http://a.example/?q=http://b.example/",
    "data:text/html,a\n\tb": "data:text/html,ab", "http://a@b@c.example/": "http://a%40b@c.example/", "DATA:,x": "data:,x" };
  const no = ["chrome://settings", "CHROME://settings", " chrome://settings", "chrome://settings:99999/", "chrome://settings:x/", "\u0001chrome://settings", "chrome:settings", "chrome-untrusted://x:99999/", "chrome-extension://x/y",
    "about:settings", "about:flags", "About:Blank", "about:blank#x", "about://settings", "devtools://devtools:99999/bundled/inspector.html", "view-source:https://example.org/", "view-source:chrome://version", "filesystem:http://a.example/x",
    "javascript:location='chrome://settings'", "ftp://a.example/", "mailto:x", "example.org", "//example.org", "http:example.org", "http:/example.org", "http:\\\\example.org", "https://a.example\\@b.example/", "http://a.example:99999/", "http://a.example:x/",
    "http://", "http:///a.example", "http://a b.example/", "http://a.example/a b", "http://a.example/\n", "\thttp://a.example/", "ht\ntp://a.example/", "http://a.example\u0000.b/", "http://a.example/\u00a0", "http://a.example/\u2028", "http://127.1/", "http://0x7f.0.0.1/", "http://2130706433/",
    "http://\uff41.example/", "http://b\u00fccher.example/", "http://%61.example/", "http://a\u00ad.example/", "http://[0:0:0:0:0:0:0:1]/", "http://\ud800.example/", "http://a.example/\ud800", "file://host/x", "file:/x", "file:x", "file://localhost/x", "blob:chrome://settings/x", "blob:null/x", "blob:blob:http://a.example/x",
    null, undefined, 7, {}, ["https://example.org/"], { toString: () => "https://example.org/" }];
  const ways = [["Target.createTarget", "browser", {}], ["Page.navigate", "page", { referrer: "https://r.example/" }], ["Network.loadNetworkResource", "page", { options: {} }], ["Fetch.continueRequest", "page", { requestId: "1" }]];
  for (const [method, type, more] of ways) {
    for (const [raw, url] of [...same.map((u) => [u, u]), ...Object.entries(read)]) assert.deepEqual(admit(method, { ...more, url: raw }, { type }), { params: { ...more, url } }, `${method} ${JSON.stringify(raw)}`);
    for (const raw of no) {
      if (raw === undefined && method !== "Page.navigate") continue; // without an address: a new tab is empty, a request stays as it is
      if (raw === null && method === "Target.createTarget") continue;
      assert.match(admit(method, { ...more, url: raw }, { type }).refused || "", /^cbase does not allow/, `${method} ${JSON.stringify(raw)}`);
    }
  }
  assert.deepEqual(admit("Target.createTarget", {}, { type: "browser" }), { params: { url: "about:blank" } });
  assert.deepEqual(admit("Fetch.continueRequest", { requestId: "1" }, { type: "page" }), { params: { requestId: "1" } });
  assert.match(readAddress("http://b\u00fccher.example/x").refused, /write it as http:\/\/xn--bcher-kva\.example\/x/);
  // As Chromium names them itself.
  for (const url of ["", ":", ...same, "about:blank#blocked", "about:srcdoc", "chrome-error://chromewebdata/"]) assert.equal(chromesOwn(url), false, url);
  for (const url of ["chrome://settings/", "chrome://newtab/", "chrome-untrusted://x/", "devtools://devtools/x", "chrome-extension://x/y", "view-source:https://example.org/", "about:settings", "about:blankx", "https", "something-new://x"]) assert.equal(chromesOwn(url), true, url);
});

test("(5) a refusal names what works instead", () => {
  for (const [method, params, type, instead] of [
    ["Storage.trackIndexedDBForOrigin", {}, "page", /Storage\.clearDataForOrigin/], ["Storage.clearDataForOrigin", {}, "browser", /session of a page/], ["SystemInfo.getInfo", {}, "browser", /Browser\.getVersion/],
    ["Browser.grantPermissions", {}, "page", /browser's session/], ["Page.setWebLifecycleState", {}, "page", /page\.evaluate/], ["Emulation.setVirtualTimePolicy", {}, "page", /page\.clock/], ["ServiceWorker.stopAllWorkers", {}, "page", /unregister/],
    ["Target.createBrowserContext", { proxyServer: "http://x" }, "browser", /page\.route/], ["Security.setIgnoreCertificateErrors", { ignore: true }, "page", /ignoreHTTPSErrors/], ["Target.sendMessageToTarget", {}, "browser", /flatten/],
    ["Page.navigate", { url: "https://a.example/a b" }, "page", /%20/], ["PWA.install", {}, "page", /page object/],
  ]) assert.match(admit(method, params, { type }).refused || "", instead, method);
});
