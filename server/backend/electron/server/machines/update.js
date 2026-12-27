// A machine has a new version of cbase ready and takes it as soon as no agent works there (machine/update.js `WORKING`). The service decides that
// alone; what this server can do is let it come to that, without anybody waiting in vain:
//   TURNS WAIT (`holdsForUpdate`, asked by gate.js) only while nothing but turns stands in the way, which end by themselves. An agent beside a turn,
//     a monitor with a time limit, a CLI kept open by a command in the background may go on for hours: then turns begin as ever, and the version
//     waits for the next quiet moment.
//   A PERSISTENT MONITOR has no end, so it would hold every version for ever. Once nothing else works there it is paused, and starts again behind
//     the change, or after PAUSE_MS if there was none. A pause that led to nothing is not repeated on this connection.
//   AND NOT LONGER THAN HOLD_MS, whatever the reason: then turns begin again until the machine connects anew.
import { persistentMonitors, pauseMonitors } from "../runs/monitors.js";
import { instanceNameFromIdentifier, machineCopyOf } from "../runs/instance.js";
import { runWaiting } from "../runs/state.js";
import * as store from "../store.js";
import { machineOnline, onArrival, onChange, onWork, waitingUpdate, workOn } from "./channel.js";

/** How long new turns wait at most for a version to be taken. */
export const HOLD_MS = 10 * 60_000;
/** How long persistent monitors stand still for it at most, while the machine is connected. */
export const PAUSE_MS = 60_000;
/** A turn that waits for it looks again this often: that a CLI stays open behind its turn is told by nothing. */
export const UPDATE_LOOK_MS = 30_000;

const held = new Map();   // machineId → since when turns wait
const paused = new Map(); // machineId → { go: starts its monitors again, or null: that was in vain on this connection, timer }

const onMachine = (machineId) => (monitor) => {
  const copy = monitor.instance ? machineCopyOf(instanceNameFromIdentifier(monitor.instance)) : null;
  return copy !== null && store.getMachineCopy(copy)?.machineId === machineId;
};
/** → { turns, long }: is there work that ends with its turn, and is there other work than that and the monitors that never end? */
function standing(machineId) {
  const now = workOn(machineId);
  const endless = persistentMonitors(onMachine(machineId)).length;
  const tools = now.filter((p) => p.purpose === "tool").length;
  const pause = paused.get(machineId);
  const turns = now.filter((p) => ["run", "mcp", "git", "file", "turn"].includes(p.purpose));
  return { turns: turns.length > 0, long: (tools > endless && !pause?.go) || (endless > 0 && pause?.go === null) || now.some((p) => p.purpose === "agent" || (p.purpose === "run" && runWaiting.has(p.chatId))) };
}

/** Does a new turn on this machine wait for its new version? */
export function holdsForUpdate(machineId, now = Date.now()) {
  if (!waitingUpdate(machineId) || standing(machineId).long) return false;
  if (!held.has(machineId)) held.set(machineId, now);
  return now - held.get(machineId) < HOLD_MS;
}

function goOn(machineId) {
  const p = paused.get(machineId);
  if (!p?.go) return;
  clearTimeout(p.timer);
  paused.set(machineId, { go: null });
  p.go();
}
/** Something began, ended or changed there. */
function look(machineId) {
  if (!waitingUpdate(machineId) || paused.has(machineId)) return;
  const { turns, long } = standing(machineId);
  if (turns || long || !persistentMonitors(onMachine(machineId)).length) return;
  const name = store.getMachine(machineId)?.name || machineId;
  const timer = setTimeout(() => goOn(machineId), PAUSE_MS);
  timer.unref?.();
  paused.set(machineId, { timer, go: null });
  paused.get(machineId).go = pauseMonitors(onMachine(machineId), { why: `${name} takes a new version of cbase`, again: "after the machine took a new version of cbase" });
}
function arrived(machineId) {
  held.delete(machineId);
  goOn(machineId); // it was taken, or the connection was lost before: the monitors work again either way
  paused.delete(machineId);
  look(machineId);
}
/** server.js. → ends it */
export function watchUpdates() {
  const offs = [onArrival(arrived), onChange(look), onWork((id) => { if (machineOnline(id)) queueMicrotask(() => look(id)); })];
  return () => { offs.forEach((off) => off()); for (const { timer } of paused.values()) clearTimeout(timer); paused.clear(); held.clear(); };
}
