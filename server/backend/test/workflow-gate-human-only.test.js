// A graph workflow waits for the human (question, cap, review): only what the human typed is its answer. Everything else in
// the chat's queue (an occurrence of a scheduled job, an event, a completion notice, a wake call) stays there, whichever way
// drains the queue - the discarded wait row, the restart, the plain drain, the woken project - and runs once the wait is over.
//
// The workflow of the row does not exist: an answer that reaches the gate ends the run visibly ("failed"), so every wrong
// answer shows in the run's status.
//
// Counter-tests: runs/queue.js startableEntries returns the free entries unfiltered  => first two red (the run is answered)
//                workflows/gates.js followUpRunSwitch without the line "only the human"  => third red
//                runs/auto-continue.js startFollowUpRun without its drain behind the answer      => second hangs (the machine entry stays)
//                runs/routes.js openWork counts with freeEntries again               => first red (open.queue 1)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { cancelAutoContinue, drainQueue, runInputsRestartGrace, startFollowUpRun } from "../electron/server/runs/auto-continue.js";
import { enqueueRunInput } from "../electron/server/runs/queue.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { makeChat, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";

const entry = (cause, prompt) => ({ id: crypto.randomUUID(), prompt, display: prompt, attachments: [], cause, causeSpecified: cause, silent: false });
const waitingRun = (ws, chat) => {
  store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: chat.id, workflowId: "wf", workflowName: "Review", workspaceId: ws.id });
  store.updateWorkflowRun(chat.id, { status: "waiting", question: "Approve?" });
};
const WAYS = {
  drain: (id) => drainQueue(id),
  restart: () => runInputsRestartGrace(),
  "discarded wait row": (id) => {
    store.setPendingResume(id, { kind: "run", prompt: "", dueAt: Date.now() + 3_600_000 });
    return cancelAutoContinue(id);
  },
};

test("a machine entry in the queue never answers the waiting workflow, whichever way drains", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Gate", wsPath);
    for (const [way, drain] of Object.entries(WAYS)) {
      for (const cause of ["schedule", "event", "agent", "wakeup"]) {
        const chat = await makeChat(base, ws.id);
        waitingRun(ws, chat);
        enqueueRunInput(chat.id, entry(cause, `MACHINE-${cause}`));
        drain(chat.id);
        const { open } = await ok(`${base}/api/runs/active`);
        if (open.queue) pendingRunInputs.delete(chat.id); // otherwise nothing after this line ever sees quiet
        assert.equal(open.queue, 0, `${way}/${cause}: the entry waits for the human, not for the server`);
        await waitForQuiet();
        assert.equal(store.getWorkflowRun(chat.id).status, "waiting", `${way}/${cause}: the gate still waits`);
        assert.equal(running.has(chat.id), false, `${way}/${cause}: no turn next to the gate`);
        assert.deepEqual((pendingRunInputs.get(chat.id) || []).map((e) => e.cause), [cause], `${way}/${cause}: the entry stays`);
        pendingRunInputs.delete(chat.id);
      }
    }
    assert.equal(turns().filter((t) => t.text.includes("MACHINE-")).length, 0);
  });
});

test("the human's queued answer passes the machine entry in front of it; that one runs once the wait is over", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Pass", wsPath);
    const chat = await makeChat(base, ws.id);
    waitingRun(ws, chat);
    enqueueRunInput(chat.id, entry("schedule", "MACHINE-FIRST"));
    enqueueRunInput(chat.id, entry("user", "HUMAN-ANSWER"));
    assert.equal(runInputsRestartGrace(), 1);
    await waitFor(() => turns().some((t) => t.text.includes("MACHINE-FIRST")), "the machine entry runs after the wait");
    await waitForQuiet();
    assert.notEqual(store.getWorkflowRun(chat.id).status, "waiting", "the human's entry was the answer");
    assert.equal(turns().filter((t) => t.text.includes("HUMAN-ANSWER")).length, 0, "the answer is no turn of its own");
    assert.equal(turns().filter((t) => t.text.includes("MACHINE-FIRST")).length, 1);
    assert.equal((pendingRunInputs.get(chat.id) || []).length, 0);
  });
});

test("a machine entry that left the queue before the workflow began to wait goes back to the head as what it was", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Back", wsPath);
    for (const cause of ["schedule", "event", "agent", "wakeup", "message"]) {
      const chat = await makeChat(base, ws.id);
      waitingRun(ws, chat);
      enqueueRunInput(chat.id, entry("agent", "LATER"));
      const inputs = cause === "schedule" ? [{ cause: "scheduled", text: "Check the status.", scheduledRun: 7 }] : [];
      assert.equal(startFollowUpRun(chat.id, { prompt: `MACHINE-${cause}`, attachments: null, cause, inputs }), true);
      await new Promise((r) => setImmediate(r)); // the switch is asked in a microtask
      const queue = pendingRunInputs.get(chat.id) || [];
      pendingRunInputs.delete(chat.id);
      assert.equal(running.has(chat.id), false, `${cause}: no turn next to the gate`);
      assert.equal(store.getWorkflowRun(chat.id).status, "waiting", `${cause}: the gate still waits`);
      assert.deepEqual(queue.map((e) => [e.cause, e.prompt]), [[cause, `MACHINE-${cause}`], ["agent", "LATER"]]);
      assert.deepEqual([queue[0].scheduledRun, queue[0].human], cause === "schedule" ? [7, "Check the status."] : [undefined, undefined], cause);
    }
    await waitForQuiet();
    assert.equal(turns().filter((t) => t.text.includes("MACHINE-")).length, 0);
  });
});
