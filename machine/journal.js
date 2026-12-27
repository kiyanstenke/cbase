// One output stream of one process on disk, readable by the user alone: written before it is sent, so a lost connection, a new server
// and a crash of this service find it again. Positions count from the first byte the process ever wrote.
//
// Pieces `<name>.<position of the first byte>`: forgetting deletes whole pieces, so the disk may hold a little before `start`, but nobody
// reads there any more.
import fs from "node:fs";
import path from "node:path";

/** The same for what must never lie on the disk: kept in memory, and gone with the service. */
export class HeldJournal {
  #bytes = Buffer.alloc(0);
  start = 0;
  end = 0;
  get held() { return this.end - this.start; }
  append(bytes) { this.#bytes = Buffer.concat([this.#bytes, bytes]); this.end += bytes.length; }
  read(from, max) { return from < this.start ? Buffer.alloc(0) : this.#bytes.subarray(from - this.start, from - this.start + max); }
  forget(position) {
    const to = Math.max(this.start, Math.min(position, this.end));
    this.#bytes = Buffer.from(this.#bytes.subarray(to - this.start));
    this.start = to;
  }
  close() {}
}

export class Journal {
  #dir; #name; #piece; #pieces; #fd = null;

  /** `piece`: size at which a new file begins. Existing pieces are taken up (after a crash of the service). */
  constructor(dir, name, { piece = 4 * 1024 * 1024 } = {}) {
    this.#dir = dir; this.#name = name; this.#piece = piece;
    this.#pieces = fs.readdirSync(dir).filter((n) => n.startsWith(`${name}.`)).map((n) => Number(n.slice(name.length + 1))).sort((a, b) => a - b)
      .map((at) => ({ at, size: fs.statSync(this.#file(at)).size }));
    const last = this.#pieces.at(-1);
    this.start = this.#pieces[0]?.at ?? 0; // the first position that can still be read
    this.end = last ? last.at + last.size : 0;
  }

  #file(at) { return path.join(this.#dir, `${this.#name}.${at}`); }
  get held() { return this.end - this.start; }

  #open(at) { return fs.openSync(this.#file(at), fs.constants.O_WRONLY | fs.constants.O_CREAT, 0o600); }

  /** All of `bytes` or an error (a full disk): then nothing counts as written, and the same call may be repeated. */
  append(bytes) {
    let last = this.#pieces.at(-1);
    if (!last || last.size >= this.#piece) {
      this.close();
      last = { at: this.end, size: 0 };
      this.#fd = this.#open(last.at);
      this.#pieces.push(last);
    }
    this.#fd ??= this.#open(last.at);
    for (let done = 0; done < bytes.length;) done += fs.writeSync(this.#fd, bytes, done, bytes.length - done, last.size + done);
    last.size += bytes.length;
    this.end += bytes.length;
  }

  /** At most `max` bytes from `from` on; empty at the end. */
  read(from, max) {
    const piece = this.#pieces.findLast((p) => p.at <= from);
    if (!piece || from < this.start || from >= this.end) return Buffer.alloc(0);
    const out = Buffer.alloc(Math.min(max, piece.at + piece.size - from));
    const fd = fs.openSync(this.#file(piece.at), "r");
    try { return out.subarray(0, fs.readSync(fd, out, 0, out.length, from - piece.at)); } finally { fs.closeSync(fd); }
  }

  /** What lies before `position` is gone. */
  forget(position) {
    this.start = Math.max(this.start, Math.min(position, this.end));
    while (this.#pieces.length > 1 && this.#pieces[0].at + this.#pieces[0].size <= this.start) fs.rmSync(this.#file(this.#pieces.shift().at), { force: true });
  }

  close() { if (this.#fd !== null) fs.closeSync(this.#fd); this.#fd = null; }
}
