// The end of everything on this machine when the service cannot bring it about: it does not run, or it runs and answers nobody. The commands use it
// (commands.js), and the desktop app, which has it even where no program of the service is left (client/machine/desk.js).
//
// A SERVICE THAT HANGS IS ENDED ITSELF, and first: as long as it lives it holds the folder, and could start something new the next moment. The system may
// bring it back (launchd does); by then the stop is written down, and it starts nothing. What it had started is found by what it wrote down, by the mark, by the
// groups, and by the line of parents, which is looked at once before the service ends.
//
// NO ALL-CLEAR WITHOUT A LOOK. "Nothing runs" is said only by a list that was read and was empty. What could not be looked at or ended is named, or the
// answer is a refusal.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as pause } from "node:timers/promises";
import { Compose } from "./compose.js";
import { inside } from "./files.js";
import { Broke, Silent, request } from "./local.js";
import { Taken, holderOf, lockFolder } from "./lock.js";
import { Log } from "./log.js";
import { Permissions } from "./permissions.js";
import { Processes } from "./processes.js";
import { State } from "./state.js";

/** Another stop is at it: Docker alone may take this long to end its containers. */
const OTHER_STOP_MS = 180_000;
/** A service that is just beginning or ending has the folder and does not listen. */
const BETWEEN_MS = 10_000;
const ROUNDS = 40;
const SILENT_MS = 5_000;

/** Is there anything of a service in this folder? */
export const known = (paths) => fs.existsSync(path.join(paths.service, "state.json"));

/**
 * The folder of the service, waited for. `hung`: whoever has it gets no more time; `force(what)`: may a holder of this kind be ended when its time is up?
 * → { unlock, known: what the ended service had started, ended: true when one was }. Throws `Taken`, with `holder`.
 */
export async function takeFolder({ platform, paths, hung = false, force = (what) => what === "service", betweenMs = BETWEEN_MS, as = "command" }) {
  const from = Date.now(), of = [], seen = new Set();
  let ended = false;
  for (let round = 0; ;) {
    try { return { unlock: lockFolder(paths.service, as), known: of, ended }; } catch (e) {
      if (!(e instanceof Taken)) throw e;
      const holder = holderOf(paths.service);
      const time = holder?.what === "stop" ? OTHER_STOP_MS : hung ? 0 : betweenMs;
      if (Date.now() - from >= time) {
        if (++round > ROUNDS || (holder && (holder.pid === process.pid || !force(holder.what)))) throw Object.assign(e, { holder, known: of });
        if (holder) {
          // Once, and while it lives: afterwards nobody can tell whose children these were.
          if (!seen.has(holder.pid)) { seen.add(holder.pid); of.push(...await platform.family({ pid: holder.pid, own: true, grouped: true }).catch(() => [])); }
          if (holderOf(paths.service)?.pid === holder.pid) { // it is still that one
            try { process.kill(holder.pid, "SIGKILL"); ended ||= holder.what === "service"; } catch { /* it ended meanwhile, or cannot be ended: the rounds are counted */ }
          }
        }
      }
    }
    await pause(100);
  }
}

/** Runs `run({ state, log, permissions, all })` in the folder of the service; `all()` ends everything there is → what still lives. `state` is null where it cannot be read. */
export async function without({ platform, paths, taken }, run) {
  try {
    let state = null;
    try { state = new State(paths.service); } catch { /* damaged: a service that finds it like this starts nothing, and what ran is ended all the same */ }
    const log = new Log({ dir: paths.logs, service: paths.service });
    const processes = new Processes({ dir: path.join(paths.service, "run"), platform, mark: state?.get().mark ?? "unknown" });
    const permissions = state && new Permissions({ state, log, notify() {} });
    const all = async () => {
      await processes.clearLeftovers();
      if (taken.known.length) processes.strays.push({ known: taken.known });
      const containers = async () => {
        const login = await platform.shell(); // a profile that hangs costs seconds, and no process waits for that
        const compose = new Compose({ list: () => state?.get().compose ?? [], save: (some) => state?.set({ compose: some }), env: () => login.env });
        const root = fs.existsSync(paths.copies) ? fs.realpathSync(paths.copies) : paths.copies;
        return compose.end({ mine: (dir) => inside(root, dir) });
      };
      const [left, contained] = await Promise.all([processes.halt(), containers()]);
      await processes.stopAll();
      return { processes: left, ...contained, sure: processes.sure && Boolean(state) };
    };
    return await run({ state, log, permissions, all });
  } finally { taken.unlock(); }
}

/** The service does it; where it cannot, `alone(taken)` does. `force`: takeFolder. A refusal of the service is thrown, unless `anyway`. */
export async function orWithout({ platform, paths, ask, alone, force, anyway = false, betweenMs, as }) {
  for (let round = 0; ; round++) {
    let hung = false;
    try { const said = await ask(); if (said) return said; } catch (e) {
      if (e instanceof Broke && round < 3) continue; // it ended in the middle of it: the next one, or nobody
      if (!(e instanceof Silent || e instanceof Broke) && !anyway) throw e;
      hung = true;
    }
    let taken;
    try { taken = await takeFolder({ platform, paths, hung, force, betweenMs, as }); } catch (e) {
      if (!(e instanceof Taken)) throw e;
      // The one that began meanwhile listens by now.
      if (!hung && round < 3 && e.holder?.what === "service") continue;
      throw e;
    }
    return { ...(await alone(taken)), ...(taken.ended ? { ended: true } : {}) };
  }
}

/** The service cannot even be ended (a disk that hangs keeps a process from ending): what it started is, without its folder. */
async function around({ platform, paths, holder, known: of }) {
  let mark = null;
  try { ({ mark } = JSON.parse(fs.readFileSync(path.join(paths.service, "state.json"), "utf8"))); } catch { /* the line of parents has to do */ }
  const proc = { known: of, mark: mark && `${mark}.`, grouped: true, named: true };
  let left = [{ pid: 0, name: "?" }]; // nothing was read yet
  for (let round = 0; round < ROUNDS; round++) {
    const list = await platform.stop(proc, "hard").catch(() => null);
    if (list) { left = list; proc.known = [...proc.known, ...list]; if (!list.length) break; }
    await pause(50);
  }
  return { processes: [{ pid: holder?.pid ?? "?", name: "cbase-machine" }, ...left.map(({ pid, name }) => ({ pid, name }))], projects: [], containers: [], silent: false, sure: false, noted: false };
}

/**
 * The emergency stop, whatever state the service is in. → { processes, projects, containers, silent, sure, noted, ended? }: what still lives, `noted`: it holds
 * over a new start; or null: there is nothing of a service in its folder and nobody has the folder.
 */
export async function stopHere({ platform, paths, silentMs = SILENT_MS, betweenMs }) {
  const address = platform.endpoint(paths.service);
  const said = () => request(address, { do: "stop" }, () => {}, { silentMs });
  if (!known(paths)) {
    // Its folder may have been cleared under a service that runs: then it still listens, or still has the lock.
    const left = await said().catch((e) => { if (e instanceof Silent || e instanceof Broke) return null; throw e; });
    if (left) return left;
    const holder = holderOf(paths.service);
    if (!fs.existsSync(path.join(paths.service, "lock"))) return null;
    try { lockFolder(paths.service)(); return null; } catch (e) { if (!(e instanceof Taken) || holder?.what === "command") throw e; }
  }
  try {
    return await orWithout({
      platform, paths, ask: said, anyway: true, force: () => true, betweenMs, as: "stop",
      alone: (taken) => without({ platform, paths, taken }, async ({ state, permissions, all }) => {
        // Connected to nobody there is nothing to hold up, and the stop would lie in wait for the next connection.
        try { if (state?.get().id) permissions.stopped("here"); } catch { /* no room on the disk: everything ends all the same, and the person hears of it */ }
        return { ...(await all()), noted: Boolean(state) && !state.unsaved };
      }),
    });
  } catch (e) {
    if (!(e instanceof Taken)) throw e;
    return around({ platform, paths, holder: e.holder ?? null, known: e.known ?? [] });
  }
}
