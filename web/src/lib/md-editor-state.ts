// The Markdown editor's shared state (components/MarkdownEditor.tsx): whether it only reads, whether it has focus, and when its
// drawn blocks must be made again. Its own leaf, so the live rendering (components/viewer/live/extensions.ts), which the editor loads
// on demand, reads the same state without importing the editor back.
import { syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, type WidgetType } from "@codemirror/view";
import { Facet, type Range, StateEffect, StateField, type Text, type Transaction } from "@codemirror/state";

// Reading mode (read-only, all markers always hidden), passed to the editor as a facet.
export const ReadingMode = Facet.define<boolean, boolean>({
  combine: (values) => (values.length ? values[values.length - 1] : false),
});

// Whether the live set (components/viewer/live/extensions.ts) draws this editor: then a task's box stands in for its bullet.
export const LiveDrawn = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

// Whether the editor has focus is view state. The table field sees it only through an effect
// that the focus change triggers (`focusChangeEffect`).
/** The focus change as an effect (exported for the tests, which have no view to focus). */
export const focusSwitch = StateEffect.define<boolean>();
export const focusField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(focusSwitch)) value = e.value;
    return value;
  },
});
export const focusObserver = EditorView.focusChangeEffect.of((_state, focus) => focusSwitch.of(focus));

/** Hides [from, to), with `widget` in its place — the one way a view plugin replaces text. A link or an image may go on in the next line,
 *  and CodeMirror takes no replacement over a line break from a plugin: it throws while drawing, and React drops the whole page. So
 *  every line's part is replaced on its own; the line break stays. */
export function hide(doc: Text, from: number, to: number, widget?: WidgetType): Range<Decoration>[] {
  const out: Range<Decoration>[] = [];
  for (let pos = from; pos < to;) {
    const end = Math.min(to, doc.lineAt(pos).to);
    if (end > pos) out.push(Decoration.replace(widget && !out.length ? { widget } : {}).range(pos, end));
    pos = end + 1;
  }
  return out;
}

// The tree grows even WITHOUT a change: the parser works time-sliced in the background and
// delivers its tables (and code blocks) later in a transaction of its own.
export const blockNew = (tr: Transaction) => tr.docChanged
  || tr.selection !== undefined
  || tr.effects.some((e) => e.is(focusSwitch))
  || syntaxTree(tr.state) !== syntaxTree(tr.startState)
  || tr.startState.facet(ReadingMode) !== tr.state.facet(ReadingMode);
