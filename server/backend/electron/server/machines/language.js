// The language servers of a folder on a machine, as far as this side knows: may one work there now, and are the packages there. The service of
// lsp/ asks through its seam (lsp/there.js); server.js sets it.
//
//   languageThere(inst)         → { refusal, id, name, installed, offered, download, setup }
//   watchLanguageServers()      ends the ones that may no longer work, at every news about a machine (routes.js `tell`) and when the last chat leaves
//                               a folder or the folder goes; → ends it
import { T } from "../i18n.js";
import { selectedInterpreter, settingOf } from "../lsp/interpreter.js";
import { newsThere, sweepThere } from "../lsp/sessions.js";
import { machineIdentifier } from "../runs/instance.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { onLeft, onRemoved } from "./copies.js";
import { machineInstance } from "./instance.js";
import { refusalAt } from "./place.js";
import { setupOf } from "./setup.js";

function refusalFor({ machineId, copyId, projectId, workspaceId, root }) {
  const no = refusalAt(machineId, { projectId, workspaceId });
  if (no) return no;
  // The folder is gone, belongs to another project by now, or nobody works in it any more: nobody would see or end the server.
  const now = machineInstance(copyId);
  if (now?.root === root && now.projectId === projectId && store.chatsInMachineCopy(copyId).length) return null;
  return noFromMachine("MACHINE_PLACE", T("This chat works in another folder by now."));
}
// A language server runs what lies in the folder: its TypeScript, its Python, its formatter. So a person says once that it may (store/machines.js
// `machine_trust`); a clear no is kept like a yes, so that nobody is asked twice. A turn of an agent there does not ask this: it has its own permission.
function untrusted({ copyId, root }, name) {
  const answer = store.machineTrust(store.getMachineCopy(copyId));
  if (answer === "yes") return null;
  return Object.assign(noFromMachine("MACHINE_UNTRUSTED", answer === "no" ? T`You do not trust this folder on ${name}, so no language server runs in it: ${root}`
    : T`Language servers also run programs that lie in the folder. None runs on ${name} until you trust it: ${root}`), { trust: { answer, name, folder: root } });
}

export function languageThere(inst) {
  const machine = store.getMachine(inst.machineId);
  // Not measured yet (it has only just begun): then the start says whether they are there, and nobody is told that they are missing.
  const { installed = true, offered = null, download = null } = machine?.checks?.cli?.lsp || {};
  const name = machine?.name || inst.machineId;
  return { refusal: refusalFor(inst) || untrusted(inst, name), id: inst.machineId, name, installed, offered: offered !== null, download, setup: setupOf(inst.machineId) };
}

/** The Python somebody chose for a folder that is gone. */
function forgetChoice(copyId) {
  const whose = machineIdentifier(store.getMachineCopy(copyId)?.projectId, copyId);
  if (selectedInterpreter(whose)) store.setSetting(settingOf(whose), "");
}

const had = new Map(); // machine → were the packages there
/** Something about this machine has changed. */
export function languageNews(id) {
  sweepThere();
  const installed = store.getMachine(id)?.checks?.cli?.lsp?.installed;
  const before = had.get(id);
  if (installed !== undefined) had.set(id, installed);
  newsThere({ again: installed === true && before === false });
}
export function watchLanguageServers() {
  const offs = [onRemoved((copyId) => { sweepThere(); forgetChoice(copyId); }), onLeft(() => { sweepThere(); })];
  return () => { offs.forEach((off) => off()); had.clear(); };
}
