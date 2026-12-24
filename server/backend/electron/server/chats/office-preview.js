// Office documents in the output folder as PDF: a slide deck, a text or a spreadsheet is shown in the window through the PDF viewer
// the clients already have. LibreOffice (`soffice --headless --convert-to pdf`, installed in the backend image) converts a copy of
// the file once; the PDF is kept under the content's checksum, so opening it again costs nothing and a rewritten file converts anew.
//
//   officeKind(name)        → whether the name is an office document's (runtime/file-kinds.js)
//   officePdf(fd, name, o)  → the path of the PDF (cached), or throws with `status`: 501 no converter, 413 too large, 422 failed
//
// One conversion at a time per process (LibreOffice is heavy and its profile is not shared safely); the same content requested
// again while it waits or converts shares that conversion, its failure included. Each run gets a profile and a work folder of its
// own, removed afterwards.
//
// NOTHING HOLDS THE QUEUE LONGER THAN THE DEADLINE. The converter is a launcher with children: it runs in a process group of its
// own (runtime/process-group.js), the deadline ends the whole group and frees the queue AT ONCE — waiting for `close` would mean
// waiting for a pipe that a child can keep open. The group also ends when the launcher does, and with the backend.
// Guard: server/backend/test/office-preview.test.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

import { fileKind } from "../runtime/file-kinds.js";
import { endGroup, trackGroup } from "../runtime/process-group.js";

export const officeKind = (name) => fileKind(name) === "office";

/** Larger files are not converted (a deck of that size is rare; the conversion would hold the queue for minutes). */
export const OFFICE_MAX_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
/** After the launcher's end: how long its last output is awaited before the run counts as done (`close` may never come). */
const OUTPUT_GRACE_MS = 1_000;
/** The cache keeps the newest PDFs up to this many; older ones go when a new one is written. */
const CACHE_KEEP = 200;

const defaultCache = () => process.env.CBASE_OFFICE_CACHE || path.join(process.env.HOME || os.tmpdir(), ".cache", "cbase-office-pdf");
const defaultBinary = () => process.env.CBASE_SOFFICE || "soffice";

const failure = (status, message) => Object.assign(new Error(message), { status });

let queue = Promise.resolve();
const open = new Map(); // target PDF -> its waiting or running conversion

function isZip(fd) {
  const head = Buffer.alloc(4);
  return fs.readSync(fd, head, 0, 4, 0) === 4 && head.equals(Buffer.from("PK\x03\x04"));
}

/** Hash the open file (the checked descriptor, never the path again) and copy it into `target` at the same time. */
async function copyAndHash(fd, target) {
  const hash = crypto.createHash("sha256");
  const input = fs.createReadStream(null, { fd, autoClose: false, start: 0 });
  const output = fs.createWriteStream(target);
  await new Promise((resolve, reject) => {
    input.on("data", (chunk) => hash.update(chunk));
    input.on("error", reject);
    output.on("error", reject);
    output.on("finish", resolve);
    input.pipe(output);
  });
  return hash.digest("hex");
}

// → { out, timedOut } — settles on the launcher's end or at the deadline, whatever its children do.
function run(binary, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let out = "";
    let child, grace, settled = false;
    try { child = trackGroup(spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], detached: true })); } catch (e) { reject(e); return; }
    const stop = () => {
      settled = true;
      clearTimeout(deadline);
      clearTimeout(grace);
      void endGroup(child, { graceMs: 0 });
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const finish = (timedOut) => { stop(); resolve({ timedOut, out: out.slice(-2000) }); };
    const deadline = setTimeout(() => finish(true), timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (e) => { stop(); reject(e); });
    child.on("exit", () => {
      if (settled) return;
      clearTimeout(deadline);
      void endGroup(child, { graceMs: 0 });
      grace = setTimeout(() => finish(false), OUTPUT_GRACE_MS);
    });
    child.on("close", () => finish(false));
  });
}

function prune(cache) {
  try {
    const files = fs.readdirSync(cache).filter((f) => f.endsWith(".pdf"))
      .map((f) => ({ f, t: fs.statSync(path.join(cache, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(CACHE_KEEP)) fs.rmSync(path.join(cache, f), { force: true });
  } catch {}
}

async function convert({ work, input, cache, target, binary, timeoutMs }) {
  const profile = path.join(work, "profile");
  const res = await run(binary, [
    `-env:UserInstallation=file://${profile}`, "--headless", "--norestore", "--nologo", "--nodefault", "--nolockcheck",
    "--convert-to", "pdf", "--outdir", work, input,
  ], timeoutMs).catch((e) => {
    if (e?.code === "ENOENT") throw failure(501, "No document converter is installed on this server.");
    throw failure(422, `The conversion did not start: ${e?.message || e}`);
  });
  const made = path.join(work, `${path.parse(input).name}.pdf`);
  if (res.timedOut) throw failure(422, "The conversion took too long and was stopped.");
  if (!fs.existsSync(made) || fs.statSync(made).size === 0) throw failure(422, `The document could not be converted.${res.out.trim() ? ` ${res.out.trim()}` : ""}`);
  fs.mkdirSync(cache, { recursive: true });
  const partial = `${target}.${process.pid}.part`;
  fs.copyFileSync(made, partial);
  fs.renameSync(partial, target);
  prune(cache);
}

/**
 * The PDF of an office document, from the open descriptor `fd` (the caller closes it). Returns `{ path }` of the cached PDF.
 * `o`: `{ cache, binary, timeoutMs }` for tests; by default the persistent HOME and `soffice` from PATH.
 */
export async function officePdf(fd, name, o = {}) {
  if (!officeKind(name)) throw failure(415, "Not an office document.");
  // `.key` is also what a private key is called: a Keynote document is a ZIP, everything else never reaches the converter.
  if (/\.key$/i.test(name) && !isZip(fd)) throw failure(415, "Not an office document.");
  const size = fs.fstatSync(fd).size;
  if (size > OFFICE_MAX_BYTES) throw failure(413, "The document is too large for a preview.");
  const cache = o.cache || defaultCache();
  const binary = o.binary || defaultBinary();
  const timeoutMs = o.timeoutMs || TIMEOUT_MS;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-office-"));
  try {
    const input = path.join(work, `document${path.extname(name).toLowerCase()}`);
    const hash = await copyAndHash(fd, input);
    const target = path.join(cache, `${hash}.pdf`);
    if (fs.existsSync(target)) {
      try { const now = new Date(); fs.utimesSync(target, now, now); } catch {}
      return { path: target };
    }
    let job = open.get(target);
    if (!job) {
      job = queue.then(() => convert({ work, input, cache, target, binary, timeoutMs })).finally(() => open.delete(target));
      open.set(target, job);
      queue = job.catch(() => {});
    }
    await job;
    return { path: target };
  } finally {
    // With retries: a child killed a moment ago may still have written into the folder.
    await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  }
}
