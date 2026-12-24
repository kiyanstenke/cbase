// Work that must not hold the event loop: matching an expression someone else wrote, and the tree walk around it. Imports only
// node:*; the work itself is in bounded-worker.js.
//
// WHY A THREAD. A regular expression with catastrophic backtracking (`(a+)+$` against a long line) runs practically forever, and
// nothing in the same thread can interrupt it before its deadline is over: for that long the backend would answer no one. In a
// worker thread it burns one core at most until the deadline, then the thread is ended, wherever it stands.
//
//   boundedWork(kind, data, { ms, signal }) → what bounded-worker.js returns for `kind`
//     "search"  the full-text search of the editor (../files.js searchFiles)
//     "stamps"  the stamps of a language's files below a root (../lsp/disk.js)
//     "words"   the files that carry a name as a whole word (../lsp/reach.js)
//     "rows"    the lines of one text a model's expression matches (../providers/tool-runtime.js: Grep, BashOutput filter)
//   It throws with `code: "DEADLINE"` when `ms` is over and with `code: "ABORTED"` when `signal` fires — at once, also while it still
//   waits for a thread. `ms` counts from the moment the thread says it begins: for "search", "stamps" and "words" with the walk (reading included), for
//   "rows" with the matching — never the start of the thread, the wait for one, or the way of the text into it.
//
// THE COST. Starting a thread takes about 20 ms, a message there and back some 10 µs (measured 2026-12-23): ONE idle thread is
// kept for the next piece of work (`IDLE_MS`), so a Grep over thousands of files and a search per keystroke do not start one each.
// At most `THREADS_MAX` run per kind, the rest waits in order — searches cannot take the threads of the models' tools.
//
// Guard: server/backend/test/bounded-work.test.js.
import { Worker } from "node:worker_threads";

const THREADS_MAX = 3;
const IDLE_MS = 60_000;
const failure = (code, text) => Object.assign(new Error(text), { code });

let idle = null; // the kept thread: { worker, task, timer }
const lanes = new Map(); // kind -> { running, waiting: Set of what lets the next one go }
/** Counters for tests: threads started, pieces of work begun per kind. */
export const boundedCounts = { threads: 0, search: 0, stamps: 0, words: 0, rows: 0 };

function takeThread() {
  if (idle) {
    const t = idle;
    idle = null;
    clearTimeout(t.timer);
    t.worker.ref();
    return t;
  }
  boundedCounts.threads++;
  const t = { worker: new Worker(new URL("./bounded-worker.js", import.meta.url)), task: null, timer: null };
  t.worker.on("message", (m) => {
    if (m.begins) t.task?.begin(); else t.task?.answer(m);
  });
  const gone = (e) => { if (idle === t) idle = null; t.task?.fail(e || new Error("The worker thread ended unexpectedly.")); };
  t.worker.on("error", gone);
  t.worker.on("exit", () => gone(null));
  return t;
}
function keepThread(t) {
  if (idle) { void t.worker.terminate(); return; }
  idle = t;
  t.worker.unref();
  t.timer = setTimeout(() => { idle = null; void t.worker.terminate(); }, IDLE_MS);
  t.timer.unref();
}

function onThread(kind, data, ms, signal) {
  return new Promise((resolve, reject) => {
    boundedCounts[kind]++;
    const t = takeThread();
    let timer = null;
    const end = (keep) => {
      t.task = null;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (keep) keepThread(t); else void t.worker.terminate();
    };
    const abort = () => { end(false); reject(failure("ABORTED", "aborted")); };
    const expire = () => { if (t.task === task) { end(false); reject(failure("DEADLINE", `deadline of ${ms} ms exceeded`)); } };
    const task = {
      // After a block of the event loop the timer comes before an answer that has long arrived: the look at the messages first.
      begin: () => { timer = setTimeout(() => setImmediate(expire), ms); },
      answer: (m) => { end(true); if (m.error) reject(failure(m.error.code, m.error.message)); else resolve(m.result); },
      fail: (e) => { end(false); reject(e); },
    };
    t.task = task;
    signal?.addEventListener("abort", abort);
    t.worker.postMessage({ kind, data });
  });
}

export async function boundedWork(kind, data, { ms, signal = null }) {
  let lane = lanes.get(kind);
  if (!lane) lanes.set(kind, lane = { running: 0, waiting: new Set() });
  if (signal?.aborted) throw failure("ABORTED", "aborted");
  if (lane.running < THREADS_MAX) lane.running++;
  else {
    await new Promise((resolve, reject) => { // an abort leaves the queue: this work never had a place, so it passes none on
      const go = () => { signal?.removeEventListener("abort", leave); resolve(); };
      const leave = () => { lane.waiting.delete(go); reject(failure("ABORTED", "aborted")); };
      lane.waiting.add(go);
      signal?.addEventListener("abort", leave, { once: true });
    });
  }
  try {
    if (signal?.aborted) throw failure("ABORTED", "aborted");
    return await onThread(kind, data, ms, signal);
  } finally {
    const [next] = lane.waiting; // the place goes on to the next one
    if (next) { lane.waiting.delete(next); next(); } else lane.running--;
  }
}
