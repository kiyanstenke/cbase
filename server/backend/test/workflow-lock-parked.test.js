// A chat whose workflow waits for a lock gets a message, and the message is parked at the usage limit. Parked is like running: the workflow
// waits behind it, else its first step would clear the chat's wait row and the message would never run, without a word. Real server, real cbase
// MCP server, played Claude (chat-tree-harness.mjs). The limit's reset stands an hour ahead; the test fires the continuation itself.
//   (1) the lock becomes free: the workflow stays behind the message and says so; the message runs, then the workflow
//   (2) starting one by hand (POST /workflow) is refused while a message is parked
//
// Sabotages, each seen red: startMayRun without turnParked ⇒ (1); the route without the check ⇒ (2).
import assert from "node:assert/strict";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { wakeGraphStarts } from "../electron/server/workflows/graph-start.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { plan, withProviders } from "./chat-tree-harness.mjs";
import { inARow, newFlow, step } from "./flow-steps.mjs";

const parkedMessage = async (ctx, chat) => {
  const reset = new Date(Date.now() + 3_600_000).toISOString();
  await ctx.call("POST", `/api/chats/${chat.id}/message`, { text: `FIX-THE-LOGIN ${plan([["fail", `Claude usage limit reached · resets at ${reset}`, "once"], ["say", "LOGIN-FIXED"]])}` });
  await waitForTruthy(() => store.getPendingResume(chat.id), "the message is parked");
};
const turns = (ctx) => ctx.turns().map((t) => /FIX-THE-LOGIN|BUILD|\/workflow:|cbase_workflow_start/.exec(t.text)?.[0]);

test("(1) the workflow that waits for its lock starts behind the parked message", () => withProviders(async (ctx) => {
  const a = await ctx.chatAt("claude", { title: "A" }), b = await ctx.chatAt("claude", { title: "B" });
  newFlow(ctx.ws, "Release", inARow(step("n1", "BUILD", "built", [["gate", "build"]])), {}, { scope: "workflow" });
  const short = (await ctx.call("GET", `/api/chats/${a.id}/workflows`)).body[0].shortName;
  const go = (chat) => ctx.call("POST", `/api/chats/${chat.id}/message`, { text: `/workflow:${short} go ${plan([["tool", "cbase_workflow_start", { workflow: short, input: "go" }], ["say", "started"]])}` });
  const row = async () => (await ctx.call("GET", `/api/chats/${b.id}/graph-workflows`)).body.runs[0];
  await go(a);
  await ctx.gate.reached("build");
  await go(b);
  await waitForTruthy(async () => (await row())?.state === "waiting_lock", "B waits for the lock");
  await parkedMessage(ctx, b);
  const before = ctx.turns().length;
  ctx.gate.open("build");
  await waitForTruthy(() => !store.workflowOpen(store.getWorkflowRun(a.id)), "A is over");
  wakeGraphStarts();
  assert.deepEqual([(await row()).state, store.getWorkflowRun(b.id)], ["waiting_lock", undefined]);
  assert.equal((await row()).reason, T("waiting until the message held at the usage limit has run"));
  assert.ok(store.getPendingResume(b.id), "the message still waits");

  await ctx.call("POST", `/api/chats/${b.id}/auto-continue/now`, {});
  await waitForTruthy(() => store.getWorkflowRun(b.id)?.status === "done", "B's workflow runs");
  assert.deepEqual(turns(ctx).slice(before), ["FIX-THE-LOGIN", "BUILD"]);
  assert.equal(store.getPendingResume(b.id), null);
}));

test("(2) a start by hand is refused while a message is parked", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  const flow = newFlow(ctx.ws, "Release", inARow(step("n1", "BUILD")));
  await parkedMessage(ctx, chat);
  const r = await ctx.call("POST", `/api/chats/${chat.id}/workflow`, { workflowId: flow.id, input: "" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.ok(store.getPendingResume(chat.id));
}));
