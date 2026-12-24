// What deleting a copy used to lose without a word, what it refused although it could be secured, and "delete anyway" — with real
// repos and the copy view of the fake docker (harness server/backend/test/stacks-copy-harness.mjs). The rule behind it: nothing
// somebody wrote disappears without being secured or named, and a copy whose work can be secured is deleted the normal way.
//
//   (1) Nothing is lost silently: commits only another ref holds (refs/original/…), the autostash of a stopped rebase, a new file in
//       a repo in node_modules, a commit and a file in a submodule of a worktree outside the project folder, node_modules of a repo
//       in such a worktree, files below a gitlink without a repo there; what git ignores in the worktree is named.
//   (2) Main has a submodule set up: the copy is deleted normally, commits and open work of the repo are in main. A `.git` that is
//       no repo (a test fixture, a copied submodule folder) and a file below a gitlink without a repo do not stop it either.
//   (3) An old commit with a flaw fsck rejects (bad time zone) stops neither the bundle of a new repo nor a branch of a code repo.
//   (4) "Delete anyway" goes on part by part: a new repo without a bundle, a branch whose commit is missing and a file above the cap
//       of the tar cost nothing else its backup; the unbundled repo is in the tar as it is, the report names branch and file.
//   (5) A partial clone whose source is gone stops the removal, and the message says what helps.
//   (6) A folder not even root can read stops the removal, and the report of "delete anyway" names it.
//   (7) A bundle that does not bring every ref back stops the removal.
//   (8) A file only info/exclude ignores because the agent cannot read it is in the tar, not merely named.
//   (9) `anyway` belongs to the one job it was given with: a later trigger on the same copy insists on the backup.
//  (10) The message after the deletion names what was not saved and the backup folder: silently to the creator, and in the wake call.
//
// COUNTER-TESTS (each shown red, then reverted):
//   fetch.js COPY_STATUS without `o` / without `a`                          => (1) red
//   layer.js listsOf without the repos in dependency folders                => (1) red
//   fetch.js MODULES without the worktrees' modules                         => (1) red
//   layer.js worktreeRest without the dependency folders git does not ignore => (1) red
//   fetch.js WIP `add -u` without the exclusion of dead submodules          => (2) red
//   clearAway.js stepLayer: a `.git` without a repo needs a bundle          => (2) red
//   layer.js IGNORED_SCRIPT asks about paths below a gitlink                => (2) red
//   returnPath.js restore with fsck                                         => (3) red (new repo)
//   returnPath.js FSCK without the harmless flaws                           => (3) red (code repo)
//   layer.js attempt always throws                                          => (4) red
//   returnPath.js `tar` without `fit`                                       => (4) red
//   clearAway.js stepLayer without the check of `listen.unreadable`         => (6) red
//   fetch.js saveNewRepo ignores the result of the trial restore            => (7) red
//   layer.js layerFiles without `byExclude`                                 => (8) red
//   remove.js rememberJob takes `anyway` over from the earlier job          => (9) red
//   remove.js without `restOf` / the wake call without `lostOf`             => (10) red
// No clock: every state is awaited through the promise of the call.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { copyInstance } from "../electron/server/projectbox/creation.js";
import { locationFor, worktreeRoot } from "../electron/server/runs/runtime-location.js";
import { clearAwayCopy } from "../electron/server/stacks/clearAway.js";
import { backupPending } from "../electron/server/stacks/inset.js";
import { copyWakeText, removeCopy, removeStatus, setCopyClearerForTest } from "../electron/server/stacks/remove.js";
import { waitForTruthy } from "./agent-harness.mjs";
import {
  buildCopy, commitInCopy, fromBundle, git, gitCopy, hiddenInLayer, inCopy, inTar, lockInCopy, nothingLeftOver, refs, situationDefault,
  upstream, withCopy, writeInCopy,
} from "./stacks-copy-harness.mjs";

const FILE_OK = ["-c", "protocol.file.allow=always"];
const remove = (b, k, more = {}) => clearAwayCopy(k.id, { reason: "test", ...b.opts, ...more });
const removed = (out) => assert.equal(out.state, "removed", JSON.stringify(out.report).slice(0, 2500));
const stopped = (b, out) => {
  assert.equal(out.state, "error", JSON.stringify(out.report).slice(0, 2500));
  assert.ok(fs.existsSync(b.location.root.base), "the layer of the copy is gone");
  return backupPending(store.stackCopy(b.k.id)).files;
};
const bundleOf = (out, rel) => out.report.fetch.newRepos.find((n) => n.rel === rel)?.bundle;
const openTar = (out) => out.report.layer.open.file;
const shell = (b, cwd, text) => inCopy(b, cwd, "/bin/sh", "-c", `export GIT_AUTHOR_NAME=a GIT_AUTHOR_EMAIL=a@example.com GIT_COMMITTER_NAME=a GIT_COMMITTER_EMAIL=a@example.com; ${text}`);
/** A new repo of the copy with one commit. */
function newRepo(b, dir) {
  inCopy(b, b.s.path, "mkdir", "-p", dir);
  gitCopy(b, dir, "init", "-q", "-b", "main");
  return commitInCopy(b, dir, "one.txt", "one\n");
}
async function withCap(bytes, fn) {
  process.env.CBASE_COPY_IGNORED_CAP = String(bytes);
  try { return await fn(); } finally { delete process.env.CBASE_COPY_IGNORED_CAP; }
}

test("(1) nothing is lost silently: other refs, an autostash, a file in a repo in node_modules, submodule and nested repo of a worktree outside", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const up = upstream(ctx, "sub", 1);
    const k = await buildCopy(b);
    const { app } = b;
    // A commit only refs/original holds, without a reflog entry (written with commit-tree).
    shell(b, app, "git update-ref refs/original/refs/heads/x $(git commit-tree -p HEAD -m rewritten HEAD^{tree})");
    const original = gitCopy(b, app, "rev-parse", "refs/original/refs/heads/x");
    shell(b, app, "git checkout -q -b topic && echo topic > a.txt && git commit -q -am topic && git checkout -q main && echo main > a.txt && git commit -q -am main && git checkout -q topic && echo aside > b.txt && ! git rebase --autostash main >/dev/null 2>&1");
    const lib = path.join(app, "node_modules", "lib");
    newRepo(b, lib);
    writeInCopy(b, path.join(lib, "new.txt"), "new in lib\n");
    const folder = worktreeRoot(locationFor({ projectId: b.s.projectId, converted: true }), copyInstance("k1"));
    fs.mkdirSync(folder, { recursive: true });
    const wt = path.join(folder, "agent-x");
    gitCopy(b, app, "worktree", "add", "-q", "-b", "side", wt, "feature");
    gitCopy(b, wt, ...FILE_OK, "submodule", "add", "-q", up, "sub");
    gitCopy(b, wt, "commit", "-q", "-m", "submodule");
    const inSub = commitInCopy(b, path.join(wt, "sub"), "own.txt", "own\n");
    fs.writeFileSync(path.join(wt, "sub", "open.txt"), "open in sub\n");
    newRepo(b, path.join(wt, "nest"));
    fs.mkdirSync(path.join(wt, "nest", "node_modules"));
    fs.writeFileSync(path.join(wt, "nest", "node_modules", "patched.js"), "patched\n");
    fs.writeFileSync(path.join(wt, "secrets.log"), "ignored\n");
    // A gitlink nobody set up: git looks at no file below it.
    gitCopy(b, wt, "update-index", "--add", "--cacheinfo", `160000,${inSub},empty`);
    gitCopy(b, wt, "commit", "-q", "-m", "gitlink");
    fs.mkdirSync(path.join(wt, "empty"), { recursive: true });
    fs.writeFileSync(path.join(wt, "empty", "lost.txt"), "below a gitlink\n");

    const out = await remove(b, k);
    removed(out);
    const r = refs(app, "refs");
    assert.equal(r["refs/tags/copy/k1/original/refs/heads/x"], original, JSON.stringify(r));
    assert.equal(git(app, "show", "refs/heads/copy/k1/autostash-0:b.txt"), "aside", JSON.stringify(r));
    fromBundle(bundleOf(out, "app/node_modules/lib"), (x) => assert.equal(git(x, "show", "refs/cbase/wip/clone:new.txt"), "new in lib"));
    fromBundle(bundleOf(out, "app/.git/worktrees/agent-x/modules/sub"), (x) => {
      assert.equal(git(x, "rev-parse", "HEAD"), inSub);
      assert.equal(git(x, "show", "refs/cbase/wip/clone:open.txt"), "open in sub");
    });
    assert.equal(inTar(openTar(out), "worktrees/agent-x/nest/node_modules/patched.js"), "patched\n");
    assert.ok(inTar(openTar(out), "worktrees/agent-x/nest/.git/HEAD"));
    assert.equal(inTar(openTar(out), "worktrees/agent-x/empty/lost.txt"), "below a gitlink\n");
    assert.deepEqual(out.report.layer.ignored.paths, ["worktrees/agent-x/secrets.log"], JSON.stringify(out.report.layer));
    nothingLeftOver(b, "(1)");
  });
});

const withSubmodule = (b, ctx) => situationDefault(b, ctx, { beforeCopy: async (_b, app) => {
  for (const name of ["sub", "bare"]) git(app, ...FILE_OK, "submodule", "add", "-q", upstream(ctx, name, 1), name);
  git(app, "commit", "-q", "-m", "submodules");
} });
test("(2) main has a submodule set up: the copy is deleted normally; a `.git` that is no repo and a file below a gitlink without one do not stop it", async () => {
  await withCopy(withSubmodule, async ({ b }) => {
    const k = await buildCopy(b);
    const { app } = b;
    // `bare` is a submodule of main; `link` a gitlink only the copy has (plumbing: porcelain git stumbles over the dead `sub`).
    shell(b, app, "rm -rf bare && mkdir bare link && git update-index --add --cacheinfo 160000,$(git rev-parse HEAD),link && git update-ref refs/heads/main $(git commit-tree -p HEAD -m link $(git write-tree))");
    const files = { "bare/file.txt": "below a gitlink\n", "link/file.txt": "below a gitlink of the copy\n", "sub/changed.txt": "in the submodule\n", "fixtures/r/.git/HEAD": "ref: refs/heads/main\n", "fixtures/r/f": "fixture\n", "moved/.git": "gitdir: ../../gone\n", "moved/f": "moved\n" };
    shell(b, app, "mkdir -p fixtures/r/.git moved");
    for (const [rel, text] of Object.entries(files)) writeInCopy(b, path.join(app, rel), text);
    writeInCopy(b, path.join(app, "a.txt"), "changed\n");
    writeInCopy(b, path.join(app, "new.txt"), "new\n");
    const out = await remove(b, k);
    removed(out);
    assert.equal(out.report.anyway, undefined);
    assert.equal(git(app, "show", "refs/heads/copy/k1/wip:a.txt"), "changed");
    assert.equal(git(app, "show", "refs/heads/copy/k1/wip:new.txt"), "new");
    assert.match(git(app, "ls-tree", "refs/heads/copy/k1/wip", "sub"), /^160000 /, "the gitlink of the submodule stays as it was");
    for (const [rel, text] of Object.entries(files)) assert.equal(inTar(openTar(out), `app/${rel}`), text, rel);
    nothingLeftOver(b, "(2)");
  });
});

test("(3) a commit with a flaw of old tools (bad time zone, a folder with the mode 040000) stops neither the bundle of a new repo nor a branch of a code repo", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    const old = path.join(b.s.path, "old");
    newRepo(b, old);
    const flawed = "T=$(git rev-parse HEAD^{tree}); git update-ref refs/heads/flawed $(printf 'tree %s\\nauthor A <a@example.com> 1313584730 +051800\\ncommitter A <a@example.com> 1313584730 +051800\\n\\nold\\n' $T | git hash-object -t commit -w --stdin --literally)";
    for (const dir of [old, b.app]) shell(b, dir, flawed);
    // `git mktree` writes the mode without the zero: the tree object by hand.
    const padded = `T=$(git rev-parse HEAD^{tree}); git update-ref refs/heads/padded $(git commit-tree -m padded $(python3 -c "import sys; sys.stdout.buffer.write(b'040000 old\\0' + bytes.fromhex(sys.argv[1]))" $T | git hash-object -t tree -w --stdin --literally))`;
    for (const dir of [old, b.app]) shell(b, dir, padded);
    // A flaw no list of harmless ones names: cbase's own bundle of a new repo is not judged at all.
    shell(b, old, "T=$(git rev-parse HEAD^{tree}); git update-ref refs/heads/odd $(printf 'tree %s\\ncommitter A <a@example.com> 1313584730 +0200\\n\\nodd\\n' $T | git hash-object -t commit -w --stdin --literally)");
    const out = await remove(b, k, { retrieve: ["old"] });
    removed(out);
    assert.match(git(b.app, "cat-file", "-p", "refs/heads/copy/k1/flawed"), /\+051800/);
    assert.match(git(old, "cat-file", "-p", "flawed"), /\+051800/, JSON.stringify(out.report.layer.denied));
    assert.match(git(b.app, "cat-file", "-p", "refs/heads/copy/k1/padded"), /padded$/);
    assert.equal(git(b.app, "ls-tree", "--name-only", "refs/heads/copy/k1/padded"), "old");
    assert.match(git(old, "cat-file", "-p", "padded"), /padded$/);
    assert.match(git(old, "cat-file", "-p", "odd"), /odd$/);
    nothingLeftOver(b, "(3)");
  });
});

const looseObject = (oid) => `.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
test("(4) delete anyway goes on part by part: an unbundled repo, a missing commit and a file above the cap cost nothing else its backup, and each is named", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    const { app } = b;
    // `bad` sorts before everything else: its bundle cannot be made, a blob of its history is missing.
    const bad = path.join(b.s.path, "bad");
    newRepo(b, bad);
    const blob = gitCopy(b, bad, "rev-parse", "HEAD:one.txt");
    commitInCopy(b, bad, "one.txt", "two\n");
    inCopy(b, bad, "rm", "-f", looseObject(blob));
    commitInCopy(b, app, "kept.txt", "kept\n");
    gitCopy(b, app, "checkout", "-q", "-b", "topic");
    commitInCopy(b, app, "topic.txt", "topic\n");
    gitCopy(b, app, "checkout", "-q", "-b", "ghost");
    const ghost = commitInCopy(b, app, "ghost.txt", "ghost\n");
    gitCopy(b, app, "checkout", "-q", "main");
    writeInCopy(b, path.join(app, "a.txt"), "stashed\n");
    gitCopy(b, app, "stash", "-q");
    gitCopy(b, app, "tag", "v9", "topic");
    inCopy(b, app, "rm", "-f", looseObject(ghost));
    writeInCopy(b, path.join(app, "open.txt"), "open\n");
    hiddenInLayer(b, "app", "pg/big", "x".repeat(300_000));
    hiddenInLayer(b, "app", "pg/small", "small\n");
    await withCap(200_000, async () => {
      stopped(b, await remove(b, k));
      const out = await remove(b, k, { anyway: true });
      removed(out);
      const r = refs(app, "refs");
      for (const n of ["refs/heads/copy/k1/main", "refs/heads/copy/k1/topic", "refs/tags/copy/k1/v9", "refs/heads/copy/k1/stash-0"]) assert.ok(r[n], `${n} is missing: ${JSON.stringify(out.report.anyway)}`);
      assert.equal(git(app, "show", "refs/heads/copy/k1/main:kept.txt"), "kept");
      assert.equal(git(app, "show", "refs/heads/copy/k1/stash-0:a.txt"), "stashed");
      assert.equal(git(app, "show", "refs/heads/copy/k1/wip:open.txt"), "open");
      assert.equal(inTar(openTar(out), "app/pg/small"), "small\n");
      const inReport = out.report.layer.open.paths;
      assert.deepEqual([inReport.includes("app/pg/small"), inReport.includes("app/pg/big")], [true, false], "the report lists what the tar holds, nothing else");
      // The unbundled repo as it is: put back, git reads its branch.
      const back = path.join(b.s.path, "..", "back");
      fs.mkdirSync(back);
      execFileSync("tar", ["-xf", openTar(out), "-C", back, "bad"]);
      git(path.join(back, "bad"), "init", "-q"); // the empty folders of `.git`, which a tar of files does not hold
      assert.equal(git(path.join(back, "bad"), "show", "HEAD:one.txt"), "two");
      assert.deepEqual([...out.report.anyway.notSecured.paths].sort(), ["app (other refs)", "app (reflog)", "app/pg/big", "app: ghost"], JSON.stringify(out.report.anyway));
      assert.equal(out.report.anyway.notSecured.count, 4);
      nothingLeftOver(b, "(4)");
    });
  });
});

test("(5) a partial clone whose source is gone stops the removal; the message names the source and what helps, and anyway keeps the repo as it is", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const up = upstream(ctx, "part", 1);
    git(up, "config", "uploadpack.allowFilter", "true");
    fs.writeFileSync(path.join(up, "u1.txt"), "newer\n");
    git(up, "commit", "-q", "-am", "newer");
    const k = await buildCopy(b);
    inCopy(b, b.s.path, "git", "clone", "-q", "--filter=blob:none", `file://${up}`, "part");
    const c = commitInCopy(b, path.join(b.s.path, "part"), "own.txt", "own\n");
    fs.renameSync(up, `${up}-gone`);
    const out = await remove(b, k);
    assert.deepEqual(stopped(b, out), ["part"]);
    assert.match(out.report.error, /Teilklon/);
    assert.ok(out.report.error.includes(`file://${up}`), out.report.error);
    // The way out the message names: the source is back.
    const anyway = await remove(b, k, { anyway: true });
    removed(anyway);
    assert.match(inTar(openTar(anyway), "part/.git/logs/HEAD"), new RegExp(c));
    assert.equal(inTar(openTar(anyway), "part/own.txt"), "own\n");
    nothingLeftOver(b, "(5)");
  });
});

test("(6) a folder not even root can read stops the removal; anyway deletes the copy and names it", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    // The helper cannot list `locked` (a damaged disk, a foreign file system) — root is locked out nowhere else.
    hiddenInLayer(b, "app", "locked/f", "f\n");
    b.clone.prelude([
      "import os as _o",
      "_l = _o.listdir",
      "def _listdir(p='.'):",
      "    if _o.fsencode(p).endswith(b'/locked'): raise OSError(5, 'Input/output error')",
      "    return _l(p)",
      "_o.listdir = _listdir",
    ].join("\n"));
    try {
      assert.deepEqual(stopped(b, await remove(b, k)), ["app/locked"]);
      const out = await remove(b, k, { anyway: true });
      const { report } = store.stackCopy(k.id).journal.data.clearAway;
      assert.deepEqual(report.anyway.notSecured.paths, ["app/locked"], JSON.stringify(out.report));
    } finally { b.clone.prelude(null); }
  });
});

test("(7) a bundle that does not bring every ref back stops the removal", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    newRepo(b, path.join(b.s.path, "lib"));
    // The trial is asked for one more id than the bundle holds — as if `git bundle` had left a ref out.
    b.clone.agentPrelude("import json as _j, sys as _y\nif _y.argv[1:2] == ['trial']:\n    _o = _j.loads\n    _j.loads = lambda s: (lambda a: {**a, 'oids': a['oids'] + ['0' * 40]})(_o(s))");
    try {
      const out = await remove(b, k);
      assert.deepEqual(stopped(b, out), ["lib"]);
      assert.match(out.report.error, /0{40}.*COPY_UNSECURED/);
    } finally { b.clone.agentPrelude(null); }
    removed(await remove(b, k));
    nothingLeftOver(b, "(7)");
  });
});

test("(8) a file only info/exclude ignores because the agent cannot read it is in the tar, not merely named", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    writeInCopy(b, path.join(b.s.path, "dump.sql"), "dump\n");
    lockInCopy(b, path.join(b.s.path, "dump.sql"));
    const out = await remove(b, k);
    removed(out);
    assert.deepEqual(out.report.layer.open?.paths, ["dump.sql"], JSON.stringify(out.report.layer));
    assert.equal(inTar(openTar(out), "dump.sql"), "dump\n");
    nothingLeftOver(b, "(8)");
  });
});

test("(9) `anyway` belongs to the one job it was given with: a later trigger on the same copy insists on the backup", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    const calls = [];
    // Deleting anyway fails at the removal itself; the copy stays in `error` with its job.
    setCopyClearerForTest(async (id, o) => { calls.push(o.anyway === true); return { state: "error", report: "the removal failed" }; });
    try {
      await removeCopy(k.id, { reason: "rest", anyway: true });
      await waitForTruthy(() => removeStatus().running === 0, "the first job is over");
      await removeCopy(k.id, { reason: "project-deleted", from: "cbase" });
      assert.deepEqual(calls, [true, false]);
    } finally { setCopyClearerForTest(null); }
  });
});

test("(10) the message after the deletion names what was not saved and the backup folder", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const send = async (url, method, body) => (await fetch(`${ctx.base}${url}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify(body) })).json();
    const chat = await send("/api/chats", "POST", { workspaceId: ctx.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
    await send(`/api/chats/${chat.id}`, "PATCH", { title: "Creator", projectId: b.s.projectId });
    const k = await buildCopy(b, { chatId: chat.id });
    hiddenInLayer(b, "app", "pg/big", "x".repeat(300_000));
    hiddenInLayer(b, "app", "pg/small", "small\n");
    setCopyClearerForTest((id, o) => clearAwayCopy(id, { ...o, ...b.opts }));
    try {
      await withCap(200_000, async () => {
        assert.equal((await removeCopy(k.id, { reason: "rest" })).state, "error");
        await waitForTruthy(() => removeStatus().running === 0, "the first job is over");
        const out = await removeCopy(k.id, { reason: "rest", anyway: true });
        assert.equal(out.state, "removed", JSON.stringify(out).slice(0, 1000));
      });
      const row = store.stackCopy(k.id);
      assert.ok(row.result.backup, JSON.stringify(row.result));
      const hint = store.openHints(chat.id).map((h) => h.text).filter((t) => t.includes(row.result.backup));
      assert.equal(hint.length, 1, JSON.stringify(store.openHints(chat.id)));
      assert.ok(hint[0].includes("app/pg/big") && !hint[0].includes("app/pg/small"), hint[0]);
      const wake = copyWakeText(row, "removed", "report");
      assert.ok(wake.includes(row.result.backup) && wake.includes("Not saved, and gone: app/pg/big."), wake);
    } finally { setCopyClearerForTest(null); }
  });
});
