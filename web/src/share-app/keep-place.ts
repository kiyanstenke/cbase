// The reading position over a redraw of the Markdown document: the new text may be longer or shorter above, and code, diagrams and
// pictures get their height only later. So a BLOCK is held, not a number of pixels: the one at the top of the surface (or, when it is
// gone, the nearest one that still exists) keeps its place until the reader moves.
type Mark = { key: string; index: number; top: number };

const blocks = (surface: HTMLElement) => [...surface.querySelectorAll<HTMLElement>("[data-line]")];
const keyOf = (el: HTMLElement) => `${el.tagName} ${(el.textContent ?? "").trim().slice(0, 120)}`;
const NEAR = 40;

export function placeKeeper() {
  let surface: HTMLElement | null = null;
  let marks: Mark[] = [];
  let held: { el: HTMLElement; top: number } | null = null;
  const topOf = (el: HTMLElement) => el.getBoundingClientRect().top - (surface as HTMLElement).getBoundingClientRect().top;
  const hold = () => { if (surface && held?.el.isConnected) surface.scrollTop += topOf(held.el) - held.top; };
  const release = () => { held = null; };
  const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  return {
    /** The scroll surface (ReaderPane `surfaceRef`). */
    surface(el: HTMLDivElement | null) {
      if (surface) { surface.removeEventListener("load", hold, true); for (const m of MOVES) window.removeEventListener(m, release, true); }
      surface = el;
      if (el) { el.addEventListener("load", hold, true); for (const m of MOVES) window.addEventListener(m, release, { capture: true, passive: true }); }
    },
    /** Before a new text: what stands at the top. A reader at the very top stays there. */
    note() {
      marks = [];
      held = null;
      if (!surface || surface.scrollTop <= 0) return;
      const all = blocks(surface);
      const at = all.findIndex((el) => topOf(el) + el.offsetHeight > 0);
      if (at < 0) return;
      marks = all.map((el, index) => ({ el, index })).filter(({ index }) => Math.abs(index - at) <= NEAR)
        .sort((a, b) => Math.abs(a.index - at) - Math.abs(b.index - at) || b.index - a.index) // of two as near, the one below: it is in view
        .map(({ el, index }) => ({ key: keyOf(el), index, top: topOf(el) }));
    },
    /** After a drawing (ReaderPane `onDrawn`: the new blocks, then once more with code and diagrams). */
    drawn() {
      if (surface && marks.length) {
        const now = blocks(surface).map((el, index) => ({ el, index, key: keyOf(el) }));
        for (const m of marks) {
          const same = now.filter((b) => b.key === m.key).sort((a, b) => Math.abs(a.index - m.index) - Math.abs(b.index - m.index))[0];
          if (same) { held = { el: same.el, top: m.top }; break; }
        }
        marks = [];
      }
      hold();
    },
  };
}
