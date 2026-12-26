// A question about the code map whose answer waits at the usage limit, or fails: the thread says why, and Stop ends it.
//
// Sabotages these tests were seen red with (questions/threads.js unless named):
//   - threadTurns without `...waiting` → "running" with nothing said, for hours;
//   - stopThread asks only `running.has` → {ok: false}, the continuation stays parked and the question open;
//   - askThread asks only `running.has` → a second open question behind a parked one;
//   - settleThread looks at the last question only → an older open one stays "running" for good;
//   - server.js without questionRunEnded → "failed" without a reason;
//   - threadTurns with the limit's name for every wait row → "usage limit" for a turn that waits for its project container.
import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { fakeClaude, fakeCodex, withAgentsServer } from "./agent-harness.mjs";

const main = `
  const now = text.split("</cbase-history>").pop(); // a stopped question stands as text in front of the next one
  if (now.includes("AT-LIMIT")) { process.stderr.write("Claude usage limit reached|" + Math.floor(Date.now() / 1000 + 5400) + "\\n"); process.exit(1); }
  if (now.includes("NO-LOGIN")) { finished(); say({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", session_id: "s1" }); process.exit(1); }
  say({ type: "assistant", message: { content: [{ type: "text", text: "The answer." }] } });
  finished(); say({ type: "result", result: "The answer.", session_id: "s1" });`;

async function withThreads(fn, providers = {}) {
  await withAgentsServer(async (ctx) => {
    const raw = async (method, url, body) => {
      const r = await fetch(ctx.base + url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json() };
    };
    const project = await ctx.projectWithoutInstance({ name: "q", path: `${ctx.root}/workspace/q` });
    await fn({
      ...ctx, raw,
      ask: async (text, choice = {}) => (await raw("POST", `/api/projects/${project.id}/questions`, { text, context: [], ...choice })).body.thread,
      turns: async (id) => (await raw("GET", `/api/questions/${id}/turns`)).body.turns,
      parked: async (id) => {
        await ctx.waitForTruthy(() => store.getPendingResume(id), "the turn is parked");
        await ctx.waitForTruthy(async () => !(await raw("GET", "/api/runs/active")).body.busy, "its run is over");
      },
    });
  }, { claude: fakeClaude({ main }), ...providers });
}

test("at the usage limit the question says for what it waits; a follow-up is refused; Stop ends it and its continuation", async () => {
  await withThreads(async ({ raw, ask, turns, parked, waitForQuiet }) => {
    const { id } = await ask("AT-LIMIT what does it do?");
    await parked(id);
    const [waiting] = await turns(id);
    assert.equal(waiting.status, "running", "older clients keep reading");
    assert.match(waiting.note, /\d{1,2}:\d{2}/, "until when");
    assert.equal((await raw("POST", `/api/questions/${id}/ask`, { text: "and?", context: [] })).status, 409);

    assert.deepEqual((await raw("POST", `/api/questions/${id}/stop`)).body, { ok: true });
    assert.equal(store.getPendingResume(id), null, "nothing goes on after the reset");
    const [stopped] = await turns(id);
    assert.deepEqual([stopped.status, stopped.note], ["stopped", undefined]);
    assert.equal((await raw("POST", `/api/questions/${id}/stop`)).body.ok, false, "nothing left to stop");

    assert.equal((await raw("POST", `/api/questions/${id}/ask`, { text: "and now?", context: [] })).status, 200);
    await waitForQuiet();
    assert.deepEqual((await turns(id)).map((t) => [t.status, t.answer]), [["stopped", ""], ["done", "The answer."]]);
  });
});

test("a failed answer says which provider was asked and what it said; an older open question is settled too", async () => {
  await withThreads(async ({ ask, turns, waitForQuiet }) => {
    const { id } = await ask("NO-LOGIN what does it do?");
    await waitForQuiet();
    const [failed] = await turns(id);
    assert.equal(failed.status, "failed");
    assert.match(failed.note, /^Claude Code: .*Not logged in · Please run \/login/);

    const done = await ask("fine?");
    await waitForQuiet();
    const now = Date.now();
    store.addQuestionAsk(done.id, { question: "left open", at: now });
    store.addQuestionAsk(done.id, { question: "the newest, not begun", at: now + 1 });
    assert.deepEqual((await turns(done.id)).map((t) => t.status), ["done", "failed", "running"]);
  });
});

test("Codex and OpenRouter: a failed answer names the provider that was asked and what it said", async () => {
  const codex = fakeCodex().replace('say({ type: "turn.started" });',
    'say({ type: "turn.started" }); say({ type: "turn.failed", error: { message: "Not signed in to Codex" } }); process.exit(1);');
  const engine = { round: () => ({ status: 402, body: { error: { message: "This key is not allowed to do that", code: 402 } } }) };
  await withThreads(async ({ ask, turns, waitForQuiet }) => {
    for (const [choice, note] of [[{ provider: "codex", model: "" }, /^OpenAI Codex: .*Not signed in to Codex/], [{ provider: "openrouter", model: "m1" }, /^OpenRouter: .*This key is not allowed/]]) {
      const { id } = await ask("what does it do?", choice);
      await waitForQuiet();
      const [failed] = await turns(id);
      assert.equal(failed.status, "failed", choice.provider);
      assert.match(failed.note, note);
    }
  }, { codex, engine });
});

test("a turn that waits for its project container says that, and no usage limit", async () => {
  await withThreads(async ({ ask, turns, waitForQuiet }) => {
    const { id } = await ask("fine?");
    await waitForQuiet();
    store.addQuestionAsk(id, { question: "and now?", at: Date.now() });
    store.setPendingResume(id, { reason: "project", provider: "claude", dueAt: Date.now() + 3_600_000 });
    const lock = (await turns(id)).at(-1);
    assert.equal(lock.status, "running");
    assert.match(lock.note, /Container/);
    assert.doesNotMatch(lock.note, /limit/i);
    store.clearPendingResume(id);
  });
});
