// A git action that outlives its request (server devtools/git-long-action.js): `api()` (lib/api/core.ts) treats 409 GIT_RUNNING as "wait"
// and hands the caller the action's own answer — a caller never sees it as a failure.
//   (1) GIT_RUNNING, once more GIT_RUNNING, then the answer; asked under the same scope, the chat's query dropped, the abort signal kept.
//   (2) The action's later error arrives like a direct one, with its fields; any other 409 stays an error at once.
//   (3) Seams: the address and the code are those of the server; the app asks the same way.
//   (4) The git bar rereads after a failed action.
// COUNTER-TESTS (each shown red once): core.ts without the loop => (1)(2) red; GitPane.swift asking another address => (3) red;
// GitSidebar.tsx without the refresh => (4) red.
// Run: node --test web/test/git-long-action.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(webDir, "..");
const read = (...p) => fs.readFileSync(path.join(repo, ...p), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-git-long-"));
fs.writeFileSync(path.join(tmp, "core.ts"), read("web", "src", "lib", "api", "core.ts"));
execFileSync(process.execPath, [path.join(webDir, "node_modules", "typescript", "bin", "tsc"), path.join(tmp, "core.ts"), "--outDir", path.join(tmp, "out"), "--module", "es2022",
  "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
fs.writeFileSync(path.join(tmp, "out", "package.json"), '{"type":"module"}');
const { api } = await import(pathToFileURL(path.join(tmp, "out", "core.js")).href);
fs.rmSync(tmp, { recursive: true, force: true });

async function withAnswers(answers, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push([opts.method ?? "GET", url, opts.signal ?? null]);
    const [status, body] = answers.shift();
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  try { await fn(calls); assert.equal(answers.length, 0, "an answer was never fetched"); } finally { globalThis.fetch = real; }
}
const RUNNING = [409, { code: "GIT_RUNNING", id: "a/1", action: "commit", error: "still working" }];

test("(1) GIT_RUNNING is waiting, not failing: the caller gets the action's own answer", async () => {
  await withAnswers([RUNNING, RUNNING, [200, { repos: [1] }]], async (calls) => {
    const { signal } = new AbortController();
    assert.deepEqual(await api("/api/projects/p1/git/commit?chat=c1", { method: "POST", body: "{}", signal }), { repos: [1] });
    assert.deepEqual(calls, [["POST", "/api/projects/p1/git/commit?chat=c1", signal], ["GET", "/api/projects/p1/git/action?id=a%2F1", signal], ["GET", "/api/projects/p1/git/action?id=a%2F1", signal]]);
  });
});

test("(2) the later error is the action's own; any other 409 is an error at once", async () => {
  await withAnswers([RUNNING, [400, { error: "the linter says no", authRequired: true }]], async () => {
    await assert.rejects(api("/api/workspaces/w1/git/stash/op", { method: "POST", body: "{}" }), (e) => e.message === "the linter says no" && e.authRequired === true && e.httpStatus === 400);
  });
  await withAnswers([[409, { code: "COPY_NOT_READY", id: "x", error: "not ready" }]], async () => {
    await assert.rejects(api("/api/projects/p1/git/commit", { method: "POST", body: "{}" }), (e) => e.code === "COPY_NOT_READY");
  });
});

test("(3) seams: address and code are the server's, and the app waits the same way", () => {
  const route = read("server", "backend", "electron", "server", "devtools", "code-route.js");
  assert.ok(route.includes('if (sub === "/git/action" && m === "GET")') && route.includes('url.searchParams.get("id")'), "the server does not know the address");
  assert.ok(read("server", "backend", "electron", "server", "devtools", "git-long-action.js").includes('code: "GIT_RUNNING", id, action,'), "the server's code");
  const pane = read("mobile", "CbaseMobile", "Code", "GitPane.swift");
  assert.ok(pane.includes('e.code == "GIT_RUNNING"') && pane.includes('client.get("\\(apiBase)/git/action", query: [URLQueryItem(name: "id", value: id)])'), "the app shows a running action as failed");
  assert.ok(pane.includes("takeOver(try await answer(path, body: body))"), "the app's actions do not go through it");
});

test("(4) after a failed action the git bar shows what is there", () => {
  const bar = read("web", "src", "components", "GitSidebar.tsx");
  const act = bar.slice(bar.indexOf("const act = useCallback<Act>"), bar.indexOf("const performAction"));
  assert.match(act, /catch \(e\) \{[\s\S]*refresh\(\)\.catch\(\(\) => \{\}\);\s*throw e;/);
});
