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
import { chatProfileDir, prepareChatProfile, saveChatLogins } from "../browser-profiles.js";
import { issueBrowserTicket } from "../browser-tickets.js";
import { instanceFromIdentifier } from "../runs/instance.js";
import { playwrightOutputLocation } from "../runs/runtime-location.js";
import { PLAYWRIGHT_WINDOW, loginStockRoot } from "../toolchain/playwright.js";

/**
 * Open the browser of an agent → its session's id (the one that runs, if it does). The arguments are those of `agentBrowserTicket`; a sign-in that
 * waits for a person opens it without a run (vault/login-browser.js).
 */
export function openAgentBrowser({ chatId, agentId = "", profileKey = "", workspaceId = "", root, instance = "", output = "" }) {
  const stock = loginStockRoot();
  const key = profileKey || chatId;
  // The row of the container as it is NOW: it may have been recreated since the run began.
  const row = instance ? instanceFromIdentifier(instance) : null;
  if (instance && !row) return Promise.reject(new Error(`the project container ${instance} is not there`));
  return ensureAgentBrowser({
    profileDir: chatProfileDir(root, key), chatId: String(chatId), agentId: String(agentId), workspaceId, instance: row,
    window: { w: PLAYWRIGHT_WINDOW.width, h: PLAYWRIGHT_WINDOW.height },
    // The logins of the stock in, only when nothing runs on the profile (browser-profiles.js).
    prepare: () => prepareChatProfile({ root, stock, chatId: key, workspaceId }),
    downloads: output ? path.join(output, "traces") : "",
    // What a main agent signed in to, later chats inherit. A subagent's profile goes with it (runs/agent-traces.js).
    after: agentId ? null : () => saveChatLogins({ root, stock, chatId: key, workspaceId }),
  });
}
/**
 * → the ticket. `root`: the profiles of the run's location; `profileKey`: the chat id or `<chat>-agent-<id>`; `agentId`: empty for the
 * main agent; `instance`: identifier of the project container the run is in (empty: B); `output`: the output folder of its MCP server.
 */
export const agentBrowserTicket = (run) => issueBrowserTicket({ chatId: run.chatId, agentId: run.agentId || "", instance: run.instance || "", open: () => openAgentBrowser(run) });

/**
 * The output folder of the Playwright MCP of a run: in a project's runtime folder the chat's outputs, otherwise what the server would
 * take itself, `.playwright-mcp` in the working folder. It is written into the configuration, because B has to know it: the browser puts
 * a download into `traces` in it, where the server looks for it.
 */
export const playwrightOutput = (profileDir, cwd = "") => playwrightOutputLocation(profileDir) || (cwd ? path.join(cwd, ".playwright-mcp") : "");
