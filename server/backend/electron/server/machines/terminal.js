// A terminal on a connected machine, with the face of node-pty: onData, onExit, write, resize, kill. The shell runs there and goes on without
// a connection; what is typed meanwhile waits, what it says is delivered later — only its last part, if it said too much (`skipped`).
import { StringDecoder } from "node:string_decoder";
import { writeStdin } from "../providers/kind-stdin.js";
import { inProject } from "../runtime/inProject.js";

const size = (n, otherwise) => Math.max(1, Math.trunc(Number(n)) || otherwise);

/** `command`: a program of the machine by its name (PROGRAMS), without it the person's own shell. Throws when the machine is not there. */
export function terminalThere(inst, { command, args = [], cwd, cols, rows, env }) {
  const child = inProject(inst, command || "shell", command ? args : [], { cwd, env, purpose: "terminal", pty: { cols: size(cols, 80), rows: size(rows, 24) } });
  let refusal = null;
  child.on("error", (e) => { refusal = e; });
  return {
    onData(fn) {
      const text = new StringDecoder("utf8"); // a character may be cut in two between two pieces
      child.stdout.on("data", (bytes) => { const s = text.write(bytes); if (s) fn(s); });
      child.on("close", () => { if (refusal) fn(`${refusal.message}\r\n`); });
      child.stderr.resume();
    },
    onExit(fn) { child.on("close", (code) => fn({ exitCode: code ?? 1 })); },
    write(data) { writeStdin(child, data); }, // also into a shell that has just ended,
    resize: (c, r) => child.resize(size(c, 80), size(r, 24)),
    kill: () => { child.kill("SIGHUP"); }, // the machine itself ends it hard when it does not listen
    get unreachable() { return child.unreachable; },
    giveUp: () => { child.giveUp(); },
  };
}
