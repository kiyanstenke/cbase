"use client";
// The Markdown preview as in VS Code: Shift+Cmd+V on a .md file, Cmd+K V beside it. Drawn with the file viewer's reading view
// (components/viewer/ — markdown-it, highlighted code, formulas, diagrams, table of contents, find; spec "Datei-Viewer"), loaded on
// demand through components/viewer/lazy.tsx. The chat keeps its own light renderer (components/Markdown.tsx). The viewer keeps the
// preview's contract: top-level blocks carry their source line `data-line`, headings the mark HEADING_MARKER and their id.
// Images and links are resolved RELATIVE TO THE FILE (lib/md-preview.ts): an image in the project shows as an image (via
// files/download), an image from outside loads too (without a referrer), a link to a file opens it (a .md file in the preview, like
// VS Code `markdown.preview.openMarkdownLinks: inPreview`; `#L12` jumps to the line), an `#anchor` scrolls to the heading with that id
// (duplicate headings as in VS Code with "-1", "-2"), http(s) opens externally. The text comes from the file's buffer, live, unsaved
// too (CodePane passes `text` anew on every buffer step).
//
// Focus: the surface is focusable (`tabIndex={-1}`) and takes focus when opened with Shift+Cmd+V (`focus`); the editor beneath is then
// `inert` (CodePane), so typing never goes invisibly into it; Cmd+K V leaves focus in the editor (VS Code `preserveFocus`).
// Sync (VS Code `markdown.preview.scrollPreviewWithEditor`/`scrollEditorWithPreview`): on open the preview stands at the line that was
// at the top of the editor (`row`); if the editor of the same file is visible beside it (`editor`), both scroll together via the source
// lines (lib/md-preview.ts `positionForLine`/`lineForPosition`, components/code/md-sync.ts); the echo of the other side is briefly ignored.
// The viewer arrives asynchronously (its chunk, then the first draw): positioning waits for the first `onDrawn` of each file.
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { HEADING_MARKER } from "@/components/Markdown";
import { Reader } from "@/components/viewer/lazy";
import { anchorIndex, positionForLine, lineForPosition, type RowsBlock } from "@/lib/md-preview";
import { editorRow, setEditorLine } from "@/components/code/md-sync";
import { rememberRole, roleOf } from "@/components/code/view-locations";

type T = (key: string, params?: Record<string, string | number>) => string;

const ECHO_MS = 120;

/** The preview's blocks with their source line, measured relative to the start of the scrolling surface's content. */
export function previewBlocks(surface: HTMLElement): RowsBlock[] {
  const top = surface.getBoundingClientRect().top - surface.scrollTop;
  const out: RowsBlock[] = [];
  for (const el of surface.querySelectorAll<HTMLElement>("[data-line]")) {
    const row = Number(el.dataset.line);
    if (!Number.isFinite(row)) continue;
    const r = el.getBoundingClientRect();
    out.push({ row, top: r.top - top, height: r.height });
  }
  return out;
}

/** The heading an `#anchor` means (via the rendering's mark), or null. */
export function anchorTarget(surface: HTMLElement, anchor: string): HTMLElement | null {
  const headings = [...surface.querySelectorAll<HTMLElement>(`[${HEADING_MARKER}]`)];
  const i = anchorIndex(headings.map((h) => h.textContent || ""), anchor);
  return i >= 0 ? headings[i] : null;
}

export function MarkdownPreview({ t, path, text, imageUrl, onFile, focus = false, row, editor, editorKey = "", jump, scrollKey }: {
  t: T;
  /** The file (relative to the target). */
  path: string;
  /** Its text (the buffer); null: not loaded yet. */
  text: string | null;
  /** The address of an image in the target (files/download, inline). */
  imageUrl: (path: string) => string;
  /** A link to a file in the target. */
  onFile: (path: string, row: number | null, markdown: boolean) => void;
  /** Take focus on open (Shift+Cmd+V; not Cmd+K V). */
  focus?: boolean;
  /** The source line (0-based, fractional) the preview starts at on open. */
  row?: number;
  /** The visible editor of THIS file beside it; then both scroll together. */
  editor?: () => EditorView | null;
  /** Changes when `editor` means another view. */
  editorKey?: string;
  /** Jump to a line while mounted (Cmd+K V on the already mounted preview); every new `seq` once. */
  jump?: { seq: number; row: number };
  /** The scroll state is stored under this key (components/code/view-locations.ts); without a line and without an editor it returns on mount. */
  scrollKey?: string;
}) {
  const surface = useRef<HTMLDivElement | null>(null);
  const echo = useRef({ preview: 0, editor: 0 }); // until when a scroll of the page is only the echo of our own setting
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const ready = text !== null;
  // The surface exists only once the viewer's chunk is loaded and has drawn; `drawn` counts its draws, `placed` is the file the first
  // positioning ran for.
  const [drawn, setDrawn] = useState(0);
  const placed = useRef<string | null>(null);
  const live = drawn > 0 && ready;

  // On open (and when the preview follows another file): to the editor's line or to `row` — once the first draw of THIS file stands.
  // The first draw is the plain text; code colours, formulas and diagrams change block heights a moment later. So the positioning
  // runs once more on the draw after the post pass (`settle`) — unless the user has scrolled, clicked or typed in the preview since.
  const beginning = useRef(row);
  const settle = useRef<(() => void) | null>(null);
  const place = useCallback(() => {
    const f = surface.current;
    if (!f) return;
    if (placed.current === path) { const again = settle.current; settle.current = null; again?.(); return; }
    placed.current = path;
    const v = editorRef.current?.() ?? null;
    const z = v ? editorRow(v) : beginning.current;
    beginning.current = undefined;
    const top = z === undefined ? (scrollKey ? roleOf(scrollKey)?.top : undefined) ?? 0 : null;
    const apply = () => {
      echo.current.preview = performance.now() + ECHO_MS;
      f.scrollTop = top ?? positionForLine(previewBlocks(f), z as number);
    };
    apply();
    settle.current = apply;
    const off = () => { settle.current = null; for (const k of ["wheel", "pointerdown", "keydown", "touchstart"]) f.removeEventListener(k, off); };
    for (const k of ["wheel", "pointerdown", "keydown", "touchstart"]) f.addEventListener(k, off, { passive: true, once: true });
  }, [path, scrollKey]);
  const onDrawn = useCallback(() => { place(); setDrawn((n) => n + 1); }, [place]);
  // Cmd+K V on the already mounted preview: to the editor's line (VS Code `update(line)`).
  useEffect(() => {
    const f = surface.current;
    if (!jump || !live || !f) return;
    echo.current.preview = performance.now() + ECHO_MS;
    f.scrollTop = positionForLine(previewBlocks(f), jump.row);
  }, [jump?.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  // The scroll state per tab (on unmount the surface is already gone, so it is stored on every scroll).
  useEffect(() => {
    const f = surface.current;
    if (!f || !scrollKey || !live) return;
    const remember = () => rememberRole(scrollKey, { top: f.scrollTop });
    f.addEventListener("scroll", remember, { passive: true });
    return () => f.removeEventListener("scroll", remember);
  }, [scrollKey, live]);

  // Sync with the visible editor beside it.
  useEffect(() => {
    const f = surface.current;
    const v = editorRef.current?.() ?? null;
    if (!live || !f || !v) return;
    const onEditorScroll = () => {
      if (performance.now() < echo.current.editor) return;
      echo.current.preview = performance.now() + ECHO_MS;
      f.scrollTop = positionForLine(previewBlocks(f), editorRow(v));
    };
    const onPreviewScroll = () => {
      if (performance.now() < echo.current.preview) return;
      const z = lineForPosition(previewBlocks(f), f.scrollTop);
      if (z === null) return;
      echo.current.editor = performance.now() + ECHO_MS;
      setEditorLine(v, z);
    };
    v.scrollDOM.addEventListener("scroll", onEditorScroll, { passive: true });
    f.addEventListener("scroll", onPreviewScroll, { passive: true });
    return () => { v.scrollDOM.removeEventListener("scroll", onEditorScroll); f.removeEventListener("scroll", onPreviewScroll); };
  }, [live, path, editorKey]);

  if (text === null) return <div className="p-4 text-[13px] text-dim">{t("Loading…##inline")}</div>;
  return (
    <Reader text={text} path={path} imageUrl={imageUrl} onFile={onFile} focus={focus} surfaceRef={surface}
      surfaceData={{ "data-md-preview": path }} onDrawn={onDrawn} />
  );
}
