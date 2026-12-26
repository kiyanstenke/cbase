// A question card and a crash of the server in the turn that asked it (runs/resume.js). The restart deletes what the broken turn wrote,
// the card with it, and runs the turn again. The bell must not go on asking for a card that is gone, and the question the repeated turn
// asks stands once. Real server as a process of its own, faked providers (chat-tree-harness.mjs).
//
//   (1) Claude, Codex, OpenRouter: after the restart exactly the notice of the card that is there is open
//   (2) a scheduled run: the same, and nobody says that the next one begins
//
// Counter-tests (sabotage => red):
//   resume.js: resolveNotices not called                              => (1), (2)
//
// Run:  node --test --test-reporter=tap server/backend/test/ask-restart.test.js
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { T } from "../electron/server/i18n.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const ASK = ["tool", "cbase_ask", { questions: [{ header: "Color", question: "Which color?", options: [{ label: "Red" }, { label: "Blue" }] }] }];
const openNotices = async (call, chatId) => (await call("GET", "/api/services/events")).body.events.filter((n) => n.kind === "question" && !n.resolved && n.chatId === chatId).map((n) => n.requestId);
const cards = async (call, chatId) => (await call("GET", `/api/chats/${chatId}/log`)).body.filter((r) => r.role === "ask").map((r) => JSON.parse(r.text).requestId);

for (const p of PROVIDERS) {
  test(`(1) ${p}: after a crash only the card that is there is asked for`, async () => {
    await withProviders(async ({ call, chatAt, crash, gate, waitForQuiet, waitForTruthy, write }) => {
      const chat = await chatAt(p);
      await write(chat.id, [ASK, ["gate", "g"], ["say", "asked"]]);
      await gate.reached("g");
      const before = await waitForTruthy(async () => { const c = await cards(call, chat.id); return c.length === 1 && c; }, "the card");
      assert.deepEqual(await openNotices(call, chat.id), before, "the instrument: its notice");
      await crash();
      const after = await waitForTruthy(async () => { const c = await cards(call, chat.id); return c.length === 1 && c[0] !== before[0] && c; }, "the repeated turn asks again");
      assert.deepEqual(await openNotices(call, chat.id), after);
      gate.open("g");
      await waitForQuiet();
      assert.deepEqual(await openNotices(call, chat.id), after, "and it stays open until it is answered");
    }, { childProcess: true });
  });
}

// Not Codex: the task of a job stands at the head of its thread, and its fake reads its plan only from the latest input.
for (const p of PROVIDERS.filter((x) => x !== "codex")) {
  test(`(2) ${p}: a scheduled run goes on after a crash, no next one is announced`, async () => {
    await withProviders(async ({ call, crash, gate, waitForQuiet, waitForTruthy, ws }) => {
      const url = `/api/workspaces/${ws.id}/scheduled`;
      const made = await call("POST", url, { name: "Job", instructions: plan([ASK, ["gate", "g"], ["say", "asked"]]), cadence: "daily", plan: { clockTime: "22:00" }, timeZone: "Europe/Berlin", provider: p, model: MODEL[p].split("::")[1], permissionMode: "bypassPermissions" });
      const { chat, job } = made.body;
      assert.ok(chat && job, JSON.stringify(made.body));
      await call("POST", `${url}/${job.id}/run`, {});
      await gate.reached("g");
      const before = await waitForTruthy(async () => { const c = await cards(call, chat.id); return c.length === 1 && c; }, "the card");
      await crash();
      const after = await waitForTruthy(async () => { const c = await cards(call, chat.id); return c.length === 1 && c[0] !== before[0] && c; }, "asked again");
      gate.open("g");
      await waitForQuiet();
      const log = (await call("GET", `/api/chats/${chat.id}/log`)).body;
      assert.deepEqual(log.filter((r) => r.text.includes(T("The open question was closed — the next scheduled run begins."))), []);
      assert.deepEqual(await openNotices(call, chat.id), after);
    }, { childProcess: true });
  });
}
