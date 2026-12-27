// Several accounts on the real server: the three fakes of chat-tree-harness.mjs, and a registry that knows accounts. Used by the
// accounts-*.test.js of the runs.
//
//   withAccounts(fn, opts)   withProviders in a home of its own (no login of the machine), auto-continue on. `ctx` has in addition:
//     further(provider, name)     a second account that can be chosen → its id
//     choose(provider, account, workspaceId?)   PUT …/accounts → { status, body }; `continued` stands in the body
//     limited                     Map account → the words its provider refuses everything with (chat turn, agent, one-off call), as a CLI does:
//                                 an exit code and the words on stderr. Empty at the start
//     held                        Map account → a promise: a refused call of this account ends only then
//     starts                      every start in order: { provider, account, workspaceId, once }  (OpenRouter's chat turns are not in it: the
//                                 loop engine takes its connector apart)
//     claudeUsage(account, { percent, reset, at })   what was last measured of a Claude account
//     workspace(name)             a second workspace → its row
//     appAgent(key, ref)          the model an app agent runs with ("goal", "title")
//     limitRows(chatId)           what the chat says about its limits
//   everythingWaits(ctx, account?)   with the credit gate on and this Claude account (the workspace uses it; default: the first) at 100 %: one chat each whose turn, verdict (of Claude in a
//                            Codex chat), compaction, workflow agent and outer-loop run waits for Claude at the gate, and one whose subagent waits at the limit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { forgetUsage } from "../electron/server/account/usage.js";
import { setCodexLimitsReader } from "../electron/server/providers/connectors/codex-limits.js";
import { createAccountFolders, loginFile } from "../electron/server/providers/account-folders.js";
import { newAccountId } from "../electron/server/providers/accounts.js";
import { startOuterLoopRun } from "../electron/server/outerloop/run.js";
import { getConnector, registerConnector } from "../electron/server/providers/index.js";
import { liveAgents } from "../electron/server/runs/agents.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { MODEL, withProviders } from "./chat-tree-harness.mjs";

export const HOUR = 3_600_000;
export const CLAUDE_LIMIT = "You've hit your session limit. Try again in 2 hours.";
export const CODEX_LIMIT = "You've hit your usage limit. Try again in 3600s.";

const VARS = ["NPX_BIN", "HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR"];
const accountOf = (o, provider) => o?.account || provider;

/** The registry with its two CLIs looked at, and the accounts in `limited` refused. */
function watch({ limited, held, starts }) {
  const real = ["claude", "codex"].map(getConnector);
  for (const c of real) {
    registerConnector({
      ...c,
      runChat: async (a) => {
        const account = accountOf(a.spec, c.id);
        starts.push({ provider: c.id, account, workspaceId: a.spec.workspaceId || "", once: false });
        if (!limited.has(account)) return c.runChat(a);
        const sessionId = a.spec.resumeSessionId || null; // refused before there was a session
        const words = limited.get(account);
        await held.get(account);
        return { code: 1, sessionId, resultText: "", stderr: words };
      },
      runOnce: async (prompt, o = {}) => {
        const account = accountOf(o, c.id);
        starts.push({ provider: c.id, account, workspaceId: "", once: true });
        // The verdict on the target of a chat: reached. Neither fake knows the question.
        if (!limited.has(account)) return prompt.includes('{"achieved": true') ? '{"achieved": true, "note": "reached"}' : c.runOnce(prompt, o);
        const words = limited.get(account);
        await held.get(account);
        throw new Error(words);
      },
    });
  }
  return () => { for (const c of real) registerConnector(c); };
}

export const withAccounts = (fn, opts = {}) => withProviders(async (ctx) => {
  const before = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  const limited = new Map(), held = new Map(), starts = [];
  const unwatch = watch({ limited, held, starts });
  try {
    process.env.HOME = path.join(ctx.root, "home");
    fs.mkdirSync(process.env.HOME, { recursive: true });
    process.env.NPX_BIN = path.join(ctx.root, "npx"); // nothing is fetched, and no agent waits for a browser
    fs.writeFileSync(process.env.NPX_BIN, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    setCodexLimitsReader(async () => { throw new Error("no limits to read here"); });
    // Nobody but this server and the fakes is asked: a provider does not answer, and what was last measured counts (claudeUsage).
    globalThis.fetch = async (url, init) => (String(url?.url || url).startsWith("https:") ? new Response("{}", { status: 404 }) : realFetch(url, init));
    await ctx.call("PUT", "/api/auto-continue", { enabled: true });
    await fn({
      ...ctx, limited, held, starts,
      further: (provider, name = "Work") => {
        const id = newAccountId(provider);
        if (provider === "openrouter") return store.addProviderAccount({ id, name, apiKey: "or-key-2" }).id;
        createAccountFolders(id);
        fs.writeFileSync(loginFile(id), JSON.stringify(provider === "codex" ? { tokens: { access_token: `placeholder-${id}` } }
          : { claudeAiOauth: { accessToken: `placeholder-${id}`, expiresAt: Date.now() + 1000 * HOUR } }));
        return store.addProviderAccount({ id, name }).id;
      },
      choose: (provider, account, workspaceId = ctx.ws.id) => ctx.call("PUT", `/api/workspaces/${workspaceId}/accounts`, { provider, account }),
      claudeUsage: (account, { percent, reset = Date.now() + 48 * HOUR, at = Date.now() }) => {
        forgetUsage(account);
        store.setSetting(account === "claude" ? "usage_cache_v1" : `usage_cache_v1:${account}`, JSON.stringify({
          at, fiveHour: { utilization: 3, resetsAt: new Date(at + 3 * HOUR).toISOString() }, sevenDay: { utilization: percent, resetsAt: new Date(reset).toISOString() },
          extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: "EUR", disabled_reason: "" },
        }));
      },
      workspace: async (name) => {
        const folder = path.join(ctx.root, name);
        fs.mkdirSync(folder);
        return (await ctx.call("POST", "/api/workspaces", { name, path: folder })).body;
      },
      appAgent: async (key, ref) => {
        const [provider, model] = ref.split("::");
        assert.equal((await ctx.call("PUT", "/api/agent-models", { key, provider, model })).status, 200);
      },
      limitRows: (chatId) => store.listMessages(chatId).filter((m) => m.role === "limit").map((m) => JSON.parse(m.text)),
    });
  } finally {
    unwatch();
    globalThis.fetch = realFetch;
    setCodexLimitsReader(null);
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}, opts);

const say = (word) => [["say", word]];
export const agent = (model, prompt = "Look.") => ["tool", "cbase_agent", { name: "look", description: "look", prompt, model }];
export const workflow = (body) => ["tool", "cbase_dynamic_workflow", { script: `export const meta = { name: 'w', description: 'w', phases: [{ title: 'One' }] }\n${body}\n` }];
export const parkedAgent = (chatId) => liveAgents().find((a) => a.chatId === chatId && a.status === "parked");

export async function everythingWaits({ call, ws, chatAt, write, waitForTruthy, claudeUsage, limited, calls, appAgent }, account = "claude") {
  claudeUsage(account, { percent: 100 });
  await appAgent("goal", MODEL.claude);
  const long = await chatAt("claude", { title: "Compaction" });
  await write(long.id, say("SOMETHING-TO-COMPACT"));
  await waitForTruthy(async () => store.listMessages(long.id).some((m) => m.role === "assistant") && (await call("GET", "/api/runs/active")).body.runs === 0, "its turn is over");

  // The gate refuses a new agent of a chat; one that runs into the limit waits.
  limited.set(account, CLAUDE_LIMIT);
  const withAgent = await chatAt("codex", { title: "Agent" });
  await write(withAgent.id, [agent(MODEL.claude), ["say", "started"]]);
  await waitForTruthy(() => parkedAgent(withAgent.id), "agent parked");
  limited.delete(account);

  await call("PUT", "/api/credit-gate", { enabled: true });
  const waits = async (chatId, kind) => { const r = await waitForTruthy(() => store.getPendingResume(chatId), `${kind} waits`); assert.deepEqual([r.kind, r.reason, r.provider], [kind, "credit", "claude"]); };
  await call("POST", `/api/chats/${long.id}/compact`, {});
  await waits(long.id, "compact");
  const turn = await chatAt("claude", { title: "Turn" });
  await write(turn.id, say("TURN-DONE"));
  await waits(turn.id, "run");
  const judged = await chatAt("codex", { title: "Verdict" });
  await call("PATCH", `/api/chats/${judged.id}`, { goal: "All done" });
  await write(judged.id, say("WORKED"));
  await waits(judged.id, "judge");
  const withFlow = await chatAt("codex", { title: "Workflow", ultracode: true });
  await write(withFlow.id, [workflow(`return await agent('Look.', { model: '${MODEL.claude}', label: 'look' });`), ["say", "started"]]);
  const flow = await waitForTruthy(() => db.prepare("SELECT id FROM dyn_workflow_runs").get()?.id, `the workflow runs: ${JSON.stringify(calls().map((c) => c.text || c.error))}`);
  await waitForTruthy(() => store.readDynJournal(flow).some((e) => e.reason === "credit-gate"), "workflow agent at the gate");
  const looped = await chatAt("codex", { title: "Outer loop" });
  store.addMessage(looped.id, "user", "Please rebuild it.");
  store.addMessage(looped.id, "assistant", "It is rebuilt.");
  const viewer = store.createOuterLoopAgent({ id: "f0000000-0000-4000-8000-0000000000a1", workspaceId: ws.id, name: "Viewer", trigger: [{ kind: "quiet", minutes: 5 }], provider: "claude", model: MODEL.claude.split("::")[1] });
  store.setOuterLoopActive(viewer.id, looped.id, true, 0);
  const loop = await startOuterLoopRun({ agent: viewer, chat: looped, trigger: "quiet" });
  assert.equal(loop.reason, "parked", JSON.stringify(loop));
  return { turn, judged, long, withAgent, flow, loop, waits };
}
