"use client";

// The chat's files in the middle column, left of an open file: beside a view tab (components/chat/ChatCodeArea.tsx) and in the tab
// "Artifacts" (components/chat/ChatStage.tsx), the same tree the right bar shows under Artifacts: "Outputs" (chat/OutputsFolder.tsx, a
// second instance that opens down to the shown output) and the artifacts (ArtifactBrowser.tsx `ArtifactTree`). A click opens a file the
// way the right bar does: an output as a view tab, an artifact in the tab "Artifacts" (editable there; `artifactOpener`). The file in
// front is marked and its folders open. The tree folds away to a narrow strip; its width follows a drag on its right edge. Both are
// remembered in this browser (`cbase-files-beside`).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { ArtifactTree, artifactDirPath, artifactKey, artifactOpener, useArtifactInFront, type ChatArtifact } from "@/components/ArtifactBrowser";
import { UnsavedArtifacts } from "@/components/UnsavedArtifacts";
import { OutputsFolder } from "@/components/chat/OutputsFolder";
import { openViewTab } from "@/lib/chat-tabs";
import type { ViewSource } from "@/lib/viewer/source";
import { artifactOwner, artifactSource, useChatArtifacts } from "@/components/viewer/view-files";

const KEY = "cbase-files-beside";
const MIN = 180, MAX = 480, WIDTH = 248;
type Layout = { open: boolean; width: number };
/** The artifacts' open folders per chat. */
const kept = new Map<string, { open: boolean; dirs: ReadonlySet<string> }>();
const clamp = (w: number) => Math.max(MIN, Math.min(MAX, Math.round(w)));
function readLayout(): Layout {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Layout> | null;
    return { open: v?.open !== false, width: typeof v?.width === "number" ? clamp(v.width) : WIDTH };
  } catch { return { open: true, width: WIDTH }; }
}

const svg = (children: React.ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const PanelIcon = () => svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>, 15);
const Chevron = ({ open }: { open: boolean }) => <span className={`inline-flex transition-transform duration-150 ${open ? "rotate-90" : ""}`}>{svg(<path d="M9 18l6-6-6-6" />, 12)}</span>;
const Folder = ({ open }: { open: boolean }) => svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" fill="currentColor" fillOpacity={open ? 0.28 : 0.14} />);

/** `source`: the view tab's file (null in the tab "Artifacts", whose shown artifact is read from ArtifactBrowser). */
export function FilesBeside({ chatId, nudge, source }: { chatId: string; nudge: number; source: ViewSource | null }) {
  const t = useT();
  const [layout, setLayout] = useState<Layout>({ open: true, width: WIDTH });
  useEffect(() => { setLayout(readLayout()); }, []);
  const keep = useCallback((next: Layout) => { setLayout(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ } }, []);

  const artifacts = useChatArtifacts(chatId, nudge, true);
  const inFront = useArtifactInFront();
  const shown: ChatArtifact | null = useMemo(() => {
    if (!artifacts) return null;
    if (source?.type === "artifact") return artifacts.find((a) => a.path === source.path && artifactOwner(a, chatId) === source.from) ?? null;
    if (!source && inFront) return artifacts.find((a) => artifactKey(a) === inFront) ?? null;
    return null;
  }, [artifacts, source, inFront, chatId]);
  // The tree mounts anew with every tab that shows it: what was open stays per chat.
  const [artifactsOpen, setArtifactsOpen] = useState(() => kept.get(chatId)?.open ?? true);
  const [dirs, setDirs] = useState<Set<string>>(() => new Set(kept.get(chatId)?.dirs ?? []));
  useEffect(() => { kept.set(chatId, { open: artifactsOpen, dirs }); }, [chatId, artifactsOpen, dirs]);
  // The shown artifact's folders open (also when it changes).
  const shownKey = shown ? artifactKey(shown) : null;
  useEffect(() => { if (shown) { setArtifactsOpen(true); setDirs((d) => new Set([...d, ...artifactDirPath(shown)])); } }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleDir = (k: string) => setDirs((d) => { const n = new Set(d); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const openArtifact = (a: ChatArtifact) => {
    if (artifactOpener.current) void artifactOpener.current(a);
    else openViewTab(chatId, artifactSource(chatId, a));
  };

  // The right edge: a drag sets the width (pointer capture: the move keeps coming over the editor and its frames).
  const drag = useRef<{ x: number; w: number } | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const width = live ?? layout.width;

  if (!layout.open) {
    return (
      <div className="flex w-9 shrink-0 flex-col items-center border-r border-edge pt-1.5" data-files-beside="closed">
        <button type="button" onClick={() => keep({ ...layout, open: true })} title={t("Show/hide the file tree")} aria-label={t("Show/hide the file tree")} aria-expanded={false}
          className="grid h-7 w-7 place-items-center rounded-lg text-dim transition-colors hover:bg-hover hover:text-fg" data-files-beside-toggle>
          <PanelIcon />
        </button>
      </div>
    );
  }
  return (
    <div className="relative flex shrink-0 flex-col border-r border-edge" style={{ width }} data-files-beside="open">
      <div className="flex h-8 shrink-0 items-center gap-1 pl-3 pr-1 text-[11px] font-semibold uppercase tracking-wide text-dim">
        <span className="min-w-0 flex-1 truncate">{t("Files")}</span>
        <button type="button" onClick={() => keep({ ...layout, open: false })} title={t("Show/hide the file tree")} aria-label={t("Show/hide the file tree")} aria-expanded
          className="grid h-6 w-6 place-items-center rounded-md transition-colors hover:bg-hover hover:text-fg" data-files-beside-toggle>
          <PanelIcon />
        </button>
      </div>
      <div className="cb-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        <OutputsFolder chatId={chatId} reveal={source?.type === "output" ? source.path : null} jumps={false} />
        <div className="flex flex-col" data-files-beside-artifacts>
          <button type="button" onClick={() => setArtifactsOpen((o) => !o)} aria-expanded={artifactsOpen}
            className="flex items-center gap-1.5 rounded-lg py-1.5 pl-2 pr-2 text-left text-[12.5px] text-fg transition-colors hover:bg-hover">
            <span className="shrink-0 text-dim"><Chevron open={artifactsOpen} /></span>
            <span className="shrink-0 text-accent/80"><Folder open={artifactsOpen} /></span>
            <span className="min-w-0 flex-1 truncate font-medium">{t("Artifacts")}</span>
            <span className="shrink-0 tabular-nums text-[10px] text-dim">{artifacts?.length ?? ""}</span>
          </button>
          {artifactsOpen && (artifacts === null
            ? <p className="px-3 py-2 text-[11.5px] text-dim">{t("Loading…")}</p>
            : !artifacts.length
              ? <p className="px-3 py-2 text-[11.5px] text-dim">{t("Nothing here yet.")}</p>
              : <div className="pl-[13px]"><ArtifactTree artifacts={artifacts} openDirs={dirs} onToggleDir={toggleDir} onOpenFile={openArtifact} selectedKey={shownKey} /></div>)}
          {artifactsOpen && <UnsavedArtifacts owners={[{ id: chatId, chatId }]} files={artifacts} onOpen={openArtifact} />}
        </div>
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Width of the file tree")}
        title={t("Drag to change the width; double-click resets it")}
        className="absolute inset-y-0 -right-[3px] z-[1] w-[6px] cursor-col-resize hover:bg-accent/40"
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, w: layout.width }; setLive(layout.width); }}
        onPointerMove={(e) => { const d = drag.current; if (d) setLive(clamp(d.w + e.clientX - d.x)); }}
        onPointerUp={(e) => { const d = drag.current; drag.current = null; setLive(null); if (d) keep({ ...layout, width: clamp(d.w + e.clientX - d.x) }); }}
        onPointerCancel={() => { drag.current = null; setLive(null); }}
        onDoubleClick={() => keep({ ...layout, width: WIDTH })}
        data-files-beside-sash
      />
    </div>
  );
}
