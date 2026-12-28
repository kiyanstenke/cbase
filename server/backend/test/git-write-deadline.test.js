// How long a git call of the code view may take (runtime/git-run.js gitDeadline, used in git.js `git`/`gitStdin`): short only for the
// subcommands that are known to read — a writing one ended after six seconds left half a checkout, or a commit whose hooks had run,
// and the view said "failed".
//   (1) The verdict per subcommand: reading by name, everything else (also unknown) writing.
//   (2) Every writing action of git.js runs under WRITE_DEADLINE_MS, in the starter both ways share (B and project container).
//   (3) An action that IS ended says so (`cap`, part may be done, index.lock) and tries no second way; neither is it a conflict.
//   (4) The same in B, for a reading call and for one with stdin.
// COUNTER-TESTS (each shown red once):
//   git.js `git` with `opts.timeout || 6000`                    => (2) red
//   gitDeadline counting "stash" as reading                     => (1)(2) red
//   gitUnstage with `.catch(() => …)` for every error           => (3) red
//   stoppedOr (git-operation.js) without the question for `cap`  => (3) red
//   gitInB without `deadline`                                   => (4) red
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/git-write-deadline.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as git from "../electron/server/git.js";
import { READ_DEADLINE_MS, WRITE_DEADLINE_MS, gitDeadline } from "../electron/server/runtime/git-run.js";
import { openEscalations, setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { dockerKind, dockerProgram } from "../electron/server/projectbox/docker.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { gitLocation, realGit } from "./projectbox-git-scenario.mjs";

test("(1) reading by name, everything else is writing", () => {
  const read = [["status", "--porcelain"], ["-c", "a=b", "--literal-pathspecs", "diff", "--staged"], ["log", "-1"], ["stash", "list"], ["stash", "show", "-p", "x"], ["worktree", "list"],
    ["submodule", "status"], ["branch", "-r", "--format=x"], ["config", "--get", "k"], ["config", "--get-regexp", "--local", "^k"], ["remote", "-v"], ["remote", "get-url", "origin"], ["rev-parse", "HEAD"], ["cat-file", "blob", "x"]];
  const write = [["commit", "-m", "status"], ["add", "-A"], ["stash", "push"], ["stash", "pop"], ["stash"], ["checkout", "main"], ["-c", "a=b", "update-index"], ["worktree", "add", "x"],
    ["submodule", "update"], ["branch", "-D", "x"], ["branch", "new"], ["config", "k", "v"], ["remote", "add", "o", "u"], ["something-new"], []];
  for (const a of read) assert.deepEqual([gitDeadline(a).writing, gitDeadline(a).timeout], [false, READ_DEADLINE_MS], a.join(" "));
  for (const a of write) assert.deepEqual([gitDeadline(a).writing, gitDeadline(a).timeout], [true, WRITE_DEADLINE_MS], a.join(" "));
  assert.ok(WRITE_DEADLINE_MS >= 10 * 60_000);
});

async function withEnvironment(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
// A repo and a running (fake) project container over it.
async function unit(fn) {
  const fd = await fakeDocker();
  const o = gitLocation("cbase-git-write-");
  const name = `cbase-p-${path.basename(o.location).replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  try {
    await withEnvironment({ ...o.env, CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin, CBASE_IN_PROJECT_ESCALATION_MS: "200", GIT_TERMINAL_PROMPT: undefined }, async () => {
      execFileSync(fd.bin, ["run", "-d", "--name", name, ...Object.entries(o.containerEnv).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
      setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(o.location, "processes"), container: (i) => i.containerId });
      const root = path.join(o.location, "work");
      fs.mkdirSync(root);
      const g = (...args) => realGit(root, args, o.env);
      g("init", "-q", "-b", "main");
      fs.writeFileSync(path.join(root, "a.txt"), "one\n");
      g("add", "-A"); g("commit", "-q", "-m", "first");
      await fn({ root, g, opts: { instance: { projectId: "p1", instance: "main", identifier: "p1/main", containerId: name } } });
      await waitForTruthy(() => openEscalations() === 0, "escalations done");
    });
  } finally {
    setInProjectSeam(null);
    fd.cleanUp();
    fs.rmSync(o.location, { recursive: true, force: true });
  }
}
// setTimeout as commandRun and gitStdinInB call it: the values, and those of the writing deadline shortened to `short`.
async function deadlines(fn, short = null) {
  const real = globalThis.setTimeout;
  const values = [];
  globalThis.setTimeout = (f, ms, ...rest) => { values.push(ms); return real(f, ms === WRITE_DEADLINE_MS && short !== null ? short : ms, ...rest); };
  try { return { result: await fn().catch((e) => e), values }; } finally { globalThis.setTimeout = real; }
}

test("(2) every writing action runs under the long deadline — commit, stage, stash, checkout, merge, rebase, discard and the others", async () => {
  await unit(async ({ root, g, opts }) => {
    const put = (n, t) => fs.writeFileSync(path.join(root, n), t);
    const steps = [
      ["stage", () => { put("a.txt", "two\n"); return git.gitStage(root, "", ["a.txt"], opts); }, 1],
      ["unstage", () => git.gitUnstage(root, "", ["a.txt"], opts), 1],
      ["stash push", () => git.gitStashPush(root, "", opts), 1],
      ["stash pop", () => git.gitStashOp(root, "", "pop", "", opts), 1],
      ["commit", () => git.gitCommit(root, "", "second", { ...opts, all: true }), 2],
      ["discard file", () => { put("a.txt", "x\n"); return git.gitDiscard(root, "", "a.txt", opts); }, 1],
      ["discard all", () => { put("a.txt", "x\n"); return git.gitDiscard(root, "", "", { ...opts, all: true }); }, 2],
      ["apply", () => git.gitApply(root, "", "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-two\n+three\n", opts), 1],
      ["checkout -b", () => { g("reset", "-q", "--hard"); return git.gitCheckout(root, "", "side", { ...opts, create: true }); }, 1],
      ["checkout", () => git.gitCheckout(root, "", "main", opts), 1],
      ["merge", () => git.gitMerge(root, "", "side", opts), 1],
      ["rebase", () => git.gitRebase(root, "", "side", opts), 1],
      ["cherry-pick", () => { g("checkout", "-q", "side"); put("b.txt", "b\n"); g("add", "-A"); g("commit", "-q", "-m", "b"); const h = g("rev-parse", "HEAD").trim(); g("checkout", "-q", "main"); return git.gitCherryPick(root, "", h, opts); }, 1],
      ["abort of an open operation", () => {
        g("checkout", "-q", "-b", "other"); put("a.txt", "o\n"); g("commit", "-qam", "o"); g("checkout", "-q", "main"); put("a.txt", "m\n"); g("commit", "-qam", "m");
        assert.throws(() => g("merge", "other"));
        return git.gitMergeAbort(root, "", opts);
      }, 1],
      ["worktree add", () => git.gitWorktreeAdd(root, "", "../wt", "side", opts), 1],
      ["worktree remove", () => git.gitWorktreeRemove(root, "", "../wt", opts), 1],
    ];
    for (const [name, step, n] of steps) {
      const { result, values } = await deadlines(step);
      assert.equal(result?.ok, true, `${name}: ${result?.message || JSON.stringify(result)}`);
      assert.equal(values.filter((v) => v === WRITE_DEADLINE_MS).length, n, `${name}: ${JSON.stringify(values)}`);
    }
    // Without a remote push and pull fail — but not at a short deadline.
    for (const [name, step] of [["push", () => git.gitPush(root, "", null, opts)], ["pull", () => git.gitPull(root, "", null, opts)]]) {
      const { values } = await deadlines(step);
      assert.equal(values.filter((v) => v === WRITE_DEADLINE_MS).length, 1, `${name}: ${JSON.stringify(values)}`);
    }
    const { values } = await deadlines(() => git.listBranches(root, "", opts));
    assert.ok(!values.includes(WRITE_DEADLINE_MS) && values.includes(READ_DEADLINE_MS), "reading stays short");
  });
});

test("(3) an ended action says what that means, tries no second way and is no conflict", async () => {
  await unit(async ({ root, g, opts }) => {
    // The hook waits at a FIFO nobody opens: only the deadline ends the commit.
    const gate = path.join(root, "..", "gate");
    execFileSync("mkfifo", [gate]);
    fs.writeFileSync(path.join(root, ".git", "hooks", "pre-commit"), `#!/bin/sh\nread x < '${gate}'\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(root, "a.txt"), "two\n");
    g("add", "-A");
    const c = await deadlines(() => git.gitCommit(root, "", "never", opts), 1);
    assert.equal(c.result.cap, "deadline", c.result.message);
    assert.match(c.result.message, /git commit wurde nach 30 Minuten beendet\. Ein Teil kann schon geschehen sein.*index\.lock/);
    const u = await deadlines(() => git.gitUnstage(root, "", ["a.txt"], opts), 1);
    assert.equal(u.result.cap, "deadline");
    assert.equal(u.values.filter((v) => v === WRITE_DEADLINE_MS).length, 1, "a second way was tried after the first had been ended");
    const m = await deadlines(() => git.gitMerge(root, "", "main", opts), 1);
    assert.equal(m.result.cap, "deadline", JSON.stringify(m.result));
    // Also where the tree really is in conflict — from an earlier merge: the ended call did not stop at it.
    fs.rmSync(path.join(root, ".git", "hooks", "pre-commit"));
    g("commit", "-q", "-m", "two"); g("checkout", "-q", "-b", "other", "HEAD~1");
    fs.writeFileSync(path.join(root, "a.txt"), "three\n"); g("commit", "-q", "-am", "three");
    assert.deepEqual(await git.gitMerge(root, "", "main", opts), { ok: true, conflicts: true }, "a merge that stops at a conflict says so");
    for (const step of [() => git.gitMerge(root, "", "main", opts), () => git.gitRebase(root, "", "main", opts), () => git.gitCherryPick(root, "", g("rev-parse", "main").trim(), opts)]) {
      const x = await deadlines(step, 1);
      assert.equal(x.result.cap, "deadline", JSON.stringify(x.result));
    }
  });
});

test("(4) in B: an ended call carries `cap` and says it was ended — reading and with stdin", async () => {
  const o = gitLocation("cbase-git-write-b-");
  try {
    await withEnvironment(o.env, async () => {
      const root = path.join(o.location, "work");
      fs.mkdirSync(root);
      realGit(root, ["init", "-q", "-b", "main"], o.env);
      // A git in front of the real one that waits at a FIFO for `apply` and `for-each-ref`.
      const bin = path.join(o.location, "front");
      const gate = path.join(o.location, "gate");
      fs.mkdirSync(bin);
      execFileSync("mkfifo", [gate]);
      const next = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\ncase "$1" in apply|for-each-ref) read x < '${gate}';; esac\nexec '${next}' "$@"\n`, { mode: 0o755 });
      await withEnvironment({ PATH: `${bin}:${process.env.PATH}` }, async () => {
        const e = await git.codemapGit(root, ["for-each-ref"], { timeout: 1 }).catch((x) => x);
        assert.equal(e.cap, "deadline", String(e?.message ?? e));
        assert.match(e.message, /git for-each-ref dauerte länger als 0 Sekunden/);
        const a = await deadlines(() => git.gitApply(root, "", "x\n"), 1);
        assert.equal(a.result.cap, "deadline", a.result.message);
        assert.match(a.result.message, /git apply wurde nach 30 Minuten beendet/);
      });
    });
  } finally { fs.rmSync(o.location, { recursive: true, force: true }); }
});
