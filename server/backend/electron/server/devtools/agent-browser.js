// The own browser of an agent: of a subagent, a workflow agent, and of a main agent that does not work in its chat's browser
// (devtools/user-browser.js: child chats of a workflow, app agents, the fallback of a turn). An MCP configuration carries only the
// ticket for it (toolchain/mcp-config.js); the browser starts when the agent's Playwright MCP comes with it for the first time, so an
// agent that never browses costs no process and no profile. How long it lives: browsers.js "The browsers of the agents".
//
//   agentBrowserTicket    issue the ticket of this run.
//   openAgentBrowser      what it opens; also for a sign-in that waits while no run is there (vault/login-browser.js).
//   playwrightOutput      where the Playwright MCP of a run puts its files, and where it looks for a download.
import path from "node:path";
import { ensureAgentBrowser } from "../browsers.js";
import { chatProfileDir, prepareProfile } from "../browser-profiles.js";
import { issueBrowserTicket } from "../browser-tickets.js";
import { workspaceProfiles } from "../logins/forget.js";
import { loginsOf } from "../logins/session.js";
import { instanceFromIdentifier } from "../runs/instance.js";
import { playwrightOutputLocation } from "../runs/runtime-location.js";
import * as store from "../store.js";
import { PLAYWRIGHT_WINDOW } from "../toolchain/playwright.js";

/**
 * Open the browser of an agent → its session's id (the one that runs, if it does). The arguments are those of `agentBrowserTicket`; a sign-in that
 * waits for a person opens it without a run (vault/login-browser.js). `projectId`: whose sign-ins it gets; without it that of the container, else that of the chat now.
 */
export function openAgentBrowser({ chatId, agentId = "", profileKey = "", workspaceId = "", root, instance = "", output = "", projectId }) {
  const profileDir = chatProfileDir(root, profileKey || chatId);
  // The row of the container as it is NOW: it may have been recreated since the run began.
  const row = instance ? instanceFromIdentifier(instance) : null;
  if (instance && !row) return Promise.reject(new Error(`the project container ${instance} is not there`));
  return ensureAgentBrowser({
    profileDir, chatId: String(chatId), agentId: String(agentId), workspaceId, instance: row,
    window: { w: PLAYWRIGHT_WINDOW.width, h: PLAYWRIGHT_WINDOW.height },
    prepare: () => prepareProfile(profileDir),
    downloads: output ? path.join(output, "traces") : "",
    // Cookies are kept from every agent. The Local Storage only from a main agent: a subagent's profile goes with it (runs/agent-traces.js).
    logins: loginsOf({ workspaceId, projectId: projectId !== undefined ? projectId : projectOf({ chatId, instance }), profile: profileDir, stocks: [workspaceProfiles(workspaceId)[1]], keeps: !agentId }),
  });
}
const projectOf = ({ chatId, instance }) => (instance ? instance.split("/")[0] : store.getChat(chatId)?.projectId || null);
/**
 * → the ticket. `root`: the profiles of the run's location; `profileKey`: the chat id or `<chat>-agent-<id>`; `agentId`: empty for the
 * main agent; `instance`: identifier of the project container the run is in (empty: B); `output`: the output folder of its MCP server.
 */
export function agentBrowserTicket(run) {
  const projectId = projectOf(run); // of the run: the chat may be moved while it goes on
  return issueBrowserTicket({ chatId: run.chatId, agentId: run.agentId || "", instance: run.instance || "", open: () => openAgentBrowser({ ...run, projectId }) });
}

/**
 * The output folder of the Playwright MCP of a run: in a project's runtime folder the chat's outputs, otherwise what the server would
 * take itself, `.playwright-mcp` in the working folder. It is written into the configuration, because B has to know it: the browser puts
 * a download into `traces` in it, where the server looks for it.
 */
export const playwrightOutput = (profileDir, cwd = "") => playwrightOutputLocation(profileDir) || (cwd ? path.join(cwd, ".playwright-mcp") : "");
