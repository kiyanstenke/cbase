// The way of ONE value from this browser to a sign-in an agent waits for (contract: server/gateway/README.md, "A sign-in in the
// container"). The card says that somebody waits; what is confirmed here is what the gateway measured when the person opened it. One flow
// per card, so it outlives the component: a chat that is left and entered again does not lose what is under way.
//
// WHERE THE VALUES ARE. A value of a stored login lives in `confirmEntry` until it is sealed. A typed one lives in the form, and in `typed`
// only if the person wants to save it: until it is saved, turned down by the website or the person, or KEEP_MS are over. Nothing of it ever
// goes to `/api/*`; to the gateway it goes sealed for the browser of the agent. Guard: web/test/login-card.test.mjs.
import { api } from "./ask.js";
import type { LoginCardData } from "../login-card.js";
import { newId } from "./bytes.js";
import { LIMITS } from "./contract.js";
import { chosenWay, sealFill, type Fill } from "./crypto.js";
import { codeOf, statusOf, unanswered, VaultFault } from "./fault.js";
import { openRequest, readOutcome, type Entry, type Opened, type Scope } from "./requests.js";
import { totpCode } from "./totp.js";
import { vault as ofThePage, type Ends, type Vault } from "./vault.js";

/** How long a typed login waits to be saved. */
export const KEEP_MS = 10 * 60_000;
/** Between two questions what became of a value. */
export const ASK_MS = 3_000;
/** An approval is opened anew this long before it runs out: the way has to fit in. */
const MARGIN_MS = 10_000;

export type Typed = Fill;
/** Where the login goes once the website has taken it. */
export type Wish = { username: string; scopes: Scope[] };
/** Where a sign-in is asked for. */
export type Place = { workspaceId: string | null; projectId: string | null };
/** A login of the vault with this name for this website. `here`: it may be used where the sign-in is asked for, so it is the one that was
 *  typed. `elsewhere`: there is one, but not for this place, and it may just as well be another account: the person says which. */
export type Twins = { here?: Entry; elsewhere?: Entry };
/** `waits`: not known yet whether the website took it. `sure`: it did. `unsure`: nobody can tell. */
export type Offer = "none" | "waits" | "sure" | "unsure" | "saved";
/** What the person pressed, bound to the login that was named to them then (`named`, null = none was): `replace` writes its password, `add` a login
 *  of its own. */
export type Answer = { how: "replace" | "add"; named: string | null };
export type FlowView = {
  asked: Opened | null;
  /** The last value that left from here. `arrived` false = the browser of the agent did not confirm it and nobody knows yet; "no" = it surely did not. */
  sent: { requestId: string; arrived: boolean | "no" } | null;
  offer: Offer;
  /** The website the typed login was sent to; the card may stand at another one by now. */
  offerSite: string;
  /** Saved, but its standing permission is off now (`Vault.standingByHand`). */
  standingEnded: Ends;
};

export class LoginFlow {
  private view: FlowView = { asked: null, sent: null, offer: "none", offerSite: "", standingEnded: null };
  private readonly listeners = new Set<() => void>();
  private until = 0;
  private opening = 0; // which question for the page counts: one that was given up answers nobody any more
  private card: LoginCardData | null = null;
  private typed: { id: string; grantId: string; requestId: string; origin: string; place: Place; username: string; password: string; scopes: Scope[]; outcome: string | null; /** By the clock: a timer stands still while the machine sleeps. */ at: number } | null = null;
  private followed = true; // seen without a gap since the typed login left
  private unsure: string | null = null; // the approval nobody confirmed
  private timer: ReturnType<typeof setTimeout> | null = null;
  private keep: ReturnType<typeof setTimeout> | null = null;
  /** `person`: begun by the person at the streamed browser; nobody waits for it, and a refusal says so (texts.ts). */
  constructor(private readonly vault: Vault = ofThePage, private readonly person = false) {}
  private readonly told = (e: unknown): never => { throw this.person && e instanceof Error ? Object.assign(e, { person: true }) : e; };

  readonly subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  readonly snapshot = (): FlowView => this.view;
  private show(change: Partial<FlowView>): void { this.view = { ...this.view, ...change }; for (const f of this.listeners) f(); }

  // ── Opening ──
  /** The browser of the agent is measured now; the answer is good for one value and a short time. */
  readonly open = async (requestId: string): Promise<void> => {
    this.show({ asked: null });
    const mine = ++this.opening, from = Date.now(), asked = await openRequest(requestId).catch(this.told);
    if (mine !== this.opening) return;
    // By this browser's clock from before the question: the server's may go differently.
    this.until = from + LIMITS.grantMs - MARGIN_MS;
    this.show({ asked });
  };
  readonly close = (): void => { this.opening++; this.until = 0; this.show({ asked: null }); };
  /** The same request once more. Another page than the one the person has seen is shown to them first. */
  private async again(before: Opened): Promise<Opened> {
    await this.open(before.request.requestId);
    const now = this.view.asked;
    if (!now) throw new VaultFault("PAGE_CHANGED"); // given up in between
    const a = before.request, b = now.request;
    if (a.origin !== b.origin || a.topOrigin !== b.topOrigin || a.purpose !== b.purpose || a.fields.join() !== b.fields.join() || a.workspaceId !== b.workspaceId || a.projectId !== b.projectId) throw new VaultFault("PAGE_CHANGED");
    return now;
  }

  // ── Confirming ──
  // `asked` and `shown` are what stood on the screen when the person pressed. If anything else has taken its place, nothing is sent.
  /** A stored login; the vault is open. Website and user name are checked against what THIS browser decrypted: they are bound into it. */
  readonly confirmEntry = async (asked: Opened, shown: Pick<Entry, "id" | "username">): Promise<void> => {
    const entry = this.vault.entry(shown.id), entryId = shown.id;
    if (this.view.asked !== asked) throw new VaultFault("PAGE_CHANGED");
    if (!entry || !entry.sites.includes(asked.request.origin)) throw new VaultFault("ENTRY");
    if (entry.username !== shown.username) throw Object.assign(new Error("REV"), { code: "REV" });
    const secret = await this.vault.read(entry), { fields } = asked.request, totp = secret.totp;
    if (fields.includes("code") ? !totp : fields.includes("password") && !secret.password) throw new VaultFault("ENTRY");
    await this.deliver(asked, async () => (fields.includes("code") ? { code: await totpCode(totp!, chosenWay()) } : picked(fields, { username: entry.username, password: secret.password })), entryId);
    // From here on a code belongs to this sign-in: it says nothing about a login typed before, unless that had gone through already.
    if (!fields.includes("code") && this.typed?.outcome !== "signed_in") this.discard();
  };
  /** What the person typed. `wish`: keep it until the website has answered, then offer to save it. */
  readonly confirmTyped = async (asked: Opened, typed: Typed, wish: Wish | null): Promise<void> => {
    const { grantId, request } = await this.deliver(asked, async () => picked(asked.request.fields, typed), null);
    if (!typed.password) return;
    this.discard(); // with its offer: a button for a login that is gone would do nothing
    if (!wish) return;
    // The website of the form alone: the page around it may be anybody's.
    this.followed = true;
    this.typed = { id: newId(), grantId, requestId: request.requestId, origin: request.origin, place: { workspaceId: request.workspaceId, projectId: request.projectId }, username: wish.username, password: typed.password, scopes: wish.scopes, outcome: "sent", at: Date.now() };
    this.keep = setTimeout(this.discard, KEEP_MS);
    globalThis.window?.addEventListener("beforeunload", this.stays);
    globalThis.window?.addEventListener("focus", this.stale);
    globalThis.document?.addEventListener("visibilitychange", this.stale);
    this.show({ offer: "waits", offerSite: request.origin, standingEnded: null });
    void this.ask();
  };
  private async deliver(asked: Opened, value: () => Promise<Fill>, entryId: string | null): Promise<{ grantId: string; request: Opened["request"] }> {
    for (let second = false; ; second = true) {
      if (this.view.asked !== asked) throw new VaultFault("PAGE_CHANGED");
      if (Date.now() >= this.until) asked = await this.again(asked);
      const { grant, request } = asked;
      const sealed = await sealFill(await value(), request.publicKey, { grantId: grant.id, nonce: grant.nonce, origin: request.origin, entryId: entryId ?? "-" });
      let confirmed = false;
      try {
        confirmed = entryId === null
          ? (await api<{ confirmed?: unknown }>(`/gw/vault/grants/${encodeURIComponent(grant.id)}/approve`, { method: "POST", body: JSON.stringify({ entryId, sealed }) })).confirmed === true
          : (await this.vault.approve(grant.id, entryId, sealed)).confirmed;
      } catch (e) {
        // Whatever the refusal: this approval may be used up. The next try opens the request anew.
        this.until = 0;
        // NOT_FOUND: signed in again in between, an approval belongs to its session.
        if ((codeOf(e) === "GRANT_GONE" || codeOf(e) === "NOT_FOUND") && !second) continue;
        if (!unanswered(e)) this.told(e);
        // No answer, or one from something on the way: the value may have arrived. Never sent a second time by itself.
      }
      this.until = 0;
      this.unsure = confirmed ? null : grant.id;
      this.show({ asked: null, sent: { requestId: request.requestId, arrived: confirmed } });
      if (!confirmed) void this.ask();
      return { grantId: grant.id, request };
    }
  }

  /** A new password for the form the person stands in, set aside in the vault by now. Nothing is submitted with it. */
  readonly confirmFresh = async (asked: Opened, password: string): Promise<void> => {
    if (asked.request.fields.join() !== "new-password") throw new VaultFault("PAGE_CHANGED");
    await this.deliver(asked, async () => ({ "new-password": password }), null);
  };

  // ── What became of it ──
  /** The card as it is now. Every change of it is also a moment to ask the gateway. */
  readonly see = (card: LoginCardData): void => {
    if (this.card && card === this.card) return;
    this.card = card;
    this.settle();
    if (this.unsure || this.typed) void this.ask();
  };
  /** The card is not looked at any more: what happens to this sign-in from now on, nobody here sees. */
  readonly unseen = (): void => { this.card = null; this.followed = false; };
  private async ask(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const ids = new Set([this.unsure, this.typed?.grantId].filter((x): x is string => !!x));
    for (const id of ids) {
      let outcome: string | null;
      // Unknown to the server: nothing more will come. Any other failure: asked again.
      try { outcome = await readOutcome(id); } catch (e) { if (statusOf(e) !== 404) continue; outcome = "unknown"; }
      if (this.typed?.grantId === id) this.typed.outcome = outcome;
      if (this.unsure === id && outcome !== "sent") {
        this.unsure = null;
        // `null`: the approval was never used, so the value did not even reach the gateway.
        this.show({ sent: this.view.sent && { ...this.view.sent, arrived: outcome === null || outcome === "failed" ? "no" : true } });
      }
    }
    this.settle();
    if ((this.unsure && this.card?.open !== false) || this.typed?.outcome === "sent") {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.ask(), ASK_MS);
    }
  }
  private settle(): void {
    const t = this.typed, c = this.card;
    if (!t || this.stale()) return;
    // The password was right and a code came after it: the card tells how that went, as long as it is still about this very sign-in — the
    // same request, or the code of the same website. Any other success belongs to somebody else's password.
    const codeNext = t.outcome === "code_needed" && (!c || c.origin === t.origin && (c.purpose === "code" || c.requestId === t.requestId));
    const through = codeNext && c?.purpose === "code" && c.state === "result" && c.status === "signed_in";
    if (through && !this.followed) return this.show({ offer: "unsure" });
    if (t.outcome === "signed_in" || through) return this.show({ offer: "sure" });
    // A second step: the website went on with the password, but that says nothing for certain (the backend's outcome.js).
    if (t.outcome === "unknown" || t.outcome === "second_step") return this.show({ offer: "unsure" });
    if (t.outcome === "sent" || (codeNext && c?.open !== false)) return this.show({ offer: "waits" });
    this.discard();
  }

  // ── Saving ──
  readonly twins = (username: string, origin: string, place: Place): Twins => {
    const s = this.vault.snapshot().state;
    return s?.is === "there" ? twinsOf(s.entries, username, origin, place) : {};
  };
  /** The same for the login that waits to be saved; without the one a try of its own has already written. */
  readonly twinsOfTyped = (): Twins => {
    const t = this.typed;
    return !t || this.vault.entry(t.id) ? {} : this.twins(t.username, t.origin, t.place);
  };
  /** The places chosen for the login that waits to be saved. */
  readonly scopesOfTyped = (): Scope[] => this.typed?.scopes ?? [];
  /** The login that was named, undefined = none was and none is there, null = it is another one now than the person has read. */
  private stillNamed(named: string | null): Entry | null | undefined {
    const { here, elsewhere } = this.twinsOfTyped(), now = here ?? elsewhere;
    return (now?.id ?? null) === named ? now : null;
  }
  /** Whether replacing the password of `e` ends a standing permission: this browser did not switch it on, so it sends no readable copy of the
   *  new one. */
  readonly endsStanding = (e: Entry | undefined): Ends => {
    if (!e?.standing) return null;
    const known = this.vault.standingByHand(e);
    return !known ? "all" : e.standingTotp && !known.totp ? "code" : null;
  };
  /** Only after the person's yes; the vault is open. If another login than the named one has this user name by now, or that one is gone, nothing
   *  is written, and the offer stands on with its new question. The places of a login that is replaced stay as they are; one without any (its
   *  workspace was deleted) gets the chosen one, as the question says. */
  readonly save = async ({ how, named }: Answer): Promise<void> => {
    if (this.stale()) return;
    const t = this.typed;
    if (!t) return;
    let ends: Ends = null;
    if (this.vault.entry(t.id)) { /* the answer to the first try was lost: it is there */ } else if (how === "replace") {
      const twin = this.stillNamed(named);
      if (!twin) return;
      ends = (await this.vault.replacePassword(twin, t.password, t.origin, t.scopes))?.ended ?? null;
    } else {
      if (this.stillNamed(named) === null) return;
      try { await this.vault.save({ id: t.id, rev: 0, sites: [t.origin], username: t.username, secret: { password: t.password, note: "", totp: null }, scopes: t.scopes, standing: null }); } catch (e) {
        // Written by a try whose answer was lost: the id is ours.
        if (codeOf(e) !== "REV" || !this.vault.entry(t.id)) throw e;
      }
    }
    this.drop();
    this.show({ offer: "saved", standingEnded: ends });
  };
  /** It lives in this page alone: closing or reloading it asks first, in the browser's own words. */
  private readonly stays = (e: BeforeUnloadEvent): void => { e.preventDefault(); };
  private drop(): void {
    if (this.keep !== null) clearTimeout(this.keep);
    this.keep = null;
    globalThis.window?.removeEventListener("beforeunload", this.stays);
    globalThis.window?.removeEventListener("focus", this.stale);
    globalThis.document?.removeEventListener("visibilitychange", this.stale);
    this.typed = null; // the last reference to the typed password
  }
  /** Its time is over, by the clock: gone. → whether it was. */
  private readonly stale = (): boolean => {
    if (!this.typed || Math.abs(Date.now() - this.typed.at) <= KEEP_MS) return false;
    this.discard();
    return true;
  };
  /** Not to be saved, or nothing to save: the typed login is gone. */
  readonly discard = (): void => { this.drop(); this.show({ offer: "none" }); };
  /** Everything of it: nothing is asked any more. */
  readonly end = (): void => { if (this.timer !== null) clearTimeout(this.timer); this.timer = null; this.unsure = null; this.discard(); this.close(); };
}

/** What is sealed for a form (contract, "What is sealed"): what it asks for without the empty fields, so a login without a user name gives `{}` where the
 *  name alone is asked for. A name the page has filled in itself stays then. A code goes without any white space. */
export const picked = (fields: Opened["request"]["fields"], v: Typed): Fill => {
  const all: Typed = { ...v, code: v.code?.replace(/\s+/g, "") };
  return Object.fromEntries(fields.flatMap((f) => (all[f] ? [[f, all[f]]] : [])));
};

/** The logins with this user name for this website; without a place, as for a suggested password out of the list, one that is the only one counts as the same. */
export function twinsOf(entries: Entry[], username: string, origin: string, place: Place | null): Twins {
  const all = entries.filter((e) => e.hasPassword && e.username === username && e.sites.includes(origin));
  const here = place ? all.find((e) => e.scopes.some((x) => x.kind === "all" || (x.kind === "workspace" && x.id === place.workspaceId) || (x.kind === "project" && x.id === place.projectId))) : all.length === 1 ? all[0] : undefined;
  return here ? { here } : { elsewhere: all[0] };
}

const flows = new Map<string, LoginFlow>();
/** The flow of a card. */
export function flowOf(cardId: string): LoginFlow {
  let f = flows.get(cardId);
  if (!f) { f = new LoginFlow(); flows.set(cardId, f); }
  return f;
}
