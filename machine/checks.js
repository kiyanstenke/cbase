// What is there on this machine and what is missing, measured before somebody needs it. Reported to the server (`checks` in hello and can,
// and the operation of that name) and printed by `cbase-machine check`. It only looks: nothing is installed, no access is read — of a
// sign-in it learns whether there is one, whose it is and until when it holds, from the CLI itself.
//
//   { disk:{ freeBytes }, tools:[{ name, found, version }], docker:{ running, platform }|null,
//     cli:{ claude:{ version, offered, bytes, download, signedIn:true|false|null, account, endsAt }, codex:{ …the same }, lsp:{ installed, offered, bytes, download } },
//     permissions:[{ id, state }], copies?:[copyId], project?:{ programs:[{ name, found }], images:[{ name, runs:"native"|"translated"|"no"|"unknown" }] } }
// signedIn null: nobody could be asked (not set up, or no answer). `copies`: the ones that lie here (copies.js), also from an earlier connection of this
// machine; missing: nothing is allowed here, and the server learns nothing about folders. `project` asks the network about images: it, too, only with
// a permission (service.js).
import fs from "node:fs";
import path from "node:path";
import { LIMITS } from "./protocol.js";
import { output } from "./run-program.js";

// The last: what it does not run without.
const TOOLS = [["git", "git", ["--version"]], ["git-lfs", "git-lfs", ["--version"], "git"], ["docker", "docker", ["--version"]], ["docker compose", "docker", ["compose", "version"]]];

/** The file of a program in the PATH of `env`, or null. `except`: files that count as not there (platform/index.js `standIns`). */
export function inPath(name, env, except = []) {
  const key = Object.keys(env).find((n) => n.toUpperCase() === "PATH");
  const runs = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile() && !except.includes(fs.realpathSync(file)); } catch { return false; } };
  return (env[key] || "").split(path.delimiter).filter(path.isAbsolute).map((d) => path.join(d, name)).find(runs) || null;
}

// Containers of a Linux image on another processor run translated where Docker brings a translator: for these pairs its desktop does.
const TRANSLATED = new Set(["linux/amd64 on linux/arm64", "linux/arm64 on linux/amd64"]);
export function imageRuns(platforms, here) {
  if (!platforms?.length || !here) return "unknown";
  if (platforms.includes(here)) return "native";
  return platforms.some((p) => TRANSLATED.has(`${p} on ${here}`)) ? "translated" : "no";
}
async function platformsOf(image, env) {
  if (image.startsWith("-")) return null; // the name comes from a project's file, and would be read as an option
  const local = await output("docker", ["image", "inspect", "--format", "{{.Os}}/{{.Architecture}}", image], { env });
  if (local.code === 0) return [local.stdout.trim()];
  const remote = await output("docker", ["manifest", "inspect", "--verbose", image], { env, timeout: 30_000 });
  if (remote.code !== 0) return null;
  try { return [JSON.parse(remote.stdout)].flat().map((m) => m.Descriptor?.platform).filter(Boolean).map((p) => `${p.os}/${p.architecture}`); } catch { return null; }
}

/** The sign-ins, asked of the CLIs. `call(what, args)` → [program, ...args] | null. `org`: one address can be signed in with a plan of its own and with that
 *  of a team, and only the two together say whose limits they are. */
export async function signIns({ programs, env, cwd }) {
  const ask = async (what, args) => { const c = programs.call(what, args); return c ? output(c[0], c.slice(1), { env, cwd }) : null; };
  const [claude, codex] = await Promise.all([ask("claude", ["auth", "status", "--json"]), ask("codex", ["login", "status"])]);
  const none = { signedIn: null, account: null, endsAt: null };
  let one = { ...none, org: null };
  try {
    const s = JSON.parse(claude.stdout);
    if (typeof s.loggedIn === "boolean") one = { signedIn: s.loggedIn, account: s.email || (s.loggedIn ? s.authMethod : null) || null, endsAt: s.loginExpiresAt ?? null, org: s.orgId || null };
  } catch { /* not set up, or no answer */ }
  const said = `${codex?.stdout || ""}${codex?.stderr || ""}`;
  const yes = codex?.code === 0 && /logged in/i.test(said);
  const two = yes ? { signedIn: true, account: /chatgpt/i.test(said) ? "ChatGPT" : /api key/i.test(said) ? "API key" : null, endsAt: null } : /not logged in/i.test(said) ? { ...none, signedIn: false } : none;
  return { claude: one, codex: two };
}

/** `env`: that of the login shell; `cliEnv`: that of the CLIs here; `dir`: a folder that is there. */
export async function measure({ platform, programs, env, cliEnv, dir, project = null }) {
  const { bavail, bsize } = fs.statfsSync(dir);
  const version = (r) => (r.code === 0 ? /\d+(\.\d+)+/.exec(r.stdout)?.[0] ?? "" : null);
  const standIns = platform.standIns(env);
  const [tools, server, signs, permissions] = await Promise.all([
    Promise.all(TOOLS.map(async ([name, program, args, needs = program]) => {
      const file = inPath(needs, env, standIns) && inPath(program, env, standIns);
      const v = file ? version(await output(file, args, { env, cwd: dir })) : null;
      return { name, found: v !== null, version: v };
    })),
    output("docker", ["version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"], { env, cwd: dir }),
    signIns({ programs, env: cliEnv, cwd: dir }),
    platform.permissions(),
  ]);
  const running = server.code === 0 && /^[a-z0-9]+\/[a-z0-9]+$/i.test(server.stdout.trim());
  const here = running ? server.stdout.trim() : null;
  const { version: lsp, ...lspOffer } = programs.about("lsp");
  const found = {
    disk: { freeBytes: bavail * bsize }, tools, docker: tools.find((t) => t.name === "docker").found ? { running, platform: here } : null,
    cli: { claude: { ...programs.about("claude"), ...signs.claude }, codex: { ...programs.about("codex"), ...signs.codex }, lsp: { installed: lsp !== null, ...lspOffer } },
    permissions,
  };
  if (project) {
    found.project = {
      programs: project.programs.slice(0, 50).map((name) => ({ name, found: /^[\w.+-]+$/.test(name) && inPath(name, env, standIns) !== null })),
      images: await Promise.all(project.images.slice(0, 20).map(async (name) => ({ name, runs: running ? imageRuns(await platformsOf(name, env), here) : "unknown" }))),
    };
  }
  return found;
}
/** The same as far as a change of it is worth a word to the server: free room moves all the time. */
export const comparable = ({ disk, ...rest }) => JSON.stringify({ ...rest, room: (disk?.freeBytes ?? 0) >= LIMITS.freeDisk });
