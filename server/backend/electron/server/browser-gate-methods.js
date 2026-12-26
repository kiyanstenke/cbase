// What a client of a streamed browser may send (browser-gate.js). A leaf without state.
//
// NOTHING HERE DECIDES BY A READING CHROMIUM DOES NOT SHARE. Two parsers read an address or a type differently somewhere, and the gap is
// the way around (measured: `chrome://settings:99999/` is no address to Node and Chrome's settings to Chromium). So a method, a target
// type or a flag is compared as the exact value, everything else is refused, and an address goes on as this side has read it, never
// as the client wrote it (`readAddress`). The message itself is parsed and written anew by the gate, so a key given twice is gone.
//
// Decided by what its session IS, never by how it was opened: a session on the browser itself, however a client came by it, gets
// BROWSER_SESSION; a session on a page, a frame or a worker gets its own domains and the few browser-wide methods Playwright sends there.
// Everything is a positive list, because Chromium adds methods with every version: a method nobody has looked at is refused, and the guard
// (server/backend/test/browser-gate-methods.test.js) names it. The browser-wide methods are those the pinned Playwright sends, read from
// its source and from a run of all its tools.
//
// Why a page session is not simply free: Chromium answers `Target.*`, `Browser.*`, `Storage.*`, `Extensions.*`, … on it too, for the whole
// browser. And a page domain can carry browser-wide state (`Emulation.addScreen`), so Page, Network and Emulation, which mix both, are
// listed by method. What is allowed has to end with its session: devtools/BROWSER-LOCK.md lists how that was checked. Refused because it
// does not: `Emulation.setVirtualTimePolicy` (the clock of the page stays paused) and `Page.setWebLifecycleState` (it stays hidden).
import vm from "node:vm";

// Domains whose state lives in the page's renderer and with the session.
const PAGE_DOMAINS = new Set(["Accessibility", "Animation", "Audits", "CSS", "CacheStorage", "Console", "DOM", "DOMDebugger", "DOMSnapshot", "DOMStorage",
  "Debugger", "DeviceOrientation", "EventBreakpoints", "Fetch", "HeapProfiler", "IndexedDB", "Inspector", "LayerTree", "Log", "Media", "Overlay",
  "Performance", "PerformanceTimeline", "Profiler", "Runtime", "Schema", "WebAudio", "WebAuthn"]);
const list = (domain, names) => names.trim().split(/\s+/).map((n) => `${domain}.${n}`);
export const PAGE_SESSION = new Set([
  ...list("Page", `addScriptToEvaluateOnNewDocument bringToFront captureScreenshot captureSnapshot
    clearDeviceMetricsOverride clearDeviceOrientationOverride clearGeolocationOverride close createIsolatedWorld disable enable
    getAdScriptAncestry getAppId getAppManifest getFrameTree getInstallabilityErrors getLayoutMetrics getManifestIcons getNavigationHistory
    getOriginTrials getPermissionsPolicyState getResourceContent getResourceTree handleJavaScriptDialog navigate navigateToHistoryEntry
    printToPDF reload removeScriptToEvaluateOnNewDocument resetNavigationHistory screencastFrameAck
    searchInResource setBypassCSP setDeviceMetricsOverride setDeviceOrientationOverride setDocumentContent setFontFamilies setFontSizes
    setGeolocationOverride setInterceptFileChooserDialog setLifecycleEventsEnabled setTouchEmulationEnabled
    startScreencast stopLoading stopScreencast`),
  ...list("Network", `canClearBrowserCache canClearBrowserCookies canEmulateNetworkConditions clearBrowserCache clearBrowserCookies
    deleteCookies disable emulateNetworkConditions emulateNetworkConditionsByRule enable getAllCookies getCertificate getCookies
    getRequestPostData getResponseBody getSecurityIsolationStatus loadNetworkResource overrideNetworkState replayXHR searchInResponseBody
    setBlockedURLs setBypassServiceWorker setCacheDisabled setCookie setCookies setExtraHTTPHeaders setUserAgentOverride
    streamResourceContent`),
  ...list("Emulation", `canEmulate clearDeviceMetricsOverride clearDevicePostureOverride clearDisplayFeaturesOverride clearGeolocationOverride
    clearIdleOverride getOverriddenSensorInformation getScreenInfos resetPageScaleFactor setAutoDarkModeOverride setAutomationOverride
    setCPUThrottlingRate setDataSaverOverride setDefaultBackgroundColorOverride setDeviceMetricsOverride setDevicePostureOverride
    setDisabledImageTypes setDisplayFeaturesOverride setDocumentCookieDisabled setEmitTouchEventsForMouse setEmulatedMedia
    setEmulatedOSTextScale setEmulatedVisionDeficiency setFocusEmulationEnabled setGeolocationOverride setHardwareConcurrencyOverride
    setIdleOverride setLocaleOverride setNavigatorOverrides setPageScaleFactor setPressureSourceOverrideEnabled setPressureStateOverride
    setSafeAreaInsetsOverride setScriptExecutionDisabled setScrollbarsHidden setSensorOverrideEnabled setSensorOverrideReadings
    setSmallViewportHeightDifferenceOverride setTimezoneOverride setTouchEmulationEnabled setUserAgentOverride setVisibleSize`),
  ...list("Input", `cancelDragging dispatchDragEvent dispatchKeyEvent dispatchMouseEvent dispatchTouchEvent emulateTouchFromMouseEvent
    imeSetComposition insertText setIgnoreInputEvents setInterceptDrags synthesizePinchGesture synthesizeScrollGesture synthesizeTapGesture`),
  ...list("Memory", "forciblyPurgeJavaScriptMemory getDOMCounters getDOMCountersForLeakDetection prepareForLeakDetection"),
  // Browser-wide, but Playwright sends it on a page's session.
  ...list("Target", "detachFromTarget getTargetInfo setAutoAttach"),
  ...list("Browser", "getVersion getWindowBounds getWindowForTarget setWindowBounds"),
  // The storage of a site: read or deleted at once, nothing stays set up.
  ...list("Storage", "clearDataForOrigin clearDataForStorageKey getStorageKeyForFrame getUsageAndQuota"),
  ...list("ServiceWorker", "disable enable skipWaiting stopWorker unregister updateRegistration"),
  ...list("Security", "disable enable"), // only tells
  ...list("IO", "close read"), // the stream of printToPDF
  ...list("Tracing", "end start"),
  "Security.setIgnoreCertificateErrors", // only in a context of the client's own (`admit`)
]);
const BROWSER_SESSION = new Set([
  ...list("Target", `activateTarget attachToBrowserTarget attachToTarget closeTarget createBrowserContext createTarget detachFromTarget
    disposeBrowserContext getBrowserContexts getTargetInfo getTargets setAutoAttach setDiscoverTargets`),
  ...list("Browser", `cancelDownload close getVersion getWindowBounds getWindowForTarget grantPermissions resetPermissions
    setDownloadBehavior setWindowBounds`),
  ...list("Storage", "clearCookies getCookies setCookies"),
  ...list("Tracing", "end start"),
  ...list("IO", "close read"),
]);

/** What a client may be attached to. Not the browser, not a part of Chrome's own window (`browser_ui`), not a tab around a page. */
export const ATTACHABLE = Object.freeze(["page", "iframe", "worker", "shared_worker", "service_worker"]);

/** May a client send `method` on a session on a target of `type` ("browser" or a target type)? */
export function mayBeSent(method, type) {
  const name = String(method || "");
  if (type === "browser") return BROWSER_SESSION.has(name);
  return PAGE_SESSION.has(name) || (/^\w+\.\w+$/.test(name) && PAGE_DOMAINS.has(name.split(".")[0]));
}

/**
 * Is `url`, as CHROMIUM names the address of a target, a page of Chrome's own? Whatever is set there (chrome://settings) holds for the
 * browser and stays; an extension and the source view count as such, too. A failed load is named by the address that failed; "" and ":" are
 * a target without a document yet.
 */
export const chromesOwn = (url) => !/^(:?$|(https?|file|data|blob|chrome-error):|about:(blank|srcdoc)($|[?#]))/.test(String(url ?? ""));

/**
 * The address a client wants opened → `{ url }`, the one to send, or `{ refused }`. Read from the raw text: only the beginnings below are known,
 * and what is between "//" and the path must be what Node makes of it, so nobody can read another scheme or host out of it.
 */
export function readAddress(raw) {
  if (raw === "" || raw === "about:blank") return { url: "about:blank" };
  if (typeof raw !== "string" || !raw.isWellFormed()) return { refused: "an address is a text" };
  const start = /^(https?:\/\/|file:\/\/\/|data:|blob:(?=https?:\/\/))/i.exec(raw)?.[1].toLowerCase();
  if (!start) return { refused: "only addresses that begin with http://, https://, file:///, data: or blob:http, and about:blank" };
  if (start === "data:") return URL.canParse(raw) ? { url: new URL(raw).href } : { refused: "not an address" }; // the rest is all content
  if (start === "blob:") {
    const inner = readAddress(raw.slice(start.length));
    return inner.refused ? inner : { url: `blob:${inner.url}` };
  }
  if (/[\s\\\p{Cc}]/u.test(raw)) return { refused: "no blanks, line breaks, control characters or backslashes in an address (write them as %20 …)" };
  if (!URL.canParse(raw)) return { refused: "not an address" };
  const u = new URL(raw);
  const host = /^[^/?#]*/.exec(raw.slice(start.length))[0].replace(/^.*@/, "").replace(/:\d*$/, "");
  if (start === "file:///" ? u.host !== "" || u.protocol !== "file:" : `${u.protocol}//` !== start || host.toLowerCase() !== u.hostname) return { refused: `write it as ${u.href.slice(0, 300)}` };
  return { url: u.href };
}

// A script of a client that Chromium runs in every new document does nothing in a page of Chrome's own: a person may open the settings in the
// tab, and the script is there before anybody can end the session (browser-gate.js "CHROME'S OWN PAGES"). The block cannot be left from inside:
// the source is a complete script by itself.
const ELSEWHERE = "if (/^(https?|file|data|blob|about|chrome-error):$/.test(location.protocol)) {\n";
function onlyInSites(source) {
  if (typeof source !== "string") return null;
  if (!source) return source;
  try { new vm.Script(source); } catch { return null; }
  return `${ELSEWHERE}${source}\n}`;
}

// What to do instead of a refused method, as far as there is something.
const INSTEAD = new Map([
  ["Autofill", "fill in the fields themselves (page.fill)"],
  ["Emulation.setVirtualTimePolicy", "use page.clock"],
  ["Extensions", "extensions are off in this browser"],
  ["Page.addScriptToEvaluateOnLoad", "use Page.addScriptToEvaluateOnNewDocument (page.addInitScript)"],
  ["Page.setWebLifecycleState", "dispatch the event in the page (page.evaluate)"],
  ["Security.setOverrideCertificateErrors", "use a new context (browser.newContext({ ignoreHTTPSErrors: true }))"],
  ["Storage", "for one site use Storage.clearDataForOrigin, clearDataForStorageKey or getUsageAndQuota on a page's session; cookies: Network.getCookies there, or context.cookies()"],
  ["ServiceWorker", "only enable, disable, unregister, skipWaiting, stopWorker and updateRegistration, on a page's session"],
  ["SystemInfo", "Browser.getVersion says which browser it is, page.evaluate what the page sees of the machine"],
  ["Target.attachToBrowserTarget", "send it on the browser's own session"],
  ["Target.exposeDevToolsProtocol", "use context.newCDPSession(page)"],
  ["Target.sendMessageToTarget", "attach with flatten: true and use the session id"],
]);
const onPages = "send it on the session of a page (context.newCDPSession(page))", onBrowser = "send it on the browser's session (browser.newBrowserCDPSession())";
function instead(method, type) {
  if (type === "browser" && PAGE_SESSION.has(method)) return onPages;
  if (type !== "browser" && BROWSER_SESSION.has(method)) return onBrowser;
  return INSTEAD.get(method) || INSTEAD.get(method.split(".")[0]) || (type === "browser" ? "" : "what the page object of Playwright offers works");
}

const TRACING = new Set(["categories", "options", "bufferUsageReportingInterval", "transferMode", "streamFormat", "streamCompression", "traceConfig"]);
/**
 * May a client send this? → `{ params }` (as they go to the browser) or `{ refused }` (the reason). `session`: `{ type, own }` — the type
 * of the target it is on, and whether that target is in a browser context the client itself created.
 */
export function admit(method, params, { type, own = false }) {
  const name = method.slice(0, 80);
  const no = (why) => ({ refused: `cbase does not allow ${name} in this browser${why ? `: ${why}` : ""}` });
  if (!mayBeSent(method, type)) return no(instead(name, type));
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  // With the address as it has been read here.
  const opens = (raw) => { const { url, refused } = readAddress(raw); return refused ? no(refused) : { params: { ...p, url } }; };
  switch (method) {
    case "Target.attachToTarget":
      if (typeof p.targetId !== "string") return no("targetId is a text");
      return p.flatten === true ? { params: p } : no("only with flatten: true");
    case "Target.setAutoAttach":
      if (p.filter !== undefined) return no("no filter of its own");
      if (typeof p.autoAttach !== "boolean") return no("autoAttach is true or false");
      if (p.autoAttach && p.flatten !== true) return no("only with flatten: true");
      return { params: { ...p, filter: ATTACHABLE.map((t) => ({ type: t })) } };
    case "Target.createBrowserContext": {
      // A context can carry a proxy, which sees everything its pages send, and can stay behind.
      const more = Object.keys(p).find((k) => k !== "disposeOnDetach" && p[k] !== undefined && p[k] !== "");
      if (/^proxy/.test(more)) return no("no proxy; answer or change the requests with page.route, or open the address of your proxy as a website");
      return more ? no(`no ${more.slice(0, 40)}`) : { params: { disposeOnDetach: true } };
    }
    case "Target.createTarget":
      if (p.forTab) return no("no forTab");
      return opens(p.url ?? "");
    case "Page.navigate":
    case "Network.loadNetworkResource":
      return opens(p.url);
    case "Fetch.continueRequest":
      return p.url === undefined ? { params: p } : opens(p.url);
    case "Page.reload":
      return p.scriptToEvaluateOnLoad ? no("no scriptToEvaluateOnLoad; use Page.addScriptToEvaluateOnNewDocument (page.addInitScript)") : { params: p };
    case "Page.addScriptToEvaluateOnNewDocument": {
      const source = onlyInSites(p.source);
      return source === null ? no("the source is not a complete script") : { params: { ...p, source } };
    }
    case "Debugger.setBreakpointByUrl": // a condition is a script that runs wherever the place is met, also in a later document
      return p.condition && (typeof p.url !== "string" || chromesOwn(p.url)) ? no("a condition only with the url of a website's script") : { params: p };
    case "Storage.clearDataForOrigin": // one Chromium cannot read stands for all sites
    case "Storage.getUsageAndQuota": {
      const { url } = typeof p.origin === "string" && /^https?:/i.test(p.origin) ? readAddress(p.origin) : {};
      return url ? { params: { ...p, origin: new URL(url).origin } } : no("the origin is that of a website, like https://example.org");
    }
    case "Storage.clearDataForStorageKey":
      return typeof p.storageKey === "string" && /^https?:/i.test(p.storageKey) && readAddress(p.storageKey.split("^")[0]).url ? { params: p } : no("the key is that of a website (Storage.getStorageKeyForFrame)");
    case "Tracing.start": {
      const more = Object.keys(p).find((k) => !TRACING.has(k));
      return more ? no(`no ${more.slice(0, 40)}`) : { params: p };
    }
    case "Security.setIgnoreCertificateErrors":
      // The connections it let through are reused after it has ended; those of the client's own context go with that.
      return own ? { params: p } : no("only in a new context (browser.newContext({ ignoreHTTPSErrors: true }))");
    default:
      return { params: p };
  }
}
