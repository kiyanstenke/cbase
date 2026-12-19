"use client";
// Find in the viewer (⌘F while the viewer has focus): a field under the toolbar, matches highlighted with the CSS Custom Highlight API
// (no change to the document's DOM — the scroll sync and the heading marks stay untouched), Enter / Shift+Enter step, Esc closes and
// gives the focus back to the surface. The matching itself is pure (lib/viewer/find.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { findMatches, stepMatch } from "@/lib/viewer/find";

type T = (key: string, params?: Record<string, string | number>) => string;

const ALL = "cb-find";
const CURRENT = "cb-find-current";

type HighlightRegistry = { set: (name: string, h: unknown) => void; get: (name: string) => unknown; delete: (name: string) => void };
const registry = (): HighlightRegistry | null => (typeof CSS !== "undefined" && "highlights" in CSS ? (CSS as unknown as { highlights: HighlightRegistry }).highlights : null);
const HighlightClass = (): (new (...r: Range[]) => unknown) | null => (typeof window !== "undefined" && "Highlight" in window ? (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight : null);

function textNodes(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // Not the copy buttons, not the hidden MathML twin of a formula.
    acceptNode: (n) => ((n.parentElement?.closest(".md-copy, .katex-mathml, .md-anchor") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)),
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

export function FindBar({ t, root, surface, version, onClose }: {
  t: T;
  /** The document (the article). */
  root: () => HTMLElement | null;
  /** The scroll surface. */
  surface: () => HTMLElement | null;
  /** Changes when the document was redrawn (search again). */
  version: number;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  const ranges = useMemo(() => {
    const r = root();
    if (!r || !query) return [] as Range[];
    const nodes = textNodes(r);
    return findMatches(nodes.map((n) => n.data), query).map((m) => {
      const range = document.createRange();
      range.setStart(nodes[m.start.node], m.start.offset);
      range.setEnd(nodes[m.end.node], m.end.offset);
      return range;
    });
  }, [query, version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setCurrent(ranges.length ? 0 : -1); }, [ranges]);

  useEffect(() => {
    const reg = registry(), H = HighlightClass();
    if (!reg || !H) return;
    // The names are global (one CSS rule): a second viewer (window and a View tab) may own them now — remove only our own.
    const all = new H(...ranges);
    const one = current >= 0 && ranges[current] ? new H(ranges[current]) : null;
    reg.set(ALL, all);
    if (one) {
      reg.set(CURRENT, one);
      const s = surface(), box = ranges[current].getBoundingClientRect();
      if (s) {
        const top = s.getBoundingClientRect().top;
        if (box.top < top + 40 || box.bottom > top + s.clientHeight - 20) s.scrollTop += box.top - top - s.clientHeight / 3;
      }
    } else reg.delete(CURRENT);
    return () => { if (reg.get(ALL) === all) reg.delete(ALL); if (one && reg.get(CURRENT) === one) reg.delete(CURRENT); };
  }, [ranges, current]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5" data-viewer-find>
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); setCurrent((c) => stepMatch(ranges.length, c, e.shiftKey ? -1 : 1)); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        }}
        placeholder={t("Find in document")}
        aria-label={t("Find in document")}
        spellCheck={false}
        className="min-w-0 flex-1 rounded-md border border-edge bg-transparent px-2 py-1 text-[12.5px] text-fg outline-none focus:border-accent"
      />
      <span className="shrink-0 font-mono text-[11px] text-dim tabular-nums">
        {query ? (ranges.length ? `${current + 1}/${ranges.length}` : t("No matches")) : ""}
      </span>
      <button type="button" className="cb-viewer-tool" aria-label={t("Previous match")} disabled={!ranges.length} onClick={() => setCurrent((c) => stepMatch(ranges.length, c, -1))}>↑</button>
      <button type="button" className="cb-viewer-tool" aria-label={t("Next match")} disabled={!ranges.length} onClick={() => setCurrent((c) => stepMatch(ranges.length, c, 1))}>↓</button>
      <button type="button" className="cb-viewer-tool" aria-label={t("Close")} onClick={onClose}>×</button>
    </div>
  );
}
