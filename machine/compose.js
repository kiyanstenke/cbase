// The containers that belong to the copies on this machine: they are Docker's, no list of processes reaches them. Two ways lead to them:
//   by name    the projects a start of cbase named (`cbase-<copyId>`), written down at the start. They are taken down; their data stays.
//   by folder  what an agent or a person started with Compose inside a copy, under whatever name: Docker knows the folder of every project.
//              These containers are stopped and stay, so the data in them does too.
// Nothing else is touched: no project of the person's own, wherever else its folder lies, and not one of the same name.
//
// A name goes once it was taken down and comes back with the next start: otherwise a Docker that is switched off months later would count for
// containers that still run. Without Docker nothing runs in it, so that is no leftover, but it is said (`silent`).
import fs from "node:fs";
import path from "node:path";
import { output } from "./run-program.js";

const NAME = /^cbase-[a-z0-9]+$/;
const FOLDER = "com.docker.compose.project.working_dir";
const DOWN_MS = 90_000;
/** The project a start names, or null. */
export function projectOf({ program, args }) {
  if (program !== "docker" || args[0] !== "compose") return null;
  const at = args.findIndex((a) => a === "-p" || a === "--project-name");
  const name = at > 0 ? args[at + 1] : args.find((a) => typeof a === "string" && a.startsWith("--project-name="))?.slice("--project-name=".length);
  return typeof name === "string" && NAME.test(name) ? name : null;
}

export class Compose {
  /** `list()` → [{ name, projectId, workspaceId }], `save(list)`; `env()`: the environment that finds docker */
  constructor({ list, save, env }) { Object.assign(this, { list, save, env }); }
  #docker(args, timeout = DOWN_MS) { return output("docker", args, { env: this.env(), timeout }); }
  started(frame) {
    const name = projectOf(frame);
    if (name && !this.list().some((p) => p.name === name)) this.save([...this.list(), { name, projectId: frame.projectId, workspaceId: frame.workspaceId }]);
  }
  /** → { left: the names that could not be taken down, silent: Docker does not answer }. With `volumes` their data goes too, and the images built for them. */
  async down(names = this.list().map((p) => p.name), { volumes = false, timeout = DOWN_MS } = {}) {
    const codes = await Promise.all(names.map(async (name) => (await this.#docker(["compose", "-p", name, "down", "--remove-orphans", ...(volumes ? ["--volumes", "--rmi", "local"] : [])], timeout)).code));
    const left = names.filter((_, i) => codes[i] !== 0);
    const gone = names.filter((n) => !left.includes(n));
    // A name too many costs one more question; a disk without room is no reason to call the stop a failure.
    if (this.list().some((p) => gone.includes(p.name))) { try { this.save(this.list().filter((p) => !gone.includes(p.name))); } catch { /* asked again the next time */ } }
    return { left, silent: left.length > 0 && (await this.#docker(["version", "--format", "{{.Server.Version}}"], 15_000)).code !== 0 };
  }
  /** Running containers whose Compose project lies in a folder `mine` says yes to: [{ id, name, dir }] */
  async #inside(mine) {
    const { code, stdout } = await this.#docker(["ps", "--filter", `label=${FOLDER}`, "--format", `{{.ID}}\t{{.Names}}\t{{.Label "${FOLDER}"}}`], 15_000);
    if (code !== 0) return [];
    return stdout.split("\n").map((l) => l.split("\t")).filter((f) => f.length === 3 && /^[0-9a-f]+$/.test(f[0]) && path.isAbsolute(f[2])).map(([id, name, dir]) => ({ id, name, dir: real(dir) })).filter((c) => mine(c.dir));
  }
  /** → the names of those that still run */
  async stopInside(mine) {
    const some = (await this.#inside(mine)).map((c) => c.id);
    if (!some.length) return [];
    await this.#docker(["update", "--restart=no", ...some]); // or Docker starts them again by itself the next time it begins
    await this.#docker(["stop", ...some]);
    return (await this.#inside(mine)).map((c) => c.name);
  }
  /** Everything of the names and the folders → { projects, containers: what still runs, silent } */
  async end({ names, mine }) {
    const { left, silent } = await this.down(names);
    return { projects: silent ? [] : left, containers: silent ? [] : await this.stopInside(mine), silent };
  }
}
const real = (dir) => { try { return fs.realpathSync(dir); } catch { return dir; } };
