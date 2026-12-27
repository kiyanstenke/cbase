// The two folders of a further account of Claude or Codex. A leaf: `node:*` and the data folder. The first account of a
// provider has none — its login lies where the CLI has always put it — and OpenRouter has a key, no login.
//
//   loginFolder(id)    the login file and nothing else (`.credentials.json` / `auth.json`)
//   configFolder(id)   what the CLI obeys when the backend runs it for this account (settings, name and plan)
//
// WHY TWO. In the user container the login folder lies in the folder every project container mounts writable
// (projectbox/creation.js, `claude-login` and `codex-login`): that is how a login reaches a project without a new mount. So a
// container can write there. A `settings.json` planted beside the login made the CLI in the BACKEND run a planted program at
// sign-in and at `doctor`, which the server starts by itself. With the config folder where no container reaches, nothing planted
// runs. NEVER start a CLI in the backend with its config folder set to a login folder.
//
// WHY DIRECTLY IN THE MOUNT. A container can swap any folder in the mount for a link, but not the mount itself. So a path of ours
// has exactly ONE part that can be swapped, the last, and three rules cover it:
//   create   a plain mkdir: what is already there is an error (createAccountFolders);
//   use      only a real folder: `usableLoginFolder` before every use — the CLI would write through a link;
//   remove   rename it out of the mount first (that moves a link and does not follow it), delete it there (removeAccountFolders).
//
// WHERE. Only the image says that the login folders are shared (CBASE_CODEX_LOGIN=shared, connectors/codex-login.js). Everywhere
// else — a developer's server, the tests — both lie in the data folder: nothing of ours appears in a real home.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DIRS } from "../app-state.js";

// The names of the shared folders stand in projectbox/creation.js too, bound in server/backend/test/accounts-folders.test.js.
export const SHARED_LOGIN = Object.freeze({ claude: ".claude-login", codex: ".codex-login" });
export const ACCOUNT_CONFIG = Object.freeze({ claude: ".claude-accounts", codex: ".codex-accounts" });
const LOGIN_FILE = Object.freeze({ claude: ".credentials.json", codex: "auth.json" });

// An id becomes a folder name: only the form of a further account passes.
const FURTHER = /^(claude|codex)-[0-9a-f]{8}$/;
const providerOf = (id) => FURTHER.exec(String(id ?? ""))?.[1] || null;
const shared = () => process.env.CBASE_CODEX_LOGIN === "shared";
function inData(...parts) {
  if (!DIRS?.data) throw new Error("account folders: the data folder is not known yet");
  return path.join(DIRS.data, ...parts);
}

/** Where the login of a further account lies; null for every other id (a first account, OpenRouter, no account at all). */
export function loginFolder(id) {
  const p = providerOf(id);
  if (!p) return null;
  return shared() ? path.join(os.homedir(), SHARED_LOGIN[p], id) : inData("account-logins", id);
}
/** What the CLI obeys for a further account when the backend runs it; null as above. */
export function configFolder(id) {
  const p = providerOf(id);
  if (!p) return null;
  return shared() ? path.join(os.homedir(), ACCOUNT_CONFIG[p], id) : inData("account-config", id);
}
/** The login file of a further account; null as above. */
export function loginFile(id) {
  const folder = loginFolder(id);
  return folder && path.join(folder, LOGIN_FILE[providerOf(id)]);
}

/** Create both folders of a new account (0700). Throws when either is already there — nothing is taken over. */
export function createAccountFolders(id) {
  const login = loginFolder(id);
  const config = configFolder(id);
  if (!login) throw new Error(`no further account with a login: ${id}`);
  for (const f of [login, config]) fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.mkdirSync(config, { mode: 0o700 });
  try { fs.mkdirSync(login, { mode: 0o700 }); } catch (e) { fs.rmdirSync(config); throw e; }
}

const said = new Map(); // id → what the log already says of its folder
/**
 * The login folder, looked at NOW: null unless a real folder of ours lies there (the account then counts as signed out). The log
 * says why, once per state.
 */
export function usableLoginFolder(id, { log = console.warn } = {}) {
  const folder = loginFolder(id);
  if (!folder) return null;
  let why = "";
  try {
    const st = fs.lstatSync(folder);
    if (!st.isDirectory()) why = st.isSymbolicLink() ? "a link lies in its place" : "no folder lies there";
    else if (typeof process.getuid === "function" && st.uid !== process.getuid()) why = "it belongs to another user";
  } catch (e) { why = e?.code === "ENOENT" ? "it is gone" : String(e?.message || e); }
  if (why && said.get(id) !== why) log(`[accounts] the login folder of ${id} is not used: ${why}`);
  if (why) said.set(id, why); else said.delete(id);
  return why ? null : folder;
}

const LOGIN_MAX = 1024 * 1024;
/**
 * The login of a further account as it lies on the disk now: the parsed file, null without one. Never through a link and never
 * from anything but a file — a container can put a FIFO there, and a read would then stand still.
 *
 * Codex: a sign-in removes the link in its home first and then writes a plain file there (measured, 0.179.0). Until the next start
 * takes it over (connectors/codex-home.js) that one is the login; what lies in the login folder is the one it has revoked.
 */
export function readLogin(id, { log = console.warn } = {}) {
  if (!usableLoginFolder(id, { log })) return null;
  const fresh = providerOf(id) === "codex" ? readJson(path.join(configFolder(id), LOGIN_FILE.codex)) : null;
  return fresh || readJson(loginFile(id));
}
function readJson(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > LOGIN_MAX) return null;
    const value = JSON.parse(fs.readFileSync(fd, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

/**
 * Remove both folders. The login folder is renamed into the config folder first: from there on no container reaches it, and
 * whatever was put in its place (a link to a foreign folder) is deleted itself, not what it points to. Throws when a step fails —
 * the caller names the folder in the log; nothing clears folders without an account by itself.
 */
export function removeAccountFolders(id) {
  const login = loginFolder(id);
  const config = configFolder(id);
  if (!login) return;
  fs.mkdirSync(config, { recursive: true, mode: 0o700 });
  try { fs.renameSync(login, path.join(config, `removed-login-${process.pid}-${Date.now()}`)); } catch (e) { if (e?.code !== "ENOENT") throw e; }
  fs.rmSync(config, { recursive: true, force: true });
  said.delete(id);
}
