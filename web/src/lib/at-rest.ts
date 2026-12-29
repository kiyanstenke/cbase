// Nobody works in the window: everything that moves without end stands still, and the accent turns grey.
//
// Why: one endless animation, however small, makes a window draw sixty times a second (a dot of 8 x 8 px cost as much as a large one), and a window beside another one is
// visible and goes on drawing. What says "at rest" is ONE mark, `data-at-rest` on <html>:
//   - CSS (globals.css "At rest") pauses every endless animation of a class and sets the two accent variables to grey;
//   - an endless animation started by script goes through `endless` below, for a style rule does not reach it; one that is drawn picture by picture through `everyPicture`.
// Only what runs WITHOUT end is paused. Something that fades in once would otherwise stay invisible in a window that is seen but not worked in.
// Guard: web/test/at-rest.test.mjs (every endless animation of the web is known to the rule; no second way past `endless`).
//
// WHEN. A browser: the document has the focus or not (`hasFocus` counts a frame inside the page as the page). The desktop app: whether its WINDOW has it, told by the shell
// (`cbaseShell.onWindowFocus`) — its own browser is a view beside the page, and whoever types there has taken the focus from the page and not from the app. A shell that does
// not say it (an older app) never rests.
import { shellBridge } from "@/lib/shell-bridge";

const running = new Set<Animation>();
const drawn = new Set<{ go: () => void; still: () => void }>();
let resting = false;

function rest(now: boolean) {
  if (now === resting) return;
  resting = now;
  document.documentElement.toggleAttribute("data-at-rest", now);
  for (const a of running) { if (now) a.pause(); else a.play(); }
  for (const d of drawn) { if (now) d.still(); else d.go(); }
}

/** An animation without end, started by script. It stands still while the window rests, also when it begins then. `cancel()` ends it. */
export function endless(el: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation {
  const a = el.animate(frames, { ...options, iterations: Infinity });
  running.add(a);
  a.finished.catch(() => running.delete(a)); // cancelled
  if (resting) a.pause();
  return a;
}

/** Calls `draw` with the seconds it has been moving, thirty times a second and only while the window is worked in; once more, with the time it stopped at, when it begins to rest
 *  (the accent has turned grey). The answer ends it. */
export function everyPicture(draw: (seconds: number) => void): () => void {
  let seconds = 0, last = 0, frame = 0;
  const step = (now: number) => {
    frame = requestAnimationFrame(step);
    const gone = now - last;
    if (gone < 30) return; // every second picture of a screen with 60 of them
    seconds += Math.min(gone, 100) / 1000; // a gap (a hidden tab) is no time
    last = now;
    draw(seconds);
  };
  const go = () => { cancelAnimationFrame(frame); last = performance.now(); frame = requestAnimationFrame(step); };
  const still = () => { cancelAnimationFrame(frame); draw(seconds); };
  const me = { go, still };
  drawn.add(me);
  draw(0);
  if (!resting) go();
  return () => { drawn.delete(me); cancelAnimationFrame(frame); };
}

/** Follows the focus of the window; once, on loading (components/AtRest.tsx). */
export function followFocus(w: Window & typeof globalThis): void {
  const shell = shellBridge(w);
  if (shell) { shell.onWindowFocus?.((focused) => rest(focused === false)); return; }
  const look = () => rest(!w.document.hasFocus());
  w.addEventListener("focus", look);
  w.addEventListener("blur", look);
  w.document.addEventListener("visibilitychange", look);
  look();
}
