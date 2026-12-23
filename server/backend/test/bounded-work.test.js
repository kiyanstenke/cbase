// Expressions someone else wrote never hold the event loop (runtime/bounded-work.js + bounded-worker.js): the editor's full-text
// search (files.js searchFiles, POST …/files/search) and the matching of the models' Grep run in a worker thread with a deadline.
//
//   (1) While a search with endless backtracking runs, the backend answers other requests; at the deadline a search answers 400 with a
//       message that says so — no empty result.
//   (2) A client that leaves ends its search, and the thread is free for the next one. A full lane of searches does not take the
//       thread of a model's Grep.
//   (3) A model's Grep with endless backtracking leaves the event loop free, and the stop of the run ends it: at once while it
//       matches, before the first file is read when the stop came earlier.
//   (4) A search with a limit (a converted project) gives the same answer as one without, locks of the area included, and falls under
//       the same deadline.
//   (5) Searches one after the other share one thread.
//   (6) An aborted search that still waits for a thread answers at once and neither takes nor gives away a place.
//   (7) With a limit the walk does not follow a file that is swapped for a link between the listing and the opening.
//   (8) The deadline of an expression counts from the matching, not from the arrival and the splitting of the text; the time of
//       each file adds up in the budget of the tool round, however far each one stays below it.
//   (9) A Grep on the local server skips a file above the cap and says so, as it does in a converted project.
//
// `(a+)+$` against 40 `a` and a `!` needs 2^40 steps: it never ends by itself. Nothing here waits for a duration — an event decides.
// Where the deadline must not be what ends something, it is ten minutes; where it is what is tested, nothing else depends on it.
//
// COUNTER-TESTS (each shown red, then restored; "cap" = the file ends at its own time limit):
//   files.js searchFiles calling the core directly => (1) cap; `limited: false` => (4) red;
//   bounded-work.js without the "abort" listener of a running piece => (2) cap; one lane for all kinds => (2) cap; `leave` without the
//     rejection => (6) cap, without `lane.waiting.delete(go)` => (6) cap; keepThread always terminating => (5) red;
//     `task.begin()` when the work is sent => (8) red;
//   bounded-worker.js withLocks(area.roots, []) => (4) red; `open()` -> fs.openSync(abs) => (7) red; `begins()` before the split => (8) red;
//   tool-runtime.js regexRows without `signal` => (3) cap; the file loop without the look at `signal` => (3) red;
//     `deadline.consumed += r.ms` removed => (8) red; `read` without the cap => (9) red.
//
// Run: node --test --test-timeout=60000 server/backend/test/bounded-work.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { searchFiles } from "../electron/server/files.js";
import { newRegexDeadline, runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { boundedCounts, boundedWork } from "../electron/server/runtime/bounded-work.js";
import { WORK } from "../electron/server/runtime/bounded-worker.js";
import { READ_MAX } from "../electron/server/runtime/fileAccess.js";
import { withLocks } from "../electron/server/runtime/real-path.js";
import { ok as json, makeWorkspace, withServer } from "./server-harness.mjs";

const NEVER = { query: "^(a+)+$", regex: true };
const ROW = `${"a".repeat(40)}!\n`;
const TEN_MINUTES = 600_000;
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
  await withProject(async ({ base, search }) => {
    await withDeadline("CBASE_SEARCH_DEADLINE_MS", TEN_MINUTES, async () => {
      const before = boundedCounts.search;
      const client = new AbortController();
      let settled = false;
      const never = assert.rejects(search(NEVER, { signal: client.signal }), { name: "AbortError" }).finally(() => { settled = true; });
      await until(() => boundedCounts.search > before);
      assert.equal((await fetch(`${base}/api/health`)).status, 200);
      assert.equal(settled, false, "the backend answered while the search was running");
      client.abort();
      await never;
    });
    const r = await withDeadline("CBASE_SEARCH_DEADLINE_MS", 100, () => search(NEVER));
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, TOO_LONG);
  });
});

test("(2) a client that leaves frees the thread; a full lane of searches leaves the models' tools theirs", { timeout: 60_000 }, async () => {
  await withProject(({ dir, search }) => withDeadline("CBASE_SEARCH_DEADLINE_MS", TEN_MINUTES, async () => {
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

test("(3) a model's Grep that never ends leaves the event loop free and ends with the stop of the run", { timeout: 60_000 }, () => withFolder((root) => withDeadline("CBASE_REGEX_DEADLINE_MS", TEN_MINUTES, async () => {
  put(root, "evil.txt", ROW);
  const stop = new AbortController();
  const ctx = { cwd: root, addDirs: [], env: process.env, signal: stop.signal };
  const before = boundedCounts.rows;
  let settled = false;
  const grep = runBuiltinTool("Grep", { pattern: NEVER.query }, ctx).finally(() => { settled = true; });
  await until(() => boundedCounts.rows > before);
  await turn();
  assert.equal(settled, false);
  stop.abort();
  const r = await grep;
  assert.equal(r.isError, true);
  assert.match(r.content, /Aborted\./);

  const original = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (p, ...rest) => { if (String(p).startsWith(root)) reads++; return original(p, ...rest); };
  try { assert.match((await runBuiltinTool("Grep", { pattern: "x" }, ctx)).content, /Aborted\./); } finally { fs.readFileSync = original; }
  assert.equal(reads, 0, "a stopped run reads no further file");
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
  await withDeadline("CBASE_SEARCH_DEADLINE_MS", 100, () => assert.rejects(searchFiles(root, NEVER, { limit }), TOO_LONG));
}));

test("(5) searches one after the other share one thread", { timeout: 60_000 }, () => withFolder(async (root) => {
  put(root, "a.txt", "foo\n");
  await searchFiles(root, { query: "foo" });
  const before = boundedCounts.threads;
  for (let i = 0; i < 5; i++) assert.equal((await searchFiles(root, { query: "foo" })).count, 1);
  assert.equal(boundedCounts.threads, before);
}));

test("(6) an aborted search that waits for a thread leaves the queue at once, the places stay right", { timeout: 60_000 }, () => withFolder((root) => withDeadline("CBASE_SEARCH_DEADLINE_MS", TEN_MINUTES, async () => {
  put(root, "evil.txt", ROW);
  put(root, "good.txt", "needle\n");
  const ABORTED = { code: "ABORTED" };
  const start = (fields) => { const c = new AbortController(); return { abort: () => c.abort(), done: searchFiles(root, fields, { signal: c.signal }) }; };
  const before = boundedCounts.search;
  const running = [1, 2, 3].map(() => start(NEVER));
  const [first, second] = [start({ query: "needle" }), start({ query: "needle" })];
  first.abort();
  await assert.rejects(first.done, ABORTED); // no thread became free: only leaving the queue can answer it
  assert.equal(boundedCounts.search, before + 3);
  running[0].abort();
  await assert.rejects(running[0].done, ABORTED);
  assert.equal((await second.done).count, 1, "the place went to the one still waiting");
  for (const x of running.slice(1)) { x.abort(); await assert.rejects(x.done, ABORTED); }

  const again = boundedCounts.search;
  const four = [1, 2, 3, 4].map(() => start(NEVER));
  assert.equal(boundedCounts.search, again + 3, "three places, no more and no fewer");
  for (const x of four) x.abort();
  await Promise.all(four.map((x) => assert.rejects(x.done, ABORTED)));
})));

// The walk itself, in this thread: at the first file it reads, all others become links to a file outside.
test("(7) with a limit a file swapped for a link after the listing is not followed", { timeout: 60_000 }, () => withFolder((top) => {
  const root = path.join(top, "project");
  put(top, "outside.txt", "needle OUTSIDE-SECRET\n");
  const names = ["a.txt", "b.txt", "c.txt"];
  for (const n of names) put(root, n, "needle inside\n");
  const original = fs.readFileSync;
  let swapped = false;
  fs.readFileSync = (fd, ...rest) => {
    const content = original(fd, ...rest);
    if (!swapped) {
      swapped = true;
      const own = fs.fstatSync(fd).ino;
      for (const n of names.map((x) => path.join(root, x))) if (fs.statSync(n).ino !== own) { fs.rmSync(n); fs.symlinkSync(path.join(top, "outside.txt"), n); }
    }
    return content;
  };
  let r;
  try {
    const o = { query: "needle", regex: false, caseSensitive: false, wholeWord: false, include: "", exclude: "", exclusions: false, open: [], maxFiles: 100, maxFile: 1000, maxHits: 100 };
    r = WORK.search({ root, o, limited: true, area: { roots: [root], lock: [] } }, () => {});
  } finally { fs.readFileSync = original; }
  assert.equal(swapped, true);
  assert.equal(r.results.length, 1, "only the file read before the swap");
  assert.ok(!JSON.stringify(r).includes("OUTSIDE-SECRET"));
}));

test("(8) the deadline counts the matching, and every file adds to the budget of the round", { timeout: 60_000 }, () => withFolder(async (root) => {
  // In the thread: the text is split before the clock starts and the deadline is told to begin.
  const log = [];
  const { now } = performance;
  performance.now = () => { log.push("clock"); return now.call(performance); };
  try { WORK.rows({ source: "a", flags: "g", content: { split: () => { log.push("split"); return ["a", "b"]; } }, multiline: false }, () => log.push("begins")); }
  finally { performance.now = now; }
  assert.deepEqual(log, ["split", "begins", "clock", "clock"]);
  // In B: no timer runs while the text is on its way.
  const { setTimeout: set } = globalThis;
  let timers = 0;
  globalThis.setTimeout = (fn, ms, ...rest) => { if (ms === 123_456) timers++; return set(fn, ms, ...rest); };
  try {
    const work = boundedWork("rows", { source: "a", flags: "g", content: "a", multiline: false }, { ms: 123_456 });
    assert.equal(timers, 0, "sent, but not begun");
    assert.deepEqual((await work).hits, [1]);
    assert.equal(timers, 1);
  } finally { globalThis.setTimeout = set; }

  put(root, "one.txt", `${"a".repeat(16)}!\n`);
  put(root, "two.txt", `${"a".repeat(16)}!\n`);
  const regexDeadline = { ...newRegexDeadline(), ms: TEN_MINUTES };
  const grep = () => runBuiltinTool("Grep", { pattern: NEVER.query }, { cwd: root, addDirs: [], env: process.env, regexDeadline });
  await grep();
  const first = regexDeadline.consumed;
  assert.ok(first > 0);
  await grep();
  assert.ok(regexDeadline.consumed > first, "the second call adds to the first");
  regexDeadline.ms = regexDeadline.consumed; // a round whose budget is exactly what these files took
  assert.match((await grep()).content, /of this tool round is already exceeded/);
}));

test("(9) a Grep skips a file above the cap and says so", { timeout: 60_000 }, () => withFolder(async (root) => {
  put(root, "good.txt", "needle\n");
  put(root, "huge.txt", "needle\n");
  fs.truncateSync(path.join(root, "huge.txt"), READ_MAX + 1);
  const r = await runBuiltinTool("Grep", { pattern: "needle" }, { cwd: root, addDirs: [], env: process.env });
  assert.match(r.content, /good\.txt:1:needle/);
  assert.match(r.content, new RegExp(`1 file over ${READ_MAX} bytes not searched`));
}));
