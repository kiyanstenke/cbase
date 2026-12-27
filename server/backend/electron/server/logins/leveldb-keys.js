// Which keys lie in a LevelDB, read from its files: Chromium keeps the Local Storage of a profile in one and has no other way to say for which addresses. Only the keys, and more of them than hold (a deleted one stays in
// the files for a while): whoever clears something may ask for too much, never for too little. Nothing is written here, and no lock is needed; the caller knows that no browser runs on it.
//
// A file may come out of a project's container, so nothing in it is believed: a length that leads outside ends the piece it stands in, and what cannot be read is left out, as Chromium leaves it out. And reading holds up the whole
// server, so it has a price (`spend`): every file, every byte that is read or unpacked, every key. One folder costs READ_MAX at most, then it is TooMuch, which means nobody can say what is in it, and never "nothing".
// The form: https://github.com/google/leveldb/tree/main/doc (log_format.md, table_format.md), Snappy: format_description.txt of google/snappy. Against a real Chromium: login-lines.test.js (4).
import fs from "node:fs";
import path from "node:path";
import { readFromRuntimeFolder } from "../runs/runtime-write.js";

/** For one folder: some 60 MB as they lie there, packed, and half a second. Chromium gives a website 10 MB. */
export const READ_MAX = 128 * 1024 * 1024;
const FILE_COSTS = 65_536, KEY_COSTS = 256;
export class TooMuch extends Error { code = "TOO_MUCH"; }
const BLOCK = 32_768, HEADER = 7, FOOTER = 48, TRAILER = 8;

class Reader {
  constructor(bytes, at = 0) { this.bytes = bytes; this.at = at; }
  get done() { return this.at >= this.bytes.length; }
  number() {
    let n = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (this.done) throw new RangeError("cut off");
      const b = this.bytes[this.at++];
      n += (b & 127) * 2 ** shift;
      if (b < 128) return n;
    }
    throw new RangeError("no number");
  }
  take(n) { if (this.at + n > this.bytes.length) throw new RangeError("cut off"); return this.bytes.subarray(this.at, this.at += n); }
}

// The log: blocks with pieces of records, each a batch of keys that were set or deleted.
function* logRecords(file) {
  let parts = [];
  for (let block = 0; block < file.length; block += BLOCK) {
    const end = Math.min(block + BLOCK, file.length);
    for (let at = block; at + HEADER <= end;) {
      const length = file.readUInt16LE(at + 4), type = file[at + 6], from = at + HEADER;
      if (type < 1 || type > 4 || from + length > end) { parts = []; break; }
      if (type === 1 || type === 2) parts = [];
      parts.push(file.subarray(from, from + length));
      if (type === 1 || type === 4) { yield Buffer.concat(parts); parts = []; }
      at = from + length;
    }
  }
}
const broken = (e) => { if (e instanceof TooMuch) throw e; }; // the rest of this piece is left out
function* logKeys(file, spend) {
  for (const record of logRecords(file)) {
    const r = new Reader(record, 12); // number and count
    try { while (!r.done) { const [kind] = r.take(1), key = r.take(r.number()); if (kind === 1) r.take(r.number()); else if (kind !== 0) break; spend(KEY_COSTS); yield key; } } catch (e) { broken(e); }
  }
}

function unsnap(bytes, spend) {
  const r = new Reader(bytes), size = r.number();
  if (size > bytes.length * 64) throw new RangeError("more than it can unpack to");
  spend(size);
  const out = Buffer.alloc(size);
  let to = 0;
  while (!r.done) {
    const tag = r.take(1)[0], kind = tag & 3;
    let length = (tag >> 2) + 1;
    if (kind === 0) {
      if (length > 60) length = r.take(length - 60).reduce((n, b, i) => n + b * 256 ** i, 1);
      const piece = r.take(length);
      if (to + length > size) throw new RangeError("too long");
      out.set(piece, to);
      to += length;
      continue;
    }
    let back;
    if (kind === 1) { length = ((tag >> 2) & 7) + 4; back = ((tag >> 5) << 8) | r.take(1)[0]; } else back = r.take(kind === 2 ? 2 : 4).reduce((n, b, i) => n + b * 256 ** i, 0);
    if (!back || back > to || to + length > size) throw new RangeError("outside");
    for (; length > 0; length--, to++) out[to] = out[to - back];
  }
  return out;
}
const handle = (r) => ({ at: r.number(), size: r.number() });
function* tableBlock(file, { at, size }, spend) {
  if (at + size + 1 > file.length) return;
  const raw = file.subarray(at, at + size), kind = file[at + size];
  if (kind > 1) return;
  const block = kind ? unsnap(raw, spend) : raw;
  if (block.length < 4) return;
  const end = block.length - 4 - 4 * block.readUInt32LE(block.length - 4), r = new Reader(block);
  let key = Buffer.alloc(0);
  while (r.at < end) {
    const shared = r.number(), own = r.number(), value = r.number();
    if (shared > key.length) return;
    spend(KEY_COSTS + shared + own);
    key = Buffer.concat([key.subarray(0, shared), r.take(own)]);
    yield { key: key.subarray(0, Math.max(0, key.length - TRAILER)), value: r.take(value) };
  }
}
function* tableKeys(file, spend) {
  if (file.length < FOOTER) return;
  const footer = new Reader(file.subarray(file.length - FOOTER));
  try {
    handle(footer); // of what stands beside the keys
    for (const { value } of tableBlock(file, handle(footer), spend)) try { for (const { key } of tableBlock(file, handle(new Reader(value)), spend)) yield key; } catch (e) { broken(e); }
  } catch (e) { broken(e); }
}

/** Every key in the LevelDB `dir`, as bytes; some more than once. Throws TooMuch. */
export function* leveldbKeys(dir) {
  let names = [], left = READ_MAX;
  try { names = fs.readdirSync(dir); } catch { return; }
  const spend = (n) => { if ((left -= n) < 0) throw new TooMuch("more than one reading may cost"); };
  for (const name of names) {
    const keys = name.endsWith(".log") ? logKeys : /\.(ldb|sst)$/.test(name) ? tableKeys : null;
    if (!keys) continue;
    const file = path.join(dir, name);
    let bytes, size;
    try { const s = fs.lstatSync(file); if (!s.isFile()) continue; size = s.size; } catch { continue; } // swept away meanwhile
    if (size > left) throw new TooMuch("one file");
    try { bytes = readFromRuntimeFolder(file, null, { maxBytes: left }) ?? fs.readFileSync(file); } catch { continue; } // or since then
    spend(FILE_COSTS + bytes.length);
    yield* keys(bytes, spend);
  }
}
