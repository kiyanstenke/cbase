// MCP tool: the connected machines of the human — `cbase_machine`. The main agent of a coding chat sees which ones its project may use and moves its
// chat there or back. Route: server/machines/move.js, which decides everything; the description says what it means for the work.
//
// Who sees it: only the main agent of a coding chat — locked for every subagent (../visibility.js alwaysLocked), every workflow agent
// (WORKFLOW_AGENT_INDIVIDUAL), the outer loop (OUTER_LOOP_LOCKED) and special runs (ONLY_CODING_MAIN_RUN); the server checks the same role (403) — and
// only with the marker CBASE_MACHINES, which server/toolchain/mcp-config.js writes once the human has connected a machine. Whether one is
// reachable right now changes nothing about the offering (prompt cache); the tool says it. Claude, Codex and OpenRouter alike. The group stands LAST in
// the catalog (../catalog.js). Description fixed.
import process from "node:process";
import { OUTER_LOOP, WORKFLOW_AGENT, api, enc, needChat, obj, str } from "../lib.js";

export const MACHINE_ACTIONS = Object.freeze(["list", "move"]);

// The run's markers, AFTER the model's arguments (the route derives the role from them, communication/sender.js).
const markers = () => ({
  ...(process.env.CBASE_PROFILE_KEY ? { ofProfile: process.env.CBASE_PROFILE_KEY } : {}),
  ...(WORKFLOW_AGENT ? { workflowAgent: WORKFLOW_AGENT } : {}),
  ...(OUTER_LOOP ? { outerLoop: OUTER_LOOP } : {}),
});

const machineTools = [
  {
    name: "cbase_machine",
    description: "Works with the human's own machines that are connected to cbase; each has a name (e.g. \"MacBook\"). "
      + "'list': the machines allowed for this project, whether each is connected, what it can do (e.g. ios-build, docker), what is missing there (programs, sign-ins), and where this chat works now. "
      + "'move': this chat goes on at `machine` (\"server\" = back) after your turn ends; you are woken there with a new working folder. Commits, branches and open changes travel with it; ignored files, installed packages and running background work do not: install again there. "
      + "Name `machine` only if 'list' shows several and the human said which; without it the project's default is taken; if there is none, ask with cbase_ask. "
      + "`folder` instead of the project: an existing folder there, nothing is copied; the human confirms it on a card. "
      + "Your commits and open changes come to the server as a branch at the end of every turn. Data of services changed there never comes back, only migrations in the code do. "
      + "A machine that is not connected is an error, not a wait: say so, and go on here if the task allows it. "
      + "A separate piece of work there: cbase_child_chat, action 'start', with `machine`. "
      + "What runs there runs as the human on their own machine: touch nothing outside your folder unless the task needs it.",
    inputSchema: obj({
      action: { type: "string", enum: [...MACHINE_ACTIONS], description: "list | move" },
      machine: str("move, optional: the name of the machine, or \"server\""),
      folder: str("move, optional: the whole path of an existing folder on that machine"),
    }, ["action"]),
    handler: async (a) => {
      const chatId = needChat();
      const action = typeof a.action === "string" ? a.action : "";
      if (!MACHINE_ACTIONS.includes(action)) throw new Error(`action must be one of ${MACHINE_ACTIONS.join(", ")}`);
      const said = (k) => (typeof a[k] === "string" && a[k].trim() ? { [k]: a[k].trim() } : {});
      const r = await api("POST", `/api/chats/${enc(chatId)}/agent-machine`, { action, ...(action === "move" ? { ...said("machine"), ...said("folder") } : {}), ...markers() });
      // While a person decides about a folder the answer has begun already: its no comes as a word in it.
      if (r?.error) throw Object.assign(new Error(String(r.error)), { response: r });
      return r;
    },
  },
];

export { machineTools };
