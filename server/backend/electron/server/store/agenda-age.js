// How long an agenda item has been untouched, and what of its notes a reader gets. PURE (no database, no clock: `now` is passed) — read by
// the turn block (runs/agenda-block.js), the agent's reading view (agenda/routes.js) and the agenda keeper's check (agenda/old-points.js),
// so that "old" means the same in all three.
//
// Why: an agent keeps the item it works on up to date; what goes stale are the others. A list without ages hides them among the fresh ones.
//
// Works on the stored form and on the response shape (agenda/operations.js agendaResponse): both carry parent, status, changedAt.

const DAY = 24 * 60 * 60 * 1000;
/** From here on an open item counts as old. */
const OLD_AFTER_MS = 3 * DAY;
/** How many of the old items are named one by one. */
const OLD_LISTED = 10;

/** Whole days since the item was touched last; 0 = less than one day or unknown (unknown is not old). */
function untouchedDays(point, now) {
  const since = Number(point?.changedAt) || Number(point?.createdAt) || 0;
  return since > 0 && now > since ? Math.floor((now - since) / DAY) : 0;
}

/** The unfinished items without sub-items, in their order — `{ …item, since }`. */
function openLeaves(points) {
  const list = points || [];
  const parents = new Set(list.map((p) => p.parent).filter(Boolean));
  return list.filter((p) => p.status !== "done" && !parents.has(p.id))
    .map((p) => ({ ...p, since: Number(p.changedAt) || Number(p.createdAt) || 0 }));
}

/** The open leaves untouched for OLD_AFTER_MS, the oldest first. */
function oldPoints(points, now) {
  return openLeaves(points).filter((p) => p.since > 0 && now - p.since >= OLD_AFTER_MS).sort((a, b) => a.since - b.since);
}

/**
 * The notes a reader gets: whole for the items touched last, as long as they fit into `whole` characters together; the beginning
 * (`cut` characters) for every old item and for what no longer fits. → `{ notes: Map id → text, cut: number }` (`cut` = how many were cut).
 */
function shortNotes(points, now, { whole, cut }) {
  const notes = new Map();
  let left = whole;
  let n = 0;
  const at = (p) => Number(p.changedAt) || Number(p.createdAt) || 0;
  for (const p of (points || []).filter((x) => x.note).sort((a, b) => at(b) - at(a))) {
    const chars = [...p.note];
    if (chars.length <= cut) { notes.set(p.id, p.note); continue; }
    const old = at(p) > 0 && now - at(p) >= OLD_AFTER_MS;
    if (!old && p.note.length <= left) { left -= p.note.length; notes.set(p.id, p.note); continue; }
    notes.set(p.id, `${chars.slice(0, cut).join("").replace(/\s+/g, " ").trimEnd()} …`);
    n += 1;
  }
  return { notes, cut: n };
}

// Wrapper export: via the facade (store.js `export *`), never imported directly (import-direction.test.js).
export { OLD_AFTER_MS, OLD_LISTED, untouchedDays, openLeaves, oldPoints, shortNotes };
