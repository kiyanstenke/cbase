// What a chat still knows after the event is gone, at every provider (chat-tree-harness.mjs, the fakes of Claude, Codex and OpenRouter):
//   (1) a turn that failed leaves its reason in the history: the event `run_error` reached only the clients that had the chat open, and after
//       a reload the question stood there without an answer and without a reason. The event names the row, the row is not sent a second time,
//       the next turn's model does not read it; a turn the person stopped leaves none
//   (2) the same for a preparation that throws
//   (3) a queued message that is taken back comes with what was written and its attachments; the queue's `text` may be only their names
// Counter-tests: runs/do-run.js without `rowOfFailure` in the end of a turn ⇒ (1), in the catch of `startRun` ⇒ (2) · store.addMessage
// instead of addUnreportedRow ⇒ (1) "sent twice" · runs/routes.js: the DELETE answers only the queue ⇒ (3).
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { startRun } from "../electron/server/runs/do-run.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

/** The events of a chat from "connected" on. */
async function listen(base, chatId) {
  const stop = new AbortController(), events = [];
  const res = await fetch(`${base}/api/chats/${chatId}/stream`, { signal: stop.signal });
  (async () => {
    let buffer = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      for (let i; (i = buffer.indexOf("\n\n")) >= 0; buffer = buffer.slice(i + 2)) {
        const line = buffer.slice(0, i).split("\n").find((x) => x.startsWith("data: "));
        if (line) events.push(JSON.parse(line.slice(6)));
      }
    }
  })().catch(() => { /* closed by the test */ });
  return { events, close: () => stop.abort() };
}
const hints = (id) => store.listMessages(id).filter((r) => r.role === "hint");
const errorsOf = (s) => s.events.filter((e) => e.subtype === "run_error");

for (const p of PROVIDERS) test(`(1) ${p}: a failed turn leaves its reason in the history`, async () => {
  await withProviders(async ({ base, chatAt, call, turns, gate, waitForIdle, waitForTruthy }) => {
    const c = await chatAt(p);
    const s = await listen(base, c.id);
    try {
      await waitForTruthy(() => s.events.some((e) => e.subtype === "connected"), "the stream");
      await call("POST", `/api/chats/${c.id}/message`, { text: `FIRST ${plan([["fail", "the account was refused"]])}` });
      await waitForTruthy(() => errorsOf(s).length === 1, "the event");
      await waitForIdle();
      const log = (await call("GET", `/api/chats/${c.id}/log`)).body;
      const row = log.at(-1);
      assert.equal(row.role, "hint", "a reload shows the question and nothing below it");
      assert.match(row.text, /exit|Exit/);
      assert.match(row.text, /the account was refused/);
      assert.equal(errorsOf(s)[0].rowId, row.id, "the event names the row");
      assert.ok(!s.events.some((e) => e.type === "row" && e.row?.id === row.id), "sent twice");

      await call("POST", `/api/chats/${c.id}/message`, { text: `SECOND ${plan([["gate", "g1"], ["say", "never"]])}` });
      await gate.reached("g1");
      const last = turns().filter((x) => !x.sub).at(-1);
      assert.match(last.text, /SECOND/);
      assert.ok(!last.sees.includes(row.text), "the reason is for the person, not for the model");
      await call("POST", `/api/chats/${c.id}/stop`, {});
      await waitForIdle();
      assert.equal(hints(c.id).length, 1, "a turn the person stopped has not failed");
    } finally { s.close(); }
  });
});

test("(2) a preparation that throws leaves its reason too", async () => {
  await withProviders(async ({ base, chatAt, waitForTruthy }) => {
    const c = await chatAt("claude");
    const s = await listen(base, c.id);
    try {
      await waitForTruthy(() => s.events.some((e) => e.subtype === "connected"), "the stream");
      await startRun(store.getChat(c.id), "go", { get inputs() { throw new Error("the folder\nis gone"); } });
      await waitForTruthy(() => errorsOf(s).length === 1, "the event");
      assert.match(hints(c.id).at(-1)?.text ?? "", /the folder is gone/);
      assert.equal(errorsOf(s)[0].rowId, hints(c.id).at(-1).id);
    } finally { s.close(); }
  });
});

test("(3) a queued message that is taken back comes with its text and its attachments", async () => {
  await withProviders(async ({ base, chatAt, call, gate, waitForIdle }) => {
    const c = await chatAt("claude");
    await call("POST", `/api/chats/${c.id}/message`, { text: `BUSY ${plan([["gate", "g1"], ["say", "done"]])}` });
    await gate.reached("g1");
    const file = await (await fetch(`${base}/api/chats/${c.id}/attachments?name=shot.png`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: "x" })).json();
    for (const text of ["", "look at this"]) {
      const { entryId, queue } = (await call("POST", `/api/chats/${c.id}/message`, { text, attachments: [file] })).body;
      assert.equal(queue.at(-1).text, text || "shot.png", "the queue shows a row for it");
      const back = await call("DELETE", `/api/chats/${c.id}/message/queue/${entryId}`);
      assert.equal(back.status, 200);
      assert.equal(back.body.text, text, "the names of the files are not what was written");
      assert.deepEqual(back.body.attachments.map((a) => [a.name, a.file]), [["shot.png", file.file]]);
      assert.deepEqual(back.body.queue, []);
    }
    gate.open("g1");
    await waitForIdle();
  });
});
