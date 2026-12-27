"use client";

import { COLUMN, Segments } from "@/components/CbKit";
import { VarsPane } from "@/components/VarsPane";
import { PlaceLogins } from "@/components/vault/PlaceLogins";
import { VARS_KINDS, type VarsKind } from "@/lib/coding-tabs";
import { useGateway } from "@/lib/gateway-user";
import { useT } from "@/lib/i18n";

// The "Credentials" tab has two KINDS in one kit `Segments`, like the kinds of "Agents" and "Workflows":
//  · "Values" — tokens, addresses, free text: what the agents may read (VarsPane);
//  · "Logins" — the logins of the vault that count in this workspace or project, which no agent reads (vault/PlaceLogins).
// The vault stands in the gateway: without one there are no kinds and no bar, the page is the values alone. The page holds the kind (remembered per
// workspace, `cbase-vars-kind:<ws>`, computation `savedVarsKind` in lib/coding-tabs.ts). No count on the bar.
export function CredentialsTab({ workspaceId, workspaceName, project, kind, onKindChange, onChanged }: {
  workspaceId: string;
  workspaceName: string;
  /** The entered project; null = the workspace itself. */
  project: { id: string; name: string } | null;
  kind: VarsKind;
  onKindChange: (kind: VarsKind) => void;
  /** Values of the workspace have changed. */
  onChanged: () => void;
}) {
  const t = useT();
  const gateway = useGateway();
  const values = project
    ? <VarsPane key={`proj:${project.id}`} basePath={`/api/projects/${project.id}`} scope="project" />
    : <VarsPane key={`ws:${workspaceId}`} basePath={`/api/workspaces/${workspaceId}`} scope="workspace" onChanged={onChanged} />;
  if (!gateway) return values;
  const kindName = (k: VarsKind) => (k === "values" ? t("Values") : t("Logins"));
  return (
    <>
      <div className={`${COLUMN} mb-6 flex shrink-0 flex-wrap items-center gap-2`}>
        <Segments label={t("Kind of credentials")} items={VARS_KINDS.map((k) => ({ key: k, label: kindName(k), data: { "data-vars-kind": k } }))} value={kind} onChange={(k) => onKindChange(k as VarsKind)} />
      </div>
      {kind === "values" ? values : (
        <PlaceLogins key={project?.id ?? workspaceId} place={project ? { kind: "project", id: project.id, workspaceId } : { kind: "workspace", id: workspaceId }} name={project?.name ?? workspaceName} />
      )}
    </>
  );
}
