// The copies of projects on this machine: folders below `copies` that hold `.cbase-copy`, a JSON file { copyId, … } the server lays down
// when it builds one. They are found by it, so a machine that was paired anew still knows them. A folder a person chose has none: nothing
// here ever removes it. Whoever works in a copy can write that file, and every id stands in `hello`, which is one frame: so an id has a length.
import fs from "node:fs";
import path from "node:path";

export const COPY_FILE = ".cbase-copy";
const DEPTH = 3; // <copies>/<project>/<chat>

export function copies(root, depth = DEPTH) {
  const found = [];
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    let about = null;
    try { about = JSON.parse(fs.readFileSync(path.join(dir, COPY_FILE), "utf8")); } catch { /* none, or not one of ours */ }
    if (typeof about?.copyId === "string" && about.copyId.length <= 200) found.push({ copyId: about.copyId, root: dir });
    else if (depth > 1) found.push(...copies(dir, depth - 1));
  }
  return found;
}
/** The copy a folder below `root` belongs to, or the folder itself: one a copy is only being made in has no file yet. */
export function copyAbove(root, dir) {
  for (let at = dir; at !== root && path.dirname(at) !== at; at = path.dirname(at)) if (fs.existsSync(path.join(at, COPY_FILE))) return at;
  return dir;
}
export const copyRoot = (root, copyId) => copies(root).find((c) => c.copyId === copyId)?.root ?? null;
