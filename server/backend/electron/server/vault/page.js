// One tab of a browser, looked at over the debugging protocol: which document stands in it, from which website, over which connection, and
// where in it the sign-in form is. Everything is measured by the browser or in a world of its own in the page (field-detector.js
// `inPage`); nothing is asked of the page's scripts. The answers are facts and statuses, never an error text of the page or the protocol.
//
// `line` is whoever may speak to the browser: `{ send(method, params, sessionId), onEvent(handler) }`. While a password is typed that is the
// line of the lock (../browsers.js lockBrowser), the only one there is then. A plain look (`measureTab`) goes over B's own line, without
// a lock, and changes nothing: it does not scroll. What it says is for the person to decide on; fill.js never types on the strength
// of it, it loads the page anew and measures again.
//
// WHAT COUNTS AS THE PLACE OF A FORM. The origin of its frame and of every frame around it, each read inside that frame (`self.origin`: a
// sandboxed frame has none, an empty one that of its parent) and held against the address the browser reports. A frame of another website
// around it, or it in one, is `foreign_frame`. The frames in between must be visible, too, at the place of the field.
import crypto from "node:crypto";
import { WORDS, CHALLENGE, chooseForm, chooseNew, inPage, openQuestion, sentWith } from "./field-detector.js";
import { cameStraight, mayBeSentTo, originOf, refusedPlace, sameWebsite } from "./site.js";

const WORLD = "cbase-sign-in";
const FRAMES_MAX = 60;
const ELEMENTS_MAX = 400; // per frame
const PATIENCE_MS = 3_000; // a request that hangs longer than this is one that waits for news, not one the page is built from
const BUILT_MS = 6_000; // so long after it was put in its place a document counts as built also without its load event: a picture that never comes keeps that one back
const FRAME_MS = 1_500; // what a frame of another process may take to answer a question
const BUILDS = new Set(["Document", "Script", "Stylesheet", "XHR", "Fetch"]);
const FIELD_TYPES = new Set(["", "text", "email", "tel", "number", "url", "password", "checkbox", "submit", "image", "button"]);
const CODE_OF_THE_PAGE = `function (job, data, ...els) { return (${inPage})(job, data, ...els); }`;

const attrOf = (node, name) => { const all = node.attributes || []; for (let i = 0; i < all.length; i += 2) if (all[i] === name) return all[i + 1]; return null; };
// The elements worth a question, by what stands in the document's own source.
function wanted(node) {
  switch (node.nodeName) {
    case "INPUT": {
      const type = (attrOf(node, "type") || "").toLowerCase();
      if (type === "hidden") return /-response$/.test(attrOf(node, "name") || "");
      return FIELD_TYPES.has(type) || !/^(file|range|color|date|datetime-local|month|time|week|reset|search)$/.test(type);
    }
    case "TEXTAREA": return /-response$/.test(attrOf(node, "name") || "");
    case "BUTTON": case "IFRAME": return true;
    default: return attrOf(node, "role") === "button";
  }
}

// Which question a request asks, by a hash (the body may be the form with the password). A poll carries a new time in its query each time, so that does not count.
const whatOf = ({ type, request: { method, url, postData = "" } }) => crypto.createHash("sha256").update(`${method} ${type === "XHR" || type === "Fetch" ? url.split("?")[0] : url} ${postData}`).digest("base64");

// A line keeps every handler it was given for good; so it gets one of ours, and that one knows who is listening.
const listeners = new WeakMap();
function hear(line, handler) {
  if (!listeners.has(line)) {
    const all = new Set();
    listeners.set(line, all);
    line.onEvent((m) => { for (const h of [...all]) h(m); });
  }
  listeners.get(line).add(handler);
  return () => listeners.get(line).delete(handler);
}

/**
 * Attach to a tab → its page. `watch`: follow what it loads (for the holder of a lock); a plain look leaves the page's domains alone.
 *   scan({ hit })   the forms as they are now: see below
 *   stands(from)    → does a complete document stand there, from its server and over a good connection? Then it counts as seen although nobody saw it coming: for a
 *                   page that is not loaded anew. `from`: loader id → the other end of the connection, where somebody has noted it
 *   ask(place, job, data, nodes)   `inPage` in the frame `place` ({ frameId, sessionId }) with elements by their backend id
 *   documents       loader id → { url, status, method, secure, worker, from } of every document it saw arriving. `from`: the address and port at
 *                   the other end of the connection
 *   settled()       has the document loaded, and its scripts and their requests come to an end?
 *   expectsCode     is a script, a style sheet or a frame of the website on its way from a host that has not answered in this document yet? Nobody knows
 *                   over what connection it will come, and it could read what stands in the fields
 *   loadedAt, placedAt, movedAt   when that was, when the document was put in its place, when the network last did something; ms
 *   again(id)       is this request one the page keeps making?
 *   insecure        has any part of what stands there come over a connection somebody in between could have written into?
 *   on(handler)     the protocol's events of this page, those of its frames and workers included
 *   detach()
 */
export async function openTab(line, targetId, { watch = false } = {}) {
  const sessions = new Set();
  const handlers = new Set();
  const documents = new Map();
  const flying = new Map(); // request id → since when; what the page is still being built from
  const code = new Map(), heard = new Set(); // request id → who is to answer with code, and for which frame; the origins that have answered, over a clean connection
  const watched = { url: "", insecure: false, loadedAt: 0, placedAt: 0, movedAt: 0 };
  // What a page asks again and again in the same words (is there news?) never ends: from the third time on it is no sign that it is still being built.
  const asks = new Map(), repeated = new Set(); // by `whatOf`; the ids of those
  const workers = new Map(); // session of a worker → that of the page or frame it belongs to
  let security = null, over = false, asked = 0;
  const documentRequests = new Map(); // request id → method; of a redirect the last one counts

  const deaf = hear(line, (m) => {
    if (over || !m.sessionId || !sessions.has(m.sessionId)) return;
    const p = m.params || {};
    if (m.method === "Target.attachedToTarget" && p.targetInfo?.type === "iframe") { sessions.add(p.sessionId); void prepare(p.sessionId); goOn(p); }
    if (m.method === "Target.attachedToTarget" && p.targetInfo?.type === "worker") { sessions.add(p.sessionId); workers.set(p.sessionId, m.sessionId); void line.send("Network.enable", {}, p.sessionId).catch(() => {}); goOn(p); }
    if (m.method === "Target.detachedFromTarget") { sessions.delete(p.sessionId); workers.delete(p.sessionId); }
    if (m.method === "Security.visibleSecurityStateChanged" && m.sessionId === main) security = p.visibleSecurityState;
    if (m.method === "Page.frameNavigated" && m.sessionId === main && !p.frame.parentId) {
      Object.assign(watched, { url: p.frame.url, insecure: false, loadedAt: 0, placedAt: Date.now(), movedAt: Date.now() });
      asks.clear(); repeated.clear(); heard.clear(); code.clear();
      heard.add(originOf(p.frame.url));
      for (const [id, q] of flying) if (q.loaderId !== p.frame.loaderId) flying.delete(id); // nobody hears of the old page's any more
    }
    if (m.method === "Page.frameNavigated") code.delete(p.frame.loaderId); // that document is there
    if (m.method === "Page.frameDetached" && p.reason !== "swap") for (const [id, c] of code) if (c.frameId === p.frameId) code.delete(id);
    if (m.method === "Page.loadEventFired" && m.sessionId === main) watched.loadedAt = Date.now();
    if (m.method === "Network.requestWillBeSent") {
      const what = whatOf(p), from = originOf(p.request.url);
      // Side by side, the same address with other queries is no poll.
      if (![...flying].some(([id, q]) => id !== p.requestId && q.what === what)) asks.set(what, (asks.get(what) || 0) + 1);
      if (asks.get(what) > 2) repeated.add(p.requestId);
      // Every step of a redirect counts, not only the last one: whoever answers with one decides where the script comes from.
      if (p.redirectResponse && open(p.redirectResponse) && !own(p)) watched.insecure = true;
      // What runs in the page itself or in a frame that can reach it; an advertisement's own is no matter.
      const ofTheWebsite = (url) => sameWebsite(originOf(url), originOf(watched.url));
      if (from && !workers.has(m.sessionId) && !own(p) && (p.type === "Document" ? ofTheWebsite(p.request.url) : ["Script", "Stylesheet"].includes(p.type) && ofTheWebsite(p.documentURL))) code.set(p.requestId, { from, frameId: p.frameId });
    }
    if (m.method === "Network.requestWillBeSent" && BUILDS.has(p.type) && !repeated.has(p.requestId)) { flying.set(p.requestId, { at: Date.now(), loaderId: p.loaderId, what: whatOf(p) }); watched.movedAt = Date.now(); }
    if ((m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed") && flying.delete(p.requestId)) watched.movedAt = Date.now();
    if (m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed") code.delete(p.requestId);
    if (m.method === "Network.responseReceived") {
      if (!open(p.response)) heard.add(originOf(p.response.url));
      else if (!own(p)) watched.insecure = true;
    }
    if (m.method === "Network.requestWillBeSent" && p.type === "Document") documentRequests.set(p.requestId, p.request.method);
    if (m.method === "Network.responseReceived" && p.type === "Document") {
      documents.set(p.loaderId, { url: p.response.url, status: p.response.status, secure: p.response.securityState === "secure", worker: Boolean(p.response.fromServiceWorker),
        from: `${p.response.remoteIPAddress || ""} ${p.response.remotePort ?? ""}`, method: documentRequests.get(p.requestId) || "" });
    }
    for (const h of handlers) h(m);
  });
  const own = (p) => p.type === "Document" && p.frameId === targetId; // the page itself: `documents` says how that one came
  const send = (method, params = {}, sessionId = main) => line.send(method, params, sessionId);
  // Who follows the page has a new frame or worker wait until it is listened to: a quick one would have sent its request unheard.
  const goOn = ({ sessionId, waitingForDebugger }) => { if (waitingForDebugger) void line.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {}); };
  // Frames of other processes get a session of their own, each with the frames in it.
  async function prepare(sessionId) {
    await Promise.all([...(watch ? [line.send("Page.enable", {}, sessionId), line.send("Network.enable", {}, sessionId)] : []),
      line.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: watch, flatten: true, filter: [{ type: "iframe" }, ...(watch ? [{ type: "worker" }] : [])] }, sessionId)].map((x) => x.catch(() => {})));
  }
  const { sessionId: main } = await line.send("Target.attachToTarget", { targetId, flatten: true });
  sessions.add(main);
  await prepare(main);
  await send("Security.enable").catch(() => {});

  async function ask({ frameId, sessionId }, job, data = {}, nodes = []) {
    const objectGroup = `${WORLD}-${++asked}`; // of this question alone: frames of one session are asked side by side, and each clears up after itself
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId, worldName: WORLD }, sessionId);
    const objects = await Promise.all(nodes.map((backendNodeId) => send("DOM.resolveNode", { backendNodeId, executionContextId, objectGroup }, sessionId)));
    const r = await send("Runtime.callFunctionOn", {
      functionDeclaration: CODE_OF_THE_PAGE, executionContextId, returnByValue: true, objectGroup, silent: true,
      arguments: [{ value: job }, { value: data }, ...objects.map(({ object }) => ({ objectId: object.objectId }))],
    }, sessionId);
    void send("Runtime.releaseObjectGroup", { objectGroup }, sessionId).catch(() => {});
    if (r.exceptionDetails) throw new Error(`the page could not be asked: ${job}`); // without the text of the exception
    return r.result.value;
  }

  // A question to a frame of another process has a time of its own, or one that hangs would keep the whole page from being read; and until it has answered
  // it is asked nothing more. It then has no facts, so no form is seen in it.
  const owes = new Map(); // session → how many answers it owes
  async function inTime(sessionId, question) {
    if (sessionId === main) return question();
    if (owes.has(sessionId)) throw new Error("it still owes an answer");
    const answer = question();
    let timer = null;
    const late = new Promise((_, no) => {
      timer = setTimeout(() => {
        owes.set(sessionId, (owes.get(sessionId) || 0) + 1);
        const settle = () => { const n = owes.get(sessionId) - 1; if (n > 0) owes.set(sessionId, n); else owes.delete(sessionId); };
        answer.then(settle, settle);
        no(new Error("no answer in time"));
      }, FRAME_MS);
    });
    try { return await Promise.race([answer, late]); } finally { clearTimeout(timer); }
  }

  /** Every frame with its place, and the elements in it. */
  async function frames() {
    const all = new Map();
    await Promise.all([...sessions].filter((id) => !workers.has(id)).map(async (sessionId) => {
      try { await inTime(sessionId, async () => {
        const { frameTree } = await send("Page.getFrameTree", {}, sessionId);
        const walk = ({ frame, childFrames = [] }) => {
          all.set(frame.id, { frameId: frame.id, sessionId, parentId: frame.parentId || null, url: frame.url + (frame.urlFragment || ""), loaderId: frame.loaderId, nodes: [] });
          for (const c of childFrames) walk(c);
        };
        walk(frameTree);
        // The flat list, not the tree: from some 140 elements inside each other on Chromium cannot send that one (measured).
        await send("DOM.enable", {}, sessionId); // it asks for that
        const { nodes } = await send("DOM.getFlattenedDocument", { depth: -1, pierce: true }, sessionId);
        const places = placesOf(nodes, frameTree.frame.id);
        for (const node of nodes) {
          const place = places.get(node.nodeId);
          if (place && all.has(place.frameId) && wanted(node)) all.get(place.frameId).nodes.push({ id: node.backendNodeId, name: node.nodeName, frameId: node.nodeName === "IFRAME" ? node.frameId : undefined, above: place.up });
        }
        await send("DOM.disable", {}, sessionId);
      }); } catch { if (sessionId === main) throw new Error("the page could not be read"); /* a frame that has just gone */ }
    }));
    return all;
  }

  // Does a script take the form over? A listener for `submit` on it or above it, or for a click on the button itself. One for clicks further out
  // says nothing: half of all pages have one, for their menus and their counting. Read from the debugger; no code of the page runs for it.
  async function scripted(place, node, button) {
    const path = [];
    for (let n = node.above; n; n = n.up) path.push(n.id);
    const { object } = await send("DOM.resolveNode", { backendNodeId: node.id, objectGroup: WORLD }, place.sessionId);
    const listeners = async (what, below = {}) => {
      const { result } = await send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: `function () { return ${what}; }`, objectGroup: WORLD, silent: true }, place.sessionId);
      return { id: result.objectId, all: (await send("DOMDebugger.getEventListeners", { objectId: result.objectId, ...below }, place.sessionId)).listeners };
    };
    const [page, win] = await Promise.all([listeners("this.ownerDocument", { depth: -1, pierce: true }), listeners("this.ownerDocument.defaultView")]);
    path.push((await send("DOM.describeNode", { objectId: page.id }, place.sessionId)).node.backendNodeId);
    return [...page.all.filter((l) => path.includes(l.backendNodeId)), ...win.all].some((l) => l.type === "submit") || page.all.some((l) => l.type === "click" && l.backendNodeId === button?.id);
  }

  /**
   * The sign-in form of the page as it is now →
   *   { url, topOrigin, loaderId, captcha, asks, top, frame(id), status }    status: `no_form`, `ambiguous`, `unsupported`, `foreign_frame`, `captcha`
   *   { …, form: { kind, fields, … }, place, origin, nodes, fact, action, formAction }   the one form: `nodes` its elements, `fact` what is known of
   *       its fields, `action` where its button sends it, `formAction` where the form itself would
   * `hit`: scrolls to the fields and asks what lies on top. `captcha`: a question for a person can be seen and is not answered.
   * `asks`: does the page want something: "", "any", "more" or "must" (field-detector.js `openQuestion`). `covered`: with `no_form`, there is
   * one, and something lies over it. `after`: the password has just been sent. `pick(facts, nodes, frameId)`: which form counts, instead of `chooseForm`.
   */
  async function scan({ hit = false, after = false, pick = (facts) => chooseForm(facts, { after }) } = {}) {
    const all = await frames();
    const top = [...all.values()].find((f) => f.sessionId === main && !f.parentId);
    if (!top) throw new Error("the page could not be read");
    await Promise.all([...all.values()].slice(0, FRAMES_MAX).map(async (f) => {
      f.nodes.sort((a, b) => (a.name === "BUTTON") - (b.name === "BUTTON")); // stable: fields first when there are too many
      f.nodes.length = Math.min(f.nodes.length, ELEMENTS_MAX);
      try {
        const facts = await inTime(f.sessionId, () => ask(f, "read", { hit }, f.nodes.map((n) => n.id)));
        const listed = originOf(f.url);
        // What the frame is and what the browser says it shows must be one and the same; about: frames have the origin they inherit.
        f.origin = originOf(facts.origin) === facts.origin && (listed === null ? /^about:/.test(f.url) : listed === facts.origin) ? facts.origin : null;
        f.facts = facts;
      } catch { f.origin = null; }
    }));
    const around = (f) => { const list = []; for (let p = f.parentId; p; p = all.get(p)?.parentId) { list.push(all.get(p)?.origin ?? null); if (!all.has(p)) break; } return list; };
    const base = { url: top.url, topOrigin: top.origin, loaderId: top.loaderId, captcha: false, asks: "", covered: false, frames: all, top: { frameId: top.frameId, sessionId: top.sessionId }, frame: (id) => (all.has(id) ? { frameId: id, sessionId: all.get(id).sessionId } : null) };
    const found = [], reasons = new Set();
    for (const f of all.values()) {
      if (!f.facts) continue;
      const place = refusedPlace(f.origin, around(f));
      const chosen = pick(f.facts, f.nodes, f.frameId);
      if (place !== "foreign_frame" && challenge(f)) base.captcha = true;
      if (place !== "foreign_frame" && openQuestion(f.facts)) base.asks = ["must", "more", "any"].find((how) => [base.asks, openQuestion(f.facts)].includes(how)) || "";
      if (chosen.status === "no_form") { base.covered ||= Boolean(chosen.covered) && !place; continue; }
      if (place === "foreign_frame") { if (chosen.kind === "login" || chosen.kind === "code") reasons.add(place); continue; }
      if (place || chosen.status) { reasons.add(place || chosen.status); continue; }
      if (!(await frameSeen(all, f, chosen, hit))) continue;
      found.push({ f, chosen });
    }
    // A password decides over a code, a code over a first step — over all frames as within one.
    const best = ["login", "code", "username", "new"].map((k) => found.filter((x) => x.chosen.kind === k)).find((l) => l.length) || [];
    if (best.length !== 1) return { ...base, status: best.length ? "ambiguous" : ["ambiguous", "captcha", "unsupported", "foreign_frame"].find((s) => reasons.has(s)) || "no_form" };
    const [{ f, chosen }] = best;
    const main1 = chosen.password ?? chosen.code[0] ?? chosen.username;
    const node = (i) => (i === null ? null : f.nodes[i].id);
    const sent = sentWith(f.facts, chosen);
    if (sent) {
      const takesOver = async () => scripted(f, f.nodes[main1], chosen.button === null ? null : f.nodes[chosen.button]).catch(() => false);
      // Into the address a password must never go; without a method only a script keeps it out of there. And never to another website.
      const refused = sent.method === "get" || sent.elsewhere || (sent.method === null || sent.method === "dialog" ? !(await takesOver()) : false) || !mayBeSentTo(f.origin, sent.action)
        || (chosen.waits && !(await takesOver())); // nothing would show the password field: the form would be sent without it
      if (refused) return { ...base, status: "unsupported" };
    }
    return {
      ...base, origin: f.origin, form: chosen, place: { frameId: f.frameId, sessionId: f.sessionId, loaderId: f.loaderId, url: f.url, href: f.facts.href }, action: sent?.action ?? null, formAction: chosen.form === null ? null : f.facts.forms[chosen.form].action,
      nodes: { username: node(chosen.username), password: node(chosen.password), repeat: node(chosen.repeat ?? null), code: chosen.code.map(node), button: node(chosen.button), last: node(main1) },
      fact: { username: f.facts.fields[chosen.username], password: f.facts.fields[chosen.password], code: chosen.code.map((i) => f.facts.fields[i]) },
    };
  }
  // The field must be visible through every frame around it.
  async function frameSeen(all, f, chosen, hit) {
    const field = chosen.password ?? chosen.code[0] ?? chosen.username;
    if (!f.parentId) return true;
    let at = hit ? await ask(f, "at", {}, [f.nodes[field].id]).catch(() => null) : f.facts.fields[field].at;
    for (let inner = f; inner.parentId; inner = all.get(inner.parentId)) {
      const outer = all.get(inner.parentId);
      const frame = outer?.nodes.find((n) => n.frameId === inner.frameId);
      if (!frame || (await ask(outer, "seen", { at, hit }, [frame.id]).catch(() => "gone"))) return false;
      at = null; // further out the frame itself counts
    }
    return true;
  }
  function challenge(f) {
    const asks = f.facts.fields.some((x) => x.kind === "frame" && !x.hidden && CHALLENGE.test(x.src) && !/[?&]size=invisible/.test(x.src));
    const answers = f.facts.fields.filter((x) => x.hidden === "hidden" && /-response$/.test(x.words || ""));
    return asks && !(answers.length && answers.every((x) => x.filled));
  }

  return {
    targetId, sessionId: main, send, scan, ask, documents,
    on: (h) => { handlers.add(h); return () => handlers.delete(h); },
    get security() { return security; },
    get insecure() { return watched.insecure || (/^https:/.test(watched.url) && /^insecure/.test(security?.securityState || "")); },
    get loadedAt() { return watched.loadedAt; },
    get placedAt() { return watched.placedAt; },
    get movedAt() { return watched.movedAt; },
    settled: () => (watched.loadedAt > 0 || (watched.placedAt > 0 && Date.now() - watched.placedAt > BUILT_MS)) && ![...flying.values()].some((q) => Date.now() - q.at < PATIENCE_MS),
    /** Is something the page asked for, for the first time, still to come, however long it takes? */
    get waits() { return flying.size > 0; },
    get expectsCode() { return [...code.values()].some(({ from }) => !heard.has(from)); },
    again: (requestId) => repeated.has(requestId),
    async stands(from = {}) {
      for (const until = Date.now() + PATIENCE_MS; !security; await new Promise((r) => { setTimeout(r, 20); })) if (Date.now() > until) return false;
      const { frameTree } = await send("Page.getFrameTree"), url = frameTree.frame.url;
      const { ready, worker } = await ask({ frameId: frameTree.frame.id, sessionId: main }, "read");
      if (!ready || worker !== false) return false;
      const walk = ({ frame, childFrames = [] }) => {
        if (!documents.has(frame.loaderId)) documents.set(frame.loaderId, { url: frame.url, status: 0, method: "", worker: false, from: from[frame.loaderId] || "", secure: security.securityState === "secure" });
        childFrames.forEach(walk);
      };
      walk(frameTree);
      Object.assign(watched, { url, loadedAt: Date.now(), placedAt: Date.now(), movedAt: Date.now() });
      heard.add(originOf(url));
      return true;
    },
    /** The session of the page or frame a worker belongs to. */
    ownerOf: (sessionId) => workers.get(sessionId) || null,
    /** What the page says in plain sight; `null` while it cannot be read. `start`: the address of the sign-in, to which only somebody is led who is not in. */
    text: async (place, start = "") => ask(place, "text", { ...WAYS, start }).catch(() => null),
    top: async () => { const { frameTree } = await send("Page.getFrameTree"); return { frameId: frameTree.frame.id, sessionId: main, loaderId: frameTree.frame.loaderId, url: frameTree.frame.url + (frameTree.frame.urlFragment || "") }; },
    detach: async () => { over = true; deaf(); await line.send("Target.detachFromTarget", { sessionId: main }).catch(() => {}); },
  };
}
const SIGN_OUT = "\\blog.?(me )?out|\\bsign.?(me )?out|\\blog.?off|\\babmelden|\\bauslogg|d\u00e9connexion|d\u00e9connecter|cerrar sesi|\\besci\\b|disconnetti|uitlog|afmeld|terminar sess|\\bsair\\b|wyloguj|logga ut|logg ut|log ud";
// A place is a word of its own in the address: `/users/sign_out`, `/wp-login.php?action=logout`, not `/help/how-to-logout`. A form that leaves a newsletter is none, nor
// is what leaves this attempt ("Cancel", "Not you?").
const place = (words) => `(^|[/?&=#;])(${words})(\\.[a-z]{2,5})?($|[/?&=#;])`;
const WAYS = Object.freeze({
  signOut: SIGN_OUT,
  place: place("log[-_]?(me[-_]?)?(out|off)|sign[-_]?(out|off)|abmelden|ausloggen|d(e|%c3%a9)connexion|cerrar[-_]?sesion|uitloggen|afmelden|wyloguj|logga[-_]?ut|logg?[-_]?u[td]"),
  // Nor is one that ends somebody's session somewhere else.
  never: `${WORDS.newsletter}|cancel|abbrechen|annul|not you\\b|(another|different|other) (account|user)|anderes konto|(other|another|all|every) (device|session|computer|browser|place)|everywhere|elsewhere|\\bthere\\b|(ander|alle)\\w* (ger(ae|\u00e4)t|sitzung|browser)|(ue|\u00fc)berall|\\bdort\\b|autres? (appareil|session)|otr[oa]s? (dispositivo|sesi)`,
  // The whole of what it says is the way in: "Sign-in & security" is a page of the inside, "Create account" may be a customer's.
  offer: `^((now|please|or|jetzt|hier|bitte|kostenlos) )?(log.?in|sign.?in|log.?on|sign.?on|sign.?up|register|registrieren|join|anmelden|anmeldung|einloggen|(se )?connecter|connexion|inscription|iniciar sesi\u00f3n|acceder|entrar|accedi|inloggen|aanmelden|logga in|forgot .*|passwort vergessen)( (now|here|free|jetzt|hier|us|(to|with|mit|or|/|oder) .{1,40}))?[^a-z&]*$`,
  entrance: place("log[-_]?(in|on)|sign[-_]?(in|on|up)|regist(er|ration|rieren)|anmeld(en|ung)|create[-_]?account|join"),
});
// Can somebody on the way have written this? Over https: is anything wrong with the certificate; over http, unless it came straight from this machine.
const open = ({ url, securityState, remoteIPAddress = "", remotePort = "" }) => (/^https:/.test(url) ? /^insecure/.test(securityState) : /^http:/.test(url) && !cameStraight(url, `${remoteIPAddress} ${remotePort}`));

/**
 * Where each node of a flat list stands → node id → { frameId, up }: its frame, and what is around it inside its document, from the inside out (`{ id, up }`,
 * by backend id). What is in a shadow root of the browser's own (the inside of a field) has no place. Shadow roots and the documents
 * of frames are not in the list themselves, only named by their host.
 */
function placesOf(nodes, topFrame) {
  const by = new Map(nodes.map((n) => [n.nodeId, n]));
  const roots = new Map(); // the id of a root → where it hangs
  for (const n of nodes) {
    for (const r of n.shadowRoots || []) roots.set(r.nodeId, r.shadowRootType === "user-agent" ? null : { host: n });
    if (n.contentDocument) roots.set(n.contentDocument.nodeId, { frameId: n.frameId });
  }
  // One step outwards: to the element around it, to the end of its document, or into the inside of a field.
  const outwards = (n) => {
    const root = roots.get(n.parentId), parent = root ? root.host : by.get(n.parentId);
    return root === null ? {} : parent ? { parent } : { frameId: root?.frameId || topFrame };
  };
  const known = new Map();
  for (const node of nodes) {
    const path = [];
    for (let n = node; n && !known.has(n.nodeId); n = outwards(n).parent) path.push(n);
    for (const n of path.reverse()) {
      const { parent, frameId } = outwards(n), around = parent && known.get(parent.nodeId);
      known.set(n.nodeId, frameId ? { frameId, up: null } : around ? { frameId: around.frameId, up: { id: parent.backendNodeId, up: around.up } } : null);
    }
  }
  return known;
}

/**
 * A page in a tab of its own that nobody sees: it is in no window, and the gate gives no client a session on it (browser-gate.js). For a look at
 * what an address shows now, with the cookies of the profile and from its server. NOTHING is ever typed there. → as `openTab`, with `close()`.
 */
export async function openAside(line) {
  const { targetId } = await line.send("Target.createTarget", { url: "about:blank", hidden: true });
  const close = () => line.send("Target.closeTarget", { targetId }).catch(() => {});
  try {
    const page = await openTab(line, targetId, { watch: true });
    page.on((m) => { if (m.method === "Page.javascriptDialogOpening") void page.send("Page.handleJavaScriptDialog", { accept: m.params.type === "beforeunload" }, m.sessionId).catch(() => {}); });
    await Promise.all([page.send("Network.setBypassServiceWorker", { bypass: true }), page.send("Network.setCacheDisabled", { cacheDisabled: true }),
      page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }), page.send("Emulation.setFocusEmulationEnabled", { enabled: true })]);
    return Object.assign(page, { close });
  } catch (e) { await close(); throw e; }
}

const QUIET_MS = 700;
/**
 * What the address of a sign-in shows to somebody who comes there anew: that is where the fill will type, not in the page the agent has built up.
 * → as `measureTab`, `{ code: "after_a_step" }` when there is no form without a click or a step before it, or null when `until` (a time) came first.
 */
export async function measureAnew(line, url, until) {
  const page = await openAside(line);
  const pause = () => new Promise((r) => { setTimeout(r, 100); });
  try {
    const go = await Promise.race([page.send("Page.navigate", { url }), (async () => { while (Date.now() < until) await pause(); })()]);
    if (!go?.loaderId || go.errorText) return null;
    for (let last = "", since = 0; Date.now() < until; await pause()) {
      const seen = await page.scan().catch(() => null);
      const key = seen ? seen.status || seen.form.kind : "";
      if (key !== last) { last = key; since = Date.now(); }
      if (!key || !page.settled() || Date.now() - Math.max(since, page.movedAt) < (seen.status ? QUIET_MS : 0)) continue;
      if (seen.status === "no_form" || seen.form?.kind === "code") return { code: "after_a_step" };
      if (seen.status || page.insecure) return { code: seen.status || "unsupported" };
      return { origin: seen.origin, topOrigin: seen.topOrigin, fields: seen.form.fields };
    }
    return null;
  } finally { await page.close(); }
}

/**
 * A plain look at a tab, for the card a person decides on → `{ url, origin, topOrigin, fields }` or `{ code }`. A connection over https the
 * browser has shown a warning for is `unsupported`; http is one to it everywhere but on the loopback, so there site.js alone says where (a project).
 */
export async function measureTab(line, targetId) {
  const page = await openTab(line, targetId);
  try {
    const seen = await page.scan();
    if (seen.status) return { code: seen.status, ...(seen.status === "no_form" && seen.covered ? { covered: true } : {}) };
    if (seen.topOrigin.startsWith("https:") && /^insecure/.test(page.security?.securityState || "")) return { code: "unsupported" };
    return { url: seen.url, origin: seen.origin, topOrigin: seen.topOrigin, fields: seen.form.fields };
  } finally { await page.detach(); }
}

// ── A field a person has stepped into (human.js) ─────────────────────────────────────────────────────────────────────────────
/** The form for a new password as `scan` wants it. `node`: the element that must be in it, null for whichever there is. */
export const pickNew = (node = null) => (facts, nodes) => {
  const at = node === null ? -1 : nodes.findIndex((n) => n.id === node), n = node !== null && at < 0 ? null : chooseNew(facts, at < 0 ? {} : { form: facts.fields[at].form });
  if (!n || (at >= 0 && ![n.fresh, n.repeat].includes(at))) return { status: "no_form" };
  return { kind: "new", fields: ["new-password"], username: n.username, password: n.fresh, repeat: n.repeat, code: [], button: n.button, form: n.form, min: n.min, max: n.max };
};

/**
 * Which field has the focus, and what is it? → null where it is none of a form, otherwise `{ kind: "login" | "code" | "new", url, origin, topOrigin, fields, limits, node, nodes, loaderId, key, rect,
 * docs, born, worker, ready, secure }`. `node`: not the one with the focus but this one; "any": the form that is there. `scale`: of the picture of the browser; `offset`: what `viewOf` made of the last click.
 *   key      the same form in the same document
 *   rect     its place in the window of the browser, in CSS pixels; null while it is not in sight. `above`: how much of the window Chrome draws itself, above the page
 *   docs     the documents it stands in, from the inside out: `{ loaderId, url }`; `born`: when the oldest of them was asked for; `worker`: whether a service worker answers for one
 *   secure   what the browser says of the connection of the page
 * It changes nothing in the page and does not scroll.
 */
export async function measureField(line, targetId, { node = null, scale = 1, offset = null } = {}) {
  const page = await openTab(line, targetId);
  try {
    let seen = await page.scan();
    const all = [...seen.frames.values()].filter((f) => f.facts && f.origin);
    const where = (f) => (node === "any" ? -1 : f.facts.fields.findIndex((x, i) => x.kind === "input" && !x.hidden && (node === null ? x.focus : f.nodes[i].id === node)));
    const frame = node === "any" ? null : all.find((f) => where(f) >= 0), at = frame ? where(frame) : -1;
    if (node !== "any" && !frame) return null;
    const its = (s) => !s.status && (node === "any" || (s.place.frameId === frame.frameId && [s.nodes.username, s.nodes.password, s.nodes.repeat, ...s.nodes.code].includes(frame.nodes[at].id)));
    if (!its(seen)) seen = await page.scan({ pick: node === "any" ? pickNew() : (facts, nodes, id) => (id === frame.frameId ? pickNew(frame.nodes[at].id)(facts, nodes) : { status: "no_form" }) });
    if (!its(seen)) return null;
    const chain = [];
    for (let f = seen.frames.get(seen.place.frameId); f; f = seen.frames.get(f.parentId)) chain.push(f);
    const { nodes, form } = seen, field = node === "any" ? nodes.last : frame.nodes[at].id, limits = form.kind === "new" && (form.min !== null || form.max !== null) ? { min: form.min ?? 1, max: form.max ?? Infinity } : null;
    const box = chain[0].facts.fields[chain[0].nodes.findIndex((n) => n.id === field)].box;
    return {
      kind: form.kind === "username" ? "login" : form.kind, url: seen.url, origin: seen.origin, topOrigin: seen.topOrigin, fields: form.fields, limits, node: field, nodes, loaderId: seen.loaderId,
      key: [seen.loaderId, seen.place.frameId, seen.place.loaderId, form.kind, nodes.username, nodes.password, nodes.repeat, ...nodes.code].join(" "),
      ...placeOf(chain, box, { scale, offset }), docs: chain.map(({ loaderId, url }) => ({ loaderId, url })), born: Math.min(...chain.map((f) => f.facts?.born ?? 0)), worker: chain.some((f) => f.facts?.worker !== false),
      ready: chain.every((f) => f.facts?.ready), secure: page.security?.securityState === "secure",
    };
  } finally { await page.detach(); }
}
/**
 * What a page shows after a form was sent (save-offer.js) → `{ origin, status, kind, covered, fresh, lines, loud, heads, signOut }`: `origin` of the page, `status` and `kind` as `scan` says, `fresh`:
 * there is a form for a new password; the others: what it says in plain sight (`inPage` "text"). While a website checks, many a page switches its fields off: such a form is there.
 */
export async function shownNow(line, targetId) {
  const page = await openTab(line, targetId);
  try {
    const on = (facts) => ({ ...facts, fields: facts.fields.map((f) => ({ ...f, off: false })) });
    const seen = await page.scan({ pick: (facts) => chooseForm(on(facts)) }), fresh = !(await page.scan({ pick: (facts, nodes) => pickNew()(on(facts), nodes) })).status, text = await page.text(seen.top);
    if (!text) throw new Error("the page could not be read");
    return { origin: seen.topOrigin, status: seen.status || "", kind: seen.form?.kind || "", covered: seen.covered, fresh, lines: text.lines, loud: text.loud, heads: text.heads, signOut: text.signOut };
  } finally { await page.detach(); }
}
// From the frame of the field outwards: each frame lies somewhere in the one around it, and the page in the window, below what Chrome draws itself.
function placeOf(chain, box, { scale, offset }) {
  const { view } = chain.at(-1).facts, zoom = view.dpr / scale, at = offset?.of === viewKey(view) ? offset : { x: 0, y: Math.max(0, view.oh - view.ih * zoom) };
  const above = at.y, round = (n) => Math.round(n * 10) / 10;
  let { x, y } = box;
  for (const [i, f] of chain.entries()) {
    const { iw, ih } = f.facts.view, mx = x + box.w / 2, my = y + box.h / 2;
    if (mx < 0 || my < 0 || mx > iw || my > ih) return { rect: null, above };
    const outer = chain[i + 1];
    if (!outer) break;
    const around = outer.facts?.fields[outer.nodes.findIndex((n) => n.frameId === f.frameId)]?.box;
    if (!around) return { rect: null, above };
    x += around.x;
    y += around.y;
  }
  return { rect: { x: round(at.x + x * zoom), y: round(at.y + y * zoom), w: round(box.w * zoom), h: round(box.h * zoom) }, above };
}
const viewKey = (view) => Object.values(view).join(" ");
/** Where the page lies in the window, from a click: Chromium says where it was, in the page and on the screen, whose corner is the window's. It holds while the page keeps its size (`of`). */
export async function viewOf(line, { targetId, sessionId, contextId }, click, scale) {
  const r = await line.send("Runtime.evaluate", { contextId, returnByValue: true, expression: "({ iw: innerWidth, ih: innerHeight, ow: outerWidth, oh: outerHeight, dpr: devicePixelRatio })" }, sessionId);
  const view = r.result?.value, zoom = view ? view.dpr / scale : 1;
  return view ? { targetId, of: viewKey(view), x: click.sx - click.x * zoom, y: click.sy - click.y * zoom } : null;
}
