// What cbase does for a PERSON in the browser they work in: a login of the vault for the form they have stepped into, a password for a website that does not know one yet, and "Save this
// login?". Nobody waits for it and no chat hears of it; what a viewer is told: wire.js VIEWER_EVENTS. The value comes the same way as for an agent, sealed by the gateway for one opening
// (requests.js, server/gateway/README.md), with purpose `human`, and fill.js types it in.
//
// WHEN. In a browser of a workspace, a project or a chat, while somebody watches it, no agent is in it and nobody has locked it (`free`). When that ends, the listeners, what was offered and
// what was remembered are gone in the same step (`changed`); an agent is let in only when no password cbase has put there stands in a page any more (`ready`).
//
// WHERE. In the field a person has just stepped into by themselves: the page tells of the focus, what the field is B measures itself (page.js `measureField`), and a page that moves the
// focus alone gets nothing. Two ways to fill it in:
//   in place   the page is UNTOUCHED: loaded after the last agent let go and the caches were emptied (`clean`), no other window has a handle on it, no service worker answers for it, and it
//              came over a good connection. Nothing in it can be anybody's but the website's, so it is not loaded anew. Only then a new password is suggested
//   anew       anything else, as for an agent: the form must be there when its address is loaded (page.js `measureAnew`), and it is filled in there
//
// A REQUEST lives in memory alone: REQUEST_MS, for a one-time code CODE_WAIT_MS, one per browser. It ends at once when an agent comes, the page goes elsewhere, or the person gives it up, and
// LEFT_MS after the last one has stopped watching. Not while it waits for a code: the code is in another app, and a phone that goes there watches no more. Whoever comes back hears how it stands,
// also when it is over (`joined`). After a restart it is unknown. The opening and the delivery each ask again whether all of that still holds.
//
// Nothing of a value is in an event, an answer, a log line or an error; what goes wrong is said in fixed words.
import crypto from "node:crypto";
import { DISPLAY_SCALE } from "../browser-display.js";
import { warnedNow } from "../browser-lock-profile.js";
import { agentInside, getBrowser, tabAlone, tabSession, tellViewers } from "../browsers.js";
import { broadcast } from "../runtime/sse.js";
import * as store from "../store.js";
import { CODE_WAIT_MS, fillForm, measureHeld, releaseHeld } from "./fill.js";
import { fillInto } from "./login-browser.js";
import { measureAnew, measureField, openTab, viewOf } from "./page.js";
import { listenTo } from "./page-listen.js";
import { ENTRY_FORM, GRANT_FORM, OPENED_MAX, OPENING_MS, OUTCOME_KEEP_MS, VALUE_MAX, detailOf, domainsOf, fillMs, fits, knob, plainUrl, refuse } from "./requests.js";
import { GONE_WITHIN_MS, SaveOffers } from "./save-offer.js";
import { FORM, fromBase64url, newReceiver } from "./sealed.js";
import { cameStraight, websiteOf } from "./site.js";
import { OUTCOMES_OPEN, STATUSES } from "./wire.js";

export const REQUEST_MS = 90_000;
export const LEFT_MS = 20_000;
export const REQUESTS_KEPT = 100;
/** So long after a click or a key of the person a field that gets the focus counts as theirs. */
export const NEAR_MS = 1_000;
const AFTER_AGENT_MS = 1_000; // a page an agent has set off may still arrive after it has left, and every process of the browser empties its own cache a moment after the answer
const ANEW_MS = 8_000, BUILDS_MS = 6_000; // the look at the address; how long a page may still be loading when somebody steps into its form
export const CLEAR_MS = 2_000;
const nearMs = () => knob("CBASE_LOGIN_NEAR_MS", NEAR_MS);
const leftMs = () => knob("CBASE_LOGIN_LEFT_MS", LEFT_MS);
const goneMs = () => knob("CBASE_LOGIN_GONE_MS", GONE_WITHIN_MS);

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const within = (work, ms) => { let t = null; return Promise.race([work, new Promise((r) => { t = setTimeout(r, ms, null); t.unref?.(); })]).finally(() => clearTimeout(t)); };
const newId = () => crypto.randomBytes(16).toString("hex");
const done = (body) => ({ status: 200, body });

const requests = new Map(); // id → the request that is open
const ledger = new Map(); // id → { at, outcomes }, also of those that are over
const openings = new Map(); // nonce → { r, receiver, origin, topOrigin, fields, timer }
const sides = new WeakMap(); // browser → Side

function dropOpenings(r) { for (const [nonce, o] of openings) if (o.r === r) dropOpening(nonce); }
function dropOpening(nonce) { clearTimeout(openings.get(nonce)?.timer); openings.delete(nonce); }
function enter(id) {
  const now = Date.now();
  for (const [old, { at }] of ledger) if (at <= now - OUTCOME_KEEP_MS || (ledger.size >= REQUESTS_KEPT && !requests.has(old))) ledger.delete(old);
  ledger.set(id, { at: now, outcomes: [] });
}

/** What the website allows a new password, in the form of the contract; null: it says nothing. */
function limitsOf(limits) {
  if (!limits) return null;
  const min = Math.max(1, limits.min), max = Math.min(VALUE_MAX, limits.max);
  return min <= max ? { min, max } : null;
}
const sameSites = (a, b) => websiteOf(a.origin) === websiteOf(b.origin) && websiteOf(a.topOrigin) === websiteOf(b.topOrigin);

/** One browser of a person. */
class Side {
  constructor(s) {
    Object.assign(this, {
      s, agent: false, visits: 0, // is one in here now; how often one has come
      cleanAt: 0, cleaning: null, // since when nothing of an agent's is in the caches; 0: there never was one, Infinity: one is here, or they are not emptied yet
      ear: null, stopping: null, // page-listen.js, while the browser is free; the end of the last one
      pressed: null, viewing: null, view: null, // where the last click was; where the page lies in the window (page.js `viewOf`)
      wanted: null, now: null, looking: null, looks: 0, clears: 0, known: null, field: null, // the field that is looked at, also out of sight; what the viewers were told
      request: null, ended: null, leaving: null, // ended: the last request that is over, until somebody steps into the next field
      filled: [], methods: new Map(), // where a new password was put: { targetId, place, nodes, sent }; since then loader id → how its document was asked for
    });
    this.offers = new SaveOffers(s, { tell: (o) => tellViewers(s, "offer", o), place: () => ({ workspaceId: s.workspaceId || null, projectId: this.projectId }), within: goneMs });
  }
  get free() { const { s } = this; return !s.closed && s.viewers.size > 0 && !s.lock && !agentInside(s); }

  // ── Who is here ──
  changed() {
    const { s } = this, agent = !s.closed && agentInside(s);
    if (agent !== this.agent) {
      this.agent = agent;
      if (agent) { this.visits += 1; this.cleanAt = Infinity; }
    }
    if (this.free) {
      this.ear ||= listenTo(s, {
        said: (at, m) => this.said(at, m), left: (targetId, closed) => this.left(targetId, closed), loads: (loaderId, method) => { if (this.filled.length) this.methods.set(loaderId, method); },
      });
    } else this.deaf();
    this.clean();
    const r = this.request;
    if (agent) {
      this.offers.drop({ agent: true });
      if (r && r.state !== "filling") this.over(r); // one that is being filled in was approved before; it does not wait for a code any more (`stays`)
    }
    if (r && (s.closed || (r.held && r.state === "code" && !s.lock))) this.over(r);
    clearTimeout(this.leaving);
    if (this.request && !s.viewers.size) {
      this.leaving = setTimeout(() => { if (this.request?.state === "waiting" && !s.viewers.size) this.over(this.request); }, leftMs());
      this.leaving.unref?.();
    }
  }
  // A client answers the requests of a page itself if it likes, for a script of the website too, and Chromium takes that script from the memory cache for a page that is loaded later in the same
  // process, long after the client has gone (measured). The pages of a lock pass all caches by; a page that is filled in as it stands does not. One command reaches every process and the disk.
  // Only while somebody watches: what an agent does alone costs it nothing. What fails is tried again when the next field is looked at, and until then no page is untouched.
  clean() {
    const { s, visits } = this;
    if (this.cleanAt !== Infinity || !this.free) return;
    this.cleaning ||= (async () => {
      await s.cdp.allGone();
      const [tab] = s.tabs.values();
      if (!tab) return;
      await s.cdp.send("Network.clearBrowserCache", {}, await tabSession(s, tab));
      if (visits === this.visits) this.cleanAt = Date.now();
    })().catch(() => {}).finally(() => {
      this.cleaning = null;
      if (visits !== this.visits) this.clean(); // another one was here meanwhile, and be it for a moment
    });
  }
  deaf() {
    if (!this.ear) return;
    this.stopping = this.ear.stop();
    this.ear = this.view = this.pressed = null;
    this.show(null);
    this.offers.drop();
  }
  /** What a viewer that has just come has missed. */
  joined(tell) {
    if (this.field) tell("field", told(this.field));
    const r = this.request ?? this.ended;
    if (r && r.state !== "waiting") tell("login", loginOf(r));
    if (this.offers.now) tell("offer", this.offers.now);
  }
  // A press in Chrome's own part of the window, or a shortcut, can change the tab, and not every page hears that it is no longer in front.
  input(e) {
    if (!this.known) return;
    const shortcut = e.t === "key" && (e.alt || ((e.ctrl || e.meta) && !/^[acvxz]$/i.test(e.key)));
    if ((e.t === "down" && Number(e.y) < this.known.above) || shortcut) this.show(null);
  }

  // ── The field ──
  said(at, m) {
    const { targetId, frameId } = at, now = Date.now();
    switch (m.what) {
      case "press":
        this.pressed = { targetId, at: now };
        if (m.at) this.viewing = viewOf(this.s.cdp, at, m.at, DISPLAY_SCALE).then((v) => { this.view = v; }, () => {});
        break;
      case "focus":
        if (now - (this.s.humanAt || 0) > nearMs() || !(m.mine || (this.pressed?.targetId === targetId && now - this.pressed.at <= nearMs()))) break;
        this.look({ targetId, frameId, node: null });
        break;
      case "blur": if ([this.known, this.wanted, this.now].some((x) => x?.targetId === targetId && x.frameId === frameId)) this.show(null); break; // not the one of a frame that was left for this field
      case "moved": if (this.known?.targetId === targetId) this.look({ targetId, frameId: this.known.frameId, node: this.known.node }); break;
      case "sent":
        if (m.password) for (const f of this.filled) if (f.targetId === targetId) f.sent = true;
        this.offers.sent(at, m, this.ear);
        break;
      default:
    }
  }
  left(targetId, closed) {
    if (this.known?.targetId === targetId) this.show(null);
    if (closed) this.offers.closed(targetId);
    const r = this.request;
    if (r?.targetId === targetId && r.state !== "filling" && !r.held) this.over(r, "page_changed");
  }
  // One look at a time, and the last one that was asked for always comes.
  look(what) {
    this.wanted = what;
    this.looking ||= this.lookOn().catch(() => { console.error("[vault] looking at a field failed"); }).finally(() => { this.looking = this.now = null; });
  }
  async lookOn() {
    while (this.wanted) {
      const { targetId, frameId, node } = this.now = this.wanted, { ear, clears } = this;
      const still = () => ear && ear === this.ear && clears === this.clears;
      this.wanted = null;
      await this.viewing;
      let field = null;
      for (const until = Date.now() + BUILDS_MS; still(); await pause(150)) {
        const m = await measureField(this.s.cdp, targetId, { node, scale: DISPLAY_SCALE, offset: this.view?.targetId === targetId ? this.view : null }).catch(() => null);
        if (m && !m.ready && !this.wanted && Date.now() < until) continue;
        field = m && still() ? await this.fieldOf(targetId, m, ear) : null;
        if (field) field.frameId = frameId;
        break;
      }
      if (still() && !(this.wanted && !field)) this.show(field);
      this.looks += 1;
    }
  }
  /** What a measured field is worth: with its id, how it would be filled in, and who waits for it already. null: nothing is offered. */
  async fieldOf(targetId, m, ear) {
    const same = this.known?.targetId === targetId && this.known.key === m.key ? this.known : null;
    let { origin, topOrigin, fields } = m, anew = null;
    // An agent's request is filled in as agents' are, whatever this page is: only that it is there counts.
    const agents = this.waiting(m) !== null, standing = !agents && await this.untouched(targetId, m, ear);
    if (!standing && !agents) {
      if (m.kind !== "login") return null; // a code or a new password only where it can stay as it is
      anew = same?.anew ?? await measureAnew(this.s.cdp, m.url, Date.now() + ANEW_MS).catch(() => null);
      if (!anew || anew.code) return null;
      ({ origin, topOrigin, fields } = anew);
    }
    if (fields.length > 1) fields = fields.filter((x) => x !== "code"); // beside a password it is asked for afterwards, for the same request
    return { ...m, origin, topOrigin, fields, targetId, anew, id: same?.id ?? newId(), limits: limitsOf(m.limits), standing: standing ? { loaderId: m.loaderId, from: { ...ear.from } } : null };
  }
  async untouched(targetId, m, ear) {
    this.clean();
    if (!m.ready || m.worker || m.born <= this.cleanAt + AFTER_AGENT_MS) return false;
    const good = ({ url, loaderId }) => /^about:srcdoc/.test(url) || (/^https:/.test(url) ? m.secure : /^http:/.test(url) && cameStraight(url, ear.from[loaderId] || ""));
    return m.docs.every(good) && tabAlone(this.s, targetId);
  }
  /** An agent's request for the same form: answering that one is what the person would do anyway, and the agent hears of it. */
  waiting(f) {
    const row = f.kind === "new" ? null : store.openLogins().find((r) => r.browser === this.s.id && r.state === "waiting" && (r.purpose === "code") === (f.kind === "code") && sameSites(r, f));
    return row?.id ?? null;
  }
  show(field) {
    const before = this.field;
    this.known = field;
    if (field) this.ended = null;
    if (!field) { this.clears += 1; this.wanted = null; }
    this.field = field?.rect ? { ...field, workspaceId: this.s.workspaceId || null, projectId: this.projectId, requestId: this.waiting(field) } : null;
    if (this.field ? !before || JSON.stringify(told(before)) !== JSON.stringify(told(this.field)) : before) tellViewers(this.s, "field", this.field ? told(this.field) : { id: null });
  }
  get projectId() { return this.s.logins?.projectId ?? null; }

  // ── The request ──
  /** The person has taken what was offered at field `id`. */
  ask(id) {
    const { s, field: f, request: before } = this;
    if (agentInside(s)) return refuse(409, "AGENT");
    if (before?.state === "code") return done({ requestId: before.id });
    if (s.lock || before?.state === "filling") return refuse(409, "LOCKED");
    if (!f || f.id !== id) return refuse(409, "GONE");
    const agents = this.waiting(f);
    if (agents) return done({ requestId: agents });
    if (before?.fieldId === f.id) { this.expire(before, REQUEST_MS); return done({ requestId: before.id }); }
    if (before) this.over(before);
    const r = this.request = { id: newId(), side: this, fieldId: f.id, state: "waiting", status: null, held: false, typed: false, timer: null, stop: null, ...place(f) };
    enter(r.id);
    requests.set(r.id, r);
    this.expire(r, REQUEST_MS);
    return done({ requestId: r.id });
  }
  expire(r, ms) {
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this.over(r), ms);
    r.timer.unref?.();
  }
  tell(r) { tellViewers(this.s, "login", loginOf(r)); }
  /** It has ended, whatever it was at: what is being filled in is stopped, a browser that waits for a code is given back. */
  over(r, status = null) {
    if (r.state === "over") return;
    const { state } = r;
    clearTimeout(r.timer);
    dropOpenings(r);
    requests.delete(r.id);
    Object.assign(r, { state: "over", status });
    if (this.request === r) this.request = null;
    this.ended = r;
    if (state === "filling") r.stop?.abort();
    // The keeper of the cookies hears that nobody waits for the end of this any more, before the browser is let go (seam.js `settled`), however it ended: what has come to nothing it knows already, and then nothing is open.
    if (r.typed && status !== "signed_in") void this.s.logins?.settled(new URL(r.origin).hostname, false).catch(() => {});
    if (r.held) void releaseHeld(this.s.id);
    this.tell(r);
  }
  /** Is the page still the one the request was made for? → its form as it is now, or null. */
  async stands(r) {
    const line = this.s.cdp, look = (node) => measureField(line, r.targetId, { node }).catch(() => null);
    const m = await look(r.node) ?? await look(null); // a page may have built its fields anew
    return m && m.loaderId === r.loaderId && m.kind === r.kind && plainUrl(m.url) === plainUrl(r.url) && sameSites(m, r) ? m : null;
  }

  // ── The value ──
  async carry(r, grantId, { origin, topOrigin, fields }, value, login) {
    const { s } = this, stop = r.stop = new AbortController(), fresh = fields.includes("new-password");
    let out = null, timer = null;
    try {
      const overdue = new Promise((resolve) => { timer = setTimeout(() => { stop.abort(); resolve({ status: "unknown" }); }, fillMs()); timer.unref?.(); });
      const request = {
        purpose: "human", fields, origin, topOrigin, url: r.url, login, signal: stop.signal, stays: () => !agentInside(s) && requests.get(r.id) === r, ...(r.standing && !r.held ? { standing: r.standing } : {}),
        put: (where) => { this.filled = [...this.filled.filter((f) => f.place.loaderId !== where.place.loaderId), { ...where, sent: false }]; },
      };
      if (fresh) this.offers.suggest(value["new-password"]);
      r.held = false;
      r.typed ||= !fresh; // a new password is no sign-in yet: that one is the person's own, with the offer after it
      const filled = Promise.resolve().then(() => { const once = value; value = null; return fresh ? fillForm(s.id, request, once, { tab: r.targetId }) : fillInto(s, request, once, r.targetId); });
      out = await Promise.race([filled, overdue]);
    } catch { console.error("[vault] filling in the form failed:", r.id); } // without the reason: it could quote the value
    clearTimeout(timer);
    const status = STATUSES.includes(out?.status) ? out.status : "unknown", detail = detailOf(out);
    const outcomes = ledger.get(r.id)?.outcomes, domains = domainsOf(out?.domains);
    // After a code the password before it has signed somebody in: its login learns where that has led.
    if (status === "signed_in") for (const o of outcomes ?? []) if (OUTCOMES_OPEN.includes(o.status)) Object.assign(o, { status, domains });
    outcomes?.push({ grantId, status, domains, ...(detail ? { detail } : {}) });
    broadcast({ type: "login-outcome", id: r.id });
    if (requests.get(r.id) !== r) return;
    if (status !== "code_needed" || !(await this.codeNext(r))) return this.over(r, status);
    Object.assign(r, { state: "code", status, fields: ["code"], limits: null });
    this.expire(r, CODE_WAIT_MS);
    this.tell(r);
    this.changed(); // an agent may have come, or the last viewer gone, while it was filled in
  }
  // Where the code goes: into the browser that waits for it, or into a page of its own.
  async codeNext(r) {
    const { s } = this, held = measureHeld(s.id);
    if (held) { Object.assign(r, { held: true, origin: held.origin, topOrigin: held.topOrigin }); return true; }
    if (agentInside(s)) return false;
    const m = await measureField(s.cdp, r.targetId, { node: "any" }).catch(() => null), { ear } = this;
    if (m?.kind !== "code" || requests.get(r.id) !== r) return false;
    const standing = ear !== null && await this.untouched(r.targetId, m, ear);
    Object.assign(r, place({ ...m, targetId: r.targetId, standing: standing ? { loaderId: m.loaderId, from: { ...ear.from } } : null }));
    return requests.get(r.id) === r;
  }

  // ── An agent comes ──
  /** It is let in when this has ended: nothing listens any more, and no page shows a password that cbase has put there. */
  ready() {
    this.readying = Promise.resolve(this.readying).then(async () => {
      await within(Promise.resolve(this.stopping), CLEAR_MS);
      while (this.s.lock && !this.s.closed && (this.filled.length || this.request?.fields.includes("new-password"))) { await this.s.cdp.unlocked(); await pause(10); }
      const all = this.filled.splice(0), { openers, tabs } = this.s, family = new Set(all.map((f) => f.targetId));
      for (const [child, opener] of all.length ? openers : []) if (family.has(opener)) family.add(child); // the answer may have come in a window of its own
      const taken = this.s.closed ? [] : await Promise.all([...family].filter((id) => tabs.has(id)).map((id) => this.takeOut(id, all.filter((f) => f.targetId === id))));
      this.methods.clear();
      if (taken.some(Boolean)) tellViewers(this.s, "cleared", {});
    }).catch(() => {});
    return this.readying;
  }
  // `filled`: what was put into this tab. → was there something to take out? What cannot be emptied in time goes with its page, and if that does not go either, with its tab.
  async takeOut(targetId, filled) {
    const { s } = this, emptied = await within(this.empty(targetId, filled).catch(() => "full"), CLEAR_MS);
    if (emptied === "empty" || emptied === "cleared") return emptied === "cleared";
    if (await within(this.leave(targetId).catch(() => false), CLEAR_MS)) return true;
    await within((async () => {
      if (s.tabs.size === 1) await s.cdp.send("Target.createTarget", { url: "about:blank", background: true }); // the last tab would take the browser along
      await s.cdp.send("Target.closeTarget", { targetId });
      while (s.tabs.has(targetId)) await pause(20);
    })().catch(() => {}), CLEAR_MS);
    return true;
  }
  // "empty" and "cleared" only where the fields still stand as they were filled in, or their document is gone. A document that has sent the form, or has gone a step on, may have kept the password
  // anywhere. One that came as the answer to it can be loaded again by anybody, and so can what lies behind it in the history: Chromium then shows them the form once more (../browser-lock-leave.js).
  async empty(targetId, filled) {
    const page = await openTab(this.s.cdp, targetId);
    try {
      const { frameTree } = await page.send("Page.getFrameTree"), docs = [];
      (function walk({ frame, childFrames = [] }) { docs.push(frame.loaderId); childFrames.forEach(walk); })(frameTree);
      const here = filled.filter((f) => docs.includes(f.place.loaderId));
      let state = "empty";
      for (const { place: where, nodes, sent } of here) {
        const now = sent ? "moved" : await page.ask({ frameId: where.frameId, sessionId: page.sessionId }, "clear", { all: true }, nodes);
        if (now !== "empty" && now !== "cleared") return now;
        if (now === "cleared") state = now;
      }
      if (here.length && here.length === filled.length) return state;
      const history = () => page.send("Page.getNavigationHistory"), { entries, currentIndex } = await history(), posted = (id) => this.methods.has(id) && this.methods.get(id) !== "GET";
      if (docs.some(posted) || (!this.methods.has(docs[0]) && entries[currentIndex]?.transitionType === "form_submit")) return "posted";
      return await this.forget(page) ? state : "full";
    } finally { void page.detach(); }
  }
  async leave(targetId) {
    const page = await openTab(this.s.cdp, targetId);
    try {
      const { loaderId } = await page.send("Page.navigate", { url: "about:blank" });
      if (!loaderId) return false;
      while ((await page.top()).loaderId !== loaderId) await pause(20); // the answer comes before the page has gone
      return await this.forget(page);
    } finally { void page.detach(); }
  }
  // Right after a change of the process behind the tab Chromium refuses it for a moment; CLEAR_MS ends this.
  async forget(page) {
    while (!this.s.closed) {
      if (await page.send("Page.resetNavigationHistory").then(() => true, () => false)) return (await page.send("Page.getNavigationHistory")).entries.length === 1;
      await pause(50);
    }
    return true;
  }
}
const loginOf = ({ id, state, status }) => ({ requestId: id, state, status });
const told = ({ id, kind, origin, topOrigin, workspaceId, projectId, rect, requestId }) => ({ id, kind, origin, topOrigin, workspaceId, projectId, rect, requestId });
const place = ({ targetId, node, loaderId, kind, url, origin, topOrigin, fields, limits = null, standing }) => ({ targetId, node, loaderId, kind, url, origin, topOrigin, fields, limits, standing });

function sideOf(s) {
  if (!sides.has(s)) sides.set(s, new Side(s));
  return sides.get(s);
}
/** For browsers.js `setPersonSide`. */
export const personSide = Object.freeze({
  changed: (s) => { if (s.kind === "user") sideOf(s).changed(); },
  input: (s, e) => { sides.get(s)?.input(e); },
  joined: (s, tell) => { sides.get(s)?.joined(tell); },
  ready: async (s) => { await sides.get(s)?.ready(); },
});

// ── The gateway's side, as `loginGate` in requests.js ────────────────────────────────────────────────────────────────────────
/** Of an id that is not open here: over, or never heard of. */
const missing = (id) => (ledger.has(id) ? refuse(410, "OVER") : refuse(404, "UNKNOWN"));
/** Has an agent come meanwhile, or the browser gone? Then it is over, and that is the answer. */
function lost(r) {
  if (requests.get(r.id) !== r) return missing(r.id);
  if (!agentInside(r.side.s) && !r.side.s.closed) return null;
  r.side.over(r);
  return refuse(410, "OVER");
}
export const humanGate = {
  has: (id) => ledger.has(id),

  async open(id, { nonce } = {}) {
    const r = requests.get(id);
    if (!fromBase64url(nonce, FORM.openingNonceBytes)) return refuse(400, "BODY");
    if (!r) return missing(id);
    if (lost(r)) return refuse(410, "OVER");
    if (r.state === "filling" || openings.has(nonce)) return refuse(409, "BUSY");
    const { side, state } = r, { s } = side;
    if (!r.held) {
      const [m, warned] = await Promise.all([side.stands(r), warnedNow(s.cdp)]);
      if (lost(r)) return refuse(410, "OVER");
      if (r.state !== state || openings.has(nonce)) return refuse(409, "BUSY");
      if (warned.length) return refuse(409, "NO_FORM", { status: "certificate_warning", ...(detailOf({ detail: warned[0] }) ? { detail: warned[0] } : {}) });
      if (!m) return refuse(409, "NO_FORM", { status: "page_changed" });
      Object.assign(r, { node: m.node, limits: limitsOf(m.limits) });
    }
    side.expire(r, state === "code" ? CODE_WAIT_MS : REQUEST_MS);
    const mine = [...openings].filter(([, o]) => o.r === r);
    if (mine.length >= OPENED_MAX) dropOpening(mine[0][0]);
    const receiver = newReceiver(), timer = setTimeout(() => dropOpening(nonce), OPENING_MS), { origin, topOrigin, fields, limits } = r;
    timer.unref?.();
    openings.set(nonce, { r, receiver, origin, topOrigin, fields, timer });
    return done({
      requestId: id, purpose: "human", origin, topOrigin, workspaceId: s.workspaceId || null, projectId: side.projectId, chatId: /^chat:(.+)$/.exec(s.scopeKey || "")?.[1] ?? null,
      agentId: null, reason: "", fields, limits, publicKey: receiver.publicKey,
    });
  },

  deliver(id, { grantId, nonce, origin, entryId, sealed } = {}) {
    const r = requests.get(id);
    if (!r) return missing(id);
    if (typeof grantId !== "string" || !GRANT_FORM.test(grantId) || !fromBase64url(nonce, FORM.openingNonceBytes) || typeof entryId !== "string" || !ENTRY_FORM.test(entryId)) return refuse(400, "BODY");
    if (lost(r)) return refuse(410, "OVER");
    if (r.state === "filling") return refuse(409, "BUSY");
    const opening = openings.get(nonce);
    if (!opening || opening.r !== r) return refuse(410, "NONCE");
    if (origin !== opening.origin) return refuse(409, "ORIGIN");
    const value = opening.receiver.open(sealed, { grantId, nonce, origin, entryId });
    dropOpening(nonce); // a key opens one value, whatever came of it
    if (typeof value?.code === "string") value.code = value.code.replace(/\s/g, "");
    if (!fits(value, opening.fields)) return refuse(400, "SEALED");
    dropOpenings(r);
    clearTimeout(r.timer);
    Object.assign(r, { state: "filling", status: null });
    r.side.tell(r);
    void r.side.carry(r, grantId, opening, value, entryId !== "-");
    return done({ accepted: true });
  },

  decline(id) {
    const r = requests.get(id);
    if (!r) return missing(id);
    if (r.state === "filling") return refuse(409, "BUSY");
    const { origin, side: { s } } = r;
    r.side.over(r);
    return done({ origin, chatId: /^chat:(.+)$/.exec(s.scopeKey || "")?.[1] ?? null });
  },

  outcomes: (id) => (ledger.has(id) ? done({ outcomes: ledger.get(id).outcomes }) : refuse(404, "UNKNOWN")),
};

// ── The person's side (wire.js BROWSER_ROUTES) ───────────────────────────────────────────────────────────────────────────────
const sideAt = (id) => { const s = getBrowser(id); return s?.kind === "user" ? sideOf(s) : null; };
export const personAt = {
  login: (id, { field } = {}) => sideAt(id)?.ask(String(field || "")) ?? refuse(409, "GONE"),
  cancel(id) {
    const side = sideAt(id);
    if (!side) return refuse(409, "GONE");
    if (side.request) side.over(side.request);
    else if (side.s.lock) return refuse(409, "AGENT"); // an agent's sign-in: declined at its card
    return done({ ok: true });
  },
  take(id, offerId, { publicKey } = {}) {
    const taken = sideAt(id)?.offers.take(offerId, publicKey) ?? null;
    return taken === null ? refuse(410, "OVER") : taken ? done(taken) : refuse(400, "BODY");
  },
  discard(id, offerId) { sideAt(id)?.offers.discard(offerId); return done({ ok: true }); },
};
/** The end of the server run: keys and clocks fall. */
export function endPersonRequests() {
  for (const nonce of [...openings.keys()]) dropOpening(nonce);
  for (const r of [...requests.values()]) { clearTimeout(r.timer); r.stop?.abort(); }
  requests.clear();
  ledger.clear();
}
/** Test seam: the side of a browser. */
export const sideForTests = sideOf;
