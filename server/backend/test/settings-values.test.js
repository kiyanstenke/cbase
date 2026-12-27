// Settings routes take only what they know: a value nobody reads is a 400 and changes nothing, never an "ok".
//   (1) web search: a missing or unknown provider used to become DuckDuckGo — with a 200, over the configured one
//   (2) notifications: an unknown kind was confirmed although nothing stored it; next to a known one neither is written
// Counter-tests, each red: the provider check dropped => (1) · the check of the kinds dropped => (2).
//
// Run:  node --test server/backend/test/settings-values.test.js
import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { startServer } from "../electron/server/server.js";

let root, server, base;
const call = async (method, url, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() };
};
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-settings-values-"));
  server = await startServer({ port: 0, dataRoot: path.join(root, "data-root"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); } catch { /* says nothing about the product */ }
});

test("(1) web search: a missing or unknown provider is refused, the configured one stays", async () => {
  const url = "/api/web-search";
  const own = { provider: "searxng", baseUrl: "https://searx.example.org" };
  assert.equal((await call("PUT", url, own)).status, 200);
  for (const body of [{}, { provider: "" }, { provider: "kagi" }, { provider: null, apiKey: "placeholder" }]) {
    const r = await call("PUT", url, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, /duckduckgo, brave, tavily, searxng/);
  }
  const { provider, baseUrl } = (await call("GET", url)).body;
  assert.deepEqual({ provider, baseUrl }, own);
});

test("(2) notifications: an unknown kind is refused and nothing of the body is written", async () => {
  const url = "/api/notify";
  const before = (await call("GET", url)).body.kinds;
  const known = before[0];
  const r = await call("PUT", url, { [known.key]: !known.value, nonsense: true });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /nonsense/);
  assert.deepEqual((await call("GET", url)).body.kinds, before);
  assert.equal((await call("PUT", url, { [known.key]: !known.value })).body.values[known.key], !known.value);
});
