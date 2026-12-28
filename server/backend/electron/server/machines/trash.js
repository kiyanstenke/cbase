// The copies of a workspace that is being deleted go to the trash of their machines, if the person wanted that (../workspaces/erase.js `machineCopies`). Only
// what cbase made (kind "copy"), never a folder of the person. What works in one ends first: the machine sees to it (machine/service.js `remove`).
//
//   trashNoted(ws)          before the rows go, in the same step: notes what goes
//   trashOf(copyIds)        behind them: puts it into the trash wherever a machine is connected → Map copyId → "done" | "later" | "left" | "data"
//                             later   its machine is not connected, or is gone in the middle of it: at its next contact
//                             left    it is still where it was: something in it could not be ended, or there was no way into the trash
//                             data    it is in the trash, its databases stay in Docker: they cannot be fetched back, and nothing is allowed on that machine any more
//   trashOn(machineId)      the next contact: does what is left to do, and tells in the bell what did not work, for nobody waits for an answer any more
//
// THE NOTE stands in `machine_trash` until the machine has answered, so neither a restart nor a lost connection forgets it. A note whose copy still has its row
// is from a deletion that never came to its end: then the workspace stands, and nothing goes. What did not work is told once and not tried again.
//
// Guard: server/backend/test/machine-trash.test.js.
import { T, inUiLanguage } from "../i18n.js";
import { recordNotice } from "../services.js";
import * as store from "../store.js";
import { operate } from "./channel.js";
import { worksWithin } from "./copies.js";
import { mirrorKey } from "./code-out.js";
import { wasAway } from "./code-way.js";

const copiesOf = (workspaceId) => store.listMachineCopies().filter((c) => c.workspaceId === workspaceId && c.kind === "copy" && c.machineId && c.state !== "error");

/** `rootOf(copy)`: where it lies, for the notice. → the ids of the copies */
export function trashNoted(ws, rootOf) {
  const copies = copiesOf(ws.id);
  for (const c of copies) {
    // What the machine keeps of the repositories for the next copy goes with the last one of the project.
    const beside = copies.filter((x) => x.machineId === c.machineId && x.projectId === c.projectId);
    const mirrors = [...new Set(beside.flatMap((x) => (x.repos.length ? x.repos.map((r) => r.rel) : [""])).map((rel) => mirrorKey(c.projectId, rel)))];
    store.saveMachineTrash(c.id, { machineId: c.machineId, workspaceName: ws.name, root: rootOf(c) || "", data: store.machineDatabases(c.id), projectId: String(c.projectId), mirrors });
  }
  return copies.map((c) => c.id);
}

const going = new Map(); // copyId → what becomes of it, while it is on its way
const lines = new Map(); // machine → the end of what is on its way there: one after the other, so that the last one of a project is the last
function goes(row) {
  const run = (lines.get(row.machineId) || Promise.resolve()).then(() => throwAway(row)).finally(() => going.delete(row.copyId));
  const end = run.catch(() => {}).then(() => { if (lines.get(row.machineId) === end) lines.delete(row.machineId); });
  lines.set(row.machineId, end);
  going.set(row.copyId, run);
  return run;
}
async function throwAway({ copyId, machineId, projectId, mirrors, root }) {
  if (store.getMachineCopy(copyId)) { store.dropMachineTrash(copyId); return "done"; }
  if (worksWithin(machineId, root)) { store.dropMachineTrash(copyId); return "left"; } // a chat of another workspace works in it
  const last = !store.listMachineTrash(machineId).some((r) => r.projectId === projectId && r.copyId !== copyId) && !store.listMachineCopies({ machineId, projectId }).some((c) => c.kind === "copy");
  let left;
  try { ({ left } = await operate(machineId, "remove", { copyId, ...(last ? { mirrors } : {}) })); } catch (e) {
    if (wasAway(e) || e?.code === "MACHINE_STOPPED") return "later";
    if (e?.code !== "NOT_FOUND") console.warn(`[machine] copy ${copyId}: not in the trash: ${e?.message || e}`);
    left = e?.code === "NOT_FOUND" ? [] : [{ kind: "folder" }]; // gone already, or never begun
  }
  store.dropMachineTrash(copyId);
  return left.some((x) => x.kind === "folder") ? "left" : left.length ? "data" : "done";
}

export async function trashOf(copyIds) {
  const rows = store.listMachines().flatMap((m) => store.listMachineTrash(m.id)).filter((r) => copyIds.includes(r.copyId));
  return new Map(await Promise.all(rows.map(async (r) => [r.copyId, await (going.get(r.copyId) || goes(r))])));
}

export function trashOn(machineId) {
  const machine = store.getMachine(machineId)?.name || machineId;
  for (const row of store.listMachineTrash(machineId)) {
    if (going.has(row.copyId)) continue; // whoever sent it on its way tells of it
    void goes(row).then((state) => inUiLanguage(() => {
      if (state !== "left" && state !== "data") return;
      recordNotice({
        title: T`Deleted workspace: ${row.workspaceName}`,
        body: state === "left" ? T`Could not be moved to the trash on ${machine}: ${row.root || T("a copy that is not finished")}` : T`In the trash on ${machine}, but its databases stay in Docker: ${row.data.join(", ")}`,
      });
    })).catch((e) => console.error("[machine] trash:", e?.message || e));
  }
}
