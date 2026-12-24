// What the driver of a graph workflow (workflows/driver.js) promises while it advances. Real server, real driver, fake Claude.
//
// The promises, each with the way that breaks it (each shown red once):
//   (1) The step limit stops only what would COST a step: a run whose last allowed step is followed by a condition and the end is
//       "done", one with another step or a start message ahead fails (counter-test: the check without its second half => red).

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { fakeClaude, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { beginWorkflow } from "../electron/server/workflows/driver.js";
import { WORKFLOW_MAX_STEPS } from "../electron/server/workflows/run-state.js";

const claude = fakeClaude({
  main: `
  fs.appendFileSync(path.join(LOCATION, "turns.log"), String(text).replace(/\\s+/g, " ") + "\\n");
  const g = (String(text).match(/HALT:(\\w+)/) || [])[1];
  if (g) await gate(g);
  finished();
  say({ type: "result", result: "Done", session_id: "s-main" });`,
  oneshot: `respond(/condition/i.test(prompt) ? '{"yes": true, "note": "yes"}' : "Title");`,
});
const turns = (root) => { try { return fs.readFileSync(path.join(root, "turns.log"), "utf8"); } catch { return ""; } };

const START = { id: "s", type: "start", title: "Start" };
const END = { id: "e", type: "end", title: "End" };
const step = (id, text, extra = {}) => ({ id, type: "instruction", title: id.toUpperCase(), text, ...extra });
const chain = (...ids) => ids.slice(1).map((to, i) => ({ from: ids[i], to }));
function workflow(ws, name, nodes, edges, run = {}) {
  const now = Date.now();
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, projectId: null, name, createdAt: now, updatedAt: now, graph: { nodes, edges } });
  return store.updateWorkflow(w.id, { run: { doneAll: false, ...run }, lock: { scope: "off" } });
}
const start = (chat, w) => beginWorkflow(store.getChat(chat.id), store.getWorkflow(w.id), "go");
const runOf = (chat) => store.getWorkflowRun(chat.id);
const ended = async (chat) => { await waitForTruthy(() => !store.workflowOpen(runOf(chat)), "the run has ended"); return runOf(chat); };

test("(1) the step limit: behind the last allowed step a condition and the end still pass, a further step or start message does not", async () => {
  await withAgentsServer(async ({ ws, chat, root, gate, waitForIdle }) => {
    // The step at its gate becomes the last allowed one — sixty real turns would prove nothing more.
    const atTheLimit = async (name, rest, edges) => {
      start(chat, workflow(ws, name, [START, step("a", `HALT:${name}`), ...rest, END], edges));
      await gate.reached(name);
      store.updateWorkflowRun(chat.id, { step: WORKFLOW_MAX_STEPS });
      gate.open(name);
      const run = await ended(chat);
      await waitForIdle();
      return run;
    };
    const passed = await atTheLimit("end", [{ id: "c", type: "condition", title: "Clean?", text: "Is it clean?" }],
      [...chain("s", "a", "c"), { from: "c", to: "e", branch: "true" }, { from: "c", to: "a", branch: "false" }]);
    assert.deepEqual([passed.status, passed.note], ["done", ""]);
    assert.equal(passed.step, WORKFLOW_MAX_STEPS);

    const further = await atTheLimit("further", [step("b", "ONE-TOO-MANY")], chain("s", "a", "b", "e"));
    assert.equal(further.status, "failed");
    assert.match(further.note, new RegExp(String(WORKFLOW_MAX_STEPS)));

    // A start message is a turn of its own, also on a node that costs no step itself; `/clear` is none.
    const message = (command) => [{ id: "l", type: "loop", title: "Files", items: ["x"], command }];
    const loop = [...chain("s", "a", "l"), { from: "l", to: "a", branch: "each" }, { from: "l", to: "e", branch: "done" }];
    const command = await atTheLimit("command", message("MESSAGE-TOO-MANY"), loop);
    assert.equal(command.status, "failed");
    assert.ok(!/ONE-TOO-MANY|MESSAGE-TOO-MANY/.test(turns(root)), turns(root));
  }, { claude });
});
