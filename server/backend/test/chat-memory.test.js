// The memory of a chat is its CLI session (and, after a compaction, the summary the next session begins with). It is kept from the
// first moment it is known and dropped only when the CLI itself says it does not exist.
//   (1) A resumed turn that dies without a result (crash, exit 137) keeps the session: ONE spawn, an error row, the next turn resumes.
//   (2) A resumed Codex thread at the usage limit: no second process without the thread, the session stays, the parked turn
//       continues in it.
//   (3) Counter-test: "No conversation found" → once more without the session, with the input's attachments on the run row.
//   (4) A first turn that dies or hits the limit leaves its session behind; the next turn resumes it.
//   (5) After a compaction the summary stays until the model has answered: a process that dies before that costs nothing.
//   (6) A fork takes the summary of a compacted chat; an agent's `fork: true` in the very first turn takes the running session.
//   (7) Stop while the limit check reads the windows: nothing is parked, the turn ends as aborted — after an exit with an error, and
//       after a clean one whose result names the limit (7b).
//   (8) A provider switch during the turn: the end does not write the old provider's id back into the chat.
//   (9) An OpenRouter turn with an image that fails at the provider is not repeated on its own (the repetition went out without the
//       image); its memory is the history anyway.
//   (10) A fork asked for before the server has read the running first turn's session (stdout and HTTP are two ways) waits for it by
//        event — child chat, human's fork, a turn that ends without one; if none comes, it is refused and nothing is created.
//   (11) What the connectors read as "does not exist" — and what not.
//   (12) A first message the provider rejects (the CLI answers itself, model "<synthetic>") does not leave its session behind: the next
//        message begins anew instead of failing on it. Summary and fork source stay. At the usage limit the session is kept.
//   (13) A turn stopped, or dead, before any answer keeps what carried the memory: the summary, the session a fork branches off.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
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
  if (text.includes("LATE-INIT")) await gate("init");
  // The subagent call reaches the server before the session does: this body does not name it until the call has been answered.
  if (text.includes("AGENT-FIRST")) {
    const r = await mcpCall("cbase_agent", { description: "look", prompt: "what do you know?", subagent_type: "fork", run_in_background: false }, { "claudecode/toolUseId": "toolu_" + process.pid });
    fs.writeFileSync(path.join(LOCATION, "agent.json"), JSON.stringify(r));
  }
  if (text.includes("NO-INIT")) process.exit(137);
  say({ type: "system", subtype: "init", session_id: sid });
  if (text.split("---").pop().includes("DIE-AT-INIT")) process.exit(137); // in front of it the history may name it
  if (text.includes("REJECTED") || text.includes("LIMITED")) {
    const word = text.includes("LIMITED") ? "You've hit your session limit. Try again in 2 hours." : "API Error: 400 messages.0: content rejected";
    say({ type: "assistant", session_id: sid, message: { model: "<synthetic>", content: [{ type: "text", text: word }] } });
    finished();
    say({ type: "result", subtype: "success", is_error: true, result: word, session_id: sid });
    if (text.includes("EXIT-0")) return;
    process.exit(1);
  }
  if (text.includes("SILENT")) await gate("silent");
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "text", text: "working" }] } });
  if (text.includes("DIE-LATER")) process.exit(137);
  if (text.includes("AGENT-IN-TURN")) await mcpCall("cbase_agent", { description: "look", prompt: "what do you know?", subagent_type: "fork", run_in_background: false }, { "claudecode/toolUseId": "toolu_in" });
  if (text.includes("HOLD")) await gate("hold");
  finished();
  say({ type: "result", result: "ok", session_id: sid });`;
const SUB = `
  fs.appendFileSync(path.join(LOCATION, "subs.jsonl"), JSON.stringify({ resume: arg("--resume"), fork: argv.includes("--fork-session") }) + "\\n");
  finished(); say({ type: "result", result: "sub", session_id: "sub-session" });`;
const claude = fakeClaude({ main: MAIN, sub: SUB });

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
    assert.match(spawns()[1].text, /SUMMARY-MARK[\s\S]*DIE-AT-INIT[\s\S]*DIE-LATER/, "with the message nobody answered");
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

test("(7b) the same after a clean exit whose result names the limit", async () => {
  // The account is the test's own: a credentials file, a keychain that finds nothing, and the usage endpoint answered here.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-memory-account-"));
  fs.writeFileSync(path.join(home, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(home, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "test-account" } }));
  const prior = { PATH: process.env.PATH, CLAUDE_SECURESTORAGE_CONFIG_DIR: process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, { PATH: `${home}${path.delimiter}${prior.PATH}`, CLAUDE_SECURESTORAGE_CONFIG_DIR: home });
  let asked, answer;
  const reading = new Promise((resolve) => { asked = resolve; });
  globalThis.fetch = (url, init) => {
    if (!String(url).startsWith("https://api.anthropic.com/")) return realFetch(url, init);
    asked();
    return new Promise((resolve) => { answer = () => resolve(new Response("{}", { status: 500 })); });
  };
  try {
    await withAgentsServer(async (ctx) => {
      const { base, chat } = ctx;
      await send(base, chat.id, "LIMITED EXIT-0");
      await reading;
      await json(`${base}/api/chats/${chat.id}/stop`, { method: "POST", body: "{}" });
      globalThis.fetch = (url, init) => (String(url).startsWith("https://api.anthropic.com/") ? Promise.resolve(new Response("{}", { status: 500 })) : realFetch(url, init));
      answer();
      await ctx.waitForQuiet();
      assert.equal(store.getPendingResume(chat.id), null, "a stopped turn does not wait");
      assert.deepEqual(roles(chat.id, "limit"), []);
      assert.equal(JSON.parse(roles(chat.id, "meta").at(-1)).aborted, true);
    }, { claude });
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  }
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

test("(10) a fork that overtakes the running turn's session waits for it, and is refused if it never comes", async () => {
  const prior = process.env.CBASE_FORK_WAIT_MS;
  try {
    await withAgentsServer(async (ctx) => {
      const { base, chat, root } = ctx;
      const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
      const children = () => store.childChatIds(chat.id).length;
      // The order is forced: the CLI runs and has not named its session yet when both forks are asked for.
      await send(base, chat.id, "LATE-INIT HOLD");
      await ctx.gate.reached("init");
      assert.equal(session(chat.id), null);
      process.env.CBASE_FORK_WAIT_MS = "0";
      const refused = await startChildChat(store.getChat(chat.id), { task: "too early", fork: true, title: "kid" });
      assert.deepEqual([refused.status, refused.body.reason, children()], [409, "fork", 0], JSON.stringify(refused.body));
      assert.equal((await fetch(`${base}/api/chats/${chat.id}/fork`, { method: "POST", headers: { Connection: "close" } })).status, 409);
      process.env.CBASE_FORK_WAIT_MS = "3600000"; // the limit never helps here: only the event ends the wait
      const child = startChildChat(store.getChat(chat.id), { task: "carry on", fork: true, title: "kid" });
      const human = json(`${base}/api/chats/${chat.id}/fork`, { method: "POST", body: "{}" });
      ctx.gate.open("init");
      const [c, h] = await Promise.all([child, human]);
      const sid = spawns()[0].sid;
      assert.equal(c.status, 201, JSON.stringify(c.body));
      assert.deepEqual([h.claudeSessionId, h.forkPending], [sid, true], "the human's fork carries the session");
      await ctx.waitForTruthy(() => spawns().length === 2, "the child's turn");
      assert.deepEqual([spawns()[1].resume, spawns()[1].fork], [sid, true], "the child forks the running session");
      ctx.gate.open("hold");
      await ctx.waitForQuiet();
    }, { claude });
  } finally { if (prior === undefined) delete process.env.CBASE_FORK_WAIT_MS; else process.env.CBASE_FORK_WAIT_MS = prior; }
});

test("(10b) a subagent that inherits the context is not started without the conversation either", async () => {
  const prior = process.env.CBASE_FORK_WAIT_MS;
  process.env.CBASE_FORK_WAIT_MS = "0";
  try {
    await withAgentsServer(async (ctx) => {
      const { base, chat, root } = ctx;
      await send(base, chat.id, "AGENT-FIRST");
      await ctx.waitForTruthy(() => fs.existsSync(path.join(root, "agent.json")), "the answer to the call");
      await ctx.waitForQuiet();
      assert.match(fs.readFileSync(path.join(root, "agent.json"), "utf8"), /noch nicht ge/, "the call says why");
      assert.deepEqual(readJsonl(path.join(root, "subs.jsonl")), [], "no subagent without the conversation");
      await send(base, chat.id, "AGENT-FIRST again"); // now the row carries the session: the same call forks it
      await ctx.waitForTruthy(() => readJsonl(path.join(root, "subs.jsonl")).length === 1, "the subagent");
      await ctx.waitForQuiet();
      assert.deepEqual(readJsonl(path.join(root, "subs.jsonl")), [{ resume: session(chat.id), fork: true }]);
    }, { claude });
  } finally { if (prior === undefined) delete process.env.CBASE_FORK_WAIT_MS; else process.env.CBASE_FORK_WAIT_MS = prior; }
});

test("(12) a first message the provider rejects does not poison the chat", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, root } = ctx;
    const spawns = () => readJsonl(path.join(root, "spawns.jsonl"));
    const turn = async (chatId, text) => { await send(base, chatId, text); await ctx.waitForQuiet(); return store.getChat(chatId); };
    for (const how of ["REJECTED", "REJECTED EXIT-0"]) {
      const c = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
      assert.equal((await turn(c.id, how)).claudeSessionId, null, how);
      const after = await turn(c.id, "harmless");
      assert.equal(spawns().at(-1).resume, "", "the next message does not resume it");
      assert.equal(after.claudeSessionId, spawns().at(-1).sid);
      assert.equal((await turn(c.id, how)).claudeSessionId, after.claudeSessionId, "a session with a conversation stays");

      const compacted = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
      store.updateChat(compacted.id, { contextSummary: "SUMMARY-MARK", claudeSessionId: null });
      const c2 = await turn(compacted.id, how);
      assert.deepEqual([c2.claudeSessionId, c2.contextSummary], [null, "SUMMARY-MARK"], how);

      const fork = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
      store.updateChat(fork.id, { claudeSessionId: "s-source", forkPending: 1 });
      const c3 = await turn(fork.id, how);
      assert.deepEqual([c3.claudeSessionId, c3.forkPending], ["s-source", true], how);
    }
    await json(`${base}/api/auto-continue`, { method: "PUT", body: JSON.stringify({ enabled: false }) });
    const l = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
    assert.equal((await turn(l.id, "LIMITED")).claudeSessionId, spawns().at(-1).sid, "at the limit the input is sound");
    assert.equal(store.getPendingResume(l.id), null);
  }, { claude });
});

test("(13) a turn stopped or dead before any answer keeps the summary and a fork's source", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat } = ctx;
    const stopped = async (chatId) => {
      await send(base, chatId, "SILENT");
      await ctx.gate.reached("silent");
      await json(`${base}/api/chats/${chatId}/stop`, { method: "POST", body: "{}" });
      await ctx.waitForQuiet();
      fs.rmSync(path.join(ctx.root, "gates", "silent.waiting"));
      return store.getChat(chatId);
    };
    store.updateChat(chat.id, { contextSummary: "SUMMARY-MARK", claudeSessionId: null });
    assert.equal((await stopped(chat.id)).contextSummary, "SUMMARY-MARK");

    const fork = await createChat(ctx, "claude", "claude-haiku-4-5-20251001");
    const source = () => { const c = store.getChat(fork.id); return [c.claudeSessionId, c.forkPending]; };
    store.updateChat(fork.id, { claudeSessionId: "s-source", forkPending: 1 });
    await stopped(fork.id);
    assert.deepEqual(source(), ["s-source", true], "stopped: it branches off once more");
    await send(base, fork.id, "DIE-AT-INIT");
    await ctx.waitForQuiet();
    assert.deepEqual(source(), ["s-source", true], "dead: the same");
  }, { claude });
});

test("(10c) a subagent that inherits the context forks the session its chat's very first turn has just opened", async () => {
  await withAgentsServer(async (ctx) => {
    const { base, chat, root } = ctx;
    await send(base, chat.id, "AGENT-IN-TURN");
    await ctx.waitForQuiet();
    assert.deepEqual(readJsonl(path.join(root, "subs.jsonl")), [{ resume: readJsonl(path.join(root, "spawns.jsonl"))[0].sid, fork: true }]);
  }, { claude });
});

test("(11) only the CLI's own sentence with THIS id means the session does not exist", () => {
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
  // A thread file without a single readable line: the CLI's words at 0.151.0.
  const unreadable = (id, why) => `Error: thread/resume: thread/resume failed: failed to read thread: thread-store internal error: failed to read session metadata /h/sessions/2026/12/23/rollout-2026-12-23T10-00-00-${id}.jsonl: rollout at /h/sessions/2026/12/23/rollout-2026-12-23T10-00-00-${id}.jsonl ${why}`;
  assert.equal(codexThreadMissing(sid, unreadable(sid, "is empty (code -32603)")), true);
  assert.equal(codexThreadMissing(sid, unreadable("other", "is empty (code -32603)")), false);
  assert.equal(codexThreadMissing(sid, unreadable(sid, "cannot be opened: Permission denied (code -32603)")), false, "a file that is there may be readable again");
});
