// The bench of the tests in which agents wait for a sign-in (login-waiting, login-step, login-ends, login-late): real server, real cbase MCP server
// and agent core; the providers are played, and so are the browser half and the person (login-harness.mjs).
import fs from "node:fs";
import path from "node:path";
import * as store from "../electron/server/store.js";
import { dynWorkflowSituation } from "../electron/server/dynworkflows/run.js";
import { liveAgents } from "../electron/server/runs/agents.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { LOCATION, fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import { gatewayAt, standIn, withLogin } from "./login-harness.mjs";

process.env.CBASE_LOGIN_GRACE_MS = "0"; // nobody answers without being asked: the call returns at once
process.env.CBASE_AGENT_IDLE_MS = String(24 * 3_600_000);

// Both roles do what stands behind "DO:" in their input, one tool after the other, and end their turn. Every input is noted with the
// session it arrived in, every answer of a tool under its tag.
const body = (who) => `
  // The instructions of a scheduled job stand in the system prompt.
  const job = (text.startsWith("Geplanter Lauf") ? joined : text).replaceAll("&quot;", String.fromCharCode(34)); // the first message of a child chat is escaped
  const session = arg("--resume") || (${JSON.stringify(who)} + "-" + ((/\\{TAG:(\\w+)\\}/.exec(text) || [])[1] || "main"));
  fs.appendFileSync(path.join(LOCATION, "${who}-inputs"), JSON.stringify({ session, resumed: Boolean(arg("--resume")), text }) + "\\n");
  say({ type: "system", subtype: "init", session_id: session });
  const at = job.indexOf("DO:[");
  const ops = at < 0 || text.includes("<task-notification>") ? [] : JSON.parse(job.slice(at + 3, job.lastIndexOf(":OD")));
  for (const [i, op] of ops.entries()) {
    if (op.gate) { await gate(op.gate); continue; }
    if (op.limit && arg("--resume")) continue;
    if (op.limit) { process.stderr.write("Claude usage limit reached · resets at " + new Date(Date.now() + 3600000).toISOString() + "\\n"); process.exit(1); }
    const id = "toolu_" + (op.tag || i) + "_" + process.pid;
    say({ type: "assistant", message: { id: "m-" + id, content: [{ type: "tool_use", id, name: "mcp__cbase__" + op.w, input: op.args }] } });
    let t = "";
    try { t = textOf(await mcpCall(op.w, op.args)); } catch (e) { t = "ERROR " + (e && e.message ? e.message : String(e)); }
    if (op.tag) fs.writeFileSync(path.join(LOCATION, "result-" + op.tag), t);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: t }] } });
  }
  const last = (/"status":"(\\w+)"/.exec(text) || [])[1];
  if (last && session.endsWith("held")) await gate(session); // answered, and at work
  const word = "${who} " + (last ? "heard " + last : "turn over") + " in " + session;
  say({ type: "assistant", message: { id: "end-" + process.pid + "-" + turn, content: [{ type: "text", text: word }] } });
  finished();
  say({ type: "result", result: word, session_id: session });`;
export const claude = fakeClaude({ main: body("main"), sub: body("sub"), oneshot: "respond(prompt.includes(\"You soberly check\") ? '{\"achieved\": true, \"note\": \"ok\"}' : \"Title\");" });
export const DO = (...ops) => `DO:${JSON.stringify(ops)}:OD`;
export const LOGIN = (tag, reason = "to read the invoice") => ({ w: "cbase_login", tag, args: { reason } });
export const AGENT = (tag, ops, more = {}) => ({ w: "cbase_agent", tag: `agent-${tag}`, args: { description: `Agent ${tag}`, prompt: `{TAG:${tag}} ${DO(...ops)}`, run_in_background: true, ...more } });

/** Nothing happens in the server on its own any more: at most agents are left that wait for a person or for a date. */
async function standsStill(base) {
  const { open } = await json(`${base}/api/runs/active`);
  return Object.entries(open).every(([what, n]) => !n || what === "agents" || what === "dynWorkflows")
    && liveAgents().every((a) => a.status === "parked") && !dynWorkflowSituation().some((r) => r.computes);
}
/**
 * waitForTruthy that ends when what it waits for cannot come any more: the server was asked STILL times in a row, stood still each time, and
 * the condition did not hold afterwards either. Whoever gets here has a test that hangs — the count only decides how soon it says so.
 */
const STILL = 80;
const hopeful = (base, waitForTruthy) => (check, what = "") => {
  let still = 0;
  return waitForTruthy(async () => {
    const idle = await standsStill(base).catch(() => false); // before the look: what came in between is seen by it
    const got = await check();
    if (got) return got;
    still = idle ? still + 1 : 0;
    if (still >= STILL) throw new Error(`waiting for something that cannot come any more, the server stands still: ${what || check}`);
    return null;
  }, what);
};

export async function bench(fn, { model = null, ...opts } = {}) {
  await withLogin(standIn(), (half) => withAgentsServer(async (ctx) => {
    const { base, root } = ctx, waitForTruthy = hopeful(base, ctx.waitForTruthy);
    const chat = !model ? ctx.chat : await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, permissionMode: "default", ...model }) });
    const b = {
      ...ctx, waitForTruthy, chat, half, gate: gatewayAt(base),
      hold: { ...ctx.gate, reached: (name) => waitForTruthy(() => fs.existsSync(path.join(root, "gates", `${name}.waiting`)), `gate ${name}`) },
      say: (text, id = chat.id) => json(`${base}/api/chats/${id}/message`, { method: "POST", body: JSON.stringify({ text }) }),
      result: (tag) => waitForTruthy(() => { try { return fs.readFileSync(path.join(root, `result-${tag}`), "utf8"); } catch { return null; } }, `result ${tag}`),
      inputs: (who) => { try { return fs.readFileSync(path.join(root, `${who}-inputs`), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } },
      heard: (who, status, n = 1) => waitForTruthy(() => { const l = b.inputs(who).filter((x) => x.text.includes(`"status":"${status}"`)); return l.length >= n ? l : null; }, `${who} heard ${status}`),
      active: () => json(`${base}/api/runs/active`),
      turnsOver: () => waitForTruthy(async () => (await b.active()).runs === 0, "no turn runs"),
      open: (pick = () => true) => waitForTruthy(() => store.openLogins(chat.id).find(pick), "open request"),
      ended: (id) => waitForTruthy(() => store.loginRequest(id)?.ended, `${id} over`),
      // Its turn is over and it waits. turnsOver() says that of the main agent alone: an answer that comes earlier goes into the open turn.
      parked: (row) => waitForTruthy(() => (row.dynRun ? store.readDynJournal(row.dynRun).filter((e) => e.agentId === row.agentId).at(-1)?.kind === "waiting"
        : store.readSubagent(chat.id, row.agentId)?.state === "parked"), "parked"),
      seen: (text) => waitForTruthy(async () => (await json(`${base}/api/chats/${chat.id}/log`)).some((m) => m.role === "assistant" && m.text.includes(text)), `"${text}" in the history`),
      agents: async () => (await json(`${base}/api/chats/${chat.id}/agents`)).agents ?? [],
      again: async () => { await ctx.restart({ withBackground: true, stopNothing: true }); await fireHooks("restartGrace", {}); },
    };
    try { await fn(b); } finally { for (const l of store.openLogins()) await fetch(`${base}/api/chats/${l.chatId}/logins/${l.signIn}/done`, { method: "POST", headers: { connection: "close" } }).catch(() => {}); }
  }, { claude, ...opts }));
}

export const WF = (tag, script) => ({ w: "cbase_dynamic_workflow", tag, args: { script: `export const meta = { name: '${tag}', description: 'Sign-ins', phases: [{ title: 'One' }] }\n${script}\n` } });
export const ask = (tag, ops) => `agent(${JSON.stringify(`{TAG:${tag}} ${DO(...ops)}`)}, { label: '${tag}' })`;
export const journal = (runId, n) => store.readDynJournal(runId).filter((e) => e.n === n);
export const runOver = (b, runId) => b.waitForTruthy(() => (store.readDynRun(runId)?.status !== "running" && store.readDynRun(runId)?.status !== "interrupted" ? store.readDynRun(runId) : null), "workflow over");
export const ultracode = (b) => json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ model: "claude-opus-5-5", ultracode: true }) });
