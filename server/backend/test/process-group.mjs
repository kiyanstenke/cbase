// Whether a process or a process group is alive - without zombies. A helper of the tests, not a test file (the gate's glob is
// `*.test.js`).
//
// WHY. `process.kill(-pgid, 0)` succeeds as long as the group has any member - even if the only one is a ZOMBIE (an ended
// process its parent has not reaped yet). In a container without `--init` nobody reaps the orphans of a detached service: a
// `waitForTruthy(() => !alive(-pgid))` waits forever there although the service ended long ago (measured on macOS with perl: child
// `setpgrp` + `exit`, parent sleeps => `kill(-g, 0)` true, `ps` shows `Z`). The same rule as `wrapperEnded` in
// projectbox-ops.test.js for single pids: alive means "exists and is not a zombie".
//
//   processAlive(pid)   `kill -0` succeeds (or EPERM) AND `ps -o stat= -p <pid>` does not start with Z.
//   groupAlive(pgid)    `ps -A -o pgid=,stat=` shows at least one member of the group that is not a zombie.
//   processes()         every process: pid -> { ppid, pgid, start (ms, to the second) }.
//   isAnother(list, pid, since)  the number `pid`, written down at `since`, belongs to a process that began after that. Numbers are handed out
//                       again: with the suites running all 100,000 of macOS are through within minutes, and a clean-up that sent KILL to
//                       every number it had ever written down can hit a process of another test. A group keeps its number from being handed out for as long
//                       as it has a member, so for a group the leader answers.
// Guard: process-group.test.js, projectbox-services.test.js "RP9-8" (a group made only of a zombie => groupAlive false, `kill(-G, 0)` true).
import { execFileSync } from "node:child_process";

export function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); } catch (e) { if (e.code !== "EPERM") return false; }
  try {
    return !/^Z/.test(execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim());
  } catch { return false; } // ps exits with 1 if the pid does not (or no longer) exist
}

export function groupAlive(pgid) {
  if (!Number.isInteger(pgid) || pgid <= 1) return false;
  const list = execFileSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  for (const row of list.split("\n")) {
    const [g, stat] = row.trim().split(/\s+/);
    if (Number(g) === pgid && stat && !stat.startsWith("Z")) return true;
  }
  return false;
}

export function processes() {
  const list = new Map();
  let raw = "";
  try { raw = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,lstart="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } }); } catch { return list; }
  for (const row of raw.split("\n")) {
    const m = row.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/);
    if (m) list.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), start: Date.parse(m[4]) });
  }
  return list;
}

// `ps` names the second a process began in, and on Linux counts it from the boot: 2 s are left for that.
export const isAnother = (list, pid, since) => (list.get(pid)?.start ?? 0) > since + 2_000;
