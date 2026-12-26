// Browser profiles in the project container, seen from B: the seam for the leaf browser-profiles.js, which imports neither the store nor
// docker; server.js sets it.
//
// foreignProfileLock({ host, pid, immediately })  the seam of browser-profiles.js (setProfileLockSeam): does the process of a Chromium
//   lock `<host>-<pid>` with a FOREIGN hostname still live? The pid is valid in the namespace of the hostname.
//     null   "not mine, as today" (`process.kill` in B): always without an ops marker, and for every hostname that does not have the
//            form of a project container (`cbp-<n>`). A user container carries a new hostname after every deploy (the gateway assigns
//            none, server/gateway/containers.js — Docker takes the id): the corpses of its predecessor keep falling as before. Taken
//            literally ("unknown ⇒ alive" for EVERY foreign name), every corpse of the previous B would block its chat's profile for
//            ever (Chromium refuses a lock with a foreign hostname).
//     true   unknown ⇒ alive: a `cbp-<n>` without an instance of this hostname, an unreadable store, a docker that reports neither
//            0 nor 1 (cap, broken exec), `immediately` (the synchronous per-turn path never asks docker), every question during the
//            pause after a cap (LOCK_PAUSE_MS) and a frozen or paused container (its "is paused" with exit 1 is not "dead").
//     Promise  `docker exec <container> kill -0 <pid>` in the instance of this hostname: exit 0 ⇒ alive, exit 1 ⇒ dead (no such
//            process — or no running container, then its Chromium is gone too).
//   The instance is found by hostname, not by path: it stands in the lock, and it survives the recreation (`--hostname cbp-<n>` fixed).
//   Every row counts, not only converted ones: the lock says where a browser RAN, not where the next run runs.
//
// Guard: server/backend/test/browser-profiles.test.js.
import * as store from "../store.js";
import { projectboxOps } from "./ops.js";
import { docker, isFrozen, isPausedError } from "./docker.js";
import { containerOf } from "./run-instance.js";
import { BRIDGE_PREFIX } from "./creation.js";

// The hostname of a project container (`--hostname cbp-<n>`, <n> the third octet of the project network) — from the ONE prefix
// (creation.js BRIDGE_PREFIX).
export const PROJECT_HOSTNAME = new RegExp(`^${BRIDGE_PREFIX}\\d{1,3}$`);

// Cap of the `kill -0`. Estimated, not measured: a `docker exec` costs about 83 ms at the median; a hundred times that covers a loaded
// host. When reached, the verdict is "unknown ⇒ alive" and the message says it was a cap.
export const LOCK_CAP_MS = 10_000;

// After a cap, for LOCK_PAUSE_MS NO lock asks docker — each counts as alive, the verdict the cap itself gave. Whoever goes through many
// profiles (browser-profiles.js reapUnusedChatProfiles) asks serially: with a hanging dockerd every one with a lock cost the whole cap. The pause
// applies to ALL containers, not per container: every `docker exec` goes to the same inner dockerd, and a cap is almost always its
// own — per container the caps would add up again, only over the projects instead of the profiles. It is the safe side: no lock
// falls, no profile is cleared away. So
// a hanging dockerd costs at most one cap per pause. The message comes once per hang (until docker says 0 or 1 again).
export const LOCK_PAUSE_MS = 30_000;
let capPauseUntil = 0;
let pauseReported = false;

const reported = new Set();
const once = (key, text) => {
  if (reported.has(key)) return;
  reported.add(key);
  console.warn(text);
};

// Two cases in which the lock of a project container is DEAD without `kill -0` knowing:
//   - a `cbp-<n>` without an instance row with a READABLE store: the container does not exist (any more) — until now "unknown ⇒
//     alive", and the lock blocked the profile for ever. A read error of the store stays "alive" (empty is not unknown);
//   - the lock is older than the last start of the container (`State.StartedAt`, lstat mtime of the link): its Chromium ran in an
//     earlier life of the container — the same pid now belongs to another process (or the /24 with its hostname was reassigned).
//     No readable start (docker without a verdict) ⇒ `kill -0` as before.
export function foreignProfileLock({ host, pid, immediately = false, mtime = 0 } = {}) {
  if (!projectboxOps()) return null;
  const h = String(host || "");
  if (!PROJECT_HOSTNAME.test(h)) return null;
  let inst = null;
  try {
    inst = store.projectInstances().find((i) => i.hostname === h) || null;
  } catch (e) {
    once(`store:${h}`, `[project] browser lock ${h}-${pid}: instances not readable (${e?.message || e}) — counts as alive`);
    return true;
  }
  if (!inst) return false; // no row with a readable store ⇒ no container ⇒ dead
  if (immediately) return true;
  if (Date.now() < capPauseUntil) return true; // after a cap: unknown ⇒ alive, without asking (LOCK_PAUSE_MS)
  const container = containerOf(inst);
  // A frozen container answers no exec — the daemon says "is paused" with exit 1, and that used to mean "dead":
  // releaseStaleLocks deleted the lock of a LIVING browser. Frozen ⇒ unknown ⇒ alive, without asking docker;
  // "is paused" without an entry (a pause cbase does not hold) likewise.
  if (isFrozen(container)) return true;
  const capHit = () => {
    capPauseUntil = Date.now() + LOCK_PAUSE_MS;
    if (!pauseReported) {
      pauseReported = true;
      console.warn(`[project] browser lock ${h}-${pid}: docker in ${container} at the cap (${LOCK_CAP_MS} ms) — for ${LOCK_PAUSE_MS / 1000} s every lock of a project container counts as alive, without asking docker`);
    }
    return true;
  };
  const start = !(Number(mtime) > 0) ? Promise.resolve({ further: true })
    : docker(["inspect", "-f", "{{.State.StartedAt}}", container], { capMs: LOCK_CAP_MS }).then(
      (r) => {
        const since = Date.parse(String(r?.stdout || "").trim());
        return { further: !(Number.isFinite(since) && since > 0 && Number(mtime) < since) };
      },
      (e) => (e?.code === "CAP" ? { verdict: capHit() } : { further: true }),
    );
  return start.then((s) => (s.further ? docker(["exec", container, "kill", "-0", String(pid)], { capMs: LOCK_CAP_MS }).then(
    () => { pauseReported = false; return true; },
    (e) => {
      if (isPausedError(e)) {
        once(`paused:${container}`, `[project] browser lock ${h}-${pid}: ${container} is paused — counts as alive`);
        return true;
      }
      if (e?.code === 1) { pauseReported = false; return false; }
      if (e?.code === "CAP") return capHit();
      once(`docker:${container}:${e?.code}`, `[project] browser lock ${h}-${pid}: kill -0 in ${container} without a verdict (${e?.message || e}) — counts as alive`);
      return true;
    },
  ) : ("verdict" in s ? s.verdict : false)));
}
