// Two workspaces, two accounts per provider, at the same time: whatever a workspace starts uses the account it has chosen. Real server, three fakes,
// accounts (accounts-harness.mjs: every start is written down with its account).
//   (1) chat, title, subagent, workflow agent, outer-loop run, scheduled job of one workspace use its account, those of the neighbour the other,
//       side by side; the same at every provider
//   (2) what an agent leaves running gets the logins of its workspace: the command of a monitor, also when it starts again after a restart (then: of the
//       choice that stands by then), and the hook at the end of a subagent (its own provider with the account of its turn)
//
// Counter-tests, each seen red:
//   agents.js: the first account in the spec of an agent; outerloop/run.js, scheduled/run.js, dynworkflows/run.js run through the same place        => (1)
//   do-run.js: `firstAccount(providerId)`                                                          => (1)
//   post-run.js: the title without `chatId`                                                        => (1)
//   do-run.js / monitors.js / agents.js subagentStopHook: `env` without accountEnvironment         => (2), one each
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { startOuterLoopRun } from "../electron/server/outerloop/run.js";
import { accountEnvironment } from "../electron/server/providers/account-environment.js";
import { monitorsRestartGrace } from "../electron/server/runs/monitors.js";
import { cadenceOff, nextOccurrence } from "../electron/server/scheduled/cadence.js";
import { startRun as startOccurrence } from "../electron/server/scheduled/run.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { agent, withAccounts, workflow } from "./accounts-harness.mjs";
import { MODEL, plan } from "./chat-tree-harness.mjs";

const VARS = ["CLAUDE_SECURESTORAGE_CONFIG_DIR", "CODEX_HOME"];
const say = (word) => [["say", word]];
const model = (p) => MODEL[p].split("::")[1];

for (const p of ["claude", "codex", "openrouter"]) {
  test(`(1) ${p}: each workspace works with its own account, in every kind of work`, () => withAccounts(async ({ appAgent, call, ws, chatAt, write, waitForTruthy, waitForQuiet, further, choose, workspace, starts }) => {
    const work = further(p);
    const other = await workspace("other");
    await choose(p, work, other.id);
    await appAgent("title", MODEL[p]);
    const lead = p === "openrouter" ? "codex" : "openrouter"; // the agents run at another provider than their chat
    const chats = {};
    for (const [w, name] of [[ws.id, "here"], [other.id, "there"]]) {
      const at = (provider, title, more = {}) => chatAt(provider, { title, workspaceId: w, ...more });
      const chat = await at(p, "Chat");
      const untitled = (await call("POST", "/api/chats", { workspaceId: w, provider: p, model: model(p), permissionMode: "bypassPermissions" })).body;
      const withAgent = await at(lead, "Agent"), withFlow = await at(lead, "Flow", { ultracode: true }), looped = await at(lead, "Loop"), job = await at(p, "Job");
      chats[name] = { chat, untitled, withAgent, withFlow, looped, job };
      store.addMessage(looped.id, "user", "Please rebuild it.");
      store.addMessage(looped.id, "assistant", "It is rebuilt.");
      const viewer = store.createOuterLoopAgent({ id: crypto.randomUUID(), workspaceId: w, name: "Viewer", trigger: [{ kind: "quiet", minutes: 5 }], provider: p, model: model(p) });
      store.setOuterLoopActive(viewer.id, looped.id, true, 0);
      const c = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "UTC" });
      const raw = { id: crypto.randomUUID(), workspaceId: w, instructions: plan(say("OCCURRENCE")), cadence: "daily", plan: c.plan, cron: c.cron, oneTimeAt: c.oneTimeAt, timeZone: "UTC", createdAt: Date.now() };
      store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
      store.updateChat(job.id, { jobId: raw.id });
      Object.assign(chats[name], { viewer, jobId: raw.id });
    }
    // Side by side, not one workspace after the other.
    await Promise.all(Object.values(chats).flatMap((c) => [
      write(c.chat.id, say("x")), write(c.untitled.id, say("x")), write(c.withAgent.id, [agent(MODEL[p]), ["say", "x"]]),
      write(c.withFlow.id, [workflow(`return await agent('Look.', { model: '${MODEL[p]}', label: 'look' });`), ["say", "x"]]),
      startOuterLoopRun({ agent: c.viewer, chat: c.looped, trigger: "quiet" }), startOccurrence(store.getScheduledJob(c.jobId), "hand"),
    ]));
    const done = "SELECT count(*) AS n FROM dyn_workflow_runs WHERE status = 'finished'";
    await waitForTruthy(() => db.prepare(done).get().n === 2, "both workflows");
    await waitForQuiet();

    const mine = (w) => starts.filter((s) => s.provider === p && s.workspaceId === w).map((s) => s.account);
    if (p !== "openrouter") {
      assert.deepEqual([...new Set(mine(ws.id))], [p]);
      assert.deepEqual([...new Set(mine(other.id))], [work]);
      assert.deepEqual([mine(ws.id).length, mine(other.id).length], [6, 6], "chat, chat without a title, agent, workflow agent, outer loop, scheduled job");
      const titles = starts.filter((s) => s.provider === p && s.once).map((s) => s.account).sort();
      assert.deepEqual([titles.filter((a) => a === p).length >= 1, titles.filter((a) => a === work).length >= 1], [true, true], JSON.stringify(titles));
    }
    // What was booked says the same, and for the loop engine it is what there is to see (the fake Claude reports no tokens).
    if (p !== "claude") {
      const rows = db.prepare("SELECT e.account, e.source, e.kind, c.workspace_id AS w FROM usage_events e JOIN chats c ON c.id = e.chat_id WHERE e.provider = ?").all(p);
      for (const [w, account] of [[ws.id, p], [other.id, work]]) {
        const own = rows.filter((r) => r.w === w);
        assert.ok(own.length >= 5, `${w}: ${own.length}`);
        assert.deepEqual([...new Set(own.map((r) => r.account || p))], [account], JSON.stringify(own));
      }
    }
  }));
}

test("(2) a monitor and the hook at the end of a subagent get the logins of the workspace", () => withAccounts(async ({ root, call, ws, chatAt, write, waitForTruthy, waitForQuiet, further, choose, restart }) => {
  const claude = further("claude"), codex = further("codex", "Second"), third = further("codex", "Third");
  const values = (own) => { const e = { ...process.env, ...accountEnvironment(ws.id, null, own) }; return VARS.map((v) => e[v] ?? "unset").join("|"); };
  const print = (file) => `printf '%s\\n' "${VARS.map((v) => `\${${v}-unset}`).join("|")}" >> "${path.join(root, file)}"`;
  const lines = (file) => { try { return fs.readFileSync(path.join(root, file), "utf8").trim().split("\n"); } catch { return []; } };
  await choose("claude", claude);
  await choose("codex", codex);
  await call("PUT", "/api/agent-hooks", { hooks: [{ event: "SubagentStop", command: print("hook.txt") }] });
  const chat = await chatAt("codex");
  await write(chat.id, [["tool", "cbase_monitor", { command: `${print("monitor.txt")}; while [ ! -e "${path.join(root, "enough")}" ]; do sleep 1; done`, description: "watch", persistent: true }], agent(MODEL.codex), ["say", "x"]]);
  await waitForTruthy(() => lines("monitor.txt").length === 1 && lines("hook.txt").length === 1, "monitor and hook");
  assert.deepEqual([lines("monitor.txt"), lines("hook.txt")], [[values({ provider: "codex", account: codex })], [values({ provider: "codex", account: codex })]]);
  await choose("codex", third);
  await restart({ stopNothing: true, withBackground: true });
  monitorsRestartGrace(); // the harness holds the timer after a start
  await waitForTruthy(() => lines("monitor.txt").length === 2, "the monitor again");
  assert.deepEqual(lines("monitor.txt")[1], values());
  fs.writeFileSync(path.join(root, "enough"), "");
  await waitForQuiet();
}));
