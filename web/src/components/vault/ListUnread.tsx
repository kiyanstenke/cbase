"use client";
// In place of the list of the vault, or above an older one, when it could not be read.
import { ghostSm } from "@/components/CbKit";
import { Row } from "@/components/settings/SettingsKit";
import { Again, useWork } from "@/components/vault/parts";
import { useT } from "@/lib/i18n";
import { codeOf, sessionOver } from "@/lib/vault/fault";
import { faultText } from "@/lib/vault/texts";
import { vault } from "@/lib/vault/vault";

/** Why the list could not be read, and what helps. */
export function ListUnread({ failure }: { failure: unknown }) {
  const t = useT();
  const work = useWork();
  // A step that finds the session ended asks for the password on the spot (`Again`); this one does nothing but find it.
  const again = () => void work.run(async () => { await vault.load(); const now = vault.snapshot().failure; if (now) throw now; });
  const other = codeOf(failure) === "OTHER_ACCOUNT", over = sessionOver(failure);
  return (
    <>
      <Row title={<span className="text-danger">{faultText(failure, t)}</span>}>
        {other ? <button type="button" className={ghostSm} onClick={() => window.location.reload()}>{t("Reload the page")}</button>
          : <button type="button" className={ghostSm} disabled={work.running} onClick={again} data-vault-reread>{over ? t("Sign in again…") : t("Try again")}</button>}
      </Row>
      <Again work={work} />
    </>
  );
}
