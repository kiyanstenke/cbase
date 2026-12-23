"use client";
// Settings → Environment → "Public links" (ops spec 2026-12-20 O2): every live public file link of the user, with its expiry, to copy or
// revoke. Created in the file viewer's "Share" (components/viewer/SharePanel.tsx); only behind a gateway, like this whole page.
import { useCallback, useEffect, useState } from "react";
import { ghostSm, quietDangerSm } from "@/components/CbKit";
import { Group, Row } from "@/components/settings/SettingsKit";
import { ProtectedMark } from "@/components/viewer/ProtectedMark";
import { dateLocale, useT } from "@/lib/i18n";
import { publicAddress, publicLinks, revokePublicLink, type PublicLink } from "@/lib/api/public-links";

export function PublicLinksSettings() {
  const t = useT();
  const [links, setLinks] = useState<PublicLink[] | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const load = useCallback(() => {
    publicLinks().then((l) => { setLinks(l); setError(""); }).catch((e: unknown) => setError(String((e as Error)?.message || e)));
  }, []);
  useEffect(load, [load]);

  const when = (ms: number | null) => (ms == null ? t("No expiry")
    : t("Until {date}", { date: new Date(ms).toLocaleString(dateLocale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) }));
  return (
    <Group title={t("Public links")}>
      {error && <Row title={<span className="text-danger">{error}</span>}>{null}</Row>}
      {links && links.length === 0 && <Row title={<span className="text-dim">{t("None yet.")}</span>}>{null}</Row>}
      {links?.map((l) => (
        <Row key={l.id} title={<span className="flex min-w-0 flex-col"><span className="truncate" title={l.source.path}>{l.name}</span><span className="flex items-center gap-2 text-[11.5px] text-dim">{when(l.expiresAt)}{l.protected && <ProtectedMark />}</span></span>}>
          <span className="flex shrink-0 items-center gap-1.5" data-public-link={l.id}>
            <button type="button" className={ghostSm} onClick={() => { void navigator.clipboard?.writeText(publicAddress(l, window.location.origin)).then(() => { setCopied(l.id); window.setTimeout(() => setCopied(null), 1600); }); }}>
              {copied === l.id ? t("Copied") : t("Copy link")}
            </button>
            <button type="button" className={quietDangerSm} onClick={() => { void revokePublicLink(l.id).then(load).catch((e: unknown) => setError(String((e as Error)?.message || e))); }} data-public-link-revoke>
              {t("Revoke")}
            </button>
          </span>
        </Row>
      ))}
    </Group>
  );
}
