// The program of the belongings (there/belongings.cjs) as this server calls it: one job per process, the job on stdin, the answer on stdout.
//   askThere(inst, job)                      → the answer of `ready`; `folder` of a job: the folder of the chat there
//   filesFrom(inst, job, { begin, each })    takes the files of `session` and `outputs`, one after the other, each first beside its place:
//                                            `begin(file)` → where it is written meanwhile, or null (not wanted); `each(file, part)` when it is whole → { left, short }
// Through the one start function with the purpose "file": without a connection it fails at once (MACHINE_OFFLINE), nothing waits.
import fs from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { closeStdin, writeStdin } from "../providers/kind-stdin.js";
import { inProject } from "../runtime/inProject.js";

const PROGRAM = fs.readFileSync(fileURLToPath(new URL("there/belongings.cjs", import.meta.url)), "utf8");

/** Lines and counted bytes of one stream. */
class Reader {
  #from; #rest = Buffer.alloc(0);
  constructor(stream) { this.#from = stream[Symbol.asyncIterator](); }
  async #more() {
    const { value, done } = await this.#from.next();
    if (done) throw new Error("the answer ended early");
    this.#rest = this.#rest.length ? Buffer.concat([this.#rest, value]) : value;
  }
  async line() {
    let end;
    while ((end = this.#rest.indexOf(10)) < 0) await this.#more();
    const text = this.#rest.subarray(0, end).toString("utf8");
    this.#rest = this.#rest.subarray(end + 1);
    return JSON.parse(text);
  }
  /** Whatever still comes: an output nobody reads to its end keeps the process from being over. */
  async end() { while (!(await this.#from.next()).done); }
  async bytes(n, take) {
    while (n > 0) {
      if (!this.#rest.length) await this.#more();
      const part = this.#rest.subarray(0, n);
      take(part);
      this.#rest = this.#rest.subarray(part.length);
      n -= part.length;
    }
  }
}

async function run({ run: _run, ...inst }, { folder = "", ...job }, answer) {
  const child = inProject(inst, process.execPath, ["-e", PROGRAM, "--", folder], { cwd: inst.root, env: process.env, stdio: ["pipe", "pipe", "pipe"], purpose: "file" });
  const errors = [];
  child.stderr.on("data", (d) => errors.push(d));
  const over = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}: ${Buffer.concat(errors).toString("utf8").slice(-500)}`))));
  });
  const reader = new Reader(child.stdout);
  const work = answer(reader);
  // Through the reader also when the answer could not be taken: a stream somebody iterates over does not run off with resume().
  void work.catch(() => {}).then(() => reader.end()).catch(() => {});
  if (writeStdin(child, JSON.stringify(job)) !== false) closeStdin(child);
  // The end of the process says why; an answer that broke off only says that it did.
  await over;
  return work;
}

export const askThere = (inst, job) => run(inst, job, (reader) => reader.line());

export const filesFrom = (inst, job, { begin, each }) => run(inst, job, async (reader) => {
  const { files, left } = await reader.line();
  let short = 0;
  let now = null; // { i, fd, part, n }
  const over = () => {
    if (!now) return;
    const { i, fd, part, n } = now;
    now = null;
    if (fd === null) return;
    fs.closeSync(fd);
    if (n === files[i].size - files[i].from) { each(files[i], part); return; }
    fs.rmSync(part, { force: true }); // it changed under the hand of the program: next time
    short++;
  };
  const start = (i) => {
    const part = begin(files[i]);
    now = { i, part, n: 0, fd: part ? fs.openSync(part, "w", 0o600) : null };
  };
  try {
    let next = 0;
    // An empty file has no piece: it is begun and over where its turn comes.
    const upTo = (i) => { while (next < i) { over(); start(next++); } };
    for (;;) {
      const { i, n } = await reader.line();
      if (i < 0) { upTo(files.length); break; }
      if (!files[i] || i < next - 1) throw new Error("a piece of no file");
      upTo(i + 1);
      await reader.bytes(n, (part) => { if (now.fd !== null) fs.writeSync(now.fd, part); now.n += part.length; });
    }
    over();
  } finally {
    if (now?.fd) { fs.closeSync(now.fd); fs.rmSync(now.part, { force: true }); }
  }
  return { left, short };
});
