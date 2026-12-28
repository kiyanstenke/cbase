// The package of the service for connected machines (machine/): build, sign, lay down next to the gateway. One package per system, made on
// that system; so far there is one for macOS.
//
//   cbase Machine.app/Contents/
//     MacOS/cbase-machine        the starter (machine/native/darwin/starter), what macOS binds its permissions and the key to
//     MacOS/cbase-processes      the helper that reads the scopes of processes
//     MacOS/node                 Node, thinned to this architecture
//     Resources/service/         machine/ with its packages, `npm/` and `sealed/`: the lists from which a machine sets up the CLIs itself
//
// UNSIGNED STAYS HERE. A machine takes nothing unsigned, and the installer neither; so without an identity the package is only built
// (`--unsigned`), never uploaded.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { REPO, config } from "../config.mjs";
import { act, isDryRun, probe } from "../../check/lib/sh.mjs";
import * as log from "../../check/lib/log.mjs";
import { rsyncUp, sshAct } from "../lib/ssh.mjs";
import { buildNumber } from "../lib/build-stamp.mjs";
import { APP, listFault, manifest, nodeFault, pinnedPrograms, programVersion, serviceFiles, sizeFault, sizeOf } from "../lib/machine-package.mjs";

const MACHINE = path.join(REPO, "machine");
const NATIVE = path.join(MACHINE, "native", "darwin");
const OUT = path.join(REPO, "machine", "dist");
const copy = (from, to, mode) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); if (mode) fs.chmodSync(to, mode); };

async function nodeOf(file) {
  const [version, archs, libraries] = await Promise.all([probe(file, ["--version"]), probe("lipo", ["-archs", file]), probe("otool", ["-L", file])]);
  return { version: version.stdout.trim(), archs: archs.stdout.trim().split(/\s+/), libraries: [...libraries.stdout.matchAll(/^\t(\S+) \(/gm)].map((m) => m[1]) };
}

/** → { file, target, version }: the package as a file, not signed when `identity` is empty. */
export async function buildMachine({ arch = process.arch, identity = "" } = {}) {
  if (process.platform !== "darwin") throw new Error("The package for macOS is built on a Mac.");
  log.step("Build the service for connected machines");
  const { version } = JSON.parse(fs.readFileSync(path.join(MACHINE, "package.json"), "utf8"));
  const node = config.machine.node || process.execPath;
  const fault = nodeFault(await nodeOf(node), arch);
  if (fault) throw new Error(`${node}: ${fault} (machine.node in deploy.local.json names another one).`);
  const target = `darwin-${arch}`;
  const stage = path.join(OUT, target);
  const contents = path.join(stage, APP, "Contents");
  const service = path.join(contents, "Resources", "service");
  if (!isDryRun()) fs.rmSync(stage, { recursive: true, force: true });
  if (!isDryRun()) for (const d of [path.join(contents, "MacOS"), service]) fs.mkdirSync(d, { recursive: true });

  const swift = (folder, name) => act("xcrun", ["swiftc", "-O", "-target", `${arch === "x64" ? "x86_64" : arch}-apple-macos13.0`, ...fs.globSync(`${folder}/*.swift`, { cwd: NATIVE }).sort().map((f) => path.join(NATIVE, f)), "-o", path.join(contents, "MacOS", name)]);
  await swift("starter", "cbase-machine");
  await swift("processes", "cbase-processes");
  if ((await probe("lipo", ["-archs", node])).stdout.trim().includes(" ")) await act("lipo", [node, "-thin", arch === "x64" ? "x86_64" : arch, "-output", path.join(contents, "MacOS", "node")]);
  else await act("cp", [node, path.join(contents, "MacOS", "node")]);
  if (isDryRun()) { log.detail("The files of the service, its packages and the lists follow here."); return { file: path.join(OUT, `${target}.tar.gz`), target, version }; }
  fs.chmodSync(path.join(contents, "MacOS", "node"), 0o755);
  const { number, warning } = await buildNumber();
  if (number === null) throw new Error(warning);
  const plist = fs.readFileSync(path.join(NATIVE, "Info.plist"), "utf8").replace("@VERSION@", version).replace("@BUILD@", String(number));
  fs.writeFileSync(path.join(contents, "Info.plist"), plist);

  for (const f of serviceFiles(MACHINE)) copy(path.join(MACHINE, f), path.join(service, f));
  await act("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: service, timeout: 600_000 });
  const prebuilds = path.join(service, "node_modules", "node-pty", "prebuilds");
  for (const n of fs.readdirSync(prebuilds)) if (n !== target) fs.rmSync(path.join(prebuilds, n), { recursive: true, force: true });
  fs.chmodSync(path.join(prebuilds, target, "spawn-helper"), 0o755); // npm lays it down without the right to run
  await npmInto(node, path.join(service, "npm"));
  await seal(path.join(service, "sealed"));
  log.ok(`${APP} ${version} for ${target}`);

  const tooLarge = sizeFault(sizeOf(path.join(stage, APP)));
  if (tooLarge) throw new Error(tooLarge);
  if (identity) await sign(path.join(stage, APP), identity);
  const file = path.join(OUT, `${target}.tar.gz`);
  await act("tar", ["-czf", file, "-C", stage, APP], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return { file, target, version };
}

/** npm as it came with this Node: the machine loads the CLIs with it and needs none of its own. */
async function npmInto(node, dir) {
  const from = path.join(path.dirname(fs.realpathSync(node)), "..", "lib", "node_modules", "npm");
  if (!fs.existsSync(path.join(from, "bin", "npm-cli.js"))) throw new Error(`No npm beside ${node} (${from}).`);
  fs.cpSync(from, dir, { recursive: true, dereference: true, filter: (f) => !/\/(docs|man)$/.test(f) });
}

/** The lists with every checksum, from the versions of the backend image, each tried once: what cannot be installed here is no list. */
async function seal(dir) {
  const pinned = pinnedPrograms(fs.readFileSync(path.join(REPO, "server/backend/Dockerfile"), "utf8"));
  const sizes = {};
  for (const [what, dependencies] of Object.entries(pinned)) {
    const list = path.join(dir, what);
    fs.mkdirSync(list, { recursive: true });
    const version = programVersion(what, dependencies);
    const own = path.join(MACHINE, "lists", what);
    if (fs.existsSync(own)) {
      const read = (n) => JSON.parse(fs.readFileSync(path.join(own, n), "utf8"));
      const fault = listFault(dependencies, read("package.json"), read("package-lock.json"));
      if (fault) throw new Error(`machine/lists/${what}: ${fault}`);
      for (const n of ["package.json", "package-lock.json"]) copy(path.join(own, n), path.join(list, n));
    } else {
      fs.writeFileSync(path.join(list, "package.json"), `${JSON.stringify({ name: `cbase-machine-${what}`, version: "1.0.0", private: true, dependencies }, null, 2)}\n`);
      await act("npm", ["install", "--package-lock-only", "--no-audit", "--no-fund"], { cwd: list, timeout: 600_000 });
    }
    // A cache of its own, empty: what lies in it afterwards is what a machine loads.
    const cache = path.join(dir, ".cache");
    await act("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", `--ignore-scripts=${what === "lsp"}`, "--cache", cache], { cwd: list, timeout: 1_800_000 });
    sizes[what] = { version, bytes: sizeOf(path.join(list, "node_modules")), download: sizeOf(path.join(cache, "_cacache", "content-v2")) };
    for (const d of [path.join(list, "node_modules"), cache]) fs.rmSync(d, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(dir, "sizes.json"), `${JSON.stringify(sizes, null, 2)}\n`);
}

/** Inside out: whatever is code signs first, the app last. */
async function sign(app, identity) {
  log.step("Sign the package");
  const code = (file, more = []) => act("codesign", ["--force", "--options", "runtime", "--timestamp", "--sign", identity, ...more, file]);
  const inside = (await probe("find", [path.join(app, "Contents"), "-type", "f"])).stdout.trim().split("\n");
  const machO = (f) => { const b = Buffer.alloc(4); const fd = fs.openSync(f, "r"); try { fs.readSync(fd, b, 0, 4, 0); } finally { fs.closeSync(fd); } return ["cffaedfe", "cafebabe", "cafebabf"].includes(b.toString("hex")); };
  const main = path.join(app, "Contents", "MacOS", "cbase-machine");
  for (const f of inside.filter((x) => x !== main && machO(x))) await code(f, path.basename(f) === "node" ? ["--entitlements", path.join(NATIVE, "node.entitlements")] : []);
  await code(app);
  await act("codesign", ["--verify", "--deep", "--strict", "-R=anchor apple generic and identifier \"dev.cbase.machine\"", app]);
  const { id, issuer, path: key } = config.mobile.apiKey;
  const zip = `${app}.zip`;
  await act("ditto", ["-c", "-k", "--keepParent", app, zip]);
  await act("xcrun", ["notarytool", "submit", zip, "--key", key, "--key-id", id, "--issuer", issuer, "--wait"], { timeout: 3_600_000 });
  await act("xcrun", ["stapler", "staple", app]);
  fs.rmSync(zip, { force: true });
}

/** Builds and, signed, lays it down next to the gateway, which reads the folder on every request: nothing is restarted. */
export async function deployMachine({ unsigned = false } = {}) {
  const { identity } = config.machine;
  if (!unsigned && !identity) throw new Error("No certificate named: machine.identity in deploy.local.json (\"Developer ID Application: …\"). `machine --unsigned` only builds, for looking at it here.");
  // Before an hour of building: a package Apple has not checked is taken by nobody, so none is laid down for them.
  const { id, issuer, path: key } = config.mobile.apiKey;
  if (!unsigned && !(id && issuer && key)) throw new Error("Nothing was built or uploaded: Apple cannot be asked to check the package without a key, mobile.apiKey (id, issuer, path) in deploy.local.json. Connected machines take only a package Apple has checked; they keep running the version they have.");
  const { file, target, version } = await buildMachine({ identity: unsigned ? "" : identity });
  if (unsigned) { log.warn(`Not signed, so it stays here: ${file}`); return; }
  log.step("The package to the server");
  const remote = `${config.remote.root}/machine-packages`;
  const about = path.join(OUT, `${target}.json`);
  if (!isDryRun()) fs.writeFileSync(about, `${JSON.stringify(manifest(file, version))}\n`);
  await sshAct(`mkdir -p '${remote}'`);
  // The package before the line that names it: in between the gateway sees sizes that do not fit, and names none.
  for (const f of [path.join(MACHINE, "install.sh"), file, about]) await rsyncUp(f, `${remote}/${path.basename(f)}`);
  log.ok(`Version ${version} for ${target}: connected machines take it as soon as no agent works there`);
}
