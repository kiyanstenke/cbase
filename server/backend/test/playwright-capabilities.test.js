// Tools and window of the agent browser - toolchain/playwright.js `playwrightMcpEntry` against the REAL @playwright/mcp of the
// pinned version.
//
// Promises, each with the way that breaks it:
//   (1) the configuration carries `capabilities` = network, storage, testing, vision - with a browser of its own (only the workspace
//       level) AND at the backend's gate; the own window is 1440x900, at the gate there is no window (the backend starts the browser)
//       but the address, the token of the project container and a timeout above the longest lock. No browser gets a debugging port.
//       Counter-test: `cfg.capabilities = ...` removed => red; window also at the gate => red; the timeout removed => red.
//   (1c) a client waits for a call longer than the server waits at the gate, whichever provider it belongs to: otherwise the call that waits for a
//       sign-in is cut off without the notice why. Counter-test: `timeout` removed from the entry, or no longer than the gate's => red.
//   (2) the real MCP offers the tools of the four groups with this configuration (one checked each) and NONE from devtools/pdf;
//       without `capabilities` they would be missing (the MCP gives only core* by default). tools/list starts no browser.
//       Counter-test: a group removed from PLAYWRIGHT_CAPABILITIES => red.
//   (3) (inside test (2)) the fixed name list toolchain/playwright-tools.js (the Codex prefix names it, codex-prefix.js) is exactly
//       `tools/list` of this configuration, in the same order.
//       Counter-test: a name removed from PLAYWRIGHT_TOOLS => red.
//
// The server (withServer) sets the data folders the configuration file lives in.
// Run: CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/playwright-capabilities.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CLOSE_MS, LEAVE_MS } from "../electron/server/browser-lock-leave.js";
import { LOCK_DEADLINE_MS, LOCK_TAKING_MS } from "../electron/server/browsers.js";
import { buildCodexChatArgs } from "../electron/server/providers/connectors/codex.js";
import { callTimeoutOf } from "../electron/server/providers/mcp-client.js";
import { PLAYWRIGHT_CAPABILITIES, playwrightMcpEntry } from "../electron/server/toolchain/playwright.js";
import { PLAYWRIGHT_TOOLS } from "../electron/server/toolchain/playwright-tools.js";
import { withServer } from "./server-harness.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-pw-capable-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const config = (entry) => JSON.parse(fs.readFileSync(entry.args[entry.args.indexOf("--config") + 1], "utf8"));

test("(1) capabilities in both modes, window 1440x900 only in the own profile", () => withServer(async () => {
  assert.deepEqual([...PLAYWRIGHT_CAPABILITIES], ["network", "storage", "testing", "vision"]);
  const own = config(playwrightMcpEntry("npx", { userDataDir: path.join(tmp, "profile", "chat-a") }));
  assert.deepEqual(own.capabilities, ["network", "storage", "testing", "vision"]);
  assert.deepEqual(own.browser.contextOptions, { viewport: { width: 1440, height: 900 } });
  const user = config(playwrightMcpEntry("npx", { userDataDir: path.join(tmp, "profile", "chat-b"), gate: { address: "ws://127.0.0.1:9/x", token: "t0k" } }));
  assert.deepEqual(user.capabilities, ["network", "storage", "testing", "vision"]);
  assert.equal(user.browser.contextOptions, undefined, "on the user's browser their window applies");
  assert.deepEqual(user.browser, { browserName: "chromium", cdpEndpoint: "ws://127.0.0.1:9/x", cdpHeaders: { "x-cbase-token": "t0k" }, cdpTimeout: 150_000 });
  assert.equal(config(playwrightMcpEntry("npx", { userDataDir: path.join(tmp, "profile", "chat-b"), gate: { address: "ws://127.0.0.1:9/x" } })).browser.cdpHeaders, undefined, "no header without a token");
  assert.ok(150_000 > LOCK_TAKING_MS + LOCK_DEADLINE_MS + 10_000 + LEAVE_MS + CLOSE_MS + 10_000, "a call that waits at a locked browser outlasts the taking, the lock, its grace and the clearing");
}));

test("(1c) a call that waits at the gate outlasts it, with every provider", () => withServer(async () => {
  const at = { userDataDir: path.join(tmp, "profile", "chat-f") }, gate = { address: "ws://127.0.0.1:9/x", token: "t0k" };
  const entry = playwrightMcpEntry("npx", { ...at, gate });
  const { cdpTimeout } = config(entry).browser;
  assert.ok(entry.timeout >= cdpTimeout + 60_000, `${entry.timeout} ms for the call, ${cdpTimeout} ms at the gate: and then it still has its own work to do`);
  // Claude reads `timeout` from its MCP file, the loop engine from the entry; Codex gets it in seconds.
  const argv = buildCodexChatArgs({ cwd: tmp, model: "gpt-5.6-sol", permissionMode: "bypassPermissions", mcpServers: { playwright: entry } });
  assert.ok(argv.includes(`mcp_servers.playwright.tool_timeout_sec=${entry.timeout / 1000}`), argv.join(" "));
  assert.equal(callTimeoutOf(entry), entry.timeout, "not cut by a cap of the loop engine");
  assert.equal("timeout" in playwrightMcpEntry("npx", at), false, "a browser of its own waits for nobody");
}));

test("(1b) in the container the own profile's browser runs headful on a display of its own, the user's browser not", () => withServer(async () => {
  const before = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  try {
    const dir = path.join(tmp, "profile", "chat-d");
    const entry = playwrightMcpEntry("npx", { userDataDir: dir });
    assert.equal(entry.command, "/usr/bin/cbase-display-run");
    const own = config(entry);
    assert.equal(entry.args[0], "npx");
    assert.ok(!own.browser.launchOptions.args.some((a) => a.includes("remote-debugging")), "no debugging port");
    assert.equal(own.browser.launchOptions.headless, false);
    assert.deepEqual(own.browser.contextOptions, { viewport: null }, "the page follows the window");
    assert.ok(own.browser.launchOptions.args.includes("--force-device-scale-factor=1.5"));
    assert.ok(own.browser.launchOptions.args.includes("--test-type"), "no warning bar about --no-sandbox in the shown window");
    const prefs = JSON.parse(fs.readFileSync(path.join(dir, "Default", "Preferences"), "utf8"));
    assert.equal(prefs.browser.custom_chrome_frame, false, "no window buttons in the shown window: the system title bar");
    const user = playwrightMcpEntry("npx", { userDataDir: path.join(tmp, "profile", "chat-e"), gate: { address: "ws://127.0.0.1:9/x", token: "t0k" } });
    assert.equal(user.command, "npx", "the backend's browser has its display already");
  } finally {
    if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before;
  }
}));

test("(2) the real MCP offers the four groups, not devtools and pdf", { timeout: 300_000 }, () => withServer(async () => {
  const entry = playwrightMcpEntry("npx", { userDataDir: path.join(tmp, "profile", "chat-c") });
  const child = spawn(process.env.NPX_BIN || entry.command, entry.args, { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "", stderr = "";
  const wait = new Map();
  child.stderr.on("data", (d) => { stderr += d; });
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const z = buf.slice(0, i); buf = buf.slice(i + 1);
      try { const m = JSON.parse(z); wait.get(m.id)?.(m); wait.delete(m.id); } catch { /* not a JSON row */ }
    }
  });
  const ended = new Promise((r) => child.on("exit", () => { for (const f of wait.values()) f({ error: { message: stderr.slice(-400) } }); r(); }));
  let nid = 1;
  const rpc = (method, params) => new Promise((resolve) => { const id = nid++; wait.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  try {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "cbase-test", version: "1" } });
    assert.ok(!init.error, JSON.stringify(init.error));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const r = await rpc("tools/list", {});
    assert.ok(!r.error, JSON.stringify(r.error));
    const names = new Set(r.result.tools.map((t) => t.name));
    for (const n of ["browser_navigate", "browser_take_screenshot", "browser_route", "browser_cookie_list", "browser_verify_text_visible", "browser_mouse_click_xy"]) {
      assert.ok(names.has(n), `${n} missing (${[...names].join(", ")})`);
    }
    for (const n of ["browser_start_video", "browser_start_tracing", "browser_pdf_save", "browser_get_config"]) assert.ok(!names.has(n), `${n} should be missing`);
    // (3) The fixed name list of the Codex prefix is EXACTLY this offer (set and order).
    assert.deepEqual([...PLAYWRIGHT_TOOLS], r.result.tools.map((t) => t.name),
      "update toolchain/playwright-tools.js PLAYWRIGHT_TOOLS - the Codex prefix names these names (codex-prefix.js)");
  } finally {
    child.stdin.end();
    try { child.kill("SIGTERM"); } catch { /* gone */ }
    await ended;
  }
}));
