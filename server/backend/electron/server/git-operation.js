// The operation git stopped in the middle of: a merge, a rebase, a cherry-pick or a revert — what it is, and how to continue, skip or
// abort it. Before this file the git bar knew only "there are conflicts": the way out vanished with the last staged file, a rebase
// "finished" with a commit left the commits behind it unapplied, and a branch switch then dropped the resolved one from every branch.
//
//   readOperation(repo)              → the open operation or null (see "The answer"); throws if it could not be read
//   runOperation(repo, ask)          `POST …/git/operation` { action, kind, state, confirm? } — continue | skip | abort
//   abortOperation(repo)             `POST …/git/merge-abort` of the apps that know no operation: aborts whatever is open, without a question
//                                    (they could not answer one)
//   refuseWhileOpen(repo)            a branch switch while an operation is open: refused, like `git switch` does (`git checkout` does not —
//                                    it drops a resolved merge and leaves the commits of a rebase on no branch)
//   stoppedOr(e, repo)               the end of a failed merge/rebase/cherry-pick: a conflict is a state, no error
//
// `repo` = what git.js `repoAt` returns ({ root, instance, git, raw }): everything runs where the repo lives (B, project container, copy),
// under the same lock and situation as every other git action. This file imports nothing from git.js (it is imported there).
//
// WHERE THE STATE COMES FROM. OPERATION_SCRIPT reads the files git itself keeps in the git directory OF THIS WORKTREE — no git call (the
// view asks every six seconds, for every repo); only with the reftable format, where the pseudo refs are no files, it asks git. ONE script
// for the view in B, the read bundle of a project container (git.js BUNDLE_SCRIPT) and the actions. NESTED: during a stopped rebase one can
// cherry-pick, revert or merge by hand; then THAT is the open operation (the same rule as git's sequencer_determine_whence).
//
// The answer (`operation` of a repo in the git tree; null = nothing open; the field is missing if it could not be read):
//   kind      "merge" | "rebase" | "cherry-pick" | "revert"
//   state     the fingerprint of THIS stop. An action names kind and state; if they no longer fit, nothing happens (409 OPERATION_CHANGED):
//             a second click on "skip" would otherwise skip the next commit too.
//   step, total   rebase only; `after`: how many steps still follow this one (null for a merge)
//   branch, onto  rebase only: the branch being rebased, the short hash it goes onto
//   commit    { hash, subject } the stopped commit, or null
//   pending   the stopped commit is not committed yet (a conflict); false at "edit", "break", a failed "exec", or after a commit by hand
//   actions   what can be done now — the clients show exactly these
//   conflicts the number of files with open conflicts (git.js readRepoInfo, null = unknown)
//
// REFUSALS carry `refusal: { status, body }`, body `{ code, error, … }`: OPERATION_NONE, OPERATION_CHANGED, OPERATION_CONFLICTS (`files`),
// OPERATION_UNSTAGED (`files`), OPERATION_EMPTY, OPERATION_ACTION, OPERATION_BUSY, OPERATION_OPEN (branch switch), and the question
// OPERATION_LOSES (`loses`, `confirm`): what the action would throw away that exists nowhere else. The client shows `error` as the question
// and sends the action again with `confirm`; if something else would be lost by then, it is asked again.
//
// WHAT WOULD BE LOST. Files: what differs from the tree git left at the stop (AUTO_MERGE, written with every conflict; at an "edit" stop
// HEAD) — so an untouched conflict asks nothing, a resolved one does, staged or not. Except for a rebase (`reset --hard`), git keeps files
// that are changed but neither staged nor part of the operation. Commits: of a rebase those without an equal patch on the old branch
// (`git cherry`: resolved, amended, made by hand) that no other branch carries, of a cherry-pick or revert those this run has made.
//
// NO EDITOR: GIT_EDITOR and GIT_SEQUENCE_EDITOR are ":", which git treats as "keep the message as it is".
// Guards: server/backend/test/git-operation.test.js (real repos), web/test/git-operation.test.mjs (the web and the app read what is sent here).
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GIT_RUN_CAP_MS, READ_DEADLINE_MS } from "./runtime/git-run.js";
import { T } from "./i18n.js";

const pexec = promisify(execFile);

export const OPERATION_KINDS = Object.freeze(["merge", "rebase", "cherry-pick", "revert"]);
export const OPERATION_ACTIONS = Object.freeze(["continue", "skip", "abort"]);
/** The fields of `operation`, in their order — ONE list, read by the guards of both clients. */
export const OPERATION_FIELDS = Object.freeze(["kind", "state", "step", "total", "after", "branch", "onto", "commit", "pending", "actions", "conflicts"]);

// `<name> NUL <content> NUL` per file that is there; nothing without an operation. Runs in the root of the repo.
export const OPERATION_SCRIPT = [
  "d=.git; if [ -f .git ]; then d=$(sed -n '1s/^gitdir: //p' .git); fi",
  "p() { printf '%s\\000' \"$1\"; tr -d '\\000'; printf '\\000'; }",
  "f() { if [ -f \"$d/$1\" ]; then head -c 4096 \"$d/$1\" | p \"$1\"; fi; }",
  "l() { if [ -f \"$d/$1\" ]; then \"$2\" -n 1 \"$d/$1\" | head -c 4096 | p \"$1\"; fi; }",
  "r() { if [ -f \"$d/$1\" ]; then f \"$1\"; elif [ -d \"$d/reftable\" ] && v=$(git rev-parse -q --verify \"$1\"); then printf '%s' \"$v\" | p \"$1\"; fi; }",
  "f MERGE_HEAD; r CHERRY_PICK_HEAD; r REVERT_HEAD; r REBASE_HEAD",
  "if [ -d \"$d/rebase-merge\" ]; then for x in head-name onto orig-head msgnum end stopped-sha amend; do f \"rebase-merge/$x\"; done; l rebase-merge/done tail; fi",
  "if [ -f \"$d/rebase-apply/rebasing\" ]; then for x in head-name onto orig-head next last original-commit; do f \"rebase-apply/$x\"; done; l rebase-apply/final-commit head; fi",
  "if [ -f \"$d/sequencer/todo\" ]; then f sequencer/head; f sequencer/abort-safety; l sequencer/todo head",
  "grep -v '^#' \"$d/sequencer/todo\" | grep -c . | p todo-count; cksum < \"$d/sequencer/todo\" | p todo-sum; fi",
  "l MERGE_MSG head",
  "exit 0",
].join("\n");

const HASH = /^[0-9a-f]{7,64}$/;
const oneLine = (s) => String(s ?? "").split("\n")[0].trim().slice(0, 300);
const short = (hash) => String(hash).slice(0, 8);
const count = (s) => (/^\d+$/.test(String(s ?? "").trim()) ? Number(s) : null);

/** The output of OPERATION_SCRIPT → the open operation (see the header) or null. Pure. */
export function parseOperation(out) {
  const parts = String(out ?? "").split("\0");
  const v = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) v.set(parts[i], parts[i + 1].trim());
  const pick = v.get("CHERRY_PICK_HEAD"), revert = v.get("REVERT_HEAD"), merge = v.get("MERGE_HEAD");
  const sequence = v.has("sequencer/todo") ? (/^revert\b/.test(v.get("sequencer/todo")) ? "revert" : "cherry-pick") : null;
  const dir = v.has("rebase-merge/orig-head") ? "rebase-merge" : v.has("rebase-apply/orig-head") ? "rebase-apply" : null;
  const done = v.get("rebase-merge/done") ?? "";
  const byHand = pick && pick !== v.get("REBASE_HEAD") ? "cherry-pick" : revert ? "revert" : sequence ?? (merge && !/^(merge|m)\b/.test(done) ? "merge" : null);
  const kind = dir && !byHand ? "rebase" : pick ? "cherry-pick" : byHand;
  if (!kind) return null;

  const op = { kind, state: "", step: null, total: null, after: null, branch: null, onto: null, commit: null, pending: true, actions: [] };
  const print = [kind];
  const message = oneLine(v.get("MERGE_MSG"));
  if (kind === "rebase") {
    const at = (name) => v.get(`${dir}/${name}`);
    op.step = count(at(dir === "rebase-merge" ? "msgnum" : "next"));
    op.total = count(at(dir === "rebase-merge" ? "end" : "last"));
    op.after = op.step !== null && op.total !== null ? Math.max(0, op.total - op.step) : null;
    op.branch = /^refs\/heads\//.test(at("head-name") ?? "") ? oneLine(at("head-name")).slice("refs/heads/".length) : null;
    op.onto = HASH.test(at("onto") ?? "") ? short(at("onto")) : null;
    const hash = at(dir === "rebase-merge" ? "stopped-sha" : "original-commit") ?? "";
    // `amend`: the commit stands already and may be changed ("edit"); a commit by hand takes MERGE_MSG away.
    op.pending = dir === "rebase-apply" || (HASH.test(hash) && !v.has("rebase-merge/amend") && v.has("MERGE_MSG"));
    const subject = dir === "rebase-apply" ? v.get("rebase-apply/final-commit") : /^\S+ (?:-[cC] )?[0-9a-f]{7,64} (?:# )?(.*)$/.exec(oneLine(done))?.[1] ?? message;
    if (HASH.test(hash)) op.commit = { hash: short(hash), subject: oneLine(subject) };
    print.push(at("orig-head"), at("onto"), op.step, hash);
  } else {
    const head = kind === "merge" ? merge : kind === "cherry-pick" ? pick : revert;
    op.pending = Boolean(head);
    if (head) op.commit = { hash: short(oneLine(head)), subject: message };
    if (kind !== "merge") op.after = sequence ? Math.max(0, (count(v.get("todo-count")) ?? 1) - 1) : 0;
    print.push(head, v.get("sequencer/head"), v.get("todo-sum"));
  }
  op.state = crypto.createHash("sha256").update(JSON.stringify([...print, op.pending])).digest("hex").slice(0, 20);
  op.actions = kind !== "merge" && op.pending ? ["continue", "skip", "abort"] : ["continue", "abort"];
  // For the actions only — not part of the answer.
  Object.defineProperty(op, "at", { enumerable: false, value: {
    origHead: v.get(`${dir}/orig-head`), onto: v.get(`${dir}/onto`), start: v.get("sequencer/head"), safety: v.get("sequencer/abort-safety"),
  } });
  return op;
}

/** Where the script runs without an instance: as a plain child in B, in the root of the repo. → its output. */
export async function operationInB(root) {
  return (await pexec("sh", ["-c", OPERATION_SCRIPT], { cwd: root, timeout: READ_DEADLINE_MS, maxBuffer: 1024 * 1024, windowsHide: true })).stdout;
}
export const readOperation = async (repo) => parseOperation(await repo.operation(repo.root));

// ── Refusals ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const refusal = (status, code, error, rest = {}) => Object.assign(new Error(error), { refusal: { status, body: { code, error, ...rest } } });
const nameOf = (kind) => ({
  merge: () => T("merge##operation"), rebase: () => T("rebase##operation"), "cherry-pick": () => T("cherry-pick##operation"), revert: () => T("revert##operation"),
})[kind]?.() ?? "";
const LISTED = 12;
const listed = (rows) => [...rows.slice(0, LISTED).map((r) => `• ${r}`), ...(rows.length > LISTED ? [T`… and ${rows.length - LISTED} more`] : [])].join("\n");
const commitText = (c) => `${c.hash} ${c.subject}`.trim();
const none = () => refusal(409, "OPERATION_NONE", T("No merge, rebase, cherry-pick or revert is open in this repository any more — nothing was done."));
const emptyStop = (op) => refusal(409, "OPERATION_EMPTY",
  T`Nothing is left of the commit ${op.commit ? commitText(op.commit) : ""} — the current state already contains it. Skip it to go on.`);

// ── What git knows about the stop ─────────────────────────────────────────────────────────────────────────────────────────
const names = async ({ git, root }, ...args) => (await git(root, ["diff", "--name-only", "--no-renames", "-z", ...args], { timeout: GIT_RUN_CAP_MS })).split("\0").filter(Boolean);
const unmerged = async (repo) => [...new Set(await names(repo, "--diff-filter=U"))];
const staged = (repo) => names(repo, "--cached", "HEAD");
// A cherry-pick or revert whose changes are all there already: git stops, "continue" would only fail again.
const isEmptyStop = async (repo, op) => (op.kind === "cherry-pick" || op.kind === "revert") && op.pending && !(await staged(repo)).length;

const revision = async ({ raw, root }, rev) => (await raw(root, ["rev-parse", "-q", "--verify", rev])).trim();

// What `action` would throw away (see the header) → { files, commits, dropped }.
async function lost(repo, op, action) {
  const nothing = { files: [], commits: [], dropped: null };
  const { git, root } = repo;
  const head = await revision(repo, "HEAD");
  // HEAD moved since the last pick: `--abort` then takes nothing back, it only forgets the sequence.
  if (action === "abort" && op.at.start && op.at.safety !== head) return nothing;
  const inIndex = await staged(repo);
  // The stopped commit is empty: skipping drops nothing of it — only a rebase throws away what else was changed.
  if (action === "skip" && !inIndex.length) return op.kind === "rebase" ? { ...nothing, files: await names(repo, "--ignore-submodules=dirty", "HEAD") } : nothing;
  const left = op.pending ? await revision(repo, "AUTO_MERGE^{tree}") : "";
  let files = [...new Set(await names(repo, "--ignore-submodules=dirty", left || "HEAD"))];
  if (op.kind !== "rebase") { const touched = new Set(inIndex); files = files.filter((f) => touched.has(f)); }
  let commits = [];
  if (action === "abort" && op.kind === "rebase" && op.at.origHead && op.at.onto) {
    commits = (await git(root, ["cherry", "-v", op.at.origHead, "HEAD", op.at.onto])).split("\n").map((z) => /^\+ ([0-9a-f]+) (.*)$/.exec(z)).filter(Boolean);
    if (commits.length) {
      const onNoBranch = new Set((await git(root, ["rev-list", "HEAD", "--not", "--branches", "--remotes", "--tags"], { timeout: GIT_RUN_CAP_MS })).split("\n"));
      commits = commits.filter((m) => onNoBranch.has(m[1]));
    }
  } else if (action === "abort" && op.at.start) {
    commits = (await git(root, ["log", "--format=+ %H %s", `${op.at.start}..HEAD`, "--"], { timeout: GIT_RUN_CAP_MS })).split("\n").map((z) => /^\+ ([0-9a-f]+) (.*)$/.exec(z)).filter(Boolean);
  }
  // A skipped commit of a rebase is gone from its branch; a cherry-picked or reverted one stays where it is.
  const dropped = action === "skip" && op.kind === "rebase" ? op.commit : null;
  return { files, commits: commits.map((m) => ({ hash: short(m[1]), subject: oneLine(m[2]) })), dropped };
}

function question(op, action, loses) {
  const parts = [];
  if (loses.dropped) parts.push(T`The commit ${commitText(loses.dropped)} is left out of the branch.`);
  if (loses.files.length) parts.push(`${T("These files were resolved or changed since git stopped — that work is lost:")}\n${listed(loses.files)}`);
  if (loses.commits.length) parts.push(`${op.kind === "rebase" ? T("These commits exist only in this rebase and are taken back:") : T("These commits were made by this run and are taken back:")}\n${listed(loses.commits.map(commitText))}`);
  const confirm = crypto.createHash("sha256").update(JSON.stringify([action, op.state, loses])).digest("hex").slice(0, 20);
  const front = action === "skip" ? T("Skip this commit?") : T`Abort the ${nameOf(op.kind)}?`;
  return refusal(409, "OPERATION_LOSES", `${front}\n${parts.join("\n")}`, { confirm, action, loses: { ...loses, files: loses.files.slice(0, 200), commits: loses.commits.slice(0, 200) } });
}

// ── The actions ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const WITHOUT_EDITOR = Object.freeze({ env: { GIT_EDITOR: ":", GIT_SEQUENCE_EDITOR: ":" }, envAlways: ["GIT_EDITOR", "GIT_SEQUENCE_EDITOR"] });
const call = ({ git, root }, op, action) => git(root, [op.kind, `--${action}`], WITHOUT_EDITOR);

// One action per repo at a time: between the question for the state and git's own lock a second click would pass the same check.
const running = new Set();
async function alone(repo, fn) {
  const key = `${repo.instance?.identifier || repo.instance?.containerId || ""}\0${repo.root}`;
  if (running.has(key)) throw refusal(409, "OPERATION_BUSY", T("The last step is still running in this repository — nothing was done."));
  running.add(key);
  try { return await fn(); } finally { running.delete(key); }
}

/** Did git stop at a conflict, or did the action fail? An ended one (`cap`) did neither. */
export async function stoppedOr(e, repo) {
  if (e?.cap || e?.situation || e?.containerStands || e?.containerPaused) throw e;
  if ((await unmerged(repo)).length) return { ok: true, conflicts: true };
  const op = await readOperation(repo).catch(() => null);
  if (op && await isEmptyStop(repo, op)) throw emptyStop(op);
  throw e;
}

export function runOperation(repo, { action, kind, state, confirm } = {}) {
  if (!OPERATION_ACTIONS.includes(action)) throw refusal(400, "OPERATION_ACTION", T("action must be continue, skip or abort"));
  if (!OPERATION_KINDS.includes(kind) || typeof state !== "string" || !state) throw refusal(400, "OPERATION_ACTION", T("kind and state of the open operation are missing"));
  return alone(repo, async () => {
    const op = await readOperation(repo);
    if (!op) throw none();
    if (op.kind !== kind) throw refusal(409, "OPERATION_CHANGED", T`The ${nameOf(kind)} is no longer open; there is a ${nameOf(op.kind)} now — nothing was done.`);
    if (op.state !== state) throw refusal(409, "OPERATION_CHANGED", T`The ${nameOf(kind)} has moved on in the meantime — nothing was done. Look at the current step and try again.`);
    if (!op.actions.includes(action)) throw refusal(409, "OPERATION_ACTION", T("There is no commit to skip at this step — nothing was done."));
    // A rebase works on a detached HEAD. If a branch was checked out in between, git would put the remaining commits onto THAT branch.
    const away = op.kind === "rebase" && action !== "abort" ? (await repo.raw(repo.root, ["symbolic-ref", "--quiet", "--short", "HEAD"])).trim() : "";
    if (away) throw refusal(409, "OPERATION_CHANGED", T`The branch "${away}" was checked out while the rebase was open — going on would put its commits there. Nothing was done; abort the rebase and start it again.`);
    if (action === "continue") {
      const open = await unmerged(repo);
      if (open.length) throw refusal(409, "OPERATION_CONFLICTS", `${T("These files still have conflicts — resolve and stage them first:")}\n${listed(open)}`, { files: open.slice(0, 200) });
      if (op.kind === "rebase") {
        // git refuses this too, but with a text about conflicts that are not there.
        const beside = await names(repo, "--ignore-submodules");
        if (beside.length) throw refusal(409, "OPERATION_UNSTAGED", `${T("These files have changes that are not staged — stage or discard them first:")}\n${listed(beside)}`, { files: beside.slice(0, 200) });
      }
    } else {
      const loses = await lost(repo, op, action);
      if (loses.files.length || loses.commits.length || loses.dropped) {
        const q = question(op, action, loses);
        if (confirm !== q.refusal.body.confirm) throw q;
      }
    }
    try { await call(repo, op, action); return { ok: true }; }
    catch (e) { if (action === "abort") throw e; return stoppedOr(e, repo); }
  });
}

export const abortOperation = (repo) => alone(repo, async () => {
  const op = await readOperation(repo);
  if (!op) throw none();
  await call(repo, op, "abort");
  return { ok: true };
});

export async function refuseWhileOpen(repo) {
  const op = await readOperation(repo);
  if (op) throw refusal(409, "OPERATION_OPEN", T`A ${nameOf(op.kind)} is open in this repository — continue or abort it before you switch the branch. Its commits would otherwise be on no branch.`);
}
