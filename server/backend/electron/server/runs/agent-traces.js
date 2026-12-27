// What a subagent, a workflow agent or an outer-loop run leaves behind outside its output file, and its clean-up at the
// agent's end: the MCP configuration, the browser profile with its Playwright configs. The names stand here once;
// runs/agents.js builds the runs with them and calls cleanUpAgent when an agent ends.
import fs from "node:fs";
import { chatProfileDir } from "../browser-profiles.js";
import { agentBrowserEnd } from "../browsers.js";
import { browserTicketAlive, expireBrowserTicket } from "../browser-tickets.js";
import { expiry as airlockExpiry } from "../toolchain/airlock-token.js";
import { playwrightConfigPath } from "../toolchain/playwright.js";
import { agentMcpFileIn, locationForChat, playwrightProfileRoot } from "./runtime-location.js";
import { removeInRuntimeFolder } from "./runtime-write.js";

// A subagent's browser profile — also its identifier in the MCP environment (CBASE_PROFILE_KEY). The cbase MCP
// server's permission prompt sends it along; runs/routes.js reads the requesting agent from it.
// Web and iOS rely on the scheme "<chat>-agent-<agentId>" (a web test is bound to EXACTLY this line). An outer-loop
// run has its OWN profile `<chat>-outerloop-<agentId>-<runId>` — it is no subagent of the chat, and
// browser-profiles.js never reads a name without "-agent-" as a subagent browser.
export const profileKeyValue = (chatId, agentId) => `${chatId}-agent-${agentId}`;
const outerLoopProfile = (chatId, ol) => `${chatId}-outerloop-${ol.agentId}-${ol.runId}`;
export const isOuterLoopProfile = (chatId, key) => String(key || "").startsWith(`${chatId}-outerloop-`);
export const profileOf = (chatId, agentId, outerLoop = null) => (outerLoop ? outerLoopProfile(chatId, outerLoop) : profileKeyValue(chatId, agentId));

// What a subagent leaves behind outside the output file: its MCP configuration (agentSpecFactory), its Chromium
// profile with the two Playwright configs (toolchain/mcp-config.js, devtools/agent-browser.js). One list — whoever adds a
// trace enters it here.
// An agent's MCP configuration — `<chat>.agent-<id>.mcp.json`, for a workflow agent
// `<chat>.agent-<id>.workflow.mcp.json`. The name is in the Claude CLI's command line (`--mcp-config`) and is the
// PROCESS MARKER there by which the deploy's oneshot detection tells a workflow agent from a subagent (the deploy
// waits for subagents, not for workflows; Codex carries the marker as `mcp_servers.cbase.env.CBASE_WORKFLOW_AGENT=…`).
// Prefix and suffix stay so the closing path (chat deletion) catches both forms. The folder is the core's runtime
// folder (`location`; without it the chat's current one) — the name stays the same everywhere.
// An outer-loop run: `<chat>.outerloop-<agentId>-<runId>.mcp.json` — does not match the workflow-agent pattern, the
// deploy counts it as busy (it has no journal).
export const agentMcpFile = (chatId, agentId, { workflowAgent = false, outerLoop = null, location = locationForChat(chatId) } = {}) =>
  agentMcpFileIn(location, chatId, agentId, { workflowAgent, outerLoop });

export function agentTraces(chatId, agentId, { workflowAgent = false, outerLoop = null, location = locationForChat(chatId) } = {}) {
  const profile = chatProfileDir(playwrightProfileRoot(location), profileOf(chatId, agentId, outerLoop));
  return [
    agentMcpFile(chatId, agentId, { workflowAgent, outerLoop, location }),
    profile,
    playwrightConfigPath(profile, true),
    playwrightConfigPath(profile, false),
  ];
}

/**
 * Clean up at the agent's end. If a trace fails (ENOTEMPTY: a child — Chromium, the MCP server — still writes into
 * it), that is WARNED, not hidden and not thrown: the agent's end does not depend on the cleanup.
 * Its browser ends with its ticket; the profile goes once that process is gone — or, if somebody still holds the browser
 * (browsers.js holdBrowser), whenever it ends. If the agent was continued meanwhile, its next end cleans up.
 * @returns {string[]} the warnings (empty = all gone, or going with the browser)
 */
// Default for `rm`: in the runtime folder — the project container still runs at the agent's end and mounts it rw — via
// pinned folders (runs/runtime-write.js; a recursive `fs.rmSync` is a rimraf over path names and would follow a part
// the container swaps for a link in between), otherwise fs.rmSync.
const removeAgentLane = (p, o) => { if (!removeInRuntimeFolder(p)) fs.rmSync(p, o); };
export function cleanUpAgent(chatId, agentId, { rm = removeAgentLane, warn = console.warn, workflowAgent = false, outerLoop = null, location = locationForChat(chatId) } = {}) {
  airlockExpiry(chatId, agentId); // this agent's run token of the Coding MCP airlock
  expireBrowserTicket(chatId, agentId);
  const warnings = [];
  const remove = (p) => {
    try { rm(p, { recursive: true, force: true }); }
    catch (e) {
      const w = `[agent] ${chatId}: cleanup of ${agentId} incomplete — ${p} (${e?.code || e?.message || e})`;
      warnings.push(w);
      try { warn(w); } catch { /* the warning must not topple the end */ }
    }
  };
  for (const p of agentTraces(chatId, agentId, { workflowAgent, outerLoop, location })) {
    const end = agentBrowserEnd(p);
    if (end) void end.then(() => { if (!browserTicketAlive(chatId, agentId)) remove(p); });
    else remove(p);
  }
  return warnings;
}
