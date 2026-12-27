// The MCP servers of a run on a connected machine, as toolchain/mcp-config.js writes them for every run: with which access, which of them, and
// where each one runs (mcp-host.js starts them).
//   the one of cbase     beside the backend. In a project with a container of its own it carries the token of the machine's instance, so the fence
//                        judges it as it judges every agent of that project: another project of the workspace answers 403.
//   those of the person  where they run for every other chat of the project: in its container, if it has one, with the working folder of the project.
//                        One that needs the container while that is not running is not offered, and the prompt says so. A CLI that goes on after a
//                        restart has it already: there it stays and comes when the container is ready (`later`, mcp-host.js) — never beside the backend.
import * as store from "../store.js";
import { backendAccessFor } from "../runs/backend-access.js";
import { instanceForProject } from "../runs/instance.js";

/** For writeMcpConfig, instead of the access of a project container. */
export function accessThere(inst) {
  const own = instanceForProject(inst.projectId);
  return { machine: true, instance: inst.identifier, ...(own ? { token: backendAccessFor(inst).token } : {}) };
}

const inContainer = (s) => s.transport !== "http" && s.transport !== "sse";

/** Of the servers of a chat those that can run now → { servers, missing }: `missing` is a section of the system prompt, or "". `goesOn`: the CLI is at
 *  work already, with all of them. */
export function serversThere(inst, servers, { goesOn = false } = {}) {
  const own = instanceForProject(inst.projectId);
  if (goesOn || !own || own.state === "ready") return { servers, missing: "" };
  const without = servers.filter(inContainer).map((s) => `"${s.name}"`);
  return {
    servers: servers.filter((s) => !inContainer(s)),
    missing: without.length ? `\n\n# MCP servers that are missing now\nThe project's container on the server is not running, so these MCP servers are not there in this turn: ${without.join(", ")}. If the task needs one, say so.` : "",
  };
}

/** Both for do-run.js. */
export const toolsOf = (inst, servers, o) => ({ ...serversThere(inst, servers, o), access: accessThere(inst) });

/** The entries with the place each one runs in → name → entry, for McpHost. */
export function placed(inst, entries) {
  const own = instanceForProject(inst.projectId);
  const cwd = store.getProject(inst.projectId)?.path || store.getWorkspace(inst.workspaceId)?.path;
  const inside = (container, e) => ({ ...e, cwd, container, env: { ...e.env, CBASE_BASE_URL: backendAccessFor(container).backendUrl || e.env.CBASE_BASE_URL } });
  return Object.fromEntries(Object.entries(entries).map(([name, e]) => {
    if (!e.env?.CBASE_AIRLOCK || !own) return [name, { ...e, cwd }]; // only the servers of the person carry the key of the airlock
    if (own.state === "ready") return [name, inside(own, e)];
    if (!inContainer(store.getMcpServerInternal(e.args[e.args.indexOf("--server") + 1]) || {})) return [name, { ...e, cwd }]; // the backend asks it over the network
    return [name, { ...e, cwd, later: () => { const now = instanceForProject(inst.projectId); return now?.state === "ready" ? inside(now, e) : null; } }];
  }));
}
