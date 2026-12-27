// A turn, or an agent beside it, whose LOOP runs on this server (OpenRouter) while the chat works on a connected machine. The key of the provider, its
// requests, the tools of cbase and the MCP servers stay here; files, search, Bash, hooks and monitors are there. run.js and agent.js build what a CLI
// there needs; here is what the loop needs instead: `spec.instance.run`, an `EngineTurn` or `EngineAgent`.
//
//   there(signal)            resolves when there is a connection. The loop asks before every request to the provider and before every tool, so without one
//                            the running command ends there and nothing new begins. Rejects when nobody will come back (stopped, removed), nobody
//                            allows it any more, or `signal` says stop
//   whenThere(fn, signal)    the same around a start: one that found no connection has done nothing and is made once more
//   command(id, deadlineMs)  the instance that starts the command of the tool call `id` · hook(deadlineMs) the same for a hook
//   at(id, step)             how far the call `id` is, noted before it is so: "waits" (for a yes, a hook, the machine), "begun", "hooks" (it is through, and what is
//                            to run behind it runs). A server that finds the call open knows by it whether it ran, and runs no hook twice (engine-again.js)
//   settled(id)              the result of that call is written down: only now the machine forgets it. An earlier end of this server finds it there
//   carried(text, signal)    what a tool of cbase answers: the files it names lie there, and its paths are those of the machine (belongings.js `carry`)
//   asHere(text)             the same the other way round: a text of the machine with the paths of this server, for the history
//   name, system             of the machine, for the prompt and the answers
//
// THE KEYS are `<base>:bash-<n>-<call>`, n counting the commands of the run: some providers number their calls anew in every round. A server that ended
// in the middle leaves the command alone; the next one takes over its result and goes on with the turn (engine-again.js). For that the row in
// `active_runs` names `<base>:engine`: no process has this name, it says whose keys these are. An agent has no row, so its commands end with this server.
//
// NOTHING OF THIS SERVER GOES ALONG: a start carries the values a caller names, never the environment of this process (runtime/inProject.js), and the
// words the loop sends to its provider never pass here.
import crypto from "node:crypto";
import { withAccounts } from "../providers/account-environment.js";
import { instanceForChat } from "../runs/instance.js";
import { placeGone, runsThere } from "../runs/machine-run.js";
import { digestKept } from "../runs/tree.js";
import { machineMirror } from "../runs/session-location.js";
import * as store from "../store.js";
import { Files, bringHome, layDown } from "./belongings.js";
import { dismissRunsOf, machineOnline, onArrival, onDeparture, onGone, turnWorks } from "./channel.js";
import { agentWorks } from "./copies.js";
import { refusalAt } from "./permission.js";
import { diskFull, endUnproved, translating } from "./processes.js";
import { systemText } from "./prompt.js";
import { placed } from "./tools.js";

export const ENGINE = "engine";
const nameOfCall = (id) => crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 16);
/** Of these keys the one of the call `id` that was started last, or undefined. */
export const keyOfCall = (keys, id) => keys.map((key) => [key, /:bash-(\d+)-([0-9a-f]{16})$/.exec(key)]).filter(([, m]) => m?.[2] === nameOfCall(id)).sort((a, b) => b[1][1] - a[1][1])[0]?.[0];

/** Without `files`: whoever only starts and waits (engine-again.js). */
export class Engine {
  #base; #files; #n = 0; #calls = new Map(); #running = new Set(); #over = new AbortController();
  constructor(inst, { chatId, base, files = null }) {
    this.inst = inst; this.chatId = chatId; this.#base = base; this.#files = files;
    this.codexHome = machineMirror(inst.machineId, "codex");
    turnWorks(inst.machineId, base, true);
  }
  get base() { return this.#base; }
  get name() { return store.getMachine(this.inst.machineId)?.name || this.inst.machineId; }
  get system() { return systemText(store.getMachine(this.inst.machineId)); }
  get away() { return !machineOnline(this.inst.machineId); }

  there(signal = null) {
    const { machineId, projectId, workspaceId } = this.inst;
    let gone = false; // whoever says so may do it before its row goes
    const verdict = () => {
      if (signal?.aborted) return Object.assign(new Error("Aborted."), { code: "ABORTED" });
      if (this.#over.signal.aborted) return new Error(placeGone());
      const no = refusalAt(machineId, { projectId, workspaceId });
      return no?.code === "MACHINE_OFFLINE" && !gone && store.getMachine(machineId) ? "wait" : no;
    };
    return new Promise((resolve, reject) => {
      const offs = [];
      const ask = () => {
        const no = verdict();
        if (no === "wait") return false;
        for (const off of offs) off();
        if (no) reject(no); else resolve();
        return true;
      };
      if (ask()) return;
      const heard = (id) => { if (id === machineId) ask(); };
      offs.push(onArrival(heard), onGone((id) => { if (id === machineId) { gone = true; ask(); } }));
      for (const s of [signal, this.#over.signal]) { s?.addEventListener("abort", ask); offs.push(() => s?.removeEventListener("abort", ask)); }
    });
  }
  async whenThere(fn, signal = null) {
    for (;;) {
      await this.there(signal);
      try { return await fn(); } catch (e) { if (e?.code !== "MACHINE_OFFLINE" || signal?.aborted) throw e; }
    }
  }

  #start(key, deadlineMs, began, more = {}) {
    return { ...this.inst, run: { name: this.name, next: () => ({ key: `${this.#base}:${key}`, purpose: "tool", chatId: this.chatId, runId: this.#base, deadlineMs, ...more }), began: (child) => { this.#track(child); began?.(child); } } };
  }
  command(id, deadlineMs) {
    return this.#start(`bash-${++this.#n}-${nameOfCall(id)}`, deadlineMs, (child) => this.#calls.set(id, [...(this.#calls.get(id) || []), child]), { keep: true });
  }
  hook(deadlineMs) { return this.#start(`hook-${crypto.randomUUID()}`, deadlineMs); }
  /** Whoever starts something by the instance of the run itself. */
  next() { return this.hook(null).run.next(); }
  began(child) { this.#track(child); }
  #track(child) {
    this.#running.add(child);
    child.once("exit", () => this.#running.delete(child));
    child.on("paused", (reason) => { if (reason === "disk") diskFull(this); });
    if (child.unproved) endUnproved(this); else child.once("unproved", () => endUnproved(this));
  }
  at() {} // nobody finds the calls of an agent
  settled(id) {
    for (const child of this.#calls.get(id) || []) if (child.end) child.forget(); else child.once("close", () => child.forget());
    this.#calls.delete(id);
  }

  async carried(text, signal = null) {
    if (!this.#files.names(text)) return text;
    try { return await this.whenThere(() => this.#files.carry(text), signal); } catch (e) {
      if (signal?.aborted) throw e;
      console.warn(`[machine] ${this.chatId}: files of an answer did not arrive: ${e?.message || e}`);
      return this.#files.without(text);
    }
  }
  asHere(text) { return this.#files.here(text); }
  translates(child, arrived) { translating(child, this.#files, { away: () => this.away, chatId: this.chatId, arrived }); }
  bringBack() { return Promise.resolve(); } // it has no session of its own: its memory is the history of the chat
  /** The machine may never come back, or its folder is no longer the chat's. */
  giveUp() { this.#over.abort(); for (const child of [...this.#running]) child.giveUp(); }
  close() {
    this.#over.abort();
    for (const id of [...this.#calls.keys()]) this.settled(id);
    turnWorks(this.inst.machineId, this.#base, false);
  }
}

/** As `Run` in run.js, for whoever asks a turn about its machine. */
export class EngineTurn extends Engine {
  #read = false; #given; #steps = {};
  constructor(inst, { startedAt, attempts, given, ...o }) {
    super(inst, { ...o, base: `${o.chatId}:${startedAt}` });
    this.attempts = attempts; this.#given = given;
    this.#note();
  }
  #note(turn) { store.setActiveRunMachine(this.chatId, { key: `${this.base}:${ENGINE}`, at: 0, input: 0, attempts: this.attempts, place: this.inst, began: this.#read, given: this.#givenNow, ...turn }); }
  get #givenNow() { return { ...this.#given, digest: digestKept(this.chatId), steps: this.#steps }; }
  noteAgain() { store.setActiveRunGiven(this.chatId, this.#givenNow); }
  at(id, step) { this.#steps[id] = step; this.noteAgain(); }
  settled(id) { super.settled(id); delete this.#steps[id]; }
  asks() { return () => {}; } // the wrapper that asks ends with this server, and its call with it
  get hasBegun() { return this.#read; }
  get hasProcess() { return true; } // its row stands: the loop itself waits for the machine
  /** The input stands in the history: from here on a new server goes on instead of giving it once more. */
  turnBegan() {
    if (this.#read) return;
    this.#read = true;
    try { store.setActiveRunBegan(this.chatId); } catch (e) { console.error(`[machine] ${this.chatId}: not noted:`, e?.message || e); }
  }
  /** As in run.js. The loop has nothing on the machine yet when a turn begins, so the row says all of it. */
  takesOver() {
    this.#note({ attempts: 0, began: false });
    return () => { this.attempts = 0; this.#read = false; void bringHome(this.chatId, this.inst); };
  }
  stays(res) {
    const chat = store.getChat(this.chatId);
    if (chat && instanceForChat(chat).instance?.copyId === this.inst.copyId) return true;
    res.stderr = placeGone();
    return false;
  }
  goOn() { return null; } // nothing there carries the turn: the loop itself waited for the machine
  done() {
    if (runsThere.get(this.chatId) === this) runsThere.delete(this.chatId);
    this.close();
    void bringHome(this.chatId, this.inst);
  }
}

/** As `Agent` in agent.js. */
export class EngineAgent extends Engine {
  #over; #clock = null; #offs;
  constructor(inst, o) {
    super(inst, o);
    this.#over = agentWorks(inst.copyId);
    const heard = (what) => (id) => { if (id === inst.machineId) this.#clock?.[what](); };
    this.#offs = [onDeparture(heard("stands")), onArrival(heard("goes"))];
  }
  turnBegan() {}
  clocks(clock) { this.#clock = clock; if (this.away) clock.stands(); }
  lossOf() { return ""; } // what was lost there stands in the answer of the tool, and the loop went on
  release() {
    for (const off of this.#offs) off();
    this.close();
    this.#over();
    if (!this.away) void bringHome(this.chatId, this.inst);
  }
}

/** The spec of a run whose loop is here: its files lie there, and every path it is told is one of the machine. */
async function belongings(spec, { chatId, folder }) {
  const { instance: inst } = spec;
  const files = new Files(inst, chatId, folder);
  spec.addDirs = [folder.attachments, folder.outputs];
  // The history names files of the chat by their place on this server.
  const told = (m) => m.role === "user" && typeof m.content === "string";
  const history = spec.transcript || [];
  await Promise.all([files.bring([spec.input, ...history.filter(told).map((m) => m.content)].join("\n")), layDown(inst, chatId)]);
  spec.input = files.named(spec.input);
  spec.transcript = history.map((m) => (told(m) ? { ...m, content: files.named(m.content) } : m));
  // Its MCP servers run where they run for every chat of the project, never there (tools.js). One whose container stopped meanwhile (`later`) is not started
  // beside this server instead: it is missing in this turn.
  spec.mcpServers = Object.fromEntries(Object.entries(placed(inst, spec.mcpServers || {})).filter(([, e]) => !e.later).map(([name, { cwd, container = null, ...entry }]) =>
    [name, { ...entry, place: { cwd, instance: container, env: withAccounts(process.env, spec.workspaceId, container) } }]));
  return files;
}

export async function prepareEngineTurn(spec, { chat, startedAt, attempts, given, folder, signal = null }) {
  const { instance: inst } = spec;
  const files = await belongings(spec, { chatId: chat.id, folder });
  signal?.throwIfAborted();
  await dismissRunsOf(inst.machineId, chat.id, `${chat.id}:${startedAt}`);
  signal?.throwIfAborted(); // stopped meanwhile: the row may be that of the next turn already
  const run = new EngineTurn(inst, { chatId: chat.id, startedAt, attempts, given, files });
  spec.instance = { ...inst, run };
  runsThere.set(chat.id, run);
  return run;
}

export async function prepareEngineAgent(spec, { chat, base, folder }) {
  const { instance: inst } = spec;
  const files = await belongings(spec, { chatId: chat.id, folder });
  const agent = new EngineAgent(inst, { chatId: chat.id, base, files });
  return Object.assign(spec, { instance: { ...inst, run: agent }, release: () => agent.release() });
}
