// What waits at the usage limit is the turn that was running when it struck — not the turn its process began with
// (runs/active-turn.js, runs/auto-continue.js).
//   (1) FIRST is answered, SECOND and THIRD (with an attachment) take over in the same process and hit the limit: the wait row
//       carries both, the continuation runs them once and FIRST not again. Claude and Codex.
//   (2) A turn whose `result` itself names the limit leaves the process open: the queue is not handed into it. The turn waits, the
//       queue follows its continuation in order.
//   (3) A picked-up input and the announcements of the turn wait with it and are in the turn that continues.
//   (4) A subagent's report and a wakeup that begin a turn: the row carries them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { announcementsInTurn } from "../electron/server/runs/human-input.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

const LIMIT = "You've hit your session limit. Try again in 2 hours.";
// GATE:x holds the turn. While the file "limit" stands a turn fails at the limit: "exit" ends the process, "result" says so in an
// error result and keeps the process waiting for the next input.
const claude = fakeClaude({
  main: `
  const sid = arg("--resume") || "s-" + process.pid;
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ pid: process.pid, text }) + "\\n");
  say({ type: "system", subtype: "init", session_id: sid });
  for (const m of text.matchAll(/GATE:(\\w+)/g)) await gate(m[1]);
  let limit = ""; try { limit = fs.readFileSync(path.join(LOCATION, "limit"), "utf8"); } catch {}
  if (limit === "exit") { process.stderr.write(${JSON.stringify(LIMIT)} + "\\n"); process.exit(1); }
  finished();
  if (limit === "result") { say({ type: "result", subtype: "success", is_error: true, result: ${JSON.stringify(LIMIT)}, session_id: sid }); return; }
  if (text.includes("BACKGROUNDAGENT")) await mcpCall("cbase_agent", { description: "aside", prompt: "look", run_in_background: true }, { "claudecode/toolUseId": "toolu_bg" });
  if (text.includes("ALARM")) say({ type: "assistant", session_id: sid, message: { content: [{ type: "tool_use", name: "ScheduleWakeup", id: "toolu_wake", input: { delaySeconds: 1, prompt: "Check the build", reason: "later" } }] } });
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "done" }] } });
  say({ type: "result", result: "ok", session_id: sid });`,
  sub: `await gate("sub"); finished(); say({ type: "result", result: "FINDING", session_id: "sub-session" });`,
  oneshot: `respond('{"done": true, "yes": true, "note": "ok"}');`,
});
const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(LOCATION)};
const argv = process.argv.slice(2), say = (o) => console.log(JSON.stringify(o));
if (!argv.includes("--json")) process.exit(0);
let input = ""; try { if (argv.at(-1) === "-") input = fs.readFileSync(0, "utf8"); } catch {}
const text = input || argv.at(-1), i = argv.indexOf("resume");
fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ text }) + "\\n");
say({ type: "thread.started", thread_id: i >= 0 ? argv[i + 1] : "thread-1" });
const gates = [...text.matchAll(/GATE:(\\w+)/g)].map((m) => m[1]).filter((g) => !fs.existsSync(path.join(LOCATION, "gates", g)));
for (const g of gates) fs.writeFileSync(path.join(LOCATION, "gates", g + ".waiting"), "1");
const t = setInterval(() => {
  if (gates.some((g) => !fs.existsSync(path.join(LOCATION, "gates", g)))) return;
  clearInterval(t);
  if (fs.existsSync(path.join(LOCATION, "limit"))) { say({ type: "turn.failed", error: { message: ${JSON.stringify(LIMIT)} } }); process.exitCode = 1; return; }
  say({ type: "item.completed", item: { type: "agent_message", text: "done" } });
  say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
}, 20);
`;

const turns = (ctx) => readJsonl(path.join(ctx.root, "turns.jsonl")).map((t) => t.text);
const send = (ctx, chatId, text, more = {}) => json(`${ctx.base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text, ...more }) });
const limit = (ctx, how) => (how ? fs.writeFileSync(path.join(ctx.root, "limit"), how) : fs.rmSync(path.join(ctx.root, "limit")));
const parked = async (ctx, chatId) => {
  const row = await ctx.waitForTruthy(() => store.getPendingResume(chatId), "the wait row");
  await ctx.waitForTruthy(async () => !(await json(`${ctx.base}/api/runs/active`)).runs, "run end");
  return row;
};
const goOn = async (ctx, chatId) => {
  limit(ctx, "");
  await json(`${ctx.base}/api/chats/${chatId}/auto-continue/now`, { method: "POST", body: "{}" });
  await ctx.waitForQuiet();
};
const announcement = (id) => ({ id, workflows: [{ workflowId: "w1", shortName: "ship", name: "Ship" }], attachments: [] });

for (const provider of ["claude", "codex"]) {
  test(`(1) ${provider}: the limit in a later turn of the process parks that turn, not the first`, async () => {
    await withAgentsServer(async (ctx) => {
      let { chat } = ctx;
      if (provider === "codex") {
        chat = await json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider, model: "gpt-5.6-sol", permissionMode: "bypassPermissions" }) });
        await json(`${ctx.base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: "Codex" }) });
      }
      const file = path.join(ctx.root, "workspace", "a.txt");
      fs.writeFileSync(file, "a");
      await send(ctx, chat.id, "FIRST GATE:one");
      await ctx.gate.reached("one");
      await send(ctx, chat.id, "SECOND GATE:two");
      deliverUserPrompt(store.getChat(chat.id), { prompt: "THIRD", display: "THIRD", cause: "user", attachments: [file] });
      ctx.gate.open("one");
      await ctx.gate.reached("two");
      limit(ctx, "exit");
      ctx.gate.open("two");
      const row = await parked(ctx, chat.id);
      assert.match(row.prompt, /^SECOND GATE:two\n\nTHIRD/);
      assert.deepEqual(row.attachments, [file]);
      const before = turns(ctx).length;
      await goOn(ctx, chat.id);
      const after = turns(ctx).slice(before);
      assert.equal(after.length, 1, JSON.stringify(after));
      assert.match(after[0], /SECOND GATE:two[\s\S]*THIRD/);
      assert.doesNotMatch(after[0], /FIRST/);
      assert.equal(store.getPendingResume(chat.id), null);
    }, { claude, codex: CODEX });
  });
}

test("(2) a result that names the limit: the queue is not handed into the process, it follows the continuation", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat } = ctx;
    await send(ctx, chat.id, "FIRST GATE:one");
    await ctx.gate.reached("one");
    await send(ctx, chat.id, "SECOND");
    limit(ctx, "result");
    ctx.gate.open("one");
    assert.match((await parked(ctx, chat.id)).prompt, /^FIRST/);
    assert.equal(turns(ctx).length, 1, "SECOND is not spent on the same limit");
    await goOn(ctx, chat.id);
    assert.deepEqual(turns(ctx).slice(1).map((t) => t.match(/FIRST|SECOND/g).join()), ["FIRST", "SECOND"]);
  }, { claude });
});

test("(3) a picked-up input and the announcements wait with the turn and continue with it", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat } = ctx;
    const deliver = (text, more) => deliverUserPrompt(store.getChat(chat.id), { prompt: text, display: text, ...more });
    deliver("FIRST GATE:one", { cause: "user", announcement: announcement("a1") });
    await ctx.gate.reached("one");
    deliver("SECOND GATE:two", { cause: "user", announcement: announcement("a2") });
    ctx.gate.open("one");
    await ctx.gate.reached("two");
    assert.equal(deliver("NOTICE GATE:three", { cause: "agent", silent: true }).injected, true);
    limit(ctx, "exit");
    ctx.gate.open("two");
    const row = await parked(ctx, chat.id);
    assert.match(row.prompt, /^SECOND GATE:two\n\n[\s\S]*NOTICE/);
    limit(ctx, "");
    await json(`${ctx.base}/api/chats/${chat.id}/auto-continue/now`, { method: "POST", body: "{}" });
    await ctx.gate.reached("three");
    assert.deepEqual(announcementsInTurn(chat.id), [announcement("a2")]);
    ctx.gate.open("three");
    await ctx.waitForQuiet();
  }, { claude });
});

test("(4) a subagent's report that begins a turn in a holding run waits as that turn", async () => {
  await withAgentsServer(async (ctx) => {
    const { chat, base } = ctx;
    const flow = await json(`${base}/api/workspaces/${ctx.ws.id}/workflows`, { method: "POST", body: JSON.stringify({ name: "Hold", graph: {
      nodes: [{ id: "s0", type: "start", title: "Start", x: 0, y: 0 }, { id: "n1", type: "instruction", title: "One", text: "STEP: BACKGROUNDAGENT", x: 1, y: 0 }, { id: "e0", type: "end", title: "End", x: 2, y: 0 }],
      edges: [{ from: "s0", to: "n1" }, { from: "n1", to: "e0" }],
    } }) });
    await json(`${base}/api/chats/${chat.id}/workflow`, { method: "POST", body: JSON.stringify({ workflowId: flow.id, input: "go" }) });
    await ctx.gate.reached("sub");
    await ctx.waitForLog(chat.id, (log) => log.some((m) => m.role === "assistant"));
    limit(ctx, "exit");
    ctx.gate.open("sub");
    const row = await parked(ctx, chat.id);
    assert.match(row.prompt, /FINDING/);
    assert.doesNotMatch(row.prompt, /STEP:/);
    await goOn(ctx, chat.id);
    assert.equal(turns(ctx).filter((t) => t.includes("STEP:")).length, 1, "the step is not begun again");
  }, { claude });
});

test("(4b) a wakeup that begins a turn waits as that turn", async () => {
  const knobs = { CBASE_WAKEUP_ROUND_MS: "1000", CBASE_WAKEUP_SELF_DELAY_MS: "50" };
  const before = Object.fromEntries(Object.keys(knobs).map((k) => [k, process.env[k]]));
  Object.assign(process.env, knobs);
  try {
    await withAgentsServer(async (ctx) => {
      const { chat } = ctx;
      await send(ctx, chat.id, "FIRST ALARM");
      await ctx.waitForLog(chat.id, (log) => log.some((m) => m.role === "assistant" && m.text === "done"));
      limit(ctx, "exit");
      const row = await parked(ctx, chat.id);
      assert.match(row.prompt, /Check the build/);
      assert.doesNotMatch(row.prompt, /FIRST/);
      limit(ctx, "");
    }, { claude });
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
