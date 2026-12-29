// The agent's task list in the bar above the composer — web side. No browser: lib/task-list.ts, compiled with the local tsc:
//   1. the last successful `cbase_task_list` call is the list (any prefix, Claude/Codex `mcp__cbase__…`, the engine bare); a
//      failed call does not count, an empty list clears it, a call still streaming (no `tasks` yet) keeps the last list;
//   2. a history without `cbase_task_list` still derives the Claude CLI's TaskCreate/TaskUpdate (older chats);
//   3. AssistantBlocks hides the call from the history (it lives in the bar) and ChatStage feeds the bar from it.
//
// Counter-tests: `taskListOf` returning null => "last call" red; dropping `isTaskListTool(...)` from `isTaskCall` => "last call"
// and "hidden" red; `!bl.resultIsError` dropped from `isTaskCall` => "last call" red (the failed call wins).
//
// Run:  node --test --test-reporter=tap web/test/task-list.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-task-list-"));
after(() => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ } });

execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "task-list.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const { nativeTaskList, isTaskCall } = await import(pathToFileURL(path.join(out, "task-list.js")).href);

const call = (name, tasks, extra = {}) => ({ kind: "tool", name, input: { tasks }, ...extra });

test("last call: the last successful cbase_task_list is the list, under every prefix; a failed one does not count", () => {
  const first = [{ content: "Read the code", status: "in_progress" }, { content: "Write the test", status: "pending" }];
  const second = [{ content: "Read the code", status: "completed" }, { content: "Write the test", status: "in_progress", activeForm: "Writing the test" }];
  const blocks = [
    call("mcp__cbase__cbase_task_list", first),
    { kind: "text", text: "between" },
    call("cbase_task_list", second),
    call("mcp__cbase__cbase_task_list", [{ content: "garbage", status: "pending" }], { resultIsError: true }),
  ];
  assert.deepEqual(nativeTaskList(blocks), [
    { id: "0:Read the code", content: "Read the code", status: "completed", activeForm: undefined },
    { id: "1:Write the test", content: "Write the test", status: "in_progress", activeForm: "Writing the test" },
  ]);
  assert.deepEqual(nativeTaskList(blocks.slice(0, 1)).map((t) => t.id), nativeTaskList(blocks.slice(0, 3)).map((t) => t.id),
    "a status change keeps the ids (no flicker on ticking)");
  assert.deepEqual(nativeTaskList([...blocks, call("mcp__cbase__cbase_task_list", [])]), [], "an empty list clears it");
  // While a call streams, the engine announces it with `input: {}` (providers/contract.js toolStart): it must not empty the bar.
  const streaming = { kind: "tool", name: "mcp__cbase__cbase_task_list", input: {} };
  assert.deepEqual(nativeTaskList([...blocks, streaming]).map((t) => t.status), ["completed", "in_progress"], "a call still streaming keeps the last list (no blink on check-off)");
  assert.deepEqual(nativeTaskList([{ kind: "tool", name: "cbase_task_list" }]), [], "a lone call without input is no list yet");
  // The iOS mirror carries the same guard (ChatToolRows.swift taskListOf).
  const swift = fs.readFileSync(path.join(webDir, "..", "mobile", "CbaseMobile", "Chat", "ChatToolRows.swift"), "utf8");
  assert.ok(swift.includes('isTaskListTool($0.toolName) && $0.input?["tasks"]?.arrayValue != nil })'), "iOS: a streaming call does not count either");
  assert.deepEqual(nativeTaskList([call("mcp__cbase__cbase_task_list", [{ status: "pending" }, null, { content: "ok", status: "pending" }])]).map((t) => t.content), ["ok"], "items without text drop out");
  assert.equal(isTaskCall(call("mcp__cbase__cbase_task_listing", [])), false, "only the exact name");
  assert.equal(isTaskCall(call("mcp__cbase__cbase_task_list", [], { resultIsError: true })), false, "a failed call stays an ordinary block");
});

test("older histories: without cbase_task_list the Task* sequence is still derived", () => {
  const blocks = [
    { kind: "tool", name: "TaskCreate", input: { subject: "A" }, result: "Task #1 created successfully: A" },
    { kind: "tool", name: "TaskCreate", input: { subject: "B" }, result: "Task #2 created successfully: B" },
    { kind: "tool", name: "TaskUpdate", input: { taskId: "1", status: "completed" } },
  ];
  assert.deepEqual(nativeTaskList(blocks).map((t) => [t.id, t.content, t.status]), [["1", "A", "completed"], ["2", "B", "pending"]]);
  assert.deepEqual(nativeTaskList([...blocks, call("mcp__cbase__cbase_task_list", [{ content: "C", status: "pending" }])]).map((t) => t.content), ["C"],
    "a cbase_task_list call replaces the older form");
});

test("hidden: the history skips the call, the bar reads it", () => {
  const blocks = fs.readFileSync(path.join(webDir, "src", "components", "AssistantBlocks.tsx"), "utf8");
  assert.match(blocks, /if \(bl\.kind === "tool" && isTaskCall\(bl\)\) return;/, "the history skips task calls");
  assert.match(blocks, /!isTaskCall\(bl\) &&/, "task calls never join a summary row");
  const stage = fs.readFileSync(path.join(webDir, "src", "components", "chat", "ChatStage.tsx"), "utf8");
  assert.match(stage, /nativeTaskList\(/, "the stage feeds the bar");
  assert.match(stage, /<NativeTaskBar tasks=\{nativeTasks\} running=\{busy \|\| waiting\} \/>/, "and says whether the chat is at work");
  const swift = (f) => fs.readFileSync(path.join(webDir, "..", "mobile", "CbaseMobile", "Chat", f), "utf8");
  assert.match(swift("ChatComposer.swift"), /NativeTaskBar\(tasks: model\.nativeTasks, running: model\.busy \|\| model\.waiting\)/, "iOS too");
  assert.match(swift("ChatToolRows.swift"), /if running, !reduceMotion \{\s*PhaseAnimator/, "and its ring stands still then");
  assert.match(swift("ChatToolRows.swift"), /TodoListView\(todos: todos, running: live\)/, "the list in the history turns the same ring, as long as its turn runs");
  assert.equal(isTaskCall(call("mcp__cbase__cbase_task_list", [])), true);
});

// 4. The item in work turns a ring (as iOS `TaskActiveSpinner`), not a pulsing dot in a box: a transform the compositor runs,
// still under reduced motion, labelled for screen readers. It turns only while a turn runs: an agent that waits for a timer leaves its
// item open, and the endless animation kept the window drawing for as long. Counter-tests: the old `animate-pulse` dot back => red; the
// ring turning without asking `running`, or the stage passing `busy` alone => red.
test("item in work: a turning ring, not a pulsing dot", () => {
  const src = fs.readFileSync(path.join(webDir, "src", "components", "AssistantBlocks.tsx"), "utf8");
  const bar = src.slice(src.indexOf("export function NativeTaskBar"), src.indexOf("// ── Thinking block"));
  assert.ok(bar.length > 100, "NativeTaskBar found");
  const mark = bar.slice(bar.indexOf("{active ? ("), bar.indexOf(") : (", bar.indexOf("{active ? (")));
  assert.match(mark, /<svg[^>]*data-task-active/, "the active mark is its own svg");
  assert.match(mark, /\$\{running \? "motion-safe:animate-spin" : ""\}/, "it turns only while a turn runs, and stands still under reduced motion");
  assert.match(mark, /<circle[^>]*strokeOpacity/, "a faint ring");
  assert.match(mark, /<path[^>]*strokeLinecap="round"/, "with a short arc on it");
  assert.match(mark, /aria-label=\{t\("In progress"\)\}/, "named for screen readers");
  assert.doesNotMatch(bar.replace(/\/\/.*$/gm, ""), /animate-pulse/, "no pulsing dot (repaints every frame)");
});
