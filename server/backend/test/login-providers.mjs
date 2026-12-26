// One play for the fakes of all three providers: whoever is asked, main agent or not, does what stands behind "DO:" in its input, one tool after
// the other, and ends its turn. Used by login-agents.mjs, which describes the operations (DO, LOGIN, AGENT, WF).
//   { w, args, tag? }   a tool of cbase; its answer is kept in `result-<tag>`. `line`: the result line comes only once this gate is open
//   { gate }            holds there until the test opens it
//   { limit }           the usage limit, the first time; whoever comes back passes it over
// Every input is noted in `main-inputs` or `sub-inputs` with the session it arrived in. What belongs to one provider alone:
//   Claude      reads its input from stdin, also in the middle of a turn
//   Codex       one process per turn (`exec`, `exec resume <id>`), the MCP server from its `-c` arguments, the job as the last argument
//   OpenRouter  has no process and no session: a request holds everything there is. Its session is therefore named after the task in the FIRST
//               message of the request — whoever has lost its task is in no session (`sub-lost`) — and `twice` says that its input stands in it twice
import fs from "node:fs";
import path from "node:path";
import { PREFIX_END } from "../electron/server/providers/connectors/codex-prefix.js";
import { LOCATION, fakeClaude } from "./agent-harness.mjs";
import { RIPCORD } from "./ripcord.mjs";

export const PROVIDERS = ["claude", "codex", "openrouter"];
/** The fields of a chat with this provider. */
export const MODELS = {
  claude: { provider: "claude", model: "claude-opus-5-5" },
  codex: { provider: "codex", model: "gpt-5.6-sol" },
  openrouter: { provider: "openrouter", model: "m1" },
};
const VERDICT = '{"achieved": true, "note": "ok"}', JUDGE = "You soberly check";

// Plain functions that also stand as text in the scripts of the two CLIs. The first message of a child chat is escaped, and the instructions of
// a scheduled job stand in the system prompt.
function opsOf(text, system) {
  const job = (/^(\[.*\]\s*)?(Scheduled run|Geplanter Lauf)/m.test(text) ? system : text).replaceAll("&quot;", String.fromCharCode(34));
  const at = job.indexOf("DO:[");
  return at < 0 || text.includes("<task-notification>") ? [] : JSON.parse(job.slice(at + 3, job.lastIndexOf(":OD")));
}
const tagOf = (text) => (/\{TAG:(\w+)\}/.exec(text) || [])[1];
const heardIn = (text) => (/"status":"(\w+)"/.exec(text) || [])[1];
/** Its last word. A session ending in `mute` says nothing to the answer, one in `silent` not even when asked again. `words`: the main agent says something else in its first turn than in the turn that reads a report. */
function lastWord(who, session, text, words) {
  const heard = heardIn(text);
  if (/(mute|silent)$/.test(session) && heard || /silent$/.test(session) && !text.includes("DO:[")) return "";
  const more = !words || who !== "main" ? "" : text.includes("<task-notification>") ? " LAST-WORD: 42 euro" : " FIRST-WORD: I wait";
  return who + " " + (heard ? "heard " + heard : "turn over") + " in " + session + more;
}
const SHARED = `
${opsOf}
const tagOf = ${tagOf};
const heardIn = ${heardIn};
${lastWord}
const noteInput = (who, session, resumed, text) => fs.appendFileSync(path.join(LOCATION, who + "-inputs"), JSON.stringify({ session, resumed, text }) + "\\n");`;

const claudeBody = (who, words) => `${SHARED}
  const session = arg("--resume") || ("${who}-" + (tagOf(text) || "main"));
  noteInput("${who}", session, Boolean(arg("--resume")), text);
  say({ type: "system", subtype: "init", session_id: session });
  for (const [i, op] of opsOf(text, joined).entries()) {
    if (op.gate) { await gate(op.gate); continue; }
    if (op.limit && arg("--resume")) continue;
    if (op.limit) { process.stderr.write("Claude usage limit reached · resets at " + new Date(Date.now() + 3600000).toISOString() + "\\n"); process.exit(1); }
    const id = "toolu_" + (op.tag || i) + "_" + process.pid;
    say({ type: "assistant", message: { id: "m-" + id, content: [{ type: "tool_use", id, name: "mcp__cbase__" + op.w, input: op.args }] } });
    let t = "";
    try { t = textOf(await mcpCall(op.w, op.args)); } catch (e) { t = "ERROR " + (e && e.message ? e.message : String(e)); }
    if (op.tag) fs.writeFileSync(path.join(LOCATION, "result-" + op.tag), t);
    if (op.line) await gate(op.line);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: t }] } });
  }
  if (heardIn(text) && session.endsWith("held")) await gate(session); // answered, and at work
  const word = lastWord("${who}", session, text, ${Boolean(words)});
  say({ type: "assistant", message: { id: "end-" + process.pid + "-" + turn, content: [{ type: "text", text: word }] } });
  finished();
  say({ type: "result", result: word, session_id: session });`;
const claude = ({ words }) => fakeClaude({ main: claudeBody("main", words), sub: claudeBody("sub", words), oneshot: `respond(prompt.includes("${JUDGE}") ? '${VERDICT}' : "Title");` });

const codex = ({ words }) => `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawn } = require("node:child_process");
const LOCATION = ${JSON.stringify(LOCATION)};
${RIPCORD}
try { fs.writeFileSync(path.join(LOCATION, "pids", String(process.pid)), "codex"); } catch {}
${SHARED}
const say = (o) => console.log(JSON.stringify(o));
const write = (name, text) => { const f = path.join(LOCATION, name); fs.writeFileSync(f + ".part-" + process.pid, text); fs.renameSync(f + ".part-" + process.pid, f); };
const gate = (name) => {
  const f = path.join(LOCATION, "gates", name);
  try { fs.writeFileSync(f + ".waiting", String(process.pid)); } catch {}
  return new Promise((r) => { const t = setInterval(() => { if (fs.existsSync(f)) { clearInterval(t); r(); } }, 20); });
};
const argv = process.argv.slice(2), prompt = argv.at(-1);
/** The entry of the cbase server as Codex reads it: values and tables from -c, names in env_vars from its own environment. */
function server() {
  const c = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i] === "-c" && /^mcp_servers\\.cbase\\.([^=]+)=([\\s\\S]*)$/.exec(argv[i + 1]);
    if (m) c[m[1]] = JSON.parse(m[2]);
  }
  const env = {};
  for (const [k, v] of Object.entries(c)) if (k.startsWith("env.")) env[k.slice(4)] = v;
  for (const k of c.env_vars || []) if (process.env[k]) env[k] = process.env[k];
  return { ...c, env };
}
function connect(c) {
  const child = spawn(c.command, c.args, { env: c.env, stdio: ["pipe", "pipe", "inherit"], detached: true });
  try { fs.writeFileSync(path.join(LOCATION, "pids", "g" + child.pid), "mcp"); } catch {}
  let buf = "", next = 1;
  const open = new Map();
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\\n")) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); open.get(m.id)?.(m); } catch {} }
  });
  const rpc = (method, params) => new Promise((r) => { const id = next++; open.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
  return { rpc, end() { child.stdin.end(); child.kill(); } };
}
async function turn() {
  const c = server(), at = argv.indexOf("resume"), resumed = at >= 0;
  const who = c.env.CBASE_AGENT_DEPTH || c.env.CBASE_WORKFLOW_AGENT || c.env.CBASE_PROFILE_KEY ? "sub" : "main";
  const cut = prompt.lastIndexOf(${JSON.stringify(PREFIX_END)}), system = cut < 0 ? "" : prompt.slice(0, cut), text = cut < 0 ? prompt : prompt.slice(cut + ${PREFIX_END.length});
  const session = resumed ? argv[at + 1] : who + "-" + (tagOf(text) || "main");
  noteInput(who, session, resumed, text);
  say({ type: "thread.started", thread_id: session });
  say({ type: "turn.started" });
  const mcp = connect(c);
  await mcp.rpc("initialize", { protocolVersion: "2025-06-18" });
  for (const [i, op] of opsOf(text, system).entries()) {
    if (op.gate) { await gate(op.gate); continue; }
    if (op.limit && resumed) continue;
    if (op.limit) { say({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again in 1 hour 0 minutes." } }); mcp.end(); process.exitCode = 1; return; }
    const item = { id: "item_" + (op.tag || i) + "_" + process.pid, type: "mcp_tool_call", server: "cbase", tool: op.w, arguments: op.args };
    say({ type: "item.started", item: { ...item, status: "in_progress" } });
    const m = await mcp.rpc("tools/call", { name: op.w, arguments: op.args });
    const t = m.result?.content?.[0]?.text || "ERROR " + JSON.stringify(m.error || "");
    if (op.tag) write("result-" + op.tag, t);
    if (op.line) await gate(op.line);
    say({ type: "item.completed", item: { ...item, result: { content: [{ type: "text", text: t }] }, status: "completed" } });
  }
  if (heardIn(text) && session.endsWith("held")) await gate(session);
  say({ type: "item.completed", item: { id: "end", type: "agent_message", text: lastWord(who, session, text, ${Boolean(words)}) } });
  say({ type: "turn.completed", usage: { input_tokens: 9, output_tokens: 4 } });
  mcp.end();
  clearTimeout(guard);
}
if (argv[0] !== "exec") process.exit(0);
if (argv.includes("--json") && !argv.includes("--output-last-message")) turn();
else { // a oneshot: a title or the verdict of a workflow
  let input = prompt;
  process.stdin.on("data", (d) => { input += d; });
  process.stdin.on("end", () => {
    const answer = input.includes("${JUDGE}") ? '${VERDICT}' : "Title", file = argv.indexOf("--output-last-message");
    if (file >= 0) fs.writeFileSync(argv[file + 1], answer);
    console.log(answer);
    process.exit(0);
  });
}
`;

/** The endpoint of OpenRouter: one request per round, everything it goes by stands in the messages. `root()`: the folder of the bench. */
function openrouter({ words, root }) {
  const said = (m) => (typeof m.content === "string" ? m.content : (m.content || []).map((x) => x.text || "").join("\n"));
  const at = (name) => path.join(root(), name);
  const gate = async (name) => {
    fs.writeFileSync(at(`gates/${name}.waiting`), "1");
    while (fs.existsSync(root()) && !fs.existsSync(at(`gates/${name}`))) await new Promise((r) => setTimeout(r, 20));
  };
  const tags = new Map(); // the calls whose answer a test wants to read
  let calls = 0;
  return async ({ messages, tools }) => {
    for (const m of messages) if (m.role === "tool" && tags.has(m.tool_call_id)) { fs.writeFileSync(at(`result-${tags.get(m.tool_call_id)}`), said(m)); tags.delete(m.tool_call_id); }
    const system = messages.filter((m) => m.role === "system").map(said).join("\n");
    const users = messages.filter((m) => m.role === "user").map(said), text = users.at(-1) ?? "";
    if (`${system}${text}`.includes(JUDGE)) return { text: VERDICT };
    if (!tools?.length) return { text: "Title" };
    const who = /(SUBAGENT|WORKFLOW AGENT) of cbase/.test(system) ? "sub" : "main";
    const session = who === "main" ? "main-main" : `sub-${tagOf(users[0] ?? "") || "lost"}`;
    const turn = messages.findLastIndex((m) => m.role === "user");
    const resumed = messages.slice(0, turn).some((m) => m.role === "assistant");
    const answered = messages.slice(turn + 1).filter((m) => m.role === "tool" && !m.tool_call_id.endsWith("-line")).length;
    // The input alone may carry the day in front.
    if (!answered) fs.appendFileSync(at(`${who}-inputs`), `${JSON.stringify({ session, resumed, text, twice: messages[turn - 1]?.role === "user" && text.endsWith(said(messages[turn - 1])) })}\n`);
    let done = 0;
    for (const op of opsOf(text, system)) {
      const now = done >= answered; // what stands before an answer is over
      if (op.gate) { if (now) await gate(op.gate); continue; }
      if (op.limit && (resumed || !now)) continue;
      if (op.limit) return { status: 429, body: { error: { message: "Rate limit exceeded: usage limit reached", code: 429, metadata: { headers: { "X-RateLimit-Reset": String(Date.now() + 3_600_000) } } } } };
      if (!now) { done++; continue; }
      const id = `call-${++calls}`;
      if (op.tag) tags.set(id, op.tag);
      const file = op.line && at(`gates/${op.line}`);
      return { toolCalls: [{ id, name: `mcp__cbase__${op.w}`, arguments: op.args },
        // The results of a round are written together: a second call that takes long is what holds the line back.
        ...(op.line ? [{ id: `${id}-line`, name: "Bash", arguments: { command: `touch '${file}.waiting'; until [ -e '${file}' ]; do sleep 0.05; done`, description: "slow" } }] : [])] };
    }
    if (heardIn(text) && session.endsWith("held")) await gate(session);
    return { text: lastWord(who, session, text, words) };
  };
}

/** What withAgentsServer needs so that all three play: any of them may be the provider of a subagent. */
export function fakes({ words = false, root }) {
  return { claude: claude({ words }), codex: codex({ words }), engine: { round: openrouter({ words, root }) } };
}
