// The agent's task list as ONE provider-neutral cbase tool (`cbase_task_list`, electron/mcp/tools/tasks.js) — the same for
// Claude, Codex and the loop engine. The Claude CLI no longer offers TaskCreate/TaskUpdate in `-p`, and the engine's own
// TodoWrite is gone so that there is one list, not two.
//   (1) reading the list: the whole list per call, checked field by field; an empty list clears; the answer counts.
//   (2) through the real MCP server: the main run, a depth-2 subagent with its full set and a workflow agent have it; an outer-loop
//       run does not (no session there whose steps a human could follow); a bad list comes back as an error result.
//   (3) the engine offers no task list of its own; the system prompt of every run with the full set names cbase_task_list, a run
//       with a trimmed set does not (it explains no tool the run lacks).
//
// Counter-proofs (one sabotage each):
//   readTaskList without the status check                  => (1) red ("unknown status")
//   catalog.js without `...taskTools`                     => (2) red (main run without the tool)
//   "cbase_task_list" removed from OUTER_LOOP_LOCKED       => (2) red (outer loop has it)
//   TodoWrite back in tool-runtime.js TOOL_DEFS            => (3) red
//   TASK_LIST_SET dropped from buildSystemPrompt           => (3) red
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { TASK_LIST_MAX, TASK_TEXT_MAX, readTaskList, taskTools } from "../electron/mcp/tools/tasks.js";
import { CATALOG_NAMES } from "../electron/mcp/catalog.js";
import { builtinToolDefs } from "../electron/server/providers/tool-runtime.js";
import { buildSystemPrompt } from "../electron/server/runs/system-prompt.js";

const MCP_SCRIPT = fileURLToPath(new URL("../electron/mcp/cbase-mcp.js", import.meta.url));
const NAME = "cbase_task_list";

// One MCP session: initialize, then the given requests; resolves with the results by id.
function mcp(env, requests) {
  return new Promise((resolve, reject) => {
    const empty = { CBASE_TOOLS: undefined, CBASE_TOOLSET: undefined, CBASE_SKILLS: undefined, CBASE_AGENT_DEPTH: undefined, CBASE_SCHEMA: undefined, CBASE_WORKFLOW_AGENT: undefined, CBASE_OUTER_LOOP: undefined, CBASE_INSTANCE: undefined, CBASE_FENCE_TOKEN: undefined };
    const child = spawn(process.execPath, [MCP_SCRIPT], { env: { ...process.env, ...empty, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    const results = {};
    let buf = "";
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => { stderr += c; });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id >= 2) results[msg.id] = msg.result ?? { error: msg.error };
        if (Object.keys(results).length === requests.length) { child.kill(); resolve(results); }
      }
    });
    child.on("error", reject);
    child.on("exit", (code) => { if (code) reject(new Error(`MCP server exited with ${code}: ${stderr.trim().split("\n")[0]}`)); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
    requests.forEach((r, n) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n + 2, ...r }) + "\n"));
  });
}
const listNames = async (env) => (await mcp(env, [{ method: "tools/list", params: {} }]))[2].tools.map((t) => t.name);

test("(1) reading the list: whole list per call, checked; empty clears; the answer counts", async () => {
  const ok = readTaskList({ tasks: [
    { content: " Read the code ", status: "completed" },
    { content: "Write the test", status: "in_progress", activeForm: "Writing the test" },
    { content: "Commit", status: "pending", activeForm: "" },
  ] });
  assert.deepEqual(ok, [
    { content: "Read the code", status: "completed" },
    { content: "Write the test", status: "in_progress", activeForm: "Writing the test" },
    { content: "Commit", status: "pending" },
  ]);
  assert.deepEqual(readTaskList({ tasks: [] }), []);
  const bad = [
    [{}, /must be an array/],
    [{ tasks: "x" }, /must be an array/],
    [{ tasks: [{ content: "a", status: "done" }] }, /status must be one of/],
    [{ tasks: [{ content: "", status: "pending" }] }, /content must be a non-empty string/],
    [{ tasks: [{ content: "x".repeat(TASK_TEXT_MAX + 1), status: "pending" }] }, /at most 200/],
    [{ tasks: [null] }, /must be an object/],
    [{ tasks: Array.from({ length: TASK_LIST_MAX + 1 }, (_, i) => ({ content: `s${i}`, status: "pending" })) }, /at most 50/],
  ];
  for (const [input, error] of bad) assert.throws(() => readTaskList(input), error, JSON.stringify(input).slice(0, 60));
  const handler = taskTools[0].handler;
  assert.deepEqual(await handler({ tasks: [{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }, { content: "c", status: "pending" }] }),
    { ok: true, tasks: 3, completed: 1, inProgress: 1, pending: 1 });
  assert.equal((await handler({ tasks: [] })).tasks, 0);
});

test("(2) through the MCP server: main run, subagent and workflow agent have it, the outer loop does not; a bad list is an error result", async () => {
  // Behind it stand only the child-chat group, the question thread's HTTP tool, the sign-in, the board and the machines (mcp/tools/childchats.js, questions.js, login.js, board.js, machine.js,
  // appended later — the prefix stays).
  assert.equal(CATALOG_NAMES.at(-6), NAME, "the group stands last in the catalog but for the child chats, the question tool, the sign-in, the board and the machines (prompt prefix)");
  const full = JSON.stringify([...CATALOG_NAMES]);
  for (const [what, env] of [
    ["main run", {}],
    ["depth-2 subagent with its full list", { CBASE_AGENT_DEPTH: "2", CBASE_TOOLS: full }],
    ["workflow agent", { CBASE_WORKFLOW_AGENT: "wf-1", CBASE_AGENT_DEPTH: "1", CBASE_TOOLS: full }],
  ]) assert.ok((await listNames(env)).includes(NAME), `${what} has ${NAME}`);
  const outer = await listNames({ CBASE_OUTER_LOOP: "a0000000-0000-4000-8000-00000000000a:run-1", CBASE_TOOLS: full });
  assert.ok(outer.length > 0 && !outer.includes(NAME), "an outer-loop run does not have it");

  const r = await mcp({}, [
    { method: "tools/call", params: { name: NAME, arguments: { tasks: [{ content: "a", status: "nope" }] } } },
    { method: "tools/call", params: { name: NAME, arguments: { tasks: [{ content: "a", status: "in_progress" }] } } },
  ]);
  assert.equal(r[2].isError, true, "a bad list comes back as an error result");
  assert.match(r[2].content[0].text, /status must be one of/);
  assert.notEqual(r[3].isError, true);
  assert.deepEqual(JSON.parse(r[3].content[0].text), { ok: true, tasks: 1, completed: 0, inProgress: 1, pending: 0 });
});

test("(3) the engine has no list of its own; the system prompt names cbase_task_list only with the full set", () => {
  const engine = builtinToolDefs().map((d) => d.name);
  assert.ok(engine.length > 5 && engine.includes("Read"), "counter-check: the engine's tools are real");
  assert.equal(engine.includes("TodoWrite"), false, "the engine offers no TodoWrite");
  const fullPrompt = buildSystemPrompt("", { full: true, agenda: true });
  assert.match(fullPrompt, /^- TASK LIST \(cbase_task_list\):/m);
  assert.match(fullPrompt, /your task list \(cbase_task_list\) carries the fine technical steps/, "the agenda sentence points at the same tool");
  assert.doesNotMatch(fullPrompt, /provider's own, if you have one/);
  assert.match(buildSystemPrompt("", { full: true, agenda: false }), /cbase_task_list/, "also without the agenda");
  assert.doesNotMatch(buildSystemPrompt("own guide", { full: false }), /cbase_task_list/, "a trimmed set gets no sentence for a tool it may lack");
});
