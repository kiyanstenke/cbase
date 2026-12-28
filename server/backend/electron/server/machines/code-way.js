// How the program of the repositories (code-program.js) is run, and how bytes get from one side to the other. A place is `{ inst, cwd }`: `inst` null is
// this backend's container, an instance its project container, a machine the machine; always through the one start function. With `signal` (AbortSignal) in it, everything that runs for it can be ended; `low`: on a machine it stands back
// behind whatever else works there.
//
//   ask(place, job)                     → the answer of one job
//   stream(from, job, to, job2, onBytes) → the answer of `job2`, which reads what `job` writes; nothing of it is kept here
//   carry({ from, to, … })              everything of `wants` the other side does not have, from one repository into another → { sent: bytes that travelled,
//                                       refused: [{ oid, text }] }, what could not come
//
// A LOST CONNECTION IS NO ERROR HERE. The process on the machine goes on, what was missing is sent again (process.js), and nobody waits by the clock. Only
// its end counts: with its service gone (`lost`) it is a `MACHINE_LOST`, and whoever asked begins again when the machine is back. The bytes that had
// arrived lie there in a file named by the checksum of the whole, and the packed file still lies at the sender, so a broken transfer goes on.
import { PassThrough, Transform } from "node:stream";
import { T } from "../i18n.js";
import { closeStdin, streamIntoStdin, writeStdin } from "../providers/kind-stdin.js";
import { inProject } from "../runtime/inProject.js";
import { relIn } from "../runtime/machine-paths.js";
import { PROGRAM } from "./code-program.js";
import { LIMITS } from "./protocol.js";

/** At most this much per repository and transfer, and what has to stay free on the disk of a machine and on that of this side. Tests change them. */
export const CODE_LIMITS = { pack: 2 * 1024 ** 3, free: LIMITS.freeDisk, freeHere: 1024 ** 3 };

export class CodeError extends Error {
  constructor(code, text, more = {}) { super(text); this.name = "CodeError"; this.status = 409; this.code = code; Object.assign(this, more); }
}
/** What a machine calls a checksum or the id of an object becomes part of a path or of the input of git here: only if it is one. */
export function hex(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{40,64}$/.test(value)) throw new CodeError("CODE_FAILED", `not a checksum: ${String(value).slice(0, 80)}`);
  return value;
}
/** Did it end because the machine or its service was gone? Then it begins again with the next contact. */
export const wasAway = (e) => ["MACHINE_LOST", "MACHINE_OFFLINE"].includes(e?.code);

const inWords = ({ code, text }) => Object.assign(new CodeError(...(code === "GIT_MISSING" ? ["CODE_GIT_MISSING", T("Git is missing there. Install it, then try again.")]
  : code === "DISK_FULL" ? ["DISK_FULL", T("The disk there has too little free space for this.")]
    : code === "TOO_LARGE" ? ["CODE_TOO_LARGE", T`This is more than ${Math.round(CODE_LIMITS.pack / 1024 ** 3 * 10) / 10} GB of history or open changes for one repository, more than cbase carries.`]
      : ["CODE_FAILED", text])), { reason: code });

function begin({ inst, cwd, signal = null, low = false }) {
  const cancelled = () => new CodeError("CANCELLED", T("It was ended before it was done."));
  if (signal?.aborted) throw cancelled();
  const run = [process.execPath, "-e", PROGRAM, "--"], [program, ...args] = low && inst?.kind === "machine" ? ["nice", "-n", "10", ...run] : run;
  const child = inProject(inst, program, args, { cwd, env: process.env, stdio: ["pipe", "pipe", "pipe"], ...(inst?.kind === "machine" ? { purpose: "file" } : {}) });
  const errors = [];
  child.stderr.on("data", (d) => errors.push(d));
  // Cancelled is cancelled now: with its machine away it counts as ended here, and there it ends at the next contact.
  const abort = () => { child.kill("SIGTERM"); if (child.unreachable) child.giveUp(); };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal) child.on("away", () => { if (signal.aborted) child.giveUp(); });
  child.wayOver = new Promise((resolve, reject) => {
    child.once("error", (e) => { signal?.removeEventListener("abort", abort); reject(e); });
    child.once("close", (code) => {
      signal?.removeEventListener("abort", abort);
      if (code === 0) { resolve(); return; }
      if (signal?.aborted) { reject(cancelled()); return; }
      const said = Buffer.concat(errors).toString("utf8").trim();
      if (child.end && child.end.ended !== "self") { reject(new CodeError("MACHINE_LOST", T("The connection or the machine was gone."))); return; }
      let error = null;
      try { error = JSON.parse(said.slice(said.lastIndexOf('{"code"'))); } catch { /* it ended before it could say why */ }
      reject(error ? inWords(error) : new CodeError("CODE_FAILED", `exit ${code}: ${said.slice(-600)}`));
    });
  });
  child.wayOver.catch(() => {});
  return child;
}
// Paths of a machine go as names below the working folder the start names: only the machine makes a path of its own of them.
const PATHS = ["root", "repo", "dir", "folder", "file", "mirror"];
function lineOf({ inst, cwd }, job) {
  const near = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, PATHS.includes(k) && typeof v === "string" ? relIn(inst, cwd, v) ?? v : k === "repos" ? v.map(near) : v]));
  return `${JSON.stringify(inst?.kind === "machine" ? near(job) : job)}\n`;
}
const text = (child) => new Promise((resolve) => { const parts = []; child.stdout.on("data", (d) => parts.push(d)); child.stdout.on("end", () => resolve(Buffer.concat(parts).toString("utf8"))); });

export async function ask(place, job) {
  const child = begin(place);
  const answer = text(child);
  writeStdin(child, lineOf(place, job), { close: true });
  await child.wayOver;
  return JSON.parse(await answer);
}

export async function stream(from, job, to, job2, onBytes = () => {}) {
  const sender = begin(from);
  let receiver;
  try { receiver = begin(to); } catch (e) { closeStdin(sender); sender.stdout.resume(); sender.kill("SIGTERM"); throw e; }
  const answer = text(receiver);
  const input = new PassThrough();
  input.write(lineOf(to, job2));
  const counted = new Transform({ transform(d, _e, done) { onBytes(d.length); done(null, d); } });
  writeStdin(sender, lineOf(from, job), { close: true });
  sender.stdout.pipe(counted).pipe(input);
  streamIntoStdin(receiver, input);
  // The first that fails says why; the other one only loses its partner. An input that ended early is the word of a sender that failed.
  let first = null, ofSender = null;
  const failed = (other) => (e) => {
    first ??= e;
    if (other === receiver) ofSender = e;
    sender.stdout.unpipe(counted); counted.end(); sender.stdout.resume();
    other.kill("SIGTERM");
  };
  await Promise.all([sender.wayOver.catch(failed(receiver)), receiver.wayOver.catch(failed(sender))]);
  if (first) throw first.reason === "INPUT" && ofSender ? ofSender : first;
  return JSON.parse(await answer);
}

/** `from` and `to`: `{ inst, cwd, repo }`. `name`: of the file the sender keeps until everything has arrived. `shallow`: where the history of the receiver is
 *  cut. `checked`: see `take` of the program. */
export async function carry({ from, to, name, wants, haves, shallow = [], free = CODE_LIMITS.free, checked = null, onSize = () => {}, onBytes = () => {} }) {
  const { size, sha256 } = await ask(from, { do: "pack", repo: from.repo, name, wants, haves, shallow, max: CODE_LIMITS.pack });
  hex(sha256);
  if (!Number.isSafeInteger(size) || size < 0 || size > CODE_LIMITS.pack) throw inWords({ code: "TOO_LARGE", text: "" }); // the limit is ours, not the word of the sender
  const { have } = await ask(to, { do: "had", repo: to.repo, sha256 });
  onSize(size);
  onBytes(have);
  const { refused = [] } = await stream(from, { do: "send", repo: from.repo, name, from: have }, to, { do: "take", repo: to.repo, sha256, size, have, wants, free, checked }, onBytes);
  await ask(from, { do: "drop", repo: from.repo, name });
  return { sent: size - have, refused };
}
