// The channel between a connected machine and the server: every frame, every limit, and what each may mean. This file is the source;
// server/backend/electron/server/machines/protocol.js is its byte-equal copy (guard: server/backend/test/machine-protocol.test.js).
// A leaf without imports, so both sides carry it as it is.
//
// ONE CHANNEL PER MACHINE, a WebSocket the machine opens. Text messages are control frames (JSON, `t` names the kind, at most 1 MiB),
// binary messages are data frames: 1 byte kind, 4 bytes channel, 8 bytes position (big endian), then at most 256 KiB.
//
//   machine → server
//     hello    { v, version, platform:{ os, arch, name }, paths, can, roots:{ copies, chats, tmp }, confirmed, checks, boot, procs, machine? }
//                the first frame of every connection. `boot`: the server this machine spoke to last, null = none yet.
//                procs: [{ ch, key, purpose, in, out, err, state:"running"|"ended"|"unknown", exit:null|{ code, ended } }]
//                `in` = how much of stdin arrived, `out`/`err` = how much there is by now.
//                "unknown": left over from a crash of the service and still alive; nothing may be started beside it.
//                machine: { name, maxChats, grants:[{ grant, kind, ref, name, confirmed }], update } — its name and places as the gateway
//                gave them, what may work here and whether this machine has noted it, the version it is about to change to or null.
//                Missing: the machine talks without a gateway, nothing is known about its permissions.
//     can      { can, checks, machine? }               something changed
//     started  { ch, again, in, out, err }             `again`: the key was known, nothing was started. Delivery begins at `out`/`err`
//     refused  { ch, error:{ code, text } }            nothing was started, the channel number is free again
//     exit     { ch, code, ended }                     after the last byte of output; ended: "self" | "stopped" | "deadline" | "lost"
//     ack      { ch, s:"in"|"file", off }
//     paused   { ch, reason:"journal"|"disk" }         the process waits, nothing is thrown away. "journal": it keeps too much; the server
//                                                      answers with `forget`. "disk": this machine has no room; it goes on by itself
//     skipped  { ch, s:"out"|"err", to }               a stream that keeps only its end lost what lies before `to`
//     result   { id, ok:true, body } | { id, ok:false, error:{ code, text } }
//   server → machine
//     welcome  { boot, resume:[{ ch, out, err }], end:[ch], turns?:[id] }
//                the answer to hello; before it the machine sends nothing else. `resume`: deliver from there on. `end`: end softly.
//                WHAT IT DOES NOT NAME STAYS AS IT IS: running, kept, silent, until a start, stop or forget names it.
//                A channel this machine does not have, or not up to the named position, ends and is told as "lost". The others go on.
//                `turns`: the turns of this server that work on this machine and have no process of their own there (see `turn`); missing: none.
//     start    { ch, key, chatId, runId, projectId, workspaceId, purpose, program, args, cwd, env, pty, deadlineMs, low, out, err }
//                a known `key` starts nothing: the process goes on under the new `ch`, delivered from `out`/`err`.
//     eof      { ch, off }                             stdin ends at `off`
//     stop     { ch, how:"soft"|"hard" }               the machine turns soft into hard by itself, also without a connection
//     resize   { ch, cols, rows }
//     ack      { ch, s:"out"|"err"|"file", off }
//     forget   { ch, out, err }                        the journal before these positions may go; an ended process forgotten to its
//                                                      end is gone altogether, its key too
//     op       { id, op, args }                        see OPS; answered by `result`, valid only for this connection
//     turn     { id, on }                              a turn whose model is spoken to by the server (OpenRouter) begins to work on this machine, or
//                                                      is over. Between two of its commands nothing of it runs here: without this the machine
//                                                      would fall asleep or change its version in the middle of it. It outlives the connection
//                                                      and ends with `on:false` or with a welcome that does not name it
//
// LIFE SIGNS. The machine sends a ping of the WebSocket every LIMITS.lifeSignMs; the library of the other side answers by itself. A side
// that heard nothing at all for LIMITS.goneAfterMs drops the connection: that means as little as any other end of it.
//
// Positions are decimal strings in control frames. `ch` is given out by the server (for a file transfer too: `args.transfer`).
//
// WHAT MAY MEAN NOTHING HERE. No signal name, no process number, no file mode, no path separator and no case rule of an operating
// system crosses the channel with a meaning: there is soft and hard, `ended`, `private` and `executable`, names with "/" and absolute
// paths that are only text. How a connection ends (close code, HTTP status) means nothing either: `afterChannel` has one answer. Only
// the answer of `session` has a meaning (`sessionMeans`).

export const VERSION = 1;

const KiB = 1024;
const MiB = 1024 * KiB;

export const LIMITS = Object.freeze({
  control: MiB,               // one control frame, in bytes
  data: 256 * KiB,            // the bytes of one data frame
  window: 4 * MiB,            // sent and not yet acknowledged, per stream
  start: 24 * KiB,            // `args` and `env` of a start together
  processes: 200,
  journalTotal: 2048 * MiB,   // of all processes together
  freeDisk: 10 * 1024 * MiB,  // with less no run, agent or service begins, and no file comes in
  put: 8 * 1024 * MiB,        // one file
  hardAfterMs: 3_000,         // from a soft end to a hard one
  familyMs: 5_000,            // how often the machine writes down which processes belong to one it started
  diskMs: 2_000,              // how often it tries again to write on a full disk
  lifeSignMs: 30_000,
  goneAfterMs: 90_000,
  retryFirstMs: 1_000,
  retryMaxMs: 30_000,
  asleepMs: 10_000,
  stoppedMs: 30_000,
  reportMs: 15 * 60_000,      // how often the machine asks `session` while its channel stands
  measureMs: 5 * 60_000,      // how often it measures what it can
});

/** What a machine can report about itself. A name the server does not know is passed over. */
export const CAPABILITIES = Object.freeze(["terminal", "docker", "ios-build", "browser", "confirm", "notify", "awake", "hardware-key"]);

/** Programs by name. Anything else is an absolute path below the folder for copies. */
export const PROGRAMS = Object.freeze(["claude", "codex", "node", "git", "docker", "shell", "sh", "lsp", "playwright-mcp"]);

// What a process is for decides what becomes of it.
//   lost     the connection goes: "runs" on, or "ends"
//   restart  a new server finds it in hello: "adopt" (start with its key) or "end"
//   journal  bytes kept per stream; full: "pause" the process until the server forgets, or "drop" the oldest
//   acked    true: what is acknowledged is forgotten at once (nobody replays it)
//   held     true: what it writes is kept in memory only and never on the disk of the machine, so it is gone with the service. "secret": a program that
//            prints values of a project, such as the resolved model of Compose
// "mcp" with a `runId` finds in its environment where the programs of that run on this machine reach it: CBASE_ENDPOINT, an address for `net`
// that only this user can open. Every process "mcp" of the run gets the same one, also that of the next server run.
const kept = (lost, restart, journal, full, acked = false, held = false) => Object.freeze({ lost, restart, journal, full, acked, held });
export const PURPOSES = Object.freeze({
  run: kept("runs", "adopt", 256 * MiB, "pause"),
  agent: kept("runs", "end", 256 * MiB, "pause"),
  mcp: kept("runs", "end", 256 * MiB, "pause", true),
  tool: kept("runs", "end", 256 * MiB, "pause"),
  terminal: kept("runs", "end", MiB, "drop"),
  service: kept("runs", "adopt", 10 * MiB, "drop"),
  lsp: kept("ends", "end", 8 * MiB, "pause", true),
  git: kept("runs", "end", 256 * MiB, "pause", true),
  secret: kept("runs", "end", 16 * MiB, "pause", true, true),
  file: kept("runs", "end", 256 * MiB, "pause", true),
});

/** Error codes of `refused` and `result`. */
export const ERRORS = Object.freeze(["START_TOO_LONG", "START_BAD", "START_FAILED", "PROGRAM_UNKNOWN", "PROGRAM_MISSING", "CWD_MISSING", "TEXT_MISSING",
  "TOO_MANY", "DISK_FULL", "NOT_ALLOWED", "OP_UNKNOWN", "OP_BAD", "PATH_FORBIDDEN", "NOT_FOUND", "CHECKSUM", "FAILED"]);

/** The kinds of a data frame. `file` carries a transfer, in either direction. */
export const KINDS = Object.freeze({ in: 1, out: 2, err: 3, file: 4 });
const KIND_NAMES = Object.freeze({ 1: "in", 2: "out", 3: "err", 4: "file" });

/** The peer broke the protocol: the connection is closed with this code. No process ends for it. */
export const BROKEN = 1002;
export class ProtocolError extends Error {
  constructor(message) { super(message); this.name = "ProtocolError"; this.closeCode = BROKEN; }
}
const broken = (message) => { throw new ProtocolError(message); };

// ── Positions ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const posText = (n) => (Number.isSafeInteger(n) && n >= 0 ? String(n) : broken(`not a position: ${n}`));
export function posNumber(text) {
  const n = typeof text === "string" && /^(0|[1-9]\d{0,15})$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(n) ? n : broken(`not a position: ${String(text).slice(0, 40)}`);
}

/** The new part of `bytes` that begin at `off` when `have` bytes are here already: known bytes fall away, a gap breaks. */
export function fresh(have, off, bytes) {
  if (off > have) broken(`gap: ${have} here, next frame at ${off}`);
  return bytes.subarray(Math.min(have - off, bytes.length));
}

/** An acknowledgement: never beyond what was sent, an older one changes nothing. */
export const acknowledged = (sent, acked, off) => (off > sent ? broken(`acknowledged ${off}, sent ${sent}`) : Math.max(acked, off));

// ── Data frames ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const HEAD = 13;

/** → Uint8Array */
export function encodeData(kind, ch, off, bytes) {
  if (!KINDS[kind]) broken(`unknown kind of data: ${kind}`);
  if (!isChannel(ch)) broken(`not a channel: ${ch}`);
  if (bytes.length > LIMITS.data) broken(`data frame of ${bytes.length} bytes`);
  const frame = new Uint8Array(HEAD + bytes.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, KINDS[kind]);
  view.setUint32(1, ch);
  view.setBigUint64(5, BigInt(posNumber(posText(off))));
  frame.set(bytes, HEAD);
  return frame;
}

/** → { kind, ch, off, bytes }; `bytes` shares the memory of `frame`. */
export function decodeData(frame) {
  if (frame.length < HEAD) broken("data frame without a head");
  if (frame.length - HEAD > LIMITS.data) broken(`data frame of ${frame.length - HEAD} bytes`);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const kind = KIND_NAMES[view.getUint8(0)] || broken(`unknown kind of data: ${view.getUint8(0)}`);
  const off = view.getBigUint64(5);
  if (off > BigInt(Number.MAX_SAFE_INTEGER)) broken("position too large");
  return { kind, ch: view.getUint32(1), off: Number(off), bytes: frame.subarray(HEAD) };
}

// ── Control frames ───────────────────────────────────────────────────────────────────────────────────────────────────────
const isChannel = (x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff;
const text = (x) => typeof x === "string";
const name = (x) => typeof x === "string" && x.length > 0;
const flag = (x) => typeof x === "boolean";
const count = (x) => Number.isInteger(x) && x > 0;
const record = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const position = (x) => typeof x === "string" && /^(0|[1-9]\d{0,15})$/.test(x) && Number.isSafeInteger(Number(x));
const digest = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const orNull = (is) => (x) => x === null || is(x);
const one = (...values) => (x) => values.includes(x);
const maybe = (is) => (x) => x === undefined || is(x);
const listOf = (is) => (x) => Array.isArray(x) && x.every(is);
const shape = (fields) => (x) => record(x) && Object.entries(fields).every(([k, is]) => is(x[k]));

const failure = shape({ code: name, text });
const ending = shape({ code: orNull(Number.isInteger), ended: one("self", "stopped", "deadline", "lost") });
const about = maybe(shape({
  name: text, maxChats: count, update: orNull(name),
  grants: listOf(shape({ grant: name, kind: one("workspace", "project"), ref: name, name: text, confirmed: flag })),
}));
const FRAMES = {
  machine: {
    hello: shape({
      v: count, version: text, platform: shape({ os: text, arch: text, name: text }), paths: one("posix", "win32"), can: listOf(text),
      roots: shape({ copies: name, chats: name, tmp: name }), confirmed: listOf(text), checks: record, boot: orNull(name),
      procs: listOf(shape({ ch: isChannel, key: name, purpose: name, in: position, out: position, err: position, state: one("running", "ended", "unknown"), exit: orNull(ending) })),
      machine: about,
    }),
    can: shape({ can: listOf(text), checks: record, machine: about }),
    started: shape({ ch: isChannel, again: flag, in: position, out: position, err: position }),
    refused: shape({ ch: isChannel, error: failure }),
    exit: (x) => isChannel(x.ch) && ending(x),
    ack: shape({ ch: isChannel, s: one("in", "file"), off: position }),
    paused: shape({ ch: isChannel, reason: one("journal", "disk") }),
    skipped: shape({ ch: isChannel, s: one("out", "err"), to: position }),
    result: (x) => name(x.id) && (x.ok === true ? record(x.body) : x.ok === false && failure(x.error)),
  },
  server: {
    welcome: shape({ boot: name, resume: listOf(shape({ ch: isChannel, out: position, err: position })), end: listOf(isChannel), turns: maybe(listOf(name)) }),
    start: shape({
      ch: isChannel, key: name, chatId: orNull(name), runId: orNull(name), projectId: orNull(name), workspaceId: name, purpose: (x) => Object.hasOwn(PURPOSES, x),
      program: name, args: listOf((x) => text(x) || shape({ text: digest })(x)), cwd: name, env: (x) => record(x) && Object.values(x).every(text),
      pty: orNull(shape({ cols: count, rows: count })), deadlineMs: orNull(count), low: flag, out: position, err: position,
    }),
    eof: shape({ ch: isChannel, off: position }),
    stop: shape({ ch: isChannel, how: one("soft", "hard") }),
    resize: shape({ ch: isChannel, cols: count, rows: count }),
    ack: shape({ ch: isChannel, s: one("out", "err", "file"), off: position }),
    forget: shape({ ch: isChannel, out: position, err: position }),
    op: shape({ id: name, op: name, args: record }),
    turn: shape({ id: name, on: flag }),
  },
};

const bytesOf = (s) => new TextEncoder().encode(s).length;

/** The text of a control frame sent by `side` ("machine" | "server"). Throws on what the other side would refuse. */
export function writeControl(side, frame) {
  const is = FRAMES[side][frame?.t];
  if (!is || !is(frame)) broken(`bad frame from the ${side}: ${String(frame?.t)}`);
  const s = JSON.stringify(frame);
  return bytesOf(s) > LIMITS.control ? broken(`control frame of ${bytesOf(s)} bytes`) : s;
}

/** A control frame sent by `side`, or null for a kind this version does not know (a newer peer): passed over, not an error. */
export function readControl(side, s) {
  if (bytesOf(s) > LIMITS.control) broken(`control frame of ${bytesOf(s)} bytes`);
  let frame;
  try { frame = JSON.parse(s); } catch { broken("control frame is not JSON"); }
  if (!record(frame) || !name(frame.t)) broken("control frame without a kind");
  if (!Object.hasOwn(FRAMES[side], frame.t)) return null;
  return FRAMES[side][frame.t](frame) ? frame : broken(`bad frame from the ${side}: ${frame.t}`);
}

/** `args` and `env` of a start in bytes, as they count against LIMITS.start. */
export const startSize = (args, env) => bytesOf(JSON.stringify([args, env]));

// ── Operations ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// op → its args. The bodies: put { path } · get { size, sha256 } · text {} · place { root, caseSensitive:true|false|null, main? } ·
// session { path } · remove { left:[{ kind:"process"|"volumes"|"folder", name }] }, only "volumes": the folder is in the trash · ports { listeners:[{ port, address, program, own? }] } ·
// checks { checks } · setup { installed }.
// `session` lays down the session file of a CLI where it looks for it, or, with `rel`, a file that belongs to it (Claude's tool-results).
// `remove`: the folder of a copy goes to the trash; `mirrors`: with the last copy of a project what was kept of its repositories for the next one, by its name.
// `ports`: who listens on these; with the `key` of a process also everything it and its family listen on, and `own` says which those are.
// `setup` installs what the service brings its own list for; it goes on when the connection breaks, `checks` tells the outcome. Asked again while it
// runs it is the same one. With `cancel` it ends one that runs, whose question is then answered CANCELLED.
// A transfer runs in data frames of the kind "file" on `transfer`, from position 0 (get: from `from`), under the same window.
const size = (x) => Number.isSafeInteger(x) && x >= 0;
export const OPS = Object.freeze({
  put: shape({ in: one("copies", "chats"), rel: name, private: flag, executable: flag, size, sha256: digest, transfer: isChannel }),
  get: shape({ path: name, transfer: isChannel, from: position }),
  text: shape({ sha256: digest, size, transfer: isChannel }),
  place: (x) => (name(x.copyId) && x.folder === undefined) || (name(x.folder) && x.copyId === undefined),
  session: shape({ provider: one("claude", "codex"), sid: name, cwd: name, rel: maybe(name), size, sha256: digest, transfer: isChannel }),
  remove: shape({ copyId: name, mirrors: maybe(listOf((x) => typeof x === "string" && /^[0-9a-f]{20}$/.test(x))) }),
  ports: shape({ ports: listOf(count), key: maybe(name) }),
  checks: shape({ project: maybe(shape({ programs: listOf(name), images: listOf(name) })) }),
  setup: shape({ what: one("claude", "codex", "lsp"), cancel: maybe(flag) }),
});

/** Is this a relative name that stays below its root on every system? Always "/", never "..", ".", "\", a drive or a control character. */
export const isRelative = (rel) => typeof rel === "string" && rel.length > 0 && !/[\\\u0000-\u001f]/.test(rel) && !/^[A-Za-z]:/.test(rel)
  && rel.split("/").every((part) => part !== "" && part !== "." && part !== "..");

// ── Versions, waiting, sessions ──────────────────────────────────────────────────────────────────────────────────────────

/** The server speaks its version and the one before it: "same" | "previous" | null (not at all). */
export const versionOf = (v, mine = VERSION) => (v === mine ? "same" : v === mine - 1 && v > 0 ? "previous" : null);
/** With the previous version everything goes on, only a new run waits for the update. */
export const mayStart = (v, purpose, mine = VERSION) => versionOf(v, mine) === "same" || (versionOf(v, mine) === "previous" && purpose !== "run");

/** How long the machine waits before its attempt number `attempt` (from 0) since the last welcome. */
export const retryDelay = (attempt, { first = LIMITS.retryFirstMs, max = LIMITS.retryMaxMs } = {}) => Math.min(max, first * 2 ** Math.min(attempt, 30));

/**
 * What the machine does with an answer of `session`, or with none at all (`null`: no network, any HTTP error, no JSON, another id).
 * → { processes:"keep"|"end", channel:"open"|"closed", key:"keep"|"delete", waitMs }
 * Only `stopped` and `removed` end anything; `unknown` may be an empty database or a wrong server and ends nothing.
 */
export function sessionMeans(answer, { id, attempt = 0 } = {}) {
  const later = { processes: "keep", channel: "closed", key: "keep", waitMs: retryDelay(attempt) };
  if (!record(answer) || answer.id !== id) return later;
  if (answer.state === "ok") return answer.ready === false ? { ...later, waitMs: LIMITS.asleepMs } : { ...later, channel: "open", waitMs: 0 };
  if (answer.state === "stopped") return { ...later, processes: "end", waitMs: LIMITS.stoppedMs };
  if (answer.state === "removed") return { ...later, processes: "end", key: "delete" };
  if (answer.state === "unknown") return { ...later, waitMs: LIMITS.retryMaxMs };
  return later;
}

/** The channel ended or never opened. Whatever the close code or the HTTP status says: later again, every process stays. */
export const afterChannel = (_how, { attempt = 0 } = {}) => ({ processes: "keep", waitMs: retryDelay(attempt) });
