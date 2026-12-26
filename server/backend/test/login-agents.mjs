// The bench of the tests in which agents wait for a sign-in (login-waiting, login-waiting-work, login-step, login-step-back, login-ends, login-late, login-work): real server, real cbase MCP server
// and agent core; the providers are played (login-providers.mjs), and so are the browser half and the person (login-harness.mjs).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { dynWorkflowSituation } from "../electron/server/dynworkflows/run.js";
import { liveAgents } from "../electron/server/runs/agents.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { json, withAgentsServer } from "./agent-harness.mjs";
import { gatewayAt, standIn, withLogin } from "./login-harness.mjs";
import { MODELS, PROVIDERS, fakes } from "./login-providers.mjs";

process.env.CBASE_LOGIN_GRACE_MS = "0"; // nobody answers without being asked: the call returns at once
process.env.NPX_BIN = "/usr/bin/true"; // the loop engine starts every server of its run, and nobody here needs a browser
process.env.CBASE_AGENT_IDLE_MS = String(24 * 3_600_000);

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

/**
 * `provider`: the one of the chat, and with it of its agents. `words`: see lastWord in login-providers.mjs. `model` (the fields of the chat) with
 * `claude`, `codex` or `engine`: a test that plays a provider itself.
 */
export async function bench(fn, { provider = "claude", model = null, words = false, ...opts } = {}) {
  let place = "";
  const played = fakes({ words, root: () => place });
  if (provider !== "openrouter") delete played.engine; // its endpoint and its catalogue only where it is needed
  await withLogin(standIn(), (half) => withAgentsServer(async (ctx) => {
    const { base, root } = ctx, waitForTruthy = hopeful(base, ctx.waitForTruthy);
    place = root;
    const own = model || (provider === "claude" ? null : { ...MODELS[provider], permissionMode: "bypassPermissions" });
    const chat = !own ? ctx.chat : await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, permissionMode: "default", ...own }) });
    if (own) await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: "Sign-ins" }) }); // like the one of the harness: no oneshot for a title
    const b = {
      ...ctx, provider, waitForTruthy, chat, half, gate: gatewayAt(base),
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
    try {
      await fn(b);
      for (const who of ["main", "sub"]) assert.deepEqual(b.inputs(who).filter((i) => i.twice), [], `${who}: an input stands in its request once`);
    } finally { for (const l of store.openLogins()) await fetch(`${base}/api/chats/${l.chatId}/logins/${l.signIn}/done`, { method: "POST", headers: { connection: "close" } }).catch(() => {}); }
  }, { ...played, ...opts }));
}
/** The same test in a chat of each provider. */
export const forEachProvider = (name, fn, opts) => { for (const provider of PROVIDERS) test(`${name} [${provider}]`, () => bench(fn, { ...opts, provider })); };

export const WF = (tag, script) => ({ w: "cbase_dynamic_workflow", tag, args: { script: `export const meta = { name: '${tag}', description: 'Sign-ins', phases: [{ title: 'One' }] }\n${script}\n` } });
export const ask = (tag, ops) => `agent(${JSON.stringify(`{TAG:${tag}} ${DO(...ops)}`)}, { label: '${tag}' })`;
export const journal = (runId, n) => store.readDynJournal(runId).filter((e) => e.n === n);
export const runOver = (b, runId) => b.waitForTruthy(() => (store.readDynRun(runId)?.status !== "running" && store.readDynRun(runId)?.status !== "interrupted" ? store.readDynRun(runId) : null), "workflow over");
export const ultracode = (b) => json(`${b.base}/api/chats/${b.chat.id}`, { method: "PATCH", body: JSON.stringify({ ...(b.provider === "claude" ? { model: MODELS.claude.model } : {}), ultracode: true }) });

/** An instruction node of a graph. */
export const step = (id, text) => ({ id, type: "instruction", title: id.toUpperCase(), text });
/** Starts a graph of two steps, the first with these tools, and gives what the tests ask of it. */
export const twoSteps = (b, ...ops) => steps(b, `FIRST ${DO(...ops)}`, "SECOND");
export function steps(b, ...texts) {
  const nodes = [{ id: "s", type: "start", title: "Start" }, ...texts.map((t, i) => step(String.fromCharCode(97 + i), t)), { id: "end", type: "end", title: "End" }];
  const graph = { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) };
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: b.ws.id, projectId: null, name: `W ${crypto.randomUUID()}`, createdAt: now, updatedAt: now, graph });
  store.updateWorkflow(w.id, { run: { doneAll: false }, lock: { scope: "off" } });
  const begun = b.inputs("main").length;
  beginWorkflow(store.getChat(b.chat.id), store.getWorkflow(w.id), "go");
  const g = {
    run: () => store.getWorkflowRun(b.chat.id),
    pending: () => g.run()?.cursor?.pending || null,
    /** Held for this request, the oldest one that is open; without it: for any. */
    held: (row = null) => b.waitForTruthy(() => g.run()?.status === "waiting" && g.pending()?.requestId && (!row || g.pending().requestId === row.signIn), `held at ${row?.id ?? "any"}`),
    inputs: () => b.inputs("main").slice(begun).map((i) => i.text),
    second: () => g.inputs().some((t) => t.includes("SECOND")),
    done: async () => { await b.waitForTruthy(() => !store.workflowOpen(g.run()), "over"); await b.waitForIdle(); return g.run().status; },
  };
  return g;
}
