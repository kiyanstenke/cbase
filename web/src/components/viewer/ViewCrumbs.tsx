"use client";

// The path of a view tab (a file of the chat's outputs or artifacts) in the title row as in VS Code, the way the code editor's path bar
// works (components/code/Breadcrumbs.tsx `PathCrumbs`): the root ("Outputs", "Artifacts") and every folder and the file are buttons; a
// click lists the entries of the folder the segment lies in (the same sheet, `CrumbsSheet`), the segment marked, folders expand in
// place; a file from the list opens as a view tab (an output through `showOutputFile`, which keeps PDF and office documents in the
// window). The list is the root's flat list (components/viewer/view-files.ts). A context file has no list: its segments stay text.
import { useCallback, useState } from "react";
import { useT } from "@/lib/i18n";
import { CrumbsSheet } from "@/components/code/Breadcrumbs";
import { FileSymbol } from "@/components/code/FileSymbol";
import { showOutputFile } from "@/components/chat/outputsStore";
import { openViewTab } from "@/lib/chat-tabs";
import { siblingSource, type ViewSource } from "@/lib/viewer/source";
import { useRootPaths } from "@/components/viewer/view-files";
import { folderEntries } from "@/lib/viewer/folder-entries";

const Arrow = () => <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="shrink-0 text-dim/70"><path d="M6 4l4 4-4 4" /></svg>;

export function ViewCrumbs({ source, chatId, nudge }: { source: ViewSource; chatId: string | null; nudge: number }) {
  const t = useT();
  const paths = useRootPaths(source, nudge);
  // `key`: the segment that opened the sheet (a second click closes it); `marked`: the entry marked in it.
  const [menu, setMenu] = useState<{ key: string; folder: string; marked: string; x: number; y: number } | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const read = useCallback((folder: string) => Promise.resolve(folderEntries(paths ?? [], folder)), [paths]);
  const open = (p: string) => {
    setMenu(null);
    if (!chatId || p === source.path) return;
    if (source.type === "output") { showOutputFile(chatId, p); return; }
    const next = siblingSource(source, p);
    if (next) openViewTab(chatId, next);
  };
  const parts = source.path.split("/").filter(Boolean);
  const root = source.type === "output" ? t("Outputs##folder") : source.type === "artifact" ? t("Artifacts") : null;
  const navigable = paths !== null;
  const show = (e: React.MouseEvent<HTMLButtonElement>, key: string, folder: string, marked: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu((o) => (o && o.key === key ? null : { key, folder, marked, x: r.left, y: r.bottom + 2 }));
  };
  const segment = (label: React.ReactNode, key: string, folder: string, marked: string, file: boolean, title: string) => (
    <button
      type="button"
      disabled={!navigable}
      aria-haspopup="tree"
      aria-expanded={menu?.key === key}
      title={title}
      onClick={(e) => show(e, key, folder, marked)}
      className={`flex min-w-0 items-center gap-1 rounded-[3px] px-0.5 transition-colors enabled:hover:bg-hover enabled:hover:text-fg ${file ? "text-fg" : "shrink-0"}`}
      data-path-segment={key}
      data-view-crumb={key}
    >
      {label}
    </button>
  );
  return (
    <span className="flex min-w-0 items-center gap-0.5" data-view-crumbs>
      {root && (
        <span className="flex shrink-0 items-center gap-0.5">
          <span aria-hidden className="text-dim/70">›</span>
          {/* The root lists the top level; it marks the first folder on the way. */}
          {segment(<span>{root}</span>, "/", "", parts[0] ?? "", false, t("Files in this folder"))}
        </span>
      )}
      {parts.map((g, i) => {
        const file = i === parts.length - 1;
        const itself = parts.slice(0, i + 1).join("/");
        return (
          <span key={i} className={`flex items-center gap-0.5 ${file ? "min-w-0" : "shrink-0"}`}>
            {root || i > 0 ? <Arrow /> : <span aria-hidden className="text-dim/70">›</span>}
            {segment(<>{file && <FileSymbol path={g} />}<span className="truncate">{g}</span></>, itself, parts.slice(0, i).join("/"), itself, file,
              file ? t("Files in this folder") : t("Entries next to {name}", { name: g }))}
          </span>
        );
      })}
      {menu && navigable && <CrumbsSheet t={t} read={read} folder={menu.folder} marked={menu.marked} x={menu.x} y={menu.y} open={open} close={close} />}
    </span>
  );
}
