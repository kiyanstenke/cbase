"use client";
// CSV / TSV in the viewer (spec "Datei-Viewer" E3): a table with a fixed header, row numbers, a click on a column head sorts (ascending,
// descending, back to the file's order; numbers as numbers), a filter over all cells. Only the visible rows are drawn
// (lib/viewer/lines.ts) — a 20 MiB export stays fluid. Widths come from the first rows' content; a long cell is cut and shows itself whole
// on hover. Parsing and sorting are lib/viewer/table.ts.
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { filterOrder, foldRows, parseTable, sortOrder } from "@/lib/viewer/table";
import { rowWindow } from "@/lib/viewer/lines";

const ROW = 26;

export function TableView({ text, path }: { text: string; path: string }) {
  const t = useT();
  const table = useMemo(() => parseTable(text, path), [text, path]);
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);
  const [query, setQuery] = useState("");
  const sorted = useMemo(
    () => (sort ? sortOrder(table.rows, sort.col, sort.dir) : table.rows.map((_, i) => i)),
    [table, sort],
  );
  // The filter types on the deferred query over an index folded once per table: the field stays responsive on a large file.
  const deferred = useDeferredValue(query);
  const folded = useMemo(() => foldRows(table.rows), [table]);
  const order = useMemo(() => filterOrder(table.rows, sorted, deferred, folded), [table, sorted, deferred, folded]);
  const widths = useMemo(() => table.header.map((h, c) => {
    let longest = h.length;
    for (let r = 0; r < Math.min(200, table.rows.length); r++) longest = Math.max(longest, (table.rows[r][c] ?? "").length);
    return Math.max(64, Math.min(360, longest * 7.4 + 28));
  }), [table]);
  const numberWidth = Math.max(40, String(table.rows.length).length * 8 + 20);
  const columns = `${numberWidth}px ${widths.map((w) => `${Math.round(w)}px`).join(" ")}`;

  const scroller = useRef<HTMLDivElement | null>(null);
  const [port, setPort] = useState({ top: 0, height: 600 });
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
  const w = rowWindow(port.top, port.height - ROW, ROW, order.length);

  const clickHead = (c: number) => setSort((s) => (!s || s.col !== c ? { col: c, dir: "asc" } : s.dir === "asc" ? { col: c, dir: "desc" } : null));
  const cell = "truncate border-b border-r border-edge px-2 leading-[25px]";
  const rows = [];
  for (let k = w.start; k < w.end; k++) {
    const i = order[k];
    rows.push(
      <div key={i} role="row" className="grid hover:bg-hover/60" style={{ gridTemplateColumns: columns, height: ROW }}>
        <span className={`${cell} sticky left-0 bg-panel text-right tabular-nums text-dim`}>{i + 1}</span>
        {table.rows[i].map((v, c) => <span key={c} role="cell" className={cell} title={v.length > 30 ? v : undefined}>{v}</span>)}
      </div>,
    );
  }
  const delimiterName = table.delimiter === "\t" ? t("Tab##delimiter") : table.delimiter;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-viewer-table>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-edge px-3 py-1.5 text-[11.5px] text-dim">
        <span className="tabular-nums" data-viewer-rows>
          {query ? t("{shown} of {n} rows", { shown: order.length.toLocaleString(), n: table.rows.length.toLocaleString() }) : t("{n} rows", { n: table.rows.length.toLocaleString() })}
        </span>
        <span>{t("{n} columns", { n: table.header.length })}</span>
        <span>{t("Delimiter: {d}", { d: delimiterName })}</span>
        {table.ragged && <span className="text-warn">{t("Rows of different length")}</span>}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Filter rows…")}
          aria-label={t("Filter rows…")}
          className="ml-auto h-7 w-48 rounded-md border border-edge bg-transparent px-2 text-[12px] text-fg outline-none focus:border-accent"
        />
      </div>
      <div ref={scroller} role="table" className="cb-scroll relative min-h-0 flex-1 overflow-auto text-[12px] text-fg">
        <div className="min-w-max">
          <div role="row" className="sticky top-0 z-10 grid bg-panel font-medium" style={{ gridTemplateColumns: columns, height: ROW }}>
            <span className={`${cell} sticky left-0 z-10 bg-panel`} />
            {table.header.map((h, c) => (
              <button
                key={c}
                type="button"
                role="columnheader"
                aria-sort={sort?.col === c ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                onClick={() => clickHead(c)}
                className={`${cell} flex items-center gap-1 text-left hover:bg-hover`}
                title={h}
              >
                <span className="truncate">{h || " "}</span>
                {sort?.col === c && <span className="text-accent">{sort.dir === "asc" ? "↑" : "↓"}</span>}
              </button>
            ))}
          </div>
          <div style={{ height: w.total, position: "relative" }}>
            <div style={{ transform: `translateY(${w.top}px)` }}>{rows}</div>
          </div>
        </div>
        {!order.length && <p className="px-4 py-6 text-center text-[12.5px] text-dim">{query ? t("No rows match.") : t("The table is empty.")}</p>}
      </div>
    </div>
  );
}
