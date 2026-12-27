"use client";
// The logins at the streamed browser (BrowserPane.tsx), over its picture: the button at a field, the offer to save, what stands there while the browser is locked, and the sheets behind them. What is
// offered when: lib/vault/field.ts. In the Mac app the button and the offer open its own window, and this page hears nothing of a password; everywhere else the sheets take the passkey.
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Hint, ghostSm, primary } from "@/components/CbKit";
import { FieldChip } from "@/components/vault/FieldChip";
import { FreshSheet } from "@/components/vault/FreshSheet";
import { LoginSheet } from "@/components/vault/LoginSheet";
import { KeepSheet, SaveOffer } from "@/components/vault/SaveOffer";
import type { Display } from "@/lib/browser-display";
import { useGateway } from "@/lib/gateway-user";
import { useT } from "@/lib/i18n";
import { hasShellVault, openShellVault, shellVaultHas } from "@/lib/shell-bridge";
import { asksToSave, chipFor, type Beside, type FieldSeen, type OfferSeen } from "@/lib/vault/field";
import { codeOf } from "@/lib/vault/fault";
import { LoginFlow } from "@/lib/vault/login-flow";
import { beginLogin, discardOffer, giveUpLogin, takeOffer } from "@/lib/vault/offer";
import { faultText, humanResultText } from "@/lib/vault/texts";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

/** For the keyboard of the pane. `enter`: leads into the button at the field, false where there is none. `close`: takes it away, false likewise. */
export type LoginKeys = { enter: () => boolean; close: () => boolean };
/** A sign-in that was begun here. `person`: theirs, else an agent waits for it. */
type Begun = { requestId: string; field: FieldSeen; person: boolean; atOnce: boolean; flow: LoginFlow };

export function BrowserLogins({ browserId, beside, display, picture, box, keys, onOn, onBack }: {
  browserId: string; beside: Beside; display: Display | null; picture: { w: number; h: number } | null; box: { w: number; h: number } | null;
  keys: React.Ref<LoginKeys>; /** Tab in the button: on in the page. */ onOn: (back: boolean) => void; /** The keyboard back to the picture. */ onBack: () => void;
}) {
  const t = useT();
  const signedIn = !!useGateway();
  const view = useVault();
  const [closed, setClosed] = useState(""); // the field whose button the person closed
  const [begun, setBegun] = useState<Begun | null>(null);
  const [sheet, setSheet] = useState(false);
  const [keeping, setKeeping] = useState<OfferSeen | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [read, setRead] = useState<Pick<Beside, "ended" | "cleared">>({ ended: null, cleared: null }); // what the person has closed the note of
  const chipRef = useRef<HTMLButtonElement>(null);
  const { field, offer, login, ended, locked, cleared } = beside;

  const inApp = typeof window !== "undefined" && hasShellVault(window), knows = inApp && shellVaultHas(window, "keep");
  // An older app has no window for any of this, and no passkey opens the vault in it.
  const means = { app: knows, passkey: !inApp && (view.open || vault.passkeysHere().length > 0) };
  // What the vault has is read when something could be offered, and again for the next field: a login may have come in between.
  const wanted = signedIn && (field?.id || offer?.id) ? `${field?.id}/${offer?.id}` : "";
  useEffect(() => { if (wanted) void vault.load(); }, [wanted]);
  useEffect(() => { setError(""); }, [field?.id, offer?.id]);
  const free = signedIn && !locked && !sheet;
  const chip = free && field && field.id !== closed ? chipFor(field, view, means) : null;
  const asks = free && !keeping && asksToSave(offer, view, means);

  useImperativeHandle(keys, () => ({
    enter: () => { if (!chipRef.current) return false; chipRef.current.focus(); return true; },
    close: () => { if (!chipRef.current || !field) return false; setClosed(field.id); return true; },
  }), [field]);

  const doing = (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    void work().catch((e) => setError(faultText(e, t))).finally(() => setBusy(false));
  };
  const take = () => doing(async () => {
    if (!field || !chip) return;
    const requestId = await beginLogin(browserId, field.id), person = requestId !== field.requestId;
    setClosed(field.id);
    setBegun({ requestId, field, person, atOnce: chip.what === "one", flow: new LoginFlow(vault, person) });
    if (!knows) { setSheet(true); return; }
    await openShellVault(window, "confirm", { requestId });
  });
  // The window of the app gives its request up itself where the person turned it down (client/vault/window.js).
  const id = begun?.requestId, mine = !!login && login.requestId === id, wantsCode = mine && login.state === "code";
  const reopen = () => { if (!begun) return; if (knows) void openShellVault(window, "confirm", { requestId: begun.requestId }); else setSheet(true); };
  const again = useRef(reopen);
  again.current = reopen;
  useEffect(() => { if (wantsCode) again.current(); }, [wantsCode]);
  const giveUp = () => giveUpLogin(browserId).catch((e: unknown) => { if (codeOf(e) !== "AGENT") throw e; });
  const closeSheet = () => {
    setSheet(false); onBack();
    // Closed without a yes: the browser is not kept waiting for one. After it the request goes on, and may ask for a code.
    if (begun?.person && begun.flow.snapshot().sent?.requestId !== begun.requestId) void giveUp().catch(() => { /* it runs out by itself */ });
  };
  const over = !!ended && ended.requestId === id;
  const said = over && ended !== read.ended ? humanResultText(ended.status, begun?.field.kind === "new" ? "new" : ended.code || begun?.field.kind === "code" ? "code" : "login", t) : null;
  const taken = cleared && cleared !== read.cleared ? t("An agent starts working here. The password was taken out of the page.") : "";
  const note = error || said || taken;
  const closeNote = () => { if (error) setError(""); else setRead(said ? { ...read, ended } : { ...read, cleared }); };
  const card = begun && { requestId: begun.requestId, actions: over ? [] : (["confirm"] as const).slice(), origin: begun.field.origin, reason: "", account: null, agentName: null };

  return (
    <>
      {chip && field && display && picture && box && (
        <FieldChip chip={chip} rect={field.rect} display={display} picture={picture} box={box} busy={busy} onTake={take} buttonRef={chipRef}
                   onClose={() => { setClosed(field.id); onBack(); }} onOn={onOn} />
      )}
      {locked && (
        // Over the last picture too: it is an old one, and nothing in it can be pressed.
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-panel/90 p-4" data-browser-locked={login?.state ?? ""}>
          <div className="cb-kit cb-pop flex max-w-full flex-col items-center gap-3 rounded-2xl border border-edge bg-panel px-5 py-4 text-center text-[13px] shadow-lg" role="status">
            <span className={login ? "[overflow-wrap:anywhere]" : "font-medium"}>{!login ? t("cbase is signing in here") : login.state === "code" ? t("The website asks for a one-time code.") : t("cbase is signing in…")}</span>
            {/* An agent's sign-in is answered at its card, not here. */}
            {!login && <span className="max-w-[360px] text-dim">{t("Until that is done, nobody can watch or type here. If a one-time code is needed, enter it on the card in the chat.")}</span>}
            {login && (
              <span className="flex flex-wrap justify-center gap-2">
                <button type="button" className={ghostSm} disabled={busy} onClick={() => doing(giveUp)} data-browser-cancel>{t("Cancel")}</button>
                {wantsCode && <button type="button" className={primary} onClick={reopen} data-browser-code>{t("Enter the code…")}</button>}
              </span>
            )}
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-end gap-2 p-3">
        {note && (
          <div className="cb-kit cb-pop pointer-events-auto w-full max-w-[380px] rounded-2xl border border-edge bg-panel p-1.5 shadow-lg" role="status" data-browser-note={ended?.status ?? ""}>
            <Hint tone="warn"><span className="flex items-start justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{note}</span>
              <button type="button" className="shrink-0 underline" onClick={closeNote} data-browser-note-close>{t("Close")}</button></span></Hint>
          </div>
        )}
        {asks && offer && (
          <SaveOffer offer={offer} busy={busy}
                     onSave={() => { if (knows) doing(() => openShellVault(window, "keep", { browserId, offerId: offer.id })); else setKeeping(offer); }}
                     onLater={() => doing(() => discardOffer(browserId, offer.id))}
                     onNever={() => doing(async () => { await vault.setNever(offer.origin, true); await discardOffer(browserId, offer.id); })} />
        )}
      </div>
      {sheet && begun && card && (begun.field.kind === "new"
        ? <FreshSheet key={begun.requestId} requestId={begun.requestId} origin={begun.field.origin} over={over} flow={begun.flow} onClose={closeSheet} />
        : <LoginSheet key={begun.requestId} card={card} requestId={begun.requestId} gone={false} flow={begun.flow} from={{ person: begun.person, atOnce: begun.atOnce && !login }} onClose={closeSheet} />)}
      {keeping && (
        <KeepSheet key={keeping.id} what={{ origin: keeping.origin, username: keeping.username, place: { workspaceId: keeping.workspaceId, projectId: keeping.projectId } }}
                   take={() => takeOffer(browserId, keeping)} onClose={() => { setKeeping(null); onBack(); }} />
      )}
    </>
  );
}
