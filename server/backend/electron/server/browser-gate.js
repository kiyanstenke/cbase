// The gate in front of a streamed browser's debugging protocol (CDP). Chromium is started with `--remote-debugging-pipe`: it speaks
// the protocol over two descriptors that only this process holds, and no TCP port exists that every process on the loopback could
// use. This module holds the pipe. B itself speaks through `send`/`onEvent`; an agent's Playwright MCP (or any other client) comes
// as a WebSocket with a ticket (browser-tickets.js) and is let in with `accept`. The streams and the WebSocket come from outside.
//
// ONE PIPE, MANY CLIENTS. On the pipe there is one root connection; it is B's. Each client gets a browser session of its own
// (`Target.attachToBrowserTarget`), which it takes for its root: the gate adds that session id to messages without one and takes it
// off the answers and events, gives every request an id of the pipe, and knows for every session whose it is — a client that names a
// session of another one hears "not found", as from Chromium. Target ids and contexts pass unchanged: two clients see the same tabs,
// as over a port. Everything a client set up (init scripts, routes, emulation) ends when its session is detached (measured on
// Chromium 156 and Chrome 159); what is already in a loaded document does not.
//
// WHAT A CLIENT MAY SEND: positive lists by what the session is on (browser-gate-methods.js). The gate only knows the flat protocol, so
// messages inside messages (`Target.sendMessageToTarget`) are refused, and a client is attached only to targets of the types in
// ATTACHABLE: asked before the attaching, and set as the filter of its automatic one. `Browser.close` is answered here and ends only the
// client: the browser belongs to B.
//
// CHROME'S OWN PAGES. What is set in chrome://settings holds for the whole browser and stays, so a client has no session there: not by
// opening one (`readAddress`), not from the history, and not when a person opens the settings in a tab the client is attached to. Then the
// client's session is ended, and it gets a new one as soon as the tab shows a website again, if it attaches automatically (`leave`, `back`): for
// it the tab was closed and opened. A new tab of a person, which begins with Chrome's start page, it sees with the first website in it.
// Between Chromium changing the page and this process hearing of it lies a moment in which a message already on its way still arrives; what
// could be set in it the lock looks for (browser-lock-profile.js).
//
// ITS OWN TAB. A client takes the first tab it hears of for its own, and which one that is was chance. (Playwright's MCP server: the first one
// attached to if all are ready within 10 s, otherwise the first one that is ready.) So here one tab is first, named before the others, and what
// the others have to say waits until the client is done with it (`firstReady`): in a new connection of a client the cut ended, the tab it last
// did something in (`trail`), or a new empty one if that is gone; otherwise the first one Chromium names.
//
// THE CUT (`lock`). For the time a password stands in a page nobody else may be attached: the open JavaScript dialogs of every
// session are dismissed (a dialog that is open when its session is detached leaves the tab dead for good, measured), the sessions are
// detached, B's own page sessions too, and only Chromium's answers to that count as done. Clients that connect meanwhile wait in
// their socket until `unlock`. B's ordinary line is shut as well (`send` fails with the code LOCKED): only the `line` that `lock`
// returns speaks. Who calls it: browsers.js lockBrowser; what is over then and what not: devtools/BROWSER-LOCK.md.
//
// THE END. The browser is gone when its process OR its stream ends (`end`; behind a `docker exec` the stream can stay open for a
// moment longer): every open request fails, every client is closed. The way into the browser is always ended with it: a Chromium
// whose pipe closes ends by itself, but in its own time (Chrome 159: ten seconds and more) — whoever has the process ends that too.
//
// Guards: server/backend/test/browser-gate.test.js, browser-gate-methods.test.js and, against a real Chromium, browser-gate-chromium.test.js.

import { ATTACHABLE, admit, chromesOwn } from "./browser-gate-methods.js";
import { Traces, leaveTabs } from "./browser-lock-leave.js";

/** One message of a client (a 50 MB upload is 67 MB as base64) — the limit of the WebSocket server (browsers.js). */
export const CLIENT_MESSAGE_MAX = 128 * 1024 * 1024;
/** One message of the browser (a full-page screenshot, a response body). A larger one is not kept; its request gets an error. */
export const BROWSER_MESSAGE_MAX = 256 * 1024 * 1024;
/** What may wait for a client that does not read, or for a browser that does not: beyond it the client is closed. */
export const BEHIND_MAX = 256 * 1024 * 1024;
export const LOCKED = "BROWSER_LOCKED";

/**
 * NUL-separated messages out of `stream`. Chunks are kept in a list, so a 50 MB message is copied once and not per chunk. A message
 * over `max` is dropped while it arrives; `onTooLarge` gets its first bytes.
 */
export function readMessages(stream, onMessage, { max = BROWSER_MESSAGE_MAX, onTooLarge = () => {} } = {}) {
  let parts = [], size = 0, head = null;
  const add = (piece) => {
    if (head) return;
    parts.push(piece); size += piece.length;
    if (size > max) { head = Buffer.concat(parts).subarray(0, 64); parts = []; }
  };
  stream.on("data", (chunk) => {
    let from = 0, i;
    while ((i = chunk.indexOf(0, from)) >= 0) {
      add(chunk.subarray(from, i));
      from = i + 1;
      const message = head ? null : parts.length === 1 ? parts[0] : Buffer.concat(parts);
      const lost = head;
      parts = []; size = 0; head = null;
      if (lost) onTooLarge(lost); else if (message.length) onMessage(message);
    }
    if (from < chunk.length) add(chunk.subarray(from));
  });
}

// What only the client's own hand does, and only in the tab it works in.
const ACTS = /^(Input\.\w+|Page\.(navigate|navigateToHistoryEntry|reload|bringToFront))$/;
/** Longer than a client waits for a tab that does not answer (Playwright: 10 s). Then the other tabs are let through all the same. */
export const FIRST_MAX_MS = 15_000;
const CHROMES = "this tab shows a page of Chrome's own; open a tab of your own";

const failed = (message, code) => Object.assign(new Error(message || "CDP error"), code === undefined ? {} : { code });
const CLOSED = "CDP connection closed";
const REASON_MAX = 120; // a close reason of a WebSocket holds 123 bytes; the reasons here are ASCII

export class CdpGate {
  /** `input`: the stream into the browser, `output`: the stream out of it. */
  constructor({ input, output, max = BROWSER_MESSAGE_MAX, behindMax = BEHIND_MAX }) {
    Object.assign(this, { input, behindMax, ended: false, locked: false, nextId: 1, stray: 0, holder: null });
    this.own = { handlers: new Set() }; // B in the table of sessions; during a cut additionally `holder`
    this.pending = new Map(); // id on the pipe -> { resolve, reject, who, sessionId, method } | { client, id, sessionId, method }
    // session id -> { who: own | holder | client, type: of the target it is on ("browser", "page", …), context: its browser context,
    // targetId, page: the target of the tab around it, parent: the session it was attached on, left: the client it was taken from }
    this.owners = new Map();
    this.clients = new Set();
    this.targets = new Map(); // target id -> { type, url }, as Chromium last named them
    this.going = new Set(); // of clients that are out: the promises that Chromium has confirmed it
    this.trails = new Map(); // tag of a client that was cut -> the tabs it did something in, the last one at the end
    this.watching = null;
    this.dialogs = new Set(); // session ids that were told of a JavaScript dialog still open
    this.waiting = []; // clients that came during the cut
    this.closeHandlers = new Set();
    readMessages(output, (b) => this.fromBrowser(b), { max, onTooLarge: (b) => this.tooLarge(b) });
    for (const e of ["end", "close", "error"]) output.on(e, () => this.end("the browser ended"));
    input.on("error", () => this.end("the browser ended"));
  }

  // ── B's own line ──
  send(method, params = {}, sessionId) {
    // The end of the browser is always allowed (the chat is deleted, the server stops).
    if (this.locked && method !== "Browser.close") return Promise.reject(failed("The browser is locked", LOCKED));
    const answer = this.request(this.own, method, params, sessionId);
    if (method === "Target.setDiscoverTargets") this.watching = answer; // the one who asks first is asking for the gate as well
    return answer;
  }
  /** → a function that takes it off again. */
  onEvent(h) { this.own.handlers.add(h); return () => { this.own.handlers.delete(h); }; }
  onClose(h) { this.closeHandlers.add(h); }
  close() { this.end("closed"); }

  request(who, method, params = {}, sessionId) {
    if (this.ended) return Promise.reject(failed(CLOSED));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, who, sessionId, method });
      if (who === this.holder) who.traces.sent(method, this.owners.get(sessionId)?.page);
      this.write({ id, method, params, ...(sessionId ? { sessionId } : {}) });
    });
  }
  write(message) { try { this.input.write(`${JSON.stringify(message)}\0`); } catch { /* ended: `end` answers */ } }

  end(reason) {
    if (this.ended) return;
    this.ended = true;
    try { this.input.end(); } catch { /* already gone */ }
    const open = [...this.pending.values()];
    this.pending.clear();
    for (const p of open) p.reject?.(failed(CLOSED));
    for (const c of [...this.clients]) { c.gone = Promise.resolve(); this.left(c, false); c.ws.close(1011, String(reason).slice(0, REASON_MAX)); }
    for (const go of this.waiting.splice(0)) go();
    for (const h of this.closeHandlers) { try { h(); } catch { /* one handler must not keep the next from it */ } }
  }

  // ── From the browser ──
  // A line that is no JSON (something wrote to stdout) costs the message it is glued to, never the gate.
  fromBrowser(buffer) {
    let m;
    try { m = JSON.parse(buffer); } catch { this.stray += 1; return; }
    if (m?.id !== undefined) this.answer(m);
    else if (typeof m?.method === "string") this.event(m);
  }
  // Too large to keep: the request behind it is answered instead of hanging. Chromium writes the id first.
  tooLarge(head) {
    const id = Number(/^\{"id":(\d+)/.exec(head.toString("latin1"))?.[1]);
    console.warn(`[browser] a message of the browser over the limit was dropped${id ? "" : " (an event)"}`);
    if (id) this.answer({ id, error: { code: -32000, message: "The answer is too large for cbase" } });
  }
  answer(m) {
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    const attached = /^Target\.attachTo/.test(p.method) ? m.result?.sessionId : null;
    if (attached && this.owners.get(attached)?.left) return p.client ? this.deliver(p.client, { id: p.id, sessionId: p.sessionId, error: { code: -32000, message: `cbase does not allow this: ${CHROMES}` } }) : p.resolve(m.result);
    // Whose it is; what it is on stood in the event before (`attachedToTarget`). Without that it counts as the browser: the shortest list.
    if (attached) this.owners.set(attached, { type: "browser", ...this.owners.get(attached), who: p.client || p.who });
    if (attached && p.who === this.holder) return void this.undisturbed(attached).then(() => p.resolve(m.result));
    if (p.method === "Target.createBrowserContext" && p.client && m.result) p.client.contexts.add(m.result.browserContextId);
    if (p.method === "Target.createTarget" && p.client && m.result) this.did(p.client, m.result.targetId);
    if (p.client) {
      this.deliver(p.client, { ...m, id: p.id, sessionId: p.sessionId });
      p.client.first?.wake?.();
      if (p.method === "Target.setAutoAttach" && !p.sessionId && p.client.auto && p.client.first && !p.client.first.known) void this.firstReady(p.client);
    }
    else if (m.error) p.reject(failed(m.error.message, m.error.code));
    else p.resolve(m.result);
  }
  event(m) {
    const owner = m.sessionId ? this.owners.get(m.sessionId)?.who : this.own;
    const child = m.params?.sessionId;
    if (!m.sessionId && m.params?.targetInfo) this.named(m.params.targetInfo);
    if (!m.sessionId && m.method === "Target.targetDestroyed") {
      this.targets.delete(m.params.targetId);
      for (const c of this.clients) c.first?.wake?.();
    }
    // Whose a session is that was attached on the root, the answer to `attachTo…` says.
    if (m.method === "Target.attachedToTarget") {
      const { type = "browser", browserContextId: context, targetId, url } = m.params.targetInfo || {};
      const around = this.owners.get(m.sessionId);
      this.owners.set(child, { who: m.sessionId ? owner : null, type, context, targetId, page: (around?.type !== "browser" && around?.page) || targetId, parent: m.sessionId });
      if (owner && owner === this.holder) void this.undisturbed(child);
      if (owner?.ws) {
        if (type !== "browser" && chromesOwn(url)) return void this.leave(owner, child);
        const f = owner.auto && type === "page" && m.sessionId === owner.root ? owner.first : null;
        if (f && !f.targetId) { f.targetId = targetId; if (!owner.shared) this.did(owner, targetId); } else if (f && targetId !== f.targetId) f.others.add(targetId);
        owner.first?.wake?.();
      }
    }
    if (m.method === "Target.detachedFromTarget") {
      const { who: gone, left } = this.owners.get(child) || {};
      this.forget(child);
      if (left && !left.told.delete(child)) return; // the client has never heard of this session
      if (gone?.ws && gone.root === child) this.drop(gone, 1001, "the browser ended this connection");
    }
    if (m.method === "Page.javascriptDialogOpening") this.dialogs.add(m.sessionId);
    if (owner && owner === this.holder) {
      owner.traces.heard(m, this.owners.get(m.sessionId)?.page);
      // "Leave this page?" would hold up the holder's `Page.navigate` until its deadline, and a client can set it up. What else a page asks is the holder's.
      if (m.method === "Page.javascriptDialogOpening" && m.params.type === "beforeunload") void this.request(this.own, "Page.handleJavaScriptDialog", { accept: true }, m.sessionId).catch(() => {}); // the holder was faster
    }
    if (m.method === "Page.javascriptDialogClosed") this.dialogs.delete(m.sessionId);
    if (!owner) return; // of a session that has just been detached
    if (owner.ws && m.method === "Target.attachedToTarget") owner.told.add(child);
    if (owner.ws && m.method === "Target.detachedFromTarget") owner.told.delete(child);
    if (owner.ws) return this.deliver(owner, m.sessionId === owner.root ? { ...m, sessionId: undefined } : m);
    for (const h of owner.handlers) { try { h(m); } catch { /* isolate handler errors */ } }
    // What happens to the browser as a whole (tabs come and go) the holder of the cut learns too.
    if (owner === this.own && this.holder) for (const h of this.holder.handlers) { try { h(m); } catch { /* as above */ } }
  }
  // A session of the lock's holder loads its pages from their server: not from a service worker and not from a cache. Both are the
  // origin's and stay; a worker answers for the login page whatever it likes, and a client can have registered it (measured: it does).
  // A page that is still loading answers nothing before `stopLoading`.
  // The size a client gave a page outlives its session: for good, not for a moment (measured in 151 and 159), and `clear…` alone does nothing, because this
  // session has set none. So one is set, the page's own (0), and taken away again: then Chromium measures anew. The page learns of it
  // some milliseconds after the answer: whoever types loads a document first (above), and has that size there.
  undisturbed(sessionId) {
    const { type } = this.owners.get(sessionId) || {};
    if (type !== "page" && type !== "iframe") return Promise.resolve();
    // `Page.enable`: without it nobody would hear of a dialog (see "beforeunload" in `event`), nor which document is in a frame (`traces`).
    const all = [["Page.enable"], ["Network.enable"], ["Network.setBypassServiceWorker", { bypass: true }], ["Network.setCacheDisabled", { cacheDisabled: true }]];
    const page = [["Page.stopLoading"], ["Emulation.setDeviceMetricsOverride", { width: 0, height: 0, deviceScaleFactor: 0, mobile: false }], ["Emulation.clearDeviceMetricsOverride"]];
    return Promise.all([...(type === "page" ? page : []), ...all].map(([method, params]) => this.request(this.holder, method, params, sessionId).catch(() => {})));
  }
  // ── Chrome's own pages ──
  named({ targetId, type, url, subtype }) {
    const before = this.targets.get(targetId)?.url;
    this.targets.set(targetId, { type, url });
    if (before === url) return;
    if (type === "page" && !subtype && !chromesOwn(url)) this.holder?.traces.named(targetId, before); // `subtype`: a page nobody sees yet (prerender)
    if (!chromesOwn(url)) { for (const c of this.clients) if (c.away.delete(targetId)) this.back(c, targetId); return; }
    for (const [id, o] of [...this.owners]) if (o.who?.ws && o.targetId === targetId) void this.leave(o.who, id);
  }
  // From this call on nothing of the client's reaches the session and nothing of the session the client; only its end does.
  async leave(c, sessionId) {
    const o = this.owners.get(sessionId);
    Object.assign(o, { who: null, left: c });
    if (o.parent === c.root && o.type === "page") c.away.add(o.targetId);
    await this.dismissDialogs([sessionId]);
    await this.request(this.own, "Target.detachFromTarget", { sessionId }, o.parent).catch(() => {}); // gone with the page: fine
  }
  back(c, targetId) {
    if (c.auto && !this.locked) this.request(c, "Target.attachToTarget", { targetId, flatten: true }, c.root).catch(() => {}); // the tab is closed already
  }
  // A session has ended: Chromium does not answer what was still open on it, nor on those inside it.
  forget(sessionId) {
    this.owners.delete(sessionId);
    this.dialogs.delete(sessionId);
    for (const [id, o] of [...this.owners]) if (o.parent === sessionId) this.forget(id);
    for (const [id, p] of this.pending) {
      if (!p.sessionId || p.sessionId !== sessionId) continue;
      this.pending.delete(id);
      p.reject?.(failed("CDP session closed"));
    }
  }
  deliver(c, m) {
    if (c.closed) return;
    if (c.auto && c.first?.early && !m.sessionId && !(m.method === "Target.attachedToTarget" && m.params.targetInfo.targetId === c.first.targetId)) return void c.first.early.push(m);
    if (m.sessionId && c.first?.others.has(this.owners.get(m.sessionId)?.page)) return void c.first.held.push(m);
    c.ws.send(JSON.stringify(m));
    if (c.ws.bufferedAmount > this.behindMax) this.drop(c, 1013, "the client does not read");
  }

  // ── Clients ──
  /**
   * Let a client in. `ws`: an open WebSocket (`send`, `close`, `ping`, `bufferedAmount`, events "message", "pong" and "close"). `tag`: whose
   * it is (`dropWhere`, and after a cut `trails`). `prepare(send)`: commands of B on the client's session before its first message goes out. `onLeft(cut)`: it is
   * gone — by itself (false) or because of `lock` (true). Messages before its session exists wait. `shared`: the tabs are not all the client's, so
   * one is its own only by what it does. `anew`: it begins in a new empty tab.
   */
  accept(ws, { tag = null, prepare = null, onLeft = null, shared = false, anew = false } = {}) {
    const c = { ws, tag, onLeft, shared, anew, root: null, closed: false, queue: [], gone: null, connecting: null, contexts: new Set(),
      auto: false, // attaches automatically from its root
      away: new Set(), // tabs taken from it, as long as they show a page of Chrome's own
      told: new Set(), // sessions it has heard of
      trail: [], // the tabs it did something in
      first: null, // while its first tab gets ready: { targetId, known: all tabs that were there are named, others, early, held, sent }
    };
    ws.on("message", (data) => { if (c.queue) c.queue.push(data); else this.fromClient(c, data); });
    ws.on("error", () => { /* close follows */ });
    ws.on("close", () => this.drop(c));
    this.clients.add(c);
    this.start(c, prepare).catch((e) => this.drop(c, 1011, `cbase could not connect: ${e?.message || e}`));
    return c;
  }
  async start(c, prepare) {
    await this.unlocked();
    if (c.closed) return;
    this.watching ||= this.request(this.own, "Target.setDiscoverTargets", { discover: true });
    c.connecting = this.request(this.own, "Target.attachToBrowserTarget").then(({ sessionId }) => {
      c.root = sessionId;
      this.owners.set(sessionId, { who: c, type: "browser" });
    });
    await c.connecting;
    await this.watching;
    const first = await this.ownTab(c);
    c.first = { targetId: first, known: false, others: new Set(), early: [], held: [], sent: 0 };
    if (c.closed) return; // `drop` waited for this and detaches the session
    if (prepare) await prepare((method, params) => this.request(this.own, method, params, c.root));
    for (const data of c.queue?.splice(0) || []) this.fromClient(c, data);
    c.queue = null;
  }
  /** Resolves when nobody holds the browser (or it has ended). */
  async unlocked() { while (this.locked && !this.ended) await new Promise((go) => this.waiting.push(go)); }

  // ── Its own tab ──
  did(c, targetId) { c.trail = [...c.trail.filter((x) => x !== targetId), targetId]; }
  /** The tab a client that is here did something in last (opened, chosen, typed in, sent elsewhere), or "". */
  lastTab() { return [...this.clients].flatMap((c) => c.trail).findLast((id) => this.targets.has(id)) || ""; }
  // The tab a client that was cut goes on in, or null: it was never here. In a shared browser one that did nothing in any tab has none of its own.
  async ownTab(c) {
    const trail = (c.tag && this.trails.get(c.tag)) || (c.anew ? [] : null);
    if (!trail) return null;
    this.trails.delete(c.tag);
    c.trail = trail.filter((id) => this.targets.has(id));
    const last = c.trail.findLast((id) => !chromesOwn(this.targets.get(id).url));
    if (last || !(trail.length || c.shared || c.anew)) return last || null;
    const { targetId } = await this.request(this.own, "Target.createTarget", { url: "about:blank", background: true });
    c.trail.push(targetId);
    return targetId;
  }
  /**
   * The client has attached to all tabs. It hears of its first one first; everything else on its root waits for that (`early`). Until it is done
   * with it, the others' answers and events wait (`held`). Done: nothing it asked there is open, and it has had time to ask more after the last
   * answer. For that it is pinged twice: a client that handles a message in its next turn (Playwright) has done so before the second ping can
   * reach it, and its messages come in the order they were sent.
   */
  async firstReady(c) {
    const f = c.first;
    f.known = true;
    const pong = () => new Promise((r) => { f.stop = r; c.ws.once("pong", r); c.ws.ping(); });
    const over = setTimeout(() => { f.over = true; f.stop?.(); }, FIRST_MAX_MS);
    // The first one itself may still be on its way (a new tab).
    const coming = () => this.targets.has(f.targetId) && ![...this.owners.values()].some((o) => o.who === c && o.targetId === f.targetId);
    const heard = () => { const { early } = f; f.early = null; for (const m of early || []) this.deliver(c, m); };
    const open = () => coming() || [...this.pending.values()].some((p) => p.client === c && this.owners.get(p.sessionId)?.page === f.targetId);
    while (!c.closed && !f.over) {
      if (f.early && !coming()) heard();
      if (open()) { await new Promise((r) => { f.wake = f.stop = r; }); f.wake = null; continue; }
      const { sent } = f;
      await pong();
      await pong();
      if (sent === f.sent && !open()) break;
    }
    clearTimeout(over);
    heard();
    c.first = null;
    for (const m of f.held) this.deliver(c, m);
  }
  fromClient(c, data) {
    if (c.closed || this.ended) return;
    let m;
    try { m = JSON.parse(data); } catch { m = null; }
    if (!m || typeof m !== "object" || !Number.isInteger(m.id) || typeof m.method !== "string") {
      return this.deliver(c, { error: { code: -32700, message: "Message must be a valid JSON" } });
    }
    const no = (code, message) => this.deliver(c, { id: m.id, sessionId: m.sessionId, error: { code, message } });
    const session = m.sessionId === undefined ? { who: c, type: "browser" } : this.owners.get(m.sessionId);
    if (session?.left === c) return no(-32000, `cbase does not allow this: ${CHROMES}`);
    if (session?.who !== c) return no(-32001, "Session with given id not found.");
    if (m.method === "Browser.close") { this.deliver(c, { id: m.id, sessionId: m.sessionId, result: {} }); return this.drop(c, 1000, "closed"); }
    const { params, refused } = admit(m.method, m.params, { type: session.type, own: c.contexts.has(session.context) });
    if (refused) return no(-32000, refused);
    if (this.input.writableLength > this.behindMax) return this.drop(c, 1013, "the browser does not read");
    if (c.first && session.page && session.page === c.first.targetId) c.first.sent += 1;
    if (session.page && ACTS.test(m.method)) this.did(c, session.page);
    if (m.sessionId === undefined && m.method === "Target.setAutoAttach") c.auto = params.autoAttach;
    const pass = () => {
      const id = this.nextId++;
      this.pending.set(id, { client: c, id: m.id, sessionId: m.sessionId, method: m.method });
      this.write({ id, method: m.method, params, sessionId: m.sessionId ?? c.root });
    };
    if (m.method === "Page.navigateToHistoryEntry") {
      return void this.request(this.own, "Page.getNavigationHistory", {}, m.sessionId).then(({ entries }) => {
        if (c.closed || this.ended || this.owners.get(m.sessionId)?.who !== c) return;
        const entry = entries.find((e) => e.id === params.entryId);
        if (entry && !chromesOwn(entry.url)) pass(); else no(-32000, `cbase does not allow this: ${entry ? "that entry is a page of Chrome's own" : "no such entry"}`);
      }, (e) => { if (!c.closed) no(e.code ?? -32000, e.message); });
    }
    if (m.method !== "Target.attachToTarget") return pass();
    return void this.request(this.own, "Target.getTargetInfo", { targetId: params.targetId }).then(({ targetInfo }) => {
      if (c.closed || this.ended) return;
      if (chromesOwn(targetInfo.url)) no(-32000, `cbase does not allow this: ${CHROMES}`);
      else if (ATTACHABLE.includes(targetInfo.type)) pass(); else no(-32000, `cbase does not allow attaching to a target of the type ${targetInfo.type}`);
    }, (e) => { if (!c.closed) no(e.code ?? -32000, e.message); });
  }
  left(c, cut) { this.clients.delete(c); c.closed = true; c.queue = null; c.first?.stop?.(); try { c.onLeft?.(cut); } catch { /* the owner's business */ } }

  /** End a client: its socket and its session with everything on it. → resolves when Chromium has confirmed the detach. */
  drop(c, code = 1000, reason = "", cut = false) {
    if (c.gone) return c.gone;
    if (cut && c.tag) this.trails.set(c.tag, c.trail);
    c.ws.close(code, String(reason).slice(0, REASON_MAX));
    c.gone = (async () => {
      await c.connecting?.catch(() => {});
      const mine = [...this.owners].filter(([, o]) => o.who === c).map(([id]) => id);
      await this.dismissDialogs(mine);
      if (c.root) await this.request(this.own, "Target.detachFromTarget", { sessionId: c.root }).catch(() => {}); // gone already: fine
      for (const [id, o] of [...this.owners]) if (o.who === c || o.left === c) this.forget(id);
      for (const [id, p] of this.pending) if (p.client === c) this.pending.delete(id);
    })();
    this.going.add(c.gone);
    void c.gone.finally(() => this.going.delete(c.gone)).catch(() => {});
    this.left(c, cut);
    return c.gone;
  }
  /** Everybody who has left can do nothing any more: Chromium has ended their sessions, and with them what they had it answer. */
  async allGone() { while (this.going.size) await Promise.all(this.going); }
  /** End every client whose tag passes `match`. */
  dropWhere(match, code, reason) {
    for (const tag of [...this.trails.keys()]) if (match(tag)) this.trails.delete(tag);
    return Promise.all([...this.clients].filter((c) => match(c.tag)).map((c) => this.drop(c, code, reason)));
  }

  async dismissDialogs(sessions) {
    for (const id of sessions) {
      if (!this.dialogs.delete(id)) continue;
      await this.request(this.own, "Page.handleJavaScriptDialog", { accept: false }, id).catch(() => {}); // answered in the meantime
    }
  }

  // ── The cut ──
  /**
   * Everybody out; whoever connects from now on waits, and `send` fails. → resolves when Chromium has confirmed all of it, with the
   * `line` of the caller: `{ send, onEvent }`, the only one that speaks to the browser until `unlock`.
   */
  async lock(reason) {
    if (this.locked) throw failed("The browser is locked already", LOCKED);
    this.locked = true;
    // A client that still waits for an earlier cut stays; one whose session is being created is cut like the others.
    await Promise.all([...this.clients].filter((c) => c.connecting).map((c) => this.drop(c, 1012, reason, true)));
    await this.letGo();
    await (this.watching ||= this.request(this.own, "Target.setDiscoverTargets", { discover: true })); // `clearTabs` goes by it
    if (this.ended) throw failed(CLOSED);
    const holder = { handlers: new Set(), traces: new Traces(), over: false };
    this.holder = holder;
    return {
      send: (method, params, sessionId) => (this.holder === holder && !holder.over ? this.request(holder, method, params, sessionId) : Promise.reject(failed("The lock has ended", LOCKED))),
      onEvent: (h) => { holder.handlers.add(h); },
      ended: () => this.ended || this.holder !== holder,
    };
  }
  /** End all of B's own sessions, also those that are just being attached. */
  async letGo() {
    // Attaching ones that were sent before: known only with their answer. The pipe keeps the order.
    if ([...this.pending.values()].some((p) => p.who === this.own && /^Target\.attachTo/.test(p.method))) await this.request(this.own, "Target.getTargets");
    const own = [...this.owners].filter(([, o]) => o.who === this.own).map(([id]) => id);
    await this.dismissDialogs(own);
    await Promise.all(own.map((sessionId) => this.request(this.own, "Target.detachFromTarget", { sessionId }).catch(() => {})));
    for (const id of own) this.forget(id);
  }
  /** B's own line, locked or not, for what a lock has to find out before it is handed out; `letGo` afterwards. */
  inside() { return { send: (method, params, sessionId) => this.request(this.own, method, params, sessionId), ended: () => this.ended }; }
  /** Before `unlock`: what the holder leaves in the tabs is cleared (browser-lock-leave.js). → promise: false if it could not be; then the browser has to end.
   * `moved(from, to)` hears of a tab that got another one in its place. */
  async clearTabs(openers, moved = () => {}) {
    const { holder } = this;
    if (!holder) return true;
    holder.over = true; // from here on it can change nothing any more
    const sessions = [...this.owners].filter(([, o]) => o.who === holder && o.type === "page");
    await this.dismissDialogs(sessions.map(([id]) => id));
    return leaveTabs({
      traces: holder.traces, openers, send: (method, params, sessionId) => this.request(this.own, method, params, sessionId),
      sessionOf: (targetId) => sessions.find(([id, o]) => o.targetId === targetId && this.owners.has(id))?.[0],
      there: (targetId) => !this.ended && this.targets.has(targetId),
      moved: (from, to) => { moved(from, to); for (const trail of this.trails.values()) trail.splice(0, trail.length, ...trail.map((t) => (t === from ? to : t))); },
    });
  }
  /** Close a tab over B's own line, locked or not. */
  closeTarget(targetId) { return this.request(this.own, "Target.closeTarget", { targetId }); }
  /** Ends the cut: the holder's sessions are detached first, then everyone who waits goes on. */
  async unlock() {
    if (!this.locked) return;
    const holder = this.holder;
    this.holder = null;
    const left = [...this.owners].filter(([, o]) => holder && o.who === holder).map(([id]) => id);
    await this.dismissDialogs(left);
    await Promise.all(left.map((sessionId) => this.request(this.own, "Target.detachFromTarget", { sessionId }).catch(() => {})));
    for (const id of left) this.forget(id);
    this.locked = false;
    for (const go of this.waiting.splice(0)) go();
  }
}
