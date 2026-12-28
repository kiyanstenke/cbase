// A child process with its own process group in B, and the end of that group. A leaf: node:* only.
//
// A plain `child.kill()` reaches the child alone: what it started lives on, and a grandchild that still holds the pipe keeps
// `close` from ever coming. So a caller starts its child with `detached: true` (the child leads a group of its own), registers it
// with `trackGroup` and ends it with `endGroup`. Users: the own browsers (../browser-process.js), the document converter
// (../chats/office-preview.js), the MCP servers of the loop engine (../providers/mcp-client.js).
//
// WHO WANTS IT GONE AT ONCE calls `killGroup`, tracked or not: services, language servers, shells and monitors of agents, helpers with a
// deadline. Never a single `process.kill(-pid, "SIGKILL")`: on macOS that misses a child forked in the very moment (README.md, guard below).
//
// THE NETS: every registered group stays in `liveGroups` until it is provably empty. `process.on("exit")` sends KILL to every one
// still there (synchronous — a gentle end belongs to the caller's "serverEnd"). At SIGTERM/SIGINT the same, but ONLY if no one
// else listens for the signal (headless.js does: its endServer runs "serverEnd" and then exits): then the signal is raised again
// with the default action — the process ends as it would have without this file.
//
// In a project container (instance) none of this applies: there the docker child's `kill` ends the wrapper's group in the
// container (inProject.js), and `endGroup` asks only the child.
//
// Guards: server/backend/test/process-group.test.js, browser-orphans.test.js, office-preview.test.js, mcp-client.test.js.
import process from "node:process";

const liveGroups = new Map(); // pgid -> proc, null for one that was only killed (own group in B, not yet provably empty)

function groupAlive(pgid) {
  try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
function signalGroup(proc, sig) {
  if (proc.cbaseGroup) {
    try { process.kill(-proc.cbaseGroup, sig); return; } catch { /* group gone */ }
    return;
  }
  try { proc.kill(sig); } catch { /* already gone */ }
}

/** Remember a child just started with `detached: true` (with an instance the child is a docker call and has no group in B). */
export function trackGroup(proc, { instance = null } = {}) {
  if (instance || !proc?.pid) return proc;
  proc.cbaseGroup = proc.pid;
  liveGroups.set(proc.pid, proc);
  installNets();
  return proc;
}

/**
 * End `proc`: TERM to its group (instance: to the docker child, whose kill reaches the group in the container), KILL after
 * `graceMs` if the group still lives (0: at once). → promise, fulfilled when the group is gone (B) or the child has ended (instance).
 */
export function endGroup(proc, { graceMs = 2_000 } = {}) {
  if (!proc) return Promise.resolve();
  if (proc.cbaseEnd) return proc.cbaseEnd;
  signalGroup(proc, "SIGTERM");
  proc.cbaseEnd = proc.cbaseGroup ? groupGone(proc, graceMs) : childGone(proc, graceMs);
  return proc.cbaseEnd;
}
function childGone(proc, graceMs) {
  return new Promise((resolve) => {
    if (proc.exitCode !== null || proc.signalCode) return resolve();
    const hard = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, graceMs);
    hard.unref?.();
    proc.once("exit", () => { clearTimeout(hard); resolve(); });
  });
}
/**
 * KILL to the whole group `pgid` of B, now and again until it is empty. → a promise that it is, or null when nobody was reached (the caller may
 * then try the child alone). Nobody has to wait for it; what is left when B ends gets its KILL there.
 */
export function killGroup(pgid) {
  if (!Number.isInteger(pgid) || pgid <= 1) return null;
  try { process.kill(-pgid, "SIGKILL"); } catch { return null; }
  if (!liveGroups.has(pgid)) liveGroups.set(pgid, null);
  installNets();
  return groupGone({ cbaseGroup: pgid }, 0);
}
// The group outlives its leader by a moment (helpers end after it) — asked until empty, KILL after the grace.
function groupGone(proc, graceMs) {
  const pgid = proc.cbaseGroup;
  const start = Date.now();
  return new Promise((resolve) => {
    const look = () => {
      if (!groupAlive(pgid)) { liveGroups.delete(pgid); return resolve(); }
      // At every look, not once: on macOS a child forked in the very moment of the KILL is missed, and would keep the group for good.
      if (Date.now() - start >= graceMs) { try { process.kill(-pgid, "SIGKILL"); } catch {} }
      const t = setTimeout(look, 50);
      t.unref?.();
    };
    look();
  });
}

/** Every own group still alive: KILL at once (synchronous). → how many. For the exit net and tests. */
export function killAllGroups() {
  let n = 0;
  for (const pgid of liveGroups.keys()) { try { process.kill(-pgid, "SIGKILL"); n++; } catch { /* gone */ } }
  liveGroups.clear();
  return n;
}

let nets = false;
function installNets() {
  if (nets) return;
  nets = true;
  process.on("exit", killAllGroups);
  for (const sig of ["SIGTERM", "SIGINT"]) {
    const net = () => {
      if (process.listenerCount(sig) > 1) return; // someone else ends the process (headless.js → endServer → "serverEnd")
      killAllGroups();
      process.removeListener(sig, net);
      process.kill(process.pid, sig); // the default action, as without this listener
    };
    process.on(sig, net);
  }
}
