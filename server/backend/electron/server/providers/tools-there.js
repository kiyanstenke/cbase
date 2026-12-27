// The built-in tools of the loop engine on a connected machine. The loop runs on this server; what touches the project happens there. `ctx.instance.run`
// is the side of the machine (machines/engine-run.js): it knows whether there is a connection and names the processes.
//
//   filesThere(ctx)          the operations of runtime/fileAccess.js, there: the program judges a path by its real place, against the folders of this run.
//   placeThere(path, ctx)    a path as the model wrote it → absolute, by the rules of the machine
//   bashThere(command, …)    in the login shell of the person. The deadline is the machine's clock
//   heard(child, …)          the output of such a command until its end → { content, isError }; also of one an earlier server run began (machines/engine-again.js)
//   hookThere(command, …)    a hook of the project, for hook-run.js
//   mostOf(content)          the cap over everything a machine answered: it may be another program than ours
//
// WITHOUT A CONNECTION nothing here fails: what has begun goes on there and is heard when the machine is back, what has not begun waits (`whenThere`), and a
// stop is answered at once. Only the end of cbase on the machine loses a process; the answer then says that nobody knows how far it came.
import { StringDecoder } from "node:string_decoder";
import { inProject } from "../runtime/inProject.js";
import { withNice } from "../../mcp/cpu-saver.js";
import { pathOf } from "../runtime/machine-paths.js";
import * as access from "../runtime/fileAccess.js";
import { writeStdin } from "./kind-stdin.js";

export const MAX_OUTPUT = 60_000;
export const clip = (s, n = MAX_OUTPUT) => (s.length > n ? s.slice(0, n) + `\n… [${s.length - n} characters truncated]` : s);

export const onMachine = (ctx) => ctx?.instance?.kind === "machine";
const rootsThere = (ctx) => [ctx.cwd, ...(ctx.addDirs || [])].filter(Boolean);

export function placeThere(filePath, ctx) {
  if (!filePath || typeof filePath !== "string") throw new Error("file_path is missing");
  return pathOf(ctx.instance).resolve(ctx.cwd, filePath);
}

export function filesThere(ctx) {
  const { run, ...inst } = ctx.instance;
  const there = { ...inst, holds: true, within: rootsThere(ctx) };
  const { signal = null } = ctx;
  const three = (op) => (_inst, target, what, o) => run.whenThere(() => access[op](there, target, what, { ...o, signal }), signal);
  return { read: (_inst, target, o) => run.whenThere(() => access.read(there, target, { ...o, signal }), signal), write: three("write"), edit: three("edit"), glob: three("glob"), grep: three("grep") };
}

const TAIL = MAX_OUTPUT * 2;
/** What these streams of a process say, in the order it comes, and only the end of it. As bytes: what is no text must not change how much counts as taken
 *  (machines/process.js). */
function gather(...streams) {
  let out = "";
  const add = (text) => { out += text; if (out.length > TAIL) out = out.slice(-TAIL); };
  for (const stream of streams) {
    const decoder = new StringDecoder("utf8");
    stream.on("data", (d) => add(decoder.write(d)));
    stream.once("end", () => add(decoder.end()));
  }
  return () => out;
}

export const LOST = (name) => `[cbase on ${name} ended while this command ran, and the command with it. Part of it may be done: look at the current state before you do it again.]`;
/** A stop is answered at once: whoever cannot be reached now ends at its next contact. */
export function heard(child, { timeoutMs, signal = null, name }) {
  return new Promise((resolve) => {
    const out = gather(child.stdout, child.stderr);
    const finish = (r) => { signal?.removeEventListener("abort", stop); resolve(r); };
    const stop = () => { child.kill("SIGKILL"); finish({ content: "Aborted.", isError: true }); };
    if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
    child.once("error", (e) => finish({ content: `Shell error: ${e.message}`, isError: true }));
    child.once("close", (code) => {
      const text = clip(out().trim() || "(no Output)");
      const ended = child.end?.ended;
      if (ended === "deadline") finish({ content: `${text}\n[Deadline of ${timeoutMs} ms expired — command ended including its process group]`, isError: true });
      else if (ended === "lost") finish({ content: `${text}\n${LOST(name)}`, isError: true });
      else if (ended === "stopped") finish({ content: `${text}\n[Ended on ${name} before it was done]`, isError: true });
      else finish({ content: code === 0 ? text : `${text}\n[Exit code ${code}]`, isError: code !== 0 });
    });
  });
}

export const bashThere = (command, { timeoutMs, saver }, ctx) => {
  const { run } = ctx.instance;
  return run.whenThere(() => {
    const [program, args] = withNice("shell", [command], saver);
    const child = inProject(run.command(ctx.toolUseId, timeoutMs), program, args, { cwd: ctx.cwd, env: ctx.env || process.env });
    return heard(child, { timeoutMs, signal: ctx.signal, name: run.name });
  }, ctx.signal);
};

/** → { code, out, err }. `late: true`: its deadline ended it, which holds nothing up, there as here (hook-run.js). `failed: true`: something else kept it from
 *  its end (a stop, the end of cbase there), and nobody knows what it would have said. Never throws. */
export async function hookThere(command, payload, { instance, cwd, env, deadline, signal = null }) {
  const { run } = instance;
  const once = () => new Promise((resolve) => {
    // Without a run (the end of a subagent) nobody waits for the machine.
    const child = inProject(run ? run.hook(deadline) : instance, "shell", [command], { cwd, env, deadlineMs: deadline });
    const out = gather(child.stdout), err = gather(child.stderr);
    const finish = (r) => { signal?.removeEventListener("abort", stop); resolve({ out: out(), err: err(), ...r }); };
    const stop = () => { child.kill("SIGKILL"); finish({ code: null, failed: true }); };
    if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
    child.once("error", (e) => finish({ code: 1, err: String(e?.message || e), failed: true }));
    child.once("close", (code) => {
      const ended = child.end?.ended;
      if (ended === "deadline") finish({ code: null, late: true, err: `${err()}\n[Hook deadline of ${deadline} ms expired — hook and its process group ended]` });
      else if (ended === "self") finish({ code });
      else finish({ code: null, err: `${err()}\n[The hook was ended on the machine before it was done]`, failed: true });
    });
    writeStdin(child, JSON.stringify(payload), { close: true });
  });
  try { return await (run ? run.whenThere(once, signal) : once()); } catch (e) { return { code: 1, out: "", err: String(e?.message || e), failed: true }; }
}

export function mostOf(content) {
  const most = MAX_OUTPUT + 4_000; // what a tool adds behind a text it has cut already
  if (typeof content === "string") return clip(content, most);
  return Array.isArray(content) ? content.map((b) => (b?.type === "text" ? { ...b, text: clip(String(b.text), most) } : b)) : content;
}
