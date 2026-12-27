// The bench of a chat of OpenRouter on a connected machine: machine-bench.mjs with the fake endpoint of the provider. Its model does what the test
// writes down, one entry of `rounds` for each request of the loop, in their order; without one it says "done":
//   { tools: [[name, input], …] }    calls of tools, with the ids "call-<n>" counted over the test · { text }
// or `rounds` is one function of the request: that is how several loops at once are told apart.
// `calls(rows)`: from the history → [{ id, name, input, result, isError }]. `asked(n)`: when request n (from 1) has come. A command stands at a gate of the
// bench with `gate(name)`: `reached(name)`, `open(name)`.
import path from "node:path";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";

export const bash = (command, more = {}) => ["Bash", { command, ...more }];

/** What `rounds` stands for as the option `engine` of the harness, and what it has seen. `anew`: the provider numbers its calls anew in every answer. */
export function modelOf(rounds, { anew = false } = {}) {
  let n = 0;
  const seen = [];
  const round = async (request) => {
    seen.push(request);
    const next = typeof rounds === "function" ? rounds : rounds.shift();
    const said = typeof next === "function" ? await next(request) : next;
    if (!said) return { text: "done" };
    if (!said.tools) return said;
    return { toolCalls: said.tools.map(([name, input], i) => ({ id: anew ? `call_${i}` : `call-${++n}`, name, arguments: input })), ...(said.usage ? { usage: said.usage } : {}) };
  };
  return { seen, engine: { round } };
}

/** `more.provider`: of the chat, if it is not one of OpenRouter; its agents may be. */
export function withEngineThere(rounds, run, { provider = "openrouter", anew = false, ...options } = {}) {
  const { seen, engine } = modelOf(rounds, { anew });
  return withChatThere(provider, async (b) => {
    const calls = async () => {
      const all = [];
      for (const m of await b.messages()) {
        if (m.role === "tool") { const { id, name, input } = JSON.parse(m.text); all.push({ id, name, input }); }
        else if (m.role === "tool_result") { const { id, result, isError } = JSON.parse(m.text); const c = all.findLast((x) => x.id === id && !("result" in x)); if (c) Object.assign(c, { result: typeof result === "string" ? result : JSON.stringify(result), isError: Boolean(isError) }); else all.push({ id, stray: true }); }
      }
      return all;
    };
    // The first event of the stream says what is open in the chat.
    const approvals = async () => {
      const end = new AbortController();
      const reader = (await fetch(`${b.base}/api/chats/${b.chat.id}/stream`, { signal: end.signal })).body.getReader();
      try {
        let text = "";
        for (;;) { text += Buffer.from((await reader.read()).value || []).toString("latin1"); const m = /^data: (.*connected.*)$/m.exec(text); if (m) return JSON.parse(m[1]).approvals; }
      } finally { end.abort(); }
    };
    await run({
      ...b, seen, calls, card: () => waitForTruthy(async () => (await approvals())[0], "a card stands"),
      asked: (k) => waitForTruthy(() => seen.length >= k, `request ${k} of the loop`),
      gate: (name) => `touch '${path.join(b.machine.home, "gates", `${name}.waiting`)}'; while [ ! -e '${path.join(b.machine.home, "gates", name)}' ]; do sleep 0.02; done`,
      ended: () => waitForTruthy(async () => (await b.messages()).some((m) => m.role === "assistant" && m.text === "done"), "the last word of the turn").then(() => b.over()),
    });
  }, { engine, ...options });
}
/** The last thing a request says to the model, and its system prompt. */
export const lastOf = (request) => { const m = request.messages.at(-1); return typeof m.content === "string" ? m.content : JSON.stringify(m.content); };
export const systemOf = (request) => request.messages[0].content;
/** The results as the model got them in `request`: tool_call_id → text. */
export const resultsIn = (request) => Object.fromEntries(request.messages.filter((m) => m.role === "tool").map((m) => [m.tool_call_id, typeof m.content === "string" ? m.content : JSON.stringify(m.content)]));
