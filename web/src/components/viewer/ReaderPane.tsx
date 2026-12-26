"use client";
// The file viewer's reading view of a Markdown file (spec "Datei-Viewer", step 1): a toolbar (table of contents, find, font size, line
// width, print, copy, link), the table of contents beside the text, and the scroll surface with the document. Loaded only when a file
// is opened (components/viewer/lazy.tsx) — the chat never pulls markdown-it, Shiki, KaTeX or Mermaid.
//
// The document: lib/viewer/markdown.ts renders, lib/viewer/sanitize.ts cleans (DOMPurify; images and links resolved RELATIVE TO THE
// FILE via `imageUrl`/`onFile`; images from outside load, without a referrer — E15), components/viewer/enhance.ts fills code, formulas
// and diagrams afterwards. The surface keeps the contract of the code tab's preview (components/code/MarkdownPreview.tsx): top-level
// blocks carry `data-line`, headings `data-md-heading` and their `id` — the scroll sync with the editor and `#anchor` links work on it.
import { type ReactNode, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import DOMPurify from "dompurify";
import { useT } from "@/lib/i18n";
import { renderMarkdown, type OutlineEntry } from "@/lib/viewer/markdown";
import { sanitizeHtml } from "@/lib/viewer/sanitize";
import { anchorIndex, resolveReference } from "@/lib/md-preview";
import { clampFont } from "@/lib/viewer/prefs";
import { textPx } from "@/lib/appearance";
import { enhance } from "@/components/viewer/enhance";
import { FindBar } from "@/components/viewer/FindBar";
import { useViewerPrefs } from "@/components/viewer/usePrefs";
import { isTopRoom, takeFocus, useModalRoom } from "@/lib/modal-room";
import { printDocument, copyDocument } from "@/components/viewer/output";
import "katex/dist/katex.min.css";
import "./viewer.css";

export type ReaderProps = {
  /** The Markdown source. */
  text: string;
  /** The file, relative to its root — references resolve against it. */
  path: string;
  /** The address of a file next to it (an image of the document). */
  imageUrl: (path: string) => string;
  /** A link to another file of the same root. */
  onFile: (path: string, row: number | null, markdown: boolean) => void;
  /** The link to this file (and a heading in it); missing: no link buttons. */
  linkFor?: (anchor: string | null) => string | null;
  /** The "Share" button in place of "Copy link" (the app's components/viewer/SharePanel.tsx, handed in from outside: the reader is also
   *  bundled into the iOS viewer and the public share page, which must not carry the app's sign-in and API code). */
  share?: (button: { className: string; children: ReactNode }) => ReactNode;
  /** The scroll surface (the code tab's preview syncs with the editor over it). */
  surfaceRef?: Ref<HTMLDivElement>;
  /** Attributes of the surface (the preview's `data-md-preview`). */
  surfaceData?: Record<string, string>;
  /** Called after every redraw of the document (the blocks moved). */
  onDrawn?: () => void;
  /** Take focus on mount. */
  focus?: boolean;
  /** A heading to scroll to once drawn (deep link). */
  anchor?: string | null;
  /** Without the toolbar, the table of contents and the find bar: the host brings its own (the iOS app, src/viewer-app/main.tsx). */
  bare?: boolean;
  /** The text size from the host instead of the device preference (the iOS app's pinch). */
  font?: number;
};

const icon = (d: React.ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);

/** An image of the document over the page. */
function ZoomedImage({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const { shown, room, onKeyDown } = useModalRoom(root, root);
  // In the capture phase of the window, before the window the document stands in: that one stays open.
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape" && isTopRoom(room)) { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [room, onClose]);
  if (!shown) return null;
  return createPortal(
    <div ref={root} tabIndex={-1} onKeyDown={onKeyDown} className="cb-overlay fixed inset-0 z-[90] grid place-items-center bg-black/70 p-6 outline-none" onClick={(e) => { e.stopPropagation(); onClose(); }} role="dialog" aria-modal="true" aria-label={alt || t("Image")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} referrerPolicy="no-referrer" className="max-h-full max-w-full rounded-lg object-contain shadow-2xl" />
    </div>,
    document.body,
  );
}

export default function ReaderPane({ text, path, imageUrl, onFile, linkFor, share, surfaceRef, surfaceData, onDrawn, focus, anchor, bare, font }: ReaderProps) {
  const t = useT();
  const [prefs, setPrefs] = useViewerPrefs();
  const surface = useRef<HTMLDivElement | null>(null);
  const article = useRef<HTMLElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [active, setActive] = useState("");
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);
  const [notice, setNotice] = useState("");

  const hasLink = Boolean(linkFor);
  const onDrawnRef = useRef(onDrawn);
  onDrawnRef.current = onDrawn;
  const setSurface = useCallback((el: HTMLDivElement | null) => {
    surface.current = el;
    if (typeof surfaceRef === "function") surfaceRef(el);
    else if (surfaceRef) (surfaceRef as { current: HTMLDivElement | null }).current = el;
  }, [surfaceRef]);

  const titles = useMemo(() => ({ note: t("Note##alert"), tip: t("Tip##alert"), important: t("Important##alert"), warning: t("Warning##alert"), caution: t("Caution##alert") }), [t]);
  // The callers pass `imageUrl` as a fresh closure on every render (the chat re-renders while an agent streams): read through a ref,
  // so the document is rendered again only when its text or path changes. Typing (side by side, the code tab's preview) renders the
  // deferred text — the field stays responsive, the drawing follows when there is time.
  const imageUrlRef = useRef(imageUrl);
  imageUrlRef.current = imageUrl;
  const shown = useDeferredValue(text);
  const { html, outline } = useMemo(() => {
    const r = renderMarkdown(shown, titles);
    const clean = sanitizeHtml(DOMPurify, r.html, {
      image: (src) => {
        if (/^data:image\//i.test(src)) return src;
        const v = resolveReference(path, src);
        if (v.kind === "extern" && /^https?:/i.test(v.href)) return v.href;
        return v.kind === "file" ? imageUrlRef.current(v.path) : null;
      },
      link: (href) => {
        const v = resolveReference(path, href);
        if (v.kind === "extern") return { href: v.href, external: true };
        if (v.kind === "anchor" || v.kind === "file") return { href, external: false };
        return null;
      },
    });
    return { html: clean, outline: r.outline };
  }, [shown, path, titles]);

  // The document into the DOM, then the post pass. Layout effect: the caller's scroll positioning (preview: to the editor's line) runs
  // on the blocks of THIS text.
  useLayoutEffect(() => {
    const a = article.current;
    if (!a) return;
    a.innerHTML = html;
    // The heading ids from the outline: the sanitizer drops ids that clash with DOM names ("title", "images", "links" …).
    const marked = a.querySelectorAll<HTMLElement>("[data-md-heading]");
    marked.forEach((h, i) => { if (outline[i]) h.id = outline[i].id; });
    if (hasLink) {
      for (const h of a.querySelectorAll<HTMLElement>("[data-md-heading]")) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "md-anchor";
        b.dataset.anchor = h.id;
        b.setAttribute("aria-label", t("Copy link to this section"));
        b.title = t("Copy link to this section");
        b.textContent = "#";
        h.appendChild(b);
      }
    }
    setVersion((v) => v + 1);
    onDrawnRef.current?.();
    let live = true;
    void enhance(a, { copy: t("Copy"), copied: t("Copied"), diagramFailed: t("Diagram could not be drawn") }, () => live).then(() => {
      if (!live) return;
      setVersion((v) => v + 1);
      onDrawnRef.current?.();
    });
    return () => { live = false; };
  }, [html, path, hasLink]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (focus) takeFocus(surface.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const headingById = useCallback((id: string): HTMLElement | null => {
    const a = article.current;
    if (!a) return null;
    const exact = a.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
    if (exact) return exact;
    const hs = [...a.querySelectorAll<HTMLElement>("[data-md-heading]")];
    const i = anchorIndex(hs.map((h) => h.firstChild?.textContent ?? h.textContent ?? ""), id);
    return i >= 0 ? hs[i] : null;
  }, []);
  const scrollTo = useCallback((id: string) => {
    const el = headingById(id), s = surface.current;
    if (!el || !s) return;
    s.scrollTop += el.getBoundingClientRect().top - s.getBoundingClientRect().top - 8;
  }, [headingById]);

  // A deep link's heading, once the document stands.
  const anchorDone = useRef<string | null>(null);
  useEffect(() => {
    if (!anchor || anchorDone.current === anchor || !version) return;
    if (headingById(anchor)) { anchorDone.current = anchor; scrollTo(anchor); }
  }, [anchor, version, headingById, scrollTo]);

  // The heading at the top of the surface (table of contents).
  useEffect(() => {
    const s = surface.current;
    if (!s || !outline.length) return;
    const update = () => {
      // At the end of the document the last headings never reach the top: then the last one that is visible counts.
      const box = s.getBoundingClientRect();
      const top = s.scrollTop + s.clientHeight >= s.scrollHeight - 2 ? box.bottom - 24 : box.top + 24;
      let current = outline[0].id;
      for (const h of article.current?.querySelectorAll<HTMLElement>("[data-md-heading]") ?? []) {
        if (h.getBoundingClientRect().top <= top) current = h.id; else break;
      }
      setActive(current);
    };
    update();
    s.addEventListener("scroll", update, { passive: true });
    return () => s.removeEventListener("scroll", update);
  }, [outline, version]);

  const flash = (s: string) => { setNotice(s); window.setTimeout(() => setNotice(""), 1600); };
  const copyLink = (id: string | null) => {
    const link = linkFor?.(id);
    if (!link) return;
    void navigator.clipboard?.writeText(link).then(() => flash(t("Link copied")));
  };

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const anchorButton = target.closest<HTMLElement>("button.md-anchor");
    if (anchorButton) { e.preventDefault(); copyLink(anchorButton.dataset.anchor ?? null); return; }
    const img = target.closest<HTMLImageElement>("img[data-md-image]");
    if (img && !target.closest("a")) { setZoom({ src: img.src, alt: img.alt }); return; }
    const a = target.closest<HTMLAnchorElement>("a[data-md-href]");
    if (!a) return;
    e.preventDefault();
    const v = resolveReference(path, a.dataset.mdHref ?? "");
    if (v.kind === "anchor") scrollTo(v.id);
    else if (v.kind === "file") onFile(v.path, v.row, v.markdown);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      setFindOpen(true);
    }
  };

  const showToc = !bare && prefs.toc && outline.length > 1;
  const minLevel = outline.reduce((m, h) => Math.min(m, h.level), 6);
  const tool = "cb-viewer-tool";

  return (
    <div className="cb-viewer @container flex h-full min-h-0 min-w-0 flex-col" onKeyDownCapture={onKeyDown}>
      {!bare && <div className="flex shrink-0 items-center gap-0.5 border-b border-edge px-2 py-1" role="toolbar" aria-label={t("Reading options")}>
        <button type="button" className={tool} aria-pressed={prefs.toc} disabled={outline.length < 2} title={t("Table of contents")} aria-label={t("Table of contents")} onClick={() => setPrefs({ toc: !prefs.toc })}>
          {icon(<><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>)}
        </button>
        <button type="button" className={tool} aria-pressed={findOpen} title={`${t("Find in document")} (⌘F)`} aria-label={t("Find in document")} onClick={() => setFindOpen((v) => !v)}>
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
        <button type="button" className={tool} title={t("Print or save as PDF")} aria-label={t("Print or save as PDF")} onClick={() => { if (article.current) printDocument(article.current, path); }}>
          {icon(<><path d="M6 9V3h12v6" /><rect x="6" y="14" width="12" height="7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /></>)}
        </button>
        <button type="button" className={tool} title={t("Copy as formatted text")} aria-label={t("Copy as formatted text")} onClick={() => { if (article.current) void copyDocument(article.current, text).then((ok) => flash(ok ? t("Copied") : t("Copying failed"))); }}>
          {icon(<><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>)}
        </button>
        {share ? share({ className: tool, children: icon(<><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>) }) : linkFor && (
          <button type="button" className={tool} title={t("Copy link")} aria-label={t("Copy link")} onClick={() => copyLink(null)}>
            {icon(<><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>)}
          </button>
        )}
      </div>}
      {findOpen && !bare && (
        <FindBar t={t} root={() => article.current} surface={() => surface.current} version={version} onClose={() => { setFindOpen(false); surface.current?.focus({ preventScroll: true }); }} />
      )}
      <div className="flex min-h-0 flex-1">
        {showToc && (
          <nav className="cb-scroll hidden w-56 shrink-0 overflow-y-auto border-r border-edge py-3 pl-2 pr-1 @3xl:block" aria-label={t("Table of contents")} data-viewer-toc>
            {outline.map((h: OutlineEntry) => (
              <button
                key={h.id}
                type="button"
                onClick={() => scrollTo(h.id)}
                className={`block w-full truncate rounded-md py-1 pr-2 text-left text-[12px] transition-colors hover:bg-hover ${active === h.id ? "font-medium text-accent" : "text-dim hover:text-fg"}`}
                style={{ paddingLeft: 8 + (h.level - minLevel) * 12 }}
                title={h.text}
              >
                {h.text || "—"}
              </button>
            ))}
          </nav>
        )}
        <div
          ref={setSurface}
          tabIndex={-1}
          className="cb-scroll min-h-0 min-w-0 flex-1 overflow-auto outline-none"
          {...surfaceData}
          onClick={onClick}
        >
          <article
            ref={article}
            className={`md-doc mx-auto px-[26px] py-5 ${prefs.width === "wide" ? "max-w-none" : "max-w-[860px]"}`}
            style={{ fontSize: textPx(font ?? prefs.font) }}
          />
        </div>
      </div>
      {zoom && <ZoomedImage {...zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}
