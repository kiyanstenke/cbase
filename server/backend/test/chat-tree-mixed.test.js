// A tree across providers, its permission modes, its scheduled jobs and a crash (chat-tree-harness.mjs; the promises one by one:
// chat-tree-providers.test.js).
//
//   (1) Claude leads Codex leads OpenRouter, and the other way round: every report climbs one step, the lead reads each once; the tree
//       knows all of them, with provider, state and report; stopping the middle one leaves the others alone
//   (2) in none of the four permission modes stands a chat of a tree at a card: starting a child, its plan, its report, the lead's
//       message to it — the same at all three providers
//   (3) a crash in the middle of a child's turn: every report arrives once, at Codex and OpenRouter as at Claude (chat-tree-restart)
//   (4) the date the loop engine tells the model is the one of the workspace's time zone, in a scheduled run the job's
//   (5) a scheduled run that failed says why, at every provider
//
// Counter-tests (sabotage ⇒ red):
//   permission-gate.js: cbase_child_chat / cbase_task_list not in CBASE_NEVER_ASKS          => (2) openrouter
//   engine.js todayIso: the date of UTC, or of the machine                                  => (4)
//   agents.js: the job's zone not handed to a subagent                                       => (4)
//   do-run.js: the reason only from stderr                                                  => (5) claude
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { cadenceOff, nextOccurrence } from "../electron/server/scheduled/cadence.js";
import { scheduledTick } from "../electron/server/scheduled/tick.js";
import { pendingPermissions } from "../electron/server/runs/approvals.js";
import { running } from "../electron/server/runs/state.js";
import { rememberTimeZone } from "../electron/server/workspaces/timeZone.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

for (const [top, middle, low] of [["claude", "codex", "openrouter"], ["openrouter", "claude", "codex"], ["codex", "openrouter", "claude"]]) {
  test(`(1) ${top} leads ${middle} leads ${low}`, async () => {
    await withProviders(async ({ chatAt, kid, call, reports, gate, turns, waitForTruthy, waitForQuiet }) => {
      const lead = await chatAt(top);
      const m = await kid(lead.id, "Middle", [["gate", "m"], ["say", "m"]], { model: MODEL[middle], role: "ROLE-M" });
      await gate.reached("m");
      const l = await kid(m.id, "Low", [["report", "done", "LOW-RESULT"], ["say", "l"]], { model: MODEL[low] });
      const side = await kid(lead.id, "Side", [["gate", "s"], ["report", "question", "WHICH?"], ["say", "s"]], { model: MODEL[low] });
      await gate.reached("s");
      gate.open("m");
      await waitForTruthy(() => turns().some((t) => t.p === middle && t.text.includes("LOW-RESULT")), "the middle one reads it");
      const members = (await call("GET", `/api/chats/${side.id}/tree`)).body.members;
      assert.deepEqual(members.map((x) => [x.id, x.provider, x.depth]).sort(), [[lead.id, top, 0], [m.id, middle, 1], [l.id, low, 2], [side.id, low, 1]].sort());
      assert.equal(members.find((x) => x.id === l.id).report.text, "LOW-RESULT");
      await waitForTruthy(() => !running.has(m.id), "the middle one rests");

      await call("POST", `/api/chats/${lead.id}/agent/send`, { from: "agent", to: `chat:${m.id}`, message: plan([["gate", "m2"], ["say", "x"]]) });
      await gate.reached("m2");
      assert.equal((await call("POST", `/api/chats/${lead.id}/child-chats/${m.id}/stop`, {})).body.stopped, true);
      await waitForTruthy(() => !running.has(m.id), "stopped");
      assert.equal(running.has(side.id), true, "its sibling works on");
      gate.open("s");
      await waitForQuiet();
      const got = await reports(lead.id);
      assert.deepEqual(got.filter((r) => r.state).map((r) => [r.address, r.state, r.text]), [[`chat:${side.id}`, "question", "WHICH?"]]);
      assert.equal(got.filter((r) => r.text.includes("LOW-RESULT")).length, 0, "the grandchild's report went to its parent");
      assert.deepEqual((await reports(m.id)).map((r) => [r.address, r.text]), [[`chat:${l.id}`, "LOW-RESULT"]]);
      assert.equal(turns().filter((t) => t.p === top && t.text.includes("WHICH?")).length, 1, "read once");
    });
  });
}

for (const p of PROVIDERS) {
  test(`(2) ${p}: no permission mode puts the work of a tree behind a card`, async () => {
    await withProviders(async ({ chatAt, write, reports, calls, waitForTruthy, waitForQuiet }) => {
      for (const permissionMode of ["plan", "default", "acceptEdits", "bypassPermissions"]) {
        const lead = await chatAt(p, { title: `Lead ${permissionMode}`, permissionMode });
        const before = calls().length;
        const task = plan([["tool", "cbase_task_list", { tasks: [{ content: "Look", status: "completed" }] }], ["tool", "cbase_agenda", {}], ["send", `chat:${lead.id}`, "ON-IT"], ["report", "done", "RESULT"], ["say", "x"]]);
        await write(lead.id, [["tool", "cbase_child_chat", { action: "start", title: "Kid", model: MODEL[p], task }], ["tool", "cbase_child_chat", { action: "list" }], ["say", "x"]]);
        const cards = () => [...pendingPermissions.values()];
        const done = async () => (await reports(lead.id)).length > 0 || cards().length > 0 || calls().slice(before).some((c) => c.error);
        await waitForTruthy(done, `${p}, ${permissionMode}`);
        assert.equal(cards().length, 0, `${permissionMode}: no card`);
        await waitForQuiet();
        const [kid] = store.childChatIds(lead.id);
        assert.equal(store.getChat(kid).permissionMode, permissionMode, "the child works in the mode of its parent");
        assert.deepEqual(calls().slice(before).filter((c) => c.error), [], permissionMode);
        assert.equal(calls().length - before, 6, permissionMode);
        assert.deepEqual((await reports(lead.id)).map((r) => [r.state, r.text]), [["done", "RESULT"]], permissionMode);
      }
    });
  });

  test(`(5) ${p}: a scheduled run that failed says why`, async () => {
    await withProviders(async ({ chatAt, ws, waitForQuiet }) => {
      const chat = await chatAt(p);
      const job = scheduled(chat, ws, plan([["fail", "BOOM-REASON"]]), "UTC");
      scheduledTick();
      await waitForQuiet();
      const [run] = store.listScheduledRuns(job.id, { limit: 5 });
      assert.equal(run.status, "error", JSON.stringify(run));
      assert.match(run.error, /BOOM-REASON/);
      assert.doesNotMatch(run.error, /no stderr/);
    });
  });

  if (p !== "claude") test(`(3) ${p}: a crash in the middle of a child's turn, every report once`, async () => {
    await withProviders(async ({ chatAt, kid, reports, gate, crash, waitForTruthy, waitForQuiet }) => {
      const lead = await chatAt(p);
      const a = await kid(lead.id, "Anna", [["report", "done", "RESULT-A"], ["gate", "a"], ["say", "a"]], { model: MODEL[p] });
      await gate.reached("a");
      await crash();
      gate.open("a");
      await waitForTruthy(async () => (await reports(lead.id)).length > 0, "the report");
      await waitForQuiet();
      assert.deepEqual((await reports(lead.id)).map((r) => [r.address, r.state, r.text]), [[`chat:${a.id}`, "done", "RESULT-A"]]);
    }, { childProcess: true });
  });
}

/** A daily job of `chat` whose occurrence is due. */
function scheduled(chat, ws, instructions, timeZone) {
  const clockTime = new Date(Date.now() - 3_600_000).toLocaleTimeString("de-DE", { timeZone, hour: "2-digit", minute: "2-digit" });
  const r = cadenceOff("daily", { clockTime }, { timeZone });
  const raw = { id: crypto.randomUUID(), workspaceId: ws.id, instructions, cadence: "daily", plan: r.plan, cron: r.cron, oneTimeAt: r.oneTimeAt, timeZone, createdAt: Date.now() - 9 * 86_400_000 };
  store.createScheduledJob({ ...raw, nextAt: nextOccurrence({ ...raw }, Date.now() - 4 * 86_400_000) });
  store.updateChat(chat.id, { jobId: raw.id });
  return raw;
}

test("(4) openrouter: today is today in the workspace's zone, in a scheduled run in the job's", async () => {
  await withProviders(async ({ chatAt, ws, write, turns, waitForQuiet }) => {
    // 25 hours apart: at least one of them has another date than the machine, and never the same as the other.
    const EAST = "Pacific/Kiritimati", WEST = "Pacific/Midway";
    const dayIn = (timeZone) => new Date().toLocaleDateString("sv-SE", { timeZone });
    const told = () => /\[Today is ([\d-]+)\.\]/.exec((turns().findLast((t) => t.sub) || turns().at(-1)).text)?.[1];
    const holds = async (zone, act) => { const before = dayIn(zone); await act(); await waitForQuiet(); assert.ok([before, dayIn(zone)].includes(told()), `${zone}: ${told()}`); };
    for (const [zone, other] of [[EAST, WEST], [WEST, EAST]]) {
      rememberTimeZone(ws.id, zone);
      const chat = await chatAt("openrouter");
      await holds(zone, () => write(chat.id, [["say", "x"]]));
      const job = await chatAt("openrouter");
      scheduled(job, ws, plan([["say", "NIGHTLY"]]), other);
      await holds(other, () => scheduledTick());
    }
    // Its subagent as well.
    const job = await chatAt("openrouter");
    scheduled(job, ws, plan([["tool", "cbase_agent", { description: "look", prompt: "what day is it?", run_in_background: false }], ["say", "NIGHTLY"]]), EAST);
    await holds(EAST, () => scheduledTick());
    assert.ok(turns().some((t) => t.sub));
  });
});
