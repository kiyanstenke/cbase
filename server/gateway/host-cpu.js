// How busy the machine's CPU is: the counters of the kernel, and the share between two readings of them.
//
// The load average does not say that. It is the number of running AND waiting threads, smoothed over minutes: measured on a server with
// 4 cores, the machine was busy to 12-13 % while "load of the last minute / cores" stood at 94-111 %.
//
// Busy are user, nice, system, irq, softirq and steal; idle and iowait are not (a core that waits for the disk is free for others). guest
// and guest_nice are already contained in user and nice, so they do not count a second time.
//
// The share of iowait stands beside it: a machine that is stuck on its disk has little CPU use, and without that share it would look calm.
//
// Linux: the line "cpu " of /proc/stat. NOT os.cpus() there: it leaves out iowait, softirq and steal, so a machine waiting for its disk
// would look busier than it is. Elsewhere (macOS) os.cpus() carries everything there is. Not readable means null, never 0.
//
// This file exists twice, byte for byte the same: server/gateway/ and server/backend/electron/server/ (both are rolled out separately and
// cannot import each other). Guard: "the two copies" in server/backend/test/host-resources.test.js.
import fs from "node:fs";
import os from "node:os";

// The window between two readings: shorter than MIN a reading says nothing new (the last value stands), older than MAX the last one is
// no basis any more (it would be an average over the gap) and a fresh window of MIN is opened.
export const CPU_WINDOW_MIN_MS = 1000;
export const CPU_WINDOW_MAX_MS = 60_000;

/** The line "cpu " of /proc/stat as `{ busy, idle, iowait }` in ticks (`idle` contains iowait); without the line or without its first four fields null. */
export function ticksFromStat(text) {
  const m = /^cpu +(\d+(?: +\d+)*) *$/m.exec(String(text ?? ""));
  if (!m) return null;
  const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = m[1].split(/ +/).map(Number);
  return idle === undefined ? null : { busy: user + nice + system + irq + softirq + steal, idle: idle + iowait, iowait };
}

/** The current counters of ALL cores as `{ busy, idle, iowait }` (`iowait` only where the system tells it: Linux), null if they cannot be read. `root` is the prefix before /proc. */
export function cpuTicks({ read = (p) => fs.readFileSync(p, "utf8"), cpus = os.cpus, platform = process.platform, root = "" } = {}) {
  try { return ticksFromStat(read(`${root}/proc/stat`)); } catch { /* no /proc */ }
  if (platform === "linux") return null;
  const list = cpus();
  if (!list.length) return null;
  const sum = (key) => list.reduce((s, c) => s + c.times[key], 0);
  return { busy: sum("user") + sum("nice") + sum("sys") + sum("irq"), idle: sum("idle") };
}

// The kernel may correct idle and iowait downwards by a few ticks. A larger step back is a jump: while a core is off line (taken off by hand,
// or during a suspend) its idle time comes from another source. Counted as "no idle time" that would be 100 % on a calm machine.
const CORRECTION = 10;

/**
 * The shares of ALL cores between two readings, 0…1: `busy`, and `iowait` (idle, but waiting for the disk). `busy` null: not measured —
 * without two readings, if the counters did not move on, or if one jumped back (a restart, a core that came back). `iowait` null: the system
 * does not tell it, or it jumped.
 */
export function sharesBetween(before, after) {
  const none = { busy: null, iowait: null };
  if (!before || !after) return none;
  const busy = after.busy - before.busy;
  const change = after.idle - before.idle;
  const idle = Math.max(0, change);
  const all = busy + idle;
  if (busy < 0 || change < -CORRECTION || all <= 0) return none;
  const share = (n) => Math.round((n / all) * 10_000) / 10_000;
  const iowait = after.iowait - before.iowait; // NaN where the system does not tell it
  return { busy: share(busy), iowait: iowait >= -CORRECTION ? share(Math.min(idle, Math.max(0, iowait))) : null };
}
