// A network command of git that waits for a dead line. git itself waits for ever: its writing deadline (git-run.js, 30 min) would be the
// first to end a push whose peer is gone. So the TRANSPORT ends itself when nothing arrives any more for SILENCE_S — a slow transfer that
// moves goes on as long as it needs:
//   http(s)   GIT_HTTP_LOW_SPEED_LIMIT=1 (byte per second), GIT_HTTP_LOW_SPEED_TIME=<SILENCE_S>. One byte and no more: while a server
//             works (hooks of a push, packing) git only sends a few keep-alive bytes every five seconds.
//   ssh       GIT_SSH_COMMAND="ssh -o ConnectTimeout=… -o ServerAliveInterval=… -o ServerAliveCountMax=3": the first covers a peer that
//             accepts and says nothing (up to the login), the others one that falls silent afterwards.
// As environment of the one call, like the access (git-run.js accessAsEnvironment) — it reaches the gits of submodules and git-lfs too.
//
// WHAT THE USER HAS SET STAYS. The environment would win over their configuration, so git is asked first, at the place where it will run (in
// the project container, with `git` of the instance): a `http.lowSpeed…` (also per address), a `core.sshCommand` or `ssh.variant` leaves
// that transport as it is; in B the same names in the environment of the process do. If the question itself fails, nothing is set.
//
//   silenceEnv(git, root, own)   `git(root, args)` → stdout, throws with `code` (git.js repoAt); `own`: the environment git inherits there
// Users: git.js (pull, push, fetch, submodule update). Guard: server/backend/test/git-silence.test.js.

export const SILENCE_S = 90;
let silence = SILENCE_S;
/** Test seam: the seconds of silence (`null` = SILENCE_S). */
export function setSilence(s) { silence = s ?? SILENCE_S; }

const OWN_KEYS = "^(core\\.sshcommand|ssh\\.variant|http\\.(.*\\.)?lowspeed(limit|time))$";

export async function silenceEnv(git, root, own = {}) {
  let keys = "";
  try { keys = await git(root, ["config", "--name-only", "--get-regexp", OWN_KEYS]); } catch (e) { if (e?.code !== 1) return {}; } // 1: no such key
  const http = !/lowspeed(limit|time)$/im.test(keys) && !own.GIT_HTTP_LOW_SPEED_LIMIT && !own.GIT_HTTP_LOW_SPEED_TIME;
  const ssh = !/^(core\.sshcommand|ssh\.variant)$/im.test(keys) && !own.GIT_SSH_COMMAND && !own.GIT_SSH;
  return {
    ...(http ? { GIT_HTTP_LOW_SPEED_LIMIT: "1", GIT_HTTP_LOW_SPEED_TIME: String(silence) } : {}),
    ...(ssh ? { GIT_SSH_COMMAND: `ssh -o ConnectTimeout=${silence} -o ServerAliveInterval=${Math.ceil(silence / 3)} -o ServerAliveCountMax=3` } : {}),
  };
}
