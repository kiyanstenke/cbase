// The Codex login of the FIRST account (a further one: codex-home.js). A leaf: only node:fs and node:path.
//
// WHY A FOLDER. Codex keeps its login in `$CODEX_HOME/auth.json` and has no setting for another place. Every project
// container has its own CODEX_HOME (`<runtime>/home/.codex`), so the login used to reach it as a single-file bind of B's
// `~/.codex/auth.json`. A file bind holds the INODE, and Codex never writes in place: login and token refresh write a temp
// file next to the target and rename it over (measured at 0.177.3). After a `codex login` in B every project container
// kept the old, deleted file; and a refresh INSIDE a project container could not save at all (a rename onto a bind target
// fails) — the refresh token it had just spent was revoked for everyone, B included. OpenAI rotates the refresh token on
// every refresh, so one stale copy anywhere is enough to log the whole account out.
//
// THE LAYOUT. The file lives in `~/.codex-login/auth.json` (CODEX_LOGIN_FOLDER) — a folder that every project container
// mounts rw at the same path (projectbox/creation.js rule `codex-login`). Every CODEX_HOME carries `auth.json` as a LINK to
// it: B's `~/.codex/auth.json` (healCodexLogin, here) and the project's `<runtime>/home/.codex/auth.json` (the creation,
// projectbox/instance.js). Measured at 0.177.3: Codex resolves the link and writes its temp file NEXT TO THE TARGET, then
// renames it there — the link stays, every home sees the new token at once, also across a mount boundary. Two refreshes
// at the very same moment still race (Codex holds no lock across processes over the network call): the loser's turn
// fails, the winner's token is saved, the login stays valid.
//
// WHAT BREAKS THE LINK. `codex logout` deletes `$CODEX_HOME/auth.json` — the LINK, not its target; a `codex login`
// afterwards writes a plain file there again. healCodexLogin repairs both, so it runs wherever a login may have changed:
// at server start, before every Codex run and status check, after the logout route.
import fs from "node:fs";
import path from "node:path";

/** The shared login folder in the home of B — at the same path in every project container (projectbox/creation.js). */
export const CODEX_LOGIN_FOLDER = ".codex-login";

/** → { folder, file: the shared auth.json, link: `auth.json` in B's CODEX_HOME (default `~/.codex`) }. */
export function codexLoginPaths(home, codexHome = "") {
  const h = path.resolve(String(home));
  const ch = codexHome ? path.resolve(String(codexHome)) : path.join(h, ".codex");
  return { folder: path.join(h, CODEX_LOGIN_FOLDER), file: path.join(h, CODEX_LOGIN_FOLDER, "auth.json"), link: path.join(ch, "auth.json") };
}

const lstatOrNull = (p) => {
  try { return fs.lstatSync(p); } catch (e) { if (e?.code === "ENOENT") return null; throw e; }
};
const tmpName = (p) => `${p}.cbase-${process.pid}-${Date.now()}`;

// Replace `link` by a link to `file` in ONE rename — never a moment without an auth.json.
export function placeLink(file, link) {
  const tmp = tmpName(link);
  fs.symlinkSync(file, tmp);
  try { fs.renameSync(tmp, link); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/**
 * Bring B's Codex login into the layout above. Idempotent, synchronous, cheap (two lstat when nothing is to do).
 * → "linked" (nothing to do) · "adopted" (a plain auth.json became the shared one) · "loggedOut" (the link was gone: a
 * `codex logout` — the shared file goes too, so every project is logged out like B) · "foreign" (something else is there:
 * a link elsewhere, a folder — left as it is and reported, never followed).
 */
export function healCodexLogin({ home, codexHome = "" }) {
  const { folder, file, link } = codexLoginPaths(home, codexHome);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  const st = lstatOrNull(link);
  if (st?.isSymbolicLink()) return fs.readlinkSync(link) === file ? "linked" : "foreign";
  if (st?.isFile()) {
    // Hard link first, then the rename of the link over the plain file: the content is never missing — and a project
    // container that still binds the old inode keeps reading the same file until its recreation.
    const tmp = tmpName(file);
    fs.linkSync(link, tmp);
    try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    fs.chmodSync(file, 0o600);
    placeLink(file, link);
    return "adopted";
  }
  if (st) return "foreign";
  fs.rmSync(file, { force: true });
  placeLink(file, link);
  return "loggedOut";
}

/**
 * B's own login, healed without a throw — on the run path a failure is a log line, the run then sees what Codex sees.
 * ONLY where the image says so (`CBASE_CODEX_LOGIN=shared`, set in server/backend/Dockerfile and nowhere else): tests start
 * the server with the ops markers and the developer's real HOME — the ops markers alone would rearrange a real `~/.codex`.
 * `env` is a test seam.
 */
export const CODEX_LOGIN_MARKER = "CBASE_CODEX_LOGIN";
export function healOwnCodexLogin({ env = process.env, log = console.warn } = {}) {
  if (env[CODEX_LOGIN_MARKER] !== "shared" || !env.HOME) return "off";
  const home = env.HOME;
  const codexHome = env.CODEX_HOME || "";
  try {
    const state = healCodexLogin({ home, codexHome });
    if (state === "adopted" || state === "foreign") log(`[codex] login ${state}: ${codexLoginPaths(home, codexHome).link}`);
    return state;
  } catch (e) {
    log(`[codex] login could not be healed: ${e?.message || e}`);
    return "error";
  }
}
