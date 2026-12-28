// The routes of the connected machines, for the interface; but for that of the tool none is open to a project container (projectbox/fence-table.js).
//
//   PUT    /api/machines/known            only the gateway: { machines:[…] } as it knows them, always the whole list (server/gateway)
//   GET    /api/machines?chatId=|projectId=|workspaceId=   { machines:[{ id, name, platform, can, connected, lastSeenAt, stopped, allowed, slots, checks, isDefault }] };
//                                         `allowed` "yes" | "no" | "unconfirmed" for this chat, project or workspace, null without one
//   DELETE /api/machines/:id              forgets one that is gone; its chats work on the server again
//   GET    /api/machines/:id/folders?path=&chatId=|projectId=|workspaceId=   { path, parent, folders:[{ name, path }], more }; `workspaceId`: for a chat that is not
//                                         made yet and has no project; only a permission for the whole workspace opens it
//   POST   /api/machines/:id/checks       { checks }: measured now
//   POST   /api/machines/:id/signin       { provider: "claude" | "codex", remote? } → 201 { terminal: { id, shell, available: true } }: the CLI there signs in, in a
//                                         terminal like any other (/api/terminal/:id). `remote`: nobody sits at the machine; Codex then shows a code to
//                                         enter anywhere. The machine measures again when it ends, and the event says so
//   POST   /api/machines/:id/setup        { what: "claude" | "codex" | "lsp" } → 202: sets it up there; `setup` of the list and of the event tells the rest
//   DELETE /api/machines/:id/setup        ends it there; nothing of it stays (setup.js)
//   GET    /api/machines/copies?machineId=    { copies:[{ id, machineId, kind, projectId, workspaceId, root, state, chats:[{ id, title }], chatId, size, dirty, trust, step, notes, missed, branches, begins, machineName, home,
//                                         error, fetchedAt, createdAt, data }] }; `trust`: "yes" | "no" | null, may what lies in it run there; `data`: the names of its databases and volumes in the Docker there; `size` only with `machineId`, null: not a copy, or its machine is away; `dirty`: it holds work that is not here yet;
//                                         `begins`: its chat has not begun and is to begin in it, `machineName`: also of a machine that is gone, `home`: the branch of the folder of its own its chat
//                                         works in on this server since it came back, null: none; `step`, `branches`: copies.js; `notes`: what did not go along (code-out.js); `missed`: what did not come with
//                                         the last fetch (code-back.js), a new repository with the `file` in the outputs of the chat it came as
//   POST   /api/machines/copies/:id/bring { as: "commit"|"open", repo? } → { repos:[{ repo, state:"done"|"nothing"|"conflict"|"blocked", paths, files?, commit?, reason?, text? }] }
//   POST   /api/chats/:id/machine/trust   { folder, answer: "yes" | "no" | null }: may what lies in the folder this chat works in run there (language.js)? `folder` is the
//                                         one the person was shown; null takes the answer back → { trust }, as of a copy
//   DELETE /api/machines/copies/:id/trust  takes the answer back
//   DELETE /api/machines/copies/:id       { force? }: 409 COPY_IN_USE · NOT_FETCHED { left:[{ kind, name }] } · COPY_LEFT { left }; a folder of the person is only forgotten
//   GET    /api/projects/:id/machine-files   { files:[{ path, size, secret, chosen }], more, large:[{ path, size }], asked }: the files outside Git, for the dialog before the first copy
//   POST   /api/machines/copies/:id/fetch · /api/chats/:id/machine/fetch   { branches:[{ repo, branch, commits, open, aside, state }], news, notes, fetchedAt }: by the
//                                         copy, whoever works in it or nobody; by the chat, the one it works in or worked in last
//   GET·PUT /api/projects/:id/machine     { defaultMachine?, extraFiles?, whenAway?: "wait"|"server", awayMinutes?, backMinutes? }: what a chat that goes into a copy begins with, and how long
//                                         a machine is waited for (null: as this server is set)
//   GET    /api/chats/:id/machine/away    { away: null | { copyId, machine:{ id, name, connected }, whenAway:"wait"|"server", awayMinutes, backMinutes, onServerSince, goingBack, goesAt, paused } }: what happens
//                                         when the machine of its copy is away (away.js); null: it works in no copy. `onServerSince`: it is here for that reason;
//                                         `goesAt`: a turn waits, and then the chat goes on here; `paused`: it went too often and goes back only when its machine is chosen
//   PUT    /api/chats/:id/machine/away    { whenAway } → the same; it holds for every chat in that copy
//   POST   /api/chats/:id/place           place.js
//   GET    /api/chats/:id/machine/services   { machine:{ id, name }|null, instance, services:[{ id, name, kind, port, startCommand, …state }] }: the services of its project in the
//                                         folder it works in (services.js statusThere)
//   GET    /api/chats/:id/machine/data    { waits, running, error, services:[{ id, name, copies:"dump"|"none", bytes, roles:[name], there }] }; 404: no start waits for an answer about data
//   POST   /api/chats/:id/machine/data    { services:[{ id, way:"copy"|"empty", replace? }], cancel? } → 202, `cancel` also while it runs · { ask: <service> } → 202: the same question about data that is there already; data.js
//   POST   /api/projects/:id/services/:sid/{start,stop} · GET …/log   with `?instance=<project>/machine-<copy>`: here instead of in a container (services.js). A start by an
//                                         agent names its `chatId`. 202 { mode, pid:null, key } or { …, waits:"data" }; 409 with `code` and `missing`, `outside`, `port`, `program`, `by`
//   POST   /api/chats/:id/agent-machine   move.js: the route of the tool cbase_machine, the only one an agent may call
//
// EVENT `{ type: "machine", id, connected, stopped, can, slots, setup }` to everybody when one comes, goes or changes.
// EVENT `{ type: "machine_away", chats }` to everybody when what `machine/away` says of these chats has changed.
// EVENT `{ type: "machine_services", chatId }` when a service in the folder of this chat begins, listens or ends.
// EVENT `{ type: "machine_data", chatId }` to everybody when the question about the data in the folder of this chat comes, changes or goes.
// EVENT `{ type: "machine_run", chatId, reachable, waits, since }` to a chat whose turn works on it, when it goes or comes back, and to whoever begins to listen
// to a chat that works on one (`machineRunNow`): `waits`, if the turn stands meanwhile (one of Claude or Codex works on there).
import { T } from "../i18n.js";
import { endChatTerminals } from "../projectbox/idle.js";
import { identifierParts } from "../projectbox/network-targets.js";
import { branchNow, ownTree } from "../runs/own-worktree.js";
import { providerForChat } from "../providers/index.js";
import { machineCopyOf, machineNameOfChat } from "../runs/instance.js";
import { chatInstanceSet } from "../runs/instance-switch.js";
import { NEXT, readBody, readBodyOrEmpty, send } from "../runtime/http.js";
import { broadcast, sse } from "../runtime/sse.js";
import * as store from "../store.js";
import { createTerminal } from "../terminal.js";
import { halted, turnsAway, turnsOn } from "./adopt.js";
import { awayChoiceOf, awayKnown, awayOf, setWhenAway } from "./away.js";
import { MACHINE_ID, disconnect, machineOnline, machineRoots, noted, onArrival, onChange, onDeparture, operate, refusalOf } from "./channel.js";
import { branchesOf, bringCode, fetchCode, leavingOf, machineFiles, machineIsBack, makingLost, onSettled, removeCopy, sizeOfCopy, stepOf } from "./copies.js";
import { askAgain, chooseData, dataOf } from "./data.js";
import { foldersOf } from "./folders.js";
import { holdersOf, machineWoken, placeSettled } from "./gate.js";
import { agentMachineRoute } from "./move.js";
import { allowed, backOnServer, changePlace, refusalAt, scopeOf, tellAgent, wishOf } from "./place.js";
import { languageNews } from "./language.js";
import { thinksThere } from "./run.js";
import { logThere, servicesIn, startThere, stopThere } from "./services.js";
import { SET_UP, cancelSetUp, dropSetUp, setSetupTeller, setUp, setupOf } from "./setup.js";

const fail = (status, code, text, more = {}) => Object.assign(new Error(text), { status, code, ...more });
const slotsOf = (m) => ({ used: holdersOf(m.id).length, max: m.maxChats });

const SIGN_IN = { claude: () => ["auth", "login"], codex: (remote) => (remote ? ["login", "--device-auth"] : ["login"]) };
/** In no folder of a chat: the machine puts it into its own, and lets it run before anything is allowed there (machine/permissions.js). */
function signIn(machine, { provider, remote }) {
  const inst = { kind: "machine", machineId: machine.id, copyId: null, workspaceId: "-", projectId: null, identifier: null, root: machineRoots(machine.id).chats, paths: machine.paths };
  const { id, shell } = createTerminal({ command: provider, args: SIGN_IN[provider](remote === true), cwd: inst.root, env: {}, tag: `machine:${machine.id}`, instance: inst });
  return { terminal: { id, shell, available: true } }; // as the sign-ins of this server answer (account/routes.js): the consoles of web and iOS read it
}

function tell(id) {
  const m = store.getMachine(id);
  broadcast({ type: "machine", id, connected: Boolean(m) && machineOnline(id), stopped: m?.state === "stopped", can: m?.can || [], ...(m ? { slots: slotsOf(m), setup: setupOf(id) } : {}) });
  languageNews(id);
}
setSetupTeller(tell);
const machineRun = (chatId, reachable, since) => ({ type: "machine_run", chatId, reachable, waits: !thinksThere(providerForChat(store.getChat(chatId))), since });
/** What a client that opens this chat has to know of its turn there, which was told before it listened; null: the chat works on no machine. */
export function machineRunNow(chatId) {
  const away = turnsAway().find((t) => t.chatId === chatId);
  return away ? machineRun(chatId, false, away.since) : machineNameOfChat(chatId) ? machineRun(chatId, true, 0) : null;
}
/** server.js: everybody learns of a machine that comes, goes or changes, also the turns that wait for it, and what waited for one goes on. → ends it */
export function announceMachines() {
  const run = (reachable) => (id) => {
    const since = store.getMachine(id)?.lastSeenAt || Date.now();
    for (const chatId of turnsOn(id)) sse(chatId, machineRun(chatId, reachable, since));
  };
  const offs = [onArrival(run(true)), onDeparture(run(false)), onArrival(tell), onDeparture(tell), onChange(tell), onArrival(machineIsBack), onArrival(machineWoken), onChange(machineWoken), onSettled(placeSettled)];
  return () => offs.forEach((off) => off());
}

// ── What the gateway says ─────────────────────────────────────────────────────────────────────────────────────────────────
const text = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim().slice(0, max) : "");
const grantOf = (g) => (g && ["workspace", "project"].includes(g.kind) && typeof g.grant === "string" && typeof g.ref === "string"
  ? { grant: g.grant, kind: g.kind, ref: g.ref, name: text(g.name, 120), confirmed: g.confirmed === true, approved: g.approved === true } : null);

export function known(list) {
  if (!Array.isArray(list) || list.some((m) => !m || !MACHINE_ID.test(m.id) || !["ok", "stopped", "removed"].includes(m.state) || !Array.isArray(m.grants ?? []))) {
    throw fail(400, "BODY", "not a list of machines");
  }
  for (const m of list) {
    const row = store.getMachine(m.id);
    if (m.state === "removed") { if (row) forget(m.id); continue; }
    const word = noted(m.id); // what the machine itself said on this connection is newer than what the gateway last heard of it
    const grants = (m.grants || []).map(grantOf).filter(Boolean).map((g) => (word ? { ...g, confirmed: word.has(g.grant) } : g));
    const maxChats = Number.isInteger(m.maxChats) && m.maxChats >= 1 && m.maxChats <= 8 ? m.maxChats : row?.maxChats ?? 2;
    store.saveMachine(m.id, {
      name: text(m.name, 40) || row?.name || m.id, state: m.state, grants, maxChats,
      ...(row ? {} : { platform: m.platform && typeof m.platform === "object" ? m.platform : {}, version: text(m.version, 40), lastSeenAt: Number(m.lastSeenAt) || 0 }),
    });
    if (m.state === "stopped") { halted(m.id); dropSetUp(m.id); }
    tell(m.id);
    awayKnown(m.id);
    machineWoken(m.id); // permissions and the number of places came with it
  }
}

/** The row goes, and everything that lay on it; its chats work on the server again, where they came from, and say so. An agent that waits to be woken at another
 *  place is woken where its chat is now. The folders there stay. */
function forget(id) {
  const name = store.getMachine(id)?.name || id;
  const after = [makingLost(id)];
  for (const copy of store.listMachineCopies({ machineId: id })) {
    for (const chatId of store.chatsInMachineCopy(copy.id)) {
      const { instance } = store.getChat(chatId);
      const back = backOnServer(store.getChat(chatId), copy);
      endChatTerminals(chatId, T("The chat changed its place."));
      chatInstanceSet(chatId, back, { ofHuman: true });
      const { agent, wake } = leavingOf(copy, chatId) || {};
      const carried = `"${name}" was removed from cbase, so nothing more comes from there. What was fetched before stands in the project as branches (machine/…); its paths mean nothing here.`;
      // The agent learns it too, with its next turn. The words of the place it had are those of a row that is about to go.
      after.push(tellAgent(chatId, back, { from: instance, wake: Boolean(agent && wake), by: "human", ...(copy.kind === "copy" ? { carried } : {}), later: true }));
    }
  }
  disconnect(id);
  dropSetUp(id);
  store.forgetMachine(id); // the turns that work there end with it (adopt.js `released`)
  for (const said of after) said();
  tell(id);
}

// ── The routes ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** For whom is asked → { projectId, workspaceId } or null: nobody named. */
function scopeAsked(url) {
  const chatId = url.searchParams.get("chatId");
  const projectId = url.searchParams.get("projectId");
  const workspaceId = url.searchParams.get("workspaceId");
  if (chatId) {
    const chat = store.getChat(chatId);
    if (!chat) throw fail(404, "NOT_FOUND", "chat not found");
    return scopeOf({ chat });
  }
  if (projectId) {
    const project = store.getProject(projectId);
    if (!project) throw fail(404, "NOT_FOUND", "project not found");
    return scopeOf({ project });
  }
  if (!workspaceId) return null;
  if (!store.getWorkspace(workspaceId)) throw fail(404, "NOT_FOUND", T("This workspace no longer exists."));
  return { projectId: null, workspaceId };
}
const machineOf = (id) => store.getMachine(id) || (() => { throw fail(404, "MACHINE_GONE", T("cbase does not know this machine any more.")); })();

function shown(m, scope) {
  const standard = scope?.projectId ? store.machineProject(scope.projectId).defaultMachine : null;
  return {
    id: m.id, name: m.name, platform: m.platform, can: m.can, connected: machineOnline(m.id), lastSeenAt: m.lastSeenAt, stopped: m.state === "stopped",
    allowed: scope ? allowed(m, scope) : null, slots: slotsOf(m), checks: m.checks, setup: setupOf(m.id), isDefault: standard === m.id,
  };
}
/** Its chat works on this server again, in a folder of its own (home.js) → its branch */
function homeShown({ chatId }) {
  const tree = chatId ? ownTree(store.getChat(chatId)) : null;
  return tree?.fromMachine && !tree.shared ? branchNow(tree) : null;
}
const copyShown = async (c, measured) => ({
  begins: c.about.begins === true, machineName: store.getMachine(c.machineId)?.name || c.about.gone || "", home: homeShown(c),
  chatId: c.chatId, dirty: c.dirty, error: c.error, step: stepOf(c.id), notes: c.about.notes || [], missed: c.about.missed || [], branches: branchesOf(c), size: measured ? await sizeOfCopy(c).catch(() => null) : null,
  id: c.id, machineId: c.machineId, kind: c.kind, trust: store.machineTrust(c), projectId: c.projectId, workspaceId: c.workspaceId, root: c.root, state: c.state, fetchedAt: c.fetchedAt, createdAt: c.createdAt, data: store.machineDatabases(c.id),
  chats: store.chatsInMachineCopy(c.id).map((id) => ({ id, title: store.getChat(id)?.title || "" })),
});

function trust(copy, said) {
  if (copy?.state !== "ready") throw fail(404, "UNKNOWN_INSTANCE", T("This folder on a machine is no longer known."));
  store.setMachineTrust(copy, said);
  tell(copy.machineId); // what may no longer run there ends, and the open editors ask again
  return { trust: store.machineTrust(copy) };
}

const PROJECT_FIELDS = ["defaultMachine", "extraFiles", "whenAway", "awayMinutes", "backMinutes"];
const projectShown = ({ projectId: _, whenAway, ...row }) => ({ ...row, whenAway: whenAway || "wait" });
function projectSettings(project, b) {
  const unknown = Object.keys(b).filter((k) => !PROJECT_FIELDS.includes(k));
  if (unknown.length) throw fail(400, "BODY", `unknown fields: ${unknown.join(", ")} (allowed: ${PROJECT_FIELDS.join(", ")})`);
  if (b.whenAway !== undefined && !["wait", "server"].includes(b.whenAway)) throw fail(400, "BODY", "`whenAway` is wait or server");
  for (const k of ["awayMinutes", "backMinutes"]) if (b[k] !== undefined && b[k] !== null && !(Number.isInteger(b[k]) && b[k] >= 1 && b[k] <= 1440)) throw fail(400, "BODY", `\`${k}\` is a number of minutes from 1 to 1440, or null`);
  const { defaultMachine, extraFiles } = b;
  if (defaultMachine) machineOf(defaultMachine);
  else if (defaultMachine !== undefined && defaultMachine !== null) throw fail(400, "BODY", T("`defaultMachine` is the id of a machine or null."));
  const inside = (f) => typeof f === "string" && f && f.length <= 1000 && !/^([\\/]|[A-Za-z]:)/.test(f) && !f.split(/[\\/]/).some((part) => part === ".." || part === "");
  if (extraFiles !== undefined && extraFiles !== null && !(Array.isArray(extraFiles) && extraFiles.length <= 1000 && extraFiles.every(inside))) throw fail(400, "BODY", T("`extraFiles` is a list of paths inside the project, or null."));
  return projectShown(store.saveMachineProject(project.id, b));
}

async function answer(ctx) {
  const { req, url, p, m } = ctx;
  let hit;
  if (p === "/api/machines/known" && m === "PUT") { known((await readBody(req))?.machines); return { ok: true }; }
  if (p === "/api/machines" && m === "GET") { const scope = scopeAsked(url); return { machines: store.listMachines().map((x) => shown(x, scope)) }; }
  if (p === "/api/machines/copies" && m === "GET") {
    const machineId = url.searchParams.get("machineId") || undefined;
    return { copies: await Promise.all(store.listMachineCopies({ machineId }).map((c) => copyShown(c, Boolean(machineId)))) };
  }
  if ((hit = /^\/api\/machines\/copies\/([a-z0-9]+)$/.exec(p)) && m === "DELETE") { await removeCopy(hit[1], { force: (await readBody(req))?.force === true }); return { ok: true }; }
  if ((hit = /^\/api\/machines\/copies\/([a-z0-9]+)\/trust$/.exec(p)) && m === "DELETE") return trust(store.getMachineCopy(hit[1]), null);
  if ((hit = /^\/api\/machines\/copies\/([a-z0-9]+)\/fetch$/.exec(p)) && m === "POST") return fetchCode(hit[1]);
  if ((hit = /^\/api\/machines\/copies\/([a-z0-9]+)\/bring$/.exec(p)) && m === "POST") {
    const { as, repo = null } = (await readBody(req)) || {};
    if (!["commit", "open"].includes(as) || (repo !== null && typeof repo !== "string")) throw fail(400, "BODY", T("`as` is \"commit\" or \"open\", `repo` the name of a repository of this copy."));
    return bringCode(hit[1], { as, repo });
  }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})$/.exec(p)) && m === "DELETE") {
    machineOf(hit[1]);
    if (machineOnline(hit[1])) throw fail(409, "MACHINE_CONNECTED", T("This machine is connected. Remove it in the settings of your machines."));
    forget(hit[1]);
    return { ok: true };
  }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})\/folders$/.exec(p)) && m === "GET") {
    const machine = machineOf(hit[1]);
    const scope = scopeAsked(url);
    if (!scope) throw fail(400, "BODY", T("The folders cannot be shown here: the app did not say for which chat, project or workspace. Type the path, or update the app."));
    const refusal = refusalAt(machine.id, scope);
    if (refusal) throw refusal;
    return foldersOf(machine, url.searchParams.get("path") || "", scope);
  }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})\/checks$/.exec(p)) && m === "POST") {
    machineOf(hit[1]);
    const { checks } = await operate(hit[1], "checks", {});
    store.saveMachine(hit[1], { checks });
    tell(hit[1]);
    return { checks };
  }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})\/signin$/.exec(p)) && m === "POST") {
    const machine = machineOf(hit[1]);
    const b = await readBody(req);
    if (!Object.hasOwn(SIGN_IN, b?.provider)) throw fail(400, "BODY", "`provider` is claude or codex");
    return [201, signIn(machine, b)]; // stopped or away: the start says so
  }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})\/setup$/.exec(p)) && m === "DELETE") { await cancelSetUp(machineOf(hit[1]).id); return { ok: true }; }
  if ((hit = /^\/api\/machines\/([A-Za-z0-9_-]{1,64})\/setup$/.exec(p)) && m === "POST") {
    const machine = machineOf(hit[1]);
    const { what } = await readBody(req) || {};
    if (!SET_UP.includes(what)) throw fail(400, "BODY", "`what` is claude, codex or lsp");
    const no = refusalOf(machine.id);
    if (no) throw no;
    setUp(machine.id, what);
    return [202, {}];
  }
  if ((hit = /^\/api\/projects\/([0-9a-f-]+)\/machine$/.exec(p)) && (m === "PUT" || m === "GET")) {
    const b = m === "PUT" ? await readBody(req) : null;
    const project = store.getProject(hit[1]);
    if (!project) throw fail(404, "NOT_FOUND", "project not found");
    return b === null ? projectShown(store.machineProject(project.id)) : projectSettings(project, b);
  }
  if ((hit = /^\/api\/projects\/([0-9a-f-]+)\/machine-files$/.exec(p)) && m === "GET") {
    const project = store.getProject(hit[1]);
    if (!project) throw fail(404, "NOT_FOUND", "project not found");
    return machineFiles(project);
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/machine\/fetch$/.exec(p)) && m === "POST") {
    const chat = store.getChat(hit[1]);
    if (!chat) throw fail(404, "NOT_FOUND", "chat not found");
    // The copy it works in, or the last one it worked in.
    const copy = store.getMachineCopy(machineCopyOf(chat.instance)) || store.listMachineCopies({ chatId: chat.id }).filter((c) => c.kind === "copy" && c.state === "ready").at(-1);
    if (copy?.kind !== "copy") throw fail(409, "MACHINE_PLACE", T("This chat has no copy on a machine whose work could be fetched."));
    return fetchCode(copy.id);
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/machine\/away$/.exec(p)) && (m === "GET" || m === "PUT")) {
    const chat = store.getChat(hit[1]);
    if (!chat) throw fail(404, "NOT_FOUND", "chat not found");
    if (m === "PUT") {
      const { whenAway } = (await readBody(req)) || {};
      if (!["wait", "server"].includes(whenAway)) throw fail(400, "BODY", "`whenAway` is wait or server");
      const copy = awayChoiceOf(chat);
      if (!copy) throw fail(409, "MACHINE_PLACE", T("This chat does not work in a copy of its project on a machine."));
      setWhenAway(copy, whenAway);
    }
    return { away: awayOf(chat) };
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/machine\/trust$/.exec(p)) && m === "POST") {
    const chat = store.getChat(hit[1]);
    if (!chat) throw fail(404, "NOT_FOUND", "chat not found");
    const { folder, answer: said } = (await readBody(req)) || {};
    if (!["yes", "no", null].includes(said) || typeof folder !== "string") throw fail(400, "BODY", "`answer` is yes, no or null, `folder` the one it is about");
    const copy = store.getMachineCopy(machineCopyOf(chat.instance));
    if (copy?.root !== folder) throw fail(409, "MACHINE_PLACE", T("This chat works in another folder by now."));
    return trust(copy, said);
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/machine\/data$/.exec(p)) && (m === "GET" || m === "POST")) {
    if (!store.getChat(hit[1])) throw fail(404, "NOT_FOUND", "chat not found");
    if (m === "POST") {
      const body = await readBody(req);
      if (body?.ask !== undefined) await askAgain(hit[1], String(body.ask)); else chooseData(hit[1], body);
      return [202, {}];
    }
    const data = dataOf(hit[1]);
    if (!data) throw fail(404, "NOT_FOUND", T("Nothing waits for an answer about data here."));
    return data;
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/machine\/services$/.exec(p)) && m === "GET") {
    if (!store.getChat(hit[1])) throw fail(404, "NOT_FOUND", "chat not found");
    return servicesIn(hit[1]) || { machine: null, instance: null, services: [] };
  }
  if ((hit = /^\/api\/chats\/([0-9a-f-]+)\/place$/.exec(p)) && m === "POST") return changePlace(hit[1], wishOf(await readBody(req)));
  return NEXT;
}

// What a refusal carries besides its sentence, each named at the route it belongs to.
const CARRIED = ["code", "open", "left", "paths", "missing", "outside", "port", "program", "by"];
const refused = (res, e) => send(res, e.status, { error: e.message, ...Object.fromEntries(CARRIED.filter((k) => e[k]).map((k) => [k, e[k]])) });

/** The services of a project in a folder on a machine: the routes of projects/routes.js, whose `instance` names one. NEXT for every other instance. */
export async function serviceThereProjectRoutes(ctx) {
  const hit = /^\/services\/(\d+)\/(start|stop|log)$/.exec(ctx.sub);
  const parts = hit && identifierParts(ctx.url.searchParams.get("instance") || "");
  if (parts && machineCopyOf(parts.instance) !== null && ctx.m === (hit[2] === "log" ? "GET" : "POST")) return serviceThere(ctx, hit, parts);
  return NEXT;
}
async function serviceThere({ req, res, url, pid }, hit, parts) {
  try {
    const copy = store.getMachineCopy(machineCopyOf(parts.instance));
    if (parts.projectId !== String(pid) || copy?.projectId !== String(pid)) throw fail(404, "UNKNOWN_INSTANCE", T("This folder on a machine is no longer known."));
    const service = store.listProjectServices(pid).find((s) => s.id === Number(hit[1]));
    if (!service) throw fail(404, "NOT_FOUND", "service not found");
    if (hit[2] === "log") return send(res, 200, { log: logThere(parts.instance, service, Math.min(2000, Math.max(10, Number(url.searchParams.get("lines")) || 300))) });
    if (hit[2] === "stop") return send(res, 200, await stopThere(parts.instance, service));
    const b = await readBodyOrEmpty(req);
    if (b.mode === "agent") throw fail(409, "COPY_AGENT", T`"${service.name}" can only be started with its start command on a machine. Ask the agent of a chat that works there instead.`);
    // The agent that asks is told what a person decides about the data. Only a chat that works there counts.
    const chatId = typeof b.chatId === "string" && store.chatsInMachineCopy(copy.id).includes(b.chatId) ? b.chatId : null;
    return send(res, 202, await startThere(parts.instance, service, { chatId }));
  } catch (e) {
    if (!Number.isInteger(e?.status)) throw e;
    return refused(res, e);
  }
}

export async function machineRoutes(ctx) {
  for (const s of [agentMachineRoute]) if (await s(ctx) !== NEXT) return undefined;
  let body;
  try { body = await answer(ctx); } catch (e) {
    if (!Number.isInteger(e?.status)) throw e;
    return refused(ctx.res, e);
  }
  if (body !== NEXT) return Array.isArray(body) ? send(ctx.res, ...body) : send(ctx.res, 200, body);
  return NEXT;
}
