// A folder a person chose on a connected machine, as the place of a chat, and the folders to choose from. The machine names the real path and
// measures its case rule.
//
// THE PLACE SOMEBODY SAID YES TO IS THE PLACE THAT IS USED. What is asked about is a real path (`folderChosen`). Until the word is there a link may have
// taken its place, so the machine is asked once more, and only the same path counts (`folderApproved`). Whoever binds a chat to it does so in the same
// tick (`folderRow` waits for nothing): between the answer of the machine and the binding nothing can change here.
// NEVER ONE OF CBASE'S OWN: what lies below the copies goes to the trash with its copy, and the folder of the service holds its key and its sign-ins.
import { chatInstanceSet } from "../runs/instance-switch.js";
import { machineCopyOf, machineInstanceName } from "../runs/instance.js";
import { commandRun } from "../runtime/git-run.js";
import { T } from "../i18n.js";
import { pathOf, relIn } from "../runtime/machine-paths.js";
import * as store from "../store.js";
import { machineRoots, operate } from "./channel.js";

export const FOLDERS_MAX = 500;
const invalid = (text) => Object.assign(new Error(text), { status: 400, code: "FOLDER_INVALID" });

/** What the machine says of a folder: its real path, its case rule, and of a worktree the folder of its repository. */
const folderMeasured = (machineId, folder) => operate(machineId, "place", { folder }).catch((e) => {
  throw ["NOT_FOUND", "OP_BAD"].includes(e?.code) ? invalid(T`There is no such folder on ${store.getMachine(machineId)?.name || machineId}: ${folder}`) : e;
});
/** Is `target` the folder `root` of this machine or inside it? Upper and lower case are one only where its disk was measured to take them so: elsewhere
 *  ~/Cbase may be a folder of the person beside ~/cbase. */
export function insideThere(machineId, root, target, caseSensitive = null) {
  const { paths } = store.getMachine(machineId), fold = caseSensitive === false ? (s) => s.normalize("NFC").toLowerCase() : (s) => s;
  return relIn({ kind: "machine", paths }, fold(root), fold(target)) !== null;
}
function notOurs(machineId, { root, caseSensitive = null }) {
  const { copies, chats } = machineRoots(machineId), { name, paths } = store.getMachine(machineId);
  const ours = [copies, pathOf({ kind: "machine", paths }).dirname(chats)];
  if (ours.some((r) => insideThere(machineId, r, root, caseSensitive))) throw Object.assign(invalid(T`${root} belongs to cbase on ${name}: its copies and its own data lie there, and a copy is removed with all that is in it. Choose another folder.`), { ours: true });
}
/** The real path of `folder`, if a chat may work there at all; before anybody is asked about it. `scope` as in `foldersOf`. */
export async function folderChosen(machine, folder, scope) {
  const { path } = await foldersOf(machine, folder, scope);
  notOurs(machine.id, { root: path });
  return path;
}
/** The folder at `path` as it is now, if it still is this one → for `folderRow`, to be used at once */
export async function folderApproved(machineId, path) {
  const there = await folderMeasured(machineId, path);
  if (there.root !== path) throw invalid(T`The folder on ${store.getMachine(machineId)?.name || machineId} is not the same any more: ${path} now leads to ${there.root}. Choose it again.`);
  notOurs(machineId, there);
  return there;
}
/** The row of a measured folder for this chat's project: the one the chat stands in, one that is there, or a new one. Waits for nothing. `about.main`: it is a
 *  worktree, and this the folder of its repository (machine/files.js). It keeps where on the server the chat came from (`fromInstance`), also from one
 *  folder to the next: that is where it goes back to. */
export function folderRow(chat, machineId, { root, caseSensitive, main }) {
  const fields = { machineId, workspaceId: chat.workspaceId, projectId: chat.projectId || null, kind: "folder", root };
  const now = store.getChat(chat.id)?.instance || "";
  const present = store.getMachineCopy(machineCopyOf(now));
  const fromInstance = present ? present.fromInstance : now.startsWith("copy-") ? now : null;
  const fits = (c) => c?.state === "ready" && c.fromInstance === fromInstance && Object.entries(fields).every(([k, v]) => c[k] === v);
  const there = [present, ...store.listMachineCopies({ machineId })].find(fits);
  if (!there) return store.createMachineCopy({ ...fields, chatId: chat.id, caseSensitive, fromInstance, state: "ready", about: main ? { main } : {} });
  return there.about.main === main ? there : store.changeMachineCopy(there.id, { about: { ...there.about, main } });
}

/** Binds `chat` to `folder`: its next turn works there. Without any question; whoever may choose is asked in place.js. → the row */
export async function openFolder(chat, machineId, folder, { separator = true } = {}) {
  const copy = folderRow(chat, machineId, await folderMeasured(machineId, folder));
  chatInstanceSet(chat.id, machineInstanceName(copy.id), { separator, ofHuman: true });
  return copy;
}

// Runs there. Only folders, a link to one counts; what may not be read is empty, what does not exist is an error. `path` is the real folder, spelled as
// its disk spells it: where upper and lower case or two forms of an accent are the same, a person may have typed the other. What the system
// makes of a name beyond that (the address behind a network drive) is not taken.
const LIST = `const fs = require("fs"), os = require("os"), path = require("path");
const [wish, max] = process.argv.slice(-2);
let here = wish ? path.resolve(wish) : os.homedir();
const fold = (s) => s.normalize("NFC").toLowerCase();
const isFolder = (e) => { if (e.isDirectory()) return true; if (!e.isSymbolicLink()) return false; try { return fs.statSync(path.join(here, e.name)).isDirectory(); } catch { return false; } };
let answer;
try {
  if (wish && !path.isAbsolute(wish)) throw Object.assign(new Error(), { code: "RELATIVE" });
  here = fs.realpathSync(here);
  const disk = fs.realpathSync.native(here);
  if (fold(disk) === fold(here)) here = disk;
  const names = fs.readdirSync(here, { withFileTypes: true }).filter(isFolder).map((e) => e.name).sort((a, b) => a.localeCompare(b));
  const parent = path.dirname(here);
  answer = { path: here, parent: parent === here ? null : parent, folders: names.slice(0, Number(max)).map((name) => ({ name, path: path.join(here, name) })), more: names.length > Number(max) };
} catch (e) { answer = { error: e.code || "FAILED" }; }
process.stdout.write(JSON.stringify(answer));`;

/** The folders below `folder` (empty: the home of the person there) → { path, parent, folders:[{ name, path }], more }. `scope`: for whom. */
export async function foldersOf(machine, folder, { projectId, workspaceId }) {
  const { tmp } = machineRoots(machine.id);
  // No place of a chat yet: the seam gets what it needs to reach the machine, and the scope the machine checks.
  const inst = { kind: "machine", machineId: machine.id, copyId: "", workspaceId, projectId, instance: "", identifier: "", root: tmp, paths: machine.paths, caseSensitive: true };
  const r = await commandRun(inst, tmp, process.execPath, ["-e", LIST, "--", folder, String(FOLDERS_MAX)]);
  const answer = JSON.parse(String(r.stdout ?? r));
  if (answer.error) throw invalid(answer.error === "EACCES" || answer.error === "EPERM" ? T`${machine.name} does not let cbase read this folder: ${folder}` : T`There is no such folder on ${machine.name}: ${folder}`);
  return answer;
}
