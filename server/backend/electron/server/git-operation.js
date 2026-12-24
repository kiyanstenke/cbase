// The operation git stopped in the middle of: a merge, a rebase, a cherry-pick or a revert — what it is, and how to continue, skip or
// abort it. Before this file the git bar knew only "there are conflicts": the way out vanished with the last staged file, a rebase
// "finished" with a commit left the commits behind it unapplied, and a branch switch then dropped the resolved one from every branch.
//
//   readOperation(repo)              → the open operation or null (see "The answer"); throws if it could not be read
//   runOperation(repo, ask)          `POST …/git/operation` { action, kind, state, confirm? } — continue | skip | abort | quit
//   abortOperation(repo)             `POST …/git/merge-abort` of the apps that know no operation: aborts whatever is open, unless work would be
//                                    lost — they cannot answer the question, so it arrives as the reason why nothing was done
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
// The answer (`operation` of a repo in the git tree; null = nothing open; the field is missing if it could not be read, and
// `operationError` says why):
//   kind      "merge" | "rebase" | "cherry-pick" | "revert"
//   state     the fingerprint of THIS stop. An action names kind and state; if they no longer fit, nothing happens (409 OPERATION_CHANGED):
//             a second click on "skip" would otherwise skip the next commit too.
//   step, total   rebase only; `after`: how many steps still follow this one (null for a merge)
//   branch, onto  rebase only: the branch being rebased, the short hash it goes onto
//   commit    { hash, subject } the stopped commit, or null
//   pending   the stopped commit is not committed yet (a conflict); false at "edit", "break", a failed "exec", or after a commit by hand
//   actions   what can be done now — the clients show exactly these
//   away      rebase only: the branch somebody checked out while the rebase was open (a rebase works on a detached HEAD), otherwise null. The
//             only way out is then "quit" (`git rebase --quit`): it forgets the rebase and changes neither a branch nor a file. "abort" would
//             throw the branch back to where the rebase began, "continue" would put its commits onto the branch checked out now.
//   conflicts the number of files with open conflicts (git.js readRepoInfo, null = unknown)
//
// REFUSALS carry `refusal: { status, body }`, body `{ code, error, … }`: OPERATION_NONE, OPERATION_CHANGED, OPERATION_CONFLICTS (`files`),
// OPERATION_UNSTAGED (`files`), OPERATION_IN_THE_WAY (`files`), OPERATION_EMPTY, OPERATION_ACTION, OPERATION_BUSY, OPERATION_OPEN (branch
// switch), and two QUESTIONS, which carry `confirm`: OPERATION_LOSES (`loses`: what the action would throw away that exists nowhere else)
// and OPERATION_MARKERS (conflict markers "Continue" or `POST …/git/commit` would commit; whatever else would be lost stands in the same
// question). The client shows `error` as the question and sends the action again with `confirm`; if something else is to be asked by then,
// it is asked again. A client that does not know a question shows its text as the reason why nothing was done.
//
// WHAT WOULD BE LOST. The rule: if it is not certain that something exists elsewhere, it is named — a question too many is cheap. These
// checks belong to the action; the view that reads every six seconds asks none of them. Files: what differs from the tree git left at the
// stop (AUTO_MERGE, written with every conflict; at an "edit" stop HEAD) — so an untouched conflict asks nothing, a resolved one does,
// staged or not; and ignored files where git is about to write: for an abort all the old state has, for going on only what the steps still
// to come change. Except for a rebase (`reset --hard`), git keeps files that are changed but neither staged nor part of the operation.
// Commits: of a rebase those the old branch does not have in the same form (resolved, amended, reworded, made by hand, every merge) and no
// other branch carries (the branch being rebased does not count, the abort puts it back), and what came onto that branch since the rebase
// began; of a cherry-pick or revert those this run has made. Quitting puts nothing back: it names the finished commits no branch has, and
// says that changes put aside go to the stash.
//
// NO EDITOR: GIT_EDITOR and GIT_SEQUENCE_EDITOR are ":", which git treats as "keep the message as it is".
// Guards: server/backend/test/git-operation.test.js (real repos), web/test/git-operation.test.mjs (the web and the app read what is sent here).
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GIT_RUN_CAP_MS, READ_DEADLINE_MS } from "./runtime/git-run.js";
import { leftoverMarkers } from "./git-conflict-markers.js";
import { T } from "./i18n.js";

const pexec = promisify(execFile);

export const OPERATION_KINDS = Object.freeze(["merge", "rebase", "cherry-pick", "revert"]);
export const OPERATION_ACTIONS = Object.freeze(["continue", "skip", "abort", "quit"]);
/** The fields of `operation`, in their order — ONE list, read by the guards of both clients. */
export const OPERATION_FIELDS = Object.freeze(["kind", "state", "step", "total", "after", "branch", "onto", "commit", "pending", "actions", "away", "conflicts"]);

// `<name> NUL <content> NUL` per file that is there; nothing without an operation. Runs in the root of the repo.
const SCRIPT_START = [
  "d=.git; if [ -f .git ]; then d=$(sed -n '1s/^gitdir: //p' .git); fi",
  "p() { printf '%s\\000' \"$1\"; tr -d '\\000'; printf '\\000'; }",
  // A file that is there and cannot be read is not "none" (`outputOf` throws).
  "u() { if [ -f \"$d/$1\" ]; then printf '%s' \"$1\" | p unreadable; fi; }",
];
export const OPERATION_SCRIPT = [
  ...SCRIPT_START,
  "f() { if [ -r \"$d/$1\" ]; then head -c 4096 \"$d/$1\" | p \"$1\"; else u \"$1\"; fi; }",
  "l() { if [ -r \"$d/$1\" ]; then \"$2\" -n 1 \"$d/$1\" | head -c 4096 | p \"$1\"; else u \"$1\"; fi; }",
  "r() { if [ -f \"$d/$1\" ]; then f \"$1\"; elif [ -d \"$d/reftable\" ] && v=$(git rev-parse -q --verify \"$1\"); then printf '%s' \"$v\" | p \"$1\"; fi; }",
  "f MERGE_HEAD; r CHERRY_PICK_HEAD; r REVERT_HEAD; r REBASE_HEAD",
  "if [ -d \"$d/rebase-merge\" ]; then for x in head-name onto orig-head msgnum end stopped-sha amend; do f \"rebase-merge/$x\"; done; l rebase-merge/done tail; fi",
  "if [ -f \"$d/rebase-apply/rebasing\" ]; then for x in head-name onto orig-head next last original-commit; do f \"rebase-apply/$x\"; done; l rebase-apply/final-commit head; fi",
  "if [ -d \"$d/rebase-merge\" ] || [ -f \"$d/rebase-apply/rebasing\" ]; then if [ -d \"$d/reftable\" ]; then git symbolic-ref -q HEAD | sed 's/^/ref: /' | p HEAD; else f HEAD; fi; fi",
  "if [ -f \"$d/sequencer/todo\" ]; then f sequencer/head; f sequencer/abort-safety; l sequencer/todo head",
  "grep -v '^#' \"$d/sequencer/todo\" | grep -c . | p todo-count; cksum < \"$d/sequencer/todo\" | p todo-sum; fi",
  "l MERGE_MSG head",
  "exit 0",
].join("\n");

// What only an ACTION asks for: the new commits of a rebase, what is still to come, and whether changes were put aside. The two rebase
// backends keep this in different files (`rewritten-list`/`git-rebase-todo` — `rewritten`/one numbered patch per commit).
const KEPT_SCRIPT = [
  ...SCRIPT_START,
  "a() { if [ -r \"$d/$1\" ]; then p \"$1\" < \"$d/$1\"; else u \"$1\"; fi; }",
  "for x in rebase-merge/rewritten-list rebase-merge/git-rebase-todo rebase-merge/autostash rebase-apply/rewritten rebase-apply/autostash sequencer/todo; do a \"$x\"; done",
  "for x in \"$d\"/rebase-apply/[0-9][0-9][0-9][0-9]*; do if [ -f \"$x\" ]; then echo \"${x##*/} $(sed -n '1s/^From \\([0-9a-f]*\\) .*/\\1/p;1q' \"$x\")\"; fi; done | p patches",
  "exit 0",
].join("\n");

const MERGE_STEP = /^(merge|m)\b/; // a line of the todo list of a rebase with merges
const HASH = /^[0-9a-f]{7,64}$/;
const oneLine = (s) => String(s ?? "").split("\n")[0].trim().slice(0, 300);
const short = (hash) => String(hash).slice(0, 8);
const count = (s) => (/^\d+$/.test(String(s ?? "").trim()) ? Number(s) : null);

function outputOf(out) {
  const parts = String(out ?? "").split("\0");
  const v = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) v.set(parts[i], parts[i + 1].trim());
  if (v.has("unreadable")) throw new Error(T`${v.get("unreadable")} in the git directory is not readable.`);
  return v;
}

/** The output of OPERATION_SCRIPT → the open operation (see the header) or null; throws if a file of the state is not readable. Pure. */
export function parseOperation(out) {
  const v = outputOf(out);
  const pick = v.get("CHERRY_PICK_HEAD"), revert = v.get("REVERT_HEAD"), merge = v.get("MERGE_HEAD");
  const sequence = v.has("sequencer/todo") ? (/^revert\b/.test(v.get("sequencer/todo")) ? "revert" : "cherry-pick") : null;
  const dir = v.has("rebase-merge/orig-head") ? "rebase-merge" : v.has("rebase-apply/orig-head") ? "rebase-apply" : null;
  const done = v.get("rebase-merge/done") ?? "";
  const byHand = pick && pick !== v.get("REBASE_HEAD") ? "cherry-pick" : revert ? "revert" : sequence ?? (merge && !MERGE_STEP.test(done) ? "merge" : null);
  const kind = dir && !byHand ? "rebase" : pick ? "cherry-pick" : byHand;
  if (!kind) return null;

  const op = { kind, state: "", step: null, total: null, after: null, branch: null, onto: null, commit: null, pending: true, actions: [], away: null };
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
    // `amend`: the commit stands already and may be changed ("edit") — or a fixup or squash is to go into it and has a conflict. A commit by
    // hand takes MERGE_MSG away.
    const amends = v.has("rebase-merge/amend") && !/^(fixup|f|squash|s)\b/.test(oneLine(done)) && !pick;
    op.pending = dir === "rebase-apply" || (HASH.test(hash) && !amends && v.has("MERGE_MSG"));
    // "pick <hash> # <subject>", "merge -C <hash> <branch> # <subject>"
    const subject = dir === "rebase-apply" ? v.get("rebase-apply/final-commit") : MERGE_STEP.test(done) ? / # (.*)$/.exec(oneLine(done))?.[1] ?? message : /^\S+ (?:-[cC] )?[0-9a-f]{7,64} (?:# )?(.*)$/.exec(oneLine(done))?.[1] ?? message;
    if (HASH.test(hash)) op.commit = { hash: short(hash), subject: oneLine(subject) };
    op.away = /^ref: refs\/heads\/(.+)$/.exec(oneLine(v.get("HEAD")))?.[1] ?? null;
    if (op.away) op.pending = false;
    print.push(at("orig-head"), at("onto"), op.step, hash, op.away);
  } else {
    const head = kind === "merge" ? merge : kind === "cherry-pick" ? pick : revert;
    op.pending = Boolean(head);
    if (head) op.commit = { hash: short(oneLine(head)), subject: message };
    if (kind !== "merge") op.after = sequence ? Math.max(0, (count(v.get("todo-count")) ?? 1) - 1) : 0;
    print.push(head, v.get("sequencer/head"), v.get("todo-sum"));
  }
  op.state = crypto.createHash("sha256").update(JSON.stringify([...print, op.pending])).digest("hex").slice(0, 20);
  op.actions = op.away ? ["quit"] : kind !== "merge" && op.pending ? ["continue", "skip", "abort"] : ["continue", "abort"];
  // For the actions only — not part of the answer.
  const stopped = kind === "rebase" ? v.get(`${dir}/${dir === "rebase-merge" ? "stopped-sha" : "original-commit"}`) : kind === "merge" ? merge : kind === "cherry-pick" ? pick : revert && `${revert}^`;
  Object.defineProperty(op, "at", { enumerable: false, value: {
    mergeStep: MERGE_STEP.test(done), patches: dir === "rebase-apply",
    sides: stopped ? stopped.split("\n") : [],
    origHead: v.get(`${dir}/orig-head`), onto: v.get(`${dir}/onto`), start: v.get("sequencer/head"), safety: v.get("sequencer/abort-safety"),
  } });
  return op;
}

/** Where a script of this file runs without an instance: as a plain child in B, in the root of the repo. → its output. */
export async function operationInB(root, script = OPERATION_SCRIPT) {
  try { return (await pexec("sh", ["-c", script], { cwd: root, timeout: READ_DEADLINE_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true })).stdout; }
  // Its own message would be the whole script.
  catch (e) { throw new Error(String(e?.stderr || "").trim() || `sh: ${e?.killed ? "timeout" : e?.code ?? e?.signal ?? "failed"}`); }
}
export const readOperation = async (repo) => parseOperation(await repo.operation(repo.root));

// The commits of a rebase by their new hash; the steps still to come as [verb, hash] ("" = a step without one); the changes put aside.
const STEP = /^(p|pick|r|reword|e|edit|s|squash|f|fixup|revert)\s+(?:-[cC]\s+)?([0-9a-f]{4,64})\b/;
const WITHOUT_CHANGE = /^(#|$|(x|exec|b|break|l|label|d|drop|noop|u|update-ref)\b)/;
async function readKept(repo, op) {
  const v = outputOf(await repo.operation(repo.root, KEPT_SCRIPT));
  const lines = (name) => (v.get(name) ?? "").split("\n").filter(Boolean);
  const steps = (rows) => rows.filter((z) => !WITHOUT_CHANGE.test(z)).map((z) => { const m = STEP.exec(z); return m ? [m[1], m[2]] : [z.split(" ")[0], ""]; });
  return {
    rewritten: [...lines("rebase-merge/rewritten-list"), ...lines("rebase-apply/rewritten")].map((z) => z.split(" ")[1]).filter((h) => HASH.test(h)),
    // The first line of a sequence is the step git stopped at.
    coming: op.kind !== "rebase" ? steps(lines("sequencer/todo").filter((z) => !z.startsWith("#")).slice(1))
      : op.at.patches ? lines("patches").map((z) => z.split(" ")).filter(([n]) => Number(n) > op.step).map(([, hash]) => ["pick", HASH.test(hash) ? hash : ""])
      : steps(lines("rebase-merge/git-rebase-todo")),
    aside: v.has("rebase-merge/autostash") || v.has("rebase-apply/autostash"),
  };
}

// ── Refusals ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const refusal = (status, code, error, rest = {}) => Object.assign(new Error(error), { refusal: { status, body: { code, error, ...rest } } });
const nameOf = (kind) => ({
  merge: () => T("merge##operation"), rebase: () => T("rebase##operation"), "cherry-pick": () => T("cherry-pick##operation"), revert: () => T("revert##operation"),
})[kind]?.() ?? "";
const LISTED = 12;
const listed = (rows) => [...rows.slice(0, LISTED).map((r) => `• ${r}`), ...(rows.length > LISTED ? [T`… and ${rows.length - LISTED} more`] : [])].join("\n");
const commitText = (c) => `${c.hash} ${c.subject}`.trim();
const none = () => refusal(409, "OPERATION_NONE", T("No merge, rebase, cherry-pick or revert is open in this repository any more — nothing was done."));
const notNow = (op, action) => (op.away
  ? refusal(409, "OPERATION_CHANGED", T`The branch "${op.away}" was checked out while the rebase was open. Going on would put its commits there, aborting would throw a branch back — nothing was done. End the rebase (git rebase --quit): that changes no branch and no file.`)
  : refusal(409, "OPERATION_ACTION", action === "skip" ? T("There is no commit to skip at this step — nothing was done.") : T("This is not possible at the current step — nothing was done.")));
const emptyStop = (op) => refusal(409, "OPERATION_EMPTY",
  T`Nothing is left of the commit ${op.commit ? commitText(op.commit) : ""} — the current state already contains it. Skip it to go on.`);

// ── What git knows about the stop ─────────────────────────────────────────────────────────────────────────────────────────
const names = async ({ git, root }, ...args) => (await git(root, ["diff", "--name-only", "--no-renames", "-z", ...args], { timeout: GIT_RUN_CAP_MS })).split("\0").filter(Boolean);
const unmerged = async (repo) => [...new Set(await names(repo, "--diff-filter=U"))];
const staged = (repo) => names(repo, "--cached", "HEAD");
// A cherry-pick or revert whose changes are all there already: git stops, "continue" would only fail again.
const isEmptyStop = async (repo, op) => (op.kind === "cherry-pick" || op.kind === "revert") && op.pending && !(await staged(repo)).length;

const revision = async ({ raw, root }, rev) => (await raw(root, ["rev-parse", "-q", "--verify", rev])).trim();

// For a question git could not answer (output too large, refused): `value` instead. A container that is gone stays an error.
const unlessGone = (value) => (e) => { if (e?.situation || e?.containerStands || e?.containerPaused) throw e; return value; };
const COMMITS = "--format=+ %H %s";
const commitsOf = (out) => out.split("\n").map((z) => /^\+ ([0-9a-f]+) (.*)$/.exec(z)).filter(Boolean).map((m) => ({ hash: short(m[1]), subject: oneLine(m[2]) }));
// The abort of a rebase puts its branch back to where the rebase began. What came onto the branch since (it was checked out or moved
// meanwhile) is named, whether or not another branch has it.
async function cameSince(repo, op) {
  const ref = op.branch && await revision(repo, `refs/heads/${op.branch}`);
  return ref ? commitsOf(await repo.git(repo.root, ["log", COMMITS, ref, "--not", op.at.origHead, "--"], { timeout: GIT_RUN_CAP_MS })) : [];
}

// The commits of a rebase that nothing holds after its abort. One is safe if another branch or tag has it, or if the old branch has the SAME
// commit: same message, same author and date, and the same change to the letter (`git cherry` ignores white space, messages and merges).
// A merge is always named: how it was resolved does not show in a patch. Whatever cannot be compared is named too.
const COMPARED = 400;
const META = ["log", "--no-show-signature", "--no-notes", "--format=tformat:%H%x00%P%x00%an <%ae> %at%x00%B%x00"];
async function onlyInRebase(repo, op, action, kept) {
  const { git, root } = repo;
  const read = async (...range) => {
    const parts = (await git(root, [...META, ...range, "--"], { timeout: GIT_RUN_CAP_MS })).split("\0"), out = [];
    for (let i = 0; i + 3 < parts.length; i += 4) out.push({ hash: parts[i].trim(), merge: parts[i + 1].includes(" "), like: `${parts[i + 2]}\0${parts[i + 3]}` });
    return out;
  };
  // refs/rewritten: the finished side lines of a rebase with merges, git deletes them at the end of any kind. HEAD alone is not enough: with
  // another branch checked out in the middle the finished commits hang on nothing but git's list of them, and what was committed by hand on
  // the place HEAD was left from. Quitting puts no branch back, so the commits from before are held only if a branch still has them (the
  // rebase of a detached HEAD has none).
  const tips = [...new Set([...kept.rewritten, ...await leftBehind(repo), ...(action === "quit" && op.at.origHead ? [op.at.origHead] : [])])];
  const old = [op.at.onto, action === "abort" ? op.at.origHead : null].filter(Boolean);
  const found = new Map();
  for (let i = 0; i === 0 || i < tips.length; i += 1000) {
    // For an abort its own branch does not count: it throws exactly that one back.
    for (const c of await read("--ignore-missing", "HEAD", "--glob=refs/rewritten/*", ...tips.slice(i, i + 1000), "--not", ...old, ...(op.branch && action === "abort" ? [`--exclude=${op.branch}`] : []), "--branches", "--remotes", "--tags")) found.set(c.hash, c);
  }
  const made = [...found.values()];
  if (!made.length) return [];
  // Whether the old commits are held shows above: one that is not is named itself, and its new form need not be named again.
  const before = op.at.origHead ? await read(op.at.origHead, ...(op.at.onto ? ["--not", op.at.onto] : [])).catch(unlessGone([])) : [];
  const alike = new Map();
  for (const c of made) if (!c.merge) alike.set(c.hash, before.filter((x) => !x.merge && x.hash !== c.hash && x.like === c.like).map((x) => x.hash));
  const compare = [...new Set([...alike].flatMap(([hash, others]) => (others.length ? [hash, ...others] : [])))];
  const change = compare.length && compare.length <= COMPARED ? await changes(repo, compare).catch(unlessGone(new Map())) : new Map();
  const same = (a, b) => change.has(a) && change.get(a) === change.get(b);
  return made.filter((c) => !alike.get(c.hash)?.some((x) => same(c.hash, x))).map((c) => ({ hash: short(c.hash), subject: oneLine(c.like.slice(c.like.indexOf("\0") + 1)) }));
}
// Where HEAD stood each time something else was checked out since the rebase began (the reflog; without its beginning nothing is certain).
async function leftBehind({ git, root }) {
  const rows = (await git(root, ["log", "-g", "--no-show-signature", "--format=%gs", "HEAD", "--"], { timeout: GIT_RUN_CAP_MS }).catch(unlessGone(""))).split("\n");
  const start = rows.findIndex((z) => /\(start\): checkout /.test(z));
  return rows.slice(0, Math.max(0, start)).map((z) => /^checkout: moving from ([0-9a-f]{40,64}) to /.exec(z)?.[1]).filter(Boolean);
}
// hash → its change as text: without the places in the file and the ids of the blobs, which differ on another base.
async function changes({ git, root }, hashes) {
  const mark = crypto.randomBytes(12).toString("hex");
  const out = await git(root, ["-c", "log.showRoot=true", "log", "--no-walk=unsorted", "--no-show-signature", "--no-notes", `--format=${mark}%H`, "-p", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", ...hashes, "--"], { timeout: GIT_RUN_CAP_MS });
  const plain = (patch) => patch.replace(/^index [0-9a-f]+\.\.[0-9a-f]+/gm, "index").replace(/^@@ -[\d,]+ \+[\d,]+ @@.*$/gm, "@@");
  return new Map(out.split(mark).slice(1).map((part) => { const n = part.indexOf("\n"); return [part.slice(0, n).trim(), plain(part.slice(n + 1).trimEnd())]; }));
}

// Files that differ from what git left at the stop, in the work tree or only in the index (staged, then the file put back).
async function changedFiles(repo, op) {
  const { git, raw, root } = repo;
  const left = (op.pending && await revision(repo, "AUTO_MERGE^{tree}")) || "HEAD";
  const files = [...new Set([...await names(repo, "--ignore-submodules=dirty", left), ...await names(repo, "--cached", "--diff-filter=u", left)])];
  if (!files.length) return files;
  // A submodule in conflict: git leaves it at the commit it had, so it always differs from the merged tree. Untouched = still at one of the sides.
  const sides = new Map();
  for (const z of (await git(root, ["ls-files", "-u", "-z"], { timeout: GIT_RUN_CAP_MS })).split("\0")) {
    const m = /^160000 ([0-9a-f]+) \d\t([^]*)$/.exec(z);
    if (m) sides.set(m[2], [...(sides.get(m[2]) ?? []), m[1]]);
  }
  const untouched = new Set();
  for (const [p, hashes] of sides) if (hashes.includes((await raw(root, ["-C", p, "rev-parse", "-q", "--verify", "HEAD"])).trim())) untouched.add(p);
  return files.filter((f) => !untouched.has(f));
}
// `git merge --abort` and its relatives refuse a file that was staged and then changed once more — said before the question, not after its yes.
// (A file whose time stamp alone has changed it would refuse too; this `git diff` brings the index up to date.)
async function refuseHalfStaged(repo, inIndex) {
  const changed = new Set(await names(repo, "--diff-filter=d", "--ignore-submodules"));
  const conflicts = new Set(changed.size ? await unmerged(repo) : []); // these it simply overwrites
  const both = inIndex.filter((f) => changed.has(f) && !conflicts.has(f));
  if (both.length) throw refusal(409, "OPERATION_UNSTAGED", `${T("These files were staged and then changed again, git cannot take that back — nothing was done. Stage them once more, or unstage them to keep them as they are:")}\n${listed(both)}`, { files: both.slice(0, 200) });
}
// Files git does not track in the place of ones it is about to write. It refuses those it would show as untracked, and overwrites ignored ones
// (a `.env` that one of the sides still tracks) without a word → the ignored ones.
async function inTheWay(repo, op, action, kept) {
  const target = action === "continue" ? null : action === "skip" ? "HEAD" : op.kind === "rebase" ? op.at.origHead : op.at.start || "HEAD";
  const back = target ? await names(repo, "--cached", "--diff-filter=D", target) : [];
  const comes = action === "abort" ? back : [...new Set([...back, ...await writtenByComing(repo, op, kept)])];
  const there = async (comes, ...options) => {
    // A file can also stand where a folder comes; whole folders stay folded, or `node_modules` beside it would be listed.
    const folders = [...new Set(comes.flatMap((p) => p.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/"))))];
    const found = new Set();
    for (const [paths, folded] of [[comes, []], [folders, ["--directory"]]]) {
      for (let i = 0; i < paths.length; i += 400) {
        const part = paths.slice(i, i + 400);
        const rows = (await repo.git(repo.root, ["--literal-pathspecs", "ls-files", "-o", "-z", "--exclude-standard", ...options, ...folded, "--", ...part], { timeout: GIT_RUN_CAP_MS })).split("\0").filter(Boolean);
        for (const r of rows) if (!folded.length || part.includes(r)) found.add(r);
      }
    }
    return [...found];
  };
  // At the commits still to come git looks itself, one by one.
  const open = await there(back);
  if (open.length) throw refusal(409, "OPERATION_IN_THE_WAY", `${T("These files are not tracked and stand where git has to write — nothing was done. Move them away first:")}\n${listed(open)}`, { files: open.slice(0, 200) });
  return there(comes, "-i");
}
// The files the steps still to come write: only these can hit an ignored file on the way on.
async function writtenByComing(repo, op, { coming }) {
  const paths = new Set();
  // A merge step or a jump to another line of a rebase with merges: which files change is not known → all the old branch has.
  if (op.kind === "rebase" && coming.some(([, hash]) => !hash) && op.at.origHead) for (const p of await names(repo, "--cached", "--diff-filter=D", op.at.origHead)) paths.add(p);
  // A revert writes what its commit changed or deleted, a pick what it changed or added.
  for (const [reverts, filter] of [[false, "d"], [true, "a"]]) {
    const hashes = coming.filter(([verb, hash]) => hash && (verb === "revert") === reverts).map(([, hash]) => hash);
    for (let i = 0; i < hashes.length; i += 1000) {
      const out = await repo.git(repo.root, ["-c", "log.showRoot=true", "log", "--no-walk=unsorted", "--no-show-signature", "-m", "--first-parent", "--format=", "--name-only", "--no-renames", `--diff-filter=${filter}`, "-z", ...hashes.slice(i, i + 1000), "--"], { timeout: GIT_RUN_CAP_MS });
      for (const p of out.split("\0")) if (p) paths.add(p);
    }
  }
  return paths;
}

// What `action` would throw away (see the header) → { files, ignored, commits, moved, dropped }, and what is no loss but has to be said:
// `markers` = conflict markers "continue" would commit, `aside` = "quit" leaves the changes of `--autostash` in the stash.
async function lost(repo, op, action) {
  const nothing = { markers: [], files: [], ignored: [], commits: [], moved: [], dropped: null, aside: false };
  const kept = await readKept(repo, op);
  // Quitting touches no branch and no file; what the rebase has finished stays on no branch, and changes put aside go to the stash.
  if (action === "quit") return { ...nothing, commits: await onlyInRebase(repo, op, action, kept), aside: kept.aside };
  const { git, root } = repo;
  const head = await revision(repo, "HEAD");
  // HEAD moved since the last pick: `--abort` then takes nothing back, it only forgets the sequence.
  if (action === "abort" && op.at.start && op.at.safety !== head) return nothing;
  const ignored = await inTheWay(repo, op, action, kept);
  const inIndex = await staged(repo);
  if (action === "continue") {
    // Nothing is left of the stopped commit (its file was discarded): a rebase goes on without a word and leaves it out, like a skip — also
    // a merge resolved to the own side, and with it the commits it was to bring in.
    const gone = op.kind === "rebase" && op.pending && !inIndex.length;
    if (gone && op.at.patches) throw emptyStop(op);
    return { ...nothing, markers: await leftoverMarkers(repo, { of: "index", sides: op.at.sides }), ignored, dropped: gone ? op.commit : null };
  }
  if (op.kind !== "rebase") await refuseHalfStaged(repo, inIndex);
  let files = await changedFiles(repo, op);
  if (op.kind !== "rebase") { const touched = new Set(inIndex); files = files.filter((f) => touched.has(f)); }
  let commits = [];
  if (action === "abort" && op.kind === "rebase") commits = await onlyInRebase(repo, op, action, kept);
  else if (action === "abort" && op.at.start) commits = commitsOf(await git(root, ["log", COMMITS, `${op.at.start}..HEAD`, "--"], { timeout: GIT_RUN_CAP_MS }));
  // A skipped commit of a rebase is gone from its branch; a cherry-picked or reverted one stays where it is.
  const dropped = action === "skip" && op.kind === "rebase" ? op.commit : null;
  const moved = action === "abort" && op.kind === "rebase" && op.at.origHead ? await cameSince(repo, op) : [];
  return { ...nothing, files, ignored, commits, moved, dropped };
}

const answerTo = (asked) => crypto.createHash("sha256").update(JSON.stringify(asked)).digest("hex").slice(0, 20);
const aboutMarkers = (files) => `${T("These files contain conflict markers (<<<<<<<, >>>>>>>):")}\n${listed(files)}\n${T("If they are left over from a conflict, take them out first — nothing has been done yet.")}`;
const losesAnything = (l) => Boolean(l.markers.length || l.files.length || l.ignored.length || l.commits.length || l.moved.length || l.dropped || l.aside);
function question(op, action, loses) {
  const parts = [];
  if (loses.markers.length) parts.push(aboutMarkers(loses.markers));
  if (loses.dropped && action === "continue") parts.push(T("Nothing of its changes is staged."));
  if (loses.dropped) parts.push(op.at.mergeStep ? T`The merge ${commitText(loses.dropped)} is left out of the branch, with the commits it brings in.` : T`The commit ${commitText(loses.dropped)} is left out of the branch.`);
  if (loses.files.length) parts.push(`${T("These files were resolved or changed since git stopped — that work is lost:")}\n${listed(loses.files)}`);
  if (loses.ignored.length) parts.push(`${T("These files are ignored by git and would be overwritten:")}\n${listed(loses.ignored)}`);
  if (loses.commits.length) parts.push(`${op.kind === "rebase" ? T("These commits exist only in this rebase and would be on no branch afterwards:") : T("These commits were made by this run and are taken back:")}\n${listed(loses.commits.map(commitText))}`);
  if (loses.moved.length) parts.push(`${T`The branch "${op.branch}" goes back to where the rebase began — these commits came onto it since:`}\n${listed(loses.moved.map(commitText))}`);
  if (loses.aside) parts.push(T("The changes git put aside when the rebase began go to the stash; they do not come back into the files by themselves."));
  const confirm = answerTo([action, op.state, loses]);
  const front = action === "skip" ? T("Skip this commit?") : action === "quit" ? T("End the rebase?") : action === "continue" ? (loses.markers.length ? T("Continue with conflict markers?") : loses.dropped ? T("Go on without this commit?") : T`Continue the ${nameOf(op.kind)}?`) : T`Abort the ${nameOf(op.kind)}?`;
  return refusal(409, loses.markers.length ? "OPERATION_MARKERS" : "OPERATION_LOSES", `${front}\n${parts.join("\n")}`, { confirm, action, loses: { ...loses, markers: loses.markers.slice(0, 200), files: loses.files.slice(0, 200), ignored: loses.ignored.slice(0, 200), commits: loses.commits.slice(0, 200), moved: loses.moved.slice(0, 200) } });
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
  if (!OPERATION_ACTIONS.includes(action)) throw refusal(400, "OPERATION_ACTION", T("action must be continue, skip, abort or quit"));
  if (!OPERATION_KINDS.includes(kind) || typeof state !== "string" || !state) throw refusal(400, "OPERATION_ACTION", T("kind and state of the open operation are missing"));
  return alone(repo, async () => {
    const op = await readOperation(repo);
    if (!op) throw none();
    if (op.kind !== kind) throw refusal(409, "OPERATION_CHANGED", T`The ${nameOf(kind)} is no longer open; there is a ${nameOf(op.kind)} now — nothing was done.`);
    if (op.state !== state) throw refusal(409, "OPERATION_CHANGED", T`The ${nameOf(kind)} has moved on in the meantime — nothing was done. Look at the current step and try again.`);
    if (!op.actions.includes(action)) throw notNow(op, action);
    if (action === "continue") {
      const open = await unmerged(repo);
      if (open.length) throw refusal(409, "OPERATION_CONFLICTS", `${T("These files still have conflicts — resolve and stage them first:")}\n${listed(open)}`, { files: open.slice(0, 200) });
      if (op.kind === "rebase") {
        // git refuses this too, but with a text about conflicts that are not there.
        const beside = await names(repo, "--ignore-submodules");
        if (beside.length) throw refusal(409, "OPERATION_UNSTAGED", `${T("These files have changes that are not staged — stage or discard them first:")}\n${listed(beside)}`, { files: beside.slice(0, 200) });
      }
    }
    const loses = await lost(repo, op, action);
    if (losesAnything(loses)) {
      const q = question(op, action, loses);
      if (confirm !== q.refusal.body.confirm) throw q;
    }
    try { await call(repo, op, action); return { ok: true }; }
    catch (e) { if (action === "abort") throw e; return stoppedOr(e, repo); }
  });
}

export const abortOperation = (repo) => alone(repo, async () => {
  const op = await readOperation(repo);
  if (!op) throw none();
  if (!op.actions.includes("abort")) throw notNow(op, "abort");
  const loses = await lost(repo, op, "abort");
  if (losesAnything(loses)) throw question(op, "abort", loses);
  await call(repo, op, "abort");
  return { ok: true };
});

/** Before a commit: `all` = it is about to stage everything itself. A file somebody staged is asked about only in the middle of an operation. */
export async function askAboutMarkers(repo, { all, confirm } = {}) {
  const op = await readOperation(repo);
  if (!all && !op) return;
  const markers = await leftoverMarkers(repo, { of: !all ? "index" : op ? "all" : "tree", sides: op?.at.sides });
  if (!markers.length) return;
  const yes = answerTo(["commit", op?.state ?? "", markers]);
  if (confirm !== yes) throw refusal(409, "OPERATION_MARKERS", `${T("Commit with conflict markers?")}\n${aboutMarkers(markers)}`, { confirm: yes, action: "commit", files: markers.slice(0, 200) });
}

export async function refuseWhileOpen(repo) {
  const op = await readOperation(repo);
  // Away: HEAD stands on a branch already, a further switch leaves nothing behind.
  if (!op || op.away) return;
  const why = {
    merge: () => T("Git would otherwise forget that this is a merge, and the resolved files would be plain changes."),
    rebase: () => T("Its commits would otherwise be on no branch."),
  }[op.kind] ?? (() => T("Git would otherwise forget which commit it was at and what still follows."));
  throw refusal(409, "OPERATION_OPEN", `${T`A ${nameOf(op.kind)} is open in this repository — continue or abort it before you switch the branch.`} ${why()}`);
}
