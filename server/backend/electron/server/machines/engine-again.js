// A turn whose loop ran on this server (engine-run.js) and ended with it. What was said and done stands in the history; what is open are the calls without
// a result. Nothing of the order is given again: each open call gets its result, once, then the turn goes on with one sentence (go-on.js).
//   A COMMAND of Bash went on there under a key of its own, whatever became of this server. It is waited for and heard from the beginning, also when it
//   ended meanwhile; without a connection that waits too. Its row is written before the machine forgets the command, and a call that has its row is not
//   asked for any more: so a second restart in between takes nothing twice.
//   ANYTHING ELSE (a file, a tool of cbase) ended with the server or a moment later, and nobody heard it. The answer says so: the agent looks first.
//   WHAT HAD NOT BEGUN, because it waited for a yes, a hook or the machine (engine-run.js `at`), did not run, and that is certain.
//   THE HOOKS behind a command (PostToolUse) run here as they would have run there. If they had begun already they do not run again, and the answer says so.
//
//   openCalls(r)              the calls of the turn of the row `r` without a result, in their order → [{ id, name, input }]
//   settleCalls(r, inst)      → { over, stop() }: `over` resolves when each has its result; `stop` ends the commands and waits for nobody
import { boundResult, resolveCwd } from "../runs/system-prompt.js";
import { sse } from "../runtime/sse.js";
import { inProject } from "../runtime/inProject.js";
import { timeoutOf } from "../providers/tool-runtime.js";
import { afterTool, matchingHooks, withNote } from "../providers/hook-run.js";
import { heard } from "../providers/tools-there.js";
import * as store from "../store.js";
import { loadAgentHooks } from "../toolchain/profiles.js";
import { dismiss, machineOnline, toolKeys } from "./channel.js";
import { ENGINE, Engine, keyOfCall } from "./engine-run.js";
import { keyParts } from "./run.js";

export const isEngineTurn = (r) => Boolean(r.machineKey?.endsWith(`:${ENGINE}`));

const json = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
export function openCalls(r) {
  const open = new Map();
  for (const row of store.messagesOf(r.chatId, ["tool", "tool_result"], r.turnAfter ? { after: r.turnAfter } : { since: r.startedAt })) {
    if (row.role === "tool") { const { id, name, input, parent } = json(row.text); if (id && !parent) open.set(id, { id, name, input: input || {} }); }
    else if (row.role === "tool_result") open.delete(json(row.text).id);
  }
  return [...open.values()];
}
const NOT_HEARD = (name) => `(cbase was restarted while ${name} ran, and its answer is lost. It is not certain whether it was done: look at the current state before you do it again.)`;
const NOT_BEGUN = (name) => `(cbase was restarted while ${name} waited for a yes, a hook or the machine. It did not run: call it again if it is still needed.)`;
const AGENT_BEGAN = (agentId) => `(cbase was restarted while this call ran. The subagent began, with the agentId ${agentId}: cbase_agent_output says what became of it and has its report.)`;
const HOOKS_BEGAN = (name) => `[cbase was restarted while the PostToolUse hooks for ${name} ran. They are not run again, and what they said is lost.]`;

/** The commands of this turn that still stand there end, but for those in `but`. Without a connection the machine ends them at its next contact. */
export function endCommands(r, but = []) {
  if (!machineOnline(r.machineId)) return;
  for (const key of toolKeys(r.machineId, keyParts(r.machineKey).base)) if (!but.includes(key)) dismiss(r.machineId, key);
}

export function settleCalls(r, inst) {
  const { base } = keyParts(r.machineKey);
  const stop = new AbortController();
  const steps = { ...r.machineGiven.steps }, hooks = loadAgentHooks();
  const engine = new Engine(inst, { chatId: r.chatId, base }); // the machine hears that the turn goes on, and hooks wait for it like those of the turn
  const wrote = (id, { content, isError }) => {
    store.addMessage(r.chatId, "tool_result", JSON.stringify({ id, result: boundResult(content), isError }));
    sse(r.chatId, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: boundResult(content), is_error: isError }] } });
  };
  const again = (key) => {
    const run = { next: () => ({ key, purpose: "tool", chatId: r.chatId, runId: base, attach: true, keep: true }), began: (child) => engine.began(child) };
    return inProject({ ...inst, run }, "shell", [], { cwd: inst.root });
  };
  const one = async ({ id, name, input }, key) => {
    if (!key) {
      const agent = name === "mcp__cbase__cbase_agent" ? store.timelineSubagentOfBlock(r.chatId, id) : null;
      const content = steps[id] === "waits" ? NOT_BEGUN(name) : agent ? AGENT_BEGAN(agent) : NOT_HEARD(name);
      wrote(id, { content, isError: true });
      return;
    }
    const child = again(key);
    let result = await heard(child, { timeoutMs: timeoutOf(input), signal: stop.signal, name: store.getMachine(r.machineId)?.name || r.machineId });
    if (steps[id] === "hooks") result = { ...result, content: withNote(result.content, HOOKS_BEGAN(name)) };
    else if (!stop.signal.aborted && matchingHooks(hooks, "PostToolUse", name).length) {
      steps[id] = "hooks";
      store.setActiveRunGiven(r.chatId, { ...r.machineGiven, steps });
      result = await afterTool(result, { name, args: input }, { hooks, instance: { ...inst, run: engine }, cwd: resolveCwd(store.getChat(r.chatId), { instance: inst }), signal: stop.signal });
    }
    if (!stop.signal.aborted) wrote(id, result);
    if (child.end) child.forget(); else child.once("close", () => child.forget());
  };
  const keys = toolKeys(r.machineId, base);
  const calls = openCalls(r).map((call) => [call, call.name === "Bash" && steps[call.id] !== "waits" ? keyOfCall(keys, call.id) : undefined]);
  endCommands(r, calls.map(([, key]) => key)); // whose result is written, and hooks: nobody hears them any more
  const over = Promise.all(calls.map(([call, key]) => one(call, key))).finally(() => engine.close());
  return { over, stop: () => stop.abort() };
}
