// A project container without docker, for tests of what runs "in" it: a command in the main of `projectId` runs here, with IN_CONTAINER=yes in its
// environment, and is noted in `inside`. `state()` says how the container stands. Not a test — a helper; in the server process of a test it is set
// by agent-server-child.mjs (CBASE_TEST_PLAYED_CONTAINER: { projectId, subnet, processes, stateFile }).
import { spawn } from "node:child_process";
import { setInstanceSource } from "../electron/server/runs/instance.js";
import { setInProjectSeam } from "../electron/server/runtime/inProject.js";

export function playContainer({ projectId, subnet, processes, state = () => "ready", inside = [] }) {
  const main = { projectId, instance: "main", identifier: `${projectId}/main`, get state() { return state(); }, gateway: "127.0.0.1", subnet };
  setInstanceSource((id, name) => (id === projectId && name === "main" ? main : null));
  setInProjectSeam({
    program: () => "docker", processLocation: () => processes, container: (inst) => `cbase-p-${inst.projectId}`,
    kind(args, { env, ...o }) {
      inside.push(args);
      if (args.includes("kill")) return spawn("true", [], o);
      const cwd = args[args.indexOf("-w") + 1];
      return spawn(args[args.indexOf("--") + 1], args.slice(args.indexOf("--") + 2), { ...o, cwd, env: { ...env, IN_CONTAINER: "yes" } });
    },
  });
  return inside;
}
