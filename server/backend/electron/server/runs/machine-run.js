// What a turn on a connected machine needs from the domain machines/ — a leaf with a seam, so runs/ does not import it (server.js sets it):
//   prepare(spec, o)     the files, the environment and the process names of a run there; `spec.instance.run` carries them (machines/run.js)
//   prepareAgent(spec, o)   the same for a turn of an agent beside it (machines/agent.js); `spec.release(sessionId)` is called when that is over
//   tools(inst, servers, { goesOn }) of the MCP servers of a chat those a run there can have → { servers, missing (for the system prompt), access (for
//                        writeMcpConfig) } (machines/tools.js)
//   openFolder(chat, inst)   its folder there, asked before the prompt is written → { attachments, outputs, missing, way, prompt } (machines/belongings.js)
//   folderAgain(chat, inst)  the same without asking, for a process a new server found again
//   elsewhere(chatId, machineId)   before a turn at another place: null, or the wait for what is on its way home → the machines whose rest is lost
//   outputRoots(chatId)  where its outputs lie on its machines
//   accountHere(machineId, provider)   the account of this server that is also signed in there, or "" (machines/gate.js; asked by place-account.js)
//   hosts(inst, hosts)   of the providers and models a subagent can have (agentHosts) those that can work there (machines/run.js)
//   name(chatId)         the name of the machine a chat works on, or "" · sender(from, target)   why the one may not write to the other, or ""
//   turnsOn(machineId)   the chats whose turn works there (machines/adopt.js)
//   hold(row)            a turn that ran there when the last server run ended: waits for its machine and goes on in its process
//                        (machines/adopt.js) — true: the resumption (resume.js) leaves the row alone
//   holdAll() · holdNone()   the same turns from the start of the server until the resumption decides about each of them: their chats count
//                        as running, so nobody starts a second turn beside a process that still works
//   stopHeld(chatId, by) such a waiting turn is stopped: closed at once, its process ends when the machine is back → was there one?
//   stopped(chatId)      a person or the chat above it stopped the chat: a move its agent asked for ends with that → was there one? (machines/place.js turnStopped)
//   away()               the turns nobody can reach now: [{ chatId, machineId, machine, since }]
//   runNow(chatId)       the event `machine_run` as it stands now, for whoever opens the chat, or null (machines/routes.js)
//   work(chatId)         { coming, machine, names } of the work of a chat in a copy of its project there, or null (machines/copies.js workOf)
// and the runs of now, by chat: `active-turn.js` asks here where a new turn of a running process begins.
import { T } from "../i18n.js";

let seam = null;
export function setMachineRuns(n) { seam = n; }

export const runsThere = new Map(); // chatId → the run (machines/run.js)

/** The call `id` of an MCP server waits for a person in the turn of this chat → what to call when that is decided (toolchain/airlock-routes.js). */
export const asksThere = (chatId, server, id) => runsThere.get(chatId)?.asks(server, id) || (() => {});

export const prepareOnMachine = (spec, o) => seam.prepare(spec, o);
export const prepareAgentOnMachine = (spec, o) => seam.prepareAgent(spec, o);
export const toolsOnMachine = (inst, servers, o) => seam.tools(inst, servers, o);
export const openFolderThere = (chat, inst, { goesOn = false } = {}) => (goesOn ? seam.folderAgain : seam.openFolder)(chat, inst);
export const leavesMachine = (chatId, machineId) => seam?.elsewhere(chatId, machineId) || null;
export const outputRootsThere = (chatId) => seam?.outputRoots(chatId) || [];
export const accountHere = (machineId, provider) => seam?.accountHere(machineId, provider) || "";
export const hostsAt = (inst, hosts) => (inst?.kind === "machine" && seam ? seam.hosts(inst, hosts) : hosts);
export const machineNameOf = (chatId) => (chatId && seam?.name(chatId)) || "";
export const senderRefusal = (from, target) => seam?.sender(from, target) || "";
export const heldForMachine = (row) => Boolean(row.machineKey && seam?.hold(row));
export const holdMachineTurns = () => seam?.holdAll();
export const letMachineTurnsGo = () => seam?.holdNone();
export const stopHeld = (chatId, by) => Boolean(seam?.stopHeld(chatId, by));
export const moveStopped = (chatId) => Boolean(seam?.stopped(chatId));
export const machineTurnsAway = () => seam?.away() || [];
export const machineRunNow = (chatId) => seam?.runNow(chatId) || null;
export const workOnMachine = (chatId) => seam?.work(chatId) || null;
/** The sentence for a turn whose folder on the machine is no longer the place of its chat: it never goes on anywhere else. */
export const placeGone = () => T("This turn worked in a folder of a connected machine that no longer belongs to this chat. It has ended; what it wrote stays.");
