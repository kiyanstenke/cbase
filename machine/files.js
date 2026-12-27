// The operations of the channel that touch files: put, get, text, place. Everything else (explorer, editor, git) runs as a process.
// `put` writes below the two roots and nowhere else: never into the program, the key, the sign-ins or the log of the service.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { LIMITS, isRelative } from "./protocol.js";

export class OpError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const refuse = (code, message) => { throw new OpError(code, message); };

/** Is `target` the folder `root` or inside it (both real paths)? */
export function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** The place of `rel` below `root`; a symlink on the way that leads out is refused like "..". Creates the folders. */
export function placeBelow(root, rel) {
  if (!isRelative(rel)) refuse("PATH_FORBIDDEN", `not a relative name: ${rel}`);
  const real = fs.realpathSync(root);
  const target = path.join(real, ...rel.split("/"));
  let there = path.dirname(target);
  while (!fs.existsSync(there)) there = path.dirname(there);
  if (!inside(real, fs.realpathSync(there))) refuse("PATH_FORBIDDEN", `leads out of its root: ${rel}`);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  return target;
}

/** A file that comes in pieces: written beside its place, checked, then renamed. `notes`: a folder of the service where its half name stands until it
 *  is whole, because a crash leaves it in the middle of the person's project (`clearHalves`). */
export class Incoming {
  constructor(target, { size, sha256, mode, notes }) {
    const half = crypto.randomBytes(6).toString("hex");
    Object.assign(this, { target, size, sha256, have: 0, note: path.join(notes, half), temp: `${target}.${half}.part`, hash: crypto.createHash("sha256") });
    fs.writeFileSync(this.note, this.temp, { mode: 0o600 });
    try { this.fd = fs.openSync(this.temp, "wx", mode); } catch (e) { fs.rmSync(this.note, { force: true }); throw e; }
  }
  /** → done or not; throws CHECKSUM when the content is not the announced one */
  take(bytes) {
    for (let done = 0; done < bytes.length;) done += fs.writeSync(this.fd, bytes, done);
    this.hash.update(bytes);
    this.have += bytes.length;
    if (this.have < this.size) return false;
    fs.closeSync(this.fd); this.fd = null;
    if (this.have > this.size || this.hash.digest("hex") !== this.sha256) { this.drop(); refuse("CHECKSUM", "the content is not the announced one"); }
    fs.renameSync(this.temp, this.target);
    fs.rmSync(this.note, { force: true });
    return true;
  }
  drop() { if (this.fd !== null) fs.closeSync(this.fd); this.fd = null; fs.rmSync(this.temp, { force: true }); fs.rmSync(this.note, { force: true }); }
}
/** What a crash left half: at the start, before anybody works in these folders. */
export function clearHalves(notes) {
  fs.mkdirSync(notes, { recursive: true, mode: 0o700 });
  for (const half of fs.readdirSync(notes)) {
    const note = path.join(notes, half);
    try { const file = fs.readFileSync(note, "utf8"); if (path.isAbsolute(file) && file.endsWith(`.${half}.part`)) fs.rmSync(file, { force: true }); fs.rmSync(note, { force: true }); } catch { /* the next start tries again */ }
  }
}

/** A file that goes out: the checksum covers the whole file, also when it is fetched from the middle. */
export class Outgoing {
  constructor(file, from) {
    let stat;
    try { stat = fs.statSync(file); } catch { refuse("NOT_FOUND", `no such file: ${file}`); }
    if (!stat.isFile()) refuse("NOT_FOUND", `not a file: ${file}`);
    this.fd = fs.openSync(file, "r");
    this.at = 0; // read so far = sent so far, once `from` is reached
    this.hash = crypto.createHash("sha256");
    while (this.at < from) if (!this.#next(from - this.at).length) { this.close(); refuse("OP_BAD", `the file ends before ${from}`); }
  }
  #next(max) {
    const buffer = Buffer.alloc(Math.min(max, LIMITS.data));
    const bytes = buffer.subarray(0, fs.readSync(this.fd, buffer, 0, buffer.length, this.at));
    this.hash.update(bytes);
    this.at += bytes.length;
    return bytes;
  }
  next() { return this.#next(LIMITS.data); }
  body() { return { size: this.at, sha256: this.hash.digest("hex") }; }
  close() { if (this.fd !== null) fs.closeSync(this.fd); this.fd = null; }
}

/** Does this folder tell upper from lower case? Measured on a name that is there, without writing. null: no name to ask with. */
export function caseSensitive(folder) {
  const flip = (s) => { const upper = s.toUpperCase(); return upper !== s ? upper : s.toLowerCase(); };
  const names = fs.readdirSync(folder).map((n) => [folder, n]).concat([[path.dirname(folder), path.basename(folder)]]);
  const found = names.find(([, n]) => flip(n) !== n);
  if (!found) return null;
  const [dir, name] = found;
  if (fs.readdirSync(dir).includes(flip(name))) return true; // both there, next to each other
  return !fs.existsSync(path.join(dir, flip(name)));
}

/** The folder a person chose, as its real path and as its disk spells it: where upper and lower case or two forms of an accent are the same, they may
 *  have typed the other, and two spellings of one folder are one place. What the system makes of a name beyond that (the address behind a
 *  network drive) is not taken. */
function spelled(folder) {
  const fold = (s) => s.normalize("NFC").toLowerCase();
  const root = fs.realpathSync(folder);
  const disk = fs.realpathSync.native(root);
  return fold(disk) === fold(root) ? disk : root;
}
/** → { root, caseSensitive, main? }; `main`: see `repositoryOf` */
export function place(folder) {
  let root;
  try { root = spelled(folder); } catch { refuse("NOT_FOUND", `no such folder: ${folder}`); }
  if (!path.isAbsolute(folder) || !fs.statSync(root).isDirectory()) refuse("NOT_FOUND", `not a folder: ${folder}`);
  const main = repositoryOf(root);
  return { root, caseSensitive: caseSensitive(root), ...(main ? { main } : {}) };
}
/** `root` is a worktree of a git repository → the folder of that, or null. What the worktree says of itself counts only when the repository names it too:
 *  any folder can claim to belong to one. */
function repositoryOf(root) {
  const line = (file) => { if (!fs.lstatSync(file).isFile() || fs.statSync(file).size > 10_000) throw new Error("no line"); return fs.readFileSync(file, "utf8").trim(); };
  try {
    const own = fs.realpathSync(path.resolve(root, /^gitdir: (.+)$/.exec(line(path.join(root, ".git")))[1]));
    if (path.basename(path.dirname(own)) !== "worktrees" || fs.realpathSync(path.resolve(own, line(path.join(own, "gitdir")))) !== fs.realpathSync(path.join(root, ".git"))) return null;
    const repository = path.dirname(path.dirname(own));
    return spelled(path.basename(repository) === ".git" ? path.dirname(repository) : repository);
  } catch { return null; } // no worktree
}
