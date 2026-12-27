// Where the accounts of the providers live: providers/account-sites.json, one list for the desktop app (client/import/, which is packed with it) and for this server. A sign-in at one of these
// websites is a person's own subscription. It is never imported out of their browser: agents get at it through the sign-in of cbase alone.
//
// The promise and what breaks it (each seen red): every provider cbase knows has its websites in the list, no other name stands there, and each is a registered name, so that everything below
// it counts. Sabotages: a provider out of the list; "auth.openai.com" for "openai.com"; "claude.com" out ⇒ red.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PROVIDER } from "../electron/server/account/usage-contract.js";
import { registeredName } from "../electron/server/vault/site.js";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "electron", "server");
const SITES = JSON.parse(fs.readFileSync(path.join(SERVER, "providers", "account-sites.json"), "utf8"));

test("every provider has its websites, each by its registered name", () => {
  assert.deepEqual(Object.keys(SITES).sort(), Object.values(PROVIDER).sort());
  for (const [provider, sites] of Object.entries(SITES)) {
    assert.ok(sites.length, provider);
    for (const site of sites) assert.equal(registeredName(site), site, `${provider}: ${site}`);
  }
  assert.equal(new Set(Object.values(SITES).flat()).size, Object.values(SITES).flat().length);
});

test("the websites the sources of the providers name are in it, and the ones only a person goes to", () => {
  const all = Object.values(SITES).flat(), named = new Set();
  for (const folder of ["providers", "account"]) {
    for (const f of fs.readdirSync(path.join(SERVER, folder), { recursive: true }).filter((x) => x.endsWith(".js"))) {
      for (const [, host] of fs.readFileSync(path.join(SERVER, folder, f), "utf8").matchAll(/https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)) if (/claude|anthropic|openai|chatgpt|openrouter/.test(host)) named.add(registeredName(host));
    }
  }
  assert.ok(named.size >= 2, `the sources name ${[...named]}: the search finds nothing`);
  assert.deepEqual([...named].filter((n) => !all.includes(n)), []);
  for (const n of ["claude.ai", "claude.com", "chatgpt.com", "openai.com"]) assert.ok(all.includes(n), n)
});
