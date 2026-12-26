// A tree of chats on the agent harness: a fake Claude whose turns follow a PLAN the test writes into the message, so the reports really
// come out of the child's own run, through its own MCP server. Used by the chat-tree-*.test.js.
//
//   plan([["report", "done", "text", ["a.md"]], ["gate", "g1"], ["say", "answer"]])   → the text to send
//     report state text refs   cbase_child_chat, action 'report'       send to text   cbase_agent_send
//     gate name                stands there until the test opens it     background id  a command without an end
//     say text                 the answer and the result (without one: "noted")
//     text text                Claude: words in the middle of the turn (its tool calls send no event)
//     tool name args           any other cbase tool
//     fail text once           the turn's result is an error, the process ends with exit 1 (`once`, Claude only: not when it runs again)
//     die                      the process ends with exit 1, without a result or a word
//     failstay text            the turn's result is an error, the process stays (an open command in the background)
//     compact                  the provider compacts the session here
//   The same plan runs at every provider: `withProviders(fn)` starts the server with a Codex and an OpenRouter beside the Claude (a
//   real process, a real endpoint; their cbase tools go through the real MCP server as well) and adds `chatAt(provider)`; a child gets its
//   provider through `kid(…, { model: MODEL[provider] })`. Only Claude has `background` and `failstay`, OpenRouter no `die`.
//   A verdict of a graph workflow is answered by the first [pattern, answer] of `verdicts([…])` its prompt matches, otherwise with "ok".
//   The prompts of Claude's oneshots stand in oneshots.jsonl.
//   If the file hold-start lies there, a CLI waits at the gate "start" before its first word: no session is known yet.
//   A subagent or workflow agent answers FINDING, behind the gate {GATE:name} of its task; a compaction waits at the
//   gate "summary" if the file hold-summary lies there.
//   Every turn is written down in turns.jsonl: `{ p, text, system }` — the input as the model gets it and its instructions (Codex has
//   none: they stand in its input) —, with `sub` for an agent and `sees`: everything in front of the model in this turn. For Codex that is its
//   thread since the last compaction, for OpenRouter every message of the request; for Claude input and instructions (its session is
//   the CLI's own), with `resume`/`fork` as it was started. Main turns also carry `model`, `mode` (OpenRouter: "plan" if the tool to leave it is
//   offered; Codex: "sandboxed" for everything but full access), `effort`, and `pid` at the CLIs: the process that ran the turn.
import fs from "node:fs";
import path from "node:path";

import * as store from "../electron/server/store.js";
import { MID_TURN } from "../electron/server/runs/compaction-baseline.js";
import { isMessage, readMessage } from "../electron/server/runs/message-marker.js";
import { LOCATION, fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import { RIPCORD } from "./ripcord.mjs";

export const plan = (steps) => `PLAN=${Buffer.from(JSON.stringify(steps)).toString("base64")};`;

const CLAUDE = fakeClaude({ main: `
  const sid = arg("--resume") && !argv.includes("--fork-session") ? arg("--resume") : "s-" + process.pid; // a resumed session keeps its id
  if (fs.existsSync(path.join(LOCATION, "hold-start"))) await gate("start");
  say({ type: "system", subtype: "init", session_id: sid });
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ p: "claude", pid: process.pid, model: arg("--model"), mode: arg("--permission-mode"), effort: arg("--effort"), text, system: arg("--append-system-prompt"), sees: arg("--append-system-prompt") + "\\n" + text, resume: arg("--resume") || null, fork: argv.includes("--fork-session") }) + "\\n");
  // The instructions of a scheduled occurrence stand in the system prompt.
  const found = [...(text.includes("PLAN=") ? text : arg("--append-system-prompt") || "").matchAll(/PLAN=([A-Za-z0-9+/=]+);/g)];
  const steps = found.length ? JSON.parse(Buffer.from(found[found.length - 1][1], "base64").toString("utf8")) : [];
  let said = false;
  for (const [what, a, b, c] of steps) {
    if (what === "report" || what === "send" || what === "tool") {
      const m = await (what === "tool" ? mcpCall(a, b, { "claudecode/toolUseId": "toolu_" + process.pid }) : what === "report" ? mcpCall("cbase_child_chat", { action: "report", state: a, text: b, ...(c ? { refs: c } : {}) }) : mcpCall("cbase_agent_send", { to: a, message: b }));
      fs.appendFileSync(path.join(LOCATION, "calls.jsonl"), JSON.stringify({ what, a, b, error: Boolean(m.result && m.result.isError), text: textOf(m) }) + "\\n");
    } else if (what === "gate") await gate(a);
    else if (what === "text") say({ type: "assistant", message: { content: [{ type: "text", text: a }] } });
    else if (what === "background") backgroundBash(a, "npm run dev");
    else if (what === "compact") say({ type: "system", subtype: "compact_boundary", session_id: sid });
    else if (what === "fail") {
      if (b === "once") { const f = path.join(LOCATION, "failed-once"); if (fs.existsSync(f)) continue; fs.writeFileSync(f, ""); }
      console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: [a] }));
      process.exit(1);
    } else if (what === "die") process.exit(1);
    else if (what === "failstay") {
      said = true;
      say({ type: "result", subtype: "error_during_execution", is_error: true, errors: [a], session_id: sid });
      finished();
    } else if (what === "say") {
      said = true;
      say({ type: "assistant", message: { content: [{ type: "text", text: a }] } });
      finished();
      say({ type: "result", result: a, session_id: sid });
    }
  }
  if (!said) {
    say({ type: "assistant", message: { content: [{ type: "text", text: "noted" }] } });
    finished();
    say({ type: "result", result: "noted", session_id: sid });
  }
`, sub: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ p: "claude", sub: true, text, system: arg("--append-system-prompt"), sees: arg("--append-system-prompt") + "\\n" + text, resume: arg("--resume") || null, fork: argv.includes("--fork-session") }) + "\\n");
  const at = text.match(/\\{GATE:(\\w+)\\}/);
  if (at) await gate(at[1]);
  say({ type: "assistant", message: { content: [{ type: "text", text: "FINDING" }] } });
  finished();
  say({ type: "result", result: "FINDING", session_id: "sub-" + process.pid });
`, oneshot: `
  fs.appendFileSync(path.join(LOCATION, "oneshots.jsonl"), JSON.stringify(prompt) + "\\n");
  if (!prompt.includes("You are compacting")) {
    let known = [];
    try { known = JSON.parse(fs.readFileSync(path.join(LOCATION, "verdicts.json"), "utf8")); } catch {}
    respond((known.find(([pattern]) => new RegExp(pattern).test(prompt)) || ["", "ok"])[1]);
  }
  else Promise.resolve(fs.existsSync(path.join(LOCATION, "hold-summary")) ? gate("summary") : null).then(() => respond("SUMMARY"));
` });

// ── Codex ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `codex exec --json …` and `exec … resume <thread>`: the prompt is the last argument or, with `-` there, stdin; the cbase server stands in `-c mcp_servers.cbase.*`
// (values it may not show come from the environment, `env_vars`), the thread is its rollout under CODEX_HOME.
const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawn } = require("node:child_process");
const LOCATION = ${JSON.stringify(LOCATION)};
${RIPCORD}
try { fs.writeFileSync(path.join(LOCATION, "pids", String(process.pid)), "codex"); } catch {}
const argv = process.argv.slice(2);
if (!argv.includes("--json")) { const o = argv.indexOf("-o"); if (o >= 0) fs.writeFileSync(argv[o + 1], "ok"); process.exit(0); }
const say = (o) => console.log(JSON.stringify(o));
const last = argv[argv.length - 1];
// Like the real CLI: a text that begins with a dash is an unknown option, "-" alone stands for stdin.
if (last !== "-" && last.startsWith("-")) { process.stderr.write("error: unexpected argument '" + last.slice(0, 2) + "' found\\n"); process.exit(2); }
const text = last === "-" ? fs.readFileSync(0, "utf8") : last;
if (text.length > 1048576) {
  process.stderr.write("Error: turn/start: turn/start failed: Input exceeds the maximum length of 1048576 characters. (code -32602), data: " + JSON.stringify({ input_error_code: "input_too_large", max_chars: 1048576, actual_chars: text.length }) + "\\n");
  process.exit(1);
}
const at = argv.indexOf("resume");
const thread = at >= 0 ? argv[at + 1] : "thread-" + process.pid + "-" + Date.now().toString(36);
const folder = path.join(process.env.CODEX_HOME, "sessions", "2026", "12", "25");
fs.mkdirSync(folder, { recursive: true });
const rollout = path.join(folder, "rollout-2026-12-25T00-00-00-" + thread + ".jsonl");
if (at >= 0 && !fs.existsSync(rollout)) {
  process.stderr.write("Error: thread/resume: thread/resume failed: no rollout found for thread id " + thread + " (code -32600)\\n");
  process.exit(1);
}
const line = (o) => fs.appendFileSync(rollout, JSON.stringify(o) + "\\n");
line({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
const rows = fs.readFileSync(rollout, "utf8").trim().split("\\n").map((l) => JSON.parse(l));
const sees = rows.slice(rows.findLastIndex((r) => r.type === "compacted") + 1).map((r) => (r.payload && r.payload.content || []).map((c) => c.text).join("")).join("\\n");
const isSub = /SUBAGENT of cbase|WORKFLOW AGENT of cbase/.test(text.split("[END SYSTEM-DEFAULTS]")[0]);
fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ p: "codex", ...(isSub ? { sub: true } : {}), pid: process.pid, model: argv[argv.indexOf("-m") + 1], mode: argv.includes("--dangerously-bypass-approvals-and-sandbox") ? "bypassPermissions" : "sandboxed", effort: (argv.find((a) => a.startsWith("model_reasoning_effort=")) || "").split("=")[1], text, system: "", sees, resume: at >= 0 ? thread : null, bytes: Buffer.byteLength(text), argument: Buffer.byteLength(last) }) + "\\n");
const cfg = { env: {}, args: [] };
for (let i = 0; i < argv.length; i++) {
  const m = argv[i] === "-c" && /^mcp_servers\\.cbase\\.([^=]+)=([\\s\\S]*)$/.exec(argv[i + 1]);
  if (!m) continue;
  let v; try { v = JSON.parse(m[2]); } catch { v = m[2]; }
  if (m[1] === "env_vars") { for (const k of v) if (process.env[k] !== undefined) cfg.env[k] = process.env[k]; }
  else if (m[1].startsWith("env.")) cfg.env[m[1].slice(4)] = v;
  else cfg[m[1]] = v;
}
const mcp = (name, args) => new Promise((resolve, reject) => {
  const c = spawn(cfg.command, cfg.args, { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...cfg.env }, stdio: ["pipe", "pipe", "inherit"], detached: true });
  try { fs.writeFileSync(path.join(LOCATION, "pids", "g" + c.pid), "mcp"); } catch {}
  let buf = "";
  c.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; } if (m.id === 2) { c.stdin.end(); resolve(m); } } });
  c.on("error", reject);
  c.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\\n");
  c.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }) + "\\n");
});
const gate = (name) => { const f = path.join(LOCATION, "gates", name); fs.writeFileSync(f + ".waiting", String(process.pid)); return new Promise((r) => { const t = setInterval(() => { if (fs.existsSync(f)) { clearInterval(t); r(); } }, 20); }); };
(async () => {
  if (fs.existsSync(path.join(LOCATION, "hold-start"))) await gate("start");
  say({ type: "thread.started", thread_id: thread });
  say({ type: "turn.started" });
  const answer = (t) => { line({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: t }] } }); say({ type: "item.completed", item: { id: "a" + n++, type: "agent_message", text: t } }); };
  let n = 0, said = false;
  if (isSub) {
    const g = text.match(/\\{GATE:(\\w+)\\}/);
    if (g) await gate(g[1]);
    answer("FINDING");
    said = true;
  }
  const found = isSub ? [] : [...text.matchAll(/PLAN=([A-Za-z0-9+/=]+);/g)];
  for (const [what, a, b, c] of found.length ? JSON.parse(Buffer.from(found[found.length - 1][1], "base64").toString("utf8")) : []) {
    if (what === "report" || what === "send" || what === "tool") {
      const [name, args] = what === "tool" ? [a, b] : what === "report" ? ["cbase_child_chat", { action: "report", state: a, text: b, ...(c ? { refs: c } : {}) }] : ["cbase_agent_send", { to: a, message: b }];
      const item = { id: "i" + n++, type: "mcp_tool_call", server: "cbase", tool: name, arguments: args };
      say({ type: "item.started", item });
      const m = await mcp(name, args);
      const t = (m.result && m.result.content && m.result.content[0] && m.result.content[0].text) || "";
      fs.appendFileSync(path.join(LOCATION, "calls.jsonl"), JSON.stringify({ p: "codex", what, a, b, error: Boolean(m.error || (m.result && m.result.isError)), text: t }) + "\\n");
      say({ type: "item.completed", item: { ...item, status: "completed", result: m.result } });
    } else if (what === "gate") await gate(a);
    else if (what === "compact") { line({ type: "compacted", payload: { message: "", replacement_history: [] } }); line({ type: "event_msg", payload: { type: "context_compacted" } }); }
    else if (what === "die") process.exit(1);
    else if (what === "fail") { say({ type: "turn.failed", error: { message: a } }); process.exit(1); }
    else if (what === "say") { said = true; answer(a); }
  }
  if (!said) answer("noted");
  if (argv.includes("-o")) fs.writeFileSync(argv[argv.indexOf("-o") + 1], "SUMMARY-OF-CODEX"); // a oneshot
  say({ type: "turn.completed", usage: { input_tokens: 9, output_tokens: 4 } });
  process.exit(0);
})();
`;

// ── OpenRouter ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The endpoint of the harness, asked once per round: the next step of the plan in the last user message. `spot()` is the folder of the
// running test. A tool step is one round, its result comes with the next request.
const flat = (c) => (typeof c === "string" ? c : (c || []).map((x) => x.text || (x.type === "tool_result" ? flat(x.content) : "")).join(""));
const seenOf = (m) => `${flat(m.content)}${m.tool_calls ? JSON.stringify(m.tool_calls) : ""}`;
function openRouter(spot) {
  const note = (file, o) => fs.appendFileSync(path.join(spot(), file), JSON.stringify({ p: "openrouter", ...o }) + "\n");
  const gate = async (name) => {
    const f = path.join(spot(), "gates", name);
    fs.writeFileSync(`${f}.waiting`, "");
    while (!fs.existsSync(f) && fs.existsSync(spot())) await new Promise((r) => setTimeout(r, 20));
  };
  let n = 0;
  return async (body) => {
    const messages = body.messages;
    if (!body.tools?.length) { note("compactions.jsonl", { text: messages.map(seenOf).join("\n") }); return { text: "<summary>SUMMARY</summary>" }; } // the engine compacts
    const last = messages.findLastIndex((m) => m.role === "user");
    const text = flat(messages[last].content), system = flat(messages[0].content);
    const results = messages.slice(last + 1).filter((m) => m.role === "tool");
    const sub = /SUBAGENT of cbase|WORKFLOW AGENT of cbase/.test(system);
    const mid = text.startsWith(MID_TURN); // the turn goes on behind a compaction: its plan stands there again
    if (mid && !results.length) note("mid-turn.jsonl", { text, sees: messages.map(seenOf).join("\n") });
    else if (!results.length) note("turns.jsonl", { ...(sub ? { sub } : {}), model: body.model, mode: body.tools.some((t) => t.function?.name === "ExitPlanMode") ? "plan" : "", effort: body.reasoning_effort || "", text, system, sees: messages.map(seenOf).join("\n"), tools: body.tools.map((t) => t.function?.name) });
    if (sub) {
      const at = text.match(/\{GATE:(\w+)\}/);
      if (at) await gate(at[1]);
      return { text: "FINDING" };
    }
    const found = [...(text.includes("PLAN=") ? text : system).matchAll(/PLAN=([A-Za-z0-9+/=]+);/g)];
    let done = 0;
    const steps = found.length ? JSON.parse(Buffer.from(found.at(-1)[1], "base64").toString("utf8")) : [];
    for (const [what, a, b, c] of mid ? steps.slice(steps.findIndex((s) => s[0] === "compact") + 1) : steps) {
      if (what === "report" || what === "send" || what === "tool" || what === "compact") {
        if (done < results.length) {
          done += 1;
          if (done === results.length && what !== "compact") note("calls.jsonl", { what, a, b, error: /^(?:Error|Not allowed|Rejected)/i.test(flat(results[done - 1].content)), text: flat(results[done - 1].content) });
          continue;
        }
        const [name, args] = what === "tool" ? [a, b] : what === "report" ? ["cbase_child_chat", { action: "report", state: a, text: b, ...(c ? { refs: c } : {}) }]
          : what === "send" ? ["cbase_agent_send", { to: a, message: b }] : ["cbase_agenda", {}];
        // A full window: before the next round the engine compacts.
        return { toolCalls: [{ id: `call-${n += 1}`, name: `mcp__cbase__${name}`, arguments: args }], ...(what === "compact" ? { usage: { prompt_tokens: 99_000 } } : {}) };
      }
      if (what === "gate") await gate(a);
      else if (what === "fail") return { status: 400, body: { error: { message: a } } };
      else if (what === "say") return { text: a };
    }
    return { text: "noted" };
  };
}

export const PROVIDERS = Object.freeze(["claude", "codex", "openrouter"]);
/** A model of each, as `cbase_child_chat` and `cbase_agent` name it. */
export const MODEL = Object.freeze({ claude: "claude::claude-haiku-4-5-20251001", codex: "codex::gpt-5.6-sol", openrouter: "openrouter::m1" });

/** withTree with all three providers. `ctx.chatAt(provider, { title, …fields of the chat })` creates a chat there. */
export const withProviders = (fn, opts = {}) => {
  let root = "";
  return withTree((ctx) => {
    root = ctx.root;
    return fn({
      ...ctx,
      chatAt: async (provider, { title = "Lead", ...fields } = {}) => {
        const chat = await json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider, model: MODEL[provider].split("::")[1], permissionMode: "bypassPermissions", ...fields }) });
        return json(`${ctx.base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title }) });
      },
    });
  }, { codex: CODEX, engine: { round: openRouter(() => root) }, ...opts });
};

export const withTree = (fn, opts = {}) => withAgentsServer(async (ctx) => {
  const lines = (name) => { try { return fs.readFileSync(path.join(ctx.root, name), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const call = async (method, url, body) => {
    const res = await fetch(`${ctx.base}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const messages = async (chatId) => (await json(`${ctx.base}/api/chats/${chatId}/log`)).filter((r) => r.role === "user" && isMessage(r.text)).map((r) => readMessage(r.text));
  await fn({
    ...ctx, call, gate: ctx.gate, crash: ctx.crash, restart: ctx.restart, db: ctx.db,
    turns: () => lines("turns.jsonl"),
    calls: () => lines("calls.jsonl"),
    verdicts: (list) => fs.writeFileSync(path.join(ctx.root, "verdicts.json"), JSON.stringify(list)),
    /** Start a child of `parentId` whose first turn follows `steps`. */
    kid: async (parentId, title, steps, body = {}) => {
      const r = await call("POST", `/api/chats/${parentId}/child-chats`, { task: plan(steps), title, ...body });
      if (r.status !== 201) throw new Error(`child not started: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.chat;
    },
    write: (chatId, steps) => call("POST", `/api/chats/${chatId}/message`, { text: plan(steps) }),
    /** The reports a chat was delivered (messages of the kind "report"), oldest first. */
    reports: async (chatId) => (await messages(chatId)).filter((m) => m.kind === "report"),
    messages,
    owes: (id) => store.familyOf(id).owes,
  });
}, { claude: CLAUDE, ...opts });
