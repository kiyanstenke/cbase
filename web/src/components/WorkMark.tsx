// The two signs that something works.
//
// `WorkLamp`, in the lists (sidebar, rail, tabs) and for the runs of all chats (pills/ActiveRunsPill.tsx): a lamp as on an aircraft. It flashes twice and rests while a chat works,
// burns steadily when there is a new reply (in amber: something waits for the person), and is out otherwise. It takes the colour of its place.
//
// `WorkMark`, in the chat itself (chat/RunDisplay.tsx): the mark of cbase, an arc and its block, drawn instead of the picture. While the chat works the arc unrolls to a wave with the
// block riding on it, and rolls up again. The shapes stand in globals.css ("Signs of work"), each of the same 16 curves, so one flows into the other; a browser that cannot animate a
// path moves the block alone. The figure is that of tools/icon/lens.png on its grid of 512.
//
// Reduced motion and a window at rest (lib/at-rest.ts) stop both there. The iOS app draws the same (Kit/WorkMark.swift), bound by web/test/work-mark.test.mjs.
export function WorkLamp({ size = 8, state }: { size?: number; state: "works" | "lit" | "out" }) {
  return <span aria-hidden data-work-lamp={state} className="cb-lamp" style={{ width: size, height: size }} />;
}

export function WorkMark({ size = 13, moves = false }: { size?: number | string; moves?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden data-work-mark={moves ? "wave" : "still"} className="cb-work">
      <path className="cb-work-arc" d="M442 115C428 99 411 86 393 75C374 65 354 57 334 52C313 47 291 46 270 48C249 50 228 55 208 63C189 71 170 82 154 96C138 109 123 126 112 144C100 161 92 181 86 202C81 222 78 244 79 265C80 286 84 307 92 327C99 347 109 366 122 383C135 400 151 415 168 427C186 439 205 449 225 455C245 462 267 465 288 465C309 465 330 465 351 465C372 465 394 465 415 465C436 465 457 465 478 465" stroke="var(--color-fg)" strokeWidth="93" />
      <rect className="cb-work-block" x="395" y="268" width="83" height="84" rx="12" fill="currentColor" />
    </svg>
  );
}
