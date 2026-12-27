// "Save this login?" for one browser a person works in (human.js). The page says once, when a form is sent, which name and which password were typed (field-detector.js `LISTEN`);
// they stay in this process until the person has taken the offer, has turned it down, or it is too old. What a viewer hears of it never holds the password: a device asks for that with a
// key of its own and gets it sealed, once.
//
// WHEN THERE IS NONE. Whenever it is not clear that a person typed this password here and that the website took it: nobody has pressed anything just now; it was not typed since the listener is
// there, or stood in the page before (an agent's, one cbase has filled in); the form stands in a frame of another website or its page can be read on the way; nothing was sent, or nobody has
// answered it; an answer of 400 and more; the form is still there, be it switched off or out of sight, or the page says that it was wrong or that something is amiss; the person has gone
// elsewhere before any of it was known. And an offer that stands is over when the form comes back (`watch`). An agent that comes ends all of it (`drop`). Only the password cbase has just
// suggested counts although nobody typed it: it is known by a hash.
//
// The keeper of the cookies hears "rejected" only where the website has said so. In every other case nobody knows, and it holds back what came from that website (logins/session.js).
import crypto from "node:crypto";
import { shownNow } from "./page.js";
import { amiss, formAgain } from "./outcome.js";
import { sealTo } from "./sealed.js";
import { refusedPlace, sameWebsite } from "./site.js";

export const OFFER_MS = 2 * 60_000;
/** So long a name typed in the step before belongs to the password of the next one, in the same tab and on the same website. */
export const NAME_MS = 2 * 60_000;
/** The form has to be gone by then; whatever it looks like later says nothing about this sending. */
export const GONE_WITHIN_MS = 15_000;
const SURE_MS = 1_000; // so long nothing may change
const LOOK_MS = 250;
const WATCH_MS = 1_000;
const PRESSED_MS = 3_000; // a page that asks for a token first sends its form a moment after the click

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const secret = crypto.randomBytes(32); // of this run of the server: the hash is worth nothing without it
const hashOf = (text) => crypto.createHmac("sha256", secret).update(text).digest("base64");

export class SaveOffers {
  /** `tell(offer)`: to the viewers, `{ id: null }` when there is none any more; `place()`: whose browser it is, `{ workspaceId, projectId }`; `within`: GONE_WITHIN_MS. */
  constructor(s, { tell, place, within = () => GONE_WITHIN_MS }) { Object.assign(this, { s, tell, place, within, name: null, pending: null, offer: null, suggested: null, watched: null }); }

  /** cbase has put this new password into the page. */
  suggest(password) { this.suggested = hashOf(password); }
  /** What stands, as a viewer hears it, or null. */
  get now() { const { offer: o } = this; return o && { id: o.id, ...this.what, until: o.until }; }
  get what() { const { origin, username, kind } = this.offer; return { origin, username, kind, ...this.place() }; }

  /** A form was sent. `at`: where; `ear`: page-listen.js. */
  sent({ targetId }, m, ear) {
    const now = Date.now(), { origin } = m, page = ear.page(targetId);
    if (now - (this.s.humanAt || 0) > PRESSED_MS || !origin || refusedPlace(origin, m.around)) return;
    if (m.kind === "username") { this.name = { targetId, origin, username: m.username, at: now }; return; }
    const ours = m.kind === "new" && this.suggested !== null && hashOf(m.password) === this.suggested;
    if (!m.password || !(ours || m.own)) return void this.giveUp();
    const before = this.name, known = before && before.targetId === targetId && now - before.at <= NAME_MS && sameWebsite(before.origin, origin) ? before.username : "";
    if (this.pending?.origin !== origin) this.giveUp();
    // One press is told of more than once (the button, then the form), and what the page sends may be heard of before that: it counts from the press on.
    const same = this.pending?.targetId === targetId && this.pending.page === page && now - this.pending.at <= PRESSED_MS ? this.pending.since : now;
    this.pending = { targetId, origin, page, kind: m.kind, username: m.username || known, password: m.password, at: now, since: Math.min(same, this.s.humanAt), kept: this.pending?.kept ?? null };
    // Whose the cookies are that come now, the keeper has to know before they do.
    this.pending.kept ||= this.keeper("typing", { login: false });
    void this.follow(this.pending, ear).catch(() => {});
  }
  // The keeper of the browser's sign-ins (logins/session.js) hears of it as of any other: one without an entry of the vault.
  async keeper(what, ...more) {
    const { origin, kept } = this.pending;
    try { await kept; await this.s.logins?.[what](new URL(origin).hostname, ...more); } catch { console.error("[vault] the keeper of the sign-ins was not told"); }
  }

  async follow(p, ear) {
    let gone = 0, wrong = 0, bad = 0;
    const lasts = (since) => since > 0 && Date.now() - since >= SURE_MS;
    while (this.pending === p && Date.now() < p.at + this.within()) {
      await pause(LOOK_MS);
      const seen = ear.after(p.targetId, p).open ? null : await this.look(p, ear);
      if (this.pending !== p) return;
      const came = ear.after(p.targetId, p), now = Date.now(), quiet = seen && !came.open;
      if (came.refused) return this.giveUp("rejected");
      if (came.led) return gone ? this.make(p, ear) : this.giveUp(); // the form had gone already, and the person goes on from there
      wrong = quiet && formAgain({ answers: came.answers, texts: [...seen.lines, ...seen.loud], kind: "login" }) === "rejected" ? wrong || now : 0;
      bad = quiet && !wrong && came.bad ? bad || now : 0;
      gone = quiet && !wrong && !bad && came.answers.length && !stillThere(p.kind, seen) && (seen.kind === "code" || !amiss(seen)) ? gone || now : 0;
      if (lasts(wrong)) return this.giveUp("rejected");
      if (lasts(bad)) return this.giveUp();
      if (lasts(gone)) return this.make(p, ear);
    }
    if (this.pending === p) this.giveUp();
  }
  /** What stands in the tab now; null: it cannot be read. */
  async look({ targetId }, ear) {
    const [seen, holds] = await Promise.all([shownNow(this.s.cdp, targetId).catch(() => null), ear.holds(targetId)]);
    return seen && { ...seen, holds };
  }
  make(p, ear) {
    void this.keeper("typed", "signed_in");
    this.pending = null;
    this.end();
    const id = crypto.randomBytes(16).toString("hex");
    const timer = setTimeout(() => { if (this.offer?.id === id) this.end(); }, OFFER_MS);
    timer.unref?.();
    this.offer = { id, origin: p.origin, username: p.username, kind: p.kind, password: p.password, until: Date.now() + OFFER_MS, timer };
    this.tell(this.now);
    this.watched = this.watch(this.offer, p, ear, ear.page(p.targetId)).catch(() => {});
  }
  // Behind a spinner a form is gone only until the website has answered. When it comes back the password was refused: in the same page at any time, in another one of the website as long as that can
  // still be the answer. Where somebody has led the tab elsewhere it says nothing any more.
  async watch(offer, p, ear, page) {
    for (;;) {
      await pause(WATCH_MS);
      const another = () => ear.page(p.targetId) !== page;
      if (this.offer !== offer || ear.after(p.targetId, p).led || (another() && Date.now() >= p.at + this.within())) return;
      const at = ear.page(p.targetId), seen = await this.look(p, ear);
      if (this.offer !== offer || ear.after(p.targetId, p).led) return;
      if (seen && at === ear.page(p.targetId) && sameWebsite(seen.origin, p.origin) && stillThere(p.kind, seen)) return this.end();
    }
  }
  /** What was sent is not looked after any more. `status` "rejected": the website has refused it; without one nobody can say. */
  giveUp(status = "") {
    if (!this.pending) return;
    void (status ? this.keeper("typed", status) : this.keeper("settled", false));
    this.pending = null;
  }
  end() {
    if (!this.offer) return;
    clearTimeout(this.offer.timer);
    this.offer = null;
    this.tell({ id: null });
  }
  /** Nobody watches any more, or somebody else gets the browser: everything that was remembered goes. `agent`: also what was suggested. */
  drop({ agent = false } = {}) {
    this.name = null;
    this.giveUp();
    this.end();
    if (agent) this.suggested = null;
  }
  /** The tab is gone. */
  closed(targetId) {
    if (this.pending?.targetId === targetId) this.giveUp();
    if (this.name?.targetId === targetId) this.name = null;
  }
  /** → the sealed password and what it is for, once: a device that has heard of the offer by its id alone takes neither website nor name from a page. `null`: there is no such offer (any more); `""`: that is no key, and the offer stays. */
  take(id, publicKey) {
    const { offer: o } = this;
    if (!o || o.id !== id || o.until <= Date.now()) return null;
    const sealed = sealTo(publicKey, { password: o.password }, { offerId: o.id, origin: o.origin, username: o.username });
    if (!sealed) return "";
    const { what } = this;
    this.end();
    return { sealed, ...what };
  }
  discard(id) { if (this.offer?.id === id) this.end(); }
}

/** A page that asks for a code has taken the password; one that asks for a login after a new password was set has taken that. */
function stillThere(kind, { status, kind: form, covered, fresh, holds }) {
  if (holds && form !== "code") return true;
  if (kind === "new") return fresh || ["ambiguous", "unsupported"].includes(status);
  return status === "no_form" ? covered : status !== "" || form !== "code";
}
