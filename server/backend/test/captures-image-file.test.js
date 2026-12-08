// Guard for cbase_screenshot with `path`: an image that already exists as a file is shown in the chat like a screenshot — the
// same card at the turn end, the same tool (electron/mcp/tools/captures.js, chats/routes.js readImageForChat, captures.js
// showImageFile).
//
// The promises:
//   (1) Through the real MCP server: a RELATIVE path resolves against the agent's working folder; the file becomes a capture to
//       be shown (kind screenshot, show, its pixel size), the agent gets it back as an image block of its OWN type (PNG stays
//       image/png), and the file route serves the bytes unchanged with that type under the name every client loads (poster.jpg).
//   (2) Only an image: text, SVG, a folder, a FIFO (without stalling), a missing file and a relative path at the route are
//       refused with a status — and leave no capture behind.
//   (3) In a COPY of a relocated project the copy's version is shown (its container reads it), and a file of the backend outside
//       the instance's area is not readable — the agent can show only what it can see itself.
//
// Counter-tests (each shown red, then restored):
//   routes.js: readImageForChat reads plainly (fs.readFileSync) instead of through the instance   => (3) red
//   captures.js: imageType accepts every buffer                                                    => (2) red
//   routes.js: the file route serves image/jpeg for every poster (captureFileType gone)            => (1) red
//   mcp/tools/captures.js: path passed on unresolved                                               => (1) red
//
// Run:  node --test --test-reporter=tap test/captures-image-file.test.js
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import zlib from "node:zlib";

import { startServer } from "../electron/server/server.js";
import { listCaptures } from "../electron/server/captures.js";
import { instanceForProject, instanceIsCopy } from "../electron/server/runs/instance.js";
import { json as jsonH } from "./agent-harness.mjs";
import { buildCopy, inCopy, situationDefault, withCopy } from "./stacks-copy-harness.mjs";

const MCP_SCRIPT = fileURLToPath(new URL("../electron/mcp/cbase-mcp.js", import.meta.url));

// A real 3×2 PNG (one red row, one blue row).
function png(w = 3, h = 2) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) { rows.push(0); for (let x = 0; x < w; x++) rows.push(y ? 0 : 255, 0, y ? 255 : 0); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}

async function withMcp(env, cwd, run) {
  const child = spawn(process.execPath, [MCP_SCRIPT], { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (c) => {
    buffer += c;
    for (let i; (i = buffer.indexOf("\n")) >= 0;) {
      const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line); pending.get(msg.id)?.(msg); pending.delete(msg.id);
    }
  });
  let next = 1;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = next++; pending.set(id, resolve);
    setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 15_000).unref();
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const call = async (name, args = {}) => { const r = await rpc("tools/call", { name, arguments: args }); return { isError: Boolean(r.result?.isError), content: r.result?.content || [] }; };
  try { await rpc("initialize", { protocolVersion: "2025-06-18" }); await run({ call }); } finally { child.kill(); }
}

async function withServer(run) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-capimg-")));
  let server;
  try {
    const wsPath = path.join(root, "workspace");
    fs.mkdirSync(wsPath);
    server = await startServer({ port: 0, dataRoot: path.join(root, "data-root"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (u, body) => { const r = await fetch(`${base}${u}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const ws = (await post("/api/workspaces", { name: "CapImg", path: wsPath })).body;
    const chat = (await post("/api/chats", { workspaceId: ws.id, provider: "claude" })).body;
    await run({ base, post, chat, wsPath, root });
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("(1) a relative path from the agent's folder becomes a card to show; the agent sees it in its own type; the route serves it unchanged", async () => {
  await withServer(async ({ base, chat, wsPath }) => {
    const img = png();
    fs.mkdirSync(path.join(wsPath, "out"));
    fs.writeFileSync(path.join(wsPath, "out", "chart.png"), img);
    await withMcp({ CBASE_CHAT_ID: chat.id, CBASE_BASE_URL: base }, wsPath, async ({ call }) => {
      const r = await call("cbase_screenshot", { path: "out/chart.png", caption: "The chart" });
      assert.equal(r.isError, false, JSON.stringify(r.content));
      const image = r.content.find((c) => c.type === "image");
      assert.equal(image.mimeType, "image/png");
      assert.deepEqual(Buffer.from(image.data, "base64"), img);
      const info = JSON.parse(r.content.find((c) => c.type === "text").text);
      assert.equal(info.file, path.join(wsPath, "out", "chart.png"));
    });
    const [m] = listCaptures(chat.id);
    assert.equal(m.kind, "screenshot");
    assert.equal(m.show, true);
    assert.equal(m.sent, false);
    assert.equal(m.caption, "The chart");
    assert.deepEqual([m.w, m.h, m.posterType, m.title], [3, 2, "image/png", "chart.png"]);
    const res = await fetch(`${base}/api/chats/${chat.id}/captures/${m.id}/file/poster.jpg`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), img);
  });
});

test("(2) only an image: text, SVG, folder, FIFO, missing and relative are refused and leave nothing behind", async () => {
  await withServer(async ({ post, chat, wsPath }) => {
    const at = (n) => path.join(wsPath, n);
    fs.writeFileSync(at("notes.txt"), "just some text that is long enough");
    fs.writeFileSync(at("pic.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    fs.mkdirSync(at("folder.png"));
    execFileSync("mkfifo", [at("pipe.png")]);
    const cases = [["notes.txt", 415], ["pic.svg", 415], ["folder.png", 404], ["pipe.png", 404], ["missing.png", 404]];
    for (const [n, status] of cases) {
      const r = await post(`/api/chats/${chat.id}/captures`, { profileKey: chat.id, path: at(n) });
      assert.equal(r.status, status, `${n}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await post(`/api/chats/${chat.id}/captures`, { profileKey: chat.id, path: "rel.png" })).status, 400);
    assert.equal((await post(`/api/chats/${chat.id}/captures`, { profileKey: "foreign", path: at("notes.txt") })).status, 403);
    assert.deepEqual(listCaptures(chat.id), []);
  });
});

test("(3) in a copy: the copy's version is shown; a backend file outside the instance is not readable", async () => {
  await withCopy(async (b, ctx) => {
    await situationDefault(b, ctx);
    fs.writeFileSync(path.join(b.s.path, "shot.png"), png(5, 4));
  }, async ({ ctx, b }) => {
    await jsonH(`${ctx.base}/api/chats/${ctx.chat.id}`, { method: "PATCH", body: JSON.stringify({ projectId: b.s.projectId }) });
    await buildCopy(b, { chatId: ctx.chat.id });
    assert.ok(instanceIsCopy(instanceForProject(b.s.projectId, "copy-k1")));
    // Only in the copy: a different picture (7×6) at the same path.
    const copyPng = png(7, 6);
    inCopy(b, b.s.path, "/bin/sh", "-c", `printf '%s' "$1" | base64 -d > shot.png`, "sh", copyPng.toString("base64"));
    const post = async (body) => { const r = await fetch(`${ctx.base}/api/chats/${ctx.chat.id}/captures`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const shown = await post({ profileKey: ctx.chat.id, path: path.join(b.s.path, "shot.png") });
    assert.equal(shown.status, 201, JSON.stringify(shown.body));
    assert.deepEqual([shown.body.capture.w, shown.body.capture.h], [7, 6], "the main's version was shown, not the copy's");

    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-capimg-b-"));
    try {
      fs.writeFileSync(path.join(outside, "secret.png"), png());
      const r = await post({ profileKey: ctx.chat.id, path: path.join(outside, "secret.png") });
      assert.notEqual(r.status, 201, `a backend file outside the instance was shown: ${JSON.stringify(r.body)}`);
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });
});
