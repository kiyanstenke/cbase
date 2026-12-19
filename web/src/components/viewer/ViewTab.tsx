"use client";
// A tab "View" of the coding chat (spec "Datei-Viewer" E10): a file of the chat's outputs, artifacts or folder context in the file
// viewer — opened from the file window ("Open as tab") or by a deep link. Read only here; editing stays in the file window. Re-read on
// every nudge of the chat (turn end, a save), so an agent's new version shows. A link to another file of the same root opens it as a
// further tab.
// Markdown in the reading view (components/viewer/lazy.tsx), an image as an image, other text as source.
import { useCallback, useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { isMarkdown } from "@/lib/md-preview";
import { siblingSource, sourceName, viewLink, type ViewSource } from "@/lib/viewer/source";
import { openViewTab, takeViewAnchor } from "@/lib/chat-tabs";
import { Reader } from "@/components/viewer/lazy";
import { FULL_LIMIT, PREVIEW_LIMIT, fileUrl, loadText, type LoadedFile } from "@/components/viewer/viewer-file";

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;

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
  const [full, setFull] = useState(false);
  const [anchor] = useState(() => takeViewAnchor(tabKey));
  const image = IMAGE.test(source.path);

  useEffect(() => {
    if (image) return;
    const ac = new AbortController();
    loadText(source, full ? FULL_LIMIT : PREVIEW_LIMIT, ac.signal)
      .then((f) => { setFile(f); setError(""); })
      .catch((e: unknown) => { if (!ac.signal.aborted) setError(String((e as Error)?.message || e)); });
    return () => ac.abort();
  }, [source, full, nudge, image]);

  const imageUrl = useCallback((p: string) => fileUrl(source, p, true), [source]);
  const onFile = useCallback((p: string) => {
    const next = siblingSource(source, p);
    if (next && chatId) openViewTab(chatId, next);
  }, [source, chatId]);
  const linkFor = useCallback((a: string | null) => (chatId && typeof window !== "undefined"
    ? viewLink(window.location.origin, { workspaceId, chatId, source, anchor: a }) : null), [workspaceId, chatId, source]);

  if (image) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fileUrl(source, source.path, true)} alt={sourceName(source)} className="max-h-full max-w-full rounded-lg object-contain" />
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
      <div className="min-h-0 min-w-0 flex-1">
        {isMarkdown(source.path)
          ? <Reader text={file.text} path={source.path} imageUrl={imageUrl} onFile={onFile} linkFor={linkFor} anchor={anchor} focus />
          : <pre className="cb-scroll h-full overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[12px] leading-relaxed text-fg">{file.text}</pre>}
      </div>
    </div>
  );
}
