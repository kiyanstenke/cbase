// What would be lost with a workspace's files — read only, for the question before the deletion (./erase.js `GET …/deletion/files`) and
// once more when it is done. Looked at is what IS deleted, the folder of the workspace: its projects, and everything beside them — the kept
// folder of a removed project, a repo a chat of the workspace cloned there, loose files.
//
// filesWork(ws, { without })  → { projects, beside }, the raw reading; `without`: ids of projects that are not looked at
//   projects  [{ projectId, projectName, missing, unreadable, repos, loose, closed }] — not those whose folder lies elsewhere: theirs stays
//   beside    { unreadable, repos, loose, closed }: what belongs to no project of the workspace
//   repos     [{ path, branch, remote, commits, changes, stashes, ignored }] — EVERY `.git` in the folder is asked by itself, however deep and
//             whatever the repo around it says about it: of a submodule or an embedded repo that one knows no more than a pointer, of a clone
//             in an ignored folder nothing, and cbase's own project repo excludes the code repos
//     commits   reachable from a branch, a tag or the HEAD of a worktree, and from no remote-tracking branch; without a remote every commit. What came back
//               from a connected machine counts like it: its branches are branches, its stashes and the states nobody has a branch for lie in hidden refs
//               (machines/code-back.js), which no other list of git names
//     changes   files `git status` names, over every worktree of the repo; of a new folder every file. Also a changed file git was told not to
//               look at (skip-worktree, assume-unchanged)
//     remote    whether the repo has one outside the workspace's folder: one inside goes with it
//     ignored   what git was told to ignore, the topmost names, without what is installed or built again (REBUILT)
//   loose     what lies in no repo, the topmost names: nothing knows it but this folder. Not a link (what it names stays), not an empty
//             folder, not what cbase wrote there itself
//   closed    folders in a repo that nobody here may open: git leaves them out without an error
//   A number or list that could not be read is null — never 0. `unreadable`: could not be asked at all (its container does not run); reading
//   never starts one. `missing`: the folder is not there. A project whose files belong to a repo of the workspace's folder itself is not
//   named: that repo is, in `beside`.
// seenOf(work, without)  → the mark of a reading: what a person was shown, plus which commits, files and stashes there are (`mark` of a repo).
//   With another mark something else is lost.
// shownWork(work)        → { seen, projects, beside } as the clients get it.
//
// git runs where the project lives (in the project container of a converted project) and hardened (projectbox/projectRepo.js): the
// configuration in the repo was written by agents. Guard: server/backend/test/workspace-delete.test.js (6), workspace-unsaved.test.js.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hardenedGit, searchProject } from "../projectbox/projectRepo.js";
import { runInstance } from "../projectbox/run-instance.js";
import { projectsOutside, real } from "./folder.js";

const rows = (text) => String(text || "").split("\n").map((z) => z.trim()).filter(Boolean);
const orNull = (p) => p.then((v) => v, () => null);
const within = (inner, outer) => inner === outer || inner.startsWith(outer + path.sep);
const isFolder = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
/** Unreadable counts as yes: then git says that it cannot be asked. */
const hasGit = (dir) => { try { fs.lstatSync(path.join(dir, ".git")); return true; } catch (e) { return e?.code !== "ENOENT" && e?.code !== "ENOTDIR"; } };

// Ignored by git and there again with the next install or build; cbase's own leftovers too (projectbox/projectRepo.js excludeBlock).
const REBUILT = /^(node_modules|\.venv|venv|\.pptx-venv|vendor|dist|build|out|target|coverage|\.next|\.turbo|\.cache|\.gradle|__pycache__|\.(pytest|mypy|ruff)_cache|\.playwright-mcp|\.DS_Store|\.cbase-.*|.*\.(pyc|pyo|o|obj|class|tsbuildinfo))$/;
const rebuilt = (rel) => rel.split("/").some((part) => REBUILT.test(part));

/** `status --porcelain=v1 -z` → the paths that changed, a rename carries a second entry; and the ignored ones. */
export function statusPaths(text) {
  const parts = String(text || "").split("\0"), changed = [], ignored = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length < 4) continue;
    (parts[i].startsWith("!!") ? ignored : changed).push(parts[i].slice(3));
    if (/^[RC]|^.[RC]/.test(parts[i])) i += 1;
  }
  return { changed, ignored };
}

/** The tracked files git was told not to look at, as far as they are there and are not what the index holds. */
async function lookedAway(dir, git) {
  const changed = [], ask = [];
  for (const line of (await git("ls-files", "-v", "-s", "-z")).split("\0")) {
    const [, mode, oid, name] = /^(?:S|[a-z]) (\d+) ([0-9a-f]+) \d\t([^]*)$/.exec(line) || [];
    if (!name || mode === "160000") continue;
    const st = await fs.promises.lstat(path.join(dir, name)).catch((e) => { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null; throw e; });
    if (!st) continue; // a sparse checkout: nothing is there to lose
    if (mode === "120000" && st.isSymbolicLink()) {
      const text = fs.readlinkSync(path.join(dir, name), { encoding: "buffer" });
      if (crypto.createHash(oid.length === 64 ? "sha256" : "sha1").update(`blob ${text.length}\0`).update(text).digest("hex") !== oid) changed.push(name);
    // A name git would read differently line by line is named rather than asked about.
    } else if (!st.isFile() || /^"|\n/.test(name)) changed.push(name);
    else ask.push({ name, oid });
  }
  if (ask.length) {
    const now = rows(await git({ stdin: ask.map((f) => `${f.name}\n`).join("") }, "hash-object", "--stdin-paths"));
    changed.push(...ask.filter((f, i) => now[i] !== f.oid).map((f) => f.name));
  }
  return changed;
}

/** What came back from a connected machine without a branch. `sent` and `base` are only marks of what both sides had. */
function machineRefs(text) {
  const commits = new Set(), stashes = [];
  for (const line of rows(text)) {
    const [, type, oid, ofTag, tagged, kind] = /^(\S+) (\S+) (\S*) (\S*) refs\/cbase\/machine\/[^/]+\/([a-z]+)/.exec(line) || [];
    const commit = type === "commit" ? oid : ofTag === "commit" ? tagged : null;
    if (!commit || kind === "sent" || kind === "base") continue;
    if (kind === "stash") stashes.push(commit); else commits.add(commit);
  }
  return { commits: [...commits], stashes };
}

/** The remotes that lie elsewhere: `null` for all of them. */
function remotesOutside(text, root, top) {
  const urls = new Map([...text.matchAll(/^(\S+)\t(.*) \((?:fetch|push)\)/gm)].map((m) => [m[1], m[2]]));
  const inside = (url) => {
    const at = url.startsWith("file://") ? url.slice(7) : url;
    if (!at.startsWith("/") && /^[^/]*:/.test(at)) return false; // host:path, https://…
    try { return within(real(path.resolve(root, at)), top); } catch { return false; }
  };
  const outside = [...urls].filter(([, url]) => !inside(url)).map(([name]) => name);
  return outside.length === urls.size ? null : outside;
}

/** One repo, found at `root`. `top`: the folder that goes; `found`: every `.git` of this place; `isNew(path)`: it was not told yet.
 *  → `{ row, bare, ignored }`: `bare` is where a repo without files of its own keeps itself (what lies beside its worktrees no git knows), else
 *  null; `ignored` as whole paths. */
async function repoWork(root, rel, { inst, top, found, isNew }) {
  const gitAt = (dir) => (...args) => (typeof args[0] === "object" ? hardenedGit(dir, args.slice(1), inst, args[0]) : hardenedGit(dir, args, inst));
  const git = gitAt(root);
  const remotes = await orNull(git("remote", "-v"));
  const elsewhere = remotes === null ? null : remotesOutside(remotes, root, top);
  const remote = remotes === null ? null : elsewhere === null ? rows(remotes).length > 0 : elsewhere.length > 0;
  const branch = await orNull(git("symbolic-ref", "--quiet", "--short", "HEAD"));
  const list = await orNull(git("worktree", "list", "--porcelain", "-z"));
  const trees = list === null ? null : list.split("\0\0").map((b) => {
    const lines = b.split("\0"), of = (key) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1);
    return { path: of("worktree"), head: of("HEAD"), gone: lines.some((l) => l.startsWith("prunable")), bare: lines.includes("bare") };
  }).filter((w) => w.path);
  const heads = (trees || []).map((w) => w.head).filter((h) => h && !/^0+$/.test(h));
  const tips = await orNull(git("rev-parse", "--branches", "--tags"));
  const fromMachines = await orNull(git("for-each-ref", "--format=%(objecttype) %(objectname) %(*objecttype) %(*objectname) %(refname)", "refs/cbase/machine"));
  const kept = fromMachines === null ? null : machineRefs(fromMachines);
  const pushed = !remote ? [] : ["--not", ...(elsewhere === null ? ["--remotes"] : elsewhere.map((name) => `--remotes=${name}`))];
  const commits = remote === null || trees === null || kept === null ? null : await orNull(git("rev-list", "--count", "--branches", "--tags", ...heads, ...kept.commits, ...pushed));
  // Its worktrees are this repo and not one more. (The first entry of a submodule is no worktree but the place it keeps itself.)
  const own = [...new Set((trees || []).filter((w) => !w.gone && !w.bare && hasGit(w.path)).map((w) => real(w.path)))];
  for (const w of own) isNew(w);
  const bare = trees?.[0]?.bare && !own.includes(root) ? real(trees[0].path) : null;
  if (!bare && !own.includes(root)) own.push(root);

  let files = trees === null ? null : [], ignored = trees === null ? null : [];
  for (const dir of own) {
    // Every single file of a new folder; what then still ends as a folder is a repo of its own. What is open in a submodule that one says.
    const s = await orNull(gitAt(dir)("status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=dirty"));
    const hidden = s === null ? null : await orNull(lookedAway(dir, gitAt(dir)));
    if (hidden === null || files === null) { files = ignored = null; continue; }
    const now = statusPaths(s), at = (p) => path.join(dir, p);
    files.push(...[...now.changed.filter((p) => !p.endsWith("/") || !hasGit(at(p))), ...hidden].map(at));
    if (!within(dir, top)) continue; // a worktree elsewhere keeps its files
    for (const p of now.ignored.filter((x) => !rebuilt(x)).map(at)) ignored.push(...restOf(p.replace(/\/$/, ""), found));
  }
  const stash = await orNull(git("for-each-ref", "--format=%(objectname)", "refs/stash"));
  // (`stash list` needs a worktree. The signature: checking it would run a program of the repo's configuration.)
  const mine = stash === null || !stash.trim() ? stash : await orNull(git("log", "-g", "--no-show-signature", "--format=%H", "refs/stash", "--"));
  const stashes = mine === null || kept === null ? null : [...rows(mine), ...kept.stashes].join("\n");
  // The keys first: only a few names are shown.
  const env = (p) => (path.basename(p).startsWith(".env") ? 0 : 1);
  ignored?.sort((a, b) => env(a) - env(b) || (a < b ? -1 : 1));
  return { bare, ignored: ignored || [], row: {
    path: rel, branch: rows(branch)[0] ?? null, remote,
    commits: commits !== null && /^\d+$/.test(commits.trim()) ? Number(commits.trim()) : null,
    changes: files && files.length, stashes: stashes === null ? null : rows(stashes).length,
    ignored: ignored && ignored.map((p) => path.relative(root, p)),
    mark: { tips: tips === null || kept === null ? null : [...new Set([...rows(tips), ...heads, ...kept.commits])].sort(), files: files && files.sort(), stashes: stashes === null ? null : rows(stashes) },
  } };
}

/** The `.mcp.json` cbase itself lays into the folder (toolchain/mcp-config.js), as long as nobody added a server to it. */
function ours(file) {
  if (path.basename(file) !== ".mcp.json") return false;
  try {
    const { mcpServers, ...more } = JSON.parse(fs.readFileSync(file, "utf8"));
    return !Object.keys(more).length && Object.keys(mcpServers).every((k) => ["cbase", "playwright"].includes(k));
  } catch { return false; }
}
const isEmpty = (dir) => { try { return !fs.readdirSync(dir).length; } catch { return false; } };
/** Everything under `root` that lies in none of `taken`, topmost. Throws if the folder itself cannot be read. */
function untold(root, taken) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink() || e.name === ".DS_Store" || taken.includes(p)) continue;
      if (taken.some((t) => within(t, p))) walk(p);
      else if (e.isDirectory() ? !isEmpty(p) : !(e.isFile() && ours(p))) out.push(p);
    }
  };
  walk(root);
  return out;
}
/** An ignored path without the repos in it, which are told themselves, and without what is no loss. */
function restOf(p, found) {
  let link = false;
  try { link = fs.lstatSync(p).isSymbolicLink(); } catch { /* named */ }
  if (link || found.includes(p) || ours(p) || (isFolder(p) && isEmpty(p))) return [];
  return found.some((r) => within(r, p)) ? untold(p, found) : [p];
}

/** The repos in one place and what no git knows there. `area`: the folder; `others`: folders in it that are asked by themselves; `around`: a repo
 *  the folder lies in. */
async function placeWork(area, { inst = null, top, isNew, others, around = null }) {
  const relative = (p) => path.relative(area, p), whole = (p) => path.join(area, p);
  const { repos, unreadable } = await searchProject(area, { instance: inst, into: true, skip: others.map(relative) });
  const found = [...(hasGit(area) ? [area] : []), ...repos.map(whole)];
  const out = [], ignored = [], bare = new Map();
  // The repo itself before its worktrees: it gives the name.
  const first = (r) => `${isFolder(path.join(r, ".git")) ? 0 : 1}${r}`;
  for (const r of [...(around ? [around] : []), ...found].sort((a, b) => (first(a) < first(b) ? -1 : 1))) {
    if (!isNew(r)) continue;
    const told = await repoWork(r, r === around ? "" : relative(r), { inst, top, found, isNew });
    out.push(told.row);
    ignored.push(...told.ignored);
    if (told.bare) bare.set(r, told.bare);
  }
  const loose = around || hasGit(area) ? [] : untold(area, [...found, ...others]);
  for (const [r, at] of bare) loose.push(...untold(r, [path.join(r, ".git"), at, ...found.filter((x) => x !== r), ...others]));
  const closed = unreadable.filter((p) => p.endsWith("/")).map((p) => whole(p.slice(0, -1))).filter((p) => ![...loose, ...ignored].some((n) => within(p, n)));
  return { repos: out.sort((a, b) => (a.path < b.path ? -1 : 1)), loose: loose.map(relative), closed: closed.map(relative) };
}

async function projectWork(p, top, projects, isNew) {
  const out = { projectId: p.id, projectName: p.name, missing: false, unreadable: false, repos: [], loose: [], closed: [] };
  try {
    if (!fs.existsSync(p.path)) return { ...out, missing: true };
    const root = real(p.path), inst = runInstance(p.id);
    const around = inst || hasGit(root) ? null : (await orNull(hardenedGit(root, ["rev-parse", "--show-toplevel"])))?.trim() || null;
    if (around === top) return null;
    // Its container does not run: only a folder without a repo can be told from here.
    const stands = inst && inst.state !== "ready";
    if (stands && (hasGit(root) || (await searchProject(root)).repos.length)) return { ...out, unreadable: true };
    const others = projects.filter((x) => x !== root && within(x, root));
    return { ...out, ...await placeWork(root, { inst: stands ? null : inst, top, isNew, others, around }) };
  } catch { return { ...out, unreadable: true }; }
}

async function besideWork(top, asked, isNew) {
  const out = { unreadable: false, repos: [], loose: [], closed: [] };
  try {
    return fs.existsSync(top) ? { ...out, ...await placeWork(top, { top, isNew, others: asked }) } : out;
  } catch { return { ...out, unreadable: true }; }
}

export async function filesWork(ws, { without = new Set() } = {}) {
  const elsewhere = new Set(projectsOutside(ws).map((p) => p.id)), inside = (ws.projects || []).filter((p) => !elsewhere.has(p.id));
  const top = real(ws.path), roots = inside.map((p) => real(p.path)), told = new Set();
  const left = roots.filter((_, i) => without.has(String(inside[i].id)));
  const isNew = (root) => {
    const at = real(root);
    if (told.has(at) || left.some((r) => within(at, r))) return false;
    return !!told.add(at);
  };
  const projects = [], asked = [...left];
  // One after the other: `git status` of a big tree is work for the disk.
  for (const p of inside.filter((x) => !without.has(String(x.id)))) {
    const work = await projectWork(p, top, roots, isNew);
    if (work) { projects.push(work); asked.push(real(p.path)); }
  }
  return { projects, beside: await besideWork(top, asked, isNew) };
}

export const seenOf = ({ projects, beside }, without = new Set()) => crypto.createHash("sha256")
  .update(JSON.stringify({ projects: projects.filter((p) => !without.has(String(p.projectId))), beside })).digest("hex");
const shown = (part) => ({ ...part, repos: part.repos.map(({ mark: _mark, ...r }) => r) });
export const shownWork = (work) => ({ seen: seenOf(work), projects: work.projects.map(shown), beside: shown(work.beside) });
