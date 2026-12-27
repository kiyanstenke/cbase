// Open points nobody has touched for days: which of them to look at, and what the chat has said about each since then.
// Pure (no database, no clock, no model): the caller passes the agenda, the earlier checks and the rows of the history.
//
// Why: the main agent keeps the point it works on up to date. What goes stale are the OTHER points — somebody else merged it, a
// decision made it moot, it was finished under another point. Nobody looks at them again, and a run of the agenda keeper reads only
// what is new since its last one. So the question is turned round here: not "what does the new history change?", but "is this old
// point still true?" — with the places of the history that speak about it.
//
//   duePoints(…)              the old open points (store/agenda-age.js oldPoints) the keeper has to look at now: never one with a lock
//                             (the main agent took a change of the keeper back there), an unchecked one before a checked one; a checked
//                             one again only when the chat has said something since AND RECHECK_AFTER_MS have passed — the same history
//                             gives the same answer
//   passagesFor(point, index) the places of the history that speak about the point, by its own words and references. No service and no
//                             language is assumed: a reference is what looks like one (#12, group/repo!34, ABC-56, a path, a branch,
//                             the point's own id), a word counts the more the rarer it is in these rows
//   provenBy(text, quote)     does this passage really say these words? A model that quotes from memory is no proof

import { oldPoints } from "../store.js";

export const RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;
/** So many points per run: enough to get round, few enough for a small model to weigh each one. */
export const POINTS_PER_RUN = 4;
/** What one point brings along at most. */
export const PASSAGE_CAP = Object.freeze({ count: 8, perRow: 2, chars: 700 });

/**
 * The points to look at now. `checks` = Map id → `{ since, at, untilId }` (the state of the point then, when, and up to which row of the
 * history); `lastId` = the newest row of the history.
 */
export function duePoints(agenda, { now, checks = new Map(), lastId = 0 } = {}) {
  const old = oldPoints(agenda?.steps, now).filter((p) => !p.upkeepLock);
  const checkOf = (p) => { const c = checks.get(p.id); return c && c.since === p.since ? c : null; };
  const fresh = old.filter((p) => !checkOf(p));
  const again = old.filter((p) => { const c = checkOf(p); return c && lastId > c.untilId && now - c.at >= RECHECK_AFTER_MS; })
    .sort((a, b) => checkOf(a).at - checkOf(b).at);
  return [...fresh, ...again];
}

// ── The places that speak about a point ──────────────────────────────────────────────────────────────────

const REFERENCE = /([\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)*)?([#!])(\d{1,7})(?:\s*(?:–|-|…|\.\.|to)\s*[#!]?(\d{1,7}))?/gu;
const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d{1,7}\b/g;
const PATH = /[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)+/gu;
const IDENTIFIER = /\b(?=[\p{L}\p{N}_-]*\d)(?=[\p{L}\p{N}_-]*\p{L})[\p{L}\p{N}_-]{4,}\b/gu;
const NUMBER_URL = /\/(merge_requests|pull|pulls|issues|work_items)\/(\d{1,7})/g;
const URL = /https?:\/\/\S+/g;
const RANGE_MAX = 50;

// "b#47" and "backend#47" name the same thing, "wa!9" and "web-app!9" too: a prefix is an abbreviation or it is another repo.
function samePlace(a, b) {
  if (!a || !b || a === b) return true;
  const last = (s) => s.split("/").pop();
  const [x, y] = [last(a), last(b)].sort((p, q) => p.length - q.length);
  return y.startsWith(x) || y.split(/[-_.]/).map((w) => w[0] || "").join("") === x;
}

/** What looks like a reference in a text: `[{ kind: "#"|"!"|"name", place, value }]`. */
export function referencesOf(text) {
  const out = [];
  const raw = String(text || "");
  for (const m of raw.matchAll(NUMBER_URL)) out.push({ kind: /merge|pull/.test(m[1]) ? "!" : "#", place: "", value: Number(m[2]) });
  const s = raw.replace(URL, " ");
  for (const m of s.matchAll(REFERENCE)) {
    const place = (m[1] || "").toLowerCase();
    const from = Number(m[3]);
    const to = m[4] ? Number(m[4]) : from;
    for (let n = from; n <= (to > from && to - from <= RANGE_MAX ? to : from); n++) out.push({ kind: m[2], place, value: n });
  }
  const names = [...s.matchAll(TICKET), ...s.matchAll(PATH), ...s.matchAll(IDENTIFIER)].map((m) => m[0].toLowerCase().replace(/^[.-]+|[.-]+$/g, ""));
  for (const n of new Set(names)) if (n.length >= 4) out.push({ kind: "name", place: "", value: n });
  return out;
}

const sameReference = (a, b) => a.kind === b.kind && a.value === b.value && samePlace(a.place, b.place);

const wordsOf = (text) => [...new Set((String(text || "").replace(URL, " ").toLowerCase().match(/\p{L}{4,}/gu) || []))];
// A word is found in its inflections and compounds: without its ending, somewhere in the text.
const stem = (w) => (w.length >= 8 ? w.slice(0, -2) : w.length >= 6 ? w.slice(0, -1) : w);

// The history in pieces of a few lines — a long report speaks about many things, one piece about one.
function piecesOf(text, max) {
  const out = [];
  let cur = "";
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
  for (const line of String(text || "").split("\n")) {
    if (cur && cur.length + line.length + 1 > max) push();
    if (line.length <= max) { cur += (cur ? "\n" : "") + line; continue; }
    for (let i = 0; i < line.length; i += max) { cur = line.slice(i, i + max); push(); }
  }
  push();
  return out;
}

/**
 * The history made ready once for all points of a run: `rows` = `[{ id, role, text, at }]`, oldest first. Reading a long history for
 * every point anew would hold up the server.
 */
export function historyIndex(rows, cap = PASSAGE_CAP) {
  const pieces = [];
  for (const r of rows || []) {
    for (const text of piecesOf(r.text, cap.chars)) pieces.push({ row: r.id, role: r.role, at: r.at, text, low: text.toLowerCase(), refs: null });
  }
  return pieces;
}

/**
 * The places that speak about `point` (`{ id, text, note, since }`) — `[{ row, role, at, text }]` in the order of the history (`index`
 * from historyIndex). Only what was said after `point.since` counts: what was known when the point was touched last is in the point.
 */
export function passagesFor(point, index, cap = PASSAGE_CAP) {
  const refs = [...referencesOf(point.text), ...referencesOf(point.note).slice(0, 40)];
  const own = new RegExp(`(^|[^\\p{L}\\p{N}])${point.id}(?![\\p{L}\\p{N}])`, "u");
  const title = wordsOf(point.text).map(stem);
  const note = wordsOf(point.note).map(stem).filter((w) => !title.includes(w)).slice(0, 30);
  const pieces = index.filter((p) => p.at > point.since);
  if (!pieces.length) return [];
  const weight = (w) => { const n = pieces.reduce((k, p) => k + (p.low.includes(w) ? 1 : 0), 0); return n ? Math.log(1 + pieces.length / n) : 0; };
  const titleWeight = title.map((w) => [w, weight(w)]).filter(([, g]) => g > 0);
  const noteWeight = note.map((w) => [w, weight(w)]).filter(([, g]) => g > 0).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const whole = titleWeight.reduce((n, [, g]) => n + g, 0) || 1;
  const hits = [];
  pieces.forEach((p, i) => {
    const found = refs.length ? (p.refs ??= referencesOf(p.text)) : [];
    const n = refs.filter((r) => found.some((f) => sameReference(r, f))).length;
    const words = titleWeight.filter(([w]) => p.low.includes(w));
    const share = words.reduce((k, [, g]) => k + g, 0) / whole;
    const named = own.test(p.text);
    if (!named && !n && (words.length < 2 || share < 0.35)) return;
    const extra = noteWeight.reduce((k, [w, g]) => k + (p.low.includes(w) ? g : 0), 0) / whole;
    // The later word counts more: what was planned first was perhaps done afterwards.
    hits.push({ ...p, score: ((named ? 1.2 : 0) + Math.min(3, n) * 0.6 + share * 1.5 + Math.min(1, extra * 0.3)) * (1 + 0.5 * (i / pieces.length)) });
  });
  const perRow = new Map();
  return hits.sort((a, b) => b.score - a.score)
    .filter((h) => { const n = (perRow.get(h.row) || 0) + 1; perRow.set(h.row, n); return n <= cap.perRow; })
    .slice(0, cap.count).sort((a, b) => a.row - b.row)
    .map(({ row, role, at, text }) => ({ row, role, at, text }));
}

// ── The proof ────────────────────────────────────────────────────────────────────────────────────────────

const plain = (s) => String(s ?? "").replace(/[*_`"'„“”‚‘’«»‹›<>]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const QUOTE_MIN = 12;

/** Do these words stand in the text — apart from markup, quotation marks and line breaks? Too few words say nothing. */
export function provenBy(text, quote) {
  const q = plain(quote);
  return q.length >= QUOTE_MIN && plain(text).includes(q);
}
