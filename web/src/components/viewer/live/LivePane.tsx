"use client";
// A Markdown file in ONE surface (ops spec 2026-12-21 "Live-Editor"): no "Preview | Source" any more — the text is drawn as the reading
// view drew it (headings, tables, code in colour, formulas, diagrams, alerts, images, tasks, links), and edited in place; only where the
// caret is do the Markdown characters show (like Obsidian's live preview). Read-only when the host passes no `onChange` (outputs, a
// neighbour chat's file, the View tab): then nothing shows its characters.
//
// The toolbar of the reading view stays: table of contents, find (CodeMirror's search), text size, line width, print, copy and share.
// Loaded on demand (components/viewer/lazy.tsx `Live`) — the chat never carries CodeMirror's Markdown, KaTeX, Shiki or Mermaid.
import { type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { EditorView, keymap } from "@codemirror/view";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { useT } from "@/lib/i18n";
import { renderMarkdown, type OutlineEntry } from "@/lib/viewer/markdown";
import { anchorIndex, resolveReference } from "@/lib/md-preview";
import { clampFont } from "@/lib/viewer/prefs";
import { textPx } from "@/lib/appearance";
import { textSizeMeasurement } from "@/lib/text-size-cm";
import { takeFocus } from "@/lib/modal-room";
import { useViewerPrefs } from "@/components/viewer/usePrefs";
import { printDocument, copyDocument } from "@/components/viewer/output";
import { enhance } from "@/components/viewer/enhance";
import { ReadingMode, concealPlugin, editorTheme, focusField, focusObserver, readingTheme, tablesField } from "@/components/MarkdownEditor";
import { blockHtml, liveHighlight, liveRendering, type LiveContext } from "@/components/viewer/live/extensions";
import { keepPlace, placeOf } from "@/components/viewer/live/places";
import "katex/dist/katex.min.css";
import "../viewer.css";

export type LiveProps = {
  /** The Markdown source. */
  text: string;
  /** Edits of the text; without it the file is read-only. */
  onChange?: (text: string) => void;
  /** The file, relative to its root — references resolve against it. */
  path: string;
  /** The address of a file next to it (an image of the document). */
  imageUrl: (path: string) => string;
  /** A link to another file of the same root. */
  onFile: (path: string, row: number | null, markdown: boolean) => void;
  /** The link to this file (and a heading in it). */
  linkFor?: (anchor: string | null) => string | null;
  /** The "Share" button (components/viewer/SharePanel.tsx, handed in from outside). */
  share?: (button: { className: string; children: ReactNode }) => ReactNode;
  /** A heading to scroll to once drawn (deep link). */
  anchor?: string | null;
  /** Take focus on mount. */
  focus?: boolean;
  /** Without the toolbar and the table of contents (the iOS app brings its own). */
  bare?: boolean;
  /** The text size from the host instead of the device preference. */
  font?: number;
  /** The headings, whenever they change (the iOS app shows them in its own menu). */
  onOutline?: (entries: OutlineEntry[]) => void;
  /** Hands the host a way to scroll to a heading (the iOS app's menu). */
  control?: (api: { scrollTo: (id: string) => void }) => void;
  /** A link outward (default: a new window; the iOS page hands it to the app). */
  onExternal?: (href: string) => void;
  /** A touch screen: a tap opens a drawn link even while editing. */
  openOnTap?: boolean;
  /** Under this name the reading place is kept while the surface is away (another tab in front, the window closed) and taken up
   *  again when it comes back. Missing: nothing is kept. */
  scrollKey?: string;
  /** The host moves the scroller itself, to this many pixels from the top. iOS: WebKit's native scroll layer keeps its own offset and
   *  hands it back to the page after a write from the page — a heading jump and a kept place go through the app. */
  scrollHost?: (top: number) => void;
};


const icon = (d: React.ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);

export default function LivePane({ text, onChange, path, imageUrl, onFile, linkFor, share, anchor, focus, bare, font, onOutline, control, onExternal, openOnTap, scrollKey, scrollHost }: LiveProps) {
  const t = useT();
  const [prefs, setPrefs] = useViewerPrefs();
  const cm = useRef<ReactCodeMirrorRef>(null);
  const [view, setView] = useState<EditorView | null>(null);
  const [active, setActive] = useState("");
  const [notice, setNotice] = useState("");
  const editable = Boolean(onChange);

  // The callers pass fresh closures on every render: read through refs, so the context (and with it every drawn block) changes only
  // with the file.
  const imageUrlRef = useRef(imageUrl); imageUrlRef.current = imageUrl;
  const onFileRef = useRef(onFile); onFileRef.current = onFile;
  const titles = useMemo(() => ({ note: t("Note##alert"), tip: t("Tip##alert"), important: t("Important##alert"), warning: t("Warning##alert"), caution: t("Caution##alert") }), [t]);
  const texts = useMemo(() => ({ copy: t("Copy"), copied: t("Copied"), diagramFailed: t("Diagram could not be drawn") }), [t]);

  // The headings of the text (the reading view's ids — `#anchor` links and deep links keep working).
  const shown = useDeferredValue(text);
  const outline = useMemo<OutlineEntry[]>(() => renderMarkdown(shown, titles).outline, [shown, titles]);
  const outlineRef = useRef(outline); outlineRef.current = outline;

  // A jump through the host (`scrollHost`): the page learns of the moved layer only with the next scroll event, and the editor drawing
  // the lines there corrects its scroll anchor from the old offset in between — so the jump is checked and made again until the
  // scroller stands there (bounded; the reader's own action ends it).
  const hostRef = useRef(scrollHost); hostRef.current = scrollHost;
  const jumpRef = useRef(0);
  const jump = useCallback((v: EditorView, top: number) => {
    const host = hostRef.current;
    if (!host) { v.scrollDOM.scrollTop = top; return; }
    clearTimeout(jumpRef.current);
    const go = (tries: number) => {
      host(Math.max(0, top));
      jumpRef.current = window.setTimeout(() => {
        const s = v.scrollDOM, most = s.scrollHeight - s.clientHeight;
        if (tries < 10 && Math.abs(s.scrollTop - Math.min(top, most)) > 4) go(tries + 1);
      }, 150);
    };
    go(0);
  }, []);
  useEffect(() => {
    const stop = () => clearTimeout(jumpRef.current);
    const acts = ["wheel", "touchstart", "keydown"];
    for (const e of acts) document.addEventListener(e, stop, { capture: true, passive: true });
    return () => { stop(); for (const e of acts) document.removeEventListener(e, stop, { capture: true }); };
  }, []);
  const scrollToLine = useCallback((line: number) => {
    const v = cm.current?.view;
    if (!v) return;
    const doc = v.state.doc;
    const at = doc.line(Math.min(Math.max(1, line + 1), doc.lines)).from;
    // The caret goes along: WebKit (iOS) keeps the selection of an editable surface in view and pulls the scroller back to it.
    if (!hostRef.current) { v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 8 }) }); return; }
    v.dispatch({ selection: { anchor: at } });
    v.requestMeasure({ read: () => v.lineBlockAt(at).top + v.documentPadding.top - 8, write: (top) => jump(v, top) });
  }, [jump]);
  const scrollTo = useCallback((id: string) => {
    const o = outlineRef.current;
    let i = o.findIndex((h) => h.id === id);
    if (i < 0) i = anchorIndex(o.map((h) => h.text), id);
    if (i >= 0) scrollToLine(o[i].line);
  }, [scrollToLine]);

  const onOutlineRef = useRef(onOutline); onOutlineRef.current = onOutline;
  useEffect(() => { onOutlineRef.current?.(outline); }, [outline]);
  useEffect(() => { control?.({ scrollTo }); }, [control, scrollTo]);

  const ctx = useMemo<LiveContext>(() => ({
    path,
    imageUrl: (p) => imageUrlRef.current(p),
    onLink: (href) => {
      const v = resolveReference(path, href);
      if (v.kind === "anchor") scrollTo(v.id);
      else if (v.kind === "file") onFileRef.current(v.path, v.row, v.markdown);
    },
    toLine: scrollToLine,
    titles,
    texts,
    onExternal,
    openOnTap,
  }), [path, titles, texts, scrollTo, scrollToLine, onExternal, openOnTap]);

  const size = font ?? prefs.font;
  const extensions = useMemo(() => [
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(liveHighlight),
    concealPlugin,
    focusField,
    focusObserver,
    tablesField,
    ...liveRendering(ctx),
    editorTheme,
    readingTheme("20px 26px 40vh"),
    EditorView.theme({
      "&": { fontSize: textPx(size) },
      ".cm-content": { maxWidth: prefs.width === "wide" ? "none" : "860px", margin: "0 auto" },
    }),
    search({ top: true }),
    keymap.of(searchKeymap),
    textSizeMeasurement,
    EditorView.lineWrapping,
    ReadingMode.of(!editable),
  ], [ctx, size, prefs.width, editable]);

  // The deep link's heading, once the editor stands.
  const anchorDone = useRef<string | null>(null);
  useEffect(() => {
    if (!anchor || !view || anchorDone.current === anchor || !outline.length) return;
    anchorDone.current = anchor;
    scrollTo(anchor);
  }, [anchor, view, outline, scrollTo]);

  // The reading place: taken up when the editor stands (a deep link's heading wins), then kept on every scroll.
  useEffect(() => {
    if (!view || !scrollKey) return;
    const s = view.scrollDOM;
    let kept = anchor ? null : placeOf(scrollKey);
    // Taken up while the surface settles: the app's web view gets its height after the page drew, and drawn blocks (diagrams, images,
    // math) still change the document's height — so the place is set again on every size change and every foreign scroll until the
    // reader acts anywhere on the page (bounded). Meanwhile no place is kept: the settling scroll would overwrite it with the top.
    let settling = Boolean(kept && kept.pos <= view.state.doc.length);
    // The caret goes along: WebKit (iOS) keeps the selection of an editable surface in view and would pull the scroller back to it.
    if (kept && settling) view.dispatch({ selection: { anchor: view.state.doc.lineAt(kept.pos).from } });
    const restore = () => {
      const at = kept;
      if (!settling || !at || s.clientHeight < 40) return;
      view.requestMeasure({
        read: () => view.lineBlockAt(Math.min(at.pos, view.state.doc.length)).top + view.documentPadding.top + at.past,
        write: (top) => { if (settling) jump(view, top); },
      });
    };
    const settled = () => { settling = false; };
    let retries = 0, later = 0;
    const retry = () => {
      if (later || retries >= 20) return;
      retries += 1;
      later = window.setTimeout(() => { later = 0; restore(); }, 100);
    };
    restore();
    // Back in view after the surface was hidden or taken out of the page (the chat's Artifacts tab keeps its file alive while
    // another tab is in front, and the browser drops a detached scroller's offset): take up the place kept before it went.
    let away = s.clientHeight < 40 || !s.isConnected;
    const resized = () => {
      const now = s.clientHeight < 40 || !s.isConnected;
      if (away && !now) {
        const back = placeOf(scrollKey);
        if (back && back.pos <= view.state.doc.length) { kept = back; settling = true; retries = 0; }
      }
      away = now;
      restore();
    };
    const sized = new ResizeObserver(resized);
    sized.observe(s);
    sized.observe(view.contentDOM);
    const acts = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const e of acts) document.addEventListener(e, settled, { capture: true, passive: true });
    let frame = 0;
    const keep = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (settling) { retry(); return; }
        // A surface on its way out (the app's view popped, a hidden tab) collapses and scrolls to the top: that is no reading place.
        if (s.clientHeight < 40 || document.visibilityState === "hidden") return;
        const top = s.scrollTop - view.documentPadding.top;
        const block = view.lineBlockAtHeight(Math.max(0, top));
        keepPlace(scrollKey, { pos: block.from, past: Math.max(0, top - block.top) });
      });
    };
    s.addEventListener("scroll", keep, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
      sized.disconnect();
      s.removeEventListener("scroll", keep);
      for (const e of acts) document.removeEventListener(e, settled, { capture: true });
    };
  }, [view, scrollKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The heading in view (the table of contents marks it).
  useEffect(() => {
    if (!view || !outline.length) return;
    const s = view.scrollDOM;
    const update = () => {
      const top = view.lineBlockAtHeight(s.scrollTop + 24).from;
      const line = view.state.doc.lineAt(top).number - 1;
      let current = outline[0].id;
      for (const h of outline) { if (h.line <= line) current = h.id; else break; }
      setActive(current);
    };
    update();
    s.addEventListener("scroll", update, { passive: true });
    return () => s.removeEventListener("scroll", update);
  }, [view, outline]);

  useEffect(() => { if (focus && view && editable) takeFocus(view.contentDOM, { go: () => view.focus() }); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (s: string) => { setNotice(s); window.setTimeout(() => setNotice(""), 1600); };
  /** The whole document as the reading view draws it — for print and copy (they take a rendered article). */
  const article = async (): Promise<HTMLElement> => {
    const a = document.createElement("article");
    a.className = "md-doc";
    a.innerHTML = blockHtml(text, ctx);
    await enhance(a, texts);
    return a;
  };

  const showToc = !bare && prefs.toc && outline.length > 1;
  const minLevel = outline.reduce((m, h) => Math.min(m, h.level), 6);
  const tool = "cb-viewer-tool";
  return (
    <div className="cb-viewer @container flex h-full min-h-0 min-w-0 flex-col" data-live-editor={editable ? "edit" : "read"}>
      {!bare && <div className="flex shrink-0 items-center gap-0.5 border-b border-edge px-2 py-1" role="toolbar" aria-label={t("Reading options")}>
        <button type="button" className={tool} aria-pressed={prefs.toc} disabled={outline.length < 2} title={t("Table of contents")} aria-label={t("Table of contents")} onClick={() => setPrefs({ toc: !prefs.toc })}>
          {icon(<><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>)}
        </button>
        <button type="button" className={tool} title={`${t("Find in document")} (⌘F)`} aria-label={t("Find in document")} onClick={() => { const v = cm.current?.view; if (v) openSearchPanel(v); }}>
          {icon(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>)}
        </button>
        <span className="mx-1 h-4 w-px bg-edge" aria-hidden />
        <button type="button" className={tool} title={t("Smaller text")} aria-label={t("Smaller text")} onClick={() => setPrefs({ font: clampFont(prefs.font - 1) })}><span className="text-[11px] font-semibold">A−</span></button>
        <span className="w-6 text-center font-mono text-[11px] text-dim tabular-nums" aria-live="polite">{prefs.font}</span>
        <button type="button" className={tool} title={t("Larger text")} aria-label={t("Larger text")} onClick={() => setPrefs({ font: clampFont(prefs.font + 1) })}><span className="text-[13px] font-semibold">A+</span></button>
        <button type="button" className={tool} aria-pressed={prefs.width === "wide"} title={prefs.width === "wide" ? t("Narrow lines") : t("Full width")} aria-label={prefs.width === "wide" ? t("Narrow lines") : t("Full width")} onClick={() => setPrefs({ width: prefs.width === "wide" ? "narrow" : "wide" })}>
          {icon(prefs.width === "wide" ? <><path d="M4 12h16" /><path d="M8 8l-4 4 4 4M16 8l4 4-4 4" /></> : <><path d="M9 6v12M15 6v12" /></>)}
        </button>
        <span className="flex-1" />
        {notice && <span className="mr-2 text-[11.5px] text-ok" role="status">{notice}</span>}
        <button type="button" className={tool} title={t("Print or save as PDF")} aria-label={t("Print or save as PDF")} onClick={() => { void article().then((a) => printDocument(a, path)); }}>
          {icon(<><path d="M6 9V3h12v6" /><rect x="6" y="14" width="12" height="7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /></>)}
        </button>
        <button type="button" className={tool} title={t("Copy as formatted text")} aria-label={t("Copy as formatted text")} onClick={() => { void article().then((a) => copyDocument(a, text)).then((ok) => flash(ok ? t("Copied") : t("Copying failed"))); }}>
          {icon(<><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>)}
        </button>
        {share ? share({ className: tool, children: icon(<><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>) }) : linkFor && (
          <button type="button" className={tool} title={t("Copy link")} aria-label={t("Copy link")} onClick={() => { const l = linkFor(null); if (l) void navigator.clipboard?.writeText(l).then(() => flash(t("Link copied"))); }}>
            {icon(<><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>)}
          </button>
        )}
      </div>}
      <div className="flex min-h-0 flex-1">
        {showToc && (
          <nav className="cb-scroll hidden w-56 shrink-0 overflow-y-auto border-r border-edge py-3 pl-2 pr-1 @3xl:block" aria-label={t("Table of contents")} data-viewer-toc>
            {outline.map((h) => (
              <button key={h.id} type="button" onClick={() => scrollTo(h.id)} title={h.text}
                className={`block w-full truncate rounded-md py-1 pr-2 text-left text-[12px] transition-colors hover:bg-hover ${active === h.id ? "font-medium text-accent" : "text-dim hover:text-fg"}`}
                style={{ paddingLeft: 8 + (h.level - minLevel) * 12 }}>
                {h.text || "—"}
              </button>
            ))}
          </nav>
        )}
        <div className="min-h-0 min-w-0 flex-1">
          <CodeMirror
            ref={cm}
            className="h-full"
            height="100%"
            value={text}
            onChange={onChange}
            editable={editable}
            readOnly={!editable}
            theme="none"
            extensions={extensions}
            onCreateEditor={(v) => setView(v)}
            basicSetup={{
              lineNumbers: false, foldGutter: false, highlightActiveLine: false, highlightActiveLineGutter: false, highlightSelectionMatches: false,
              autocompletion: false, bracketMatching: false, closeBrackets: false, searchKeymap: false,
            }}
          />
        </div>
      </div>
    </div>
  );
}
