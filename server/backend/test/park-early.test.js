// An agent parked at a usage limit continues BEFORE its reset when a newer measurement shows the limit free (runs/park-early.js).
// Failure mode: the last agent of a dynamic workflow stood parked for hours on the reset the provider had named, while the limit had
// long been lifted (a redeemed reset) and other runs of the same provider worked.
//   (1) main seam: a Codex subagent parks for an hour; while the live answer says "at the limit" it stays and costs one question per
//       span; once it says "free" the sweeper's tick wakes it — nobody touches the alarm — and it resumes its thread
//   (2) what counts as free: a measurement after parking, ordinary usage allowed, no lock on the agent's own model; never for a limit
//       known only from the error message, never when nothing is readable
//   (3) once per reset: the agent that hits the same limit again waits for the clock; a new reset may be left early again
// COUNTER-TESTS: server.js without the call in the sweeper => (1); limit-gate.js without `measured` / without `<= since` / without
// `ordinaryUsageAllowed` / with `windows` instead of `own` => (2); agent-runtime.js alarm without the comparison, or without `identifier` => (3).
//
// Run (alone): CBASE_UI_LANG=de CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_AGENT_STALL_MS=3600000
// CBASE_EMBED_OFFLINE=1 node --test server/backend/test/park-early.test.js
process.env.CBASE_SWEEP_MS = "200"; // the tick under test; the test waits for its effect, not for a time

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { createAgentRuntime } from "../electron/server/providers/agent-runtime.js";
import { setCodexLimitsReader } from "../electron/server/providers/connectors/codex-limits.js";
import { liveAgents, parkWakeupCount } from "../electron/server/runs/agents.js";
import { limitFreeByMeasurement } from "../electron/server/runs/limit-gate.js";
import { wakeParkedIfFree } from "../electron/server/runs/park-early.js";
import { LOCATION, fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";

const HOUR = 3_600_000;
const answer = ({ used = 0, allowed = true } = {}) => {
  const bucket = {
    limitId: "codex", primary: { usedPercent: used, windowDurationMins: 300, resetsAt: Math.floor((Date.now() + HOUR) / 1000) },
    secondary: { usedPercent: 3, windowDurationMins: 10080, resetsAt: Math.floor((Date.now() + 90 * HOUR) / 1000) },
    credits: { hasCredits: false, unlimited: false, balance: null }, planType: "team", rateLimitReachedType: null,
  };
  return { ordinaryUsageAllowed: allowed, rateLimits: bucket, rateLimitsByLimitId: { codex: bucket } };
};
const FULL = { used: 100, allowed: false };

// Without the developer's real account (as in agent-limit-parking.test.js).
async function withoutAccount(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-park-early-"));
  const names = ["HOME", "PATH", "CODEX_HOME", "CLAUDE_CODE_OAUTH_TOKEN"];
  const prior = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    const shim = path.join(root, "shim");
    for (const d of ["shim", "home", "codex-home"]) fs.mkdirSync(path.join(root, d));
    fs.writeFileSync(path.join(shim, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    process.env.HOME = path.join(root, "home");
    process.env.CODEX_HOME = path.join(root, "codex-home");
    process.env.PATH = `${shim}:${process.env.PATH}`;
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    return await fn();
  } finally {
    setCodexLimitsReader(null);
    for (const [k, v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const claude = fakeClaude({
  main: `
    if (text.startsWith("<task-notification>")) {
      finished(); say({ type: "result", result: "Delivered: " + text.replace(/\\s+/g, " ").slice(0, 3000), session_id: "main-session" });
      return;
    }
    const input = { description: "Codex part", prompt: "Look.", run_in_background: true, model: "codex::gpt-5.1-codex" };
    say({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "bg1", name: "mcp__cbase__cbase_agent", input }] } });
    const t = textOf(await mcpCall("cbase_agent", input));
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bg1", content: t }] } });
    finished(); say({ type: "result", result: "Agent started", session_id: "main-session" });`,
});
// The first call fails at the limit, `resume` reports.
const codex = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
try { fs.writeFileSync(path.join(${JSON.stringify(LOCATION)}, "pids", String(process.pid)), "codex"); } catch {}
const say = (o) => console.log(JSON.stringify(o));
const argv = process.argv.slice(2);
const ri = argv.indexOf("resume");
say({ type: "thread.started", thread_id: ri >= 0 ? argv[ri + 1] : "codex-early" });
say({ type: "turn.started" });
if (ri < 0) {
  say({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again in 3600s." } });
  process.exitCode = 1;
} else {
  say({ type: "item.completed", item: { id: "a1", type: "agent_message", text: "Finding over resume " + argv[ri + 1] } });
  say({ type: "turn.completed", usage: { input_tokens: 9, output_tokens: 4 } });
}
`;

test("(1) a parked Codex agent continues once the live answer shows the limit free — woken by the tick, not by the alarm", async () => {
  await withoutAccount(() => withAgentsServer(async ({ base, chat, waitForTruthy, waitForLog, waitForIdle }) => {
    let asked = 0;
    setCodexLimitsReader(async () => { asked += 1; return answer(FULL); });
    await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "Work with an agent" }) });
    const delivered = (l) => l.some((m) => m.role === "assistant" && /Delivered: .*Codex part/.test(m.text));
    const z = await waitForTruthy(async () => liveAgents().find((a) => a.chatId === chat.id && a.status === "parked")
      || (delivered(await json(`${base}/api/chats/${chat.id}/log`)) ? { status: "never parked" } : null), "parked or report");
    assert.equal(z.status, "parked");
    assert.ok(z.parkedUntil > Date.now() + HOUR / 2, "parked for an hour");

    const before = asked;
    assert.equal(await wakeParkedIfFree(), 0, "at the limit: it stays parked");
    assert.equal(await wakeParkedIfFree(), 0);
    assert.ok(asked - before <= 1, `one question per span, not one per tick: ${asked - before}`);
    assert.equal(parkWakeupCount(), 1);

    setCodexLimitsReader(async () => answer()); // the limit is lifted, the alarm still stands an hour away
    const log = await waitForLog(chat.id, delivered);
    assert.match(log.map((m) => m.text).join("\n"), /Finding over resume codex-early/, "the same thread continues");
    await waitForIdle();
    assert.equal(parkWakeupCount(), 0, "the alarm is gone");
  }, { claude, codex }));
});

test("(2) free is only a measurement after parking that shows no lock for the agent's own model", async () => {
  await withoutAccount(async () => {
    const since = Date.now() - 1000;
    const ask = (o) => limitFreeByMeasurement({ provider: "codex", model: "gpt-6-sol", measured: true, since, ...o });
    const reads = (o) => { let n = 0; setCodexLimitsReader(async () => { n += 1; return answer(o); }); return () => n; };
    let asked = reads();
    assert.equal(await ask({ measured: false }), false, "a limit known only from the error message");
    assert.equal(asked(), 0, "and nobody is asked for it");
    assert.equal(await ask(), true);
    assert.equal(await ask({ measured: undefined }), true, "an image from before the field: the live answer decides itself");
    assert.equal(await ask({ since: Date.now() + 60_000 }), false, "a measurement from before parking");
    reads({ allowed: false });
    assert.equal(await ask(), false, "ordinary usage not allowed, although no window is full");
    reads({ used: 100 });
    assert.equal(await ask(), false, "a full window");
    setCodexLimitsReader(async () => { throw new Error("not readable"); });
    assert.equal(await ask(), false, "nothing readable");
    asked = reads();
    assert.equal(await ask({ provider: "openrouter" }), false);
    assert.equal(asked(), 0);

    // Claude: the week of ONE model is full — it holds that model's agent, not the others.
    const at = Date.now();
    const iso = new Date(at + HOUR).toISOString();
    store.setSetting("usage_cache_v1", JSON.stringify({ at, limits: [
      { kind: "session", group: "session", percent: 4, resets_at: iso },
      { kind: "weekly_scoped", group: "weekly", percent: 100, resets_at: iso, scope: { model: { id: null, display_name: "Fable" } } },
    ] }));
    const forClaude = (model, o = {}) => ask({ provider: "claude", model, ...o });
    assert.equal(await forClaude("claude-opus-5-6"), true);
    assert.equal(await forClaude("claude-fable-5-2"), false, "its own weekly window is full");
    assert.equal(await forClaude("claude-opus-5-6", { measured: undefined }), false, "Claude without the field: the clock");
  });
});

test("(3) woken early once per reset; the same limit again waits for the clock, a new reset may be left early again", async () => {
  const parks = [];
  let next = null;
  const parked = () => new Promise((r) => { next = r; });
  let resetsAt = Date.now() + HOUR;
  const rt = createAgentRuntime({
    chatId: "c-early", cwd: process.cwd(), parentProvider: "codex", instance: "~/machine-abc",
    resolveRef: () => ({ connector: {}, providerId: "codex", model: "gpt-6-sol" }),
    buildSpec: () => ({}),
    runChat: async () => ({ code: 1, stderr: "usage limit", sessionId: "s1" }),
    atLimit: async () => ({ dueAt: resetsAt, resetsAt, measured: true }),
    wakeup: (ms, fn, limit, owner) => { parks.push({ fn, limit, owner }); next?.(); return () => {}; },
  });
  let wait = parked();
  await rt.start({ prompt: "Do something", run_in_background: true });
  await wait;
  assert.deepEqual(parks[0].limit, { provider: "codex", account: "", model: "gpt-6-sol", measured: true });
  assert.equal(parks[0].owner.identifier, "~/machine-abc", "with the place it works at: the account there counts (runs/agents.js wakeup)");
  wait = parked(); parks[0].fn({ early: true }); await wait;
  assert.equal(parks[1].limit, null, "the same reset again: only the clock");
  resetsAt += 5 * HOUR;
  wait = parked(); parks[1].fn(); await wait;
  assert.equal(parks[2].limit?.provider, "codex", "a new reset");
  rt.close();
});
