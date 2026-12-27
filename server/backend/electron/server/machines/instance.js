// The instance object of a machine from its row (store/machines.js) — the source behind runs/instance.js, set in server.js. Whether the
// machine is connected or a run is allowed is not asked here: this only says WHERE a chat works.
import { machineIdentifier, machineInstanceName } from "../runs/instance.js";
import * as store from "../store.js";

/** The instance of a copy that is ready, otherwise null (building, error, removed, no such row, the machine forgotten). */
export function machineInstance(copyId) {
  const copy = store.getMachineCopy(copyId);
  const machine = copy?.state === "ready" ? store.getMachine(copy.machineId) : null;
  if (!machine) return null;
  return {
    kind: "machine", machineId: machine.id, copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId, instance: machineInstanceName(copy.id), identifier: machineIdentifier(copy.projectId, copy.id),
    root: copy.root, paths: machine.paths, caseSensitive: copy.caseSensitive,
  };
}

export const machineSource = Object.freeze({ ofChat: (chatId) => store.chatInstance(chatId), copy: machineInstance });
