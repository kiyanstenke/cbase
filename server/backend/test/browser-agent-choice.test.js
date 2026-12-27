// Watching an agent browse and intervening for it — against REAL Chromium and the real server.
//
// The right chat bar chooses the browser of an agent by its PROFILE: the agent has a new browser, with a new session id, for every run.
// If the agent opens a new tab, that is the one to show. The browser of a subagent stands under the subagent's name and in its chat's
// workspace (otherwise it is missing from every filtered list).
//
// What holds here, every line against the real browser:
//   (1) Main agent ("chat-<id>") and subagent ("chat-<id>-agent-<aid>") appear in GET /api/browsers with their identity
//       (`profile`, `chatId`, `agentId`), their name (chat title resp. the subagent's description) and the chat's
//       workspace — also in the list filtered by workspace.
//   (2) Per browser: a viewer on the WebSocket /stream gets the hello of THIS browser (kind, name). The picture and the input
//       of the display are test/browser-display.test.js — this agent Chromium runs without a display of its own (headless,
//       as on a developer's machine), and the hello says so.
//   (3) If the agent opens a tab and works there, that is the agent's tab (`agentTab`, `activeAt`) in the list.
//   (4) If the agent's client leaves, its browser is gone from the list; the next run has the same PROFILE with a new session.
//
// Why a bare client (cdp-client.mjs) and not @playwright/mcp: the test should run on every machine with Chromium, without an npx cache.
// The way is the real one: the ticket of the run, the WebSocket of the server, the browser it starts.
//
// We wait for states, never for a deadline — if a path hangs, the suite ends it.
//
// Counter-tests: without `rememberActivity` red in (3); without the mapping in devtools/browser-names.js red in (1) at the subagent's name
// and workspace; without `settleAgent` in cdpAccept's `onLeft` (4) hangs.
//
// Run:  CBASE_LIMIT_GRACE_MS=2000 CBASE_LIMIT_MIN_WAIT_MS=2000 CBASE_SWEEP_MS=2000 CBASE_EMBED_OFFLINE=1 \
//             node --test --test-reporter=tap server/backend/test/browser-agent-choice.test.js
import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resolveChromium } from "../electron/server/browsers.js";
import { cdpClient } from "./cdp-client.mjs";

// Chromium (usually Google Chrome here) with the REAL HOME: with an empty one Chrome starts every navigation and finishes
// none. The server gets an empty one (see below), its browsers the real one.
const REAL_HOME = process.env.HOME;
const CHROMIUM = resolveChromium();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Wait for a state — without a deadline. `what` is in the stack if the suite ends a hang.
async function waitForTruthy(what, fn) {
  for (;;) {
    const v = await fn();
    if (v) return v;
    await sleep(60);
  }
}
const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// A viewer over the real route (WebSocket, as the web client): collects the text events.
function viewer(base, id) {
  const events = [];
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/browsers/${id}/stream?w=800&h=600`);
  ws.onmessage = (ev) => { if (typeof ev.data === "string") { const m = JSON.parse(ev.data); events.push({ kind: m.event, data: m.data }); } };
  ws.onerror = () => {};
  return {
    events,
    hello: () => events.find((e) => e.kind === "hello")?.data || null,
    shutdown: () => { try { ws.close(); } catch { /* gone */ } },
  };
}

const PAGE = (title) => "data:text/html," + encodeURIComponent(
  `<title>${title}</title><body style="margin:0;font:20px sans-serif"><h1>${title}</h1><input id=u autofocus style="font-size:24px;width:400px"></body>`);

test("agent browser: main and subagent with identity, name and workspace in the list; watching and intervening per browser; the view follows the new tab; the next run keeps the profile", { skip: !CHROMIUM ? "Chromium missing" : false }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-agent-choice-"));
  const dataRoot = path.join(root, "data-root");
  const wsPath = path.join(root, "workspace");
  fs.mkdirSync(wsPath);
  // Environment as in web/test/streams/server.mjs: empty HOME (no developer account, no ~/.claude), no keychain, npx as a
  // no-op (no Playwright warm-up from the registry), no token.
  const prior = Object.fromEntries(["CBASE_RESTART_GRACE_MS", "HOME", "PATH", "NPX_BIN", "CLAUDE_CODE_OAUTH_TOKEN", "CBASE_CHROMIUM"].map((k) => [k, process.env[k]]));
  const shim = path.join(root, "shim");
  fs.mkdirSync(shim);
  for (const [name, body] of [["security", "exit 1"], ["npx", "exit 0"], ["chromium", `HOME="${REAL_HOME}" exec "${CHROMIUM}" "$@"`]]) {
    fs.writeFileSync(path.join(shim, name), `#!/bin/sh\n${body}\n`);
    fs.chmodSync(path.join(shim, name), 0o755);
  }
  fs.mkdirSync(path.join(root, "home"));
  process.env.HOME = path.join(root, "home");
  process.env.PATH = `${shim}${path.delimiter}${process.env.PATH}`;
  process.env.NPX_BIN = path.join(shim, "npx");
  process.env.CBASE_CHROMIUM = path.join(shim, "chromium");
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CBASE_RESTART_GRACE_MS = String(24 * 3_600_000);
  // Load only now: modules that compute their paths from HOME at import see the empty one.
  const { startServer } = await import("../electron/server/server.js");
  const store = await import("../electron/server/store.js");
  const { agentBrowserTicket } = await import("../electron/server/devtools/agent-browser.js");
  const { expireBrowserTicket } = await import("../electron/server/browser-tickets.js");
  const port = await freePort();
  const server = await startServer({ port, dataRoot, webDir: path.join(root, "web"), pickDirectory: null, notify: null });
  const base = `http://127.0.0.1:${port}`;
  const json = async (u, o = {}) => (await fetch(base + u, { headers: { "Content-Type": "application/json", Connection: "close" }, ...o })).json();
  const list = async (q = "") => (await json(`/api/browsers${q}`)).browsers;
  const lines = [];
  const viewerAll = [];
  try {
    const ws = await json("/api/workspaces", { method: "POST", body: JSON.stringify({ name: "Agent choice", path: wsPath }) });
    const chat = await json("/api/chats", { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" }) });
    await json(`/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: "Explore projects" }) });
    // The subagent as the core stores it (runs/agents.js → store.rememberSubagent): the description is its name.
    store.rememberSubagent(chat.id, { agentId: "sub1", name: "", description: "Check login", state: "running", provider: "claude", model: "" });

    const profile = path.join(dataRoot, "data", "playwright-profiles");
    const profileMain = `chat-${chat.id}`;
    const profileSub = `chat-${chat.id}-agent-sub1`;
    // What the agent's MCP server does with its first tool call (toolchain/mcp-config.js writes the ticket into its address).
    const startAgent = async (profileKey, agentId, title) => {
      const ticket = agentBrowserTicket({ chatId: chat.id, agentId, profileKey, workspaceId: ws.id, root: profile });
      const line = await cdpClient(`${base.replace(/^http/, "ws")}/api/browsers/cdp/${ticket}`);
      lines.push(line);
      const first = (await line.pages())[0].targetId;
      await line.send("Page.navigate", { url: PAGE(title) }, await line.attach(first));
      return { line, first };
    };
    const main = await startAgent(chat.id, "", "Main agent");
    await startAgent(`${chat.id}-agent-sub1`, "sub1", "Subagent");

    // ── (1) List: identity, name, workspace ──
    const both = await waitForTruthy("both agent browsers in the list", async () => {
      const l = (await list()).filter((b) => b.kind === "agent");
      const h = l.find((b) => b.scopeKey === `agent:${profileMain}`);
      const s = l.find((b) => b.scopeKey === `agent:${profileSub}`);
      return h && s ? { h, s } : null;
    });
    assert.equal(both.h.profile, profileMain, `profile missing on the main agent browser: ${JSON.stringify(both.h)}`);
    assert.equal(both.s.profile, profileSub, "profile on the subagent browser");
    assert.deepEqual([both.h.chatId, both.h.agentId], [chat.id, ""], "main agent: chat and no agent");
    assert.deepEqual([both.s.chatId, both.s.agentId], [chat.id, "sub1"], "subagent: chat and its agentId");
    assert.equal(both.h.label, "Explore projects", "main agent under the chat title");
    assert.equal(both.s.label, "Check login", `subagent under its description, not the folder name — measured "${both.s.label}"`);
    assert.equal(both.s.workspaceId, ws.id, `the subagent browser carries its chat's workspace — measured "${both.s.workspaceId}"`);
    const filtered = (await list(`?workspaceId=${ws.id}`)).map((b) => b.profile || b.scopeKey);
    assert.ok(filtered.includes(profileMain) && filtered.includes(profileSub), `the workspace list carries both: ${JSON.stringify(filtered)}`);

    // ── (2) Watch per browser ──
    for (const [b, label] of [[both.h, "Explore projects"], [both.s, "Check login"]]) {
      const z = viewer(base, b.id);
      viewerAll.push(z);
      const hello = await waitForTruthy(`hello of ${b.profile}`, () => z.hello());
      assert.deepEqual([hello.id, hello.kind, hello.label], [b.id, "agent", label], "the hello of THIS agent's browser");
      assert.equal(hello.display, null, "a Chromium without a display of its own: the hello says so (no picture to wait for)");
    }

    // ── (3) The agent opens a tab and works there ──
    const firstTab = main.first;
    // The tab is registered and becomes the agent's tab in the same event in which it enters the list (wireTargets) — we wait
    // for the list, the check comes afterwards. So a fault is red, not a hang.
    const activePrior = (await list()).find((b) => b.id === both.h.id).activeAt;
    const { targetId: newTab } = await main.line.send("Target.createTarget", { url: PAGE("Second tab") });
    const after = await waitForTruthy("the new tab is in the list", async () => {
      const h = (await list()).find((b) => b.id === both.h.id);
      return h?.tabs === 2 ? h : null;
    });
    assert.equal(after.agentTab, newTab, `the agent's tab is the new one, not the first (${firstTab}) — measured "${after.agentTab}"`);
    assert.ok(after.activeAt > 0 && after.activeAt >= activePrior, "activeAt is stamped with the new tab");

    // ── (4) The next run: same profile, a new Chromium ──
    const oldId = both.h.id;
    main.line.close();
    await waitForTruthy("the old session is gone", async () => !(await list()).some((b) => b.id === oldId));
    assert.ok((await list()).some((b) => b.id === both.s.id), "the subagent's browser stays");
    expireBrowserTicket(chat.id);
    await startAgent(chat.id, "", "Second run");
    const again = await waitForTruthy("same profile with a new session", async () =>
      (await list()).find((b) => b.kind === "agent" && b.profile === profileMain && b.id !== oldId) || null);
    assert.equal(again.chatId, chat.id);
    assert.equal(again.label, "Explore projects", "same name after the restart");
    t.diagnostic(`old session ${oldId.slice(0, 8)}, new ${again.id.slice(0, 8)} — profile ${profileMain}`);
  } finally {
    for (const z of viewerAll) z.shutdown();
    for (const l of lines) l.close();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
    for (const [k, v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    // A child process still writing (Chromium cleaning its profile) can throw ENOTEMPTY — a statement about the cleanup,
    // not about the product; it is still not kept quiet.
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); }
    catch (e) { console.warn(`Cleanup of ${root} failed (${e.code || e.message}) — test unaffected.`); }
  }
});
