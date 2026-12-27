// Paths of a connected machine, calculated on the server. An absolute path of a machine is its text: node:path of this process would read
// it with the rules of the server ("C:\x" is a relative name there). So every calculation on such a path asks the instance for its rules.
// Relative names between server and machine always have "/". A leaf: node:* only.
//
// Upper and lower case is never folded here: whether a folder tells them apart is measured (`caseSensitive` of the instance).
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The path rules of an instance; everything that is not a machine has those of this server. */
export function pathOf(inst) {
  if (inst?.kind !== "machine") return path;
  if (inst.paths === "posix") return path.posix;
  if (inst.paths === "win32") return path.win32;
  throw new Error(`The machine did not say how its paths are written (${inst.identifier})`);
}

/** The relative name ("/") of `abs` below `root`: "" for the root itself, null for what lies outside. */
export function relIn(inst, root, abs) {
  const p = pathOf(inst);
  const rel = p.relative(root, abs);
  if (rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel)) return null;
  return rel.split(p.sep).join("/");
}

/** The machine's path for a relative name ("/") below `root`; throws for one that leads out. */
export function absIn(inst, root, rel) {
  const p = pathOf(inst);
  const abs = p.join(root, ...String(rel).split("/"));
  if (p.isAbsolute(String(rel)) || relIn(inst, root, abs) === null) throw new Error(`Not a name below ${root}: ${rel}`);
  return abs;
}

const windows = (inst) => pathOf(inst).sep === "\\";
/** `file://` addresses, as a language server on that machine writes and reads them. */
export const fileUrlOf = (inst, abs) => pathToFileURL(abs, { windows: windows(inst) }).href;
export const pathOfFileUrl = (inst, url) => fileURLToPath(url, { windows: windows(inst) });
