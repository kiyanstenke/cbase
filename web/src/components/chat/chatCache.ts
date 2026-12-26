// The history cache of the coding chat as a hook: `useHistoryCache(deps)` creates the cache ref and its two useCallbacks (at
// the SAME hook position they had in ChatPane, which calls the hook there) and carries the three reconcile functions on it:
// `syncChatCache` (cheap delta, full log only on deletions), `reloadOpenChatLog` (the open chat completely from the DB,
// without touching the stream) and `revalidateChat` (reconcile of a chat that is JUST being shown from the cache). What the
// three read as closure of the component comes in as GETTER `deps` and is destructured in ONE line at the head of the
// function (`syncChatCache` reads nothing from outside). Why a getter and not an object: the hook stands before
// `loadArtifacts` (which itself reads the cache ref); an object at this point would be a TDZ. The getter reads only at the
// call, after the render, and yields the state of the same render (all are `const`s of the render; refs are passed as
// objects, `.current` is read in place). The three never run during the render (open, onEvent, send).
// `open()` (the chat switch itself, which sets 26 states of ChatPane) stays in ChatPane and calls `putChatCache` /
// `revalidateChat` / `loadChat` (a chat without an entry) from here; `loadArtifacts` and the workspace switch touch the ref,
// `deleteChat` calls `dropChatCache`, `onEvent` hands every history event to `inOrder`.
//
// What the open history IS says lib/history-reconcile.ts: the rows up to the state the last "connected" named, plus that event, plus
// every event after it. `inOrder` keeps that order: from a "connected" on the events wait until its rows are there (at once if nothing
// is missing), then the rows replace the history and the events run into it. So the history before the "connected" needs no comparison
// with the rows, whatever was missed in the gap. ONE reconcile per chat at a time (`syncChatCache` queues behind the running one). The
// cache entry may be ahead of the open history (the end of a run catches it up); the next "connected" cuts it to its state.
//
// The cache holds a WINDOW (lib/api/log-window.ts, server chats/log-window.js): `rows` is the end of the history from a bubble
// boundary, `total` the server's overall count (the reconcile computes against it, `deltaAddsUp`), `older` says whether rows
// lie before it. `loadOlder` puts the next older page before the open history (scrolling up, jump to a row, with `until` everything up
// to there), `resolveTruncation` puts the full text into a row truncated in the window (event `ROW_FULL_EVENT` from the unfolded tool
// row). Both leave what came live untouched. A reload (deletion detected) loads the same range (`from` = first row).
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Chat, type LogDelta, type LogEntry } from "@/lib/api";
import { ROW_FULL_EVENT, deltaPath, loadWindow, loadRowFull } from "@/lib/api/log-window";
import { type ChatArtifact } from "@/components/ArtifactBrowser";
import { buildBubbles } from "@/components/chat/chatBubbles";
import type { Bubble } from "@/components/chat/chatBubbles";
import { loginsToOlder } from "@/lib/login-card";
import { deltaAddsUp, olderBefore, reconcileNeeded, rowsAsHistory, rowsUpTo } from "@/lib/history-reconcile";
import { applyToolResult } from "@/lib/tool-result";

// What the reconcile functions read from ChatPane, one line per value, in the order of first access.
export type HistoryCacheDeps = {
  activeIdRef: { readonly current: string | null }; // read only: does the result still belong to the open chat?
  setBubbles: React.Dispatch<React.SetStateAction<Bubble[]>>;
  setCtxTokens: React.Dispatch<React.SetStateAction<number>>;
  setGoal: (target: string, paused?: boolean) => void; // goal with pause: the chat row brings both
  openSeqRef: { readonly current: number }; // read only: the running open() sequence; only the youngest switch may apply
  busyRef: { readonly current: boolean }; // read only: a running turn's stream leads the context state
  setChatLoading: React.Dispatch<React.SetStateAction<boolean>>;
  loadArtifacts: (chatId: string, after?: Promise<boolean>) => Promise<unknown>; // refreshes list AND cache (stands in ChatPane behind the hook)
  // read only, at the end instead of after first access: counts every `setGoal`; if anyone set the goal since the request left
  // (pause, trash, /goal, `harness/goal`), its goal is stale
  targetStatusRef: { readonly current: number };
  streamRef: { current: { open: boolean; gotText: boolean } }; // written: after the rows no reply is open
};

// A freshly fetched chat row with the goal (and pause) of the cache entry: if the goal was set since the request left, the
// entry (ChatPane `takeOverTarget` carries it along) is newer than the answer's. Without an entry the answer counts.
const withTargetOf = (chat: Chat, old: Chat | null | undefined): Chat => (old ? { ...chat, goal: old.goal, goalPaused: old.goalPaused } : chat);

/** An entry of the cache: window rows, their state (`lastId`), the server's total, whether rows lie before, bubbles, chat, artifacts (null = not read yet). */
type CacheEntry = { rows: LogEntry[]; lastId: number; total: number; older: boolean; bubbles: Bubble[]; chat: Chat | null; artifacts: ChatArtifact[] | null };
/** What a caller files: without `total` the number of rows counts (a new chat, a full history), without `older` nothing lies before. */
type CacheInput = Omit<CacheEntry, "lastId" | "total" | "older"> & { total?: number; older?: boolean };

/** A reconcile result: the history built from the rows and the highest row id in it (its state). */
export type Reconcile = { bs: Bubble[]; lastId: number };
/** What a "connected" says about the state of the history (`reconcileNeeded`). */
export type StateOf = { lastId?: unknown; total?: unknown; running?: unknown };

export function useHistoryCache(deps: () => HistoryCacheDeps) {
  // On a chat switch the view used to wait for the COMPLETE log; for large chats that was two to three seconds with the old
  // chat still showing. The RAW log rows are remembered (not only the finished bubbles): after a delta the history can be
  // rebuilt in one go without dragging along the reconstruction's continuation state (open tool calls, question cards,
  // assistant grouping). `lastId` is the highest seen row id, `rows.length` the cross-check against deletions.
  const chatCacheRef = useRef<Map<string, CacheEntry>>(new Map());
  const CHAT_CACHE_MAX = 12; // enough for "jumping back and forth" without filling up memory
  // Counts every filing: ChatPane reads `windowOf` while rendering, and a new entry (older page there) redraws.
  const [, setCacheTick] = useState(0);
  const putChatCache = useCallback((id: string, e: CacheInput) => {
    const map = chatCacheRef.current;
    map.delete(id); // file anew → map order is usage order
    map.set(id, { ...e, total: e.total ?? e.rows.length, older: e.older ?? false, lastId: e.rows.length ? e.rows[e.rows.length - 1].id : 0 });
    while (map.size > CHAT_CACHE_MAX) map.delete(map.keys().next().value as string);
    setCacheTick((x) => x + 1);
  }, []);
  /** What the stage must know of the chat's window: whether rows lie before it, and which is the first loaded. */
  const windowOf = (id: string | null): { older: boolean; firstRow: number } => {
    const e = id ? chatCacheRef.current.get(id) : undefined;
    return { older: !!e?.older, firstRow: e?.rows[0]?.id ?? 0 };
  };
  // A chat whose history changed live is caught up via the delta at the next open anyway; but the cache must not count as
  // "complete" if the live stream produced bubbles not yet in `rows`. Hence: discard at run end.
  const dropChatCache = useCallback((id: string | null | undefined) => {
    if (id) chatCacheRef.current.delete(id);
  }, []);

  // Reconcile a chat's cache against the server. First the cheap delta (mostly zero new rows), and only if the total does not
  // add up, i.e. rows were DELETED (tidied partial output of an aborted run), the full log. Returns the rebuilt history, or
  // null if nothing changed (then nothing re-renders either). ONE reconcile per chat at a time: open, "connected" and run end
  // often ask at the same moment; two simultaneous deltas from the same state built two histories, and the second no longer
  // fitted the first. The second waits and asks from the state the first left behind (mostly: nothing new). The result
  // carries the state it was built from (`lastId`): the cache entry may already be newer when applying.
  const runningRef = useRef<Map<string, Promise<unknown>>>(new Map());
  function syncChatCache(id: string): Promise<Reconcile | null> {
    const prior = runningRef.current.get(id) ?? Promise.resolve();
    const p = prior.then(() => syncOnce(id), () => syncOnce(id));
    runningRef.current.set(id, p.catch(() => null));
    return p;
  }
  async function syncOnce(id: string): Promise<Reconcile | null> {
    const entry = chatCacheRef.current.get(id);
    if (!entry) return null;
    const delta = await api<LogDelta>(deltaPath(id, entry.lastId)).catch(() => null);
    if (!delta) return null;
    const complete = deltaAddsUp(entry, delta);
    if (complete && !delta.rows.length) return null;
    let rows: LogEntry[];
    let total = delta.total;
    let older = entry.older;
    if (complete) {
      rows = [...entry.rows, ...delta.rows];
    } else {
      // Something was deleted: the same range anew (from the first held row), not the full history.
      const f = await loadWindow(id, { from: entry.rows[0]?.id }).catch(() => null);
      if (!f) return null;
      ({ rows, total, older } = f);
    }
    const bs = buildBubbles(rows);
    putChatCache(id, { rows, total, older, bubbles: bs, chat: entry.chat, artifacts: entry.artifacts });
    return { bs, lastId: rows.length ? rows[rows.length - 1].id : 0 };
  }

  // The rows are the open history now, up to `lastId`.
  const shownRef = useRef<{ id: string; lastId: number }>({ id: "", lastId: 0 });
  function show(id: string, bs: Bubble[], lastId: number) {
    const { setBubbles, streamRef } = deps();
    shownRef.current = { id, lastId };
    streamRef.current = { open: false, gotText: false };
    setBubbles((prev) => rowsAsHistory(prev, bs));
  }
  /** Up to which row the open history was built from rows: a `row` event below it already stands in it. */
  const shownUpTo = (id: string | null): number => (shownRef.current.id === id ? shownRef.current.lastId : 0);

  // Pull the OPEN chat's history from the DB because its event stream does not stand (a message was sent without one). As long as the
  // stream stands, it is asked instead: a new "connected" names the state and the events after it.
  async function reloadOpenChatLog(id: string) {
    const { activeIdRef, openSeqRef, setCtxTokens, setGoal, targetStatusRef } = deps();
    const targetBefore = targetStatusRef.current;
    const [chat, log] = await Promise.all([
      api<Chat>(`/api/chats/${id}`).catch(() => null),
      loadWindow(id, { from: chatCacheRef.current.get(id)?.rows[0]?.id }).catch(() => null),
    ]);
    if (!log || activeIdRef.current !== id || waitingRef.current?.seq === openSeqRef.current) return; // the stream is back: its rows are on the way
    markUnread(null);
    const bs = buildBubbles(log.rows);
    const targetChanged = targetStatusRef.current !== targetBefore;
    putChatCache(id, { rows: log.rows, total: log.total, older: log.older, bubbles: bs, chat: chat && targetChanged ? withTargetOf(chat, chatCacheRef.current.get(id)?.chat) : chat, artifacts: chatCacheRef.current.get(id)?.artifacts ?? null });
    show(id, bs, log.lastId);
    if (chat) { setCtxTokens(chat.contextTokens ?? 0); if (!targetChanged) setGoal(chat.goal ?? "", chat.goalPaused); }
  }

  // ── The order of the stream ──
  // The events since the last "connected" while its rows are being fetched, each as the call that applies it. `seq`: they belong to this
  // opening of the chat; what still waits after a switch is dropped.
  const waitingRef = useRef<{ seq: number; todo: Array<() => void> } | null>(null);
  // The opening (`openSeqRef`) whose stream has said its "connected": from then on only that decides which rows are shown.
  const connectedRef = useRef(-1);
  /** Apply an event of the open chat's stream to the history, in its order: behind the rows of the last "connected". */
  function inOrder(evt: { type?: unknown; subtype?: unknown } & StateOf, apply: () => void) {
    const { activeIdRef, openSeqRef } = deps();
    const id = activeIdRef.current, seq = openSeqRef.current;
    if (id && evt.type === "harness" && evt.subtype === "connected") {
      connectedRef.current = seq;
      const waiting = { seq, todo: [apply] };
      waitingRef.current = waiting; // an older "connected" still waiting is answered by this one
      const settled = (e: CacheEntry | null) => {
        if (waitingRef.current !== waiting) return;
        waitingRef.current = null;
        if (openSeqRef.current !== seq || activeIdRef.current !== id) return;
        if (e) show(id, e.bubbles, e.lastId); // without rows (no network) the events run into what stands; the next "connected" asks again
        for (const f of waiting.todo) f();
      };
      const entry = chatCacheRef.current.get(id);
      if (entry && !reconcileNeeded({ lastId: entry.lastId, count: entry.total }, evt)) settled(entry);
      else rowsOf(id, evt).then(settled, () => settled(null));
    } else if (waitingRef.current?.seq === seq) waitingRef.current.todo.push(apply);
    else apply();
  }
  // The cache entry at EXACTLY the state of a "connected": the held rows cut or completed by the delta; if rows were deleted, the same
  // range anew. Without an entry its load is running, or it failed: then the chat is loaded now.
  async function rowsOf(id: string, evt: StateOf): Promise<CacheEntry | null> {
    if (unreadRef.current?.id === id) loadChat(id).catch(console.error);
    if (loadingRef.current?.id === id) await loadingRef.current.done;
    let result: CacheEntry | null = null;
    await inQueue(id, async () => {
      const entry = chatCacheRef.current.get(id);
      if (!entry) return;
      const known = evt.lastId != null && evt.total != null;
      if (!known && evt.running) return; // an older server does not say which events are already rows
      if (!known) await syncOnce(id);
      else if (reconcileNeeded({ lastId: entry.lastId, count: entry.total }, evt) && !(await cutTo(id, entry, Number(evt.lastId)))) return;
      result = chatCacheRef.current.get(id) ?? null;
    });
    return result;
  }
  async function cutTo(id: string, entry: CacheEntry, lastId: number): Promise<boolean> {
    const held = rowsUpTo(entry, lastId);
    let { rows, total } = held;
    let older = entry.older;
    const delta = rows.length || !entry.rows.length ? await api<LogDelta>(deltaPath(id, rows[rows.length - 1]?.id ?? 0)).catch(() => null) : null;
    if (delta && deltaAddsUp(held, delta)) {
      const fresh = delta.rows.filter((r) => r.id <= lastId);
      rows = [...rows, ...fresh];
      total += fresh.length;
    } else {
      const f = await loadWindow(id, { from: entry.rows[0]?.id }).catch(() => null);
      if (!f) return false;
      ({ rows, total } = rowsUpTo(f, lastId));
      older = f.older;
    }
    const now = chatCacheRef.current.get(id) ?? entry; // chat and artifacts may have been renewed meanwhile
    putChatCache(id, { rows, total, older, bubbles: buildBubbles(rows), chat: now.chat, artifacts: now.artifacts });
    return true;
  }

  // Load the OPEN chat without a cache entry (first open, or again after a failure). A history that could not be read is a state of its
  // own (`unread`, with "Try again" in the stage) and NEVER an empty one: the greeting of a new chat stood over a full history. No
  // entry is filed then, so nothing later takes it for read.
  const [unread, setUnread] = useState<{ id: string; error: string } | null>(null);
  const unreadRef = useRef(unread);
  const markUnread = (u: { id: string; error: string } | null) => { unreadRef.current = u; setUnread(u); };
  const loadingRef = useRef<{ id: string; done: Promise<void> } | null>(null);
  async function loadChat(id: string) {
    const { openSeqRef, activeIdRef, loadArtifacts } = deps();
    const seq = openSeqRef.current;
    const applies = () => openSeqRef.current === seq && activeIdRef.current === id; // otherwise a newer switch took over, the display is its
    const done = loadRows(id, applies);
    const artifacts = loadArtifacts(id, done.then((loaded) => loaded && applies(), () => false)); // asked with the history, taken over after it
    const loading = { id, done: done.then(() => {}, () => {}) }; // a "connected" waits for it (`rowsOf`)
    loadingRef.current = loading;
    await Promise.all([artifacts.catch(console.error), done.finally(() => { if (loadingRef.current === loading) loadingRef.current = null; })]);
  }
  async function loadRows(id: string, applies: () => boolean): Promise<boolean> {
    const { targetStatusRef, setCtxTokens, setGoal, setChatLoading } = deps();
    const targetBefore = targetStatusRef.current; // a /goal during loading is newer than the answer
    markUnread(null);
    setChatLoading(true);
    const [chat, log] = await Promise.all([
      api<Chat>(`/api/chats/${id}`).catch(() => null),
      loadWindow(id).catch((e) => ({ error: String((e as Error)?.message || e) })), // only the end (lib/api/log-window.ts)
    ]);
    if (!applies()) return false;
    setChatLoading(false);
    if ("error" in log) { markUnread({ id, error: log.error }); return false; }
    const bs = buildBubbles(log.rows);
    putChatCache(id, { ...log, bubbles: bs, chat, artifacts: null });
    show(id, bs, log.lastId);
    setCtxTokens(chat?.contextTokens ?? 0);
    if (targetStatusRef.current === targetBefore) setGoal(chat?.goal ?? "", chat?.goalPaused);
    return true;
  }
  const unreadOf = (id: string | null): string | null => (id && unread?.id === id ? unread.error : null);

  // ── The window: older pages and truncated rows ──
  // In the queue of this chat's reconciles (`runningRef`): an older page and a delta never build from the same state at once.
  function inQueue(id: string, f: () => Promise<void>): Promise<void> {
    const prior = runningRef.current.get(id) ?? Promise.resolve();
    const p = prior.then(f, f);
    runningRef.current.set(id, p.catch(() => null));
    return p;
  }
  /** Put the next older page before the OPEN chat's history; with `until` everything up to that row (jump). Nothing if nothing lies before. */
  function loadOlder(until?: number): Promise<void> {
    const { activeIdRef, setBubbles } = deps();
    const id = activeIdRef.current;
    if (!id) return Promise.resolve();
    return inQueue(id, async () => {
      const entry = chatCacheRef.current.get(id);
      const first = entry?.rows[0]?.id;
      if (!entry?.older || !first || (until !== undefined && first <= until)) return;
      // The rows behind the entry change bubbles of the page too (an answer to its question, a /clear): asked along, not filed.
      const [f, delta] = await Promise.all([
        loadWindow(id, { before: first, from: until }).catch(() => null),
        api<LogDelta>(deltaPath(id, entry.lastId)).catch(() => null),
      ]);
      const now = chatCacheRef.current.get(id);
      if (!f || !now || now.rows[0]?.id !== first) return;
      const rows = [...f.rows, ...now.rows];
      putChatCache(id, { ...now, rows, older: f.older, bubbles: buildBubbles(rows) });
      if (activeIdRef.current !== id) return;
      const all = buildBubbles([...rows, ...(delta?.rows ?? []).filter((r) => r.id > now.lastId)]), page = buildBubbles(f.rows);
      // A sign-in whose first row lies in the page moves there: `all` has it once, the window had it at the first row it knew.
      setBubbles((prev) => { const l = loginsToOlder(all.slice(0, page.length), prev); return olderBefore(l.shown, [...l.page, ...all.slice(page.length)], page); });
    });
  }
  /** Put the full text into a result truncated in the window. */
  const loadingFull = useRef<Set<number>>(new Set());
  function resolveTruncation(id: string, row: number): Promise<void> {
    const { setBubbles, activeIdRef } = deps();
    if (loadingFull.current.has(row)) return Promise.resolve();
    loadingFull.current.add(row);
    return inQueue(id, async () => {
      if (!chatCacheRef.current.get(id)?.rows.some((r) => r.id === row && r.truncated)) return;
      const full = await loadRowFull(id, row).catch(() => null);
      const now = chatCacheRef.current.get(id);
      if (!full || !now) return;
      const rows = now.rows.map((r) => (r.id === row ? full : r));
      putChatCache(id, { ...now, rows, bubbles: buildBubbles(rows) });
      let result: { id?: string; result?: string; isError?: boolean };
      try { result = JSON.parse(full.text); } catch { return; }
      if (activeIdRef.current === id && result.id) setBubbles((prev) => applyToolResult(prev, String(result.id), String(result.result ?? ""), Boolean(result.isError)));
    }).finally(() => loadingFull.current.delete(row));
  }
  // The event of the unfolded tool row (AssistantBlocks.tsx `ResultText`) concerns the open chat.
  const resolveRef = useRef(resolveTruncation);
  resolveRef.current = resolveTruncation;
  const depsRef = useRef(deps);
  depsRef.current = deps;
  useEffect(() => {
    const on = (e: Event) => {
      const row = Number((e as CustomEvent).detail);
      const id = depsRef.current().activeIdRef.current;
      if (id && Number.isInteger(row)) resolveRef.current(id, row).catch(console.error);
    };
    window.addEventListener(ROW_FULL_EVENT, on);
    return () => window.removeEventListener(ROW_FULL_EVENT, on);
  }, []);

  // Bring a chat that is being shown from the cache up to date: its row, its artifacts, and its rows as long as its stream has not said
  // "connected" (a stream that does not come up must not keep the history old). After that the stream decides (`inOrder`).
  async function revalidateChat(id: string, seq: number) {
    const { openSeqRef, activeIdRef, busyRef, setCtxTokens, setGoal, loadArtifacts, targetStatusRef } = deps();
    if (!chatCacheRef.current.has(id)) return;
    const targetBefore = targetStatusRef.current;
    const applies = () => openSeqRef.current === seq && activeIdRef.current === id;
    const [chat] = await Promise.all([
      api<Chat>(`/api/chats/${id}`).catch(() => null),
      connectedRef.current === seq ? null : syncChatCache(id).then((r) => { if (r && applies() && connectedRef.current !== seq) show(id, r.bs, r.lastId); }),
    ]);
    if (!applies()) return;
    const current = chatCacheRef.current.get(id);
    if (chat) {
      // If the goal was set since the request left, the answer's is stale: the rest of the row applies, the goal does not.
      const targetChanged = targetStatusRef.current !== targetBefore;
      if (current) current.chat = targetChanged ? withTargetOf(chat, current.chat) : chat;
      if (!busyRef.current) setCtxTokens(chat.contextTokens ?? 0);
      if (!targetChanged) setGoal(chat.goal ?? "", chat.goalPaused);
    }
    if (openSeqRef.current === seq) await loadArtifacts(id).catch(console.error);
  }

  return { chatCacheRef, putChatCache, dropChatCache, syncChatCache, reloadOpenChatLog, revalidateChat, inOrder, shownUpTo, loadChat, unreadOf, loadOlder, windowOf };
}
