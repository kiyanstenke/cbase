// The old tool names of agent communication in stored agent definitions move to the tool pair on EVERY start — idempotent,
// without a marker (a second run finds nothing more): the agents' tool list (workspace and projects) in place, also as
// mcp__cbase__<name>, by TOOL_REPLACEMENT (./old-tool-names.js): the five read tools ⇒ agents_list, channel_send ⇒
// agent_send + agents_list, channel_create ⇒ chat_assign.
//
// Called from server.js on start, before every run.

import * as store from "../store.js";
import { TOOL_REPLACEMENT } from "./old-tool-names.js";

const MCP_PREFIX = "mcp__cbase__";

/** A list by TOOL_REPLACEMENT, in place (an old name ⇒ its successors, duplicates drop). */
export function replaceNames(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw);
    const prefix = name.startsWith(MCP_PREFIX) ? MCP_PREFIX : "";
    const core = prefix ? name.slice(MCP_PREFIX.length) : name;
    const fresh = TOOL_REPLACEMENT[core] ? TOOL_REPLACEMENT[core].map((n) => prefix + n) : [name];
    for (const n of fresh) if (!out.includes(n)) out.push(n);
  }
  return out;
}
/** Does the list carry an old name (bare or with prefix)? */
export const hasOld = (list) => (Array.isArray(list) ? list : []).some((t) => {
  const n = String(t);
  return Boolean(TOOL_REPLACEMENT[n.startsWith(MCP_PREFIX) ? n.slice(MCP_PREFIX.length) : n]);
});

/**
 * The migration. Idempotent: what has been migrated carries no old name anymore.
 * @returns {{ definitions: number }}
 */
export function migrateToolNames() {
  const report = { definitions: 0 };
  for (const ws of store.listWorkspaces()) {
    const definitions = [...store.listWorkspaceAgents(ws.id), ...store.listProjects(ws.id).flatMap((p) => store.listProjectAgents(p.id))];
    for (const d of definitions) {
      if (!Array.isArray(d.toolList) || !hasOld(d.toolList)) continue;
      store.updateAgent(d.id, { toolList: replaceNames(d.toolList) });
      report.definitions++;
    }
  }
  if (report.definitions) console.log(`[store] agent communication: migrated ${report.definitions} definition(s) to the tool pair`);
  return report;
}
