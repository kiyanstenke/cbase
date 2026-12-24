// A tree of chats across a restart (chats/child-reports.js): what the parent waits for survives the server, and nothing comes twice.
//
//   (1) a crash in the middle of a child's turn: the turn is repeated, its report arrives once; the silent sibling comes with the net,
//       once
//   (2) a child that rests and owes when the server starts: the net waits for the restart pass, then fires exactly once; the report of a
//       turn nobody repeats is delivered by that pass
//   (3) a turn the restart no longer repeats: the parent hears that it failed
//   (4) the update that brings these tables: children at work then owe a result, the others do not; only the first time
//
// Counter-tests (sabotage ⇒ red):
//   child-reports.js runEnded: `abandoned` not asked                                                    => (3)
//   chat-family.js initChatFamilySchema: nothing owed at the first creation / the condition on `first` dropped => (4)
//   child-reports.js turnEvents: a turn that follows nothing closes the reports of the one before      => (1) (the report twice)
//   child-reports.js reportsAtServerStart: netWaits stays empty                                         => (2)
//   server.js: reportsRestartGrace not called                                                           => (1)
//   child-reports.js reportsRestartGrace: chatsWithOpenReports not closed                               => (2)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { reportsRestartGrace, settleSoon } from "../electron/server/chats/child-reports.js";
import { T } from "../electron/server/i18n.js";
import { db } from "../electron/server/store/db.js";
import { initChatFamilySchema } from "../electron/server/store/chat-family.js";
import { resumeInterruptedWork } from "../electron/server/runs/resume.js";
import { plan, withTree } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });

test("(1) a crash in the middle of a child's turn: every report arrives once", async () => {
  await withTree(async ({ chat, kid, reports, gate, crash, waitForTruthy, waitForQuiet, call }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["gate", "a"], ["say", "a"]]);
    const b = await kid(chat.id, "Bert", [["say", "ANSWER-B"]]);
    await gate.reached("a");
    await waitForTruthy(async () => (await call("GET", `/api/chats/${chat.id}/tree`)).body.members.find((m) => m.id === b.id).state === "idle", "Bert rests");
    assert.deepEqual(await reports(chat.id), []);
    await crash();
    gate.open("a");
    await waitForTruthy(async () => (await reports(chat.id)).length > 0, "the reports");
    await waitForQuiet();
    const got = await reports(chat.id);
    const all = got.map((m) => m.text).join("\n");
    assert.equal(all.split("RESULT-A").length - 1, 1, `Anna's result once: ${all}`);
    assert.equal(all.split("ANSWER-B").length - 1, 1, `Bert's silence once: ${all}`);
    assert.ok(got.length <= 2);
    assert.ok(all.includes(a.id) || got.some((m) => m.address === `chat:${a.id}`));
  }, { childProcess: true });
});

test("(2) the net waits for the restart pass and then fires once", async () => {
  await withTree(async ({ chat, kid, reports, restart, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "OLD"], ["say", "ANSWER-A"]]);
    const b = await kid(chat.id, "Bert", [["report", "done", "OLD"], ["say", "b"]], { wake: "all" });
    await waitForQuiet();
    const before = (await reports(chat.id)).length;
    // The state a server leaves that died between two steps: Anna rests and owes, Bert's last report belongs to a turn nobody repeats.
    store.setOwes(a.id);
    store.addReport(b.id, { state: "done", text: "LEFT-BEHIND" });
    await restart();
    await settled();
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, before, "before the restart pass nothing is concluded from silence");
    reportsRestartGrace();
    await settled();
    await waitForQuiet();
    const got = (await reports(chat.id)).slice(before);
    assert.equal(got.length, 1, "one message");
    assert.ok(got[0].text.includes("LEFT-BEHIND") && got[0].text.includes(T("It has stopped working.")), got[0].text);
    reportsRestartGrace();
    await settled();
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, before + 1, "never again");
  });
});

test("(3) a turn the restart gives up is an error for the parent", async () => {
  await withTree(async ({ chat, kid, reports, waitForQuiet, waitForTruthy, owes }) => {
    const a = await kid(chat.id, "Anna", [["say", "a"]], { wake: "never" });
    await waitForQuiet();
    store.setWakeMode(a.id, "each");
    store.setOwes(a.id);
    store.setActiveRun(a.id, { kind: "chat", prompt: plan([["say", "AGAIN"]]), startedAt: Date.now() });
    for (let i = 0; i < 20; i++) store.bumpActiveRunAttempts(a.id);
    resumeInterruptedWork();
    const [r] = await waitForTruthy(async () => { const x = await reports(chat.id); return x.length ? x : null; }, "the error");
    assert.deepEqual([r.state, r.text], ["error", T("The turn was interrupted by a restart and could not be resumed.")]);
    assert.equal(owes(a.id), false);
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 1);
  });
});

test("(4) the update: a child at work owes its parent a result", async () => {
  await withTree(async ({ chat, ws, kid, reports, gate, waitForQuiet, owes }) => {
    const running = await kid(chat.id, "Running", [["gate", "r"], ["say", "OLD-CHILD"]]);
    await gate.reached("r");
    const row = (n, extra = {}) => {
      const c = store.createChat({ id: `00000000-0000-4000-8000-00000000000${n}`, workspaceId: ws.id, title: `K${n}`, kind: "normal", provider: "claude", model: "", parentChatId: chat.id, createdAt: n, updatedAt: n });
      if (extra.queued) store.replaceRunInputs(c.id, [{ id: "e", prompt: "x", display: "x", cause: "user" }]);
      if (extra.parked) store.setPendingResume(c.id, { kind: extra.parked, prompt: "x", provider: "claude", dueAt: Date.now() + 9e6, resetsAt: Date.now() + 9e6 });
      if (extra.graph) store.createGraphStart({ id: "gs", chatId: chat.id, childChatId: c.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" });
      return c.id;
    };
    const parked = row(1, { parked: "run" }), verdict = row(2, { parked: "judge" }), queued = row(3, { queued: true }), idle = row(4), compact = row(5, { parked: "compact" }), graph = row(6, { queued: true, graph: true });
    // What 0.14 left on the disk: everything but these tables and their triggers.
    db.exec(`DROP TRIGGER chat_family_archived; DROP TRIGGER chat_family_detached; DROP TRIGGER chat_family_gone;
      DROP TABLE chat_family; DROP TABLE chat_reports; DROP TABLE chat_trees;`);
    initChatFamilySchema();
    assert.deepEqual([running.id, parked, verdict, queued, idle, compact, graph, chat.id].map(owes), [true, true, true, true, false, false, false, false]);
    for (const id of [parked, verdict, queued]) store.clearOwes(id);
    initChatFamilySchema();
    assert.deepEqual([running.id, parked, verdict, queued].map(owes), [true, false, false, false], "only the first time");
    for (const id of [parked, verdict, queued, idle, compact, graph]) store.deleteChat(id);
    gate.open("r");
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    assert.match((await reports(chat.id))[0]?.text || "", /OLD-CHILD/, "its silent end is heard");
  });
});
