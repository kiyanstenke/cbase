"use client";
// "Suggest a password" for a field of the streamed browser that asks for a new one: made here, kept in the vault FIRST, and only then put into the page. The person sends the form themselves; once the
// website has taken it, the offer to save makes a login of it (SaveOffer.tsx), and until then it stands under Settings → Logins → "Suggested, not confirmed".
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Hint } from "@/components/CbKit";
import { Say, Sheet, useWork } from "@/components/vault/parts";
import { Sited } from "@/components/vault/SiteName";
import { Missed, OpenButton, useEnrol, useMissed } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { VaultFault } from "@/lib/vault/fault";
import type { LoginFlow } from "@/lib/vault/login-flow";
import { siteText } from "@/lib/vault/sites";
import { suggestPassword, suggests } from "@/lib/vault/suggest";
import { faultText } from "@/lib/vault/texts";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

export function FreshSheet({ requestId, origin, over, flow, onClose }: { requestId: string; origin: string; /** The page went on, or it took too long. */ over: boolean; flow: LoginFlow; onClose: () => void }) {
  const t = useT();
  const work = useWork(), { run } = work;
  const { asked } = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  const { open } = useVault();
  const [wasOpen] = useState(() => vault.snapshot().open);
  const { missed, open: openVault, forget } = useMissed();
  const enrol = useEnrol();
  const direct = useRef(!wasOpen);
  const known = open || vault.passkeysHere().length > 0;
  useEffect(() => {
    void run(() => flow.open(requestId), { reads: true });
    window.addEventListener("pagehide", vault.lock);
    return () => { window.removeEventListener("pagehide", vault.lock); flow.close(); };
  }, [flow, requestId, run]);
  useEffect(() => () => { if (!wasOpen) vault.lock(); }, [wasOpen]);
  const go = () => void run(async () => {
    const now = flow.snapshot().asked ?? (await flow.open(requestId), flow.snapshot().asked);
    if (!now || now.request.origin !== origin) throw new VaultFault("PAGE_CHANGED");
    const password = suggestPassword(now.request.limits);
    if (password === null) throw new VaultFault("SHORT_PASSWORDS");
    if (!vault.snapshot().open) await openVault();
    try {
      const id = await vault.setAside({ kind: "new", entryId: null, origin, username: "" }, password);
      // Refused: it surely did not get into the page, and nothing is left of it. A lost answer is no refusal (login-flow.ts), then it stays among the suggested ones.
      try { await flow.confirmFresh(now, password); } catch (e) { await vault.dropAside(id).catch(() => { /* it stands in the list */ }); throw e; }
    } finally { if (!wasOpen) vault.lock(); }
  }).then((ok) => { if (ok) onClose(); });
  const gos = useRef(go);
  gos.current = go;
  // The button at the field was the question already: the passkey is asked for as soon as the page is measured.
  const plain = !!asked && known && !over && asked.request.topOrigin === asked.request.origin && suggests(asked.request.limits);
  useEffect(() => { if (plain && !work.running && direct.current) { direct.current = false; gos.current(); } }, [plain, work.running]);

  const title = t("New password for {site}", { site: siteText(origin) });
  if (over) return <Sheet title={title} hint={t("This sign-in is over: the page went on, or it took too long.")} onClose={onClose} />;
  const frame = !!asked && asked.request.topOrigin !== asked.request.origin, short = !!asked && !suggests(asked.request.limits);
  return (
    <Sheet title={title} heading={<Sited sites={[origin]} say={(site) => t("New password for {site}", { site })} />} work={work} onClose={onClose}
           hint={t("cbase makes a password, keeps it in your vault and puts it into the form. You send the form yourself.")}
           submit={known && !short ? { label: t("Put it into the form"), busy: asked ? t("Waiting for the passkey…") : t("Looking at the page…"), run: go } : undefined}>
      {frame && <Hint tone="warn"><Sited sites={[origin, asked.request.topOrigin]} say={(site, page) => t("This form belongs to {site} and stands inside a page of {page}.", { site, page })} /></Hint>}
      {short && <Say>{faultText(new VaultFault("SHORT_PASSWORDS"), t)}</Say>}
      {!known && <div className="flex flex-wrap items-center justify-between gap-3"><Say>{t("To use them here, this browser needs a passkey.")}</Say><OpenButton small onEnrol={enrol.start} /></div>}
      {known && missed && <Missed disabled={work.running} onEnrol={() => { work.setError(""); forget(); enrol.start(null); }} />}
      {enrol.sheet}
    </Sheet>
  );
}
