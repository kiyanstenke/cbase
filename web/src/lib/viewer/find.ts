// Find in the viewer (⌘F): the matches of a query over the document's text nodes. Pure — the caller collects the text nodes in
// document order and turns the result into DOM ranges (CSS Custom Highlight API, components/viewer/FindBar.tsx). A match may span node
// borders ("**bold** text" is two nodes), so the search runs over the joined text and maps both ends back to (node, offset).
// Case and accents are ignored the way a reader expects (a query without accents finds the accented word); the mapping stays exact because the folding keeps the
// length of every character (NFD with the marks dropped would not — the fold here is per character).

export type FindHit = { start: { node: number; offset: number }; end: { node: number; offset: number } };

/** One character folded for comparison: lower case, accents dropped, the same length (a character that would grow stays itself). */
function fold(c: string): string {
  const low = c.toLowerCase();
  const base = low.normalize("NFD").replace(/\p{M}+/gu, "");
  return base.length === c.length ? base : low.length === c.length ? low : c;
}
const foldAll = (s: string) => Array.from(s, fold).join("");

/** The matches of `query` in `texts` (the text nodes in order), at most `limit`. Empty or blank query: none. */
export function findMatches(texts: readonly string[], query: string, limit = 5000): FindHit[] {
  const q = foldAll(query);
  if (!q.trim()) return [];
  const starts: number[] = [];
  let joined = "";
  for (const t of texts) { starts.push(joined.length); joined += t; }
  const hay = foldAll(joined);
  const at = (pos: number, end: boolean): { node: number; offset: number } => {
    // The node that holds `pos`; an end position at a node border belongs to the node before it.
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] < pos || (!end && starts[mid] === pos)) lo = mid; else hi = mid - 1;
    }
    while (!end && lo < texts.length - 1 && texts[lo].length === 0) lo += 1;
    return { node: lo, offset: pos - starts[lo] };
  };
  const out: FindHit[] = [];
  let from = 0;
  while (out.length < limit) {
    const i = hay.indexOf(q, from);
    if (i < 0) break;
    out.push({ start: at(i, false), end: at(i + q.length, true) });
    from = i + Math.max(1, q.length);
  }
  return out;
}

/** The next active match after a step (Enter +1, Shift+Enter −1), wrapping around; -1 without matches. */
export function stepMatch(count: number, current: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}
