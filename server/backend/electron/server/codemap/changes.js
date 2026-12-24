// The change marks of the code map (spec E13): what the instance's working state changed against the point where it branched
// off the main branch — like the git bar of the chat. Per code repo:
//   main branch   gitView/mainBranch.js selectMainBranch (origin/HEAD → main → master, the remote ref before the local one)
//   base          `git merge-base HEAD <main>` (on the main branch itself: HEAD — then only the uncommitted work counts)
//   diff          `git diff -U0 --no-renames --relative <base> --` — working tree against the base, committed AND uncommitted;
//                 untracked files (from the listing) are new as a whole.
// → { base, sha, ok, branches: { [top folder or ""]: branch (detached: the short sha) }, files: { [rel]: { new: true } | { hunks: [{ start, count, oldCount }] } } }: `base` the main branch's short
//   name (several repos with different names: joined with ", "), `sha` the merge base (one repo) — `ok` false if a repo has no
//   main branch, no common history or a git call failed (its files then carry no marks: unknown is not "unchanged").
//
// markOf(fn, fileChange) → "new" | "changed" | undefined — a function whose lines intersect a hunk; "new" if its file is new
//   or pure additions (old count 0) cover all its lines (one boundary line excepted, see THE SLIDE).
import path from "node:path";
import { codemapGit } from "../git.js";
import { selectMainBranch } from "../gitView/mainBranch.js";

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const ESCAPES = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, "\\": 92 };
/** The path of a `---`/`+++` line. git ends a name with a blank in it by a tab, and puts one with a quote, a backslash or a control
 *  character (a real tab too) in quotation marks with C escapes, bytes in octal. */
function pathOf(field) {
  const s = field.replace(/\t$/, "");
  if (!/^".*"$/.test(s)) return s;
  const parts = s.slice(1, -1).match(/\\[0-7]{3}|\\.|[^\\]+/g) || [];
  return Buffer.concat(parts.map((p) => (p[0] !== "\\" ? Buffer.from(p)
    : Buffer.from([/^\\[0-7]{3}$/.test(p) ? parseInt(p.slice(1), 8) & 0xff : ESCAPES[p[1]] ?? p.charCodeAt(1)])))).toString("utf8");
}

/** `git diff -U0` output → { [path]: { new } | { hunks } } (the paths after `+++ b/` / `--- a/` — the call fixes
 *  the prefixes with --src-prefix/--dst-prefix). The `---`/`+++` header lines count ONLY between `diff --git` and the first `@@`
 *  of that file; after it a line is hunk content (`--- x` can be a removed line `-- x`). Pure. */
export function parseDiff(out) {
  const files = {};
  let current = null;
  let from = null;
  let header = false;
  for (const line of String(out ?? "").split("\n")) {
    if (line.startsWith("diff --git ")) { current = null; from = null; header = true; continue; }
    if (header && line.startsWith("--- ")) { from = pathOf(line.slice(4)); continue; }
    if (header && line.startsWith("+++ ")) {
      const to = pathOf(line.slice(4));
      if (to === "/dev/null") { current = null; continue; } // deleted: nothing to mark
      const rel = to.replace(/^b\//, "");
      current = from === "/dev/null" ? (files[rel] = { new: true }) : (files[rel] ||= { hunks: [] });
      continue;
    }
    const h = HUNK.exec(line);
    if (h) {
      header = false;
      if (current && current.hunks) {
        const oldCount = h[1] === undefined ? 1 : Number(h[1]);
        const count = h[3] === undefined ? 1 : Number(h[3]);
        current.hunks.push({ start: Number(h[2]), count, oldCount });
      }
    }
  }
  return files;
}

/** The mark of one function against the change of its file. Lines 0-based (LSP), hunks 1-based (git). */
// ADDED LINES of a hunk `-o,n +s,c`: the new lines after the first min(o, c) — the first ones replace old lines.
// THE SLIDE: a function appended after another one ends in the same line as its neighbour (`}`, a blank line), and git often
// reports the addition shifted by that one line (`+}` `+function f() {` … with the old `}` matched to the new last one). So a
// function counts as new when pure additions cover all its lines but at most its first OR its last one, and nothing else
// touches it.
export function markOf(fn, change) {
  if (!change) return undefined;
  if (change.new) return "new";
  const a = fn.start.line, b = fn.end.line;
  let hit = false, other = false;
  const added = new Set();
  for (const h of change.hunks || []) {
    // a deletion (count 0) sits after line `start` — it touches that line
    const first = h.count === 0 ? Math.max(0, h.start - 1) : h.start - 1;
    const last = h.count === 0 ? first : h.start - 1 + h.count - 1;
    if (last < a || first > b) continue;
    hit = true;
    if (h.count === 0) { other = true; continue; }
    // of a hunk's new lines the first `oldCount` replace old ones, the rest are added (git joins a change and an addition
    // right after it into one hunk)
    const addedFrom = first + Math.min(h.oldCount, h.count);
    for (let l = Math.max(a, first); l <= Math.min(b, last); l++) { if (l >= addedFrom) added.add(l); else other = true; }
  }
  if (!hit) return undefined;
  if (!other) {
    const missing = [];
    for (let l = a; l <= b; l++) if (!added.has(l)) missing.push(l);
    if (missing.length === 0 || (missing.length === 1 && b > a && (missing[0] === a || missing[0] === b))) return "new";
  }
  return "changed";
}

/** The base the marks compare against (per project, codemap/index.js `codemap.base.<id>`): "auto" the branch-off point from the
 *  main branch, "head" only the uncommitted work, "ref" the branch-off point from a named branch, tag or commit (a commit of the
 *  branch's own history is its own branch-off point). A ref never starts with "-" (no git option) and carries no "..". */
export const BASE_KINDS = Object.freeze(["auto", "head", "ref"]);
export const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export function normBase(v) {
  if (v?.kind === "head") return { kind: "head" };
  if (v?.kind === "ref" && typeof v.ref === "string" && REF_RE.test(v.ref) && !v.ref.includes("..")) return { kind: "ref", ref: v.ref };
  return { kind: "auto" };
}

export async function changesOf(target, repos, untracked = [], spec = { kind: "auto" }) {
  const want = normBase(spec);
  const files = {};
  const names = new Set();
  const branches = {};
  let sha = null;
  let ok = true;
  const inst = target.instance || null;
  for (const r of repos || []) {
    const cwd = r.relPath ? r.root : target.root;
    const prefix = r.relPath ? `${r.relPath.split(path.sep).join("/")}/` : "";
    // The branch the repo stands on, keyed by its top folder ("" for the project root): the label of its band on the map.
    try {
      const head = String(await codemapGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], { instance: inst })).trim();
      const name = head === "HEAD" ? String(await codemapGit(cwd, ["rev-parse", "--short", "HEAD"], { instance: inst })).trim() : head;
      if (name) branches[prefix.split("/")[0]] = name;
    } catch { /* no branch to show: the label stays bare */ }
    try {
      let against, label;
      if (want.kind === "head") { against = "HEAD"; label = "HEAD"; }
      else if (want.kind === "ref") {
        // the ref must name a commit in THIS repo; `--end-of-options` keeps it from ever being read as an option
        const sha = String(await codemapGit(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${want.ref}^{commit}`], { instance: inst })).trim();
        if (!/^[0-9a-f]{7,64}$/.test(sha)) { ok = false; continue; }
        against = sha; label = want.ref;
      } else {
        const refs = String(await codemapGit(cwd, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"], { instance: inst })).split("\n").filter(Boolean);
        let originHead = null;
        try { originHead = String(await codemapGit(cwd, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"], { instance: inst })).trim() || null; } catch { originHead = null; }
        const main = selectMainBranch({ originHead, refs });
        if (!main) { ok = false; continue; }
        against = main.ref; label = main.ref.replace(/^refs\/(remotes|heads)\//, "");
      }
      const base = String(await codemapGit(cwd, ["merge-base", "HEAD", against], { instance: inst })).trim(); // head: HEAD itself
      if (!/^[0-9a-f]{7,64}$/.test(base)) { ok = false; continue; }
      names.add(label);
      sha = repos.length === 1 ? base : null;
      const out = await codemapGit(cwd, ["-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--relative", base, "--"], { instance: inst });
      for (const [rel, change] of Object.entries(parseDiff(out))) files[`${prefix}${rel}`] = change;
    } catch { ok = false; }
  }
  for (const rel of untracked) files[rel] = { new: true };
  return { base: names.size ? [...names].sort().join(", ") : null, ...(sha ? { sha } : {}), ok: ok && names.size > 0, files, branches, kind: want.kind, ...(want.ref ? { ref: want.ref } : {}) };
}
