// The step of a graph workflow waits for an agent that a restart has not brought back yet, with every provider. Bench: login-agents.mjs; the other
// cases of such a step, and the numbers: login-step.test.js.
//   (11) answered, or opened, before the restart has brought the agent back: the step waits for it, also when a form was being filled in
//
// Sabotages, each seen red: nobody, only those who are owed an answer, or no workflow counted as on the way back; a continued workflow without its
// step ⇒ (11).
import assert from "node:assert/strict";
import * as store from "../electron/server/store.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { settleLogins } from "../electron/server/vault/requests.js";
import { AGENT, LOGIN, WF, ask, forEachProvider, twoSteps, ultracode } from "./login-agents.mjs";
import { waitForQuiet } from "./quiet.mjs";

const HOWS = {
  declined: (b, row) => b.gate.decline(row.id),
  signed_in: (b, row) => b.gate.approve(row.id),
  "opened, no form there": async (b, row) => {
    const { seen } = b.half;
    b.half.seen = () => ({ code: "no_form" });
    assert.equal((await b.gate.open(row.id)).json.code, "NO_FORM");
    b.half.seen = seen;
  },
  "cut off while it was filled in": null,
};
for (const place of ["subagent", "workflow"]) for (const [how, act] of Object.entries(HOWS)) forEachProvider(`(11) ${place}: ${how} before it is back`, async (b) => {
  if (place === "workflow") await ultracode(b);
  const g = twoSteps(b, place === "workflow" ? WF("wf", `return await ${ask("w1", [LOGIN("w1")])};`) : AGENT("a", [LOGIN("a")]));
  const row = await b.open();
  await b.parked(row);
  await b.turnsOver();
  await g.held(row);
  const { outcome } = b.half;
  if (!act) {
    b.half.outcome = () => new Promise(() => {});
    void b.gate.approve(row.id);
    await b.waitForTruthy(() => store.loginRequest(row.id).state === "filling", "it is filled in");
  }
  await b.restart({ withBackground: true, stopNothing: true });
  b.half.outcome = outcome;
  if (act) await act(b, row); else settleLogins();
  await waitForQuiet(b.base);
  assert.deepEqual([store.workflowOpen(g.run()), g.second()], [true, false], "the step waits for it");
  await fireHooks("restartGrace", {});
  if (!store.loginRequest(row.id).ended) await b.gate.approve(row.id);
  assert.equal(await g.done(), "done");
  const order = g.inputs().map((t) => (t.includes("SECOND") ? "second" : t.includes("<task-notification>") ? "report" : "")).filter(Boolean);
  assert.deepEqual(order, ["report", "second"]);
});
