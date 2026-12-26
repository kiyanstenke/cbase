// Graph workflows on the tree of chats (chat-tree-harness.mjs): a graph out of a few words, and what every turn of it was told.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { plan } from "./chat-tree-harness.mjs";

/** A step whose turn follows `ops` and answers `say`. */
export const step = (id, text, say = "done", ops = []) => ({ id, type: "instruction", title: id, text: `${text} ${plan([...ops, ["say", say]])}` });
export const ask = (id, text) => ({ id, type: "ask", title: id, text });
export const inARow = (...nodes) => [[{ id: "s", type: "start", title: "Start" }, ...nodes, { id: "e", type: "end", title: "End" }],
  [{ from: "s", to: nodes[0].id }, ...nodes.map((n, i) => ({ from: n.id, to: nodes[i + 1]?.id || "e" }))]];

let n = 0; // names are unique per workspace
export function newFlow(ws, title, [nodes, edges], run = {}, lock = { scope: "off" }) {
  const now = Date.now(), name = `${title} ${n += 1}`;
  const w = store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name, createdAt: now, updatedAt: now, graph: { nodes, edges } });
  return store.updateWorkflow(w.id, { run: { doneAll: false, ...run }, lock });
}

/** Starts it by hand in the chat. `told(id)`: what cbase wrote into the turns of a step, oldest first (its own text, not the thread). */
export async function start(ctx, chat, flow, input = "") {
  const r = await ctx.call("POST", `/api/chats/${chat.id}/workflow`, { workflowId: flow.id, input });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const id = r.body.run.id, run = () => store.getWorkflowRunById(id);
  const say = (text) => ctx.call("POST", `/api/chats/${chat.id}/message`, { text });
  return {
    run, say,
    rows: (kind) => store.listRunSteps(id).filter((s) => s.kind === kind),
    told: (node) => store.listRunSteps(id).filter((s) => s.kind === "step" && s.nodeId === node).map((s) => s.detail.prompt),
    waits: (node) => waitForTruthy(() => run().status === "waiting" && run().nodeId === node, `the run waits at ${node}`),
    /** Answers the question or the hold the run waits at. */
    answer: async (node, text) => { await waitForTruthy(() => run().status === "waiting" && run().nodeId === node, `the run waits at ${node}`); await say(text); },
    over: async () => { await waitForTruthy(() => !store.workflowOpen(run()), "the run is over"); return run().status; },
  };
}
