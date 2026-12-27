"use client";

// A folder on a connected machine whose files nobody has called trusted yet: language servers and formatters run programs that lie in it, so none starts.
// One line above the file, with the two answers of a person; the file opens and saves as always. The answer counts for the folder, on that
// machine, and is not asked again. After a no only the state line says "not trusted" (LspStatusLine.tsx), where either answer can be changed.
import { useMemo, useState } from "react";
import { ghostSm } from "@/components/CbKit";
import { answerFolderTrust, type LspTarget } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { refreshLspStatus, useLspStatus } from "@/lib/lsp-status";

export function FolderTrust({ target: { apiBase, instance }, path }: { target: LspTarget; path: string }) {
  const t = useT();
  const target = useMemo(() => ({ apiBase, instance }), [apiBase, instance]);
  const trust = useLspStatus(target, path)?.trust;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!trust || trust.answer) return null;
  const say = async (answer: "yes" | "no") => {
    setBusy(true); setError("");
    try { await answerFolderTrust(apiBase, { folder: trust.folder, answer }); } catch (e) { setError(String((e as Error)?.message ?? e)); }
    await refreshLspStatus(target, path);
    setBusy(false);
  };
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5 text-[12px]" data-folder-trust title={trust.folder}>
      <span className="min-w-0 flex-1 text-dim">
        {error ? <span className="text-danger" role="alert">{error}</span> : t("Do you trust this folder on {name}? Without that no language server runs: it would also run programs from the folder.", { name: trust.name })}
      </span>
      <button type="button" disabled={busy} onClick={() => void say("no")} className={ghostSm} data-folder-trust-no>{t("Don't trust")}</button>
      <button type="button" disabled={busy} onClick={() => void say("yes")} className={ghostSm} data-folder-trust-yes>{t("Trust folder")}</button>
    </div>
  );
}
