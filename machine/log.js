// The log of the machine: what was started here, by which chat, and what was allowed, stopped, changed. For the person, on the machine,
// readable without cbase: `<logs>/<YYYY-MM-DD>.jsonl`, one line of JSON each, 90 days. A day with much in it goes on in `<day>.2.jsonl`, `<day>.3.jsonl` …
//
//   { n, t, event, …, prev }     n counts from 1, `prev` is the SHA-256 of the line before
//   event: started (chat, project, purpose, program, cwd, command?) · refused · ended (exit) · command (what an agent ran in its own shell) ·
//          allowed · taken-back · phone · phone-removed · stopped · all-ended (left) · unknown (left: could not be ended) · lifted · paired ·
//          removed · set-up · updated · service (it began) · pruned (before)
//
// TAMPER-EVIDENT, NOT TAMPER-PROOF. A program that runs as the person can delete the files. But a line changed or taken out breaks the
// chain, a file missing at the front is missing without `pruned`, and a cut end no longer reaches the last line noted beside the state
// (`<service>/log-head`) and told to the server with every `session`, where it is only ever added to. Nothing the channel can ask for
// writes or deletes here. Values of the environment never get in.
//
// NOBODY FILLS IT FROM OUTSIDE. What is refused needs no permission, so a server could have it written without end and push the older days out:
// of one reason an hour gets REFUSALS lines, and one more says how many there were beyond. Every text is cut to a length a person reads. Whoever
// MAY start something here can fill it with starts: each one is written, because unseen nothing starts.
//
// NEVER BACK. A line goes into the newest file, also when the clock says an earlier day (a flight to the west, a clock set right): the order of
// the files is that of the numbers.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeWhole } from "./state.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const NAME = /^(\d{4}-\d\d-\d\d)(?:\.([1-9]\d*))?\.jsonl$/;
const placeOf = (name) => { const [, day, part] = NAME.exec(name); return { day, part: Number(part ?? 1) }; };
const inOrder = (a, b) => { const [x, y] = [placeOf(a), placeOf(b)]; return x.day === y.day ? x.part - y.part : x.day < y.day ? -1 : 1; };
const TWO = (n) => String(n).padStart(2, "0");
export const dayOf = (at) => { const d = new Date(at); return `${d.getFullYear()}-${TWO(d.getMonth() + 1)}-${TWO(d.getDate())}`; };

/** Longest command that is kept whole. */
const COMMAND = 4_000;
/** How long any other text gets; ids and names are far shorter. */
const TEXT = 100;
const TEXTS = { command: COMMAND + 60, cwd: 1_000, copy: 1_000, reason: 500, server: 300 };
/** Longer than any line written here: nothing of this length is read into memory. */
const LINE = 256 * 1024;
const REFUSALS = 20;
const HOUR = 3_600_000;
const cut = (s, max) => (s.length > max ? `${s.slice(0, max)} …` : s);
function bounded(x, max = TEXT) {
  if (typeof x === "string") return cut(x, max);
  if (Array.isArray(x)) return x.slice(0, 50).map((v) => bounded(v)).concat(x.length > 50 ? [`… ${x.length - 50} more`] : []);
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).slice(0, 20).map(([k, v]) => [cut(k, TEXT), bounded(v)])) : x;
}
export const shortened = (s) => (s.length > COMMAND ? `${s.slice(0, COMMAND)} … (${s.length - COMMAND} more characters)` : s);
/** Arguments as one line, without what stands for a secret by its place: a password in an address, for Docker the value of an `-e NAME=value` (for
 *  Node `-e` is the text it runs, and that is what the person has to see). */
export const commandOf = (args, program) => shortened(args.map((a, i) => {
  if (typeof a !== "string") return `<stored text ${String(a.text).slice(0, 12)}>`;
  if (program === "docker" && /^(-e|--env)$/.test(args[i - 1] || "")) return a.replace(/=[^]*$/, "=…");
  return a.replace(/^--env=([^=]*)=[^]*$/, "--env=$1=…").replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, "$1…@");
}).join(" "));

export class Log {
  #dir; #headFile; #now; #count = 0; #head = ""; #waiting = []; #refused = new Map();
  /** Never throws: without a log nothing starts (`must`), but a stop has to work with whatever lies there. */
  constructor({ dir, service, days = 90, bytes = 500 * 1024 * 1024, part = 16 * 1024 * 1024, now = Date.now }) {
    Object.assign(this, { days, bytes, part });
    this.#dir = dir; this.#headFile = path.join(service, "log-head"); this.#now = now;
    const noted = this.#noted();
    try {
      const line = lastLine(path.join(dir, this.files().at(-1)));
      const { n } = JSON.parse(line);
      if (Number.isSafeInteger(n)) { this.#count = n; this.#head = sha(line); }
    } catch { /* none yet, half a line after a loss of power, or nothing that can be read */ }
    // Whatever stands there, no number is given out twice: the server would take it for a second history.
    if (noted && noted.count > this.#count) { this.#count = noted.count; this.#head = noted.head; }
  }
  files() {
    let names = [];
    try { names = fs.readdirSync(this.#dir); } catch (e) { if (e.code !== "ENOENT") throw e; }
    return names.filter((n) => NAME.test(n)).sort(inOrder);
  }
  #noted() {
    try {
      const [, count, head] = /^(\d{1,15}) ([0-9a-f]{64})\s*$/.exec(fs.readFileSync(this.#headFile, "utf8"));
      return { count: Number(count), head };
    } catch { return null; }
  }
  /** For `session`. */
  get head() { return { count: this.#count, head: this.#head }; }
  /** Is what the server was told last still a line of this log? Only here can that be seen: a log written anew and made longer looks from there like one
   *  that went on. What was cleared as too old, or cannot be read (`verify`), counts as yes. */
  has({ count, head }) {
    if (count >= this.#count) return count === this.#count && head === this.#head;
    try {
      for (const name of this.files().reverse()) {
        let before = false; // does this file reach back to it?
        for (const line of lines(path.join(this.#dir, name))) {
          if (line === null) return true;
          const n = Number(/^\{"n":(\d+),/.exec(line)?.[1]); // once a minute, so not the whole line
          if (!n) continue;
          if (n === count) return sha(line) === head;
          if (n > count) break;
          before = true;
        }
        if (before) return false; // it would have to stand here
      }
    } catch { /* cannot be read */ }
    return true;
  }

  /** Throws when the line cannot be written (a full disk): what must not happen unseen does not happen then. */
  must(event) {
    this.#counted();
    this.#flush();
    this.#append(event);
  }
  /** The same for what has happened already: without room it is written as soon as there is some, in order. */
  add(event) {
    this.#counted();
    if (event.event === "refused" && this.#beyond(event)) return;
    this.#later(event);
  }
  /** The service ends: what was only counted gets its line now. */
  settle() { this.#counted({ all: true }); }
  #later(event) {
    this.#waiting.push({ t: this.#now(), ...event });
    try { this.#flush(); } catch { /* the next line tries again */ }
  }
  /** Has this reason had its lines for this hour? Then it is only counted. The kinds are words of the service, never text of the server. */
  #beyond({ what, reason }) {
    const kind = String(what ?? reason);
    const seen = this.#refused.get(kind) ?? { what, reason: what === undefined ? reason : undefined, from: this.#now(), lines: 0, more: 0 };
    this.#refused.set(kind, seen);
    if (seen.lines < REFUSALS) { seen.lines++; return false; }
    seen.more++;
    return true;
  }
  #counted({ all = false } = {}) {
    for (const [kind, { what, reason, from, more }] of this.#refused) {
      const age = this.#now() - from;
      if (!all && age >= 0 && age < HOUR) continue;
      this.#refused.delete(kind);
      if (more) this.#later({ event: "refused", what, reason, more });
    }
  }
  #flush() { for (; this.#waiting.length; this.#waiting.shift()) this.#append(this.#waiting[0]); }
  #file(t) {
    const name = `${dayOf(t)}.jsonl`;
    const newest = this.files().at(-1);
    if (!newest) fs.mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    if (!newest || placeOf(name).day > placeOf(newest).day) return path.join(this.#dir, name);
    if (fs.statSync(path.join(this.#dir, newest)).size < this.part) return path.join(this.#dir, newest);
    const { day, part } = placeOf(newest);
    return path.join(this.#dir, `${day}.${part + 1}.jsonl`);
  }
  #append({ t = this.#now(), ...event }) {
    const file = this.#file(t);
    const begins = !fs.existsSync(file);
    const short = Object.fromEntries(Object.entries(event).map(([k, v]) => [k, bounded(v, TEXTS[k])]));
    const line = JSON.stringify({ n: this.#count + 1, t, ...short, prev: this.#head });
    const before = begins ? 0 : fs.statSync(file).size;
    const half = before > 0 && lastByte(file, before) !== 10; // a loss of power in the middle of a line: that line stays broken and is told
    try { fs.appendFileSync(file, `${half ? "\n" : ""}${line}\n`, { mode: 0o600 }); } catch (e) { try { if (begins) fs.rmSync(file, { force: true }); else fs.truncateSync(file, before); } catch { /* not there */ } throw e; }
    this.#count += 1;
    this.#head = sha(line);
    try { writeWhole(this.#headFile, `${this.#count} ${this.#head}\n`); } catch { /* the next line notes it */ }
    if (begins) this.#prune();
  }
  // Whole files, the oldest first. The last line of what goes away is named, so that the beginning is no gap.
  #prune() {
    const d = new Date(this.#now());
    const oldest = dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - this.days));
    const size = (n) => fs.statSync(path.join(this.#dir, n)).size;
    let all = this.files();
    let total = all.reduce((s, n) => s + size(n), 0);
    let before = 0;
    while (all.length > 1 && (placeOf(all[0]).day < oldest || total > this.bytes)) {
      const file = path.join(this.#dir, all[0]);
      total -= size(all[0]);
      try { before = JSON.parse(lastLine(file)).n; } catch { /* told as broken where the next one begins */ }
      fs.rmSync(file);
      all = all.slice(1);
    }
    if (before) this.#append({ event: "pruned", before });
  }

  /** Is the chain whole, up to the last line noted? → { ok, from, to, faults:[text] } */
  verify() {
    const found = [];
    const faults = { push(text) { if (found.length < 100) found.push(text); } }; // a file full of garbage has a fault in every line
    const pruned = new Set();
    let first = null, n = 0, head = null;
    let names = [];
    try { names = this.files(); } catch (e) { faults.push(`cannot be read: ${e.message}`); }
    for (const name of names) {
      let i = 0;
      for (const line of lines(path.join(this.#dir, name))) {
        const where = `${name} line ${++i}`;
        let e = null;
        try { e = JSON.parse(line); } catch { /* told below */ }
        if (!Number.isSafeInteger(e?.n)) { faults.push(`${where}: not readable`); head = null; continue; }
        if (e.event === "pruned") pruned.add(e.before);
        if (first === null) first = e.n;
        else if (e.n !== n + 1) faults.push(`${where}: number ${e.n} follows ${n}`);
        else if (head !== null && e.prev !== head) faults.push(`${where}: the line before it was changed`);
        n = e.n; head = sha(line);
      }
    }
    if (first !== null && first !== 1 && !pruned.has(first - 1)) faults.push(`the log begins with number ${first}, and nothing says that older days were cleared`);
    const noted = this.#noted();
    if (noted && (noted.count > n || (noted.count === n && head !== noted.head))) faults.push(`the last line is not the one noted (number ${noted.count})`);
    if (!noted && n > 0) faults.push("the note of the last line is missing");
    return { ok: found.length === 0, from: first ?? 0, to: n, faults: found };
  }
  /** The last `count` entries, as objects; what cannot be read is passed over (verify tells it). */
  last(count) {
    const found = [];
    let names = [];
    try { names = this.files(); } catch { /* verify tells it */ }
    for (const name of names.reverse()) {
      const some = [];
      for (const l of lines(path.join(this.#dir, name))) { try { const e = JSON.parse(l); if (typeof e?.event === "string") some.push(e); } catch { /* passed over */ } }
      found.unshift(...some.slice(-(count - found.length)));
      if (found.length >= count) break;
    }
    return found;
  }
}
/** The lines of a file, one after the other and never the whole file in memory; null for one that is too long to be of this log. */
function* lines(file) {
  let fd;
  try { fd = fs.openSync(file, "r"); if (!fs.fstatSync(fd).isFile()) throw new Error("not a file"); } catch { if (fd) fs.closeSync(fd); yield null; return; }
  try {
    let parts = [], size = 0;
    const take = (part) => { size += part.length; if (size > LINE) parts = []; else if (part.length) parts.push(part); };
    const whole = () => { const line = size > LINE ? null : Buffer.concat(parts).toString("utf8"); parts = []; size = 0; return line; };
    for (;;) {
      const piece = Buffer.alloc(LINE);
      const n = fs.readSync(fd, piece, 0, LINE, null);
      if (!n) break;
      let from = 0;
      for (let at = piece.subarray(0, n).indexOf(10); at >= 0; at = piece.subarray(0, n).indexOf(10, from)) {
        take(piece.subarray(from, at));
        if (size) yield whole();
        from = at + 1;
      }
      take(piece.subarray(from, n));
    }
    if (size) yield whole();
  } finally { fs.closeSync(fd); }
}
/** Read from the end of the file; null when it is too long to be of this log. */
function lastLine(file) {
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd);
    const tail = Buffer.alloc(Math.min(size, LINE));
    const text = tail.subarray(0, fs.readSync(fd, tail, 0, tail.length, size - tail.length));
    let end = text.length;
    while (end > 0 && text[end - 1] === 10) end--;
    const before = end > 0 ? text.lastIndexOf(10, end - 1) : -1;
    return before < 0 && size > tail.length ? null : text.toString("utf8", before + 1, end);
  } finally { fs.closeSync(fd); }
}
const lastByte = (file, size) => { const fd = fs.openSync(file, "r"); try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); return b[0]; } finally { fs.closeSync(fd); } };

/** One entry as a person reads it. */
export function readable(e) {
  const d = new Date(e.t);
  const time = `${dayOf(e.t)} ${TWO(d.getHours())}:${TWO(d.getMinutes())}:${TWO(d.getSeconds())}`;
  const { n: _n, t: _t, prev: _p, event, exit, chat, project, purpose, program, cwd, command, ...more } = e;
  const what = [
    [purpose, program].filter(Boolean).join(" "), command && `$ ${command}`, cwd && `in ${cwd}`, chat && `chat ${chat}`, project && `project ${project}`,
    exit && (exit.ended === "self" ? `exit ${exit.code ?? "?"}` : exit.ended), ...Object.entries(more).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`),
  ].filter(Boolean).join("  ");
  // Text of a chat must not move the cursor or colour the terminal of whoever reads it.
  return `${time}  ${event.padEnd(10)} ${what}`.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "·");
}
