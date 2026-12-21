// Codex 0.179.0 wraps every code-mode call of `exec --json` in an item of its own: `{ type: "tool_call", tool: "exec" }`,
// `item.started` before and `item.completed` after the calls it makes — the nested `command_execution`, `mcp_tool_call` and
// `file_change` items arrive inside it, unchanged (measured against the real CLI on a trap, 0.177.3: no wrapper, 0.179.0:
// the sequence below). The wrapper carries nothing of its own. Translated like an unknown item, it became an extra tool card
// "tool_call" with the raw item as its result, and the stall watchdog of a Codex subagent saw a call open for the whole
// script, its clock standing. connectors/codex.js `translate` drops it; the nested items stay the tool calls.
//
// Counter-proof: the `case "tool_call"` in translate removed => red (a history row names "tool_call").
//
// Run (alone): CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_SWEEP_MS=2000 CBASE_AGENT_STALL_MS=3600000
// CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/codex-tool-call-wrapper.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { fakeCodex, withAgentsServer } from "./agent-harness.mjs";

// The sequence measured at 0.179.0, in front of the harness answer: reasoning, the wrapper, inside it a shell command, the
// wrapper's end.
const WRAPPED = [
  { type: "item.started", item: { id: "item_w", type: "tool_call", tool: "exec" } },
  { type: "item.started", item: { id: "item_c", type: "command_execution", command: "echo WRAPPED-CMD", aggregated_output: "", exit_code: null, status: "in_progress" } },
  { type: "item.completed", item: { id: "item_c", type: "command_execution", command: "echo WRAPPED-CMD", aggregated_output: "WRAPPED-OUT\n", exit_code: 0, status: "completed" } },
  { type: "item.completed", item: { id: "item_w", type: "tool_call", tool: "exec" } },
];
const CODEX = fakeCodex({ text: "Codex answer" }).replace(
  'say({ type: "turn.started" });',
  `say({ type: "turn.started" });\n${WRAPPED.map((e) => `say(${JSON.stringify(e)});`).join("\n")}`);

test("Codex 0.179 tool_call wrapper: the nested command is the tool call, the wrapper leaves no trace", async () => {
  assert.ok(CODEX.includes("item_w"), "the fake carries the wrapper");
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codex-wrap-home-"));
  const before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  try {
    await withAgentsServer(async ({ base, ws, waitForLog, waitForQuiet }) => {
      const json = async (url, opts = {}) => (await fetch(url, { ...opts, headers: { "Content-Type": "application/json", Connection: "close" } })).json();
      const c = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" }) });
      await json(`${base}/api/chats/${c.id}/message`, { method: "POST", body: JSON.stringify({ text: "Run it" }) });
      const log = await waitForLog(c.id, (l) => l.some((m) => m.role === "assistant" && m.text.includes("Codex answer")));
      await waitForQuiet();
      const tools = log.filter((m) => m.role === "tool" || m.role === "tool_result");
      assert.ok(tools.some((m) => m.role === "tool" && m.text.includes("WRAPPED-CMD")), `the nested command stands as a tool call: ${JSON.stringify(tools)}`);
      assert.ok(tools.some((m) => m.role === "tool_result" && m.text.includes("WRAPPED-OUT")), "with its output");
      assert.equal(tools.filter((m) => m.text.includes("tool_call") || m.text.includes("item_w")).length, 0,
        `the wrapper must not become a tool card: ${JSON.stringify(tools)}`);
    }, { codex: CODEX });
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before;
    fs.rmSync(codexHome, { recursive: true, force: true });
  }
});
