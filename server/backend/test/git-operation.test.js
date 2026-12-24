// Continue, skip and abort of a stopped merge, rebase, cherry-pick or revert (electron/server/git-operation.js, git.js gitOperation) — with
// REAL repositories for every operation; (1), (3), (5), (6), (7) and (9) in the four places a repo can live: the backend's own folder, a
// linked worktree, the project container and a copy (fake docker: the commands really run, IN_CONTAINER says where).
//   (1) A rebase over several commits: the tree names it (step, branch, commit, files in conflict), "continue" refuses with the files while
//       conflicts are open, goes on after staging — also after a commit by hand — and ends on the branch with EVERY commit.
//   (2) What becomes empty: a rebase drops it and is asked about it first, a cherry-pick says so (OPERATION_EMPTY) and "skip" goes on.
//   (3) A cherry-pick of a range, a revert, a merge: continue and abort; HEAD is where it was before, or carries every commit.
//   (4) A rebase stopped at "edit": no "skip", staged changes go into the commit, unstaged ones are named.
//   (5) The question: an untouched conflict is aborted at once; a resolved one, a resolved commit of an earlier step, an amended commit is
//       asked about first (OPERATION_LOSES), nothing has happened by then; the answer holds only for exactly that loss.
//   (6) The state decides: another operation, a step further, none — refused, the repo unchanged; two clicks at once are one step.
//   (7) No editor, with a GIT_EDITOR that would fail; a hook's and a signing program's text arrives.
//   (8) A branch switch while an operation is open is refused, with the reason that fits the operation.
//   (9) The way of the old apps (`merge-abort`) ends any of the four.
//  (10) A rebase whose HEAD went to a branch: only "quit", which touches no branch; what came onto the rebased branch meanwhile is named.
//  (11) The commits of a rebase that nothing else holds: a merge, a changed message, a change in white space, a finished side line — named
//       before the abort; one the old branch has in the same form is not.
//  (12) What only the index holds is named; staged and then changed again is refused before the question, for merge, cherry-pick and revert.
//  (13) Files git does not track, where it is about to write: ignored ones are asked about, untracked ones refused.
//  (14) A submodule in conflict: untouched it is no resolved file.
//  (15) Conflict markers left in a file: "Commit" that stages everything, a commit in the middle and "Continue" ask and name the file, and
//       the yes goes through; a file resolved but not staged is not asked about, nor are a heading of seven "=" and markers one of the
//       sides brings itself. The markers of both sides together are asked about. One `git grep` per side, whatever the repo holds.
//  (16) A conflict in a fixup or squash is a stop like that of a pick (skip is there, untouched it names no file); a merge step of a rebase
//       with merges carries the subject of the merge.
//  (17) The old way of the apps refuses where the new one asks; a state that cannot be read says why, and nothing acts on it.
//  (18) Quit names what the rebase has finished and no branch has in the same form (both backends), and the commits of a detached HEAD.
//  (19) Going on asks about an ignored file only if a step still to come writes it: rebase (both backends), cherry-pick, revert.
//  (20) Quit says that changes put aside go to the stash; `away` is part of the fingerprint.
// COUNTER-TESTS (each shown red once):
//   runOperation without the comparison of `state`                       => (6) red (the second skip drops another commit)
//   `alone` without the lock                                             => (6) red
//   continue without the question for unmerged files                     => (1) red
//   lost() always { files: [], commits: [], dropped: null }              => (5) red
//   WITHOUT_EDITOR empty                                                 => (7) red
//   refuseWhileOpen empty                                                => (8) red
//   gitMergeAbort as before (merge --abort, then rebase --abort)         => (9) red
//   actions without "quit" when away                                     => (10) red (the abort throws the branch back)
//   cameSince() always []                                                => (10) red · --exclude of the own branch dropped => (10) red
//   the filter onNoBranch dropped                                        => (10) red
//   a commit safe with the same patch alone (message, author ignored)    => (11) red · white space ignored => (11) red
//   merges left out · without refs/rewritten                             => (11) red
//   changedFiles without --cached · refuseHalfStaged empty               => (12) red
//   inTheWay always [] · without the folders · without the refusal       => (13) red
//   the sides of a submodule not asked                                   => (14) red
//   askAboutMarkers empty · markers: [] before "continue"                => (15) red
//   the yes to the markers ignored · the sides added up · names cut at the line break · a count per file  => (15) red
//   leftoverMarkers without the comparison with the sides                => (15) red
//   "continue" without the question for a commit nothing is left of      => (2) red
//   a fixup read like "edit" · the subject of a merge cut like a pick's  => (16) red
//   abortOperation without lost() · the script silent about an unreadable file · git.js without operationError  => (17) red
//   without git's list of new commits · without the place HEAD was left from · without the commits from before · old commits not compared  => (18) red
//   everything the old branch has instead of the steps to come · apply, sequence, revert, merge step each left out · steps that are over · skip without HEAD  => (19) red
//   aside: false · `away` out of the fingerprint                         => (20) red
//   READ_OPERATION missing in the read bundle                            => (1) red in the container and the copy
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/git-operation.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as git from "../electron/server/git.js";
import { leftoverMarkers } from "../electron/server/git-conflict-markers.js";
import { OPERATION_FIELDS, OPERATION_KINDS, parseOperation } from "../electron/server/git-operation.js";
import { openEscalations, setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { dockerKind, dockerProgram } from "../electron/server/projectbox/docker.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { gitLocation, readLog, realGit } from "./projectbox-git-scenario.mjs";

async function withEnvironment(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const NINE = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const text = (changes = {}) => `${NINE.map((z) => changes[z] ?? z).join("\n")}\n`;

// A repo in one place, with helpers. `fn` gets { root, g, put, op, act, … }.
const PLACES = ["backend", "worktree", "container", "copy"];
async function inPlace(place, fn) {
  const o = gitLocation("cbase-git-op-");
  const away = place === "container" || place === "copy";
  const fd = away ? await fakeDocker() : null;
  const name = `cbase-p-${path.basename(o.location).replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  try {
    await withEnvironment({ ...o.env, GIT_TERMINAL_PROMPT: undefined, GIT_EDITOR: undefined,
      ...(away ? { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin, CBASE_IN_PROJECT_ESCALATION_MS: "200" } : {}) }, async () => {
      if (away) {
        execFileSync(fd.bin, ["run", "-d", "--name", name, ...Object.entries(o.containerEnv).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
        setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(o.location, "processes"), container: (i) => i.containerId });
      }
      const instance = place === "copy" ? "copy-k1" : "main";
      const opts = away ? { instance: { projectId: "p1", instance, identifier: `p1/${instance}`, containerId: name } } : {};
      let root = path.join(o.location, "work");
      fs.mkdirSync(root);
      let g = (...args) => realGit(root, args, o.env).trim();
      const put = (n, t) => fs.writeFileSync(path.join(root, n), t);
      g("init", "-q", "-b", "main");
      put("f.txt", text()); put("g.txt", "g\n");
      g("add", "-A"); g("commit", "-q", "-m", "base");
      if (place === "worktree") {
        const main = root;
        g("checkout", "-q", "--detach");
        root = path.join(o.location, "linked");
        realGit(main, ["worktree", "add", "-q", root, "main"], o.env);
        g = (...args) => realGit(root, args, o.env).trim();
      }
      if (place === "copy") git.setCopyRepoSource(() => [{ rel: "." }]);
      const commit = (message, files) => { for (const [n, t] of Object.entries(files)) put(n, t); g("add", "-A"); g("commit", "-q", "-m", message); return g("rev-parse", "HEAD"); };
      const op = async () => { const { repos } = await git.readGitTree(root, opts); assert.equal(repos.length, 1); assert.ok("operation" in repos[0], "the tree does not say whether an operation is open"); return repos[0].operation; };
      const ask = (action, o2, rest = {}) => git.gitOperation(root, "", { action, kind: o2.kind, state: o2.state, ...rest }, opts);
      const act = async (action, rest) => ask(action, await op(), rest);
      const refused = async (promise, code) => {
        const e = await promise.then((r) => assert.fail(`not refused: ${JSON.stringify(r)}`), (x) => x);
        assert.equal(e.refusal?.body.code, code, e.message);
        assert.equal(e.refusal.body.error, e.message);
        return e.refusal.body;
      };
      const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
      const subjects = (range = "HEAD") => g("log", "--reverse", "--format=%s", range).split("\n");
      try { await fn({ place, o, root, g, put, commit, op, ask, act, refused, read, subjects, opts }); } finally { git.setCopyRepoSource(null); }
      if (away) {
        await waitForTruthy(() => openEscalations() === 0, "escalations done");
        assert.deepEqual(readLog(o.log).filter((e) => !e.step && e.where !== "container").map((e) => e.argv.join(" ")), [], "a git ran in the backend");
      }
    });
  } finally {
    setInProjectSeam(null);
    fd?.cleanUp();
    fs.rmSync(o.location, { recursive: true, force: true });
  }
}
const everywhere = (title, fn, places = PLACES) => { for (const place of places) test(`${title} — ${place}`, () => inPlace(place, fn)); };
// The computation is the same in every place; what is about the way there (tree, action, question, environment) runs in all four.
const atHome = (title, fn) => everywhere(title, fn, ["backend"]);

// main: m (line 2); feat: c1 (line 2), c2 (line 9), c3 (a new file). HEAD on feat.
function twoBranches(w) {
  w.g("checkout", "-q", "-b", "feat");
  const [c1, c2, c3] = [w.commit("c1", { "f.txt": text({ 2: "two-f" }) }), w.commit("c2", { "f.txt": text({ 2: "two-f", 9: "nine-f" }) }), w.commit("c3", { "h.txt": "h\n" })];
  w.g("checkout", "-q", "main");
  const m = w.commit("m", { "f.txt": text({ 2: "two-m" }) });
  w.g("checkout", "-q", "feat");
  return { c1, c2, c3, m };
}
const stage = (w, n, t) => { w.put(n, t); return git.gitStage(w.root, "", [n], w.opts); };

everywhere("(1) a rebase over several commits: named, refused while conflicts are open, continued to the end", async (w) => {
  const { c1, c3, m } = twoBranches(w);
  assert.equal(await w.op(), null, "nothing is open");
  assert.deepEqual(await git.gitRebase(w.root, "", "main", w.opts), { ok: true, conflicts: true });
  const op = await w.op();
  assert.deepEqual(Object.keys(op), [...OPERATION_FIELDS]);
  assert.deepEqual({ ...op, state: "" }, { kind: "rebase", state: "", step: 1, total: 3, after: 2, branch: "feat", onto: m.slice(0, 8), commit: { hash: c1.slice(0, 8), subject: "c1" }, pending: true, actions: ["continue", "skip", "abort"], away: null, conflicts: 1 });
  const body = await w.refused(w.ask("continue", op), "OPERATION_CONFLICTS");
  assert.deepEqual(body.files, ["f.txt"]);
  assert.match(body.error, /f\.txt/);
  await stage(w, "f.txt", text({ 2: "both" }));
  assert.equal((await w.op()).conflicts, 0);
  assert.equal((await w.op()).state, op.state, "staging is still the same step");
  assert.deepEqual(await w.ask("continue", op), { ok: true });
  assert.equal(await w.op(), null);
  assert.equal(w.g("symbolic-ref", "--short", "HEAD"), "feat");
  assert.deepEqual(w.subjects(), ["base", "m", "c1", "c2", "c3"]);
  assert.equal(w.read("f.txt"), text({ 2: "both", 9: "nine-f" }));
  assert.notEqual(w.g("rev-parse", "HEAD"), c3);
});

atHome("(1) a step finished with a commit by hand: the rest is still there and is applied", async (w) => {
  twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  await stage(w, "f.txt", text({ 2: "both" }));
  await git.gitCommit(w.root, "", "by hand", w.opts);
  const op = await w.op();
  assert.deepEqual([op.kind, op.pending, op.actions], ["rebase", false, ["continue", "abort"]], "there is no commit left to skip");
  await w.ask("continue", op);
  assert.deepEqual(w.subjects(), ["base", "m", "by hand", "c2", "c3"]);
});

atHome("(2) a commit that becomes empty: asked about by the rebase, named by the cherry-pick", async (w) => {
  const { c1, c3 } = twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  await stage(w, "f.txt", text({ 2: "two-m" }));
  // Resolved to what is there, or the file discarded: going on would leave the commit out without a word.
  for (const action of ["continue", "skip"]) assert.equal((await w.refused(w.act(action), "OPERATION_LOSES")).loses.dropped.subject, "c1", action);
  const { confirm, error } = await w.refused(w.act("continue"), "OPERATION_LOSES");
  assert.match(error, /c1/);
  await w.act("continue", { confirm });
  assert.equal(await w.op(), null);
  assert.deepEqual(w.subjects(), ["base", "m", "c2", "c3"]);

  w.g("checkout", "-q", "main");
  assert.throws(() => w.g("cherry-pick", `${c1}~1..${c3}`));
  assert.deepEqual([(await w.op()).kind, (await w.op()).after], ["cherry-pick", 2]);
  await stage(w, "f.txt", text({ 2: "two-m" }));
  const body = await w.refused(w.act("continue"), "OPERATION_EMPTY");
  assert.match(body.error, /c1/);
  assert.equal((await w.op()).commit.subject, "c1", "still at the same commit");
  await w.act("skip"); // nothing of it is left: no question
  assert.equal(await w.op(), null);
  assert.deepEqual(w.subjects(), ["base", "m", "c2", "c3"]);
  // Once more a commit that is there already: the button in the history says why it stopped, and the way out is there.
  await w.refused(git.gitCherryPick(w.root, "", w.g("rev-parse", "HEAD"), w.opts), "OPERATION_EMPTY");
  assert.equal((await w.op()).kind, "cherry-pick");
  await w.act("skip");
  assert.equal(await w.op(), null);
});

everywhere("(3) cherry-pick of a range: continue over all of it, abort back to the start", async (w) => {
  const { c1, c3, m } = twoBranches(w);
  w.g("checkout", "-q", "main");
  const start = () => { assert.throws(() => w.g("cherry-pick", `${c1}~1..${c3}`)); return w.op(); };
  const op = await start();
  assert.deepEqual({ ...op, state: "" }, { kind: "cherry-pick", state: "", step: null, total: null, after: 2, branch: null, onto: null, commit: { hash: c1.slice(0, 8), subject: "c1" }, pending: true, actions: ["continue", "skip", "abort"], away: null, conflicts: 1 });
  await w.refused(w.ask("continue", op), "OPERATION_CONFLICTS");
  await w.ask("abort", op);
  assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD"), w.g("status", "--porcelain")], [null, m, ""]);
  await start();
  await stage(w, "f.txt", text({ 2: "both" }));
  await w.act("continue");
  assert.equal(await w.op(), null);
  assert.deepEqual(w.subjects(), ["base", "m", "c1", "c2", "c3"]);
});

atHome("(3) a revert and a merge: continue and abort", async (w) => {
  const { c1, m } = twoBranches(w);
  w.commit("c4", { "f.txt": text({ 2: "two-later", 9: "nine-f" }) });
  const head = w.g("rev-parse", "HEAD");
  const revert = async () => { assert.throws(() => w.g("revert", "--no-edit", c1)); const op = await w.op(); assert.deepEqual([op.kind, op.actions, op.commit.hash], ["revert", ["continue", "skip", "abort"], c1.slice(0, 8)]); return op; };
  await w.ask("abort", await revert());
  assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD")], [null, head]);
  await w.ask("skip", await revert());
  assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD")], [null, head]);
  // Resolved to what is there anyway: nothing left to revert.
  await revert();
  await stage(w, "f.txt", text({ 2: "two-later", 9: "nine-f" }));
  await w.refused(w.act("continue"), "OPERATION_EMPTY");
  await w.act("skip");
  assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD")], [null, head]);
  await revert();
  await stage(w, "f.txt", text({ 9: "nine-f" }));
  await w.act("continue");
  assert.equal(await w.op(), null);
  assert.equal(w.g("rev-parse", "HEAD~1"), head);

  const before = w.commit("c5", { "f.txt": text({ 2: "two-own", 9: "nine-f" }) });
  const merge = async () => { assert.deepEqual(await git.gitMerge(w.root, "", "main", w.opts), { ok: true, conflicts: true }); const op = await w.op(); assert.deepEqual([op.kind, op.actions, op.after], ["merge", ["continue", "abort"], null]); return op; };
  await w.refused(w.ask("skip", await merge()), "OPERATION_ACTION");
  await w.act("abort");
  assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD")], [null, before]);
  await w.refused(w.ask("continue", await merge()), "OPERATION_CONFLICTS");
  await stage(w, "f.txt", text({ 2: "both", 9: "nine-f" }));
  await w.act("continue");
  assert.equal(await w.op(), null);
  assert.deepEqual(w.g("rev-parse", "HEAD^1", "HEAD^2").split("\n"), [before, m]);
});

atHome("(4) an interactive rebase stopped at edit: nothing to skip, staged changes go into the commit", async (w) => {
  const { c1 } = twoBranches(w);
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '1s/^pick/edit/'" }, async () => { w.g("rebase", "-q", "-i", `${c1}~1`); });
  const op = await w.op();
  assert.deepEqual([op.kind, op.step, op.total, op.commit.subject, op.pending, op.actions], ["rebase", 1, 3, "c1", false, ["continue", "abort"]]);
  await w.refused(w.ask("skip", op), "OPERATION_ACTION");
  w.put("g.txt", "more\n");
  const body = await w.refused(w.ask("continue", op), "OPERATION_UNSTAGED");
  assert.deepEqual(body.files, ["g.txt"]);
  await stage(w, "g.txt", "more\n");
  await w.ask("continue", op);
  assert.equal(await w.op(), null);
  assert.deepEqual(w.subjects(), ["base", "c1", "c2", "c3"]);
  assert.equal(w.g("show", "HEAD~2:g.txt"), "more");
  assert.equal(w.g("symbolic-ref", "--short", "HEAD"), "feat");
});

everywhere("(5) abort and skip ask before resolved work is lost, and only then", async (w) => {
  const { c3 } = twoBranches(w);
  const start = async () => { await git.gitRebase(w.root, "", "main", w.opts); return w.op(); };
  // Untouched: nothing is lost, no question.
  await w.ask("abort", await start());
  assert.deepEqual([w.g("rev-parse", "HEAD"), w.g("symbolic-ref", "--short", "HEAD")], [c3, "feat"]);
  // Resolved in the file, not staged yet: asked, and nothing has happened.
  const op = await start();
  w.put("f.txt", text({ 2: "both" }));
  const q = await w.refused(w.ask("abort", op), "OPERATION_LOSES");
  assert.deepEqual(q.loses, { markers: [], files: ["f.txt"], ignored: [], commits: [], moved: [], dropped: null, aside: false });
  assert.match(q.error, /f\.txt/);
  assert.deepEqual([w.read("f.txt"), (await w.op()).state], [text({ 2: "both" }), op.state]);
  // The answer to another question does not count: by now a second file is changed.
  await stage(w, "g.txt", "mine\n");
  const q2 = await w.refused(w.ask("abort", op, { confirm: q.confirm }), "OPERATION_LOSES");
  assert.deepEqual(q2.loses.files.sort(), ["f.txt", "g.txt"]);
  // A resolved commit of an EARLIER step exists only in the rebase: c1 resolved, then "edit" of c2 by a conflict of its own.
  await git.gitDiscard(w.root, "", "g.txt", w.opts);
  await stage(w, "f.txt", text({ 2: "both", 9: "nine-other" }));
  assert.deepEqual(await w.ask("continue", op), { ok: true, conflicts: true });
  const second = await w.op();
  assert.deepEqual([second.step, second.commit.subject], [2, "c2"]);
  assert.notEqual(second.state, op.state);
  const q3 = await w.refused(w.ask("abort", second), "OPERATION_LOSES");
  assert.deepEqual([q3.loses.files, q3.loses.commits.map((c) => c.subject)], [[], ["c1"]]);
  // Skip leaves the commit out of the branch: asked with its name.
  const q4 = await w.refused(w.ask("skip", second), "OPERATION_LOSES");
  assert.deepEqual([q4.loses.dropped.subject, q4.loses.commits], ["c2", []]);
  await w.ask("abort", second, { confirm: q3.confirm });
  assert.deepEqual([await w.op(), w.g("rev-parse", "feat"), w.g("symbolic-ref", "--short", "HEAD")], [null, c3, "feat"]);
});

atHome("(5) a merge: resolved work is asked about, what git keeps anyway is not", async (w) => {
  twoBranches(w);
  w.put("g.txt", "open work\n"); // changed before, not part of the merge: `merge --abort` keeps it
  await git.gitMerge(w.root, "", "main", w.opts);
  await w.act("abort");
  assert.equal(w.read("g.txt"), "open work\n");
  await git.gitMerge(w.root, "", "main", w.opts);
  await stage(w, "f.txt", text({ 2: "both" }));
  const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
  assert.deepEqual(q.loses.files, ["f.txt"]);
  await w.act("abort", { confirm: q.confirm });
  assert.deepEqual([await w.op(), w.read("g.txt")], [null, "open work\n"]);
});

atHome("(5) a cherry-picked range: the commits already made are named; one by hand stays", async (w) => {
  const { c1, c2, c3, m } = twoBranches(w);
  w.g("checkout", "-q", "main");
  const later = w.commit("later", { "h.txt": "other\n" }); // c3 will conflict
  assert.throws(() => w.g("cherry-pick", c2, c3));
  assert.equal((await w.op()).commit.subject, "c3", "c2 is applied already");
  const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
  assert.deepEqual([q.loses.files, q.loses.commits.map((c) => c.subject)], [[], ["c2"]]);
  await w.act("abort", { confirm: q.confirm });
  assert.equal(w.g("rev-parse", "HEAD"), later);
  // Committed by hand: git takes nothing back then, so there is nothing to ask.
  assert.throws(() => w.g("cherry-pick", c1, c3));
  await stage(w, "f.txt", text({ 2: "both" }));
  await git.gitCommit(w.root, "", "by hand", w.opts);
  assert.deepEqual([(await w.op()).kind, (await w.op()).pending], ["cherry-pick", false]);
  await w.act("abort");
  assert.deepEqual(w.subjects(`${m}..`), ["later", "by hand"]);
});

atHome("(11) commits only the rebase has: a new message, white space, a merge by hand", async (w) => {
  twoBranches(w);
  const names = async () => (await w.refused(w.act("abort"), "OPERATION_LOSES")).loses.commits.map((c) => c.subject);
  const edit = (n) => withEnvironment({ GIT_SEQUENCE_EDITOR: `sed -i.bak '${n}s/^pick/edit/'` }, async () => { w.g("rebase", "-q", "-i", "main~1"); });
  await edit(1);
  await w.act("abort"); // the commit stands as it was: nothing to name
  await edit(1);
  w.g("commit", "-q", "--amend", "-m", "c1 with a long explanation");
  assert.deepEqual(await names(), ["c1 with a long explanation"]);
  w.g("rebase", "--abort");
  // The same message, the file differs in white space only.
  await edit(1);
  await stage(w, "f.txt", text({ 2: "  two-f" }));
  w.g("commit", "-q", "--amend", "--no-edit");
  assert.deepEqual(await names(), ["c1"]);
  w.g("rebase", "--abort");
  // A merge by hand at the stop: how it was resolved stands nowhere else.
  await edit(1);
  assert.throws(() => w.g("merge", "main"));
  await stage(w, "f.txt", text({ 2: "both" }));
  w.g("commit", "-q", "-m", "merged by hand");
  assert.deepEqual(await names(), ["merged by hand"]);
  w.g("rebase", "--abort");
  // Onto another base, untouched: the old branch has every commit in the same form, only further up in the file.
  w.g("checkout", "-q", "-b", "far", "main~1"); w.commit("d1", { "f.txt": text({ 9: "nine-d" }) }); w.commit("d2", { "d.txt": "d\n" });
  w.g("checkout", "-q", "-b", "longer", "main~1"); w.commit("lines above", { "f.txt": `a\nb\nc\n${text()}` });
  w.g("checkout", "-q", "far");
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '2s/^pick/edit/'" }, async () => { w.g("rebase", "-q", "-i", "longer"); });
  assert.deepEqual(w.subjects(), ["base", "lines above", "d1", "d2"]);
  await w.act("abort");
  assert.equal(await w.op(), null);
});

atHome("(11) a rebase with merges: the resolved merge and the resolved commit of a side line", async (w) => {
  w.g("checkout", "-q", "-b", "side"); w.commit("s1", { "g.txt": "side\n", "f.txt": text({ 2: "two-s" }) });
  w.g("checkout", "-q", "main"); w.g("checkout", "-q", "-b", "feat"); w.commit("a1", { "f.txt": text({ 2: "two-a" }) });
  assert.throws(() => w.g("merge", "side"));
  w.commit("merged side", { "f.txt": text({ 2: "two-s-a" }) });
  w.commit("last", { "k.txt": "k\n" });
  w.g("checkout", "-q", "main"); w.commit("m", { "g.txt": "main\n", "k.txt": "main\n" });
  w.g("checkout", "-q", "feat"); w.g("branch", "-q", "-D", "side");
  assert.throws(() => w.g("rebase", "--rebase-merges", "main"));
  assert.equal((await w.op()).commit.subject, "s1");
  await stage(w, "g.txt", "both\n");
  await w.act("continue"); // stops at the merge: s1 is resolved and stands only under refs/rewritten until it is merged
  const names = async () => (await w.refused(w.act("abort"), "OPERATION_LOSES")).loses.commits.map((c) => c.subject);
  assert.match(w.g("log", "-1", "--format=%s"), /a1/);
  assert.deepEqual(await names(), ["s1"]);
  await stage(w, "f.txt", text({ 2: "resolved again" }));
  await w.act("continue");
  assert.equal((await w.op()).commit.subject, "last");
  assert.deepEqual((await names()).sort(), ["merged side", "s1"]);
  // Quitting deletes the side lines as well.
  w.g("checkout", "-q", "-f", "main");
  const q = await w.refused(w.act("quit"), "OPERATION_LOSES");
  assert.deepEqual(q.loses.commits.map((c) => c.subject).sort(), ["merged side", "s1"]);
  await w.act("quit", { confirm: q.confirm });
  assert.equal(await w.op(), null);
});

atHome("(12) work that stands only in the index, and files staged and changed again", async (w) => {
  twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  const conflict = w.read("f.txt");
  await stage(w, "f.txt", text({ 2: "resolved" }));
  w.put("f.txt", conflict); // the file is back, the resolution stands in the index
  const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
  assert.deepEqual(q.loses.files, ["f.txt"]);
  await w.act("abort", { confirm: q.confirm });

  for (const [kind, ...args] of [["merge", "main"], ["cherry-pick", "main"]]) {
    assert.throws(() => w.g(kind, ...args));
    await stage(w, "f.txt", text({ 2: "resolved" }));
    w.put("f.txt", text({ 2: "resolved, then better" }));
    for (const action of kind === "merge" ? ["abort"] : ["abort", "skip"]) assert.deepEqual((await w.refused(w.act(action), "OPERATION_UNSTAGED")).files, ["f.txt"]);
    // One way out: unstaged, git keeps the file.
    await git.gitUnstage(w.root, "", ["f.txt"], w.opts);
    await w.act("abort");
    assert.deepEqual([await w.op(), w.read("f.txt")], [null, text({ 2: "resolved, then better" })], kind);
    w.g("checkout", "--", "f.txt");
    // The other: staged again, asked about, gone.
    assert.throws(() => w.g(kind, ...args));
    await stage(w, "f.txt", text({ 2: "resolved" }));
    const { confirm, loses } = await w.refused(w.act("abort"), "OPERATION_LOSES");
    assert.deepEqual(loses.files, ["f.txt"]);
    await w.act("abort", { confirm });
    assert.deepEqual([await w.op(), w.g("status", "--porcelain")], [null, ""]);
  }
  // Only the time stamp of a merged file has changed: git alone would refuse (`git diff` before it brings the index up to date).
  w.g("checkout", "-q", "main"); w.commit("n", { "n.txt": "n\n" }); w.g("checkout", "-q", "feat");
  await git.gitMerge(w.root, "", "main", w.opts);
  const op = await w.op();
  fs.utimesSync(path.join(w.root, "n.txt"), new Date(1e12), new Date(1e12));
  await w.ask("abort", op);
  assert.equal(await w.op(), null);
});

everywhere("(15) files that hold markers on purpose: asked once, and the yes goes through", async (w) => {
  const example = "<<<<<<< ours\none\n=======\ntwo\n>>>>>>> theirs\n";
  w.commit("guide", { "guide.md": `top\n${text()}end\n` });
  w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "guide.md": `top\n${text()}end\n${example}`, "f.txt": text({ 2: "two-f" }) });
  w.g("checkout", "-q", "main"); w.commit("m", { "guide.md": `${example}top\n${text()}end\n`, "f.txt": text({ 2: "two-m" }) });
  w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("merge", "main"));
  await stage(w, "f.txt", text({ 2: "both" }));
  const q = await w.refused(w.act("continue"), "OPERATION_MARKERS");
  assert.deepEqual([q.loses.markers, q.action], [["guide.md"], "continue"]);
  await w.refused(w.act("continue", { confirm: "no" }), "OPERATION_MARKERS");
  await w.act("continue", { confirm: q.confirm });
  assert.equal(await w.op(), null);
  assert.equal(w.g("show", "HEAD:guide.md").split("<<<<<<<").length, 3);
  w.commit("later", { "g.txt": "later\n" });
  // Written at an "edit" stop: staged by hand and committed, and staging everything.
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '1s/^pick/edit/'" }, async () => { w.g("rebase", "-q", "-i", "HEAD~1"); });
  for (const [all, name] of [[false, "one.md"], [true, "f.txt"]]) {
    w.put(name, `${text()}${example}`);
    if (!all) await git.gitStage(w.root, "", [name], w.opts);
    const commit = (confirm) => git.gitCommit(w.root, "", `with ${name}`, { ...w.opts, all, confirm });
    const c = await w.refused(commit(), "OPERATION_MARKERS");
    assert.deepEqual([c.files, c.action], [[name], "commit"]);
    await commit(c.confirm);
    assert.equal(w.g("log", "-1", "--format=%s"), `with ${name}`);
  }
  await w.act("continue");
  assert.equal(await w.op(), null);
}, ["backend", "container"]);

atHome("(15) markers and a loss are one question; a name with a line break; the cost does not grow with the repo", async (w) => {
  const example = "<<<<<<< ours\none\n=======\ntwo\n>>>>>>> theirs\n";
  w.commit("old", { ".env": "old\n", "f.txt": text() });
  w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "f.txt": text({ 2: "two-f" }) }); w.commit("c2", { ".env": "newer\n" });
  w.g("checkout", "-q", "main"); w.g("rm", "-q", ".env"); w.commit("m", { ".gitignore": ".env\n", "f.txt": text({ 2: "two-m" }) });
  w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("rebase", "main"));
  w.put(".env", "secret\n");
  await git.gitStage(w.root, "", "all", w.opts);
  const both = await w.refused(w.act("continue"), "OPERATION_MARKERS");
  assert.deepEqual([both.loses.markers, both.loses.ignored], [["f.txt"], [".env"]]);
  await w.act("continue", { confirm: both.confirm });
  w.g("rebase", "--abort");
  // A guide with a line break in its name is not taken for a file named like its end; many of them cost no call each.
  w.commit("many", { "two\nlines.md": example, "lines.md": "a\n", ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}.md`, example])) });
  w.put("lines.md", "Title\n=======\n");
  await git.gitCommit(w.root, "", "a heading", { ...w.opts, all: true });
  for (let i = 0; i < 30; i++) w.put(`d${i}.md`, example + example);
  w.put("two\nlines.md", example + example);
  const calls = [];
  const raw = async (root, args) => { calls.push(args); return realGit(root, args, w.o.env); };
  const found = await leftoverMarkers({ root: w.root, raw: (root, args) => raw(root, args).catch((e) => String(e.stdout ?? "")) });
  assert.equal(found.length, 31);
  assert.ok(found.includes("two\nlines.md"));
  assert.equal(calls.filter((a) => a.includes("grep")).length, 2, "the files now, and HEAD");
});

// feat: c1 (line 2) and c3 (h.txt) conflict with main, c2 (line 9) does not. Stopped at c3, c1 resolved.
async function stoppedAtTheThird(w, ...how) {
  const made = twoBranches(w);
  w.g("checkout", "-q", "main"); w.commit("m2", { "h.txt": "main\n" }); w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("rebase", ...how, "main"));
  await stage(w, "f.txt", text({ 2: "both" }));
  assert.equal((await w.act("continue")).conflicts, true);
  return made;
}

everywhere("(18) quit names the finished commits that no branch has, of both rebase backends", async (w) => {
  for (const how of ["--merge", "--apply"]) {
    if (how === "--merge") await stoppedAtTheThird(w, how);
    else {
      w.g("checkout", "-q", "-f", "feat");
      assert.throws(() => w.g("rebase", how, "main"));
      await stage(w, "f.txt", text({ 2: "both" }));
      await w.act("continue");
    }
    w.g("checkout", "-q", "-f", "feat");
    w.g("reflog", "expire", "--expire=now", "--all"); // git's list of new commits is enough
    const q = await w.refused(w.act("quit"), "OPERATION_LOSES");
    assert.deepEqual(q.loses.commits.map((c) => c.subject), ["c1"], `${how}: c2 is on feat in the same form`);
    await w.act("quit", { confirm: q.confirm });
    assert.equal(await w.op(), null);
  }
}, ["backend", "container"]);

atHome("(18) quit: a commit by hand on the place HEAD was left from, and the rebase of a detached HEAD", async (w) => {
  await stoppedAtTheThird(w);
  await stage(w, "h.txt", "both\n");
  w.g("commit", "-q", "-m", "by hand");
  w.g("branch", "keep", "HEAD~2"); // c1 as resolved is on a branch
  w.g("checkout", "-q", "-f", "feat");
  const q = await w.refused(w.act("quit"), "OPERATION_LOSES");
  assert.deepEqual(q.loses.commits.map((c) => c.subject), ["by hand"]);
  await w.act("quit", { confirm: q.confirm });
  // No branch holds what is rebased here; its new form, the same commit, is not named a second time.
  w.g("checkout", "-q", "--detach", "main~1"); w.commit("own 1", { "one.txt": "1\n" }); w.commit("own 2", { "h.txt": "own\n" });
  assert.throws(() => w.g("rebase", "main"));
  w.g("checkout", "-q", "-f", "main");
  const d = await w.refused(w.act("quit"), "OPERATION_LOSES");
  assert.deepEqual(d.loses.commits.map((c) => [c.hash, c.subject]), ["own 2", "own 1"].map((s) => [w.g("log", "--format=%h", "--abbrev=8", "-1", `--grep=^${s}$`, "ORIG_HEAD"), s]));
});

atHome("(18) quit: a side line whose commits the branch still has asks nothing", async (w) => {
  w.g("checkout", "-q", "-b", "side"); w.commit("s1", { "s.txt": "s\n" });
  w.g("checkout", "-q", "main"); w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "f.txt": text({ 2: "two-f" }) });
  w.g("merge", "-q", "--no-edit", "side"); w.g("branch", "-q", "-D", "side");
  w.g("checkout", "-q", "main"); w.commit("m", { "f.txt": text({ 2: "two-m" }) }); w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("rebase", "--rebase-merges", "main"));
  assert.match(w.g("for-each-ref", "refs/rewritten"), /side/);
  w.g("checkout", "-q", "-f", "feat");
  await w.act("quit");
  assert.equal(await w.op(), null);
});

everywhere("(19) going on asks about an ignored file only if a commit still to come writes it", async (w) => {
  w.commit("tracked", { ".env": "old\n", "f.txt": text(), "a1": "0\n", "a2": "0\n", "a3": "0\n" });
  w.g("checkout", "-q", "-b", "feat");
  for (const i of [1, 2]) w.commit(`c${i}`, { [`a${i}`]: "feat\n" });
  w.commit("c3", { "a3": "feat\n", ".env": "newer\n" }); w.commit("c4", { "k.txt": "k\n" });
  w.g("checkout", "-q", "main"); w.g("rm", "-q", ".env"); w.commit("m", { ".gitignore": ".env\n", "a1": "main\n", "a2": "main\n", "a3": "main\n" });
  const resolve = (i) => stage(w, `a${i}`, "both\n");
  for (const how of ["--merge", "--apply"]) {
    w.g("checkout", "-q", "-B", "work", "feat~2"); // c1 and c2: .env is not theirs
    assert.throws(() => w.g("rebase", how, "main"));
    w.put(".env", "secret\n");
    await resolve(1);
    await w.act("continue");
    const skip = await w.refused(w.act("skip"), "OPERATION_LOSES");
    assert.deepEqual([skip.loses.dropped.subject, skip.loses.ignored], ["c2", []], how);
    await resolve(2);
    await w.act("continue");
    assert.deepEqual([await w.op(), w.read(".env")], [null, "secret\n"], how);
    fs.rmSync(path.join(w.root, ".env"));
    w.g("checkout", "-q", "-B", "work", "feat"); // c3 writes it
    assert.throws(() => w.g("rebase", how, "main"));
    w.put(".env", "secret\n");
    await resolve(1);
    assert.deepEqual((await w.refused(w.act("continue"), "OPERATION_LOSES")).loses.ignored, [".env"], how);
    assert.deepEqual((await w.refused(w.act("skip"), "OPERATION_LOSES")).loses.ignored, [".env"], how);
    const back = await w.refused(w.act("abort"), "OPERATION_LOSES");
    assert.deepEqual(back.loses.ignored, [".env"], "the abort writes all the old branch has");
    await w.act("abort", { confirm: back.confirm });
    // Written by a step that is over (skipped here): nothing comes any more.
    w.g("checkout", "-q", "-B", "work", "feat~4"); w.commit("c0", { ".env": "newer\n" }); w.commit("then", { "a1": "feat\n" });
    assert.throws(() => w.g("rebase", how, "main"));
    await w.act("skip", { confirm: (await w.refused(w.act("skip"), "OPERATION_LOSES")).confirm });
    assert.equal((await w.op()).commit.subject, "then");
    w.put(".env", "secret\n");
    await resolve(1);
    await w.act("continue");
    assert.deepEqual([await w.op(), w.read(".env")], [null, "secret\n"], how);
    fs.rmSync(path.join(w.root, ".env"));
  }
}, ["backend", "container"]);

atHome("(19) the rest of a cherry-pick and of a revert, and a rebase with merges", async (w) => {
  const base = w.g("rev-parse", "HEAD");
  w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "f.txt": text({ 2: "two-f" }) }); w.commit("c2", { ".env": "theirs\n" });
  w.g("checkout", "-q", "main"); w.commit("m", { ".gitignore": ".env\n", "f.txt": text({ 2: "two-m" }) });
  assert.throws(() => w.g("cherry-pick", "feat~1", "feat"));
  w.put(".env", "secret\n");
  await stage(w, "f.txt", text({ 2: "both" }));
  for (const action of ["continue", "skip"]) assert.deepEqual((await w.refused(w.act(action), "OPERATION_LOSES")).loses.ignored, [".env"], action);
  fs.rmSync(path.join(w.root, ".env"));
  await w.act("continue");
  // Reverting a deletion writes the file, reverting an addition does not.
  w.g("rm", "-q", ".env"); w.commit("gone", { "g.txt": "gone\n" }); w.commit("later", { "g.txt": "later\n" }); w.commit("latest", { "g.txt": "latest\n" });
  const added = w.g("log", "--format=%H", "--diff-filter=A", "--", ".env"), gone = w.g("rev-parse", "HEAD~2");
  for (const [last, ignored] of [[added, []], [gone, [".env"]]]) {
    assert.throws(() => w.g("revert", "--no-edit", "HEAD~1", last));
    w.put(".env", "secret\n");
    await stage(w, "g.txt", "both\n");
    assert.deepEqual((await w.op()).after, 1);
    const loses = await w.act("continue").then(() => ({ ignored: [] }), (e) => e.refusal?.body.loses ?? { ignored: [] });
    assert.deepEqual(loses.ignored, ignored);
    assert.equal(w.read(".env"), "secret\n");
    w.g("reset", "-q", "--hard"); w.g("revert", "--quit"); fs.rmSync(path.join(w.root, ".env"));
  }
  // Skipping puts back what the stopped commit deleted; git refuses if something untracked stands there.
  w.g("checkout", "-q", "-B", "onto", base); w.commit("o", { "f.txt": text({ 2: "two-o" }) });
  w.g("checkout", "-q", "-B", "work", base); w.g("rm", "-q", "g.txt"); w.commit("deletes", { "f.txt": text({ 2: "two-w" }) });
  assert.throws(() => w.g("rebase", "onto"));
  w.put("g.txt", "mine\n");
  assert.deepEqual((await w.refused(w.act("skip"), "OPERATION_IN_THE_WAY")).files, ["g.txt"]);
  fs.rmSync(path.join(w.root, "g.txt"));
  await w.act("abort");
  // Which files a merge step writes is not known: everything the old branch has is asked about.
  w.g("checkout", "-q", "-B", "side", base); w.commit("s1", { ".env": "side\n" });
  w.g("checkout", "-q", "-B", "work", base); w.commit("w1", { "f.txt": text({ 2: "two-w" }) }); w.g("merge", "-q", "--no-edit", "side");
  assert.throws(() => w.g("rebase", "--rebase-merges", "main"));
  w.put(".env", "secret\n");
  await stage(w, "f.txt", text({ 2: "again" }));
  assert.deepEqual((await w.refused(w.act("continue"), "OPERATION_LOSES")).loses.ignored, [".env"]);
});

atHome("(20) changes put aside: quit says that they go to the stash; which branch is checked out belongs to the stop", async (w) => {
  twoBranches(w);
  for (const how of ["--merge", "--apply"]) {
    w.put("g.txt", "open work\n");
    assert.throws(() => w.g("rebase", how, "--autostash", "main"));
    w.g("checkout", "-q", "-f", "feat");
    const q = await w.refused(w.act("quit"), "OPERATION_LOSES");
    assert.deepEqual([q.loses.aside, q.loses.commits], [true, []]);
    assert.match(q.error, /Stash/);
    await w.act("quit", { confirm: q.confirm });
    assert.match(w.g("stash", "list"), /autostash/);
    assert.equal(w.g("show", "stash@{0}:g.txt"), "open work");
    w.g("stash", "drop", "-q");
  }
  // At an "edit" stop nothing else tells the stops apart.
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '1s/^pick/edit/'" }, async () => { w.g("rebase", "-q", "-i", "main~1"); });
  const seen = [await w.op()];
  for (const branch of ["feat", "main"]) { w.g("checkout", "-q", branch); seen.push(await w.op()); }
  assert.deepEqual(seen.map((o) => [o.away, o.pending]), [[null, false], ["feat", false], ["main", false]]);
  assert.equal(new Set(seen.map((o) => o.state)).size, 3);
  await w.refused(w.ask("quit", seen[1]), "OPERATION_CHANGED");
  await w.ask("quit", seen[2]);
  assert.equal(await w.op(), null);
});

everywhere("(13) an ignored file one of the sides still tracks is asked about before git overwrites it", async (w) => {
  w.commit("tracked", { ".env": "old\n", "f.txt": text() });
  w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "f.txt": text({ 2: "two-f" }) });
  w.g("checkout", "-q", "main"); w.g("rm", "-q", ".env"); w.commit("m", { ".gitignore": ".env\n", "f.txt": text({ 2: "two-m" }) });
  w.g("checkout", "-q", "feat");
  for (const kind of ["merge", "rebase", "cherry-pick"]) {
    assert.throws(() => w.g(kind, "main"));
    w.put(".env", "secret\n");
    const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
    assert.deepEqual([q.loses.ignored, q.loses.files], [[".env"], []], kind);
    assert.equal(w.read(".env"), "secret\n");
    await w.act("abort", { confirm: q.confirm });
    assert.deepEqual([await w.op(), w.read(".env")], [null, "old\n"]);
  }
}, ["backend", "container"]);

atHome("(13) untracked files in the way are refused by name; an ignored file where a folder comes; going on with a rebase", async (w) => {
  twoBranches(w); // c3 brings h.txt
  w.g("checkout", "-q", "main"); w.g("rm", "-q", "g.txt"); w.commit("m2", { ".gitignore": "h.txt\nfolder\n" }); w.g("checkout", "-q", "feat");
  fs.mkdirSync(path.join(w.root, "folder")); w.commit("c4", { "folder/x.txt": "x\n" });
  assert.throws(() => w.g("merge", "main"));
  w.put("g.txt", "mine\n");
  assert.deepEqual((await w.refused(w.act("abort"), "OPERATION_IN_THE_WAY")).files, ["g.txt"]);
  fs.rmSync(path.join(w.root, "g.txt"));
  await w.act("abort");
  await git.gitRebase(w.root, "", "main", w.opts);
  w.put("folder", "a file of mine\n"); w.put("h.txt", "mine\n");
  assert.deepEqual((await w.refused(w.act("abort"), "OPERATION_LOSES")).loses.ignored.sort(), ["folder", "h.txt"]);
  await stage(w, "f.txt", text({ 2: "both" }));
  const q = await w.refused(w.act("continue"), "OPERATION_LOSES");
  assert.deepEqual([q.loses.ignored.sort(), q.loses.files, w.read("h.txt")], [["folder", "h.txt"], [], "mine\n"]);
  await w.act("continue", { confirm: q.confirm });
  assert.equal(await w.op(), null);
});

atHome("(14) a submodule in conflict: untouched it is not named, at another commit it is", async (w) => {
  const sub = path.join(w.o.location, "sub"), inside = path.join(w.root, "sub");
  fs.mkdirSync(sub);
  const s = (dir, ...args) => realGit(dir, args, w.o.env).trim();
  const change = (dir, t) => { fs.writeFileSync(path.join(dir, "s.txt"), t); s(dir, "add", "-A"); s(dir, "commit", "-q", "-m", t); };
  s(sub, "init", "-q", "-b", "main"); change(sub, "one");
  w.g("-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "sub"); w.g("commit", "-q", "-m", "sub");
  const start = s(inside, "rev-parse", "HEAD");
  w.g("checkout", "-q", "-b", "feat"); change(inside, "feat"); w.commit("c1", {});
  s(inside, "checkout", "-q", start); w.g("checkout", "-q", "main"); change(inside, "main"); w.commit("m", {});
  w.g("checkout", "-q", "feat"); w.g("submodule", "update", "-q");
  assert.throws(() => w.g("merge", "main"));
  assert.equal((await w.op()).conflicts, 1);
  await w.act("abort");
  assert.throws(() => w.g("merge", "main"));
  change(inside, "a new one");
  assert.deepEqual((await w.refused(w.act("abort"), "OPERATION_LOSES")).loses.files, ["sub"]);
});

everywhere("(15) conflict markers left in a file are not committed", async (w) => {
  twoBranches(w);
  const before = w.g("rev-parse", "feat");
  const commit = (all, confirm) => git.gitCommit(w.root, "", "by hand", { ...w.opts, all, confirm });
  await git.gitRebase(w.root, "", "main", w.opts);
  assert.deepEqual((await w.refused(commit(true), "OPERATION_MARKERS")).files, ["f.txt"]);
  assert.equal((await w.op()).conflicts, 1, "nothing was staged");
  await git.gitStage(w.root, "", "all", w.opts);
  assert.deepEqual((await w.refused(w.act("continue"), "OPERATION_MARKERS")).loses.markers, ["f.txt"]);
  await w.refused(commit(false), "OPERATION_MARKERS");
  await w.act("abort"); // untouched: no question
  assert.equal(w.g("rev-parse", "HEAD"), before);
  // Resolved in the editor, not staged: "Commit" takes it.
  await git.gitRebase(w.root, "", "main", w.opts);
  w.put("f.txt", text({ 2: "both" }));
  await commit(true);
  assert.match(w.g("show", "HEAD:f.txt"), /both/);
  w.g("rebase", "--abort");
}, ["backend", "container"]);

atHome("(15) lines that only look like markers, or belong to the text", async (w) => {
  const marks = "<<<<<<< ours\none\n=======\ntwo\n>>>>>>> theirs\n";
  const doc = (top, end) => `${top}\n${text()}${end}`;
  w.commit("doc", { "doc.md": doc("start", "") });
  w.g("checkout", "-q", "-b", "feat"); w.commit("c1", { "doc.md": doc("feat", ""), "f.txt": text({ 2: "two-f" }) });
  w.g("checkout", "-q", "main"); w.commit("m", { "doc.md": doc("main", `Heading\n=======\n${marks}`), "f.txt": text({ 2: "two-m" }) });
  w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("merge", "main"));
  await stage(w, "f.txt", text({ 2: "both" }));
  await stage(w, "doc.md", doc("both", `Heading\n=======\n${marks}`));
  await w.act("continue");
  assert.equal(await w.op(), null);
  // No operation: a changed file with markers of its own is asked about by "Commit" for everything, staged by hand it is meant.
  w.put("g.txt", `g\n${marks}`);
  await w.refused(git.gitCommit(w.root, "", "all", { ...w.opts, all: true }), "OPERATION_MARKERS");
  await git.gitStage(w.root, "", ["g.txt"], w.opts);
  await git.gitCommit(w.root, "", "meant", w.opts);
  w.put("f.txt", `Title\n=======\n${text()}`);
  await git.gitCommit(w.root, "", "a heading", { ...w.opts, all: true });
  // What a failed `stash pop` leaves is no operation, but the markers are there.
  w.put("f.txt", "stashed\n"); w.g("stash", "-q"); w.commit("other", { "f.txt": "other\n" });
  assert.throws(() => w.g("stash", "pop"));
  assert.deepEqual((await w.refused(git.gitCommit(w.root, "", "all", { ...w.opts, all: true }), "OPERATION_MARKERS")).files, ["f.txt"]);
});

atHome("(16) a conflict in a fixup or a squash: pending, with skip, and untouched no file is named", async (w) => {
  w.g("checkout", "-q", "-b", "feat");
  w.commit("A", { "a.txt": "a\n" }); w.commit("B", { "f.txt": text({ 9: "nine-f" }) }); w.commit("C", { "k.txt": "k\n" });
  w.g("checkout", "-q", "main"); w.commit("m", { "f.txt": text({ 9: "nine-m" }) }); w.g("checkout", "-q", "feat");
  for (const word of ["fixup", "squash"]) {
    await withEnvironment({ GIT_SEQUENCE_EDITOR: `sed -i.bak '2,3s/^pick/${word}/'` }, async () => { assert.throws(() => w.g("rebase", "-q", "-i", "main")); });
    const op = await w.op();
    assert.deepEqual([op.pending, op.actions, op.commit.subject, op.conflicts], [true, ["continue", "skip", "abort"], "B", 1], word);
    await w.ask("abort", op);
    assert.equal(await w.op(), null);
  }
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '2,3s/^pick/fixup/'" }, async () => { assert.throws(() => w.g("rebase", "-q", "-i", "main")); });
  const q = await w.refused(w.act("skip"), "OPERATION_LOSES");
  assert.deepEqual([q.loses.dropped.subject, q.loses.files], ["B", []]);
  await w.act("skip", { confirm: q.confirm });
  assert.deepEqual([await w.op(), w.subjects(), w.read("k.txt"), w.read("f.txt")], [null, ["base", "m", "A"], "k\n", text({ 9: "nine-m" })]);
});

atHome("(16) a merge step of a rebase with merges: its subject, and resolved to the own side git would leave it out", async (w) => {
  w.g("checkout", "-q", "-b", "side"); w.commit("s1", { "f.txt": text({ 2: "two-s" }) });
  w.g("checkout", "-q", "main"); w.g("checkout", "-q", "-b", "feat"); w.commit("a1", { "f.txt": text({ 2: "two-a" }) });
  assert.throws(() => w.g("merge", "side"));
  w.commit("merged side # with a sign", { "f.txt": text({ 2: "two-s-a" }) });
  w.g("checkout", "-q", "main"); w.commit("m", { "g.txt": "m\n" }); w.g("checkout", "-q", "feat");
  assert.throws(() => w.g("rebase", "--rebase-merges", "main"));
  assert.equal((await w.op()).commit.subject, "merged side # with a sign");
  await stage(w, "f.txt", text({ 2: "two-a" }));
  const { error } = await w.refused(w.act("continue"), "OPERATION_LOSES");
  assert.match(error, /Merge [0-9a-f]{8} merged side # with a sign fällt/);
  await stage(w, "f.txt", text({ 2: "two-s-a" }));
  await w.act("continue");
  assert.equal(await w.op(), null);
  assert.equal(w.g("rev-list", "--count", "--merges", "HEAD"), "1");
});

everywhere("(6) the state of the repo decides: another operation, a step further, none, two clicks at once", async (w) => {
  const { c1 } = twoBranches(w);
  const none = { kind: "rebase", state: "x" };
  await w.refused(w.ask("abort", none), "OPERATION_NONE");
  for (const bad of [{ action: "edit-todo", kind: "rebase", state: "x" }, { action: "abort", kind: "bisect", state: "x" }, { action: "abort", kind: "rebase" }, {}]) {
    await assert.rejects(git.gitOperation(w.root, "", bad, w.opts), (e) => e.refusal.status === 400, JSON.stringify(bad));
  }
  // c1 and c2 both conflict with this main.
  w.g("checkout", "-q", "main"); w.commit("m2", { "f.txt": text({ 2: "two-m", 9: "nine-m" }) }); w.g("checkout", "-q", "feat");
  await git.gitRebase(w.root, "", "main", w.opts);
  const op = await w.op();
  await w.refused(w.ask("abort", { kind: "cherry-pick", state: op.state }), "OPERATION_CHANGED");
  const { confirm } = await w.refused(w.ask("skip", op), "OPERATION_LOSES");
  // Two clicks at once: one step, not two.
  const both = await Promise.allSettled([w.ask("skip", op, { confirm }), w.ask("skip", op, { confirm })]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(both.find((r) => r.status === "rejected").reason.refusal.body.code, "OPERATION_BUSY");
  const second = await w.op();
  assert.deepEqual([second.step, second.commit.subject], [2, "c2"]);
  // And one more from a view that still shows the first step.
  await w.refused(w.ask("skip", op, { confirm }), "OPERATION_CHANGED");
  await w.refused(w.ask("abort", op), "OPERATION_CHANGED");
  assert.equal((await w.op()).state, second.state);
  // Meanwhile somebody ended it and started something else.
  w.g("rebase", "--abort");
  await w.refused(w.ask("continue", second), "OPERATION_NONE");
  w.g("checkout", "-q", "main");
  assert.throws(() => w.g("cherry-pick", c1));
  const e = await w.refused(w.ask("abort", second), "OPERATION_CHANGED");
  assert.match(e.error, /Cherry-Pick/);
  assert.equal((await w.op()).kind, "cherry-pick");
});

atHome("(6) a cherry-pick by hand inside a stopped rebase is the open one; afterwards the rebase is", async (w) => {
  const { c1, c3 } = twoBranches(w);
  await withEnvironment({ GIT_SEQUENCE_EDITOR: "sed -i.bak '1s/^pick/edit/'" }, async () => { w.g("rebase", "-q", "-i", "main~1"); });
  const outer = await w.op();
  assert.equal(outer.kind, "rebase");
  assert.throws(() => w.g("cherry-pick", "main"));
  const inner = await w.op();
  assert.equal(inner.kind, "cherry-pick");
  await w.refused(w.ask("abort", outer), "OPERATION_CHANGED");
  await w.ask("abort", inner);
  assert.equal((await w.op()).state, outer.state);
  await w.ask("abort", outer);
  assert.equal(w.g("rev-parse", "HEAD"), c3);
  assert.ok(c1);
});

everywhere("(7) no editor opens; the text of a hook and of the signing program arrives", async (w) => {
  const { c1 } = twoBranches(w);
  const failing = path.join(w.o.location, "editor");
  fs.writeFileSync(failing, "#!/bin/sh\necho 'the editor ran' >&2\nexit 1\n", { mode: 0o755 });
  w.g("config", "core.editor", failing); w.g("config", "sequence.editor", failing);
  const hooks = path.join(w.o.location, "hooks");
  fs.mkdirSync(hooks);
  w.g("config", "core.hooksPath", hooks);
  await withEnvironment({ GIT_EDITOR: failing }, async () => {
    await git.gitRebase(w.root, "", "main", w.opts);
    await stage(w, "f.txt", text({ 2: "both" }));
    await w.act("continue");
    assert.deepEqual(w.subjects(), ["base", "m", "c1", "c2", "c3"]);
    w.g("checkout", "-q", "main");
    assert.throws(() => w.g("cherry-pick", c1));
    await stage(w, "f.txt", text({ 2: "again" }));
    // A hook that refuses.
    fs.writeFileSync(path.join(hooks, "commit-msg"), "#!/bin/sh\necho 'message without a ticket' >&2\nexit 1\n", { mode: 0o755 });
    await assert.rejects(w.act("continue"), /message without a ticket/);
    assert.equal((await w.op()).commit.subject, "c1", "still open, nothing lost");
    fs.rmSync(path.join(hooks, "commit-msg"));
    // A signing program that fails.
    const gpg = path.join(w.o.location, "gpg");
    fs.writeFileSync(gpg, "#!/bin/sh\necho 'no secret key' >&2\nexit 2\n", { mode: 0o755 });
    w.g("config", "gpg.program", gpg); w.g("config", "commit.gpgsign", "true");
    await assert.rejects(w.act("continue"), /no secret key/);
    w.g("config", "--unset", "commit.gpgsign");
    await w.act("continue");
    assert.deepEqual([await w.op(), w.read("f.txt")], [null, text({ 2: "again" })]);
  });
});

atHome("(8) no branch switch out of an open operation", async (w) => {
  const { c3 } = twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  await stage(w, "f.txt", text({ 2: "both" }));
  await git.gitCommit(w.root, "", "resolved", w.opts);
  const head = w.g("rev-parse", "HEAD");
  assert.match((await w.refused(git.gitCheckout(w.root, "", "main", w.opts), "OPERATION_OPEN")).error, /keinem Branch/);
  await w.refused(git.gitCheckout(w.root, "", "new", { ...w.opts, create: true }), "OPERATION_OPEN");
  assert.equal(w.g("rev-parse", "HEAD"), head);
  const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
  await w.act("abort", { confirm: q.confirm });
  assert.deepEqual([w.g("rev-parse", "feat"), await w.op()], [c3, null]);
  // The reason fits the operation.
  await git.gitMerge(w.root, "", "main", w.opts);
  assert.match((await w.refused(git.gitCheckout(w.root, "", "main", w.opts), "OPERATION_OPEN")).error, /vergäße sonst, dass es ein Merge ist/);
  await w.act("abort");
  assert.throws(() => w.g("cherry-pick", "main"));
  assert.match((await w.refused(git.gitCheckout(w.root, "", "main", w.opts), "OPERATION_OPEN")).error, /bei welchem Commit/);
  await w.act("abort");
  assert.equal((await git.gitCheckout(w.root, "", "main", w.opts)).ok, true);
});

everywhere("(10) a branch checked out while the rebase was open: only quit, and nothing that came since is thrown back", async (w) => {
  const { c3 } = twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  const op = await w.op();
  w.g("checkout", "-q", "-f", "feat");
  const work = w.commit("work of days", { "new.txt": "new\n" });
  const away = await w.op();
  assert.deepEqual([away.away, away.actions, away.branch, away.pending], ["feat", ["quit"], "feat", false]);
  await w.refused(w.ask("abort", op), "OPERATION_CHANGED");
  for (const action of ["abort", "continue", "skip"]) assert.match((await w.refused(w.ask(action, away), "OPERATION_CHANGED")).error, /--quit/, action);
  await w.refused(git.gitMergeAbort(w.root, "", w.opts), "OPERATION_CHANGED");
  assert.equal(w.g("rev-parse", "feat"), work);
  // The switch is free: HEAD is on a branch already.
  assert.equal((await git.gitCheckout(w.root, "", "main", w.opts)).ok, true);
  assert.equal((await w.op()).away, "main");
  w.put("g.txt", "open work\n");
  await w.act("quit");
  assert.deepEqual([await w.op(), w.g("rev-parse", "feat"), w.g("symbolic-ref", "--short", "HEAD"), w.read("g.txt")], [null, work, "main", "open work\n"]);
  assert.notEqual(work, c3);
});

atHome("(10) the branch moved while HEAD stayed in the rebase: the abort names what it takes back", async (w) => {
  const { c3 } = twoBranches(w);
  await git.gitRebase(w.root, "", "main", w.opts);
  const later = w.g("commit-tree", "feat^{tree}", "-p", "feat", "-m", "came later");
  w.g("update-ref", "refs/heads/feat", later);
  const q = await w.refused(w.act("abort"), "OPERATION_LOSES");
  assert.deepEqual([q.loses.moved.map((c) => c.subject), q.loses.commits], [["came later"], []]);
  assert.match(q.error, /came later/);
  // A commit of the rebase that only its own branch carries is not safe there; on another branch it is.
  w.g("update-ref", "refs/heads/feat", c3);
  await stage(w, "f.txt", text({ 2: "both", 9: "nine-other" }));
  await w.act("continue");
  const resolved = w.g("rev-parse", "HEAD");
  const commits = async () => (await w.refused(w.act("abort"), "OPERATION_LOSES")).loses.commits.map((c) => c.subject);
  assert.deepEqual(await commits(), ["c1"]);
  w.g("update-ref", "refs/heads/feat", resolved);
  assert.deepEqual(await commits(), ["c1"]);
  w.g("update-ref", "refs/heads/feat", c3);
  w.g("branch", "keep", resolved);
  await w.act("abort");
  assert.deepEqual([w.g("rev-parse", "feat"), w.g("rev-parse", "keep")], [c3, resolved]);
});

everywhere("(9) the old way of the apps ends each of the four, and says so when nothing is open", async (w) => {
  const { c1, c3 } = twoBranches(w);
  const tries = { merge: ["merge", "main"], rebase: ["rebase", "main"], "cherry-pick": ["cherry-pick", "main"] };
  for (const [kind, args] of Object.entries(tries)) {
    assert.throws(() => w.g(...args));
    assert.equal((await w.op()).kind, kind);
    assert.deepEqual(await git.gitMergeAbort(w.root, "", w.opts), { ok: true });
    assert.deepEqual([await w.op(), w.g("rev-parse", "HEAD"), w.g("symbolic-ref", "--short", "HEAD")], [null, c3, "feat"], kind);
  }
  w.commit("c4", { "f.txt": text({ 2: "later" }) });
  assert.throws(() => w.g("revert", "--no-edit", c1));
  assert.equal((await w.op()).kind, "revert");
  await git.gitMergeAbort(w.root, "", w.opts);
  assert.equal(await w.op(), null);
  await w.refused(git.gitMergeAbort(w.root, "", w.opts), "OPERATION_NONE");
});

everywhere("(17) the old way cannot ask: where work would be lost it refuses with the text of the question", async (w) => {
  twoBranches(w);
  for (const kind of ["merge", "rebase", "cherry-pick"]) {
    assert.throws(() => w.g(kind, "main"));
    await stage(w, "f.txt", text({ 2: "resolved" }));
    const asked = await w.refused(w.act("abort"), "OPERATION_LOSES");
    const old = await w.refused(git.gitMergeAbort(w.root, "", w.opts), "OPERATION_LOSES");
    assert.equal(old.error, asked.error);
    assert.deepEqual([(await w.op()).kind, w.read("f.txt")], [kind, text({ 2: "resolved" })]);
    await w.act("abort", { confirm: asked.confirm });
  }
}, ["backend", "container"]);

everywhere("(17) a state that cannot be read is not \"none\": no operation, the reason, and no action", async (w) => {
  twoBranches(w);
  assert.throws(() => w.g("merge", "main"));
  const op = await w.op();
  const file = path.resolve(w.root, w.g("rev-parse", "--git-path", "MERGE_HEAD"));
  fs.chmodSync(file, 0);
  try {
    if (process.getuid?.() === 0) return; // root reads everything
    const [repo] = (await git.readGitTree(w.root, w.opts)).repos;
    assert.ok(!("operation" in repo), "unreadable is told as none");
    assert.match(repo.operationError, /MERGE_HEAD/);
    for (const does of [() => w.ask("abort", op), () => git.gitMergeAbort(w.root, "", w.opts), () => git.gitCommit(w.root, "", "x", { ...w.opts, all: true })]) await assert.rejects(does(), /MERGE_HEAD/);
  } finally { fs.chmodSync(file, 0o644); }
  await w.ask("abort", op);
  assert.equal(await w.op(), null);
}, ["backend", "worktree", "container"]);

test("the older rebase over patches (`--apply`) and the reftable format are read the same way", async () => {
  await inPlace("backend", async (w) => {
    const { c1, c3 } = twoBranches(w);
    assert.throws(() => w.g("rebase", "--apply", "main"));
    const op = await w.op();
    assert.deepEqual([op.kind, op.step, op.total, op.branch, op.commit, op.actions], ["rebase", 1, 3, "feat", { hash: c1.slice(0, 8), subject: "c1" }, ["continue", "skip", "abort"]]);
    await stage(w, "f.txt", text({ 2: "two-m" }));
    await w.refused(w.act("continue"), "OPERATION_EMPTY"); // this one cannot leave it out by itself
    await stage(w, "f.txt", text({ 2: "both" }));
    await w.refused(w.act("abort"), "OPERATION_LOSES");
    await w.act("continue");
    assert.deepEqual([await w.op(), w.subjects()], [null, ["base", "m", "c1", "c2", "c3"]]);
    w.g("reset", "-q", "--hard", c3);
  });
  await inPlace("backend", async (w) => {
    twoBranches(w);
    try { w.g("refs", "migrate", "--ref-format=reftable"); } catch { return; } // git before 2.46 knows neither
    w.g("checkout", "-q", "main");
    assert.throws(() => w.g("cherry-pick", "feat~2"));
    assert.equal((await w.op())?.kind, "cherry-pick");
    await w.act("abort");
    assert.equal(await w.op(), null);
  });
});

test("the reading is pure: nothing, a broken part and foreign text give null or a plain line", () => {
  assert.equal(parseOperation(""), null);
  assert.equal(parseOperation("MERGE_MSG\0left over\0"), null, "a message alone is no operation");
  const op = parseOperation(`CHERRY_PICK_HEAD\0${"a".repeat(40)}\n\0MERGE_MSG\0one\ntwo\0`);
  assert.deepEqual([op.kind, op.commit], ["cherry-pick", { hash: "aaaaaaaa", subject: "one" }]);
  assert.ok(OPERATION_KINDS.includes(op.kind));
  assert.equal(JSON.stringify(op).includes("origHead"), false);
});
