// The MCP servers of a run on a connected machine. They run HERE, beside the backend, with everything they are given (address, tokens, list of
// tools); the CLI there starts a relay under their name, and one process there carries the lines of all of them:
//
//   CLI ── stdio ── there/mcp-relay.cjs ── CBASE_ENDPOINT ── there/mcp-host.cjs ══ channel of the machine ══ McpHost ── stdio ── the MCP server
//
// So no token, no address of this server and no list of tools is ever on the machine. What the relay shows is a key of the run (CBASE_RUN_KEY in
// the environment of the CLI). It says WHICH run asks, nothing else: every command of the agent sees it too, and could do no more with it than
// ask for the tools the agent has anyway.
//
// A NEW SERVER finds the CLI at work and its relays waiting (machines/run.js, `given.relay`): it starts a host for the same run, which listens at
// the same address; the relays come, open their sessions once more and settle what was open (mcp-relay.cjs). A call that still waited for the yes of
// a person had not begun: the run has noted it (`again`), and its relay asks it once more instead of answering that nobody knows.
//
// WHERE a server runs says tools.js. One whose container is not ready yet when the CLI is at work already (`later`) is played here until it is: its
// relay stays, a call is told to come again. As soon as the container is ready the real one is started and gets the session opened (`containerReady`).
//
// WHAT AN ANSWER NAMES lies there before the answer arrives (`carry`). Without a connection the answer waits for it. If a file cannot be brought for
// another reason, the answer says so; a path of this server never goes out.
import crypto from "node:crypto";
import fs from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { T } from "../i18n.js";
import * as store from "../store.js";
import { withAccounts } from "../providers/account-environment.js";
import { closeStdin, writeStdin } from "../providers/kind-stdin.js";
import { inProject } from "../runtime/inProject.js";
import { noFromMachine } from "../runtime/onMachine.js";
import { onArrival } from "./channel.js";

/** How long a tool may take: a question to the person waits as long as the person does. Both CLIs give up much earlier without it (measured: Claude
 *  Code after 30 minutes without a word, Codex after 5). */
export const RELAY_CALL_MS = 86_400_000;
export const RUN_KEY = "CBASE_RUN_KEY";
const RELAY = "mcp-relay.cjs";
const MINE = "cbase-relay"; // as in there/mcp-relay.cjs: the relay opens the session of a CLI at work once more

const there = (name) => fs.readFileSync(fileURLToPath(new URL(`there/${name}`, import.meta.url)), "utf8");
export const newRunKey = () => crypto.randomBytes(24).toString("base64url");
/** The program of the relay, to be laid down in the folder of the chat there. */
export const relayFile = () => ({ name: RELAY, text: there(RELAY) });

function lines(stream, each) {
  let parts = [];
  stream.setEncoding("utf8");
  stream.on("data", (text) => {
    const pieces = text.split("\n");
    for (let i = 0; i < pieces.length; i++) {
      parts.push(pieces[i]);
      if (i === pieces.length - 1) break;
      const line = parts.join("");
      parts = [];
      if (line.trim()) each(line);
    }
  });
}

const startsWithoutListening = 3;
const hosts = new Set();
/** server.js: the container of this project is ready — what waited for it starts. */
export function containerReady(projectId) { for (const host of hosts) if (host.projectId === String(projectId)) host.startLater(); }

export class McpHost {
  #inst; #run; #servers; #child = null; #open = new Map(); #later = new Map(); #over = false; #failed = 0; #heard = "";
  #arrivals = 0; #arrival = Promise.withResolvers(); #noArrivals;
  #ready = Promise.withResolvers();
  /**
   * @param {object} inst     the instance of the machine
   * @param {object} run      { base: the run (machines/run.js), chatId, key, files (belongings.js), again?(name): the ids of the calls of this server
   *                          that waited for a person when the server run before ended }
   * @param {object} servers  name → { command, args, env, cwd, container?, later? } (tools.js); `container`: the instance of the project it runs in;
   *                          `later()`: not ready yet → the entry once it is, or null
   */
  constructor(inst, run, servers) {
    this.#inst = inst; this.#run = run; this.#servers = servers;
    hosts.add(this);
    this.#noArrivals = onArrival((id) => { if (id === inst.machineId) this.#hasArrived(); });
    this.#ready.promise.catch(() => {}); // whoever went on an old run does not ask
    this.#start();
  }
  /** → { address, node }: where the relays go, and the program that runs them there. */
  get ready() { return this.#ready.promise; }

  #start() {
    const { base, chatId, key } = this.#run;
    const start = {
      next: () => ({ key: `${base}:mcp:${crypto.randomUUID()}`, purpose: "mcp", chatId, runId: base, env: { [RUN_KEY]: key } }),
      began() {},
    };
    const child = this.#child = inProject({ ...this.#inst, run: start }, process.execPath, ["-e", there("mcp-host.cjs")], { cwd: this.#inst.root });
    lines(child.stdout, (line) => { if (this.#child === child) this.#line(JSON.parse(line)); });
    child.stderr.setEncoding("utf8").on("data", (d) => { this.#heard = (this.#heard + d).slice(-500); });
    child.on("error", (e) => { this.#heard = e?.message || String(e); });
    child.on("away", () => this.#ready.reject(noFromMachine("MACHINE_OFFLINE", T`${this.#name} is not connected.`)));
    child.once("close", () => {
      if (this.#child !== child) return;
      this.#endAll();
      if (this.#over) return;
      if (++this.#failed < startsWithoutListening) {
        try { this.#start(); } catch (e) { this.#ready.reject(e); } // the machine was removed or stopped: its run ends too
        return;
      }
      console.error(`[machine] ${chatId}: the tools of cbase cannot be reached from the machine:`, this.#heard);
      this.#ready.reject(noFromMachine("MACHINE_TOOLS", T`The tools of cbase cannot be reached from ${this.#name}: ${this.#heard.trim()}`));
    });
  }
  get projectId() { return String(this.#inst.projectId || ""); }
  get #name() { return store.getMachine(this.#inst.machineId)?.name || this.#inst.machineId; }

  #line({ ready, node, c, open, m, end }) {
    if (ready) { this.#failed = 0; this.#ready.resolve({ address: ready, node }); return; }
    if (open !== undefined) { this.#begin(c, open); return; }
    if (m !== undefined && this.#later.has(c)) this.startLater();
    const waits = this.#later.get(c);
    if (waits) { if (m !== undefined) this.#meanwhile(c, waits, m); if (end) this.#later.delete(c); return; }
    const server = this.#open.get(c);
    if (!server) return;
    if (m !== undefined) { if (server.held) server.held.push(m); else writeStdin(server.child, `${m}\n`); }
    if (end) { this.#open.delete(c); this.#endOne(server); }
  }
  #say(o) { if (!this.#over) writeStdin(this.#child, `${JSON.stringify(o)}\n`); }
  #answer(c, id, result) { this.#say({ c, m: JSON.stringify({ jsonrpc: "2.0", id, result }) }); }

  #begin(c, name) {
    const entry = Object.hasOwn(this.#servers, name) ? this.#servers[name] : null;
    if (!entry) { this.#say({ c, over: true }); return; }
    const again = this.#run.again?.(name) || [];
    if (again.length) this.#say({ c, m: JSON.stringify({ again }) }); // before anything it answers
    if (!entry.later) { this.#serve(c, name, entry); return; }
    this.#later.set(c, { name, entry, greeting: null, initialized: null, held: [] });
    this.startLater();
  }
  startLater() {
    for (const [c, w] of [...this.#later]) {
      const entry = w.entry.later();
      if (!entry) continue;
      this.#later.delete(c);
      this.#serve(c, w.name, entry, w);
    }
  }
  /** What the CLI says to a server that is not there yet. A session it opens itself waits; one it had opened already goes on without the server. */
  #meanwhile(c, w, line) {
    let n = null;
    try { n = JSON.parse(line); } catch { /* the real one says what it thinks of it */ }
    if (n?.method === "initialize" && n.id === MINE) {
      w.greeting = line;
      this.#answer(c, MINE, { protocolVersion: n.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: w.name, version: "0" } });
    } else if (w.greeting && n?.method === "notifications/initialized") w.initialized = line;
    else if (w.greeting && n?.method === "tools/call" && n.id !== undefined) {
      this.#answer(c, n.id, { isError: true, content: [{ type: "text", text: `Nothing was done: the project's container on the server, where "${w.name}" runs, is not ready yet. Try again in a while.` }] });
    } else if (w.greeting && n?.method === "ping" && n.id !== undefined) this.#answer(c, n.id, {});
    else w.held.push(line);
  }

  /** `after`: what was said while it was not there (#meanwhile). */
  #serve(c, name, entry, after = null) {
    let child;
    // It runs on this server, so it has the accounts of the chat's workspace, like every server of a run here (providers/engine.js).
    try { child = inProject(entry.container || null, entry.command, entry.args, { cwd: entry.cwd, env: { ...withAccounts(process.env, store.getChat(this.#run.chatId)?.workspaceId, entry.container || null), ...entry.env }, stdio: ["pipe", "pipe", "ignore"] }); } catch (e) {
      console.error(`[machine] ${this.#run.chatId}: MCP server ${name}:`, e?.message || e);
      this.#say({ c, over: true });
      return;
    }
    const server = { child, held: after?.greeting ? [...after.held] : null };
    this.#open.set(c, server);
    child.on("error", (e) => console.error(`[machine] ${this.#run.chatId}: MCP server ${name}:`, e?.message || e));
    const say = (line) => { if (this.#open.get(c) === server) this.#say({ c, m: line }); };
    const opened = (line) => {
      try { if (JSON.parse(line).id !== MINE) return false; } catch { return false; }
      const lines = [...(after.initialized ? [after.initialized] : []), ...server.held];
      server.held = null;
      for (const l of lines) writeStdin(child, `${l}\n`);
      return true;
    };
    lines(child.stdout, (line) => { if (server.held && opened(line)) return; if (name === "cbase") this.#carried(line).then(say); else say(line); });
    child.once("close", () => { if (this.#open.get(c) === server) { this.#open.delete(c); this.#say({ c, over: true }); } });
    for (const line of server.held ? [after.greeting] : after?.held || []) writeStdin(child, `${line}\n`);
  }
  // The answers of cbase name files of this server. Each text of an answer is looked at for itself: in the line it is written as JSON.
  async #carried(line) {
    const texts = [];
    let message;
    try { message = JSON.parse(line); for (const part of message.result?.content || []) if (typeof part?.text === "string") texts.push(part); } catch { return line; }
    let changed = false;
    for (const part of texts) {
      const text = await this.#brought(part.text);
      if (text !== null && text !== part.text) { part.text = text; changed = true; }
    }
    return changed ? JSON.stringify(message) : line;
  }
  async #brought(text) {
    for (;;) {
      const before = this.#arrivals;
      try { return await this.#run.files.carry(text); } catch (e) {
        if (this.#over) return null; // nobody hears it any more
        if (e?.code === "MACHINE_OFFLINE" || this.#arrivals !== before) { // the connection was gone: once more when it is there again
          if (this.#arrivals === before) await this.#arrival.promise;
          continue;
        }
        console.warn(`[machine] ${this.#run.chatId}: files of an answer did not arrive: ${e?.message || e}`);
        return this.#run.files.without(text);
      }
    }
  }
  #hasArrived() { this.#arrivals++; const now = this.#arrival; this.#arrival = Promise.withResolvers(); now.resolve(); }
  #endOne({ child }) { closeStdin(child); child.kill("SIGTERM"); }
  #endAll() { for (const s of this.#open.values()) this.#endOne(s); this.#open.clear(); this.#later.clear(); }

  /** The run is over. */
  close() {
    if (this.#over) return;
    this.#over = true;
    hosts.delete(this);
    this.#noArrivals();
    this.#arrival.resolve();
    this.#ready.reject(new Error("over"));
    this.#endAll();
    this.#child.kill("SIGTERM");
  }
  /** The machine may never come back. */
  giveUp() { this.close(); this.#child.giveUp(); }
}

/** What the CLI there starts for each of these servers: → name → entry, as in a configuration of the server (`timeout` in ms). `inherits`: the names
 *  a server takes from the environment of the CLI. Claude passes everything on, Codex only what is named (connectors/codex.js). */
export const relayEntries = (servers, { node, address, relay }) => Object.fromEntries(Object.entries(servers).map(([name, { enabledTools }]) =>
  [name, { command: node, args: [relay, "--at", address, "--server", name], inherits: [RUN_KEY], timeout: RELAY_CALL_MS, ...(enabledTools ? { enabledTools } : {}) }]));
