// Where a child chat begins that an agent starts (chats/child-chats.js, fields `machine` and `folder` of cbase_child_chat). move.js has what holds for every
// place an agent names; here is what a CHILD needs beyond it: the code of the chat that starts it, or the word of the person for a folder of theirs.
//
//   placeOfChild(parent, { machine, folder, worktree }, provider)   → the plan, or null: where its parent works. Throws every no that is known before anybody waits
//   prepared(plan, parent, { title, signal })   what takes time, before there is a child: the card, the fetch. Throws, and nothing has been created
//   settles(plan, parent, child)   the new chat gets its folder → { branch?, hint }; a throw: the caller removes the child
//   begins(plan, parent, child)    a copy is made for it; before its first message, which then waits for it (gate.js)
//
// THE PLAN  `{ kind, instance, machine?, from?, folder? }`; `instance`: the one on this server the child is created in.
//   "copy"     its parent works on this server: a copy made from that one's folder (copies.js `about.from`)
//   "folder"   an existing folder of the person on `machine`. Nothing is copied, nothing comes back, and they are asked every time, on a card in the chat of the parent
//   "server"   its parent works in a copy on a machine (`from`): what stands there now is fetched, with the open changes, and the child gets a folder of its own
//              here with it (home.js `given`)
//   "onward"   the same, and from that folder a copy on another machine: nothing goes from one machine to the other but over this server
// A parent in a folder of the person has nothing cbase may carry away: no fetch ever reads there. Its child shares the folder, or names one.
//
// NO CHILD WITHOUT A PLACE. Whoever says no, a deadline, a folder that is not there, a machine that is away: an error for the parent, before the child exists.
// A copy is the one that may fail later; then the child stands there without having begun, and says so (gate.js, chats/child-reports.js).
import { depositHint } from "../runs/hints.js";
import { machineCopyOf, machineNameOfChat } from "../runs/instance.js";
import { instanceSwitchHint } from "../runs/instance-switch.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { CodeError } from "./code-way.js";
import { codeInto, fetchCode } from "./copies.js";
import { folderMeasured, foldersOf } from "./folders.js";
import { SERVER, askForFolder, beginOnMachine, machineOfChild } from "./move.js";
import { backOnServer, beginInFolder, scopeOf, stayedOf } from "./place.js";

const no = (status, code, text) => Object.assign(new Error(text), { status, code });
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function placeOfChild(parent, { machine: name = "", folder = "", worktree = false }, provider) {
  for (const [field, value] of Object.entries({ machine: name, folder })) if (typeof value !== "string") throw no(400, undefined, `${field} must be text`);
  if (!name.trim() && !folder.trim()) return null;
  const at = store.getMachineCopy(machineCopyOf(machineNameOfChat(parent.id))), its = at ? store.getMachine(at.machineId)?.name || "?" : "";
  const instance = at ? backOnServer(parent, at) : parent.instance || null;
  const server = same(name, SERVER);
  if (folder.trim()) {
    if (server) throw no(400, "FOLDER_INVALID", "Only a place on a machine has a `folder`.");
    if (worktree) throw no(400, undefined, "folder and worktree exclude each other: the child works in the folder itself.");
    const machine = machineOfChild(parent, name.trim() || its, provider);
    return { kind: "folder", instance, machine, provider, folder: (await foldersOf(machine, folder.trim(), scopeOf({ chat: parent }))).path };
  }
  if (server && !at) return null; // it works there itself
  if (!server) {
    if (worktree) throw no(400, undefined, "machine and worktree exclude each other: on a machine the child has a copy of its own.");
    if (!parent.projectId) throw no(400, undefined, "A copy on a machine needs a project — this chat has none. Name a `folder` there: an existing one, in which the child works.");
    if (at && same(name, its)) throw noFromMachine("MACHINE_PLACE", `You work on "${its}" yourself: a child chat without \`machine\` works in your folder there. For another folder on it name \`folder\`.`);
  }
  if (at?.kind === "folder") {
    throw noFromMachine("MACHINE_PLACE", `You work in a folder of the human on "${its}", not in a copy of the project: cbase carries nothing away from there. Possible are: without \`machine\` the child works in your folder; with \`folder\` it begins in an existing folder of a machine.`);
  }
  const machine = server ? null : machineOfChild(parent, name, provider);
  return { kind: server ? "server" : at ? "onward" : "copy", instance, machine, provider, from: at?.id };
}

export async function prepared(plan, parent, { title, signal }) {
  if (plan.kind === "folder") {
    await askForFolder(parent, plan.machine, plan.folder, signal, { child: title });
    plan.measured = await folderMeasured(plan.machine.id, plan.folder);
  } else plan.came = await fetchCode(plan.from);
  // It took a while: what was true before is asked again, now that nothing waits any more.
  if (signal.aborted) throw no(409, "STOPPED", "The call was ended before the child chat began.");
  if (plan.machine) plan.machine = machineOfChild(parent, plan.machine.name, plan.provider);
}
/** Does the plan need `prepared`? The call stands open meanwhile. */
export const takesTime = (plan) => Boolean(plan) && plan.kind !== "copy";

const other = (chat, id) => id !== chat.id && !store.getChat(id)?.archivedAt;
/** The chats beside this one that work in the same folder of a machine, whatever row names it. */
const besides = (chat, { machineId, root }) => store.listMachineCopies({ machineId }).filter((c) => c.state === "ready" && c.root === root).flatMap((c) => store.chatsInMachineCopy(c.id)).filter((id) => other(chat, id));

export async function settles(plan, parent, child) {
  if (plan.kind === "copy") return { hint: "" };
  if (plan.kind === "folder") {
    const { name, id } = plan.machine;
    const shared = besides(child, { machineId: id, root: plan.measured.root });
    const beside = !shared.length ? "" : ` ${shared.includes(parent.id) ? (shared.length > 1 ? "You and other chats work" : "You work") : shared.length > 1 ? "Other chats work" : "Another chat works"} in this folder too, on the same files and the same branch.`;
    const { root } = beginInFolder(child, id, plan.measured, { carried: beside && "Another chat works in this folder too, on the same files and the same branch: change nothing it is changing." });
    return { hint: `It works on "${name}" in ${root}. Nothing was copied, what it changes is changed there at once, and nothing of it comes back by itself.${beside}${beside && " Tell each what it may change."}` };
  }
  const { branch, left } = await codeInto(plan.from, child);
  const missing = `${left.length ? `; not in it: ${left.map((x) => `${x.repo || "the project folder"} (${x.reason})`).join(", ")}` : ""}${stayedOf(plan.came)}`;
  if (plan.kind === "onward") return { hint: `It begins on "${plan.machine.name}" as soon as its copy stands there, with your commits and open changes as they are now${missing}. Its work comes to the server as branches, which its report names, and not into your folder.` };
  depositHint(child.id, instanceSwitchHint(child.instance, { by: "parent", carried: `Your folder has the commits and open changes of that chat as they were then${missing}. Installed packages, ignored files and what runs there are not here, and paths of its machine mean nothing here.` }), { source: "instance-switch" });
  return { branch, hint: `It works on the server in a folder of its own, on the branch ${branch}, with your commits and open changes as they are now${missing}. Its work stays on that branch in the repositories on the server and does not come into your folder.` };
}

export function begins(plan, parent, child) {
  if (plan.kind === "copy") beginOnMachine(child, plan.machine.id, { from: parent.id, by: "parent" });
  else if (plan.kind === "onward") beginOnMachine(child, plan.machine.id, { by: "parent" }); // from the folder it has here
}
