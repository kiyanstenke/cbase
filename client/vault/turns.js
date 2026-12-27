// The page of the server may bring the vault window up or turn it to another page, but not in a storm of them: whoever took that page over could
// keep a window dancing over everything else. Pure but for the clock.
/** `ask(what)` runs `go(what)` at once, or, asked again before `every` ms are over, once at their end with the latest that was asked for.
 *  `drop()`: what still waits is over. */
export function turns({ every, go, now = () => performance.now(), later = setTimeout, stop = clearTimeout }) {
  let last = -Infinity, clock = null, next = null;
  const run = () => { const what = next; clock = next = null; last = now(); go(what); };
  return {
    ask(what) {
      next = what;
      if (clock !== null) return;
      const wait = last + every - now();
      if (wait > 0) clock = later(run, wait); else run();
    },
    drop() { if (clock !== null) stop(clock); clock = next = null; },
  };
}
