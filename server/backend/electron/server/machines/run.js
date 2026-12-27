// A turn on a connected machine. do-run.js builds the run as for the server; `prepareRun` changes what means nothing there, and lays down what
// the CLI reads as a file: the system prompt and the MCP configuration, in the folder of the chat below the service's `chats`. No secret of this
// server is in a file, an argument or the environment of the start.
//
// THE KEY of a process is `<chatId>:<start of the run>:<n>`, n counts the processes of the run (Codex has one per turn). The machine starts
// nothing under a key it knows. So a new server that finds a turn in `active_runs` starts it with the SAME key and `attach`: the process goes on,
// its output comes once more from the beginning of the turn, its order is not written again. The row says where that is:
//   machine_key   the process of the running turn
//   machine_at    the position of its stdout when the turn began; −1: the machine had no room to keep it from there
//   machine_in    how much of its stdin holds the order of the turn: with less, it never began (adopt.js)
//   machine_id, machine_copy   where it works, whatever becomes of the binding of its chat (adopt.js)
//   machine_began the CLI took the order up: from then on it is in the session (go-on.js)
//   machine_given the settings it was started with and what went in with the order (store/runs.js setActiveRunMachine)
// written at the start and with every further turn of the process (`takesOver`, called by runs/active-turn.js).
//
// Its MCP servers run on this server (mcp-host.js); the configuration there names only the relays to them. Its session, its attachments and outputs:
// belongings.js.
import fs from "node:fs";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { instanceForChat } from "../runs/instance.js";
import { placeGone, runsThere } from "../runs/machine-run.js";
import { serverEnds } from "../runs/server-end.js";
import { digestKept } from "../runs/tree.js";
import { dismissRunsOf, machineOnline, offline, put, refusalOf } from "./channel.js";
import { prepareEngineTurn } from "./engine-run.js";
import { alsoGiven, goingOn, lossOf } from "./go-on.js";
import { McpHost, RUN_KEY, newRunKey, relayEntries, relayFile } from "./mcp-host.js";
import { machineMirror } from "../runs/session-location.js";
import { Files, bringHome, layDown } from "./belongings.js";
import { diskFull, endUnproved, translating } from "./processes.js";
import { bringSession } from "./sessions.js";
import { placed } from "./tools.js";

// The CLI's own patience with a provider it cannot reach: the most it accepts (measured at 2.1.354: about three minutes with ten).
export const ENVIRONMENT = Object.freeze({ CLAUDE_CODE_MAX_RETRIES: "15" });

/** The keys of an agent of the chat begin like this (agent.js). */
export const agentBase = (chatId, agentId) => `${chatId}:agent-${agentId}`;
/** → { base, n } of a key. */
export const keyParts = (key) => { const i = key.lastIndexOf(":"); return { base: key.slice(0, i), n: Number(key.slice(i + 1)) }; };

// The guard against detached commands runs in the process of the Claude CLI, so its program goes along (mcp/bash-guard.js and what it imports).
const GUARD = ["bash-guard.js", "detach-rule.js", "here-docs.js", "cpu-saver.js"];
const guardFiles = () => [["guard/package.json", '{"type":"module"}\n'], ...GUARD.map((name) => [`guard/${name}`, fs.readFileSync(new URL(`../../mcp/${name}`, import.meta.url), "utf8")])];

class Run {
  #attach; #here; #base; #n; #processes = []; #read = false; #whole = true; #toldDisk = false; #given;
  #givenUp = Promise.withResolvers();
  #host = null; #relayKey; #files; #asking; #key; #picked = []; #left = null;
  constructor(inst, { chatId, startedAt, adopt, attempts, given, files }) {
    const from = adopt ? keyParts(adopt.key) : { base: `${chatId}:${startedAt}`, n: 1 };
    this.#base = from.base; this.#n = from.n - 1; this.#attach = adopt; this.#here = adopt?.here; this.#read = Boolean(adopt?.began);
    this.#relayKey = adopt?.relay || newRunKey();
    this.#given = { ...given, relay: this.#relayKey };
    this.#files = files;
    this.#picked = adopt?.picked || []; this.#left = adopt?.left || null;
    this.#asking = adopt?.asking || []; this.#key = adopt?.key || null;
    this.inst = inst; this.chatId = chatId; this.attempts = attempts;
    this.codexHome = machineMirror(inst.machineId, "codex");
  }
  get base() { return this.#base; }
  /** Where its relays are and what runs them (layFiles): a new server gives it to the next process of this run. */
  relaysAt(tools) { this.#given.tools = tools; }
  /** The MCP servers of this run (mcp-host.js) → where its relays find them. */
  serve(servers) {
    this.#host = new McpHost(this.inst, { base: this.#base, chatId: this.chatId, key: this.#relayKey, files: this.#files, again: (server) => this.#asking.filter((a) => a.key === this.#key && a.server === server).map((a) => a.id) }, servers);
    return this.#host.ready;
  }
  /** What runtime/onMachine.js puts into the next start. */
  next() {
    const attach = this.#attach;
    this.#attach = null;
    this.#n += 1;
    return {
      key: `${this.#base}:${this.#n}`, purpose: "run", chatId: this.chatId, runId: this.#base, env: { ...ENVIRONMENT, [RUN_KEY]: this.#relayKey }, keep: true,
      ...(attach ? { attach: true, out: String(attach.at) } : {}),
    };
  }
  began(child) {
    this.#processes.push(child);
    this.#key = child.key;
    child.on("paused", (reason) => this.#waitsForRoom(child, reason));
    if (child.unproved) endUnproved(this); else child.once("unproved", () => endUnproved(this));
    if (child.attached) { // the row is right; what the turn wrote before comes again, if it is still there
      child.once("spawn", () => { if (!child.lostThere) this.#here?.(); });
      return;
    }
    queueMicrotask(() => this.#note(0)); // behind the order, which the caller writes now, and before any byte of it leaves
  }
  get #now() { return this.#processes.at(-1); }
  get hasProcess() { return this.#processes.length > 0; }
  #note(at) { this.#write({ key: this.#now.key, at, input: this.#now.input, attempts: this.attempts, began: this.#read }); }
  #write(turn) { store.setActiveRunMachine(this.chatId, { place: this.inst, given: this.#givenNow, ...turn }); }
  get #givenNow() { return { ...this.#given, digest: digestKept(this.chatId), asking: this.#asking, ...(this.#picked.length ? { picked: this.#picked } : {}), ...(this.#left ? { left: this.#left } : {}) }; }
  /** What the turn was told has changed (runs/tree.js treeForgotten): a new server is to know that too. */
  noteAgain() { store.setActiveRunGiven(this.chatId, this.#givenNow); }
  /** A call of an MCP server of the person waits for its yes: nothing was done yet, so a new server has it asked once more (mcp-host.js `again`). Noted
   *  before anybody sees the card, and taken back before the call goes on. The ids are those of one process. → the function that takes it back */
  asks(server, id) {
    const others = () => this.#asking.filter((a) => a.key !== one.key || a.server !== server || JSON.stringify(a.id) !== JSON.stringify(id));
    const one = { key: this.#key, server, id };
    this.#asking = [...others(), one];
    this.noteAgain();
    return () => {
      if (serverEnds()) return; // the card goes with this server, its call does not
      this.#asking = others();
      this.noteAgain();
    };
  }
  get hasBegun() { return this.#read; }
  /** The CLI took up what it was given (the connectors say so): from here on it is in the session. */
  turnBegan() {
    if (this.#read) return;
    this.#read = true;
    try { store.setActiveRunBegan(this.chatId); } catch (e) { console.error(`[machine] ${this.chatId}: not noted:`, e?.message || e); } // never in the way of the output
  }
  // The machine has no room for more output: what was taken goes there (process.js), so a new server could not read this turn once more.
  #waitsForRoom(child, reason) {
    if (reason === "disk" && !this.#toldDisk) diskFull(this);
    this.#toldDisk ||= reason === "disk";
    if (child !== this.#now || !this.#whole) return;
    this.#whole = false;
    this.#note(-1);
  }
  /**
   * The next turn is about to be given to its process (runs/active-turn.js handOver, in its transaction): `bytes` more of input, or `next`, a process of
   * its own (Codex). The row says how much input makes the order whole; of a process that is still to start nothing has arrived, however the
   * machine may know it by then. → what is to be done when it was handed over
   */
  takesOver({ bytes = 0, next = false } = {}) {
    if (!this.#now) return null;
    const before = this.#picked, left = this.#left;
    this.#picked = []; this.#left = null; // those of the turn before, which had them
    try {
      this.#write({ attempts: 0, began: false, ...(next ? { key: `${this.#base}:${this.#n + 1}`, at: 0, input: Number.MAX_SAFE_INTEGER } : { key: this.#now.key, at: this.#now.at, input: this.#now.input + bytes }) });
    } catch (e) { this.#picked = before; this.#left = left; throw e; }
    return () => {
      this.attempts = 0; this.#read = false; this.#whole = true; this.#toldDisk = false;
      for (const p of this.#processes.slice(0, -1)) p.forget();
      this.#processes = [this.#now];
      if (!next) this.#now.forgetBefore();
      void bringHome(this.chatId, this.inst);
    };
  }
  /** A message goes into the middle of the turn, `bytes` more of input. The turn does not depend on it, so a new server that finds less input there gives
   *  the message once more (adopt.js), not the turn. */
  picksUp({ bytes = 0 } = {}, { prompt, cause, id }) {
    if (!this.#now) return null;
    const before = this.#picked;
    this.#picked = [...before, { end: this.#now.input + bytes, prompt, cause, id }];
    try { this.noteAgain(); } catch (e) { this.#picked = before; throw e; }
    return null;
  }
  /** The CLI names the message `id`, so it has it, whatever the machine still knows of its input after an end of the service. */
  arrived(id) {
    if (!this.#picked.some((p) => p.id === id && p.end)) return;
    this.#picked = this.#picked.map((p) => (p.id === id ? { ...p, end: 0 } : p));
    this.noteAgain();
  }
  /** What the row names is answered, all but `turn`: that came too late for it, and the CLI begins it by itself. The row stays, a new server reads the
   *  output again from there; only one that finds no process any more goes on with this alone (adopt.js). */
  leaves(turn) {
    this.#left = turn;
    this.noteAgain();
  }
  translates(child, arrived) { translating(child, this.#files, { away: () => this.away, chatId: this.chatId, arrived }); }
  /** Without a channel nothing new is handed over: it stays in the queue, which outlives this server. */
  get away() { return !machineOnline(this.inst.machineId); }
  /** Codex writes its consumption and its compaction into its session file there; read here, it must be here first. Never throws. */
  bringBack(threadId) { return threadId ? Promise.race([this.#bringRollout(threadId), this.#givenUp.promise]) : Promise.resolve(); }
  // Without it the turn ends all the same, only its numbers come from the event stream.
  async #bringRollout(threadId) {
    try { const { run: _run, ...inst } = this.inst; await bringSession(inst, "codex", threadId); } catch (e) { console.warn(`[machine] ${this.inst.machineId}: session ${threadId} not brought back: ${e?.message || e}`); }
  }
  /** Its folder is no longer the chat's, and the machine may never come back. */
  giveUp() { this.#givenUp.resolve(); this.#host?.giveUp(); for (const p of this.#processes) p.giveUp(); }
  /** Does its chat still work here? If not, nothing of this turn begins anew, here or there: `res` gets the reason of the error, which is its row in
   *  the history too (runs/turn-session.js rowOfFailure). */
  stays(res) {
    const chat = store.getChat(this.chatId);
    if (chat && instanceForChat(chat).instance?.copyId === this.inst.copyId) return true;
    res.stderr = placeGone();
    return false;
  }
  /** Did the turn end because the machine or the connection was gone, and does it go on? `began`: the session has its order. → goingOn() and
   *  { order, notice } | null */
  goOn(res, { session, order, given, began, attempts }) {
    if (!lossOf(this.#now, res) || !store.getChat(this.chatId) || !this.stays(res)) return null;
    const next = goingOn({ session, order, given, began, attempts });
    if (next) return { ...next, text: next.again ? next.text : next.text + alsoGiven(this.#picked), order, notice: T("The connection or the machine was gone. The chat goes on from where it stopped.") };
    res.stderr = [res.stderr, T("The connection or the machine was gone again and again.")].filter(Boolean).join("\n"); // the reason of the error
    return null;
  }
  /** The run is over and its row gone: the machine may forget it. */
  done() {
    if (runsThere.get(this.chatId) === this) runsThere.delete(this.chatId);
    this.#host?.close();
    for (const p of this.#processes) p.forget();
    if (this.#processes.length) void bringHome(this.chatId, this.inst);
  }
}

/** Its CLI runs there and thinks on without a connection; the model of any other provider works on this server, so its turn stands meanwhile (engine-run.js). */
export const thinksThere = (providerId) => providerId === "claude" || providerId === "codex";

/** Of the providers a subagent can be started with (providers/index.js agentHosts) those that can work there: the prompt, the list of the tool and
 *  the hint of a refusal name no other. Not to be told whether somebody is signed in is no reason; whose loop runs here needs nobody signed in there. */
export const hostsThere = (inst, hosts) => hosts.filter((h) => store.getMachine(inst.machineId)?.checks?.cli?.[h.id]?.signedIn !== false);

/** The files a CLI there reads, in the folder `at` below that of its chat, and in the spec the paths they have there. `served`: from the McpHost. → where the relays are */
export async function layFiles(spec, { chatId, at, providerId, files, served, signal = null }) {
  const inst = spec.instance;
  const file = (name, text) => put(inst.machineId, { in: "chats", rel: `${chatId}/${at}/${name}`, bytes: Buffer.from(text), private: true });
  const relay = relayFile();
  await Promise.all([files.bring(spec.input), layDown(inst, chatId, { provider: providerId, sid: spec.sessionId })]);
  signal?.throwIfAborted();
  spec.input = files.named(spec.input);
  const [host, relayThere] = await Promise.all([served, file(relay.name, relay.text)]);
  signal?.throwIfAborted();
  const tools = { ...host, relay: relayThere };
  spec.mcpThere = relayEntries(spec.mcpServers, tools);
  if (providerId !== "claude") return tools;
  const servers = Object.fromEntries(Object.entries(spec.mcpThere).map(([name, { inherits: _named, ...entry }]) => [name, entry]));
  let guard;
  [spec.systemPromptFile, spec.mcpConfigPath, [, guard]] = await Promise.all([file("system-prompt.md", spec.systemPrompt), file("mcp.json", JSON.stringify({ mcpServers: servers })),
    Promise.all(guardFiles().map(([name, text]) => file(name, text)))]);
  signal?.throwIfAborted();
  spec.bashGuardAt = { node: host.node, file: guard };
  return tools;
}

/** `signal`: the turn was stopped meanwhile, so nothing more of it may be laid down there or noted here. `folder`: from openFolder or, with `adopt`, folderAgain (belongings.js), before the prompt was written. */
export async function prepareRun(spec, { chat, providerId, startedAt, adopt = null, attempts = 0, given, folder = null, signal = null }) {
  const inst = spec.instance;
  const refusal = adopt ? null : refusalOf(inst.machineId);
  if (refusal) throw refusal;
  if (!machineOnline(inst.machineId)) throw offline(inst.machineId);
  if (!thinksThere(providerId)) return prepareEngineTurn(spec, { chat, startedAt, attempts, given, folder, signal });
  spec.addDirs = folder ? [folder.attachments, folder.outputs] : [];
  const files = new Files(inst, chat.id, adopt ? null : folder);
  const run = new Run(inst, { chatId: chat.id, startedAt, adopt, attempts, given, files });
  await dismissRunsOf(inst.machineId, chat.id, run.base); // one agent per chat in the folder, whatever an earlier server left there
  signal?.throwIfAborted();
  const served = run.serve(placed(inst, spec.mcpServers));
  if (adopt) { // what goes on has its files, and relays that wait for the host; the next process of this run (Codex) gets the same relays, never what this server starts
    if (adopt.tools) run.relaysAt(adopt.tools);
    spec.mcpThere = adopt.tools ? relayEntries(spec.mcpServers, adopt.tools) : {};
  } else {
    try { run.relaysAt(await layFiles(spec, { chatId: chat.id, at: "run", providerId, files, served, signal })); } catch (e) { run.done(); throw e; }
  }
  spec.instance = { ...inst, run };
  runsThere.set(chat.id, run);
  return run;
}
