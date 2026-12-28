// A newer version of the service comes from the server it belongs to, and is taken only if the platform says it is signed by the same people
// as this one. The server names it (`package` in the answer of `session`); it cannot make one, and it cannot hand an old one over as new:
// what counts is the version inside the signed package.
//
// UNTIL THE SIGNATURE IS CHECKED it is a file from anybody: it may be no larger than UNPACKED when it is unpacked, needs that room on the disk, and
// after one that was refused the next is not even asked for within an hour. The signature does not cover the name of the folder the app
// lies in, and the autostart starts it under exactly that name: a package with another one is refused (`packaged` of the platform).
//
//   <service>/versions/<version>/   one per version, the package as it was unpacked
//   <service>/current, previous     links to one of them; the autostart starts what lies behind `current`
//   <service>/bad                   versions that died again and again, one per line
//
// It takes over while no agent works: until then the server lets new runs wait (`machine.update`). The service then ends in order, and
// the starter starts what lies behind `current`. If that dies three times within a minute, the STARTER goes back to `previous` and notes
// the version in `bad` (machine/native/darwin/starter/Supervisor.swift) — it is the one part that still runs when the new service does not.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const LARGEST = 512 * 1024 * 1024;
export const UNPACKED = 1536 * 1024 * 1024;
const FILES = 100_000;
const AGAIN_MS = 60 * 60_000;
/** While one of these runs nothing is changed; services and terminals end with the change. "turn": one that lives on the server (OpenRouter) and
 *  has no process here between two commands. */
const WORKING = ["run", "agent", "tool", "mcp", "git", "file", "turn"];

export function newer(a, b) {
  const [x, y] = [a, b].map((v) => VERSION.exec(v ?? "")?.slice(1).map(Number));
  if (!x || !y) return false;
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}

/** Links replaced as a whole. Their target is relative: the folder of the service may be reached by another path. */
function link(service, name, version) {
  const temp = path.join(service, `${name}.new`);
  fs.rmSync(temp, { force: true });
  fs.symlinkSync(path.join("versions", version), temp, "dir");
  fs.renameSync(temp, path.join(service, name));
}
const behind = (service, name) => { try { return path.basename(fs.readlinkSync(path.join(service, name))); } catch { return null; } };
export const badVersions = (service) => { try { return fs.readFileSync(path.join(service, "bad"), "utf8").split("\n").filter(Boolean); } catch { return []; } };

/** `previous` first: at no moment does anything point to nothing. */
export function switchTo(service, version) {
  const now = behind(service, "current");
  if (now && now !== version) link(service, "previous", now);
  link(service, "current", version);
  const keep = [version, behind(service, "previous")];
  for (const n of fs.readdirSync(path.join(service, "versions"))) if (!keep.includes(n)) fs.rmSync(path.join(service, "versions", n), { recursive: true, force: true });
}

/** The bytes and the number of what lies in a folder; a file with holes counts as long as it says it is. */
function weigh(folder) {
  let bytes = 0, files = 0;
  const all = fs.opendirSync(folder, { recursive: true });
  try { for (let e = all.readSync(); e && files <= FILES; e = all.readSync()) { files++; if (e.isFile()) bytes += fs.lstatSync(path.join(e.parentPath, e.name)).size; } } finally { all.closeSync(); }
  return { bytes, files };
}
/** `file` into `folder`, and not one byte more than `most`: it is counted before tar gets it. */
async function unpack(file, folder, most) {
  const tar = spawn("tar", ["-xf", "-", "-C", folder], { stdio: ["pipe", "ignore", "pipe"] });
  let said = "", size = 0;
  tar.stderr.on("data", (d) => { if (said.length < 1_000) said += d; });
  const over = new Promise((resolve) => { tar.once("error", (e) => { said += e.message; resolve(null); }); tar.once("close", resolve); });
  const counted = new Transform({ transform(part, _e, done) { size += part.length; done(size > most ? new Error("the package is too large, stopped on the way") : null, part); } });
  let broken = null;
  try { await pipeline(fs.createReadStream(file), createGunzip(), counted, tar.stdin, { signal: AbortSignal.timeout(10 * 60_000) }); } catch (e) { broken = e; }
  // Its end of the pipe is gone: tar has seen the end of the archive, or says itself what is wrong. With bytes on their way that is EPIPE, between two of them the other.
  const left = ["EPIPE", "ERR_STREAM_PREMATURE_CLOSE"].includes(broken?.code);
  if (broken && !left) tar.kill("SIGKILL");
  const code = await over;
  if (broken && !left) throw broken.code?.startsWith("Z_") ? new Error(`cannot be unpacked: ${broken.message}`) : broken;
  if (code !== 0) throw new Error(`cannot be unpacked: ${said.trim().slice(0, 300)}`);
  const { bytes, files } = weigh(folder);
  if (bytes > most || files > FILES) throw new Error("the package is too large");
}

/** Is the program there that the autostart will start? */
function runs(app, packaged) {
  try { const file = path.join(app, packaged.program); fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}

/**
 * The package behind `offer` ({ version, sha256, size? }) as a version of its own below <service>/versions, checked in every way before it gets its name: whole,
 * no larger than it may be, signed by the right people (`verify`), and the version it says. Throws the reason and leaves nothing otherwise. Nothing runs
 * from it before `switchTo`. Also the desktop app's way to the first one (client/machine/).
 * `packaged`: the platform's; `download(file, most)`; `came()`: it is here whole; `fits(version)`: is the one inside wanted; `freeDisk`: what has to stay free on the disk
 */
export async function lay({ service, offer, packaged, download, verify, came = () => {}, fits = () => true, freeDisk = 0, largest = LARGEST, unpacked = UNPACKED }) {
  const versions = path.join(service, "versions");
  const file = path.join(versions, "download.tar.gz");
  const folder = path.join(versions, "unpacked");
  const clear = () => { for (const f of [file, folder]) fs.rmSync(f, { recursive: true, force: true }); };
  try {
    fs.mkdirSync(versions, { recursive: true, mode: 0o700 });
    clear();
    if (!packaged) throw new Error("there is no package for this system");
    if (offer.size > largest) throw new Error("the package is too large");
    const { bavail, bsize } = fs.statfsSync(versions);
    if (bavail * bsize - largest - unpacked < freeDisk) throw Object.assign(new Error("too little room on the disk of this machine"), { code: "ROOM" });
    fs.mkdirSync(folder, { mode: 0o700 });
    await download(file, largest);
    came();
    await unpack(file, folder, unpacked);
    const inside = fs.readdirSync(folder);
    if (inside.length !== 1 || inside[0] !== packaged.folder) throw new Error(`it holds something else than ${packaged.folder}`);
    const app = path.join(folder, inside[0]);
    if (!(await verify(app))) throw Object.assign(new Error("not signed by the same people as this service, or not checked by Apple"), { code: "SIGNATURE" });
    if (!runs(app, packaged)) throw new Error("the program the autostart starts is not in it");
    const list = fs.readdirSync(folder, { recursive: true }).filter((n) => n.split(path.sep).slice(-2).join("/") === "service/package.json" && !n.includes("node_modules"));
    const real = list.length === 1 ? JSON.parse(fs.readFileSync(path.join(folder, list[0]), "utf8")).version : null;
    if (real !== offer.version || !VERSION.test(real) || !fits(real)) throw new Error(`it says ${offer.version} and is ${real}`);
    fs.rmSync(path.join(versions, real), { recursive: true, force: true });
    fs.renameSync(folder, path.join(versions, real));
    return real;
  } finally { clear(); }
}

export class Updater {
  #busy = false; #tried = null; #from = 0;
  /** `version`: this one; `verify(folder)`, `packaged`: the platform's; `note(event)`; `ready(version)`: it waits for its turn; `freeDisk`: what has to
   *  stay free on the disk */
  constructor({ service, version, gateway, verify, packaged, note, ready, freeDisk = 0, largest = LARGEST, unpacked = UNPACKED, now = Date.now }) {
    Object.assign(this, { service, version, gateway, verify, packaged, note, ready, freeDisk, largest, unpacked, now, waiting: null });
  }
  /** Does this service run from a package at all? From the repository there is nothing to exchange. */
  get possible() { return behind(this.service, "current") !== null; }

  /** `offer`: { version, sha256, size? } | null. Resolves when it is laid down, or is none for this machine; never throws. */
  async take(offer, token) {
    if (!offer || !this.possible || this.#busy || this.waiting || !/^[0-9a-f]{64}$/.test(offer.sha256)) return;
    if (!newer(offer.version, this.version) || badVersions(this.service).includes(offer.version) || this.#tried === offer.sha256) return;
    const wait = this.#from - this.now();
    if (wait > 0 && wait <= AGAIN_MS) return;
    this.#busy = true;
    try {
      this.waiting = await lay({
        service: this.service, offer, packaged: this.packaged, verify: this.verify, freeDisk: this.freeDisk, largest: this.largest, unpacked: this.unpacked,
        download: (file, most) => this.gateway.download({ sha256: offer.sha256, token, file, most }),
        came: () => { this.#tried = offer.sha256; }, // what is wrong with it now stays wrong
        fits: (real) => newer(real, this.version),
      });
      this.ready(this.waiting);
    } catch (e) {
      this.#from = this.now() + AGAIN_MS;
      this.note({ event: "refused", what: "update", version: offer.version, reason: String(e.message) });
    } finally { this.#busy = false; }
  }
  /** May it take over now, with these purposes running? */
  mayChange(purposes) { return Boolean(this.waiting) && !purposes.some((p) => WORKING.includes(p)); }
  /** Throws, and `current` stays, when what waited is not there any more. */
  change() {
    if (!runs(path.join(this.service, "versions", this.waiting, this.packaged.folder), this.packaged)) throw new Error("the version that waited is gone");
    switchTo(this.service, this.waiting);
    this.note({ event: "updated", from: this.version, to: this.waiting });
  }
}
