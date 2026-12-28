// The actions of the git bar where it lost work or went nowhere — through the real server, on real repositories.
//   (1) Discard on a row of "Changes" takes back only what is not staged; a file only announced (`git add -N`) goes entirely.
//   (2) A file name is a name, never a pattern: "app/[id]/page.tsx" does not touch "app/i/page.tsx".
//   (3) Beyond the cap of the list the conflicts and the staged files are the ones that stay in it; if it is cut off among the conflicts, their number is told.
//   (4) Pull when both sides have commits: it merges, unless the person has decided otherwise; a conflict is a state, no error.
//   (5) "Commit & push": the answer says that the commit was made when only the push failed; a reason git writes to stdout arrives.
//   (6) A remote branch is switched to as a branch, never as a detached HEAD, and the list names branches only.
//   (7) A branch that is gone is an error, never the folder of that name: git would discard the work in it.
// COUNTER-TESTS (git.js of before each change, or the one line named; each shown red once):
//   gitDiscard with `checkout HEAD -- f`                          => (1) red (new.txt is gone, the staged line too)
//   gitDiscard without the question for `--diff-filter=A`         => (1) red (an empty file stays)
//   LITERAL = "--no-pager" (an option without effect)              => (2) red
//   withinCap returning the first entries                         => (3) red
//   pullArgs always ["pull"]                                      => (4) red; always "--no-rebase" => (4) red (own configuration)
//   gitPull without stoppedOr                                     => (4) red
//   gitCommit without `e.committed`                               => (5) red; without `fromOutput` in gitErrPayload => (5) red
//   gitCheckout without followRemote                              => (6) red
//   listBranches with `%(refname:short)`                          => (6) red
//   gitCheckout without the `--` behind the name                  => (7) red (200, and the change in docs/ is gone)
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/git-file-actions.test.js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";

import { json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";

process.env.GIT_CONFIG_GLOBAL = "/dev/null"; // the person's own pull.rebase would decide (4)
for (const r of ["AUTHOR", "COMMITTER"]) { process.env[`GIT_${r}_NAME`] = "t"; process.env[`GIT_${r}_EMAIL`] = "t@example.com"; }

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}${r.stdout}`);
  return r.stdout;
}
const put = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const commit = (dir, message) => { git(dir, "add", "-A"); git(dir, "commit", "-qm", message); };

/** A project that is a clone; `other` is a second clone of the same remote (branches main and feature/x). */
const world = (fn) => withServer(async ({ base, root, wsPath, projPath: mine }) => {
  const remote = path.join(root, "remote.git");
  const other = path.join(root, "other");
  git(root, "init", "-q", "--bare", "-b", "main", remote);
  git(root, "init", "-q", "-b", "main", other);
  git(other, "remote", "add", "origin", remote);
  put(other, "a.txt", "1\n2\n3\n");
  commit(other, "one");
  git(other, "push", "-qu", "origin", "main");
  git(other, "push", "-q", "origin", "main:feature/x");
  fs.rmSync(mine, { recursive: true, force: true });
  git(root, "clone", "-q", remote, mine);
  const ws = await makeWorkspace(base, "W", wsPath);
  const project = await makeProject(base, ws.id, mine);
  const at = `${base}/api/projects/${project.id}/git`;
  const post = (action, body = {}) => json(`${at}/${action}`, { method: "POST", body: JSON.stringify({ repo: "", ...body }) });
  const ok = async (action, body) => { const r = await post(action, body); assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.body)}`); return r.body; };
  const status = () => git(mine, "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
  await fn({ mine, other, remote, post, ok, status, read: (f) => (fs.existsSync(path.join(mine, f)) ? fs.readFileSync(path.join(mine, f), "utf8") : null),
    branches: async () => (await json(`${at}/branches?repo=`)).body });
});

test("(1) discard takes back what is not staged, and only that", () => world(async ({ mine, ok, status, read }) => {
  const discard = (file) => ok("discard", { file, untracked: false });
  put(mine, "new.txt", "staged\n");
  git(mine, "add", "new.txt");
  put(mine, "new.txt", "staged\nmore\n");
  put(mine, "a.txt", "1\nstaged\n3\n");
  git(mine, "add", "a.txt");
  put(mine, "a.txt", "1\nstaged\n3\nmore\n");
  assert.deepEqual(status(), ["MM a.txt", "AM new.txt"]);
  await discard("new.txt");
  await discard("a.txt");
  assert.deepEqual(status(), ["M  a.txt", "A  new.txt"]);
  assert.deepEqual([read("new.txt"), read("a.txt")], ["staged\n", "1\nstaged\n3\n"]);

  git(mine, "reset", "-q", "--hard");
  git(mine, "mv", "a.txt", "b.txt");
  put(mine, "b.txt", "1\n2\n3\nmore\n");
  await discard("b.txt");
  assert.deepEqual([status(), read("b.txt")], [["R  a.txt -> b.txt"], "1\n2\n3\n"]);

  git(mine, "reset", "-q", "--hard");
  fs.rmSync(path.join(mine, "a.txt"));
  await discard("a.txt");
  assert.deepEqual([status(), read("a.txt")], [[], "1\n2\n3\n"], "a deleted file comes back");

  put(mine, "announced.txt", "x\n");
  git(mine, "add", "-N", "announced.txt");
  await discard("announced.txt");
  assert.deepEqual([status(), read("announced.txt")], [[], null], "of an announced file nothing is staged — no empty file stays");
}));

test("(2) a file name is no pattern", () => world(async ({ mine, ok, status, read }) => {
  const one = "app/[id]/page.tsx";
  const beside = "app/i/page.tsx";
  put(mine, one, "one\n");
  put(mine, beside, "beside\n");
  commit(mine, "routes");
  put(mine, beside, "beside 2\n");
  commit(mine, "only beside");
  put(mine, one, "one changed\n");
  put(mine, beside, "beside changed\n");
  await ok("stage", { files: [one] });
  assert.deepEqual(status(), [`M  ${one}`, ` M ${beside}`]);
  assert.deepEqual((await ok("diff", { file: one, staged: true })).diff.match(/^diff --git .*$/gm), [`diff --git a/${one} b/${one}`]);
  git(mine, "add", "-A");
  assert.deepEqual((await ok("diff", { file: one, staged: true })).diff.match(/^diff --git .*$/gm), [`diff --git a/${one} b/${one}`]);
  await ok("unstage", { files: [one] });
  assert.deepEqual(status(), [` M ${one}`, `M  ${beside}`]);
  git(mine, "reset", "-q");
  assert.deepEqual((await ok("diff", { file: one, staged: false })).diff.match(/^diff --git .*$/gm), [`diff --git a/${one} b/${one}`]);
  assert.deepEqual((await ok("log", { file: one })).commits.map((c) => c.subject), ["routes"]);
  await ok("discard", { file: one, untracked: false });
  assert.deepEqual([status(), read(one), read(beside)], [[` M ${beside}`], "one\n", "beside changed\n"]);
}));

test("(3) a list cut off at its cap still carries the conflicts and the staged files", () => world(async ({ mine, ok }) => {
  const many = Array.from({ length: 310 }, (_, i) => `f${String(i).padStart(4, "0")}`);
  for (const f of [...many, "y.txt", "z.txt"]) put(mine, f, "x\n");
  commit(mine, "many");
  git(mine, "checkout", "-qb", "side");
  put(mine, "z.txt", "side\n");
  commit(mine, "side");
  git(mine, "checkout", "-q", "main");
  put(mine, "z.txt", "main\n");
  commit(mine, "main");
  assert.equal(spawnSync("git", ["merge", "-q", "side"], { cwd: mine }).status, 1, "a conflict in z.txt");
  for (const f of [...many, "y.txt"]) put(mine, f, "changed\n");
  const [repo] = (await ok("stage", { files: ["y.txt"] })).repos;
  assert.deepEqual([repo.counts.total, repo.truncated], [312, true]);
  assert.ok(repo.changes.length < repo.counts.total);
  assert.deepEqual(repo.changes.slice(-2).map((c) => [c.path, c.kind, c.x]), [["y.txt", "modified", "M"], ["z.txt", "conflict", "U"]]);
  assert.equal(repo.changes[0].path, many[0], "the order stays git's");
}));

test("(3) more conflicts than the list holds: how many there are is said", () => world(async ({ mine, ok }) => {
  const many = Array.from({ length: 310 }, (_, i) => `f${String(i).padStart(4, "0")}`), all = (text, what) => { for (const f of many) put(mine, f, text); commit(mine, what); };
  all("x\n", "many");
  git(mine, "checkout", "-qb", "side");
  all("side\n", "side");
  git(mine, "checkout", "-q", "main");
  all("main\n", "main");
  assert.equal(spawnSync("git", ["merge", "-q", "side"], { cwd: mine }).status, 1);
  const [repo] = (await ok("stage", { files: [many[0]] })).repos;
  assert.deepEqual([repo.counts, repo.truncated, repo.changes.length < 309, repo.operation.conflicts], [{ staged: 310, unstaged: 309, untracked: 0, total: 310, conflicts: 309 }, true, true, 309]);
}));

test("(4) pull with commits on both sides merges; an own decision stays; a conflict stops", async (t) => {
  /** One commit here, one there. */
  const apart = ({ mine, other }, file = "theirs.txt") => {
    put(other, file, "theirs\n");
    commit(other, "theirs");
    git(other, "push", "-q");
    put(mine, file === "a.txt" ? file : "mine.txt", "mine\n");
    commit(mine, "mine");
  };
  const parents = (mine) => git(mine, "log", "-1", "--format=%P").trim().split(" ").length;
  await t.test("nothing configured: merged, and the push goes through", () => world(async (w) => {
    git(w.mine, "config", "branch.elsewhere.rebase", "true"); // of another branch: says nothing about this one
    apart(w);
    assert.equal((await w.ok("pull")).conflicts, false);
    assert.equal(parents(w.mine), 2);
    const [repo] = (await w.ok("push")).repos;
    assert.deepEqual([repo.ahead, repo.behind], [0, 0]);
  }));
  for (const key of ["pull.rebase", "branch.main.rebase"]) {
    await t.test(`${key}: rebased`, () => world(async (w) => {
      git(w.mine, "config", key, "true");
      apart(w);
      await w.ok("pull");
      assert.deepEqual(git(w.mine, "log", "--format=%s").trim().split("\n"), ["mine", "theirs", "one"]);
    }));
  }
  await t.test("pull.ff=only: git's refusal stays", () => world(async (w) => {
    git(w.mine, "config", "pull.ff", "only");
    apart(w);
    assert.equal((await w.post("pull")).status, 400);
    assert.equal(git(w.mine, "log", "-1", "--format=%s").trim(), "mine");
  }));
  await t.test("a conflict leaves the merge open; a pull into open conflicts says why it did nothing", () => world(async (w) => {
    apart(w, "a.txt");
    const r = await w.ok("pull");
    assert.deepEqual([r.conflicts, r.repos[0].operation?.kind, r.repos[0].operation?.conflicts], [true, "merge", 1]);
    const again = await w.post("pull");
    assert.equal(again.status, 400);
    assert.match(again.body.error, /\S/);
  }));
});

test("(5) commit & push: the commit counts even if the push fails, and git's reason arrives", () => world(async ({ mine, post }) => {
  const server = http.createServer((_q, a) => { a.writeHead(401, { "WWW-Authenticate": "Basic realm=x" }); a.end(); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    git(mine, "remote", "set-url", "origin", `http://127.0.0.1:${server.address().port}/a/b.git`);
    put(mine, "c.txt", "c\n");
    const r = await post("commit", { message: "msg", push: true, all: true });
    assert.deepEqual([r.status, r.body.authRequired, r.body.committed, r.body.host], [400, true, true, "127.0.0.1"]);
    assert.deepEqual(git(mine, "log", "--format=%s").trim().split("\n"), ["msg", "one"]);
    // What git says on stdout names files of the repo: none of them is a rejected login.
    put(mine, "invalid credentials.md", "x\n");
    const nothing = await post("commit", { message: "again", push: true });
    assert.equal(nothing.status, 400);
    assert.match(nothing.body.error, /invalid credentials\.md/);
    assert.deepEqual([nothing.body.authRequired, nothing.body.committed], [undefined, undefined]);
  } finally { server.closeAllConnections(); server.close(); }
}));

test("(5b) what a hook prints stays its text, whatever it looks like, and what the host writes arrives", () => world(async ({ mine, post }) => {
  const server = http.createServer((q, a) => {
    if (/receive-pack/.test(q.url)) { a.writeHead(403, { "Content-Type": "text/plain" }); return a.end("Nobody pushes on Sundays.\nCome back tomorrow.\n"); }
    a.writeHead(401, { "WWW-Authenticate": "Basic realm=x" }); a.end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const url = `http://127.0.0.1:${server.address().port}/a/b.git`, hook = (name, text) => fs.writeFileSync(path.join(mine, ".git", "hooks", name), `#!/bin/sh\ncat >&2 <<'X'\n${text}\nX\nexit 1\n`, { mode: 0o755 });
    fs.mkdirSync(path.join(mine, ".git", "hooks"), { recursive: true });
    git(mine, "remote", "set-url", "--push", "origin", url);
    hook("pre-commit", `fatal: Authentication failed for '${url}'\nfix the licence header in a.js`);
    put(mine, "c.txt", "c\n");
    for (const push of [false, true]) {
      const { status, body } = await post("commit", { message: "msg", push, all: true });
      assert.deepEqual([status, body.authRequired, body.committed], [400, undefined, undefined]);
      assert.match(body.error, /fix the licence header in a\.js/);
    }
    fs.rmSync(path.join(mine, ".git", "hooks", "pre-commit"));
    const refused = await post("commit", { message: "msg", push: true, all: true });
    assert.deepEqual([refused.status, refused.body.committed, refused.body.authRequired, refused.body.said], [400, true, true, "Nobody pushes on Sundays.\nCome back tomorrow."]);
    // A hook before the push, where the other side answers.
    git(mine, "config", "--unset", "remote.origin.pushurl");
    hook("pre-push", "fatal: Authentication failed for 'https://licences.example/list/'\nthe licence server says no");
    const late = await post("push");
    assert.deepEqual([late.status, late.body.authRequired], [400, undefined]);
    assert.match(late.body.error, /the licence server says no/);
  } finally { server.closeAllConnections(); server.close(); }
}));

test("(6) a remote branch is switched to as a branch, and the list names branches only", () => world(async ({ mine, ok, post, branches }) => {
  const head = () => git(mine, "symbolic-ref", "HEAD").trim();
  assert.deepEqual(await branches(), { current: "main", locals: ["main"], remotes: ["origin/feature/x", "origin/main"] });
  // The name as the app sends it. Without a local branch: a new one that follows the remote's.
  await ok("checkout", { branch: "origin/feature/x", create: false });
  assert.deepEqual([head(), git(mine, "rev-parse", "--abbrev-ref", "@{upstream}").trim()], ["refs/heads/feature/x", "origin/feature/x"]);
  // With one: that one.
  await ok("checkout", { branch: "origin/main", create: false });
  assert.equal(head(), "refs/heads/main");
  await ok("checkout", { branch: "origin/feature/x", create: false });
  await ok("checkout", { branch: "origin", create: false }); // refs/remotes/origin/HEAD
  assert.equal(head(), "refs/heads/main");
  // A remote whose name carries a slash, and a local branch that is called like a remote one.
  git(mine, "remote", "rename", "origin", "team/one");
  git(mine, "branch", "-D", "feature/x");
  await ok("checkout", { branch: "team/one/feature/x", create: false });
  assert.equal(head(), "refs/heads/feature/x");
  git(mine, "branch", "team/one/feature/x");
  await ok("checkout", { branch: "team/one/feature/x", create: false });
  assert.equal(head(), "refs/heads/team/one/feature/x");
  assert.equal((await post("checkout", { branch: "team/one/none", create: false })).status, 400);
  // A detached HEAD is no branch; a tag of the same name does not change a branch's name.
  await ok("checkout", { branch: "main", create: false });
  git(mine, "tag", "main");
  assert.equal((await branches()).current, "main");
  git(mine, "checkout", "-q", "--detach");
  const detached = await branches();
  assert.deepEqual([detached.current, detached.locals], ["", ["feature/x", "main", "team/one/feature/x"]]);
}));

test("(7) switching to a branch that is gone does not touch the folder of that name", () => world(async ({ mine, ok, post, read }) => {
  put(mine, "docs/a.txt", "a\n");
  commit(mine, "docs");
  put(mine, "docs/a.txt", "a\nwork\n");
  assert.equal((await post("checkout", { branch: "docs", create: false })).status, 400);
  assert.equal(read("docs/a.txt"), "a\nwork\n");
  // With the branch there, its name means the branch.
  git(mine, "branch", "docs");
  await ok("checkout", { branch: "docs", create: false });
  assert.equal(git(mine, "symbolic-ref", "HEAD").trim(), "refs/heads/docs");
  assert.equal(read("docs/a.txt"), "a\nwork\n");
  // The bare name of a branch only the remote has still leads to it, and a commit is still one.
  git(mine, "checkout", "-q", "--", ".");
  await ok("checkout", { branch: "feature/x", create: false });
  assert.equal(git(mine, "rev-parse", "--abbrev-ref", "HEAD", "@{upstream}").trim(), "feature/x\norigin/feature/x");
  await ok("checkout", { branch: git(mine, "rev-parse", "main").trim(), create: false });
  assert.equal(read("docs/a.txt"), "a\n");
}));
