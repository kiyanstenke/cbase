// Reading a chat's history: only what is needed. A long chat is tens of megabytes, SQLite reads on the event loop of all users, and
// the open question card is asked for at the end of every turn, by the bell and by every agent message.
//
// Promises this test holds:
//   (1) The short reads give what the whole history gives: the open card, the boundary, the loop engine's look-back, counts, pages.
//   (2) They go through the index over (chat, role) and never through all rows of the chat.
//   (3) Nobody new reads the whole history: the callers of `listMessages` are listed here with their reason.
//
// Counter-tests (one sabotage each turns red): `lookBackStart` returns the boundary alone => (1) red; the index removed from store/db.js =>
// (2) red; `openAskOf` over `listMessages` again => (3) red.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as store from "../electron/server/store.js";
import { openAskOf } from "../electron/server/runs/ask.js";
import { historyBoundary, lookBackStart } from "../electron/server/runs/history-boundary.js";
import { cardsHistory } from "../electron/server/runs/question-history.js";
import { buildTranscript } from "../electron/server/providers/transcript.js";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "../electron/server");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-history-"));
store.initStore(dir);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// A fixed sequence instead of Math.random: a red run can be repeated.
let seed = 20261224;
const upTo = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
let card = 0;
const ROWS = [
  () => ["user", `question ${upTo(99)}`], () => ["user", "<task-notification><task-id>t</task-id>"], () => ["assistant", `answer ${upTo(99)}`],
  () => ["tool", JSON.stringify({ id: `t${upTo(5)}`, name: "Read", input: {} })], () => ["tool_result", JSON.stringify({ id: `t${upTo(5)}`, content: "x" })],
  () => ["meta", JSON.stringify({ cost: 1 })], () => ["meta", JSON.stringify({ compacted: true, summary: "s" })], () => ["clear", "{}"],
  () => ["input", `input ${upTo(99)}`],
  () => ["ask", JSON.stringify({ requestId: `r${card += 1}`, questions: [{ question: "Which?" }] })],
  () => ["ask_answer", JSON.stringify({ requestId: `r${card}`, answers: upTo(2) ? ["a"] : [] })],
];

test("the short reads give what the whole history gives", () => {
  let open = 0, beforeBoundary = 0;
  for (let round = 0; round < 150; round += 1) {
    const { id } = store.createChat({ id: `c${round}`, workspaceId: "w", createdAt: 1, updatedAt: 1 });
    for (let n = upTo(24); n > 0; n -= 1) { const [role, text] = ROWS[upTo(ROWS.length)](); store.addMessage(id, role, text, 1_000 + upTo(50)); }
    const all = store.listMessages(id), withInputs = store.listMessagesWithInputs(id);

    assert.deepEqual(openAskOf(id), cardsHistory(all, { workflowOpen: false }).open);
    if (openAskOf(id)) open += 1;
    const boundary = all.findLast((r) => r.role === "clear" || (r.role === "meta" && JSON.parse(r.text).compacted)) ?? null;
    assert.deepEqual(historyBoundary(id), boundary);
    if (lookBackStart(id) < (boundary?.id ?? 0)) beforeBoundary += 1;
    assert.deepEqual(buildTranscript(store.listMessagesWithInputs(id, lookBackStart(id))), buildTranscript(withInputs));

    const roles = ["user", "tool"], some = all.filter((r) => roles.includes(r.role));
    assert.equal(store.countMessages(id, roles), some.length);
    assert.deepEqual(store.messagePart(id, roles, 2, 3), some.slice(2, 5));
    assert.deepEqual(store.newestMessage(id, roles), some.at(-1) ?? null);
    assert.deepEqual(store.messagesOf(id, roles, { since: 1_010, until: 1_040, after: some[1]?.id }),
      some.filter((r) => r.ts >= 1_010 && r.ts < 1_040 && r.id > (some[1]?.id ?? 0)));
    assert.deepEqual(store.messagesSince(id, 1_020), { last: all.at(-1)?.ts ?? 0, rows: all.filter((r) => r.ts >= 1_020).length });
  }
  assert.ok(open > 10 && beforeBoundary > 10, `the histories cover the cases (open ${open}, card before a boundary ${beforeBoundary})`);
});

test("rows of a role are found through the index over chat and role", () => {
  const db = new DatabaseSync(path.join(dir, "automater.db"), { readOnly: true });
  try {
    for (const sql of ["SELECT MAX(id) FROM messages WHERE chat_id = ? AND role = ? AND id < 9", "SELECT text FROM messages WHERE chat_id = ? AND role IN (?) AND id > 3 ORDER BY id"]) {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("c", "ask").map((r) => r.detail).join("; ");
      assert.match(plan, /idx_messages_chat_role/, plan);
    }
  } finally { db.close(); }
});

test("only these read a whole history", () => {
  const MAY = {
    "chats/routes.js": "the log without a window, for clients older than the window",
    "runs/after-compaction.js": "once per compaction: task list and skills may stand anywhere",
  };
  const found = fs.readdirSync(SERVER, { recursive: true }).map(String).filter((f) => f.endsWith(".js") && !f.startsWith("store/"))
    .filter((f) => /\blistMessages\(/.test(fs.readFileSync(path.join(SERVER, f), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "")));
  assert.deepEqual(found.sort(), Object.keys(MAY).sort(), "read only the rows needed (store/chats.js messagesOf, newestMessage, countMessages)");
});
