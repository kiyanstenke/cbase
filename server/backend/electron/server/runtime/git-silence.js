// A network command of git on a dead line. Its writing deadline (git-run.js, 30 min) is long because hooks and LFS objects take their time;
// a connection whose other end is gone should not hold it that long, and one that lives must never be cut off.
//   ssh       GIT_SSH_COMMAND="ssh -o ConnectTimeout=… -o ServerAliveInterval=… -o ServerAliveCountMax=3": the first covers a peer that
//             accepts and says nothing (up to the login), the others one that is gone afterwards — the server answers them however long
//             its hooks run. So SILENCE_S without a sign of life end it.
//   http(s)   NOTHING is set. git asks for TCP keep-alive on every connection itself (measured on its socket: first probe after 60 s, then
//             one a minute, on Linux nine): a machine that is gone ends it after about ten minutes, a living one answers for as long as it works.
//             NOT `http.lowSpeedLimit`/`lowSpeedTime`: while a server runs the hooks of a push, all that arrives is 5 bytes every 5 seconds,
//             and curl counts whole bytes per second over its last five. Measured with chunks 5.002, 5.005 and 5.020 s apart: 0 for more than
//             90 s on end — living pushes were ended whose commits arrived all the same. 1 is the smallest limit, and no length of time is
//             known to be safe (300 s held in that one measurement). What is left to the deadline is a server that lives, accepts, and never
//             answers.
// As environment of the one call, like the access (git-run.js accessAsEnvironment) — it reaches the gits of submodules too.
//
// WHAT THE USER HAS SET UP FOR GIT STAYS. The environment would win over their configuration, so git is asked first, at the place where it
// will run (in the project container, with `git` of the instance): a `core.sshCommand` or `ssh.variant` leaves ssh as it is; in B the same
// names in the environment of the process do. If the question itself fails, nothing is set. `~/.ssh/config` is read as ever, only its
// ConnectTimeout, ServerAliveInterval and ServerAliveCountMax lose against the command line: ssh cannot take a value as a mere default, and
// whether it is set there is not to be told from outside for every host of the call. Whoever needs other values sets `core.sshCommand`.
//
//   silenceEnv(git, root, own)   `git(root, args)` → stdout, throws with `code` (git.js repoAt); `own`: the environment git inherits there
// Users: git.js (pull, push, fetch, submodule update). Guard: server/backend/test/git-silence.test.js.

export const SILENCE_S = 90;
let silence = SILENCE_S;
/** Test seam: the seconds of silence (`null` = SILENCE_S). */
export function setSilence(s) { silence = s ?? SILENCE_S; }

export async function silenceEnv(git, root, own = {}) {
  if (own.GIT_SSH_COMMAND || own.GIT_SSH) return {};
  // An answer: one of them is set. Code 1: none is.
  try { await git(root, ["config", "--name-only", "--get-regexp", "^(core\\.sshcommand|ssh\\.variant)$"]); return {}; } catch (e) { if (e?.code !== 1) return {}; }
  return { GIT_SSH_COMMAND: `ssh -o ConnectTimeout=${silence} -o ServerAliveInterval=${Math.ceil(silence / 3)} -o ServerAliveCountMax=3` };
}
