// Where a child chat begins that an agent starts (chats/child-chats.js, fields `machine` and `folder` of cbase_child_chat). move.js has what holds for every
// place an agent names; here is what a CHILD needs beyond it: the code of the chat that starts it, or the word of the person for a folder of theirs.
//
//   placeOfChild(parent, { machine, folder, worktree }, provider, { starter })   → the plan, or null: where its parent works. Throws every no that is known before anybody waits
//   prepared(plan, parent, child, { still, signal })   what takes time, before there is a child: the card, the fetch and the folder here. `child`: the fields of its
//                                  row. `still()` throws when nobody wants it any more. Throws, and nothing is left behind
//   placeStands(plan)              may it begin on the machine of the plan now? Throws; asked in the tick in which the child is created
//   settles(plan, parent, child)   in that tick: the new chat gets its folder → { branch?, hint }
//   begins(plan, parent, child)    a copy is made for it; before its first message, which then waits for it (gate.js)
//
// THE PLAN  `{ kind, instance, scope, machine?, from?, folder? }`; `instance`: the one on this server the child is created in; `scope`: the `parent` it was made for, whose
// project says which machines are allowed. For a child in another project that is no chat but its place there (chats/child-chats.js `base`): there is no code to carry.
//   "copy"     its parent works on this server: a copy made from that one's folder (copies.js `about.from`)
//   "folder"   an existing folder of the person on `machine`. Nothing is copied, nothing comes back, and they are asked every time, on a card in the chat of the parent
//   "server"   its parent works in a copy on a machine (`from`): what stands there now is fetched, with the open changes, and the child gets a folder of its own
//              here with it (home.js `given`)
//   "onward"   the same, and from that folder a copy on another machine: nothing goes from one machine to the other but over this server
// `asks`: the machine is allowed for the project of the child, and not for that of the chat that starts it (`starter`). Naming a project must not open to an agent what the person
// has not opened to it, so they are asked, every time, like about a folder; a folder asks anyway, and its card says so too.
// A parent in a folder of the person has nothing cbase may carry away: no fetch ever reads there. Its child shares the folder, or names one.
//
// NO CHILD WITHOUT A PLACE. Whoever says no, a deadline, a folder that is not there, a machine that is away, a parent that was stopped: an error for the parent,
// before the child exists. A copy is the one that may fail later; then the child stands there without having begun, and says so (gate.js, chats/child-reports.js).
// WHAT WAS SAID YES TO is a machine and a real path: the machine is held by its id, for names change, and the path is compared (folders.js).
// WHAT THE CHILD IS TOLD of its code is what the fetch has seen. A merge in the middle is no state to begin from: git could not say there what is whose.
import { depositHint } from "../runs/hints.js";
import { machineCopyOf, machineNameOfChat } from "../runs/instance.js";
import { instanceSwitchHint } from "../runs/instance-switch.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { treeStands } from "../workflows/half-tree.js";
import { CodeError } from "./code-way.js";
import { codeInto } from "./copies.js";
import { folderApproved, folderChosen } from "./folders.js";
import { SERVER, askForFolder, askForMachine, beginOnMachine, machineOfChild, machineStays } from "./move.js";
import { allowed, backOnServer, beginInFolder, scopeOf, stayedOf } from "./place.js";

const no = (status, code, text) => Object.assign(new Error(text), { status, code });
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function placeOfChild(parent, wish, provider, { starter = parent } = {}) {
  const plan = await placeOf(parent, wish, provider);
  if (plan?.machine && allowed(plan.machine, scopeOf({ chat: starter })) !== "yes") plan.asks = store.getProject(parent.projectId)?.name || "";
  return plan;
}
async function placeOf(parent, { machine: name = "", folder = "", worktree = false }, provider) {
  for (const [field, value] of Object.entries({ machine: name, folder })) if (typeof value !== "string") throw no(400, undefined, `${field} must be text`);
  if (!name.trim() && !folder.trim()) return null;
  const at = store.getMachineCopy(machineCopyOf(machineNameOfChat(parent.id))), its = at ? store.getMachine(at.machineId)?.name || "?" : "";
  const instance = at ? backOnServer(parent, at) : parent.instance || null;
  const server = same(name, SERVER);
  if (folder.trim()) {
    if (server) throw no(400, "FOLDER_INVALID", "Only a place on a machine has a `folder`.");
    if (worktree) throw no(400, undefined, "folder and worktree exclude each other: the child works in the folder itself.");
    const machine = machineOfChild(parent, name.trim() || its, provider);
    const real = await folderChosen(machine, folder.trim(), scopeOf({ chat: parent })).catch((e) => {
      if (e?.ours && store.getChat(parent.id)) e.message += " A child without `machine` and `folder` works in your own folder; the work of another chat comes to you from that chat (cbase_agent_send).";
      throw e;
    });
    return { kind: "folder", instance, scope: parent, machine, provider, folder: real };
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
  return { kind: server ? "server" : at ? "onward" : "copy", instance, scope: parent, machine, provider, from: at?.id };
}

/** Does the plan need `prepared`? The call stands open meanwhile. */
export const takesTime = (plan) => Boolean(plan) && (plan.kind !== "copy" || plan.asks !== undefined);

const placeOfRepo = (repo) => (repo ? ` (${repo})` : "");
const ENDS = { merge: "`git merge --abort`", rebase: "`git rebase --abort`", "cherry-pick": "`git cherry-pick --abort`", revert: "`git revert --abort`" };
function whole({ notes }) {
  const open = notes.filter((n) => n.kind === "unfinished");
  if (!open.length) return;
  const what = open.map(({ repo, reason }) => (reason === "conflict" ? `files stand in conflict${placeOfRepo(repo)}: resolve them and stage them with \`git add\`` : `a ${reason} is not finished${placeOfRepo(repo)}: finish it, or take it back${ENDS[reason] ? ` with ${ENDS[reason]}` : ""}`));
  throw new CodeError("CODE_UNFINISHED", `In your folder ${what.join("; ")}. Then start the child chat again. None was started.`);
}

export async function prepared(plan, parent, child, { still, signal }) {
  if (plan.kind === "folder") {
    await askForFolder(parent, plan.machine, plan.folder, signal, { child: child.title, project: plan.asks });
    still();
    plan.measured = await folderApproved(plan.machine.id, plan.folder);
    return;
  }
  if (plan.asks !== undefined) {
    await askForMachine(parent, plan.machine, signal, { child: child.title, project: plan.asks });
    if (plan.kind === "copy") return;
  }
  plan.home = await codeInto(plan.from, child, { signal, still: (came) => { still(); if (plan.machine) placeStands(plan); if (came) whole(came); } });
}
export function placeStands(plan) { if (plan.machine) plan.machine = machineStays(plan.scope, plan.machine.id, plan.provider); }

const other = (chat, id) => id !== chat.id && !store.getChat(id)?.archivedAt;
/** The chats beside this one that work in the same folder of a machine, whatever row names it. */
const besides = (chat, { machineId, root }) => store.listMachineCopies({ machineId }).filter((c) => c.state === "ready" && c.root === root).flatMap((c) => store.chatsInMachineCopy(c.id)).filter((id) => other(chat, id));

/** What of the folder of its parent (`its`, in words) the child does not have, or has otherwise, as the end of a sentence. */
function differs({ came, left }, its) {
  const of = (kind) => came.notes.filter((n) => n.kind === kind).map((n) => n.repo || "the project folder");
  const made = of("new-repo"), gone = of("gone"), missing = of("missing"), said = new Set([...made, ...gone, ...missing]);
  const others = left.map((x) => [x.repo || "the project folder", x.reason]).filter(([repo]) => !said.has(repo)).map(([repo, reason]) => `${repo} (${reason})`);
  return [
    made.length && `not in it, for the project on the server has no such repository: ${made.join(", ")}`,
    gone.length && `not in it, for the repository is no longer in the project on the server: ${gone.join(", ")}`,
    missing.length && `no longer in ${its}, but in it as it was fetched last: ${missing.join(", ")}`,
    others.length && `not in it: ${others.join(", ")}`,
  ].filter(Boolean).map((x) => `; ${x}`).join("") + stayedOf(came);
}

export function settles(plan, parent, child) {
  if (plan.kind === "copy") return { hint: "" };
  if (plan.kind === "folder") {
    const { name, id } = plan.machine;
    const shared = besides(child, { machineId: id, root: plan.measured.root });
    const beside = !shared.length ? "" : ` ${shared.includes(parent.id) ? (shared.length > 1 ? "You and other chats work" : "You work") : shared.length > 1 ? "Other chats work" : "Another chat works"} in this folder too, on the same files and the same branch.`;
    const { root } = beginInFolder(child, id, plan.measured, { carried: beside && "Another chat works in this folder too, on the same files and the same branch: change nothing it is changing." });
    return { hint: `It works on "${name}" in ${root}. Nothing was copied, what it changes is changed there at once, and nothing of it comes back by itself.${beside}${beside && " Tell each what it may change."}` };
  }
  treeStands(child.id);
  const { branch } = plan.home, now = `with your commits and open changes as they are now${differs(plan.home, "your folder")}`;
  if (plan.kind === "onward") {
    return { hint: `It begins on "${plan.machine.name}" as soon as its copy stands there, ${now}. Its work comes to the server as branches, which its report names, and not into your folder.` };
  }
  depositHint(child.id, instanceSwitchHint(child.instance, { by: "parent", carried: `Your folder has the commits and open changes of that chat as they were then${differs(plan.home, "the folder of that chat")}. Installed packages, ignored files and what runs there are not here, and paths of its machine mean nothing here.` }), { source: "instance-switch" });
  return { branch, hint: `It works on the server in a folder of its own, on the branch ${branch}, ${now}. Its work stays on that branch in the repositories on the server and does not come into your folder.` };
}

export function begins(plan, parent, child) {
  if (plan.kind === "copy") beginOnMachine(child, plan.machine.id, { ...(plan.scope.id === parent.id ? { from: parent.id } : {}), by: "parent" });
  else if (plan.kind === "onward") {
    // From the folder it has here; what of its parent is not in that one it hears with its first turn too.
    const missing = differs(plan.home, "the folder of that chat");
    if (missing) depositHint(child.id, `Your folder was made from that of the chat that started you, with its commits and open changes as they were then${missing}.`, { source: "child-place" });
    beginOnMachine(child, plan.machine.id, { by: "parent" });
  }
}
