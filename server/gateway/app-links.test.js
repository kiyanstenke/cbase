// Universal Links (spec "Datei-Viewer" E14): the web deploy writes `.well-known/apple-app-site-association` into web-out
// (tools/deploy/targets/web.mjs `appLinksAssociation`), and the gateway serves it as JSON — Apple's check reads only JSON, and the
// file has no extension (the gateway would otherwise send it as octet-stream). Without the file: 404, nothing else.
//
// Counter-test: the gateway with the content type of the extension table (the line removed) — the check must fail.
//
// Run:  node --test server/gateway/app-links.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareSetup } from "./gateway-harness.mjs";

const ASSOC = '{"applinks":{"details":[]}}\n';

test("the association file is served as JSON; without it a 404", async () => {
  const gw = await prepareSetup();
  try {
    await gw.start();
    const missing = await fetch(`${gw.base}/.well-known/apple-app-site-association`);
    assert.equal(missing.status, 404, "no file: no association");
    fs.mkdirSync(path.join(gw.tmp, "web", ".well-known"), { recursive: true });
    fs.writeFileSync(path.join(gw.tmp, "web", ".well-known", "apple-app-site-association"), ASSOC);
    const r = await fetch(`${gw.base}/.well-known/apple-app-site-association`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/json");
    assert.equal(await r.text(), ASSOC);
  } finally {
    await gw.end();
  }
});

test("counter-test: the anchor of the JSON type stands exactly once in the gateway", () => {
  const src = fs.readFileSync(new URL("./index.js", import.meta.url), "utf8");
  const anchor = 'path.basename(file) === "apple-app-site-association" ? "application/json"';
  assert.equal(src.split(anchor).length - 1, 1, "the static route types the association file (removing this line is the sabotage the test above catches)");
});
