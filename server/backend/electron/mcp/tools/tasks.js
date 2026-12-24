// MCP tool: the agent's own task list — `cbase_task_list`. The fine technical steps of ONE run (the agenda is the plan across
// sessions, tools/agenda.js). Provider-neutral on purpose: Claude, Codex and the loop engine get the same tool, so the list no
// longer depends on what a CLI offers in a given version (the Claude CLI dropped TaskCreate/TaskUpdate in `-p`, the engine's
// TodoWrite is gone in favour of this tool).
//
// One call carries the WHOLE list, nothing is stored: web and iOS read the current state from the last successful call of the
// main agent in the history (`taskListOf` in web/src/components/AssistantBlocks.tsx and mobile ChatToolRows.swift) and show it
// in the bar above the composer; a subagent's list stays in its fold. The answer is a short count, the model already holds the
// list it sent.
//
// Who sees it: every run with the full catalog (main agent, subagents of every depth, workflow agents); locked for the outer loop
// (../visibility.js OUTER_LOOP_LOCKED — no session there whose steps a human could follow). The group stands LAST in the catalog
// (../catalog.js): the prefix before it stays the same for every run. Description fixed (prompt cache).

export const TASK_STATUS = Object.freeze(["pending", "in_progress", "completed"]);
export const TASK_LIST_MAX = 50;
export const TASK_TEXT_MAX = 200;

const text = (v, field, i) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`tasks[${i}].${field} must be a non-empty string`);
  const t = v.trim();
  if (t.length > TASK_TEXT_MAX) throw new Error(`tasks[${i}].${field} has ${t.length} characters (at most ${TASK_TEXT_MAX})`);
  return t;
};

/** The list of a call, checked — throws with the first violation. Exported for the test. */
export function readTaskList(a) {
  const tasks = a?.tasks;
  if (!Array.isArray(tasks)) throw new Error("tasks must be an array (an empty array clears the list)");
  if (tasks.length > TASK_LIST_MAX) throw new Error(`${tasks.length} tasks (at most ${TASK_LIST_MAX}); merge small steps`);
  return tasks.map((t, i) => {
    if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`tasks[${i}] must be an object`);
    if (!TASK_STATUS.includes(t.status)) throw new Error(`tasks[${i}].status must be one of ${TASK_STATUS.join(", ")}`);
    return {
      content: text(t.content, "content", i),
      status: t.status,
      ...(t.activeForm != null && t.activeForm !== "" ? { activeForm: text(t.activeForm, "activeForm", i) } : {}),
    };
  });
}

const taskTools = [
  {
    name: "cbase_task_list",
    description: "Sets your task list for the current work: the fine steps of this session, shown to the user above the composer."
      + " Every call sends the WHOLE list and replaces the previous one; an empty list clears it."
      + " Use it for work with three or more steps; keep exactly one step in_progress, mark it completed as soon as it is done, then start the next."
      + " The agenda (if this chat has one) stays the plan across sessions; this list is the steps within one.",
    inputSchema: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          maxItems: TASK_LIST_MAX,
          description: "The whole list in order",
          items: {
            type: "object",
            properties: {
              content: { type: "string", description: `The step, imperative (\"Run the tests\"), at most ${TASK_TEXT_MAX} characters` },
              status: { type: "string", enum: [...TASK_STATUS] },
              activeForm: { type: "string", description: "Optional: shown while the step is in_progress (\"Running the tests\")" },
            },
            required: ["content", "status"],
          },
        },
      },
      required: ["tasks"],
    },
    readAsSent: ["tasks"], // web/src/lib/task-list.ts, iOS ChatToolRows.swift, server/runs/compaction-attachments.js lastTaskList
    handler: async (a) => {
      const tasks = readTaskList(a);
      const count = (s) => tasks.filter((t) => t.status === s).length;
      if (!tasks.length) return { ok: true, tasks: 0, hint: "Task list cleared." };
      return { ok: true, tasks: tasks.length, completed: count("completed"), inProgress: count("in_progress"), pending: count("pending") };
    },
  },
];

export { taskTools };
