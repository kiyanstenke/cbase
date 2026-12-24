// Which sleeping containers to start for their next scheduled job (the tick in index.js). A leaf: the occurrences, the clock and the
// start come in, the ticks are counted here.
//
// The occurrence is dropped once the container has started — from then on it reports the next one itself; kept, one in the past would
// start a crashing container on every tick. While the start FAILS (no disk space, docker not answering) it stays: dropped before, the job
// was silently not run until somebody opened cbase. Tried again after 1, 2, 4 … ticks, and given up after TRIES, about an hour.
export const WAKEUP_LEAD_TIME_MS = 2 * 60_000;
export const TRIES = 7;

/** `occurrences()` → [{ userId, nextAt }], `drop(userId)` forgets one, `start(userId)` rejects when the container did not start. Returns
 *  the tick: `running` = the users whose container runs, `mayStart(userId)` = not locked. */
export function scheduleWakeup({ occurrences, drop, start, mayStart, now = Date.now, log = console }) {
  const tried = new Map(); // userId → { nextAt, tries, pause (ticks), starting }
  return function tick(running) {
    const known = occurrences();
    const due = known.filter((t) => !running.has(t.userId) && t.nextAt - now() <= WAKEUP_LEAD_TIME_MS);
    // A container that runs for a moment and then falls has not started: the count ends with the occurrence, not with a glimpse of it.
    for (const userId of tried.keys()) if (!known.some((t) => t.userId === userId)) tried.delete(userId);
    for (const { userId, nextAt } of due) {
      if (!mayStart(userId)) continue;
      let t = tried.get(userId);
      if (t?.starting) continue;
      if (t?.nextAt !== nextAt) tried.set(userId, t = { nextAt, tries: 0, pause: 0, starting: false });
      if (t.pause > 0) { t.pause -= 1; continue; }
      t.starting = true;
      log.log(`[gateway] Schedule wakeup: starting the container of ${userId} for the scheduled job at ${new Date(nextAt).toISOString()}`);
      start(userId).then(() => done(userId, nextAt), (e) => {
        t.starting = false;
        t.tries += 1;
        t.pause = 2 ** (t.tries - 1) - 1;
        const last = t.tries >= TRIES;
        log.error("[gateway] Schedule wakeup", userId, e?.message || e, last ? "— given up, the job is caught up on the next start" : "— will be tried again");
        if (last) done(userId, nextAt);
      });
    }
  };
  // Only the occurrence that was meant: the container may have reported its next one meanwhile.
  function done(userId, nextAt) {
    tried.delete(userId);
    if (occurrences().some((t) => t.userId === userId && t.nextAt === nextAt)) drop(userId);
  }
}
