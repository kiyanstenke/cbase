// A paired machine for tests: the real program (`node machine/main.js`) with a home of its own and the platform of this computer, a gateway
// that plays the routes of the machine, and on macOS a dummy in place of the signed starter. Nothing of the person who runs the test is
// read, and nothing is registered with the system.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { requestText, signatureFits } from "../approval.js";
import { Events, Link, watchProcesses } from "../contract-cases.mjs";
import { request } from "../local.js";
import { platformFor } from "../platform/index.js";
import { LIMITS } from "../protocol.js";

const MAIN = fileURLToPath(new URL("../main.js", import.meta.url));
const FAKE_STARTER = fileURLToPath(new URL("fake-starter.mjs", import.meta.url));
const TOKEN = "token-placeholder";
/** A test process that is killed runs no `finally`: the service ends when the pipe to it closes. Loaded before main.js, and it holds nothing open. */
const WITH_ITS_PARENT = `data:text/javascript,${encodeURIComponent('const end = () => process.kill(process.pid, "SIGTERM"); process.stdin.on("error", end).on("close", end).resume().unref();')}`;

/** The gateway: `answer` is what `session` says (a function gets the request); `asked` every request that was signed properly. */
export class FakeGateway {
  events = new Events();
  asked = []; started = 0; links = []; refused = [];
  id = "machine1"; user = "Person"; publicKey = null; secret = "secret-placeholder";
  state = { state: "ok", name: "Laptop", rev: 1, maxChats: 2, grants: [], approvers: [], approvals: [], package: null, ready: true };
  yesLost = 0; beforeYes = null; // the machine is taken in, and the answer does not arrive, or late
  stopId = null; startsLost = 0; // as the gateway holds it: null until the machine has named its stop
  answer = null; packages = new Map(); #nonces = new Set(); #taken = 0;

  async open() {
    this.server = http.createServer((req, res) => { this.#route(req, res).catch((e) => { this.refused.push(String(e.message)); res.writeHead(500).end(); this.events.tell(); }); });
    const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: LIMITS.control });
    this.server.on("upgrade", (req, socket, head) => {
      if (req.url !== "/gw/machine/channel" || req.headers.authorization !== `Bearer ${TOKEN}`) { this.refused.push("channel"); socket.destroy(); return; }
      sockets.handleUpgrade(req, socket, head, (ws) => { this.links.push(new Link({ events: this.events, everyFrame: [], under: (root) => this.links[0].hello.roots[root] }, ws)); this.events.tell(); });
    });
    await new Promise((r) => { this.server.listen(0, "127.0.0.1", r); });
    this.url = `http://127.0.0.1:${this.server.address().port}`;
    return this;
  }
  async #route(req, res) {
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body)); this.events.tell(); };
    if (req.method === "GET") {
      const bytes = req.headers.authorization === `Bearer ${TOKEN}` && this.packages.get(path.basename(req.url));
      if (bytes) res.end(bytes); else send(404, { code: "NO_PACKAGE" });
      return;
    }
    let text = "";
    for await (const d of req) text += d;
    const b = JSON.parse(text);
    if (req.url === "/gw/machine/pair") {
      if (b.secret !== this.secret) return send(403, { error: "secret" });
      if (!b.publicKey) return send(202, { state: "open", ...(this.approved || b.pairing === "pairing-1" ? { user: this.user } : {}) });
      this.publicKey = b.publicKey;
      this.called = b.name; // what the machine calls itself
      await this.beforeYes?.();
      if (this.yesLost > 0) { this.yesLost--; res.destroy(); return this.events.tell(); }
      return send(200, { id: this.id, user: this.user });
    }
    const purpose = /^\/gw\/machine\/(session|start|disconnect)$/.exec(req.url)?.[1];
    if (!purpose || b.id !== this.id || !signatureFits(this.publicKey, requestText(purpose, b), b.signature) || this.#nonces.has(b.nonce) || Math.abs(Date.now() - b.at) > 60_000) { this.refused.push(req.url); return send(401, { error: "refused" }); }
    this.#nonces.add(b.nonce);
    if (purpose === "disconnect") { this.left = true; return send(200, { ok: true }); }
    if (purpose === "start") {
      this.started++;
      if (this.state.state === "stopped" && this.stopId !== b.stopId) return send(409, { error: "another stop", code: "STOP_OTHER" });
      Object.assign(this, { stopId: null }); this.state.state = "ok";
      if (this.startsLost > 0) { this.startsLost--; res.destroy(); return this.events.tell(); }
      return send(200, { ok: true });
    }
    this.asked.push(b);
    if (this.answer) { const [status, body] = this.answer(b); return send(status, body); }
    if (b.stopId && this.state.state !== "removed") { this.state.state = "stopped"; this.stopId = b.stopId; }
    return send(200, { id: this.id, token: TOKEN, expiresAt: Date.now() + 600_000, user: this.user, ...this.state });
  }
  /** The next connection, after its hello and welcomed. */
  async link(more) {
    const l = await this.events.until(() => this.links[this.#taken]);
    this.#taken++;
    await l.until(() => l.hello);
    return l.welcome(more);
  }
  /** Has the test had a connection yet? */
  get met() { return this.#taken > 0; }
  /** Somebody presses "Stop" in cbase. */
  stop() { this.stopId = null; this.change({ state: "stopped" }); }
  /** Changes what `session` says and cuts the channel, as the gateway does. */
  change(state) { Object.assign(this.state, state); this.links.at(-1)?.ws.close(); }
  until(check) { return this.events.until(check); }
  /** The next request of `session` after now that fits. */
  ask(fits = () => true) { const from = this.asked.length; return this.until(() => this.asked.slice(from).find(fits)); }
  async close() { for (const l of this.links) l.ws.terminate(); this.server.closeAllConnections(); await new Promise((r) => { this.server.close(r); }); }
}

/** `bin`: programs of the person, name → text of a shell script (`$HOME` is that of the test); their login shell finds them first. `imports`: modules the
 *  program loads before itself. `at`: { url, pairing, secret } of a real gateway in place of the one played here; the machine pairs with it. */
export async function withMachine(run, { limits = {}, paired = true, bin = {}, imports = [], at = null } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")));
  const starter = path.join(home, "starter");
  fs.writeFileSync(starter, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_STARTER}" "$@"\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(home, "bin"));
  const lay = (name, text) => fs.writeFileSync(path.join(home, "bin", name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  for (const [name, text] of Object.entries(bin)) lay(name, text);
  const PROFILES = [".zshenv", ".zprofile", ".profile", ".bash_profile", ".bashrc"];
  for (const f of PROFILES) fs.writeFileSync(path.join(home, f), `export PATH="${home}/bin:$PATH"\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, ZDOTDIR: home, CBASE_MACHINE_STARTER: starter, CBASE_FAKE_STARTER: home };
  for (const n of ["XDG_DATA_HOME", "XDG_STATE_HOME", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[n];
  const platform = await platformFor();
  const [homeBefore, xdg] = [process.env.HOME, [process.env.XDG_DATA_HOME, process.env.XDG_STATE_HOME]];
  process.env.HOME = home; delete process.env.XDG_DATA_HOME; delete process.env.XDG_STATE_HOME;
  const paths = platform.paths();
  process.env.HOME = homeBefore; for (const [i, n] of ["XDG_DATA_HOME", "XDG_STATE_HOME"].entries()) if (xdg[i] !== undefined) process.env[n] = xdg[i];
  const gateway = at ? null : await new FakeGateway().open();
  const events = gateway?.events ?? new Events();
  const watch = await watchProcesses(events);
  let child = null;
  const terminals = [];
  let over = Promise.resolve();
  const program = (args, more = []) => ["--disable-warning=ExperimentalWarning", ...[...imports, ...more].flatMap((i) => ["--import", i]), MAIN, ...args];
  const spawned = (args, input = null, more = [], apart = false) => spawn(process.execPath, program(args, more), { detached: apart, env: { ...env, ...m.env }, stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"] });
  const m = {
    home, paths, gateway, watch, lay, env: {},
    /** The login shell of the person takes until the file `go` is there. */
    slowShell() { for (const f of PROFILES) fs.appendFileSync(path.join(home, f), `while [ ! -f "${home}/go" ]; do sleep 0.02; done\n`); }, limits: { retryFirstMs: 20, freeDisk: 0, hardAfterMs: 300, stoppedMs: 20, ...limits },
    /** A command of this machine → { code, out, err }; `apart`: in a group of its own, as a terminal and the desktop app start it */
    async command(args, input = null, { begun = () => {}, apart = false } = {}) {
      const c = spawned(args, input, [], apart);
      begun(c);
      if (input !== null) c.stdin.end(input);
      const [out, err] = [[], []];
      c.stdout.on("data", (d) => out.push(d)); c.stderr.on("data", (d) => err.push(d));
      const code = await new Promise((r) => { c.once("close", r); });
      return { code, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") };
    },
    /** A command in a terminal with a person in front of it. → { shows(pattern): the match, as soon as it is there; type(text); over: its code } */
    async typed(args) {
      const { default: { spawn: open } } = await import("node-pty");
      const t = open(process.execPath, program(args), { cols: 200, rows: 50, cwd: home, env: { ...env, ...m.env } });
      let text = "";
      t.onData((d) => { text += d; events.tell(); });
      const ended = new Promise((r) => { t.onExit(({ exitCode }) => r(exitCode)); });
      terminals.push(t);
      return { shows: (pattern) => events.until(() => pattern.exec(text)), type: (s) => t.write(s), over: ended };
    },
    connect: ({ url, pairing, secret } = at ?? { url: gateway.url, pairing: "pairing-1", secret: gateway.secret }, more) => m.command(["connect", url, "--name", "Laptop", "--pairing", pairing, "--json"], secret, more),
    run() {
      child = spawned(["run", "--limits", JSON.stringify(m.limits)], "", [WITH_ITS_PARENT]);
      child.stdin.on("error", () => {});
      child.stdout.pipe(process.stderr); child.stderr.pipe(process.stderr);
      const mine = child;
      over = new Promise((r) => { mine.once("exit", (code) => { m.code = code; r(code); events.tell(); }); });
      return over;
    },
    get over() { return over; },
    pid: () => child.pid,
    crash: async () => { child.kill("SIGKILL"); await over; },
    end: async () => { child.kill("SIGTERM"); return over; },
    /** What the commands ask the running service, with the yes of a person where the platform cannot ask one. */
    ask: (r, more) => request(platform.endpoint(paths.service), { typed: true, ...r }, more),
    endpoint: platform.endpoint(paths.service),
    state: () => JSON.parse(fs.readFileSync(path.join(paths.service, "state.json"), "utf8")),
    log: () => fs.readdirSync(paths.logs).filter((n) => n.endsWith(".jsonl")).sort().flatMap((n) => fs.readFileSync(path.join(paths.logs, n), "utf8").trim().split("\n").map((l) => JSON.parse(l))),
    /** What the dummy of the starter was asked; empty where the platform has none. */
    starter: () => { try { return fs.readFileSync(path.join(home, "starter.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } },
    grant: (more = {}) => ({ grant: crypto.randomUUID(), kind: "project", ref: "project-1", name: "Shop", ...more }),
  };
  try {
    if (paired) {
      const { code, err } = await m.connect();
      if (code !== 0) throw new Error(`could not connect: ${err}`);
      m.run();
    }
    await run(m);
    if (gateway?.refused.length) throw new Error(`the gateway refused: ${gateway.refused}`);
  } finally {
    for (const t of terminals) t.kill("SIGKILL");
    if (child && child.exitCode === null && child.signalCode === null) await m.end();
    for (const name of [...watch.alive.keys()]) watch.release(name); // whatever a failed test left ends with its connection
    watch.close();
    await gateway?.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

export const IN = { workspaceId: "ws", projectId: "project-1" };
/** A machine with these permissions noted, connected. → its link, welcomed */
export async function allowed(m, ...grants) {
  if (!grants.length) grants = [m.grant()];
  if (!m.gateway.met) await m.gateway.link();
  m.gateway.change({ grants });
  await m.gateway.link();
  await m.ask({ do: "allow", grants: grants.map((g) => g.grant) });
  return m.gateway.link();
}
/** Source text: starts `js` as a process that belongs to nobody — a group of its own, its parent gone, no output shared. */
export const detached = (js, more = "") => `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(js)}], { detached: true, stdio: "ignore", ${more} }).unref();`;
/** Source text behind it: the process ends with its input. */
export const TO_THE_END = "process.stdin.on('end', () => process.exit()).resume();";
/** Something nobody tells of: asked again and again. */
export async function came(check) { for (;;) { const v = check(); if (v) return v; await new Promise((r) => { setImmediate(r); }); } }
