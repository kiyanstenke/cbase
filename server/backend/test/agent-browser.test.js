// The own browser of an agent (server/browsers.js "The browsers of the agents", devtools/agent-browser.js) — real Chromium, the real
// server and, in (1) to (3), the real pinned Playwright MCP server from the npx cache.
//
//   (1) Nothing runs before the agent's first browser tool; then its browser starts, without a debugging port anywhere. Window, a popup
//       without a click, focus in two tabs, an upload and a download work as in a browser Playwright started itself.
//   (2) A browser that crashed comes back with the next tool call.
//   (3) `browser_close` or the end of the MCP server ends it; the agent's end (cleanUpAgent) removes its profile, and its ticket is
//       refused from then on, also one that is still connected.
//   (4) What an agent signed in to in a browser of its own is there for the workspace's next chat, a subagent's too. Whose sign-ins it gets follows from the project of the RUN: the
//       chat may be moved while it goes on.
//   (5) A hold keeps the browser beyond the run, `release` ends it; without its run it counts in the cap of the chat browsers and
//       yields there, oldest first, with `onLost`. A browser in use does not count.
//   (6) The profile of a held browser stays until the browser ends, and stays altogether if the agent was continued.
//   (7) A browser that cannot start says so in the refusal.
//
// Sabotages (each red): `--remote-debugging-port=0` in browser-launch.js (1); agentHeadless without its frame, its screen or its scheme, AGENT_SWITCHES empty, no setFocusEmulationEnabled, no
// `prepare` in cdpAccept (1); `settleAgent` not called in onLeft (3, hangs); expireBrowserTicket missing in cleanUpAgent, `dropWhere` missing
// in onTicketExpired (3); `logins` null, `projectId` left out of agentBrowserTicket (4); `parked` not in inCap, `s.holds.size` not asked in settleAgent (5); cleanUpAgent removes at once,
// removes without asking browserTicketAlive (6); the reason missing in the 503 (7).
//
// Waits for states, never for a deadline.
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/agent-browser.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";

import { chatProfileDir } from "../electron/server/browser-profiles.js";
import { getBrowser, holdBrowser, listBrowsers, resolveChromium } from "../electron/server/browsers.js";
import { expireBrowserTicket } from "../electron/server/browser-tickets.js";
import { agentBrowserTicket } from "../electron/server/devtools/agent-browser.js";
import { takeOwned } from "../electron/server/logins/session.js";
import { cleanUpAgent } from "../electron/server/runs/agent-traces.js";
import * as store from "../electron/server/store.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { loginStockRoot } from "../electron/server/toolchain/playwright.js";
import { cdpClient } from "./cdp-client.mjs";
import { startMcp } from "./playwright-mcp.mjs";
import { makeChat, makeProject, makeWorkspace, waitFor, withServer } from "./server-harness.mjs";

const skip = resolveChromium() ? false : "Chromium missing";
const PAGE = `<!doctype html><title>Agent page</title><h1>Hello</h1>
<a id=d href="/file" download="report.txt">Download</a> <input id=u type=file aria-label="Upload" onchange="this.files[0].text().then((t) => { document.title = 'got ' + t; })">
<script>addEventListener("load", () => { if (location.hash === "#popup") window.popup = open("/second", "_blank", "popup"); });</script>`;
const web = http.createServer((req, res) => {
  if (req.url === "/file") { res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="report.txt"' }); return res.end("the report"); }
  if (req.url === "/favicon.ico") { res.writeHead(404); return res.end(); } // the browser asks for it when it likes, or not at all: it must set no cookie
  res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": `${/^\/\?(\w+)$/.exec(req.url)?.[1] ?? "signedin"}=yes; Max-Age=86400; Path=/` });
  return res.end(PAGE);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${web.address().port}`;
test.after(() => { web.closeAllConnections?.(); web.close(); });

const sessionOf = (profile) => { const b = listBrowsers().find((x) => x.kind === "agent" && x.profile === profile); return b ? getBrowser(b.id) : null; };
const gone = (what, id) => waitFor(async () => !getBrowser(id), what);
async function world(fn) {
  await withServer(async ({ base, wsPath, root }) => {
    const ws = await makeWorkspace(base, "AB", wsPath);
    const chat = await makeChat(base, ws.id);
    const address = (ticket) => `${base.replace(/^http/, "ws")}/api/browsers/cdp/${ticket}`;
    const ticketOf = (agentId, chatId = chat.id) => agentBrowserTicket({ chatId, agentId, profileKey: agentId ? `${chatId}-agent-${agentId}` : chatId, workspaceId: ws.id, root: loginStockRoot() });
    const open = async (agentId, chatId = chat.id) => {
      const line = await cdpClient(address(ticketOf(agentId, chatId)));
      const s = sessionOf(agentId ? `chat-${chatId}-agent-${agentId}` : `chat-${chatId}`);
      assert.ok(s, "its browser is in the list");
      return { line, s };
    };
    await fn({ base, root, ws, chat, address, ticketOf, open });
  });
}

test("(1)(2)(3) an agent browses with the real Playwright MCP server", { skip }, () => world(async ({ root, ws, chat, address }) => {
  const cwd = path.join(root, "agent-cwd");
  fs.mkdirSync(cwd);
  const file = path.join(root, "agent.mcp.json");
  const { servers } = writeMcpConfig(file, { chatId: chat.id, workspaceId: ws.id, agentDepth: 1, agentId: "a1", profileKey: `${chat.id}-agent-a1`, cwd });
  const config = servers.playwright.args.at(-1);
  const cdpEndpoint = JSON.parse(fs.readFileSync(config, "utf8")).browser.cdpEndpoint;
  const profile = `chat-${chat.id}-agent-a1`;
  const profileDir = chatProfileDir(loginStockRoot(), `${chat.id}-agent-a1`);
  const mcp = startMcp(config, { cwd });
  try {
    await mcp.start();
    await mcp.tools();
    assert.equal(sessionOf(profile), null, "no browser before the first browser tool");
    assert.equal(fs.existsSync(profileDir), false, "and no profile");

    await mcp.tool("browser_navigate", { url: `${site}/#popup` });
    const s = sessionOf(profile);
    assert.ok(s, "the first tool started it");
    assert.ok(s.proc.spawnargs.includes("--remote-debugging-pipe"));
    for (const flag of ["--disable-back-forward-cache", "--disable-extensions"]) assert.ok(s.proc.spawnargs.includes(flag), flag);
    assert.equal(fs.existsSync(path.join(profileDir, "DevToolsActivePort")), false, "Chromium opened no debugging port");
    let listening = "";
    try { listening = execFileSync("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-g", String(s.proc.pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { /* exit 1: none; or no lsof */ }
    assert.equal(listening, "", "no process of the browser listens");

    // The popup came without a click; both tabs count as focused.
    await waitFor(async () => s.tabs.size === 2, "the popup opened without a click");
    const focus = async () => /true/.test(await mcp.tool("browser_evaluate", { function: "() => document.hasFocus() && document.visibilityState === 'visible'" }));
    assert.ok(await focus(), "the page behind the popup is focused");
    await mcp.tool("browser_tabs", { action: "select", index: 1 });
    assert.ok(await focus(), "the popup is focused too");
    await mcp.tool("browser_tabs", { action: "select", index: 0 });
    // The place an agent has always had: a desktop window, WebGL, not marked as automated; without a display also its exact page size.
    const place = await mcp.tool("browser_evaluate", { function: "() => ['window ' + outerWidth, 'page ' + innerWidth + 'x' + innerHeight, 'scale ' + devicePixelRatio, 'screen ' + screen.width + 'x' + screen.height, 'dark ' + matchMedia('(prefers-color-scheme: dark)').matches, 'webgl ' + Boolean(document.createElement('canvas').getContext('webgl')), 'automated ' + navigator.webdriver].join(', ')" });
    for (const what of ["window 1440", "webgl true", "automated false", ...(s.display ? [] : ["page 1440x900", "scale 1,", "screen 1440x900", "dark false"])]) assert.ok(place.includes(what), `${what}: ${place}`);

    // Upload and download.
    const up = path.join(cwd, "up.txt");
    fs.writeFileSync(up, "uploaded text");
    const ref = async (name) => new RegExp(`${name}" \\[ref=(\\w+)\\]`).exec(await mcp.tool("browser_snapshot"))?.[1];
    await mcp.tool("browser_click", { element: "Upload", target: await ref("Upload") });
    await mcp.tool("browser_file_upload", { paths: [up] });
    await waitFor(async () => /got uploaded text/.test(await mcp.tool("browser_evaluate", { function: "() => document.title" })), "the page got the file");
    let said = await mcp.tool("browser_click", { element: "Download", target: await ref("Download") });
    const saved = path.join(cwd, ".playwright-mcp", "report.txt");
    await waitFor(async () => { if (!fs.existsSync(saved)) return false; return fs.readFileSync(saved, "utf8") === "the report"; }, "the download is in the output folder");
    if (!/report\.txt/.test(said)) said = await mcp.tool("browser_snapshot");
    assert.match(said, /Downloaded file report\.txt/, "the agent is told");

    // (2) A crash.
    s.proc.kill("SIGKILL");
    await gone("the crashed browser is off the list", s.id);
    for (;;) { // the call that notices the loss may fail; the one after it works
      const r = await mcp.answer("browser_navigate", { url: `${site}/` });
      if (!r.failed) break;
      assert.match(r.text, /closed|disconnected/i, r.text);
    }
    const second = sessionOf(profile);
    assert.ok(second && second.id !== s.id, "a new browser on the same profile");

    // (3) browser_close ends it, the next tool starts one, the end of the agent ends it for good.
    await mcp.tool("browser_close");
    await gone("browser_close ended it", second.id);
    await mcp.tool("browser_navigate", { url: `${site}/` });
    const third = sessionOf(profile);
    const other = await cdpClient(cdpEndpoint);
    cleanUpAgent(chat.id, "a1");
    assert.equal((await other.closed).reason, "the run has ended", "who still hangs on it is cut");
    await gone("the end of the agent ended it", third.id);
    await waitFor(async () => !fs.existsSync(profileDir), "its profile is gone");
    await assert.rejects(cdpClient(cdpEndpoint), { status: 403 });
    await assert.rejects(cdpClient(address("A".repeat(32))), { status: 403 });
  } finally { mcp.kill(); }
}));

test("(4) an agent's sign-ins are kept, for the project of its run", { skip }, () => world(async ({ base, root, ws, chat, open, address, ticketOf }) => {
  for (const [agentId, name] of [["", "main"], ["s1", "sub"]]) {
    const { line, s } = await open(agentId);
    const page = await line.attach((await line.pages())[0].targetId);
    await line.send("Page.enable", {}, page);
    await line.send("Page.navigate", { url: `${site}/?${name}` }, page);
    await line.event((e) => e.method === "Page.loadEventFired");
    line.close();
    await s.end;
  }
  const next = await makeChat(base, ws.id);
  const cookies = async (line) => (await line.send("Storage.getCookies")).cookies.map((c) => `${c.name}=${c.value}`).sort();
  const two = await open("", next.id);
  assert.deepEqual(await cookies(two.line), ["main=yes", "sub=yes"]);
  two.line.close();
  await two.s.end;

  // The project keeps this website to itself: its own state, and that also for a ticket from before the chat went elsewhere.
  const [p, q] = [await makeProject(base, ws.id, path.join(root, "p"), "p"), await makeProject(base, ws.id, path.join(root, "q"), "q")];
  takeOwned([{ projectId: p.id, names: ["127.0.0.1"] }]);
  store.updateChat(chat.id, { projectId: p.id });
  const ticket = ticketOf("");
  store.updateChat(chat.id, { projectId: q.id });
  const line = await cdpClient(address(ticket));
  assert.deepEqual(await cookies(line), []);
  const s = sessionOf(`chat-${chat.id}`);
  assert.equal(s.logins.projectId, p.id);
  line.close();
  await s.end;
}));

test("(5) a hold keeps a browser beyond its run, inside the cap", { skip }, () => world(async ({ chat, open }) => {
  const before = process.env.CBASE_CHAT_BROWSER_MAX;
  process.env.CBASE_CHAT_BROWSER_MAX = "1";
  try {
    const a = await open("h1"), b = await open("h2");
    const lost = [];
    const hold = holdBrowser(a.s.id, { onLost: (why) => lost.push(`h1 ${why}`) });
    const holdB = holdBrowser(b.s.id, { onLost: (why) => lost.push(`h2 ${why}`) });
    const leave = async ({ line, s }, agentId) => { line.close(); await waitFor(async () => !s.cdp.clients.size, "the client is gone"); expireBrowserTicket(chat.id, agentId); };
    await leave(a, "h1");
    assert.ok(getBrowser(a.s.id), "held: it lives without its run");
    assert.ok(getBrowser(b.s.id), "one in use next to a cap of one: it does not count");
    await leave(b, "h2");
    assert.equal(getBrowser(a.s.id), null, "the second held one is one too many: the oldest yields");
    assert.deepEqual(lost, ["h1 cap"]);
    assert.ok(getBrowser(b.s.id));
    hold.release(); // of a browser that is gone: nothing
    const c = await open("h3");
    const holdC = holdBrowser(c.s.id), holdC2 = holdBrowser(c.s.id);
    process.env.CBASE_CHAT_BROWSER_MAX = "6";
    await leave(c, "h3");
    holdC.release(); holdC.release();
    assert.ok(getBrowser(c.s.id), "somebody else still holds it");
    holdC2.release();
    assert.equal(getBrowser(c.s.id), null, "the last release ends it");
    assert.equal(holdBrowser(c.s.id), null);
    holdB.release(); // still running it would write into the folder that is being removed: half a minute of trying again
    await Promise.all([a.s.end, b.s.end, c.s.end]);
  } finally { if (before === undefined) delete process.env.CBASE_CHAT_BROWSER_MAX; else process.env.CBASE_CHAT_BROWSER_MAX = before; }
}));

test("(6) the profile of a held browser goes with the browser, not before, and not if the agent was continued", { skip }, () => world(async ({ chat, open, ticketOf }) => {
  for (const continued of [false, true]) {
    const agentId = continued ? "k2" : "k1";
    const dir = chatProfileDir(loginStockRoot(), `${chat.id}-agent-${agentId}`);
    const { line, s } = await open(agentId);
    const hold = holdBrowser(s.id);
    line.close();
    await waitFor(async () => !s.cdp.clients.size, "the client is gone");
    assert.deepEqual(cleanUpAgent(chat.id, agentId), []);
    assert.ok(getBrowser(s.id) && fs.existsSync(path.join(dir, "Default")), "browser and profile stay");
    if (continued) ticketOf(agentId);
    hold.release();
    await s.end;
    await new Promise((r) => setImmediate(r)); // what hangs on the same end runs
    assert.equal(fs.existsSync(dir), continued, continued ? "the continued agent finds its profile" : "gone with the browser");
    expireBrowserTicket(chat.id, agentId);
  }
}));

test("(7) a browser that cannot start says why in the refusal", () => world(async ({ address, ticketOf }) => {
  const prior = process.env.CBASE_CHROMIUM;
  process.env.CBASE_CHROMIUM = "/usr/bin/false";
  try { await assert.rejects(cdpClient(address(ticketOf("f1"))), (e) => e.status === 503 && /could not be started: Chromium ended \(code 1\)/.test(e.message)); }
  finally { if (prior === undefined) delete process.env.CBASE_CHROMIUM; else process.env.CBASE_CHROMIUM = prior; }
}));
