// The memory of a chat is its CLI session (and, after a compaction, the summary the next session begins with). It is kept from the
// first moment it is known and dropped only when the CLI itself says it does not exist.
//   (1) A resumed turn that dies without a result (crash, exit 137) keeps the session: ONE spawn, an error row, the next turn resumes.
//   (2) A resumed Codex thread at the usage limit: no second process without the thread, the session stays, the parked turn
//       continues in it.
//   (3) Counter-test: "No conversation found" → once more without the session, with the input's attachments on the run row.
//   (4) A first turn that dies or hits the limit leaves its session behind; the next turn resumes it.
//   (5) After a compaction the summary stays until the model has answered: a process that dies before that costs nothing.
//   (6) A fork takes the summary of a compacted chat; an agent's `fork: true` in the very first turn takes the running session.
//   (7) Stop while the limit check reads the windows: nothing is parked, the turn ends as aborted.
//   (8) A provider switch during the turn: the end does not write the old provider's id back into the chat.
//   (9) An OpenRouter turn with an image that fails at the provider is not repeated on its own (the repetition went out without the
//       image); its memory is the history anyway.
//   (10) What the connectors read as "does not exist" — and what not.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { startChildChat } from "../electron/server/chats/child-chats.js";
import { claudeSessionMissing } from "../electron/server/providers/connectors/claude.js";
import { codexThreadMissing } from "../electron/server/providers/connectors/codex.js";
import { fakeClaude, json, LOCATION, withAgentsServer } from "./agent-harness.mjs";
import { readJsonl } from "./jsonl.mjs";

const MAIN = `
  const resume = arg("--resume");
  const sid = resume && !argv.includes("--fork-session") ? resume : "s-" + process.pid;
  fs.appendFileSync(path.join(LOCATION, "spawns.jsonl"), JSON.stringify({ text, resume, fork: argv.includes("--fork-session"), sid }) + "\\n");
  if (text.includes("MISSING") && resume) {
    const word = "No conversation found with session ID: " + resume;
    process.stderr.write(word + "\\n");
    say({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "s-invented", errors: [word] });
    process.exit(1);
  }
  say({ type: "system", subtype: "init", session_id: sid });
  if (text.includes("DIE-AT-INIT")) process.exit(137);
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "working" }] } });
  if (text.includes("DIE-LATER")) process.exit(137);
  if (text.includes("HOLD")) await gate("hold");
  finished();
  say({ type: "result", result: "ok", session_id: sid });`;
const claude = fakeClaude({ main: MAIN });

// Codex: the thread lives as long as the test; while the file "limit" stands every turn fails at the limit. `app-server` is the
// limit reading of the server — it reports itself and waits for its gate, so a test can stop inside it.
const CODEX = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const LOCATION = ${JSON.stringify(LOCATION)};
const argv = process.argv.slice(2), say = (o) => console.log(JSON.stringify(o));
if (argv.includes("app-server")) {
  if (!fs.existsSync(path.join(LOCATION, "hold-limits"))) process.exit(0);
  fs.writeFileSync(path.join(LOCATION, "gates", "limits.waiting"), "1");
  setInterval(() => { if (fs.existsSync(path.join(LOCATION, "gates", "limits"))) process.exit(0); }, 20);
} else if (!argv.includes("--json")) {
  process.exit(0);
} else {
  const i = argv.indexOf("resume");
  const thread = i >= 0 ? argv[i + 1] : "thread-" + process.pid;
  const limited = fs.existsSync(path.join(LOCATION, "limit"));
  fs.appendFileSync(path.join(LOCATION, "codex.jsonl"), JSON.stringify({ resume: i >= 0 ? thread : "", thread, text: argv.at(-1) }) + "\\n");
  say({ type: "thread.started", thread_id: thread });
  if (limited) { say({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again in 2 hours." } }); process.exitCode = 1; }
  else {
    say({ type: "item.completed", item: { type: "agent_message", text: "done" } });
    say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
  }
}
`;

const send = (base, chatId, text, more = {}) => json(`${base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text, ...more }) });
const roles = (chatId, role) => store.listMessages(chatId).filter((m) => m.role === role).map((m) => m.text);
const createChat = async (ctx, provider, model) => {
  const c = await json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider, model, permissionMode: "bypassPermissions" }) });
  return json(`${ctx.base}/api/chats/${c.id}`, { method: "PATCH", body: JSON.stringify({ title: "Memory" }) });
};
const session = (chatId) => store.getChat(chatId).claudeSessionId;

test("(1) a resumed turn that dies without a result keeps the session — one spawn, and the next turn resumes it", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
    store.updateChat(chat.id, { claudeSessionId: "s-old" });
    await send(base, chat.id, "DIE-AT-INIT");
    await ctx.waitForQuiet();
    assert.deepEqual(spawns().map((s) => s.resume), ["s-old"], "no second process without the session");
    assert.equal(session(chat.id), "s-old");
    await send(base, chat.id, "go on");
    await ctx.waitForQuiet();
    assert.deepEqual(spawns().map((s) => s.resume), ["s-old", "s-old"]);
  }, { claude });
});

test("(2) a resumed Codex thread at the usage limit keeps the thread, and the continuation runs in it", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, root } = ctx;
    const turns = () => readJsonl(path.join(root, "codex.jsonl"));
    const c = await createChat(ctx, "codex", "gpt-5.6-sol");
    await send(base, c.id, "first");
    await ctx.waitForQuiet();
    const thread = session(c.id);
    assert.match(thread, /^thread-/);
    fs.writeFileSync(path.join(root, "limit"), "1");
    await send(base, c.id, "second");
    await ctx.waitForTruthy(() => store.getPendingResume(c.id), "the wait row");
    await ctx.waitForTruthy(async () => !(await json(`${base}/api/runs/active`)).runs, "run end");
    assert.equal(turns().length, 2, JSON.stringify(turns()));
    assert.equal(session(c.id), thread);
    fs.rmSync(path.join(root, "limit"));
    await json(`${base}/api/chats/${c.id}/auto-continue/now`, { method: "POST", body: "{}" });
    await ctx.waitForTruthy(() => turns().length === 3, "the continuation");
    await ctx.waitForQuiet();
    assert.equal(turns()[2].resume, thread, "the continuation resumes the thread");
  }, { claude, codex: CODEX });
});

test("(3) the CLI says the session does not exist: once more without it — with the attachments of the input", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
    store.updateChat(chat.id, { claudeSessionId: "s-gone", forkPending: 1 });
    const up = await (await fetch(`${base}/api/chats/${chat.id}/attachments?name=a.png`, { method: "POST", headers: { "Content-Type": "image/png", "X-Filename": "a.png", Connection: "close" }, body: Buffer.from("89504e470d0a1a0a", "hex") })).json();
    await send(base, chat.id, "MISSING HOLD", { attachments: [up.attachment || up] });
    await ctx.gate.reached("hold");
    assert.deepEqual(spawns().map((s) => [s.resume, s.fork]), [["s-gone", true], ["", false]]);
    assert.equal(store.listActiveRuns().find((r) => r.chatId === chat.id)?.attachments?.length, 1, "the retry carries the attachments");
    ctx.gate.open("hold");
    await ctx.waitForQuiet();
    assert.equal(session(chat.id), spawns()[1].sid, "the retry's session, not the one of the failed event");
    assert.equal(store.getChat(chat.id).forkPending, false);
  }, { claude });
});

test("(4) a first turn that dies or hits the limit leaves its session behind", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    await send(base, chat.id, "DIE-LATER");
    await ctx.waitForQuiet();
    const first = readJsonl(path.join(root, "spawns.jsonl"))[0].sid;
    assert.equal(session(chat.id), first);
    await send(base, chat.id, "go on");
    await ctx.waitForQuiet();
    assert.equal(readJsonl(path.join(root, "spawns.jsonl"))[1].resume, first);

    const c = await createChat(ctx, "codex", "gpt-5.6-sol");
    fs.writeFileSync(path.join(root, "limit"), "1");
    await send(base, c.id, "big first task");
    await ctx.waitForTruthy(() => store.getPendingResume(c.id), "the wait row");
    assert.equal(session(c.id), readJsonl(path.join(root, "codex.jsonl"))[0].thread);
  }, { claude, codex: CODEX });
});

test("(5) after a compaction the summary stays until the model has answered in the new session", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
    store.updateChat(chat.id, { contextSummary: "SUMMARY-MARK", claudeSessionId: null });
    await send(base, chat.id, "DIE-AT-INIT");
    await ctx.waitForQuiet();
    assert.equal(store.getChat(chat.id).contextSummary, "SUMMARY-MARK");
    assert.equal(session(chat.id), null, "a session nobody answered in does not replace the summary");
    await send(base, chat.id, "DIE-LATER");
    await ctx.waitForQuiet();
    assert.match(spawns()[1].text, /SUMMARY-MARK/);
    assert.equal(store.getChat(chat.id).contextSummary, "", "answered: the session carries it now");
    assert.equal(session(chat.id), spawns()[1].sid);
    await send(base, chat.id, "go on");
    await ctx.waitForQuiet();
    assert.equal(spawns()[2].resume, spawns()[1].sid);
    assert.doesNotMatch(spawns()[2].text, /SUMMARY-MARK/);
  }, { claude });
});

test("(6) a fork takes the summary of a compacted chat; fork: true in the first turn takes the running session", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
    store.updateChat(chat.id, { contextSummary: "SUMMARY-MARK", claudeSessionId: null });
    const fork = await json(`${base}/api/chats/${chat.id}/fork`, { method: "POST", body: "{}" });
    await send(base, fork.id, "which word?");
    await ctx.waitForQuiet();
    assert.match(spawns()[0].text, /SUMMARY-MARK/, "the fork begins with the summary");
    assert.equal(store.getChat(chat.id).contextSummary, "SUMMARY-MARK", "the original keeps its own");

    const parent = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
    const stale = store.getChat(parent.id);
    await send(base, parent.id, "HOLD");
    await ctx.gate.reached("hold");
    const r = await startChildChat(stale, { task: "carry on", fork: true, title: "kid" });
    assert.equal(r.status, 201);
    await ctx.waitForTruthy(() => spawns().length === 3, "the child's turn");
    assert.deepEqual([spawns()[2].resume, spawns()[2].fork], [spawns()[1].sid, true], "the child forks the running session");
    ctx.gate.open("hold");
    await ctx.waitForQuiet();
  }, { claude });
});

test("(7) stop while the limit check reads the windows: nothing is parked, the turn ends as aborted", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, root } = ctx;
    const c = await createChat(ctx, "codex", "gpt-5.6-sol");
    fs.writeFileSync(path.join(root, "limit"), "1");
    fs.writeFileSync(path.join(root, "hold-limits"), "1");
    await send(base, c.id, "task");
    await ctx.gate.reached("limits");
    await json(`${base}/api/chats/${c.id}/stop`, { method: "POST", body: "{}" });
    ctx.gate.open("limits");
    await ctx.waitForQuiet();
    assert.equal(store.getPendingResume(c.id), null, "a stopped turn does not wait");
    assert.deepEqual(roles(c.id, "limit"), []);
    assert.equal(JSON.parse(roles(c.id, "meta").at(-1)).aborted, true);
  }, { claude, codex: CODEX });
});

test("(8) a provider switch during the turn: its end does not write a foreign session into the chat", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat } = ctx;
    await send(base, chat.id, "HOLD");
    await ctx.gate.reached("hold");
    store.updateChat(chat.id, { provider: "codex", model: "gpt-5.6-sol", claudeSessionId: null });
    ctx.gate.open("hold");
    await ctx.waitForQuiet();
    assert.equal(session(chat.id), null);
  }, { claude, codex: CODEX });
});

test("(9) an OpenRouter turn with an image that fails is an error, not a second request without the image", async () => {
  const seen = [];
  const round = async (body) => {
    const last = JSON.stringify(body.messages.filter((m) => m.role === "user").at(-1).content);
    if (!last.includes("LOOK")) return { text: "hello" };
    seen.push(last.includes("image_url"));
    return { status: 400, body: { error: { message: "provider returned error" } } };
  };
  await withAgentsServer(async (ctx) => {
    const { base } = ctx;
    const c = await createChat(ctx, "openrouter", "m1");
    await send(base, c.id, "hi");
    await ctx.waitForQuiet();
    const before = session(c.id);
    assert.ok(before);
    const up = await (await fetch(`${base}/api/chats/${c.id}/attachments?name=a.png`, { method: "POST", headers: { "Content-Type": "image/png", "X-Filename": "a.png", Connection: "close" }, body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") })).json();
    await send(base, c.id, "LOOK", { attachments: [up.attachment || up] });
    await ctx.waitForQuiet();
    assert.deepEqual(seen, [true], "one request, with the image");
    assert.equal(session(c.id), before);
  }, { claude, engine: { round } });
});

test("(10) only the CLI's own sentence with THIS id means the session does not exist", () => {
  const sid = "6f1b1c1e-0000-4000-8000-000000000001";
  assert.equal(claudeSessionMissing(sid, `No conversation found with session ID: ${sid}\n`), true);
  assert.equal(claudeSessionMissing(sid, { type: "result", errors: [`No conversation found with session ID: ${sid}`] }), true);
  assert.equal(claudeSessionMissing(sid, { type: "result", startup_failure_reason: "resume_target_not_found" }), true);
  assert.equal(claudeSessionMissing(sid, { type: "result", result: `No conversation found with session ID: ${sid}` }), false, "the model's text is no proof");
  assert.equal(claudeSessionMissing(sid, "Claude usage limit reached"), false);
  assert.equal(claudeSessionMissing(null, "No conversation found with session ID: null"), false);
  assert.equal(codexThreadMissing(sid, `Error: thread/resume: thread/resume failed: no rollout found for thread id ${sid} (code -32600)`), true);
  assert.equal(codexThreadMissing(sid, "Error: thread/resume: thread/resume failed: no rollout found for thread id other (code -32600)"), false);
  assert.equal(codexThreadMissing(sid, "workspace is out of credits"), false);
});
