// A subagent, an agent of a workflow or of the outer loop beside the turn of a chat on a connected machine. It works where the turn does, in the
// same folder, with files, tools and memory of its own (`prepareAgent`, called by runs/agents.js for every turn of it). What differs from the turn
// (run.js): nothing of it outlives this server. A new one finds no `active_runs` row for it, the machine ends it at its hello, and the chat is told as
// it is told of an agent on the server (runs/agents.js). So it needs no positions in a row and no taking up.
import crypto from "node:crypto";
import { T } from "../i18n.js";
import { machineMirror } from "../runs/session-location.js";
import * as store from "../store.js";
import { Files, bringHome } from "./belongings.js";
import { machineOnline, offline, refusalOf } from "./channel.js";
import { agentWorks } from "./copies.js";
import { lossOf } from "./go-on.js";
import { McpHost, RUN_KEY, newRunKey } from "./mcp-host.js";
import { prepareEngineAgent } from "./engine-run.js";
import { translating } from "./processes.js";
import { ENVIRONMENT, agentBase, layFiles, thinksThere } from "./run.js";
import { bringSession } from "./sessions.js";
import { placed } from "./tools.js";

class Agent {
  #base; #relayKey = newRunKey(); #host; #files; #child = null; #over; #providerId; #clock = null; #away = false;
  constructor(inst, { chatId, agentId, providerId, servers, files }) {
    this.inst = inst; this.chatId = chatId; this.#providerId = providerId; this.#files = files;
    this.#base = agentBase(chatId, agentId);
    this.#over = agentWorks(inst.copyId);
    this.codexHome = machineMirror(inst.machineId, "codex");
    this.#host = new McpHost(inst, { base: this.#base, chatId, key: this.#relayKey, files }, servers);
  }
  get served() { return this.#host.ready; }
  next() {
    return { key: `${this.#base}:${crypto.randomUUID()}`, purpose: "agent", chatId: this.chatId, runId: this.#base, env: { ...ENVIRONMENT, [RUN_KEY]: this.#relayKey } };
  }
  began(child) {
    this.#child = child;
    child.on("away", () => this.#stands(true));
    child.on("there", () => this.#stands(false));
    child.once("close", () => this.#stands(false));
  }
  turnBegan() {}
  get away() { return !machineOnline(this.inst.machineId); }
  translates(child) { translating(child, this.#files, { away: () => this.away, chatId: this.chatId }); }
  bringBack(threadId) { return threadId ? this.#bringSession(threadId) : Promise.resolve(); }
  async #bringSession(sid) {
    try { await bringSession(this.inst, this.#providerId, sid); } catch (e) { console.warn(`[machine] ${this.chatId}: session ${sid} of an agent not brought back: ${e?.message || e}`); }
  }
  /** `clock.stands()` when nobody can hear it any more, `clock.goes()` when it is heard again: a wait for the machine is no stall. */
  clocks(clock) { this.#clock = clock; if (this.#away) clock.stands(); }
  #stands(away) {
    if (this.#away === away) return;
    this.#away = away;
    if (away) this.#clock?.stands(); else this.#clock?.goes();
  }
  /** Why it ended, if not by itself: a sentence for its report, or "". */
  lossOf(res) {
    const lost = lossOf(this.#child, res);
    const name = store.getMachine(this.inst.machineId)?.name || this.inst.machineId;
    if (!lost) return this.#child?.end?.ended === "stopped" && !this.#child.killed ? T`It was stopped on ${name}.` : "";
    return lost === "machine" ? T`cbase on ${name} ended while it worked, and it with it.` : T`${name} lost its connection to the provider.`;
  }
  /** Its turn is over. What it remembers and what it made comes home behind it. */
  release(sessionId) {
    this.#host.close();
    this.#over();
    if (!this.#child || !machineOnline(this.inst.machineId)) return;
    if (sessionId) void this.#bringSession(sessionId);
    void bringHome(this.chatId, this.inst);
  }
}

/** Changes the spec of an agent as `prepareRun` does that of a turn. `folder`: from openFolder. → the spec, with `release(sessionId)` */
export async function prepareAgent(spec, { chat, agentId, providerId, folder }) {
  const { instance: inst } = spec;
  const refusal = refusalOf(inst.machineId);
  if (refusal) throw refusal;
  if (!machineOnline(inst.machineId)) throw offline(inst.machineId);
  if (!thinksThere(providerId)) return prepareEngineAgent(spec, { chat, base: agentBase(chat.id, agentId), folder });
  spec.addDirs = [folder.attachments, folder.outputs];
  const files = new Files(inst, chat.id, folder);
  const agent = new Agent(inst, { chatId: chat.id, agentId, providerId, servers: placed(inst, spec.mcpServers), files });
  try { await layFiles(spec, { chatId: chat.id, at: `run/agent-${agentId}`, providerId, files, served: agent.served }); } catch (e) { agent.release(); throw e; }
  return Object.assign(spec, { instance: { ...inst, run: agent }, release: (sessionId) => agent.release(sessionId) });
}
