// A workspace was deleted — here, in another window or on another device. The server tells every window (`workspace_deleted`); a window
// that slept through it finds out from the list of the workspaces. Either way it is said once (ServiceToasts), and what this browser
// remembered for the workspace, its projects and chats is forgotten: places, tabs, drafts.
import { forgetWorkspace } from "@/lib/active-scope";
import { leftOnMachines, type LeftOnMachine } from "@/lib/api/workspace-deletion";

export type WorkspaceGone = { workspaceId: string; name: string; projectIds?: string[]; chatIds?: string[]; folderIds?: string[]; leftBehind?: string[]; onMachines?: LeftOnMachine[] };

export const WORKSPACE_GONE_EVENT = "cbase-workspace-gone";
/** Deleted from this window: it says so for a moment only, everybody else has to be told in their own time. */
export const deletedHere = new Set<string>();

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
/** The event of the stream, or null. */
export function workspaceGoneOf(evt: { type?: unknown } & Record<string, unknown>): WorkspaceGone | null {
  if (evt.type !== "workspace_deleted" || typeof evt.workspaceId !== "string" || !evt.workspaceId) return null;
  return { workspaceId: evt.workspaceId, name: String(evt.name ?? ""), projectIds: strings(evt.projectIds), chatIds: strings(evt.chatIds), folderIds: strings(evt.folderIds), leftBehind: strings(evt.leftBehind), onMachines: leftOnMachines(evt.onMachines) };
}

const ids = new Set<string>();
/** Every key of this browser that names it: all of them are built `cbase-<what>:<id>…`. */
export function forgetPlaces(gone: WorkspaceGone): void {
  forgetWorkspace(gone.workspaceId);
  for (const id of [gone.workspaceId, ...strings(gone.projectIds), ...strings(gone.chatIds), ...strings(gone.folderIds)]) ids.add(id);
  forgetAllGone();
}
/** Once more: a pane that is left writes its last state. */
export function forgetAllGone(): void {
  if (!ids.size) return;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("cbase-") && key.split(/[:@|/]/).some((part) => ids.has(part))) localStorage.removeItem(key);
    }
  } catch { /* without storage nothing was remembered */ }
}

/** For a page that found out from the list: the same as the event, for this window. */
export function sayWorkspaceGone(gone: WorkspaceGone): void {
  window.dispatchEvent(new CustomEvent(WORKSPACE_GONE_EVENT, { detail: gone }));
}
