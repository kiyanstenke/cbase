// Local Storage and IndexedDB of the agents' browsers. They go from profile to profile as files (browser-profiles.js); here is between which ones.
//
// A LINE is whose state a profile has: `ws:<workspace>`, or `proj:<project>` for a project that has a sign-in of its own (apart.js). As long as it has one it exchanges with nobody but its own folder
// (`forget.js siteDataDir`): a Local Storage cannot be divided by website. That folder begins as a copy of the workspace's state, and the project's own websites are cleared in it. What is on the line of a project
// never comes to another one, also when the project has no sign-in of its own any more: then its browsers begin with the workspace's again, and its folder lies there for a while (forget.js).
//
// CHORES (stock.js) are what is to be set or cleared in every profile of a line. Only a browser can do that (session.js), so each profile knows how far it is, and a copy is as far as
// its source: one that is behind never writes over one that is ahead, or it would bring back what was cleared. One that is behind what is still kept of them can never catch up.
//
// NEVER MIXED. A project's browser gets the cookies of most websites from the workspace, but its Local Storage from the project's folder, which knows only what was there when it began. Once the workspace has other
// cookies of a website, what lies there of it belongs to an older sign-in, or to somebody else's: it goes before the next browser of the project has them (`outdated`). Nobody asks whether that cookie was the sign-in:
// every new value counts. So a website that keeps its sign-in in Local Storage may ask for it in the project, and stays signed in there from then on: from its first changed cookie on the project has all of it.
//
// UNKNOWN IS NOT THE WORKSPACE'S. A profile with no row (its project was deleted, or it was moved; or the server ended before a browser could hand over what is a project's by now, or while nobody could say whose it is: session.js) may have a project's sign-ins in it: it gives up what it has. Those from before the lines were written
// down once (forget.js).
import fs from "node:fs";
import path from "node:path";
import { beginProfile, carrySiteData, dropDatabases, dropSiteData, inOrder, localStorageDir, originsWithDatabase, profileInitialized, profileLockAlive } from "../browser-profiles.js";
import * as store from "../store.js";
import { standingOf } from "./apart.js";
import { siteDataDir, workspaceProfiles } from "./forget.js";
import { TooMuch, leveldbKeys } from "./leveldb-keys.js";
import { homeOf, websiteOfHost } from "./rules.js";
import { NOBODY, addChores, changedAfter, choresAfter, cookieIsUnder, cookiesOf, copiesOf, cutsOf, dropCopy, dropProfile, hostOf, importedOrigins, lastChange, noteChanged, openChanges, partitionOf, placeOf, profileOf, profilesHeld, seenOf, setProfile, setSeen, sweptUpTo } from "./stock.js";

const free = async (dir) => !(await profileLockAlive(dir));
// Whose state a profile has, and how far it is; null = nobody knows. The two of a workspace are its own, whoever made them.
const rowOf = (dir, workspaceId) => profileOf(dir) ?? (workspaceProfiles(workspaceId).includes(dir) ? { line: placeOf({ kind: "workspace", id: workspaceId }), chore: 0 } : null);

/** The line of a project (or, without one, of the workspace) as it is now; of one nobody knows anything about yet, that of the workspace: to take from, and nothing is given back meanwhile (session.js). Its folder is made here when it is due. Only inside `inOrder`, and like everything here only with the stock open. */
export async function lineNow({ workspaceId, projectId }) {
  const workspace = placeOf({ kind: "workspace", id: workspaceId });
  if (!projectId) return workspace;
  const dir = siteDataDir(projectId), line = placeOf({ kind: "project", id: projectId });
  if (!store.getProject(projectId) || standingOf(projectId) !== "apart") return workspace;
  if (fs.existsSync(dir)) return line;
  const sources = [], seen = lastChange(), unsure = openChanges(workspace).filter((site) => !isOwned(projectId, site));
  // One that is in use would be copied half: left out. What a website lost by that it asks for again.
  for (const p of workspaceProfiles(workspaceId)) if (profileInitialized(p) && rowOf(p, workspaceId)?.line === workspace && await free(p)) sources.push(p);
  if (!store.getProject(projectId)) return workspace; // deleted meanwhile: nothing begins for it any more
  const coming = `${dir}.new`;
  fs.rmSync(coming, { recursive: true, force: true });
  beginProfile(coming);
  for (const p of sources) carrySiteData(p, coming);
  // What is due in the workspace's state is due in its copy; but nothing comes to the project's own websites from there.
  const behind = Math.min(...(sources.length ? sources : [null]).map((p) => (p && rowOf(p, workspaceId)?.chore) ?? 0));
  addChores(line, choresAfter(workspace, behind).filter((c) => !isOwned(projectId, new URL(c.origin.split("/^")[0]).hostname)).map(({ kind, origin, items }) => ({ kind, origin, items })));
  setProfile(dir, line, 0); // before the folder is there: the chores of its own websites are still to be done
  setSeen(dir, seen);
  noteChanged(line, unsure);
  fs.renameSync(coming, dir);
  return line;
}
export const lineOf = (whose) => inOrder(() => lineNow(whose));

const cleared = (line, at, until = Infinity) => choresAfter(line, at).filter((c) => c.kind === "clear" && c.id <= until).map((c) => c.origin);
// `from` into `to`, which is `at` chores far, and is as far as `from` then → whether the Local Storage of `from` is in it now.
function carry(from, to, { line, chore, at }) {
  if (chore > at) dropDatabases(to, cleared(line, at, chore));
  return carrySiteData(from, to, { whole: chore > at });
}
/** `{ any, has(site) }`: the websites whose cookies a browser of this project gets are of another state than a Local Storage that knows of them up to `since` (stock.js `changed`): changed in the workspace, where they come from there; or
 *  the project has them from one of its browsers whose Local Storage is not back, or has them no more. */
export function outdated({ workspaceId, projectId }, since) {
  const place = placeOf({ kind: "project", id: projectId }), copies = copiesOf(place);
  const [there, here] = [placeOf({ kind: "workspace", id: workspaceId }), place].map((p) => changedAfter(p, since)), turned = new Set(here.filter((c) => c.open).map((c) => c.site)), changed = new Set(there.map((c) => c.site));
  // -1: any of those it does not have to itself may be somebody else's.
  return { any: since < 0 || turned.size + changed.size > 0, has: (site) => turned.has(site) || ((since < 0 || changed.has(site)) && !copies.has(site) && !isOwned(projectId, site)) };
}
/** What a profile has of these websites, by origin or storage key; null: nobody can say (originsIn). */
export const storedOf = (profile, sites) => (sites.any ? originsIn(profile)?.filter((o) => hostsIn(o).some((h) => sites.has(websiteOfHost(h)))) ?? null : []);
// The same of a profile at rest: one nobody can look into gives up its Local Storage, and has nothing then.
const storedAtRest = (profile, sites) => storedOf(profile, sites) ?? (dropSiteData(profile), []);
const ownDir = (projectId) => (projectId ? siteDataDir(projectId) : null);
// The folder of a project is on its line, whatever was written down of it: but for one nobody can look into.
const stockRows = ({ line, workspaceId, projectId }) => (dir) => { const row = rowOf(dir, workspaceId); return dir === ownDir(projectId) && row?.line !== NOBODY ? { line, chore: row?.chore ?? 0 } : row; };
const stocksOf = (line, projectId, stocks) => (projectId && line === placeOf({ kind: "project", id: projectId }) ? [ownDir(projectId)] : stocks);

/** Before a browser starts on `profile`: what the others of its line have, if it is fresher. `first`: older profiles of the same chat, read only into a new one. A profile that comes from
 *  another line, or from nobody knows where, gives up what it has, and one of a project what is older than the cookies it is to get. `goesOn`: `{ line, chore }` of a profile that stands on no line, from the only one who knows. `alone()`: asked at the end, whether it
 *  stands on none from now on (session.js standAlone). With it `seen` and `unsure` of the one before, `stays`: somebody is signed in there who is so nowhere else, so nothing of a stock comes in; `late`: websites the place has a later sign-in of, `brought`: by an import. → `{ line, chore, seen, stale, unsure }`; `stale`: what is to be cleared in the browser once it runs, then its Local Storage
 *  is as new as `seen`; `line` null: its place was deleted meanwhile; `unsure`: what it has of the workspace that is older than the cookies already. */
export const takeOver = ({ profile, workspaceId, projectId, stocks, first = [] }, { goesOn: known = null, alone = () => false } = {}) => inOrder(async () => {
  const line = await lineNow({ workspaceId, projectId }), swept = sweptUpTo(line), used = profileInitialized(profile), row = known ?? rowOf(profile, workspaceId);
  const goesOn = used && row?.line === line && row.chore >= swept, stockRow = stockRows({ line, workspaceId, projectId });
  if (used && !goesOn) dropSiteData(profile);
  let at = goesOn ? row.chore : swept, since = goesOn ? seenOf(profile) : Infinity, own = Boolean(goesOn && known);
  for (const from of goesOn && known?.stays ? [] : [...(used ? [] : first), ...stocksOf(line, projectId, stocks)]) {
    if (!profileInitialized(from) || !(await free(from))) continue;
    const there = stockRow(from);
    if (there?.line !== line || there.chore < at) continue;
    if (carry(from, profile, { line, chore: there.chore, at })) own = false;
    at = there.chore;
    since = Math.min(since, seenOf(from));
  }
  // Deleted meanwhile: nothing is written down for it any more, and what the profile has is nobody's.
  if (projectId ? !store.getProject(projectId) : !store.getWorkspace(workspaceId)) { dropSiteData(profile); dropProfile(profile); return { line: null, chore: 0, seen: 0, stale: [], unsure: [] }; }
  const theirs = line !== placeOf({ kind: "workspace", id: workspaceId }), seen = lastChange(), sites = theirs ? outdated({ workspaceId, projectId }, since) : { any: own && known.late.size > 0, has: (site) => known.late.has(site) };
  const does = new Set(choresAfter(line, at).map((c) => c.origin)), done = (origin) => !theirs && does.has(origin) && hostsIn(origin).some((h) => known.brought.has(websiteOfHost(h))); // an import is due there
  const stale = [...new Set([...storedAtRest(profile, sites), ...(sites.any ? choresAfter(line, at) : []).filter((c) => c.kind === "set" && hostsIn(c.origin).some((h) => sites.has(websiteOfHost(h)))).map((c) => c.origin)])].filter((origin) => !done(origin));
  // Of what is due, the databases go here: a browser clears only those it has once opened itself, and it finds one that came as files when the page asks for it (measured).
  dropDatabases(profile, [...cleared(line, at), ...stale]);
  if (alone() && !theirs) dropProfile(profile); else { setProfile(profile, line, at); setSeen(profile, -1); }
  return { line, chore: at, seen: own ? known.seen : seen, stale, unsure: theirs ? [] : own ? known.unsure : openChanges(line) };
});

const giveUp = (profile) => { dropSiteData(profile); dropProfile(profile); };
/** After the browser on `profile` has ended: back into the stocks of its line. On that of the workspace only as long as its place is on it too; if not, what it has belongs to nobody: it goes at once, and does not lie
 *  there until the next start. `line`: null = nobody's. `may`: asked at the end: has no other browser gone on with this profile? → whether its Local
 *  Storage is what one of them has now. */
export const giveBack = ({ profile, workspaceId, projectId, stocks, line, knows: seen = -1 }, may = () => true) => inOrder(async () => {
  if (!profileInitialized(profile) || !(await free(profile)) || !may()) return false;
  const theirs = Boolean(projectId) && line === placeOf({ kind: "project", id: projectId });
  if (!line || (!theirs && await lineNow({ workspaceId, projectId }) !== line)) { giveUp(profile); return false; }
  const row = profileOf(profile);
  if (row?.line !== line) return false; // its place was deleted meanwhile
  if (theirs) setSeen(profile, seen);
  let taken = false, inside = false;
  const stockRow = stockRows({ line, workspaceId, projectId });
  for (const to of stocksOf(line, projectId, stocks)) {
    if (!(await free(to))) continue;
    if (profileOf(profile)?.line !== line) return false; // or just now
    let there = !profileInitialized(to) ? { line, chore: 0 } : stockRow(to);
    if (there?.line === NOBODY) { dropSiteData(to); there = { line, chore: 0 }; } // a stock nobody can say anything about (seed.js, `inStock`): it begins anew here
    if (there?.line !== line || there.chore > row.chore) continue;
    beginProfile(to);
    const before = theirs ? seenOf(to) : 0;
    if (seen > before) dropDatabases(to, storedAtRest(to, outdated({ workspaceId, projectId }, before))); // this browser has cleared them, or never had them
    const now = carry(profile, to, { line, chore: row.chore, at: there.chore });
    setProfile(to, line, row.chore);
    if (theirs) setSeen(to, now ? seen : Math.min(seen, before));
    inside ||= now;
    taken = true;
  }
  // Something was taken out of the line while an agent was in it to the end: it is still in there, and nobody needs it any more.
  if (taken && cleared(line, row.chore).length) giveUp(profile);
  else if (!taken && theirs) giveUp(profile); // further behind than the project's folder: the next browser takes it all from there
  return inside || workspaceProfiles(workspaceId).includes(profile);
});

/** A browser of a project that began on the line of its workspace, and now has what the project's says, up to `chore`: it goes on with that one, or what changes in it from here on would be nobody's.
 *  Only as long as nobody has given anything back there, for that would be newer than what it has. `may`: asked at the end, when nothing comes in between any more. → the line, or null. */
export const moveOver = ({ profile, projectId, knows, unsure }, chore, may) => inOrder(() => {
  const line = placeOf({ kind: "project", id: projectId }), stock = profileOf(siteDataDir(projectId));
  if (stock?.line !== line || stock.chore !== 0 || !may()) return null;
  setProfile(profile, line, chore);
  setSeen(profile, knows);
  noteChanged(line, unsure.filter((site) => !isOwned(projectId, site)));
  return line;
});

/** Taken out by a person, so it shall not lie about in the profiles at rest either: those of chats and agents on these lines give up what they have, and take the rest from the stock when they start again. Where it lies
 *  in the folder of a project's container, programs there can read it. The stocks themselves stay (README.md). `busy(profile)`: a browser is about to start there, runs, or has just ended: it does what is due by itself, or gives back what it has first. */
export const giveUpAtRest = (lines, busy) => inOrder(async () => {
  let failed = 0;
  for (const line of lines) {
    // On the line of the workspace, the profile of a project's own browser is a stock (devtools/user-browser.js); on a project's line that is its folder alone.
    const atRest = line.startsWith("ws:") ? /^chat-/ : /^(chat|proj)-/;
    for (const profile of profilesHeld(line)) if (atRest.test(path.basename(profile)) && await free(profile) && !busy(profile)) try { giveUp(profile); } catch { failed++; }
  }
  if (failed) console.warn(`[logins] ${failed} browser profiles at rest could not be cleared`);
});

// ── A website becomes a project's own ────────────────────────────────────────────────────────────────────────────────────────
const origin = (scheme, host, port) => { try { const u = new URL(`${scheme}://${host}${port > 0 ? `:${port}` : ""}`); return u.host ? u.origin : null; } catch { return null; } };
// The hosts of an origin or a storage key: its own, and that of the page around it.
const hostsIn = (key) => key.split(/\/\^\d*/).flatMap((u) => { try { return [new URL(u).hostname]; } catch { return []; } });
/** Every origin that has something in this profile, and every storage key of a frame. Read from its files, so nobody has to guess the hosts of a website; a program in a project container can write any name there, and one that is no website's is nobody's.
 *  null: its files would take more to read than anybody's (leveldb-keys.js). That is not "nothing there": who asks lets the whole Local Storage go. */
export function originsIn(profile) {
  const found = new Set(originsWithDatabase(profile));
  try {
    for (const bytes of leveldbKeys(localStorageDir(profile))) {
      const key = /^(?:META:|METAACCESS:|_)(https?:\/\/[^\0]+)/.exec(bytes.subarray(0, 2_048).toString("latin1"))?.[1];
      try { if (key && new URL(key.split("/^")[0]).origin === key.split("/^")[0]) found.add(key); } catch { /* nobody's */ }
    }
  } catch (e) { if (!(e instanceof TooMuch)) throw e; console.warn("[logins] the Local Storage of a browser profile is too large to look into: it begins anew"); return null; }
  return [...found];
}
// Of a stock, where a browser may be running: one nobody can look into is nobody's from now on. No browser takes anything from it, and the next that ends there begins it anew (giveBack).
const inStock = (dir) => originsIn(dir) ?? (setProfile(dir, NOBODY, 0), []);
/**
 * What is cleared of `site` in the Local Storage of `place`: every origin of it that is known. `hosts`: from the addresses of the login; the others are read from the cookies of the place, and `stored`: from the profiles that
 * hold its state (originsIn). Those of a page around, or of a frame in it, are named by their storage key (`<origin>/^0<website around>`).
 */
function known(place, stored, site, hosts = []) {
  const cookies = cookiesOf(place).map((r) => r.cookie).filter((c) => cookieIsUnder(c, site));
  const below = (host) => host === site || host.endsWith(`.${site}`);
  const found = new Set();
  const both = (host, port) => { for (const scheme of ["https", "http"]) found.add(origin(scheme, host, port)); };
  for (const host of [site, `www.${site}`, ...hosts.filter(below)]) both(host);
  for (const c of cookies) {
    const host = hostOf(c.domain), around = partitionOf(c)?.topLevelSite;
    if (around) { const own = origin("https", host, c.sourcePort); if (own) found.add(`${own}/^0${around}`); } else { both(host); both(host, c.sourcePort); }
  }
  for (const o of [...stored, ...importedOrigins(place, site)]) if (hostsIn(o).some(below)) found.add(o);
  found.delete(null);
  return [...found];
}
/** Before the rows say so (a break in between is made up for with the next state). */
export function clearInLine(projectId, workspaceId, sites, hosts) {
  const stored = [...workspaceProfiles(workspaceId), siteDataDir(projectId)].flatMap(inStock);
  addChores(placeOf({ kind: "project", id: projectId }), sites.flatMap((site) => known(placeOf({ kind: "workspace", id: workspaceId }), stored, site, hosts).map((o) => ({ kind: "clear", origin: o }))));
}

// ── A person replaces or removes a website ───────────────────────────────────────────────────────────────────────────────────
/** Whether an origin (or a storage key) lies under one of these websites. */
export const originIsUnder = (origin, sites) => hostsIn(origin).some((host) => sites.some((site) => host === site || host.endsWith(`.${site}`)));
/** Whether this website, or the one it lies under, is among the project's own ones. */
export const isOwned = (projectId, site) => store.ownedLogins(projectId).some((own) => site === own || site.endsWith(`.${own}`));
// The projects of a workspace that have a Local Storage of their own, and no sign-in of their own for this website.
const withLines = (workspaceId, site) => store.listProjects(workspaceId).map((p) => p.id).filter((p) => fs.existsSync(siteDataDir(p)) && !isOwned(p, site));
/**
 * The workspace has another sign-in at `site` since `at`, a new one or none: its projects have that one too from the next browser on. What they have of the website in a copy goes, cookies and (`storage`) Local Storage; but
 * not where it is a project's own, nor where somebody has signed in later in the project: `signedIn(place, site)` says when, if anybody knows, else the cut does (stock.js), which is as late as it was written down.
 */
export function reachProjects(workspaceId, site, at, { storage = true, signedIn = () => 0 } = {}) {
  const lines = withLines(workspaceId, site);
  for (const { id } of store.listProjects(workspaceId)) {
    const place = placeOf({ kind: "project", id }), cut = cutsOf(place).get(site) ?? 0;
    if (isOwned(id, site) || (signedIn(place, site) || cut) > at) continue;
    if (storage && lines.includes(id)) addChores(place, known(place, inStock(siteDataDir(id)), site).map((origin) => ({ kind: "clear", origin })));
    const owned = store.ownedLogins(id);
    dropCopy(place, site, copiesOf(place).has(site) ? cookiesOf(place, 0).filter((r) => homeOf(r.cookie, owned) === site).map((r) => r.key) : [], { anew: true }, cut > at ? cut + 1 : at);
  }
}
/**
 * The chores (stock.js) that make the Local Storage of `site` what a person has brought, `storage` = `[{ origin, items }]`, or empty. In a workspace also in the lines of its projects, which began as copies of
 * its own: but for those the website belongs to. Only inside `inOrder`, or a line could be begun in between, and before the cookies of the place change.
 */
export function choresFor({ kind, id }, site, storage = []) {
  const workspaceId = kind === "workspace" ? id : store.getProject(id).workspaceId, shared = known(placeOf({ kind: "workspace", id: workspaceId }), workspaceProfiles(workspaceId).flatMap(inStock), site), place = placeOf({ kind, id });
  const projects = kind === "project" ? [id] : withLines(id, site);
  const lines = new Map([[place, shared], ...projects.map((p) => { const line = placeOf({ kind: "project", id: p }); return [line, [...shared, ...known(line, inStock(siteDataDir(p)), site)]]; })]);
  return [...lines].flatMap(([line, origins]) => [
    ...[...new Set([...origins, ...storage.map((s) => s.origin)])].map((origin) => ({ line, kind: "clear", origin })),
    ...storage.filter((s) => s.items.length).map(({ origin, items }) => ({ line, kind: "set", origin, items })),
  ]);
}
