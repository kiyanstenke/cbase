// "Save this login?" for what a person typed into a sign-in form of the native browser and sent. Part of autofill.js.
//
// Name and password are read once, when the button goes down or Enter is pressed, never with a key. They stay in this process until the form is gone, at most GONE_WITHIN_MS, and as an offer at
// most OFFER_MS; the chip learns website and name. One offer at a time.
//
// WHEN THERE IS NONE. Whenever it is not clear that the website took it: the form is still there or comes back, the answer was an error, the page cannot be asked; when cbase filled the password in itself; when the
// person has answered the same question before; without a vault, and for a website they do not want to be asked about.
import crypto from "node:crypto";
import { sameWebsite } from "./rules.js";

export const OFFER_MS = 2 * 60_000;
/** So long a name typed in the step before belongs to the password of the next one, in the same tab and on the same website. */
export const NAME_MS = 2 * 60_000;
/** The form has to be gone by then; whatever it looks like later says nothing about this sending. */
export const GONE_WITHIN_MS = 15_000;
const LOOK_MS = 500;
const SURE = 3; // looks in a row

export function saveOffers({ ask, originOf, allowed, logins, changed, now, later, stop }) {
  const secret = crypto.randomBytes(32); // of this run of the app: a hash without it is worth nothing
  const hash = (...parts) => crypto.createHmac("sha256", secret).update(JSON.stringify(parts)).digest("base64");
  const answered = new Set(); // what the person has decided about
  let name = null, pending = null, offer = null, timer = null, over = null, back = null;

  function giveUp() { stop(timer); timer = pending = null; }
  function end() { if (!offer) return; stop(over); stop(back); over = back = offer = null; changed(); }

  /** `at`: where the button of the mouse went down, null: Enter. */
  async function pressed(tab, at) {
    const { document, served } = tab, sent = await ask(tab, "sent", { at }); // asked at once, in the turn of the input itself
    // The page may be gone by the time it has answered, the answer was read in it before. It said itself whose it is, and so did the browser at the start of this turn.
    if (!sent || typeof sent.password !== "string" || typeof sent.username !== "string" || !["login", "username", "new"].includes(sent.kind)) return;
    if (tab.gone || (tab.document === document && originOf(tab, sent) === null)) return;
    const at_ = now(), { origin, kind, username, password } = sent;
    if (kind === "username") { name = { tab, origin, username, at: at_ }; return; }
    giveUp();
    if (tab.put?.has(hash(origin, password))) return; // cbase filled it in
    const known = name && name.tab === tab && at_ - name.at <= NAME_MS && sameWebsite(name.origin, origin) ? name.username : "";
    pending = { tab, origin, served, kind, username: username || known, password, at: at_, gone: 0 };
    if (answered.has(hash(origin, pending.username, password))) { pending = null; return; }
    follow(pending);
  }
  function follow(p) {
    timer = later(async () => {
      const { document } = p.tab, still = await ask(p.tab, "still", { kind: p.kind });
      if (pending !== p) return;
      if (now() - p.at > GONE_WITHIN_MS) { giveUp(); return; }
      // An error page of the browser has no origin, and a page that is going says nothing.
      p.gone = still === false && p.tab.document === document && !p.tab.loading() && /^https?:/.test(p.tab.origin() ?? "") ? p.gone + 1 : 0;
      if (p.gone < SURE) { follow(p); return; }
      await make(p);
    }, LOOK_MS);
  }
  async function make(p) {
    const state = await logins.known(), around = state?.exists && Array.isArray(state.never) && !state.never.includes(p.origin) ? await allowed(p.tab, p.origin, p.served) : null;
    if (pending !== p) return;
    giveUp();
    if (!around) return;
    end();
    const { tab, origin, kind, username, password } = p;
    offer = { tab, origin, kind, username, password, projectId: around.projectId, workspaceId: around.workspaceId, document: tab.document, at: p.at };
    over = later(end, OFFER_MS);
    watch(offer);
    changed();
  }
  /** Behind a spinner a form is gone only until the website has answered. When it comes back the password was refused, and the offer goes: in the same document at any time, in another one as long as
   *  that can still be the answer. A page that cannot be asked, or one of somebody else, says nothing. */
  function watch(o) {
    back = later(async () => {
      const { tab } = o, { document } = tab;
      if (document !== o.document && now() - o.at > GONE_WITHIN_MS) return;
      const still = await ask(tab, "still", { kind: o.kind });
      if (offer !== o) return;
      if (still === true && tab.document === document && !tab.loading() && sameWebsite(o.origin, tab.origin() ?? "")) end(); else watch(o);
    }, LOOK_MS);
  }

  return {
    /** What stands on the chip, or null. */
    get offer() { return offer; },
    pressed,
    /** cbase puts these values into the page. A new password is offered all the same, once the website has taken it: it is only set aside. */
    filled(tab, origin, { password }) { if (password) (tab.put ??= new Set()).add(hash(origin, password)); },
    loaded(tab, status) { if (pending?.tab === tab && status >= 400) giveUp(); },
    closed(tab) { if (pending?.tab === tab) giveUp(); if (name?.tab === tab) name = null; if (offer?.tab === tab) end(); },
    drop() { giveUp(); name = null; answered.clear(); end(); },
    act(what) {
      const o = offer;
      if (!o) return;
      answered.add(hash(o.origin, o.username, o.password));
      end();
      o.tab.focus();
      const { origin, kind, username, password, projectId, workspaceId } = o;
      if (what === "save") logins.open({ page: "keep", kind, origin, projectId, workspaceId, offer: { username, password } });
      else if (what === "never") logins.never(origin);
    },
  };
}
