// Text into the page that has the focus — for what the X keyboard of a streamed browser cannot type (browser-display.js createInput):
// everything beyond printable ASCII, and pasted text. `Input.insertText` puts it into the focused field as a paste would: complete,
// line breaks included, and in no process argument.
//
// WHERE THE FOCUS IS. The viewer sees Chrome's whole window; the next key may belong to a page, to an iframe in it (perhaps in a process
// of its own) or to Chrome's own interface (address bar, find bar, a dialog), which CDP does not reach. No question answers that:
// `document.hasFocus()` and `visibilityState` are true in EVERY tab once somebody emulates the focus, and Playwright does so for each
// page it connects to, B for each tab it acts in (browsers.js attachTab); which tab the human chose in Chrome's own tab row, CDP does
// not say either. So the keyboard itself answers: every frame gets a listener in an isolated world, then PROBE_KEY is pressed on the
// display. The frame that hears it has the focus. That also keeps the ONE order of all input: the probe goes through the same channel,
// so once it arrives, everything typed before it has.
//
// The probe: Pause does nothing in Chrome or on the display. Not a modifier: Chrome takes a double Ctrl for a command of its own, X five
// times Shift for sticky keys. The listener keeps it from the page, unless the page listens on its window too and did so first.
export const PROBE_KEY = "Pause";
const WORLD = "cbase-text";
const LISTEN = `(() => {
  globalThis.cbaseEnd?.();
  globalThis.cbaseHeard = new Promise((heard) => {
    const on = (e) => {
      if (!e.isTrusted || e.key !== ${JSON.stringify(PROBE_KEY)}) return;
      e.preventDefault(); e.stopImmediatePropagation();
      heard(true);
    };
    for (const type of ["keydown", "keyup"]) addEventListener(type, on, true);
    globalThis.cbaseEnd = () => { for (const type of ["keydown", "keyup"]) removeEventListener(type, on, true); heard(false); };
  });
  return true;
})()`;
// What can hold a text field: a page (DevTools and extensions too), an iframe in a process of its own, a <webview> or PDF viewer.
const WITH_FIELDS = new Set(["page", "iframe", "webview", "other"]);

// Caps, all three only for a page that does not answer (a dialog, a script that runs on): the listeners, the probe (a key takes a few
// milliseconds to the page; when Chrome's own interface has the focus, this wait is what it costs to know), the insertion.
const DEADLINES = Object.freeze({ listenMs: 500, probeMs: 500, insertMs: 3_000 });
// → the promise's value, or `null` once the time is up. Never throws.
function within(promise, ms) {
  let clock = null;
  return Promise.race([promise.catch(() => null), new Promise((r) => { clock = setTimeout(r, ms, null); })]).finally(() => clearTimeout(clock));
}

// The targets of a browser that have not answered yet (cdp → ids): a hung or discarded tab is waited for once, not with every text.
const silent = new WeakMap();

const framesOf = (tree) => [tree.frame.id, ...(tree.childFrames || []).flatMap(framesOf)];

/**
 * Inserts `text` where the focus is, if that is a page. `press()` presses PROBE_KEY on the display, behind all earlier input.
 * → "page" (inserted, or a page took it and does not answer: never a second time), "elsewhere" (every page listened and none heard the
 * key: the focus is in Chrome's own interface) or "unknown" (a page could not be asked). Never throws.
 */
export async function insertAtFocus(cdp, text, press, deadlines = {}) {
  const { listenMs, probeMs, insertMs } = { ...DEADLINES, ...deadlines };
  let over = false, tell = null;
  const heard = new Promise((r) => { tell = r; });
  const sessions = []; // { sessionId, contexts, ready } of every target that listens or was asked to
  if (!silent.has(cdp)) silent.set(cdp, new Set());
  const open = silent.get(cdp);
  const listen = async (targetId) => {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const s = { sessionId, contexts: [], ready: false };
    sessions.push(s);
    try {
      const { frameTree } = await cdp.send("Page.getFrameTree", {}, sessionId);
      // A frame that is just going away (an ad, a navigation) must not take the others along: its failure counts as listened.
      await Promise.all(framesOf(frameTree).map((frameId) => (async () => {
        const { executionContextId: contextId } = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: WORLD }, sessionId);
        await cdp.send("Runtime.evaluate", { contextId, expression: LISTEN }, sessionId);
        s.contexts.push(contextId);
        // Not awaited: it answers when the key arrives or the listener ends.
        cdp.send("Runtime.evaluate", { contextId, expression: "cbaseHeard", awaitPromise: true, returnByValue: true }, sessionId)
          .then((r) => { if (r.result?.value === true) tell(sessionId); }, () => {});
      })().catch(() => {})));
    } finally { s.ready = true; if (over) end(s); } // listened too late: nobody waits for it any more
  };
  // The listeners first, then the session. Only a `ready` one: a session that ends with an open question leaves it unanswered, and the
  // target would stay in `silent` for good. One that still hangs ends itself (above).
  const end = (s) => {
    for (const contextId of s.contexts.splice(0)) cdp.send("Runtime.evaluate", { contextId, expression: "cbaseEnd()" }, s.sessionId).catch(() => {});
    cdp.send("Target.detachFromTarget", { sessionId: s.sessionId }).catch(() => {});
  };
  try {
    const all = await within(cdp.send("Target.getTargets"), listenMs);
    if (!all) return "unknown";
    const targets = all.targetInfos.filter((t) => WITH_FIELDS.has(t.type));
    const asked = targets.filter((t) => !open.has(t.targetId));
    const everyone = Promise.all(asked.map(({ targetId }) => {
      open.add(targetId);
      return listen(targetId).catch(() => {}).finally(() => open.delete(targetId));
    }));
    const complete = (await within(everyone, listenMs)) !== null && asked.length === targets.length;
    press();
    const sessionId = await within(heard, probeMs);
    if (!sessionId) return complete ? "elsewhere" : "unknown";
    const done = await within(cdp.send("Input.insertText", { text }, sessionId).then(() => "page", () => "unknown"), insertMs);
    return done ?? "page";
  } finally {
    over = true;
    for (const s of sessions) if (s.ready) end(s);
  }
}
