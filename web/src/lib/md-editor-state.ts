// The Markdown editor's shared state (components/MarkdownEditor.tsx): whether it only reads, whether it has focus, and when its
// drawn blocks must be made again. Its own leaf, so the live rendering (components/viewer/live/extensions.ts), which the editor loads
// on demand, reads the same state without importing the editor back.
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { Facet, StateEffect, StateField, type Transaction } from "@codemirror/state";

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

// The tree grows even WITHOUT a change: the parser works time-sliced in the background and
// delivers its tables (and code blocks) later in a transaction of its own.
export const blockNew = (tr: Transaction) => tr.docChanged
  || tr.selection !== undefined
  || tr.effects.some((e) => e.is(focusSwitch))
  || syntaxTree(tr.state) !== syntaxTree(tr.startState)
  || tr.startState.facet(ReadingMode) !== tr.state.facet(ReadingMode);
