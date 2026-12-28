// What macOS and Linux share. Not a system of its own: darwin.js and linux.js build their functions from it.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/** Runs a program and resolves to its stdout, or null when it is missing, fails or takes too long. */
export const ask = (program, args, { timeout = 5_000, env = process.env } = {}) => new Promise((resolve) => {
  execFile(program, args, { timeout, env, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout));
});

/** rows: [{ pid, ppid, pgid, startedAt, mark?, scope?, name? }] without zombies → the family of `proc` (see index.js). */
export function familyIn(rows, { pid = null, startedAt = null, own = false, known = [], guess = false, mark = null, scopes = [], named = false, grouped = false }) {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const is = (p, at) => at !== null && byPid.get(p)?.startedAt === at;
  const root = byPid.get(pid);
  const mine = startedAt === null ? own && Boolean(root) : is(pid, startedAt);
  const found = new Set(known.filter((k) => is(k.pid, k.startedAt)).map((k) => k.pid));
  if (mine) found.add(pid);
  // The group carries the number of its leader. It is this one's as long as the leader or a known member proves it; `own` proves it
  // after the leader ended, unless the number already belongs to somebody else. `guess` takes it as proved.
  // A child forked in the very moment its parent was killed stands in no list taken before: it is found by the group, which its parent led. `known` says
  // which groups were seen (`grouped`); as long as one of them has a member, the system gives its number to nobody else. It counts only with its leader in the
  // family, then or now: what a service runs for itself stands in the group of whoever started that service, with a terminal and all that is in it.
  const groups = new Set(known.filter((k) => k.group && (!byPid.has(k.group) || found.has(k.group))).map((k) => k.group));
  const groupIsMine = mine || [...found].some((p) => byPid.get(p).pgid === pid) || ((own || guess) && !root);
  const marked = (r) => mark && r.mark && (mark.endsWith(".") ? r.mark.startsWith(mark) : r.mark === mark);
  for (const r of rows) if (marked(r) || (r.scope && scopes.includes(r.scope))) found.add(r.pid);
  for (const r of rows) if ((groupIsMine && r.pgid === pid) || groups.has(r.pgid)) found.add(r.pid);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows) if (!found.has(r.pid) && found.has(r.ppid)) { found.add(r.pid); grew = true; }
  }
  // Never the service itself, who started it and what it runs for itself (such as the process list): all of that is one group, and no
  // process it hosts is in it.
  const house = byPid.get(process.pid)?.pgid;
  for (const p of [...found]) if (p === process.pid || byPid.get(p).pgid === house) found.delete(p);
  const led = (g) => g > 1 && (found.has(g) || groups.has(g) || (groupIsMine && g === pid));
  return [...found].map((p) => ({ pid: p, startedAt: byPid.get(p).startedAt, ...(grouped && led(byPid.get(p).pgid) ? { group: byPid.get(p).pgid } : {}), ...(named ? { name: byPid.get(p).name || "?" } : {}) }));
}

export const makeStop = (family) => async (proc, how) => {
  let list;
  try { list = await family(proc); } catch (e) { // no process list: the group of its own process can still be reached
    if (!proc.own) throw e;
    try { process.kill(-proc.pid, how === "hard" ? "SIGKILL" : "SIGTERM"); } catch { /* ended meanwhile */ }
    return [];
  }
  // First whole groups at once: who forks and ends faster than anybody can read a list is only met like this. A group holds nobody but the descendants of who
  // began it, and that of this very service is in no list.
  if (how === "hard" && proc.grouped) for (const g of new Set(list.map((x) => x.group).filter((x) => x > 1))) try { process.kill(-g, "SIGKILL"); } catch { /* ended meanwhile, or not to be ended */ }
  return list.map((x) => {
    try { process.kill(x.pid, how === "hard" ? "SIGKILL" : "SIGTERM"); } catch (e) { if (e.code === "EPERM") return { ...x, denied: true }; } // else: ended meanwhile
    return x;
  });
};

/** A socket in the folder of the service. Its path may hold about 100 bytes; beyond that it lies in the folder for temporary files, which all users
 *  may share: somebody else could have made the folder there first, and would then answer in place of the service. */
export function endpoint(folder) {
  const here = path.join(folder, "local");
  if (Buffer.byteLength(here) <= 100) return here;
  const dir = path.join(os.tmpdir(), `cbase-${crypto.createHash("sha256").update(folder).digest("hex").slice(0, 12)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { uid, mode } = fs.lstatSync(dir); // of a link the link's own: it is its maker's
  if (uid !== process.getuid() || (mode & 0o077) !== 0) throw new Error(`refused, others can write there: ${dir}`);
  return path.join(dir, "local");
}

/** The login shell with everything it exports. A broken profile costs at most the deadline; then the service's own environment counts. `meanwhile`: what the
 *  profile is given on top while it is read here, where nobody sits in front of it; it is no part of the answer. */
export async function loginShell(meanwhile = {}) {
  const program = [process.env.SHELL, "/bin/bash", "/bin/sh"].find((p) => p && fs.existsSync(p));
  const mark = `cbase-${process.pid}-environment`;
  const js = `process.stdout.write(${JSON.stringify(mark)} + JSON.stringify(process.env) + ${JSON.stringify(mark)})`;
  const quoted = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  const out = await ask(program, ["-lic", `${quoted(process.execPath)} -e ${quoted(js)}`], { timeout: 10_000, env: { ...process.env, ...meanwhile } });
  let env = { ...process.env };
  try {
    env = JSON.parse(String(out).split(mark)[1]);
    for (const [name, value] of Object.entries(meanwhile)) if (env[name] === value) delete env[name];
  } catch { /* the profile is broken: the service's own */ }
  return { program, args: (command) => (command === null ? ["-l"] : ["-lc", command]), env };
}

export const docker = async (env) => Boolean((await ask("docker", ["version", "--format", "{{.Server.Version}}"], { env }))?.trim());
