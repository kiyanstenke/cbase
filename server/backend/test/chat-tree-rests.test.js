// When does a child chat REST, and what settles its debt (chats/child-reports.js chatRests, closeTurn)? The net must not speak too early
// — the child still has something to do — nor stay silent for good. Companion of chat-tree-reports.test.js; the work a child can have
// open is real here: a monitor, a wakeup, a subagent-carrying workflow, a graph workflow, a scheduled occurrence, a compaction, a
// change of provider.
//
// The guards:
//   (1) a stop settles the debt — not if a newer message of the parent waits behind it: that one is read, and its result reported;
//       an `all` sibling waits for it too
//   (2) a message that arrives while the process is being stopped is not handed to it: it runs afterwards
//   (3) steering: of a running turn and of one parked at a limit — neither counts as a stop, nor does the time between the two turns
//       count as rest
//   (4) an approval card is waiting for a person: the net speaks at once; one of an agent in the background holds only that agent;
//       a question card likewise
//   (5) a usage limit while a command in the background keeps the process: no error, the debt stays, the net waits; cancelled by the
//       person it is a stop, given up by the server an error
//   (6) a report counts when the turn is through, although a command in the background keeps the process
//   (7) the net waits for a monitor, a wakeup, a dynamic workflow and a compaction of the child
//   (8) … and for a graph workflow it started — but not while a step of it waits for the person
//   (9) a scheduled occurrence and a change of provider in a child: neither owes anything, its report still arrives
//   (10) the parent stopped a child that did not run: it owes nothing — unless a message still waits
//   (11) moved elsewhere or deleted, a child leaves its result with the parent: one held for the siblings, one of the running turn
//   (12) an archived parent is not woken, and brought back it reads what came in between
//
// Counter-tests (sabotage ⇒ which test turned red): see the list at the end of the file.
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { cancelAutoContinue } from "../electron/server/runs/auto-continue.js";
import { clearChatPermissions, requestPermission } from "../electron/server/runs/permissions.js";
import { postAsk } from "../electron/server/runs/ask.js";
import { pendingRunInputs, runChildren, runWaiting, running } from "../electron/server/runs/state.js";
import { wakeupNow, wakeupOf } from "../electron/server/runs/wakeup.js";
import { startRun as startOccurrence } from "../electron/server/scheduled/run.js";
import { cadenceOff, nextOccurrence } from "../electron/server/scheduled/cadence.js";
import { T } from "../electron/server/i18n.js";
import { plan, withTree } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const LIMIT = "You've hit your session limit · resets 11pm (Europe/Berlin)";
const SILENT_TEXT = T("It has stopped working.");
const PERSON_TEXT = T("It waits for an answer from the person.");
const tell = (ctx, id, steps) => ctx.call("POST", `/api/chats/${ctx.chat.id}/agent/send`, { from: "agent", to: `chat:${id}`, message: plan(steps) });
/** The provider takes nothing in the middle of a turn (Codex, OpenRouter): what comes in waits in the queue. */
const deaf = (id) => { runChildren.get(id).cbaseInject = () => false; };
/** From now on the process reads and ends nothing any more, until the returned function kills it: what happens beside a dying one. */
const dying = (id) => {
  const child = runChildren.get(id);
  const kill = child.kill.bind(child);
  kill("SIGSTOP");
  child.kill = () => true;
  return () => kill("SIGKILL");
};
const quiet = async (ctx) => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
const answers = (id) => store.messagesOf(id, ["assistant"]).map((m) => m.text);

for (const by of ["person", "parent"]) {
  test(`(1) a stop by the ${by} with a newer message of the parent behind it`, async () => {
    await withTree(async (ctx) => {
      const { chat, kid, reports, gate, call, owes } = ctx;
      const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { wake: "all" });
      const b = await kid(chat.id, "Bert", [["gate", "b"], ["say", "b"]], { wake: "all" });
      await gate.reached("b");
      await ctx.waitForTruthy(() => !running.has(a.id), "Anna is done");
      deaf(b.id);
      assert.equal((await tell(ctx, b.id, [["gate", "b2"], ["report", "done", "RESULT-B"], ["say", "b2"]])).status, 200);
      await call("POST", by === "person" ? `/api/chats/${b.id}/stop` : `/api/chats/${chat.id}/child-chats/${b.id}/stop`, {});
      await gate.reached("b2");
      await settled();
      assert.equal(owes(b.id), true, "the message is newer than the stop");
      assert.deepEqual(await reports(chat.id), [], "Anna's result still waits for Bert");
      gate.open("b2");
      await quiet(ctx);
      const got = await reports(chat.id);
      assert.equal(got.length, 1);
      assert.match(got[0].text, /RESULT-A[\s\S]*RESULT-B/);
    });
  });
}

test("(2) a message into a process that is being stopped", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, call, owes } = ctx;
    const a = await kid(chat.id, "Anna", [["gate", "a"], ["say", "a"]]);
    await gate.reached("a");
    const die = dying(a.id);
    await call("POST", `/api/chats/${chat.id}/child-chats/${a.id}/stop`, {});
    const sent = await tell(ctx, a.id, [["say", "SECOND-ANSWER"]]);
    die();
    assert.equal(sent.body.state, "after_turn", JSON.stringify(sent.body));
    await quiet(ctx);
    assert.deepEqual(answers(a.id), ["SECOND-ANSWER"], "it was read");
    const got = await reports(chat.id);
    assert.equal(got.length, 1);
    assert.match(got[0].text, /SECOND-ANSWER/, "the net carries the answer to it, not the silence before it");
    assert.equal(owes(a.id), false);

    // The same in the waiting phase: the turn is through, a command keeps the process — a person's message is not lost either.
    const b = await kid(chat.id, "Bert", [["background", "bg"], ["report", "done", "B"], ["say", "b"]]);
    await ctx.waitForTruthy(async () => (await reports(chat.id)).length === 2, "Bert's report");
    const dieB = dying(b.id);
    await call("POST", `/api/chats/${b.id}/stop`, {});
    await ctx.write(b.id, [["say", "FOR-BERT"]]);
    dieB();
    await quiet(ctx);
    assert.ok(answers(b.id).includes("FOR-BERT"), JSON.stringify(answers(b.id)));
  });
});

test("(3) steering a running turn, and one parked at a limit", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, call, write, owes } = ctx;
    const a = await kid(chat.id, "Anna", [["report", "working", "HALF"], ["gate", "a"], ["say", "a"]]);
    await gate.reached("a");
    await write(a.id, [["gate", "a2"], ["say", "STEERED"]]);
    assert.equal((await call("POST", `/api/chats/${a.id}/control`, {})).status, 200);
    await gate.reached("a2");
    await settled();
    assert.equal(store.lastReport(a.id).state, "working", "no stop");
    assert.equal(owes(a.id), true);
    assert.deepEqual(await reports(chat.id), [], "between the two turns nobody rested");
    gate.open("a2");
    await quiet(ctx);
    assert.match((await reports(chat.id))[0].text, /STEERED/, "the net, after the steered turn");

    store.setOwes(a.id);
    store.setPendingResume(a.id, { kind: "run", prompt: plan([["say", "z"]]), provider: "claude", dueAt: Date.now() + 9e6, resetsAt: Date.now() + 9e6 });
    await write(a.id, [["gate", "a3"], ["say", "STEERED-AGAIN"]]);
    assert.equal((await call("POST", `/api/chats/${a.id}/control`, {})).status, 200);
    await gate.reached("a3");
    await settled();
    assert.equal(store.lastReport(a.id).state, "working", "the parked turn was not stopped, it was steered");
    assert.equal(owes(a.id), true);
    gate.open("a3");
    await quiet(ctx);
    assert.match((await reports(chat.id)).at(-1).text, /STEERED-AGAIN/);
  });
});

test("(4) a child that waits for a person rests: approval card, question card — not the card of an agent in the background", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, owes } = ctx;
    const a = await kid(chat.id, "Anna", [["gate", "a"], ["report", "done", "AFTER-ALL"], ["say", "a"]]);
    const b = await kid(chat.id, "Bert", [["say", "ANSWER-B"]]);
    await gate.reached("a");
    await ctx.waitForTruthy(() => !running.has(b.id), "Bert rests");
    void requestPermission(a.id, { toolName: "Bash", input: { command: "ls" }, agent: { id: "x", background: true } });
    await new Promise(setImmediate);
    assert.deepEqual(await reports(chat.id), [], "the main agent works on");
    void requestPermission(a.id, { toolName: "Bash", input: { command: "rm x" } });
    await new Promise(setImmediate); // nobody else asks: the card itself is the event
    const [net] = await ctx.waitForTruthy(async () => { const r = await reports(chat.id); return r.length ? r : null; }, "the net");
    const lines = net.text.split("\n");
    assert.ok(lines.find((l) => l.includes(a.id)).includes(PERSON_TEXT), net.text);
    assert.ok(lines.find((l) => l.includes(b.id)).includes(SILENT_TEXT) && net.text.includes("ANSWER-B"), net.text);
    assert.deepEqual([owes(a.id), owes(b.id)], [false, false]);
    clearChatPermissions(a.id, "x");
    gate.open("a");
    await quiet(ctx);
    assert.match((await reports(chat.id)).at(-1).text, /AFTER-ALL/, "what it reports after the approval arrives");

    const c = await kid(chat.id, "Cleo", [["gate", "c"], ["say", "c"]]);
    await gate.reached("c");
    postAsk(c.id, [{ question: "Which one?", options: [{ label: "x" }, { label: "y" }] }]);
    gate.open("c");
    await quiet(ctx);
    assert.ok((await reports(chat.id)).at(-1).text.startsWith(`${T("No report.")} ${PERSON_TEXT}`), (await reports(chat.id)).at(-1).text);
  });
});

test("(5) a usage limit with a command in the background; the parked turn cancelled, or given up", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, call, owes } = ctx;
    for (const [end, state] of [["cancel", "stopped"], ["gave-up", "error"]]) {
      const before = (await reports(chat.id)).length;
      const a = await kid(chat.id, `Anna-${end}`, [["background", `bg-${end}`], ["failstay", LIMIT]]);
      const b = await kid(chat.id, `Bert-${end}`, [["gate", `b-${end}`], ["say", "b"]]);
      await gate.reached(`b-${end}`);
      await ctx.waitForTruthy(() => runWaiting.has(a.id), "her turn hit the limit, the command keeps the process");
      await settled();
      assert.deepEqual([store.lastReport(a.id), owes(a.id)], [null, true], "nothing is concluded from it");
      runChildren.get(a.id).cbaseEndInput(); // the idle time of the command is over
      await ctx.waitForTruthy(() => store.getPendingResume(a.id)?.kind === "run" && !running.has(a.id), "Anna is parked");
      gate.open(`b-${end}`);
      await ctx.waitForTruthy(() => !running.has(b.id), "Bert rests");
      await settled();
      assert.equal(store.lastReport(a.id), null, "a limit is no error");
      assert.equal(owes(a.id), true);
      assert.deepEqual((await reports(chat.id)).slice(before), [], "parked is not at rest: the net waits");
      if (end === "cancel") assert.ok((await call("DELETE", `/api/chats/${a.id}/auto-continue`)).status < 300);
      else cancelAutoContinue(a.id, { kind: "gave-up", reason: "GIVEN-UP" });
      await quiet(ctx);
      assert.equal(store.lastReport(a.id).state, state);
      assert.equal(owes(a.id), false);
      const got = (await reports(chat.id)).slice(before);
      assert.equal(got.length, 1, JSON.stringify(got));
      assert.ok(got[0].text.includes(b.id) || got[0].address === `chat:${b.id}`, "Bert's silence came free");
      assert.equal(/GIVEN-UP/.test(got[0].text), end === "gave-up");
    }
  });
});

test("(6) a report counts when the turn is through, although the process stays", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, call } = ctx;
    const a = await kid(chat.id, "Anna", [["background", "bg"], ["report", "done", "RESULT"], ["say", "a"]]);
    const [r] = await ctx.waitForTruthy(async () => { const x = await reports(chat.id); return x.length ? x : null; }, "the report");
    assert.equal(r.text, "RESULT");
    assert.ok(running.has(a.id), "its command still runs");
    // The stop of a process whose turn was through is no stop of the work.
    await call("POST", `/api/chats/${a.id}/stop`, {});
    await quiet(ctx);
    assert.equal(store.lastReport(a.id).state, "done");
  });
});

test("(7) the net waits for what a child still has open: monitor, wakeup, dynamic workflow, compaction", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, call, root } = ctx;
    assert.equal((await call("PATCH", `/api/chats/${chat.id}`, { model: "claude-opus-5-5", ultracode: true })).status, 200);
    const go = path.join(root, "monitor-go");
    const cases = {
      monitor: { steps: [["tool", "cbase_monitor", { description: "build", report: "end", command: `until [ -e '${go}' ]; do sleep 0.05; done; echo BUILT` }]], end: () => fs.writeFileSync(go, "x") },
      wakeup: { steps: [["tool", "cbase_wakeup", { delaySeconds: 3600, prompt: "Look again" }]], end: (id) => { assert.ok(wakeupOf(id)); wakeupNow(id); } },
      dynamic: { steps: [["tool", "cbase_dynamic_workflow", { script: "export const meta = { name: 'look', description: 'd', phases: [{ title: 'Read' }] }\nreturn await agent('look {GATE:dyn}')\n" }]], at: "dyn", end: () => gate.open("dyn") },
    };
    for (const [name, c] of Object.entries(cases)) {
      const before = (await reports(chat.id)).length;
      const a = await kid(chat.id, `Anna-${name}`, [...c.steps, ["say", `FIRST-${name}`]]);
      await ctx.waitForTruthy(() => answers(a.id).length && !running.has(a.id), `${name}: the first turn is over`);
      const tool = ctx.calls().at(-1);
      assert.equal(tool.error, false, `${name}: ${tool.text}`);
      if (c.at) await gate.reached(c.at);
      await settled();
      assert.equal((await reports(chat.id)).length, before, `${name}: still open, nothing is said`);
      c.end(a.id);
      const got = await ctx.waitForTruthy(async () => { const r = await reports(chat.id); return r.length > before ? r : null; }, `${name}: the net`);
      await quiet(ctx);
      assert.equal((await reports(chat.id)).length, before + 1, `${name}: once`);
      assert.match(got.at(-1).text, /noted/, `${name}: the answer to what came back, not the first one: ${got.at(-1).text}`);
    }

    // A compaction: no run, and its end is no turn end either.
    const before = (await reports(chat.id)).length;
    const a = await kid(chat.id, "Anna-compact", [["say", "FIRST"]], { wake: "never" });
    await quiet(ctx);
    fs.writeFileSync(path.join(root, "hold-summary"), "x");
    const compact = call("POST", `/api/chats/${a.id}/compact`, {});
    await gate.reached("summary");
    store.setWakeMode(a.id, "each");
    store.setOwes(a.id);
    await settled();
    assert.equal((await reports(chat.id)).length, before, "it is being compacted");
    gate.open("summary");
    assert.equal((await compact).status, 200);
    await ctx.waitForTruthy(async () => (await reports(chat.id)).length === before + 1, "the end of the compaction is the event");
  });
});

test("(8) a graph workflow of the child holds the net, except while its step waits for the person", async () => {
  await withTree(async (ctx) => {
    const { chat, ws, kid, reports, gate, call } = ctx;
    const now = Date.now();
    const flow = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name: "Back Ground", createdAt: now, updatedAt: now, graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "n1", type: "instruction", title: "Step", text: plan([["gate", "graph"], ["say", "STEP"]]) }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "n1" }, { from: "n1", to: "e" }] } });
    store.updateWorkflow(flow.id, { run: { doneAll: false } });
    const a = await kid(chat.id, "Anna", [["gate", "a"], ["say", "a"]]);
    await gate.reached("a");
    // Only what a person announces starts: the message runs behind the first turn.
    await call("POST", `/api/chats/${a.id}/message`, { text: `/workflow:back-ground ${plan([["tool", "cbase_workflow_start", { workflow: "back-ground", input: "go", background: true }], ["say", "STARTED-IT"]])}` });
    gate.open("a");
    await gate.reached("graph");
    await ctx.waitForTruthy(() => !running.has(a.id), "Anna's turn is over");
    await settled();
    assert.deepEqual(await reports(chat.id), [], "her workflow runs");
    const [graphChild] = store.graphChildChatIds(a.id);
    void requestPermission(graphChild, { toolName: "Bash", input: { command: "rm x" } });
    await ctx.waitForTruthy(async () => (await reports(chat.id)).length === 1, "the step stands at a card");
    clearChatPermissions(graphChild, "x");
    gate.open("graph");
    await quiet(ctx);
    assert.equal((await reports(chat.id)).length, 1, "she was heard, and the workflow's end wakes only her");
  });
});

test("(9) a scheduled occurrence and a change of provider in a child", async () => {
  await withTree(async (ctx) => {
    const { chat, ws, kid, reports, call, write, owes } = ctx;
    const a = await kid(chat.id, "Anna", [["report", "done", "FIRST"], ["say", "a"]]);
    await quiet(ctx);
    // The occurrence: a turn of its own, nobody waits for it.
    const r = cadenceOff("daily", { clockTime: "22:00" }, { timeZone: "Europe/Berlin" });
    const raw = { id: crypto.randomUUID(), workspaceId: ws.id, instructions: plan([["say", "NIGHTLY"]]), cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone: "Europe/Berlin", createdAt: Date.now() };
    store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now()) });
    store.updateChat(a.id, { jobId: raw.id });
    startOccurrence(store.getScheduledJob(raw.id), "hand");
    await ctx.waitForTruthy(() => answers(a.id).includes("NIGHTLY"), "the occurrence ran");
    await quiet(ctx);
    assert.equal((await reports(chat.id)).length, 1, "a silent occurrence tells the parent nothing");
    store.updateScheduledJob(raw.id, { instructions: plan([["report", "blocked", "NIGHTLY-STUCK"], ["say", "x"]]) });
    startOccurrence(store.getScheduledJob(raw.id), "hand");
    await ctx.waitForTruthy(async () => (await reports(chat.id)).length === 2, "one with a report does");
    await quiet(ctx);
    const n = (await reports(chat.id)).length;

    // The provider: the family stays, and so does the debt.
    const b = await kid(chat.id, "Bert", [["say", "b"]], { wake: "never", role: "Reviewer" });
    await quiet(ctx);
    store.setOwes(b.id);
    const s = await call("POST", `/api/chats/${b.id}/provider-switch`, { provider: "codex", model: "gpt-5.6-sol" });
    assert.ok(s.status < 300, JSON.stringify(s.body));
    await ctx.waitForTruthy(() => store.getChat(b.id).provider === "codex", "switched");
    const c = (await call("GET", `/api/chats/${b.id}`)).body;
    assert.deepEqual([c.wakeMode, c.role, c.parentChatId, owes(b.id)], ["never", "Reviewer", chat.id, true]);
    store.setWakeMode(b.id, "each");
    await write(b.id, [["say", "x"]]);
    await quiet(ctx);
    assert.equal((await reports(chat.id)).length, n + 1, "at the new provider its silence is noticed as before");
  }, { codex: true });
});

test("(10) the parent stops a child that does not run", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, gate, call, owes } = ctx;
    const a = await kid(chat.id, "Anna", [["report", "done", "RESULT-A"], ["say", "a"]], { wake: "all" });
    const b = await kid(chat.id, "Bert", [["say", "b"]], { wake: "all" });
    const c = await kid(chat.id, "Cleo", [["gate", "c"], ["say", "c"]]); // keeps the net away
    await gate.reached("c");
    await ctx.waitForTruthy(() => !running.has(a.id) && !running.has(b.id), "both rest");
    await settled();
    assert.deepEqual(await reports(chat.id), []);
    // A message still to be read keeps the debt.
    pendingRunInputs.set(b.id, [{ id: "e", cause: "message", prompt: "x", display: `<cbase-message from="P" kind="agent" address="chat:${chat.id}">\nx\n</cbase-message>` }]);
    const stop = () => call("POST", `/api/chats/${chat.id}/child-chats/${b.id}/stop`, {});
    assert.equal((await stop()).body.stopped, false);
    assert.equal(owes(b.id), true);
    pendingRunInputs.delete(b.id);
    await stop();
    assert.equal(owes(b.id), false);
    await ctx.waitForTruthy(async () => (await reports(chat.id)).length === 1, "Anna's result is free");
    assert.equal((await reports(chat.id))[0].text, "RESULT-A");
    gate.open("c");
    await quiet(ctx);
    assert.equal(owes(c.id), false);
  });
});

test("(11) a child that leaves for good leaves its result with the parent", async () => {
  await withTree(async (ctx) => {
    const { chat, ws, kid, reports, gate, call } = ctx;
    const folder = (await call("POST", "/api/chat-folders", { workspaceId: ws.id, name: "Elsewhere" })).body;
    const b = await kid(chat.id, "Bert", [["gate", "b"], ["say", "b"]], { wake: "all" });
    await gate.reached("b");
    const held = async (title) => {
      const k = await kid(chat.id, title, [["report", "done", `RESULT-${title}`], ["say", "x"]], { wake: "all" });
      await ctx.waitForTruthy(() => !running.has(k.id), `${title} is done`);
      return k;
    };
    const texts = async () => (await reports(chat.id)).map((m) => [m.state, m.text]);
    const moved = await held("MOVED");
    const gone = await held("GONE");
    await settled();
    assert.deepEqual(await texts(), []);
    assert.equal((await call("PATCH", `/api/chats/${moved.id}`, { folderId: folder.id })).status, 200);
    await ctx.waitForTruthy(async () => (await texts()).length === 1, "the moved one's");
    assert.equal((await call("DELETE", `/api/chats/${gone.id}`)).status, 200);
    await ctx.waitForTruthy(async () => (await texts()).length === 2, "the deleted one's");
    // In the middle of its turn: what it has said so far.
    const mid = await kid(chat.id, "Mid", [["report", "done", "RESULT-MID"], ["gate", "m"], ["say", "x"]]);
    await gate.reached("m");
    assert.equal((await call("PATCH", `/api/chats/${mid.id}`, { folderId: folder.id })).status, 200);
    await ctx.waitForTruthy(async () => (await texts()).length === 3, "the one in the middle of its turn");
    gate.open("m"); gate.open("b");
    await quiet(ctx);
    assert.deepEqual((await texts()).slice(0, 3), [["done", "RESULT-MOVED"], ["done", "RESULT-GONE"], ["done", "RESULT-MID"]]);
    assert.equal((await texts()).length, 4, "and Bert's silence; nothing twice");
  });
});

test("(12) an archived parent: not woken, and back again it reads what waited", async () => {
  await withTree(async (ctx) => {
    const { chat, kid, reports, call, write, turns } = ctx;
    const a = await kid(chat.id, "Anna", [["report", "done", "FIRST"], ["say", "a"]]);
    await quiet(ctx);
    const archive = async (archived) => assert.equal((await call("PUT", `/api/chats/${chat.id}/archive`, { archived })).status, 200);
    // A report nobody delivered any more before the archive (the server ended between the two steps).
    store.addReport(a.id, { state: "blocked", text: "LEFT-OVER", due: true });
    await archive(true);
    assert.deepEqual(store.dueReports(a.id), [], "from now on it is only shown");
    const late = store.addReport(a.id, { state: "blocked", text: "LATE", due: true });
    await settled();
    assert.equal(store.dueReports(a.id).at(-1)?.id, late, "nobody wakes a chat in the archive");
    store.reportsDelivered([late]);
    assert.equal((await reports(chat.id)).length, 1);
    await archive(false);
    await quiet(ctx);
    assert.equal((await reports(chat.id)).length, 1, "nor does its return");
    store.addReport(a.id, { state: "blocked", text: "LEFT-OVER", due: false }); // the newest one again, as the archive left it
    await write(chat.id, [["say", "p"]]);
    await quiet(ctx);
    assert.match(turns().at(-1).text, /<cbase-tree>[\s\S]*LEFT-OVER/, "it reads it at its next turn");
  });
});

// Counter-tests (each one sabotages exactly this place; the number is the test that turned red):
//   child-reports.js closeTurn: a stop clears the debt although a message waits                 => (1)
//   child-reports.js parentWaits: always false                                                  => (1), (2), (10)
//   child-reports.js chatRests: followUpStarts not asked                                        => (2)
//   child-reports.js chatRests: controlActive not asked                                         => (3)
//   queue.js injectEntry: abortedRuns not asked                                                 => (2)
//   queue.js injectNextRunInput: abortedRuns not asked                                          => (2)
//   child-reports.js runOver: a steer counts as a stop                                          => (3)
//   child-reports.js parkedOver: `by` not asked                                                 => (3)
//   child-reports.js chatRests: the approval card not asked                                     => (4)
//   child-reports.js standsAtCard: the card of a background agent counts too                    => (4)
//   server.js: no settleSoon at beforePermission                                                => (4), (8)
//   child-reports.js turnEvents: the limit not asked at "rests"                                 => (5)
//   child-reports.js runOver: parked counts as the end                                          => (5)
//   child-reports.js chatRests: the wait row not asked                                          => (5)
//   child-reports.js parkedOver: empty                                                          => (5)
//   child-reports.js turnEvents: "rests" closes nothing                                         => (6)
//   child-reports.js chatRests: without wakeupOf / without the background work / without compacting => (7)
//   post-run.js: no event at the end of a compaction                                            => (7)
//   child-reports.js workGoesOn: a graph workflow always goes on                                => (8)
//   child-reports.js parentStopped: clears nothing                                              => (10)
//   child-reports.js leavesFamily: empty / the running turn's report not asked                  => (11)
//   routes.js: leavesFamily not called at the move / at the deletion                            => (11)
//   child-reports.js settleParent: the archive of the parent not asked, and queue.js staysInArchive neither => (12); one alone holds
//   chat-family.js trigger chat_family_archived: the children's reports stay due                => (12)
