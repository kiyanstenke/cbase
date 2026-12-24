"use client";
// A tab "View" of the coding chat (spec "Datei-Viewer" E10): a file of the chat's outputs, artifacts or folder context in the file
// viewer — opened from the file window ("Open as tab") or by a deep link. Read only here; editing stays in the file window. Re-read on
// every nudge of the chat (turn end, a save), so an agent's new version shows. A link to another file of the same root opens it as a
// further tab.
// Markdown in the reading view, every other format in its own view (components/viewer/lazy.tsx; lib/viewer/kind.ts decides): a table, a
// tree or an HTML page with a switch between the rendered view and the source.
import { useCallback, useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { contentDecides, hasPreview, textKind, viewKind } from "@/lib/viewer/kind";
import { siblingSource, sourceName, viewLink, type ViewSource } from "@/lib/viewer/source";
import { openViewTab, takeViewAnchor } from "@/lib/chat-tabs";
import { Format, Live } from "@/components/viewer/lazy";
import { SharePanel } from "@/components/viewer/SharePanel";
import { FULL_LIMIT, PREVIEW_LIMIT, fileUrl, isBinary, loadText, type LoadedFile } from "@/components/viewer/viewer-file";

export function ViewTab({ source, tabKey, nudge, workspaceId, chatId }: {
  source: ViewSource;
  tabKey: string;
  nudge: number;
  workspaceId: string;
  chatId: string | null;
}) {
  const t = useT();
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [error, setError] = useState("");
  const [binary, setBinary] = useState(false);
  const [full, setFull] = useState(false);
  const [anchor] = useState(() => takeViewAnchor(tabKey));
  const kind = viewKind(source.path, contentDecides(source.path) ? "text/plain" : ""); // read first, `binary` when it is none
  const media = !textKind(kind);
  const [rendered, setRendered] = useState(true);

  useEffect(() => {
    if (media) return;
    const ac = new AbortController();
    loadText(source, full ? FULL_LIMIT : PREVIEW_LIMIT, ac.signal)
      .then((f) => { setFile(f); setError(""); setBinary(false); })
      .catch((e: unknown) => { if (ac.signal.aborted) return; setBinary(isBinary(e)); setError(isBinary(e) ? "" : String((e as Error)?.message || e)); });
    return () => ac.abort();
  }, [source, full, nudge, media]);

  const imageUrl = useCallback((p: string) => fileUrl(source, p, true), [source]);
  const onFile = useCallback((p: string) => {
    const next = siblingSource(source, p);
    if (next && chatId) openViewTab(chatId, next);
  }, [source, chatId]);
  const linkFor = useCallback((a: string | null) => (chatId && typeof window !== "undefined"
    ? viewLink(window.location.origin, { workspaceId, chatId, source, anchor: a }) : null), [workspaceId, chatId, source]);

  if (media || binary) {
    if (binary || kind === "pdf" || kind === "office" || kind === "none") {
      return (
        <div className="grid min-h-0 flex-1 place-items-center p-6 text-center text-[12.5px] text-dim">
          <div>
            <p>{t(binary ? "This file holds binary data and cannot be shown as text." : "No preview is available for this file type.")}</p>
            <a href={fileUrl(source, source.path, false)} download={sourceName(source)} className="mt-1 inline-block font-medium text-accent hover:underline">{t("Download")}</a>
          </div>
        </div>
      );
    }
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-view-tab={source.path}>
        <Format kind={kind} path={source.path} name={sourceName(source)} text={null} url={fileUrl(source, source.path, true)} />
      </div>
    );
  }
  if (error) return <div className="p-4 text-[13px] text-danger" role="alert">{t("Error: {msg}", { msg: error })}</div>;
  if (!file) return <div className="grid min-h-0 flex-1 place-items-center text-[12px] text-dim">{t("Loading…")}</div>;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-view-tab={source.path}>
      {file.truncated && (
        <p className="shrink-0 border-b border-edge px-4 py-2 text-[11.5px] text-warn">
          {t("Preview truncated after 1 MiB. Download the file for the full content.")}
          {!full && <button type="button" onClick={() => setFull(true)} className="ml-2 font-medium text-accent hover:underline">{t("Load anyway")}</button>}
          <a href={fileUrl(source, source.path, false)} download={sourceName(source)} className="ml-2 font-medium text-accent hover:underline">{t("Download")}</a>
        </p>
      )}
      {hasPreview(kind) && (
        <div role="radiogroup" aria-label={t("View")} className="flex shrink-0 items-center gap-1 border-b border-edge px-3 py-1" data-view-tab-mode>
          {([[true, t("Preview")], [false, t("Source##mode")]] as [boolean, string][]).map(([r, label]) => (
            <button key={label} type="button" role="radio" aria-checked={rendered === r} onClick={() => setRendered(r)}
              className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${rendered === r ? "bg-hover text-fg" : "text-dim hover:text-fg"}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 min-w-0 flex-1">
        {kind === "markdown"
          ? <Live scrollKey={tabKey} text={file.text} path={source.path} imageUrl={imageUrl} onFile={onFile} linkFor={linkFor} anchor={anchor} focus
              share={(b) => <SharePanel source={source} signedInLink={() => linkFor(null)} {...b} />} />
          : <Format kind={kind} path={source.path} name={sourceName(source)} text={file.text} url={fileUrl(source, source.path, true)} rendered={rendered} />}
      </div>
    </div>
  );
}
