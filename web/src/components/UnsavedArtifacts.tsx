"use client";

// "Unsaved files" under a tree of artifacts: unsaved texts whose file the tree no longer shows, because it was deleted. Without this the
// text of such a file was still remembered after a reload of the page, but nobody could reach it. A click opens the file like the tree
// does; its window finds it missing and offers the text (ArtifactBrowser.tsx).
import { useSyncExternalStore } from "react";
import type { ChatArtifact } from "@/components/ArtifactBrowser";
import { useChatArtifacts } from "@/components/viewer/view-files";
import { artifactDraftPaths, artifactDraftsVersion, onArtifactDrafts, readArtifactDraft } from "@/lib/artifact-draft";
import { useT } from "@/lib/i18n";

type Owner = { id: string; /** The chat its files belong to; none for a folder's context. */ chatId?: string; title?: string };

/** `files`: what the tree shows; null = not loaded, then nothing is said to be missing from it. */
export function UnsavedArtifacts({ owners, files, onOpen }: { owners: Owner[]; files: ChatArtifact[] | null; onOpen: (file: ChatArtifact) => void }) {
  const t = useT();
  useSyncExternalStore(onArtifactDrafts, artifactDraftsVersion, () => 0);
  if (!files) return null;
  const shown = new Set(files.map((f) => `${f.chatId ?? ""}:${f.path}`));
  const missing = owners.flatMap((o) => artifactDraftPaths(o.id).filter((path) => !shown.has(`${o.chatId ?? ""}:${path}`)).map((path) => ({ o, path })));
  if (!missing.length) return null;
  return (
    <div className="mt-2 flex flex-col" data-unsaved-artifacts>
      <p className="px-3 py-1 text-[11px] font-medium text-dim">{t("Unsaved files")}</p>
      {missing.map(({ o, path }) => (
        <button key={`${o.id}:${path}`} type="button" title={path} className="truncate rounded-lg px-3 py-1.5 text-left font-mono text-[11.5px] text-warn transition-colors hover:bg-hover"
          onClick={() => onOpen({
            path, name: path.split("/").pop() || path, mime: readArtifactDraft(`${o.id}:${path}`)?.mime ?? "text/plain", size: 0, createdAt: 0, modifiedAt: 0, sha256: "",
            ...(o.chatId ? { chatId: o.chatId, chatTitle: o.title, own: true } : {}),
          })}>
          {path}
        </button>
      ))}
    </div>
  );
}

/** The same for the right bar, whose list is also empty before it is loaded: an empty one is asked for once more, but only with a draft. */
export function UnsavedInChat({ chatId, artifacts, onOpen }: { chatId: string; artifacts: ChatArtifact[]; onOpen: (file: ChatArtifact) => void }) {
  useSyncExternalStore(onArtifactDrafts, artifactDraftsVersion, () => 0);
  const list = useChatArtifacts(!artifacts.length && artifactDraftPaths(chatId).length ? chatId : null, 0, true);
  return <UnsavedArtifacts owners={[{ id: chatId, chatId }]} files={artifacts.length ? artifacts : list} onOpen={onOpen} />;
}
