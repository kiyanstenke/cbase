// The row of a turn is the only owner of what a model still owes, and whatever wants to begin a turn asks at one door who has the next one
// (runs/next-turn.js). So a turn a crash cut off is given once more whatever comes before the restart has taken it up; what came meanwhile follows it.
//
// SABOTAGE (each seen red):
//   · next-turn.js nextTurnHas without "owed": the message overwrites the row, and nobody ever answers the interrupted one
//   · queue.js controlNow without owedTurn: "steer" does the same
//   · routes.js message, compact, provider-switch without it: the answer to a workflow, the summary and the switch come before the turn
//   · stop-chat.js without `owed`: Stop says that nothing runs, and the turn begins all the same
//   · auto-continue.js cancelAutoContinue without noTurnComes: a continuation that was called off begins with the restart
//   · next-turn.js noTurnComes without `settled`: a row that cannot be cleared holds up its chat · without tryAgain: it is there at the next start
//   · server.js without takeUpLeft: a turn its server had left behind waits for the next start, and its chat with it
//   · resume.js takeUp without try: one turn that cannot be taken up costs the others theirs
//   · active-turn.js handOver without `beside`, or resume.js without withLimited: a turn at the usage limit is lost with a crash in the one after it
//   · active-turn.js without #limitedAgain: the answered turn is given again with it · do-run.js without `evidence`: it is lost when the later turn dies
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BEFORE_THE_RESTART_PASS, json, waitForTruthy, withChat } from "./turn-bench.mjs";

const count = (list, word) => list.filter((t) => t.includes(word)).length;
/** A crash in the middle of FIRST-TASK, `fn` before the restart has taken it up, and then the restart. */
async function cutOff(ctx, fn, { again = BEFORE_THE_RESTART_PASS } = {}) {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  await ctx.crash(again);
  await fn();
}
async function goesOn(ctx) { await ctx.crash(); ctx.openAll(); }

const WAYS = {
  "a message of the person": (ctx) => ctx.send("SECOND-ONE"),
  "a report, or the notice of a workflow or a monitor": (ctx) => ctx.notice("SECOND-ONE"),
};
for (const [name, way] of Object.entries(WAYS)) test(`${name} comes before an interrupted turn is taken up: it waits, and follows it`, () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    const r = await way(ctx);
    assert.deepEqual([r.ok, r.queued, ctx.row(), ctx.queue()], [true, true, "FIRST-TASK", ["SECOND-ONE"]]);
  });
  await goesOn(ctx);
  await waitForTruthy(() => count(ctx.turns(), "SECOND-ONE"), "it has its turn");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "FIRST-TASK", "SECOND-ONE"]);
  assert.deepEqual([ctx.rows("user"), ctx.rows("assistant").length], [["FIRST-TASK", "SECOND-ONE"], 2]);
}));

test("a wakeup that fell due while the server was down waits for the interrupted turn as well", () => withChat(async (ctx) => {
  await ctx.send("FIRST-TASK");
  await ctx.gate.reached("g1");
  fs.writeFileSync(`${ctx.dataRoot}/data/wakeup-open.json`, JSON.stringify([{ chatId: ctx.chat.id, at: Date.now() - 1000, prompt: "WAKE-UP", reason: "", providedAt: Date.now() - 60_000 }]));
  await goesOn(ctx);
  await waitForTruthy(() => count(ctx.turns(), "WAKE-UP"), "it wakes");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "FIRST-TASK", "WAKE-UP"]);
}));

test("a scheduled job whose occurrence comes then: it is queued, has its turn, and ends with its answer", () => withChat(async (ctx) => {
  const url = `${ctx.base}/api/workspaces/${ctx.ws.id}/scheduled`, post = (u, body = {}) => json(u, { method: "POST", body: JSON.stringify(body) });
  const { job, chat } = await post(url, { name: "Watch", instructions: "THE-JOB", cadence: "daily", plan: { clockTime: "08:00" }, timeZone: "Europe/Berlin", provider: "claude", model: "claude-opus-5-6", permissionMode: "bypassPermissions" });
  await post(`${ctx.base}/api/chats/${chat.id}/message`, { text: "FIRST-TASK" });
  await ctx.gate.reached("g1");
  await ctx.crash(BEFORE_THE_RESTART_PASS);
  await post(`${url}/${job.id}/run`);
  const run = () => ctx.query("SELECT status, error, entry_id FROM scheduled_runs")[0];
  assert.deepEqual([run().status, Boolean(run().entry_id), ctx.query("SELECT prompt FROM active_runs")[0].prompt], ["open", true, "FIRST-TASK"]);
  await goesOn(ctx);
  await waitForTruthy(() => run().status !== "open", "the run ends");
  await ctx.quiet();
  assert.deepEqual([run().status, run().error, ctx.turns()], ["ok", "", ["FIRST-TASK", "FIRST-TASK", ""]]);
  assert.match(ctx.lines()[2].text, /Watch/, "the third is the occurrence");
}));

test("steering, a compaction and another provider wait for it too: nothing begins and nothing is lost", () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    await ctx.send("SECOND-ONE");
    const answers = [await ctx.ask("POST", "/control", {}), await ctx.ask("POST", "/compact", {}), await ctx.ask("POST", "/provider-switch", { provider: "codex", model: "gpt-5.6-sol" })];
    assert.deepEqual(answers.map((a) => a.status), [409, 409, 409]);
    assert.deepEqual([ctx.row(), ctx.queue(), ctx.turns().length], ["FIRST-TASK", ["SECOND-ONE"], 1]);
  });
  await goesOn(ctx);
  await waitForTruthy(() => count(ctx.turns(), "SECOND-ONE"), "it has its turn");
  await ctx.quiet();
  assert.deepEqual(ctx.turns(), ["FIRST-TASK", "FIRST-TASK", "SECOND-ONE"]);
}));

test("what a person writes to a waiting workflow then is its answer, behind that turn", () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    ctx.change("INSERT INTO workflow_runs (id, chat_id, workflow_id, workspace_id, status, question, started_at, updated_at) VALUES ('wr-1', ?, 'wf', ?, 'waiting', 'Approve?', 1, 1)", ctx.chat.id, ctx.ws.id);
    const r = await ctx.send("SECOND-ONE");
    assert.deepEqual([r.queued, Boolean(r.workflow), ctx.row(), ctx.queue()], [true, false, "FIRST-TASK", ["SECOND-ONE"]]);
    ctx.change("DELETE FROM workflow_runs");
  });
  await goesOn(ctx);
  await waitForTruthy(() => ctx.turns().length === 3, "and nothing is lost");
  await ctx.quiet();
}));

test("Stop before the restart takes it up ends it: it does not begin, the next message does, and knows of it", () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    assert.deepEqual((await ctx.ask("POST", "/stop", {})).body.ok, true);
    assert.equal(ctx.row(), null);
    assert.equal(count(ctx.rows("meta"), '"aborted":true'), 1);
  });
  await goesOn(ctx);
  await ctx.send("SECOND-ONE");
  await waitForTruthy(() => ctx.turns().length >= 2, "the next turn");
  await ctx.quiet();
  assert.deepEqual([ctx.turns().length, count(ctx.turns(), "SECOND-ONE")], [2, 1]);
  assert.match(ctx.lines()[1].text, /The human stopped your last turn/);
}));

test("a waiting continuation that is called off after a crash in it does not begin with the restart", () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    ctx.change("INSERT INTO pending_resumes (chat_id, kind, payload, prompt, provider, reason, resets_at, due_at, created_at, updated_at) VALUES (?, 'run', '', 'FIRST-TASK', 'claude', 'reset', ?1, ?1, 1, 1)".replaceAll("?1", String(Date.now() + 3_600_000)), ctx.chat.id);
    assert.equal((await ctx.ask("DELETE", "/auto-continue")).body.ok, true);
    assert.equal(ctx.row(), null);
  });
  await goesOn(ctx);
  await ctx.send("SECOND-ONE");
  await waitForTruthy(() => count(ctx.turns(), "SECOND-ONE"), "the next turn");
  await ctx.quiet();
  assert.equal(count(ctx.turns(), "FIRST-TASK"), 1 + count(ctx.turns().slice(1), "FIRST-TASK+SECOND-ONE"));
}));

test("a row no turn comes for and that cannot be cleared holds up nobody, and is gone when the database takes it", () => withChat(async (ctx) => {
  await cutOff(ctx, async () => {
    const relent = ctx.refuse("DELETE", "active_runs");
    await ctx.ask("POST", "/stop", {});
    assert.equal(ctx.row(), "FIRST-TASK");
    relent();
    await waitForTruthy(() => ctx.row() === null, "it is tried again");
    const once = ctx.refuse("DELETE", "active_runs");
    ctx.change("INSERT INTO active_runs (chat_id, kind, prompt, started_at) VALUES (?, 'chat', 'FIRST-TASK', 1)", ctx.chat.id);
    await ctx.ask("POST", "/stop", {});
    assert.equal((await ctx.send("SECOND-ONE")).queued, false, "it begins at once");
    once();
    ctx.openAll();
    await ctx.quiet();
  });
  assert.deepEqual(ctx.turns().slice(1).map((t) => t.split("+").at(-1)), ["SECOND-ONE"]);
}, { env: { CBASE_AGAIN_MS: "100" } }));

test("a turn that was left behind while the server lives on is taken up, and one that cannot be costs no other its own", () => withChat(async (ctx) => {
  await ctx.crash();
  const other = await json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider: "claude" }) });
  const relent = ctx.refuse("INSERT", "messages", `NEW.chat_id = '${ctx.chat.id}' AND NEW.role = 'meta' AND NEW.text LIKE '%resumed%'`);
  for (const [id, word] of [[ctx.chat.id, "FIRST-TASK"], [other.id, "OTHER-TASK"]]) ctx.change("INSERT INTO active_runs (chat_id, kind, prompt, started_at) VALUES (?, 'chat', ?, ?)", id, word, Date.now());
  ctx.openAll();
  await ctx.crash();
  await waitForTruthy(() => count(ctx.turns(), "OTHER-TASK"), "the other one is");
  assert.equal(count(ctx.turns(), "FIRST-TASK"), 0);
  relent();
  await waitForTruthy(() => count(ctx.turns(), "FIRST-TASK"), "now this one too");
  await ctx.quiet();
}));

// ── The usage limit, and another turn in the same process ──────────────────────────────────────
/** A turn stands at the limit, its process stays open for a command, and takes another input. */
async function limitedThen(ctx, text) {
  await ctx.send("FIRST-TASK BACKGROUND LIMITED");
  await ctx.gate.reached("g1");
  ctx.gate.open("g1");
  await waitForTruthy(async () => (await ctx.active()).open.waitPhase === 1, "the process waits");
  await ctx.send(text);
  await ctx.gate.reached("g2");
}
/** The process with the command in the background ends, or what waits for the limit is called off. */
async function over(ctx) { await ctx.ask("POST", "/stop", {}); await ctx.ask("DELETE", "/auto-continue"); await ctx.quiet(); }
test("a crash in the turn behind one that stands at the usage limit: both are given again", () => withChat(async (ctx) => {
  await limitedThen(ctx, "LATER-ONE");
  assert.deepEqual([ctx.row(), JSON.parse(ctx.query("SELECT limited FROM active_runs")[0].limited).prompt], ["LATER-ONE", "FIRST-TASK BACKGROUND LIMITED"]);
  fs.writeFileSync(`${ctx.root}/reset`, "");
  await ctx.crash();
  ctx.gate.open("g3");
  await waitForTruthy(() => ctx.turns().length === 3, "the restart gives them");
  assert.equal(ctx.turns()[2], "FIRST-TASK+LATER-ONE");
  await over(ctx);
}));
test("… and once the later one is answered, a crash gives the first alone", () => withChat(async (ctx) => {
  await limitedThen(ctx, "LATER-ONE");
  ctx.gate.open("g2");
  await waitForTruthy(() => ctx.row() === "FIRST-TASK BACKGROUND LIMITED", "the row names it again");
  assert.equal(ctx.query("SELECT limited FROM active_runs")[0].limited, "");
  await ctx.crash();
  ctx.gate.open("g3");
  await waitForTruthy(() => ctx.turns().length === 3, "the restart gives it");
  assert.equal(ctx.turns()[2], "FIRST-TASK");
  assert.equal(count(ctx.rows("assistant"), "ANSWER-2"), 1);
  await over(ctx);
}));
test("… and when the process answers the later one and dies in the next, that one and the first wait for the limit", () => withChat(async (ctx) => {
  await limitedThen(ctx, "LATER-ONE");
  await ctx.notice("THIRD-ONE DIES");
  ctx.openAll();
  const [waits] = await waitForTruthy(() => { const r = ctx.query("SELECT prompt FROM pending_resumes"); return r.length ? r : null; }, "they wait");
  assert.match(waits.prompt, /FIRST-TASK[^]*THIRD-ONE/);
  assert.doesNotMatch(waits.prompt, /LATER-ONE/);
  await over(ctx);
}));
