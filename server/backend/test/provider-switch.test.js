// Changing the provider of a chat is ONE operation (POST /api/chats/:id/provider-switch): the conversation is summarized, and summary,
// provider and model stand together — or nothing changes.
//   (1) The old provider summarizes: the first turn at the new one begins with the summary, a message sent meanwhile too.
//   (2) The old provider is at its limit: the new one summarizes; no compaction stays parked with the old one, and one parked
//       earlier is dropped. The same for any other reason the old one cannot, such as being logged out (2b) — only not for a
//       history that is too long.
//   (3) Neither can: 409 with the reason, the chat keeps provider, model and session; nothing is parked.
//   (4) A slow summary: 202 `pending`, the outcome on the stream; nothing to summarize: only provider and model change.
//   (5) PATCH `provider` with an unsummarized conversation is refused (clients that still compact and switch in two steps),
//       after /compact and in an empty chat it goes through.
//   (6) A run parked at the old provider's limit continues at once with the new one: summary plus its message, once, the queue after
//       it in order, the strip goes, and the old reset starts nothing. The same for a chat that changes by PATCH.
//   (7) A failed switch leaves the parked run as it was; a row that waits for the project container keeps waiting, only its provider
//       changes; a verdict's row (its model is its own setting) is not touched.
//   (8) The old reset comes while the summary is being written: the parked run does not start beside it.
//   (9) Beside a running turn neither way changes the provider.
//   (10) A compacted chat whose next turn was stopped after a first thought: the summary is in the session now. PATCH refuses, and
//       /compact has something to do although only one message was spoken since.
//   (11) A graph workflow with a provider of its own, started in a chat with a conversation: summary first, then the first step, a
//       message sent meanwhile waits. If nobody can summarize, the workflow fails with the reason and the chat stays. In a new chat no
//       summary is written; a restart before the first step makes the change up.
//   (12) A question thread's PATCH: the same way — with summary, refused beside a turn, unchanged on a failure.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { fireAutoContinue } from "../electron/server/runs/auto-continue.js";
import { resumeInterruptedWork } from "../electron/server/runs/resume.js";
import { initialCursor } from "../electron/server/workflows.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

const claude = fakeClaude({
  main: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ provider: "claude", resume: arg("--resume"), text }) + "\\n");
  const sid = arg("--resume") || "s-" + process.pid;
  if (fs.existsSync(path.join(LOCATION, "claude-limit"))) { process.stderr.write("You've hit your session limit. Try again in 2 hours.\\n"); process.exit(1); }
  say({ type: "system", subtype: "init", session_id: sid });
  if (text.includes("THINK")) say({ type: "assistant", session_id: sid, message: { content: [{ type: "thinking", thinking: "hm" }] } });
  if (text.includes("HOLD")) await gate("turn");
  finished();
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "ok" }] } });
  say({ type: "result", result: "ok", session_id: sid });`,
  oneshot: `
  if (!prompt.includes("You are compacting")) respond("Title");
  else {
    fs.appendFileSync(path.join(LOCATION, "compactions.jsonl"), JSON.stringify({ provider: "claude" }) + "\\n");
    if (fs.existsSync(path.join(LOCATION, "claude-limit"))) { process.stderr.write("You've hit your session limit. Try again in 2 hours.\\n"); process.exit(1); }
    if (fs.existsSync(path.join(LOCATION, "claude-out"))) { process.stderr.write("Invalid API key · Please run /login\\n"); process.exit(1); }
    Promise.resolve(fs.existsSync(path.join(LOCATION, "hold")) ? gate("summary") : null).then(() => respond("SUMMARY-CLAUDE"));
  }`,
});
const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(LOCATION)};
const argv = process.argv.slice(2), say = (o) => console.log(JSON.stringify(o));
let input = "";
try { if (argv.at(-1) === "-") input = fs.readFileSync(0, "utf8"); } catch {}
const text = argv.join(" ") + input;
if (argv.includes("app-server")) process.exit(0);
if (text.includes("You are compacting")) {
  fs.appendFileSync(path.join(LOCATION, "compactions.jsonl"), JSON.stringify({ provider: "codex" }) + "\\n");
  if (fs.existsSync(path.join(LOCATION, "codex-broken"))) { process.stderr.write("codex cannot start\\n"); process.exit(1); }
  if (fs.existsSync(path.join(LOCATION, "codex-limit"))) { process.stderr.write("You've hit your usage limit. Try again in 2 hours.\\n"); process.exit(1); }
  const i = argv.indexOf("-o") >= 0 ? argv.indexOf("-o") : argv.indexOf("--output-last-message");
  if (i >= 0) fs.writeFileSync(argv[i + 1], "SUMMARY-CODEX");
  if (argv.includes("--json")) { say({ type: "item.completed", item: { type: "agent_message", text: "SUMMARY-CODEX" } }); say({ type: "turn.completed", usage: {} }); }
  else console.log("SUMMARY-CODEX");
} else if (argv.includes("--json")) {
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ provider: "codex", resume: argv.includes("resume"), text }) + "\\n");
  say({ type: "thread.started", thread_id: "thread-1" });
  say({ type: "item.completed", item: { type: "agent_message", text: "done" } });
  say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
}
`;
const cli = { claude, codex: CODEX };

const request = async (url, method, body) => { const r = await fetch(url, { method, headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const send = (ctx, text) => json(`${ctx.base}/api/chats/${ctx.chat.id}/message`, { method: "POST", body: JSON.stringify({ text }) });
const change = (ctx, provider = "codex", model = "gpt-5.6-sol") => request(`${ctx.base}/api/chats/${ctx.chat.id}/provider-switch`, "POST", { provider, model });
const turns = (ctx) => readJsonl(path.join(ctx.root, "turns.jsonl"));
const compactions = (ctx) => readJsonl(path.join(ctx.root, "compactions.jsonl")).map((c) => c.provider);
const flag = (ctx, name) => fs.writeFileSync(path.join(ctx.root, name), "1");
async function talked(ctx) { await send(ctx, "Remember the word"); await ctx.waitForQuiet(); return store.getChat(ctx.chat.id); }

test("(1) summary, provider and model in one step — a message sent meanwhile runs at the new provider with the summary", async () => {
  await withAgentsServer(async (ctx) => {
    await talked(ctx);
    flag(ctx, "hold");
    const answer = change(ctx);
    await ctx.gate.reached("summary");
    assert.equal(store.getChat(ctx.chat.id).provider, "claude", "nothing changes before the summary stands");
    assert.equal((await send(ctx, "which word?")).queued, true);
    ctx.gate.open("summary");
    const r = await answer;
    assert.deepEqual([r.status, r.body.ok, r.body.compacted, r.body.chat.provider, r.body.chat.model], [200, true, true, "codex", "gpt-5.6-sol"]);
    await ctx.waitForQuiet();
    const next = turns(ctx).at(-1);
    assert.equal(next.provider, "codex");
    assert.match(next.text, /SUMMARY-CLAUDE/);
    assert.deepEqual(compactions(ctx), ["claude"]);
  }, cli);
});

test("(2) the old provider is at its limit: the new one summarizes, no compaction stays parked", async () => {
  await withAgentsServer(async (ctx) => {
    await talked(ctx);
    flag(ctx, "claude-limit");
    const parked = await json(`${ctx.base}/api/chats/${ctx.chat.id}/compact`, { method: "POST", body: "{}" });
    assert.equal(parked.limited, true);
    assert.equal(store.getPendingResume(ctx.chat.id)?.kind, "compact", "the compaction parked before");
    const r = await change(ctx);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(compactions(ctx), ["claude", "claude", "codex"]);
    const c = store.getChat(ctx.chat.id);
    assert.equal(c.provider, "codex");
    assert.match(c.contextSummary, /SUMMARY-CODEX/);
    assert.equal(store.getPendingResume(ctx.chat.id), null);
    await send(ctx, "which word?");
    await ctx.waitForQuiet();
    assert.match(turns(ctx).at(-1).text, /SUMMARY-CODEX/);
  }, cli);
});

test("(2b) the old provider is logged out: the chat can leave it all the same", async () => {
  await withAgentsServer(async (ctx) => {
    await talked(ctx);
    flag(ctx, "claude-out");
    const r = await change(ctx);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(compactions(ctx), ["claude", "codex"]);
    const c = store.getChat(ctx.chat.id);
    assert.equal(c.provider, "codex");
    assert.match(c.contextSummary, /SUMMARY-CODEX/);
  }, cli);
});

test("(3) neither can summarize: the chat stays where it is and the answer says why", async () => {
  await withAgentsServer(async (ctx) => {
    const before = await talked(ctx);
    flag(ctx, "claude-limit");
    flag(ctx, "codex-broken");
    for (const reason of ["broken", "limit"]) { // the new provider cannot start, or is at its limit as well
      if (reason === "limit") { fs.rmSync(path.join(ctx.root, "codex-broken")); flag(ctx, "codex-limit"); }
      const r = await change(ctx);
      assert.equal(r.status, 409, reason);
      assert.equal(r.body.code, "PROVIDER_NOT_SWITCHED");
      assert.match(r.body.error, /^Der Anbieter wurde nicht gewechselt/);
    }
    const c = store.getChat(ctx.chat.id);
    assert.deepEqual([c.provider, c.model, c.claudeSessionId, c.contextSummary], [before.provider, before.model, before.claudeSessionId, ""]);
    assert.ok(c.claudeSessionId);
    assert.equal(store.getPendingResume(ctx.chat.id), null, "nothing is made up for later");
  }, cli);
});

test("(4) slow: 202 and the outcome on the stream; an empty chat only changes provider and model", async () => {
  const prior = process.env.CBASE_COMPACT_ANSWER_MS;
  try {
    await withAgentsServer(async (ctx) => {
      const empty = await change(ctx);
      assert.deepEqual([empty.status, empty.body.compacted, empty.body.chat.provider], [200, false, "codex"]);
      assert.equal((await change(ctx, "claude", "claude-haiku-4-5-20251001")).body.chat.provider, "claude");
      assert.equal((await change(ctx, "nobody")).status, 400);
      await talked(ctx);
      flag(ctx, "hold");
      process.env.CBASE_COMPACT_ANSWER_MS = "0";
      const r = await change(ctx);
      assert.deepEqual([r.status, r.body], [202, { ok: true, pending: true }]);
      await ctx.gate.reached("summary");
      assert.equal((await request(`${ctx.base}/api/chats/${ctx.chat.id}`, "PATCH", { provider: "codex" })).status, 409, "no second way beside the running switch");
      ctx.gate.open("summary");
      await ctx.waitForTruthy(() => store.getChat(ctx.chat.id).provider === "codex", "the switch");
      assert.match(store.getChat(ctx.chat.id).contextSummary, /SUMMARY-CLAUDE/);
    }, cli);
  } finally { if (prior === undefined) delete process.env.CBASE_COMPACT_ANSWER_MS; else process.env.CBASE_COMPACT_ANSWER_MS = prior; }
});

test("(5) PATCH refuses a provider that would begin without memory; after /compact it goes through", async () => {
  await withAgentsServer(async (ctx) => {
    const url = `${ctx.base}/api/chats/${ctx.chat.id}`;
    const before = await talked(ctx);
    const no = await request(url, "PATCH", { provider: "codex", model: "gpt-5.6-sol" });
    assert.deepEqual([no.status, no.body.code], [409, "PROVIDER_SWITCH_NEEDS_SUMMARY"]);
    assert.equal(store.getChat(ctx.chat.id).claudeSessionId, before.claudeSessionId);
    assert.equal((await request(url, "PATCH", { provider: "claude", title: "same provider" })).status, 200);
    assert.equal((await request(`${url}/compact`, "POST", {})).body.ok, true);
    assert.equal((await request(url, "PATCH", { provider: "codex", model: "gpt-5.6-sol" })).status, 200);
    assert.match(store.getChat(ctx.chat.id).contextSummary, /SUMMARY-CLAUDE/);
  }, cli);
});

const queued = (ctx) => store.listRunInputs().filter((x) => x.chatId === ctx.chat.id).flatMap((x) => x.entries.map((e) => e.prompt));
const strip = (ctx) => json(`${ctx.base}/api/chats/${ctx.chat.id}/auto-continue`).then((r) => r.wait ?? null);
/** A conversation whose second turn is parked at the old provider's limit. */
async function parked(ctx, text = "PARKED TASK") {
  await talked(ctx);
  flag(ctx, "claude-limit");
  await send(ctx, text);
  await ctx.waitForTruthy(() => store.getPendingResume(ctx.chat.id), "the wait row");
  await ctx.waitForTruthy(async () => !(await json(`${ctx.base}/api/runs/active`)).runs, "run end");
  return store.getPendingResume(ctx.chat.id);
}
const codexTurns = (ctx) => turns(ctx).filter((t) => t.provider === "codex");

test("(6) a run parked at the old provider's limit continues at once with the new one, once, and the queue follows in order", async () => {
  await withAgentsServer(async (ctx) => {
    assert.equal((await parked(ctx)).kind, "run");
    assert.equal((await send(ctx, "QUEUED ONE")).parked, true);
    assert.equal((await send(ctx, "QUEUED TWO")).parked, true);
    assert.ok(await strip(ctx));
    assert.equal((await change(ctx)).status, 200);
    await ctx.waitForTruthy(() => codexTurns(ctx).some((t) => t.text.includes("QUEUED TWO")), "the parked run and its queue at the new provider");
    await ctx.waitForQuiet();
    const [first, ...rest] = codexTurns(ctx);
    assert.match(first.text, /SUMMARY-CODEX[\s\S]*PARKED TASK/, "summary plus the parked message");
    assert.ok(!first.text.includes("QUEUED"), "the queue does not overtake it");
    const after = rest.map((t) => t.text).join("\n");
    assert.ok(!after.includes("PARKED TASK"), "exactly once");
    assert.ok(after.indexOf("QUEUED ONE") >= 0 && after.indexOf("QUEUED ONE") < after.indexOf("QUEUED TWO"), after.slice(-400));
    assert.deepEqual([queued(ctx), store.getPendingResume(ctx.chat.id), await strip(ctx)], [[], null, null]);
    const n = turns(ctx).length;
    assert.equal((await fireAutoContinue(ctx.chat.id)).reason, "none", "the old reset finds nothing to start");
    assert.equal(turns(ctx).length, n);
  }, cli);
});

test("(6b) a chat that changes by PATCH (nothing left to summarize) takes its parked run along too", async () => {
  await withAgentsServer(async (ctx) => {
    flag(ctx, "claude-limit");
    await send(ctx, "FIRST TASK");
    await ctx.waitForTruthy(() => store.getPendingResume(ctx.chat.id), "the wait row");
    await ctx.waitForTruthy(async () => !(await json(`${ctx.base}/api/runs/active`)).runs, "run end");
    assert.equal((await request(`${ctx.base}/api/chats/${ctx.chat.id}`, "PATCH", { provider: "codex", model: "gpt-5.6-sol" })).status, 200);
    await ctx.waitForTruthy(() => codexTurns(ctx).length, "the parked run at the new provider");
    await ctx.waitForQuiet();
    assert.equal(codexTurns(ctx).length, 1);
    assert.match(codexTurns(ctx)[0].text, /FIRST TASK/);
    assert.equal(store.getPendingResume(ctx.chat.id), null);
  }, cli);
});

test("(7) a failed switch leaves the parked run alone; a container's row keeps waiting, a verdict's row is not touched", async () => {
  await withAgentsServer(async (ctx) => {
    const id = ctx.chat.id;
    const before = await parked(ctx);
    flag(ctx, "codex-broken");
    assert.equal((await change(ctx)).status, 409);
    assert.deepEqual(store.getPendingResume(id), before, "parked as before");
    assert.ok(await strip(ctx));
    fs.rmSync(path.join(ctx.root, "codex-broken"));

    store.setPendingResume(id, { ...before, reason: "project", dueAt: Date.now() + 3_600_000 });
    const waits = store.getPendingResume(id);
    assert.equal((await change(ctx)).status, 200);
    const moved = store.getPendingResume(id);
    assert.deepEqual([moved.reason, moved.dueAt, moved.prompt, moved.provider], ["project", waits.dueAt, before.prompt, "codex"], "it waits for the container, not for a limit");
    assert.equal(codexTurns(ctx).length, 0);

    store.setPendingResume(id, { kind: "judge", payload: { at: "goal" }, provider: "codex", dueAt: Date.now() + 3_600_000 });
    const judge = store.getPendingResume(id);
    fs.rmSync(path.join(ctx.root, "claude-limit"));
    assert.equal((await change(ctx, "claude", "claude-haiku-4-5-20251001")).status, 200);
    assert.deepEqual(store.getPendingResume(id), judge);
    store.clearPendingResume(id);
  }, cli);
});

test("(8) the old reset comes while the summary is written: the parked run waits for the switch", async () => {
  await withAgentsServer(async (ctx) => {
    await parked(ctx);
    fs.rmSync(path.join(ctx.root, "claude-limit"));
    flag(ctx, "hold");
    const n = turns(ctx).length;
    const answer = change(ctx);
    await ctx.gate.reached("summary");
    const r = await fireAutoContinue(ctx.chat.id, { manual: true });
    assert.equal(r.ok, false, "no turn beside the compaction");
    assert.ok(store.getPendingResume(ctx.chat.id), "and the row is not lost");
    ctx.gate.open("summary");
    assert.equal((await answer).status, 200);
    await ctx.waitForTruthy(() => codexTurns(ctx).length, "the parked run at the new provider");
    await ctx.waitForQuiet();
    assert.deepEqual(turns(ctx).slice(n).map((t) => t.provider), ["codex"], "once, at the new provider");
  }, cli);
});

test("(9) beside a running turn the provider does not change, by neither way", async () => {
  await withAgentsServer(async (ctx) => {
    await send(ctx, "HOLD");
    await ctx.gate.reached("turn");
    const post = await change(ctx);
    assert.equal(post.status, 409, JSON.stringify(post.body));
    const patch = await request(`${ctx.base}/api/chats/${ctx.chat.id}`, "PATCH", { provider: "codex", model: "gpt-5.6-sol" });
    assert.deepEqual([patch.status, patch.body.code], [409, "PROVIDER_SWITCH_NEEDS_SUMMARY"]);
    assert.equal(store.getChat(ctx.chat.id).provider, "claude");
    ctx.gate.open("turn");
    await ctx.waitForQuiet();
    assert.ok(store.getChat(ctx.chat.id).claudeSessionId, "the turn's session is the chat's");
  }, cli);
});

test("(10) after a compaction and a turn stopped at its first thought the memory is in the session: PATCH refuses, /compact works", async () => {
  await withAgentsServer(async (ctx) => {
    const url = `${ctx.base}/api/chats/${ctx.chat.id}`;
    await talked(ctx);
    assert.equal((await request(`${url}/compact`, "POST", {})).body.ok, true);
    await send(ctx, "THINK HOLD");
    await ctx.gate.reached("turn");
    await ctx.waitForTruthy(() => store.getChat(ctx.chat.id).claudeSessionId, "the session");
    await request(`${url}/stop`, "POST", {});
    await ctx.waitForQuiet();
    assert.equal(store.getChat(ctx.chat.id).contextSummary, "", "the session carries it");
    const no = await request(url, "PATCH", { provider: "codex", model: "gpt-5.6-sol" });
    assert.deepEqual([no.status, no.body.code], [409, "PROVIDER_SWITCH_NEEDS_SUMMARY"]);
    assert.ok(store.getChat(ctx.chat.id).claudeSessionId);
    assert.equal((await request(`${url}/compact`, "POST", {})).body.ok, true);
    assert.equal((await request(url, "PATCH", { provider: "codex", model: "gpt-5.6-sol" })).status, 200);
    assert.match(store.getChat(ctx.chat.id).contextSummary, /SUMMARY-CLAUDE/);
  }, cli);
});

const GRAPH = {
  nodes: [{ id: "s0", type: "start", title: "Start", x: 0, y: 0 }, { id: "n1", type: "instruction", title: "One", text: "STEP ONE", x: 1, y: 0 }, { id: "e0", type: "end", title: "End", x: 2, y: 0 }],
  edges: [{ from: "s0", to: "n1" }, { from: "n1", to: "e0" }],
};
const flowFor = async (ctx) => {
  const flow = await json(`${ctx.base}/api/workspaces/${ctx.ws.id}/workflows`, { method: "POST", body: JSON.stringify({ name: "Codex flow", graph: GRAPH }) });
  return json(`${ctx.base}/api/workspaces/${ctx.ws.id}/workflows/${flow.id}`, { method: "PUT", body: JSON.stringify({ graph: GRAPH, run: { provider: "codex", model: "gpt-5.6-sol", doneAll: false } }) });
};
const startFlow = (ctx, workflowId, input = "") => json(`${ctx.base}/api/chats/${ctx.chat.id}/workflow`, { method: "POST", body: JSON.stringify({ workflowId, input }) });
const closed = (ctx, runId) => ctx.waitForTruthy(async () => {
  const { run } = await json(`${ctx.base}/api/workflow-runs/${runId}`);
  return ["done", "failed", "cancelled"].includes(run.status) ? run : null;
}, "the run's end");

test("(11) a workflow with another provider takes the conversation along as a summary, or does not start", async () => {
  await withAgentsServer(async (ctx) => {
    const flow = await flowFor(ctx);
    const before = await talked(ctx);
    flag(ctx, "claude-out");
    flag(ctx, "codex-broken");
    const failed = await closed(ctx, (await startFlow(ctx, flow.id, "go")).run.id);
    assert.equal(failed.status, "failed");
    assert.match(failed.note, /^Der Anbieter wurde nicht gewechselt/);
    const stays = store.getChat(ctx.chat.id);
    assert.deepEqual([stays.provider, stays.model, stays.claudeSessionId], [before.provider, before.model, before.claudeSessionId]);
    assert.equal(codexTurns(ctx).length, 0);

    for (const f of ["claude-out", "codex-broken"]) fs.rmSync(path.join(ctx.root, f));
    flag(ctx, "hold");
    const { run } = await startFlow(ctx, flow.id, "go");
    await ctx.gate.reached("summary");
    assert.equal((await send(ctx, "MEANWHILE")).queued, true);
    ctx.gate.open("summary");
    assert.equal((await closed(ctx, run.id)).status, "done");
    await ctx.waitForQuiet();
    const texts = codexTurns(ctx).map((t) => t.text);
    assert.match(texts[0], /SUMMARY-CLAUDE[\s\S]*STEP ONE/);
    assert.ok(!texts[0].includes("MEANWHILE"));
    assert.ok(texts.slice(1).join().includes("MEANWHILE"));
    assert.equal(store.getChat(ctx.chat.id).provider, "codex");
  }, cli);
});

test("(11b) a new chat goes over without a summary; a restart before the first step makes the change up", async () => {
  await withAgentsServer(async (ctx) => {
    const flow = await flowFor(ctx);
    store.updateChat(ctx.chat.id, { claudeSessionId: "s-left-over" });
    assert.equal((await closed(ctx, (await startFlow(ctx, flow.id, "go")).run.id)).status, "done");
    assert.deepEqual(compactions(ctx), []);
    assert.equal(codexTurns(ctx)[0].resume, false, "the other provider's session is not resumed");

    store.updateChat(ctx.chat.id, { provider: "claude", model: "claude-haiku-4-5-20251001", claudeSessionId: "s-1" });
    const id = crypto.randomUUID();
    store.startWorkflowRun({ id, chatId: ctx.chat.id, workflowId: flow.id, workflowName: flow.name, input: "again", total: 1, cursor: initialCursor(GRAPH, "again"), workspaceId: ctx.ws.id });
    resumeInterruptedWork();
    assert.equal((await closed(ctx, id)).status, "done");
    assert.deepEqual(compactions(ctx), ["claude"]);
    assert.match(codexTurns(ctx)[1].text, /SUMMARY-CLAUDE[\s\S]*STEP ONE/);
  }, cli);
});

test("(12) a question thread goes to another provider with its summary, not beside a turn, and not without one", async () => {
  await withAgentsServer(async (ctx) => {
    const proj = await ctx.projectWithoutInstance({ name: "P", path: path.join(ctx.root, "workspace") });
    const { thread } = await json(`${ctx.base}/api/projects/${proj.id}/questions`, { method: "POST", body: JSON.stringify({ text: "What is this? HOLD", context: [], instance: null }) });
    const url = `${ctx.base}/api/questions/${thread.id}`;
    const to = { provider: "codex", model: "gpt-5.6-sol", effort: "medium" };
    await ctx.gate.reached("turn");
    assert.equal((await request(url, "PATCH", to)).status, 409);
    ctx.gate.open("turn");
    await ctx.waitForQuiet();
    const before = store.getChat(thread.id);
    assert.ok(before.claudeSessionId);
    flag(ctx, "claude-out");
    flag(ctx, "codex-broken");
    const no = await request(url, "PATCH", to);
    assert.deepEqual([no.status, no.body.code], [409, "PROVIDER_NOT_SWITCHED"]);
    assert.deepEqual([store.getChat(thread.id).provider, store.getChat(thread.id).claudeSessionId], ["claude", before.claudeSessionId]);
    for (const f of ["claude-out", "codex-broken"]) fs.rmSync(path.join(ctx.root, f));
    const yes = await request(url, "PATCH", to);
    assert.deepEqual([yes.status, yes.body.thread.provider, yes.body.thread.effort], [200, "codex", "medium"]);
    await json(`${url}/ask`, { method: "POST", body: JSON.stringify({ text: "And that?", context: [] }) });
    await ctx.waitForQuiet();
    assert.match(codexTurns(ctx)[0].text, /SUMMARY-CLAUDE[\s\S]*And that\?/);
  }, cli);
});
