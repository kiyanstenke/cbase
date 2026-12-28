// The server's end of the channel (protocol.js): one connection per machine, opened by the machine, and the processes this server run knows
// there. The gateway checks who connects and names the machine in the header `x-cbase-machine`; the header is worth as much as the way it
// came: a project network never gets here (fence), and the gateway drops one a client sent itself.
//
// WHAT LIVES HOW LONG. A `Machine` stays for the server run, its link comes and goes. A process belongs to the machine, not to the link:
// after a loss its next hello says how far it came, `welcome` names where the delivery goes on, input that did not arrive is sent again. A
// start the machine never saw is repeated; the key makes that harmless. What hello names and nobody here knows (an earlier server run) stays
// as it is while someone may still want it (`setWanted`: the turn a restart goes on with), everything else is ended and forgotten.
//
//   attachMachines(server, { fence })   the upgrade way "machine"
//   machineOnline(id)                   is there a channel now?
//   startOnMachine(id, frame, o)        → MachineProcess; throws MACHINE_OFFLINE without a channel, nothing waits for one
//   machineKnows(id, key)               what the last hello said about a key, or null
//   dismiss(id, key)                    ends and forgets a process that stayed
//   dismissRunsOf(id, chatId, but)      the same for every run of this chat except the one with the key base `but`; resolves when they are over
//   operate(id, op, args)               → body; put(id, file) → path
//   refusalOf(id)                       why nothing may begin there now (an error with `code` and `status`), or null
//   onArrival(fn)                       fn(id) after every hello
//   onDeparture(fn)                     fn(id) when the channel is gone
//   onChange(fn)                        fn(id) when the machine says that something about it changed
//   waitingUpdate(id)                   the version of cbase it is about to take, or null: it does so as soon as nothing works there
//   workOn(id)                          what works there now, as this server knows it: [{ purpose, chatId }], a turn that lives here too ("turn")
//   onWork(fn)                          fn(id) when a process begins or ends there
//   leftOverOf(id, chatId)              may something an earlier turn of this chat started live on there, and nobody can prove which process it is?
//   endsThere(id, chatIds)              does a process these chats began still live there? After a move each of them has been told to end, first of all with `welcome`
//   noted(id)                           the permissions it has noted, by its own word on this connection (Set of ids), or null
//   turnWorks(id, turn, on)             a turn that lives on this server (OpenRouter) works on that machine, or is over: it stays awake and takes no
//                                       other version between two of its commands. Told at once, and again with every welcome
//   toolKeys(id, base)                  the commands of a turn of the loop engine (key base `base`) that still stand there, taken up by nobody here
//   onGone(fn)                          fn(id) when the machine is stopped while it is away, or removed: whoever waits for it waits for nothing
//   restGone(id)                        everything there is stopped and it is not connected: what runs there beside the turns ends here
//   disconnect(id)                      the person removed it: its channel ends, and what runs there counts as ended here — but for the turns, whose
//                                       chats have to be told (adopt.js `released`)
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { upgradeWay } from "../runtime/upgrade-way.js";
import { noFromMachine } from "../runtime/onMachine.js";
import { MachineProcess } from "./process.js";
import {
  LIMITS, PURPOSES, ProtocolError, acknowledged, decodeData, encodeData, mayStart, posNumber, posText, readControl, versionOf, writeControl,
} from "./protocol.js";

export const MACHINE_HEADER = "x-cbase-machine";
export const MACHINE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BOOT = crypto.randomUUID(); // this server run, for the machine's next hello

const machines = new Map(); // id → Machine
const arrivals = new Set();
let wanted = () => false;
/** `(machineId, key)`: may someone still go on with this process of an earlier server run? */
export function setWanted(fn) { wanted = fn; }
export function onArrival(fn) { arrivals.add(fn); return () => arrivals.delete(fn); }
const departures = new Set();
export function onDeparture(fn) { departures.add(fn); return () => departures.delete(fn); }
const goings = new Set();
export function onGone(fn) { goings.add(fn); return () => goings.delete(fn); }
const changes = new Set();
export function onChange(fn) { changes.add(fn); return () => changes.delete(fn); }
const work = new Set();
export function onWork(fn) { work.add(fn); return () => work.delete(fn); }
const worked = (id) => { for (const fn of work) fn(id); };

const refusal = noFromMachine;
const sha256Of = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const nameOf = (id) => store.getMachine(id)?.name || id;
export const offline = (id) => (store.getMachine(id)?.state === "stopped"
  ? refusal("MACHINE_STOPPED", T`Agents are stopped on ${nameOf(id)}. Start them again there, or with a phone the machine knows.`)
  : refusal("MACHINE_OFFLINE", T`${nameOf(id)} is not connected.`));

class Machine {
  constructor(id) {
    this.id = id;
    this.link = null;        // { ws, operations: id → { resolve, reject }, transfers: number → { bytes, sent, acked }, texts: sha256 → stored }
    this.procs = new Map();  // channel → MachineProcess
    this.known = new Map();  // key → what the last hello said
    this.version = 0;
    this.noted = null;       // see noted()
    this.update = null;      // see waitingUpdate()
    this.turns = new Set();  // see turnWorks()
    this.next = 1;           // channel and transfer numbers; hello moves it past what an earlier server run gave out
  }
  send(frame) { this.link?.ws.send(writeControl("server", frame)); }
  sendData(bytes) { this.link?.ws.send(bytes); }

  hello(ws, f) {
    if (!versionOf(f.v)) throw new ProtocolError(`protocol ${f.v}`);
    const old = this.link;
    if (old) this.lost(old); // the machine is here anew; the connection before it has just not noticed its end
    old?.ws.terminate();
    store.saveMachine(this.id, { ...(store.getMachine(this.id) ? {} : { name: f.machine?.name || f.platform.name || this.id }), platform: f.platform, paths: f.paths, can: f.can, checks: f.checks, version: f.version, lastSeenAt: Date.now() });
    this.#permits(f);
    this.version = f.v;
    this.roots = f.roots;
    this.known = new Map(f.procs.map((p) => [p.key, p]));
    this.next = Math.max(this.next, ...f.procs.map((p) => p.ch + 1));
    this.link = { ws, operations: new Map(), transfers: new Map(), texts: new Map() };
    const resume = [];
    for (const p of [...this.procs.values()]) {
      const there = this.known.get(p.key);
      if (there?.state === "unknown") p.leftOver({ unproved: true });
      if (there) { const at = p.back(there); if (at) resume.push(at); } else if (p.missingIsLoss) p.over({ code: null, ended: "lost" });
    }
    const mine = new Set([...this.procs.values()].map((p) => p.key));
    const end = [];
    for (const p of f.procs) {
      if (mine.has(p.key) || this.#stays(p)) continue;
      const rest = this.#rest(p);
      resume.push({ ch: p.ch, out: p.out, err: p.err });
      if (p.state === "unknown") rest.leftOver({ unproved: true }); // it may live on, and nobody can prove which process it is
      if (p.state !== "ended") end.push(p.ch);
    }
    this.send({ t: "welcome", boot: BOOT, resume, end, turns: [...this.turns] });
    for (const p of [...this.procs.values()]) p.contact();
  }
  // Which permissions it has noted. The list itself is the gateway's (routes.js): an old one of the machine never brings one back.
  #permits(f) {
    if (f.machine) this.update = f.machine.update ?? null;
    if (!Array.isArray(f.machine?.grants)) return;
    this.noted = new Set(f.machine.grants.filter((g) => g?.confirmed === true).map((g) => g.grant));
    const { grants } = store.getMachine(this.id);
    store.saveMachine(this.id, { grants: grants.map((g) => ({ ...g, confirmed: this.noted.has(g.grant) })) });
  }
  /** Nobody's any more: read to its end, then forgotten. */
  #rest(p) {
    const rest = new MachineProcess(this, { ch: p.ch, key: p.key });
    this.procs.set(p.ch, rest);
    rest.started({ again: true, in: p.in, out: p.out, err: p.err });
    return rest;
  }
  /** The same later, for a process that stayed at hello: it is delivered from its end on and ended. */
  dismiss(key) {
    const p = this.known.get(key);
    if (!p || [...this.procs.values()].some((x) => x.key === key)) return;
    this.known.delete(key);
    startOnMachine(this.id, { key, purpose: p.purpose, chatId: null, runId: null, projectId: null, workspaceId: "-", program: "node", args: [], cwd: "-", env: {}, pty: null, deadlineMs: null, low: false, out: p.out, err: p.err }, { attach: true }).kill("SIGKILL");
  }
  /** Whether what still works there goes on although this server is a new one. A restart is no reason to end work whose result can still be heard. */
  #stays(p) {
    if (p.purpose === "tool") return wanted(this.id, p.key); // a command of the loop engine: its turn goes on with the result (engine-again.js)
    const purpose = PURPOSES[p.purpose];
    if (!purpose || purpose.restart !== "adopt") return false;
    return p.purpose !== "run" || wanted(this.id, p.key);
  }

  control(f) {
    const p = this.procs.get(f.ch);
    if (f.t === "started") p?.started(f);
    else if (f.t === "refused") p?.refused(this.#inWords(f.error, p));
    else if (f.t === "exit") p?.over(f);
    else if (f.t === "skipped") p?.skipped(f.s, f.to);
    else if (f.t === "paused") p?.paused(f.reason);
    else if (f.t === "ack") { if (f.s === "in") p?.taken(posNumber(f.off)); else this.#transferred(f.ch, posNumber(f.off)); }
    else if (f.t === "can") {
      store.saveMachine(this.id, { can: f.can, checks: f.checks });
      this.#permits(f);
      for (const fn of changes) fn(this.id);
    }
    else if (f.t === "result") {
      const o = this.link.operations.get(f.id);
      this.link.operations.delete(f.id);
      if (f.ok) o?.resolve(f.body); else o?.reject(refusal(f.error.code, f.error.text));
    } else if (f.t === "hello") throw new ProtocolError("hello again");
  }
  data({ kind, ch, off, bytes }) {
    if (kind !== "out" && kind !== "err") throw new ProtocolError(`the machine sends no ${kind} here`);
    this.procs.get(ch)?.output(kind, off, bytes);
  }

  // The machine answers in the words of a program; the ones a person meets are said here.
  #inWords({ code, text }, p) {
    const name = nameOf(this.id);
    if (code === "DISK_FULL") return { code, text: T`The disk of ${name} has too little free space to work there.` };
    if (code === "PROGRAM_MISSING" && ["claude", "codex"].includes(p.program)) return { code, text: T`${p.program} is not set up on ${name}. There, in a terminal: cbase-machine setup ${p.program}` };
    if (code === "PROGRAM_MISSING") return { code, text: T`${p.purpose === "git" ? "git" : p.program} is missing on ${name}. Install it there, then try again.` };
    if (code === "CWD_MISSING") return { code, text: T`The folder is no longer there on ${name}: ${p.cwd}` };
    if (code === "START_TOO_LONG") return { code, text: T`This is too much at once for ${name}. Do it in smaller parts.` };
    if (code === "NOT_ALLOWED") return { code, text: T`Nobody has allowed this on ${name}, or agents are stopped there.` };
    if (code === "TOO_MANY") return { code, text: T`Too much is running on ${name} already. End something there, then try again.` };
    return { code, text };
  }

  // ── Operations ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  operate(op, args) {
    if (!this.link) return Promise.reject(offline(this.id));
    const id = String(this.next++);
    return new Promise((resolve, reject) => {
      this.link.operations.set(id, { resolve, reject });
      this.send({ t: "op", id, op, args });
    });
  }
  #upload(op, args, bytes) {
    if (!this.link) return Promise.reject(offline(this.id));
    const transfer = this.next++;
    const { transfers } = this.link;
    const answer = this.operate(op, { ...args, size: bytes.length, sha256: sha256Of(bytes), transfer });
    transfers.set(transfer, { bytes, sent: 0, acked: 0 });
    this.#transfer(transfer);
    return answer.finally(() => transfers.delete(transfer));
  }
  put({ in: root, rel, bytes, private: only = false, executable = false }) {
    return this.#upload("put", { in: root, rel, private: only, executable }, bytes).then((body) => body.path);
  }
  session(args, bytes) { return this.#upload("session", args, bytes); }
  /** The texts of a start lie there: asked once per connection, so whatever became of the folder of the service in between, they are there. */
  stored(texts) {
    const { texts: known } = this.link;
    const open = [...texts].map(([sha256, text]) => {
      if (known.get(sha256) === true) return null;
      if (!known.has(sha256)) known.set(sha256, this.#upload("text", {}, Buffer.from(text)).then(() => { known.set(sha256, true); }, (e) => { known.delete(sha256); throw e; }));
      return known.get(sha256);
    }).filter(Boolean);
    return open.length ? Promise.all(open) : null;
  }
  #transfer(number) {
    const t = this.link.transfers.get(number);
    while (t && t.sent < t.bytes.length && t.sent - t.acked < LIMITS.window) {
      const part = t.bytes.subarray(t.sent, t.sent + Math.min(LIMITS.data, LIMITS.window - (t.sent - t.acked)));
      this.sendData(encodeData("file", number, t.sent, part));
      t.sent += part.length;
    }
  }
  #transferred(number, off) {
    const t = this.link.transfers.get(number);
    if (!t) return;
    t.acked = acknowledged(t.sent, t.acked, off);
    this.#transfer(number);
  }

  lost(link) {
    if (this.link !== link) return;
    this.link = null;
    this.noted = null;
    try { store.saveMachine(this.id, { lastSeenAt: Date.now() }); } catch { /* the database is closed: the server ends */ }
    for (const o of link.operations.values()) o.reject(offline(this.id));
    const lost = (goesOn) => refusal("MACHINE_OFFLINE", goesOn
      ? T`${nameOf(this.id)} is not connected any more. What had begun there goes on; look at it again when the machine is back.`
      : T`${nameOf(this.id)} is not connected any more. It is not certain whether this was still done there; nothing makes up for it later. Look at it again when the machine is back.`);
    for (const p of [...this.procs.values()]) p.away(lost);
    for (const fn of departures) fn(this.id);
  }
}

function accept(id, ws) {
  let machine = null;
  let link = null;
  const alive = { ws, heard: Date.now() };
  sockets.add(alive);
  for (const sign of ["message", "ping"]) ws.on(sign, () => { alive.heard = Date.now(); });
  ws.on("message", (raw, binary) => {
    if (ws.readyState !== ws.OPEN || (link && machine.link !== link)) return; // a later connection took its place
    try {
      if (binary) { if (!link) throw new ProtocolError("data before hello"); machine.data(decodeData(raw)); return; }
      const f = readControl("machine", raw.toString("utf8"));
      if (!f) return;
      if (link) { machine.control(f); return; }
      if (f.t !== "hello") throw new ProtocolError(`${f.t} before hello`);
      machine = machines.get(id) || new Machine(id);
      machines.set(id, machine);
      machine.hello(ws, f);
      link = machine.link;
      for (const fn of arrivals) fn(id);
    } catch (e) {
      console.error(`[machine] ${id}: ${e?.message || e}`);
      ws.close(e instanceof ProtocolError ? e.closeCode : 1011);
    }
  });
  ws.on("error", () => ws.terminate());
  ws.on("close", () => { sockets.delete(alive); if (link) machine.lost(link); });
}

// A machine says that it lives every LIMITS.lifeSignMs. One that fell asleep or lost its network without a word leaves a connection that never ends
// by itself, and its chats would count as connected.
const sockets = new Set(); // { ws, heard }
const everyBeat = (fn) => { const t = setInterval(fn, LIMITS.lifeSignMs); t.unref(); return () => clearInterval(t); };
function dropSilent(now = Date.now()) {
  for (const { ws, heard } of sockets) if (now - heard > LIMITS.goneAfterMs) ws.terminate();
}

function deny(socket, status, reason) {
  const body = JSON.stringify({ error: reason });
  try { socket.end(`HTTP/1.1 ${status} Refused\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`); } catch { socket.destroy(); }
}

/** The upgrade way "machine" of `server`. Its end drops every link and everything known about processes: they go on, on the machines.
 *  `beat(fn)`: calls `fn(now)` again and again, → ends that (tests). */
export function attachMachines(server, { fence = null, beat = everyBeat } = {}) {
  const beatEnds = beat(dropSilent);
  const upgrades = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: LIMITS.control });
  server.on("upgrade", (req, socket, head) => {
    if (socket.destroyed || upgradeWay(req.url) !== "machine") return;
    socket.on("error", () => socket.destroy());
    const verdict = fence ? fence(req) : null;
    if (verdict && !verdict.ok) { deny(socket, verdict.status, verdict.reason); return; }
    const id = req.headers[MACHINE_HEADER];
    if (typeof id !== "string" || !MACHINE_ID.test(id)) { deny(socket, 400, "no machine named"); return; }
    upgrades.handleUpgrade(req, socket, head, (ws) => accept(id, ws));
  });
  return () => {
    beatEnds();
    for (const m of machines.values()) m.link?.ws.terminate();
    machines.clear();
  };
}

// ── What the rest of machines/ asks ──────────────────────────────────────────────────────────────────────────────────────
const connected = (id) => { const m = machines.get(id); if (!m?.link) throw offline(id); return m; };
// A halted machine starts nothing; ending and reading what is there goes on.
const working = (id) => { const no = refusalOf(id); if (no) throw no; return connected(id); };
export const machineOnline = (id) => Boolean(machines.get(id)?.link);
export const refusalOf = (id) => (machineOnline(id) && store.getMachine(id)?.state !== "stopped" ? null : offline(id));
export const noted = (id) => machines.get(id)?.noted || null;
export const waitingUpdate = (id) => (machines.get(id)?.link && machines.get(id).update) || null;
export function workOn(id) {
  const m = machines.get(id);
  return m ? [...[...m.procs.values()].filter((p) => !p.end).map((p) => ({ purpose: p.purpose, chatId: p.chatId })), ...[...m.turns].map(() => ({ purpose: "turn", chatId: null }))] : [];
}
export const leftOverOf = (id, chatId) => [...(machines.get(id)?.procs.values() || [])].some((p) => p.unproved && !p.end && p.key.startsWith(`${chatId}:`));
/** Is something these chats began there still being ended? What nobody can prove to be over (`leftOverOf`) is not waited for. */
export const endsThere = (id, chatIds) => [...(machines.get(id)?.procs.values() || [])].some((p) => !p.end && !p.unproved && chatIds.some((c) => p.key.startsWith(`${c}:`)));
export function disconnect(id) {
  const m = machines.get(id);
  if (!m) return;
  machines.delete(id); // whoever comes under this name again begins anew
  const { link } = m;
  if (link) { m.lost(link); link.ws.terminate(); }
  for (const p of [...m.procs.values()]) if (p.purpose !== "run") p.giveUp(); // no hello will tell of their end
  for (const fn of goings) fn(id);
}
/** Everything there is stopped, and it is not connected to say so: what works beside the turns counts as ended here. The machine ends it itself. */
export function restGone(id) {
  const m = machines.get(id);
  if (!m || m.link) return;
  for (const p of [...m.procs.values()]) if (p.purpose !== "run") p.giveUp();
  for (const fn of goings) fn(id);
}
export const machineRoots = (id) => connected(id).roots;
export const machineKnows = (id, key) => machines.get(id)?.known.get(key) || null;
/** The services that run there or have ended there unheard: they stay after a restart of this server until somebody takes them up or dismisses them. */
export const serviceKeys = (id) => [...(machines.get(id)?.known.values() || [])].filter((p) => p.purpose === "service").map((p) => p.key);
export const toolKeys = (id, base) => [...(machines.get(id)?.known.values() || [])].filter((p) => p.purpose === "tool" && p.key.startsWith(`${base}:`)).map((p) => p.key);
export const dismiss = (id, key) => connected(id).dismiss(key);
export function dismissRunsOf(id, chatId, but) {
  const m = connected(id);
  const other = (key) => key.startsWith(`${chatId}:`) && !key.startsWith(`${but}:`) && !key.startsWith(`${chatId}:agent-`); // its agents (agent.js) may work on beside a new turn
  for (const [key, p] of [...m.known]) if (p.purpose === "run" && other(key)) m.dismiss(key);
  // One whose end cannot be proved there (`lostThere`) is not waited for: it may take for ever. Nor are the hooks at the end of a turn: they work beside the next.
  return Promise.all([...m.procs.values()].filter((p) => other(p.key) && !p.key.includes(":hook-") && !p.end && !p.lostThere).map((p) => new Promise((r) => { p.once("close", r); })));
}
export function turnWorks(id, turn, on) {
  if (!machines.has(id)) machines.set(id, new Machine(id));
  const m = machines.get(id);
  if (m.turns.has(turn) === on) return;
  if (on) m.turns.add(turn); else m.turns.delete(turn);
  m.send({ t: "turn", id: turn, on });
  worked(id);
}
export const operate = async (id, op, args) => connected(id).operate(op, args);
export const put = async (id, file) => connected(id).put(file);
/** A file of a session, where the CLI there looks for it (`args`: OPS.session without the transfer). */
export const laySessionThere = async (id, args, bytes) => connected(id).session(args, bytes);

/** `frame`: a start without `t` and `ch`; `o` see MachineProcess. */
export function startOnMachine(id, frame, o) {
  const m = o?.attach ? connected(id) : working(id);
  // Going on, or ending what is there, is no new start: a machine of the version before does both.
  if (!o?.attach && !mayStart(m.version, frame.purpose)) throw refusal("MACHINE_UPDATE", T`${nameOf(id)} has to be updated first.`);
  const { texts, ...rest } = o || {};
  const p = new MachineProcess(m, { t: "start", ch: m.next++, ...frame }, { ...rest, before: texts?.size ? () => m.stored(texts) : null });
  writeControl("server", { t: "start", ch: p.ch, ...frame }); // a bad frame is the mistake of the caller, not a broken connection
  m.procs.set(p.ch, p);
  if (m.known.get(frame.key)?.state === "unknown") p.leftOver({ unproved: true });
  p.once("exit", () => worked(id));
  p.sendStart();
  worked(id);
  return p;
}
