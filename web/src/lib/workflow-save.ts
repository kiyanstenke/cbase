// Saving a workflow from an open editor (components/workflow/WorkflowEditor.tsx).
//
// - The save names the state it started from: `base` = `updatedAt` of the workflow as loaded or last saved. Was it saved elsewhere since,
//   the server answers 409 `CHANGED` with the stored workflow (`current`) and writes nothing; the editor then offers it or its own.
// - The answer describes what was SENT. A part the human changed while it was on its way keeps his state and stays unsaved
//   (`afterSaving`); only an untouched part takes the server's (normalized) one.
// - What is unsaved when the editor goes away without a question waits in memory, with the state it started from: the way back shows it
//   as unsaved, and a save elsewhere in between is noticed all the same. A reload of the page forgets it.
// A leaf module without runtime imports.
import type { Workflow, WorkflowGraph, WorkflowLock, WorkflowRunSettings } from "./api/workflows";

/** The parts of a workflow the editor changes. */
export type EditorState = { name: string; description: string; graph: WorkflowGraph; lock: WorkflowLock; run: WorkflowRunSettings };
export type Unsaved = { from: { at: number; graph: WorkflowGraph }; state: EditorState };
const waiting = new Map<string, Unsaved>();
export const keepUnsaved = (place: string, u: Unsaved): void => { waiting.set(place, u); };
/** …and forgets it: from here on the editor has it. */
export function takeUnsaved(place: string): Unsaved | null {
  const u = waiting.get(place) ?? null;
  waiting.delete(place);
  return u;
}

/** The part after the answer: the saved one if the editor still shows what was sent, else the editor's. Parts are replaced, never
 *  mutated, so identity is equality. */
export const afterSaving = <T>(sent: T, now: T, saved: T): T => (now === sent ? saved : now);

/** The stored workflow from a 409 `CHANGED` — otherwise null. */
export function savedElsewhere(e: unknown): Workflow | null {
  const o = e as { code?: unknown; current?: Workflow } | null;
  return o?.code === "CHANGED" && o.current?.graph ? o.current : null;
}

/** Which steps differ between the state the editor started from and the stored one, by title: changed and new ones in the stored order,
 *  then removed ones. Where a step stands on the canvas is no difference. */
export function stepsChanged(before: WorkflowGraph, theirs: WorkflowGraph): string[] {
  const content = (n: WorkflowGraph["nodes"][number]) => JSON.stringify({ ...n, x: 0, y: 0 });
  const old = new Map(before.nodes.map((n) => [n.id, content(n)]));
  const there = new Set(theirs.nodes.map((n) => n.id));
  return [...theirs.nodes.filter((n) => old.get(n.id) !== content(n)), ...before.nodes.filter((n) => !there.has(n.id))].map((n) => n.title || n.id);
}
