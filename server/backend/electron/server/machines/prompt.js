// What the system prompt of a chat says about the machine it works on. It stands where a chat on the server has its project focus, is read by the
// model alone, and changes only with the place, so it costs the cache of the conversation nothing. The words of others in it (the name of the
// machine, its system, the project) are one line each, without a tag.
import * as store from "../store.js";

const line = (s) => String(s ?? "").replace(/[\s<>`"]+/g, " ").trim().slice(0, 200);

/** Its system as it reported it: to be read, never to decide by. */
export const systemText = (machine) => { const { name, arch, os } = machine?.platform || {}; return [line(name || os), line(arch)].filter(Boolean).join(", "); };

export function placePrompt(inst, chat) {
  const machine = store.getMachine(inst.machineId);
  const copy = store.getMachineCopy(inst.copyId);
  const project = chat.projectId ? store.getProject(chat.projectId)?.name : "";
  const is = copy?.kind === "copy"
    ? `This folder is a copy of the project${project ? ` "${line(project)}"` : ""} made for this work: your commits and open changes reach the server as branches named machine/… at the end of every turn; services and data stay here.`
    : `This folder is the human's own, not a copy${project ? `; it belongs to the project "${line(project)}"` : ""}: what you change is changed there at once, and nobody fetches it.`;
  return [
    "# Where you work",
    `You work on the human's own machine "${line(machine?.name)}" (${systemText(machine)}), as their user, in \`${inst.root}\`.`,
    is,
    "Paths of the server do not exist here, and there is no project container and no browser of cbase. What you start for a longer time runs beside the human's own programs, so take a free port and end it when you no longer need it.",
    "Your subagents and workflows work in this same folder: a worktree of their own (isolation) is not possible here.",
    "If a command hangs, a dialog of the system may be waiting on its screen for the human: say so instead of trying again.",
  ].join("\n");
}
