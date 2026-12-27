// The processes of the service: start, input, output, end. Knows nothing of the connection (service.js), nothing of the system
// (platform/). Every process has a folder `<run>/<number>/` with `about.json` (key, number and start time of the process and of everything
// it started, what the server said about it) and its two journals; the folder is written BEFORE the process starts and goes only when the
// server forgets it.
//
// A process outlives the connection, never the service: at the start of the service `clearLeftovers` ends what a crash left behind — a
// number whose start time does not match is a foreign process and stays — and only then the service says hello. What may still live and
// cannot be proved is told as "unknown", never as lost; it counts as lost as soon as nothing of it lives.
//
// WHO BELONGS TO IT is known three ways, because each has holes: the line of parents and the group, looked at while everything lives; the
// mark in the environment, which survives detaching but which not every program shows; and what the system keeps together itself (`scope`).
// What a run left running when it ended in order (a server somebody wanted) stays, as a STRAY: it is watched on, and the stop reaches it, as does
// the end of the permission it was started under.
//
// WHAT CANNOT BE ENDED — a program that works as another user, `sudo` — is not waited for for ever: after GIVE_UP rounds its process counts as
// "unknown", with the names of what still lives, and nothing here waits for it any more. Its end is found by the next look.
//
// A FULL DISK ends nothing: output that cannot be written waits here, its process waits with it, and both go on when there is room.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { HeldJournal, Journal } from "./journal.js";
import { writeWhole } from "./state.js";
import { MARK } from "./platform/index.js";
import { LIMITS, PURPOSES } from "./protocol.js";

/** node-pty, or null where it is missing: then there is no capability "terminal". */
export function loadPty() {
  try { return createRequire(import.meta.url)("node-pty"); } catch { return null; }
}

const LOW = 10; // the priority of a process started with `low`
/** So often something is ended hard, 50 ms apart, before it counts as not to be ended; at once when the system says so. */
const GIVE_UP = 40;
const denied = (list) => list.length > 0 && list.every((x) => x.denied);
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** As it is written down: the number of a group proves something only while somebody has watched it (platform/index.js `grouped`), not after a restart. */
const noted = (list) => list.map(({ pid, startedAt }) => ({ pid, startedAt }));

export class Processes {
  /**
   * @param {string} dir        where the folders lie
   * @param {object} platform   platform/index.js
   * @param {object|null} pty   node-pty
   * @param {string} mark       the first half of the mark of every process (state.js)
   * @param {object} limits     { hardAfterMs, familyMs, diskMs, journalTotal, journal: { <purpose> } } — smaller in tests
   */
  constructor({ dir, platform, pty = null, mark, limits = {} }) {
    this.dir = dir; this.platform = platform; this.pty = pty; this.mark = mark;
    for (const n of ["hardAfterMs", "familyMs", "diskMs", "journalTotal"]) this[n] = limits[n] ?? LIMITS[n];
    this.room = (purpose) => limits.journal?.[purpose] ?? PURPOSES[purpose].journal;
    this.byChannel = new Map();
    this.byKey = new Map();
    this.next = 1;
    this.closing = false;
    this.looking = Promise.resolve(); // one look at the families after the other
    this.on = { output() {}, end() {}, paused() {}, input() {}, bytes() {}, changed() {}, unknown() {} }; // set by service.js, each with the process
    this.strays = []; // [{ chatId, projectId, workspaceId, cwd, known:[{ pid, startedAt }] }], one per run that ended and left something
    this.scopes = [];
    this.sure = false; // does the system itself know everything that stems from here?
  }

  #journals(p) {
    const piece = Math.max(1024, Math.min(4 * 1024 * 1024, Math.floor(this.room(p.about.purpose) / 8)));
    const make = (name) => (PURPOSES[p.about.purpose].held ? new HeldJournal() : new Journal(p.dir, name, { piece }));
    p.out = make("out"); p.err = make("err");
  }
  #store(p) { // a crash in the middle leaves the old file, never half of one
    fs.writeFileSync(path.join(p.dir, "about.tmp"), JSON.stringify(p.about), { mode: 0o600 });
    fs.renameSync(path.join(p.dir, "about.tmp"), path.join(p.dir, "about.json"));
  }
  /** The same where nobody can be refused any more: without room it is written as soon as there is some. */
  #save(p) {
    if (p.dropped) return;
    try { this.#store(p); p.unsaved = false; } catch { p.unsaved = true; this.#later(); }
  }
  /** Again when the disk may have room. */
  #later() {
    if (this.closing) return;
    this.again ??= setTimeout(() => {
      this.again = null;
      for (const p of [...this.byChannel.values()]) { if (p.unsaved) this.#save(p); if (p.pending.length) { this.#write(p); this.on.output(p); } }
    }, this.diskMs);
  }
  #keep(p) { this.byChannel.set(p.about.ch, p); this.byKey.set(p.about.key, p); }

  /** What an earlier service left: end what still lives, keep the journals as "lost". Resolves when nothing of it runs any more. */
  async clearLeftovers() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const n of fs.readdirSync(this.dir).filter((d) => /^\d+$/.test(d)).map(Number).sort((a, b) => a - b)) {
      this.next = Math.max(this.next, n + 1);
      const p = { dir: path.join(this.dir, String(n)), received: 0, written: 0, exit: null, unknown: false, pending: [], known: [] };
      try { p.about = JSON.parse(fs.readFileSync(path.join(p.dir, "about.json"), "utf8")); } catch { fs.rmSync(p.dir, { recursive: true, force: true }); continue; }
      if (!Object.hasOwn(PURPOSES, p.about.purpose)) p.about.purpose = "run";
      this.#journals(p);
      p.received = p.about.in || 0;
      if (p.about.exit) p.exit = p.about.exit;
      else {
        let left;
        try { await this.#endAll(p); left = await this.#lives(p); } catch { left = alive(p.about.pid); } // no process list right now
        if (left) p.unknown = true;
        else this.#ended(p, { code: null, ended: "lost" });
      }
      this.#keep(p);
    }
    await this.#endUnexplained().catch(() => {}); // no process list right now: what is proved was ended above
    this.#watch();
  }
  // What the system counts to an earlier service although neither a run nor a stray explains it: a child that detached in the last moments.
  async #endUnexplained() {
    const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(this.dir, name), "utf8")); } catch { return []; } };
    this.strays = read("strays.json");
    const mine = await this.platform.scope();
    this.sure = Boolean(mine);
    this.scopes = [...new Set([...read("scopes.json"), mine])].filter(Boolean);
    if (!this.scopes.length) return;
    writeWhole(path.join(this.dir, "scopes.json"), JSON.stringify(this.scopes));
    const wanted = new Set((await this.platform.family(this.#strayed())).map((x) => `${x.pid} ${x.startedAt}`));
    const rest = (await this.platform.family({ scopes: this.scopes })).filter((x) => !wanted.has(`${x.pid} ${x.startedAt}`));
    for (let round = 0, list = rest; list.length && !denied(list) && round < GIVE_UP; round++) { list = await this.platform.stop({ known: list, grouped: true }, "hard"); await new Promise((r) => { setTimeout(r, 50); }); }
    this.scopes = [mine].filter(Boolean);
    writeWhole(path.join(this.dir, "scopes.json"), JSON.stringify(this.scopes));
  }
  #strayed() { return { known: this.strays.flatMap((s) => s.known), mark: `${this.mark}.`, grouped: true }; }
  #keepStrays() { try { writeWhole(path.join(this.dir, "strays.json"), JSON.stringify(this.strays.map((s) => ({ ...s, known: noted(s.known) })))); } catch { /* the next look writes it */ } }

  /** What an earlier service started and wrote down, hard until nothing of it is left. */
  async #endAll({ about }) {
    const proc = { pid: about.pid, startedAt: about.startedAt, own: false, known: about.family || [], mark: about.mark, grouped: true };
    for (let round = 0; round < GIVE_UP; round++) {
      const list = await this.platform.stop(proc, round === 0 ? "soft" : "hard");
      if (!list.length || denied(list)) return;
      proc.known = [...proc.known, ...list];
      await new Promise((r) => setTimeout(r, round === 0 ? 200 : 100));
    }
  }
  /** May something of it still live? A number without its start time (a crash in the first moment) proves nothing, nor does a group whose
   *  leader is gone: such a process is not ended, but told. */
  async #lives({ about }) {
    if (!about.pid) return false;
    if (!about.startedAt && alive(about.pid)) return true;
    return (await this.platform.family({ pid: about.pid, startedAt: about.startedAt, own: false, known: about.family || [], mark: about.mark, guess: true })).length > 0;
  }

  // ── Who belongs to whom ────────────────────────────────────────────────────────────────────────────────────────────────
  // A child in a group of its own cannot be found once its parent is gone. So the families are looked at while everything lives, and
  // written down: for the end asked for here, and for the next service after a crash.
  #watch() {
    if (this.closing || this.watching || !([...this.byChannel.values()].some((p) => !p.exit) || this.strays.length)) return;
    this.watching = setTimeout(async () => {
      this.watching = null;
      await this.#look();
      this.#watch();
    }, this.familyMs * ([...this.byChannel.values()].some((p) => !p.exit) ? 1 : 12));
    this.watching.unref();
  }
  #look(only = null) {
    this.looking = this.looking.then(async () => {
      const some = [...this.byChannel.values()].filter((p) => !p.exit && (!only || p === only));
      const strays = [...this.strays]; // one more may come while this looks
      if (!some.length && !strays.length) return;
      const lists = await this.platform.families([...some.map((p) => ({ pid: p.about.pid, startedAt: p.about.startedAt, own: !p.unknown, known: p.known, mark: p.about.mark, grouped: true })), ...strays.map((s) => ({ ...s, grouped: true }))]);
      const before = JSON.stringify(this.strays);
      for (const [i, s] of strays.entries()) s.known = lists[some.length + i];
      this.strays = this.strays.filter((s) => s.known.length);
      if (JSON.stringify(this.strays) !== before) this.#keepStrays();
      for (const [i, p] of some.entries()) {
        if (p.exit || p.dropped) continue;
        if (p.unknown) { if (!(await this.#lives(p))) this.#gone(p); continue; }
        const { pid } = p.about;
        p.known = lists[i];
        const startedAt = p.about.startedAt ?? lists[i].find((x) => x.pid === pid)?.startedAt ?? null;
        const family = noted(lists[i].filter((x) => x.pid !== pid)).sort((a, b) => a.pid - b.pid);
        if (startedAt === p.about.startedAt && JSON.stringify(family) === JSON.stringify(p.about.family)) continue;
        Object.assign(p.about, { startedAt, family });
        this.#save(p);
      }
    }).catch(() => {}); // no process list right now: the next look
    return this.looking;
  }
  /** The numbers of everything that belongs to the process with this key and runs. */
  async pidsOf(key) {
    const p = this.byKey.get(key);
    return new Set(p && !p.exit && !p.unknown ? (await this.platform.family(this.#family(p))).map((x) => x.pid) : []);
  }
  /** Once more now: it is about to end, and what it started can still be seen beside it. */
  look(p) { return this.#look(p); }
  /** Nothing of a process that counted as unknown lives any more. */
  #gone(p) { p.unknown = false; return this.#over(p, p.code ?? null, p.stopping || "lost"); }

  /**
   * Starts `call` = { program, args, cwd, env } for the frame `frame`. → the process; `p.started` resolves when it runs and rejects
   * when it could not be started (then nothing of it is left).
   */
  start(frame, call) {
    const number = this.next++;
    const dir = path.join(this.dir, String(number));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const mark = `${this.mark}.${number}`;
    call = { ...call, env: { ...call.env, [MARK]: mark } };
    const p = {
      dir, exit: null, unknown: false, received: 0, written: 0, stopping: null, halted: null, known: [], pending: [],
      about: { ch: frame.ch, key: frame.key, purpose: frame.purpose, chatId: frame.chatId, runId: frame.runId, projectId: frame.projectId, workspaceId: frame.workspaceId, cwd: call.cwd, mark, pid: null, startedAt: null, family: [], exit: null },
    };
    this.#journals(p);
    try { this.#store(p); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
    this.#keep(p);
    p.started = new Promise((resolve, reject) => {
      if (frame.pty) {
        try { this.#inTerminal(p, frame, call); resolve(); } catch (e) { this.#drop(p); reject(e); }
        return;
      }
      let child;
      try { child = spawn(call.program, call.args, { cwd: call.cwd, env: call.env, detached: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); } catch (e) { this.#drop(p); reject(e); return; } // a zero byte in a word
      child.once("error", (e) => { if (p.about.pid) return; this.#drop(p); reject(e); });
      child.once("spawn", resolve);
      if (!child.pid) return;
      p.child = child;
      try { this.#running(p, child.pid, frame); } catch (e) { this.#refuse(p, () => child.kill("SIGKILL")); reject(e); }
      child.stdin.on("error", () => {}); // it stopped reading: what comes for it is taken and thrown away
      for (const s of ["out", "err"]) child[s === "out" ? "stdout" : "stderr"].on("data", (d) => this.#output(p, s, d));
      child.once("exit", () => this.#look(p)); // its output is still open: somebody it started holds it
      child.once("close", (code) => this.#over(p, code));
    });
    p.started.catch(() => {});
    return p;
  }

  #inTerminal(p, { pty, ...frame }, call) {
    if (!this.pty) throw new Error("no terminal on this machine");
    const term = this.pty.spawn(call.program, call.args, { cwd: call.cwd, env: call.env, cols: pty.cols, rows: pty.rows, name: call.env.TERM, encoding: null });
    p.term = term;
    try { this.#running(p, term.pid, frame); } catch (e) { term.kill("SIGKILL"); throw e; }
    term.onData((d) => this.#output(p, "out", Buffer.from(d)));
    term.onExit(({ exitCode }) => this.#over(p, exitCode));
  }

  #running(p, pid, { deadlineMs, low }) {
    p.about.pid = pid;
    this.#store(p); // at once: from here on a crash leaves a process
    this.#look(p);
    clearTimeout(this.watching); this.watching = null; // the slow one for strays
    this.#watch();
    this.on.changed(p);
    if (low) { try { os.setPriority(pid, LOW); } catch { /* ended already */ } }
    if (deadlineMs) p.deadline = setTimeout(() => this.stop(p, "soft", "deadline"), deadlineMs);
  }

  #output(p, s, bytes) {
    if (p.exit || p.dropped) return;
    p.pending.push([s, bytes]);
    this.on.bytes(p, s, bytes);
    this.#write(p);
    this.on.output(p);
  }
  #write(p) {
    try {
      for (; p.pending.length; p.pending.shift()) p[p.pending[0][0]].append(p.pending[0][1]);
    } catch { this.#later(); }
    this.#fit(p);
  }

  // A full journal: a stream that keeps only its end drops the oldest, every other makes the process wait — also when all together are too
  // much, or the disk has no room. Nothing is lost silently.
  #fit(p) {
    const rule = PURPOSES[p.about.purpose];
    const room = this.room(p.about.purpose);
    if (rule.full === "drop") for (const s of ["out", "err"]) p[s].forget(p[s].end - room);
    const full = () => p.out.held >= room || p.err.held >= room || [...this.byChannel.values()].reduce((n, x) => n + x.out.held + x.err.held, 0) >= this.journalTotal;
    const halted = p.pending.length && !p.hard ? "disk" : rule.full === "pause" && !p.stopping && full() ? "journal" : null;
    if (halted === p.halted) return;
    p.halted = halted;
    for (const stream of p.term ? [p.term] : [p.child?.stdout, p.child?.stderr]) stream?.[halted ? "pause" : "resume"]();
    if (halted) this.paused(p);
  }
  /** Say that `p` waits and why. When all together are too much, the one that keeps most is named too: there the server can make room. */
  paused(p) {
    this.on.paused(p, p.halted);
    if (p.halted !== "journal") return;
    const kept = (x) => x.out.held + x.err.held;
    const most = [...this.byChannel.values()].reduce((a, b) => (kept(b) > kept(a) ? b : a), p);
    if (most !== p) this.on.paused(most, "journal");
  }

  /** Bytes for stdin, in order; `written` moves when the process took them. */
  input(p, bytes) {
    p.received += bytes.length;
    const taken = () => { p.written += bytes.length; this.on.input(p); };
    if (p.term) { p.term.write(Buffer.from(bytes)); taken(); }
    else if (p.child?.stdin.writable) p.child.stdin.write(bytes, taken);
    else taken();
  }
  /** A terminal has no end of input: there it is a byte the person types. */
  inputEnds(p) { p.child?.stdin.end(); }
  resize(p, cols, rows) { if (p.term && !p.exit) p.term.resize(cols, rows); }

  /** Soft, and hard by itself after `hardAfterMs`. */
  async stop(p, how, why = "stopped") {
    if (p.exit) return;
    if (p.unknown) { // what cannot be proved to be it is not touched; the next look finds its end
      await this.#endAll(p);
      if (p.unknown && !(await this.#lives(p))) this.#gone(p);
      return;
    }
    p.stopping ??= why;
    p.hard ||= how === "hard";
    if (how === "soft" && p.hardAt) return;
    clearTimeout(p.hardAt);
    p.hardFrom = how === "soft" ? Date.now() + this.hardAfterMs : 0;
    p.hardAt = how === "soft" ? setTimeout(() => this.stop(p, "hard"), this.hardAfterMs) : null;
    this.#fit(p); // a process that waits for room could never end
    const reached = await this.platform.stop(this.#family(p), how);
    p.known = [...p.known, ...reached];
    if (p.hard) this.#insist(p).catch(() => {});
  }
  #family(p) { return { pid: p.about.pid, startedAt: p.about.startedAt, own: true, known: p.known, mark: p.about.mark, grouped: true }; }
  // Its end comes when its output closes, and somebody it started may hold that open and not be ours to end.
  async #insist(p) {
    if (p.insisting) return;
    p.insisting = true;
    let list = [];
    for (let round = 0; round < GIVE_UP && !denied(list) && !p.exit && !p.unknown && !p.over; round++) {
      await pause(50);
      list = await this.platform.stop(this.#family(p), "hard").catch(() => list);
      p.known = [...p.known, ...list];
    }
    p.insisting = false;
    if (!p.exit && !p.over) this.#unknown(p, list);
  }
  #unknown(p, list) {
    if (p.exit || p.unknown || p.dropped) return;
    p.unknown = true;
    p.known = list;
    p.about.family = list.filter((x) => x.pid !== p.about.pid);
    this.#save(p);
    this.on.changed(p);
    this.on.unknown(p);
  }

  async #over(p, code, ended = p.stopping || "self") {
    clearTimeout(p.deadline); clearTimeout(p.hardAt);
    p.code = Number.isInteger(code) ? code : null;
    p.over = true;
    // What it started ends with it: it has the rest of the time the soft end gave, then hard. Of a language server also when it ended by itself: the
    // servers behind it hold hundreds of megabytes and serve nobody.
    if (p.stopping || (p.about.purpose === "lsp" && p.about.pid && !p.exit && !p.unknown)) {
      const family = this.#family(p);
      let list = [], unread = 0;
      for (let hard = 0; hard < GIVE_UP && unread < GIVE_UP;) {
        const now = Date.now() >= (p.hardFrom ?? 0);
        // A list that cannot be read now (a busy machine) says nothing: only one that was read, and is empty, says that nothing is left.
        const seen = await this.platform.family(family).catch(() => null);
        if (!seen) { unread++; await pause(50); continue; }
        unread = 0;
        list = seen;
        if (!seen.length) break;
        family.known = [...family.known, ...seen];
        if (now) { const reached = await this.platform.stop(family, "hard").catch(() => []); if (reached.length) { list = reached; family.known.push(...reached); } }
        if (denied(list)) break;
        if (now) hard++;
        await pause(50);
      }
      if (list.length || unread) { this.#unknown(p, list); return; }
    }
    else if (!p.exit && !p.unknown && p.about.pid && !["git", "file"].includes(p.about.purpose)) await this.#strays(p);
    while (p.pending.length && !this.closing && !p.dropped) await new Promise((r) => { setTimeout(r, this.diskMs); }); // `#later` writes it
    if (p.exit || p.dropped) return;
    if (p.pending.length) ended = "lost"; // the service ends, and the disk has no room for the rest
    this.#ended(p, { code: Number.isInteger(code) ? code : null, ended });
    this.on.end(p);
  }
  // It ended by itself. What it left running stays, but is not lost sight of.
  async #strays({ about, known }) {
    const left = await this.platform.family({ pid: about.pid, startedAt: about.startedAt, own: true, known, mark: about.mark, grouped: true }).catch(() => known);
    if (!left.length) return;
    this.strays.push({ chatId: about.chatId, projectId: about.projectId, workspaceId: about.workspaceId, cwd: about.cwd, known: left });
    this.#keepStrays();
  }
  #ended(p, exit) {
    p.exit = exit;
    p.unknown = false;
    p.about.exit = exit;
    p.about.in = p.received;
    p.out.close(); p.err.close();
    this.#save(p);
    this.on.changed(p);
  }

  /** The known key under a new channel number. */
  move(p, ch) {
    this.byChannel.delete(p.about.ch);
    p.about.ch = ch;
    this.byChannel.set(ch, p);
    this.#save(p);
  }

  /** The journal before these positions goes; an ended process without anything left goes altogether. */
  forget(p, out, err) {
    p.out.forget(out); p.err.forget(err);
    if (p.exit && !p.out.held && !p.err.held) this.#drop(p);
    for (const x of this.byChannel.values()) if (x.halted) this.#write(x); // room for whoever waits
  }
  /** Its output cannot be told any more — the disk lost it, or the server knows more than there is: nothing of it counts. It ends, and is
   *  forgotten when nothing of it runs. */
  async abandon(p) {
    p.pending = [];
    if (!p.exit) await this.stop(p, "hard", "lost");
    while (!p.exit) { if (this.closing) return; await pause(20); }
    this.#drop(p);
  }
  #refuse(p, kill) { this.#drop(p); kill(); }
  #drop(p) {
    p.dropped = true;
    p.out.close(); p.err.close();
    this.byChannel.delete(p.about.ch); this.byKey.delete(p.about.key);
    fs.rmSync(p.dir, { recursive: true, force: true });
  }

  /**
   * Everything that stems from this service ends, soft and then hard: what runs, what earlier runs left, whatever detached. Resolves when
   * nothing is left or nothing more can be done → [{ pid, name }] of what still lives.
   */
  async halt() {
    const running = [...this.byChannel.values()].filter((p) => !p.exit);
    const reached = [];
    const all = () => ({ ...this.#strayed(), known: [...this.strays, ...running].flatMap((x) => x.known).concat(reached), scopes: this.scopes });
    const asProc = (p) => ({ pid: p.about.pid, startedAt: p.about.startedAt, own: !p.unknown, known: p.known, mark: p.about.mark, grouped: true });
    const same = (a) => (b) => a.pid === b.pid && a.startedAt === b.startedAt;
    const hardFrom = Date.now() + this.hardAfterMs;
    try { // asked nicely once: the runs by `stop`, what is in none of them here
      const [everybody, ...theirs] = await this.platform.families([all(), ...running.map(asProc)]);
      reached.push(...everybody);
      for (const p of running) this.stop(p, "soft").catch(() => {});
      const rest = everybody.filter((x) => !theirs.flat().some(same(x)));
      if (rest.length) await this.platform.stop({ known: rest }, "soft");
    } catch { for (const p of running) this.stop(p, "soft").catch(() => {}); } // no process list right now
    let list = [{}];
    for (let hard = 0; hard < GIVE_UP && ((list.length && !denied(list)) || running.some((p) => !p.exit && !p.unknown));) {
      await new Promise((r) => { setTimeout(r, 50); });
      try { list = Date.now() < hardFrom ? await this.platform.family(all()) : await this.platform.stop(all(), "hard"); reached.push(...list.filter((x) => !reached.some(same(x)))); } catch { /* again */ }
      if (Date.now() >= hardFrom) hard += 1;
    }
    const left = await this.platform.families([{ ...all(), named: true }, ...running.filter((p) => p.unknown).map((p) => ({ ...asProc(p), known: p.about.family || [], guess: true, named: true }))]);
    for (const s of this.strays) s.known = s.known.filter((k) => left[0].some(same(k)));
    this.strays = this.strays.filter((s) => s.known.length);
    this.#keepStrays();
    return [...new Map(left.flat().map((x) => [x.pid, { pid: x.pid, name: x.name }])).values()];
  }
  /** What `hosts(about)` names ends, and what finished runs left where `left(stray)` says so. → [{ pid, name }] of what still lives */
  async haltSome(hosts, left) {
    const mine = [...this.byChannel.values()].filter((p) => !p.exit && hosts(p.about));
    await Promise.all(mine.map(async (p) => { await this.stop(p, "soft"); while (!p.exit && !p.unknown) await pause(20); }));
    const strays = { known: this.strays.filter(left).flatMap((s) => s.known), grouped: true };
    for (let round = 0, list = strays.known; list.length && !denied(list) && round < GIVE_UP; round++) { list = await this.platform.stop(strays, round ? "hard" : "soft"); strays.known.push(...list); await pause(round ? 50 : 200); }
    const all = await this.platform.family({ known: [...strays.known, ...mine.filter((p) => p.unknown).flatMap((p) => p.known.concat(p.about.family || []))], named: true });
    return all.map(({ pid, name }) => ({ pid, name }));
  }
  /** The names of what still lives of a process that could not be ended. */
  async names(p) { return (await this.platform.family({ known: p.known, named: true })).map((x) => x.name); }

  /** The service ends: everything it hosts ends first, and counts as lost, because nobody wanted these ends. */
  async stopAll() {
    this.closing = true;
    clearTimeout(this.again); clearTimeout(this.watching);
    const running = [...this.byChannel.values()].filter((p) => !p.exit);
    await Promise.all(running.map(async (p) => { await this.stop(p, "soft", "lost"); while (!p.exit && !p.unknown) await new Promise((r) => setTimeout(r, 20)); }));
  }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
