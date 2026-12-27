// The way in and out of what is kept. At the start: open it, write down once whose the profiles of an older version are, and take the cookies out of every profile at rest.
//
// What is kept of sign-ins goes with the project and the workspace it is kept for, and with the time: the rows of the main database fall in the delete lists
// (store/workspaces.js), and everything beside it here, in logins/stock.js and under `<dataDir>/logins/site-data/<project id>/`.
//
// Asked is not "what was deleted" but "what is still there": so a deletion that was broken off, or one from before a backup, is made up for at the next start.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookieFile, dropCookies, dropWholeProfile, profileParts } from "../browser-profiles.js";
import { allLocations, workspaceBrowserProfile } from "../runs/runtime-location.js";
import * as store from "../store.js";
import { playwrightProfileDir } from "../toolchain/playwright.js";
import { KEEP_MS, NOBODY, copiesOf, dropPlace, dropProfile, dropSite, openStock, placeOf, placesHeld, profilesHeld, profilesTaken, seededAt, stockReady, sweepStock, takeProfiles } from "./stock.js";

let root = "";
/** Local Storage and IndexedDB of a project that has a sign-in of its own. Not in the folder of its container, which could change it there. */
export const siteDataDir = (projectId) => path.join(root, "site-data", projectId);
/** The two that hold a workspace's Local Storage: the profile of its own browser, and a folder no browser ever runs on. */
export const workspaceProfiles = (workspaceId) => [workspaceBrowserProfile(workspaceId), path.join(root, "workspace-data", workspaceId)];
/** Of the `claude` a person starts by hand, in the workspace's folder or in that of any project below it. Nobody can say for which of them it is signed in somewhere, so nothing is taken from it: only an older version did (seed.js). */
export const byHandProfile = (workspaceId) => playwrightProfileDir(workspaceId);
/** What an older version left in the first of the two and could not be read yet (seed.js): a browser is about to run there. */
export const unreadProfile = (workspaceId) => path.join(root, "unread", workspaceId);

const THROWAWAY = "seed-";
/** For a browser that only reads what an older version left (seed.js). */
export const throwawayProfile = () => path.join(root, `${THROWAWAY}${crypto.randomUUID()}`);

/** Once at the start, AFTER the main database is open. */
export function initLogins(dataDir) {
  root = path.join(dataDir, "logins");
  openStock(dataDir);
  for (const n of fs.readdirSync(root)) if (n.startsWith(THROWAWAY)) fs.rmSync(path.join(root, n), { recursive: true, force: true }); // a server ended in the middle
  const lying = profilesLying().filter((p) => !dropGone(p));
  // Not once a project has had a folder of its own: then a database was lost and begins anew, and whose a profile is nobody knows any more.
  if (!profilesTaken()) takeProfiles(fs.existsSync(path.join(root, "site-data")) ? [] : lying.filter((p) => p.workspaceId).map((p) => [p.dir, placeOf({ kind: "workspace", id: p.workspaceId })]));
  dropLeftCookies(lying);
  sweepLogins();
}
const projectIn = (name) => name.slice("proj-".length).split("@")[0];
// Every browser profile there is, and the workspace it is of (null: nobody knows).
function profilesLying() {
  const names = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  const workspaceOf = (name) => (profileParts(name).chatId ? store.getChat(profileParts(name).chatId)?.workspaceId : name.startsWith("proj-") ? store.getProject(projectIn(name))?.workspaceId : null) ?? null;
  const theirs = store.listWorkspaces().flatMap((w) => [{ dir: workspaceBrowserProfile(w.id), workspaceId: w.id, own: true }, { dir: byHandProfile(w.id), workspaceId: null }]), known = new Set(theirs.map((p) => p.dir));
  const others = allLocations().flatMap((l) => [l.browserProfiles, l.playwrightProfiles]).flatMap((dir) => names(dir).map((name) => ({ dir: path.join(dir, name), name })))
    .filter((p) => !known.has(p.dir) && /^(chat|proj)-/.test(p.name)).map((p) => ({ ...p, workspaceId: workspaceOf(p.name), left: true }));
  return [...theirs.filter((p) => fs.existsSync(p.dir)), ...others];
}
// The browser tab of a project that was deleted: its profile goes with the project (projectbox/erase.js), here if that was broken off. → whether it is gone
function dropGone({ dir, name = "" }) {
  if (!name.startsWith("proj-") || store.getProject(projectIn(name))) return false;
  try { dropWholeProfile(dir); return true; } catch (e) { console.warn(`[logins] the browser profile of a deleted project could not be removed: ${dir} (${e?.code || "unknown"})`); return false; }
}
// At the start no browser runs, and a resting profile has no cookies: these are from an older version, or the server ended before its browsers. Not those a person's own `claude` has, nor what is
// still to be read (seed.js).
function dropLeftCookies(lying) {
  let failed = 0;
  for (const p of lying) if (p.left || (p.own && seededAt(placeOf({ kind: "workspace", id: p.workspaceId })))) try { if (cookieFile(p.dir)) dropCookies(p.dir); } catch { failed++; }
  if (failed) console.warn(`[logins] the cookies of ${failed} browser profiles could not be removed`);
}
/** Everything of a project or a workspace that is not there any more. Called behind every deletion. */
export function forgetGoneLogins() {
  if (!stockReady()) return;
  const workspaces = store.listWorkspaces().map((w) => w.id), projects = workspaces.flatMap((id) => store.listProjects(id)).map((p) => p.id);
  const there = new Set([...workspaces.map((id) => placeOf({ kind: "workspace", id })), ...projects.map((id) => placeOf({ kind: "project", id }))]);
  for (const place of placesHeld()) if (!there.has(place) && place !== NOBODY) dropPlace(place);
  for (const profile of profilesHeld()) if (!fs.existsSync(profile)) dropProfile(profile);
  for (const [folder, dirOf, ids] of [["site-data", siteDataDir, projects], ["workspace-data", (id) => workspaceProfiles(id)[1], workspaces], ["unread", unreadProfile, workspaces]]) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, folder)); } catch (e) { if (e.code !== "ENOENT") throw e; }
    for (const id of names) if (!ids.includes(id)) fs.rmSync(dirOf(id), { recursive: true, force: true });
  }
}
/** The folders beside the database where sign-ins of a workspace and its projects lie, without the profiles of their browsers. */
export const loginFoldersOf = ({ workspaceId, projectIds }) => [workspaceProfiles(workspaceId)[1], unreadProfile(workspaceId), ...projectIds.flatMap((id) => [siteDataDir(id), `${siteDataDir(id)}.new`])];
/** A workspace is about to be deleted with its projects, and its rows are still there: what the database has of them goes now, while a person can still be told what could not. → that, as texts. A browser that still
 *  ends gives nothing back from here on (site-data.js giveBack): its profile stands on no line. */
export function dropLoginsOf({ workspaceId, projectIds }) {
  if (!stockReady()) return []; // loginsLeft says so
  try { for (const scope of [{ kind: "workspace", id: workspaceId }, ...projectIds.map((id) => ({ kind: "project", id }))]) dropPlace(placeOf(scope)); return []; } catch (e) { return [`${stockFile()} (${e?.code || e?.message})`]; }
}
const stockFile = () => path.join(root, "stock.db");
/** After the rows went: once more, for what came in between. → what stayed, as texts: also when the database could not be opened at the start and nobody can look into it. */
export function loginsLeft() {
  try { forgetGoneLogins(); } catch (e) { return [`${e?.path || stockFile()} (${e?.code || e?.message})`]; }
  return stockReady() ? [] : [stockFile()];
}
/** Once a day: what is over. First the values, then the row that says whose they were: broken off in between, it is done again. */
export function sweepLogins(now = Date.now()) {
  if (!stockReady()) return;
  forgetGoneLogins();
  const workspaces = store.listWorkspaces().map((w) => w.id);
  sweepStock(now, [...workspaces.flatMap(workspaceProfiles), ...workspaces.flatMap((id) => store.listProjects(id)).map((p) => siteDataDir(p.id))]);
  const before = now - KEEP_MS;
  // One that has had no sign-in of its own for that long: everything it kept, whatever website it is.
  for (const projectId of store.projectsNoLongerApart(before)) {
    dropPlace(placeOf({ kind: "project", id: projectId }));
    fs.rmSync(siteDataDir(projectId), { recursive: true, force: true });
  }
  for (const { projectId, domain } of store.endedOwnedLogins(before)) {
    const place = placeOf({ kind: "project", id: projectId });
    if (!copiesOf(place).has(domain)) dropSite(place, domain); // since then its browsers may have brought the website anew
    store.forgetOwnedLogin(projectId, domain, before);
  }
}
