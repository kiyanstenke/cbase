// What a removal of a worktree would destroy — ONE rule for every path that removes a worktree nobody asked about: the end of a
// graph run and of a child chat (workflows/worktree.js), the end of a subagent (providers/agent-runtime.js), the deletion of a chat
// (runs/agents.js), and the teardown job in the project container (runs/git-post-work.js).
//
// `worktree remove --force` takes the working tree and the worktree's own HEAD with its reflog along, `branch -D` the branch. So a
// worktree carries work if
//   1. its tree is not clean (`status`, without the paths `own` that cbase itself put there),
//   2. HEAD or the branch to be deleted is ahead of `base` — BOTH: an agent that commits on its branch and then checks out something
//      else leaves a HEAD without a single commit of its own,
//   3. HEAD or its reflog knows a commit that afterwards no branch, no tag and no remote branch would hold (a detached HEAD, a
//      `reset --hard`).
// A git that does not answer is not "unchanged": then the worktree stays.
//
// The rule is a generator over git questions (it yields `args`, gets `{ ok, out, err }`), because its callers ask git in two ways:
//   worktreeWork(job, ask)       `ask(args)` → promise; an answer with `stands: true` (the container is stopped) ends it at once →
//                                `{ stands: true }`
//   worktreeWorkSync(job, ask)   `ask(args)` → the answer
//   → { changed, error?, stands? }
//   job = { dir, base?, branch?, deleteBranch?, own?: Set of absolute paths, allUnversioned? }
import path from "node:path";

/** The rows of `status --porcelain -z` as paths (relative to the worktree root); for renames both count. */
export function porcelainPaths(out) {
  const parts = String(out || "").split("\0");
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const z = parts[i];
    if (!z) continue;
    paths.push(z.slice(3));
    if (z[0] === "R" || z[0] === "C") { paths.push(parts[i + 1] || ""); i++; }
  }
  return paths.filter(Boolean);
}

function* questions({ dir, base = "", branch = "", deleteBranch = Boolean(branch), own = new Set(), allUnversioned = false }) {
  const failed = (what, r) => ({ changed: true, error: `${what} ${dir}: ${r.err}` });
  const status = yield ["status", "--porcelain", "-z", ...(allUnversioned ? ["--untracked-files=all"] : [])];
  if (!status.ok) return failed("status", status);
  // Without own paths any row counts — some callers hand the output over trimmed, and the first path would then be cut.
  const work = own.size ? porcelainPaths(status.out).some((p) => !own.has(path.resolve(dir, p.replace(/\/$/, "")))) : status.out.trim() !== "";
  if (work) return { changed: true };
  const falls = branch && deleteBranch ? branch : "";
  if (base) {
    // `--ignore-missing`: the agent may have renamed or deleted the branch — then HEAD and its reflog answer.
    const ahead = yield ["rev-list", "--count", "--ignore-missing", "HEAD", ...(falls ? [`refs/heads/${falls}`] : []), "--not", base];
    if (!ahead.ok) return failed("rev-list", ahead);
    if (Number(ahead.out.trim()) > 0) return { changed: true };
  }
  const log = yield ["log", "-g", "--no-show-signature", "--format=%H", "HEAD", "--"];
  if (!log.ok) return failed("reflog", log);
  const seen = [...new Set(log.out.split("\n").map((z) => z.trim()).filter(Boolean))];
  const lost = yield ["rev-list", "--count", "HEAD", ...seen, "--not", ...(base ? [base] : []), ...(falls ? [`--exclude=${falls}`] : []), "--branches", "--tags", "--remotes"];
  if (!lost.ok) return failed("rev-list", lost);
  return { changed: Number(lost.out.trim()) > 0 };
}

export async function worktreeWork(job, ask) {
  const q = questions(job);
  let step = q.next();
  while (!step.done) {
    const r = await ask(step.value);
    if (r.stands) return { changed: false, stands: true };
    step = q.next(r);
  }
  return step.value;
}

export function worktreeWorkSync(job, ask) {
  const q = questions(job);
  let step = q.next();
  while (!step.done) step = q.next(ask(step.value));
  return step.value;
}
