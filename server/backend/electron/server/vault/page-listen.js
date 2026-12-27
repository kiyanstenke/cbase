// What happens in the pages of a browser a person works in: field-detector.js `LISTEN` in every document of every tab, in a world of its own, and what the browser says of the
// documents and requests meanwhile. For human.js alone, which decides when somebody may listen; it knows no fields and no websites, and keeps nothing it hears.
//
// It goes over the sessions B has on the tabs anyway (browsers.js connectTab). A second one would be told of a dialog too, and Chromium then waits for its answer.
// The page is asked for its next message and answers when there is one: nothing is put where a script of the page could find it, and nothing has to be switched on.
// NOT HEARD: a frame of another process, one of another website above all, whose form is never filled in either; and what is in a closed shadow root.
import { tabSession } from "../browsers.js";
import { LISTEN } from "./field-detector.js";
import { originOf, sameWebsite } from "./site.js";

const FRAMES_MAX = 60, ASKED_MAX = 300; // per tab
/**
 * So long after the first answer what the page asks after it may still belong to the sending (a token first, then the form). What waits longer is no part of it: a page that
 * listens for news over a POST always does.
 */
export const NEWS_MS = 8_000;
let worlds = 0;

/**
 * Listen in browser `s` → `{ hears(targetId), from, page(targetId), holds(targetId), after(targetId, sending), stop() }`.
 *   said(at, message)      what `LISTEN` says; `at`: { targetId, sessionId, frameId, contextId }
 *   left(targetId, closed) the page of this tab was replaced by another one, or the tab is gone
 *   loads(loaderId, method) a document was asked for like that; again for each redirect
 *   hears                  is everything set up in this tab, and does the document that stands in it say what happens there?
 *   from                   loader id → "<ip> <port>" of the document that came with it (site.js `cameStraight`)
 *   page                   a number for the page that stands in this tab: another one has another number
 *   holds                  → promise: the password field of the form that was sent last still stands in its document, in sight or not
 *   after                  `sending`: { since, page, origin }. What came of a form that page `page` of the website `origin` has sent since then → { open, answers, bad, refused, led }
 *     open                   something it has sent is still on its way, or the page it leads to
 *     answers                the statuses of what it has sent (a question that is no GET; to its own website, if there is one), redirects included. Empty: nothing was sent, or nobody has answered
 *     bad                    one of them, or the page it led to, was answered with 400 or more
 *     refused                there is no answer but such ones, and one said "not allowed"
 *     led                    somebody has led the tab to another page: from outside, by a link or by a search. Nobody knows what would have come
 *   stop()                 → promise: no page has a listener any more, nor anything one has kept. What comes in after the call is dropped
 */
export function listenTo(s, { said, left, loads = () => {} }) {
  const line = s.cdp, name = `cbase-person-${++worlds}`; // a new one each time: a world once stopped stays deaf
  const tabs = new Map(), from = Object.create(null);
  let over = false;

  async function hear(targetId, tab, frameId) {
    const { executionContextId: contextId } = await line.send("Page.createIsolatedWorld", { frameId, worldName: name }, tab.sessionId);
    if (over || tab.frames.get(frameId) === contextId || tab.frames.size >= FRAMES_MAX) return;
    tab.frames.set(frameId, contextId);
    const ask = (expression) => line.send("Runtime.evaluate", { expression, contextId, awaitPromise: true, returnByValue: true, silent: true }, tab.sessionId);
    await ask(LISTEN);
    tab.listens.add(contextId);
    while (!over && tab.frames.get(frameId) === contextId) {
      const { result } = await ask("cbaseNext()");
      if (!Array.isArray(result?.value)) return;
      for (const m of result.value) if (!over) said({ targetId, sessionId: tab.sessionId, frameId, contextId }, m);
    }
  }
  const frame = (targetId, tab, frameId) => void hear(targetId, tab, frameId).catch(() => { /* the document has gone meanwhile, the next one is asked anew */ });

  async function open(t) {
    if (tabs.has(t.targetId)) return;
    // `heard` counts what is heard: a question right after an answer comes in the same millisecond.
    const tab = { sessionId: "", ready: false, frames: new Map(), listens: new Set(), page: 0, top: "", asked: [], heard: 0, meant: "", ledAt: 0 };
    tabs.set(t.targetId, tab);
    tab.sessionId = await tabSession(s, t);
    if (over) return;
    // Nothing is kept for later, and the bodies stay where they are: one may be the form with the password.
    await line.send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1 }, tab.sessionId);
    const walk = ({ frame: f, childFrames = [] }) => { frame(t.targetId, tab, f.id); childFrames.forEach(walk); };
    const { frameTree } = await line.send("Page.getFrameTree", {}, tab.sessionId);
    tab.top = frameTree.frame.id;
    walk(frameTree);
    tab.ready = true;
  }
  const openAll = () => { for (const t of [...s.tabs.values()]) void open(t).catch(() => { tabs.delete(t.targetId); }); };

  const off = line.onEvent(({ method, params: p, sessionId }) => {
    if (!sessionId) {
      if (method === "Target.targetCreated") openAll();
      if (method === "Target.targetDestroyed" && tabs.delete(p.targetId)) left(p.targetId, true);
      return;
    }
    const [targetId, tab] = [...tabs].find(([, t]) => t.sessionId === sessionId) || [];
    if (!tab) return;
    const now = Date.now(), n = tab.heard += 1, known = p.requestId ? tab.asked.findLast((q) => q.id === p.requestId) : null;
    switch (method) {
      // A page says so before it goes elsewhere. Whoever leads it away from outside does not.
      case "Page.frameRequestedNavigation": if (p.frameId === tab.top && (p.disposition ?? "currentTab") === "currentTab") tab.meant = p.reason; break;
      case "Page.navigatedWithinDocument": if (p.frameId === tab.top) tab.meant = ""; break;
      case "Page.frameNavigated":
        tab.listens.delete(tab.frames.get(p.frame.id)); // the number comes again in another process
        tab.frames.delete(p.frame.id);
        if (!p.frame.parentId) {
          const its = tab.asked.find((q) => q.doc && q.loaderId === p.frame.loaderId);
          tab.top = p.frame.id;
          tab.page += 1;
          if (its ? its.led : true) tab.ledAt = now;
          for (const q of tab.asked) if (q.loaderId !== p.frame.loaderId) q.done = true; // nobody hears of the old page's any more
          left(targetId, false);
        }
        frame(targetId, tab, p.frame.id);
        break;
      case "Page.frameDetached": tab.frames.delete(p.frameId); break;
      case "Network.requestWillBeSent": {
        const { type, request, redirectResponse } = p, get = ["GET", "HEAD", "OPTIONS"].includes(request.method), doc = type === "Document", top = doc && p.frameId === tab.top;
        if (doc) loads(p.loaderId, request.method);
        if (known) { if (redirectResponse) known.statuses.push(redirectResponse.status); break; }
        if (!top && (get || !["Document", "XHR", "Fetch"].includes(type))) break;
        tab.asked.push({ id: p.requestId, at: now, n, page: tab.page, loaderId: p.loaderId, doc, top, get, origin: originOf(request.url), statuses: [], answered: null, done: false, led: top && ["", "anchorClick", "formSubmissionGet"].includes(tab.meant) });
        if (top) tab.meant = "";
        if (tab.asked.length > ASKED_MAX) tab.asked.shift();
        break;
      }
      case "Network.responseReceived":
        if (p.type === "Document" && !p.response.fromServiceWorker) from[p.loaderId] = `${p.response.remoteIPAddress || ""} ${p.response.remotePort ?? ""}`;
        if (known) { known.statuses.push(p.response.status); known.answered ||= { n, at: now }; }
        break;
      case "Network.loadingFinished": case "Network.loadingFailed": if (known) known.done = true; break;
      default:
    }
  });
  openAll();

  return {
    from,
    hears(targetId) { const tab = tabs.get(targetId); return tab?.ready === true && tab.listens.has(tab.frames.get(tab.top)); },
    page: (targetId) => tabs.get(targetId)?.page ?? -1,
    async holds(targetId) {
      const tab = tabs.get(targetId), one = (contextId) => line.send("Runtime.evaluate", { expression: "globalThis.cbaseHolds?.()", contextId, returnByValue: true, silent: true }, tab.sessionId).catch(() => null); // that document has gone
      return (await Promise.all([...(tab?.frames.values() ?? [])].map(one))).some((r) => r?.result?.value === true);
    },
    after(targetId, { since, page, origin }) {
      const tab = tabs.get(targetId), all = (tab?.asked ?? []).filter((q) => q.at >= since), sent = all.filter((q) => !q.get && q.page === page), own = sent.filter((q) => sameWebsite(q.origin, origin));
      const these = own.length ? own : sent, answers = these.flatMap((q) => q.statuses), went = all.filter((q) => q.top && !q.led).flatMap((q) => q.statuses);
      const first = these.map((q) => q.answered).filter(Boolean).sort((a, b) => a.n - b.n)[0], late = first && Date.now() > first.at + NEWS_MS;
      return {
        open: all.some((q) => !q.done && (q.top || !late || q.n < first.n)), answers, bad: [...answers, ...went].some((n) => n >= 400),
        refused: answers.some((n) => n === 401 || n === 403) && answers.every((n) => n >= 400), led: (tab?.ledAt ?? 0) >= since,
      };
    },
    stop() {
      over = true;
      off();
      // In this very step, before anything else goes out on the line: whoever takes the browser now comes after it.
      return Promise.allSettled([...tabs.values()].filter((t) => t.sessionId).flatMap((t) => [
        ...[...t.frames.values()].map((contextId) => line.send("Runtime.evaluate", { expression: "globalThis.cbaseStop?.()", contextId, silent: true }, t.sessionId)),
        line.send("Network.disable", {}, t.sessionId)]));
    },
  };
}
