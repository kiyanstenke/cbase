// What goes into the package of the service for connected machines (machine/), pure or on a folder: which files, which versions of the CLIs,
// what the server is told about it. Building, signing and uploading: targets/machine.mjs.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UNPACKED } from "../../../machine/update.js";

export const APP = "cbase Machine.app";
/** Of machine/, everything that runs: no tests, no cases of the contract, no sources of the starter, no installer. */
export const SERVICE_FILES = Object.freeze(["*.js", "platform/**/*.js", "package.json", "package-lock.json"]);

export function serviceFiles(machine) {
  return fs.globSync(SERVICE_FILES, { cwd: machine }).map((f) => f.split(path.sep).join("/")).filter((f) => !f.startsWith("node_modules/")).sort();
}

const CLAUDE = "@anthropic-ai/claude-code", CODEX = "@openai/codex", LSP = "typescript-language-server";
/**
 * The CLIs and language servers a machine sets up are those of the backend image: one place names the versions, its Dockerfile.
 * → { claude: { "@anthropic-ai/claude-code": "x.y.z" }, codex: {…}, lsp: { … } }; throws when one is missing or not pinned.
 */
export function pinnedPrograms(dockerfile) {
  const lines = dockerfile.replace(/\\\n/g, " ").split("\n").filter((l) => /^RUN npm install -g /.test(l));
  const packages = (l) => Object.fromEntries(l.split("&&")[0].replace(/^RUN npm install -g /, "").trim().split(/\s+/).map((p) => { const at = p.lastIndexOf("@"); return at > 0 ? [p.slice(0, at), p.slice(at + 1)] : [p, ""]; }));
  const lineWith = (name) => lines.map(packages).find((p) => Object.hasOwn(p, name)) || {};
  const [clis, lsp] = [lineWith(CLAUDE), lineWith(LSP)];
  const found = { claude: { [CLAUDE]: clis[CLAUDE] }, codex: { [CODEX]: clis[CODEX] }, lsp };
  for (const [what, some] of Object.entries(found)) {
    if (!Object.keys(some).length || Object.values(some).some((v) => !/^\d+\.\d+\.\d+$/.test(v || ""))) throw new Error(`The backend Dockerfile pins no version for ${what}: ${JSON.stringify(some)}`);
  }
  return found;
}
/**
 * The list of the language servers stands in the repository (machine/lists/lsp), so that what a machine loads changes only with a commit.
 * → why it is not the list of these versions, or null. Anew after a change: `npm install --package-lock-only` in that folder.
 */
export function listFault(dependencies, { dependencies: named = {} }, { packages = {} }) {
  const say = (o) => JSON.stringify(Object.entries(o).sort());
  if (say(named) !== say(dependencies)) return `its package.json names ${say(named)}, the backend image ${say(dependencies)}`;
  const wrong = Object.entries(dependencies).find(([name, version]) => packages[`node_modules/${name}`]?.version !== version);
  if (wrong) return `its lock file holds ${wrong[0]} in version ${packages[`node_modules/${wrong[0]}`]?.version ?? "none"}, not ${wrong[1]}`;
  const open = Object.entries(packages).find(([at, p]) => at && !(p.integrity && String(p.resolved).startsWith("https://registry.npmjs.org/")));
  return open ? `${open[0]} is not from the registry of npm, or without a checksum` : null;
}
/** The version a person reads: of the program itself, of the language servers the first eight characters of the sum over all. */
export const programVersion = (what, dependencies) => (what === "lsp" ? crypto.createHash("sha256").update(JSON.stringify(dependencies)).digest("hex").slice(0, 8) : Object.values(dependencies)[0]);

/** `<os>-<arch>.json` beside the package, as the gateway reads it on every request. */
export function manifest(file, version) {
  const bytes = fs.readFileSync(file);
  return { version, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

/** Only from the system the package is for, and only what everybody can start: → the reason against it, or null. */
export function nodeFault({ version, archs, libraries }, arch) {
  if (!/^v22\./.test(version)) return `Node ${version}: the service runs on 22`;
  if (!archs.includes(arch === "x64" ? "x86_64" : arch)) return `this Node runs on ${archs.join(", ")}, not on ${arch}`;
  const foreign = libraries.filter((l) => !/^(\/usr\/lib\/|\/System\/Library\/)/.test(l));
  return foreign.length ? `this Node needs ${foreign[0]}, which other machines do not have; use one from nodejs.org` : null;
}

/** Larger than this no machine unpacks it, and the update would never arrive. */
export const sizeFault = (bytes, most = UNPACKED) => (bytes > most * 0.9 ? `The package takes ${bytes} bytes; a machine unpacks at most ${most} (machine/update.js).` : null);

export const BASE_SIZE = 4096;
/** Bytes a folder takes on the disk, about: what the person is told before a CLI is loaded. */
export function sizeOf(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + Math.ceil(fs.statSync(path.join(e.parentPath, e.name)).size / BASE_SIZE) * BASE_SIZE, 0);
}
