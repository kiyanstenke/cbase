// Expressions someone else wrote never hold the event loop (runtime/bounded-work.js + bounded-worker.js): the editor's full-text
// search (files.js searchFiles, POST …/files/search) and the matching of the models' Grep run in a worker thread with a deadline.
//
//   (1) While a search with endless backtracking runs, the backend answers other requests; at the deadline the search answers 400 with
//       a message that says so — no empty result —, and the next search works.
//   (2) A client that leaves ends its search: the thread is free for the next one long before the deadline. A full lane of searches
//       does not take the thread of a model's Grep.
//   (3) A model's Grep with endless backtracking leaves the event loop free.
//   (4) A search with a limit (a converted project) gives the same answer as one without, locks of the area included, and falls under
//       the same deadline.
//   (5) Searches one after the other share one thread.
//
// `(a+)+$` against 40 `a` and a `!` needs 2^40 steps: it never ends by itself. Nothing here waits for a duration — an event decides,
// and where the deadline must not be it, it is ten minutes.
//
// COUNTER-TESTS (each shown red, then restored): bounded-worker.js `search` called directly in files.js searchFiles (no thread) => (1)
//   red, the file ends at its own cap; bounded-work.js without the "abort" listener => (2) red; one lane for all kinds => (2) red;
//   bounded-worker.js withLocks(area.roots, []) => (4) red; keepThread always terminating => (5) red.
//
// Run: node --test --test-timeout=60000 server/backend/test/bounded-work.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { searchFiles } from "../electron/server/files.js";
import { runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { boundedCounts } from "../electron/server/runtime/bounded-work.js";
import { withLocks } from "../electron/server/runtime/real-path.js";
import { ok as json, makeWorkspace, withServer } from "./server-harness.mjs";

const NEVER = { query: "^(a+)+$", regex: true };
const ROW = `${"a".repeat(40)}!\n`;
const TOO_LONG = /stopped after|abgebrochen/;
const put = (root, rel, content) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
const turn = () => new Promise((r) => setImmediate(r));
const until = async (check) => { while (!check()) await turn(); };

async function withDeadline(name, ms, fn) {
  const saved = process.env[name];
  process.env[name] = String(ms);
  try { return await fn(); } finally { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; }
}
async function withFolder(fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-bounded-")));
  try { return await fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
async function withProject(fn) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "BW", wsPath);
    const dir = path.join(wsPath, "shop");
    put(dir, "evil.txt", ROW);
    put(dir, "good.txt", "needle\n");
    const proj = await json(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "shop", path: dir }) });
    const search = (body, init = {}) => fetch(`${base}/api/projects/${proj.id}/files/search`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...init });
    await fn({ base, dir, search });
  });
}

test("(1) a search that never ends does not hold the backend and ends at the deadline with a message", { timeout: 60_000 }, async () => {
  await withProject(({ base, search }) => withDeadline("CBASE_SEARCH_DEADLINE_MS", 1_500, async () => {
    const before = boundedCounts.search;
    let settled = false;
    const never = search(NEVER).finally(() => { settled = true; });
    await until(() => boundedCounts.search > before);
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    assert.equal(settled, false, "the backend answered while the search was running");
    const r = await never;
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, TOO_LONG);
    const good = await (await search({ query: "needle" })).json();
    assert.deepEqual(good.results.map((x) => x.path), ["good.txt"]);
  }));
});

test("(2) a client that leaves frees the thread; a full lane of searches leaves the models' tools theirs", { timeout: 60_000 }, async () => {
  await withProject(({ dir, search }) => withDeadline("CBASE_SEARCH_DEADLINE_MS", 600_000, async () => {
    const before = boundedCounts.search;
    const clients = [0, 1, 2].map(() => new AbortController());
    const gone = clients.map((c) => assert.rejects(search(NEVER, { signal: c.signal }), { name: "AbortError" }));
    await until(() => boundedCounts.search === before + 3);
    const waiting = search({ query: "needle" });
    const grep = await runBuiltinTool("Grep", { pattern: "needle", output_mode: "files_with_matches" }, { cwd: dir, addDirs: [], env: process.env });
    assert.match(grep.content, /good\.txt/);
    assert.equal(boundedCounts.search, before + 3, "the fourth search waits for a thread");
    clients[1].abort();
    assert.equal((await (await waiting).json()).count, 1);
    for (const c of clients) c.abort();
    await Promise.all(gone);
    // All three places are free again, not only the one: three more run at once.
    assert.deepEqual(await Promise.all([1, 2, 3].map(async () => (await (await search({ query: "needle" })).json()).count)), [1, 1, 1]);
  }));
});

test("(3) a model's Grep that never ends leaves the event loop free", { timeout: 60_000 }, () => withFolder((root) => withDeadline("CBASE_REGEX_DEADLINE_MS", 1_000, async () => {
  put(root, "evil.txt", ROW);
  const before = boundedCounts.rows;
  let settled = false;
  const grep = runBuiltinTool("Grep", { pattern: NEVER.query }, { cwd: root, addDirs: [], env: process.env }).finally(() => { settled = true; });
  await until(() => boundedCounts.rows > before);
  await turn();
  assert.equal(settled, false);
  const r = await grep;
  assert.equal(r.isError, true);
  assert.match(r.content, /deadline of 1000 ms/);
})));

test("(4) with a limit: the same answer, locks included, the same deadline", { timeout: 60_000 }, () => withFolder(async (root) => {
  put(root, "src/a.ts", "foo foo\r\nbar\nfoo\n");
  put(root, "src/B.ts", "a foo\n");
  put(root, "gen/c.ts", "foo\n");
  put(root, "bin.dat", "foo\0");
  put(root, ".gitignore", "gen/\n");
  const limit = () => withLocks([root], []);
  for (const f of [{ query: "foo" }, { query: "FOO", caseSensitive: true }, { query: "fo+$", regex: true }, { query: "foo", exclusions: false, include: "*.ts" }, { query: "foo", exclude: "B.*", open: ["src/new.ts", "gen/x.ts"] }]) {
    assert.deepEqual(await searchFiles(root, f, { limit }), await searchFiles(root, f), JSON.stringify(f));
  }
  assert.equal((await searchFiles(root, { query: "foo" }, { limit })).count, 4);
  await assert.rejects(searchFiles(root, { query: "foo" }, { limit: () => withLocks([root], [root]) }), { code: "EOUTSIDE" }, "the lock travels to the thread");
  put(root, "evil.txt", ROW);
  await withDeadline("CBASE_SEARCH_DEADLINE_MS", 1_000, () => assert.rejects(searchFiles(root, NEVER, { limit }), TOO_LONG));
}));

test("(5) searches one after the other share one thread", { timeout: 60_000 }, () => withFolder(async (root) => {
  put(root, "a.txt", "foo\n");
  await searchFiles(root, { query: "foo" });
  const before = boundedCounts.threads;
  for (let i = 0; i < 5; i++) assert.equal((await searchFiles(root, { query: "foo" })).count, 1);
  assert.equal(boundedCounts.threads, before);
}));
