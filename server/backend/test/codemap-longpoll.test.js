// The code map's status as a LONG-POLL (server/codemap/index.js codemapStatus with `wait`, devtools/code-route.js):
//   (1) without `wait` the answer comes at once (no Promise); a `wait` that already differs answers at once; a malformed `wait` is 400
//   (2) a `wait` equal to the current status is held until `holdMs`, then answered unchanged
//   (3) a held question answers as soon as the version changes — the hold keeps the key wanted and starts the rescan when due
//       (a file added to the repo while held); the state alone does not move here
//   (4) the client leaving (abort) ends the hold at once and leaves no waiter; through the real route over HTTP as well
// Counter-probes (each run once, seen red, restored): codemapStatus without the hold (answers at once) => (2) · bump without notify
// => (3) · the hold without the rescan interval => (3) · the abort listener dropped => (4) · code-route without `signal` => (4).
//
// Run (from the repo root): node --test server/backend/test/codemap-longpoll.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { codeRoute } from "../electron/server/devtools/code-route.js";
import { CACHE_SCHEMA, codemapResponse, codemapSettled, codemapWaiting, forgetCodemaps, setCodemapSeams } from "../electron/server/codemap/index.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-longpoll-")));
const project = path.join(root, "proj");
const cacheDir = path.join(root, "cache");
const data = path.join(root, "data");
for (const d of [project, cacheDir, data]) fs.mkdirSync(d, { recursive: true });
store.initStore(data);
const git = (...args) => execFileSync("git", args, { cwd: project, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: root, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
git("init", "-q", "-b", "main");
fs.writeFileSync(path.join(project, "notes.txt"), "x\n");
git("add", ".");
git("commit", "-q", "-m", "init");

const TARGET = { projectId: "plp", instance: null, root: project, base: project };
// A stored index, so the first pass changes the version (its files are not in the repo) and ends "ready".
fs.writeFileSync(path.join(cacheDir, "plp-main.json"), JSON.stringify({ schema: CACHE_SCHEMA, version: 5, changes: null, clipped: false, files: { "gone.txt": { language: null, test: false } } }));

test.after(() => { forgetCodemaps(); setCodemapSeams(null); fs.rmSync(root, { recursive: true, force: true }); });

const status = (body, opts) => codemapResponse("status", body, TARGET, opts);
const settle = async () => { await codemapSettled(TARGET); await new Promise((r) => setImmediate(r)); await codemapSettled(TARGET); };
const waitOfBody = (b) => ({ state: b.state, reason: b.reason ?? null, version: b.version, done: b.done, total: b.total });
const elapsed = async (p) => { const t = Date.now(); const r = await p; return { r, ms: Date.now() - t }; };

test("(1) without wait at once; a differing wait at once; a malformed wait is 400", async () => {
  setCodemapSeams({ cacheDir, rescanMs: 0, holdMs: 5_000, pauseMs: 0 });
  const first = status({});
  assert.equal(first instanceof Promise, false, "no wait: the answer itself");
  assert.equal(first.status, 200);
  await settle();
  const now = status({});
  assert.equal(now.body.state, "ready", JSON.stringify(now.body));
  const other = status({ wait: { ...waitOfBody(now.body), version: now.body.version - 1 } });
  assert.equal(other instanceof Promise, false, "a wait that differs answers at once");
  for (const wait of ["x", [1], {}, { version: {} }, { state: [] }]) assert.equal(status({ wait }).status, 400, JSON.stringify(wait));
});

test("(2) a wait equal to the status is held until holdMs, then answered unchanged", async () => {
  setCodemapSeams({ cacheDir, rescanMs: 3_600_000, holdMs: 300, pauseMs: 0 });
  await settle();
  const now = status({}).body;
  const held = status({ wait: waitOfBody(now) });
  assert.ok(held instanceof Promise, "held");
  assert.equal(codemapWaiting(TARGET), 1);
  const { r, ms } = await elapsed(held);
  assert.ok(ms >= 250, `held ${ms} ms`);
  assert.equal(r.status, 200);
  assert.deepEqual(waitOfBody(r.body), waitOfBody(now));
  assert.equal(codemapWaiting(TARGET), 0);
});

test("(3) a held question answers when the version changes: the hold keeps the key wanted and rescans when due", async () => {
  // An hour's hold: only the rescan can answer it (a hold that ran out would answer with the old version, a missed one hangs).
  setCodemapSeams({ cacheDir, rescanMs: 0, holdMs: 3_600_000, pauseMs: 0 });
  status({}); // a pass now: the last scan is fresh
  await settle();
  setCodemapSeams({ rescanMs: 1_500 });
  const now = status({}).body;
  assert.equal(now.state, "ready");
  const held = status({ wait: waitOfBody(now) });
  assert.ok(held instanceof Promise, "nothing due yet: held");
  // A new file while held: only the hold's own rescan (every RESCAN_MS while held) can find it.
  fs.writeFileSync(path.join(project, "more.txt"), "y\n");
  const r = await held;
  assert.ok(r.body.version > now.version, `version ${now.version} → ${r.body.version}`);
  await settle();
});

test("(4) the client leaving ends the hold at once, also through the route over HTTP", async () => {
  // An hour's hold: only the client leaving can end it before the test's own timeout.
  setCodemapSeams({ cacheDir, rescanMs: 3_600_000, holdMs: 3_600_000, pauseMs: 0 });
  await settle();
  const now = status({}).body;
  const ac = new AbortController();
  const held = status({ wait: waitOfBody(now) }, { signal: ac.signal });
  assert.equal(codemapWaiting(TARGET), 1);
  ac.abort();
  await held.catch(() => undefined);
  assert.equal(codemapWaiting(TARGET), 0, "no waiter left");

  // The real route: a fetch that is aborted leaves no waiter behind.
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    void codeRoute(project, url.pathname.replace(/^\/api\/projects\/plp/, ""), req.method, req, res, url, { projectId: "plp" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/projects/plp/lsp/codemap/status`;
    const plain = await (await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
    const client = new AbortController();
    const pending = fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wait: waitOfBody(plain) }), signal: client.signal }).catch((e) => e);
    for (let i = 0; i < 100 && codemapWaiting(TARGET) === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(codemapWaiting(TARGET), 1, "the route holds");
    client.abort();
    await pending;
    for (let i = 0; i < 100 && codemapWaiting(TARGET) > 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(codemapWaiting(TARGET), 0, "the route ended the hold when the client left");
  } finally { server.close(); server.closeAllConnections?.(); }
});
