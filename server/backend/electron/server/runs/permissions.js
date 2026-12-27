// A run's permissions: remembered rules, web search and requestPermission. The WAITING ROOM of open approvals
// (pendingPermissions, resolvePermission, clearChatPermissions) lives in the leaf ./approvals.js and is re-exported
// from here — that edge used to close the import cycle with runs/state.js.
// No domain is imported here. The two REPORTS are hooks: "beforePermission" (graph run, scheduled turn) and
// "afterPermission" (the ruling row — approvalRulingReport in runs/approval-ruling.js), registered in server.js.

import crypto from "node:crypto";
import fs from "node:fs";
import { suggestRule } from "../providers/permission-gate.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { fireHooks } from "./hooks.js";
import { clearChatPermissions, pendingPermissions, resolvePermission } from "./approvals.js";
import { running } from "./state.js";
import { sse } from "../runtime/sse.js";
import { machineOfChat } from "./instance.js";
import { machineNameOf, runsThere } from "./machine-run.js";



// Durable approvals ("don't ask again"). Spelled as in Claude Code's settings.json: "Bash(git status:*)",
// "Read(src/**)" or simply "WebFetch".
// WHERE A RULE HOLDS: on this server, unless it ends with "@machine:<id>" — then on that connected machine and nowhere else. A person who let a command
// run in a container of the server has not said that it may run on their own computer, nor the other way round. Both kinds stand in the one list
// of the settings. `instance`: where the call is to run (null or one of the server: here); without the argument the list as it stands.
const OF_MACHINE = / @machine:([A-Za-z0-9_-]+)$/;
function loadPermissionRules(instance) {
  let all;
  try {
    const arr = JSON.parse(store.getSetting("permission_rules", "[]"));
    all = Array.isArray(arr) ? arr.filter((r) => typeof r === "string" && r.trim()).map((r) => r.trim()) : [];
  } catch { all = []; }
  if (instance === undefined) return all;
  const machine = instance?.kind === "machine" ? instance.machineId : undefined;
  return all.filter((r) => OF_MACHINE.exec(r)?.[1] === machine).map((r) => r.replace(OF_MACHINE, ""));
}
function savePermissionRules(rules) {
  const clean = [...new Set(rules.filter((r) => typeof r === "string" && r.trim()).map((r) => r.trim()))].slice(0, 500);
  store.setSetting("permission_rules", JSON.stringify(clean));
  return clean;
}
function rememberPermissionRule(rule, instance = null) {
  const r = String(rule || "").trim();
  if (!r) return;
  savePermissionRules([...loadPermissionRules(), instance?.kind === "machine" ? `${r} @machine:${instance.machineId}` : r]);
}
/** Where a call of this chat is to run: its running turn stays where it began, whatever place the chat has by now. */
function placeOfCall(chatId) {
  const there = runsThere.get(chatId)?.inst;
  if (there) return there;
  if (running.has(chatId)) return null; // its turn works on this server
  try { return machineOfChat(chatId); } catch { return { kind: "machine", machineId: "-" }; } // no rule holds at a place nobody knows
}

// Web search of our own harness. Without configuration it stays with keyless DuckDuckGo scraping — that works but
// breaks as soon as its HTML changes.
const WEB_SEARCH_PROVIDERS = ["duckduckgo", "brave", "tavily", "searxng"];
// The providers with a key, each with ITS OWN (`keys`): a key goes to the provider it was entered for and to no other.
const WEB_SEARCH_KEYED = ["brave", "tavily"];
// `web_search` = { provider, baseUrl, keys: { brave, tavily } }. Before, one `apiKey` stood there for whichever provider was
// chosen, so after a switch it belonged to the other one. Whose it is shows in the key: Tavily's begin with "tvly-".
function loadWebSearch() {
  let c = {};
  try { c = JSON.parse(store.getSetting("web_search", "{}")) || {}; } catch { /* unreadable: the defaults */ }
  const keys = Object.fromEntries(WEB_SEARCH_KEYED.map((p) => [p, String(c.keys?.[p] || "")]));
  if (!c.keys && c.apiKey) keys[String(c.apiKey).startsWith("tvly-") ? "tavily" : "brave"] = String(c.apiKey);
  return { provider: WEB_SEARCH_PROVIDERS.includes(c.provider) ? c.provider : "duckduckgo", baseUrl: String(c.baseUrl || ""), keys };
}
function saveWebSearch({ provider, baseUrl, keys }) {
  // `apiKey`, the chosen provider's, is for an older version after a downgrade: it knows no `keys`. Here only `keys` counts.
  store.setSetting("web_search", JSON.stringify({ provider, baseUrl, keys, ...(keys[provider] ? { apiKey: keys[provider] } : {}) }));
}
// For a run: the chosen provider with its key — the other one's does not travel along.
function loadWebSearchConfig() {
  const { provider, baseUrl, keys } = loadWebSearch();
  return { provider, apiKey: keys[provider] || "", baseUrl };
}


// From how many tools of a turn the Claude CLI gets its ToolSearch (do-run.js `toolSearchNeeded`). The same number
// as DEFER_ABOVE in providers/engine.js — same question, same answer. Read on EVERY call, not frozen at import: a
// `const` would silently measure against the production value.
const toolsearchThreshold = () => Number(process.env.CBASE_TOOLSEARCH_THRESHOLD || 45) || 45;

// What a client shows of an open request — the same fields in the event `permission_request` and in `connected`.
const requestView = (p) => ({
  // Where it would be done, if not on this server: the person approves something on their own machine.
  ...(p.machine ? { machine: p.machine } : {}),
  requestId: p.requestId, toolName: p.toolName || "", input: p.input ?? {}, toolUseId: p.toolUseId || null,
  // Suggestion for "don't ask again" — the user should see WHAT they allow permanently. An airlock card carries
  // none: without suggestedRule no client shows "remember".
  ...(p.airlock ? {} : { suggestedRule: suggestRule(p.toolName || "", p.input ?? {}) }),
});
// The open requests of a chat, each as in its event: `connected` carries them (chats/routes.js), because a request made or
// answered while a client's stream was down never reaches it as an event. Every reconnect brings ALL of them, so a long input is
// shortened here (ten open Writes were megabytes): `inputTruncated` = length of the whole input. The card says it is shortened and
// fetches the rest with `openRequest`; nobody approves a shortened call without seeing that it is one.
const openRequests = (chatId) => [...pendingPermissions.values()].filter((p) => p.chatId === chatId).map((p) => {
  const view = requestView(p), length = JSON.stringify(view.input).length;
  return length <= INPUT_MAX ? view : { ...view, input: shortened(view.input), inputTruncated: length };
});
/** ONE open request of a chat with its whole input, or null. */
const openRequest = (chatId, requestId) => {
  const p = pendingPermissions.get(requestId);
  return p?.chatId === chatId ? requestView(p) : null;
};
// From this many characters on an input is shortened in `connected`: together its texts keep that many, in their order. The shape stays,
// a card reads the same fields.
const INPUT_MAX = 4000;
function shortened(input) {
  let left = INPUT_MAX;
  const cut = (v) => {
    if (typeof v === "string") { const s = v.slice(0, left); left -= s.length; return s; }
    if (Array.isArray(v)) { const items = []; for (const x of v) { if (left <= 0) break; items.push(cut(x)); } return items; }
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)])) : v;
  };
  return cut(input);
}

// In-process permission request: reports an approval to the frontend (permission_request SSE) and stays open until
// the user decides. Used by (a) the /permission-request route (cbase MCP server for native CLIs) and (b) the loop
// engine (completion providers) directly — both land in the same pendingPermissions map, and the same
// /permission-decision route resolves them.
// No deadline: Claude Code waits indefinitely too; a timeout would silently deny a command the user was never asked
// about. An open request is resolved at the latest at the end of the run (clearChatPermissions) or at the end of its
// agent (clearAgentPermissions), so it cannot hang.
// `agent`: the requesting agent — if missing, it is the main run. It comes from the request itself (the subagent's
// MCP profile in runs/routes.js, engine context in runs/agents.js) and decides who denies the card when nobody
// decides it (approvals.js: end of turn/stop or the end of THIS agent).
// Without a running turn only a BACKGROUND agent may ask: a coding chat does not hold its turn, the agent keeps
// running afterwards — its request gets a card like any other and belongs to it (clearAgentPermissions at its end).
// Otherwise whether the agent got its approval would depend on timing, not on the request.
// `airlock` (coding MCP airlock): the card of a marked tool of a coding MCP server, raised by
// toolchain/airlock-routes.js — `{ server, tool, description, writing }`. It is a coding card but carries NO
// suggestedRule (no "remember": that decision is made under Coding → MCP), and its history row names server and tool.
// `signal`: if it aborts the request (wrapper closed, provider abort, deadline), the open card is denied —
// `signal.reason` is the text to the model, `origin` is "stop", or "deadline" if the reason says so.
function requestPermission(chatId, { toolName, input, toolUseId, agent = null, airlock = null, signal = null } = {}) {
  if (!running.has(chatId) && agent?.background !== true) return Promise.resolve({ behavior: "deny", message: "No running run" });
  const chat = store.getChat(chatId);
  // Every request is a coding card. `approval` stays in the entry and on the hook, always null.
  const requestId = crypto.randomUUID();
  const at = Date.now();
  return new Promise((resolve) => {
    const machine = machineNameOf(chatId);
    const entry = { resolve, ...(machine ? { machine } : {}), chatId, requestId, at, input: input ?? {}, timer: null, toolName: String(toolName || ""), toolUseId: toolUseId || null, approval: null, agent: agent && agent.id ? { id: String(agent.id), background: agent.background === true } : null, ...(airlock ? { airlock: true } : {}) };
    pendingPermissions.set(requestId, entry);
    // Hook "beforePermission" (subscribers: graph run and scheduled turn): fired for EVERY request, after the entry in
    // pendingPermissions and BEFORE the event to the clients. The coding card is internal to runs and stays here.
    fireHooks("beforePermission", { chat, chatId, requestId, toolName: String(toolName || ""), input: input ?? {}, approval: null, at });
    // Coding card: persisted as a row so that after a reload it is still visible WHAT was approved or denied (no
    // marker, no bell, no broadcast — nothing new is waiting); the ruling row follows in approvalRulingReport.
    // `coding` tells the view that it only SHOWS the card while the live approval row at the composer decides.
    try {
      store.addMessage(chatId, "approval", JSON.stringify(airlock
        ? { requestId, ...(machine ? { machine } : {}), toolName: String(toolName || ""), server: String(airlock.server || ""), tool: String(airlock.tool || ""), description: String(airlock.description || ""), writing: airlock.writing === true, input: input ?? {}, at, coding: true, airlock: true }
        : { requestId, ...(machine ? { machine } : {}), toolName: String(toolName || ""), server: "", tool: String(toolName || ""), description: "", writing: false, input: input ?? {}, at, coding: true, suggestedRule: suggestRule(String(toolName || ""), input ?? {}) }), at);
    } catch (e) { console.error("[approval] coding card:", e?.message || e); }
    sse(chatId, { type: "harness", subtype: "permission_request", ...requestView(entry) });
    if (signal) {
      const onAbort = () => {
        if (!pendingPermissions.has(requestId)) return;
        const text = String(signal.reason?.message || signal.reason || "aborted");
        resolvePermission(requestId, { behavior: "deny", message: text }, { origin: signal.reason?.deadline ? "deadline" : "stop", reason: text });
        sse(chatId, { type: "harness", subtype: "permission_resolved", requestId, behavior: "deny" });
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export { WEB_SEARCH_PROVIDERS, clearChatPermissions, loadPermissionRules, loadWebSearch, loadWebSearchConfig, saveWebSearch, openRequest, openRequests, pendingPermissions, placeOfCall, rememberPermissionRule, requestPermission, resolvePermission, savePermissionRules, toolsearchThreshold };
