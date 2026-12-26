// The small model calls beside a chat (title, goal check, summary on demand, filing) with OpenRouter as the active provider, and what
// the chat says when the goal check cannot run. The defaults of these jobs are names of Claude; the endpoint refuses an id that is
// not in its catalog, as an endpoint of vendor/model ids does.
//
// Sabotages these tests were seen red with:
//   - settings/agent-models.js autoModelFor returns the preset at once → all four jobs are refused, the title stays the cut message;
//   - autoModelFor without the chat (`own || !chat` → `true`) → without a default model the title and the goal check are refused again;
//   - autoModelFor with the chat's own model for every provider → the check of a Claude or Codex chat runs on its large model;
//   - runs/post-run.js title, goal without `autoModelFor(…, chat)` → the same;
//   - runs/post-run.js goalGateAfterRun: `throw e` instead of the row → a goal nobody checks and nobody mentions;
//   - runs/post-run.js judgeGoal: "in German" fixed → the note of the check is German in an English interface.
import assert from "node:assert/strict";
import test from "node:test";

import { summaryOnDemand } from "../electron/server/communication/retrieval.js";
import { getConnector, registerConnector, resolveModelRef } from "../electron/server/providers/index.js";
import { AGENT_MODEL_DEFAULTS, agentModelFor } from "../electron/server/settings/agent-models.js";
import { doneJudgeModel } from "../electron/server/workflows/driver.js";
import * as store from "../electron/server/store.js";
import { fakeClaude, withAgentsServer } from "./agent-harness.mjs";

const answer = (prompt) => (prompt.includes("You soberly check") ? '{"achieved": true, "note": "all green"}'
  : prompt.includes("\n<chat>\n") ? "Pipeline repaired"
    : prompt.includes("You sort a pasted text into the structured") ? '{"category":"setup","title":"Start","summary":"s","body":"b","tags":[]}' : "A summary");

/** Runs `fn` with an endpoint that refuses unknown model ids; `asked` = the model of every side job. */
async function withEndpoint(fn) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/chat/completions")) return real(url, init);
    const b = JSON.parse(init.body);
    if (b.stream !== false) return real(url, init);
    asked.push(b.model);
    const reply = (status, o) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
    if (!["m1", "m2"].includes(b.model)) return reply(400, { error: { message: `${b.model} is not a valid model ID`, code: 400 } });
    const content = b.messages.at(-1).content;
    const prompt = typeof content === "string" ? content : content.map((x) => x.text || "").join("");
    return reply(200, { id: "gen-1", choices: [{ index: 0, message: { role: "assistant", content: answer(prompt) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  };
  try { await withAgentsServer((ctx) => fn({ ...ctx, asked, call: caller(ctx.base) }), { engine: true }); }
  finally { globalThis.fetch = real; }
}
const caller = (base) => async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const out = await r.json();
  assert.ok(r.status < 400, `${method} ${url} → ${r.status} ${JSON.stringify(out)}`);
  return out;
};
async function turnWithGoal({ call, ws, waitForQuiet }, fields) {
  const chat = await call("POST", "/api/chats", { workspaceId: ws.id, permissionMode: "bypassPermissions", ...fields });
  await call("PATCH", `/api/chats/${chat.id}`, { goal: "Everything is green" });
  await call("POST", `/api/chats/${chat.id}/message`, { text: "Please repair the failing pipeline" });
  await waitForQuiet();
  const goals = store.messagesOf(chat.id, ["goal"]).map((r) => JSON.parse(r.text));
  return { chat: store.getChat(chat.id), goals };
}

test("OpenRouter active, no job chosen: title, goal check, summary and filing run on its default model, and the settings say so", async () => {
  await withEndpoint(async (ctx) => {
    const { call, asked, projectWithoutInstance, root } = ctx;
    const before = await call("GET", "/api/agent-models");
    await call("POST", "/api/provider", { provider: "openrouter" });
    const { chat, goals } = await turnWithGoal(ctx, { provider: "openrouter", model: "m2" });
    assert.equal(chat.title, "Pipeline repaired");
    assert.deepEqual(goals.map((g) => [g.achieved, g.note]), [[true, "all green"]]);
    assert.equal((await summaryOnDemand(chat, chat, { since: 1 })).summary, "A summary");
    const p = await projectWithoutInstance({ name: "p", path: `${root}/workspace/p` });
    assert.equal((await call("POST", `/api/projects/${p.id}/context/dump`, { text: "To start the stack run npm run dev" })).item.category, "setup");
    assert.deepEqual([...new Set(asked)], ["m1"]);

    const now = await call("GET", "/api/agent-models");
    for (const key of ["title", "goal", "workflow", "curator", "services", "channel_status"]) {
      assert.deepEqual(now.effective[key], { provider: "openrouter", model: "m1" }, key);
      assert.equal(now.defaults[key], "m1", `${key}: what "Auto" is called`);
    }
    await call("POST", "/api/provider", { provider: "claude" });
    assert.deepEqual(await call("GET", "/api/agent-models"), before, "with Claude active nothing changed");
  });
});

test("OpenRouter active without a default model: a job about a chat takes the chat's provider", async () => {
  await withEndpoint(async (ctx) => {
    const { call, asked } = ctx;
    await call("POST", "/api/provider", { provider: "openrouter" });
    store.setSetting("default_model_openrouter", "");
    const { chat, goals } = await turnWithGoal(ctx, { provider: "openrouter", model: "m2" });
    assert.equal(chat.title, "Pipeline repaired");
    assert.equal(goals.at(-1)?.achieved, true);
    assert.deepEqual([...new Set(asked)], ["m2"]);
    assert.equal(doneJudgeModel({}, chat), "openrouter::m2", "the check of a workflow step");
    // A chat of Claude or Codex: its provider with the cheap default of the job, not the chat's own (large) model.
    const cheap = AGENT_MODEL_DEFAULTS.workflow;
    assert.equal(doneJudgeModel({}, { provider: "claude", model: "claude-opus-5-5" }), `claude::${cheap}`);
    assert.equal(doneJudgeModel({}, { provider: "codex", model: "gpt-5.6-sol" }), `codex::${cheap}`);
    assert.notEqual(resolveModelRef(`codex::${cheap}`).model, "", "Codex knows what that stands for");
    assert.equal(agentModelFor("title"), "", "without a chat nothing is guessed");
  });
});

test("a goal check that cannot run is said in the chat, and nothing continues; the note follows the interface language", async () => {
  await withAgentsServer(async (ctx) => {
    const call = caller(ctx.base);
    const real = getConnector("claude");
    const prompts = [];
    let fail = true;
    registerConnector({ ...real, runOnce: async (prompt) => {
      if (!prompt.includes("You soberly check")) return "Title";
      prompts.push(prompt);
      if (fail) throw new Error("Not logged in");
      return '{"achieved": true, "note": "ok"}';
    } });
    try {
      await call("PUT", "/api/ui-lang", { lang: "en" });
      const first = await turnWithGoal({ ...ctx, call }, { provider: "claude" });
      assert.deepEqual(first.goals, [{ achieved: false, failed: true, note: "The goal check failed: Not logged in" }]);
      assert.equal(first.chat.goal, "Everything is green", "the goal stays");
      assert.equal(prompts.length, 1, "no continuation");
      assert.match(prompts[0], /at most 12 words, in English"/);
      fail = false;
      await call("PUT", "/api/ui-lang", { lang: "de" });
      await turnWithGoal({ ...ctx, call }, { provider: "claude" });
      assert.match(prompts[1], /at most 12 words, in German"/);
    } finally { registerConnector(real); }
  }, { claude: fakeClaude() });
});
