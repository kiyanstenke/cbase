"use client";
// Source in the viewer (spec "Datei-Viewer" E3): line numbers, colours by Shiki for a known language up to HIGHLIGHT_MAX (beyond it the
// text stays plain — colouring a 20 MiB log would stall the page), wrapping on or off. Long files draw only the visible lines
// (lib/viewer/lines.ts): every line has the same height, so a file of hundreds of thousands of lines scrolls like a short one. With
// wrapping on, lines have different heights; then the file is drawn whole, which only short files are allowed (WRAP_MAX lines).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { languageOf } from "@/lib/viewer/kind";
import { rowWindow, splitLines } from "@/lib/viewer/lines";
import { highlightLines } from "@/components/viewer/enhance";

const ROW = 19;
export const HIGHLIGHT_MAX = 512 * 1024;
const WRAP_MAX = 5000;

export function CodeView({ text, path, language }: { text: string; path: string; language?: string }) {
  const t = useT();
  const lines = useMemo(() => splitLines(text), [text]);
  const lang = language ?? languageOf(path);
  const [coloured, setColoured] = useState<string[] | null>(null);
  const [wrap, setWrap] = useState(false);
  const canWrap = lines.length <= WRAP_MAX;
  const scroller = useRef<HTMLDivElement | null>(null);
  const [port, setPort] = useState({ top: 0, height: 600 });

  useEffect(() => {
    setColoured(null);
    if (!lang || text.length > HIGHLIGHT_MAX) return;
    let live = true;
    void highlightLines(text, lang).then((l) => { if (live && l && l.length === lines.length) setColoured(l); }).catch(() => undefined);
    return () => { live = false; };
  }, [text, lang, lines.length]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setPort({ top: el.scrollTop, height: el.clientHeight });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", read); ro.disconnect(); };
  }, []);

  const gutter = `${String(lines.length).length + 1}ch`;
  // The scroll width from the longest line, measured once: taken from the drawn rows it would change while scrolling down.
  const longest = useMemo(() => lines.reduce((m, l) => Math.max(m, l.length), 0), [lines]);
  const wrapped = wrap && canWrap;
  const w = wrapped ? { start: 0, end: lines.length, top: 0, total: 0 } : rowWindow(port.top, port.height, ROW, lines.length);
  const rows = [];
  for (let i = w.start; i < w.end; i++) {
    rows.push(
      <div key={i} className="flex" style={wrapped ? undefined : { height: ROW }}>
        <span className="sticky left-0 shrink-0 select-none bg-panel pr-3 text-right text-dim/70" style={{ width: gutter }}>{i + 1}</span>
        {coloured
          ? <span className={`cb-code-line ${wrapped ? "whitespace-pre-wrap break-all" : "whitespace-pre"}`} dangerouslySetInnerHTML={{ __html: coloured[i] || " " }} />
          : <span className={wrapped ? "whitespace-pre-wrap break-all" : "whitespace-pre"}>{lines[i] || " "}</span>}
      </div>,
    );
  }
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-viewer-code={lang || "plain"}>
      <div className="flex shrink-0 items-center gap-3 border-b border-edge px-3 py-1.5 text-[11.5px] text-dim">
        <span className="tabular-nums">{t("{n} lines", { n: lines.length.toLocaleString() })}</span>
        {lang && <span>{lang}</span>}
        {text.length > HIGHLIGHT_MAX && lang && <span>{t("Too large for colours")}</span>}
        <label className={`ml-auto flex items-center gap-1.5 ${canWrap ? "" : "opacity-40"}`} title={canWrap ? undefined : t("Too many lines to wrap")}>
          <input type="checkbox" checked={wrapped} disabled={!canWrap} onChange={(e) => setWrap(e.target.checked)} />
          {t("Wrap lines")}
        </label>
      </div>
      <div ref={scroller} className="cb-scroll cb-code-view relative min-h-0 flex-1 overflow-auto bg-panel font-mono text-[12px] leading-[19px] text-fg">
        {wrapped ? (
          <div className="py-2 pr-4">{rows}</div>
        ) : (
          <div style={{ height: w.total + 16, position: "relative", minWidth: `calc(${gutter} + ${longest}ch + 2rem)` }} className="min-w-max">
            <div style={{ transform: `translateY(${w.top + 8}px)` }} className="pr-4">{rows}</div>
          </div>
        )}
      </div>
    </div>
  );
}
