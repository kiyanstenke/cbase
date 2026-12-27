// `cbase-machine` as this app starts it: the signed program of the service, one command, answers as JSON, one per line (machine/commands.js). The app holds
// nothing about the machine itself. Whatever it wants to know it asks this program, so it finds the right state again after any end of its own.
import { spawn } from "node:child_process";
import { constants } from "node:os";
import process from "node:process";

/** What a program of the person needs of the environment. Nothing of the app goes along, and nothing that would change what the program is. */
const KEPT = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_[A-Z]+|__CF_USER_TEXT_ENCODING|XDG_(DATA|STATE)_HOME)$/;
const LONGEST = 8 * 1024 * 1024;
const KILL_MS = 2_000;

/**
 * `file`: where the program lies; `home`: whose. → run(args, { input, line, deadlineMs }) → { over, stop() }
 *   over: { code, last, lines, error }   `last`: the last answer; `error`: { code, text } when it refused, was ended, or is not there. Never rejects.
 *   line(answer): each one as it comes
 *   stop(): ends it with everything it has started, also a question of the system that is on the screen. It is asked, not killed: what it has begun at the server
 *     it takes back first. After its `deadlineMs` it has had its time, and is killed when it does not go by itself.
 */
export function machineProgram({ file, home, env = process.env, start = spawn }) {
  const own = { ...Object.fromEntries(Object.entries(env).filter(([name]) => KEPT.test(name))), HOME: home };
  return function run(args, { input = null, line = () => {}, deadlineMs = null } = {}) {
    let child = null, ended = null, clock = null;
    const stop = (why = "CANCELLED") => {
      if (ended || !child) return;
      ended = why;
      if (why !== "CANCELLED") clock = setTimeout(() => { try { process.kill(-child.pid, constants.signals.SIGKILL); } catch { child.kill("SIGKILL"); } }, KILL_MS);
      // A group of its own: the program, the starter it asks with, and the question on the screen.
      try { process.kill(-child.pid, constants.signals.SIGTERM); } catch { child.kill(); }
    };
    const over = new Promise((resolve) => {
      const lines = [];
      let text = "", said = "", size = 0;
      const answer = (l) => { let x = null; try { x = JSON.parse(l); } catch { return; /* a warning of a library */ } lines.push(x); if (!x?.error) line(x); };
      const done = (code, missing = null) => {
        clearTimeout(clock);
        if (text.trim()) answer(text);
        const last = lines.at(-1) ?? null;
        const error = missing ? { code: "MISSING", text: missing } : ended ? { code: ended, text: "" } : last?.error ? { code: last.code ?? null, text: String(last.error), ...(Array.isArray(last.names) ? { names: last.names.map(String) } : {}) } : last === null && code !== 0 ? { code: null, text: said.trim().slice(0, 500) || `cbase-machine ended with ${code}` } : null;
        resolve({ code, last: error ? null : last, lines, error });
      };
      try { child = start(file, [...args, "--json"], { env: own, stdio: ["pipe", "pipe", "pipe"], detached: true }); } catch (e) { done(null, e.message); return; }
      child.once("error", (e) => done(null, e.message));
      child.stdin.on("error", () => { /* it ended without reading; "close" says how */ });
      child.stdout.setEncoding("utf8").on("data", (d) => {
        size += d.length;
        if (size > LONGEST) { stop("TOO_LONG"); return; }
        text += d;
        const all = text.split("\n");
        text = all.pop();
        for (const l of all) answer(l);
      });
      child.stderr.setEncoding("utf8").on("data", (d) => { if (said.length < 2_000) said += d; });
      child.once("close", (code) => done(code));
      if (deadlineMs !== null) clock = setTimeout(stop, deadlineMs, "SILENT");
      child.stdin.end(input ?? "");
    });
    return { over, stop: () => stop() };
  };
}
