// Deleting a workspace — the question before it and the deletion itself. Only a person deletes one: no tool of the MCP server calls these
// routes, a project container is rejected at the fence (projectbox/fence-table.js), and the name has to be sent along.
//
//   GET    /api/workspaces/:id/deletion         what goes, in real numbers, and what holds it up (`deletionOverview`)
//   GET    /api/workspaces/:id/deletion/files   what would be lost with the files: commits only here, open changes (./unsaved.js; slower)
//   DELETE /api/workspaces/:id { name, files, seen, machineCopies }  `name`: the workspace's name (400 NAME_REQUIRED, 409 NAME_MISMATCH); `files: true` also
//                                               takes the files on the server: the workspace's own folder (./folder.js) and what `?purge=1`
//                                               means — volumes and runtime folders of the project containers. With it `seen`, the mark of
//                                               `…/deletion/files` (400 SEEN_REQUIRED; null: it could not be read, and the person knows).
//                                               `machineCopies: true`: the copies cbase made on connected machines go to the trash there
//
// THE ORDER of the deletion. Refused is before anything has happened: the name, a folder that may not go (409 FOLDER_KEPT), open work (409),
// a project container that is occupied (409). Then
//   1. what still runs for it, and the wait for its     3. the browser profiles and the kept sign-ins, and with `files` the folder
//      processes: they would write into the folder      4. the rows and the chats, through the ONE closing path
//   2. the project containers (projectbox/erase.js)     5. what lies outside the rows: caches, logs, notices
// Between 1 and 2 files that are no longer what the person was shown refuse it (409 FILES_CHANGED with the new reading): earlier, whoever
// keeps writing would hold the deletion up for ever; later, the databases of the containers would be gone by then. What changes during 2 all
// the same is refused too, and the sentence says what is already deleted.
// NOTHING ON A CONNECTED MACHINE IS DELETED without `machineCopies`, and never a folder of the person. What runs there ends (one that is away ends it at the next contact), what is being carried to or from it stops, and
// its folders stay as they are; they are named in the question (`machines`) and in the answer and the event (`onMachines`). With `machineCopies` the copies
// follow behind the rows, when nothing can refuse the deletion any more (../machines/trash.js); `onMachines` then names of them only what is not in the trash
// yet or could not get there, with `trash`: "later" | "left" | "data".
// What a person would miss or fear goes BEFORE the rows: if a step before 4 breaks, the workspace is still in the list, the answer says what
// is already gone (`gone`) and what is left (`leftBehind`), and the same request goes on from there. What stays in 5 or came back in between
// is in the answer and in the event (`leftBehind`). Afterwards every window hears `workspace_deleted`.
//
// Guards: server/backend/test/workspace-delete.test.js, workspace-delete-running.test.js, workspace-delete-containers.test.js, machine-workspace.test.js, machine-trash.test.js (this file), closePath.test.js, projectbox-delete.test.js.
import * as store from "../store.js";
import { T } from "../i18n.js";
import { DIRS } from "../app-state.js";
import { NEXT, readBody, send } from "../runtime/http.js";
import { broadcast } from "../runtime/sse.js";
import { closeUserBrowser } from "../browsers.js";
import { dropLoginsOf, loginFoldersOf, loginsLeft } from "../logins/forget.js";
import { closeChatBrowser, tabProfilesOf, userBrowserTarget } from "../devtools/user-browser.js";
import { playwrightProfileDir } from "../toolchain/playwright.js";
import { countTerminalsByTag, countTerminalsThere, killTerminalsByTag } from "../terminal.js";
import { workGone, workOf } from "../runtime/work-ends.js";
import { endDebugWithNotice } from "../debug.js";
import { dropNotices, endRunsOfProject, removeServiceLog } from "../services.js";
import { dropCodemaps } from "../codemap/index.js";
import { dismissProject } from "../gitView/cache.js";
import { closeChats } from "../chats/erase.js";
import { abortOuterLoop } from "../outerloop/abort.js";
import { deleteObstacles, deleteLock, deleteStops } from "../runs/archive.js"; // ONE truth about open work when deleting
import { stopAgent } from "../runs/agents.js";
import { backgroundWork } from "../runs/background.js";
import { stopMonitor } from "../runs/monitors.js";
import { stopDynWorkflow } from "../dynworkflows/run.js";
import { stopKindRuns } from "../workflows/graph-start.js";
import { fetchSessionsOfTheProjectBack } from "../runs/session-location.js";
import { copiesGoOn, holdCopies } from "../machines/copies.js";
import { machinesOfWorkspace, rootOf, stopsThere, workThere } from "../machines/of-workspace.js";
import { trashNoted, trashOf } from "../machines/trash.js";
import { projectboxOps } from "../projectbox/ops.js";
import { deleteLock as projectLock, deleteProjectbox } from "../projectbox/erase.js";
import { endLanguageServices, projectIdle, workspaceDeleteLock } from "../projectbox/idle.js"; // holds starts in ALL chats
import { projectsOutside, removePaths, removeWorkspaceFolder, standing, workspaceFolder } from "./folder.js";
import { filesWork, seenOf, shownWork } from "./unsaved.js";

const isConverted = (projectId) => projectboxOps() && store.converted(projectId);

// What holds up deleting the workspace: per chat of the workspace — of any kind, archived or not — the deletion
// obstacles of the chat route (runs/archive.js deleteObstacles), with the chat id. `omit(chat)`: chats that another
// checker sees (the idle check of a converted project).
function wsDeleteObstacles(wid, omit = () => false) {
  const open = [];
  for (const chatId of store.chatIdsInWorkspace(wid)) {
    if (omit(store.getChat(chatId) || {})) continue;
    for (const o of deleteObstacles(chatId)) open.push({ chatId, ...o });
  }
  return open;
}

// Of these a connected machine is the place; everything else that holds up or is ended works on the server.
const WORKS_THERE = new Set(["running", "agent", "monitor", "terminalThere"]);
/** Whoever has to end it, or hears that it is ended, learns where it runs — and that one that is away takes it up later. */
function withMachine({ chatId, text }) {
  const m = workThere(chatId);
  return !m ? text : m.connected ? T`${text} (on ${m.name})` : T`${text} (on ${m.name}, not connected: it ends there at the next contact)`;
}
/** Open work the way a person finds it: with the names of its chat and project, and of the machine it runs on. */
function withNames(rows, projects) {
  const names = new Map(projects.map((p) => [String(p.id), p.name]));
  return rows.map((o) => {
    const chat = o.chatId ? store.getChat(o.chatId) : null;
    const projectId = o.projectId ?? chat?.projectId ?? null;
    return { ...o, ...(chat && WORKS_THERE.has(o.reason) ? { text: withMachine(o) } : {}), chatId: o.chatId ?? null, chatTitle: chat?.title ?? null, projectId, projectName: names.get(String(projectId)) ?? null };
  });
}
/** A sentence of the project containers with the projects' names instead of their ids. */
const byName = (text, projects) => projects.reduce((t, p) => t.replaceAll(String(p.id), `“${p.name}”`), String(text ?? ""));

// The terminals, debuggers and browsers of a workspace carry these keys: its own, those of its projects with their copies, those of its chats.
const scopesOf = (wid, projects) => [`ws:${wid}`, ...projects.flatMap((p) => [`proj:${p.id}`, ...store.stackCopiesOf(p.id).map((k) => `proj:${p.id}@copy-${k.name}`)])];
const chatScopes = (wid) => store.chatIdsInWorkspace(wid).map((id) => `chat:${id}`);

/** What goes with the workspace, and what holds the deletion up right now. Reads only. */
export function deletionOverview(ws) {
  const projects = ws.projects || [];
  const chats = store.listChats(ws.id, { archive: "including", onlyWithMessage: true });
  const running = wsDeleteObstacles(ws.id, (c) => Boolean(c.projectId) && isConverted(c.projectId));
  const copies = [];
  for (const p of projects) {
    // Copies are cleared away by the deletion itself, which then asks for a second attempt — named, but nothing a person has to end.
    const alive = store.liveStackCopies(p.id);
    copies.push(...alive.map((k) => ({ projectId: p.id, projectName: p.name, name: k.name })));
    if (!isConverted(p.id)) continue;
    running.push(...projectIdle(p.id, { machines: true }).open.map((o) => ({ projectId: p.id, ...o })));
    const lock = alive.length ? null : projectLock([p.id]);
    if (lock) running.push({ projectId: p.id, reason: "container", text: byName(lock.error, projects) });
  }
  const folder = workspaceFolder(ws);
  // Of a converted project every one of these holds the deletion up: named there.
  const stops = store.chatIdsInWorkspace(ws.id).filter((id) => { const pid = store.getChat(id)?.projectId; return !pid || !isConverted(pid); })
    .flatMap((chatId) => deleteStops(chatId).map((o) => ({ chatId, ...o })));
  return {
    id: ws.id, name: ws.name,
    counts: {
      projects: projects.length,
      chats: chats.length,
      archivedChats: chats.filter((c) => c.archivedAt).length,
      scheduledJobs: store.listScheduledJobs(ws.id).length,
      workflows: store.listWorkspaceWorkflows(ws.id).length + projects.reduce((n, p) => n + store.listProjectWorkflows(p.id).length, 0) + store.listDynWorkflows(ws.id).length,
      credentials: store.countVars(ws.id) + projects.reduce((n, p) => n + store.countProjectVars(p.id), 0) + store.listGitCreds(ws.id).length,
      // Their sign-ins: the row of a website is there until somebody takes it out.
      importedWebsites: [{ kind: "workspace", id: ws.id }, ...projects.map((p) => ({ kind: "project", id: p.id }))].reduce((n, scope) => n + store.loginImports(scope).length, 0),
    },
    running: withNames(running, projects),
    // Ended by the deletion itself.
    stops: withNames([...stops, ...stopsThere(ws)], projects),
    terminals: [...scopesOf(ws.id, projects), ...chatScopes(ws.id)].reduce((n, tag) => n + countTerminalsByTag(tag) - countTerminalsThere(tag), 0), // those of a machine: `stops`
    // What stays on the connected machines, and whether anything was allowed there (../machines/of-workspace.js).
    machines: machinesOfWorkspace(ws),
    copies,
    // `containers`: without `files` their volumes stay on the server too.
    files: { ...folder, containers: projects.some((p) => isConverted(p.id)), outside: folder.deletable ? projectsOutside(ws).map((p) => ({ id: p.id, name: p.name, path: p.path })) : [] },
  };
}

/** Does anything run that the question names under what the deletion ends? */
const somethingRuns = (wid, projects) => store.chatIdsInWorkspace(wid).some((id) => backgroundWork(id).length > 0)
  || [...scopesOf(wid, projects), ...chatScopes(wid)].some((tag) => countTerminalsByTag(tag) > 0);

// What runs for the workspace outside a turn ends before anything of its data goes: its background work the way a person stops it — after a
// refusal the chat knows about it —, terminals, debuggers, services, browsers. The browsers of the chats too: on closing they write their logins
// back into the stocks of the workspace, which go later. Settles when the processes are gone.
async function endWhatRuns(wid, projects) {
  const chatIds = store.chatIdsInWorkspace(wid), scopes = scopesOf(wid, projects), tags = [...scopes, ...chatScopes(wid)];
  const work = workOf(tags);
  holdCopies(wid);
  abortOuterLoop({ agentIds: store.outerLoopAgentsOf(wid).map((a) => a.id), reason: T("Workspace deleted") });
  // A script first, it would start the next agent.
  const open = chatIds.flatMap((id) => backgroundWork(id));
  for (const w of open.filter((x) => x.kind === "dynworkflow")) stopDynWorkflow(w.chatId, w.runId, { from: "human" });
  for (const w of open.filter((x) => x.kind === "agent")) stopAgent(w.chatId, w.agentId, { ofHuman: true });
  for (const w of open.filter((x) => x.kind === "monitor")) stopMonitor(w.chatId, w.taskId, { through: "human" });
  for (const p of projects) endLanguageServices(p.id, null, "erase");
  for (const s of tags) { killTerminalsByTag(s); endDebugWithNotice(s, T("Workspace deleted")); }
  await Promise.all([
    workGone(work),
    ...[...new Set(open.filter((x) => x.kind === "graphWorkflow").map((x) => x.chatId))].map((id) => stopKindRuns(id)),
    ...projects.map((p) => endRunsOfProject(p.id)), // the services cbase started for them in B — with the rows the only handle for stopping them goes
    ...scopes.map((s) => closeUserBrowser(s).catch(() => {})),
    ...chatIds.map((id) => closeChatBrowser(id)),
  ]);
}

// Read while the rows stand: where things of the workspace lie outside the database.
function placesOutsideTheRows(ws, projects) {
  const profiles = [userBrowserTarget({ workspace: ws }).profileDir, playwrightProfileDir(ws.id), ...loginFoldersOf({ workspaceId: ws.id, projectIds: projects.map((p) => p.id) })];
  const logs = [];
  for (const p of projects) {
    profiles.push(...tabProfilesOf({ id: p.id, name: p.name, workspaceId: ws.id }));
    logs.push(...store.listProjectServices(p.id).map((s) => [p.id, s.id]));
  }
  return { profiles, logs };
}
// Never throws and never holds the answer up with a failure: the workspace is gone by now.
// → what stayed all the same.
async function clearPlaces({ profiles, logs }, { workspaceId, projectIds, chatIds }) {
  const mine = { projects: new Set(projectIds), chats: new Set(chatIds) };
  // Again: a browser opened since writes a profile of its own.
  const left = (await removePaths(profiles, { helper: projectboxOps(), id: workspaceId })).map((x) => x.text);
  const steps = [
    ...logs.map(([pid, sid]) => () => removeServiceLog(pid, sid)),
    ...projectIds.map((pid) => () => dropCodemaps(pid)),
    ...projectIds.map((pid) => () => dismissProject(pid)),
    () => { left.push(...loginsLeft()); },
    () => dropNotices((e) => e.workspaceId === workspaceId || mine.projects.has(e.projectId) || mine.chats.has(e.chatId)),
  ];
  for (const step of steps) {
    try { await step(); } catch (e) { left.push(String(e?.path || e?.message || e)); }
  }
  if (left.length) console.warn(`[workspace] ${workspaceId}: something stayed behind the deletion — ${left.join(", ")}`);
  return left;
}

// As it reads: a screen shows several blanks in a row as one.
const reads = (name) => String(name).normalize("NFC").trim().replace(/\s+/g, " ");
const sameName = (a, b) => reads(a) === reads(b);
const some = (left) => left.slice(0, 5).join(", ") + (left.length > 5 ? T` and ${left.length - 5} more` : "");

/** `DELETE /api/workspaces/:id` → `{ status, body }`. */
async function deleteTheWorkspace(ws, { name, files = false, seen, purge = false, machineCopies = false }) {
  const wid = ws.id;
  const no = (status, body) => ({ status, body });
  if (typeof name !== "string" || !name.trim()) return no(400, { code: "NAME_REQUIRED", error: T("Send the name of the workspace along to delete it.") });
  if (!sameName(name, ws.name)) return no(409, { code: "NAME_MISMATCH", name: ws.name, error: T`The workspace is called “${ws.name}” — nothing was deleted.` });
  if (files && seen !== null && typeof seen !== "string") return no(400, { code: "SEEN_REQUIRED", error: T("Look first at what would be lost with the files (“seen”).") });
  if (files) {
    const folder = workspaceFolder(ws);
    if (!folder.deletable) return no(409, { code: "FOLDER_KEPT", folder, error: T`The files cannot be deleted: ${folder.reason} Nothing was deleted.` });
  }
  // FIRST the workspace lock, THEN the check (as projectLocks: the other way round there would be a window). While
  // it stands, no turn or subagent begins in ANY chat of the workspace — each waits (composer: queue, otherwise a
  // wait row) and falls with its chat or starts after a refusal (projectbox/idle.js workspaceDeleteLock). Without
  // it a tick or a message in another chat could begin a turn during the docker steps: the second check would
  // answer 409 after the project containers were already removed. A second deletion of the same workspace: 409.
  const wsLock = workspaceDeleteLock(wid);
  if (!wsLock.ok) return no(409, { code: "BEING_DELETED", error: wsLock.error });
  // The idle lock of the converted projects holds until the chats are GONE: if deleteProjectbox released it in
  // its finally, the transition would wake what waited during the deletion — a turn would start under a chat that
  // falls moments later. It is released here, after the closing path (wakeProject then no longer finds the
  // chats) or after any refusal.
  const hold = {};
  const holdNew = {};
  let projects = ws.projects || [];
  const refusal = ({ status, body }) => no(status, { ...body, error: byName(body.error, projects), ...(body.open ? { open: withNames(body.open.map((o) => ({ ...(body.projectId ? { projectId: body.projectId } : {}), ...o })), projects) } : {}) });
  try {
    // Open work that would keep writing after the deletion (a turn, a compaction, a goal verdict — the same query as
    // chat route and archive) holds up the deletion, and NOTHING has happened. The chats of a CONVERTED project (in server mode)
    // are checked by the idle check of the project container (projectbox/erase.js) — stricter and with its own response.
    const converted = new Set(projects.filter((pr) => isConverted(pr.id)).map((pr) => pr.id));
    const prior = wsDeleteObstacles(wid, (c) => converted.has(c.projectId || ""));
    if (prior.length) return refusal({ status: 409, body: deleteLock(prior, { workspace: true }) });

    const gone = { containers: [], files: false };
    const changed = (work, already) => refusal({ status: 409, body: { code: "FILES_CHANGED", gone, unsaved: shownWork(work), error: [T("The files have changed since you looked."), already, T("Look again at what would be lost, and delete again.")].filter(Boolean).join(" ") } });
    // What went with the containers, for every refusal from then on.
    const goneSaid = () => (!gone.containers.length ? "" : purge || files ? T("The project containers with their databases, and the sessions and outputs of their chats, are already deleted.") : T("The project containers are already gone."));
    // Work that began although the lock stands. Without `purge` the chats of the projects find their sessions in B again: their next turn has no
    // instance row any more. (With it they went with the containers.)
    const lateWork = () => {
      const open = wsDeleteObstacles(wid);
      if (!open.length) return null;
      const lock = deleteLock(open, { workspace: true });
      return refusal({ status: 409, body: { ...lock, error: [lock.error, goneSaid()].filter(Boolean).join(" "), gone } });
    };

    // 1. All projects are locked and idle by now, nothing is removed yet. What the person was shown is what goes, read when nobody writes any more.
    let shownNow = null;
    const ran = somethingRuns(wid, projects);
    const before = async () => {
      await endWhatRuns(wid, projects);
      const late = lateWork();
      if (late || !files || seen === null) return late;
      shownNow = await filesWork(store.getWorkspace(wid) ?? ws);
      return seenOf(shownNow) === seen ? null : changed(shownNow, ran ? T("Nothing was deleted, but what still ran for the workspace has been ended.") : T("Nothing was deleted."));
    };

    // 2. The project containers of all projects (stop, remove by id, network, name, row; volume and runtime folder only with `files` or
    // purge). 409 during a creation/relocation/re-creation and for every converted project that is not idle — checked for ALL before a
    // shell ends or a container falls. 500 when one does not fall: then the route deletes NOTHING. If a `stop` fails, the containers
    // already stopped run again; if an `rm` or the probe fails later, the containers of the projects removed before are gone but their
    // rows stay (the message names them, a second attempt continues). Without an instance row `box.fields` is empty.
    const box = await deleteProjectbox(projects.map((pr) => pr.id), { purge: purge || files, hold, before });
    if (box.response) return refusal(box.response);
    // The project list FRESH — what came into being during the docker steps despite the lock (the creation POST
    // asks it, projectbox/setup/routes.js; another path does not) goes through the same path before
    // store.deleteWorkspace takes its project row. Otherwise container, instance and setup row would remain without a project.
    const known = new Set(projects.map((pr) => String(pr.id)));
    const fresh = (store.getWorkspace(wid)?.projects || []).filter((pr) => !known.has(String(pr.id)));
    if (fresh.length) {
      const boxNew = await deleteProjectbox(fresh.map((pr) => pr.id), { purge: purge || files, hold: holdNew });
      const together = (extra = []) => ({ projectContainer: [...(box.fields?.projectContainer || []), ...extra] });
      projects = [...projects, ...fresh];
      if (boxNew.response) return refusal({ status: boxNew.response.status, body: { ...boxNew.response.body, ...together(boxNew.response.body?.projectContainer || []) } });
      if (box.fields?.projectContainer || boxNew.fields?.projectContainer) box.fields = together(boxNew.fields?.projectContainer || []);
    }
    gone.containers = [...new Set((box.fields?.projectContainer || []).map((r) => r.projectId))];

    // The safeguard: that took its time, and somebody may have written, committed or opened a terminal meanwhile. The rows stay after a refusal,
    // a second attempt deletes without docker.
    if (gone.containers.length || fresh.length) {
      await endWhatRuns(wid, projects);
      const no = lateWork();
      const now = !no && shownNow ? await filesWork(store.getWorkspace(wid) ?? ws, { without: converted }) : null;
      if (no || (now && seenOf(now, converted) !== seenOf(shownNow, converted))) {
        if (projectboxOps()) for (const pr of projects) fetchSessionsOfTheProjectBack(pr.id);
        const refused = no ?? changed(await filesWork(store.getWorkspace(wid) ?? ws), goneSaid());
        return { ...refused, body: { ...refused.body, ...box.fields } };
      }
    }

    // 3.
    const stuck = (left, done) => {
      if (projectboxOps()) for (const pr of projects) fetchSessionsOfTheProjectBack(pr.id);
      return no(500, {
        code: "FILES_LEFT", gone, leftBehind: left, ...box.fields,
        error: [T`Not all files could be deleted. Left are: ${some(left)}.`, done, T("The workspace itself is still there; delete it again to go on.")].filter(Boolean).join(" "),
      });
    };
    const places = placesOutsideTheRows(ws, projects);
    const logins = [...dropLoginsOf({ workspaceId: wid, projectIds: projects.map((p) => p.id) }), ...(await removePaths(places.profiles, { helper: projectboxOps(), id: wid })).map((x) => x.text)];
    if (logins.length) return stuck(logins, goneSaid());
    if (files) {
      const r = await removeWorkspaceFolder(ws, { helper: projectboxOps() });
      if (!r.removed) return stuck(r.left, [goneSaid(), T("The other files are already gone.")].filter(Boolean).join(" "));
      gone.files = true;
      const late = lateWork();
      if (late) return { ...late, body: { ...late.body, ...box.fields } };
    }

    // 4. From here to the closing path no await. The running outer-loop runs of this workspace's agents end BEFORE their rows (deleting
    // ends them, no 409) — rows to "aborted", cores silent (outerloop/abort.js). The chats go through the ONE closing path: the store
    // deletes all rows in one go and reports the ids, cleanup follows from them.
    const folderIds = store.listChatFolders(wid, "normal", { archive: "including" }).map((f) => f.id);
    const projectIds = projects.map((p) => p.id), scopes = scopesOf(wid, projects);
    abortOuterLoop({ agentIds: store.outerLoopAgentsOf(wid).map((a) => a.id), reason: T("Workspace deleted") });
    const there = machinesOfWorkspace({ id: wid, projects }).flatMap((m) => m.folders.map((f) => ({ id: f.id, machine: m.name, root: f.root, projectName: f.projectName, unfetched: f.unfetched, data: f.data })));
    const noted = machineCopies ? trashNoted({ id: wid, name: ws.name }, rootOf) : [];
    const chatIds = closeChats([], () => store.deleteWorkspace(wid).chatIds);
    const thrownAway = trashOf(noted);
    // Again: a shell or a browser somebody opened between step 2 and here.
    const tags = [`ws:${wid}`, ...projectIds.map((id) => `proj:${id}`)], late = workOf([...tags, ...chatIds.map((id) => `chat:${id}`)]);
    for (const s of tags) killTerminalsByTag(s);
    await Promise.all([workGone(late), ...scopes.map((s) => closeUserBrowser(s).catch(() => {})), ...chatIds.map((id) => closeChatBrowser(id))]);

    // 5.
    const leftBehind = await clearPlaces(places, { workspaceId: wid, projectIds, chatIds });
    // Something nobody here knows may have made the folder anew: gone is only what is gone.
    const back = files && standing(ws.path) ? await removeWorkspaceFolder(ws, { helper: projectboxOps() }) : null;
    if (back && !back.removed) leftBehind.push(...back.left);
    const trashed = await thrownAway;
    const stays = there.filter((f) => trashed.get(f.id) !== "done").map(({ id, ...f }) => ({ ...f, ...(trashed.has(id) ? { trash: trashed.get(id) } : {}) }));
    const onMachines = stays.length ? { onMachines: stays } : {};
    broadcast({ type: "workspace_deleted", workspaceId: wid, name: ws.name, projectIds, chatIds, folderIds, ...(leftBehind.length ? { leftBehind } : {}), ...onMachines });
    return no(200, {
      ok: true, removedChats: chatIds.length, ...(files ? { filesDeleted: !back || back.removed } : {}), ...(leftBehind.length ? { leftBehind } : {}), ...onMachines,
      note: leftBehind.length ? T`Not everything could be deleted. Left on the server are: ${some(leftBehind)}.` : files ? T("The files on the server are deleted.") : T("The folder on disk is kept."),
      ...box.fields,
    });
  } finally {
    // FIRST the workspace lock (after a refusal it wakes the chats whose start it held — except those of a project
    // whose lock still stands), THEN the locks of the converted projects (wakeProject wakes their chats). The other
    // way round wakeProject would hit the still standing workspace lock and push their wait rows to the next look.
    try { wsLock.resolve(); } finally { try { hold.resolve?.(); } finally { try { holdNew.resolve?.(); } finally { void copiesGoOn(wid); } } }
  }
}

export async function deletionWorkspaceRoutes(ctx) {
  const { req, res, url, m, wid, sub, ws } = ctx;
  if (sub === "" && m === "DELETE") {
    const b = await readBody(req);
    if (b.files !== undefined && typeof b.files !== "boolean") return send(res, 400, { error: T("“files” is true or false.") });
    if (b.machineCopies !== undefined && typeof b.machineCopies !== "boolean") return send(res, 400, { error: T("“machineCopies” is true or false.") });
    const fresh = store.getWorkspace(wid); // the body took a moment
    if (!fresh) return send(res, 404, { error: "workspace not found" });
    const { status, body } = await deleteTheWorkspace(fresh, { name: b.name, files: b.files === true, seen: b.seen, purge: url.searchParams.get("purge") === "1", machineCopies: b.machineCopies === true });
    return send(res, status, body);
  }
  if (sub === "/deletion" && m === "GET") return send(res, 200, deletionOverview(ws));
  if (sub === "/deletion/files" && m === "GET") return send(res, 200, shownWork(await filesWork(ws)));
  return NEXT;
}
