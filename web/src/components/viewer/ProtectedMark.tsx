"use client";
// "This public link needs a password": the mark in the share panel (SharePanel.tsx) and in the list under Settings (PublicLinksSettings.tsx).
import { useT } from "@/lib/i18n";

export function ProtectedMark() {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] text-dim" data-link-protected>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
      {t("Password protected")}
    </span>
  );
}
