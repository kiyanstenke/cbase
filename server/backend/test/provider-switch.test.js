// Changing the provider of a chat is ONE operation (POST /api/chats/:id/provider-switch): the conversation is summarized, and summary,
// provider and model stand together — or nothing changes.
//   (1) The old provider summarizes: the first turn at the new one begins with the summary, a message sent meanwhile too.
//   (2) The old provider is at its limit: the new one summarizes; no compaction stays parked with the old one, and one parked
//       earlier is dropped.
//   (3) Neither can: 409 with the reason, the chat keeps provider, model and session; nothing is parked.
//   (4) A slow summary: 202 `pending`, the outcome on the stream; nothing to summarize: only provider and model change.
//   (5) PATCH `provider` with an unsummarized conversation is refused (clients that still compact and switch in two steps),
//       after /compact and in an empty chat it goes through.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

const claude = fakeClaude({
  main: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ provider: "claude", resume: arg("--resume"), text }) + "\\n");
  const sid = arg("--resume") || "s-" + process.pid;
  say({ type: "system", subtype: "init", session_id: sid });
  finished();
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "ok" }] } });
  say({ type: "result", result: "ok", session_id: sid });`,
  oneshot: `
  if (!prompt.includes("You are compacting")) respond("Title");
  else {
    fs.appendFileSync(path.join(LOCATION, "compactions.jsonl"), JSON.stringify({ provider: "claude" }) + "\\n");
    if (fs.existsSync(path.join(LOCATION, "claude-limit"))) { process.stderr.write("You've hit your session limit. Try again in 2 hours.\\n"); process.exit(1); }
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
