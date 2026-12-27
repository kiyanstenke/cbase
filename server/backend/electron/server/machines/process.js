// A process on a connected machine, in the shape of a ChildProcess: `stdin`, `stdout`, `stderr`, `kill`, the events "spawn", "error", "exit"
// and "close". Whoever has a child from runtime/inProject.js cannot tell it from one on the server, except in three things:
//   - it has NO `pid`: numbers of the machine mean nothing here, and `process.kill(-pid)` would hit a stranger. It carries the mark
//     `inProject`, with which every ender of this server calls `child.kill()` instead;
//   - a loss of the connection is nothing it reports: it goes on there. Input waits here, output comes later, from the byte that was
//     missing (channel.js calls `back`); a wish to end takes effect at the next contact. The event "paused" says that it waits there for room, "unproved"
//     (and the property) that something of it may still live after a crash there, so its end is waited for;
//     Whoever cannot wait for it (runtime/git-run.js) learns by the event "away" that the connection is gone, and answers now. It calls
//     `withdraw`: what it answers "no" to must not be done hours later, when the machine is back and the person worked on in that folder.
//     The event carries `(goesOn) => error`, the error to answer with. The event "there" says that the connection is back.
//   - `end` says how it ended: { code, ended } of the exit frame. "lost" = the service on the machine died, and the process with it.
// The signal it reports is the one its caller sent: the machine only knows soft and hard.
//
// Positions: `at` is the beginning of the first line of stdout that was not handed out whole — from there a new server reads a running
// turn once more. What the consumer took is acknowledged; the journal on the machine goes only with `forget`.
import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import { noFromMachine } from "../runtime/onMachine.js";
import { LIMITS, acknowledged, encodeData, fresh, posNumber, posText } from "./protocol.js";

const NEWLINE = 10;

// A stream of the process. `read()` and flowing alike hand every chunk out as "data", so what was taken is counted there, before the consumer
// sees it: whoever asks for the position while it handles a chunk gets the one behind it.
class Output extends Readable {
  constructor(taken) {
    super({ read() {} });
    this.taken = taken;
  }
  emit(name, ...args) {
    if (name === "data") this.taken(args[0]);
    return super.emit(name, ...args);
  }
}

export class MachineProcess extends EventEmitter {
  #machine; #start; #attach; #before;
  #state = "starting"; // "starting" until the machine answered, "running", "over"
  #wish = null;        // "soft" | "hard": to be ended
  #there = false;      // still starting here, but the last hello named it: its answer was lost with the connection
  #making = false;     // the journal there is too full: what was taken goes at once
  // stdin: what the machine has not taken yet, as pieces with their position; `sent` moves with every frame, back again with a loss
  #pieces = []; #inEnd = 0; #inSent = 0; #inTaken = 0; #inputOver = false; #eofSent = false;
  #deaf = false;       // ended there, or withdrawn: no input any more
  #streams;

  /**
   * @param {object} machine  channel.js: { id, link, send(frame), sendData(bytes), procs }
   * @param {object} start    the frame `start`; a known key goes on from its `out` and `err`
   * @param {object} o        { attach: the process must be there already — nothing is started a second time; keep: only the caller forgets it;
   *                            identifier: of the instance, for the mark;
   *                            before: what has to be there before the start goes out — asked on every connection anew, null or a promise }
   */
  constructor(machine, start, { attach = false, keep = false, identifier = "", before = null } = {}) {
    super();
    this.#machine = machine; this.#start = start; this.#attach = attach; this.#before = before;
    this.ch = start.ch; this.key = start.key; this.attached = attach; this.keep = keep;
    this.killed = false; this.exitCode = null; this.signalCode = null; this.end = null;
    this.inProject = { identifier, machine: machine.id };
    this.#streams = { out: this.#stream("out"), err: this.#stream("err") };
    this.stdout = this.#streams.out.stream; this.stderr = this.#streams.err.stream;
    this.stdin = new Writable({
      autoDestroy: false, // ended is not delivered: the bytes stay until the machine has them
      write: (bytes, _encoding, taken) => { this.#pieces.push({ off: this.#inEnd, bytes, taken }); this.#inEnd += bytes.length; this.#sendInput(); },
      final: (done) => { this.#inputOver = true; this.#sendInput(); done(); },
      destroy: (e, done) => { for (const p of this.#pieces.splice(0)) p.taken?.(); done(e); },
    });
  }

  #stream(s) {
    const x = { have: 0, taken: 0, acked: 0, line: 0 };
    x.stream = new Output((chunk) => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      const newline = bytes.lastIndexOf(NEWLINE);
      if (newline >= 0) x.line = x.taken + newline + 1;
      x.taken += bytes.length;
      if (this.#state !== "running" || x.taken - x.acked < (this.#making ? 1 : LIMITS.data)) return;
      this.#acknowledge(s);
      if (this.#making) this.#makeRoom();
    });
    return x;
  }
  #acknowledge(s) {
    const x = this.#streams[s];
    if (this.#machine.link) this.#machine.send({ t: "ack", ch: this.ch, s, off: posText(x.taken) });
    x.acked = x.taken;
  }

  get program() { return this.#start.program; }
  get purpose() { return this.#start.purpose; }
  get chatId() { return this.#start.chatId; }
  get cwd() { return this.#start.cwd; }
  get at() { return this.#streams.out.line; }
  /** Its machine is not there now: whatever it is told takes effect at the next contact. */
  get unreachable() { return this.#state !== "over" && !this.#machine.link; }
  /** How much of stdin there is, sent or not. */
  get input() { return this.#inEnd; }

  // ── Input ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  #sendInput() {
    if (this.#state !== "running" || !this.#machine.link || this.lostThere || this.#deaf) return;
    for (const p of [...this.#pieces]) {
      while (this.#inSent < p.off + p.bytes.length) {
        const room = Math.min(LIMITS.data, LIMITS.window - (this.#inSent - this.#inTaken));
        if (room <= 0) return;
        const bytes = p.bytes.subarray(this.#inSent - p.off, this.#inSent - p.off + room);
        this.#machine.sendData(encodeData("in", this.ch, this.#inSent, bytes));
        this.#inSent += bytes.length;
      }
      const { taken } = p;
      p.taken = null;
      taken?.(); // room for the next write; the bytes stay here until the machine has them
    }
    if (this.#inputOver && !this.#eofSent) { this.#eofSent = true; this.#machine.send({ t: "eof", ch: this.ch, off: posText(this.#inEnd) }); }
  }

  // ── What the machine says (channel.js) ─────────────────────────────────────────────────────────────────────────────────
  /** The frame of the first contact, and of every later one until the machine answered it: its key makes a repetition harmless. */
  sendStart() {
    const there = this.#there;
    if (this.#wish && !this.#attach && !there) return this.over({ code: null, ended: "stopped" }); // ended before it began
    this.#there = false;
    const before = there ? null : this.#before?.(); // its key is enough there; and it has begun, so a wish to end it has to arrive
    if (!before) { this.#machine.send(this.#start); return undefined; }
    const { link } = this.#machine;
    before.then(() => {
      if (this.#machine.link !== link || this.#state !== "starting") return; // the next contact begins anew
      if (this.#wish) this.over({ code: null, ended: "stopped" }); else this.#machine.send(this.#start);
    }, (e) => { if (this.#machine.link === link) this.over({ code: null, ended: "self" }, e); });
    return undefined;
  }
  /** The connection is gone. Nothing changes for the process. */
  away(errorOf) { if (this.#state !== "over") this.emit("away", errorOf); }
  /**
   * Its caller waits no longer, because the connection is gone. → does it go on? Only what had begun and needs no `input` does. Everything else is
   * taken back: a start that may not have arrived is not repeated, an input does not get its end any more (nobody here knows whether it had it
   * already), and what of it still runs at the next contact ends — softly, so that git takes its lock files along.
   */
  withdraw({ input }) {
    if (this.#state === "running" && !input) return true;
    this.#deaf = true;
    this.kill("SIGTERM");
    return false;
  }
  started({ again, in: input, out, err }) {
    if (this.#state !== "starting") return;
    this.#state = "running";
    // It was to go on and is not there — what started in its place gets no order — or not all of its output is. The machine keeps only the last of what a
    // service wrote, and nobody needs the rest of it; a command of the loop engine that wrote more than it keeps is worth its end.
    if (this.#attach && (!again || (out !== this.#start.out && !["service", "tool"].includes(this.purpose)))) this.leftOver();
    const has = posNumber(input);
    if (this.#attach) { for (const p of this.#pieces) p.off += has; this.#inEnd += has; }
    this.#inSent = this.#inTaken = has;
    for (const [s, off] of [["out", out], ["err", err]]) { const x = this.#streams[s]; x.have = x.taken = x.acked = x.line = posNumber(off); }
    this.emit("spawn");
    this.#goOn();
  }
  refused({ code, text }) {
    if (this.#attach) { this.over({ code: null, ended: "lost" }); return; }
    this.over({ code: null, ended: "self" }, noFromMachine(code, text));
  }
  /** The connection is back; `proc` is what hello says about it. → the entry of `resume` */
  back(proc) {
    this.#there = this.#state === "starting";
    if (this.#state !== "running") return null;
    this.#deaf ||= proc.state === "ended";
    this.#inSent = posNumber(proc.in);
    this.#eofSent = false;
    return { ch: this.ch, out: posText(this.#streams.out.have), err: posText(this.#streams.err.have) };
  }
  /** Behind `welcome`: what waited for the connection. */
  contact() { if (this.#state !== "over") this.emit("there"); if (this.#state === "starting") this.sendStart(); else if (this.#state === "running") this.#goOn(); }
  /** Alive after a crash of the service, with nobody reading its output: it is ended, and counts as lost. It may take long, when the machine
   *  cannot prove which process that is; whoever ends it once more waits no longer. */
  leftOver({ unproved = false } = {}) {
    if (!this.lostThere) this.kill("SIGKILL");
    this.lostThere = true;
    if (!unproved || this.unproved) return;
    this.unproved = true;
    this.emit("unproved");
  }
  /** Hello does not name it: never arrived (it is sent again), or gone with everything the service knew. */
  get missingIsLoss() { return this.#state === "running"; }
  #goOn() {
    if (this.#wish) this.#machine.send({ t: "stop", ch: this.ch, how: this.#wish });
    if (this.#start.pty) this.#machine.send({ t: "resize", ch: this.ch, ...this.#start.pty });
    this.#sendInput();
  }
  /** It waits there: "journal" (kept too much) or "disk". Whoever reads it once more after a restart learns it first, then what was taken goes. */
  paused(reason) {
    this.emit("paused", reason);
    this.#making = true;
    this.#makeRoom();
  }
  #makeRoom() {
    const { out, err } = this.#streams;
    if (this.#machine.link && this.#state === "running") this.#machine.send({ t: "forget", ch: this.ch, out: posText(out.taken), err: posText(err.taken) });
  }
  output(kind, off, bytes) {
    const x = this.#streams[kind];
    const news = fresh(x.have, off, bytes);
    if (!news.length || this.#state !== "running") return;
    x.have += news.length;
    x.stream.push(Buffer.from(news));
  }
  taken(off) {
    this.#inTaken = acknowledged(this.#inSent, this.#inTaken, off);
    while (this.#pieces.length && this.#pieces[0].off + this.#pieces[0].bytes.length <= this.#inTaken) this.#pieces.shift();
    this.#sendInput();
  }
  skipped(s, to) {
    const x = this.#streams[s];
    x.taken += posNumber(to) - x.have;
    x.have = posNumber(to);
  }
  over({ code, ended }, error = null) {
    if (this.#state === "over") return;
    this.#state = "over";
    this.end = { code, ended: this.lostThere ? "lost" : ended };
    this.exitCode = code;
    this.signalCode = ended === "stopped" && this.killed ? this.#signal : null;
    this.stdin.destroy();
    if (error) this.emit("error", error);
    this.emit("exit", code, this.signalCode);
    // "close" when both streams were read to their end — read by nobody they run off, as with a ChildProcess.
    let open = 2;
    for (const { stream } of Object.values(this.#streams)) {
      stream.once("close", () => { if (--open === 0) { if (!this.keep) this.forget(); this.emit("close", code, this.signalCode); } });
      stream.push(null);
      if (stream.readableFlowing === null) stream.resume();
    }
  }

  /** The size of its terminal: the last one counts, also when there is no connection now. */
  resize(cols, rows) {
    if (!this.#start.pty || this.#state === "over") return;
    this.#start.pty = { cols, rows };
    if (this.#state === "running" && this.#machine.link) this.#machine.send({ t: "resize", ch: this.ch, cols, rows });
  }

  // ── What the caller wants ──────────────────────────────────────────────────────────────────────────────────────────────
  #signal = null;
  kill(signal = "SIGTERM") {
    if (this.#state === "over") return false;
    if (signal === 0) return true;
    if (this.lostThere) {
      if (this.#machine.link) this.#machine.send({ t: "stop", ch: this.ch, how: "hard" });
      this.over({ code: null, ended: "stopped" });
      return true;
    }
    this.#signal = signal; this.killed = true;
    const how = signal === "SIGKILL" || signal === 9 ? "hard" : "soft";
    if (this.#wish !== "hard") this.#wish = how;
    if (this.#state === "running" && this.#machine.link) this.#machine.send({ t: "stop", ch: this.ch, how });
    return true;
  }
  /** Its machine may never come back: it counts as ended here. There it ends at the next hello, which nobody here answers for it any more. */
  giveUp() { this.over({ code: null, ended: "stopped" }); }
  /** The journal before the running turn may go; `forget` of an ended process takes everything, its key too. Without a connection nothing is
   *  sent: what no one here knows any more is cleared away at the next hello. */
  forgetBefore() {
    this.#making = false;
    if (this.#machine.link && this.#state === "running") this.#machine.send({ t: "forget", ch: this.ch, out: posText(this.at), err: posText(this.#streams.err.line) });
  }
  forget() {
    if (this.#state !== "over" || !this.#machine.procs.delete(this.ch)) return;
    this.#machine.known?.delete(this.key);
    if (!this.#machine.link) return;
    this.#machine.send({ t: "forget", ch: this.ch, out: posText(this.#streams.out.have), err: posText(this.#streams.err.have) });
  }
}
