"use client";
// The passwords beside the logins (Settings → Logins): the suggested ones no website has confirmed yet, and at a login the one it had before an offer to save replaced it. Both go by themselves after
// a while; which website and which user name is there without opening the vault, the password is not.
import { useEffect, useState } from "react";
import { EmptyRow, ghostSm, quietDangerSm } from "@/components/CbKit";
import { Say, Sheet, day, useWork, when } from "@/components/vault/parts";
import { KeepSheet } from "@/components/vault/SaveOffer";
import { SiteName } from "@/components/vault/SiteName";
import { OpenButton, useEnrol } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import type { Aside, Entry } from "@/lib/vault/requests";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

const hasClipboard = (): boolean => !!navigator.clipboard;

/** Values of some that are set aside; they go with the vault. */
function useShown() {
  const { open } = useVault();
  const [shown, setShown] = useState<Record<string, string>>({});
  useEffect(() => { if (!open) setShown({}); }, [open]);
  return { open, shown, show: async (a: Aside) => { const password = await vault.readAside(a); setShown((s) => ({ ...s, [a.id]: password })); }, hide: (a: Aside) => setShown(({ [a.id]: _, ...rest }) => rest) };
}
function Buttons({ a, values, run, copied, onCopied, disabled }: { a: Aside; values: ReturnType<typeof useShown>; run: ReturnType<typeof useWork>["run"]; copied: string; onCopied: (id: string) => void; disabled: boolean }) {
  const t = useT();
  return (
    <>
      <button type="button" className={ghostSm} disabled={disabled} onClick={() => (values.shown[a.id] !== undefined ? values.hide(a) : void run(() => values.show(a), { reads: true }))} data-aside-show={a.id}>{values.shown[a.id] !== undefined ? t("Hide") : t("Show")}</button>
      {hasClipboard() && <button type="button" className={ghostSm} disabled={disabled} onClick={() => void run(async () => { await navigator.clipboard.writeText(await vault.readAside(a)); onCopied(a.id); }, { reads: true })} data-aside-copy={a.id}>{copied === a.id ? t("Copied") : t("Copy")}</button>}
    </>
  );
}

export function SuggestedSheet({ aside, onClose }: { aside: Aside[]; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const values = useShown(), enrol = useEnrol();
  const [copied, setCopied] = useState("");
  const [using, setUsing] = useState<Aside | null>(null);
  const rows = aside.filter((a) => a.kind === "new").sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  if (using) return <KeepSheet key={using.id} what={{ origin: using.origin, username: using.username, place: null }} take={() => vault.readAside(using)} onClose={() => setUsing(null)} />;
  return (
    <Sheet title={t("Suggested, not confirmed")} work={work} onClose={onClose}>
      <Say>{t("cbase made these passwords for a website, but has not seen that the website took them. Use one if it did.")}</Say>
      <div className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
        {rows.length === 0 && <EmptyRow>{t("None yet.")}</EmptyRow>}
        {rows.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-1.5 text-[13px]" data-vault-suggested={a.id}>
            <span className="min-w-0 flex-1 basis-40">
              <SiteName site={a.origin} />
              <span className="block text-[11.5px] text-dim" data-aside-until>{t("Suggested {at}, kept until {date}", { at: when(a.createdAt), date: day(a.until) })}</span>
              {values.shown[a.id] !== undefined && <span className="block font-mono [overflow-wrap:anywhere]" data-aside-value>{values.shown[a.id]}</span>}
            </span>
            {values.open && (
              <span className="flex max-w-full shrink-0 flex-wrap gap-1.5">
                <Buttons a={a} values={values} run={work.run} copied={copied} onCopied={setCopied} disabled={work.running} />
                <button type="button" className={ghostSm} disabled={work.running} onClick={() => setUsing(a)} data-aside-use={a.id}>{t("Use")}</button>
                <button type="button" className={quietDangerSm} disabled={work.running} onClick={() => void work.run(() => vault.dropAside(a.id))} data-aside-discard={a.id}>{t("Discard")}</button>
              </span>
            )}
          </div>
        ))}
      </div>
      {!values.open && rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2"><Say>{t("Open the vault to see or change the values.")}</Say><OpenButton onEnrol={enrol.start} small /></div>}
      {enrol.sheet}
    </Sheet>
  );
}

/** At the login: what it had before. Taking it back is done in the form of the login, with the value from here. */
export function FormerPasswords({ entry }: { entry: Entry }) {
  const t = useT();
  const { state } = useVault();
  const work = useWork();
  const values = useShown();
  const [copied, setCopied] = useState("");
  const rows = (state?.is === "there" && state.aside ? state.aside : []).filter((a) => a.kind === "former" && a.entryId === entry.id).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  if (!rows.length) return null;
  return (
    <div className="divide-y divide-edge/60 rounded-xl bg-bg">
      {rows.map((a) => (
        <div key={a.id} className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2" data-vault-former={a.id}>
          <span className="min-w-0 flex-1 basis-40">
            <span className="block text-[11.5px] text-dim">{t("Former password, kept until {date}", { date: day(a.until) })}</span>
            <span className="block font-mono text-[13px] [overflow-wrap:anywhere]">{values.shown[a.id] ?? "••••••••"}</span>
          </span>
          {values.open && <span className="flex shrink-0 gap-1.5"><Buttons a={a} values={values} run={work.run} copied={copied} onCopied={setCopied} disabled={work.running} /></span>}
        </div>
      ))}
      {work.error && <p className="px-3.5 py-2 text-[12px] text-danger" role="alert">{work.error}</p>}
    </div>
  );
}
