// MCP tool: child chats — `cbase_child_chat`. The main agent of a coding chat starts a full chat of its own under its chat (shown
// indented below it), lists its children with their state and stops one. Routes: server/chats/child-routes.js (the rules in
// server/chats/child-chats.js). Follow-up messages to a child go through cbase_agent_send `chat:<id>` — no second messaging tool.
//
// Who sees it: only the main agent of a coding chat — locked for every subagent (../visibility.js alwaysLocked), every workflow
// agent (WORKFLOW_AGENT_INDIVIDUAL), the outer loop (OUTER_LOOP_LOCKED) and special runs (ONLY_CODING_MAIN_RUN); the server checks
// the same role (403). Claude, Codex and OpenRouter alike. The group stands LAST in the catalog (../catalog.js): the prefix before
// it stays the same for every run. Description fixed (prompt cache).

import process from "node:process";
import { OUTER_LOOP, WORKFLOW_AGENT, api, enc, obj, qs, str } from "../lib.js";

export const CHILD_CHAT_ACTIONS = Object.freeze(["start", "list", "stop"]);

function chatId() {
  const id = process.env.CBASE_CHAT_ID;
  if (!id) throw new Error("Without a chat there are no child chats.");
  return id;
}
// The run's markers, AFTER the model's arguments (the route derives the role from them, communication/sender.js).
const markers = () => ({
  ...(process.env.CBASE_PROFILE_KEY ? { ofProfile: process.env.CBASE_PROFILE_KEY } : {}),
  ...(WORKFLOW_AGENT ? { workflowAgent: WORKFLOW_AGENT } : {}),
  ...(OUTER_LOOP ? { outerLoop: OUTER_LOOP } : {}),
});

const childChatTools = [
  {
    name: "cbase_child_chat",
    description: "Starts, lists or stops child chats: full chats of their own that run beside yours and appear indented under your chat. "
      + "action 'start': `task` becomes the child's first message and it starts at once — write it completely, the child does not see your history unless `fork: true`. "
      + "It runs with your provider, model and effort in your project and instance; `title` (under 60 characters) names it, otherwise it is titled automatically. "
      + "`worktree: true` gives it its own git worktree and branch (needs a project with a repo): use it when children change code in parallel; it commits on its branch, and you merge the branch only if your task needs that. "
      + "At the end of EVERY turn of a child its last answer arrives here by itself as a message from chat:<id> — do not poll. "
      + "Follow-up messages: cbase_agent_send to \"chat:<id>\". action 'list': your children with their state. action 'stop': stop the run of child `chatId`. "
      + "Use a subagent (cbase_agent) for a bounded side task; use a child chat for a separate line of work the human may open, read and continue.",
    inputSchema: obj({
      action: { type: "string", enum: [...CHILD_CHAT_ACTIONS], description: "start | list | stop" },
      task: { type: "string", maxLength: 16000, description: "start: the child's first message, the complete task (at most 16,000 characters)" },
      title: { type: "string", maxLength: 59, description: "start, optional: a short title (under 60 characters); without it the chat is titled automatically" },
      fork: { type: "boolean", description: "start, optional: true = the child begins with a copy of your chat's history. Default: false (only the task)" },
      worktree: { type: "boolean", description: "start, optional: true = its own git worktree and branch. Default: false (your instance's folder)" },
      chatId: str("stop: the child chat's id (from start or list)"),
    }, ["action"]),
    handler: async (a) => {
      const action = typeof a.action === "string" ? a.action : "";
      if (!CHILD_CHAT_ACTIONS.includes(action)) throw new Error(`action must be one of ${CHILD_CHAT_ACTIONS.join(", ")}`);
      if (action === "list") return api("GET", `/api/chats/${enc(chatId())}/child-chats${qs(markers())}`);
      if (action === "stop") {
        const id = typeof a.chatId === "string" ? a.chatId.trim() : "";
        if (!id) throw new Error("chatId is missing; it is in the result of action 'start' and 'list'.");
        return api("POST", `/api/chats/${enc(chatId())}/child-chats/${enc(id)}/stop`, markers());
      }
      return api("POST", `/api/chats/${enc(chatId())}/child-chats`, {
        task: typeof a.task === "string" ? a.task : "",
        ...(typeof a.title === "string" && a.title.trim() ? { title: a.title } : {}),
        // Only an explicit true counts.
        ...(a.fork === true ? { fork: true } : {}),
        ...(a.worktree === true ? { worktree: true } : {}),
        ...markers(),
      });
    },
  },
];

export { childChatTools };
