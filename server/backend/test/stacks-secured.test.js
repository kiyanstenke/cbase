// Before a copy is deleted it is PROVEN that everything in it is secured (stacks/layer.js), with real repos and the copy view of
// the fake docker (harness server/backend/test/stacks-copy-harness.mjs).
//
//   (1) A repo cloned with `--depth 1` in the copy: the backup can be restored — `retrieve` brings it back with its commits.
//   (2) An ignored file staged with `add -f` is in the backup with its content.
//   (3) A submodule added in the copy: its commit AND its open work are in a bundle; one whose folder is gone (`deinit`) too.
//   (4) The project folder was empty when the copy was made: a repo created right in it has a bundle and comes back onto the
//       empty folder; without any repo the files are in `open.tar`.
//   (5) A new repo brings every stash entry, the commit only its reflog holds and the open work of its worktree.
//       (5b) A worktree inside the project folder is no new repo of its own.
//   (6) A branch fetched with `--depth 1` in the copy does not block the removal; main keeps its whole own history.
//   (7) A fetch without removal brings the open work of the code repos; the removal after it creates no second backup.
//   (8) A file the agent cannot read and a folder it cannot list are in `open.tar`; the readable work beside them in the WIP.
//       (8b) The same in a worktree outside the project folder.
//   (9) What is not in the backup stops the removal: `error` with the names, the copy stands; an automatic trigger stops as well;
//       only `anyway` deletes it, and the report names what is missing.
//       REST: `anyway` without a stopped backup is 409, the delete preview names the files (through the fence: stacks-remove (4b)).
//
// COUNTER-TESTS (each shown red, then reverted):
//   fetch.js saveShallow writes nothing                                   => (1) red
//   fetch.js WIP without the paths of the real index                      => (2) red
//   fetch.js foundRepos without modulesOf                                 => (3) red
//   fetch.js newRepos skips "." again                                     => (4) red
//   fetch.js newRepoWork without `refs` / without the worktrees           => (5) red
//   returnPath.js `fetch` without the shallow file                        => (6) red
//   fetch.js fetchEverything without saveOpenWork                         => (7) red
//   clearAway.js stepLayer writes no `open.tar`                           => (4) and (8) red
//   clearAway.js postCheck without openNotInTar                           => (9) red (removed)
//   routes.js without the check of backupPending                          => (9) red (202)
// No clock: every state is awaited through the promise of the call.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { copyInstance } from "../electron/server/projectbox/creation.js";
import { locationFor, worktreeRoot } from "../electron/server/runs/runtime-location.js";
import { clearAwayCopy } from "../electron/server/stacks/clearAway.js";
import { copyContext, copyFetch, foundRepos, statusOfTheCopy } from "../electron/server/stacks/fetch.js";
import { backupPending } from "../electron/server/stacks/inset.js";
import { removeCopy, setCopyClearerForTest } from "../electron/server/stacks/remove.js";
import { removeJob } from "../electron/server/stacks/state.js";
import {
  buildCopy, git, gitCopy, inCopy, situationDefault, withCopy, nothingLeftOver, refs, writeInCopy,
} from "./stacks-copy-harness.mjs";

const FILE_OK = ["-c", "protocol.file.allow=always"];
const remove = (b, k, more = {}) => clearAwayCopy(k.id, { reason: "test", ...b.opts, ...more });
const removed = (out) => assert.equal(out.state, "removed", JSON.stringify(out.report).slice(0, 2000));

/** A repo outside the project with `n` commits (u1.txt … un.txt) on `main`. */
function upstream(ctx, name, n = 3) {
  const d = path.join(ctx.root, "upstream", name);
  fs.mkdirSync(d, { recursive: true });
  git(d, "init", "-q", "-b", "main");
  for (let i = 1; i <= n; i++) { fs.writeFileSync(path.join(d, `u${i}.txt`), `${i}\n`); git(d, "add", "."); git(d, "commit", "-q", "-m", `u${i}`); }
  return d;
}
function commitInCopy(b, cwd, file, text) {
  writeInCopy(b, path.join(cwd, file), text);
  gitCopy(b, cwd, "add", file);
  gitCopy(b, cwd, "commit", "-q", "-m", file);
  return gitCopy(b, cwd, "rev-parse", "HEAD");
}
/** The refs and files of a bundle, mirrored into a throwaway repo. */
function fromBundle(file, check) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-bundle-"));
  try {
    execFileSync("git", ["clone", "-q", "--mirror", file, path.join(d, "r")], { stdio: ["ignore", "ignore", "pipe"] });
    return check(path.join(d, "r"));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const bundleOf = (out, rel) => out.report.fetch.newRepos.find((n) => n.rel === rel)?.bundle;
const inTar = (tar, name) => execFileSync("tar", ["-xOf", tar, name], { encoding: "utf8" });
const has = (cwd, oid) => { try { git(cwd, "cat-file", "-e", `${oid}^{commit}`); return true; } catch { return false; } };

test("(1) a repo cloned with --depth 1 in the copy can be restored: retrieved with its commit, the cut points lie beside its bundle", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const up = upstream(ctx, "lib");
    const k = await buildCopy(b);
    inCopy(b, b.s.path, "git", "clone", "-q", "--depth", "1", `file://${up}`, "lib");
    const c = commitInCopy(b, path.join(b.s.path, "lib"), "own.txt", "own\n");
    const out = await remove(b, k, { retrieve: ["lib"] });
    removed(out);
    const lib = path.join(b.s.path, "lib");
    assert.equal(git(lib, "rev-parse", "HEAD"), c, JSON.stringify(out.report.layer));
    assert.equal(git(lib, "status", "--porcelain"), "");
    assert.equal(git(lib, "log", "--format=%s"), "own.txt\nu3");
    assert.ok(fs.existsSync(bundleOf(out, "lib").replace(/\.bundle$/, ".shallow")), "the cut points are missing beside the bundle");
    nothingLeftOver(b, "(1)");
  });
});

test("(2) an ignored file staged with `add -f` is in the backup with its content", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    writeInCopy(b, path.join(b.app, "wanted.log"), "wanted\n");
    gitCopy(b, b.app, "add", "-f", "wanted.log");
    const out = await remove(b, k);
    removed(out);
    assert.equal(git(b.app, "show", "refs/heads/copy/k1/wip:wanted.log"), "wanted");
    nothingLeftOver(b, "(2)");
  });
});

test("(3) a submodule added in the copy: its commit and its open work are in a bundle — also when its folder is gone", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const up = upstream(ctx, "sub", 1);
    const k = await buildCopy(b);
    for (const name of ["sub", "gone"]) gitCopy(b, b.app, ...FILE_OK, "submodule", "add", "-q", up, name);
    const c = commitInCopy(b, path.join(b.app, "sub"), "own.txt", "own\n");
    const g = commitInCopy(b, path.join(b.app, "gone"), "own.txt", "gone\n");
    gitCopy(b, b.app, "add", "."); gitCopy(b, b.app, "commit", "-q", "-m", "submodules");
    writeInCopy(b, path.join(b.app, "sub", "open.txt"), "open\n");
    gitCopy(b, b.app, "submodule", "deinit", "-q", "-f", "gone");
    const out = await remove(b, k);
    removed(out);
    fromBundle(bundleOf(out, "app/sub"), (r) => {
      assert.ok(has(r, c), "the commit in the submodule is missing");
      assert.equal(git(r, "show", "refs/cbase/wip/clone:open.txt"), "open");
    });
    fromBundle(bundleOf(out, "app/.git/modules/gone"), (r) => assert.ok(has(r, g), "the commit in the submodule without a folder is missing"));
    nothingLeftOver(b, "(3)");
  });
});

const emptyProject = async (b, ctx) => {
  await situationDefault(b, ctx);
  for (const n of fs.readdirSync(b.s.path)) fs.rmSync(path.join(b.s.path, n), { recursive: true, force: true });
};
test("(4) an empty project folder: a repo created right in it comes back from its bundle; without a repo the files are in open.tar", async () => {
  await withCopy(emptyProject, async ({ b }) => {
    const k = await buildCopy(b, { overRequest: true });
    const p = b.s.path;
    gitCopy(b, p, "init", "-q", "-b", "main");
    const c = commitInCopy(b, p, "one.txt", "one\n");
    const out = await remove(b, k, { retrieve: ["."] });
    removed(out);
    fromBundle(bundleOf(out, "."), (r) => assert.ok(has(r, c), "the commit is missing in the bundle"));
    assert.equal(git(p, "rev-parse", "HEAD"), c, JSON.stringify(out.report.layer));
    assert.equal(fs.readFileSync(path.join(p, "one.txt"), "utf8"), "one\n");
    nothingLeftOver(b, "(4)");
  });
  await withCopy(emptyProject, async ({ b }) => {
    const k = await buildCopy(b, { overRequest: true });
    writeInCopy(b, path.join(b.s.path, "loose.txt"), "loose\n");
    const out = await remove(b, k);
    removed(out);
    assert.deepEqual(out.report.layer.open?.paths, ["loose.txt"], JSON.stringify(out.report.layer));
    assert.equal(inTar(out.report.layer.open.file, "loose.txt"), "loose\n");
    nothingLeftOver(b, "(4) without a repo");
  });
});

test("(5) a new repo brings every stash entry, the commit only its reflog holds and the open work of its worktree", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    const lib = path.join(b.s.path, "lib");
    inCopy(b, b.s.path, "mkdir", "lib");
    gitCopy(b, lib, "init", "-q", "-b", "main");
    commitInCopy(b, lib, "a.txt", "a\n");
    for (const n of ["first", "second"]) { writeInCopy(b, path.join(lib, "a.txt"), `${n}\n`); gitCopy(b, lib, "stash", "-q"); }
    const lost = commitInCopy(b, lib, "lost.txt", "lost\n");
    gitCopy(b, lib, "reset", "-q", "--hard", "HEAD~1");
    gitCopy(b, lib, "worktree", "add", "-q", "-b", "side", path.join(b.s.path, "lib-side"));
    writeInCopy(b, path.join(b.s.path, "lib-side", "open.txt"), "open\n");
    const out = await remove(b, k);
    removed(out);
    fromBundle(bundleOf(out, "lib"), (r) => {
      const all = refs(r, "refs/cbase");
      const texts = Object.keys(all).filter((n) => n.includes("/stash-")).map((n) => git(r, "show", `${n}:a.txt`)).sort();
      assert.deepEqual(texts, ["first", "second"], JSON.stringify(all));
      assert.ok(Object.values(all).includes(lost), `the commit of the reflog is missing: ${JSON.stringify(all)}`);
      const side = Object.keys(all).find((n) => n.startsWith("refs/cbase/wip/wt-"));
      assert.equal(side && git(r, "show", `${side}:open.txt`), "open", JSON.stringify(all));
    });
    nothingLeftOver(b, "(5)");
  });
});

// Without the fake docker: its copy view writes other paths into the worktree files than the copy has.
test("(5b) a worktree inside the project folder comes with its repo and is no new repo of its own; a clone beside it is one", async () => {
  const p = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "cbase-found-"));
  try {
    for (const n of ["app", "lib"]) {
      const d = path.join(p, n);
      fs.mkdirSync(d);
      git(d, "init", "-q", "-b", "main");
      git(d, "commit", "-q", "--allow-empty", "-m", "one");
      git(d, "worktree", "add", "-q", "-b", "side", path.join(p, `${n}-side`));
    }
    const pathOf = (rel) => path.join(p, rel);
    const k = {
      projectPath: p, pathOf, inst: () => null, snapshot: { repos: [{ rel: "app", part: "r0" }], notLinked: [] },
      run: async (cwd, cmd, args, { stdin } = {}) => {
        const r = spawnSync(cmd, args, { cwd, input: stdin });
        return { code: r.status, signal: r.signal, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
      },
    };
    const statuses = new Map([["r0", await statusOfTheCopy(k, { rel: "app" })]]);
    const f = await foundRepos(k, { statuses, listen: { gitInside: new Set(), files: [] } });
    assert.deepEqual([f.fresh, f.gitfile], [["lib"], []]);
    assert.deepEqual(f.states.get("lib").worktrees, [path.join(p, "lib-side")]);
  } finally { fs.rmSync(p, { recursive: true, force: true }); }
});

test("(6) a branch fetched with --depth 1 in the copy does not block the removal; main keeps its whole own history", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const up = upstream(ctx, "other");
    const k = await buildCopy(b);
    gitCopy(b, b.app, "fetch", "-q", "--depth", "1", `file://${up}`, "main:topic");
    const tip = gitCopy(b, b.app, "rev-parse", "topic");
    const out = await remove(b, k);
    removed(out);
    assert.equal(refs(b.app)["refs/heads/copy/k1/topic"], tip);
    assert.equal(git(b.app, "log", "--format=%s", "copy/k1/topic"), "u3");
    assert.equal(git(b.app, "log", "--format=%s", "feature"), "feature\none");
    git(b.app, "fsck", "--connectivity-only");
    nothingLeftOver(b, "(6)");
  });
});

test("(7) a fetch without removal brings the open work of the code repos; the removal after it creates no second backup", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    writeInCopy(b, path.join(b.app, "a.txt"), "changed\n");
    writeInCopy(b, path.join(b.app, "new.txt"), "new\n");
    const r = await copyFetch(k.id, b.opts);
    assert.equal(git(b.app, "show", "refs/heads/copy/k1/wip:a.txt"), "changed", JSON.stringify(r));
    assert.equal(git(b.app, "show", "refs/heads/copy/k1/wip:new.txt"), "new");
    assert.ok(r.repos.find((x) => x.rel === "app").fetched.some((g) => g.target === "refs/heads/copy/k1/wip"), JSON.stringify(r.repos));
    assert.equal(r.notSecured, undefined, JSON.stringify(r.notSecured));
    removed(await remove(b, k));
    assert.deepEqual(Object.keys(refs(b.app)).filter((n) => n.includes("/wip")), ["refs/heads/copy/k1/wip"]);
    nothingLeftOver(b, "(7)");
  });
});

// A file the agent cannot read but root can: locked in the view of the copy, readable in the layer (the helper is root there) —
// with the view's manifest brought along, so that the fake does not copy it up again.
function lockInCopy(b, file) {
  const stateFile = path.join(b.fd.dir, "copy-view", encodeURIComponent(b.copy), "state.json");
  const s = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const z = s.rows.filter((x) => file.startsWith(`${x.target}/`)).sort((x, y) => y.target.length - x.target.length)[0];
  const rel = path.relative(z.target, file);
  const m = path.join(z.m, rel);
  fs.chmodSync(m, 0);
  const st = fs.lstatSync(m);
  z.man[rel].id = `${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.mode}`;
  fs.writeFileSync(stateFile, JSON.stringify(s));
}
// A folder the agent cannot list: only the layer (root) has it, the agent's git never sees it.
function hiddenInLayer(b, repo, rel, text) {
  const part = copyContext(store.stackCopy(b.k.id)).snapshot.repos.find((r) => r.rel === repo).part;
  const file = path.join(b.location.root.layer(part), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test("(8) a file the agent cannot read and a folder it cannot list are in open.tar, the readable work beside them in the WIP", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    writeInCopy(b, path.join(b.app, "dump.sql"), "dump\n");
    lockInCopy(b, path.join(b.app, "dump.sql"));
    hiddenInLayer(b, "app", "pgdata/base/1", "rows\n");
    writeInCopy(b, path.join(b.app, "new.txt"), "new\n");
    const r = await copyFetch(k.id, b.opts);
    assert.equal(r.open?.count, 2, JSON.stringify(r));
    const out = await remove(b, k);
    removed(out);
    assert.deepEqual(out.report.layer.open?.paths, ["app/dump.sql", "app/pgdata/base/1"], JSON.stringify(out.report.layer));
    assert.equal(inTar(out.report.layer.open.file, "app/dump.sql"), "dump\n");
    assert.equal(inTar(out.report.layer.open.file, "app/pgdata/base/1"), "rows\n");
    assert.equal(git(b.app, "show", "refs/heads/copy/k1/wip:new.txt"), "new");
    nothingLeftOver(b, "(8)");
  });
});

// The helper is root: what the agent is locked out of is open for the programs that run there.
const ROOT_READS = (paths) => [
  "import atexit as _x, os as _o",
  `for _p, _m in ${JSON.stringify(paths)}:`,
  "    _o.chmod(_p, _m); _x.register(_o.chmod, _p, 0)",
].join("\n");

test("(8b) the same in a worktree outside the project folder: staged with `add -f`, unreadable file, unreadable folder", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const k = await buildCopy(b);
    const folder = worktreeRoot(locationFor({ projectId: b.s.projectId, converted: true }), copyInstance("k1"));
    fs.mkdirSync(folder, { recursive: true });
    const wt = path.join(folder, "agent-x");
    gitCopy(b, b.app, "worktree", "add", "-q", "-b", "side", wt);
    fs.writeFileSync(path.join(wt, "forced.log"), "forced\n");
    gitCopy(b, wt, "add", "-f", "forced.log");
    fs.writeFileSync(path.join(wt, "dump.sql"), "dump\n");
    fs.mkdirSync(path.join(wt, "data"));
    fs.writeFileSync(path.join(wt, "data", "1"), "rows\n");
    const locked = [path.join(wt, "dump.sql"), path.join(wt, "data")];
    for (const x of locked) fs.chmodSync(x, 0);
    b.clone.prelude(ROOT_READS(locked.map((x) => [x, 0o755])));
    let out;
    try { out = await remove(b, k); } finally {
      b.clone.prelude(null);
      for (const x of locked) if (fs.existsSync(x)) fs.chmodSync(x, 0o755);
    }
    // Removing the locked folder needs root as well, which the fake does not have — the backup is what counts here.
    const tar = store.stackCopy(k.id).journal.data.clearAway.report.layer.open;
    assert.deepEqual(tar?.paths, ["worktrees/wt-agent-x/data/1", "worktrees/wt-agent-x/dump.sql"], JSON.stringify(out.report));
    assert.equal(inTar(tar.file, "worktrees/wt-agent-x/data/1"), "rows\n");
    assert.equal(git(b.app, "show", "refs/heads/copy/k1/wip-agent-x:forced.log"), "forced");
  });
});

// The tar claims success (exit 0) but lost the content of `pgdata/base/1` — only reading it back shows that.
const TAR_LOSES = [
  "import sys as _y, tarfile as _t, io as _i",
  "if _y.argv[1:2] == ['tar']:",
  "    _a = _t.TarFile.addfile",
  "    def _lose(self, info, fileobj=None):",
  "        if info.name.endswith('pgdata/base/1'): info.size = 0; fileobj = _i.BytesIO(b'')",
  "        return _a(self, info, fileobj)",
  "    _t.TarFile.addfile = _lose",
].join("\n");

test("(9) what is not in the backup stops the removal — by hand and automatic; only `anyway` deletes the copy, and the report names it", async () => {
  await withCopy(situationDefault, async ({ b, ctx }) => {
    const url = `${ctx.base}/api/projects/${b.s.projectId}/stack-copies/k1`;
    const rest = async (u, init) => { const r = await fetch(u, { headers: { "Content-Type": "application/json", Connection: "close" }, ...init }); return { status: r.status, body: await r.json() }; };
    const anyway = () => rest(url, { method: "DELETE", body: JSON.stringify({ anyway: true }) });
    const k = await buildCopy(b);
    hiddenInLayer(b, "app", "pgdata/base/1", "rows\n");
    commitInCopy(b, b.app, "kept.txt", "kept\n");
    b.clone.prelude(TAR_LOSES);
    setCopyClearerForTest((id, o) => clearAwayCopy(id, { ...o, ...b.opts }));
    try {
      const early = await anyway();
      assert.deepEqual([early.status, early.body.code], [409, "COPY_NOT_PENDING"], JSON.stringify(early.body));
      assert.equal(removeJob(store.stackCopy(k.id)), null, "the rejected DELETE wrote a job");
      for (const job of [{ reason: "rest" }, { reason: "project-deleted", from: "cbase" }]) {
        const r = await removeCopy(k.id, job);
        assert.equal(r.state, "error", JSON.stringify(r));
        const now = store.stackCopy(k.id);
        assert.deepEqual(backupPending(now)?.files, ["app/pgdata/base/1"], now.error);
        assert.match(now.error, /app\/pgdata\/base\/1/);
        assert.ok(fs.existsSync(b.location.root.base), "the layer of the copy is gone");
      }
      const state = await rest(`${url}/state`);
      assert.deepEqual([state.status, state.body.pending?.files, state.body.pending?.count], [409, ["app/pgdata/base/1"], 1], JSON.stringify(state.body));
      const yes = await anyway();
      assert.equal(yes.status, 202, JSON.stringify(yes.body));
      const r = await removeCopy(k.id, { reason: "rest" }); // already running: the same promise
      assert.equal(r.state, "removed", JSON.stringify(r));
      const { result } = store.stackCopy(k.id);
      assert.deepEqual(result.anyway.notSecured.paths, ["app/pgdata/base/1"], JSON.stringify(result.anyway));
      assert.equal(git(b.app, "show", "refs/heads/copy/k1/main:kept.txt"), "kept");
      assert.throws(() => removeCopy(k.id, { reason: "tool", from: "agent", anyway: true }), /anyway/);
      nothingLeftOver(b, "(9)");
    } finally { b.clone.prelude(null); setCopyClearerForTest(null); }
  });
});
