// What the store keeps of a subagent, and the way back: the image agent-runtime.js deposits at every sign of life, and the record it
// begins with when it picks an agent up from there.
import { createUsageTally } from "../usage-tally.js";
import { effortSavable } from "../workflows.js";
import { isFirstAccount } from "./accounts.js";
import { consumptionPlus } from "./connectors/consumption.js";
import { mcpOfTheType } from "./contract.js";

/** `parkReason` of an agent that waits for a sign-in: parked without a date (agent-runtime.js park). */
export const LOGIN = "login";
/** The report of an agent that ended without a word. */
export const NO_REPORT = "(no Report)";

/** Does the agent of this image live on after a restart? It is parked, and something brings it back: a date, or the answer to a sign-in. */
export const parkedGoesOn = (image) => image?.state === "parked" && (Number(image.parkedUntil) > 0 || image.parkReason === LOGIN);

// The state in the table: an ended one is `finished` (failed and stopped included — status and originator stand
// beside it), a parked one `parked`, everything else `running`. "orphaned" is only set by the restart (runs/agents.js).
const stateOf = (rec) => (rec.settled ? "finished" : rec.status === "parked" ? "parked" : "running");
// What a resumption needs, and no more: the history goes row by row (row), runtime things (child, waiters, alarm,
// counters) not at all. The session: the last turn's, otherwise the one the running turn already reported.
export const pasteboardImage = (rec) => ({
  agentId: rec.agentId, name: rec.name, type: rec.type, description: rec.description, prompt: rec.prompt,
  provider: rec.provider, model: rec.model, ...(rec.effort ? { effort: rec.effort } : {}), sessionId: rec.sessionId || rec.sessionLive || "",
  state: stateOf(rec), status: rec.status, stoppedOf: rec.stoppedOf || "",
  background: rec.background, inheritContext: rec.inheritContext, cwd: rec.cwd, worktree: rec.worktree || null,
  ...(rec.worktreeRepo ? { worktreeRepo: rec.worktreeRepo } : {}),
  ...(isFirstAccount(rec.account) ? {} : { account: rec.account }), // whose its last turn is; only of a further one, for the same reason
  ...(rec.instance ? { instance: rec.instance } : {}), // only with an instance — without, the image stays byte-equal
  parentToolUseId: rec.parentToolUseId, outputFile: rec.outputFile, tools: rec.tools ?? null, skills: rec.skills,
  ...(rec.outputMissing ? { outputMissing: rec.outputMissing } : {}), // only if the file is missing — otherwise the image stays byte-equal
  systemPrompt: rec.systemPrompt, depth: rec.depth, parentAgent: rec.parentAgent, parentSet: rec.parentSet ?? null, ...(rec.mcp ? { mcp: rec.mcp } : {}),
  startedAt: rec.startedAt, ...(rec.begunAt ? { begunAt: rec.begunAt } : {}), endedAt: rec.endedAt, text: rec.text, error: rec.error, notes: rec.notes,
  toolUses: rec.toolUses, usage: rec.usage, billing: rec.billing,
  // A parked one carries when it continues: from that the restart sets its alarm again (pickUp). Only on a parked
  // one — every other row stays as it was.
  ...(rec.status === "parked" ? { parkedUntil: rec.parkedUntil, resetsAt: rec.resetsAt || 0, parkAttempts: rec.parkAttempts, ...(rec.parkReason ? { parkReason: rec.parkReason } : {}), ...(typeof rec.parkMeasured === "boolean" ? { parkMeasured: rec.parkMeasured } : {}), ...supplyLaterImage(rec) } : {}),
  // The not yet booked consumption of a PARKED one (its turn ended at the limit, booking happens at its end) —
  // otherwise a crash would lose it. Only then; every other image stays byte-equal. If its core closes with the
  // server, the owner books it and takes it out of the stored image in ONE write (runs/agents.js bookConsumption).
  ...(rec.status === "parked" && rec.open ? { open: rec.open } : {}),
  // … and of one of the loop engine in the middle of its turn, with every round (agent-runtime.js `onUsage`): no session file has it.
  ...(rec.soFar ? { open: consumptionPlus(rec.open, rec.soFar), billing: "metered" } : {}),
});
// What a PARKED one still gets supplied later — only the answer to its sign-in (`login`, vault/) and the messages to workflow agents
// (with `messageId`, dynworkflows/message.js): a message promised for after its turn lived only in memory and was lost by a restart
// during parking — the journal cannot tell whether it already went into the session in an earlier turn. Without
// such entries the image stays byte-equal.
function supplyLaterImage(rec) {
  const list = (rec.supplyLater || []).filter((e) => e?.messageId || e?.login).map((e) => ({
    ...(e.login ? { login: true, ...(e.atGate ? { atGate: true } : {}) } : { messageId: String(e.messageId), from: e.from === "human" ? "human" : "agent", raw: String(e.raw ?? "") }), text: String(e.text ?? ""),
    ...(e.onResumption === true ? { onResumption: true } : {}),
  }));
  return list.length ? { supplyLater: list } : {};
}
export const supplyLaterFromImage = (image) => (Array.isArray(image?.supplyLater) ? image.supplyLater : []).filter((e) => e?.messageId || e?.login).map((e) => ({
  kind: "message", ...(e.login ? { login: true, ...(e.atGate ? { atGate: true } : {}) } : { messageId: String(e.messageId), from: e.from === "human" ? "human" : "agent", raw: String(e.raw ?? "") }), text: String(e.text ?? ""),
  ...(e.onResumption === true ? { onResumption: true } : {}),
}));

/** The record of an agent picked up from its image; it stands like a finished one (pickUp makes a parked one live again). */
export function recordFromImage(agentId, image, { parentProvider, cwd, defaultModel, metered }) {
  const rows = Array.isArray(image.rows) ? image.rows.map((r) => ({ role: String(r.role), text: String(r.text ?? "") })) : [];
  return {
    agentId,
    name: String(image.name || agentId),
    type: String(image.type || "general-purpose"),
    description: String(image.description || ""),
    prompt: String(image.prompt || ""),
    background: true,
    inheritContext: Boolean(image.inheritContext),
    // An orphaned one stood in the middle of its work — for the resumption it counts like an ended one, the reason
    // is in the report; a finished one keeps its status.
    status: image.state === "orphaned" ? "stopped" : String(image.status || "completed"),
    startedAt: Number(image.startedAt) || Date.now(),
    begunAt: Number(image.begunAt) || 0, // only of one that was continued since (agent-runtime.js send)
    endedAt: Number(image.endedAt) || Date.now(),
    provider: String(image.provider || parentProvider),
    account: String(image.account || ""),
    // An old image carries "" without a model — it then ran with its provider's default. It resumes with that.
    model: String(image.model || "") || String(defaultModel(String(image.provider || parentProvider)) || ""),
    effort: effortSavable(image.effort).kind === "level" ? image.effort : "",
    cwd: String(image.cwd || cwd),
    // The instance of its image, not that of the core picking it up (resume and orphan notice hit the same one).
    instance: typeof image.instance === "string" && image.instance ? image.instance : null,
    worktree: image.worktree || null,
    // An image from the server end carries the repo only in the worktree — without this fallback a cleaned-up
    // worktree agent would not be resumable after a restart.
    worktreeRepo: String(image.worktreeRepo || image.worktree?.repo || ""),
    sessionId: String(image.sessionId || ""),
    sessionLive: "",
    text: String(image.text || ""),
    stderr: "",
    turnError: "",
    error: image.state === "orphaned" ? "Interrupted by a restart of cbase." : String(image.error || ""),
    notes: String(image.notes || ""),
    rows,
    toolUses: Number(image.toolUses) || 0,
    usage: { input: 0, output: 0, cached: 0, ...(image.usage || {}) },
    billing: image.billing === "metered" || metered(String(image.provider || parentProvider)) ? "metered" : "subscription",
    tally: createUsageTally(),
    waiters: [],
    front: null,
    deadlineMs: 0,
    settled: true,
    child: null,
    killRequested: false,
    wakeupOff: null,
    parkedUntil: 0,
    resetsAt: 0,
    parkAttempts: 0,
    parkReason: "",
    lastInput: String(image.prompt || ""),
    resumed: false,
    supplyLater: [],
    supplyLaterReason: "",
    // See control: a picked-up one already had processes.
    controlled: [],
    beforeStart: [],
    firstProcess: true,
    completion: false,
    stoppedOf: String(image.stoppedOf || ""),
    parentToolUseId: String(image.parentToolUseId || `agent:${agentId}`),
    outputFile: String(image.outputFile || ""),
    outputMissing: String(image.outputMissing || ""),
    tools: Array.isArray(image.tools) ? image.tools.map(String) : null,
    skills: Array.isArray(image.skills) ? image.skills : [],
    systemPrompt: String(image.systemPrompt || ""),
    depth: Math.max(1, Number(image.depth) || 1),
    parentAgent: String(image.parentAgent || ""),
    parentSet: image.parentSet ?? null, mcp: mcpOfTheType(image),
    pickedUp: true,
  };
}
