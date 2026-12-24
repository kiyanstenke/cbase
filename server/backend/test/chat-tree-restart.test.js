// A tree of chats across a restart (chats/child-reports.js): what the parent waits for survives the server, and nothing comes twice.
//
//   (1) a crash in the middle of a child's turn: the turn is repeated, its report arrives once; the silent sibling comes with the net,
//       once
//   (2) a child that rests and owes when the server starts: the net waits for the restart pass, then fires exactly once; the report of a
//       turn nobody repeats is delivered by that pass
//
// Counter-tests (sabotage ⇒ red):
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
import { withTree } from "./chat-tree-harness.mjs";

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
    assert.ok(got[0].text.includes("LEFT-BEHIND") && got[0].text.includes(T("No report: it has stopped working.")), got[0].text);
    reportsRestartGrace();
    await settled();
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, before + 1, "never again");
  });
});
