// What a workspace has on the connected machines, for the question before its deletion and for the deletion itself (../workspaces/erase.js). Reads only.
// Deleting a workspace deletes nothing on a machine: with the rows cbase only forgets the folders there, so they are named, before and after. The copies cbase
// made go to the trash there if the person wants that (trash.js).
//
//   machinesOfWorkspace(ws)  → [{ id, name, connected, allowed, folders }], only machines that have something of it
//     allowed   the workspace or one of its projects is wished for or allowed there; the gateway takes that away with the workspace (workspace-gone.js)
//     folders   [{ id, root, kind, projectId, projectName, chats:[title], state, unfetched, data }]
//       root       as the machine calls it; of a copy that is still being made the place where a part of it may lie, null while nobody can say
//       kind       "copy" (cbase made it) | "folder" (the person's own)
//       unfetched  is work in it that is not on this server? null: nobody knows, nothing is ever fetched from a folder of the person
//       data       its databases and volumes in the Docker of the machine, by name: nothing of cbase knows them any more once its rows are gone
//   rootOf(copy)             the same place for one of them
//   workThere(chatId)        → { name, connected } of the machine its turn works on, or on which its next one would, or null
//   stopsThere(ws)           → [{ chatId, reason, text }], what the deletion ends there or on the way there, beside the background work of the chats
//
// Guard: server/backend/test/machine-workspace.test.js.
import { T } from "../i18n.js";
import { machineCopyOf } from "../runs/instance.js";
import { absIn } from "../runtime/machine-paths.js";
import * as store from "../store.js";
import { countTerminalsThere } from "../terminal.js";
import { turnsOn } from "./adopt.js";
import { machineOnline, machineRoots } from "./channel.js";
import { folderOf } from "./copies.js";

const copiesIn = (wid) => store.listMachineCopies().filter((c) => c.workspaceId === wid && c.state !== "error"); // one that failed was cleared away there
const titleOf = (chatId) => store.getChat(chatId)?.title || "";
const nameOf = (machineId) => store.getMachine(machineId)?.name || machineId;

/** The last fetch says itself what it had to leave there; what came as a file with the outputs of the chat is here. */
const LEFT_THERE = (n) => !n.file && n.kind !== "unfinished";
const unfetched = (c) => (c.kind !== "copy" ? null : c.dirty || (c.about.missed || []).some(LEFT_THERE));
export function rootOf(c) {
  if (c.state !== "building") return c.root;
  if (!c.about.names || !machineOnline(c.machineId)) return null;
  return absIn(store.getMachine(c.machineId), machineRoots(c.machineId).copies, folderOf(c));
}

export function machinesOfWorkspace(ws) {
  const projects = new Map((ws.projects || []).map((p) => [String(p.id), p.name])), copies = copiesIn(ws.id);
  return store.listMachines().map((m) => ({
    id: m.id, name: m.name, connected: machineOnline(m.id),
    allowed: m.grants.some((g) => (g.kind === "workspace" ? g.ref === ws.id : projects.has(g.ref))),
    folders: copies.filter((c) => c.machineId === m.id).map((c) => ({
      id: c.id, root: rootOf(c), kind: c.kind, projectId: c.projectId, projectName: projects.get(String(c.projectId)) ?? null, state: c.state,
      chats: store.chatsInMachineCopy(c.id).map(titleOf), unfetched: unfetched(c), data: store.machineDatabases(c.id),
    })),
  })).filter((m) => m.allowed || m.folders.length);
}

export function workThere(chatId) {
  const place = store.getMachineCopy(machineCopyOf(store.chatInstance(chatId) || ""));
  const m = store.listMachines().find((x) => turnsOn(x.id).includes(chatId)) || store.getMachine(place?.machineId);
  return m ? { name: m.name, connected: machineOnline(m.id) } : null;
}

export function stopsThere(ws) {
  const terminals = store.chatIdsInWorkspace(ws.id).map((chatId) => [chatId, countTerminalsThere(`chat:${chatId}`)]).filter(([, n]) => n > 0)
    .map(([chatId, n]) => ({ chatId, reason: "terminalThere", text: n === 1 ? T("A terminal is open") : T`${n} terminals are open` }));
  const moves = copiesIn(ws.id).filter((c) => c.state === "building").map((c) => ({ chatId: c.chatId, reason: "machineCopy", text: T`Its move to ${nameOf(c.machineId)} is under way` }));
  return [...terminals, ...moves];
}
