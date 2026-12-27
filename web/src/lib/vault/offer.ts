// The way of ONE password from the streamed browser into the vault: what a person typed there, and the website took. The offer of the stream names website and user name, never the password; that is
// fetched once, sealed for this page alone, and lives in the memory of the step that writes it (server/backend/electron/server/vault/save-offer.js). The same writing serves a suggested password
// out of the list of those set aside. Guard: web/test/browser-field.test.mjs.
import { api } from "./ask.js";
import { saveReceiver } from "./crypto.js";
import { codeOf, statusOf, VaultFault, type OwnCode } from "./fault.js";
import type { Around } from "./field.js";
import type { Entry, Scope } from "./requests.js";
import { candidatesAt } from "./place.js";
import { twinsOf } from "./login-flow.js";
import { vault as ofThePage, type Ends, type Vault } from "./vault.js";

/** What is to be saved. `username` "": the form did not say. `place`: whose browser it was, null = unknown (a suggested one out of the list). */
export type ToKeep = { origin: string; username: string; place: Around | null };
/** `replace`: the login it is the password of; `scopes`: where it is allowed from then on, if it is allowed nowhere. `add`: a login of its own under `id`, the same one over every try. */
export type Choice = { how: "replace"; entry: Entry; scopes?: Scope[] } | { how: "add"; id: string; username: string; scopes: Scope[] };
export type Kept = { is: "same" } | { is: "saved"; ended: Ends };

const at = (browserId: string, more: string) => `/api/browsers/${encodeURIComponent(browserId)}${more}`;
/** The refusals of the container (its vault/wire.js) by names of our own: "LOCKED" is a closed vault everywhere else. */
const REFUSED: Record<string, OwnCode | undefined> = { LOCKED: "BROWSER_LOCKED", GONE: "FIELD_GONE", AGENT: "AGENT_INSIDE" };
/** Begins a sign-in for the field; the answer is the request to open. An agent that waits for the same one is answered with it, then it is the agent's. */
export const beginLogin = async (browserId: string, field: string): Promise<string> => {
  const { requestId } = await api<{ requestId?: unknown }>(at(browserId, "/login"), { method: "POST", body: JSON.stringify({ field }) })
    .catch((e: unknown) => { const own = REFUSED[codeOf(e) ?? ""]; throw own ? new VaultFault(own) : e; });
  if (typeof requestId !== "string" || !requestId) throw new VaultFault("FIELD_GONE");
  return requestId;
};
/** Gives the browser back. Over already is as good. */
export const giveUpLogin = async (browserId: string): Promise<void> => { await api(at(browserId, "/login"), { method: "DELETE" }); };
export const discardOffer = async (browserId: string, offerId: string): Promise<void> => {
  try { await api(at(browserId, `/offers/${encodeURIComponent(offerId)}`), { method: "DELETE" }); } catch (e) { if (statusOf(e) !== 404 && statusOf(e) !== 410) throw e; }
};
/** The password of an offer. Once: from here on this page alone has it. */
export async function takeOffer(browserId: string, o: { id: string; origin: string; username: string }): Promise<string> {
  const receiver = await saveReceiver();
  let sealed: unknown;
  try { ({ sealed } = await api<{ sealed?: unknown }>(at(browserId, `/offers/${encodeURIComponent(o.id)}/take`), { method: "POST", body: JSON.stringify({ publicKey: receiver.publicKey }) })); } catch (e) {
    throw statusOf(e) === 410 || statusOf(e) === 404 ? new VaultFault("TYPED_GONE") : e;
  }
  const got = typeof sealed === "string" ? await receiver.open(sealed, { offerId: o.id, origin: o.origin, username: o.username }) : null;
  if (!got) throw new VaultFault("TYPED_GONE");
  return got.password;
}

/** Whose password it can be. `twin`: the login with this name that is used here; `elsewhere`: one with this name for other places. Where the form named nobody the logins used here are asked
 *  about, and one alone is the guess. */
export function whose(entries: Entry[], { origin, username, place }: ToKeep): { twin?: Entry; elsewhere?: Entry; among: Entry[] } {
  if (username) { const { here, elsewhere } = twinsOf(entries, username, origin, place); return { twin: here, elsewhere, among: [] }; }
  return { among: place ? candidatesAt(entries, { origin, ...place }) : entries.filter((e) => e.hasPassword && e.sites.includes(origin)) };
}
/** Only after the person's yes; the vault is open. A login that is there already with this very password is left as it is. What was suggested for the website and is this password is confirmed. */
export async function keep(password: string, { origin }: ToKeep, choice: Choice, vault: Vault = ofThePage): Promise<Kept> {
  let kept: Kept = { is: "saved", ended: null };
  if (choice.how === "replace") {
    const now = vault.entry(choice.entry.id);
    if (!now) throw new VaultFault("ENTRY");
    if (now.username !== choice.entry.username || !now.sites.includes(origin)) throw Object.assign(new Error("REV"), { code: "REV" });
    const written = await vault.replacePassword(now, password, origin, choice.scopes);
    kept = written ? { is: "saved", ended: written.ended ?? null } : { is: "same" };
  } else if (!vault.entry(choice.id)) {
    try { await vault.save({ id: choice.id, rev: 0, sites: [origin], username: choice.username, secret: { password, note: "", totp: null }, scopes: choice.scopes, standing: null }); } catch (e) {
      if (codeOf(e) !== "REV" || !vault.entry(choice.id)) throw e; // written by a try whose answer was lost: the id is ours
    }
  }
  // It is in the vault. That it is still among the suggested ones is no failure of this step.
  await vault.confirmed(origin, password).catch(() => {});
  return kept;
}
