// What a lock clears before it is given back (browser-gate.js `clearTabs`, called by browsers.js unlockBrowser): a page that came from a POST can be
// loaded again by whoever comes next, and Chromium then sends the same body once more, a password included; it hands it to an attached client
// (`Network.requestWillBeSent`, `Fetch.requestPaused`), too. Measured:
//
//   - `Page.navigateToHistoryEntry` back to it, and `Page.reload` or `location.reload()` while it is shown, also after a harmless page was loaded in front;
//   - `Page.resetNavigationHistory` takes the other entries away, but the one that is shown keeps its body: that tab has to go;
//   - the same in a tab a form opened (`target=_blank`), and in a frame. A frame that is led to another address has forgotten it.
//
// WHICH TABS. Those the holder did something in or saw a document load in; every tab that came during the lock; and one that can reach those (opener,
// opened) and has changed its address. Tabs the holder only attached to keep their history: it is a person's.
//
// WHAT CAME FROM A POST. Chromium says how with each document it asks for (`loads`, by the loader id the frame then carries); a redirect that ends
// in a GET counts as one. For a tab nobody was attached to the history says only that a form led there: that counts as a POST.
//
// Whatever cannot be cleared in LEAVE_MS (a page that hangs, a dialog nobody can answer) goes as well: the tab is closed, and an empty one takes its
// place, also as an agent's own. If not even that works the answer is false, and the caller ends the browser.

const ACTED = /^(Page\.(navigate|navigateToHistoryEntry|reload|setDocumentContent)|Input\.\w+)$/;
export const LEAVE_MS = 5_000;
export const CLOSE_MS = 3_000;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const within = async (ms, work) => {
  let late = null;
  try { return await Promise.race([work, new Promise((r) => { late = setTimeout(r, ms, false); })]); } catch { return false; } finally { clearTimeout(late); }
};

/** What a holder has done, noted while it holds the browser. `page`: the target of the tab a session is in. */
export class Traces {
  acted = new Set(); // tabs it sent something into
  seen = new Set(); // tabs in which it saw a document load
  born = new Set(); changed = new Set(); // tabs that came, tabs with another address
  loads = new Map(); // loader id -> method
  frames = new Map(); // frame id -> { page, loaderId, method, over }, the last document asked for in it
  shown = new Map(); // frame id -> loader id of the document that is in it

  sent(method, page) { if (page && ACTED.test(method)) this.acted.add(page); }
  named(targetId, before) { (before === undefined ? this.born : this.changed).add(targetId); }
  heard({ method, params: p }, page) {
    if (method === "Network.requestWillBeSent" && p.type === "Document" && page) {
      this.seen.add(page);
      this.loads.set(p.loaderId, p.request.method);
      this.frames.set(p.frameId, { page, loaderId: p.loaderId, method: p.request.method, over: false });
    }
    if (method === "Page.frameNavigated") this.shown.set(p.frame.id, p.frame.loaderId);
    if (method === "Network.loadingFinished" || method === "Network.loadingFailed") for (const f of this.frames.values()) if (f.loaderId === p.requestId) f.over = true;
  }
  /** `openers`: target id -> the one that opened it, also of tabs that are gone. */
  tabs(openers) {
    const own = new Set([...this.acted, ...this.seen, ...this.born]), family = new Set(own);
    for (let before = 0; before !== family.size;) {
      before = family.size;
      for (const [child, opener] of openers) if (family.has(child) || family.has(opener)) family.add(child).add(opener);
    }
    return [...own, ...[...family].filter((t) => !own.has(t) && this.changed.has(t))];
  }
}

async function clear(send, targetId, traces, sessionOf, there) {
  const held = sessionOf(targetId);
  const page = held || (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  try { return await cleared(send, targetId, traces, page, Boolean(held), there); } finally { if (!held) await send("Target.detachFromTarget", { sessionId: page }).catch(() => {}); }
}
async function cleared(send, targetId, traces, page, sees, there) { // `sees`: the holder is on it and heard of every document
  const posts = [...traces.frames].filter(([, f]) => f.page === targetId && f.method !== "GET");
  if (!sees || posts.some(([, f]) => !f.over)) await send("Page.stopLoading", {}, page); // one that would arrive after the unlock
  const { frame: top } = (await send("Page.getFrameTree", {}, page)).frameTree;
  const history = () => send("Page.getNavigationHistory", {}, page);
  const { entries, currentIndex } = await history();
  const method = traces.loads.get(top.loaderId);
  const unseen = traces.acted.has(targetId) || traces.born.has(targetId) || traces.changed.has(targetId);
  if (method ? method !== "GET" : unseen && entries[currentIndex]?.transitionType === "form_submit") return false;
  for (const [frameId, f] of posts) {
    if (frameId === top.id || traces.shown.get(frameId) !== f.loaderId) continue; // it never got there, or has left it
    const r = await send("Page.navigate", { frameId, url: "about:blank" }, page).catch((e) => { if (/no frame/i.test(e.message)) return null; throw e; });
    if (r?.errorText) return false;
    while (r && there(targetId) && traces.shown.get(frameId) !== r.loaderId) await pause(20); // before that the history still leads back to it
  }
  // Right after a change of the process behind the tab Chromium answers "not attached to an active page" for a moment; the cap ends this.
  for (let tries = 0; tries < LEAVE_MS / 50; tries++) {
    if (await send("Page.resetNavigationHistory", {}, page).then(() => true, () => false)) return (await history()).entries.length === 1;
    await pause(50);
  }
  return false;
}

async function replace(send, targetId, there, moved) {
  const { targetId: fresh } = await send("Target.createTarget", { url: "about:blank", background: true }); // first: the last tab takes the browser along
  moved(targetId, fresh);
  await send("Target.closeTarget", { targetId });
  while (there(targetId)) await pause(20);
  return true;
}

/**
 * `send(method, params, sessionId)`; `sessionOf(targetId)`: a session of the holder on that tab; `there(targetId)`: is it still open; `moved(from, to)`:
 * a tab has got another one in its place. → promise, never rejected: is everything clear?
 */
export async function leaveTabs({ traces, openers, send, sessionOf, there, moved }) {
  const done = await Promise.all(traces.tabs(openers).filter(there).map(async (t) => (
    await within(LEAVE_MS, clear(send, t, traces, sessionOf, there)) || !there(t) || within(CLOSE_MS, replace(send, t, there, moved)))));
  return done.every(Boolean);
}
