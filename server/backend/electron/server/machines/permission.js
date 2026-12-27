// Who may work on a machine: the leaf every question about it goes through (place.js says what a permission is), also in the middle of a turn whose loop runs
// on this server (engine-run.js `there`): one taken back ends it at its next step, as the machine itself ends a CLI.
import { T } from "../i18n.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { refusalOf } from "./channel.js";

export const scopeOf = ({ chat, project }) => (chat ? { projectId: chat.projectId || null, workspaceId: chat.workspaceId } : { projectId: project.id, workspaceId: project.workspaceId });

export function allowed(machine, { projectId, workspaceId }) {
  const fitting = machine.grants.filter((g) => (g.kind === "workspace" ? g.ref === workspaceId : g.kind === "project" && Boolean(projectId) && g.ref === projectId));
  return fitting.some((g) => g.confirmed === true) ? "yes" : fitting.length ? "unconfirmed" : "no";
}

export function refusalAt(machineId, scope) {
  const machine = store.getMachine(machineId);
  if (!machine) return noFromMachine("MACHINE_GONE", T("cbase does not know this machine any more."));
  const { name } = machine;
  const may = allowed(machine, scope);
  if (may === "no") return noFromMachine("MACHINE_NOT_ALLOWED", scope.projectId ? T`Nobody has allowed this project on ${name}.` : T`Nobody has allowed this workspace on ${name}.`);
  if (may === "unconfirmed") return noFromMachine("MACHINE_NOT_CONFIRMED", T`${name} has not confirmed this permission yet. Confirm it there, or with a phone the machine knows.`);
  return refusalOf(machineId);
}
