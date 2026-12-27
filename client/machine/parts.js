// What this app takes from the service for connected machines (machine/): the one place that knows the operating system, how a package is checked and
// laid down, the code for a phone. One source for both, packed under `parts/` beside this file (client/package.json, client/shell-files.json).
// Loaded when it is needed first: nothing of it has a part in the start of the app.
import fs from "node:fs";

const beside = new URL("./parts/", import.meta.url);
const ROOT = fs.existsSync(new URL("index.js", new URL("platform/", beside))) ? beside : new URL("../../machine/", import.meta.url);

let loaded = null;
/**
 * `platform`: the module of this system, null where none is written yet: then `unknown` says so. `target()`: "<os>-<arch>", under which a server keeps its package.
 * `stopHere({ platform, paths })`: the stop of the service itself (machine/stop.js), for a machine where no program of it is left to be asked.
 */
export function loadParts(root = ROOT) {
  loaded ??= (async () => {
    const part = (file) => import(new URL(file, root).href);
    const [{ platformFor, system }, { lay, switchTo, newer }, { Gateway, serverOrigin }, { qr }, { LIMITS }] = await Promise.all(["platform/index.js", "update.js", "gateway.js", "qr.js", "protocol.js"].map(part));
    const found = await platformFor().then((platform) => ({ platform, unknown: null }), (e) => ({ platform: null, unknown: e.message }));
    return { ...found, target: () => { const { os, arch } = system(); return `${os}-${arch}`; }, lay, switchTo, newer, Gateway, serverOrigin, qr, freeDisk: LIMITS.freeDisk, stopHere: async (o) => (await part("stop.js")).stopHere(o) };
  })();
  return loaded;
}
