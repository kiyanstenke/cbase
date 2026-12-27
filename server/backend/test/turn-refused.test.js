// A database that refuses for a moment what a turn has to write (a full disk, a lock held too long). What the model said comes once: it is held and written
// in its place as soon as the database takes it (runs/turn-rows.js), and nobody hears of the end of the turn before that end is written down. A server
// that dies before that gives the turn once more. Nothing that goes wrong leaves a chat running without a process.
//
// SABOTAGE (each seen red):
//   · store/chats.js addMessage that does not write the held rows first, or runs.js without `behindItsRows`: the answer comes behind the end, or the row goes
//     before it, and a crash loses it · do-run.js without the wait behind runChat: the workflow and the parent read a history without the answer
//   · turn-rows.js keepRow that throws or does not try again: the answer is lost
//   · do-run.js finally without untilWritten: an answered turn is done again at the next start, and its chat holds back the reports of its children
//   · queue.js giveAgain that keeps its error to itself: what the process never took up is lost with the row
//   · driver.js or gates.js without turnEnds: the step after a late end never begins, or begins beside it
//   · do-run.js earmarkLimited (or anything else there) outside of the `try`: the chat counts as running without a process · its finally without `step`
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { json, waitForTruthy, withChat } from "./turn-bench.mjs";
import { DatabaseSync } from "node:sqlite";

const SOON = { env: { CBASE_AGAIN_MS: "100" } };
const kinds = (ctx) => ctx.history().map((r) => (/ANSWER-\d|PART-OF-IT|READ-IT/.exec(r) || [r.split(":")[0]])[0]);
/** Asked again and again meanwhile: as often as the server says so, it has tried. */
const refusedAgain = (ctx, words, times = 3) => waitForTruthy(() => fs.readdirSync(ctx.root).filter((f) => /^server-\d+\.log$/.test(f)).map((f) => fs.readFileSync(`${ctx.root}/${f}`, "utf8")).join("\n").split(words).length > times, `refused: ${words}`);

test("the answer and all that comes with it are refused for a while: they stand in the history in their order, and the turn ends then", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK TOOL");
  await ctx.gate.reached("g1");
  const relent = ctx.refuse("INSERT", "messages");
  ctx.openAll();
  await refusedAgain(ctx, "the disk is full");
  assert.deepEqual([kinds(ctx), ctx.row(), (await ctx.active()).runs], [["user"], "FIRST-TASK TOOL", 1], "not answered yet");
  relent();
  await ctx.quiet();
  assert.deepEqual(kinds(ctx), ["user", "PART-OF-IT", "tool", "READ-IT", "ANSWER-1", "meta"]);
  await ctx.send("SECOND-ONE");
  await waitForTruthy(() => ctx.turns().length === 2, "the chat goes on");
  await ctx.quiet();
}, SOON));

test("one refused row in the middle: what comes behind it waits for it", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK TOOL");
  await ctx.gate.reached("g1");
  const relent = ctx.refuse("INSERT", "messages", "NEW.text LIKE '%PART-OF-IT%'");
  ctx.openAll();
  await refusedAgain(ctx, "the disk is full");
  assert.deepEqual(kinds(ctx), ["user"]);
  relent();
  await ctx.quiet();
  assert.deepEqual(kinds(ctx), ["user", "PART-OF-IT", "tool", "READ-IT", "ANSWER-1", "meta"]);
}, SOON));

test("what was refused stands there as soon as the database takes it, while the turn says nothing more", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK PARTLY PAUSES");
  await ctx.gate.reached("g1");
  const relent = ctx.refuse("INSERT", "messages");
  ctx.gate.open("g1");
  await ctx.gate.reached("p");
  await refusedAgain(ctx, "the disk is full", 1);
  relent();
  await waitForTruthy(() => kinds(ctx).includes("PART-OF-IT"), "it stands there");
  ctx.openAll();
  await ctx.quiet();
  assert.deepEqual(kinds(ctx), ["user", "PART-OF-IT", "ANSWER-1", "meta"]);
}, SOON));

test("the process begins the next turn by itself while the answer of the one before is refused, and the server dies: both are given again", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  await ctx.notice("THE-NOTICE");
  const relent = ctx.refuse("INSERT", "messages", "NEW.role = 'assistant'");
  ctx.gate.open("g1");
  await ctx.gate.reached("g2");
  await refusedAgain(ctx, "the disk is full", 1);
  await ctx.active();
  assert.match(ctx.row(), /FIRST-TASK[^]*THE-NOTICE/, "the row does not leave a turn whose answer nobody has");
  await ctx.crash();
  relent();
  ctx.openAll();
  await waitForTruthy(() => ctx.turns().length >= 3, "they come again");
  await ctx.quiet();
  assert.deepEqual([ctx.turns(), ctx.rows("assistant").length], [["FIRST-TASK", "THE-NOTICE", "FIRST-TASK+THE-NOTICE"], 1]);
}, SOON));

test("the server dies before the answer could be written down: the turn is not answered, and is given once more", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  await ctx.send("SECOND-ONE");
  const relent = ctx.refuse("INSERT", "messages", "NEW.role = 'assistant'");
  ctx.openAll();
  await refusedAgain(ctx, "the disk is full");
  assert.deepEqual([ctx.row(), ctx.queue(), ctx.turns()], ["FIRST-TASK", ["SECOND-ONE"], ["FIRST-TASK"]], "the next one does not take its place");
  await ctx.crash();
  relent();
  await waitForTruthy(() => ctx.turns().length === 3, "both have their turn");
  await ctx.quiet();
  assert.deepEqual([ctx.turns(), ctx.rows("assistant").length], [["FIRST-TASK", "FIRST-TASK", "SECOND-ONE"], 2]);
}, SOON));

for (const provider of PROVIDERS) test(`${provider}: an answer that is refused at first is not lost`, () => withProviders(async (ctx) => {
  await ctx.crash(SOON);
  const chat = await ctx.chatAt(provider), db = new DatabaseSync(`${ctx.dataRoot}/data/automater.db`, { timeout: 60_000 });
  try {
    db.exec("CREATE TRIGGER refused BEFORE INSERT ON messages WHEN NEW.role = 'assistant' AND NEW.text LIKE '%THE-FINDING%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    await ctx.call("POST", `/api/chats/${chat.id}/message`, { text: plan([["text", "I look at it"], ["tool", "cbase_agenda", {}], ["say", "THE-FINDING is 42"]]) });
    await refusedAgain(ctx, "the disk is full");
    const said = () => db.prepare("SELECT role, text FROM messages WHERE chat_id = ? AND role IN ('assistant', 'meta', 'hint') ORDER BY id").all(chat.id).map((m) => (m.role === "assistant" ? m.text : m.role));
    assert.deepEqual(said(), ["I look at it"]);
    db.exec("DROP TRIGGER refused");
    await waitForTruthy(async () => (await json(`${ctx.base}/api/runs/active`)).runs === 0, "the turn ends");
    assert.deepEqual(said(), ["I look at it", "THE-FINDING is 42", "meta"]);
  } finally { db.close(); }
}, { childProcess: true }));

test("only the end of an answered turn is refused: it counts as running until it is written, and is not done again", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  await ctx.send("SECOND-ONE");
  const relent = ctx.refuse("DELETE", "active_runs");
  ctx.openAll();
  await refusedAgain(ctx, "the end of the turn is not written down");
  await ctx.send("THIRD-ONE");
  assert.deepEqual([(await ctx.active()).runs, ctx.queue()], [1, ["THIRD-ONE"]]);
  relent();
  await waitForTruthy(() => ctx.turns().length === 3, "the queue goes on");
  await ctx.quiet();
  await ctx.crash();
  await ctx.send("FOURTH-ONE");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "SECOND-ONE", "THIRD-ONE", "FOURTH-ONE"]);
}, SOON));

/** A graph workflow of two steps, the first of them at its gate. `judged`: with a verdict on each of them. */
async function twoSteps(ctx, { judged = false } = {}) {
  const call = (method, p, body) => json(`${ctx.base}${p}`, { method, body: JSON.stringify(body) });
  const step = (id, text) => ({ id, type: "instruction", title: id, text });
  const flow = await call("POST", `/api/workspaces/${ctx.ws.id}/workflows`, { name: "Two", graph: { nodes: [{ id: "s", type: "start", title: "Start" }, step("one", "FIRST-TASK"), step("two", "SECOND-ONE"), { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "one" }, { from: "one", to: "two" }, { from: "two", to: "e" }] } });
  await call("PUT", `/api/workspaces/${ctx.ws.id}/workflows/${flow.id}`, { run: { doneAll: judged }, lock: { scope: "off" } });
  await call("POST", `/api/chats/${ctx.chat.id}/workflow`, { workflowId: flow.id, input: "Go" });
  await ctx.gate.reached("g1");
}
for (const [what, ...refused] of [["end", "DELETE", "active_runs"], ["answer", "INSERT", "messages", "NEW.role = 'assistant'"]]) test(`a workflow goes on behind a step whose ${what} was refused for a while, each step once`, () => withChat(async (ctx) => {
  await twoSteps(ctx);
  const relent = ctx.refuse(...refused);
  ctx.openAll();
  await refusedAgain(ctx, "is not written down");
  relent();
  await waitForTruthy(() => ctx.query("SELECT status FROM workflow_runs")[0].status === "done", "it comes to its end");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "SECOND-ONE"]);
}, SOON));

test("a step is not done yet, and the end of its turn is refused for a while: its next round comes behind that", () => withChat(async (ctx) => {
  await twoSteps(ctx, { judged: true });
  fs.writeFileSync(`${ctx.root}/open-step`, "");
  const relent = ctx.refuse("DELETE", "active_runs");
  ctx.openAll();
  await refusedAgain(ctx, "is not written down");
  await waitForTruthy(() => !fs.existsSync(`${ctx.root}/open-step`), "the verdict");
  for (let i = 0; i < 50; i++) await ctx.active();
  assert.equal(ctx.turns().length, 1);
  relent();
  await waitForTruthy(() => ctx.query("SELECT status FROM workflow_runs")[0].status === "done", "it comes to its end");
  await ctx.quiet();
  assert.deepEqual([ctx.turns().length, ctx.turns().at(-1)], [3, "SECOND-ONE"]);
}, SOON));

test("the answer of a step is refused, and the server dies: the workflow does not stand behind that step yet, and the step comes again", () => withChat(async (ctx) => {
  await twoSteps(ctx);
  ctx.refuse("INSERT", "messages", "NEW.role = 'assistant'");
  const place = () => ctx.query("SELECT step, cursor FROM workflow_runs")[0], before = place();
  ctx.openAll();
  await refusedAgain(ctx, "is not written down");
  assert.deepEqual(place(), before);
  await ctx.crash();
  ctx.change("DROP TRIGGER refused_1");
  await waitForTruthy(() => ctx.query("SELECT status FROM workflow_runs")[0].status === "done", "it comes to its end");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "FIRST-TASK", "SECOND-ONE"]);
}, SOON));

test("a continuation behind the usage limit whose hint is refused begins all the same", () => withChat(async (ctx) => {
  ctx.openAll();
  await ctx.send("FIRST-TASK PARTLY LIMITED");
  await waitForTruthy(async () => ctx.query("SELECT 1 FROM pending_resumes").length && (await ctx.active()).runs === 0, "it waits");
  fs.writeFileSync(`${ctx.root}/reset`, "");
  const relent = ctx.refuse("INSERT", "chat_hints");
  await ctx.ask("POST", "/auto-continue/now", {});
  await waitForTruthy(() => ctx.turns().length === 2, "it begins");
  relent();
  await ctx.quiet();
  assert.deepEqual([(await ctx.active()).runs, ctx.rows("assistant").at(-1)], [0, "ANSWER-2"]);
}, SOON));

test("a stopped turn whose last row and unread notice are refused: the chat ends, and the next turn has the notice", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  assert.equal((await ctx.notice("THE-NOTICE")).injected, true);
  const relent = [ctx.refuse("INSERT", "messages", "NEW.role = 'meta'"), ctx.refuse("DELETE", "active_runs")];
  ctx.ask("POST", "/stop", {}).catch(() => {});
  await refusedAgain(ctx, "the disk is full");
  for (const r of relent) r();
  await ctx.quiet();
  ctx.openAll();
  await ctx.send("SECOND-ONE");
  await waitForTruthy(() => ctx.turns().length === 2, "the next turn");
  await ctx.quiet();
  assert.match(ctx.lines()[1].text, /THE-NOTICE[^]*SECOND-ONE/);
  assert.equal(ctx.rows("meta").filter((m) => m.includes('"aborted":true')).length, 1);
}, SOON));

test("what a process never took up cannot go back into the queue at first: its turn ends when it can, and it is given then, once", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK QUITS");
  await ctx.gate.reached("g1");
  await ctx.notice("THE-NOTICE");
  const relent = ctx.refuse("INSERT", "run_inputs");
  ctx.openAll();
  await refusedAgain(ctx, "the end of the turn is not written down");
  assert.deepEqual([(await ctx.active()).runs, ctx.row() !== null], [1, true], "the row still has it");
  relent();
  await waitForTruthy(() => ctx.turns().length === 2, "it is given");
  await ctx.quiet();
  assert.deepEqual([ctx.turns(), ctx.rows("user")], [["FIRST-TASK", "THE-NOTICE"], ["FIRST-TASK QUITS", "THE-NOTICE"]]);
}, SOON));

test("a turn that waits for the usage limit cannot take its input back out of the look-back: its chat ends all the same", () => withProviders(async (ctx) => {
  await ctx.crash(SOON);
  const chat = await ctx.chatAt("openrouter"), db = new DatabaseSync(`${ctx.dataRoot}/data/automater.db`, { timeout: 60_000 });
  try {
    db.exec("CREATE TRIGGER refused BEFORE DELETE ON messages WHEN OLD.role = 'input' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    await ctx.call("POST", `/api/chats/${chat.id}/message`, { text: plan([["fail", "You've hit your usage limit. Try again in 2 hours."]]) });
    await refusedAgain(ctx, "at the end of the turn", 1);
    await waitForTruthy(async () => (await json(`${ctx.base}/api/runs/active`)).runs === 0, "nothing runs any more");
    assert.deepEqual([db.prepare("SELECT 1 FROM pending_resumes").all().length, db.prepare("SELECT 1 FROM active_runs").all().length], [1, 0], "it waits");
  } finally { db.close(); }
}, { childProcess: true }));
