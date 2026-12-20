// The DOM pass after the viewer has set a document's cleaned HTML (components/viewer/MarkdownDocument.tsx): it fills the placeholders
// that lib/viewer/markdown.ts left — code blocks are coloured by Shiki (JavaScript regex engine, no wasm; every language its own chunk),
// formulas by KaTeX, diagrams by Mermaid (`securityLevel: "strict"`: Mermaid cleans its own SVG). Each library is loaded only when the
// document has something for it, and only once per page. What these write is their own output, not the file's text — it does not go
// through the sanitizer again.
//
// A failure never breaks the document: a language Shiki does not know stays plain text, a formula KaTeX cannot read stays red source
// (`throwOnError: false`), a diagram Mermaid cannot read shows the message and its source.

type Highlighter = { codeToHtml: (code: string, o: { lang: string; themes: { light: string; dark: string }; defaultColor: false }) => string; loadLanguage: (...l: unknown[]) => Promise<void>; getLoadedLanguages: () => string[] };

let highlighter: Promise<Highlighter> | null = null;
let languages: Promise<Record<string, unknown>> | null = null;
const ALIAS: Record<string, string> = { sh: "shellscript", bash: "shellscript", zsh: "shellscript", shell: "shellscript", console: "shellscript", js: "javascript", ts: "typescript", py: "python", rb: "ruby", yml: "yaml", md: "markdown", kt: "kotlin", rs: "rust", cs: "csharp", "c++": "cpp", objc: "objective-c", ps1: "powershell", dockerfile: "docker", tf: "hcl", txt: "", text: "", plain: "", plaintext: "" };

function loadHighlighter(): Promise<Highlighter> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, light, dark] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("@shikijs/themes/github-light"),
      import("@shikijs/themes/github-dark"),
    ]);
    return (await createHighlighterCore({ themes: [light.default, dark.default], langs: [], engine: createJavaScriptRegexEngine() })) as unknown as Highlighter;
  })();
  return highlighter;
}

/** Drawings already made, by their source: a redraw (typing side by side, the code tab's preview) takes them at once instead of drawing
 *  again — no block falls back to its source for a moment, nothing jumps. Bounded; the oldest go first. */
const CACHE_MAX = 200;
function remember(cache: Map<string, string>, key: string, html: string): void {
  cache.delete(key);
  cache.set(key, html);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}
const codeCache = new Map<string, string>();
const diagramCache = new Map<string, string>();

async function highlight(root: HTMLElement, live: () => boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>("pre.md-code[data-lang]:not([data-hl])")];
  if (!blocks.length) return;
  const h = await loadHighlighter();
  languages ??= import("shiki/langs").then((m) => m as unknown as Record<string, unknown>).catch(() => ({}));
  const bundled = ((await languages) as { bundledLanguages?: Record<string, () => Promise<unknown>> }).bundledLanguages ?? {};
  for (const pre of blocks) {
    pre.setAttribute("data-hl", "");
    const raw = pre.dataset.lang ?? "";
    const lang = raw in ALIAS ? ALIAS[raw] : raw;
    const code = pre.querySelector("code");
    if (!lang || !code || !bundled[lang]) continue;
    if (!live()) return;
    const key = `${lang}\n${code.textContent ?? ""}`;
    const known = codeCache.get(key);
    if (known !== undefined) { code.innerHTML = known; continue; }
    try {
      if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(bundled[lang]);
      const html = h.codeToHtml(code.textContent ?? "", { lang, themes: { light: "github-light", dark: "github-dark" }, defaultColor: false });
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      const coloured = tpl.content.querySelector("code");
      if (coloured) { remember(codeCache, key, coloured.innerHTML); if (pre.isConnected) code.innerHTML = coloured.innerHTML; }
    } catch { /* unknown grammar or a broken one: the block stays plain */ }
  }
}

function copyButtons(root: HTMLElement, label: string, done: string): void {
  for (const pre of root.querySelectorAll<HTMLElement>("pre.md-code:not([data-copy])")) {
    pre.setAttribute("data-copy", "");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "md-copy";
    b.textContent = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const text = pre.querySelector("code")?.textContent ?? "";
      void navigator.clipboard?.writeText(text).then(() => {
        b.textContent = done;
        window.setTimeout(() => { b.textContent = label; }, 1400);
      });
    });
    pre.appendChild(b);
  }
}

async function math(root: HTMLElement): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>(".md-math:not([data-done]), .md-math-block:not([data-done])")];
  if (!nodes.length) return;
  const katex = (await import("katex")).default;
  for (const el of nodes) {
    el.setAttribute("data-done", "");
    const display = el.classList.contains("md-math-block") || el.classList.contains("md-math-display");
    try { katex.render(el.dataset.tex ?? "", el, { displayMode: display, throwOnError: false, output: "htmlAndMathml", strict: "ignore", trust: false }); }
    catch { /* stays as source */ }
  }
}

let mermaidReady: Promise<{ render: (id: string, text: string) => Promise<{ svg: string }>; initialize: (o: Record<string, unknown>) => void }> | null = null;
let mermaidCount = 0;

async function diagrams(root: HTMLElement, failed: string, live: () => boolean): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>(".md-mermaid:not([data-done])")];
  if (!nodes.length) return;
  const dark0 = document.documentElement.dataset.theme === "dark";
  // Known drawings first, synchronously (before the module loads): a redraw shows them without a gap.
  const open: HTMLElement[] = [];
  for (const el of nodes) {
    const known = diagramCache.get(`${dark0}\n${el.querySelector(".md-mermaid-source")?.textContent ?? ""}`);
    if (known !== undefined) { el.setAttribute("data-done", ""); el.innerHTML = known; } else open.push(el);
  }
  if (!open.length) return;
  mermaidReady ??= import("mermaid").then((m) => m.default as never);
  const mermaid = await mermaidReady;
  const dark = document.documentElement.dataset.theme === "dark";
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: "Inter, -apple-system, sans-serif" });
  for (const el of open) {
    if (!live()) return;
    el.setAttribute("data-done", "");
    const source = el.querySelector(".md-mermaid-source")?.textContent ?? "";
    const id = `cb-mermaid-${++mermaidCount}`;
    try {
      const { svg } = await mermaid.render(id, source);
      remember(diagramCache, `${dark}\n${source}`, svg);
      if (el.isConnected) el.innerHTML = svg;
    } catch (e) {
      const note = document.createElement("div");
      note.className = "md-mermaid-error";
      note.textContent = `${failed}: ${String((e as Error)?.message ?? e).split("\n")[0]}`;
      el.prepend(note);
      // Mermaid leaves its error drawing in the body.
      document.getElementById(`d${id}`)?.remove();
    }
  }
}

export type EnhanceTexts = { copy: string; copied: string; diagramFailed: string };

/** Fills the placeholders under `root`. Resolves once everything that was there is drawn (or failed). */
/** `live` turns false once a newer drawing replaced this one: the remaining slow work (grammars, diagrams) stops. */
export async function enhance(root: HTMLElement, texts: EnhanceTexts, live: () => boolean = () => true): Promise<void> {
  copyButtons(root, texts.copy, texts.copied);
  await Promise.all([
    highlight(root, live).catch(() => undefined),
    math(root).catch(() => undefined),
    diagrams(root, texts.diagramFailed, live).catch(() => undefined),
  ]);
}

/** A whole file coloured line by line (the code view, components/viewer/CodeView.tsx): one HTML string per line (Shiki's own spans,
 *  escaped text), or null when the language is unknown. */
export async function highlightLines(code: string, lang: string): Promise<string[] | null> {
  const id = lang in ALIAS ? ALIAS[lang] : lang;
  if (!id) return null;
  const h = await loadHighlighter();
  languages ??= import("shiki/langs").then((m) => m as unknown as Record<string, unknown>).catch(() => ({}));
  const bundled = ((await languages) as { bundledLanguages?: Record<string, () => Promise<unknown>> }).bundledLanguages ?? {};
  if (!bundled[id]) return null;
  if (!h.getLoadedLanguages().includes(id)) await h.loadLanguage(bundled[id]);
  const tpl = document.createElement("template");
  tpl.innerHTML = h.codeToHtml(code, { lang: id, themes: { light: "github-light", dark: "github-dark" }, defaultColor: false });
  const lines = [...tpl.content.querySelectorAll("code > .line")].map((l) => l.innerHTML);
  // Shiki gives a final newline its own empty line; lib/viewer/lines.ts `splitLines` does not (the counts must match).
  if (lines.length > 1 && /\n$/.test(code) && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
