// Chromium profiles of the Playwright browsers (one browser per chat).
//
// A Chromium profile tolerates exactly ONE browser: at start Chromium creates <profile>/SingletonLock as a symlink to "<host>-<pid>"
// and otherwise aborts: "Failed to create a ProcessSingleton for your profile directory" (exit code 21). Once all chats of a
// workspace pointed at the same profile, so the second chat browsing at the same time got no browser at all. Hence: a profile of
// its own per chat (flat as "chat-<chatId>"). This is also the way @playwright/mcp
// itself names: "A persistent profile can only be used by one browser instance at a time ... point it at a distinct --user-data-dir."
//
// What is kept from one browser to the next does not hang on the profile:
//   - COOKIES go over the debugging pipe, never as a file (logins/session.js): each browser gets them at its start, a resting profile carries none
//     (`dropCookies`). A file from a project container is never read. The one exception is a workspace's own profile from before (`copyCookies`).
//   - LOCAL STORAGE and INDEXEDDB go as files, here: `carrySiteData` from one profile into another, "the fresher wins" per store. Between which ones, and
//     what is left out: logins/site-data.js.
// "All or nothing" would delete foreign logins: a chat that had merely opened some page would carry its old state over the newer one.
//
// IN THE RUNTIME FOLDER: the chat profile of a relocated project lives in `<data>/projects/<pid>/playwright-profiles`, mounted rw
// in the project container, the stock flat in B. A link the container creates there would divert every path writer outside:
// a link in the place of a temp file made the copying overwrite any file of B (without any race), one at an intermediate folder created folders
// and files outside; conversely the way back into the stock read a link to a file of B and carried it into the runtime folder on the next run.
// So when a side lies in a runtime folder, copy, clone, delete, rename and create go through runs/runtime-write.js (descriptor, no
// link, temp O_EXCL in the pinned folder); otherwise (flat place, the local server) with exactly the calls as before. This leaf
// imports neither store nor docker.
// Guards: server/backend/test/runtime-write.test.js ("browser-profiles ..."), runtime-write-guard.test.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  renameInRuntimeFolder, removeInRuntimeFolder, cloneWithoutReference, copyInRuntimeFolder, createFolderInRuntimeFolder,
  readFromRuntimeFolder, writeInRuntimeFolder,
} from "./runs/runtime-write.js";
import { withoutWarnings } from "./browser-warnings.js";

const CHAT_PREFIX = "chat-";

// Skipped when copying a whole tree (replaceTree): caches are large and worthless, the singleton/DevTools files describe a RUNNING
// instance and would block a browser using the copy at once.
export const SKIP_WHEN_CLONING = new Set([
  "Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache",
  "ShaderCache", "GrShaderCache", "GraphiteDawnCache", "component_crx_cache", "extensions_crx_cache",
  "Crashpad", "CrashpadMetrics", "Service Worker", "Safe Browsing", "OptimizationHints",
  "SingletonLock", "SingletonSocket", "SingletonCookie", "DevToolsActivePort", "cbase-tabs.json",
  "lockfile", "Last Version", "RunningChromeVersion",
]);

// What a website keeps of a sign-in beside its cookies. Deliberately NOT here: `Login Data` and `Web Data`, the stores of Chrome's own
// password manager and form autofill. The key of a profile here is a public one (`--password-store=basic`, `--use-mock-keychain`), so a password saved in one
// chat would lie readable in every profile it travelled to. The manager is off besides (prepareStreamedProfile); files from before stay where they are.
//
// A LevelDB is consistent only as a WHOLE: CURRENT and MANIFEST refer to specific file numbers. Mixing files of two different
// instances destroys it, so the unit of comparison is the database, not the file in it. (A Chromium without `--disable-field-trial-config` keeps both stores in SQLite files of
// other names, which nothing here knows; every browser of cbase has the switch.)
const LOCAL_STORAGE = "Default/Local Storage/leveldb";
// The CHILDREN of this folder are each a unit of their own (one LevelDB per origin): carried one by one, so foreign origins are kept.
const INDEXED_DB = "Default/IndexedDB";
// Everything a website can leave in a profile, for a profile that changes sides (`dropSiteData`).
const SITE_STORES = ["Local Storage", "LocalStorage", "IndexedDB", "WebStorage", "Session Storage", "Service Worker", "File System", "databases"].map((n) => `Default/${n}`);
const COOKIE_FILES = ["Default/Cookies", "Default/Network/Cookies"].flatMap((f) => ["", "-journal", "-wal", "-shm"].map((end) => f + end));
// Session Storage is deliberately left out: it only lasts for the life of a tab.

// A streamed browser shows its whole window (browser-display.js), so four things of Chrome's own UI are wrong there:
// - its own frame draws minimize, maximize and close into the tab strip — and close would end the session under the viewer. With
//   the system title bar (browser.custom_chrome_frame false) the window manager draws the frame, and on our display it draws none
//   (openbox, decor no);
// - after a hard end (a deploy swaps the container, the idle stop, a crash) it offers "Restore pages?" — cbase restores the tabs
//   itself (cbase-tabs.json), and --disable-session-crashed-bubble no longer suppresses the bubble. Chromium decides it from
//   profile.exit_type / profile.exited_cleanly, which it sets to "Crashed" at every start and to "Normal" only at a clean end;
// - it can be set to continue where one left off (its own settings, or a later version by default): then every tab would be there twice;
// - it offers to save passwords, addresses and cards. The profile is encrypted with a public key (see INDEXED_DB above) and every agent of the
//   chat drives this browser: nothing typed here may end up in it.
// Set in the profile before every start (a profile Chromium already wrote keeps all its other preferences); a Preferences file
// that is no JSON stays Chromium's. In a project's runtime folder through the descriptor (runs/runtime-write.js), as every other
// write into a profile there.
const PREFERENCES_MAX = 16 * 1024 * 1024;
const objectOr = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
const STREAMED = Object.freeze({
  credentials_enable_service: false,
  browser: { custom_chrome_frame: false },
  session: { restore_on_startup: 5 }, // 5 = a new tab, 1 = the last session
  profile: { exit_type: "Normal", exited_cleanly: true, password_manager_enabled: false },
  autofill: { profile_enabled: false, credit_card_enabled: false },
});
// `wanted` over `prefs`, every other preference kept; the same object back if nothing differs.
function withPreferences(prefs, wanted) {
  let out = prefs;
  for (const [k, v] of Object.entries(wanted)) {
    const next = typeof v === "object" ? withPreferences(objectOr(prefs[k]), v) : v;
    if (next !== prefs[k]) out = { ...out, [k]: next };
  }
  return out;
}
export function prepareStreamedProfile(profileDir) {
  const folder = path.join(profileDir, "Default");
  const file = path.join(folder, "Preferences");
  if (!createFolderInRuntimeFolder(folder)) fs.mkdirSync(folder, { recursive: true });
  let text = null;
  // null outside a runtime folder: then B's own file.
  try { text = readFromRuntimeFolder(file, "utf8", { maxBytes: PREFERENCES_MAX }) ?? fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  let prior = {};
  try { prior = text ? JSON.parse(text) : {}; } catch { return false; }
  if (!prior || typeof prior !== "object" || Array.isArray(prior)) return false;
  const prefs = withoutWarnings(withPreferences(prior, STREAMED)); // a warning that was clicked away counts until the browser is closed
  if (prefs === prior) return true;
  const out = JSON.stringify(prefs);
  if (!writeInRuntimeFolder(file, out)) fs.writeFileSync(file, out);
  return true;
}

export const workspaceProfileDir = (root, workspaceId) => path.join(root, workspaceId || "default");
export const chatProfileDir = (root, chatId) => path.join(root, CHAT_PREFIX + chatId);
// Inverse: "chat-<id>" -> <id>, otherwise "".
export const chatIdOfProfile = (dirName) => (dirName.startsWith(CHAT_PREFIX) ? dirName.slice(CHAT_PREFIX.length) : "");
// The parts of a profile folder: "chat-<chatId>" is the main agent's browser, "chat-<chatId>-agent-<agentId>" that of a subagent or
// workflow agent (runs/agents.js, profileKey); everything else (the workspace stock) has no chat. A chat id is a UUID and never carries "-agent-": the first hit separates.
const AGENT_SEPARATOR = "-agent-";
export function profileParts(dirName) {
  const rest = chatIdOfProfile(String(dirName || ""));
  const i = rest.indexOf(AGENT_SEPARATOR);
  if (!rest || i === 0) return { chatId: "", agentId: "" };
  return i < 0 ? { chatId: rest, agentId: "" } : { chatId: rest.slice(0, i), agentId: rest.slice(i + AGENT_SEPARATOR.length) };
}

// ── Locks ───────────────────────────────────────────────────────────────────
// Does the process entered in SingletonLock still hold? The symlink points to "<hostname>-<pid>"; a lock without a living process is
// the corpse of a crashed run and blocks the next browser of this chat.
//
// WHOSE PID: the pid holds in the namespace of the machine named in the hostname. A Chromium in the project container (hostname
// `cbp-<n>`) writes the pid of ITS namespace; in B the same number means something else or nothing, and `process.kill` in B would
// delete the lock of a LIVING browser (two Chromium on one profile). So the hostname decides:
//   own (os.hostname(), as Chromium writes it through gethostname) => as before, `process.kill(pid, 0)`;
//   a foreign one => the seam (`setProfileLockSeam`, set in server.js from projectbox/browser-network.js; this leaf imports neither
//     store nor docker). It gets `{ host, pid, mtime }` (mtime: lstat of the SingletonLock link) and answers `null`
//     ("not mine, as before": always without the ops marker, and for every hostname that is not a project container's: a former
//     user container carries a different name after every deploy, and its corpses must keep falling), `false` (dead: a `cbp-<n>`
//     without an instance row with a READABLE store, and a lock older than the last start of its container), `true` (unknown =>
//     alive: an unreadable store, docker without a verdict) or a promise (docker inspect/exec <c>
//     kill -0 <pid> in the instance whose hostname it is).
// Unset, every lock is "as before" (unit tests, the local server).
//
// The verdict is immediate (`true`/`false`) or a promise. Every reader waits for it, without execFileSync, so the event loop does not stand (a `docker exec`
// costs 83 ms at the median). A FOREIGN lock would block Chromium at its start; its own corpse in a project container (same hostname, dead process) it
// clears itself (ProcessSingleton).
let lockSeam = null;

/** Sets the seam `({ host, pid, mtime }) -> null | boolean | Promise<boolean>` for foreign hostnames; `null` takes it back. */
export function setProfileLockSeam(fn) {
  lockSeam = typeof fn === "function" ? fn : null;
}

// The symlink, taken apart. A hostname itself carries "-" (cbp-12): split at the LAST one.
function lockOf(dir) {
  let target = "";
  try { target = fs.readlinkSync(path.join(dir, "SingletonLock")); } catch { return null; }
  const i = target.lastIndexOf("-");
  // mtime of the link itself (lstat): when the lock was set, for the seam (older than the container's start => dead). Unreadable: 0
  // (the seam then decides without it).
  let mtime = 0;
  try { mtime = fs.lstatSync(path.join(dir, "SingletonLock")).mtimeMs; } catch { mtime = 0; }
  return { target, host: i > 0 ? target.slice(0, i) : "", pid: Number(target.slice(i + 1)), mtime };
}

const pidAliveHere = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; }
};

// The verdict: `{ alive, target }`; `alive` is `true`/`false` or a promise; `target` the symlink the verdict was based on (null without a lock).
function lockVerdict(dir) {
  const s = lockOf(dir);
  if (!s) return { alive: false, target: null };
  if (!Number.isInteger(s.pid) || s.pid <= 0) return { alive: false, target: s.target };
  if (lockSeam && s.host !== os.hostname()) {
    let u = null;
    try { u = lockSeam({ host: s.host, pid: s.pid, mtime: s.mtime }); } catch { u = true; } // a throwing seam: unknown => alive
    if (u !== null && u !== undefined) return { alive: typeof u === "boolean" ? u : Promise.resolve(u).then(Boolean, () => true), target: s.target };
  }
  return { alive: pidAliveHere(s.pid), target: s.target };
}

async function lockHolderAlive(dir) {
  return Boolean(await lockVerdict(dir).alive);
}

const LOCK_FILES = ["SingletonLock", "SingletonSocket", "SingletonCookie", "DevToolsActivePort"];
const deleteLock = (dir) => {
  for (const f of LOCK_FILES) {
    try { if (!removeInRuntimeFolder(path.join(dir, f))) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* ignore */ }
  }
};

// Does the lock stand with a living process? The end of a browser waits for it (browsers.js endOf). Asynchronous: the lock of a project
// container asks docker.
export function profileLockAlive(dir) {
  return lockHolderAlive(dir);
}

// Remove orphaned locks, but only those of a dead process. Pulling the lock from a living browser would let two Chromium instances
// onto the same profile: exactly the profile damage the lock exists against.
// Asynchronous: between verdict and delete docker may have been asked; if a DIFFERENT lock stands there meanwhile (a new
// browser), it stays.
export async function releaseStaleLocks(dir) {
  const { alive, target } = lockVerdict(dir);
  if (await alive) return false;
  if (target !== null && lockOf(dir)?.target !== target) return false;
  deleteLock(dir);
  return true;
}

// ── Copying ─────────────────────────────────────────────────────────────────
const mtimeOf = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// "Fresher" with 1 ms of play. Timestamps survive a copy only to the millisecond (the source had e.g. ...672.5603 ms, the copy ...673);
// without play the copy would count as fresher than its original and the first reconciliation would write back although nothing
// changed. Some file systems are coarser anyway; real changes lie seconds apart.
const isNewer = (src, dst) => mtimeOf(src) > mtimeOf(dst) + 1;

// Newest change of a FILE within a tree: the comparison value for a whole database. Not of a folder: a copy keeps the times of the files, but its folders are new, so a
// profile that had just taken over the one stock counted as fresher than the other.
function newestMtime(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  let newest = 0;
  for (const e of entries) {
    const p = path.join(dir, e.name);
    const at = e.isDirectory() ? newestMtime(p) : mtimeOf(p);
    if (at > newest) newest = at;
  }
  return newest;
}

// Write alongside first, then rename: a failure in the middle of copying must not leave half a file.
//
// The source's timestamps are TAKEN OVER. Otherwise the mtime would mean "when copied" instead of "when did this login state arise": a
// chat that only caught up and did not browse at all would then be "fresher" than the stock and rewrite it on every run. With the time
// taken over both sides are equally old; only what Chromium really touched moves.
//
// If a side lies in a runtime folder (see top), runs/runtime-write.js copies: the fixed temp name here was a target the container
// could present as a link. A failure there leaves the target untouched as below.
function copyFileAtomic(src, dst) {
  try { if (copyInRuntimeFolder(src, dst, { times: true })) return; } catch { return; }
  const tmp = `${dst}.cbase-tmp`;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    const stat = fs.statSync(src);
    fs.copyFileSync(src, tmp);
    fs.utimesSync(tmp, stat.atimeMs / 1000, stat.mtimeMs / 1000);
    fs.renameSync(tmp, dst);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}

// Copy recursively, without caches/runtime files. Symlinks are skipped (in the profile they are only the singleton locks).
// If a side lies in a runtime folder (see top), runs/runtime-write.js clones: the walk never leaves the source, links stay behind as
// here, every file through its descriptor, every target folder in the area; and the answer says whether a folder was created (`false`:
// the source is a link, not a folder, or the path leads outside). Otherwise `undefined`.
function cloneTree(from, to) {
  try {
    const k = cloneWithoutReference(from, to, { omit: (name) => SKIP_WHEN_CLONING.has(name) });
    if (k) return k.kind === "folder";
  } catch { return false; }
  let entries = [];
  try { entries = fs.readdirSync(from, { withFileTypes: true }); } catch { return; }
  fs.mkdirSync(to, { recursive: true });
  for (const e of entries) {
    if (SKIP_WHEN_CLONING.has(e.name)) continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) cloneTree(src, dst);
    // Take over timestamps, for the same reason as in copyFileAtomic.
    else if (e.isFile()) {
      try {
        const stat = fs.statSync(src);
        fs.copyFileSync(src, dst);
        fs.utimesSync(dst, stat.atimeMs / 1000, stat.mtimeMs / 1000);
      } catch { /* ignore */ }
    }
  }
}

// Replace a folder as a WHOLE (tmp + rename), for self-consistent databases. In the runtime folder, delete and rename go through the
// pinned folders (see top): recursive `rmSync` would follow an intermediate folder that became a link.
const removeTree = (p) => { if (!removeInRuntimeFolder(p)) fs.rmSync(p, { recursive: true, force: true }); };
const renamePath = (from, to) => { if (!renameInRuntimeFolder(from, to)) fs.renameSync(from, to); };
// In the runtime folder without a cloned folder the target stays: a link in the place of the source (`.../leveldb -> /`) would
// otherwise have deleted the stock's store.
function replaceTree(src, dst) {
  const tmp = `${dst}.cbase-tmp`;
  try { removeTree(tmp); } catch {}
  if (cloneTree(src, tmp) === false) { try { removeTree(tmp); } catch {} return; }
  try { removeTree(dst); } catch {}
  try { renamePath(tmp, dst); } catch { try { removeTree(tmp); } catch {} }
}

// SQLite file with sidecars. A leftover -wal/-journal of the target belonged to the OLD database and would damage the new one on
// opening; so it must move along or go.
function copyDatabase(src, dst) {
  copyFileAtomic(src, dst);
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    if (fs.existsSync(src + suffix)) copyFileAtomic(src + suffix, dst + suffix);
    else { try { if (!removeInRuntimeFolder(dst + suffix)) fs.rmSync(dst + suffix, { force: true }); } catch {} }
  }
}

const at = (dir, rel) => path.join(dir, ...rel.split("/"));
/**
 * Local Storage and IndexedDB from one profile into another: per store the fresher side wins, and NOTHING is deleted in the target that the source does not know. `whole`: Local
 * Storage comes along even if the target's is the fresher one. The caller knows that no browser runs on either of them. → whether Local Storage came along.
 */
export function carrySiteData(from, to, { whole = false } = {}) {
  const local = at(from, LOCAL_STORAGE), comes = fs.existsSync(local) && (whole || newestMtime(local) > newestMtime(at(to, LOCAL_STORAGE)) + 1);
  if (comes) replaceTree(local, at(to, LOCAL_STORAGE));
  let entries = [];
  try { entries = fs.readdirSync(at(from, INDEXED_DB), { withFileTypes: true }); } catch { return comes; }
  for (const e of entries) {
    const src = path.join(at(from, INDEXED_DB), e.name), dst = path.join(at(to, INDEXED_DB), e.name);
    if (e.isDirectory()) { if (newestMtime(src) > newestMtime(dst) + 1) replaceTree(src, dst); } else if (e.isFile() && isNewer(src, dst)) copyFileAtomic(src, dst);
  }
  return comes;
}
export const localStorageDir = (dir) => at(dir, LOCAL_STORAGE);
// `https_shop.example.com_0.indexeddb.leveldb`: scheme, host, port (0: the usual one); of an address in brackets with `_` in the place of each colon (`http_[__1]_8080`).
const DB_FOLDER = /^(https?)_(.+)_(\d+)\.indexeddb\./;
// → the origin, or null. A program in a project container can give a folder any name, so one that is no website's is nobody's.
function originOfFolder(name) {
  const [, scheme, host, port] = DB_FOLDER.exec(name) || [];
  if (!scheme) return null;
  try {
    const u = new URL(`${scheme}://${/^\[.*\]$/.test(host) ? host.replaceAll("_", ":") : host}${port === "0" ? "" : `:${port}`}`);
    return u.href === `${u.origin}/` ? u.origin : null;
  } catch { return null; }
}
/** The origins that have an IndexedDB in this profile. */
export function originsWithDatabase(dir) {
  let names = [];
  try { names = fs.readdirSync(at(dir, INDEXED_DB)); } catch { return []; }
  return [...new Set(names.map(originOfFolder).filter(Boolean))];
}
/** The IndexedDB of these origins goes, as files: `carrySiteData` never deletes one. */
export function dropDatabases(dir, origins) {
  let names = [];
  try { names = fs.readdirSync(at(dir, INDEXED_DB)); } catch { return; }
  const gone = new Set(origins);
  for (const n of names) if (gone.has(originOfFolder(n))) removeTree(path.join(at(dir, INDEXED_DB), n));
}
/** Everything a website left in this profile, but for the cookies: the profile belongs to somebody else from now on. */
export function dropSiteData(dir) { for (const rel of SITE_STORES) removeTree(at(dir, rel)); }
/** The cookies of a profile whose browser has ended; with the file also what SQLite leaves standing in it of deleted ones. */
export function dropCookies(dir) { for (const rel of COOKIE_FILES) removeTree(at(dir, rel)); }
/** The folder itself: its workspace is gone. */
export const dropWholeProfile = (dir) => removeTree(dir);
/** The cookies of a profile from before they were kept elsewhere: `cookieFile` says whether and from when, `copyCookies` takes them into a throwaway profile. */
export function cookieFile(dir) {
  const rel = COOKIE_FILES.find((f) => f.endsWith("Cookies") && fs.existsSync(at(dir, f)));
  return rel ? { rel, changedAt: mtimeOf(at(dir, rel)) } : null;
}
export const copyCookies = (from, to) => { const f = cookieFile(from); if (f) copyDatabase(at(from, f.rel), at(to, f.rel)); };

// ── Profiles ────────────────────────────────────────────────────────────────
/** A profile is "used" as soon as Chromium has created its default files in it. */
export const profileInitialized = (dir) => fs.existsSync(path.join(dir, "Default"));

/** The folder of a profile, free of the lock of a dead browser. Nobody of cbase runs on it (browsers.js); one whose process is alive all the same keeps its lock. */
export async function prepareProfile(dir) {
  if (!createFolderInRuntimeFolder(dir)) fs.mkdirSync(dir, { recursive: true });
  await releaseStaleLocks(dir);
}
/** `Default` in a profile nobody has browsed in: a stock that begins. */
export function beginProfile(dir) {
  const d = path.join(dir, "Default");
  if (!createFolderInRuntimeFolder(d)) fs.mkdirSync(d, { recursive: true });
}

// Browsers end concurrently and carry into the same stock, and a start in the middle of replacing a LevelDB (remove + rename) would see it half: so one after the other.
let carrying = Promise.resolve();
/** `fn` once everything before it is through → its promise. */
export function inOrder(fn) {
  const run = carrying.then(fn);
  carrying = run.catch(() => {});
  return run;
}

// Chat deleted -> its browser profile too. The stock (workspace profile) stays.
export function removeChatProfile({ root, chatId }) {
  try { if (!removeInRuntimeFolder(chatProfileDir(root, chatId))) fs.rmSync(chatProfileDir(root, chatId), { recursive: true, force: true }); } catch { /* ignore */ }
}

// When was the profile last used? Chromium writes "Preferences" at the end of every session and touches the cookie database on
// every page visit.
function lastUsedAt(dir) {
  return Math.max(
    mtimeOf(dir),
    mtimeOf(path.join(dir, "Default", "Preferences")),
    mtimeOf(path.join(dir, "Default", "Cookies")),
  );
}

// Throw away long-unused chat profiles (8.5 MB each). Harmless because the logins are in the stock: if the chat browses again, its
// profile is cloned anew from it. Returns the chat ids of the removed profiles so the caller can also delete their Playwright configs.
// Asynchronous (the lock of a project container asks docker): the promise carries the list.
export async function reapUnusedChatProfiles({ root, maxAgeMs = 30 * 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const removed = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const chatId = chatIdOfProfile(e.name);
    if (!chatId) continue;
    const dir = path.join(root, e.name);
    if (await lockHolderAlive(dir)) continue; // browsing right now
    if (now - lastUsedAt(dir) < maxAgeMs) continue;
    try { if (!removeInRuntimeFolder(dir)) fs.rmSync(dir, { recursive: true, force: true }); removed.push(chatId); } catch { /* ignore */ }
  }
  return removed;
}
