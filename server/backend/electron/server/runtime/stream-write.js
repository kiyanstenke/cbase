// The ONE place that writes to an event stream (chat, global, terminal, debugger; guard in stream-write.test.js). A leaf.
//
// `res.write` never blocks: what the reader does not take stays in this process's memory. A phone that fell asleep with the
// connection open once held 200 MB that way, until the connection broke. So a reader is let go when
//   · it has taken NOTHING for STALL_MS although something was waiting for it, or
//   · more than WAITING_MAX is waiting — a new connection plus the difference is quicker than that backlog.
// The clients reconnect by themselves and fetch what they missed (`connected`, Last-Event-ID). A slow line that does read keeps its
// stream: every byte it takes starts the time anew.
import { HEARTBEAT, HEARTBEAT_MS } from "./heartbeat.js";

export const STALL_MS = 60_000;
export const WAITING_MAX = 16 * 1024 * 1024;
// One look at a reader counts at most this much: a blocked event loop or a sleeping machine is not the reader's standstill.
const LOOK_MAX_MS = HEARTBEAT_MS + 5_000;

/** The clock, exchangeable for the test. Monotonic: a corrected wall clock is no standstill. */
export const streamClock = { now: () => performance.now() };

const readers = new WeakMap(); // res → { at, still, waiting, queue }
// `writableLength` falls only when a whole batch is through; the queue of the handle also shows a part of it.
const queueOf = (res) => Number(res.socket?._handle?.writeQueueSize) || 0;

// Has the reader stood still too long? Judges the time since the last look.
function stalled(res) {
  const now = streamClock.now();
  const waiting = Number(res.writableLength) || 0;
  const queue = queueOf(res);
  const st = readers.get(res);
  if (!st) { readers.set(res, { at: now, still: 0, waiting, queue }); return false; }
  const took = !st.waiting || waiting < st.waiting || queue < st.queue;
  st.still = took ? 0 : st.still + Math.min(now - st.at, LOOK_MAX_MS);
  Object.assign(st, { at: now, waiting, queue });
  return st.still >= STALL_MS || waiting > WAITING_MAX;
}

/** Writes to a reader. false: it is gone, or was let go now (its `close` takes it out of the lists). Never throws. */
export function writeStream(res, text) {
  try {
    if (res.destroyed || res.writableEnded) return false;
    if (stalled(res)) {
      console.warn(`[stream] reader let go: ${res.writableLength} bytes waiting, nothing taken for ${Math.round(readers.get(res).still / 1000)} s`);
      res.destroy();
      return false;
    }
    res.write(text);
    // What was just written is no progress backwards: the next look compares with the state after it.
    const st = readers.get(res);
    st.waiting = Number(res.writableLength) || 0;
    st.queue = queueOf(res);
    return true;
  } catch { return false; }
}

/** The heartbeat to a reader — with it every open stream is looked at at least every HEARTBEAT_MS. */
export const beat = (res) => writeStream(res, HEARTBEAT);
