/**
 * The agent's task list as the bar above the composer shows it (components/AssistantBlocks.tsx NativeTaskBar), derived from
 * the history. The source for every provider is `cbase_task_list` (server/backend/electron/mcp/tools/tasks.js): one call
 * carries the WHOLE list, the last successful call is the current state. Older histories carry the Claude CLI's
 * TaskCreate/TaskUpdate (one task per call, the id only in the result); they are still derived when no `cbase_task_list` call
 * exists. Mirrored in mobile ChatToolRows.swift `nativeTaskList`.
 *
 * A leaf module without imports (the block type is structural) — web/test/task-list.test.mjs compiles it with tsc alone.
 */

type ToolLike = { kind: string; name?: string; input?: Record<string, any>; result?: unknown; resultIsError?: boolean };

export type NativeTask = { id: string; content: string; status: string; activeForm?: string };

const TASK_TOOLS = new Set(["TaskCreate", "TaskUpdate"]);
/** `cbase_task_list` under any prefix (Claude and Codex: `mcp__cbase__…`). */
export const isTaskListTool = (name: string) => /(^|__)cbase_task_list$/.test(name);
/** A successful task call: it lives in the bar, not in the history. A failed one stays an ordinary tool block (error visible). */
export const isTaskCall = (bl?: ToolLike) =>
  Boolean(bl && bl.kind === "tool" && (TASK_TOOLS.has(bl.name || "") || isTaskListTool(bl.name || "")) && !bl.resultIsError);

// The list of the LAST `cbase_task_list` call, or null if the history has none. The id is position plus text: a status change
// keeps the key (no flicker on ticking), a reordered list re-renders — acceptable. A call whose input carries no `tasks` yet is
// still streaming (the engine announces a tool with `input: {}` before its arguments): it does not count, or the bar vanished
// for a moment on every check-off. An explicit empty list still clears it.
function taskListOf(blocks: ToolLike[]): NativeTask[] | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const bl = blocks[i];
    if (!isTaskCall(bl) || !isTaskListTool(bl.name || "")) continue;
    if (!Array.isArray(bl.input?.tasks)) continue;
    const tasks: unknown[] = bl.input!.tasks;
    const list: NativeTask[] = [];
    tasks.forEach((x, n) => {
      if (!x || typeof x !== "object") return;
      const t = x as Record<string, unknown>;
      if (typeof t.content !== "string" || !t.content) return;
      list.push({
        id: `${n}:${t.content}`,
        content: t.content,
        status: typeof t.status === "string" ? t.status : "pending",
        activeForm: typeof t.activeForm === "string" && t.activeForm ? t.activeForm : undefined,
      });
    });
    return list;
  }
  return null;
}

/** The CURRENT state of the agent's task list over the whole history (top-level blocks; a subagent's list stays in its fold). */
export function nativeTaskList(blocks: ToolLike[]): NativeTask[] {
  const listed = taskListOf(blocks);
  if (listed) return listed;
  const tasks = new Map<string, NativeTask>();
  blocks.forEach((bl, i) => {
    if (!isTaskCall(bl) || isTaskListTool(bl.name || "")) return;
    const input = bl.input || {};
    if (bl.name === "TaskCreate") {
      // Live, the block appears BEFORE its result — the id is still unknown then, and a per-position placeholder keeps the task
      // in the list anyway.
      const id = /#(\d+)/.exec(typeof bl.result === "string" ? bl.result : "")?.[1] ?? `new-${i}`;
      tasks.set(id, {
        id,
        content: String(input.subject || ""),
        status: "pending",
        activeForm: input.activeForm ? String(input.activeForm) : undefined,
      });
    } else {
      const id = String(input.taskId ?? "");
      const previous = tasks.get(id);
      if (!previous) return; // task from an earlier run — not reconstructible
      const status = String(input.status || previous.status || "pending");
      if (status === "deleted") tasks.delete(id);
      else tasks.set(id, {
        id,
        content: input.subject ? String(input.subject) : previous.content,
        status,
        activeForm: input.activeForm ? String(input.activeForm) : previous.activeForm,
      });
    }
  });
  return [...tasks.values()];
}
