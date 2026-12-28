// The CODEX_HOME of an account at a place, and how the one of a further account is made. Imports only leaves: the folders of the
// accounts, the locations of a project, the writers of its runtime folder and codex-login.js.
//
// A FURTHER ACCOUNT has its login in a folder of its own (../account-folders.js) and a CODEX_HOME of its own per place: in the backend
// its config folder, in a project `<runtime>/home/.codex-accounts/<id>`. Everything but the login is the place's normal home, by links:
//   sessions, skills         created in the normal home first, then linked. With a dangling `skills` the CLI (0.179.0) writes an error at
//                            every start, and if it made a real folder here the link could never be placed
//   config.toml, AGENTS.md   always linked, there or not: through a dangling link the CLI creates the file in the normal home (0.179.0)
//   auth.json                the login file of the account
// Both accounts can go on with every session that way: Codex reads only its own home, and there is one folder of sessions per place.
// A MISSING LINK is placed again and is never read as a sign-out: a process that dies between folder and link would otherwise cost a
// valid login. Signing a further account out is the work of its route alone.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { areaInRuntimeFolder, createFolderInRuntimeFolder, removeInRuntimeFolder } from "../../runs/runtime-write.js";
import { locationFor } from "../../runs/runtime-location.js";
import { inFolderInArea, realRoots } from "../../runtime/real-path.js";
import { ACCOUNT_CONFIG, configFolder, loginFile, readLogin, usableLoginFolder } from "../account-folders.js";
import { placeLink } from "./codex-login.js";

const isFurther = (account) => /^codex-/.test(String(account || "")) && Boolean(loginFile(account));

/** The CODEX_HOME of an account at a place: in the backend, or in the project container of `instance`. */
export function codexHome(account = "codex", instance = null) {
  if (!instance) return isFurther(account) ? configFolder(account) : path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"));
  const cli = locationFor({ projectId: String(instance.projectId), converted: true }).home;
  return isFurther(account) ? path.join(cli, ACCOUNT_CONFIG.codex, account) : path.join(cli, ".codex");
}

const FOLDERS = ["sessions", "skills"];
const linksOf = (account, instance) => {
  const normal = codexHome("codex", instance);
  return [...[...FOLDERS, "config.toml", "AGENTS.md"].map((name) => [name, path.join(normal, name)]), ["auth.json", loginFile(account)]];
};
const pointsAt = (link, target) => { try { return fs.readlinkSync(link) === target; } catch { return false; } };
const isFolder = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// A plain auth.json in the backend becomes the login of the account. Every sign-in leaves one unless the link is put back while it runs:
// `codex login` removes the link when it starts and writes a file (0.179.0) — hard link first, then the rename, as in healCodexLogin. Through the opened folder: a container can swap the last part of its path.
function adoptLogin(account, plain) {
  const folder = usableLoginFolder(account);
  if (!folder) throw new Error("its login folder is not usable");
  const mount = path.dirname(folder);
  inFolderInArea(folder, realRoots([mount], [mount]), ({ at }) => {
    const tmp = `auth.json.cbase-${process.pid}-${Date.now()}`;
    fs.linkSync(plain, at(tmp));
    try { fs.renameSync(at(tmp), at("auth.json")); } catch (e) { fs.rmSync(at(tmp), { force: true }); throw e; }
    fs.chmodSync(at("auth.json"), 0o600);
  });
}

const homeSaid = new Map(); // home → what the log already says of it
/**
 * Bring the CODEX_HOME of a further account into the layout above and return it; null for the first account, which has nothing to
 * prepare. Called before EVERY start that gets the value, also of another CLI or a shell (../account-environment.js); a handful of
 * readlink when nothing is to do. Never throws: the start then sees what Codex sees, with this account and no other — the log says why.
 */
export function prepareCodexHome(account, instance = null, { log = console.warn } = {}) {
  if (!isFurther(account)) return null;
  // The sign-in happens in the backend: what it left there is taken over before a project uses the login.
  if (instance) prepareCodexHome(account, null, { log });
  const home = codexHome(account, instance);
  try {
    const links = linksOf(account, instance);
    const complete = links.every(([name, target]) => pointsAt(path.join(home, name), target) && (!FOLDERS.includes(name) || isFolder(target)));
    if (!complete) placeLinks(account, instance, home, links, log);
    homeSaid.delete(home);
  } catch (e) {
    const why = String(e?.message || e);
    if (homeSaid.get(home) !== why) log(`[accounts] the Codex home of ${account} is not complete (${home}): ${why}`);
    homeSaid.set(home, why);
  }
  return home;
}
function placeLinks(account, instance, home, links, log) {
  // In a project both homes lie in the runtime folder: nothing there is followed outward (runs/runtime-write.js), and a project that
  // is being deleted gets no folder back.
  for (const [name, target] of links) {
    if (!FOLDERS.includes(name)) continue;
    if (!createFolderInRuntimeFolder(target)) fs.mkdirSync(target, { recursive: true });
  }
  if (!createFolderInRuntimeFolder(home)) fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  inFolderInArea(home, areaInRuntimeFolder(home), ({ at }) => {
    for (const [name, target] of links) {
      const st = fs.lstatSync(at(name), { throwIfNoEntry: false });
      if (st?.isSymbolicLink() && fs.readlinkSync(at(name)) === target) continue;
      if (st?.isFile() && name === "auth.json" && !instance) {
        adoptLogin(account, at(name));
        placeLink(target, at(name));
        log(`[accounts] ${account}: a login written into its Codex home was taken over`);
        continue;
      }
      if (st && (name === "auth.json" || st.isSymbolicLink())) { if (!removeInRuntimeFolder(path.join(home, name))) fs.rmSync(at(name), { recursive: true, force: true }); }
      else if (st) fs.renameSync(at(name), at(`${name}.set-aside-${Date.now()}`)); // something real in the place of a link: kept, not used
      fs.symlinkSync(target, at(name));
    }
  });
}

/**
 * Delete the login file of a further account, of Claude too: `codex logout` revokes a login, but deletes only the LINK in the home it was
 * started with (0.179.0), and a refused sign-in goes without the CLI. Through the opened folder, so that a link in its place is not followed.
 */
export function removeLoginFile(account) {
  const folder = usableLoginFolder(account);
  if (!folder) return;
  const mount = path.dirname(folder);
  inFolderInArea(folder, realRoots([mount], [mount]), ({ at }) => {
    fs.rmSync(at(path.basename(loginFile(account))), { force: true });
  });
}
/**
 * `codex login` takes the login it finds back at the provider and removes the link to it before the browser opens (0.179.0). Whoever then closes the
 * window has none any more, but the file is still there, and the link to it is placed again. → what is called once the CLI has ended: the login goes
 * if the CLI has been at the link and no new one has come. Called before the CLI starts, with the home in its layout.
 */
export function watchCodexSignIn(account) {
  const link = path.join(codexHome(account), "auth.json");
  const at = () => { const st = fs.lstatSync(link, { bigint: true, throwIfNoEntry: false }); return st ? `${st.ino}/${st.ctimeNs}` : ""; };
  const login = () => JSON.stringify(readLogin(account));
  const before = { link: at(), login: login() };
  return () => {
    if (at() === before.link || fs.lstatSync(link, { throwIfNoEntry: false })?.isFile()) return;
    if (login() === before.login) removeLoginFile(account);
  };
}
/** The homes of a removed account in the projects — links only; the sessions and skills they point to stay. Returns what could not be removed. */
export function removeCodexHomes(account, projectIds) {
  const failed = [];
  for (const projectId of projectIds) {
    const home = codexHome(account, { projectId });
    try { if (fs.lstatSync(path.dirname(home), { throwIfNoEntry: false }) && !removeInRuntimeFolder(home)) throw new Error("not in the runtime folder"); }
    catch (e) { failed.push(`${home}: ${e?.message || e}`); }
  }
  return failed;
}
