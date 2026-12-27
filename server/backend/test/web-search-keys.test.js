// Every search provider has its own key: a key goes to the provider it was entered for and to no other.
//   (1) one key per provider: after a switch the other one's key is neither sent nor reported (`hasKey`), and it is still
//       there on the way back; `null` deletes only the key of the provider named; no answer ever carries a key
//   (2) the one key of before is moved to the provider it belongs to — also when the choice has been switched since
// Counter-tests, each red: `apiKey` of loadWebSearchConfig from any provider => (1) · the PUT writes every key => (1) · the old key
// assigned to the chosen provider => (2) · no `apiKey` beside the keys, or another provider's => (1).
//
// Run:  node --test server/backend/test/web-search-keys.test.js
import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { loadWebSearchConfig } from "../electron/server/runs/permissions.js";
import { startServer } from "../electron/server/server.js";
import * as store from "../electron/server/store.js";

const BRAVE = "placeholder-brave-key", TAVILY = "tvly-placeholder-key";
let root, server, base;
const realFetch = globalThis.fetch;
const call = async (method, body) => {
  const r = await realFetch(`${base}/api/web-search`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  assert.ok(!text.includes("placeholder"), "no answer carries a key");
  return { status: r.status, body: JSON.parse(text) };
};
// What leaves the machine on a search with the configuration a run gets.
async function sent() {
  const out = [];
  globalThis.fetch = async (url, o) => { out.push({ host: new URL(url).host, all: JSON.stringify([url, o?.headers, o?.body]) }); return new Response("{}", { status: 200 }); };
  try { await runBuiltinTool("WebSearch", { query: "x" }, { cwd: root, webSearch: loadWebSearchConfig() }); } finally { globalThis.fetch = realFetch; }
  return out;
}
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-web-search-"));
  server = await startServer({ port: 0, dataRoot: path.join(root, "data-root"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); } catch { /* says nothing about the product */ }
});

test("(1) a key is used for its own provider only and survives a switch", async () => {
  assert.deepEqual((await call("PUT", { provider: "brave", apiKey: BRAVE })).body, { ok: true, provider: "brave", baseUrl: "", hasKey: true, hasKeys: { brave: true, tavily: false } });
  let out = await sent();
  assert.ok(out[0].host === "api.search.brave.com" && out[0].all.includes(BRAVE));

  const switched = (await call("PUT", { provider: "tavily" })).body;
  assert.deepEqual([switched.hasKey, switched.hasKeys], [false, { brave: true, tavily: false }]);
  out = await sent();
  assert.ok(out.length && !out.some((x) => x.all.includes(BRAVE)), JSON.stringify(out));

  await call("PUT", { provider: "tavily", apiKey: TAVILY });
  out = await sent();
  assert.ok(out[0].host === "api.tavily.com" && out[0].all.includes(TAVILY) && !out[0].all.includes(BRAVE));
  // An older version reads `apiKey` and sends it to the chosen provider: it finds that one's.
  const older = () => { const c = JSON.parse(store.getSetting("web_search")); return [c.provider, c.apiKey]; };
  assert.deepEqual(older(), ["tavily", TAVILY]);

  assert.equal((await call("PUT", { provider: "brave", apiKey: "" })).body.hasKey, true, "back again: still there");
  assert.ok((await sent())[0].all.includes(BRAVE));
  assert.deepEqual(older(), ["brave", BRAVE]);
  assert.deepEqual((await call("PUT", { provider: "brave", apiKey: null })).body.hasKeys, { brave: false, tavily: true });
  // A provider without a key takes none, and nobody's is reported for it.
  assert.deepEqual((await call("PUT", { provider: "duckduckgo", apiKey: "placeholder-typed-before" })).body.hasKeys, { brave: false, tavily: true });
  const read = (await call("GET")).body;
  assert.deepEqual([read.hasKey, read.providers], [false, ["duckduckgo", "brave", "tavily", "searxng"]]);
});

test("(2) the one key of before moves to the provider it belongs to", async () => {
  for (const [stored, hasKeys, own] of [
    [{ provider: "brave", apiKey: BRAVE }, { brave: true, tavily: false }, BRAVE],
    [{ provider: "tavily", apiKey: TAVILY }, { brave: false, tavily: true }, TAVILY],
    [{ provider: "tavily", apiKey: BRAVE }, { brave: true, tavily: false }, ""],
    [{ provider: "brave", apiKey: TAVILY }, { brave: false, tavily: true }, ""],
    [{ provider: "duckduckgo", apiKey: BRAVE }, { brave: true, tavily: false }, ""],
  ]) {
    store.setSetting("web_search", JSON.stringify({ ...stored, baseUrl: "https://searx.example.org" }));
    assert.deepEqual((await call("GET")).body.hasKeys, hasKeys, JSON.stringify(stored));
    assert.equal(loadWebSearchConfig().apiKey, own);
    await call("PUT", { provider: "searxng" });
    const kept = JSON.parse(store.getSetting("web_search"));
    assert.deepEqual([kept.apiKey, Object.values(kept.keys).filter(Boolean), kept.baseUrl], [undefined, [stored.apiKey], "https://searx.example.org"]);
  }
});
