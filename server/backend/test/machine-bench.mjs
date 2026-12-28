// The bench of a chat on a connected machine: the server as a process of its own (agent-harness.mjs), the fake machine (machine-harness.mjs: the
// real service) and between them a wire that a test cuts. Both CLIs are fakes with one behaviour, so a test runs with each of them:
//   every ORDER they get (a line on stdin for Claude, a process for Codex) has a number over all processes of the machine. It is noted
//   (`orders()`: { n, pid, cwd, text, resume, argv, env }), answered with "part <n>.1", stands at the gate <n> and then says "part <n>.2".
//   An order with "NO-NETWORK" ends as the CLI does when the provider cannot be reached (measured at 2.1.354 and 0.179.0); "NOT-TAKEN" stands
//   at its gate without having been taken up (given once more, it is); "LOUD" is followed by 3 MB of output before "part <n>.2". "LIMITED"
//   ends at the usage limit behind its gate, unless it goes on after one; "LEAVES" (Claude) starts a command behind its gate, notes it
//   (`left()`) and stands on; "READS-ON" (Claude) takes up what has come meanwhile behind its gate and stands at "<n>.read"; "COMPACTS" (Claude) compacts the session behind "part <n>.1"; "SERVES" (Claude) starts a command of the CLI without an end, so its process outlives the turn; "REFUSED" (Claude)
//   is an input the provider refuses. After `noSession()` neither CLI knows the session it is to resume; after
//   `silent()` an order stands at its gate taken up, but without a word. After `refuses(word)` the provider takes no request that has the word in it: in the
//   order or in one of the same session before; the first session is "session-one"/"thread-one", a later new one carries its number, and an
//   order stands at a second gate "<n>.end" between its two words. "LATE" stands at its gate before that answer of the provider, and before a CLI says that it does not know the session.
// Nothing waits by the clock: `reached(n)` and `said(text)` wait for what they name.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LOCATION, fakeClaude, setLocation, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import { startFakeMachine } from "./machine-harness.mjs";

export const MACHINE = "mac00001";

// An MCP client as both CLIs are one (measured at 2.1.354 and 0.179.0): they ask server/discover first, then open the session. "USE-TOOLS [{ server,
// tool, args }, …]" in an order: behind "part <n>.1" and its gate "<n>.tools" the CLI starts the servers of its configuration and calls these, one after the other.
// Noted (`mcp()`): { n, server, entry, discover, tools } for each server, { n, server, tool, text, isError } for each answer.
const TOOLS = `
  const mcpNote = (o) => fs.appendFileSync(path.join(LOCATION, "mcp.jsonl"), JSON.stringify(o) + "\\n");
  const openServer = (n, server, entry, env) => {
    const child = require("node:child_process").spawn(entry.command, entry.args, { env, stdio: ["pipe", "pipe", "inherit"] });
    const open = new Map();
    let seq = 0, rest = "";
    child.stdout.setEncoding("utf8").on("data", (d) => {
      rest += d;
      for (let i = rest.indexOf("\\n"); i >= 0; i = rest.indexOf("\\n")) {
        const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1);
        if (open.has(m.id)) { open.get(m.id)(m); open.delete(m.id); } else if (m.id !== undefined) mcpNote({ n, server, stray: m });
      }
    });
    child.on("close", () => { for (const r of open.values()) r({ error: { message: "closed" } }); });
    const ask = (method, params) => new Promise((r) => { const id = ++seq; open.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
    return { ask, end: () => child.stdin.end(), async session() {
      const discover = (await ask("server/discover", {})).error?.code;
      const init = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\\n");
      mcpNote({ n, server, entry, discover, info: init.result?.serverInfo?.name, tools: ((await ask("tools/list", {})).result?.tools || []).map((t) => t.name) });
    } };
  };
  let calls = 0;
  const useTools = async (n, text, servers, gate, called) => {
    const [, list] = /USE-TOOLS (.*)$/m.exec(text);
    const open = {};
    for (const [name, [entry, env]] of Object.entries(servers)) { open[name] = openServer(n, name, entry, env); await open[name].session(); }
    // In the frame of a message from another chat the quotes are written as in XML; a model reads them all the same.
    const words = list.startsWith("[{&quot;") ? list.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") : list;
    for (const { server, tool, args = {}, at } of JSON.parse(words)) {
      if (at) await gate(n + "." + at);
      const id = "call-" + n + "-" + ++calls;
      const answered = called({ id, server, tool, args });
      const { result, error } = await open[server].ask("tools/call", { name: tool, arguments: args, ...(called.meta ? { _meta: { "claudecode/toolUseId": id } } : {}) });
      answered(result);
      mcpNote({ n, server, tool, text: result?.content?.[0]?.text ?? error?.message, isError: Boolean(result?.isError || error) });
    }
    for (const s of Object.values(open)) s.end();
  };`;

const NOTE = `${TOOLS}
  const note = (order) => {
    let n = 1;
    for (;; n++) try { fs.writeFileSync(path.join(LOCATION, "order-" + n), "", { flag: "wx" }); break; } catch (e) { if (e.code !== "EEXIST") throw e; } // two CLIs at once: each has a number of its own
    fs.appendFileSync(path.join(LOCATION, "orders.jsonl"), JSON.stringify({ n, pid: process.pid, cwd: process.cwd(), argv: process.argv.slice(2), env: process.env, ...order }) + "\\n");
    return n;
  };
  // What the agent was told lies here: every line "- <path>" of its order; and, for "WRITES { path: text }", files among the outputs of the chat.
  const seen = (text) => Object.fromEntries([...text.matchAll(/^- (.+)$/gm)].filter(([, f]) => path.isAbsolute(f) && fs.existsSync(f)).map(([, f]) => [f, fs.readFileSync(f, "utf8")]));
  const writeOutputs = (text) => {
    const [, list] = /WRITES (.*)$/m.exec(text) || [];
    const outputs = process.argv.find((a, i) => process.argv[i - 1] === "--add-dir" && path.basename(a) === "outputs");
    for (const [rel, content] of Object.entries(list ? JSON.parse(list) : {})) { const f = path.join(outputs, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
  };
  const words = () => (fs.existsSync(path.join(LOCATION, "refused-words")) ? fs.readFileSync(path.join(LOCATION, "refused-words"), "utf8").trim().split("\\n") : []);
  const beside = process.argv.some((a) => /[\\\\/]run[\\\\/]+agent-/.test(a)); // an agent beside the turn has a session of its own
  const sessionOf = (resumed, first, prefix, n) => resumed || (beside || (n > 1 && words().length) ? prefix + n : first);
  const lastGate = (n) => (words().length ? n + ".end" : String(n));
  const REFUSAL = "API Error: 400 " + JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "The request was refused." } });
  const refusedIn = (session, text) => {
    fs.mkdirSync(path.join(LOCATION, "asked"), { recursive: true });
    const file = path.join(LOCATION, "asked", session);
    fs.appendFileSync(file, text + "\\n");
    const all = fs.readFileSync(file, "utf8");
    return words().some((w) => all.includes(w));
  };`;

// The account of a CLI: nobody can say (as if it were not set up) until the file "signed-out" lies there; `login` signs in.
const ACCOUNT = (home, cli) => `{
  const f = require("node:fs"), [a, b] = process.argv.slice(2), mark = ${JSON.stringify(path.join(home, `signed-in-${cli}`))};
  const asks = ${JSON.stringify(cli)} === "claude" ? a === "auth" && b : a === "login" && (b === "status" ? b : "login");
  if (asks === "login") { f.writeFileSync(mark, ""); process.stdout.write("Signed in"); process.exit(0); }
  if (asks === "status" && (f.existsSync(mark) || f.existsSync(${JSON.stringify(path.join(home, "signed-out"))}))) {
    const yes = f.existsSync(mark);
    process.stdout.write(${JSON.stringify(cli)} === "claude" ? JSON.stringify(yes ? { loggedIn: true, email: "a@example.com", loginExpiresAt: "2027-01-01T00:00:00Z" } : { loggedIn: false }) : yes ? "Logged in using ChatGPT" : "Not logged in");
    process.exit(yes || ${JSON.stringify(cli)} === "claude" ? 0 : 1);
  }
  if (asks) process.exit(1);
}
`;

export const claudeThere = (home) => setLocation(fakeClaude({ main: `${NOTE}
  const n = note({ text, resume: arg("--resume"), session: sessionFile && fs.readFileSync(sessionFile, "utf8"), files: seen(text) });
  writeOutputs(text);
  const session_id = arg("--resume") || (globalThis.opened ||= sessionOf("", "session-one", "session-", n));
  if (arg("--resume") && fs.existsSync(path.join(LOCATION, "no-session"))) {
    if (text.includes("LATE")) await gate(String(n));
    say({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, errors: ["No conversation found with session ID: " + arg("--resume")] });
    process.exit(1); // like the real CLI: no init, nothing else
  }
  if (text.includes("NOT-TAKEN") && !text.includes("before this message was confirmed")) await gate(String(n));
  say({ type: "system", subtype: "init", session_id });
  if (text.includes("LATE")) await gate(String(n));
  if (refusedIn(session_id, text)) {
    finished();
    say({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: REFUSAL }] }, session_id });
    return say({ type: "result", subtype: "success", is_error: true, terminal_reason: "api_error", result: REFUSAL, session_id });
  }
  if (fs.existsSync(path.join(LOCATION, "silent"))) await gate(String(n));
  if (text.includes("NO-NETWORK")) {
    finished();
    return say({ type: "result", subtype: "success", is_error: true, terminal_reason: "api_error", api_error: "connection_failed", result: "API Error: Connection error.", session_id });
  }
  if (text.includes("REFUSED") && !text.includes("source=")) {
    finished();
    return say({ type: "result", subtype: "success", is_error: true, terminal_reason: "image_error", result: "API Error: 400 the image cannot be read", session_id });
  }
  say({ type: "assistant", message: { content: [{ type: "text", text: "part " + n + ".1" }] }, session_id });
  if (text.includes("COMPACTS")) say({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", pre_tokens: 1000 }, session_id });
  const claudeCalls = Object.assign(({ id, server, tool, args }) => {
    say({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__" + server + "__" + tool, input: args }] }, session_id });
    return (result) => say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: result?.content || [] }] }, session_id });
  }, { meta: true });
  if (text.includes("USE-TOOLS ")) await useTools(n, text, Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(arg("--mcp-config"), "utf8")).mcpServers).map(([name, e]) => [name, [e, { ...process.env, ...e.env }]])), gate, claudeCalls);
  if (text.includes("SERVES")) backgroundBash("task-" + n, "npm run dev");
  if (text.includes("LOUD")) for (let i = 0; i < 50; i++) await new Promise((r) => process.stdout.write(JSON.stringify({ type: "noise", noise: "x".repeat(60_000) }) + "\\n", r));
  await gate(lastGate(n));
  if (text.includes("LIMITED") && !text.includes('source="turn-limited"')) {
    process.stderr.write("Claude usage limit reached|" + (Math.floor(Date.now() / 1000) + 3600) + "\\n");
    process.exit(1);
  }
  if (text.includes("WITHOUT-QUOTA") && !text.includes('source="turn-limited"')) { // the same as an answer: the process stays for what it has in the background
    finished();
    return say({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Claude usage limit reached|" + (Math.floor(Date.now() / 1000) + 3600)], session_id });
  }
  if (text.includes("READS-ON")) { // at the next tool boundary the CLI takes up what has come meanwhile
    // The server has written it, but it is still on its way through the machine: the boundary is behind its arrival.
    await new Promise((come) => { const t = setInterval(() => { if (inlet.length) { clearInterval(t); come(); } }, 20); });
    anTheLimit();
    await gate(n + ".read");
  }
  if (text.includes("LEAVES")) {
    const left = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => { if (!require('node:fs').existsSync(process.argv[1])) process.exit(); }, 50)", LOCATION], { stdio: "ignore", env: {} }); // without its environment nothing proves whose it is
    fs.writeFileSync(path.join(LOCATION, "left"), String(left.pid));
    await gate(n + ".left");
  }
  say({ type: "assistant", message: { content: [{ type: "text", text: "part " + n + ".2" }] }, session_id });
  finished();
  say({ type: "result", subtype: "success", result: "part " + n + ".2", session_id });
  if (text.includes("LOCKS")) fs.chmodSync(sessionFile || path.join(CCD, "projects", ownSlug, session_id + ".jsonl"), 0o000);` }), home);

export const codexThere = (home) => `const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(home)};${NOTE}
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const argv = process.argv.slice(2);
// The servers of \`-c mcp_servers.<name>.<field>=<value>\`, each with nothing of the environment but what it names or gives.
const configured = () => {
  const servers = {};
  argv.forEach((a, i) => {
    const [, name, field, value] = argv[i - 1] === "-c" && /^mcp_servers\\.([^.]+)\\.([^=]+)=(.*)$/s.exec(a) || [];
    if (name) (servers[name] ||= {})[field] = JSON.parse(value);
  });
  return Object.fromEntries(Object.entries(servers).filter(([, e]) => e.command).map(([name, e]) => [name, [e, { ...Object.fromEntries(["PATH", "HOME", ...(e.env_vars || [])].map((k) => [k, process.env[k]])), ...Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith("env.")).map(([k, v]) => [k.slice(4), v])) }]]));
};
const resume = argv.includes("resume") ? argv[argv.indexOf("resume") + 1] : "";
let thread = resume;
const folder = path.join(process.env.CODEX_HOME, "sessions", "2026", "12", "26");
fs.mkdirSync(folder, { recursive: true });
const rolloutFile = () => path.join(folder, "rollout-2026-12-26T00-00-00-" + thread + ".jsonl");
const rollout = (o) => fs.appendFileSync(rolloutFile(), JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + "\\n");
let text = "";
process.stdin.on("data", (d) => { text += d; }).on("end", async () => {
  if (argv.at(-1) !== "-") text = argv.at(-1); // on the server a short order is an argument
  const n = note({ text, resume, session: resume && fs.existsSync(rolloutFile()) ? fs.readFileSync(rolloutFile(), "utf8") : null, files: seen(text) });
  writeOutputs(text);
  const gate = async (name = String(n)) => { const file = path.join(LOCATION, "gates", name); fs.writeFileSync(file + ".waiting", ""); while (!fs.existsSync(file)) await new Promise((r) => setTimeout(r, 20)); };
  if (resume && fs.existsSync(path.join(LOCATION, "no-session"))) {
    if (text.includes("LATE")) await gate();
    process.stderr.write("Error: thread/resume failed: no rollout found for thread id " + resume + "\\n");
    process.exitCode = 1;
    return;
  }
  thread = sessionOf(resume, "thread-one", "thread-", n);
  rollout({ type: "event_msg", payload: { type: "task_started" } });
  say({ type: "thread.started", thread_id: thread });
  if (text.includes("NOT-TAKEN") && !text.includes("before this message was confirmed")) await gate();
  say({ type: "turn.started" });
  if (text.includes("LATE")) await gate();
  if (refusedIn(thread, text)) {
    say({ type: "turn.failed", error: { message: REFUSAL } });
    process.exitCode = 1;
    return;
  }
  if (fs.existsSync(path.join(LOCATION, "silent"))) await gate();
  if (text.includes("NO-NETWORK")) {
    say({ type: "turn.failed", error: { message: "stream disconnected before completion: error sending request" } });
    process.exitCode = 1;
    return;
  }
  say({ type: "item.completed", item: { id: "a", type: "agent_message", text: "part " + n + ".1" } });
  if (text.includes("USE-TOOLS ")) await useTools(n, text, configured(), gate, ({ id, server, tool, args }) => {
    const item = { id, type: "mcp_tool_call", server, tool, arguments: args };
    say({ type: "item.started", item: { ...item, status: "in_progress" } });
    return (result) => say({ type: "item.completed", item: { ...item, status: "completed", result: { content: result?.content || [] } } });
  });
  if (text.includes("LOUD")) for (let i = 0; i < 50; i++) await new Promise((r) => process.stdout.write(JSON.stringify({ type: "noise", noise: "x".repeat(60_000) }) + "\\n", r));
  await gate(lastGate(n));
  if (text.includes("LIMITED") && !text.includes('source="turn-limited"')) {
    say({ type: "turn.failed", error: { message: "stream disconnected before completion: Rate limit reached for gpt-5.6-sol on tokens per min (TPM): Limit 200000, Used 190000, Requested 20000. Please try again in 3600s." } });
    process.exitCode = 1;
    return;
  }
  say({ type: "item.completed", item: { id: "b", type: "agent_message", text: "part " + n + ".2" } });
  const usage = { input_tokens: 1000 * n, cached_input_tokens: 0, output_tokens: 7 };
  rollout({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage, total_token_usage: usage } } });
  say({ type: "turn.completed", usage: { input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 1000000 } });
});
`;

/** The network between the machine and the server: `cut()` breaks every connection and lets none through until `mend()`. `hold()`: nothing arrives until `flow()`.
 *  `deaf()`: only what the server says does not reach the machine any more. `passed(n, then)`: `then` at once when this many more bytes went to the machine. */
export async function wireTo(port) {
  let whole = true;
  const open = new Set(), nears = new Set();
  let went = 0, mark = null;
  const server = net.createServer((near) => {
    if (!whole) { near.destroy(); return; }
    const far = net.connect(port, "127.0.0.1");
    nears.add(near);
    far.on("data", (d) => { went += d.length; if (mark && went >= mark.at) { const { then } = mark; mark = null; then(); } });
    near.on("close", () => nears.delete(near));
    for (const [a, b] of [[near, far], [far, near]]) { open.add(a); a.on("error", () => {}); a.on("close", () => { open.delete(a); b.destroy(); }); a.pipe(b); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: server.address().port,
    cut() { whole = false; for (const s of open) s.destroy(); },
    mend() { whole = true; },
    hold() { for (const s of open) s.cork(); },
    passed: (n, then) => new Promise((r) => { mark = { at: went + n, then: () => { then(); r(); } }; }),
    deaf() { for (const s of nears) s.cork(); },
    flow() { for (const s of open) s.uncork(); },
    close() { this.cut(); return new Promise((r) => server.close(r)); },
  };
}

async function openHere(chatId, folder) {
  const { machineOnline, onArrival } = await import("../electron/server/machines/channel.js");
  if (!machineOnline(MACHINE)) await new Promise((r) => { const off = onArrival(() => { off(); r(); }); });
  return (await import("../electron/server/machines/folders.js")).openFolder((await import("../electron/server/store.js")).getChat(chatId), MACHINE, folder, { separator: false });
}

const PROVIDERS = { claude: { model: "claude-haiku-4-5-20251001" }, codex: { model: "gpt-5.6-sol" }, openrouter: { model: "openrouter::m1" } };

/** `run(bench)` with one chat of `provider` in a folder of the machine; bench: ctx of the agent harness, machine, wire and the words above.
 *  `both`: the CLIs of the server behave like those there; `bench.server` has their words (orders, reached, open, mcp, answered).
 *  `limits`: of the service on the machine. `grants: false`: nobody has allowed the workspace there. `inProcess`: the server in the process of the test instead (no crash, no row). `bin`, `scripts`, `brought`, `standIns`: of the machine.
 *  `engine`: the fake endpoint of OpenRouter (agent-harness.mjs startPresetEndpoint), for a chat whose loop runs on the server (machine-openrouter-bench.mjs). */
export async function withChatThere(provider, run, { inProcess = false, paths = "posix", limits = {}, grants = true, both = false, bin = null, scripts = {}, brought = null, standIns = null, engine = false } = {}) {
  // The server looks for sessions in its own homes too: never in those of the person who runs the test.
  const claudeHome = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-claude-home-"));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = claudeHome;
  try { await withServer(provider, run, { inProcess, paths, limits, grants, both, bin, scripts, brought, standIns, engine }); } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
    fs.rmSync(claudeHome, { recursive: true, force: true });
  }
}
/** What a test sees and does of the CLIs that note everything below `home`. */
export function wordsOf(home) {
  const lines = (name) => { try { return fs.readFileSync(path.join(home, name), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const file = (n) => path.join(home, "gates", String(n));
  const mcp = () => lines("mcp.jsonl");
  return {
    orders: () => lines("orders.jsonl").sort((a, b) => a.n - b.n), mcp, open: (n) => fs.writeFileSync(file(n), "open"),
    reached: (n) => waitForTruthy(() => fs.existsSync(`${file(n)}.waiting`), `order ${n} at its gate`),
    answered: (tool) => waitForTruthy(() => mcp().find((x) => x.tool === tool && "text" in x), `the answer of ${tool}`),
  };
}
function withServer(provider, run, { inProcess, paths, limits, grants, both, bin, scripts, brought, standIns, engine }) {
  return withAgentsServer(async (ctx) => {
    // The fake Claude writes its sessions only below its own folder.
    if (both) { process.env.CLAUDE_CONFIG_DIR = path.join(ctx.root, "claude-home"); fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR); }
    const call = async (method, p, body) => {
      const r = await fetch(`${ctx.base}${p}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const answer = await r.json();
      if (!r.ok) throw Object.assign(new Error(`${method} ${p}: ${r.status} ${JSON.stringify(answer)}`), { status: r.status, answer });
      return answer;
    };
    const wire = await wireTo(ctx.port);
    const machine = await startFakeMachine({ paths, bin, brought, standIns, url: `ws://127.0.0.1:${wire.port}/api/machines/channel`, headers: { "x-cbase-machine": MACHINE }, limits: { retryFirstMs: 20, ...limits }, scripts: { claude: (home) => ACCOUNT(home, "claude") + claudeThere(home).replace(/^#!.*\n/, ""), codex: (home) => ACCOUNT(home, "codex") + codexThere(home), ...scripts } });
    try {
      const chat = await call("POST", "/api/chats", { workspaceId: ctx.ws.id, provider, ...PROVIDERS[provider], permissionMode: "bypassPermissions" });
      await call("PATCH", `/api/chats/${chat.id}`, { title: "On the machine" });
      const folder = path.join(machine.home, "work");
      fs.mkdirSync(folder);
      const copy = inProcess ? await openHere(chat.id, machine.remoteOf(folder)) : await ctx.ask("folder", { chatId: chat.id, machineId: MACHINE, folder: machine.remoteOf(folder) });
      const known = (more = {}) => call("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "Fake machine", state: "ok", maxChats: 2, grants: [{ grant: "all", kind: "workspace", ref: ctx.ws.id, name: "all", confirmed: true }], ...more }] });
      if (grants) await known();
      const texts = async () => (await call("GET", `/api/chats/${chat.id}/log`)).filter((m) => m.role === "assistant").map((m) => m.text);
      const bench = {
        ...ctx, ...wordsOf(machine.home), chat, copy, folder, machine, wire, call, texts, known, server: wordsOf(ctx.root),
        crash: ctx.crash,
        send: (text) => call("POST", `/api/chats/${chat.id}/message`, { text }),
        left: () => waitForTruthy(() => { try { return Number(fs.readFileSync(path.join(machine.home, "left"), "utf8")); } catch { return 0; } }, "the command it started"),
        silent: (on = true) => (on ? fs.writeFileSync(path.join(machine.home, "silent"), "") : fs.rmSync(path.join(machine.home, "silent"), { force: true })),
        refuses: (word) => fs.appendFileSync(path.join(machine.home, "refused-words"), `${word}\n`),
        noSession: () => fs.writeFileSync(path.join(machine.home, "no-session"), ""),
        said: (text) => waitForTruthy(async () => (await texts()).includes(text), `"${text}" in the history`),
        running: async () => (await call("GET", "/api/runs/active")).runs > 0,
        over: () => waitForTruthy(async () => (await call("GET", "/api/runs/active")).runs === 0, "the turn is over"),
        query: (sql, ...values) => { const db = ctx.db(); try { return db.prepare(sql).all(...values); } finally { db.close(); } },
        change: (sql, ...values) => { const db = new DatabaseSync(path.join(ctx.dataRoot, "data", "automater.db"), { timeout: 2_147_483_647 }); try { db.prepare(sql).run(...values); } finally { db.close(); } },
        row: () => { const db = ctx.db(); try { return db.prepare("SELECT * FROM active_runs WHERE chat_id = ?").get(chat.id); } finally { db.close(); } },
        messages: () => call("GET", `/api/chats/${chat.id}/log`),
      };
      bench.forgetMachine = () => (inProcess ? import("./machine-harness.mjs").then((h) => h.removeMachine(MACHINE)) : ctx.ask("forget-machine", { machineId: MACHINE }));
      try { await run(bench); } finally { await bench.forgetMachine().catch(() => {}); } // a turn left over would wait for a machine that never comes back
    } finally {
      wire.mend();
      await machine.close();
      await wire.close();
    }
  }, { codex: both ? `#!/usr/bin/env node\n${codexThere(LOCATION)}` : true, ...(both ? { claude: claudeThere(LOCATION) } : {}), childProcess: !inProcess, engine });
}
