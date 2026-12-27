"use client";
// The websites whose logins are never offered for saving, and the way back. The list only keeps a question away, so it needs no open vault.
import { EmptyRow, ghostSm } from "@/components/CbKit";
import { Say, Sheet, useWork } from "@/components/vault/parts";
import { SiteName } from "@/components/vault/SiteName";
import { useT } from "@/lib/i18n";
import { siteKey, siteText } from "@/lib/vault/sites";
import { vault } from "@/lib/vault/vault";

export function NeverSheet({ never, onClose }: { never: string[]; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const rows = [...never].sort((a, b) => siteKey(a).localeCompare(siteKey(b)));
  return (
    <Sheet title={t("Never ask to save")} work={work} onClose={onClose}>
      <Say>{t("Logins you type at these websites are not offered for saving.")}</Say>
      <div className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
        {rows.length === 0 && <EmptyRow>{t("None yet.")}</EmptyRow>}
        {rows.map((site) => (
          <div key={site} className="flex items-center justify-between gap-3 py-1.5 text-[13px]" data-vault-never={site}>
            <span className="min-w-0"><SiteName site={site} /></span>
            <button type="button" className={`${ghostSm} shrink-0`} disabled={work.running} aria-label={`${t("Remove")} ${siteText(site)}`} onClick={() => void work.run(() => vault.setNever(site, false))}>{t("Remove")}</button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
