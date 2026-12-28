// One approved login into one sign-in page, once. The browser is locked for it (../browsers.js lockBrowser, devtools/BROWSER-LOCK.md): from
// the first step to the last nobody else is attached, watches, types or takes a picture.
//
// THE ORDER, which must not change:
//   1. lock, find the tab, and choose the one to type in: NO OTHER WINDOW MAY EVER HAVE A HANDLE ON IT while a value is in it. A window of the same
//      origin that opened it, was opened by it or shares its opener reads its fields, loads it again and leads it elsewhere, and there is no way
//      to stop its scripts for certain (measured: a promise goes on without them). So only a tab that has been alone all its life is used itself.
//      For any other a new one is opened, a group of its own; the agent's stays as it was, and is loaded again after a success. A window
//      that turns up later ends the filling, and is closed with everything it can have read.
//   2. a clean document: `about:blank`, then the address by GET, from its server, each proven by a new loader id. Straight to the address would not do:
//      where it differs from the one shown only by its fragment, or `pushState` put it there, Chromium stays in the old document, and what an
//      agent planted in it reads along (measured). The document of the form must be the one of THIS navigation: if the page has gone on to another
//      one by itself, that one's address is loaded in the same way.
//   3. measure (page.js), when the page is complete: the exact origins that were approved, no part of the page over a connection with a certificate
//      error, exactly one visible form that sends to its own website. Anything else ends here, and the value was in no page.
//   4. right before each value: still alone, still secure, the form again, the same document at the same address; no navigation of any kind since 3.
//      Then the value goes into exactly the measured field, in a world the page's scripts cannot see; the page function checks the field once more in
//      the same breath (field-detector.js "put"). Not by keys: they go to whatever has the focus.
//   5. send it, ONCE. A page may do that by itself as soon as it has the last value, so what it sends counts from before that one (`expect`), and
//      nothing is sent when it already has. A password is never sent a second time, whatever comes of it.
//   6. what became of it: outcome.js, from what the browser shows. `unknown` rather than a guess. The proof, if one is needed, is a look at the
//      address in a tab beside this one: a second step that is under way here is not disturbed. If the page speaks of one (an approval on the phone, a
//      choice of methods) and is a clean document, it stays as it is, and the person goes on there. If it is not clean it cannot stay, for the password can
//      be read in it: then it is only waited, as long as for any answer, whether the approval comes; after that the person has to sign in by hand.
//   7. leave: a document that had the value is replaced by one loaded by GET, the history, the console and the log are emptied, then unlock; a tab
//      that was only opened for this is closed. In every case, after a crash and after an error too. If that cannot be confirmed the tab is
//      closed, else the browser.
//
// WHERE THE VALUE IS. In the object the caller hands over and in the one message that carries it to the page; JavaScript cannot overwrite a string, so
// what can be done is to let go of it: `forget` empties the object as soon as the last field has it. It is in no error (a failure is a status, the
// protocol's own texts are dropped), no log line, no event.
//
// A PAGE A PERSON STANDS IN (`request.standing`, human.js) is not loaded anew: no agent has been near it since it was loaded, nor near what it was loaded from, nobody else has a handle on it, and what a
// person has reached in it, a second step for example, would be gone. Everything else stays: the lock, a look before each value, one submit, the verdict, the way out.
// That it came from its server is read off what the browser says of its connection. A NEW PASSWORD (`new-password`) goes only into such a page: into the field
// for it and the one that asks for it again, never into the one for the password there is. Nothing is sent, and the page stays as it is, for the
// person goes on there; whoever asked for it takes the password out again before an agent gets the browser.
//
// A ONE-TIME CODE is a request of its own (server/gateway/README.md), and a person may need minutes for it. If the page that asks for it is a clean
// document (new, by GET), everything ends as above and the code goes into it like any other value. If it is not — it stands in the same
// document, or beside the password in one form — loading it anew would lose the sign-in, and handing it back would show the password. Then the
// browser stays locked (`held`) until the code comes, at most CODE_WAIT_MS, or until nobody waits any more (`release`).
import { LOCKED } from "../browser-gate.js";
import { getBrowser, lockBrowser } from "../browsers.js";
import { aboutOf, addressHolds, formAgain, formGone, newTexts, proven, readable, wayOut } from "./outcome.js";
import { openAside, openTab, pickNew } from "./page.js";
import { cameStraight, domainsOf, originOf, sameWebsite } from "./site.js";

/** How long each part may take. `whole` and `leave` together stay below the lock's own deadline. */
export const TIMES = Object.freeze({
  whole: 48_000,
  attach: 3_000,
  load: 20_000, // until the document is there
  form: 8_000, // from then until the form is (a page that builds itself)
  complete: 6_000, // the most a page may take until it is complete (`settled`) before a form in it counts all the same
  itself: 5_000, // the most to wait for whether the page sends the form by itself
  pressed: 400, // so long without a request, and the page is not going to
  pressedCode: 1_500, // the same for a one-time code: a page that sends it by itself often waits a moment after the last digit
  refusal: 1_500, // a form that must not be filled in stays that way for so long
  challenge: 6_000, // for a question that answers itself
  button: 3_000, // until the page lets the button be pressed
  answer: 20_000, // from sending until something is known
  stood: 3_000, // a verdict that is so old then counts, also if the page never comes to rest
  proof: 8_000, // the look at the address beside it
  quiet: 700, // so long nothing may change before it counts
  doubt: 2_500, // the same for an `unknown`: a warning may come late
  busy: 8_000, // the same for what is only a guess (`second_step`, `perhaps`) while the page still waits for an answer: a slow program says little until it is there
  lookOn: 20_000, // so long after the sending a page is looked at on when the proof has shown nothing
  leave: 9_000,
  throwAway: 4_000,
  look: 100,
});
export const CODE_WAIT_MS = 5 * 60_000;
const CLEAN_ROUNDS = 3;
const BUILT_MS = 1_500; // how long a page that was there already is taken to have needed for its form

class Stop extends Error { constructor(status, detail = "") { super(status); this.status = status; this.detail = detail; } }
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const plain = (url) => { try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return ""; } };
/** The tab of a browser that `url` (an address without query and fragment, or a hint) means; `first`: the tabs to prefer, the best one first. */
export function pickTab(targets, url, first = []) {
  const pages = targets.filter((t) => t.type === "page");
  const best = (list) => first.map((id) => list.find((t) => t.targetId === id)).find(Boolean) || list[0] || null;
  const same = url ? pages.filter((t) => plain(t.url) === plain(url)) : [];
  return same.length ? best(same) : first.map((id) => pages.find((t) => t.targetId === id)).find(Boolean) || (pages.length === 1 ? pages[0] : null);
}

const held = new Map(); // browser id → the sign-in that waits for its code

/**
 * Fill in the form in browser `browserId` → `{ status, domains, detail? }`; never throws, never says more. `detail` only with `certificate_warning` (the host it
 * was clicked away for) and `too_long` (how many characters the field takes). `request`: `{ purpose, fields, origin, topOrigin, url,
 * signal }`; `value`: `{ username?, password? }`, `{ code? }` or `{ "new-password" }`, emptied afterwards. For a page a person stands in also `standing`: `{ loaderId, from }`, its document and
 * where the other ends of its connections were (page.js `stands`); `stays()`: may the browser still wait for a code; `put({ targetId, place, nodes })`: a new password is in these
 * fields now. `tab`: the target id it was measured in. `domains`: the websites it has led through, named only for a sign-in that has succeeded.
 */
export async function fillForm(browserId, request, value, { tab = "", times = TIMES, codeWaitMs = CODE_WAIT_MS } = {}) {
  const waiting = held.get(browserId);
  if (waiting && forCode(request)) return waiting.goOn(request, value);
  if (waiting) await waiting.release();
  const run = new Run(browserId, { ...TIMES, ...times }, codeWaitMs);
  return run.whole(request, value, tab);
}
/** Nobody waits for the code any more: the page is left and the browser handed back. */
export const releaseHeld = (browserId) => held.get(browserId)?.release() ?? Promise.resolve();
/** The form a held browser stands at, for the gateway's question what is asked for now; null when it is not held. */
export const measureHeld = (browserId) => held.get(browserId)?.measured() ?? null;

const forCode = (request) => request.purpose === "code" || request.fields?.join() === "code";

const CUT = Symbol("the time was over in the middle of a look");

class Run {
  constructor(browserId, times, codeWaitMs) {
    Object.assign(this, { browserId, times, codeWaitMs, lock: null, page: null, start: "", home: null, windows: new Set(), beside: null, detail: "", typedIn: new Set(), typed: false, sent: false, route: [], secrets: [], carried: [], dialogs: [], requests: new Map(), lastMove: 0, spokeAt: 0, moves: 0, watched: "", places: new Set(), awaited: new Map(), meant: false, led: false, formAfter: 0, before: null, next: "", codeAt: null, standing: null, stays: () => true, keeps: false });
    this.broken = new Promise((_, reject) => { this.stop = (status) => reject(new Stop(status)); });
    this.broken.catch(() => {});
  }
  /** Every wait of a run goes through here: a deadline, a crash or a caller that gave up ends it at once. */
  wait(promise) { return Promise.race([promise, this.broken]); }
  deadline(ms, status) { clearTimeout(this.timer); this.timer = setTimeout(() => this.stop(typeof status === "function" ? status() : status), ms); }

  async whole(request, value, tab) {
    let status = "unknown";
    if (request.stays) this.stays = request.stays;
    try {
      this.lock = await lockBrowser(this.browserId, { onDeadline: () => this.stop("unknown") });
    } catch (e) {
      forget(value);
      // Nothing was in the page. Somebody else signs in here right now, the browser is gone, or something in it cannot be shut out.
      if (e?.code === "BROWSER_WARNED") return { status: "certificate_warning", domains: [], detail: e.hosts[0] };
      return { status: [LOCKED, "BROWSER_BUSY"].includes(e?.code) ? "timeout" : e?.code === "BROWSER_GONE" ? "page_changed" : "unsupported", domains: [] };
    }
    const gaveUp = () => this.stop(this.lost());
    request.signal?.addEventListener("abort", gaveUp, { once: true });
    try {
      this.deadline(this.times.whole, () => (this.sent ? "unknown" : "timeout"));
      if (request.signal?.aborted) throw new Stop(this.lost());
      status = await this.signIn(request, value, tab);
    } catch (e) { status = this.ended(e); } finally {
      request.signal?.removeEventListener("abort", gaveUp);
      forget(value);
    }
    return this.finish(status);
  }
  // With a value in the page nobody can say any more that nothing has happened: a page can have sent it.
  ended(e) {
    const status = e instanceof Stop ? e.status : this.lost();
    this.detail = e?.detail || "";
    return this.typed && ["page_changed", "timeout", "name_missing"].includes(status) ? "unknown" : status;
  }
  // A command failed: the browser or the tab is gone, or the page went away under it.
  lost() { return this.sent || this.typedIn.size ? "unknown" : "page_changed"; }

  async finish(status) {
    clearTimeout(this.timer);
    if (status === "code_needed" && this.codeAt && this.stays() && getBrowser(this.browserId) && this.lock.extend(this.codeWaitMs + this.times.whole)) {
      this.hold();
      return { status, domains: [] };
    }
    status = await this.leave(status);
    return { status, domains: status === "signed_in" ? domainsOf([this.origin, ...this.route]) : [], ...(status === "too_long" ? { detail: this.detail } : {}) };
  }

  // ── Waiting for a one-time code, the browser still locked ──
  hold() {
    this.secrets = this.carried = []; // the page has it, nobody else needs it — so from now on no address can be searched for it (`cleanUp`)
    this.blind = true;
    held.set(this.browserId, this);
    this.holdTimer = setTimeout(() => void this.release(), this.codeWaitMs);
    this.holdTimer.unref?.();
  }
  letGo() { clearTimeout(this.holdTimer); if (held.get(this.browserId) === this) held.delete(this.browserId); }
  async release() { this.letGo(); await this.leave("timeout"); }
  measured() { const { url, origin, topOrigin } = this.codeAt; return { url, origin, topOrigin, fields: ["code"] }; }
  async goOn(request, value) {
    this.letGo();
    this.lock.extend(this.times.whole + this.times.leave);
    let status;
    const gaveUp = () => this.stop("unknown");
    request.signal?.addEventListener("abort", gaveUp, { once: true });
    try {
      this.deadline(this.times.whole, () => (this.sentCode ? "unknown" : "timeout"));
      if (request.signal?.aborted) throw new Stop("unknown");
      const { origin, topOrigin, loaderId } = this.codeAt;
      this.goesOn = true;
      const seen = await this.form(request, this.times.form);
      if (seen.loaderId !== loaderId || request.origin !== origin || request.topOrigin !== topOrigin) throw new Stop("page_changed");
      this.codeAt = null;
      this.secrets.push(value.code);
      status = await this.steps(seen, request, value);
    } catch (e) { status = this.ended(e); } finally {
      request.signal?.removeEventListener("abort", gaveUp);
      forget(value);
    }
    return this.finish(status);
  }

  // ── 1 to 3 ──
  async signIn(request, value, tab) {
    // The tab that was looked at, and no other one that happens to show the same address.
    const target = tab ? this.lock.targets.find((t) => t.targetId === tab) : pickTab(this.lock.targets, request.url);
    if (!target) throw new Stop("page_changed");
    this.targetId = target.targetId;
    this.secrets = [value.password, value.code, value["new-password"]].filter(Boolean);
    this.start = target.url;
    if (request.standing) return this.inPlace(request, value);
    if (request.fields?.includes("new-password")) throw new Stop("unsupported");
    if (!(await this.wait(this.lock.alone(target.targetId)))) {
      ({ targetId: this.targetId } = await this.wait(this.lock.cdp.send("Target.createTarget", { url: "about:blank", background: true })));
      this.home = target.targetId;
    }
    this.watch();
    this.page = await this.enter(this.targetId);
    this.listen();
    if (this.targetId === target.targetId) {
      const { currentIndex, entries } = await this.wait(this.page.send("Page.getNavigationHistory"));
      this.start = entries[currentIndex]?.url || target.url;
    }
    if (plain(request.url) && plain(this.start) !== plain(request.url)) throw new Stop("page_changed");
    // Several tabs are open side by side, as if each were in front; it ends with this session.
    await this.wait(this.page.send("Emulation.setFocusEmulationEnabled", { enabled: true }));
    for (let round = 1; ; round++) {
      await this.load("about:blank");
      await this.load(this.start);
      const seen = await this.form(request, this.times.form);
      if (seen.loaderId === this.loaded) return this.steps(seen, request, value);
      this.start = seen.url; // it went on by itself
      if (round === CLEAN_ROUNDS) throw new Stop("unsupported");
    }
  }
  /** The page is there already, and stays: the same document a person was asked about, complete, and nobody else's. */
  async inPlace(request, value) {
    this.standing = request.standing;
    if (!(await this.wait(this.lock.alone(this.targetId)))) throw new Stop("page_changed");
    this.watch();
    this.page = await this.wait(Promise.race([openTab(this.lock.cdp, this.targetId, { watch: true }), pause(this.times.attach)]));
    if (!this.page) throw new Stop("page_changed"); // a dialog stands open there
    this.listen();
    const { currentIndex, entries } = await this.wait(this.page.send("Page.getNavigationHistory"));
    this.start = entries[currentIndex]?.url || this.start;
    if (plain(request.url) && plain(this.start) !== plain(request.url)) throw new Stop("page_changed");
    await this.wait(this.page.send("Emulation.setFocusEmulationEnabled", { enabled: true }));
    if (!(await this.wait(this.page.stands(this.standing.from)))) throw new Stop("page_changed");
    const top = await this.wait(this.page.top());
    if (top.loaderId !== this.standing.loaderId) throw new Stop("page_changed");
    this.topFrame = top.frameId;
    this.loaded = top.loaderId;
    this.formAfter = BUILT_MS;
    if (request.fields.includes("new-password")) this.pick = pickNew();
    const seen = await this.form(request, this.times.form);
    if (seen.loaderId !== this.loaded || seen.frames.get(seen.place.frameId)?.facts?.worker !== false) throw new Stop("page_changed");
    return this.pick ? this.putNew(seen, value, request.put) : this.steps(seen, request, value);
  }
  async putNew(seen, value, put) {
    const text = value["new-password"], { password, repeat } = seen.nodes;
    fits(seen.form, seen, { password: text });
    put?.({ targetId: this.targetId, place: seen.place, nodes: [password, repeat].filter((n) => n !== null) }); // from here on it may be in there, whatever comes
    for (const node of [password, repeat]) if (node !== null) await this.put(seen, "new-password", node, "password", text, false, "new");
    this.keeps = true;
    return "filled";
  }
  /**
   * Attach to the tab. A dialog that opens between the lock and this moment belongs to nobody, and Chromium then lets nobody attach any more
   * (measured): such a tab is replaced by a new one, which loads the same address.
   */
  async enter(targetId) {
    const { cdp } = this.lock;
    const page = await this.wait(Promise.race([openTab(cdp, targetId, { watch: true }), pause(this.times.attach)]));
    if (page) return page;
    ({ targetId: this.targetId } = await this.wait(cdp.send("Target.createTarget", { url: "about:blank" })));
    await this.wait(cdp.send("Target.closeTarget", { targetId }));
    return this.wait(openTab(cdp, this.targetId, { watch: true }));
  }
  // The browser around the tab: it ends, or a window is there that has a handle on it. That one is a page of the website, from its server; it is
  // closed at the end all the same (`leave`), for what it can have read.
  watch() {
    this.lock.cdp.onEvent(({ method, params: p, sessionId }) => {
      if (sessionId) return;
      const { targetId, openerId } = p?.targetInfo || {};
      if (openerId && (openerId === this.targetId || this.windows.has(openerId)) && !this.windows.has(targetId)) {
        this.windows.add(targetId);
        this.stop(this.typed ? "unknown" : "unsupported");
        if (held.get(this.browserId) === this) void this.release();
      }
      if (p?.targetId !== this.targetId) return;
      if (method === "Target.targetCrashed") this.stop(this.lost());
      if (method === "Target.targetDestroyed") { this.closed = true; this.stop(this.lost()); }
    });
  }

  listen() {
    const { page } = this;
    page.on((m) => {
      const p = m.params || {};
      switch (m.method) {
        case "Page.javascriptDialogOpening":
          // "Leave this page?" yes; everything else no. What it says may be the website's answer.
          this.spokeAt = Date.now();
          // A frame of somebody else's has no say in it.
          if (p.type !== "beforeunload" && this.sent && (p.frameId ? [this.topFrame, this.place?.frameId].includes(p.frameId) : m.sessionId === page.sessionId && originOf(p.url) === this.origin)) this.dialogs.push(String(p.message).slice(0, 300));
          void page.send("Page.handleJavaScriptDialog", { accept: p.type === "beforeunload" }, m.sessionId).catch(() => {});
          break;
        case "Inspector.targetCrashed": if (m.sessionId === page.sessionId) this.stop(this.lost()); break;
        case "Page.frameNavigated":
          if (p.frame.id === this.watched) this.moves += 1;
          if (p.frame.parentId || m.sessionId !== page.sessionId) break;
          this.moves += 1;
          this.places.add(p.frame.loaderId);
          this.awaited.get(p.frame.loaderId)?.();
          this.lastMove = Date.now();
          this.meant = false;
          if (this.sent && originOf(p.frame.url)) this.route.push(originOf(p.frame.url));
          for (const q of this.requests.values()) if (q.loaderId !== p.frame.loaderId) q.done = true; // nobody hears of the old page's any more
          break;
        // A page says so before it goes elsewhere (a form, a script, a refresh). Whoever leads it away from outside does not (measured).
        case "Page.frameRequestedNavigation": case "Page.frameScheduledNavigation": this.meant = true; break;
        case "Page.navigatedWithinDocument": if (p.frameId === this.topFrame || p.frameId === this.watched) this.moves += 1; this.lastMove = Date.now(); break;
        case "Network.requestWillBeSent": this.request(p, m.sessionId); break;
        case "Network.responseReceived": this.answered(p, p.response.status); break;
        case "Network.loadingFailed": this.answered(p); break;
        default:
      }
    });
  }
  // What the page sends once the last value is in it (or is about to be). `sure`: it carries that value, so it is the submit. A site that disguises the
  // value has none; then everything counts that its own page sends to the website.
  request(p, sessionId) {
    if (!this.sent) return;
    const { method, url, postData, hasPostData } = p.request, o = originOf(url), doc = p.type === "Document", top = doc && p.frameId === this.topFrame;
    if (top && o) this.route.push(o);
    const known = this.requests.get(p.requestId);
    if (known) { if (p.redirectResponse) known.statuses.push(p.redirectResponse.status); return; }
    if (top && !this.meant) this.led = true;
    const ours = [this.topFrame, this.watched].includes(p.frameId) || (this.page.ownerOf(sessionId) && this.page.ownerOf(sessionId) === this.place.sessionId);
    if (!ours || !["Document", "XHR", "Fetch"].includes(p.type) || this.page.again(p.requestId)) return;
    const carries = (text) => Boolean(text) && this.carried.some((v) => addressHolds(text, v));
    const q = { doc, get: method === "GET", own: Boolean(o) && sameWebsite(o, this.origin), loaderId: p.loaderId, statuses: [], done: false, sure: carries(url) || carries(postData), asking: false };
    this.requests.set(p.requestId, q);
    this.lastMove = Date.now();
    if (!hasPostData || postData !== undefined) return;
    q.asking = true; // a long body is not told along with it
    void this.page.send("Network.getRequestPostData", { requestId: p.requestId }, sessionId).then((r) => { q.sure ||= carries(r.postData); }, () => {}).then(() => { q.asking = false; });
  }
  answered({ requestId }, status) {
    const q = this.requests.get(requestId);
    if (!q) return;
    if (status && !q.done) q.statuses.push(status);
    q.done = true;
    this.lastMove = Date.now();
  }
  /** The answers to the submit, with those of its redirects → `{ answers, open }`; `open`: one is still to come. */
  get submit() {
    const all = [...this.requests.values()], sure = all.filter((q) => q.sure), these = sure.length ? sure : all.filter((q) => !q.get && q.own);
    return { answers: these.flatMap((q) => q.statuses), open: all.some((q) => q.asking) || these.some((q) => !q.done) };
  }

  // A new document from its server. A navigation inside the old one has no loader id.
  async load(url) {
    const late = pause(this.times.load).then(() => null);
    const done = await this.wait(Promise.race([this.page.send("Page.navigate", { url }), late]));
    if (!done) throw new Stop("timeout");
    if (/^net::ERR_(CERT|SSL)/.test(done.errorText || "")) throw new Stop("unsupported");
    // An answer without a document (204, a download) leaves the old one where it is.
    if (done.errorText === "net::ERR_ABORTED") throw new Stop("page_changed");
    if (done.errorText) throw new Stop("timeout"); // nobody answers there
    if (!done.loaderId || done.isDownload) throw new Stop("page_changed");
    // The answer comes before the document is in its place; a second navigation in between is swallowed (measured, behind a dismissed dialog).
    if ((await this.wait(Promise.race([this.placed(done.loaderId).then(() => true), late]))) === null) throw new Stop("timeout");
    this.topFrame = done.frameId;
    this.loaded = done.loaderId;
  }

  placed(loaderId) { return new Promise((done) => { if (this.places.has(loaderId)) done(); else this.awaited.set(loaderId, done); }); }

  // Look until the form that is wanted is there and stays the same for two looks. → what `scan` saw.
  async form(request, ms) {
    this.watched = "";
    const until = Date.now() + ms;
    let last = null, status = "page_changed", patience = until, sure = 0;
    for (;;) {
      const { moves, page } = this;
      const complete = page.settled() || Date.now() - page.placedAt > Math.min(this.times.complete, ms / 2); // before, a script may not have taken the form over yet
      const seen = await this.look({ hit: true }, until);
      if (!seen && Date.now() >= until) throw new Stop(status); // no time was left to look
      if (seen && !seen.status) {
        const key = identity(seen);
        if (!this.formAfter) this.formAfter = Date.now() - page.placedAt;
        // What is still on its way from a host nobody has heard of could read the value.
        if (key === last && complete && page.expectsCode) status = "timeout";
        else if (key === last && complete) {
          if (!seen.captcha) return this.approved(seen, request, moves);
          status = "captcha"; // perhaps it answers itself
          if (patience === until) patience = Math.min(until, Date.now() + this.times.challenge);
          if (Date.now() > patience) throw new Stop(status);
        }
        last = key;
      } else {
        last = null;
        const now = seen && seen.status !== "no_form" ? seen.status : "page_changed"; // there was a form when it was approved
        if (now !== status || now === "page_changed" || !complete) sure = Date.now();
        status = now;
        if (Date.now() - sure > this.times.refusal) throw new Stop(status); // it does not become another one by waiting
      }
      if (Date.now() > until) throw new Stop(status);
      await this.wait(pause(this.times.look));
    }
  }
  // null: the page cannot be read at the moment, because it is just being replaced; while its server lets a new document wait, Chromium answers
  // nothing about the old one (measured), hence `until`. Without a browser it never can be read again.
  look(options, until = Date.now() + this.times.load) {
    const seen = this.page.scan({ ...options, after: this.passed, ...(this.pick ? { pick: this.pick } : {}) }).catch(() => { if (!getBrowser(this.browserId)) throw new Stop(this.lost()); return null; });
    return this.wait(Promise.race([seen, pause(Math.max(0, until - Date.now())).then(() => null)]));
  }
  // Is this what was approved?
  approved(seen, request, moves) {
    if (seen.origin !== request.origin || seen.topOrigin !== request.topOrigin) throw new Stop("page_changed");
    const wanted = forCode(request);
    if (Boolean(this.pick) !== (seen.form.kind === "new")) throw new Stop("page_changed");
    if (wanted ? seen.form.kind !== "code" && !(this.goesOn && seen.form.code.length) : seen.form.kind === "code") throw new Stop("page_changed");
    this.trusted(seen);
    this.origin = seen.origin;
    this.pin(seen, moves);
    return seen;
  }
  // From this look on nothing may move, neither the page nor the frame of the form: `moves` is what had been counted when it began.
  pin(seen, moves) { this.pinned = moves; this.watched = seen.place.frameId; this.place = seen.place; }
  /** The documents of the page and of the form came from their servers, over a connection without a certificate error. */
  trusted(seen) {
    const { documents } = this.page;
    this.unbroken();
    for (const [loaderId, url] of [[seen.loaderId, seen.url], [seen.place.loaderId, seen.place.url]]) {
      if (/^about:srcdoc/.test(url)) continue; // written by the page around it
      const d = documents.get(loaderId);
      if (!d || d.worker) throw new Stop("unsupported");
      // Over https: without an error of THIS connection's certificate, one that somebody clicked away before included. Over http (site.js: only this
      // machine and projects): straight from there, not through somebody in between. A proxy of the profile's the lock refuses already.
      if (new URL(url).protocol === "https:" ? !d.secure : !cameStraight(url, d.from)) throw new Stop("unsupported");
    }
  }

  // Neither the page nor any part of it, a script of another host's included, came over a connection somebody could have written into: a certificate
  // warning that was clicked away stays so for its host, and what comes from there runs in the page.
  unbroken() { if (this.page.insecure) throw new Stop(this.typed ? "unknown" : "unsupported"); }

  // ── 4 to 6 ──
  async steps(seen, request, value) {
    for (let step = 0; step < 3; step++) {
      const { form } = seen;
      // Without a name in the value the one the page has filled in stays. A page that has none: the login has nothing for it, or the field is new.
      if (form.username !== null && !value.username && !seen.fact.username.filled) throw new Stop(request.fields?.includes("username") ? "name_missing" : "page_changed");
      if (form.password !== null && !value.password && !(this.goesOn && seen.fact.password.filled)) throw new Stop("page_changed");
      const { texts } = await this.said(seen, seen.place.frameId);
      this.before ||= texts;
      const before = { texts, loaderId: seen.loaderId };
      const puts = [];
      fits(form, seen, value);
      if (form.username !== null && value.username) puts.push(["username", seen.nodes.username, seen.fact.username.type, value.username]);
      if (form.password !== null && value.password) puts.push(["password", seen.nodes.password, "password", value.password]);
      if (value.code) puts.push(...codeParts(value.code, seen));
      const kind = value.code ? "code" : form.kind;
      const waits = form.kind === "login" && form.code.length > 0 && !value.code; // the three together: filled in, not sent, until the code is there
      this.carried = [value.code || value.password || value.username].filter(Boolean);
      for (const [i, [what, node, type, text]] of puts.entries()) {
        const last = i === puts.length - 1;
        if (last) this.expect(seen);
        await this.put(seen, what, node, type, text, last, kind);
      }
      if (!puts.length) this.expect(seen);
      if (form.kind !== "username") forget(value);
      if (kind === "code") this.sentCode = true;
      if (!(await this.sentItself(seen, kind))) {
        if (waits) { this.codeAt = seen; return "code_needed"; }
        await this.send(seen, kind);
      }
      this.passed ||= kind === "login";
      const next = await this.judge(kind, before, seen);
      if (typeof next === "string") return next;
      seen = next;
      this.trusted(seen);
      this.pin(seen, this.nextMoves);
    }
    return "unknown";
  }

  // Everything once more, then the value.
  async put(seen, what, node, type, text, last, kind) {
    let now = null;
    for (const until = Date.now() + this.times.form; ; await this.wait(pause(this.times.look))) {
      if (!this.page.expectsCode) now = await this.look({ hit: true });
      if (!this.page.expectsCode) break;
      if (Date.now() > until) throw new Stop("timeout");
    }
    if (!now || now.status || identity(now) !== identity(seen)) throw new Stop(now?.status === "foreign_frame" ? "foreign_frame" : "page_changed");
    if (!(await this.wait(this.lock.alone(this.targetId)))) throw new Stop("unsupported"); // the browser is asked, so what it has announced is here
    this.unbroken();
    if (this.moves !== this.pinned) throw new Stop("page_changed");
    const before = this.typed;
    if (what !== "username") { this.typedIn.add(seen.place.loaderId).add(seen.loaderId); this.typed = true; }
    const like = what === "code" ? "code" : what === "username" ? "name" : "";
    const done = await this.wait(this.page.ask(seen.place, "put", { value: text, origin: seen.origin, href: seen.place.href, type, action: seen.formAction, like, part: what === "code" && seen.form.code.length > 1, last }, [node]));
    if (done === "ok" || done === "same") return;
    if (done !== "refused") { this.typed = before; throw new Stop("page_changed"); } // it was never in the field
    if (!this.went(kind)) throw new Stop("unsupported"); // else the page has sent it and emptied the field
  }
  // From here on what the page sends counts: before the last value goes in, for it may send that by itself.
  expect(seen) {
    this.origin = seen.origin;
    this.requests.clear(); this.dialogs = [];
    this.sent = true;
    this.meant = this.led = false;
    this.lastMove = Date.now();
  }
  // Has the form gone out? A look at a name while it is typed is no submit.
  went(kind) {
    return [...this.requests.values()].some((q) => (q.doc || kind === "code" ? !q.get || q.sure : kind === "login" && q.sure));
  }
  /**
   * Has the page sent the form when it had the last sign, or is it about to? It may ask for something first (a token) and send then: as long as it is
   * loading anything it is waited for.
   */
  async sentItself(seen, kind) {
    const from = Date.now(), quiet = kind === "code" ? this.times.pressedCode : this.times.pressed;
    for (;;) {
      await this.wait(pause(this.times.look));
      if (this.went(kind)) return true;
      const loads = [...this.requests.values()].some((q) => !q.done || q.asking);
      if (Date.now() - from > this.times.itself || (!loads && Date.now() - Math.max(from, this.lastMove) >= quiet)) break;
    }
    const now = await this.lookAgain(kind);
    return !now || identity(now) !== identity(seen);
  }
  // A look that shows nothing says nothing: a page that is just rebuilding itself cannot be read for a moment, and its form still waits for the button.
  async lookAgain(kind) {
    for (const until = Date.now() + this.times.button; ; await this.wait(pause(this.times.look))) {
      const now = await this.look({ hit: false });
      if (now || this.went(kind) || Date.now() >= until) return now;
    }
  }
  async send(seen, kind) {
    const until = Date.now() + this.times.button;
    const now = await this.lookAgain(kind); // the button may be another one since the fields are full
    if (this.went(kind)) return; // meanwhile, by itself
    if (!now || identity(now) !== identity(seen)) throw new Stop("page_changed");
    this.unbroken();
    const { button, last } = now.nodes;
    for (;;) {
      const done = await this.wait(this.page.ask(seen.place, "submit", { button: button !== null, origin: seen.origin, action: now.action }, button === null ? [last] : [button, last]));
      if (done === "ok") return;
      if (done === "enter") {
        for (const type of ["keyDown", "keyUp"]) await this.wait(this.page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) }, seen.place.sessionId));
        return;
      }
      if (done !== "disabled" || Date.now() > until) throw new Stop(done === "disabled" || done === "invalid" ? "unsupported" : "page_changed");
      await this.wait(pause(this.times.look));
    }
  }

  /** What the page says in plain sight, in the frame of the form and around it. */
  async said(seen, frameId) {
    const places = [seen.top, ...(frameId === seen.top.frameId ? [] : [seen.frame(frameId)])].filter(Boolean);
    return { places, texts: await this.wait(Promise.all(places.map((p) => this.page.text(p, plain(this.start))))) };
  }

  /** What became of the form. → a status, or the next form of the same sign-in (`scan`). */
  async judge(kind, before, seen) {
    const until = Date.now() + this.times.answer, lookOn = Date.now() + this.times.lookOn;
    let last = "", since = 0, stands = null, doubted = "";
    for (;;) {
      await this.wait(pause(this.times.look));
      if (doubted && Date.now() >= lookOn) return "unknown";
      // The time is over. What has stood there for some seconds counts, whatever the page is still doing.
      if (Date.now() >= until) return stands && (Date.now() - since >= this.times.stood || ["code_needed", "captcha", "other_site", "second_step"].includes(stands.status)) ? this.proofOf(stands) : "unknown";
      const { moves } = this;
      const now = await this.look({ hit: false }, until);
      if (this.led) return "unknown"; // somebody else has led the page away: what it shows is no answer to the form
      this.nextMoves = moves;
      const verdict = now ? await this.wait(Promise.race([this.verdict(kind, before, seen, now), pause(Math.max(this.times.look, until - Date.now())).then(() => CUT)])) : null;
      if (verdict === CUT || (!now && Date.now() >= until)) continue; // no time was left to look: what stood there before still does
      stands = verdict;
      const key = verdict ? `${verdict.status || "next"} ${now.loaderId} ${now.url}` : "";
      if (key !== last) { last = key; since = Date.now(); }
      if (key && key === doubted) continue; // the proof has had its say about that
      const still = Date.now() - Math.max(since, this.lastMove, this.page.movedAt);
      // Nothing is said about a page that is still being built, or while the website has not answered.
      if (verdict && !verdict.waits && !this.submit.open && this.page.settled() && still >= this.rest(verdict)) {
        const end = await this.proofOf(verdict);
        if (end !== "unknown" || !["in", "perhaps"].includes(verdict.status)) return end;
        doubted = key;
      }
    }
  }
  // How long a page must have been quiet before a verdict counts.
  rest({ status }) {
    if (status === "unknown") return this.times.doubt;
    return ["second_step", "perhaps"].includes(status) && this.page.waits ? this.times.busy : this.times.quiet;
  }
  async verdict(kind, before, seen, now) {
    this.next = "";
    const { answers } = this.submit, answered = answers.length > 0 || this.dialogs.length > 0;
    const { texts } = await this.said(now, seen.place.frameId);
    const old = [...this.before, ...before.texts], fresh = newTexts(before.texts, texts), signOut = texts.some((t) => t?.signOut) && !old.some((t) => t?.signOut);
    const way = wayOut({ before: old, now: texts, here: sameWebsite(now.topOrigin, seen.topOrigin) });
    // The form that was sent, or another one that only looks like it? A website may show it again under another address, or on another host of its own.
    const again = () => (now.form.fields.join() !== seen.form.fields.join() ? "unknown"
      : formAgain({ answers, texts: [...fresh.start, ...fresh.loud, ...this.dialogs], left: seen.form.left, kind }));
    // Beside a way out in sight a field for an address is no first step, whatever the title still says: a colleague is invited. A password or a code asks for `more`.
    const inside = kind !== "username" && signOut && way && now.asks !== "must" && (now.status ? ["unsupported", "ambiguous"].includes(now.status) : now.form.kind === "username");
    if (!now.status && !inside) {
      const here = now.origin === seen.origin && now.topOrigin === seen.topOrigin;
      if (now.form.kind === "code") {
        if (kind === "code") return answered ? { status: again() } : null;
        if (signOut) return { status: "unknown" }; // somebody who is in is asked for no code
        if (!here) return this.elsewhere(now);
        // A tab that would be closed is kept until then, too, and one whose field nobody would know for that of a code who comes anew.
        this.codeAt = this.home || now.form.late || !this.clean(now) ? now : null;
        return { status: "code_needed" };
      }
      if (!here) return answered && sameWebsite(now.origin, seen.origin) && sameWebsite(now.topOrigin, seen.topOrigin) && again() === "rejected" ? { status: "rejected" } : this.elsewhere(now);
      if (kind === "username" && now.form.kind === "login") return { next: now };
      if (!answered) return null; // it is still the same form, and nobody has said anything
      if (kind === "login" && now.form.code.length && !seen.form.code.length) return this.codeBeside(now);
      const status = again();
      return { status: status === "unknown" && now.captcha ? "captcha" : status };
    }
    if (now.captcha && now.status !== "no_form" && !inside) return { status: "captcha" };
    if (now.status !== "no_form" && !inside) return answered ? { status: now.status === "captcha" ? "captcha" : "unknown" } : null;
    if (now.captcha) return { status: "captcha" };
    if (!answered) return null;
    if (kind === "username") return { status: "unknown" };
    const d = now.loaderId === before.loaderId ? null : this.page.documents.get(now.loaderId);
    const status = formGone({ answers, status: d?.status || 0, fresh, about: aboutOf(before.texts, texts), says: texts.some((t) => t?.lines.length), signOut, way, asks: now.asks, legible: readable([...before.texts, ...texts]), dialogs: this.dialogs });
    if (status === "second_step") return this.secondStep(now);
    // Whether to stay signed in: the password was taken, and the answer is the agent's, on that page or, if it cannot stay, from the address of the sign-in.
    if (status === "stay") this.next = this.clean(now) ? now.url : this.start;
    return status && { status };
  }
  // The same form asks for a one-time code now that name and password have been sent. If they still stand there the code is all that is missing, and the
  // browser stays locked for it (`hold`). If not, all three would have to go in once more, and the password is gone.
  codeBeside(now) {
    if (!now.fact.password?.filled || (now.form.username !== null && !now.fact.username.filled)) return { status: "second_step" };
    this.codeAt = now;
    return { status: "code_needed" };
  }
  // The page speaks of something more. A clean one stays, and in a tab that will be closed its address goes to the agent's. In another one the password
  // can still be read: it has to go, and until then the approval may come (`waits`).
  secondStep(now) {
    const clean = this.clean(now);
    this.next = clean ? now.url : "";
    return { status: "second_step", waits: !clean };
  }
  // Another website asks now, and it will be asked about in the agent's tab.
  elsewhere({ url }) { this.next = url; return { status: "other_site" }; }
  // A verdict that is not yet one: `in`, `perhaps`, `stay` and `wrong` (outcome.js `formGone`). In a tab that will be closed the sign-in must hold without it.
  async proofOf({ next, status }) {
    if (next) return next;
    if (status === "in" && !this.home) return "signed_in";
    if (!["in", "perhaps", "stay", "wrong"].includes(status)) return status;
    const shows = await this.proof();
    if (status === "wrong") return shows === "out" ? "rejected" : "unknown";
    return shows === "in" ? "signed_in" : "unknown";
  }
  /** What the address of the sign-in shows now to somebody who comes anew → `in`, `out` or `unknown` (outcome.js `proven`). */
  async proof() {
    const until = Date.now() + this.times.proof;
    const page = this.beside = await this.wait(openAside(this.lock.cdp));
    try {
      const go = await this.wait(Promise.race([page.send("Page.navigate", { url: this.start }), pause(this.times.proof)]));
      if (!go?.loaderId || go.errorText) return "unknown";
      for (let last = "", since = 0; Date.now() < until; await this.wait(pause(this.times.look))) {
        const seen = await this.wait(Promise.race([page.scan().catch(() => null), pause(Math.max(0, until - Date.now()))]));
        if (!seen) continue;
        const text = await this.wait(page.text(seen.top, plain(this.start)));
        const shows = proven({ asks: seen.asks, form: seen.status || seen.form.kind, status: page.documents.get(seen.loaderId)?.status || 0, text, before: this.before, here: sameWebsite(seen.topOrigin, originOf(this.start)) });
        if (shows === "out") return shows;
        if (shows !== last) { last = shows; since = Date.now(); }
        // A form needs its time to appear: at least as long as it did before.
        if (page.settled() && Date.now() - page.placedAt > 1.5 * this.formAfter && Date.now() - Math.max(since, page.movedAt) >= this.times.quiet) return shows;
      }
      return "unknown";
    } finally { await page.close(); this.beside = null; }
  }
  /** A document that never had the value: another one than those it was typed into, fetched by GET. */
  clean({ loaderId, url }) {
    return !this.typedIn.has(loaderId) && (!loaderId || this.page.documents.get(loaderId)?.method === "GET") && !this.secrets.some((s) => addressHolds(url, s));
  }

  // ── 7 ──
  async leave(status) {
    clearTimeout(this.timer);
    this.broken = new Promise(() => {}); // cleaning up is not stopped by what ended the run
    this.carried = [];
    try {
      if (getBrowser(this.browserId)) {
        for (const id of this.windows) await this.lock.cdp.send("Target.closeTarget", { targetId: id }).catch(() => {}); // each may name more
        void this.beside?.close();
        if (this.home) {
          if (!this.closed) await this.throwAway();
          const to = ["other_site", "second_step", "unknown"].includes(status) && !this.secrets.some((x) => addressHolds(this.next, x)) ? this.next : "";
          if (status === "signed_in" || to) await Promise.race([this.renew(to).catch(() => {}), pause(this.times.leave)]);
        } else if (!this.closed && !this.keeps) {
          const done = await Promise.race([this.cleanUp(status).catch(() => null), pause(this.times.leave)]);
          if (!done) await this.throwAway();
          else status = done;
        }
      }
    } catch { /* the browser is gone */ } finally {
      this.secrets = [];
      this.typedIn.clear();
      this.codeAt = null;
      await this.lock.unlock().catch(() => {});
    }
    return status;
  }
  // The agent's tab, if it still is on that website, is loaded again: it shows what one sees who is signed in. Nothing of the value was ever in it. `to`: the
  // address where another website goes on asking.
  async renew(to) {
    const { cdp } = this.lock;
    const url = (await cdp.send("Target.getTargets")).targetInfos.find((t) => t.targetId === this.home)?.url;
    if (!url || !originOf(url) || !sameWebsite(originOf(url), this.origin)) return;
    const page = await Promise.race([openTab(cdp, this.home, { watch: true }), pause(this.times.attach)]);
    if (!page) return; // a dialog, see `enter`
    page.on((m) => { if (m.method === "Page.javascriptDialogOpening") void page.send("Page.handleJavaScriptDialog", { accept: m.params.type === "beforeunload" }, m.sessionId).catch(() => {}); });
    if (url.includes("#")) await page.send("Page.navigate", { url: "about:blank" }); // to the same address with a fragment nothing would be loaded
    await page.send("Page.navigate", { url: to || url });
    for (const end = Date.now() + this.times.leave / 2; Date.now() < end && !page.settled();) await pause(this.times.look);
  }
  async cleanUp(status) {
    if (!this.page || (this.standing && !this.typedIn.size)) return status; // nothing was loaded, or it is the person's page and nothing secret has been in it
    const { page } = this;
    const go = async (url) => {
      const r = await page.send("Page.navigate", { url });
      if (!r.loaderId) throw new Error("not left");
      await this.placed(r.loaderId);
    };
    let reloaded = false;
    const now = await Promise.race([page.top().catch(() => null), pause(1000).then(() => null)]);
    if (!now || !this.clean(now) || /^about:|^chrome-error:/.test(now.url) || (this.blind && /[?#]/.test(now.url))) {
      // Where to: the page after the sign-in by its own address, without what it carries if it cannot be searched; else the sign-in page, as it was found.
      // Who was only asked whether to stay signed in goes to where the proof has seen the inside.
      const there = status === "signed_in" && this.next ? this.next : status === "signed_in" && now && originOf(now.url) ? (this.blind ? plain(now.url) : now.url) : this.start;
      await go("about:blank");
      const to = this.secrets.some((s) => addressHolds(there, s)) ? this.start : there;
      if (!this.secrets.some((s) => addressHolds(to, s))) { reloaded = true; await Promise.race([go(to).then(() => this.spoken(this.times.leave / 2)).catch(() => {}), pause(this.times.leave / 2)]); }
    }
    // Right after a change of the process behind the tab Chromium answers "not attached to an active page" for a moment.
    for (let i = 0; ; i++) {
      try { await page.send("Page.resetNavigationHistory"); break; } catch (e) { if (i >= 40) throw e; }
      await pause(50);
    }
    await page.send("Runtime.discardConsoleEntries").catch(() => {});
    await page.send("Log.clear").catch(() => {});
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    const { currentIndex, entries } = await page.send("Page.getNavigationHistory");
    const last = await page.top();
    if (entries.length > 1 && currentIndex > 0) throw new Error("the history is still there");
    if (!this.clean(last) && !/^about:|^chrome-error:/.test(last.url)) throw new Error("not left");
    // A website that remembers the sign-in only in the page has just forgotten it: the agent stands in front of the form again.
    const seen = status === "signed_in" && reloaded ? await Promise.race([page.scan().catch(() => null), pause(1000)]) : null;
    return seen && (!seen.status || seen.status === "ambiguous") ? "unknown" : status;
  }
  // A page that greets with a dialog does so while somebody is attached. One that opens between the holder and those who come back belongs to nobody
  // (see `enter`): the agent would have lost its tab.
  async spoken(ms) {
    for (const end = Date.now() + ms; Date.now() < end && (!this.page.settled() || Date.now() - Math.max(this.page.loadedAt, this.spokeAt, this.page.movedAt) < Math.max(this.times.quiet, 1.5 * this.formAfter));) await pause(this.times.look);
  }
  // The tab cannot be cleaned: it goes. The browser keeps one, or it would end with it. If even that fails the whole browser goes.
  async throwAway() {
    const { cdp } = this.lock;
    const gone = async () => {
      const pages = (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
      if (pages.length === 1) await cdp.send("Target.createTarget", { url: "about:blank" });
      await cdp.send("Target.closeTarget", { targetId: this.targetId });
      for (let i = 0; i < 40; i++) {
        if (!(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === this.targetId)) return true;
        await pause(50);
      }
      return false;
    };
    if (await Promise.race([gone().catch(() => false), pause(this.times.throwAway).then(() => false)])) return;
    await cdp.send("Browser.close").catch(() => {});
  }
}

// Lets go of the values of a request: the object is the caller's, too.
function forget(value) { for (const k of Object.keys(value || {})) value[k] = ""; }
/** The same form in the same document? */
const identity = (s) => (s.status ? s.status : [s.loaderId, s.url, s.place.href, s.origin, s.topOrigin, s.place.frameId, s.place.loaderId, s.form.kind, s.formAction, s.nodes.username, s.nodes.password, s.nodes.repeat, s.nodes.code.join(".")].join(" "));
// A field that takes fewer characters than the value has: the website has only ever seen the beginning of it, and what it makes of the whole nobody knows.
// Cutting it would send something nobody has approved.
function fits(form, seen, value) {
  for (const name of ["username", "password"]) {
    const most = form[name] === null ? -1 : seen.fact[name].max;
    if (value[name] && most >= 0 && value[name].length > most) throw new Stop("too_long", String(most));
  }
}
// One field, or one box per sign.
function codeParts(code, seen) {
  const nodes = seen.nodes.code, facts = seen.fact.code;
  if (nodes.length === 1) return [["code", nodes[0], facts[0].type, code]];
  const signs = [...code.replace(/[\s-]/g, "")];
  if (signs.length !== nodes.length) throw new Stop("unsupported");
  return nodes.map((n, i) => ["code", n, facts[i].type, signs[i]]);
}
