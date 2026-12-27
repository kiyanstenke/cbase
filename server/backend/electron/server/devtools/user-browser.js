// The browser of a chat — human and main agent work in it. Every chat has its own browser, and the main agent ALWAYS
// works in it: no switch, no second browser. When the chat changes, the browser of the new chat is loaded.
//
// What is here — each exactly once:
//   userBrowserTarget      which own browser belongs to a workspace or project (including instance/copy) —
//                          `POST …/browser/ensure` of both levels; for a chat its profile is one of the stocks of Local Storage.
//   chatBrowserTarget      the browser of a CHAT: scope `chat:<id>`, profile `chat-<id>` at the chat's location, the chat's
//                          instance, whose sign-ins it has (logins/session.js).
//   userBrowserApplies     whether THIS turn works in it (only the main agent of an ordinary Coding chat, no workflow step).
//   CHAT_BROWSER_SENTENCE  the fixed sentence in the system prompt of such a turn (fixed per chat, so no cost for the cache).
//   userBrowserForRun      at turn start: ensure the browser (starts it if it is not running), hold it, deliver the
//                          ticket for it — or report the fallback.
//   userBrowserChatRoutes  POST /api/chats/:id/browser/ensure (the view of the right chat rail and the code tabs).
//   closeChatBrowser       archiving and deleting the chat; a project change closes only its own one.
//   closeProjectBrowsers, tabProfilesOf   deleting a project: its browsers end, and the profiles of its own ones go (projectbox/erase.js).
//
// The agent's Playwright MCP reaches it through B with a ticket (browser-tickets.js, browsers.js cdpAccept). CLI and chat browser both
// start via `inProject(<the chat's instance>, …)` — both in the backend or both in the same project container, so on the same loopback:
// what the agent serves on localhost, its browser reaches.
import fs from "node:fs";
import path from "node:path";
import { CHAT_BROWSER_CAP_CODE, closeAgentBrowsers, closeUserBrowser, ensureUserBrowser, holdForAgent, readyForAgent } from "../browsers.js";
import { chatProfileDir } from "../browser-profiles.js";
import { issueBrowserTicket } from "../browser-tickets.js";
import { loginsOf } from "../logins/session.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { recordNotice } from "../services.js";
import { chatBrowserProfile, chatBrowserProfileElsewhere, locationForChat, playwrightProfileRoot, projectBrowserProfile, workspaceBrowserProfile } from "../runs/runtime-location.js";
import { instanceIdentifierOf, placeOf, instanceOfChat } from "../runs/instance.js";
import { depositHint } from "../runs/hints.js";
import { workspaceProfiles } from "../logins/forget.js";
import { NEXT, send } from "../runtime/http.js";
import { noFromMachine } from "../runtime/onMachine.js";

// Its pages would be those of the server: "localhost" of the chat is another one.
function notOnMachine(instance) {
  if (placeOf(instance) === "machine") throw noFromMachine("MACHINE_PLACE", T("The browser runs on the server and cannot be opened for a chat on a connected machine."));
}

/**
 * The own browser of a scope — the arguments of `ensureUserBrowser`. Project: `proj:<id>` or in a copy
 * `proj:<id>@copy-<name>` with its own profile, started in the instance; workspace: `ws:<id>` in the backend.
 */
export function userBrowserTarget({ workspace = null, project = null, instance = null }) {
  notOnMachine(instance);
  if (project) {
    const copy = placeOf(instance) !== "main" ? `@${instance.instance}` : "";
    const profileDir = `${projectBrowserProfile(project.id)}${copy}`; // in the project's runtime folder if it is converted
    return {
      scopeKey: `proj:${project.id}${copy}`, workspaceId: project.workspaceId, label: project.name,
      profileDir,
      instance, // in the project container if it is converted
      logins: loginsOf({ workspaceId: project.workspaceId, projectId: project.id, profile: profileDir, stocks: workspaceProfiles(project.workspaceId) }),
    };
  }
  const profileDir = workspaceBrowserProfile(workspace.id);
  return { scopeKey: `ws:${workspace.id}`, workspaceId: workspace.id, label: workspace.name, profileDir, instance: null, logins: loginsOf({ workspaceId: workspace.id, profile: profileDir }) };
}

/**
 * The browser of a chat — the arguments of `ensureUserBrowser`. Scope `chat:<id>`, profile `chat-<id>` under the browser
 * profiles of the chat's location (in the runtime folder of a converted project, runs/runtime-location.js
 * chatBrowserProfile), started in the chat's instance (project container or copy; without a project in the backend).
 * Its cookies are those of its place. Local Storage it exchanges with `stocks`: the profile of the own browser of its project (including copy) or workspace and the
 * folder of the workspace (logins/forget.js workspaceProfiles; subagents inherit from it) — unless the project has a line of its own (logins/site-data.js). `first`, read only into a new
 * profile: the old Playwright profile of the main agent (`playwright-profiles/chat-<id>` at the chat's location) and after a project change the profile at the old location.
 */
export function chatBrowserTarget(chat, { instance = null } = {}) {
  notOnMachine(instance);
  const project = chat.projectId ? store.getProject(chat.projectId) : null;
  const workspace = project ? null : store.getWorkspace(chat.workspaceId);
  if (!project && !workspace) throw new Error(T("neither the chat's project nor its workspace was found"));
  const scope = userBrowserTarget({ workspace, project, instance: project ? instance : null });
  const profileDir = chatBrowserProfile(chat);
  return {
    scopeKey: `chat:${chat.id}`, workspaceId: chat.workspaceId, label: chat.title || scope.label, profileDir, instance: scope.instance,
    logins: loginsOf({
      workspaceId: chat.workspaceId, projectId: project?.id ?? null, profile: profileDir,
      stocks: [scope.profileDir, workspaceProfiles(chat.workspaceId)[1]],
      first: [...chatBrowserProfileElsewhere(chat), chatProfileDir(playwrightProfileRoot(locationForChat(chat)), chat.id)],
    }),
  };
}

/**
 * Does this turn work in the chat's browser? Only an ordinary Coding chat (no special role, no app agent, no child chat
 * of a graph workflow), full toolset (a restricted one has no browser) and no open graph workflow (then the turn is a
 * workflow step). Subagents, workflow and outer loop agents never get here (runs/agents.js) — they keep their profile so
 * two agents never control the same tabs.
 */
export function userBrowserApplies(chat, { toolset = "" } = {}) {
  if (!chat?.id || toolset) return false;
  // Only the suites of the gate (tools/check/targets/check.mjs): no Chromium per test turn. Here and not at the start so
  // description (the sentence in the system prompt) and execution give the same answer.
  if (process.env.CBASE_CHAT_BROWSER_OFF === "1") return false;
  if ((chat.kind || "normal") !== "normal" || chat.specialRole) return false;
  try {
    if (store.graphStartOfChild(chat.id)) return false;
    if (store.workflowOpenFor(chat.id)) return false;
  } catch { return false; }
  return true;
}

/** The fixed sentence in the system prompt of a turn for which userBrowserApplies — fixed per chat, so no cost for the cache. */
export const CHAT_BROWSER_SENTENCE = "# Browser\nYour browser (mcp__playwright__*) is this chat's browser: the same one the human sees in the "
  + "right chat rail — they watch you and can work along, their open tabs and logins are in it. For your own work "
  + "you open a new tab (browser_tabs new). Tabs you did not open yourself you do not close without a reason — not with "
  + "browser_close or browser_tabs close either. You change cookies and storage only when the task requires it.";

// The fallback of the previous turn per chat — "back in the chat browser" comes only after a fallback (hints are "what
// changed since your last turn"). A server restart forgets it: then this one hint is missing.
const fallback = new Set(); // chatId
const HINT_AGAIN = "Your browser (mcp__playwright__*) is again this chat's browser, the one the human sees.";
const hintError = (reason) => `This chat's browser could not be started for this turn (${reason}). Your browser `
  + "(mcp__playwright__*) is therefore one of its own in this chat's profile — without the human's tabs, and they are not watching you. Tell "
  + "them if your task needs their browser.";

// The chat was moved in the middle of the turn (another project, a copy) and its browser belongs to another place now, while the turn still
// runs in the old one. Never two browsers for one chat, and never the agent's instead of the one the person has open.
const ELSEWHERE = "this chat was moved to another project or copy during your turn, and its browser runs there now. Go on without the browser; "
  + "from your next turn on you have it again.";
// The browser of the chat as it is now; it throws if that is not where the turn's browser was. In the same place the logins may still
// belong to another project.
function targetNow(chatId, target) {
  const chat = store.getChat(chatId);
  const now = chat ? chatBrowserTarget(chat, { instance: instanceOfChat(chat, locationForChat(chat)) }) : null;
  if (now?.profileDir !== target.profileDir || (instanceIdentifierOf(now.instance) || "") !== (instanceIdentifierOf(target.instance) || "")) throw new Error(ELSEWHERE);
  return now;
}

/**
 * At turn start (runs/do-run.js, before writeMcpConfig). `null` ⇒ this turn has nothing to do with it (own profile).
 * Otherwise `{ ticket, scopeKey, approve }` (the turn calls `approve` in its finally and ends the ticket) or `{ error }` — then the turn
 * runs with its Playwright profile, and both model (hint in THIS turn) and human (bell) learn of it.
 */
export async function userBrowserForRun(chat, { instance = null, toolset = "" } = {}) {
  if (!userBrowserApplies(chat, { toolset })) return null;
  let target = null;
  let hold = null;
  let over = false;
  // Running and held: at the start of the turn, and again whenever the agent's MCP server connects — a browser that crashed or that the
  // human closed meanwhile comes back with the agent's next tool call.
  const open = async () => {
    const b = await ensureUserBrowser({ ...(hold ? targetNow(chat.id, target) : target), replace: !hold }).catch((e) => { throw e?.code === "BROWSER_ELSEWHERE" ? new Error(ELSEWHERE) : e; });
    if (b?.error) throw new Error(String(b.error));
    if (hold && hold.sessionId === b.id) { await readyForAgent(b.id); return b.id; }
    const next = holdForAgent(target.scopeKey, chat.id, { instance });
    if (!next) throw new Error(T("the browser closed right after starting"));
    hold?.approve();
    hold = next;
    if (over) hold.approve();
    const { sessionId } = hold;
    await readyForAgent(sessionId); // held first: from then on nothing new is put there
    return sessionId;
  };
  try {
    target = chatBrowserTarget(chat, { instance });
    await open();
    if (fallback.delete(chat.id)) depositHint(chat.id, HINT_AGAIN, { source: "chat-browser" });
    const ticket = issueBrowserTicket({ chatId: chat.id, instance: instanceIdentifierOf(target.instance) || "", open });
    return { ticket, scopeKey: target.scopeKey, approve: () => { over = true; hold.approve(); } };
  } catch (e) {
    hold?.approve(); // a throw AFTER holding (e.g. when depositing the hint) would otherwise hold the browser forever
    const reason = String(e?.message || e).slice(0, 300);
    console.error(`[chat-browser] ${chat.id}: the chat's browser is unavailable, turn runs with its own profile:`, reason);
    fallback.add(chat.id);
    try {
      depositHint(chat.id, hintError(reason), { source: "chat-browser" });
      recordNotice({
        kind: "info",
        title: T`Agent uses its own profile: ${chat.title || "Chat"}`,
        chatTitle: chat.title || "",
        body: T`This chat's browser could not be started (${reason}). The agent works in a browser of its own this turn.`,
        chatId: chat.id, workspaceId: chat.workspaceId || null, projectId: chat.projectId || null,
        collapseId: `${chat.id}-chat-browser`,
      });
    } catch { /* hint and notification must never hold up the turn */ }
    return { error: reason, scopeKey: target?.scopeKey || "" };
  }
}

/** Close the chat's browsers and wait (their sign-ins are kept); afterwards their profiles may go. `agents`: false = only its own, not
 *  those of its agents (the chat moves to another project; its running agents stay where they started). Never throws. → whether its own one
 *  was running. */
export async function closeChatBrowser(chatId, { agents = true } = {}) {
  try { return (await Promise.all([closeUserBrowser(`chat:${chatId}`), agents && closeAgentBrowsers(chatId)]))[0]; } catch { return false; }
}

/** Close every browser of a project and wait: its own with those of its copies, and those of `chatIds` and their agents. Never throws. */
export async function closeProjectBrowsers(projectId, chatIds) {
  const scopes = [`proj:${projectId}`, ...store.stackCopiesOf(projectId).map((k) => `proj:${projectId}@copy-${k.name}`)];
  await Promise.all([...scopes.map((s) => closeUserBrowser(s).catch(() => {})), ...chatIds.map((id) => closeChatBrowser(id))]);
}
/** The profiles of a project's own browser and of those in its copies, as they lie there now. Asked while its rows stand: they say where. */
export function tabProfilesOf(project) {
  const own = userBrowserTarget({ project }).profileDir, front = `${path.basename(own)}@`;
  let names = [];
  try { names = fs.readdirSync(path.dirname(own)); } catch { /* no profile there yet */ }
  return [own, ...names.filter((n) => n.startsWith(front)).map((n) => path.join(path.dirname(own), n))];
}

/**
 * POST /api/chats/:id/browser/ensure — this chat's browser for the view (right chat rail, browser tab of the code tabs).
 * An archived chat never gets here (write lock in chats/routes.js). Neither does an agent with the token of an instance
 * (`ctx.fence`): its turn opens the browser itself (userBrowserForRun). At the cap 429 with the message. Sub-slice of
 * chats/routes.js.
 */
export async function userBrowserChatRoutes(ctx) {
  const { res, id, sub, m } = ctx;
  if (sub === "/browser/ensure" && m === "POST") {
    if (ctx.fence) return send(res, 403, { error: T("A chat's browser is opened by the UI and the turn.") });
    const chat = store.getChat(id);
    if (!chat) return send(res, 404, { error: "chat not found" });
    try {
      const instance = instanceOfChat(chat, locationForChat(chat));
      return send(res, 200, await ensureUserBrowser(chatBrowserTarget(chat, { instance })));
    } catch (e) {
      if (e?.code === CHAT_BROWSER_CAP_CODE) return send(res, 429, { error: String(e.message), cap: true });
      return send(res, 200, { error: String(e?.message || e) });
    }
  }
  return NEXT;
}
