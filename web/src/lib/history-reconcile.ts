// The history of an open chat: ONE definition, and the small rules behind it. A leaf module without imports: web/test/chat-open.test.mjs
// transpiles and RUNS it, chat/chatCache.ts calls it.
//
// The server says in one breath, with the "connected" of a stream, how far the history goes (`lastId`, `total`), which text of the running
// block no row holds yet (`streamText`), and from then on every change is an event of THIS stream. So the history is exactly
//
//   the rows up to `lastId`  +  the "connected"  +  every event after it, in their order.
//
// Nothing is merged and no text is compared: whatever stood here before the "connected" is in those rows, or it is no longer true. A row
// above `lastId` is NOT taken along, its event is on the way. While the rows are being fetched the events wait (chatCache.ts `inOrder`).
// Folding rows and live bubbles into one another by their content was tried: every order of blocks it did not know doubled text.

/** What the rules read on a bubble. `rowId`: the row of a `row` event or of a `run_error`, otherwise the field is missing. */
export interface HistoryBubble {
  role?: string;
  rowId?: number;
  blocks?: ReadonlyArray<{ kind?: string }>;
}

const isError = (b: HistoryBubble): boolean => b.role === "assistant" && !!b.blocks?.length && b.blocks.every((bl) => bl.kind === "error");

/**
 * The rows as the history, with what only THIS client knows behind them: an error (`addError`, `run_error`) and the answer of a local
 * command (`info`) stand in no row. They stay until the user writes the next message; before it they belong to a turn that is over.
 * An error whose reason the server has stored (`rowId`) is among the rows.
 * → `prev` itself if nothing changes (then nothing renders).
 */
export function rowsAsHistory<B extends HistoryBubble>(prev: B[], fresh: B[]): B[] {
  const lastUser = prev.findLastIndex((b) => b.role === "user");
  const own = prev.slice(lastUser + 1).filter((b) => (isError(b) && b.rowId === undefined) || b.role === "info");
  const next = own.length ? [...fresh, ...own] : fresh;
  return next.length === prev.length && next.every((b, i) => b === prev[i]) ? prev : next;
}

/** The held rows up to `lastId`, and the server's total at that state (every row behind it was counted once). */
export function rowsUpTo<R extends { id: number }>(state: { rows: R[]; total: number }, lastId: number): { rows: R[]; total: number } {
  const rows = state.rows.filter((r) => r.id <= lastId);
  return { rows, total: state.total - (state.rows.length - rows.length) };
}

/**
 * An older page before the history. `all` is built from the page and everything behind it (a result, an answer or a /clear further down
 * changes the bubbles of the page), `page` from the page alone: it says how many bubbles belong to it. What already stands is not
 * touched: it holds what came live. If the page ends inside a reply, that reply is joined with its continuation.
 */
export function olderBefore<B extends { role: string; blocks: unknown[] }>(prev: B[], all: B[], page: B[]): B[] {
  const head = all.slice(0, page.length), last = head[head.length - 1], first = prev[0];
  const own = page[page.length - 1]?.blocks.length ?? 0;
  if (!last || last.blocks.length <= own || first?.role !== "assistant") return [...head, ...prev];
  return [...head.slice(0, -1), { ...first, blocks: [...last.blocks.slice(0, own), ...first.blocks] }, ...prev.slice(1)];
}

/** The state of a client: highest row id and number of rows it knows (the cache entry). */
export interface HistoryStatus {
  lastId: number;
  count: number;
}

/**
 * Are the held rows another state than this "connected" names, so that rows have to be fetched? Without a state of its own no (they are
 * being loaded). Without numbers in the event (an older server) yes: looking costs an empty delta.
 */
export function reconcileNeeded(status: HistoryStatus | null | undefined, evt: { lastId?: unknown; total?: unknown } | null | undefined): boolean {
  if (!status || !evt) return false;
  const lastId = Number(evt.lastId);
  const total = Number(evt.total);
  if (evt.lastId == null || evt.total == null || !Number.isFinite(lastId) || !Number.isFinite(total)) return true;
  return lastId !== status.lastId || total !== status.count;
}

/**
 * Does a delta add up to the own state (window)? `state.total` is the total the server reported at the last load — NOT the number of
 * rows the client holds: in the window (lib/api/log-window.ts) it holds only the end. A "rows in cache + delta = total" calculation
 * would never add up with a window, and every reconcile would reload. If it does not add up, rows were deleted (tidied partial output
 * of an aborted run): reload.
 */
export function deltaAddsUp(state: { total: number }, delta: { total: number; rows: readonly unknown[] }): boolean {
  return delta.total === state.total + delta.rows.length;
}

/** Should a `row` event be appended? Only if it lies beyond the own state and is not yet there. */
export function appendRow(row: { id?: unknown } | null | undefined, lastId: number, alreadyThere: (id: number) => boolean): boolean {
  const id = Number(row?.id);
  return Number.isFinite(id) && id > lastId && !alreadyThere(id);
}
