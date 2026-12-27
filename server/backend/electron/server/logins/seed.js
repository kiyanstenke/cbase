// In an older version the sign-ins of a workspace lay as files in two profiles, that of its own browser and that of a `claude` started by hand. Once per workspace, before its first browser, they are taken over from there, Local Storage as files, and of the cookies each file into a throwaway profile, read
// out by a browser of its own in B. Not by the one that starts: that may run in a project's container, where anybody could change the file before it is read. Of a project's profiles nothing is taken
// over, in them the accounts were mixed.
//
// WHERE THEY CANNOT BE TOLD APART THEY ARE GIVEN TO NOBODY. An older version carried what a project was signed in to into these two profiles as well. So a workspace in which a project has a sign-in of its own (apart.js) begins with
// nothing: neither the cookies nor any Local Storage an older version left (`beginAnew`). Who says so is the gateway, and right after a start it may not have spoken yet: it is waited for, for a moment. A browser that starts
// before it is known gets no kept sign-ins, and nothing it has is kept (session.js); the next one asks again.
//
// A profile that is in use, or a browser that does not come up, is "not known": then the next start asks again. A browser that starts on the profile meanwhile empties it, so its cookies are set aside
// first (`unreadProfile`), and where that fails too it starts without its sign-ins (`stillUnread`, session.js). What is kept by then, signed out of, or replaced or removed by a person, is newer than any file.
import fs from "node:fs";
import { launchBrowser } from "../browser-launch.js";
import { beginProfile, carrySiteData, cookieFile, copyCookies, dropCookies, dropSiteData, inOrder, profileInitialized, profileLockAlive } from "../browser-profiles.js";
import { endGroup } from "../runtime/process-group.js";
import * as store from "../store.js";
import { saidWithin, standingOf } from "./apart.js";
import { readCookies } from "./browser-steps.js";
import { byHandProfile, throwawayProfile, unreadProfile, workspaceProfiles } from "./forget.js";
import { NOBODY, cookieIsUnder, cookieKey, cookiesOf, cutsOf, dropProfile, goneOf, placeOf, profilesHeld, saveCookies, seededAt, setProfile, setSeeded } from "./stock.js";

/** So long a browser waits for the gateway after the update: the first one, the others no longer than that (apart.js). */
export const SAID_MS = 10_000;

async function cookiesIn(profile) {
  const dir = throwawayProfile();
  let proc = null;
  try {
    copyCookies(profile, dir);
    const { gate } = await launchBrowser({ profileDir: dir, window: { w: 800, h: 600 }, onProcess: (p) => { proc = p; } });
    const cookies = await readCookies(gate);
    gate.close();
    return cookies;
  } finally {
    if (proc) await endGroup(proc, { graceMs: 1_000 });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Does a browser that starts on `profile` now destroy what nobody has read? */
export const stillUnread = (workspaceId, profile) => profile === workspaceProfiles(workspaceId)[0] && !seededAt(placeOf({ kind: "workspace", id: workspaceId })) && Boolean(cookieFile(profile)) && !cookieFile(unreadProfile(workspaceId));

/** → promise: whether a browser may begin with what is kept; false: whose it is nobody can say yet. */
export async function seedWorkspace(workspaceId) {
  const place = placeOf({ kind: "workspace", id: workspaceId }), gone = () => !store.getWorkspace(workspaceId), standings = () => store.listProjects(workspaceId).map((p) => standingOf(p.id));
  if (seededAt(place)) return true;
  const anything = [...workspaceProfiles(workspaceId), byHandProfile(workspaceId)].some(profileInitialized) || cookieFile(unreadProfile(workspaceId)) || profilesHeld(place).length;
  if (anything && !standings().includes("apart") && standings().includes("unknown")) await saidWithin(SAID_MS);
  return inOrder(async () => {
    if (seededAt(place)) return true; // another browser was faster
    const now = anything ? standings() : [];
    if (now.includes("apart")) { await beginAnew(workspaceId, place); return true; }
    if (now.includes("unknown")) return false;
    let whole = true;
    const files = [], found = new Map(), aside = unreadProfile(workspaceId), [own, stock] = workspaceProfiles(workspaceId), byHand = byHandProfile(workspaceId);
    if (!profileInitialized(stock) && profileInitialized(byHand) && !(await profileLockAlive(byHand)) && !gone()) { beginProfile(stock); carrySiteData(byHand, stock); }
    for (const profile of [cookieFile(aside) ? aside : own, byHand]) {
      const file = cookieFile(profile);
      if (!file) continue;
      if (await profileLockAlive(profile)) whole = false; else files.push({ profile, ...file });
    }
    for (const { profile } of files.sort((a, b) => a.changedAt - b.changedAt)) {
      try { for (const c of await cookiesIn(profile)) found.set(cookieKey(c), c); } catch (e) {
        whole = false;
        console.warn("[logins] the sign-ins of an older version could not be read yet:", e?.code || "the browser did not answer");
        if (profile === own && !gone()) try { copyCookies(own, aside); } catch { /* stillUnread says so */ }
      }
    }
    if (gone()) return false; // deleted while something was waited for, as above: nothing comes back
    const signedOut = goneOf(place), cut = [...cutsOf(place).keys()], there = new Set(cookiesOf(place).map((r) => r.key));
    saveCookies(place, { put: [...found].filter(([key, c]) => !there.has(key) && !signedOut.has(key) && !cut.some((site) => cookieIsUnder(c, site))).map(([, c]) => c) });
    if (!whole) return true;
    setSeeded(place);
    fs.rmSync(aside, { recursive: true, force: true });
    return true;
  });
}
// Every profile of the workspace gives up its Local Storage before a browser takes anything from it: those of chats at their next start, for nobody says any more whose they are, and the two stocks when they are free (site-data.js
// giveBack). So does that of a person's own `claude`, but its cookies stay: they go nowhere from there.
async function beginAnew(workspaceId, place) {
  const [own, stock] = workspaceProfiles(workspaceId);
  for (const profile of profilesHeld(place)) dropProfile(profile);
  for (const profile of [own, stock, byHandProfile(workspaceId)]) {
    if (profile === own) setProfile(profile, NOBODY, 0);
    if (profileInitialized(profile) && !(await profileLockAlive(profile))) { dropSiteData(profile); if (profile === own) dropCookies(profile); }
  }
  if (!store.getWorkspace(workspaceId)) return;
  setSeeded(place);
  fs.rmSync(unreadProfile(workspaceId), { recursive: true, force: true });
  console.warn("[logins] a workspace begins without the sign-ins of an older version: one of its projects has a login of its own, and whose they are cannot be told apart");
}
