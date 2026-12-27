// A database that does not take what was to be written down for a message (a full disk, a lock held too long) has a known end everywhere: whoever sent it
// hears of it, or it stays where it was and is tried again until the database takes it. Nothing is lost, nothing stands still, and the server lives on
// (runs/state.js changeRunInputs, runs/auto-continue.js drainAgain). Real server, faked providers (chat-tree-harness.mjs).
//
// SABOTAGE (each seen red):
//   · drainAgain without effect, or not called by takeNextRunInput, for handOver's `null` or by controlNow: the message waits for ever
//   · active-turn.js handOver without `|| written`, or that throws behind it: the message is told as waiting, and nobody has it
//   · do-run.js injectWakeup without armWakeup(againMs()): the wakeup of the CLI is lost
//   · controlNow that puts nothing back: the strip is empty although the message waits · startFollowUpRun without `inIt`: the server ends
//   · state.js changeRunInputs that keeps its error to itself: a report counts as told although only the memory has it · without onRollback: twice
//   · store/db.js afterCommit that runs at once: a client hears that a card is answered which is still open
//   · wakeup.js fire without setting it again · queue.js deliverUserPrompt that does not ask followUpStarts: two processes in one chat
//   · queue.js nextFromTheQueue without owedTurn: a queue somebody drains overwrites the row of a turn nobody has answered
//   · queue.js giveAgain that keeps its error to itself: whoever ends the turn takes its row for cleared (turn-refused.test.js has the whole way)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handOver } from "../electron/server/runs/active-turn.js";
import { drainQueue, startFollowUpRun } from "../electron/server/runs/auto-continue.js";
import { controlNow, deliverUserPrompt, enqueueRunInput, giveAgain, publicPendingInputs, takeNextRunInput } from "../electron/server/runs/queue.js";
import { runWaiting, running } from "../electron/server/runs/state.js";
import { setWakeup, wakeupNow, wakeupOf } from "../electron/server/runs/wakeup.js";
import * as store from "../electron/server/store.js";
import { fakeClaude, json, waitForTruthy as until, withAgentsServer } from "./agent-harness.mjs";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { openStream } from "./server-harness.mjs";

process.env.CBASE_AGAIN_MS = "50";
Object.assign(process.env, { CBASE_WAKEUP_ROUND_MS: "100", CBASE_WAKEUP_SELF_DELAY_MS: "50" }); // the CLI rounds its wakeup up to the minute
const NO = "NOT-WRITTEN";
const COLUMN = { active_runs: "prompt", run_inputs: "json", messages: "text" };
/** `refuse(table)`: from now on it takes no row with this word; `asked()`: once it has refused one. */
const withDatabase = (fn, { on = withProviders, ...opts } = {}) => on(async (ctx) => {
  const db = new DatabaseSync(path.join(ctx.dataRoot, "data", "automater.db"), { timeout: 60_000 });
  const relent = () => { for (const t of Object.keys(COLUMN)) for (const w of ["insert", "update"]) db.exec(`DROP TRIGGER IF EXISTS refused_${t}_${w}`); };
  try {
    await fn({
      waitForTruthy: until, ...ctx, relent,
      refuse: (...tables) => { for (const t of tables) for (const w of ["insert", "update"]) db.exec(`CREATE TRIGGER refused_${t}_${w} BEFORE ${w} ON ${t} WHEN NEW.${COLUMN[t]} LIKE '%${NO}%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`); },
      queued: (chatId) => db.prepare("SELECT json FROM run_inputs WHERE chat_id = ? ORDER BY seq").all(chatId).map((r) => JSON.parse(r.json).display),
      rows: (chatId, role) => db.prepare("SELECT text FROM messages WHERE chat_id = ? AND role = ?").all(chatId, role).map((r) => r.text),
      send: (chatId, text) => ctx.call("POST", `/api/chats/${chatId}/message`, { text }),
    });
  } finally { relent(); db.close(); }
}, opts);
const count = (list, word = NO) => list.filter((x) => x.includes(word)).length;
/** What the server says on its error channel while `fn` runs. */
async function errorsDuring(fn) {
  const real = console.error, said = [];
  console.error = (...a) => { said.push(a.join(" ")); };
  try { await fn(said); } finally { console.error = real; }
}
const entry = (text, cause = "user") => ({ id: crypto.randomUUID(), prompt: text, display: text, attachments: [], cause, causeSpecified: cause, silent: false });

for (const provider of PROVIDERS) {
  test(`${provider}: at the end of a turn the next message cannot be written down: it goes out as soon as it can`, () => withDatabase(async ({ chatAt, gate, send, refuse, relent, queued, rows, turns, waitForTruthy, waitForQuiet }) => {
    const chat = await chatAt(provider);
    await send(chat.id, plan([["gate", "g"], ["say", "first"]]));
    await gate.reached("g");
    await send(chat.id, `${plan([["say", "ok"]])} ${NO}`);
    refuse("active_runs");
    await errorsDuring(async (said) => {
      gate.open("g");
      await waitForTruthy(() => said.filter((l) => l.includes("the disk is full")).length > 2, "it is tried again");
    });
    assert.deepEqual([count(queued(chat.id)), count(rows(chat.id, "user"))], [1, 0]);
    relent();
    await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it goes out");
    await waitForQuiet();
    assert.deepEqual([queued(chat.id).length, count(rows(chat.id, "user"))], [0, 1]);
  }));
}

test("a steer that cannot be written down: the message is shown as waiting again, and goes out as soon as it can", () => withDatabase(async ({ base, chatAt, gate, call, send, refuse, relent, rows, turns, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  const s = await openStream(`${base}/api/chats/${chat.id}/stream`);
  await send(chat.id, plan([["gate", "g"], ["say", "first"]]));
  await gate.reached("g");
  await send(chat.id, `${plan([["say", "ok"]])} ${NO}`);
  refuse("active_runs");
  assert.equal((await call("POST", `/api/chats/${chat.id}/control`, {})).status, 500, "whoever pressed it hears of it");
  assert.equal(publicPendingInputs(chat.id).length, 1);
  await waitForTruthy(() => s.events.filter((e) => e.subtype === "message_queue").at(-1)?.queued.length === 1, "the strip shows it");
  relent();
  await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it goes out");
  await waitForQuiet();
  assert.equal(count(rows(chat.id, "user")), 1);
  await s.close?.();
}));

test("a message for a process that stays open for a command in the background cannot be written down: the same process gets it as soon as it can", () => withDatabase(async ({ chatAt, gate, send, refuse, relent, rows, turns, call, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await send(chat.id, plan([["background", "b1"], ["say", "it runs"]]));
  await waitForTruthy(() => runWaiting.has(chat.id), "the process waits");
  refuse("active_runs");
  await errorsDuring(async (said) => {
    const r = await send(chat.id, `${plan([["say", "ok"]])} ${NO}`);
    assert.equal(r.body.queued, true);
    await waitForTruthy(() => said.filter((l) => l.includes("the disk is full")).length > 1, "refused, and tried again");
  });
  relent();
  await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it has it");
  assert.equal(turns()[1].pid, turns()[0].pid);
  await waitForTruthy(() => runWaiting.has(chat.id), "answered");
  assert.equal(count(rows(chat.id, "user")), 1);
  await call("POST", `/api/chats/${chat.id}/stop`, {});
  await waitForQuiet();
}));

test("the wakeup Claude sets itself cannot be written down: it comes as soon as it can", () => withDatabase(async ({ base, chat, root, refuse, relent, waitForTruthy }) => {
  const turns = () => fs.readFileSync(path.join(root, "turns.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  refuse("active_runs");
  await errorsDuring(async (said) => {
    await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "Look later" }) });
    await waitForTruthy(() => said.filter((l) => l.includes("the disk is full")).length > 2, "refused, and tried again");
  });
  assert.equal(turns().length, 1);
  relent();
  await waitForTruthy(() => turns().length === 2, "it comes");
  assert.match(turns()[1], new RegExp(NO));
  await waitForTruthy(() => !running.has(chat.id), "the end");
}, { on: withAgentsServer, claude: fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify(text) + "\\n");
  say({ type: "system", subtype: "init", session_id: "s-1" });
  if (turn === 1) say({ type: "assistant", session_id: "s-1", message: { content: [{ type: "tool_use", name: "ScheduleWakeup", id: "toolu_wake", input: { delaySeconds: 1, prompt: "${NO}" } }] } });
  say({ type: "assistant", message: { content: [{ type: "text", text: "done" }] } });
  finished();
  say({ type: "result", result: "done", session_id: "s-1" });
` }) }));

test("whatever goes wrong in the tick in which a queued message becomes a turn, the server lives, and the message waits again", () => withDatabase(async ({ chatAt, waitForTruthy }) => {
  const chat = await chatAt("claude");
  let again = false;
  await errorsDuring(async () => {
    startFollowUpRun(chat.id, { get cause() { throw new Error("on purpose"); }, waitsAgain() { again = true; } });
    await waitForTruthy(() => again, "it waits again");
  });
}));

test("two steers, the second while the first waits for the turn to end: the table has both until each has its turn", () => withDatabase(async ({ chatAt, gate, send, queued, rows, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await send(chat.id, plan([["gate", "g"], ["say", "first"]]));
  await gate.reached("g");
  await send(chat.id, "MESSAGE-A");
  const one = controlNow(store.getChat(chat.id));
  deliverUserPrompt(store.getChat(chat.id), { prompt: "MESSAGE-B", display: "MESSAGE-B", cause: "user" });
  const two = controlNow(store.getChat(chat.id));
  assert.deepEqual(queued(chat.id), ["MESSAGE-A", "MESSAGE-B"]);
  await Promise.all([one, two]);
  await waitForQuiet();
  assert.deepEqual([queued(chat.id).length, count(rows(chat.id, "user"), "MESSAGE-A"), count(rows(chat.id, "user"), "MESSAGE-B")], [0, 1, 1]);
}));

test("behind the answer that ends a workflow the next message cannot be written down: the server lives, and it goes out later", () => withDatabase(async ({ ws, chatAt, refuse, relent, turns, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: chat.id, workflowId: "wf", workflowName: "Review", workspaceId: ws.id });
  store.updateWorkflowRun(chat.id, { status: "waiting", question: "Approve?" });
  enqueueRunInput(chat.id, entry("yes"));
  enqueueRunInput(chat.id, entry(NO, "agent"));
  refuse("active_runs");
  await errorsDuring(async (said) => {
    drainQueue(chat.id);
    await waitForTruthy(() => said.filter((l) => l.includes("the disk is full")).length > 1, "refused, and tried again");
  });
  relent();
  await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it goes out");
  await waitForQuiet();
}));

test("a card whose answer cannot be written down: nobody is told that it is answered", () => withDatabase(async ({ base, chatAt, call, send, refuse, relent, rows, waitForQuiet, waitForTruthy }) => {
  const chat = await chatAt("claude");
  await send(chat.id, plan([["tool", "cbase_ask", { questions: [{ header: "Color", question: "Which color?", options: [{ label: NO }, { label: "Blue" }] }] }], ["say", "asked"]]));
  await waitForQuiet();
  const s = await openStream(`${base}/api/chats/${chat.id}/stream`);
  const [card] = rows(chat.id, "ask").map((t) => JSON.parse(t));
  const answer = () => call("POST", `/api/chats/${chat.id}/ask-answer`, { requestId: card.requestId, answers: [{ selected: [NO] }] });
  refuse("active_runs");
  assert.equal((await answer()).status, 500);
  relent();
  assert.equal((await answer()).status, 202);
  await waitForTruthy(() => s.events.some((e) => e.subtype === "ask_resolved"), "now they are");
  await waitForQuiet();
  assert.equal(s.events.filter((e) => e.subtype === "ask_resolved").length, 1);
  await s.close?.();
}));

test("a wakeup whose message cannot be written down stays set, and comes later", () => withDatabase(async ({ chatAt, refuse, relent, turns, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  setWakeup(chat.id, { delaySeconds: 3600, prompt: `${plan([["say", "ok"]])} ${NO}` });
  refuse("active_runs");
  await errorsDuring(() => assert.equal(wakeupNow(chat.id), false));
  assert.ok(wakeupOf(chat.id));
  relent();
  await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it comes");
  await waitForQuiet();
  assert.equal(wakeupOf(chat.id), null);
}));

test("only the table of the queue refuses: the report of a child to a busy parent does not count as told", () => withDatabase(async ({ chatAt, gate, kid, refuse, relent, queued, reports, send, waitForTruthy, waitForQuiet }) => {
  const parent = await chatAt("codex"); // takes nothing into the middle of a turn
  await send(parent.id, plan([["gate", "p"], ["say", "noted"]]));
  await gate.reached("p");
  refuse("run_inputs");
  let child;
  await errorsDuring(async (said) => {
    child = await kid(parent.id, "Child", [["report", "done", `${NO} found`, []], ["say", "over"]]);
    await waitForTruthy(() => said.some((l) => l.includes("the disk is full")), "refused");
  });
  assert.deepEqual([queued(parent.id).length, publicPendingInputs(parent.id).length, store.openReports(child.id).length], [0, 0, 1]);
  relent();
  gate.open("p");
  const { settleSoon } = await import("../electron/server/chats/child-reports.js");
  settleSoon();
  await waitForTruthy(async () => (await reports(parent.id)).length === 1, "it is told");
  await waitForQuiet();
  assert.equal(store.openReports(child.id).length, 0);
}));

test("a message in the very tick in which the queue is drained waits for that turn", () => withDatabase(async ({ chatAt, gate, turns, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  enqueueRunInput(chat.id, entry(`${plan([["gate", "one"], ["say", "1"]])} WORD-QUEUED`));
  drainQueue(chat.id);
  const r = deliverUserPrompt(store.getChat(chat.id), { prompt: `${plan([["say", "2"]])} WORD-NEW`, display: "WORD-NEW", cause: "user" });
  assert.equal(r.queued, true);
  await gate.reached("one");
  assert.equal(turns().length, 1);
  gate.open("one");
  await waitForTruthy(() => turns().length === 2, "the second");
  await waitForQuiet();
  assert.deepEqual(turns().map((t) => /WORD-\w+/.exec(t.text)[0]), ["WORD-QUEUED", "WORD-NEW"]);
}));

test("what a process never took up cannot go back into the queue: whoever ends its turn is told, and nothing has changed", () => withDatabase(async ({ chatAt, refuse, relent, turns, queued, waitForTruthy, waitForQuiet }) => {
  const chat = await chatAt("claude");
  refuse("run_inputs");
  store.setActiveRun(chat.id, { prompt: NO });
  const end = () => giveAgain(chat.id, [entry(NO, "agent")], () => store.clearActiveRun(chat.id));
  assert.throws(end, /the disk is full/);
  assert.deepEqual([queued(chat.id).length, publicPendingInputs(chat.id).length, store.getActiveRun(chat.id).prompt], [0, 0, NO]);
  relent();
  end();
  drainQueue(chat.id);
  await waitForTruthy(() => count(turns().map((t) => t.text)) > 0, "it goes out");
  await waitForQuiet();
}));

test("written down, a message counts as handed over whatever its process does then; before that it does not", () => withDatabase(async ({ chatAt }) => {
  const chat = await chatAt("claude");
  const give = async (child) => { let r; await errorsDuring(() => { r = handOver(chat.id, { cbaseInject: child }, "text", { begins: { prompt: "text" } }); }); return r; };
  assert.equal(await give((_, { first }) => { first({}); return false; }), true, "its input is closed");
  assert.equal(await give((_, { first }) => { first({}); throw new Error("on purpose"); }), true);
  assert.equal(await give(() => { throw new Error("on purpose"); }), null, "whoever asked tries again");
  assert.equal(await give(() => false), false);
}));

test("a turn that is still owed: nobody takes the next message from the queue before it, whoever asks", () => withDatabase(async ({ chatAt, queued }) => {
  const chat = await chatAt("claude");
  store.setActiveRun(chat.id, { prompt: "OWED" });
  enqueueRunInput(chat.id, entry("ONE"));
  assert.deepEqual([takeNextRunInput(chat.id), drainQueue(chat.id), queued(chat.id), store.getActiveRun(chat.id).prompt], [null, false, ["ONE"], "OWED"]);
  store.clearActiveRun(chat.id);
  assert.match(takeNextRunInput(chat.id).prompt, /ONE/);
  store.clearActiveRun(chat.id);
}));

test("a transaction that is taken back takes the queue in memory back too", () => withDatabase(async ({ chatAt, queued }) => {
  const chat = await chatAt("claude");
  assert.throws(() => store.inOneTransaction(() => { enqueueRunInput(chat.id, entry("ONE")); throw new Error("after it"); }), /after it/);
  assert.deepEqual([queued(chat.id).length, publicPendingInputs(chat.id).length], [0, 0]);
}));
