"use client";
// The file viewer for every format but Markdown (spec "Datei-Viewer" E3), loaded on demand like the reading view
// (components/viewer/lazy.tsx). Which view a file gets is lib/viewer/kind.ts; a kind with a rendered view and a source (table, tree, HTML)
// shows the rendered one here — the window's "Source" switch shows `CodeView` with `rendered={false}`.
import { CodeView } from "@/components/viewer/CodeView";
import { HtmlView } from "@/components/viewer/HtmlView";
import { ImageView } from "@/components/viewer/ImageView";
import { TableView } from "@/components/viewer/TableView";
import { TreeView } from "@/components/viewer/TreeView";
import { useT } from "@/lib/i18n";
import type { ViewKind } from "@/lib/viewer/kind";
import "./viewer.css";

export type FormatProps = {
  kind: ViewKind;
  path: string;
  name: string;
  /** The file's text (text kinds); null while it loads or for a binary kind. */
  text: string | null;
  /** The file's address for display (images, audio, video). */
  url: string;
  /** false: the source instead of the rendered view (table, tree, HTML). */
  rendered?: boolean;
};

export default function FormatView({ kind, path, name, text, url, rendered = true }: FormatProps) {
  const t = useT();
  if (kind === "image") return <ImageView src={url} name={name} />;
  if (kind === "audio") {
    return (
      <div className="grid h-full place-items-center p-6" data-viewer-media="audio">
        <audio controls preload="metadata" src={url} className="w-full max-w-xl">{name}</audio>
      </div>
    );
  }
  if (kind === "video") {
    return (
      <div className="grid h-full min-h-0 place-items-center bg-black/90 p-2" data-viewer-media="video">
        <video controls preload="metadata" src={url} className="max-h-full max-w-full">{name}</video>
      </div>
    );
  }
  if (text === null) return <div className="grid h-full place-items-center text-[12px] text-dim">{t("Loading…")}</div>;
  if (rendered && kind === "table") return <TableView text={text} path={path} />;
  if (rendered && kind === "tree") return <TreeView text={text} path={path} />;
  if (rendered && kind === "html") return <HtmlView text={text} name={name} />;
  return <CodeView text={text} path={path} />;
}
