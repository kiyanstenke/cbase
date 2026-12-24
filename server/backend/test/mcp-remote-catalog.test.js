// What the MCP catalogue (toolchain/mcp-config.js MCP_CATALOG) offers as a remote server must be connectable with what cbase has: a fixed
// token in a header over Streamable HTTP. There is no OAuth sign-in and no old SSE transport, so an entry that asks for either
// ends in "HTTP 401" or "405" after the click. And every text of an entry stands in both client tables, which are keyed by it.
//
// COUNTER-TESTS (each shown red, then restored): one entry back on ".../sse" with transport "sse" => red; one `needs` back to
// "authorize in the browser on first run" => red; the PayPal address back on "/http" (dead: 404 with and without a token) => red;
// one `needs` without its row in LocDEBase.swift or i18n-de.ts => red.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { MCP_CATALOG } from "../electron/server/toolchain/mcp-config.js";

// The addresses as they answered an `initialize` without a token with 401 on 2026-12-24 — the endpoint is there and wants a token; a dead
// path answers 404. Tests do not ask the network, so this list is the record: a new or changed address belongs here only after the same
// question (POST, `Accept: application/json, text/event-stream`), with the date brought up to that day.
const CHECKED = [
  "https://api.githubcopilot.com/mcp", "https://mcp.notion.com/mcp", "https://mcp.linear.app/mcp", "https://mcp.atlassian.com/v1/mcp",
  "https://mcp.sentry.dev/mcp", "https://mcp.stripe.com/", "https://mcp.intercom.com/mcp", "https://mcp.paypal.com/mcp",
  "https://mcp.cloudflare.com/mcp", "https://mcp.zapier.com/api/v1/connect", "https://mcp.neon.tech/mcp", "https://mcp.supabase.com/mcp",
  "https://mcp.wix.com/mcp", "https://mcp.monday.com/mcp", "https://mcp.globalping.dev/mcp",
];

const file = (rel) => fs.readFileSync(new URL(`../../../${rel}`, import.meta.url), "utf8");

test("every remote entry of the MCP catalogue works with a token in a header, and says which", () => {
  const remote = MCP_CATALOG.filter((e) => e.transport !== "stdio");
  assert.ok(remote.length >= 10, "anchor: the remote entries are there");
  for (const e of remote) {
    assert.equal(e.transport, "http", `${e.key}: ${e.transport} is not spoken`);
    assert.doesNotMatch(e.url, /\/sse\/?$/, `${e.key}: the address of the old SSE transport`);
    assert.match(e.needs, /header Authorization: \S/, `${e.key} does not say which header it needs: ${e.needs}`);
    assert.ok(CHECKED.includes(e.url), `${e.key}: ${e.url} was never asked — see CHECKED`);
    assert.doesNotMatch(e.needs, /OAuth|browser/i, `${e.key} promises a sign-in that does not exist: ${e.needs}`);
  }
});

test("every text of the MCP catalogue is translated in web and iOS", () => {
  const tables = {
    "i18n-de.ts": file("web/src/lib/i18n-de.ts"),
    "LocDE*.swift": fs.readdirSync(new URL("../../../mobile/CbaseMobile/Kit/", import.meta.url)).filter((n) => /^LocDE.*\.swift$/.test(n)).map((n) => file(`mobile/CbaseMobile/Kit/${n}`)).join("\n"),
  };
  for (const [name, table] of Object.entries(tables)) {
    const missing = MCP_CATALOG.flatMap((e) => [e.label, e.description, e.needs]).filter((text) => text && !table.includes(`${JSON.stringify(text)}: "`));
    assert.deepEqual(missing, [], `without a German text in ${name}`);
  }
});
