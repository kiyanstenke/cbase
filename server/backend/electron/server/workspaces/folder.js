// The folder of a workspace that is deleted together with it — the ONE place that decides whether it may go, and removes it.
//
// workspaceFolder(ws)  → { path, exists, deletable, code, reason } — reads only. Deletable is only what cbase itself assigned: a folder
//   directly under the folder of the workspaces (git-auth.js managedWsRoot, managed operation), that is no link and no file, does not hold
//   or lie in the home folder's own data (the home folder, the data folder), and neither holds nor lies in another workspace or a project
//   of another workspace. Everything else is refused by name (`reason`, for a person) with a `code`:
//     NOT_MANAGED · OUTSIDE · LINK · NOT_A_FOLDER · SYSTEM · OTHER_WORKSPACE · OTHER_PROJECT · UNREADABLE
//   A folder that is already gone is deletable (there is nothing left to refuse, the second attempt after a break goes on).
//   Compared are the REAL paths: a link in a parent folder must not make two names of one folder look like two folders.
// projectsOutside(ws)  → the projects whose folder does not lie in the workspace's folder. Their files stay, whatever is ticked.
// real(path)  → the real path; of one that does not exist (any more) its nearest existing parent's plus the rest.
// removePaths(paths, { helper, id })  → [{ path, code, text }], what is still there — entry by entry, without following a link and without
//   blocking the event loop. What belongs to root (written by a container) goes through a helper container (`helper`, only in server
//   operation). It never throws.
// removeWorkspaceFolder(ws, { helper })  → { removed, left: [path] } — asks workspaceFolder once more, then removes. Something that is just
//   ending may still write into the folder: what came back is removed too, a few times over. What is left then is named, and a second
//   call goes on from there.
//
// Guard: server/backend/test/workspace-delete.test.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { DIRS } from "../app-state.js";
import { executeHelper, withHelper } from "../projectbox/helper.js";
import { managedPathsOn, managedWsRoot } from "./git-auth.js";

const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
export function real(p) {
  const abs = path.resolve(String(p));
  for (let at = abs, rest = ""; ; rest = path.join(path.basename(at), rest), at = path.dirname(at)) {
    try { return rest ? path.join(fs.realpathSync(at), rest) : fs.realpathSync(at); } catch (e) {
      if (e?.code !== "ENOENT" || path.dirname(at) === at) throw e;
    }
  }
}

export function workspaceFolder(ws) {
  const abs = path.resolve(String(ws?.path || ""));
  const no = (code, reason, exists = true) => ({ path: abs, exists, deletable: false, code, reason });
  if (!ws?.path) return no("OUTSIDE", T("This workspace has no folder."), false);
  if (!managedPathsOn()) return no("NOT_MANAGED", T("This folder was chosen by you, not created by cbase. It stays where it is."));
  try {
    const root = real(managedWsRoot());
    let st = null;
    try { st = fs.lstatSync(abs); } catch (e) { if (e?.code !== "ENOENT") throw e; }
    const lies = path.join(real(path.dirname(abs)), path.basename(abs));
    if (path.dirname(lies) !== root) return no("OUTSIDE", T("The folder does not lie directly in the folder cbase keeps its workspaces in. It stays where it is."), !!st);
    if (st?.isSymbolicLink()) return no("LINK", T("The folder is a link to another place. It stays where it is."));
    if (st && !st.isDirectory()) return no("NOT_A_FOLDER", T("At this path there is a file, not a folder. It stays where it is."));
    for (const own of [os.homedir(), DIRS.data].filter(Boolean).map(real)) {
      // The home folder normally HOLDS the workspaces; the data folder must have nothing to do with them in either direction.
      if (within(own, lies)) return no("SYSTEM", T`The folder holds ${own}, which cbase itself needs. It stays where it is.`);
    }
    if (DIRS.data && within(lies, real(DIRS.data))) return no("SYSTEM", T`The folder lies in ${real(DIRS.data)}, which cbase itself needs. It stays where it is.`);
    for (const other of store.listWorkspaces()) {
      if (String(other.id) === String(ws.id)) continue;
      const theirs = other.path ? real(other.path) : null;
      if (theirs && (within(theirs, lies) || within(lies, theirs))) return no("OTHER_WORKSPACE", T`The workspace “${other.name}” shares this folder. It stays where it is.`, !!st);
      for (const p of other.projects || []) {
        const its = p.path ? real(p.path) : null;
        if (its && (within(its, lies) || within(lies, its))) return no("OTHER_PROJECT", T`The project “${p.name}” of the workspace “${other.name}” shares this folder. It stays where it is.`, !!st);
      }
    }
    return { path: abs, exists: !!st, deletable: true, code: null, reason: null };
  } catch (e) {
    return no("UNREADABLE", T`The folder could not be checked (${e?.code || e?.message}). It stays where it is.`);
  }
}

export function projectsOutside(ws) {
  let own = null;
  try { own = real(ws.path); } catch { /* unreadable: then none counts as inside */ }
  return (ws?.projects || []).filter((p) => {
    try { return !own || !within(real(p.path), own); } catch { return true; }
  });
}

const remove = (p) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3 });
export const standing = (p) => { try { fs.lstatSync(p); return true; } catch (e) { return e?.code !== "ENOENT"; } };
const failed = (p, e) => ({ path: p, code: e?.code || "", text: `${p} (${e?.code || e?.message || e})` });

export async function removePaths(paths, { helper = false, id } = {}) {
  const left = [], ofRoot = new Map(); // folder → its entries that belong to somebody else
  for (const p of paths) {
    try { await remove(p); } catch (e) {
      if (helper && (e?.code === "EACCES" || e?.code === "EPERM")) ofRoot.set(path.dirname(p), [...(ofRoot.get(path.dirname(p)) || []), p]);
      else left.push(failed(p, e));
    }
  }
  for (const [folder, mine] of ofRoot) {
    let why = null;
    try {
      await withHelper({ kind: "clearAway", projectId: id, mounts: [{ type: "bind", source: folder, target: folder }] }, (h) => executeHelper(h, ["rm", "-rf", "--", ...mine]));
    } catch (e) { why = e; }
    left.push(...mine.filter(standing).map((p) => (why ? failed(p, why) : { path: p, code: "", text: p })));
  }
  return left;
}

// Written into while it was being removed: whoever was told to end needs a moment.
const CAME_BACK = new Set(["ENOTEMPTY", "EEXIST"]), ROUNDS = 5, BETWEEN_MS = 200;

export async function removeWorkspaceFolder(ws, { helper = false } = {}) {
  for (let round = 1; ; round += 1) {
    const f = workspaceFolder(ws);
    if (!f.deletable) return { removed: false, left: [`${f.path} (${f.reason})`] };
    if (!f.exists) return { removed: true, left: [] };
    let left = [];
    try {
      left = await removePaths((await fs.promises.readdir(f.path)).map((n) => path.join(f.path, n)), { helper, id: ws.id });
      if (!left.length) await fs.promises.rmdir(f.path);
    } catch (e) { if (e?.code !== "ENOENT") left = [failed(f.path, e)]; }
    if (!left.length) return { removed: true, left: [] };
    if (round === ROUNDS || !left.every((x) => CAME_BACK.has(x.code))) return { removed: false, left: left.map((x) => x.text) };
    await new Promise((r) => setTimeout(r, BETWEEN_MS));
  }
}
