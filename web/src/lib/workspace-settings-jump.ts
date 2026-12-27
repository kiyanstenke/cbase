// Open the settings of a workspace from anywhere (the refusal to remove an account names the workspaces that use it). The page Coding owns
// the sheet (app/workspaces/page.tsx): if it is open it takes the event, otherwise the address leads there.
export const WORKSPACE_SETTINGS_EVENT = "cbase-workspace-settings";
export const WORKSPACE_SETTINGS_PARAMETER = "workspace-settings";

export function openWorkspaceSettings(workspaceId: string): void {
  if (!workspaceId) return;
  // Taken: the page's listener calls `preventDefault()`.
  if (!window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_EVENT, { detail: workspaceId, cancelable: true }))) return;
  window.location.href = `/workspaces/?ws=${encodeURIComponent(workspaceId)}&${WORKSPACE_SETTINGS_PARAMETER}=1`;
}
