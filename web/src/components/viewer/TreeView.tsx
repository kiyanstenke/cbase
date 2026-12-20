"use client";
// JSON / YAML / TOML as a tree in the viewer (spec "Datei-Viewer" E3). Branches open and close with a click (the first levels stand open),
// "Expand all" / "Collapse all", a branch shows its count, a huge branch its first entries and "Show more". A click on a key copies its
// address (`$.a[3].b`). A file that does not parse shows the parser's message above its source. YAML and TOML parsers are loaded only
// for such a file. Parsing and addresses are lib/viewer/tree.ts.
import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { childCount, childPath, childrenOf, expandable, initiallyOpen, isBranch, leafText, nodeType, parseStructured, treeFormat, type Parsed, type Parsers } from "@/lib/viewer/tree";
import { CodeView } from "@/components/viewer/CodeView";

const PAGE = 200;

let parsers: Promise<Parsers> | null = null;
const loadParsers = () => (parsers ??= Promise.all([import("yaml"), import("smol-toml")])
  .then(([y, toml]) => ({
    // Several documents (`---`, Kubernetes manifests): an array of them; one document: itself.
    yaml: (s: string) => {
      const docs = y.parseAllDocuments(s);
      const list = Array.isArray(docs) ? docs : [docs];
      for (const d of list) if (d.errors.length) throw d.errors[0];
      const values = list.map((d) => d.toJS({ maxAliasCount: 1000 }));
      return values.length === 1 ? values[0] : values;
    },
    toml: (s: string) => toml.parse(s),
  })));

export function TreeView({ text, path }: { text: string; path: string }) {
  const t = useT();
  const format = treeFormat(path);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  useEffect(() => {
    let live = true;
    setParsed(null);
    if (format === "json") { setParsed(parseStructured(text, "json")); return; }
    void loadParsers().then((p) => { if (live) setParsed(parseStructured(text, format, p)); });
    return () => { live = false; };
  }, [text, format]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [more, setMore] = useState<Record<string, number>>({});
  const [copied, setCopied] = useState("");
  useEffect(() => { if (parsed?.ok) { setOpen(initiallyOpen(parsed.value)); setMore({}); } }, [parsed]);

  // "Expand all" opens breadth first while the drawn rows stay bounded (the tree is not virtual: a 20 MiB dump must not mount a million rows).
  const allBranches = useMemo(() => (parsed?.ok ? expandable(parsed.value, 3000, PAGE) : new Set<string>()), [parsed]);

  if (!parsed) return <div className="grid h-full place-items-center text-[12px] text-dim">{t("Loading…")}</div>;
  if (!parsed.ok) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <p className="shrink-0 border-b border-edge px-4 py-2 text-[12px] text-danger" role="alert">{t("Could not read the file: {msg}", { msg: parsed.error })}</p>
        <div className="min-h-0 flex-1"><CodeView text={text} path={path} /></div>
      </div>
    );
  }

  const toggle = (at: string) => setOpen((s) => { const n = new Set(s); if (n.has(at)) n.delete(at); else n.add(at); return n; });
  const copy = (at: string) => { void navigator.clipboard?.writeText(at).then(() => { setCopied(at); window.setTimeout(() => setCopied((c) => (c === at ? "" : c)), 1200); }); };

  const node = (key: string | number | null, v: unknown, at: string, depth: number): React.ReactNode => {
    const branch = isBranch(v);
    const isOpen = open.has(at);
    const n = childCount(v);
    const type = nodeType(v);
    const keyEl = key === null ? null : (
      <button type="button" onClick={() => copy(at)} title={copied === at ? t("Copied") : t("Copy path {path}", { path: at })}
        className={`shrink-0 rounded px-0.5 hover:bg-hover ${typeof key === "number" ? "text-dim" : "text-accent"}`}>
        {typeof key === "number" ? key : key}
        <span className="text-dim">:</span>
      </button>
    );
    const pad = { paddingLeft: depth * 16 };
    if (!branch) {
      const tone = type === "string" ? "cb-tree-string" : type === "number" ? "cb-tree-number" : type === "boolean" || type === "null" ? "cb-tree-keyword" : "";
      return (
        <div key={at} className="flex items-start gap-1.5 py-px" style={pad} role="treeitem" aria-selected={false}>
          <span className="w-3 shrink-0" />
          {keyEl}
          <span className={`min-w-0 whitespace-pre-wrap break-all ${tone}`}>{leafText(v)}</span>
        </div>
      );
    }
    const shown = Math.min(n, more[at] ?? PAGE);
    return (
      <div key={at} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
        <div className="flex items-center gap-1.5 py-px" style={pad}>
          <button type="button" onClick={() => toggle(at)} className="grid w-3 shrink-0 place-items-center text-dim hover:text-fg" aria-label={isOpen ? t("Collapse") : t("Expand")}>
            <span className={`inline-block transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span>
          </button>
          {keyEl}
          <button type="button" onClick={() => toggle(at)} className="text-dim">
            {(() => {
              const count = type === "array" ? (n === 1 ? t("1 item") : t("{n} items", { n })) : n === 1 ? t("1 key") : t("{n} keys", { n });
              // Open: the count beside the key (the children follow); closed: the count in the brackets.
              return isOpen ? count : type === "array" ? `[ ${count} ]` : `{ ${count} }`;
            })()}
          </button>
        </div>
        {isOpen && (
          <div role="group">
            {childrenOf(v, shown).map(([k, c]) => node(k, c, childPath(at, k), depth + 1))}
            {shown < n && (
              <button type="button" onClick={() => setMore((m) => ({ ...m, [at]: shown + PAGE }))}
                className="py-0.5 text-accent hover:underline" style={{ paddingLeft: (depth + 1) * 16 + 18 }}>
                {t("Show {n} more", { n: Math.min(PAGE, n - shown) })}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-viewer-tree={format}>
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5 text-[11.5px] text-dim">
        <span className="uppercase">{format}</span>
        <button type="button" onClick={() => setOpen(new Set(allBranches))} className="ml-auto rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg">{t("Expand all")}</button>
        <button type="button" onClick={() => setOpen(new Set())} className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg">{t("Collapse all")}</button>
      </div>
      <div role="tree" className="cb-scroll cb-tree min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-[19px] text-fg">
        {node(null, parsed.value, "$", 0)}
      </div>
    </div>
  );
}
