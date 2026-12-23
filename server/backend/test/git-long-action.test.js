// A writing git action that outlives its request (devtools/git-long-action.js): the clients used to show "failed" — after the tunnel's
// 100 s or the app's 45 s — while git went on.
//   (1) After the answer time the action answers 409 GIT_RUNNING with an id and a sentence that does not claim a failure; asking under
//       the id gives the same again until git is finished, then exactly the action's own answer — here the fresh tree with 200.
//   (2) An action that fails late delivers its error under the id, with the status and text of the hook.
//   (3) A short action answers as ever; an unknown id and one of another folder answer 410 GIT_ACTION_UNKNOWN.
// COUNTER-TESTS (each shown red once):
//   code-route.js without runGitAction (the action answers when it is done)     => (1) red (the test's gate never opens: ripcord)
//   git-long-action.js answering GIT_RUNNING without keeping the later answer   => (1)(2) red
//   gitActionAnswer without the comparison of the root                         => (3) red
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/git-long-action.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { setAnswerAfter } from "../electron/server/devtools/git-long-action.js";
import { json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";
import { RIPCORD_MS } from "./ripcord.mjs";

const IDENT = ["-c", "user.name=cbase Test", "-c", "user.email=test@cbase.invalid"];
const git = (cwd, ...args) => execFileSync("git", [...IDENT, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const post = (url, body) => json(url, { method: "POST", body: JSON.stringify(body) });

// A project that is a repo with one staged change and a pre-commit hook that waits at a FIFO: `open(word)` lets it go on, "no" fails.
async function withRepo(fn) {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Long", wsPath);
    const proj = await makeProject(base, ws.id, projPath, "Till");
    git(projPath, "init", "-q", "-b", "main");
    git(projPath, "config", "user.name", "cbase Test"); git(projPath, "config", "user.email", "test@cbase.invalid");
    fs.writeFileSync(path.join(projPath, "a.txt"), "one\n");
    git(projPath, "add", "a.txt"); git(projPath, "commit", "-q", "-m", "first");
    fs.writeFileSync(path.join(projPath, "a.txt"), "two\n");
    git(projPath, "add", "a.txt");
    const gate = path.join(projPath, ".git", "gate");
    execFileSync("mkfifo", [gate]);
    fs.writeFileSync(path.join(projPath, ".git", "hooks", "pre-commit"), `#!/bin/sh\nread x < '${gate}'\n[ "$x" != no ] || { echo "the linter says no" >&2; exit 1; }\n`, { mode: 0o755 });
    const open = async (word) => { const fh = await fs.promises.open(gate, "w"); try { await fh.write(`${word}\n`); } finally { await fh.close(); } };
    try { await fn({ route: `${base}/api/projects/${proj.id}`, wsRoute: `${base}/api/workspaces/${ws.id}`, projPath, open }); } finally { setAnswerAfter(null); }
  });
}

test("(1) a commit whose hook takes long: GIT_RUNNING instead of a failure, then its own answer under the id", { timeout: RIPCORD_MS }, async () => {
  await withRepo(async ({ route, projPath, open }) => {
    setAnswerAfter(1);
    const r = await post(`${route}/git/commit`, { repo: "", message: "second" });
    assert.deepEqual([r.status, r.body.code, r.body.action], [409, "GIT_RUNNING", "commit"], JSON.stringify(r.body));
    assert.match(r.body.error, /arbeitet noch/);
    const again = await json(`${route}/git/action?id=${r.body.id}`);
    assert.deepEqual([again.status, again.body.code, again.body.id], [409, "GIT_RUNNING", r.body.id]);
    assert.equal(git(projPath, "log", "--format=%s"), "first", "git is still waiting in the hook");
    setAnswerAfter(null);
    const waiting = json(`${route}/git/action?id=${r.body.id}`);
    await open("yes");
    const end = await waiting;
    assert.equal(end.status, 200, JSON.stringify(end.body));
    assert.equal(end.body.repos[0].lastCommit.subject, "second", "the answer is the fresh tree");
    assert.equal(git(projPath, "log", "-1", "--format=%s"), "second");
    assert.deepEqual((await json(`${route}/git/action?id=${r.body.id}`)).body.repos[0].lastCommit, end.body.repos[0].lastCommit, "a lost answer can be fetched again");
  });
});

test("(2) an action that fails late delivers its error under the id", { timeout: RIPCORD_MS }, async () => {
  await withRepo(async ({ route, projPath, open }) => {
    setAnswerAfter(1);
    const r = await post(`${route}/git/commit`, { repo: "", message: "second" });
    assert.equal(r.body.code, "GIT_RUNNING");
    setAnswerAfter(null);
    const waiting = json(`${route}/git/action?id=${r.body.id}`);
    await open("no");
    const end = await waiting;
    assert.deepEqual([end.status, end.body.error, end.body.code], [400, "the linter says no", undefined]);
    assert.equal(git(projPath, "log", "--format=%s"), "first");
  });
});

test("(3) a short action answers as ever; an unknown id and one from another folder are 410", { timeout: RIPCORD_MS }, async () => {
  await withRepo(async ({ route, wsRoute, open }) => {
    const s = await post(`${route}/git/unstage`, { repo: "", all: true });
    assert.deepEqual([s.status, s.body.repos[0].counts.staged], [200, 0]);
    await post(`${route}/git/stage`, { repo: "", all: true });
    const none = await json(`${route}/git/action?id=nothing`);
    assert.deepEqual([none.status, none.body.code], [410, "GIT_ACTION_UNKNOWN"]);
    setAnswerAfter(1);
    const r = await post(`${route}/git/commit`, { repo: "", message: "second" });
    assert.equal(r.body.code, "GIT_RUNNING");
    const foreign = await json(`${wsRoute}/git/action?id=${r.body.id}`);
    assert.deepEqual([foreign.status, foreign.body.code], [410, "GIT_ACTION_UNKNOWN"]);
    setAnswerAfter(null);
    const waiting = json(`${route}/git/action?id=${r.body.id}`);
    await open("yes");
    assert.equal((await waiting).status, 200);
  });
});
