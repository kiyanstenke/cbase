// What runs for a chat, a project or a workspace outside its turns and still runs for a moment after it was told to end. A stop answers at
// once, its process does not end at once — and as long as it lives, it writes. Whoever takes the folder away from under it has to wait.
// A leaf without an import; the keys are those of the terminals (`chat:<id>`, `proj:<id>`, `ws:<id>`).
//
//   followWork(key, done, { kill, away })   `done`: the promise that settles when it has ended; `kill`: ends it hard. Who starts it says so: terminals
//                                     (../terminal.js), debuggers (../debug.js), monitors (../runs/monitors.js), subagents (../runs/agents.js), what
//                                     carries code to and from a machine (../machines/copies.js)
//                                     `away()`: it works on a connected machine that cannot be reached now. It writes nothing here and ends there at the
//                                     next contact, so nobody waits for it
//   endHard(child)                    ends a process hard; one on a machine that cannot be reached counts as ended here (machines/process.js giveUp)
//   workOf(keys)                      what runs under these keys NOW — asked before it is told to end, what ended since is no loss
//   workGone(rows, { graceMs })       waits until all of it has ended: hard after `graceMs`, given up after the same time again
//
// Guards: server/backend/test/workspace-delete-running.test.js, machine-workspace.test.js.
const alive = new Map(); // key → Set<{ done, kill }>

export function endHard(child) {
  child?.kill?.("SIGKILL");
  if (child?.unreachable) child.giveUp();
}

export function followWork(key, done, { kill = () => {}, away = () => false } = {}) {
  if (!key) return;
  const row = { done: Promise.resolve(done).then(() => {}, () => {}), kill, away };
  if (!alive.has(key)) alive.set(key, new Set());
  alive.get(key).add(row);
  void row.done.then(() => {
    const set = alive.get(key);
    set?.delete(row);
    if (set && !set.size) alive.delete(key);
  });
}

export const workOf = (keys) => [...new Set(keys)].flatMap((k) => [...(alive.get(k) || [])]);

export async function workGone(rows, { graceMs = 5_000 } = {}) {
  await Promise.all(rows.map((row) => new Promise((resolve) => {
    let last = null;
    const end = () => {
      try { row.kill(); } catch { /* already gone */ }
      last = setTimeout(resolve, graceMs);
    };
    const hard = setTimeout(end, row.away() ? 0 : graceMs);
    void row.done.then(() => { clearTimeout(hard); clearTimeout(last); resolve(); });
  })));
}
