// How a child chat reports to the chat that started it, and when that chat wakes (chats/child-reports.js) — on the real server: the
// reports come out of the child's own run through the real MCP server, only the provider is faked (chat-tree-harness.mjs).
//
// The guards:
//   (1) the end of a turn alone tells the parent nothing while a sibling works; when all rest without a report the net wakes the parent
//       ONCE with the last answers, and never again
//   (2) a child that wrote the parent a message and ended its turn wakes it once, not twice
//   (3) the report comes at the turn's END, the last one of the turn counts, with state, references and the child's address; `working`
//       wakes nobody
//   (4) a failed turn: `error` with what was reported before; a turn followed at once by a queued one delivers before the next ends
//   (5) `all`: held until no `all` sibling owes, then ONE message with one line per child; blocked goes at once
//   (6) a stopped, archived, deleted or detached `all` sibling does not hold the others back
//   (7) `never`: neither a report nor the net wakes; the digest of the parent's next turn names it
//   (8) the net waits for a working grandchild
//   (9) what a person writes in a child makes it owe nothing; a message of the parent does, and only a report after it settles it
//   (10) two reports while the parent is busy become one message, read after its turn; nothing twice
//   (11) a parent in the middle of its turn is not told that "all" are done
//
// Counter-tests (sabotage ⇒ which test turned red):
//   child-reports.js settleParent: the `counted.every(rests)` condition dropped                       => (1), (8)
//   child-reports.js settleSoon: the parents in the order of the query                                 => (8)
//   child-reports.js deliver: an amended message without its sentence                                  => (10)
//   child-reports.js settleParent: owes of the silent ones not cleared                                 => (1) never comes to rest
//   child-reports.js settleParent: heardByMessage not asked                                            => (2)
//   child-reports.js reportFromChild: closeTurn at once instead of at the turn's end                   => (3)
//   child-reports.js closeTurn: the FIRST report of the turn (`reports[0]`)                            => (3)
//   report-states.js: "working" in WAKING                                                              => (3)
//   child-reports.js closeTurn: `error` ignored                                                        => (4)
//   server.js: runOver out of "beforeRunBroadcast"                                                    => (3), (4), (5), (6) stop
//   child-reports.js turnEvents: `follows` not closing the turn                                        => (4)
//   child-reports.js settleParent: `held` always false                                                 => (5)
//   child-reports.js settleParent: `held` for every state of an `all` child                            => (5)
//   child-reports.js closeTurn: a stop leaves the debt                                                 => (6) stop
//   chat-family.js: trigger chat_family_archived removed                                               => (6) archive
//   server.js: settleSoon in the archive observer removed                                              => (6) archive
//   server.js: settleSoon behind childWorktreeClosed removed                                           => (6) delete
//   chat-family.js: trigger chat_family_detached removed / routes.js PATCH: settleSoon removed         => (6) detach
//   child-reports.js closeTurn: wakeMode never not asked                                               => (7)
//   child-reports.js settleParent: `counted` with the never children                                   => (7)
//   child-reports.js turnEvents: a person's input sets owes                                            => (9)
//   target-chat.js: messageSent not called                                                             => (9)
//   child-reports.js closeTurn: `last.id > family.owedFrom` dropped                                    => (9)
//   child-reports.js deliver: amendReport not asked                                                    => (10)
//   child-reports.js settleParent: reportsDelivered not called                                         => (3), (10)
//   child-reports.js messageOf: no `state` handed over / the state word in front of the text          => (3), (4), (5)
//   child-reports.js inputOf: messageFrame instead of reportFrame                                      => (3)
//   child-reports.js messageOf: the lines without the state word                                       => (1), (5), (10)
//   child-reports.js settleParent: the parent's own turn not asked                                     => (11)
// No clock: every wait is for an event, a gate or a state. The suite's sweep would only hide a missing trigger, so it is far away here.
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { setTreeWakeNotice } from "../electron/server/chats/tree-notice.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { T } from "../electron/server/i18n.js";
import { plan, withTree } from "./chat-tree-harness.mjs";

// The settling runs on a microtask: after one turn of the event loop everything it does synchronously is done.
const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });

test("(1) a turn end alone is not reported; when all rest, the net wakes the parent once", async () => {
  await withTree(async ({ chat, kid, reports, gate, waitForTruthy, waitForQuiet, turns, owes }) => {
    const a = await kid(chat.id, "Anna", [["say", "ANSWER-A"]]);
    const b = await kid(chat.id, "Bert", [["gate", "b"], ["say", "ANSWER-B"]]);
    await gate.reached("b");
    await waitForTruthy(() => !running.has(a.id), "Anna's turn is over");
    await settled();
    assert.deepEqual(await reports(chat.id), [], "Anna's turn end is no report, and Bert still works");
    assert.equal(owes(a.id), true, "her result is still due");
    gate.open("b");
    const [message] = await waitForTruthy(async () => { const r = await reports(chat.id); return r.length ? r : null; }, "the net");
    await waitForQuiet();
    assert.equal(message.address, "", "several children: the addresses stand in the lines");
    const lines = message.text.split("\n");
    assert.equal(lines.length, 2, message.text);
    for (const [i, c, answer] of [[0, a, "ANSWER-A"], [1, b, "ANSWER-B"]]) {
      assert.ok(lines[i].includes(`(chat:${c.id}) — silent: `) && lines[i].includes(answer) && lines[i].includes(T("It has stopped working.")), lines[i]);
    }
    assert.deepEqual([owes(a.id), owes(b.id)], [false, false], "after the net nobody owes");
    await settled();
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 1, "once");
    assert.equal(turns().filter((t) => t.text.includes('kind="report"')).length, 1, "the parent ran one turn for it");
  });
});

test("(2) a message to the parent and a turn end wake it once", async () => {
  await withTree(async ({ chat, kid, messages, waitForQuiet, turns, owes }) => {
    const a = await kid(chat.id, "Anna", [["send", `chat:${chat.id}`, "HALFWAY-THERE"], ["say", "bye"]]);
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    const got = await messages(chat.id);
    assert.deepEqual(got.map((m) => [m.kind, m.text]), [["agent", "HALFWAY-THERE"]], "the message, and no net behind it");
    assert.equal(turns().filter((t) => t.text.includes("HALFWAY-THERE") && !t.text.includes("PLAN=")).length, 1, "one turn of the parent");
    assert.equal(owes(a.id), false, "the parent has heard from it");
  });
});

test("(3) the last report of a turn, at its end, with state, references and address", async () => {
  await withTree(async ({ chat, kid, reports, gate, waitForQuiet, calls, call, turns }) => {
    const a = await kid(chat.id, "Anna", [["report", "working", "FIRST"], ["report", "blocked", "SECOND"], ["report", "done", "THIRD", ["out/a.md", "chat:x"]], ["gate", "g"], ["say", "bye"]]);
    await gate.reached("g");
    assert.deepEqual(calls().map((c) => c.error), [false, false, false], JSON.stringify(calls()));
    await settled();
    assert.deepEqual(await reports(chat.id), [], "nothing in the middle of the turn");
    const now = (await call("GET", `/api/chats/${a.id}`)).body;
    assert.deepEqual([now.report.state, now.report.text, now.report.refs], ["done", "THIRD", ["out/a.md", "chat:x"]], "the chat object carries it already");
    gate.open("g");
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    const got = await reports(chat.id);
    assert.equal(got.length, 1, "one message");
    assert.equal(got[0].address, `chat:${a.id}`);
    assert.equal(got[0].from, "Anna");
    assert.equal(got[0].state, "done");
    assert.equal(got[0].text, `THIRD\n${T("References")}: out/a.md, chat:x`);
    const read = turns().find((t) => t.text.includes("THIRD") && !t.text.includes("PLAN=")).text;
    assert.match(read, /`state`[\s\S]*done, blocked, question[\s\S]*<cbase-message from="Anna" kind="report" address="chat:[^"]+" state="done">\nTHIRD/, "the agent is told what the attribute says");

    // `working` alone wakes nobody (here nothing is due any more: a person's turn).
    store.clearOwes(a.id);
    await call("POST", `/api/chats/${a.id}/message`, { text: plan([["report", "working", "STILL-AT-IT"]]) });
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 1);
    assert.equal(store.lastReport(a.id).state, "working");
  });
});

test("(4) a failed turn is reported as an error; a turn followed at once by the next one delivers at its own end", async () => {
  await withTree(async ({ chat, kid, write, reports, gate, waitForTruthy, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["report", "working", "HALF-DONE"], ["fail", "BOOM"]]);
    const [error] = await waitForTruthy(async () => { const r = await reports(chat.id); return r.length ? r : null; }, "the error");
    assert.deepEqual([error.state, error.text.startsWith("error")], ["error", false], "the state is an attribute, the text does not repeat it");
    assert.match(error.text, /HALF-DONE/, "with what it had reported before");
    assert.equal(error.address, `chat:${a.id}`);
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 1, "the net has nothing to add");

    const b = await kid(chat.id, "Bert", [["report", "done", "FIRST-TASK"], ["gate", "one"], ["say", "1"]]);
    await gate.reached("one");
    await write(b.id, [["gate", "two"], ["say", "2"]]);
    assert.equal((pendingRunInputs.get(b.id) || []).length, 1, "the next turn waits in the queue");
    gate.open("one");
    await gate.reached("two");
    await waitForTruthy(async () => (await reports(chat.id)).length === 2, "Bert's report while his next turn runs");
    assert.ok(running.has(b.id));
    assert.match((await reports(chat.id))[1].text, /FIRST-TASK/);
    gate.open("two");
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 2);
  });
});

test("(5) all: held until no sibling owes, then one message; blocked goes at once", async () => {
  await withTree(async ({ chat, kid, reports, gate, waitForTruthy, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { wake: "all" });
    const b = await kid(chat.id, "Bert", [["report", "done", "RESULT-B", ["b.md"]], ["gate", "b"], ["say", "b"]], { wake: "all" });
    const c = await kid(chat.id, "Cleo", [["gate", "c"], ["report", "blocked", "NEEDS-KEY"], ["say", "c"]], { wake: "all" });
    await gate.reached("b");
    await waitForTruthy(() => !running.has(a.id), "Anna is done");
    await settled();
    assert.deepEqual(await reports(chat.id), [], "Anna's result waits");
    gate.open("c");
    await waitForTruthy(async () => (await reports(chat.id)).length === 1, "Cleo is blocked");
    assert.deepEqual((await reports(chat.id)).map((m) => [m.address, m.state, m.text]), [[`chat:${c.id}`, "blocked", "NEEDS-KEY"]], "at once, and alone");
    gate.open("b");
    await waitForQuiet();
    const got = await reports(chat.id);
    assert.equal(got.length, 2, "one message with both");
    assert.deepEqual([got[1].address, got[1].state], ["", undefined], "several children: neither address nor state on the message");
    assert.deepEqual(got[1].text.split("\n").sort(), [ // who reported first is not the point
      `- "Anna" (chat:${a.id}) — done: RESULT-A`,
      `- "Bert" (chat:${b.id}) — done: RESULT-B · ${T("References")}: b.md`,
    ]);
  });
});

test("(6) a sibling that was stopped, archived, deleted or detached does not hold the others back", async (t) => {
  for (const way of ["stop", "archive", "delete", "detach"]) {
    await t.test(way, async () => {
      await withTree(async ({ chat, ws, kid, reports, gate, call, waitForTruthy, waitForQuiet }) => {
        // A third child keeps working, so the net cannot be what releases Anna's result.
        await kid(chat.id, "Cleo", [["gate", "c"], ["say", "c"]]);
        const b = await kid(chat.id, "Bert", way === "stop" ? [["gate", "b"], ["say", "b"]] : [["say", "b"]], { wake: "all" });
        const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { wake: "all" });
        await gate.reached("c");
        if (way === "stop") await gate.reached("b");
        await waitForTruthy(() => !running.has(a.id) && (way === "stop" || !running.has(b.id)), "Anna is done");
        await settled();
        assert.deepEqual(await reports(chat.id), [], "Bert still owes");
        if (way === "stop") assert.equal((await call("POST", `/api/chats/${b.id}/stop`, {})).status, 200);
        if (way === "archive") assert.equal((await call("PUT", `/api/chats/${b.id}/archive`, { archived: true })).status, 200);
        if (way === "delete") assert.equal((await call("DELETE", `/api/chats/${b.id}`)).status, 200);
        if (way === "detach") {
          const folder = (await call("POST", "/api/chat-folders", { workspaceId: ws.id, name: "Elsewhere" })).body;
          assert.equal((await call("PATCH", `/api/chats/${b.id}`, { folderId: folder.id })).status, 200);
          assert.equal(store.getChat(b.id).parentChatId, null);
        }
        const [message] = await waitForTruthy(async () => { const r = await reports(chat.id); return r.length ? r : null; }, "Anna's result");
        assert.equal(message.text, "RESULT-A");
        if (way === "stop") assert.equal(store.lastReport(b.id).state, "stopped", "shown, never delivered");
        assert.equal(store.familyOf(b.id).owes, false, "and Bert owes nothing any more — also when he comes back");
        gate.open("c");
        await waitForQuiet();
      });
    });
  }
});

test("(7) never: no report and no net wakes; the parent reads it in its next turn", async () => {
  await withTree(async ({ chat, kid, write, messages, waitForQuiet, turns, owes }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "QUIET-RESULT"], ["say", "a"]], { wake: "never" });
    const b = await kid(chat.id, "Bert", [["say", "b"]], { wake: "never" });
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    assert.deepEqual(await messages(chat.id), [], "nothing was delivered");
    assert.equal(owes(b.id), true, "Bert never reported — and the net leaves him alone");
    await write(chat.id, [["say", "hello"]]);
    await waitForQuiet();
    const turn = turns().at(-1).text;
    assert.match(turn, /<cbase-tree>/);
    assert.ok(turn.includes(`"Anna" (chat:${a.id}) — done: QUIET-RESULT`), turn);
    assert.deepEqual(await messages(chat.id), []);
  });
});

test("(8) the net waits for a working grandchild", async () => {
  await withTree(async ({ chat, kid, reports, gate, waitForTruthy, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["gate", "a"], ["say", "ANSWER-A"]]);
    await gate.reached("a");
    const g = await kid(a.id, "Grand", [["gate", "g"], ["report", "done", "GRAND-RESULT"], ["say", "g"]]);
    await gate.reached("g");
    gate.open("a");
    await waitForTruthy(() => !running.has(a.id), "Anna's turn is over");
    await settled();
    assert.deepEqual(await reports(chat.id), [], "below Anna somebody still works");
    gate.open("g");
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    assert.deepEqual((await reports(a.id)).map((m) => m.address), [`chat:${g.id}`], "the grandchild reports to Anna");
    const top = await reports(chat.id);
    assert.deepEqual(top.map((m) => m.address), [`chat:${a.id}`], "then Anna rests, and the net wakes the parent once");
    assert.match(top[0].text, /noted/, "with what she said to the grandchild's result");
    assert.doesNotMatch(top[0].text, /ANSWER-A/, "not with her answer from before: she was about to be woken");
  });
});

test("(9) a person's message makes nobody owe; the parent's does, and only a report after it settles it", async () => {
  await withTree(async ({ chat, kid, write, call, reports, gate, waitForQuiet, owes }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "ONE"], ["say", "a"]]);
    await waitForQuiet();
    assert.equal(owes(a.id), false);
    await write(a.id, [["say", "talking to the person"]]);
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    assert.equal((await reports(chat.id)).length, 1, "the person's turn is nobody's result");

    const send = (steps) => call("POST", `/api/chats/${chat.id}/agent/send`, { from: "agent", to: `chat:${a.id}`, message: plan(steps) });
    // The next message arrives while Anna is at work and has already reported: that report is older than the question.
    assert.equal((await send([["report", "done", "TWO"], ["gate", "a"], ["say", "a"]])).status, 200);
    assert.equal(owes(a.id), true, "the parent waits again");
    await gate.reached("a");
    assert.equal((await send([])).status, 200);
    gate.open("a");
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    const got = await reports(chat.id);
    assert.equal(got.length, 2, "one wake for both");
    assert.equal(got[1].state, undefined, "its newest word is silence: no state on the message");
    assert.ok(got[1].text.endsWith(T`Reported before (${"done"}): ${"TWO"}`), got[1].text);
    assert.ok(got[1].text.includes(T("It has stopped working.")), `the second question got no report, and the net says so: ${got[1].text}`);
  });
});

test("(10) two reports while the parent is busy are one message, read after its turn", async () => {
  await withTree(async ({ chat, kid, write, reports, gate, waitForTruthy, waitForQuiet, turns }) => {
    setTreeWakeNotice(1); // every delivery carries the sentence against endless back and forth
    await write(chat.id, [["gate", "parent"], ["say", "p"]]);
    await gate.reached("parent");
    const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]]);
    await waitForTruthy(() => store.lastReport(a.id)?.deliveredAt, "Anna's report is on its way");
    const b = await kid(chat.id, "Bert", [["report", "question", "WHICH-ONE?"], ["say", "b"]]);
    await waitForTruthy(() => store.lastReport(b.id)?.deliveredAt, "Bert's too");
    assert.equal(pendingRunInputs.get(chat.id)?.length, 1, "one entry waits, not two");
    gate.open("parent");
    await waitForQuiet();
    await settled();
    await waitForQuiet();
    const got = await reports(chat.id);
    assert.equal(got.length, 1);
    assert.match(got[0].text, /— done: RESULT-A\n[\s\S]*— question: WHICH-ONE\?/);
    const read = turns().filter((t) => t.text.includes("RESULT-A") && !t.text.includes("PLAN="));
    assert.equal(read.length, 1, "read in one turn, and the digest does not repeat it");
    assert.equal(read[0].text.split("RESULT-A").length, 2);
    assert.equal(read[0].text.split("[cbase — 1 ").length, 2, "adding to a message keeps what stood behind it");
  });
});

test("(11) a parent in the middle of its turn is not told that all are done", async () => {
  await withTree(async ({ chat, kid, write, reports, gate, waitForTruthy, waitForQuiet }) => {
    await write(chat.id, [["gate", "parent"], ["say", "p"]]);
    await gate.reached("parent");
    const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { wake: "all" });
    await waitForTruthy(() => store.dueReports(a.id).length && !running.has(a.id), "Anna is done");
    await settled();
    assert.equal(store.lastReport(a.id).deliveredAt, null, "the parent is about to start the next one");
    const b = await kid(chat.id, "Bert", [["report", "done", "RESULT-B"], ["say", "b"]], { wake: "all" });
    await waitForTruthy(() => store.dueReports(b.id).length && !running.has(b.id), "Bert too");
    gate.open("parent");
    await waitForQuiet();
    const got = await reports(chat.id);
    assert.equal(got.length, 1, "one message with both");
    assert.match(got[0].text, /RESULT-A[\s\S]*RESULT-B/);
  });
});
