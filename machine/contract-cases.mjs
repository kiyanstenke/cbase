// The contract of a connected machine as cases, no test itself. The cases play the server on a real WebSocket and are run against
// both sides that claim to be a machine:
//   machine/test/contract.test.mjs             the service as a program, with the platform of the computer the test runs on
//                                              (macOS on a developer's Mac, Linux in the CI)
//   server/backend/test/machine-protocol.test.js   the fake machine of the backend tests (machine-harness.mjs)
// so the fake cannot drift away from the service.
//
// A case is { name, run(w), limits? }. `w` is a World: one machine, the server it talks to, a place where processes report that they
// live. Cases wait for events and never for a time: what never comes hangs and the gate names the file. No case looks at a process
// number: a process lives as long as its connection to `w.watch()` stands.
//
// CHANNEL_CASES need a machine, MEANING_CASES only the protocol module (either copy).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { LIMITS, decodeData, encodeData, posNumber, posText, readControl, writeControl } from "./protocol.js";

// ── The server's side ────────────────────────────────────────────────────────────────────────────────────────────────────

/** One promise per question, asked again after every event. */
export class Events {
  #asked = new Set();
  tell() { for (const q of [...this.#asked]) { try { const v = q.check(); if (v) { this.#asked.delete(q); q.resolve(v); } } catch (e) { this.#asked.delete(q); q.reject(e); } } }
  until(check) { return new Promise((resolve, reject) => { this.#asked.add({ check, resolve, reject }); this.tell(); }); }
}

/** One connection of the machine. Output is collected per channel and acknowledged at once, unless `quiet` is set. */
export class Link {
  constructor(world, ws) {
    Object.assign(this, { world, ws, frames: [], reports: [], streams: new Map(), quiet: false, code: null, hello: null, failure: null });
    ws.binaryType = "nodebuffer";
    ws.on("message", (raw, binary) => {
      try { if (binary) this.#data(decodeData(raw)); else this.#control(raw.toString("utf8")); } catch (e) { this.failure ??= e; }
      world.events.tell();
    });
    ws.on("close", (code) => { this.code = code; world.events.tell(); });
    ws.on("error", () => {});
  }
  #control(s) {
    const f = readControl("machine", s);
    assert.ok(f, `the machine sent a kind of frame the contract does not know: ${s.slice(0, 200)}`);
    this.world.everyFrame.push(f);
    if (f.t === "hello") { this.hello = f; return; }
    if (f.t === "can") { this.reports.push(f); return; } // comes when it comes
    if (f.t === "started") for (const k of ["out", "err"]) this.stream(f.ch, k).have = this.stream(f.ch, k).from = posNumber(f[k]);
    if (f.t === "skipped") Object.assign(this.stream(f.ch, f.s), { have: posNumber(f.to), from: posNumber(f.to), chunks: [] });
    this.frames.push(f);
  }
  #data({ kind, ch, off, bytes }) {
    const s = this.stream(ch, kind);
    assert.equal(off, s.have, `channel ${ch} ${kind}: neither gap nor repetition on one connection`);
    s.chunks.push(Buffer.from(bytes));
    s.have += bytes.length;
    if (!this.quiet) this.send({ t: "ack", ch, s: kind, off: posText(s.have) });
  }
  stream(ch, kind) {
    const k = `${ch}:${kind}`;
    if (!this.streams.has(k)) this.streams.set(k, { from: 0, have: 0, chunks: [] });
    return this.streams.get(k);
  }
  bytes(ch, kind = "out") { return Buffer.concat(this.stream(ch, kind).chunks); }
  text(ch, kind = "out") { return this.bytes(ch, kind).toString("utf8"); }

  send(frame) { this.raw(writeControl("server", frame)); }
  raw(s) { if (this.ws.readyState === 1) this.ws.send(s); }
  /** Bytes in frames of the largest size; `off` = the position of the first one. */
  data(kind, ch, off, bytes) {
    const all = Buffer.from(bytes);
    for (let at = 0; at < all.length || at === 0; at += LIMITS.data) this.raw(encodeData(kind, ch, off + at, all.subarray(at, at + LIMITS.data)));
  }
  until(check) {
    return this.world.events.until(() => { if (this.failure) throw this.failure; return check(this); });
  }
  frame(t, more = () => true) { return this.until(() => this.frames.find((f) => f.t === t && more(f))); }
  /** The frame `t` of a channel. The other answer to a start fails at once instead of being waited out. */
  of(t, ch) {
    return this.until(() => {
      const mine = this.frames.filter((f) => f.ch === ch);
      const found = mine.find((f) => f.t === t);
      const other = !found && mine.find((f) => (t === "refused" ? f.t === "started" : (t === "started" || t === "exit") && f.t === "refused"));
      if (other) assert.fail(`waiting for "${t}" on channel ${ch}, there came ${JSON.stringify(other)}`);
      return found;
    });
  }
  result(id) { return this.frame("result", (f) => f.id === id); }
  closed() { return this.world.events.until(() => this.code !== null && [this.code]).then(([code]) => code); }

  welcome({ boot = "boot-1", resume = [], end = [], turns } = {}) { this.send({ t: "welcome", boot, resume, end, turns }); return this; }
  start(more) {
    this.send({
      t: "start", ch: 1, key: `key-${more.ch ?? 1}`, chatId: "chat", runId: "run", projectId: null, workspaceId: "ws", purpose: "run", program: "node", args: [],
      cwd: this.world.under("copies"), env: {}, pty: null, deadlineMs: null, low: false, out: "0", err: "0", ...more,
    });
    return this;
  }
  node(ch, js, more = {}) { return this.start({ ch, args: ["-e", js], ...more }); }
  async op(id, op, args) { this.send({ t: "op", id, op, args }); return this.result(id); }
}

/** A place where processes report that they live: they call with a name, and the connection stands as long as they do. */
export async function watchProcesses(events) {
  const alive = new Map(), seen = new Set();
  const server = net.createServer((s) => {
    let name = "";
    s.on("error", () => {});
    s.on("data", (d) => { if (name) return; name = String(d).trim(); alive.set(name, s); seen.add(name); events.tell(); });
    s.on("close", () => { alive.delete(name); events.tell(); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return {
    alive,
    /** Source text: this process is there under `name`, and stays until it is ended. */
    here: (name) => `require("node:net").connect(${port}, "127.0.0.1", function () { this.write(${JSON.stringify(`${name}\n`)}); }).on("error", () => {});`,
    came: (name) => events.until(() => seen.has(name)),
    gone: (name) => events.until(() => seen.has(name) && !alive.has(name)),
    /** Let it go: what only waits here ends by itself. */
    release: (name) => alive.get(name).destroy(),
    close: () => server.close(),
  };
}

class World {
  events = new Events();
  everyFrame = [];
  links = [];
  #taken = 0;
  #refuse = null;
  #open = [];

  static async open({ WebSocketServer, startMachine, limits = {} }) {
    const w = new World();
    w.server = http.createServer();
    const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: LIMITS.control });
    w.server.on("upgrade", (req, socket, head) => {
      socket.on("error", () => {});
      if (w.#refuse) { w.refused.push(w.#refuse); socket.end(`HTTP/1.1 ${w.#refuse} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`); w.events.tell(); return; }
      sockets.handleUpgrade(req, socket, head, (ws) => { w.links.push(new Link(w, ws)); w.events.tell(); });
    });
    await new Promise((r) => w.server.listen(0, "127.0.0.1", r));
    w.refused = [];
    w.machine = await startMachine({ url: `ws://127.0.0.1:${w.server.address().port}/channel`, limits: { retryFirstMs: 20, freeDisk: 0, ...limits } });
    return w;
  }
  /** Answer the next upgrades with this HTTP status; null: take them again. */
  refuseWith(status) { this.#refuse = status; }

  /** The next connection, once it has said hello. */
  async hello() {
    const link = await this.events.until(() => this.links[this.#taken]);
    this.#taken++;
    await link.until(() => link.hello);
    return link;
  }
  async link(more) { return (await this.hello()).welcome(more); }

  /** The machine's own text for a name below one of its roots. */
  under(root, rel = "") {
    const { roots, paths } = this.links[0].hello;
    return rel ? [roots[root], ...rel.split("/")].join(paths === "win32" ? "\\" : "/") : roots[root];
  }
  /** Where this computer keeps what the machine calls `p`. */
  local(p) { return this.machine.local ? this.machine.local(p) : p; }

  /** The files in the folder of the service that have this text in them. */
  holding(text) {
    const root = path.dirname(this.local(this.under("chats"))); // <service>/chats
    return fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).filter((f) => { try { return fs.readFileSync(f, "latin1").includes(text); } catch { return false; } });
  }

  async watch() {
    const w = await watchProcesses(this.events);
    this.#open.push(w.close);
    return w;
  }
  async close() {
    try { await this.machine.close(); } finally {
      for (const l of this.links) l.ws.terminate();
      for (const c of this.#open) c();
      this.server.closeAllConnections();
      await new Promise((r) => this.server.close(r));
    }
  }
}

/**
 * Runs one case. `startMachine({ url, limits })` → { close(), local?(p),
 *   crash({ between, limits }): the service dies hard and is started again, after `between()`, with other limits
 *   restart(): the same in order · second(): another service on the same folder → its exit code
 *   noted(ch, n = 0): the service wrote down the start time of the process and `n` it started · fullDisk(on) }
 */
export async function runCase(c, { WebSocketServer, startMachine }) {
  const w = await World.open({ WebSocketServer, startMachine, limits: c.limits });
  try {
    await c.run(w);
    const failed = w.links.find((l) => l.failure);
    if (failed) throw failed.failure;
    nothingOfTheSystem(w.everyFrame);
  } finally { await w.close(); }
}

// After every case: no frame carried a process number, a signal or a file mode under any name.
function nothingOfTheSystem(frames) {
  const look = (x) => {
    if (!x || typeof x !== "object") return;
    for (const [k, v] of Object.entries(x)) { assert.doesNotMatch(k, /^(pid|ppid|pgid|signal|signalCode|mode|uid|gid)$/i, `a frame carries "${k}"`); look(v); }
  };
  frames.forEach(look);
  assert.ok(!/"SIG[A-Z]+"/.test(JSON.stringify(frames)), "a frame names a signal");
}

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const ENDLESS = "setInterval(() => {}, 1e6);";
const SELF = { code: 0, ended: "self" };
const how = ({ code, ended }) => ({ code, ended });
const put = (l, id, transfer, content, more = {}) => {
  const p = l.op(id, "put", { in: "copies", rel: "a/file.bin", private: false, executable: false, size: content.length, sha256: sha(content), transfer, ...more });
  if (content.length) l.data("file", transfer, 0, content);
  return p;
};

// ── The cases ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const CHANNEL_CASES = [
  {
    name: "hello comes first and alone, and names what the server needs to know",
    async run(w) {
      const l = await w.hello();
      assert.equal(l.hello.boot, null, "no server spoken to yet");
      assert.deepEqual(l.hello.procs, []);
      for (const r of ["copies", "chats", "tmp"]) assert.ok(l.hello.paths === "win32" ? path.win32.isAbsolute(l.hello.roots[r]) : path.posix.isAbsolute(l.hello.roots[r]), `${r} is absolute`);
      l.node(1, ENDLESS); // before welcome: a broken server
      assert.equal(await l.closed(), 1002);
      const again = await w.link({ boot: "boot-7" });
      await again.node(1, "").of("exit", 1);
      again.ws.close();
      assert.equal((await w.hello()).hello.boot, "boot-7", "the next hello names the server spoken to last");
    },
  },
  {
    name: "start, output of both streams byte for byte, then the end",
    async run(w) {
      const l = await w.link();
      l.node(1, `const b = Buffer.alloc(300000, 0); for (let i = 0; i < b.length; i++) b[i] = i % 251; process.stdout.write(b); process.stderr.write("on the other stream \\u00e9\\n"); process.exitCode = 7;`);
      const end = await l.of("exit", 1);
      assert.deepEqual(how(end), { code: 7, ended: "self" });
      assert.deepEqual(l.frames.filter((f) => f.t === "started"), [{ t: "started", ch: 1, again: false, in: "0", out: "0", err: "0" }]);
      const expected = Buffer.alloc(300000);
      for (let i = 0; i < expected.length; i++) expected[i] = i % 251;
      assert.ok(l.bytes(1).equals(expected), "everything there before the end is told");
      assert.equal(l.text(1, "err"), "on the other stream \u00e9\n");
      assert.equal(l.frames.at(-1), end);
    },
  },
  {
    name: "stdin until eof, line endings and zero bytes unchanged; an eof beyond what came breaks",
    async run(w) {
      const l = await w.link();
      const input = Buffer.concat([Buffer.from("a\r\nb\n\0\u00e9"), crypto.randomBytes(400_000)]);
      l.node(1, "process.stdin.pipe(process.stdout)");
      l.data("in", 1, 0, input);
      l.send({ t: "eof", ch: 1, off: posText(input.length) });
      assert.deepEqual(how(await l.of("exit", 1)), SELF);
      assert.ok(l.bytes(1).equals(input));
      await l.frame("ack", (f) => f.ch === 1 && f.s === "in" && f.off === posText(input.length));
      l.node(2, ENDLESS);
      await l.of("started", 2);
      l.send({ t: "eof", ch: 2, off: "5" });
      assert.equal(await l.closed(), 1002);
    },
  },
  {
    name: "stdin twice is taken once, also when it overlaps",
    async run(w) {
      const l = await w.link();
      l.node(1, "process.stdin.pipe(process.stdout)");
      l.data("in", 1, 0, "abc");
      l.data("in", 1, 0, "abc");
      l.data("in", 1, 1, "bcdef");
      l.send({ t: "eof", ch: 1, off: "6" });
      await l.of("exit", 1);
      assert.equal(l.text(1), "abcdef");
    },
  },
  {
    name: "a gap closes the connection with 1002, and the process goes on",
    async run(w) {
      const l = await w.link();
      l.node(1, "process.stdin.pipe(process.stdout)");
      l.data("in", 1, 0, "abc");
      await l.until(() => l.text(1) === "abc");
      l.data("in", 1, 4, "e");
      assert.equal(await l.closed(), 1002);
      const next = await w.hello();
      assert.deepEqual(next.hello.procs.map(({ in: i, out, state }) => ({ i, out, state })), [{ i: "3", out: "3", state: "running" }]);
      next.stream(1, "out").have = 3;
      next.welcome({ resume: [{ ch: 1, out: "3", err: "0" }] });
      next.data("in", 1, 3, "def");
      next.send({ t: "eof", ch: 1, off: "6" });
      await next.of("exit", 1);
      assert.equal(next.text(1), "def");
    },
  },
  {
    name: "broken frames close the connection, an unknown kind of frame is passed over",
    async run(w) {
      const watch = await w.watch();
      let l = await w.link();
      l.node(1, watch.here("one"));
      await watch.came("one");
      const bad = [
        "no JSON", "[]", JSON.stringify({ t: "stop", ch: 1, how: "SIGTERM" }), JSON.stringify({ t: "stop", ch: 1 }), JSON.stringify({ t: "ack", ch: 1, s: "out", off: 5 }),
        JSON.stringify({ t: "ack", ch: 1, s: "out", off: "99999" }), JSON.stringify({ t: "welcome", boot: "again", resume: [], end: [] }),
        encodeData("out", 1, 0, Buffer.from("x")), Buffer.from([9]), Buffer.concat([encodeData("in", 1, 0, Buffer.alloc(LIMITS.data)), Buffer.alloc(1)]),
      ];
      for (const b of bad) {
        l.raw(JSON.stringify({ t: "something-newer", ch: 1 }));
        l.raw(b);
        assert.equal(await l.closed(), 1002, `closed after ${Buffer.isBuffer(b) || b instanceof Uint8Array ? "a data frame" : b}`);
        l = await w.link({ resume: [{ ch: 1, out: "0", err: "0" }] });
      }
      l.raw("x".repeat(LIMITS.control + 1));
      await l.closed(); // the bytes still on their way may swallow the code
      assert.ok(watch.alive.has("one"), "no broken frame ended the process");
    },
  },
  {
    name: "at most the window goes out unacknowledged; an acknowledgement lets the rest follow",
    async run(w) {
      const l = await w.hello();
      l.quiet = true;
      l.welcome();
      const size = LIMITS.window + 700_000;
      l.node(1, `process.stdout.write(Buffer.alloc(${size}, 120))`);
      await l.until(() => l.stream(1, "out").have >= LIMITS.window);
      // Another process answers in between: what could have followed on the first channel would be here by now.
      l.node(2, "console.log(1)");
      await l.of("exit", 2);
      assert.equal(l.stream(1, "out").have, LIMITS.window);
      l.quiet = false;
      l.send({ t: "ack", ch: 1, s: "out", off: posText(LIMITS.window) });
      await l.of("exit", 1);
      assert.equal(l.stream(1, "out").have, size);
    },
  },
  {
    name: "more stdin than the window allows closes the connection",
    async run(w) {
      const l = await w.link();
      l.node(1, ENDLESS); // never reads
      await l.of("started", 1);
      l.data("in", 1, 0, Buffer.alloc(LIMITS.window + 2 * LIMITS.data));
      assert.equal(await l.closed(), 1002);
    },
  },
  {
    name: "a soft end lets the process finish and takes everything it started with it",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      const grandchild = `${watch.here("detached")}`;
      l.node(1, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { detached: true, stdio: "ignore" });
        process.on("SIGTERM", () => { console.log("finished cleanly"); process.exit(0); }); ${watch.here("parent")}`);
      await watch.came("parent"); await watch.came("detached");
      l.send({ t: "stop", ch: 1, how: "soft" });
      const end = await l.of("exit", 1);
      assert.equal(end.ended, "stopped");
      assert.equal(l.text(1), "finished cleanly\n", "soft is not hard");
      await watch.gone("parent"); await watch.gone("detached");
    },
  },
  {
    name: "what ignores the soft end is ended hard by the machine itself, without a connection",
    limits: { hardAfterMs: 300 },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      const stubborn = (name) => `process.on("SIGTERM", () => {}); ${watch.here(name)}`;
      l.node(1, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(stubborn("grandchild"))}], { stdio: "inherit" }); ${stubborn("parent")}`);
      await watch.came("parent"); await watch.came("grandchild");
      w.refuseWith(503);
      l.send({ t: "stop", ch: 1, how: "soft" });
      l.ws.close();
      await watch.gone("parent"); await watch.gone("grandchild");
      w.refuseWith(null);
      const next = await w.link({ resume: [{ ch: 1, out: "0", err: "0" }] });
      assert.equal((await next.of("exit", 1)).ended, "stopped");
    },
  },
  {
    name: "a hard end asks nobody",
    async run(w) {
      const l = await w.link();
      l.node(1, `process.on("SIGTERM", () => console.log("asked")); console.log("ready"); ${ENDLESS}`);
      await l.until(() => l.text(1) === "ready\n");
      l.send({ t: "stop", ch: 1, how: "hard" });
      assert.deepEqual(how(await l.of("exit", 1)), { code: null, ended: "stopped" });
      assert.equal(l.text(1), "ready\n");
    },
  },
  {
    name: "a deadline is the machine's clock and has a name of its own",
    async run(w) {
      const l = await w.link();
      l.node(1, ENDLESS, { deadlineMs: 50 });
      assert.equal((await l.of("exit", 1)).ended, "deadline");
    },
  },
  {
    name: "a terminal: its size, a new size, Ctrl-C as a byte",
    async run(w) {
      const l = await w.link();
      const js = `const say = () => console.log("size " + process.stdout.columns + "x" + process.stdout.rows); say(); process.stdout.on("resize", say);
        process.on("SIGINT", () => { console.log("interrupted"); process.exit(3); }); ${ENDLESS}`;
      l.node(1, js, { purpose: "terminal", pty: { cols: 91, rows: 27 } });
      await l.of("started", 1); // a refusal fails here, instead of a wait for text that never comes
      await l.until(() => l.text(1).includes("size 91x27"));
      l.send({ t: "resize", ch: 1, cols: 60, rows: 12 });
      await l.until(() => l.text(1).includes("size 60x12"));
      l.data("in", 1, 0, "\u0003");
      assert.deepEqual(how(await l.of("exit", 1)), { code: 3, ended: "self" });
      assert.match(l.text(1), /interrupted/);
    },
  },
  {
    name: "a program text beyond every command line runs from its place, with the same argv",
    async run(w) {
      const l = await w.link();
      const program = `/* ${"x".repeat(60_000)} */ const os = require("node:os"); process.stdout.write(JSON.stringify([process.argv.slice(1), typeof os.EOL]));`;
      const text = sha(program);
      l.start({ ch: 1, args: ["-e", { text }, "--", "a b", "\u00e9"] });
      assert.equal((await l.of("refused", 1)).error.code, "TEXT_MISSING");
      const stored = l.op("t1", "text", { sha256: text, size: Buffer.byteLength(program), transfer: 50 });
      l.data("file", 50, 0, program);
      assert.deepEqual((await stored).body, {});
      l.start({ ch: 1, key: "second", args: ["-e", { text }, "--", "a b", "\u00e9"] });
      await l.frame("exit", (f) => f.ch === 1);
      assert.deepEqual(JSON.parse(l.text(1)), [["a b", "\u00e9"], "string"]);
      assert.equal((await l.op("t2", "text", { sha256: text, size: Buffer.byteLength(program), transfer: 51 })).ok, true, "known already: answered without its bytes");
    },
  },
  {
    name: "a start that cannot be is refused by name, nothing runs, and the channel is free again",
    async run(w) {
      const l = await w.link();
      const refused = async (ch, more, code) => { l.start({ ch, args: ["-e", ""], ...more }); assert.equal((await l.of("refused", ch)).error.code, code); };
      await refused(1, { args: ["-e", `//${"x".repeat(LIMITS.start)}`] }, "START_TOO_LONG");
      await refused(2, { env: { BIG: "x".repeat(LIMITS.start) } }, "START_TOO_LONG");
      await refused(3, { program: "rm" }, "PROGRAM_UNKNOWN");
      await refused(4, { program: w.under("chats", "tool") }, "PROGRAM_UNKNOWN");
      await refused(5, { program: w.under("copies", "no-such-tool") }, "PROGRAM_MISSING");
      await refused(6, { cwd: w.under("copies", "no-such-folder") }, "CWD_MISSING");
      await refused(7, { program: "shell", args: [{ text: sha("") }] }, "START_BAD");
      await refused(9, { args: ["-e", "a\0b"] }, "START_FAILED");
      await refused(10, { key: "k".repeat(LIMITS.control >> 1) }, "START_BAD"); // it would stand in every hello, which is one frame
      l.node(1, "console.log('now')");
      await l.frame("exit", (f) => f.ch === 1);
      assert.equal(l.text(1), "now\n");
      l.node(8, ENDLESS);
      await l.of("started", 8);
      l.node(8, "", { key: "another" });
      assert.equal((await l.frame("refused", (f) => f.ch === 8)).error.code, "START_BAD", "a number in use is not given away");
      l.ws.close();
      assert.deepEqual((await w.hello()).hello.procs.map((p) => p.key), ["key-1", "key-8"]);
    },
  },
  {
    name: "no more processes than allowed; one the server forgets makes room",
    limits: { processes: 2 },
    async run(w) {
      const l = await w.link();
      l.node(1, "").node(2, ENDLESS);
      await l.of("exit", 1); await l.of("started", 2);
      l.node(3, "");
      assert.equal((await l.of("refused", 3)).error.code, "TOO_MANY");
      l.send({ t: "forget", ch: 1, out: "0", err: "0" });
      await l.node(4, "").of("exit", 4);
    },
  },
  {
    name: "the environment: names without regard to case, and the machine's own values stay its own",
    async run(w) {
      const l = await w.link();
      l.node(1, "console.log(JSON.stringify(process.env))", { env: { Cbase_Contract: "one", CBASE_CONTRACT: "two", Path: "nowhere", TMPDIR: "nowhere", term: "nowhere", EMPTY: "", Codex_Home: "nowhere" } });
      await l.of("exit", 1);
      const env = JSON.parse(l.text(1));
      const named = (n) => Object.entries(env).filter(([k]) => k.toUpperCase() === n).map(([, v]) => v);
      assert.deepEqual(named("CBASE_CONTRACT"), ["two"]);
      assert.deepEqual(named("EMPTY"), [""]);
      for (const n of ["PATH", "TMPDIR", "TERM", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) { assert.equal(named(n).length, 1, n); assert.notEqual(named(n)[0], "nowhere", n); }
      assert.deepEqual(Object.keys(env).filter((k) => /^(ANTHROPIC|CLAUDE|OPENAI|CODEX)_/i.test(k)).sort(), ["CLAUDE_CONFIG_DIR", "CODEX_HOME"], "the person's own access never reaches an agent");
      assert.deepEqual([...named("PWD"), ...named("OLDPWD")], [], "the folder of the login shell is not that of the process");
      for (const [n, cli] of [["CLAUDE_CONFIG_DIR", "claude"], ["CODEX_HOME", "codex"]]) assert.match(env[n], new RegExp(`[/\\\\]cli[/\\\\]${cli}$`), "the CLIs have a home of the service");
    },
  },
  {
    name: "the programs of a run meet its MCP host where the one of the next server will be too, and nobody else's",
    async run(w) {
      const l = await w.link();
      const listens = `const s = require("node:net").createServer((c) => c.end("found")).listen(process.env.CBASE_ENDPOINT, () => console.log(process.env.CBASE_ENDPOINT));`;
      const told = async (ch, js, more) => { l.node(ch, js, { purpose: "mcp", ...more }); return (await l.until(() => /\n/.test(l.text(ch)) && l.text(ch))).trim(); };
      const at = await told(1, listens, { runId: "one", env: { CBASE_ENDPOINT: "nowhere" } });
      const print = "console.log(process.env.CBASE_ENDPOINT || 'none')";
      assert.notEqual(await told(2, print, { runId: "two" }), at, "another run");
      assert.equal(await told(3, print, { runId: "one", key: "the next server" }), at);
      assert.equal(await told(4, print, { runId: "one", purpose: "run" }), "none", "the server tells the programs");
      l.node(5, `require("node:net").connect(process.argv[1]).pipe(process.stdout)`, { args: ["-e", `require("node:net").connect(process.argv[1]).pipe(process.stdout)`, "--", at] });
      await l.of("exit", 5);
      assert.equal(l.text(5), "found");
      l.send({ t: "stop", ch: 1, how: "hard" });
      await l.of("exit", 1);
    },
  },
  {
    name: "shell runs a command in the person's login shell, sh a script of cbase",
    async run(w) {
      const l = await w.link();
      l.start({ ch: 1, program: "shell", args: ["echo one two"] });
      l.start({ ch: 2, program: "sh", args: ["-c", "echo \"$1\"", "sh", "a  b"] });
      await l.of("exit", 1); await l.of("exit", 2);
      assert.equal(l.text(1).trim(), "one two");
      assert.equal(l.text(2), "a  b\n");
    },
  },
  {
    name: "low leaves the others the processor",
    async run(w) {
      const l = await w.link();
      const js = "console.log(require('node:os').getPriority())"; // read after stdin: by then the priority is set
      for (const [ch, low] of [[1, false], [2, true]]) {
        l.node(ch, `process.stdin.resume().on("end", () => ${js})`, { low });
        await l.of("started", ch);
        l.send({ t: "eof", ch, off: "0" });
        await l.of("exit", ch);
      }
      const [usual, low] = [1, 2].map((ch) => Number(l.text(ch)));
      assert.ok(low > usual || usual >= os.constants.priority.PRIORITY_BELOW_NORMAL, `${low} instead of ${usual}`); // whoever runs the tests may be low itself
    },
  },
  {
    name: "put and get: checked, renamed into place, never half",
    async run(w) {
      const l = await w.link();
      const content = crypto.randomBytes(LIMITS.window + 300_001);
      const { body } = await put(l, "p1", 60, content, { private: true, executable: true });
      assert.equal(body.path, w.under("copies", "a/file.bin"));
      const file = w.local(body.path);
      assert.ok(fs.readFileSync(file).equals(content));
      const wrong = await put(l, "p2", 61, Buffer.from("other"), { sha256: sha("something else") });
      assert.equal(wrong.error.code, "CHECKSUM");
      assert.ok(fs.readFileSync(file).equals(content), "the old content stays");
      assert.equal((await put(l, "p3", 62, Buffer.alloc(0), { rel: "a/empty" })).ok, true);
      const half = l.op("p4", "put", { in: "copies", rel: "a/half", private: false, executable: false, size: 10, sha256: sha("x"), transfer: 63 });
      half.catch(() => {});
      l.data("file", 63, 0, "12345");
      await l.frame("ack", (f) => f.ch === 63 && f.off === "5");

      const got = await l.op("g1", "get", { path: body.path, transfer: 64, from: "0" });
      assert.deepEqual(got.body, { size: content.length, sha256: sha(content) });
      assert.ok(l.bytes(64, "file").equals(content));
      const from = content.length - 1000;
      l.stream(65, "file").have = from;
      assert.deepEqual((await l.op("g2", "get", { path: body.path, transfer: 65, from: posText(from) })).body, got.body, "the checksum is the whole file's");
      assert.ok(l.bytes(65, "file").equals(content.subarray(from)));
      assert.equal((await l.op("g3", "get", { path: w.under("copies", "a/none"), transfer: 66, from: "0" })).error.code, "NOT_FOUND");

      l.ws.close(); // the half one goes with the connection
      await w.link();
      assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["empty", "file.bin"]);
    },
  },
  {
    name: "put stays below its root",
    async run(w) {
      const l = await w.link();
      const outside = path.dirname(w.local(w.under("copies")));
      const before = fs.readdirSync(outside).sort();
      const names = ["../out", "a/../../out", "/etc/out", "..\\out", "a\\..\\..\\out", "C:/out", "C:out", "a//b", "a/./b", "a/", "", "a\u0000b", ".."];
      for (const [i, rel] of names.entries()) {
        const r = await l.op(`p${i}`, "put", { in: "copies", rel, private: false, executable: false, size: 0, sha256: sha(""), transfer: 70 + i });
        assert.ok(["PATH_FORBIDDEN", "OP_BAD"].includes(r.error?.code), JSON.stringify(rel));
      }
      fs.symlinkSync(outside, path.join(w.local(w.under("copies")), "way-out"));
      assert.equal((await l.op("link", "put", { in: "copies", rel: "way-out/x/out", private: false, executable: false, size: 0, sha256: sha(""), transfer: 90 })).error.code, "PATH_FORBIDDEN");
      assert.equal((await l.op("root", "put", { in: "service", rel: "x", private: false, executable: false, size: 0, sha256: sha(""), transfer: 91 })).error.code, "OP_BAD");
      assert.deepEqual(fs.readdirSync(outside).sort(), before);
    },
  },
  {
    name: "place gives the real folder and measures upper and lower case",
    async run(w) {
      const l = await w.link();
      const folder = path.join(w.local(w.under("copies")), "Folder");
      fs.mkdirSync(folder);
      const { body } = await l.op("a", "place", { folder: w.under("copies", "Folder") });
      assert.equal(body.root, w.under("copies", "Folder"));
      assert.equal(body.caseSensitive, !fs.existsSync(path.join(path.dirname(folder), "fOLDER")));
      assert.equal((await l.op("b", "place", { folder: w.under("copies", "none") })).error.code, "NOT_FOUND");
      // Two spellings of one folder are one place, by the name its disk gives it; where they are two, the other one is not there.
      fs.mkdirSync(path.join(path.dirname(folder), "Caf\u00e9"));
      for (const [id, name, other] of [["c", "Folder", "fOLDER"], ["d", "Caf\u00e9", "Cafe\u0301"]]) {
        const same = fs.existsSync(path.join(path.dirname(folder), other));
        const answer = await l.op(id, "place", { folder: w.under("copies", other) });
        assert.equal(same ? answer.body.root : answer.error.code, same ? w.under("copies", name) : "NOT_FOUND", other);
      }
    },
  },
  {
    name: "ports names who listens where",
    async run(w) {
      const l = await w.link();
      l.node(1, "const s = require('node:net').createServer().listen(0, '127.0.0.1', () => console.log(s.address().port))");
      await l.until(() => l.text(1).endsWith("\n"));
      const port = Number(l.text(1));
      const { body } = await l.op("a", "ports", { ports: [port] });
      assert.deepEqual(body.listeners.map((x) => [x.port, x.address, typeof x.program]), [[port, "127.0.0.1", "string"]]);
    },
  },
  {
    name: "ports with the key of a process name everything it and its children listen on, and whose a port is",
    async run(w) {
      const l = await w.link();
      const listens = `require("node:net").createServer().listen(0, "127.0.0.1", function () { console.log(this.address().port); })`;
      l.node(1, `${listens}; require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(listens)}], { stdio: "inherit" });`);
      l.node(2, listens);
      const ports = async (ch, n) => { await l.until(() => l.text(ch).trim().split("\n").filter(Boolean).length === n && l.text(ch).endsWith("\n")); return l.text(ch).trim().split("\n").map(Number); };
      const [mine, [other]] = [await ports(1, 2), await ports(2, 1)];
      const { body } = await l.op("a", "ports", { ports: [other], key: "key-1" });
      assert.deepEqual(new Map(body.listeners.map((x) => [x.port, x.own])), new Map([...body.listeners.map((x) => [x.port, mine.includes(x.port)])]));
      assert.deepEqual(body.listeners.map((x) => x.port).sort(), [...mine, other].sort());
      assert.deepEqual((await l.op("b", "ports", { ports: [other], key: "key-none" })).body.listeners.map((x) => x.own), [false]);
    },
  },
  {
    name: "what a program for secrets prints arrives, also after a loss, and lies in no file meanwhile",
    async run(w) {
      const l = await w.link();
      l.quiet = true;
      l.node(1, "process.stdout.write('word-' + 'of-the-shop'); process.stdin.on('data', () => { process.stdout.write(' again'); process.exit(); })", { purpose: "secret" });
      await l.until(() => l.text(1) === "word-of-the-shop");
      assert.deepEqual(w.holding("word-of-the-shop"), []);
      l.node(2, "process.stdout.write('word-' + 'of-the-run'); setInterval(() => {}, 1e6)");
      await l.until(() => l.text(2) === "word-of-the-run");
      assert.equal(w.holding("word-of-the-run").length, 1, "as everything else does");
      l.ws.terminate();
      const l2 = await w.link({ resume: [{ ch: 1, out: "5", err: "0" }] });
      l2.stream(1, "out").have = 5;
      l2.data("in", 1, 0, "x");
      await l2.of("exit", 1);
      assert.equal(l2.text(1), "of-the-shop again");
      assert.deepEqual(w.holding("word-of-the-shop"), []);
    },
  },
  {
    name: "an operation this version does not know is an answer, not the end of the connection",
    async run(w) {
      const l = await w.link();
      assert.equal((await l.op("a", "something-newer", {})).error.code, "OP_UNKNOWN");
      assert.equal((await l.op("b", "ports", { ports: "3000" })).error.code, "OP_BAD");
      const most = LIMITS.control - JSON.stringify({ t: "op", id: "c", op: "", args: {} }).length;
      assert.equal((await l.op("c", "x".repeat(most), {})).error.code, "OP_UNKNOWN", "as long as a frame may be: the answer fits all the same");
      await l.node(1, "").of("exit", 1);
    },
  },
  {
    name: "after a loss everything follows from the named position, without gap or repetition",
    async run(w) {
      const l = await w.link();
      l.node(1, "process.stdin.on('data', (d) => process.stdout.write('<' + d + '>')).on('end', () => console.log('end'))");
      l.data("in", 1, 0, "one");
      await l.until(() => l.text(1) === "<one>");
      l.ws.terminate();
      const next = await w.hello();
      next.stream(1, "out").have = 3; // the server kept only three bytes of the five
      next.welcome({ resume: [{ ch: 1, out: "3", err: "0" }] });
      next.data("in", 1, 0, "one"); // and does not know that its input had arrived
      next.data("in", 1, 3, "two");
      next.send({ t: "eof", ch: 1, off: "6" });
      await next.of("exit", 1);
      assert.equal(next.text(1), "e><two>end\n");
    },
  },
  {
    name: "without a connection a process goes on, ends, and all of it is told later",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `${watch.here("one")} process.stdin.on("end", () => { console.log("written while nobody listened"); process.exit(4); }).resume();`);
      await watch.came("one");
      w.refuseWith(502);
      l.send({ t: "eof", ch: 1, off: "0" });
      l.ws.close();
      await watch.gone("one");
      w.refuseWith(null);
      let next = await w.hello();
      while (next.hello.procs[0].state === "running") { next.ws.close(); next = await w.hello(); } // the end is being written down
      assert.deepEqual(next.hello.procs.map(({ state, exit }) => ({ state, exit })), [{ state: "ended", exit: { code: 4, ended: "self" } }]);
      next.welcome({ resume: [{ ch: 1, out: "0", err: "0" }] });
      assert.deepEqual(how(await next.of("exit", 1)), { code: 4, ended: "self" });
      assert.equal(next.text(1), "written while nobody listened\n");
    },
  },
  {
    name: "a start with a known key starts nothing: a new server hangs on to the same process",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link({ boot: "boot-1" });
      const mark = path.join(w.local(w.under("copies")), "starts");
      const js = `require("node:fs").appendFileSync("starts", "x"); process.stdin.pipe(process.stdout); ${watch.here("one")}`;
      l.node(1, js, { key: "chat:5:1" });
      l.data("in", 1, 0, "hello ");
      await l.until(() => l.text(1) === "hello ");
      await watch.came("one");
      l.ws.close();
      const next = await w.link({ boot: "boot-2" }); // does not name it: it stays, silent
      assert.deepEqual(next.hello.procs.map(({ key, purpose, state }) => ({ key, purpose, state })), [{ key: "chat:5:1", purpose: "run", state: "running" }]);
      next.start({ ch: 1, key: "other" });
      assert.equal((await next.of("refused", 1)).error.code, "START_BAD");
      next.node(9, js, { key: "chat:5:1", out: "2" });
      assert.deepEqual(await next.of("started", 9), { t: "started", ch: 9, again: true, in: "6", out: "2", err: "0" });
      next.data("in", 9, 6, "again");
      await next.until(() => next.text(9) === "llo again");
      assert.equal(fs.readFileSync(mark, "utf8"), "x", "started exactly once");
      assert.ok(watch.alive.has("one"));
      assert.equal(next.stream(1, "out").chunks.length, 0, "nothing more under the old number");
    },
  },
  {
    name: "a known key whose process has ended gives its output and its end once more",
    async run(w) {
      const l = await w.link();
      l.node(1, "console.log('result'); process.exitCode = 2");
      await l.of("exit", 1);
      l.ws.close();
      const next = await w.link({ boot: "boot-2" });
      next.node(3, ENDLESS, { key: "key-1" });
      assert.deepEqual(how(await next.of("exit", 3)), { code: 2, ended: "self" });
      assert.equal(next.text(3), "result\n");
      assert.equal((await next.of("started", 3)).again, true);
    },
  },
  {
    name: "forget: the journal begins later, and an ended process forgotten to its end is gone",
    async run(w) {
      const l = await w.link();
      l.node(1, "process.stdout.write('0123456789'); process.stderr.write('ab')");
      await l.of("exit", 1);
      l.send({ t: "forget", ch: 1, out: "4", err: "0" });
      l.node(2, "", { key: "key-1" });
      assert.deepEqual(await l.of("started", 2), { t: "started", ch: 2, again: true, in: "0", out: "4", err: "0" }, "says where it really begins");
      await l.of("exit", 2);
      assert.equal(l.text(2), "456789");
      l.send({ t: "forget", ch: 2, out: "10", err: "2" });
      l.ws.close();
      assert.deepEqual((await w.hello()).hello.procs, []);
    },
  },
  {
    name: "a run whose journal is full waits and loses nothing; forgetting lets it go on",
    limits: { journal: { run: 100_000 } },
    async run(w) {
      const size = 1_500_000;
      const first = await w.link();
      first.node(1, `process.stdin.on("end", () => { const b = Buffer.alloc(${size}); for (let i = 0; i < b.length; i++) b[i] = i % 253; process.stdout.write(b); }).resume();`);
      await first.of("started", 1);
      first.send({ t: "eof", ch: 1, off: "0" });
      first.ws.close();
      let l = await w.hello();
      while (posNumber(l.hello.procs[0].out) < 100_000) { l.ws.close(); l = await w.hello(); } // full with nobody there to fetch it
      l.welcome({ resume: [{ ch: 1, out: "0", err: "0" }] });
      let rounds = 0;
      const paused = () => l.frames.filter((f) => f.t === "paused").length;
      const over = () => l.frames.some((f) => f.t === "exit");
      while (!over()) {
        const have = l.stream(1, "out").have;
        l.send({ t: "forget", ch: 1, out: posText(have), err: "0" });
        await l.until(() => over() || paused() > rounds || l.stream(1, "out").have > have);
        rounds = paused();
      }
      assert.ok(rounds > 0, "it had to wait");
      const all = l.bytes(1);
      assert.equal(all.length, size);
      assert.ok(all.every((b, i) => b === i % 253));
    },
  },
  {
    name: "a service never waits: the oldest output goes, and the gap is named",
    limits: { journal: { service: 50_000 } },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `process.stdin.on("end", () => { process.stdout.write("x".repeat(1_000_000) + "last line\\n", () => { ${watch.here("written")} }); }).resume(); console.log("first line");`, { purpose: "service" });
      await l.until(() => l.text(1) === "first line\n");
      w.refuseWith(500);
      l.send({ t: "eof", ch: 1, off: "0" });
      l.ws.close();
      await watch.came("written"); // everything was taken from it with nobody connected
      w.refuseWith(null);
      const next = await w.hello();
      next.stream(1, "out").have = 11;
      next.welcome({ resume: [{ ch: 1, out: "11", err: "0" }] });
      await next.until(() => next.text(1).endsWith("last line\n"));
      const gap = await next.of("skipped", 1);
      assert.equal(gap.s, "out");
      assert.ok(posNumber(gap.to) > 11 && next.bytes(1).length <= 50_000 + 65_536);
      assert.ok(watch.alive.has("written"));
    },
  },
  {
    name: "a language server ends with the connection, a run beside it goes on",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, watch.here("lsp"), { purpose: "lsp" });
      l.node(2, watch.here("run"));
      await watch.came("lsp"); await watch.came("run");
      l.ws.close();
      await watch.gone("lsp");
      assert.ok(watch.alive.has("run"));
    },
  },
  {
    name: "welcome ends what the new server cannot take up, still gives its output, and touches nothing it does not name",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `console.log("half a result"); ${watch.here("tool")}`, { purpose: "tool" });
      l.node(2, watch.here("unnamed"));
      await watch.came("tool"); await watch.came("unnamed");
      l.ws.close();
      const next = await w.link({ boot: "boot-2", resume: [{ ch: 1, out: "0", err: "0" }, { ch: 77, out: "0", err: "0" }], end: [1, 78] });
      assert.equal((await next.of("exit", 1)).ended, "stopped");
      assert.equal(next.text(1), "half a result\n");
      assert.deepEqual(how(await next.of("exit", 77)), { code: null, ended: "lost" }, "asked for something this machine does not have");
      assert.ok(watch.alive.has("unnamed"));
    },
  },
  {
    name: "after a crash of the service nothing old is left before hello, and the output up to then is",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(`process.on("SIGTERM", () => {}); ${watch.here("grandchild")}`)}], { stdio: "ignore" });
        console.log("before the crash"); ${watch.here("parent")}`);
      l.node(2, "console.log('done')");
      await watch.came("parent"); await watch.came("grandchild"); await l.of("exit", 2);
      await l.until(() => l.text(1) === "before the crash\n");
      await w.machine.noted(1);
      await w.machine.crash();
      const next = await w.hello();
      await watch.gone("parent"); await watch.gone("grandchild");
      assert.deepEqual(next.hello.procs.map(({ key, state, exit }) => ({ key, state, exit })), [
        { key: "key-1", state: "ended", exit: { code: null, ended: "lost" } }, { key: "key-2", state: "ended", exit: SELF },
      ]);
      next.welcome({ boot: "boot-1", resume: [{ ch: 1, out: "0", err: "0" }, { ch: 2, out: "0", err: "0" }] });
      await next.of("exit", 1); await next.of("exit", 2);
      assert.equal(next.text(1), "before the crash\n");
      assert.equal(next.text(2), "done\n");
    },
  },
  {
    name: "a crash in the middle of a file leaves nothing beside its place",
    async run(w) {
      const l = await w.link();
      fs.mkdirSync(w.local(w.under("copies", "a")), { recursive: true });
      const half = l.op("p", "put", { in: "copies", rel: "a/file.bin", private: false, executable: false, size: 10, sha256: sha("x"), transfer: 60 });
      half.catch(() => {});
      l.data("file", 60, 0, "12345");
      await l.frame("ack", (f) => f.ch === 60 && f.off === "5");
      const names = () => fs.readdirSync(w.local(w.under("copies", "a")));
      await w.machine.crash({ between: () => assert.equal(names().length, 1, "there it lies") });
      await w.hello();
      assert.deepEqual(names(), []);
    },
  },
  {
    name: "after a crash a child is ended although its parent is gone by then",
    limits: { familyMs: 20 },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      const child = (more) => `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(watch.here("child"))}], { stdio: "ignore", ${more} });`;
      l.node(1, `${child("detached: true")} process.stdin.on("end", () => process.exit()).resume(); ${watch.here("parent")}`);
      await watch.came("parent"); await watch.came("child");
      await w.machine.noted(1, 1);
      await w.machine.crash({ between: () => watch.gone("parent") }); // it ends with its stdin, as a CLI does
      const next = await w.hello();
      await watch.gone("child");
      assert.deepEqual(next.hello.procs.map(({ state, exit }) => ({ state, exit })), [{ state: "ended", exit: { code: null, ended: "lost" } }]);
    },
  },
  {
    name: "after a crash its mark gives away a child that detached a moment before, although nobody noted it",
    limits: { familyMs: 1e6 },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `process.stdin.once("data", () => { require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(watch.here("child"))}], { stdio: "ignore", detached: true }); })
        .on("end", () => process.exit()); ${watch.here("parent")}`);
      await watch.came("parent");
      await w.machine.noted(1);
      l.data("in", 1, 0, "go");
      await watch.came("child");
      await w.machine.crash({ between: () => watch.gone("parent") });
      const next = await w.hello();
      await watch.gone("child");
      assert.deepEqual(next.hello.procs.map(({ state, exit }) => ({ state, exit })), [{ state: "ended", exit: { code: null, ended: "lost" } }]);
    },
  },
  {
    name: "what may still live after a crash and cannot be proved is told as unknown, and as lost once it is gone",
    limits: { familyMs: 1e6 },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      // Without its environment: the mark would prove it.
      l.node(1, `process.stdin.once("data", () => { require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(watch.here("child"))}], { stdio: "ignore", env: {} }); })
        .on("end", () => process.exit()); ${watch.here("parent")}`);
      await watch.came("parent");
      await w.machine.noted(1);
      l.data("in", 1, 0, "go"); // its child comes after the look at the start, and the next look is far away
      await watch.came("child");
      await w.machine.crash({ between: () => watch.gone("parent"), limits: { familyMs: 20 } });
      const next = await w.hello();
      assert.equal(next.hello.procs[0].state, "unknown");
      next.welcome({ resume: [{ ch: 1, out: "0", err: "0" }] });
      next.send({ t: "stop", ch: 1, how: "hard" });
      await next.node(2, "").of("exit", 2);
      assert.ok(watch.alive.has("child"), "nobody is ended without a proof");
      watch.release("child");
      assert.equal((await next.of("exit", 1)).ended, "lost");
    },
  },
  {
    name: "an orderly end of the service: what it hosted ends, and counts as lost, not as wanted",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `console.log("so far"); ${watch.here("one")}`);
      l.node(2, `process.on("SIGTERM", () => process.exit(0)); ${watch.here("two")}`);
      await watch.came("one"); await watch.came("two");
      await l.until(() => l.text(1) === "so far\n");
      await w.machine.restart();
      const next = await w.hello();
      await watch.gone("one"); await watch.gone("two");
      assert.deepEqual(next.hello.procs.map(({ state, exit }) => [state, exit.ended]), [["ended", "lost"], ["ended", "lost"]]);
      assert.deepEqual(l.frames.filter((f) => f.t === "exit"), [], "a service that goes takes no new start for an end it tells");
      next.welcome({ resume: [{ ch: 1, out: "0", err: "0" }] });
      await next.of("exit", 1);
      assert.equal(next.text(1), "so far\n");
    },
  },
  {
    name: "a second service on the same folder ends at once and touches nothing of the first",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, `process.stdin.pipe(process.stdout); ${watch.here("one")}`);
      await watch.came("one");
      await w.machine.noted(1);
      assert.notEqual(await w.machine.second(), 0);
      assert.ok(watch.alive.has("one"));
      assert.equal(w.links.length, 1);
      l.data("in", 1, 0, "still here");
      await l.until(() => l.text(1) === "still here");
    },
  },
  {
    name: "a position beyond the journal costs that process, not the connection and not the others",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      l.node(1, watch.here("one"));
      l.node(2, `process.stdin.pipe(process.stdout); ${watch.here("two")}`);
      l.node(3, "console.log('ended')");
      await watch.came("one"); await watch.came("two"); await l.of("exit", 3);
      l.ws.close();
      const next = await w.link({ resume: [{ ch: 1, out: "99999", err: "0" }, { ch: 2, out: "0", err: "0" }, { ch: 3, out: "0", err: "7" }] });
      for (const ch of [1, 3]) assert.deepEqual(how(await next.of("exit", ch)), { code: null, ended: "lost" });
      await watch.gone("one");
      next.data("in", 2, 0, "on");
      await next.until(() => next.text(2) === "on");
      assert.equal(w.links.length, 2, "one connection, no endless coming back");
      next.ws.close();
      assert.deepEqual((await w.hello()).hello.procs.map((p) => p.key), ["key-2"]);
    },
  },
  {
    name: "a full disk: the process waits and says so, the service lives, and nothing is missing afterwards",
    limits: { diskMs: 10 },
    async run(w) {
      const l = await w.link();
      l.node(1, "process.stdin.pipe(process.stdout)");
      l.data("in", 1, 0, "before ");
      await l.until(() => l.text(1) === "before ");
      await w.machine.fullDisk(true);
      l.data("in", 1, 7, "meanwhile ");
      l.send({ t: "eof", ch: 1, off: "17" });
      assert.equal((await l.of("paused", 1)).reason, "disk");
      assert.equal((await l.node(2, "").of("refused", 2)).error.code, "DISK_FULL");
      assert.deepEqual([l.text(1), l.frames.filter((f) => f.t === "exit")], ["before ", []]);
      await w.machine.fullDisk(false);
      assert.deepEqual(how(await l.of("exit", 1)), SELF);
      assert.equal(l.text(1), "before meanwhile ");
      l.send({ t: "forget", ch: 1, out: "17", err: "0" });
      await l.node(3, "").of("exit", 3);
    },
  },
  {
    name: "with too little room on the disk no run begins, a short command does",
    limits: { freeDisk: Number.MAX_SAFE_INTEGER },
    async run(w) {
      const l = await w.link();
      for (const [ch, purpose] of [[1, "run"], [2, "agent"], [3, "service"]]) assert.equal((await l.node(ch, "", { purpose }).of("refused", ch)).error.code, "DISK_FULL");
      await l.node(4, "", { purpose: "git" }).of("exit", 4);
    },
  },
  {
    name: "all journals together have a limit: who needs room waits, and who keeps most is named",
    limits: { journalTotal: 100_000 },
    async run(w) {
      const l = await w.link();
      l.node(1, `process.stdout.write("x".repeat(90_000)); ${ENDLESS}`);
      await l.until(() => l.stream(1, "out").have === 90_000);
      l.node(2, "process.stdout.write('y'.repeat(1_000_000))");
      assert.equal((await l.of("paused", 2)).reason, "journal");
      assert.equal((await l.of("paused", 1)).reason, "journal");
      while (!l.frames.some((f) => f.t === "exit")) {
        const have = l.stream(2, "out").have;
        for (const ch of [1, 2]) l.send({ t: "forget", ch, out: posText(l.stream(ch, "out").have), err: "0" });
        await l.until(() => l.stream(2, "out").have > have || l.frames.some((f) => f.t === "exit"));
      }
      assert.equal(l.stream(2, "out").have, 1_000_000);
    },
  },
  {
    name: "what nobody reads again is forgotten when it is acknowledged: no journal of it fills up",
    limits: { journal: { mcp: 300_000, git: 300_000, file: 300_000, lsp: 300_000 } },
    async run(w) {
      const l = await w.link();
      for (const [ch, purpose] of ["mcp", "git", "file", "lsp"].entries()) {
        l.node(ch, "process.stdout.write(Buffer.alloc(3_000_000, 120))", { purpose });
        await l.of("exit", ch);
        assert.equal(l.stream(ch, "out").have, 3_000_000, purpose);
      }
    },
  },
  {
    name: "life signs: the machine calls again and again, and drops a connection on which nothing comes back; its process lives",
    limits: { lifeSignMs: 20, goneAfterMs: 400 },
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      let calls = 0;
      l.ws.on("ping", () => { calls++; w.events.tell(); });
      l.node(1, watch.here("one"));
      await watch.came("one");
      await w.events.until(() => calls > 2);
      const { ws } = w.links.at(-1); // a slow computer may have come back once already
      ws.pause(); // the line stands, and nobody is there any more
      const seen = w.links.length;
      await w.events.until(() => w.links.length > seen);
      assert.equal((await w.events.until(() => w.links.at(-1).hello && [w.links.at(-1).hello]))[0].procs[0].state, "running");
      assert.ok(watch.alive.has("one"));
    },
  },
  {
    name: "place finds a copy by its id, also one laid down before",
    async run(w) {
      const l = await w.link();
      assert.equal((await l.op("a", "place", { copyId: "copy1" })).error.code, "NOT_FOUND");
      await put(l, "b", 60, Buffer.from(JSON.stringify({ copyId: "copy1" })), { rel: "shop/chat-1/.cbase-copy", private: true });
      const { body } = await l.op("c", "place", { copyId: "copy1" });
      assert.equal(body.root, w.under("copies", "shop/chat-1"));
      assert.equal((await l.op("d", "place", { copyId: "copy" })).error.code, "NOT_FOUND");
    },
  },
  {
    name: "remove ends what works in the copy and never deletes: the folder goes to the trash or is named as left",
    async run(w) {
      const watch = await w.watch();
      const l = await w.link();
      await put(l, "a", 60, Buffer.from(JSON.stringify({ copyId: "copy1" })), { rel: "shop/chat-1/.cbase-copy" });
      await put(l, "b", 61, Buffer.from("work"), { rel: "shop/chat-1/file" });
      l.node(1, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(watch.here("server"))}], { detached: true, stdio: "ignore" }).unref();
        process.stdin.on("end", () => process.exit()).resume();`, { cwd: w.under("copies", "shop/chat-1") });
      l.node(2, watch.here("inside"), { cwd: w.under("copies", "shop/chat-1"), purpose: "service" });
      l.node(3, watch.here("beside"));
      for (const n of ["server", "inside", "beside"]) await watch.came(n);
      l.send({ t: "eof", ch: 1, off: "0" });
      assert.equal((await l.of("exit", 1)).ended, "self");
      assert.ok(watch.alive.has("server"), "what a run left running stays while its copy does");
      const { body } = await l.op("c", "remove", { copyId: "copy1" });
      await watch.gone("server"); await watch.gone("inside");
      assert.equal((await l.of("exit", 2)).ended, "stopped");
      assert.ok(watch.alive.has("beside"));
      const there = fs.existsSync(w.local(w.under("copies", "shop/chat-1/file")));
      assert.deepEqual(body.left.map((x) => x.kind), there ? ["folder"] : [], "still there exactly when it says so");
      assert.equal((await l.op("d", "remove", { copyId: "copy2" })).error.code, "NOT_FOUND");
    },
  },
  {
    name: "session lays the file of a CLI where it looks for it, and takes a second copy away",
    async run(w) {
      const l = await w.link();
      const lay = (id, transfer, content, more) => { const p = l.op(id, "session", { sid: "5b1c0f2e-0000-4000-8000-000000000001", cwd: w.under("copies", "a b.c"), size: content.length, sha256: sha(content), transfer, ...more }); l.data("file", transfer, 0, content); return p; };
      fs.mkdirSync(w.local(w.under("copies", "a b.c")));
      const first = await lay("a", 60, Buffer.from("one\n"), { provider: "claude" });
      assert.match(first.body.path, /[/\\]cli[/\\]claude[/\\]projects[/\\][A-Za-z0-9-]+-a-b-c[/\\]5b1c0f2e-0000-4000-8000-000000000001\.jsonl$/);
      assert.equal(fs.readFileSync(w.local(first.body.path), "utf8"), "one\n");
      const second = await lay("b", 61, Buffer.from("two\n"), { provider: "claude", cwd: w.under("copies") });
      assert.ok(fs.existsSync(w.local(second.body.path)) && !fs.existsSync(w.local(first.body.path)), "only one copy: with two the CLI finds none");
      const beside = await lay("c", 62, Buffer.from("long"), { provider: "claude", cwd: w.under("copies"), rel: "tool-results/x.txt" });
      assert.equal(beside.body.path.replaceAll("\\", "/"), `${second.body.path.replaceAll("\\", "/").replace(/\.jsonl$/, "")}/tool-results/x.txt`);
      assert.equal((await l.op("d", "session", { provider: "claude", sid: "../x", cwd: w.under("copies"), size: 0, sha256: sha(""), transfer: 63 })).error.code, "OP_BAD");
      assert.equal((await l.op("e", "session", { provider: "claude", sid: "x", rel: "../../y", cwd: w.under("copies"), size: 0, sha256: sha(""), transfer: 64 })).error.code, "PATH_FORBIDDEN");
      const codex = { provider: "codex", sid: "019438a5-1c00-7000-8000-000000000001" };
      const third = await lay("f", 65, Buffer.from("three\n"), codex);
      assert.match(third.body.path.replaceAll("\\", "/"), /\/cli\/codex\/sessions\/2025\/01\/05\/rollout-2025-01-05T[0-9-]{8}-019438a5-1c00-7000-8000-000000000001\.jsonl$/);
      assert.equal((await lay("g", 66, Buffer.from("four\n"), codex)).body.path, third.body.path, "again in the same place");
      assert.equal(fs.readFileSync(w.local(third.body.path), "utf8"), "four\n");
    },
  },
  {
    name: "checks says what is there and what is missing, and a set-up without a list is refused by name",
    async run(w) {
      const l = await w.link();
      const { body: { checks } } = await l.op("a", "checks", { project: { programs: ["node-that-is-not-there", "../sh"], images: [] } });
      assert.ok(checks.disk.freeBytes > 0);
      assert.deepEqual(checks.tools.map((t) => [typeof t.name, typeof t.found]), checks.tools.map(() => ["string", "boolean"]));
      assert.deepEqual(checks.project, { programs: [{ name: "node-that-is-not-there", found: false }, { name: "../sh", found: false }], images: [] });
      for (const n of ["claude", "codex"]) for (const k of ["version", "offered", "bytes", "signedIn", "account", "endsAt"]) assert.ok(k in checks.cli[n], `${n}.${k}`);
      assert.equal((await l.op("b", "setup", { what: "lsp" })).error.code, "PROGRAM_MISSING");
      assert.equal((await l.op("c", "setup", { what: "anything" })).error.code, "OP_BAD");
      assert.equal((await l.op("d", "setup", { what: "lsp", cancel: true })).ok, true, "nothing runs, and that is no mistake");
      assert.equal((await l.op("e", "setup", { what: "lsp", cancel: "yes" })).error.code, "OP_BAD");
      l.start({ ch: 9, program: "lsp", args: ["typescript-language-server/lib/cli.mjs"], purpose: "lsp" });
      assert.equal((await l.of("refused", 9)).error.code, "PROGRAM_MISSING", "never a program of the person's own whose version nobody knows");
    },
  },
  {
    name: "a file larger than allowed, or without room for it, does not begin",
    limits: { put: 1000 },
    async run(w) {
      const l = await w.link();
      assert.equal((await l.op("a", "put", { in: "copies", rel: "x", private: false, executable: false, size: 1001, sha256: sha("x"), transfer: 60 })).error.code, "OP_BAD");
      assert.deepEqual(fs.readdirSync(w.local(w.under("copies"))), []);
      assert.equal((await put(l, "b", 61, Buffer.alloc(1000, 1), { rel: "x" })).ok, true);
    },
  },
  {
    name: "no close code and no HTTP status means anything: the machine comes back and its process lives",
    async run(w) {
      const watch = await w.watch();
      let l = await w.link();
      l.node(1, watch.here("one"));
      await watch.came("one");
      for (const code of [1000, 1001, 1002, 1008, 1011, 3401, 4000, 4401, 4403, 4410]) { l.ws.close(code, "removed"); l = await w.link(); }
      for (const status of [200, 301, 400, 401, 403, 404, 409, 410, 426, 500, 502, 503]) {
        const seen = w.refused.length;
        w.refuseWith(status);
        l.ws.close();
        await w.events.until(() => w.refused.length > seen);
        w.refuseWith(null);
        l = await w.hello();
        assert.equal(l.hello.procs[0].state, "running", `after ${status}`);
        l.welcome();
      }
      assert.ok(watch.alive.has("one"));
    },
  },
];

// What is only calculation, for either copy of the protocol.
export const MEANING_CASES = [
  {
    name: "only `stopped` and `removed` end processes, only `removed` deletes the key",
    run(p) {
      const id = "machine1";
      const means = (answer) => { const { processes, channel, key } = p.sessionMeans(answer, { id }); return [processes, channel, key]; };
      assert.deepEqual(means({ id, state: "ok", ready: true }), ["keep", "open", "keep"]);
      assert.deepEqual(means({ id, state: "ok", ready: false }), ["keep", "closed", "keep"]);
      assert.deepEqual(means({ id, state: "stopped" }), ["end", "closed", "keep"]);
      assert.deepEqual(means({ id, state: "removed" }), ["end", "closed", "delete"]);
      const nothing = [{ id, state: "unknown" }, null, undefined, "stopped", [], {}, { state: "stopped" }, { state: "removed" }, { id: "machine2", state: "removed" }, { id: "machine2", state: "stopped" }, { id, state: "gone" }, { id, error: "removed" }];
      for (const a of nothing) assert.deepEqual(means(a), ["keep", "closed", "keep"], JSON.stringify(a));
      assert.equal(p.sessionMeans({ id, state: "ok", ready: false }, { id }).waitMs, 10_000);
      assert.equal(p.sessionMeans({ id, state: "stopped" }, { id }).waitMs, 30_000);
    },
  },
  {
    name: "the wait doubles from 1 s to 30 s, and the end of a channel has one answer",
    run(p) {
      assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 400].map((n) => p.retryDelay(n)), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
      for (const how of [1000, 1002, 4401, { status: 401 }, { status: 410 }, new Error("x"), undefined]) assert.deepEqual(p.afterChannel(how, { attempt: 1 }), { processes: "keep", waitMs: 2000 });
    },
  },
  {
    name: "the version before goes on with everything but a new run",
    run(p) {
      assert.deepEqual([4, 3, 2, 5, 0].map((v) => p.versionOf(v, 4)), ["same", "previous", null, null, null]);
      assert.equal(p.versionOf(0, 1), null, "there was no version 0");
      assert.deepEqual([p.mayStart(4, "run", 4), p.mayStart(3, "run", 4), p.mayStart(3, "service", 4), p.mayStart(2, "git", 4)], [true, false, true, false]);
    },
  },
  {
    name: "positions: canonical decimal text, 64 bits on the wire, gaps and repetitions",
    run(p) {
      for (const bad of ["", "01", "-1", "1.0", "1e3", " 1", 1, null, "9007199254740993", "99999999999999999"]) assert.throws(() => p.posNumber(bad), p.ProtocolError, String(bad));
      const far = 2 ** 40 + 5;
      const f = p.decodeData(p.encodeData("out", 0xffffffff, far, Buffer.from("abc")));
      assert.deepEqual([f.kind, f.ch, f.off, Buffer.from(f.bytes).toString()], ["out", 0xffffffff, far, "abc"]);
      assert.deepEqual([...p.encodeData("in", 258, 3, Buffer.from([7]))], [1, 0, 0, 1, 2, 0, 0, 0, 0, 0, 0, 0, 3, 7]);
      const bytes = Buffer.from("abcdef");
      assert.deepEqual([[0, 0], [3, 0], [6, 0], [9, 0], [2, 2]].map(([have, off]) => Buffer.from(p.fresh(have, off, bytes)).toString()), ["abcdef", "def", "", "", "abcdef"]);
      assert.throws(() => p.fresh(3, 4, bytes), p.ProtocolError);
      assert.throws(() => p.acknowledged(5, 0, 6), p.ProtocolError);
      assert.equal(p.acknowledged(5, 4, 2), 4);
      assert.throws(() => p.encodeData("out", 1, 0, Buffer.alloc(p.LIMITS.data + 1)), p.ProtocolError);
    },
  },
  {
    name: "a turn of the server is named by a frame of its own, and by a welcome that may leave it out",
    run({ readControl, writeControl }) {
      const welcome = { t: "welcome", boot: "b", resume: [], end: [] };
      for (const f of [{ t: "turn", id: "a", on: true }, { t: "turn", id: "a", on: false }, welcome, { ...welcome, turns: [] }, { ...welcome, turns: ["a"] }]) assert.deepEqual(readControl("server", writeControl("server", f)), f);
      for (const f of [{ t: "turn", id: "", on: true }, { t: "turn", id: "a" }, { ...welcome, turns: [""] }, { ...welcome, turns: "a" }]) assert.throws(() => writeControl("server", f), /bad frame/);
    },
  },
  {
    name: "a frame the other side would refuse is not even sent, and a newer kind is passed over",
    run(p) {
      const hello = { t: "hello", v: 1, version: "1", platform: { os: "a", arch: "b", name: "c" }, paths: "posix", can: ["something-newer"], roots: { copies: "/a", chats: "/b", tmp: "/c" }, confirmed: [], checks: {}, boot: null, procs: [] };
      assert.deepEqual(p.readControl("machine", p.writeControl("machine", { ...hello, later: 1 })), { ...hello, later: 1 }, "a field more is no error and is not lost");
      for (const k of Object.keys(hello).filter((x) => x !== "t")) { const { [k]: _, ...less } = hello; assert.throws(() => p.writeControl("machine", less), p.ProtocolError, `without ${k}`); }
      assert.throws(() => p.writeControl("server", { t: "stop", ch: 1, how: "SIGKILL" }), p.ProtocolError);
      assert.throws(() => p.writeControl("server", hello), p.ProtocolError, "wrong side");
      assert.equal(p.readControl("server", JSON.stringify({ t: "later" })), null);
      assert.throws(() => p.readControl("server", JSON.stringify({ t: "constructor" }).replace("constructor", "")), p.ProtocolError);
      assert.equal(p.readControl("server", JSON.stringify({ t: "constructor" })), null);
      assert.throws(() => p.writeControl("machine", { ...hello, version: "x".repeat(p.LIMITS.control) }), p.ProtocolError);
    },
  },
  {
    name: "every purpose says what a loss, a new server and a full journal do to it",
    run(p) {
      const table = Object.fromEntries(Object.entries(p.PURPOSES).map(([k, v]) => [k, `${v.lost} ${v.restart} ${v.full}${v.acked ? " acked" : ""}`]));
      assert.deepEqual(table, {
        run: "runs adopt pause", agent: "runs end pause", mcp: "runs end pause acked", tool: "runs end pause", terminal: "runs end drop", service: "runs adopt drop",
        lsp: "ends end pause acked", git: "runs end pause acked", file: "runs end pause acked", secret: "runs end pause acked",
      });
      assert.deepEqual(Object.keys(p.PURPOSES).filter((k) => p.PURPOSES[k].held), ["secret"], "kept in memory only");
    },
  },
];
