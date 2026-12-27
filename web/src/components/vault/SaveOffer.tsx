"use client";
// "Save this login?" beside the streamed browser, once the website has taken what a person typed there, and the sheet behind "Save": where the login is allowed, or whose password it is. The password is
// fetched only when the vault is open (lib/vault/offer.ts) and lives in the one step that writes it. The same sheet serves a suggested password out of the list of Settings → Logins.
import { useRef, useState } from "react";
import { field as input, ghostSm, primary, quietDangerSm } from "@/components/CbKit";
import { PlaceCosts } from "@/components/vault/PlaceCost";
import { AllowedIn, EVERYWHERE, placesText, usePlaces } from "@/components/vault/places";
import { Labelled, Say, Sheet, useWork } from "@/components/vault/parts";
import { SiteName, Sited } from "@/components/vault/SiteName";
import { Missed, OpenButton, useEnrol, useMissed } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { newId } from "@/lib/vault/bytes";
import { LIMITS } from "@/lib/vault/contract";
import type { OfferSeen } from "@/lib/vault/field";
import { keep, whose, type Choice, type Kept, type ToKeep } from "@/lib/vault/offer";
import type { Scope } from "@/lib/vault/requests";
import { endedText } from "@/lib/vault/texts";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

/** The question itself, over the picture at its upper edge. It holds no key of the keyboard: whoever goes on typing in the browser is not disturbed. */
export function SaveOffer({ offer, busy, onSave, onLater, onNever }: { offer: OfferSeen; busy: boolean; onSave: () => void; onLater: () => void; onNever: () => void }) {
  const t = useT();
  return (
    <div role="group" aria-label={t("Save")} className="cb-kit cb-pop cb-pop-in-fast pointer-events-auto w-full max-w-[380px] rounded-2xl border border-edge bg-panel p-3.5 text-[12.5px] shadow-lg" data-browser-offer={offer.kind}>
      <p className="leading-snug text-fg [overflow-wrap:anywhere]" role="status">
        <Sited sites={[offer.origin]} say={(site) => (offer.kind === "new" ? t("{site} took the new password. Save it?", { site }) : t("Save this login for {site}?", { site }))} />
        {offer.username && <span className="mt-0.5 block text-dim">{offer.username}</span>}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={`${quietDangerSm} mr-auto`} disabled={busy} onClick={onNever} data-offer-never>{t("Never for this website")}</button>
        <button type="button" className={ghostSm} disabled={busy} onClick={onLater} data-offer-later>{t("Not now")}</button>
        <button type="button" className={`${primary} disabled:opacity-40`} disabled={busy} onClick={onSave} data-offer-save>{t("Save")}</button>
      </div>
    </div>
  );
}

const ANOTHER = "another";
/** `take`: brings the password, once; the vault is open by then. */
export function KeepSheet({ what, take, onClose }: { what: ToKeep; take: () => Promise<string>; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const { state, open } = useVault();
  const places = usePlaces();
  const enrol = useEnrol();
  const { missed, open: openVault, forget } = useMissed();
  const [wasOpen] = useState(() => vault.snapshot().open);
  const [id] = useState(newId);
  const taken = useRef<string | null>(null); // fetched, not written yet: a second try has it still
  const there = state?.is === "there" ? state : null, entries = there?.entries ?? [];
  const { origin, place } = what;
  const [username, setUsername] = useState(what.username);
  const { among } = whose(entries, what);
  const [picked, setPicked] = useState<string | null>(null); // a login of `among`, or ANOTHER
  const chosen = picked ?? (among.length === 1 ? among[0].id : among.length ? null : ANOTHER);
  const of = among.find((e) => e.id === chosen);
  // A name that was typed here is looked up like one the form has named.
  const { twin, elsewhere } = of || !username.trim() ? { twin: of, elsewhere: undefined } : whose(entries, { ...what, username: username.trim() });
  const [scopes, setScopes] = useState<Scope[]>(place?.projectId ? [{ kind: "project", id: place.projectId }] : place?.workspaceId ? [{ kind: "workspace", id: place.workspaceId }] : EVERYWHERE);
  const nowhere = (twin ?? elsewhere)?.scopes.length === 0; // its workspace was deleted: with the password it gets a place
  const [kept, setKept] = useState<Kept | null>(null);
  const known = open || vault.passkeysHere().length > 0;
  const add: Choice = { how: "add", id, username: username.trim(), scopes };
  const save = (choice: Choice) => void work.run(async () => {
    if (!vault.snapshot().open) await openVault();
    try {
      taken.current ??= await take();
      const done = await keep(taken.current, what, choice);
      taken.current = null;
      setKept(done);
    } finally { if (!wasOpen) vault.lock(); }
  });
  if (kept) {
    const said = kept.is === "same" ? t("The vault already has this password.") : `${t("Saved in the vault.")}${kept.ended ? ` ${endedText(kept.ended, t)}` : ""}`;
    return <Sheet title={said} heading={<span data-offer-kept={kept.is}>{said}</span>} onClose={onClose} />;
  }
  const leave = () => { taken.current = null; onClose(); };
  const ready = known && !!chosen && ((twin && !nowhere) || scopes.length > 0);
  const title = twin ? t("Replace the password?") : t("Save this login");
  return (
    <Sheet title={title} work={work} onClose={leave} ready={ready}
           left={!twin && elsewhere && known ? <button type="button" className={`${ghostSm} disabled:opacity-40`} disabled={work.running || (nowhere && !scopes.length)} onClick={() => save({ how: "replace", entry: elsewhere, scopes })} data-offer-replace>{t("Replace it")}</button> : undefined}
           submit={known ? { label: twin ? t("Replace") : elsewhere ? t("Keep both") : t("Save"), busy: t("Saving…"), run: () => save(twin ? { how: "replace", entry: twin, scopes } : add) } : undefined}>
      <div className="text-[15px] font-medium [overflow-wrap:anywhere]"><SiteName site={origin} /></div>
      {among.length > 0 && (
        <fieldset className="space-y-1 text-[12.5px]" data-offer-whose>
          <legend className="mb-1 text-dim">{t("Whose password is it?")}</legend>
          {[...among.map((e) => ({ key: e.id, label: e.username || t("Without a user name") })), { key: ANOTHER, label: t("A new login") }].map((x) => (
            <label key={x.key} className="flex min-h-[34px] items-center gap-2.5 rounded-xl bg-bg px-3 py-1.5 text-[13px]">
              <input type="radio" name="whose" checked={chosen === x.key} onChange={() => setPicked(x.key)} data-offer-pick={x.key} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{x.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      {!of && !!chosen && <Labelled label={t("Username")}><input className={`${input} w-full`} value={username} maxLength={LIMITS.username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="off" spellCheck={false} autoComplete="off" data-vault-field="username" /></Labelled>}
      {twin && <Say>{nowhere ? t("This login gets the password. It is allowed nowhere so far: its workspace or project was deleted.") : of ? t("This login gets the password; it stays allowed in: {places}.", { places: placesText(twin.scopes, places.value, t) }) : t("The vault already has this user name for this website. Its password is replaced; it stays allowed in: {places}.", { places: placesText(twin.scopes, places.value, t) })}{there?.aside && ` ${t("The former one is kept for 30 days.")}`}</Say>}
      {(!twin || nowhere) && !!chosen && (
        <>
          {elsewhere && <Say><span data-offer-elsewhere>{nowhere ? t("The vault already has this user name for this website, allowed nowhere. Replace its password and allow it in: {places}, or keep both?", { places: placesText(scopes, places.value, t) })
            : t("The vault already has this user name for this website, allowed in: {places}. Replace its password, or keep both?", { places: placesText(elsewhere.scopes, places.value, t) })}</span></Say>}
          <AllowedIn value={scopes} onChange={setScopes} places={places} />
          <PlaceCosts entries={entries} login={{ sites: [origin], scopes: [], domains: [] }} chosen={scopes} places={places} />
        </>
      )}
      {there && !known && <div className="flex flex-wrap items-center justify-between gap-3"><Say>{t("To use them here, this browser needs a passkey.")}</Say><OpenButton small onEnrol={enrol.start} /></div>}
      {known && missed && <Missed disabled={work.running} onEnrol={() => { work.setError(""); forget(); enrol.start(null); }} />}
      {enrol.sheet}
    </Sheet>
  );
}
