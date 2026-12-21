// The live rendering in the code tab's editor (ops spec 2026-12-21 "Live-Editor"): a Markdown file there is drawn and edited in place
// like everywhere else — its buffer, saving, git margin and undo stay the code editor's; only the drawing is added. Loaded on demand by
// components/CodePane.tsx (`import()`), so the code tab carries KaTeX and the Markdown renderer only once a Markdown file is open.
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { type Extension, Prec } from "@codemirror/state";
import { renderMarkdown } from "@/lib/viewer/markdown";
import { anchorIndex, resolveReference } from "@/lib/md-preview";
import { concealPlugin, focusField, focusObserver, tablesField } from "@/components/MarkdownEditor";
import { liveHighlight, liveRendering, type LiveContext } from "@/components/viewer/live/extensions";

export type CodeLiveHost = {
  /** The address of a file of the target (an image of the document). */
  imageUrl: (path: string) => string;
  /** Open a file of the target (at a line). */
  openFile: (path: string, row: number | null) => void;
  titles: LiveContext["titles"];
  texts: LiveContext["texts"];
};

/** Scrolls the editor to the heading `#id` of its own text (the reading view's ids). */
function toHeading(view: EditorView, id: string) {
  const outline = renderMarkdown(view.state.doc.toString()).outline;
  let i = outline.findIndex((h) => h.id === id);
  if (i < 0) i = anchorIndex(outline.map((h) => h.text), id);
  if (i < 0) return;
  const line = view.state.doc.line(Math.min(outline[i].line + 1, view.state.doc.lines));
  view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 8 }) });
}

// Prose instead of code: the text font and its line height, a measure for reading — the code editor's gutters stay.
const proseTheme = EditorView.theme({
  ".cm-content": { fontFamily: "var(--font-sans)", lineHeight: "1.6", maxWidth: "860px" },
});

/** The extensions for the Markdown file `path` of the code tab (the language included: GFM, for tables and tasks). */
export function codeLive(path: string, host: CodeLiveHost): Extension[] {
  const ctx: LiveContext = {
    path,
    imageUrl: host.imageUrl,
    onLink: (href, view) => {
      const v = resolveReference(path, href);
      if (v.kind === "anchor" && view) toHeading(view, v.id);
      else if (v.kind === "file") host.openFile(v.path, v.row);
    },
    titles: host.titles,
    texts: host.texts,
  };
  return [
    markdown({ base: markdownLanguage }),
    // Above the code tab's colours (its dark theme colours headings like code): the text looks like the reading view.
    Prec.highest(syntaxHighlighting(liveHighlight)),
    concealPlugin,
    focusField,
    focusObserver,
    tablesField,
    ...liveRendering(ctx),
    proseTheme,
    EditorView.lineWrapping,
  ];
}
