// Branch rule and commit-and-push of a rollout — the installation-specific half of the git helpers
// (config.mjs: branch, remote). The gate's half (shallow-clone check, hook state) is lib/git.mjs.
import { REPO, config } from "../config.mjs";
import { act, probe, shProbe, isDryRun } from "../../check/lib/sh.mjs";
import * as log from "../../check/lib/log.mjs";

const git = (args, opts = {}) => probe("git", args, { cwd: REPO, ...opts });
const gitAct = (args, opts = {}) => act("git", args, { cwd: REPO, ...opts });

export async function currentBranch() {
  return (await git(["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
}

// Called before every deploy target. A rollout from another branch than main is allowed (a feature branch is tried
// on the server before it reaches main) but never quiet: a banner before the first step and a warning row
// in the final table (`offMainRow`), so an unintended rollout from a wrong branch is seen at once. Committing (`strict`)
// stays main-only without exception. `force` is kept for the callers' signature; the branch no longer needs it.
export async function assertMainBranch({ strict = false } = {}) {
  const branch = await currentBranch();
  const want = config.git.branch;
  if (branch === want) return branch;
  if (strict) {
    throw new Error(`The working tree is on "${branch}", not on "${want}". Committing from a rollout happens only on ${want}.`);
  }
  log.warn(`ROLLING OUT FROM BRANCH "${branch}", NOT FROM "${want}". If this is not intended, stop now (Ctrl+C) and switch to ${want}.`);
  return branch;
}

/** The warning row of the final table for a rollout off main — null on main. */
export function offMainRow(branch, want = config.git.branch) {
  return branch && branch !== want ? ["Branch", `${branch} (not ${want})`, "warn"] : null;
}

export async function commitAndPush({ release, targets, message }) {
  log.step("Commit and push");
  const branch = await assertMainBranch({ strict: true });
  const remote = config.git.remote;

  const before = (await shProbe("git status --short", { cwd: REPO })).stdout.split("\n").filter((l) => l.trim());
  log.info(`${before.length} changed/new file(s) — everything is taken along`);
  for (const l of before.slice(0, 20)) log.detail(l);
  if (before.length > 20) log.detail(`… and ${before.length - 20} more`);

  await gitAct(["add", "-A"]);

  const staged = isDryRun() ? before.length : (await git(["diff", "--cached", "--name-only"])).stdout.split("\n").filter((l) => l.trim()).length;
  if (staged) {
    const subject = message || `Deploy ${release}: ${targets.join(", ")}`;
    const body = `Rolled out: ${targets.join(", ")}\nRelease: ${release}\n\nAutomatic from ./deploy --commit — the whole working tree, not only the\nchanges of this deploy.`;
    await gitAct(["commit", "-m", subject, "-m", body]);
    log.ok(`committed: ${subject}`);
  } else {
    log.info("nothing to commit");
  }

  const ahead = isDryRun()
    ? 1
    : +(await git(["rev-list", "--count", `${remote}/${branch}..HEAD`])).stdout.trim() || 0;
  if (!ahead) {
    log.ok(`${remote}/${branch} is already at the state of the working tree`);
    return;
  }

  // `CBASE_GATE_OK` switches off the pre-push hook (.githooks/pre-push): the FULL gate ran minutes ago,
  // a second quick check would say nothing new. Without the hook the variable is harmless — it exists only
  // in the environment of THIS one child process.
  const push = await act("git", ["push", remote, branch], {
    cwd: REPO, check: false, timeout: 300000,
    env: { ...process.env, CBASE_GATE_OK: release },
  });
  if (push.code !== 0) {
    const rejected = /rejected|non-fast-forward|fetch first/i.test(push.stderr);
    throw new Error(
      rejected
        ? `Push rejected — ${remote}/${branch} is ahead of the local state. The deploy itself is ` +
          `done, only the push is missing. By hand: git pull --rebase ${remote} ${branch} && git push ${remote} ${branch}`
        : `git push failed: ${push.stderr.trim().split("\n").slice(-2).join(" ")}`,
    );
  }
  if (isDryRun()) return;

  // Counter-check instead of confidence: after a successful push the remote-tracking ref points
  // to the same commit.
  const head = (await git(["rev-parse", "HEAD"])).stdout.trim();
  const onRemote = (await git(["rev-parse", `${remote}/${branch}`])).stdout.trim();
  log.table([
    ["HEAD", head.slice(0, 12), null],
    [`${remote}/${branch}`, onRemote.slice(0, 12), head === onRemote ? "ok" : "bad"],
    ["Number of pushed commits", String(ahead), null],
  ]);
  if (head !== onRemote) throw new Error(`After the push ${remote}/${branch} does not point to HEAD.`);
  log.ok(`${ahead} commit(s) pushed to ${remote}/${branch}`);
}
