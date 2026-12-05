// The files of an instance for the code map: which ones (git), whether they changed (stamp), their text.
//
//   listFiles(target)    → { repos, files: [{ path, untracked }], clipped } | null (no code repo): per code repo of the instance
//                          (git.js projectRepos — a copy from its snapshot, the project repo is no code repo) `ls-files --cached`
//                          and `ls-files --others --exclude-standard` — tracked plus untracked-not-ignored, through
//                          git.js codemapGit (in the project container with an instance, in B without one). Paths relative to the
//                          project root; embedded repos (a trailing "/") are skipped. Cap FILES_CAP — `clipped` says it hit.
//                          Copies of a repo are left out entirely (they would double every function and bridge): a repo under a
//                          top-level `worktrees/` folder (unless it is the only repo), and a linked worktree (`rev-parse --git-dir` ≠ `--git-common-dir`) whose
//                          main repo is listed too (same common dir). A worktree of a repo outside the project stays — it is the
//                          only copy shown. A failed question keeps the repo.
//   stamps(target, rels) → Map(rel → "f:<size>:<mtimeMs>" | null): in a COPY one call per STAMP_PER_CALL paths into its container
//                          (runtime/fileAccess.js stamp — B never reads a copy from its own disk), otherwise `lstat` in B (a link
//                          or anything but a regular file is null: the map leaves it out).
//   readText(target, rel) → the text (lsp/limit.js readDiskAgent: descriptor read in B, in a copy through its container) or null.
import fs from "node:fs";
import path from "node:path";
import { codemapGit, projectRepos } from "../git.js";
import * as access from "../runtime/fileAccess.js";
import { readDiskAgent } from "../lsp/limit.js";

/** At most this many listed files per instance (all languages). Beyond: `clipped`. */
export const FILES_CAP = 20_000;
const STAMP_PER_CALL = 500;

const isCopy = (inst) => Boolean(inst) && String(inst.instance || "main") !== "main";
const split = (out) => String(out ?? "").split("\0").filter((x) => x !== "" && !x.endsWith("/"));

export const WORKTREE_FOLDER = "worktrees";

async function withoutCopies(repos, instance) {
  const nested = repos.filter((r) => r.relPath);
  if (nested.length < 1) return repos;
  const top = (r) => r.relPath.split(path.sep).join("/").split("/")[0];
  const dirs = new Map();
  await Promise.all(nested.map(async (r) => {
    try {
      const [gitDir, common] = String(await codemapGit(r.root, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], { instance })).trim().split("\n");
      if (gitDir && common) dirs.set(r, { gitDir: path.resolve(gitDir), common: path.resolve(common) });
    } catch { /* unknown: keep it */ }
  }));
  const mains = new Set([...dirs.values()].filter((d) => d.gitDir === d.common).map((d) => d.common));
  return repos.filter((r) => {
    if (!r.relPath) return true;
    if (top(r) === WORKTREE_FOLDER && nested.length > 1) return false;
    const d = dirs.get(r);
    return !(d && d.gitDir !== d.common && mains.has(d.common));
  });
}

export async function listFiles(target) {
  const found = await projectRepos(target.root, { instance: target.instance || null });
  if (!found.length) return null;
  const repos = await withoutCopies(found, target.instance || null);
  const files = new Map();
  let clipped = false;
  for (const r of repos) {
    const cwd = r.relPath ? r.root : target.root;
    const prefix = r.relPath ? `${r.relPath.split(path.sep).join("/")}/` : "";
    const q = ["-c", "core.quotePath=false", "ls-files", "-z"];
    const tracked = split(await codemapGit(cwd, [...q, "--cached"], { instance: target.instance || null }));
    const others = split(await codemapGit(cwd, [...q, "--others", "--exclude-standard"], { instance: target.instance || null }));
    for (const [list, untracked] of [[tracked, false], [others, true]]) {
      for (const f of list) {
        if (files.size >= FILES_CAP) { clipped = true; break; }
        const rel = `${prefix}${f}`;
        if (!files.has(rel)) files.set(rel, { path: rel, untracked });
      }
    }
  }
  return { repos, files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)), clipped };
}

export async function stamps(target, rels) {
  const out = new Map();
  if (isCopy(target.instance)) {
    for (let i = 0; i < rels.length; i += STAMP_PER_CALL) {
      const part = rels.slice(i, i + STAMP_PER_CALL);
      const r = await access.stamp(target.instance, part.map((rel) => path.join(target.root, rel)));
      part.forEach((rel, j) => { const s = Array.isArray(r) ? r[j] : null; out.set(rel, typeof s === "string" && s.startsWith("f:") ? s : null); });
    }
    return out;
  }
  for (const rel of rels) {
    try {
      const st = fs.lstatSync(path.join(target.root, rel));
      out.set(rel, st.isFile() ? `f:${st.size}:${st.mtimeMs}` : null);
    } catch { out.set(rel, null); }
  }
  return out;
}

export async function readText(target, rel) {
  try { return await readDiskAgent(target, path.join(target.root, rel)); } catch { return null; }
}
