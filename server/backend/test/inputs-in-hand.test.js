// A process has messages in hand that no model has answered: the turn, a notice in the middle of it, the queue behind it. What becomes of them when the chat is
// deleted, gets another provider or another account, or was just about to give a workflow its answer: each is answered once, or goes with its chat.
//
// SABOTAGE (each seen red):
//   · store/chats.js deleteChat that leaves the queue; chats/erase.js that leaves the row of the turn
//   · runs/routes.js provider-switch without its look at the running turn: what the process has in hand is lost with its session
//   · runs/turn-settings.js without the account: the next message goes into the process of the old one
//   · runs/do-run.js waitPhaseYield without `!session.live`: the message behind it is lost with a process that knows no session
//   · runs/queue.js answerIsRead that sets nothing aside: the crash takes the answer, and the workflow waits for ever or goes on without it
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { withAccounts } from "./accounts-harness.mjs";
import { BEFORE_THE_RESTART_PASS, json, waitForTruthy, withChat } from "./turn-bench.mjs";

/** Every row of the database that names this chat, table by table; its audit trail and what it has cost stay. */
function leftOf(ctx) {
  const left = [];
  for (const { name } of ctx.query("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    if (/^(messages_fts|sqlite_|usage)/.test(name)) continue;
    const columns = ctx.query(`PRAGMA table_info("${name}")`).map((c) => c.name).filter((c) => /chat_id$/.test(c));
    for (const c of columns) if (ctx.query(`SELECT 1 FROM "${name}" WHERE "${c}" = ? LIMIT 1`, ctx.chat.id).length) left.push(`${name}.${c}`);
  }
  return left;
}
const logs = (ctx) => fs.readdirSync(ctx.root).filter((f) => /^server-\d+\.log$/.test(f)).map((f) => fs.readFileSync(path.join(ctx.root, f), "utf8")).join("\n");
const errors = (ctx) => logs(ctx).split("\n").filter((l) => /Error|not written|constraint|unhandled|TypeError/i.test(l) && !/Experimental/.test(l));

const STATES = {
  "after a Stop with a notice in its turn and a message behind it": async (ctx) => {
    await ctx.notice("THE-NOTICE");
    await ctx.send("SECOND-ONE");
    assert.equal((await ctx.ask("DELETE", "")).status, 409, "not while it runs");
    assert.deepEqual([ctx.row(), ctx.queue()], ["FIRST-TASK LIMITED\n\nTHE-NOTICE", ["SECOND-ONE"]], "and that changes nothing");
    await ctx.ask("DELETE", `/message/queue/${JSON.parse(ctx.query("SELECT json FROM run_inputs")[0].json).id}`);
    await ctx.ask("POST", "/stop", {});
    await waitForTruthy(async () => (await ctx.active()).runs === 0, "it is stopped");
  },
  "before the restart has taken its turn up": async (ctx) => { await ctx.crash(BEFORE_THE_RESTART_PASS); await ctx.send("SECOND-ONE"); },
  "that waits for the usage limit with a message behind it": async (ctx) => {
    await ctx.notice("THE-NOTICE");
    await ctx.send("SECOND-ONE");
    ctx.gate.open("g1");
    await ctx.gate.reached("g2");
    ctx.gate.open("g2");
    await waitForTruthy(async () => ctx.query("SELECT 1 FROM pending_resumes").length && (await ctx.active()).runs === 0, "it waits");
  },
};
for (const [name, state] of Object.entries(STATES)) test(`a chat is deleted ${name}: nothing is left, nothing begins and nothing goes wrong`, () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK LIMITED");
  await ctx.gate.reached("g1");
  await state(ctx);
  const had = ctx.turns().length;
  const before = errors(ctx).length;
  assert.equal((await ctx.ask("DELETE", "")).status, 200);
  assert.deepEqual(leftOf(ctx), [], "at once");
  await waitForTruthy(async () => (await ctx.active()).runs === 0, "its turn ends");
  ctx.openAll();
  await ctx.crash();
  const other = await json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider: "claude" }) });
  await json(`${ctx.base}/api/chats/${other.id}/message`, { method: "POST", body: JSON.stringify({ text: "LAST-ONE" }) });
  await waitForTruthy(() => ctx.turns().includes("LAST-ONE"), "another chat works");
  await waitForTruthy(async () => (await ctx.active()).runs === 0, "and ends");
  assert.deepEqual([leftOf(ctx), errors(ctx).slice(before), ctx.turns()], [[], [], [...ctx.turns().slice(0, had), "LAST-ONE"]]);
}, { env: { CBASE_AGAIN_MS: "50" } }));

test("another provider while the process has a notice and the queue a message: not now, and each is answered once", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  await ctx.notice("THE-NOTICE");
  await ctx.send("SECOND-ONE");
  assert.equal((await ctx.ask("POST", "/provider-switch", { provider: "codex", model: "gpt-5.6-sol" })).status, 409);
  ctx.openAll();
  await waitForTruthy(() => ctx.turns().some((t) => t.includes("SECOND-ONE")), "the queue goes on");
  await ctx.quiet();
  assert.equal(ctx.turns().join("+"), "FIRST-TASK+THE-NOTICE+SECOND-ONE");
}));

for (const provider of ["claude", "codex", "openrouter"]) test(`${provider}: another account while the process has a notice and the queue a message: each is answered once, the message under the new one`, () => withAccounts(async (ctx) => {
  const { deliverUserPrompt } = await import("../electron/server/runs/queue.js");
  const work = ctx.further(provider), chat = await ctx.chatAt(provider);
  await ctx.write(chat.id, [["gate", "g"], ["say", "FIRST"]]);
  await ctx.gate.reached("g");
  await deliverUserPrompt((await ctx.call("GET", `/api/chats/${chat.id}`)).body, { prompt: "THE-NOTICE", display: "THE-NOTICE", cause: "agent" });
  await ctx.choose(provider, work);
  await ctx.write(chat.id, [["say", "SECOND"]]);
  ctx.gate.open("g");
  const log = async () => (await ctx.call("GET", `/api/chats/${chat.id}/log`)).body;
  await waitForTruthy(async () => (await log()).some((m) => m.role === "assistant" && m.text.includes("SECOND")), "both are answered");
  await ctx.waitForQuiet();
  const main = ctx.turns().filter((t) => !t.sub), all = main.map((t) => t.text).join("\n");
  assert.equal((await log()).filter((m) => m.role === "user" && m.text.includes("THE-NOTICE")).length, 1);
  assert.ok(provider === "openrouter" || all.split("THE-NOTICE").length - 1 === 1, `the notice once: ${main.length} turns`);
  if (provider !== "openrouter") assert.deepEqual([...new Set(ctx.starts.filter((s) => !s.once).map((s) => s.account))], [provider, work]);
}));

test("the provider no longer knows the session, and a message waits behind the turn: it does not go into the process that ends with that", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  ctx.gate.open("g1");
  await ctx.quiet();
  fs.writeFileSync(`${ctx.root}/no-session`, "");
  await ctx.send("SECOND-ONE");
  await ctx.gate.reached("g2");
  await ctx.send("THIRD-ONE");
  ctx.gate.open("g2");
  await ctx.gate.reached("exit");
  for (let i = 0; i < 50; i++) await ctx.active();
  assert.deepEqual([ctx.row(), ctx.queue()], ["SECOND-ONE", ["THIRD-ONE"]]);
  ctx.openAll();
  await waitForTruthy(() => ctx.turns().length >= 4, "both have their turn");
  await ctx.quiet();
  assert.deepEqual([ctx.turns(), ctx.rows("user")], [["FIRST-TASK", "SECOND-ONE", "SECOND-ONE", "THIRD-ONE"], ["FIRST-TASK", "SECOND-ONE", "THIRD-ONE"]]);
}));

const DIES = { execArgv: ["--import", path.join(path.dirname(fileURLToPath(import.meta.url)), "dies-at-handover.mjs")] };
const MOMENTS = {
  "before the workflow has read it": { CBASE_TEST_DIES_UNWRITTEN: "UPDATE workflow_runs SET" },
  "when the next step is about to begin": { CBASE_TEST_DIES_UNWRITTEN: "INSERT INTO active_runs" },
  "when the next step has begun": { CBASE_TEST_DIES_WRITTEN: "INSERT INTO active_runs" },
};
for (const [when, env] of Object.entries(MOMENTS)) test(`a workflow gets the answer it waited for, and the server dies ${when}: the step behind it has its turn, once, with the answer`, () => withChat(async (ctx) => {
  const call = (method, p, body) => json(`${ctx.base}${p}`, { method, body: JSON.stringify(body) });
  const flow = await call("POST", `/api/workspaces/${ctx.ws.id}/workflows`, { name: "Asks", graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "q", type: "ask", title: "Q", text: "Which one?" }, { id: "two", type: "instruction", title: "Two", text: "SECOND-TASK {{answer}}" }, { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "q" }, { from: "q", to: "two" }, { from: "two", to: "e" }] } });
  await call("PUT", `/api/workspaces/${ctx.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
  ctx.openAll();
  await call("POST", `/api/chats/${ctx.chat.id}/workflow`, { workflowId: flow.id, input: "Go" });
  const status = () => ctx.query("SELECT status FROM workflow_runs")[0]?.status;
  await waitForTruthy(() => status() === "waiting", "it asks");
  await ctx.crash({ ...DIES, env });
  ctx.send("THE-ANSWER-ONE").catch(() => {});
  await waitForTruthy(() => fetch(`${ctx.base}/api/runs/active`, { headers: { Connection: "close" } }).then(() => false, () => true), "the server is dead");
  await ctx.crash();
  await waitForTruthy(() => ["done", "failed", "aborted"].includes(status()), "it comes to its end");
  await ctx.quiet();
  assert.deepEqual([status(), ctx.rows("user").filter((t) => t === "THE-ANSWER-ONE").length], ["done", 1]);
  const steps = ctx.lines().filter((l) => l.text.includes("SECOND-TASK"));
  assert.equal(steps.length, 1);
  assert.match(steps[0].text, /THE-ANSWER-ONE/);
}));
