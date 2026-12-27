// What is said to a browser, over B's own line, before anybody else is in it: its cookies, and what is due in its Local Storage. `cdp`: `{ send(method, params, sessionId),
// onEvent(handler) }`. Nothing here logs what it carries; a failure names the step and never the value.
import { toSet } from "./rules.js";
import { plainCookie } from "./stock.js";

const BATCH = 200;

/** Empties the browser and puts these in. Chromium refuses a whole batch for one bad cookie (measured): then each on its own, and the bad ones stay out. */
export async function putCookies(cdp, cookies) {
  await cdp.send("Storage.clearCookies");
  await setAll(cdp, cookies.map(toSet));
}
async function setAll(cdp, all) {
  for (let i = 0; i < all.length; i += BATCH) {
    const batch = all.slice(i, i + BATCH);
    await cdp.send("Storage.setCookies", { cookies: batch }).catch(() => Promise.all(batch.map((c) => cdp.send("Storage.setCookies", { cookies: [c] }).catch(() => {}))));
  }
}
/** Takes `old` out of a browser that goes on and puts `cookies` in; the others in it stay. One that ends in the past is gone (measured, for every kind): over B's line there is no other way to take a single one out. */
export async function swapCookies(cdp, old, cookies) {
  await setAll(cdp, old.map((c) => ({ ...toSet(plainCookie(c)), expires: 1 })));
  await setAll(cdp, cookies.map(toSet));
}
/** Every cookie, also those of a session. A browser that does not say gives an error, never an empty list. */
export async function readCookies(cdp) {
  const { cookies } = await cdp.send("Storage.getCookies");
  if (!Array.isArray(cookies)) throw new Error("the browser did not say which cookies it has");
  return cookies;
}

// ── Local Storage ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `Storage.clearDataFor…` works only over the session of a page (measured: over the browser's own line it fails and clears nothing), and any page will do.
const clear = (cdp, session, origin) => (origin.includes("/^")
  ? cdp.send("Storage.clearDataForStorageKey", { storageKey: origin, storageTypes: "local_storage,indexeddb" }, session)
  : cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage,indexeddb" }, session));
// Only a page of the origin can write there. Its address is answered here, with an empty page, so nothing goes out; and by no service worker. One tab for all of them: a new one each costs twice the time.
async function writingTab(cdp) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", background: true }); // somebody may be looking at another one
  let off = null;
  const close = async () => {
    off?.();
    // Until it is gone: nobody shall find it in the list, or among the saved tabs.
    try { await cdp.send("Target.closeTarget", { targetId }); while ((await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === targetId)); } catch { /* the browser has ended */ }
  };
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const say = (method, params = {}) => cdp.send(method, params, sessionId);
    off = cdp.onEvent((m) => {
      if (m.sessionId !== sessionId || m.method !== "Fetch.requestPaused") return;
      void say("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/html" }], body: "" }).catch(() => {});
    });
    await say("Network.enable");
    await say("Network.setBypassServiceWorker", { bypass: true });
    await say("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    const write = async (origin, items) => {
      const { errorText } = await say("Page.navigate", { url: `${origin}/` });
      if (errorText) throw new Error("the empty page did not open");
      const { result, exceptionDetails } = await say("Runtime.evaluate", { returnByValue: true, expression: `(() => { if (location.origin !== ${JSON.stringify(origin)}) return false; for (const [k, v] of ${JSON.stringify(items)}) localStorage.setItem(k, v); return true; })()` });
      if (exceptionDetails || result?.value !== true) throw new Error("the page could not write");
    };
    return { write, close };
  } catch (e) { await close(); throw e; }
}
/** Does `chores` (stock.js) in their order, over a page that is open; → `{ failed, last }`: how many failed, and the id of the last one that was tried. One that fails does not hold up the others: it would
 *  every time. `go`: asked before each; false = no further. */
export async function doChores(cdp, chores, go = () => true) {
  let failed = 0, last = null, tab = null;
  if (!chores.length) return { failed, last };
  const { targetInfos } = await cdp.send("Target.getTargets");
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: targetInfos.find((t) => t.type === "page").targetId, flatten: true });
  try {
    for (const { id, kind, origin, items } of chores) {
      if (!go()) break;
      try {
        if (kind === "clear") await clear(cdp, sessionId, origin);
        else await (tab ??= await writingTab(cdp)).write(origin, items);
      } catch { failed++; if (kind === "set") { await tab?.close(); tab = null; } } // the tab may be the reason
      last = id;
    }
  } finally { await tab?.close(); }
  await cdp.send("Target.detachFromTarget", { sessionId });
  return { failed, last };
}
