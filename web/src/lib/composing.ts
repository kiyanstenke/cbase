// Enter confirms a word while an input method composes (Japanese, Chinese, Korean, also accents over a dead key) — it never sends. ONE rule
// for every text field instead of a question in each key handler: while a composition runs, the keys belong to the input method, and no
// handler of the app sees them. That holds for Escape, Tab and the arrows too (they work in the list of candidates), and for every field
// that comes later.
//
// The listener stands on the window in the capture phase and is installed when this module loads (components/ComposingGuard.tsx, first in the
// layout) — before every listener a component adds. It only stops the way to the handlers; the key itself reaches the input method
// (no preventDefault).
// `keyCode === 229` besides `isComposing`: Safari sends the Enter that ends a composition AFTER `compositionend`, with isComposing false.
// NOT stopped: the code editor (contenteditable) and the terminal (xterm's hidden text area) — both follow the composition themselves and
// need these keys for it.
// Guard: web/test/composing.test.mjs.
export function belongsToInputMethod(e: Pick<KeyboardEvent, "isComposing" | "keyCode" | "target">): boolean {
  if (!e.isComposing && e.keyCode !== 229) return false;
  const el = e.target as Partial<Element> | null;
  const field = el?.tagName === "INPUT" || el?.tagName === "TEXTAREA";
  return field && !el?.classList?.contains("xterm-helper-textarea");
}

/** → the way back (tests). */
export function installComposingGuard(w: Window): () => void {
  const stop = (e: KeyboardEvent) => { if (belongsToInputMethod(e)) e.stopImmediatePropagation(); };
  w.addEventListener("keydown", stop, true);
  return () => w.removeEventListener("keydown", stop, true);
}
