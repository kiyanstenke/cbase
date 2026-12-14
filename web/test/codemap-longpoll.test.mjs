// The code map's status as a LONG-POLL on the web side (server: server/backend/test/codemap-longpoll.test.js):
//   (1) lib/api/codemap.ts: `codemapStatus` without `wait` sends `{}` (answered at once), with `wait` the five fields the server compares,
//       and hands the abort signal to the request; the hold stays under Cloudflare's 100 s and equals the server's STATUS_HOLD_MS
//   (2) lib/codemap-sync.ts: `statusWait` (none before a complete round), `nextAsk` (at once after an answer but not sooner than the gap,
//       the poll pause when the round did not ask or failed)
//   (3) the hook (components/codemap/codemapData.ts) carries it out: the question carries `statusWait(settled)` and the signal, a
//       failure resets `settled`, the pause is `nextAsk`, hiding or unmounting aborts the held request; visibility stays `shouldAsk`
// Counter-probes (each run once, seen red, restored): the body without `wait` => (1) · the signal not handed on => (1) · statusWait
// never giving a wait => (2) · nextAsk without the gap => (2) · the hook without `abort.abort()` in its cleanup => (3) · no reset in the
// catch => (3) · the question without the wait => (3).
//
// Run:  node --test web/test/codemap-longpoll.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (...p) => fs.readFileSync(path.join(webDir, "src", ...p), "utf8");

// Compile the two leaves (api/codemap.ts beside its only import core.ts; codemap-sync.ts imports types only).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-longpoll-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
fs.writeFileSync(path.join(src, "api", "core.ts"), read("lib", "api", "core.ts"));
fs.writeFileSync(path.join(src, "api", "codemap.ts"), read("lib", "api", "codemap.ts"));
fs.writeFileSync(path.join(src, "codemap-sync.ts"), read("lib", "codemap-sync.ts"));
execFileSync(process.execPath, [tsc, path.join(src, "api", "core.ts"), path.join(src, "api", "codemap.ts"), path.join(src, "codemap-sync.ts"),
  "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
const api = await import(pathToFileURL(path.join(out, "api", "codemap.js")).href);
const sync = await import(pathToFileURL(path.join(out, "codemap-sync.js")).href);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

const T = { apiBase: "/api/projects/p1", instance: null };
const STATUS = { state: "indexing", done: 3, total: 9, version: 4, reason: null, languages: {}, clipped: false };

test("(1) codemapStatus: {} without wait, the five fields with it, the signal handed on; the hold under the proxies' limits", async () => {
  const calls = [];
  api.setCodemapTransport(async (url, opts) => { calls.push({ url, body: opts?.body ?? null, signal: opts?.signal ?? null }); return STATUS; });
  try {
    await api.codemapStatus(T);
    const ac = new AbortController();
    await api.codemapStatus(T, { wait: { ...STATUS, languages: { x: 1 } }, signal: ac.signal });
    await api.codemapStatus(T, { wait: null });
    assert.deepEqual(calls.map((c) => [c.url, c.body]), [
      ["/api/projects/p1/lsp/codemap/status", "{}"],
      ["/api/projects/p1/lsp/codemap/status", JSON.stringify({ wait: { state: "indexing", reason: null, version: 4, done: 3, total: 9 } })],
      ["/api/projects/p1/lsp/codemap/status", "{}"],
    ]);
    assert.equal(calls[0].signal, null);
    assert.equal(calls[1].signal, ac.signal, "the abort signal reaches the request");
  } finally { api.setCodemapTransport(null); }
  assert.ok(api.CODEMAP_HOLD_MS >= 10_000 && api.CODEMAP_HOLD_MS < 100_000, "held long enough to matter, short of Cloudflare's 100 s");
  const server = fs.readFileSync(path.resolve(webDir, "..", "server", "backend", "electron", "server", "codemap", "index.js"), "utf8");
  const held = /\bholdMs: ([\d_]+)/.exec(server);
  assert.ok(held, "the server's hold");
  assert.equal(Number(held[1].replace(/_/g, "")), api.CODEMAP_HOLD_MS, "web and server name the same hold");
  assert.ok(api.CODEMAP_GAP_MS > 0 && api.CODEMAP_GAP_MS < api.CODEMAP_POLL_MS);
});

test("(2) statusWait and nextAsk", () => {
  assert.equal(sync.statusWait(null), null, "no complete round yet: ask without holding");
  assert.deepEqual(sync.statusWait(STATUS), { state: "indexing", reason: null, version: 4, done: 3, total: 9 });
  const o = { pollMs: 3000, gapMs: 1000 };
  assert.equal(sync.nextAsk({ ...o, asked: false, failed: false, elapsedMs: 5 }), 3000, "did not ask: look again after the poll pause");
  assert.equal(sync.nextAsk({ ...o, asked: true, failed: true, elapsedMs: 5 }), 3000, "failed: the poll pause");
  assert.equal(sync.nextAsk({ ...o, asked: true, failed: false, elapsedMs: 200 }), 800, "answered quickly: not sooner than the gap");
  assert.equal(sync.nextAsk({ ...o, asked: true, failed: false, elapsedMs: 25_000 }), 0, "held, then answered: ask again at once");
  assert.equal(sync.nextAsk({ ...o, asked: true, failed: false, elapsedMs: -50 }), 1000, "a clock step back is no negative elapse");
});

test("(3) the hook carries out the long-poll and aborts the held question when the view hides or unmounts", () => {
  const hook = read("components", "codemap", "codemapData.ts");
  const has = (anchor, what) => assert.ok(hook.includes(anchor), `${what} (anchor ${JSON.stringify(anchor)} missing)`);
  has("if (!apiBase || !visible) return;", "no question while hidden");
  has("if (!shouldAsk({ visible: true, shown: shownRef.current(), hasGraph: graphRef.current !== null })) return;", "visibility rules unchanged");
  has("const s = await codemapStatus(t, { wait: statusWait(settled), signal: abort.signal });", "the question carries the wait and the signal");
  has("let settled: CodemapStatus | null = null;", "the first question of a view waits on nothing");
  has("        failed = true;\n        settled = null;", "after a failure the next question is answered at once");
  has("const wait = nextAsk({ asked: questioned, failed, elapsedMs: Date.now() - began, pollMs: CODEMAP_POLL_MS, gapMs: CODEMAP_GAP_MS });", "the pause is nextAsk");
  has("if (alive) timer = setTimeout(() => { void round(); }, wait);", "the next round after that pause");
  has("return () => { alive = false; abort.abort(); if (timer) clearTimeout(timer); };", "hiding or unmounting aborts the held request");
  // `settled` only after the status of THIS round arrived and before a graph that may fail.
  const i = hook.indexOf("settled = s;"), j = hook.indexOf("const g = await codemapGraph(");
  assert.ok(i > 0 && j > i, "settled is set before the graph is fetched (a failed graph resets it)");
});
