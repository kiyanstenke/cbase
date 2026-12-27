// MCP tools: ports, services, monitor and wakeup (cbase_ports_*, service_*, monitor, monitor_stop, wakeup).
// One coherent section of the tool array, in source order — cbase-mcp.js puts the groups back together into TOOLS by spread;
// the order is part of the prompt prefix (cache), guard: server/backend/test/mcp-catalog.test.js.

import process from "node:process";
import { MONITOR_LIFETIME, MONITOR_RULE } from "../monitor-rule.js";
import { WAKEUP_LIFETIME } from "../wakeup-rule.js";
import { api, assertInScope, assertServiceInScope, enc, int, listOrText, obj, qs, refusalAs, scopeWorkspace, serviceInScope, str } from "../lib.js";

// The instance of the chat: if this MCP server runs for a run in a project container, its environment carries that container's
// identifier "<projectId>/<instance>" (`CBASE_INSTANCE`, toolchain/mcp-config.js writeMcpConfig) — port list and port choice then ask
// the namespace OF the container, not that of B. Without an instance it is missing, and the URL is the plain one (qs omits empty
// values). Read at run time, like CBASE_CHAT_ID.
const chatInstance = () => process.env.CBASE_INSTANCE || undefined;
// The instance for start, stop and log of a service: the chat's, if the service belongs to its project — a service of another
// project has nothing to do with it (the route would reject the identifier of a foreign project with 400; from a project network
// the fence sets its own anyway). Without an instance it is missing, and the URL is the plain one.
const serviceInstance = (svc) => {
  const k = chatInstance();
  if (k && k.startsWith(`${svc.projectId}/`)) return k;
  // Without an instance it would start on the server, where this agent does not work and nobody would look for it.
  if (onMachine()) throw new Error(`"${svc.name}" belongs to another project than this chat, so it cannot run in the folder you work in.`);
  return undefined;
};
// A run on a connected machine (toolchain/mcp-config.js): the services run in its folder there.
const onMachine = () => process.env.CBASE_MACHINE === "1";

// The reading guide of an answer of cbase_ports_running: one sentence per field THIS answer carries — it names its meaning itself,
// instead of the description explaining every conceivable field. The fields themselves stay as the route delivers them (projects/routes.js
// portRoutes); `interpretation` stands first so that the model reads it before the data.
export const PORTS_INTERPRETATION = Object.freeze({
  process: "process = pid/cmd/cwd of the process actually listening (best effort).",
  mismatch: "mismatch: true = a process listens there that does NOT belong to the registered service.",
  reserved: "reserved = registered ports that are not currently running: they, too, are TAKEN and must not be used for other services.",
  conflict: "findings kind \"conflict\" = several projects claim the same port.",
  occupiedByOther: "findings kind \"occupiedByOther\" = a process other than the registered service listens there — do NOT simply start your own service there.",
  unregistered: "findings kind \"unregistered\" = something from a PROJECT FOLDER listens on a port that no service claims: invisible in the apps view and not clickable in the port forwarding — register it with cbase_service_add or end it.",
  incomplete: "findingsComplete: false = without process resolution or not read in every namespace — the empty findings list is then no acquittal.",
  unreachable: "unreachable = namespaces (instances whose container is not running or missing) that could NOT be checked — an unchecked namespace is not an empty one.",
});
export function portsInterpretation(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return r;
  const open = Array.isArray(r.open) ? r.open : [];
  const kinds = new Set((Array.isArray(r.findings) ? r.findings : []).map((b) => b?.kind));
  const L = PORTS_INTERPRETATION;
  const interpretation = [
    ...(open.some((o) => o && o.process) ? [L.process] : []),
    ...(open.some((o) => o && o.mismatch === true) ? [L.mismatch] : []),
    ...(Array.isArray(r.reserved) && r.reserved.length ? [L.reserved] : []),
    ...["conflict", "occupiedByOther", "unregistered"].filter((a) => kinds.has(a)).map((a) => L[a]),
    ...(r.findingsComplete === false ? [L.incomplete] : []),
    ...(Array.isArray(r.unreachable) && r.unreachable.length ? [L.unreachable] : []),
  ];
  return interpretation.length ? { interpretation, ...r } : r;
}

// The two versions of the description of cbase_ports_list: same head, different world of conflicts.
const PORTS_LIST_HEADER = "This is the only port source — there is no separate registry. THE FIRST TOOL when you want to start a service of a project: if the app is listed here, it is already registered and is started with cbase_service_start (id) via its stored start command — NOT as a second process on another port next to it.";
export const PORTS_LIST_IN_B = `All registered services of the projects with the port each CLAIMS (with service id, project, name, startCommand; without a port: port null, at the end). ${PORTS_LIST_HEADER} A port CONFLICT exists as soon as more than one project in this network claims the same port; a project in its own container (entry with \`hint\`) listens in its own network namespace and is in no conflict. Entries of foreign workspaces appear only as {port, external:true} (for the conflict check), without project details.`;
export const PORTS_LIST_IN_PROJECT = `The registered services of THIS project with the port each CLAIMS (with service id, name, startCommand, \`hint\`; without a port: port null, at the end). ${PORTS_LIST_HEADER} The project runs in its own container with its own network namespace: ports of other projects do not appear here, and the same port of another project is no conflict.`;

export const PORTS_LIST_ON_MACHINE = `The registered services of THIS project with the port each uses (with service id, name, startCommand; without a port: port null, at the end). ${PORTS_LIST_HEADER} They run in your folder on the human's machine; whether a port is free there is said when you start the service.`;

// The refusals of a start that another tool resolves, by the `code` of the route (projects/routes.js): there the sentence is for the
// button of a human, in their language and without a tool.
const START_REFUSED = (svc) => ({
  SERVICE_RUNNING: `"${svc.name}" is already running — read its output with cbase_service_log (id ${svc.id}); to start it anew, stop it first with cbase_service_stop.`,
  PORT_OCCUPIED: `Port ${svc.port} of "${svc.name}" is already in use by something else — cbase_ports_running says by what. End that, or move the service to a free port (cbase_ports_free) with cbase_service_update (port, startCommand).`,
  NO_START_COMMAND: `"${svc.name}" has no start command stored — store it with cbase_service_update (id ${svc.id}, startCommand), then start it again.`,
});

// The same on a connected machine, where the route says what it found (server/machines/services.js).
const some = (list) => (list || []).join(", ");
const START_REFUSED_THERE = (svc) => ({
  SERVICE_RUNNING: START_REFUSED(svc).SERVICE_RUNNING, NO_START_COMMAND: START_REFUSED(svc).NO_START_COMMAND,
  PORT_OCCUPIED: (r) => `Port ${r.port} on the human's machine is in use by ${r.program || "another program"}${r.by ? `: it is the service "${r.by.service}" of the chat "${r.by.chat}" (chat:${r.by.chatId}). A project's service runs in one copy at a time; ask the human whether it may be stopped there` : ". It is not yours to end: ask the human, or start your service with another port"}.`,
  MACHINE_NEEDS: (r) => `"${svc.name}" was not started: ${some(r.missing)} is missing or not running on the human's machine. Tell them; install nothing yourself.`,
  IMAGE_ARCH: (r) => `"${svc.name}" was not started: there is no image for the processor of the human's machine: ${some(r.missing)}.`,
  COMPOSE_OUTSIDE: (r) => `"${svc.name}" was not started, because it leads out of your folder: ${some(r.outside)}. On the human's machine a service uses only what lies in its folder and what cbase creates for it.`,
  COMPOSE_COMMAND: `"${svc.name}" was not started: on the human's machine containers start only with a start command of the form "docker compose up <service>" (also with -f, --profile and --build), so that cbase can give them names and ports of their own. Do not start them from your shell instead.`,
});
const WAITS_FOR_DATA = "Nothing has started yet: the human first decides what becomes of the data of its databases (copied from the server, or empty). They see the question in this chat. You are told when they have answered, so do not start it again and do not wait: go on with something else or end your turn.";

const serviceTools = [
  {
    name: "cbase_ports_list",
    // Depends on the run: in the project container (CBASE_INSTANCE) the fence lets only the ports of THIS project through
    // (projectbox/fence.js filter "ports"), and the same port of another project is no conflict (own network namespace,
    // SET_PORTS_IN_PROJECT in the focus).
    description: () => (onMachine() ? PORTS_LIST_ON_MACHINE : chatInstance() ? PORTS_LIST_IN_PROJECT : PORTS_LIST_IN_B),
    inputSchema: obj({}),
    handler: async () => {
      const [ports, services] = await Promise.all([api("GET", "/api/ports"), api("GET", "/api/project-services")]);
      if (onMachine()) return services.filter((s) => chatInstance()?.startsWith(`${s.projectId}/`)).sort((a, b) => (a.port ?? Infinity) - (b.port ?? Infinity)).map(({ port, id, name, kind, tech, startCommand, description }) => ({ port, id, name, kind, tech, startCommand, description }));
      const ws = await scopeWorkspace();
      // A service without a port claims none and is missing in /api/ports, but it is started, stopped and changed by its id like any
      // other (serviceInScope finds it) — and this list is the only place a run gets the id from.
      const withoutPort = services.filter((s) => s.port == null && (!ws || s.workspaceId === ws))
        .map((s) => ({ port: null, id: s.id, name: s.name, kind: s.kind, tech: s.tech, container: s.container, startCommand: s.startCommand, projectId: s.projectId, projectName: s.projectName, workspaceId: s.workspaceId }));
      if (!ws) return [...ports, ...withoutPort];
      // Foreign workspaces: the port stays visible (conflict check!), the project identity does not. The hint of a converted
      // project (the server sets it: its port belongs to it, no conflict) travels there too — it names nobody.
      return [...ports.map((s) => (s.workspaceId === ws ? s : { port: s.port, external: true, ...(s.hint ? { hint: s.hint } : {}) })), ...withoutPort];
    },
  },
  {
    name: "cbase_ports_running",
    // The explanation of the fields stands in the ANSWER (`interpretation`, portsInterpretation) — and only for the fields this
    // answer carries, not 1,300 characters in the description whether there was a finding or not.
    description: "Checks via a live TCP check which ports are actually occupied and by whom — for conflicts, ports occupied by others and unregistered ports. Checked are 3000–9999 and all claimed ports, or a custom range in `ports`. The answer names findings as a statement (`findings`) and explains under `interpretation` every field it carries — an empty findings list is an acquittal only if `findingsComplete` is true.",
    inputSchema: obj({ ports: str("e.g. '3000-4000,5173,8080'") }),
    alsoReads: { ports: listOrText }, // [3000, 3001] goes out as "3000,3001" (qs)
    handler: async (a) => portsInterpretation(await api("GET", `/api/ports/running${qs({ ports: a.ports, instance: chatInstance() })}`)),
  },
  {
    name: "cbase_ports_free",
    description: "Finds the first free port from start (neither claimed by a project nor occupied live) — for a NEW, not yet registered service. For an app that already exists in the project this is the wrong tool: read cbase_ports_list and start the registered service with cbase_service_start instead. The answer names in `skipped` the claimed ports the search passed by, with service, project and stored start command — if the service you actually wanted to start is listed there, take it instead of a second process next to it.",
    inputSchema: obj({ start: int("start port (default 3000)"), end: int("end port (default 9999)") }),
    handler: (a) => api("GET", `/api/ports/free${qs({ start: a.start, end: a.end, instance: chatInstance() })}`),
  },
  {
    name: "cbase_service_add",
    description: "Registers a service with a port on a project (project_services) — e.g. a permanent dev server the scan did not capture. projectId from cbase_projects_list.",
    inputSchema: obj({
      projectId: str("project ID (from cbase_projects_list)"),
      name: str("service name, e.g. frontend"), port: int("host port (1-65535) or omit"),
      kind: str("backend|frontend|db|cache|queue|worker|infra|other"), container: str("Docker container (optional)"),
      tech: str("technology (optional)"), startCommand: str("start command (optional, at most 2000 characters)"), description: str("(optional)"),
    }, ["projectId", "name"]),
    handler: async (a) => api("POST", "/api/project-services", {
      projectId: await assertInScope(a.projectId), name: a.name, port: a.port ?? null, kind: a.kind,
      container: a.container, tech: a.tech, startCommand: a.startCommand, description: a.description,
    }),
  },
  {
    name: "cbase_service_update",
    description: "Corrects the port or start command of a registered service so that the apps view is right without a new scan — e.g. AFTER you have really resolved a conflict. id from cbase_ports_list. Set `port` to the host port now actually used and/or `startCommand` to the command that starts the service with the new port (e.g. `docker compose -f docker-compose.yml -f docker-compose.cbase.yml up -d web`). The stored start command belongs to the project, not to your session: do not bend it for an intermediate state. If you do anyway, the answer names the displaced command in `replacedStartCommand` — then restore it at the end; the history is in cbase_service_command_history. A command over 2000 characters is rejected instead of shortened.",
    inputSchema: obj({
      id: int("service id from cbase_ports_list"),
      port: int("new host port (1-65535)"),
      startCommand: str("new start command of the service (optional)"),
      description: str("new description: what the service is, which port is assigned to it, which env variable breaks it. Correct it TOO if your start command contradicts it — a description that says something different from the command next to it sends the next person astray (optional)"),
    }, ["id"]),
    handler: async (a) => {
      const body = {};
      if (typeof a.port === "number") body.port = a.port;
      if (typeof a.startCommand === "string") body.startCommand = a.startCommand;
      if (typeof a.description === "string") body.description = a.description;
      return api("PATCH", `/api/project-services/${enc(await assertServiceInScope(a.id))}`, body);
    },
  },
  {
    name: "cbase_service_delete",
    description: "Removes a service (project_services) — e.g. when it no longer exists. A running one is rejected: stop it first with cbase_service_stop, without its entry nothing could stop it any more. id from cbase_ports_list.",
    inputSchema: obj({ id: int("service id from cbase_ports_list") }, ["id"]),
    handler: async (a) => api("DELETE", `/api/project-services/${enc(await assertServiceInScope(a.id))}`),
  },
  {
    name: "cbase_service_log",
    description: "Reads the last lines of the log of a registered service: the process log for a simple start, `docker logs` for container services. Also stopped containers — useful for crash diagnosis. id from cbase_ports_list.",
    inputSchema: obj({ id: int("service id from cbase_ports_list"), lines: int("number of lines (default 300, max 2000)") }, ["id"]),
    handler: async (a) => {
      const svc = await serviceInScope(a.id);
      const r = await api("GET", `/api/projects/${enc(svc.projectId)}/services/${enc(svc.id)}/log${qs({ lines: a.lines, instance: serviceInstance(svc) })}`);
      return r.log?.trim() ? r.log : "(no log available — service never started or container removed)";
    },
  },
  {
    name: "cbase_service_command_history",
    description: "The REPLACED start commands of a service, most recent first. Meant for restoring a stored command that someone — possibly you yourself in an earlier turn — bent for an intermediate state. id from cbase_ports_list.",
    inputSchema: obj({ id: int("service id from cbase_ports_list") }, ["id"]),
    handler: async (a) => api("GET", `/api/project-services/${enc(await assertServiceInScope(a.id))}/command-history`),
  },
  {
    name: "cbase_service_start",
    description: "Starts a registered service via its stored start command (like the simple start in the UI; log afterwards via cbase_service_log). Error if it is already running, the port is occupied or no start command is stored — if the start command is missing, store it with cbase_service_update (startCommand) and then start again with this tool; never in the background from the shell yourself. id from cbase_ports_list.",
    inputSchema: obj({ id: int("service id from cbase_ports_list") }, ["id"]),
    handler: async (a) => {
      const svc = await serviceInScope(a.id);
      const start = (body) => api("POST", `/api/projects/${enc(svc.projectId)}/services/${enc(svc.id)}/start${qs({ instance: serviceInstance(svc) })}`, body);
      if (!onMachine()) return refusalAs(START_REFUSED(svc), () => start({ mode: "simple" }));
      const r = await refusalAs(START_REFUSED_THERE(svc), () => start({ mode: "simple", chatId: process.env.CBASE_CHAT_ID }));
      return r.waits === "data" ? WAITS_FOR_DATA : r;
    },
  },
  {
    name: "cbase_service_stop",
    description: "Stops a registered running service (process group/port/container — like the stop button in the UI). id from cbase_ports_list.",
    inputSchema: obj({ id: int("service id from cbase_ports_list") }, ["id"]),
    handler: async (a) => {
      const svc = await serviceInScope(a.id);
      return api("POST", `/api/projects/${enc(svc.projectId)}/services/${enc(svc.id)}/stop${qs({ instance: serviceInstance(svc) })}`);
    },
  },
  {
    name: "cbase_monitor",
    description: `Starts a monitor that wakes this chat beyond the end of your answer. THE monitor tool of this app (your provider has no built-in one in cbase). Exactly one of command (shell command) or ws (WebSocket URL). ${MONITOR_LIFETIME} ${MONITOR_RULE} With rows every line or text frame costs a model call: filter in the command (\`grep --line-buffered\`, \`awk\` with \`fflush()\`) and cover error cases; the server summarizes too many reports and ends a constant barrage. Do not poll. Time limit: rows default 2 min, end default 4 h, at most 24 h; persistent=true without a time limit.`,
    inputSchema: obj({
      command: str("shell command: with rows one that produces output on relevant events; with end the command itself (build, test suite); not together with ws"),
      ws: str("ws:// or wss:// URL; with rows every text frame is an event, with end the closing of the connection counts; not together with command"),
      protocols: { type: "array", items: { type: "string" }, description: "optional WebSocket subprotocols" },
      description: str("short description of the watched state (appears on the card under Background Tasks)"),
      report: { type: "string", enum: ["rows", "end"], description: "rows (default) = every output line wakes you; end = only the end wakes you, once" },
      timeout_ms: int("time limit in ms (default 120000 with rows, 14400000 with end; max. 86400000); ignored with persistent"),
      persistent: { type: "boolean", description: "true = a lasting watch: no time limit, no cap on events, starts again after a server restart; until cbase_monitor_stop, the command ends or the human stops it" },
    }, ["description"]),
    handler: async (a) => {
      const chatId = process.env.CBASE_CHAT_ID;
      if (!chatId) throw new Error("No chat context (CBASE_CHAT_ID missing) — the monitor cannot be assigned to a chat.");
      return api("POST", `/api/chats/${enc(chatId)}/monitor`, a);
    },
  },
  {
    name: "cbase_monitor_stop",
    description: "Ends a monitor of this chat started with cbase_monitor (also from a later turn).",
    inputSchema: obj({ task_id: str("task ID from the result of cbase_monitor") }, ["task_id"]),
    handler: async (a) => {
      const chatId = process.env.CBASE_CHAT_ID;
      if (!chatId) throw new Error("No chat context (CBASE_CHAT_ID missing).");
      return api("POST", `/api/chats/${enc(chatId)}/monitor/stop`, { taskId: a.task_id, from: "agent" });
    },
  },
  {
    name: "cbase_wakeup",
    description: `Sets a wakeup for THIS chat: at the planned time a new turn begins automatically with your prompt. Use it when you wait for something no monitor can watch (foreign service without a log, fixed waiting time, "check again in an hour") — instead of sleeping, polling or leaving the task undone. THE wakeup tool of this app (your provider has no built-in wakeups or schedules in cbase); cbase shows it to the user under Background Tasks. ${WAKEUP_LIFETIME}`,
    inputSchema: obj({
      delaySeconds: int("seconds until the continuation (max. 86400 = 24 h)"),
      prompt: str("What you want to do then — this text starts the next turn. Write it so that you understand it without the rest of the conversation."),
      reason: str("Short reason for the chosen waiting time (shown to the user next to the clock time)"),
      stop: { type: "boolean", description: "true = cancel the planned continuation (delaySeconds then does not apply)" },
    }),
    handler: async (a) => {
      const chatId = process.env.CBASE_CHAT_ID;
      if (!chatId) throw new Error("No chat context (CBASE_CHAT_ID missing) — a wakeup cannot be assigned to a chat.");
      return api("POST", `/api/chats/${enc(chatId)}/wakeup`, a);
    },
  },
];

export { serviceTools };
