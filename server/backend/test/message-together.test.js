// What stands for a message is written in one commit: its turn, its history row, the queue without it, and what the one who sent it marks because of it
// (runs/queue.js, runs/active-turn.js turnComes). Shown by a database that refuses the row of the turn: then nothing of the rest stands either, so a
// server that dies at any point in between leaves both or neither. Real server, faked providers (chat-tree-harness.mjs).
//
// SABOTAGE (each seen red):
//   · queue.js deliverUserPrompt or controlNow without their transaction · controlNow without `aside` (runs/state.js changeRunInputs)
//   · `together` called before the message instead of in its commit: runs/routes.js (the card), chats/wake.js (the report)
//   · wakeup.js that writes its file before the delivery
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { controlNow } from "../electron/server/runs/queue.js";
import { setWakeup, setWakeupDelivery, wakeupNow } from "../electron/server/runs/wakeup.js";
import * as store from "../electron/server/store.js";
import { plan, withProviders } from "./chat-tree-harness.mjs";

const NO = "NOT-WRITTEN";
/** `refuse()`: from now on the database takes no turn with this word; `queued(chatId)`: what stands in the table of the queue. */
const withDatabase = (fn) => withProviders(async (ctx) => {
  const db = new DatabaseSync(path.join(ctx.dataRoot, "data", "automater.db"), { timeout: 60_000 });
  try {
    await fn({
      ...ctx,
      refuse: () => db.exec(`CREATE TRIGGER refused BEFORE INSERT ON active_runs WHEN NEW.prompt LIKE '%${NO}%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`),
      relent: () => db.exec("DROP TRIGGER refused"),
      queued: (chatId) => db.prepare("SELECT * FROM run_inputs WHERE chat_id = ?").all(chatId).filter((r) => JSON.stringify(r).includes(NO)).length,
      rows: (chatId, role) => db.prepare("SELECT text FROM messages WHERE chat_id = ? AND role = ?").all(chatId, role).map((r) => r.text),
      send: (chatId, text) => ctx.call("POST", `/api/chats/${chatId}/message`, { text }),
    });
  } finally { db.close(); }
});
const count = (list, word = NO) => list.filter((x) => x.includes(word)).length;

test("a message that begins a turn: without the turn no row in the history", () => withDatabase(async ({ chatAt, refuse, relent, rows, send, waitForQuiet }) => {
  const chat = await chatAt("claude");
  refuse();
  assert.ok((await send(chat.id, `${plan([["say", "ok"]])} ${NO}`)).status >= 400, "whoever sent it hears of it");
  assert.equal(count(rows(chat.id, "user")), 0);
  relent();
  assert.ok((await send(chat.id, `${plan([["say", "ok"]])} ${NO}`)).status < 300);
  await waitForQuiet();
  assert.equal(count(rows(chat.id, "user")), 1);
}));

test("steered messages stand in the table of the queue while the running turn ends, and until their turn is written", () => withDatabase(async ({ chatAt, gate, queued, refuse, relent, rows, send, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await send(chat.id, plan([["gate", "g"], ["say", "first"]]));
  await gate.reached("g");
  await send(chat.id, `${plan([["say", "ok"]])} ${NO}`);
  assert.equal(queued(chat.id), 1, "the instrument: it waits");
  refuse();
  const steered = controlNow(store.getChat(chat.id));
  assert.equal(queued(chat.id), 1, "while the turn ends");
  await assert.rejects(steered, /disk is full/);
  assert.deepEqual([queued(chat.id), count(rows(chat.id, "user"))], [1, 0], "not begun, so it waits");
  relent();
  await controlNow(store.getChat(chat.id));
  await waitForQuiet();
  assert.deepEqual([queued(chat.id), count(rows(chat.id, "user"))], [0, 1]);
}));

test("the answer to a card: without its turn the card stays open and can be answered again", () => withDatabase(async ({ call, chatAt, refuse, relent, rows, send, waitForQuiet }) => {
  const chat = await chatAt("claude");
  await send(chat.id, plan([["tool", "cbase_ask", { questions: [{ header: "Color", question: "Which color?", options: [{ label: NO }, { label: "Blue" }] }] }], ["say", "asked"]]));
  await waitForQuiet();
  const [card] = rows(chat.id, "ask").map((t) => JSON.parse(t));
  const answer = () => call("POST", `/api/chats/${chat.id}/ask-answer`, { requestId: card.requestId, answers: [{ selected: [NO] }] });
  refuse();
  assert.ok((await answer()).status >= 400);
  assert.equal(rows(chat.id, "ask_answer").length, 0);
  relent();
  assert.equal((await answer()).status, 202);
  await waitForQuiet();
  assert.deepEqual([rows(chat.id, "ask_answer").length, count(rows(chat.id, "user"))], [1, 1]);
}));

test("the report of a child: without the message to its parent it is not marked as told, and comes later", () => withDatabase(async ({ chatAt, kid, refuse, relent, reports, send, waitForQuiet }) => {
  const parent = await chatAt("claude");
  await send(parent.id, plan([["say", "noted"]]));
  await waitForQuiet();
  refuse();
  const child = await kid(parent.id, "Child", [["report", "done", `${NO} found`, []], ["say", "over"]]);
  await waitForQuiet();
  assert.equal((await reports(parent.id)).length, 0);
  assert.equal(store.openReports(child.id).length, 1, "nobody has it yet");
  relent();
  const { settleSoon } = await import("../electron/server/chats/child-reports.js");
  settleSoon();
  await waitForQuiet();
  assert.equal((await reports(parent.id)).length, 1);
  assert.equal(store.openReports(child.id).length, 0);
}));

test("a wakeup stands in its file until it is delivered", () => withDatabase(async ({ chatAt, dataRoot }) => {
  const chat = await chatAt("claude"), file = path.join(dataRoot, "data", "wakeup-open.json");
  const there = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")).length; } catch { return 0; } };
  let during = null;
  setWakeupDelivery(() => { during = there(); return { ok: true }; });
  setWakeup(chat.id, { delaySeconds: 3600, prompt: "look" });
  wakeupNow(chat.id);
  assert.deepEqual([during, there()], [1, 0]);
}));
