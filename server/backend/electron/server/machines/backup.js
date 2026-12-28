// While a turn works in a copy on a connected machine, its commits and open changes are fetched every few minutes, so that at most these minutes are missing here when
// the machine goes away in the middle of it (away.js). The fetch at the end of a turn is the business of copies.js; this is only for the time before.
//
//   watchBackups({ every })   → ends it. `every`: milliseconds between two of them
//
// THE AGENT DOES NOT NOTICE. The look reads with an index of its own, takes no lock of git and starts none of its hooks (code-program.js), and it runs behind everything else
// on that machine. A git that is at work there is not waited for: what it has not written yet comes with the next fetch.
// CHEAP. One look per time. As long as it says the same as the last one that came whole, nothing travels and no container is woken here. A line on which a fetch
// takes long gets the more time between two: at most a tenth of the time goes into it. After an error the pause doubles, up to an hour.
// A machine that is away is asked again at the next time; what is on its way then ends by itself or with `letWaysGo`.
import crypto from "node:crypto";
import * as store from "../store.js";
import { machineOnline, machineRoots } from "./channel.js";
import { lookThere } from "./code-back.js";
import { placeThere } from "./code-out.js";
import { fetchCode, onWorkBegan, worksNow } from "./copies.js";

export const BACKUP_MS = 3 * 60_000;
const LONGEST_MS = 60 * 60_000;
/** The clock of everything here that waits for minutes, also of away.js. Tests put another one in its place. */
export const time = { now: () => Date.now(), /** Of what lasts: no clock that is set, and none that jumps when a computer wakes. */ tick: () => performance.now(), after: (ms, fn) => { const t = setTimeout(fn, Math.min(ms, 2_147_483_647)); t.unref(); return () => clearTimeout(t); } };

export function watchBackups({ every = Number(process.env.CBASE_MACHINE_BACKUP_MS) || BACKUP_MS } = {}) {
  const plans = new Map(); // copy → { cancel, errors }
  const marks = new Map(); // copy → { look: what the last one that came whole said, at: when the copy was fetched then }. Any other fetch has seen another state
  let over = false;
  const plan = (id, ms, errors = 0) => { plans.get(id)?.cancel(); if (!over) plans.set(id, { errors, cancel: time.after(ms, () => { void backUp(id); }) }); };
  const quiet = (id, seen) => async (copy, signal) => {
    const { copies } = machineRoots(copy.machineId);
    const look = await lookThere({ ...placeThere(store.getMachine(copy.machineId), { copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId }, copies), signal, low: true }, copy);
    seen.mark = crypto.createHash("sha256").update(JSON.stringify(look)).digest("hex");
    const last = marks.get(id);
    return last?.look === seen.mark && last.at === store.getMachineCopy(id).fetchedAt ? null : look;
  };
  async function backUp(id) {
    const { errors = 0 } = plans.get(id) || {};
    if (!worksNow(id)) { plans.delete(id); marks.delete(id); return; } // the end of the turn has fetched
    const copy = store.getMachineCopy(id);
    if (copy?.state !== "ready") { plans.delete(id); return; }
    if (!machineOnline(copy.machineId)) { plan(id, every, errors); return; }
    const began = time.tick(), seen = {};
    try {
      await fetchCode(id, { quiet: quiet(id, seen) });
      marks.set(id, { look: seen.mark, at: store.getMachineCopy(id)?.fetchedAt });
      plan(id, Math.max(every, Math.min(LONGEST_MS, (time.tick() - began) * 9)));
    } catch (e) {
      if (machineOnline(copy.machineId)) console.warn(`[machine] copy ${id}: not fetched in the middle of a turn: ${e?.message || e}`);
      plan(id, Math.min(LONGEST_MS, every * 2 ** Math.min(errors + 1, 10)), errors + 1);
    }
  }
  const off = onWorkBegan((id) => { if (!plans.has(id)) plan(id, every); });
  return () => { over = true; off(); for (const p of plans.values()) p.cancel(); plans.clear(); };
}
