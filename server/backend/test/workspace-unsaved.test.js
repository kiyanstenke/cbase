// What would be lost with a workspace's files (workspaces/unsaved.js): what git by itself says nothing about. On the real server, with real repos.
//   (1) every `.git` in the folder is asked by itself: a submodule with commits, a branch or a stash of its own, a repo committed as a pointer, a clone in
//       an ignored folder; its worktrees are the repo and not one more. What a remote INSIDE the folder holds is not pushed anywhere
//   (2) what git leaves out in silence is named: ignored files (not what an install or a build brings back, not cbase's own file), a folder nobody here
//       may open, a changed file git was told not to look at, files beside the worktrees of a bare repo
//   (3) cbase's own project repo around it all hides neither a repo, however deep, nor what it could not read
//   (4) the mark of a reading knows which files and which stashes there are, not only how many; the clients do not get the list
//   (5) a converted project is asked in its container; one that does not run is not started for it
//   (6) a repo around a project is told with it, and is not "under no version control" beside it
// Counter-tests, each seen red: `into` left out of the search ⇒ (1), (6); worktrees not marked as told, remotesOutside always null ⇒ (1); `--ignored=matching`, REBUILT, `ours`,
// `closed`, lookedAway or the look beside a bare repo taken out ⇒ (2); `files` or `stashes` left out of `mark`, `mark` sent along, `--no-show-signature` left out ⇒ (4); the search without the
// instance, `stands` never true ⇒ (5); `others` as the only thing taken in placeWork ⇒ (6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withServer, makeWorkspace, makeProject, ok } from "./server-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { ID, scenario, withOps } from "./projectbox-scenario.mjs";
import * as store from "../electron/server/store.js";
import { createInstance } from "../electron/server/projectbox/instance.js";
import { createProjectRepo } from "../electron/server/projectbox/projectRepo.js";

const write = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.org", "-c", "init.defaultBranch=main", "-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const commit = (at, n = 1) => { for (let i = 0; i < n; i++) git(at, "commit", "-q", "--allow-empty", "-m", `more ${i}`); };
const repo = (at) => { fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q"); write(path.join(at, "a.txt")); git(at, "add", "."); git(at, "commit", "-qm", "one"); return at; };
const save = (at) => { git(at, "add", "."); git(at, "commit", "-qm", "all"); if (git(at, "remote")) git(at, "push", "-q"); };
/** Pushed to a bare repo elsewhere: git alone would say that nothing is lost. */
const pushed = (at, origin) => { git(path.dirname(origin), "init", "-q", "--bare", origin); git(at, "remote", "add", "origin", origin); git(at, "push", "-q", "-u", "origin", "main"); return at; };
const asRoot = process.getuid?.() === 0 && "root reads everything";

/** A workspace with one project; `look()` → what the clients get, `of()` the reading of the project. */
const inShop = (run) => withServer(async ({ base, root }) => {
  const ws = await makeWorkspace(base, "Shop", path.join(root, "shop")), at = path.join(root, "shop", "till");
  await makeProject(base, ws.id, at, "Till");
  const look = () => ok(`${base}/api/workspaces/${ws.id}/deletion/files`);
  await run({ base, root, ws, at, look, of: async () => (await look()).projects[0], pushedHere: () => pushed(repo(at), path.join(root, "origin.git")) });
});
const lost = (r) => [r.path, r.commits, r.changes, r.stashes];
const NONE = ["", 0, 0, 0];

test("(1) what a submodule holds, its repo does not", () => inShop(async ({ root, at, of, pushedHere }) => {
  pushed(repo(path.join(root, "source")), path.join(root, "lib.git"));
  pushedHere();
  const lib = path.join(at, "lib");
  git(at, "submodule", "add", "-q", path.join(root, "lib.git"), "lib");
  save(at);
  assert.deepEqual((await of()).repos.map(lost), [NONE, ["lib", 0, 0, 0]], "all of it is pushed");
  // The pointer is pushed, the commits it names are not.
  commit(lib, 2);
  save(at);
  assert.deepEqual((await of()).repos.map(lost), [NONE, ["lib", 2, 0, 0]]);
  git(lib, "push", "-q", "origin", "HEAD:main");
  git(lib, "checkout", "-q", "-b", "side");
  commit(lib);
  git(lib, "checkout", "-q", "main");
  write(path.join(lib, "a.txt"), "put away");
  git(lib, "stash", "-q");
  write(path.join(lib, "new.txt"));
  assert.deepEqual((await of()).repos.map(lost), [NONE, ["lib", 1, 1, 1]], "a branch, a file and a stash, each told once");
}));

test("(1) a repo that was committed as a pointer, one in an ignored folder, worktrees, and a remote that goes too", () => inShop(async ({ ws, at, of, look, pushedHere }) => {
  pushedHere();
  commit(repo(path.join(at, "tool")), 4);
  commit(repo(path.join(at, "tmp", "deep", "er", "still", "deeper", "clone")));
  write(path.join(at, ".gitignore"), "tmp/\n.trees/\n");
  save(at);
  repo(path.join(at, "tool", "inner"));
  git(at, "worktree", "add", "-q", "-b", "side", path.join(at, ".trees", "side"));
  write(path.join(at, ".trees", "side", "b.txt"));
  const { repos } = await of();
  assert.deepEqual(repos.map(lost), [["", 0, 1, 0], ["tmp/deep/er/still/deeper/clone", 2, 0, 0], ["tool", 5, 0, 0], ["tool/inner", 1, 0, 0]]);
  assert.deepEqual(repos.map((r) => [r.remote, r.ignored]), [[true, []], [false, []], [false, []], [false, []]], "the ignored folders hold nothing but repos");

  // Pushed into the folder that goes, by a path and by a link of a file.
  const beside = path.join(ws.path, "beside.git");
  for (const url of [beside, "../beside.git", `file://${beside}`]) {
    fs.rmSync(beside, { recursive: true, force: true });
    git(ws.path, "init", "-q", "--bare", beside);
    git(at, "remote", "set-url", "origin", url);
    git(at, "push", "-q", "-f", "origin", "main", "side");
    const [own] = (await of()).repos;
    assert.deepEqual([own.remote, own.commits], [false, 2], url);
  }
  assert.deepEqual((await look()).beside.loose, ["beside.git"]);
}));

test("(2) what git was told to ignore is named, what comes back by itself is not", () => inShop(async ({ at, of, pushedHere }) => {
  pushedHere();
  write(path.join(at, ".gitignore"), ".env\n*.log\ndata/\nempty/\nnode_modules/\ndist/*\n__pycache__\n*.pyc\n.mcp.json\nlink\n");
  save(at);
  for (const f of ["api/.env", "run.log", "data/customers.db", "data/more/x", "node_modules/a/index.js", "dist/app.js", "__pycache__/a", "b.pyc"]) write(path.join(at, f));
  write(path.join(at, ".mcp.json"), JSON.stringify({ mcpServers: { cbase: {} } }));
  fs.mkdirSync(path.join(at, "empty"));
  fs.symlinkSync("/", path.join(at, "link"));
  const got = await of();
  assert.deepEqual(got.repos.map(lost), [NONE]);
  assert.deepEqual(got.repos[0].ignored, ["api/.env", "data", "run.log"], "the keys first");
  // A repo in it is told by itself, what lies beside it stays named.
  repo(path.join(at, "data", "clone"));
  const later = await of();
  assert.deepEqual([later.repos.map((r) => r.path), later.repos[0].ignored], [["", "data/clone"], ["api/.env", "data/customers.db", "data/more", "run.log"]]);
}));

test("(2) a folder nobody here may open is named", { skip: asRoot }, () => inShop(async ({ at, of, pushedHere }) => {
  pushedHere();
  const shut = path.dirname(write(path.join(at, "db", "pgdata", "1")));
  fs.chmodSync(shut, 0);
  try {
    const got = await of();
    assert.deepEqual([got.repos.map(lost), got.closed, got.unreadable], [[NONE], ["db/pgdata"], false]);
    // Ignored it is named already, and outside every repo too.
    write(path.join(at, ".gitignore"), "db/\n");
    const ignored = await of();
    assert.deepEqual([ignored.repos[0].ignored, ignored.closed], [["db"], []]);
    fs.rmSync(path.join(at, ".git"), { recursive: true });
    repo(path.join(at, "code"));
    const loose = await of();
    assert.deepEqual([loose.repos.map((r) => r.path), loose.loose, loose.closed], [["code"], [".gitignore", "a.txt", "db"], []]);
  } finally { fs.chmodSync(shut, 0o700); }
}));

test("(2) a changed file git was told not to look at counts as changed", () => inShop(async ({ at, of, pushedHere }) => {
  pushedHere();
  for (const f of ["config.js", "mine too.js", "same.js", "away.js"]) write(path.join(at, f));
  fs.symlinkSync("a.txt", path.join(at, "link"));
  fs.symlinkSync("a.txt", path.join(at, "turned"));
  save(at);
  git(at, "update-index", "--skip-worktree", "config.js", "same.js", "away.js", "link", "turned");
  git(at, "update-index", "--assume-unchanged", "mine too.js");
  fs.rmSync(path.join(at, "away.js"));
  assert.equal((await of()).repos[0].changes, 0, "told not to look, and nothing to see");
  write(path.join(at, "config.js"), "my own");
  write(path.join(at, "mine too.js"), "my own");
  fs.rmSync(path.join(at, "turned"));
  fs.symlinkSync("config.js", path.join(at, "turned"));
  assert.equal((await of()).repos[0].changes, 3);
}));

test("(2) beside the worktrees of a bare repo lies what no git knows", () => inShop(async ({ root, at, of }) => {
  pushed(repo(path.join(root, "source")), path.join(root, "origin.git"));
  const code = path.join(at, "code");
  git(root, "clone", "-q", "--bare", path.join(root, "origin.git"), path.join(code, ".bare"));
  write(path.join(code, ".git"), "gitdir: ./.bare\n");
  git(code, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  git(code, "fetch", "-q", "origin");
  git(code, "worktree", "add", "-q", "main", "main");
  write(path.join(code, "notes.md"));
  write(path.join(code, "main", "new.txt"));
  const got = await of();
  assert.deepEqual([got.repos.map(lost), got.loose], [[["code", 0, 1, 0]], ["code/notes.md"]]);
}));

test("(3) cbase's own project repo hides neither a repo nor what it could not read", { skip: asRoot }, () => inShop(async ({ at, of }) => {
  for (const p of [".tools/x", "a/b/c/d/e", "vendor/mine", "code"]) repo(path.join(at, p));
  const shut = path.dirname(write(path.join(at, "secret", "x")));
  write(path.join(at, "plan.md"));
  write(path.join(at, ".cbase-source-1", "half.zip"));
  fs.chmodSync(shut, 0);
  try {
    await createProjectRepo(at, {});
    const got = await of();
    assert.deepEqual(got.repos.map((r) => [r.path, r.commits, r.changes]), [["", 1, 0], [".tools/x", 1, 0], ["a/b/c/d/e", 1, 0], ["code", 1, 0], ["vendor/mine", 1, 0]]);
    assert.deepEqual([got.repos[0].ignored, got.closed, got.loose], [["secret"], [], []]);
  } finally { fs.chmodSync(shut, 0o700); }
}));

test("(4) another file or another stash under the same numbers is another mark", () => inShop(async ({ at, look, pushedHere }) => {
  pushedHere();
  const steps = {
    "a file": () => write(path.join(at, "tmp.log")),
    "another file": () => { fs.rmSync(path.join(at, "tmp.log")); write(path.join(at, "thesis.md")); },
    "a stash": () => { write(path.join(at, "a.txt"), "first"); git(at, "stash", "-q"); },
    "another stash": () => { git(at, "stash", "drop", "-q"); write(path.join(at, "a.txt"), "second"); git(at, "stash", "-q"); },
  };
  const read = [];
  for (const [name, step] of Object.entries(steps)) {
    step();
    const now = await look();
    assert.equal((await look()).seen, now.seen, `${name}: the same folder, the same mark`);
    read.push(now);
  }
  assert.deepEqual(read.map((r) => lost(r.projects[0].repos[0])), [["", 0, 1, 0], ["", 0, 1, 0], ["", 0, 1, 1], ["", 0, 1, 1]]);
  assert.equal(new Set(read.map((r) => r.seen)).size, 4);
  assert.deepEqual(Object.keys(read[0].projects[0].repos[0]).sort(), ["branch", "changes", "commits", "ignored", "path", "remote", "stashes"], "the names of the files stay on the server");
}));

test("(4) counting the stashes runs no program of the repo's configuration", () => inShop(async ({ root, at, of, pushedHere }) => {
  pushedHere();
  const ran = path.join(root, "ran"), program = write(path.join(root, "gpg"), `#!/bin/sh\n: > '${ran}'\n`);
  fs.chmodSync(program, 0o755);
  git(at, "config", "gpg.program", program);
  git(at, "config", "log.showSignature", "true");
  write(path.join(at, "a.txt"), "put away");
  git(at, "stash", "-q");
  const [head, ...text] = git(at, "cat-file", "commit", "stash").split("\n\n");
  const signed = write(path.join(root, "signed"), [`${head}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n eA==\n -----END PGP SIGNATURE-----`, ...text].join("\n\n"));
  git(at, "stash", "store", "-m", "signed", git(at, "hash-object", "-t", "commit", "-w", signed).trim());
  assert.deepEqual([(await of()).repos.map(lost), fs.existsSync(ran)], [[["", 0, 0, 2]], false]);
  git(at, "log", "-1", "--format=%H", "stash");
  assert.ok(fs.existsSync(ran), "the signature is one git would check");
}));

test("(5) a converted project is asked in its container, and one that does not run is not started", () => withServer(async (ctx) => {
  const { base, root } = ctx;
  const ws = await makeWorkspace(base, "Shop", path.join(root, "shop"));
  const s = scenario(ctx, { projectId: crypto.randomUUID(), workspace: ws, name: "Till" });
  const fd = await fakeDocker({ images: { "cbase-projectbox:latest": ID }, programs: s.programs });
  try {
    await withOps(fd, async () => {
      await createInstance(s.projectId, s.opts);
      store.changeProjectInstance(s.projectId, "main", { convertedAt: Date.now() });
      repo(s.path);
      commit(repo(path.join(s.path, "tool")), 2);
      save(s.path);
      const of = async () => (await ok(`${base}/api/workspaces/${ws.id}/deletion/files`)).projects[0];
      const asked = fd.calls().length;
      assert.deepEqual((await of()).repos.map((r) => [r.path, r.commits]), [["", 2], ["tool", 3]]);
      const inside = fd.calls().slice(asked).filter((c) => c.args[0] === "exec").map((c) => c.args.join(" "));
      assert.ok(inside.some((c) => c.includes(" -e ") && c.includes("readdirSync")), "the search");
      assert.ok(inside.some((c) => c.includes("worktree list")), "git");

      store.changeProjectInstance(s.projectId, "main", { state: "stopped" });
      const before = fd.calls().length, stopped = await of();
      assert.deepEqual([stopped.unreadable, stopped.repos, stopped.loose], [true, [], []]);
      assert.deepEqual(fd.calls().slice(before).filter((c) => ["exec", "start"].includes(c.args[0])), []);
      for (const n of [".git", "tool", "repo", "a.txt"]) fs.rmSync(path.join(s.path, n), { recursive: true, force: true });
      write(path.join(s.path, "plan.md"));
      const loose = await of();
      assert.deepEqual([loose.unreadable, loose.loose], [false, ["plan.md"]], "without a repo there is nothing to ask in it");
    });
  } finally { fd.cleanUp(); }
}));

test("(6) a repo around a project is told with it", () => withServer(async ({ base, root }) => {
  const ws = await makeWorkspace(base, "Shop", path.join(root, "shop")), mono = path.join(root, "shop", "mono");
  repo(mono);
  write(path.join(mono, "app", "b.txt"));
  await makeProject(base, ws.id, path.join(mono, "app"), "App");
  save(mono);
  commit(repo(path.join(mono, "tool")));
  const { projects, beside } = await ok(`${base}/api/workspaces/${ws.id}/deletion/files`);
  assert.deepEqual(projects.map((p) => [p.repos.map((r) => [r.path, r.commits]), p.loose]), [[[["", 2]], []]]);
  assert.deepEqual([beside.repos.map((r) => [r.path, r.commits]), beside.loose], [[["mono/tool", 2]], []]);
}));
