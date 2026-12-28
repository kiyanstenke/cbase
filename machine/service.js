// The service on a connected machine: one outgoing channel (protocol.js), the processes it hosts (processes.js) and their files
// (files.js). It decides nothing about chats: it starts, delivers, ends. Without a connection everything goes on; what the server
// missed is delivered from the position it names. Where to connect, what is allowed and what is noted come from outside (runner.js).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { WebSocket } from "ws";
import { comparable, inPath, measure as measureChecks } from "./checks.js";
import { Compose, projectOf } from "./compose.js";
import { copies, copyAbove, copyRoot } from "./copies.js";
import { Incoming, OpError, Outgoing, clearHalves, inside, place, placeBelow } from "./files.js";
import { lockFolder } from "./lock.js";
import { commandOf } from "./log.js";
import { isSignIn } from "./permissions.js";
import { MARK, system } from "./platform/index.js";
import { Processes, loadPty } from "./processes.js";
import { Programs } from "./programs.js";
import {
  LIMITS, OPS, PROGRAMS, PURPOSES, ProtocolError, VERSION, acknowledged, afterChannel, decodeData, encodeData, fresh, posNumber, posText,
  readControl, retryDelay, startSize, writeControl,
} from "./protocol.js";
import { sessionPlace } from "./sessions.js";
import { homesOf } from "./sign-ins.js";
import { State } from "./state.js";

export const PACKAGE = JSON.parse(fs.readFileSync(new URL("package.json", import.meta.url), "utf8"));

// What the service sets itself, and what of the person's environment never reaches an agent (it would outvote the sign-in made here).
const OWN_NAMES = ["TERM", "LANG", "PATH", "TMPDIR", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "DISABLE_UPDATES", "CBASE_ENDPOINT", MARK];
// PWD is the folder the login shell was asked in, not the one of the process.
const KEPT_OUT = /^((ANTHROPIC|CLAUDE|OPENAI|CODEX|CBASE_MACHINE)_|(OLD)?PWD$)/i;
// What the service brings itself; none of them is ever taken from the person's PATH, whose version nobody knows.
const BROUGHT = ["claude", "codex", "lsp", "playwright-mcp"];
// What the server may send as an id, a name or a folder, and how much of it goes back in an answer: everything of it stands in every hello, which has to
// fit into one frame. Longer is a start or an operation that cannot be.
const LONGEST = { key: 500, chatId: 200, runId: 200, projectId: 200, workspaceId: 200, program: 4_096, cwd: 4_096 };
const TURNS = 200;
const words = (e) => String(e?.message ?? e).slice(0, 1_000);

/** `over` over `base`; names are the same without regard to case, as on every system. */
export function mergeEnv(base, over) {
  const names = new Map(Object.keys(base).map((n) => [n.toUpperCase(), n]));
  const env = { ...base };
  for (const [n, v] of Object.entries(over)) {
    const known = names.get(n.toUpperCase());
    if (known && known !== n) delete env[known];
    names.set(n.toUpperCase(), n);
    env[n] = v;
  }
  return env;
}

// `node -e <this> -- …`: runs a stored text as if it had been the argument itself; process.argv stays the same.
const LOADER = (file) => `require("node:vm").runInThisContext(require("node:fs").readFileSync(${JSON.stringify(file)}, "utf8"), { filename: "[eval]" })`;

/** Only https, except to this very machine. */
export function channelUrl(text) {
  const url = new URL(text);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) throw new Error(`refused, not encrypted: ${url.origin}`);
  return url;
}

// Without a gateway (tests, `main.js --channel`) everything is allowed and nothing is noted.
const OPEN_GATE = Object.freeze({ refuses: () => null, files: () => null, setUp: async () => null, must() {}, note() {}, bytes() {}, changed() {}, greeted() {}, about: () => ({ confirmed: [], machine: undefined }) });

/**
 * @param {object} o
 * @param {function} [o.approach] asked before every connection: ({ attempt, live }) → { url, headers } or { waitMs }; must not throw
 * @param {string}  [o.url]       instead of it: always this channel (ws:// only to this machine itself), with `headers`
 * @param {object}  o.platform    platform/index.js `platformFor()`
 * @param {object}  [o.headers]   for the upgrade
 * @param {object}  [o.paths]     { service, copies, logs, tmp }; default: the platform's
 * @param {object}  [o.programs]  name → [program, ...first args], for what the service brings itself (programs.js)
 * @param {object}  [o.limits]    other ones for tests: { hardAfterMs, retryFirstMs, processes, journal, … }, names as in LIMITS
 * @param {object}  [o.gate]      what is allowed and what is noted (runner.js): refuses(frame) and files() → null or why not; must(event)
 *                                throws when it cannot be noted; note(event); bytes(process, chunk of stdout); changed(live purposes, with
 *                                "turn" for one that lives on the server); setUp(what) → null or why not, may ask the person; greeted(): the
 *                                first hello went out; about() → { confirmed, machine } of hello
 * @param {object}  [o.state]     state.js, and [o.unlock]: the folder is locked already, this lets it go
 * @param {boolean} [o.watch]     measure again and again what this machine can, and say when it changed
 * @param {object}  [o.dress]     only the fake machine of the backend tests: { hello, inbound(frame), outbound(frame) }
 * Throws `Taken` (lock.js) when a service runs on `paths.service` already.
 */
export async function startService({ url, approach = async () => ({ url, headers }), platform, headers = {}, paths = platform.paths(), programs = {}, limits = {}, gate = OPEN_GATE, state = null, unlock = null, watch = false, dress = {} }) {
  if (url) channelUrl(url);
  const roots = { copies: paths.copies, chats: path.join(paths.service, "chats"), tmp: paths.tmp };
  const texts = path.join(paths.service, "texts");
  const meeting = path.join(paths.service, "mcp"); // see `endpointOf`
  const notes = path.join(paths.service, "incoming");
  fs.mkdirSync(paths.service, { recursive: true, mode: 0o700 });
  unlock ??= lockFolder(paths.service, "service"); // before anything in it is read
  state ??= new State(paths.service);
  // The homes of the CLIs the service installs: their sign-in and their sessions. The person's own ~/.claude and ~/.codex are never touched.
  const homes = homesOf(paths.service);
  for (const d of [roots.chats, texts, ...Object.values(homes)]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.mkdirSync(roots.copies, { recursive: true });
  for (const k of ["copies", "chats"]) roots[k] = fs.realpathSync(roots[k]); // the server gets real paths, and compares with them

  const pty = loadPty();
  const processes = new Processes({ dir: path.join(paths.service, "run"), platform, pty, mark: state.get().mark, limits });
  let login = await platform.shell();
  const brought = new Programs({ service: paths.service, given: programs, env: () => login.env, platform, mark: state.get().mark, ...dress.brought });
  // Nothing old is there beside the first hello: no process, no container of a project started here, no half file.
  await processes.clearLeftovers();
  await brought.clearLeftovers();
  clearHalves(notes);
  fs.rmSync(meeting, { recursive: true, force: true });
  const compose = new Compose({ list: () => state.get().compose, save: (list) => state.set({ compose: list }), env: () => login.env });
  await compose.down(undefined, { timeout: 30_000 }); // what fails stays noted, for the stop
  let can = await platform.can({ terminal: Boolean(pty), env: login.env });
  let checks = {};

  let link = null;      // the open channel, from its welcome on
  let boot = null;      // the server spoken to last
  let attempt = 0;
  let closed = false;
  let retry = null;     // the timer of the next attempt
  let soon = false;     // the next attempt waits for nothing
  let current = null;   // the socket being opened or open
  let halted = Boolean(state.get().stopId);
  let turns = new Set(); // on the server, at work here
  let reading = null;    // the login shell is being asked anew

  // ── Sending ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const write = (l, frame) => { if (l.ws.readyState === WebSocket.OPEN) l.ws.send(writeControl("machine", dress.outbound ? dress.outbound(frame) : frame)); };
  /** What cannot be said costs the connection, never this service and what it hosts: much of a frame is what the server sent before. */
  const send = (l, frame) => { try { write(l, frame); } catch (e) { broke(l, e); } };
  const broke = (l, e) => l.ws.close(e instanceof ProtocolError ? e.closeCode : 1011, String(e?.message).slice(0, 100));
  const sendData = (l, kind, ch, off, bytes) => l.ws.send(encodeData(kind, ch, off, bytes), () => pump());

  // Output goes as far as the window and the socket allow; the journal is the only buffer.
  const roomIn = (l) => l.ws.readyState === WebSocket.OPEN && l.ws.bufferedAmount < 4 * LIMITS.data;
  function pumpProcess(l, p, d) {
    for (const s of ["out", "err"]) {
      const at = d[s];
      if (at.sent < p[s].start) { // the oldest went before it was fetched
        at.sent = at.acked = p[s].start;
        send(l, { t: "skipped", ch: p.about.ch, s, to: posText(at.sent) });
      }
      while (at.sent < p[s].end && roomIn(l)) {
        const max = Math.min(LIMITS.data, LIMITS.window - (at.sent - at.acked));
        if (max <= 0) break;
        const bytes = p[s].read(at.sent, max);
        if (!bytes.length) throw new Error("the journal is shorter than it was");
        const off = at.sent;
        at.sent += bytes.length;
        sendData(l, s, p.about.ch, off, bytes);
      }
    }
    if (p.exit && !d.exitSent && d.out.sent === p.out.end && d.err.sent === p.err.end) {
      d.exitSent = true;
      send(l, { t: "exit", ch: p.about.ch, ...p.exit });
    }
  }
  function pumpFile(l, id, f) {
    while (!f.done && roomIn(l)) {
      if (f.file.at - f.acked >= LIMITS.window) return;
      const off = f.file.at;
      const bytes = f.file.next();
      if (bytes.length) { sendData(l, "file", f.transfer, off, bytes); continue; }
      f.done = true;
      const body = f.file.body();
      f.file.close();
      l.outgoing.delete(f.transfer);
      send(l, { t: "result", id, ok: true, body });
    }
  }
  function pump() {
    const l = link;
    if (!l) return;
    for (const [p, d] of l.delivering) { try { pumpProcess(l, p, d); } catch (e) { if (e instanceof ProtocolError) { broke(l, e); return; } abandon(l, p); } }
    for (const f of l.outgoing.values()) {
      try { pumpFile(l, f.id, f); } catch (e) { // the file went, or its disk
        f.file.close(); l.outgoing.delete(f.transfer);
        send(l, { t: "result", id: f.id, ok: false, error: { code: "FAILED", text: words(e) } });
      }
    }
  }
  // Told as lost only when nothing of it runs any more: the server goes on in the same folder. The other processes and the connection stay.
  function abandon(l, p) {
    l.delivering.delete(p);
    processes.abandon(p).then(() => { if (l === link) send(l, { t: "exit", ch: p.about.ch, code: null, ended: "lost" }); });
  }
  const deliver = (p, out, err) => link.delivering.set(p, { out: { sent: out, acked: out }, err: { sent: err, acked: err }, exitSent: false });

  processes.on = {
    output: () => pump(),
    end: () => pump(),
    paused: (p, reason) => { if (link?.delivering.has(p)) send(link, { t: "paused", ch: p.about.ch, reason }); },
    bytes: (p, s, bytes) => { if (s === "out") gate.bytes(p, bytes); },
    changed: (p) => {
      if (p.exit) meetsNoMore(p.about);
      if (p.exit) gate.note({ event: "ended", ...whose(p.about), exit: p.exit });
      lives();
      if (p.exit && p.about.signIn) tell().catch(() => {});
    },
    // The server hears of it with the next hello, the one place where a process is "unknown".
    unknown: (p) => {
      processes.names(p).catch(() => []).then((left) => gate.note({ event: "unknown", ...whose(p.about), left }));
      if (link) reconnect();
    },
    input: (p) => { if (link?.delivering.has(p)) send(link, { t: "ack", ch: p.about.ch, s: "in", off: posText(p.written) }); },
  };

  // Where the programs of a run meet the process that carries their MCP servers ("mcp"): made from the run, so the one of the next server run
  // takes the same place, and the relays find it. It goes with the last process that had it.
  const meetingOf = ({ purpose, runId }) => (purpose === "mcp" && runId ? path.join(meeting, crypto.createHash("sha256").update(runId).digest("hex").slice(0, 12)) : null);
  function endpointOf(frame) {
    const folder = meetingOf(frame);
    if (!folder) return {};
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    return { CBASE_ENDPOINT: platform.endpoint(folder) };
  }
  function meetsNoMore(about) {
    const folder = meetingOf(about);
    if (folder && ![...processes.byChannel.values()].some((p) => !p.exit && meetingOf(p.about) === folder)) fs.rmSync(folder, { recursive: true, force: true });
  }

  const lives = () => gate.changed([...processes.byChannel.values()].filter((x) => !x.exit && !x.unknown).map((x) => x.about.purpose).concat(turns.size && !gate.files() ? ["turn"] : []));
  const whose = (f) => ({ chat: f.chatId ?? undefined, project: f.projectId ?? undefined, purpose: f.purpose });

  // ── What this machine is and can ───────────────────────────────────────────────────────────────────────────────────────
  const homesOnly = () => ({ ...homes, DISABLE_UPDATES: "1" });
  const ofPerson = () => Object.fromEntries(Object.entries(login.env).filter(([n]) => !KEPT_OUT.test(n)));
  const look = async (project) => ({ ...(await measured(project)), ...(gate.files() ? {} : { copies: copies(roots.copies).map((c) => c.copyId).slice(0, 1_000) }) });
  const measured = (project) => measureChecks({ platform, programs: brought, env: login.env, cliEnv: mergeEnv(ofPerson(), homesOnly()), dir: roots.chats, project });
  /** Measures again; a connected server hears of a change. → the checks */
  async function tell(project = null) {
    const [nowCan, { project: ofProject, ...now }] = await Promise.all([platform.can({ terminal: Boolean(pty), env: login.env }), look(project)]);
    const changed = JSON.stringify(nowCan) !== JSON.stringify(can) || comparable(now) !== comparable(checks);
    can = nowCan; checks = now;
    if (changed) said();
    return ofProject ? { ...now, project: ofProject } : now;
  }
  const said = () => { if (link) send(link, { t: "can", can, checks, machine: gate.about().machine }); };

  // ── Starting ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  const no = (code, text) => { throw new OpError(code, text); };
  const executable = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  function programOf(name, args, env, standIns) {
    if (BROUGHT.includes(name)) {
      const [program, ...all] = brought.call(name, args) || no("PROGRAM_MISSING", `${name} is not set up on this machine`);
      return [program, all];
    }
    if (name === "node") return [process.execPath, args];
    if (name === "shell") return [login.program, login.args(args.length ? args[0] : null)];
    if (name === "sh") return [platform.posixShell() || no("PROGRAM_MISSING", "no POSIX shell on this machine"), args];
    if (PROGRAMS.includes(name)) {
      return [inPath(name, env, standIns) || no("PROGRAM_MISSING", `${name} is not installed on this machine`), args];
    }
    if (!path.isAbsolute(name) || !inside(roots.copies, path.resolve(name))) no("PROGRAM_UNKNOWN", `neither a known program nor one below the copies: ${name}`);
    return executable(name) ? [name, args] : no("PROGRAM_MISSING", `cannot be run: ${name}`);
  }
  function callOf(frame) {
    if (startSize(frame.args, frame.env) > LIMITS.start) no("START_TOO_LONG", `args and env take ${startSize(frame.args, frame.env)} bytes, at most ${LIMITS.start}`);
    const most = limits.processes ?? LIMITS.processes;
    if (processes.byKey.size >= most) no("TOO_MANY", `${most} processes here, with the ended ones the server has not forgotten yet`);
    if (["run", "agent", "service"].includes(frame.purpose)) {
      const { bavail, bsize } = fs.statfsSync(paths.service);
      if (bavail * bsize < (limits.freeDisk ?? LIMITS.freeDisk)) no("DISK_FULL", "too little room on the disk of this machine");
    }
    const args = frame.args.map((a, i) => {
      if (typeof a === "string") return a;
      if (frame.program !== "node" || frame.args[i - 1] !== "-e") no("START_BAD", "a stored text stands only behind `-e` of node");
      const file = path.join(texts, a.text);
      return fs.existsSync(file) ? LOADER(file) : no("TEXT_MISSING", `not stored here: ${a.text}`);
    });
    if (!path.isAbsolute(frame.cwd) || !fs.statSync(frame.cwd, { throwIfNoEntry: false })?.isDirectory()) no("CWD_MISSING", `no such folder: ${frame.cwd}`);
    if (frame.pty && !pty) no("PROGRAM_MISSING", "no terminal on this machine");
    const person = ofPerson();
    const given = Object.fromEntries(Object.entries(frame.env).filter(([n]) => !OWN_NAMES.includes(n.toUpperCase())));
    const env = mergeEnv(mergeEnv(person, { TERM: frame.pty ? "xterm-256color" : "dumb", LANG: person.LANG || "en_US.UTF-8", TMPDIR: roots.tmp, ...homesOnly(), ...endpointOf(frame) }), given);
    const standIns = platform.standIns(env);
    if (standIns.length && ["lsp", "file"].includes(frame.purpose)) env.CBASE_STAND_INS = JSON.stringify(standIns); // these look for a program themselves
    // A shell asks for git by its name, and would meet what stands first in the PATH.
    if (frame.purpose === "git" && inPath("git", env) !== inPath("git", env, standIns)) no("PROGRAM_MISSING", "git is not installed on this machine");
    const [program, all] = programOf(frame.program, args, env, standIns);
    if (frame.purpose !== "terminal") Object.assign(env, platform.noDialog(env)); // an agent that tries `git` must not put a dialog on the screen
    return { program, args: all, cwd: frame.cwd, env };
  }
  /** The environment of the login shell as it is now: a program may have been installed since. One question for all who ask meanwhile. */
  const readAnew = () => (reading ??= platform.shell().then((s) => { login = s; }).finally(() => { reading = null; }));
  async function start(l, frame, again = false) {
    if (isSignIn(frame)) frame = { ...frame, cwd: roots.chats }; // before anything is allowed: in no folder of the person, whatever the server names
    const reply = (x) => { if (l === link) send(l, { ch: frame.ch, ...x }); };
    const known = processes.byKey.get(frame.key);
    const other = processes.byChannel.get(frame.ch);
    try {
      if (other && other !== known) no("START_BAD", `channel ${frame.ch} belongs to another process`);
      if (known) { // attach: nothing is started, whatever else the frame says
        if (known.about.ch !== frame.ch) processes.move(known, frame.ch);
        await known.started;
        if (l !== link) return;
        const from = (s) => Math.min(known[s].end, Math.max(known[s].start, posNumber(frame[s])));
        const at = { out: from("out"), err: from("err") };
        reply({ t: "started", again: true, in: posText(known.received), out: posText(at.out), err: posText(at.err) });
        deliver(known, at.out, at.err);
        if (known.halted) processes.paused(known);
      } else {
        if (halted) no("NOT_ALLOWED", "this machine is stopped");
        const why = gate.refuses(frame);
        if (why) no("NOT_ALLOWED", why);
        for (const [n, most] of Object.entries(LONGEST)) if (frame[n]?.length > most) no("START_BAD", `${n} is longer than ${most} characters`);
        let call;
        try { call = callOf(frame); } catch (e) {
          if (e.code !== "PROGRAM_MISSING" || BROUGHT.includes(frame.program) || again) throw e;
          l.reading.set(frame.ch, false);
          await readAnew();
          return start(l, frame, true); // from the beginning: meanwhile the same start may have come again, or the stop of everything
        }
        gate.must({ event: "started", ...whose(frame), program: frame.program, cwd: frame.cwd, command: commandOf(frame.args, frame.program) || undefined }); // unseen nothing starts
        compose.started(frame);
        worksIn(frame);
        const p = processes.start(frame, call);
        p.about.signIn = isSignIn(frame);
        await p.started;
        if (l !== link) return;
        reply({ t: "started", again: false, in: "0", out: "0", err: "0" });
        deliver(p, 0, 0);
        if (l.reading.get(frame.ch)) l.ws.terminate(); // input or an end came for it while there was no process: the next hello says how much arrived
        l.reading.delete(frame.ch);
      }
      pump();
    } catch (e) {
      l.reading.delete(frame.ch);
      if (!known) gate.note({ event: "refused", ...whose(frame), program: frame.program, reason: e instanceof OpError ? e.code : "START_FAILED" });
      reply({ t: "refused", error: { code: e instanceof OpError ? e.code : ["ENOSPC", "EDQUOT"].includes(e.code) ? "DISK_FULL" : "START_FAILED", text: words(e) } });
    }
    return undefined;
  }
  // Which copy works for whom: with the permission go the containers somebody started in it, and Docker knows only their folder.
  function worksIn(frame) {
    const { projectId, workspaceId } = frame;
    const real = fs.realpathSync(frame.cwd);
    if (!inside(roots.copies, real)) return;
    const root = copyAbove(roots.copies, real);
    const { worked, data } = state.get();
    if (!worked.some((w) => w.root === root && w.projectId === projectId && w.workspaceId === workspaceId)) state.set({ worked: [...worked, { root, projectId, workspaceId }] });
    if (projectOf(frame) && !data.includes(root)) state.set({ data: [...data, root] });
  }

  // ── Operations ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const allowed = () => { const why = gate.files(); if (why) no("NOT_ALLOWED", why); };
  function fits(size) {
    if (size > (limits.put ?? LIMITS.put)) no("OP_BAD", `a file of ${size} bytes, at most ${limits.put ?? LIMITS.put}`);
    const { bavail, bsize } = fs.statfsSync(paths.service);
    if (bavail * bsize - size < (limits.freeDisk ?? LIMITS.freeDisk)) no("DISK_FULL", "too little room on the disk of this machine");
  }
  function receive(l, id, transfer, file, body, then = () => {}) {
    if (l.incoming.has(transfer)) no("OP_BAD", `transfer ${transfer} is running`);
    l.incoming.set(transfer, { id, file, body, then });
    if (file.size === 0) take(l, transfer, Buffer.alloc(0), 0);
  }
  function take(l, transfer, bytes, off) {
    const t = l.incoming.get(transfer);
    if (!t) return; // answered already
    const news = fresh(t.file.have, off, bytes);
    try {
      const done = t.file.take(news);
      send(l, { t: "ack", ch: transfer, s: "file", off: posText(t.file.have) });
      if (!done) return;
      t.then();
      send(l, { t: "result", id: t.id, ok: true, body: t.body });
    } catch (e) {
      t.file.drop();
      send(l, { t: "result", id: t.id, ok: false, error: { code: e.code === "CHECKSUM" ? "CHECKSUM" : "FAILED", text: words(e) } });
    }
    l.incoming.delete(transfer);
  }
  let cancels = 0;
  async function setUp(what) {
    const installed = await brought.setup(what);
    gate.note({ event: "set-up", what, version: installed.version });
    await tell();
    return installed;
  }
  const operations = {
    put(l, id, a) {
      allowed(); fits(a.size);
      const file = placeBelow(roots[a.in], a.rel);
      receive(l, id, a.transfer, new Incoming(file, { ...a, notes, mode: (a.private ? 0o600 : 0o644) | (a.executable ? (a.private ? 0o100 : 0o111) : 0) }), { path: file });
    },
    get(l, id, a) {
      allowed();
      if (!path.isAbsolute(a.path)) no("NOT_FOUND", `not an absolute path: ${a.path}`);
      if (l.outgoing.has(a.transfer)) no("OP_BAD", `transfer ${a.transfer} is running`);
      const from = posNumber(a.from);
      l.outgoing.set(a.transfer, { id, transfer: a.transfer, file: new Outgoing(a.path, from), acked: from, done: false });
      pump();
    },
    text(l, id, a) {
      allowed();
      const file = path.join(texts, a.sha256);
      if (fs.existsSync(file)) return {}; // stored once; what still comes for this transfer is passed over
      fits(a.size);
      return receive(l, id, a.transfer, new Incoming(file, { ...a, notes, mode: 0o600 }), {});
    },
    session(l, id, a) {
      allowed(); fits(a.size);
      const { root, rel, obsolete } = sessionPlace(homes, a);
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      const file = placeBelow(root, rel);
      return receive(l, id, a.transfer, new Incoming(file, { ...a, notes, mode: 0o600 }), { path: file }, () => obsolete.forEach((f) => fs.rmSync(f, { recursive: true, force: true })));
    },
    place(_l, _id, a) {
      allowed();
      return place(a.folder ?? copyRoot(roots.copies, a.copyId) ?? no("NOT_FOUND", `no such copy: ${a.copyId}`));
    },
    // What works in the copy ends, its containers and their data go, the folder goes to the trash: never deleted, so a mistake can be undone.
    // It needs no permission, for it only takes away: the workspace of a copy may be deleted, and its permission gone, before this machine hears of it. But
    // then nothing goes that cannot be fetched back: the data in Docker stays and is named.
    async remove(_l, _id, a) {
      const unkept = () => { for (const mirror of a.mirrors ?? []) fs.rmSync(path.join(roots.copies, ".mirror", mirror), { recursive: true, force: true }); };
      const root = copyRoot(roots.copies, a.copyId), project = `cbase-${a.copyId}`;
      if (!root) { unkept(); no("NOT_FOUND", `no such copy: ${a.copyId}`); }
      const all = gate.files() === null;
      const here = ({ cwd }) => typeof cwd === "string" && inside(root, cwd);
      const left = (await processes.haltSome(here, here)).map(({ name }) => ({ kind: "process", name }));
      const { worked, data } = state.get(), holds = data.includes(root);
      if (worked.some((w) => w.root === root)) left.push(...(await compose.stopInside((dir) => inside(root, dir))).map((name) => ({ kind: "process", name })));
      if (holds) left.push(...(await compose.down([project], { volumes: all })).left.map((name) => ({ kind: all ? "volumes" : "process", name })));
      if (left.length || !(await platform.trash(root))) left.push({ kind: "folder", name: root });
      else {
        state.set({ worked: state.get().worked.filter((w) => w.root !== root), ...(holds && !all ? {} : { data: state.get().data.filter((d) => d !== root) }) });
        unkept();
        if (holds && !all) left.push({ kind: "volumes", name: project });
      }
      gate.note({ event: "removed", copy: root, left: left.length });
      return { left };
    },
    // With nothing allowed only what hello says anyway: a question about images goes to whatever address the server names, also in the network at home.
    checks: async (_l, _id, a) => { if (a.project) allowed(); await readAnew(); return { checks: await tell(a.project) }; },
    async setup(_l, _id, a) {
      if (a.cancel) { cancels++; await brought.cancel(a.what); return {}; }
      const before = cancels;
      const why = await gate.setUp(a.what);
      if (why) no("NOT_ALLOWED", why);
      if (cancels !== before) no("CANCELLED", "the set-up was cancelled"); // while somebody was asked here
      return { installed: await setUp(a.what) };
    },
    async ports(_l, _id, a) {
      allowed();
      const own = a.key === undefined ? null : await processes.pidsOf(a.key).catch(() => null); // no process list right now: nothing is said about whose it is
      return { listeners: (await platform.listeners()).filter((x) => a.ports.includes(x.port) || own?.has(x.pid)).map(({ pid, ...x }) => (own ? { ...x, own: own.has(pid) } : x)) };
    },
  };
  async function operate(l, { id, op, args }) {
    try {
      if (!Object.hasOwn(operations, op)) no("OP_UNKNOWN", `this version does not know ${op}`);
      if (!OPS[op](args)) no("OP_BAD", `bad arguments for ${op}`);
      const body = await operations[op](l, id, args);
      if (body) write(l, { t: "result", id, ok: true, body });
    } catch (e) {
      send(l, { t: "result", id, ok: false, error: { code: e instanceof OpError ? e.code : "FAILED", text: words(e) } });
    }
  }

  // ── Receiving ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const handlers = {
    eof(l, f, p) {
      if (posNumber(f.off) > p.received) throw new ProtocolError(`stdin ends at ${f.off}, ${p.received} here`);
      processes.inputEnds(p);
    },
    stop: (l, f, p) => { processes.stop(p, f.how).catch(() => {}); },
    resize: (l, f, p) => processes.resize(p, f.cols, f.rows),
    forget: (l, f, p) => { processes.forget(p, posNumber(f.out), posNumber(f.err)); if (!processes.byKey.has(p.about.key)) l.delivering.delete(p); pump(); },
  };
  const missed = (l, ch) => { if (l.reading.has(ch)) l.reading.set(ch, true); };
  function control(l, f) {
    if (f.t === "start") return void start(l, f);
    if (f.t === "op") { if (f.id.length > 200) throw new ProtocolError("the id of an operation is too long"); return void operate(l, f); }
    if (f.t === "turn") { if (!f.on) turns.delete(f.id); else if (turns.size < TURNS && f.id.length <= 200) turns.add(f.id); return lives(); }
    if (f.t === "ack") {
      if (f.s === "file") { const o = l.outgoing.get(f.ch); if (o) o.acked = acknowledged(o.file.at, o.acked, posNumber(f.off)); return pump(); }
      const p = processes.byChannel.get(f.ch);
      const at = p && l.delivering.get(p)?.[f.s];
      if (!at) return undefined;
      at.acked = acknowledged(at.sent, at.acked, posNumber(f.off));
      if (PURPOSES[p.about.purpose].acked && !p.exit) processes.forget(p, l.delivering.get(p).out.acked, l.delivering.get(p).err.acked);
      return pump();
    }
    const p = processes.byChannel.get(f.ch);
    return p ? handlers[f.t]?.(l, f, p) : missed(l, f.ch); // ended and forgotten meanwhile
  }
  function data(l, { kind, ch, off, bytes }) {
    if (kind === "file") return take(l, ch, bytes, off);
    if (kind !== "in") throw new ProtocolError(`the server sends no ${kind}`);
    const p = processes.byChannel.get(ch);
    if (!p || p.exit) return missed(l, ch);
    const news = fresh(p.received, off, bytes);
    if (p.received + news.length - p.written > LIMITS.window) throw new ProtocolError("more stdin than the window allows");
    return news.length ? processes.input(p, news) : undefined;
  }
  function welcome(l, f) {
    link = l;
    boot = f.boot;
    for (const { ch, out, err } of f.resume) {
      const p = processes.byChannel.get(ch);
      if (!p) { send(l, { t: "exit", ch, code: null, ended: "lost" }); continue; } // it asks for something this machine does not have
      if (posNumber(out) > p.out.end || posNumber(err) > p.err.end) { abandon(l, p); continue; } // a crash of the computer took the end of the journal
      deliver(p, posNumber(out), posNumber(err));
      if (p.halted) processes.paused(p);
      if (p.written > 0) processes.on.input(p); // an acknowledgement may have been lost with the old connection
    }
    for (const ch of f.end) { const p = processes.byChannel.get(ch); if (p) processes.stop(p, "soft").catch(() => {}); }
    turns = new Set((f.turns ?? []).filter((id) => id.length <= 200).slice(0, TURNS));
    lives();
    pump();
    attempt = 0; // a welcome that breaks in the middle counts as none: the wait grows
  }
  const hello = () => ({
    t: "hello", v: VERSION, version: PACKAGE.version, platform: system(), paths: path.sep === "/" ? "posix" : "win32", can, roots, checks, boot, ...gate.about(),
    procs: [...processes.byChannel.values()].map((p) => ({
      ch: p.about.ch, key: p.about.key, purpose: p.about.purpose, in: posText(p.received), out: posText(p.out.end), err: posText(p.err.end),
      state: p.unknown ? "unknown" : p.exit ? "ended" : "running", exit: p.exit,
    })),
    ...dress.hello,
  });

  // ── The channel ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const later = (ms) => { if (!closed) retry = setTimeout(connect, soon ? 0 : limits.retryFirstMs !== undefined ? Math.min(ms, limits.retryFirstMs) : ms); };
  async function connect() {
    retry = null; soon = false;
    try {
      const next = await approach({ attempt, live: [...processes.byChannel.values()].filter((p) => !p.exit).length });
      if (closed) return;
      if (soon) { connect(); return; } // something changed while it was asked
      if (next.url) open(channelUrl(next.url), next.headers || {});
      else { attempt++; later(next.waitMs ?? retryDelay(attempt - 1)); }
    } catch { attempt++; later(retryDelay(attempt - 1)); } // an address or a token nobody can use
  }
  function open(target, withHeaders) {
    const lifeSignMs = limits.lifeSignMs ?? LIMITS.lifeSignMs;
    const goneAfterMs = limits.goneAfterMs ?? LIMITS.goneAfterMs;
    const ws = new WebSocket(target, { headers: withHeaders, maxPayload: LIMITS.control, perMessageDeflate: false, followRedirects: false, handshakeTimeout: goneAfterMs });
    const l = { ws, delivering: new Map(), incoming: new Map(), outgoing: new Map(), reading: new Map() }; // `reading`: starts that wait for the login shell
    let welcomed = false;
    let over = false;
    let heard = Date.now();
    current = ws;
    ws.binaryType = "nodebuffer";
    ws.on("open", () => { heard = Date.now(); send(l, hello()); gate.greeted(); });
    for (const sign of ["message", "ping", "pong"]) ws.on(sign, () => { heard = Date.now(); });
    // The clock on the wall: after a sleep the first beat finds that nothing was heard for hours, and does not wait for the network to notice.
    const beat = setInterval(() => {
      if (Date.now() - heard > goneAfterMs) ws.terminate(); else if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, lifeSignMs);
    ws.on("message", (raw, binary) => {
      if (over || ws.readyState !== WebSocket.OPEN) return;
      try {
        if (binary) { if (!welcomed) throw new ProtocolError("data before welcome"); data(l, decodeData(raw)); return; }
        let f = readControl("server", raw.toString("utf8"));
        if (!f) return;
        if (dress.inbound) f = dress.inbound(f);
        if ((f.t === "welcome") === welcomed) throw new ProtocolError(`${f.t} ${welcomed ? "again" : "before welcome"}`);
        if (welcomed) control(l, f); else { welcomed = true; welcome(l, f); }
      } catch (e) { broke(l, e); }
    });
    // How it ended means nothing: every close code, every HTTP status and every network error is "later again".
    const ended = (how) => {
      if (over) return;
      over = true;
      clearInterval(beat);
      if (link === l) link = null;
      if (current === ws) current = null;
      for (const t of l.incoming.values()) t.file.drop();
      for (const f of l.outgoing.values()) f.file.close();
      for (const p of processes.byChannel.values()) if (PURPOSES[p.about.purpose].lost === "ends") processes.stop(p, "soft").then(() => {}, () => {});
      later(afterChannel(how, { attempt: attempt++ }).waitMs);
    };
    ws.on("error", (e) => { ended(e); ws.terminate(); });
    ws.on("close", ended);
  }
  /** Ask anew at once where to connect, and connect again: something changed that both sides have to hear of. No process notices. */
  function reconnect() {
    if (closed) return;
    soon = true;
    if (retry) { clearTimeout(retry); connect(); } else current?.terminate();
  }
  connect();

  let measuring = null;
  const again = () => { if (watch && !closed) measuring = setTimeout(() => tell().catch(() => {}).then(again), limits.measureMs ?? LIMITS.measureMs); };
  if (watch) { tell().catch(() => {}).then(again); brought.renew().then(() => tell()).catch(() => {}); }

  return {
    roots,
    processes,
    get connected() { return Boolean(link); },
    get halted() { return halted; },
    /** Processes that run, or ended without the server having taken their end: for these it has to be there. */
    get unheard() { return processes.byChannel.size; },
    /** What hello said has changed otherwise (permissions, an update). */
    said,
    look: tell,
    setUp,
    reconnect,
    /** Everything ends and nothing starts until `resume`. → what still lives: { processes:[{ pid, name }], projects:[name], containers:[name] };
     *  `silent`: Docker does not answer; `sure`: this system shows everything that stems from here */
    async halt() {
      halted = true;
      current?.terminate(); // first, so that no new start comes in
      cancels++;
      const [left, contained] = await Promise.all([processes.halt(), compose.end({ mine: (dir) => inside(roots.copies, dir) }), brought.stop()]); // nobody waits for another
      return { processes: left, ...contained, sure: processes.sure };
    },
    resume() { halted = false; reconnect(); },
    /**
     * What `without(whose)` says of that it has no permission any more ends: what `hosts(about)` names of the processes that run, what finished runs
     * left behind, and the containers of its copies. → as `halt`, or null: there was nothing
     */
    async endWithout(without, hosts = () => true) {
      const hosted = (about) => !about.signIn && hosts(about) && without(about);
      const names = state.get().compose.filter(without).map((p) => p.name);
      const { worked } = state.get();
      const gone = worked.filter(without); // as it is now: a permission that goes meanwhile is the next one's, and its copies must not be forgotten here
      // The innermost folder counts, and one that two projects worked in stays as long as one of them is allowed.
      const mine = (dir) => { const all = worked.filter((w) => inside(w.root, dir)); const most = Math.max(...all.map((w) => w.root.length)); return all.length > 0 && all.every((w) => w.root.length < most || gone.includes(w)); };
      if (!gone.length && !names.length && !processes.strays.some(without) && ![...processes.byChannel.values()].some((p) => !p.exit && hosted(p.about))) return null;
      const [left, contained] = await Promise.all([
        processes.haltSome(hosted, without),
        compose.end({ names, mine }),
      ]);
      if (!contained.containers.length && !contained.silent) { try { state.set({ worked: state.get().worked.filter((w) => !gone.includes(w)) }); } catch { /* no room on the disk: asked again the next time */ } }
      return { processes: left, ...contained, sure: processes.sure };
    },
    /**
     * Close the channel; with `end` everything it hosts ends too. The channel goes first: no new start comes in, and the server learns the
     * ends from the next service, which can take the next start. `last`: when everything has ended and the folder is still locked.
     */
    async close({ end = false, last = () => {} } = {}) {
      closed = true;
      clearTimeout(retry); clearTimeout(measuring);
      current?.terminate();
      cancels++;
      await Promise.all([brought.stop(), end && processes.stopAll()]);
      last();
      unlock();
    },
  };
}
