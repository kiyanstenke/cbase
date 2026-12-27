import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { closeAllBrowsers, resolveChromium } from "../electron/server/browsers.js";
import { resolveFfmpeg } from "../electron/server/captures.js";
import { startServer } from "../electron/server/server.js";
import { agentBrowserTicket } from "../electron/server/devtools/agent-browser.js";
import { cdpClient } from "./cdp-client.mjs";
import { showCaptures } from "../electron/server/chats/captures-show.js";

// End to end with REAL Chromium and REAL ffmpeg: an agent is in its own browser, screenshot and recording run next to it over the
// backend's line, ffmpeg builds a playable MP4. Skipped where Chromium or ffmpeg is missing
// (e.g. a bare CI).

const CHROMIUM = resolveChromium();
const FFMPEG = resolveFfmpeg();

async function json(url, init) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json", ...(init?.headers || {}) }, ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(body)}`);
  return body;
}

test("integration: screenshot + MP4 capture against real Chromium", { skip: !CHROMIUM || !FFMPEG ? "Chromium or ffmpeg missing" : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cape2e-"));
  let server;
  let agent;
  try {
    const wsPath = path.join(root, "workspace");
    fs.mkdirSync(wsPath);
    server = await startServer({ port: 0, dataRoot: path.join(root, "data-root"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
    const base = `http://127.0.0.1:${server.address().port}`;
    const ws = await json(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Cap-E2E", path: wsPath }) });
    const chat = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "claude" }) });

    // What the agent's Playwright MCP server does with its first tool call: connect with the ticket of its run, open a page.
    const ticket = agentBrowserTicket({ chatId: chat.id, workspaceId: ws.id, root: path.join(root, "data-root", "data", "playwright-profiles") });
    agent = await cdpClient(`${base.replace(/^http/, "ws")}/api/browsers/cdp/${ticket}`);
    const page = await agent.attach((await agent.pages())[0].targetId);
    await agent.send("Page.enable", {}, page);
    await agent.send("Page.navigate", { url: "data:text/html,<h1 style='font-size:80px'>cbase Capture-Test</h1>" }, page);
    await agent.event((e) => e.method === "Page.loadEventFired");
    const shot = await json(`${base}/api/chats/${chat.id}/captures`, { method: "POST", body: JSON.stringify({}) });
    assert.ok(shot.capture.w > 0);
    const jpeg = Buffer.from(shot.data, "base64");
    assert.equal(jpeg[0], 0xff); assert.equal(jpeg[1], 0xd8); // real JPEG

    // Recording: 4 fps, let it run until three frames are on disk (a fixed 1.5 s delivered too few screencast frames under
    // load), stop → playable MP4 (ftyp magic).
    const { recording } = await json(`${base}/api/chats/${chat.id}/captures/record`, { method: "POST", body: JSON.stringify({ action: "start", fps: 4 }) });
    const framesDir = path.join(root, "data-root", "data", "attachments", chat.id, "captures", recording.captureId, "frames");
    const tRec = Date.now();
    let reportedRec = 0;
    while ((fs.existsSync(framesDir) ? fs.readdirSync(framesDir).filter((f) => f.endsWith(".jpg")).length : 0) < 3) {
      const s = Math.floor((Date.now() - tRec) / 30_000);
      if (s > reportedRec) { reportedRec = s; console.error(`[waiting] ${s * 30} s so far: three frames of the recording (${framesDir})`); }
      await new Promise((r) => setTimeout(r, 50));
    }
    const stopped = await json(`${base}/api/chats/${chat.id}/captures/record`, { method: "POST", body: JSON.stringify({ action: "stop" }) });
    assert.equal(stopped.capture.video, "video.mp4", `video missing: ${stopped.capture.error || "?"}`);
    assert.ok(stopped.capture.frames >= 3, `too few frames: ${stopped.capture.frames}`);
    assert.ok(stopped.samples.length >= 1);
    const head = await fetch(`${base}/api/chats/${chat.id}/captures/${stopped.capture.id}/file/video.mp4`, { headers: { Range: "bytes=0-15" } });
    assert.equal(head.status, 206);
    const magic = Buffer.from(await head.arrayBuffer());
    assert.equal(magic.subarray(4, 8).toString("ascii"), "ftyp", "not an MP4 container");

    // And the way to the user: the turn end shows both recordings of the main agent — screenshot, then video (called
    // directly here, the turn path is in captures-turn-end.test.js).
    assert.equal(showCaptures(chat.id), 2);
    const log = await json(`${base}/api/chats/${chat.id}/log`);
    assert.deepEqual(log.filter((e) => e.role === "capture").map((e) => JSON.parse(e.text).kind), ["screenshot", "recording"]);
  } finally {
    agent?.close();
    await closeAllBrowsers(); // the REAL end: Chromium's helpers write into the profile until then
    if (server) server.closeAllConnections?.();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    // A test must not fail because its temp directory does not go away: a child process still writing causes ENOTEMPTY,
    // which says something about cleanup, not about the product. It is still not swallowed — otherwise junk piles up
    // unnoticed in /tmp.
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); }
    catch (e) { console.warn(`cleanup of ${root} failed (${e.code || e.message}) — test unaffected.`); }
  }
});
