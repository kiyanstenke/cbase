// A scheduled run that waits with cbase_wakeup ("still running, I look again in 20 minutes") lasts until the turn the wakeup starts, like one
// that waits with a monitor: its result is what the run and the notification say. Real server, real cbase MCP server, played providers
// (chat-tree-harness.mjs); the wakeup stands an hour ahead and is fired by the seam wakeupNow.
//   (1) in a chat of each provider: the run stays open behind the interim answer, also over a turn of the human in between, and closes with the
//       result, with ONE notification
//   (2) the human stops the wakeup: nothing more comes, the run closes with the last answer
//   (3) a restart: the wakeup survives, and so does the run, also when the wakeup has fired and stands in the queue
//   (4) a wakeup from before the run is none of its work
//
// Sabotages, each seen red: scheduledEndHook without wakeupToCome ⇒ (1)(2)(3); scheduledWorkEnd without it ⇒ (1)(2)(3); no observeWakeup in
// scheduled/run.js ⇒ (2); workGoesOn in tick.js without it ⇒ (3), without the queued one ⇒ (3) the
// second; wakeupToCome without `startedAt` ⇒ (4).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { pendingRunInputs } from "../electron/server/runs/state.js";
import { wakeupNow, wakeupOf } from "../electron/server/runs/wakeup.js";
import { restartGraceCycles } from "../electron/server/server.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const WAKEUP = ["tool", "cbase_wakeup", { delaySeconds: 3600, prompt: `LOOK-AGAIN ${plan([["say", "DEPLOYMENT FAILED"]])}`, reason: "deployment" }];

/** A job whose occurrence follows `ops`, and its run started by hand. */
async function occurrence(ctx, provider, ops, before = async () => {}) {
  const [, model] = MODEL[provider].split("::"), url = `/api/workspaces/${ctx.ws.id}/scheduled`;
  const { job, chat } = (await ctx.call("POST", url, { name: "Watch", instructions: plan(ops), cadence: "daily", plan: { clockTime: "08:00" }, timeZone: "Europe/Berlin", provider, model, permissionMode: "bypassPermissions" })).body;
  await before(chat);
  await ctx.call("POST", `${url}/${job.id}/run`, {});
  const run = () => store.getScheduledRun(id), id = (await ctx.call("GET", `${url}/${job.id}/runs`)).body.items[0].id;
  const said = (text) => waitForTruthy(async () => (await ctx.call("GET", `/api/chats/${chat.id}/log`)).body.some((m) => m.role === "assistant" && m.text === text), `"${text}" is said`);
  const turnsOver = () => waitForTruthy(async () => (await ctx.call("GET", "/api/runs/active")).body.runs === 0, "no turn runs");
  return {
    chat, run, said, turnsOver,
    closed: async () => { await waitForTruthy(() => run().status !== "open", "the run closes"); return [run().status, run().short]; },
    notices: () => getMonitorEvents(0).filter((n) => n.chatId === chat.id && n.kind === "schedule").map((n) => n.body),
  };
}
const INTERIM = [WAKEUP, ["say", "STILL RUNNING"]];

for (const provider of PROVIDERS) {
  test(`(1) ${provider}: the run lasts until the woken turn`, () => withProviders(async (ctx) => {
    const o = await occurrence(ctx, provider, INTERIM);
    await o.said("STILL RUNNING");
    await o.turnsOver();
    assert.equal(o.run().status, "open", `closed with the interim answer: ${JSON.stringify(o.run())}`);
    await ctx.write(o.chat.id, [["say", "NOT YET"]]);
    await o.said("NOT YET");
    await o.turnsOver();
    assert.deepEqual([o.run().status, o.notices()], ["open", []]);
    assert.equal(wakeupNow(o.chat.id), true);
    assert.deepEqual(await o.closed(), ["ok", "DEPLOYMENT FAILED"]);
    assert.deepEqual(o.notices(), ["DEPLOYMENT FAILED"]);
  }));
}

test("(2) the human stops the wakeup", () => withProviders(async (ctx) => {
  const o = await occurrence(ctx, "claude", INTERIM);
  await o.said("STILL RUNNING");
  await o.turnsOver();
  assert.equal(o.run().status, "open");
  await ctx.call("POST", `/api/chats/${o.chat.id}/wakeup/stop`, { from: "human" });
  assert.deepEqual(await o.closed(), ["ok", "STILL RUNNING"]);
}));

test("(3) a restart while the wakeup is set", () => withProviders(async (ctx) => {
  process.env.CBASE_RESTART_GRACE_MS = "0"; // the harness puts it back
  const o = await occurrence(ctx, "claude", INTERIM);
  await o.said("STILL RUNNING");
  await o.turnsOver();
  const n = restartGraceCycles();
  await ctx.restart({ withBackground: true, stopNothing: true });
  await waitForTruthy(() => restartGraceCycles() > n, "after the start");
  assert.equal(o.run().status, "open", JSON.stringify(o.run()));
  assert.equal(wakeupNow(o.chat.id), true);
  assert.deepEqual(await o.closed(), ["ok", "DEPLOYMENT FAILED"]);
}));

test("(3) a restart while the fired wakeup waits in the queue", () => withProviders(async (ctx) => {
  process.env.CBASE_RESTART_GRACE_MS = "0";
  const o = await occurrence(ctx, "claude", INTERIM);
  await o.said("STILL RUNNING");
  await ctx.write(o.chat.id, [["say", "NOT YET"]]);
  await o.said("NOT YET");
  await o.turnsOver();
  const hold = path.join(ctx.root, "hold-summary");
  fs.writeFileSync(hold, "");
  const compaction = ctx.call("POST", `/api/chats/${o.chat.id}/compact`, {}).catch(() => {});
  await ctx.gate.reached("summary");
  assert.equal(wakeupNow(o.chat.id), true);
  assert.equal(pendingRunInputs.get(o.chat.id)?.[0]?.cause, "wakeup", "it waits behind the compaction");
  fs.rmSync(hold);
  const n = restartGraceCycles();
  await ctx.restart({ withBackground: true, stopNothing: true });
  await waitForTruthy(() => restartGraceCycles() > n, "after the start");
  assert.equal(o.run().status, "open", JSON.stringify(o.run()));
  ctx.gate.open("summary"); // the harness restarts in one process: the compaction still counts as running until it ends
  assert.deepEqual(await o.closed(), ["ok", "DEPLOYMENT FAILED"]);
  await compaction;
}));

test("(4) a wakeup from before the run", () => withProviders(async (ctx) => {
  const o = await occurrence(ctx, "claude", [["say", "ALL FINE"]], async (chat) => {
    await ctx.write(chat.id, [WAKEUP, ["say", "set"]]);
    await waitForTruthy(() => wakeupOf(chat.id), "the wakeup is set");
    await waitForTruthy(async () => (await ctx.call("GET", "/api/runs/active")).body.runs === 0, "no turn runs");
  });
  assert.deepEqual(await o.closed(), ["ok", "ALL FINE"]);
  assert.ok(wakeupOf(o.chat.id));
}));
