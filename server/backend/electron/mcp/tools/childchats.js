// MCP tool: child chats — `cbase_child_chat`. The main agent of a coding chat starts a full chat of its own under its chat (shown
// indented below it), lists its children with their state and stops one. Routes: server/chats/child-routes.js (the rules in
// server/chats/child-chats.js and child-reports.js). A child chat reports to its parent with the same tool (action `report`).
// Follow-up messages to a child go through cbase_agent_send `chat:<id>` — no second messaging tool.
//
// Who sees it: only the main agent of a coding chat — locked for every subagent (../visibility.js alwaysLocked), every workflow
// agent (WORKFLOW_AGENT_INDIVIDUAL), the outer loop (OUTER_LOOP_LOCKED) and special runs (ONLY_CODING_MAIN_RUN); the server checks
// the same role (403). Claude, Codex and OpenRouter alike. The group stands LAST in the catalog (../catalog.js): the prefix before
// it stays the same for every run. Description fixed (prompt cache).

import process from "node:process";
import { EFFORT_LEVELS, OUTER_LOOP, WORKFLOW_AGENT, api, enc, obj, qs, str } from "../lib.js";

export const CHILD_CHAT_ACTIONS = Object.freeze(["start", "list", "stop", "report"]);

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
    description: "Starts, lists or stops child chats (full chats of their own, shown under yours) and reports to your parent chat. "
      + "'start': `task` is the child's first message and it runs at once — write it completely, the child does not see your history unless `fork: true`. It works in your project and instance, with your provider, model and effort unless you name others; `sibling: true` starts it for your parent chat instead. "
      + "`worktree: true` = an own git worktree and branch: for children that change code in parallel; merge the branch only if your task needs that. "
      + "A child reports by itself, the end of its turn alone is not reported. Its report arrives here as a message — do not poll. `wake` decides when: each (default) = done, blocked, a question or an error at once; "
      + "all = the results of all children started with 'all' together, once none is missing, the rest at once; never = only in front of your next turn. Children that come to rest without a report: you hear it once (not for never or a stop by the human). "
      + "Follow-up messages: cbase_agent_send to \"chat:<id>\". 'list': your children with state, last report and whether a result is still due (`owes`). 'stop': stop the run of child `chatId`. "
      + "'report' (only in a chat with a parent chat): `state`, `text`, `refs` go to that chat when your turn ends; the last report of a turn counts, for each `entry` its own. "
      + "Use a subagent (cbase_agent) for a bounded side task, a child chat for a separate line of work the human may open, read and continue.",
    inputSchema: obj({
      action: { type: "string", enum: [...CHILD_CHAT_ACTIONS], description: "start | list | stop | report" },
      entry: str("start, optional: the board entry (\"b3\") the child is put on, free or yours; it becomes the child's, and `task` may then be left out. report, optional: the board entry this report moves, \"none\" = none; without it, the one task the parent chat gave you that is in progress or that you had blocked"),
      task: { type: "string", maxLength: 16000, description: "start: the child's first message, the complete task (at most 16,000 characters)" },
      title: { type: "string", maxLength: 59, description: "start, optional: a short title (under 60 characters); without it the chat is titled automatically" },
      project: str("start, optional: the name or id of another project of this workspace in which the child works, with the accounts, skills, tools and machines allowed there and nothing of your folder, branch or open changes (`worktree`, `machine`, `folder`: from that project; the human is asked about a machine yours may not use). Not with fork. Default: your project"),
      sibling: { type: "boolean", description: "start, optional, only in a chat that has a parent chat: true = the new chat is no child of yours but belongs to your parent chat, beside you, and reports there; your parent chat is told at once. You get its address and can write to it. Default: false" },
      fork: { type: "boolean", description: "start, optional: true = the child begins with your chat's history (at Codex or another provider than yours as text, cut to what fits). Default: false (only the task)" },
      worktree: { type: "boolean", description: "start, optional: true = its own git worktree and branch; needs a project with a repo. Default: false (your instance's folder)" },
      // Only where the human has connected one (the marker of cbase_machine, ../offering.js): nobody else pays for the words.
      ...(process.env.CBASE_MACHINES === "1" ? { machine: str("start, optional: the name of a connected machine of the human (cbase_machine, action 'list'): the child begins there in a copy of its own of your folder, with your open changes. Not with worktree. Its branches come back and stand in its report. If you work on a machine yourself: without it the child shares your folder, another machine or \"server\" gives it one of its own there with your commits and open changes"),
        folder: str("start, optional: the whole path of an existing folder on `machine` in which the child works instead, also without a project. Nothing is copied and nothing comes back; the human confirms it on a card every time") } : {}),
      wake: { type: "string", enum: ["each", "all", "never"], description: "start, optional: when the child's reports wake you. Default: each" },
      role: { type: "string", maxLength: 2000, description: "start, optional: a fixed role that applies in every turn of the child, also after its history was compacted (e.g. \"You only review, you change no code\"). Only the human can change it later" },
      model: str("start, optional: the child's model — \"provider::model\" or a bare name of your provider. Default: yours"),
      effort: { type: "string", enum: EFFORT_LEVELS, description: "start, optional: the child's effort level. Default: yours" },
      chatId: str("stop: the child chat's id (from start or list)"),
      state: { type: "string", enum: ["working", "done", "blocked", "question"], description: "report: done = the result is there, blocked = you cannot go on, question = you need an answer from that chat, working = progress, wakes nobody" },
      text: { type: "string", maxLength: 2000, description: "report: one to three sentences with the result (at most 2,000 characters)" },
      refs: { type: "array", maxItems: 10, items: { type: "string" }, description: "report, optional: at most 10 paths or addresses of what you made" },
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
      if (action === "report") {
        return api("POST", `/api/chats/${enc(chatId())}/child-chats/report`, {
          state: a.state, text: typeof a.text === "string" ? a.text : "", ...(a.refs === undefined ? {} : { refs: a.refs }), ...(a.entry === undefined ? {} : { entry: a.entry }), ...markers(),
        });
      }
      const r = await api("POST", `/api/chats/${enc(chatId())}/child-chats`, {
        task: typeof a.task === "string" ? a.task : "",
        ...(typeof a.title === "string" && a.title.trim() ? { title: a.title } : {}),
        // Only an explicit true counts.
        ...(a.sibling === true ? { sibling: true } : {}),
        ...(a.fork === true ? { fork: true } : {}),
        ...(a.worktree === true ? { worktree: true } : {}),
        // An empty text is no choice; anything else goes to the server, which refuses a wrong one.
        ...Object.fromEntries(["entry", "project", "wake", "role", "model", "effort", "machine", "folder"].filter((k) => a[k] !== undefined && a[k] !== "").map((k) => [k, a[k]])),
        ...markers(),
      });
      // While a person decides about a folder, or code is fetched, the answer has begun already: its no comes as a word in it.
      if (r?.error) throw Object.assign(new Error(String(r.error)), { response: r });
      return r;
    },
  },
];

export { childChatTools };
