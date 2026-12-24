// The coding MCP airlock against an http server that forgets its sessions, answers late or is gone (toolchain/airlock-routes.js
// toTheServer, the wrapper mcp/airlock.js) — real wrapper, real backend, a fake streamable-HTTP server.
//
//   (1) A server that restarted answers 404 to the old session: the next call opens a new session with the CLI's own `initialize`
//       and `notifications/initialized` and goes out once more — the CLI sees only the answer; the call after it uses the new
//       session. A marked tool shows ONE card for all of this.
//   (2) Only a 404 on a message with a session is repeated, and only once: a 500, a 404 without a session and a server that
//       keeps answering 404 reach the model as an error, and the server saw the call once (twice for the last one).
//   (3) A server that does not answer ends at the airlock's own deadline with a sentence that names it — not with "fetch failed"
//       after 300 s. The request goes over http.request (`fetch` has that limit), shown at the source.
//   (4) A server that is gone: the error names the reason (ECONNREFUSED), in a run and when loading its tools.
//
// COUNTER-TESTS (each shown red, then restored):
//   airlock-routes.js: the condition `r.res.status === 404` false => (1) red; `>= 400` instead of 404 => (2) red;
//     without `link.session &&` => (2) red; the verdict asked again before the repeat => (1) red;
//     without the clock => (3) red (the test ends at its own time limit); `fetch(def.url` instead of requestInProject => (3) red;
//   mcp/airlock.js: `initialize` not sent => (1) red;
//   target.js: connectionReason returning e.message => (4) red.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { pendingPermissions } from "../electron/server/runs/approvals.js";
import { running } from "../electron/server/runs/state.js";
import { connectionReason } from "../electron/server/runtime/target.js";
import { json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";

// Issues sessions and knows only those of its current life; `forget()` is a restart. `answer(m, req, res)` may take over a call.
async function forgetfulServer() {
  const state = { requests: [], sessions: new Set(), seq: 0, answer: null };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const m = JSON.parse(raw);
      const session = req.headers["mcp-session-id"] || "";
      state.requests.push({ method: m.method, name: m.params?.name || "", session, params: m.params });
      const reply = (result, headers = {}) => { res.writeHead(200, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result })); };
      if (state.answer && m.method === "tools/call") return state.answer(m, req, res);
      if (m.method === "initialize") {
        const id = `sess-${++state.seq}`;
        state.sessions.add(id);
        return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "forgetful", version: "1" } }, { "mcp-session-id": id });
      }
      if (!state.sessions.has(session)) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Session not found"); }
      if (m.id === undefined) { res.writeHead(202); return res.end(); }
      if (m.method === "tools/list") return reply({ tools: ["read", "post"].map((name) => ({ name, description: name, inputSchema: { type: "object" }, annotations: { readOnlyHint: name === "read" } })) });
      if (m.method === "tools/call") return reply({ content: [{ type: "text", text: `${m.params.name} in ${session}` }] });
      reply({}); // ping, resources/list …
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    state, url: `http://127.0.0.1:${server.address().port}/mcp`,
    calls: (name) => state.requests.filter((r) => r.method === "tools/call" && r.name === name),
    forget: () => state.sessions.clear(),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}

function wrapper(entry, cwd) {
  const child = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, cwd, stdio: ["pipe", "pipe", "ignore"] });
  const wait = new Map();
  const extra = [];
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      if (!buf.slice(0, i).trim()) continue;
      const m = JSON.parse(buf.slice(0, i));
      if (wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } else extra.push(m);
    }
  });
  let seq = 0;
  const end = new Promise((r) => child.once("exit", r));
  const write = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  return {
    extra,
    ask: (method, params) => new Promise((r) => { const id = ++seq; wait.set(id, r); write({ id, method, params }); }),
    tell: (method) => write({ method }),
    shutdown: async () => { try { child.stdin.end(); } catch { /* closed */ } await end; },
  };
}
const INIT = { protocolVersion: "2025-06-18", capabilities: { roots: {} }, clientInfo: { name: "the-cli", version: "7" } };
const text = (r) => r?.result?.content?.map((c) => c.text).join("") ?? "";

async function withWrapper(fn) {
  const srv = await forgetfulServer();
  try {
    await withAgentsServer(async ({ base, ws, chat, root }) => {
      const s = await json(`${base}/api/workspaces/${ws.id}/mcp-servers`, { method: "POST", body: JSON.stringify({ name: "net", transport: "http", url: srv.url }) });
      const loaded = await json(`${base}/api/mcp-servers/${s.id}/tools`, { method: "POST" });
      assert.ok(JSON.stringify(loaded).includes("read"), "counter-test: the tools load while the server is there");
      await json(`${base}/api/mcp-servers/${s.id}`, { method: "PATCH", body: JSON.stringify({ choice: ["read", "post"], markers: ["post"] }) });
      const { servers } = writeMcpConfig(path.join(root, "net.json"), { chatId: chat.id, workspaceId: ws.id, extraServers: store.effectiveMcpServers(ws.id, null) });
      const w = wrapper(servers.net, root);
      try {
        assert.equal((await w.ask("initialize", INIT)).result?.serverInfo?.name, "forgetful");
        w.tell("notifications/initialized");
        assert.match(text(await w.ask("tools/call", { name: "read", arguments: {} })), /^read in sess-/, "counter-test: a call goes through");
        srv.state.requests.length = 0;
        await fn({ srv, w, base, chat, server: s });
      } finally { await w.shutdown(); }
    });
  } finally { await srv.close(); }
}

test("(1) a forgotten session is opened anew and the call goes out once more — one card, and the CLI sees only the answer", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w, base, chat }) => {
    srv.forget();
    const first = await w.ask("tools/call", { name: "read", arguments: { a: 1 } });
    const fresh = [...srv.state.sessions][0];
    assert.equal(text(first), `read in ${fresh}`);
    assert.deepEqual(srv.state.requests.map((r) => r.method), ["tools/call", "initialize", "notifications/initialized", "tools/call"]);
    assert.deepEqual(srv.state.requests[1].params, INIT, "with the CLI's own initialize");
    assert.equal(srv.state.requests[1].session, "", "without the dead session");
    assert.equal(srv.state.requests[2].session, fresh);
    assert.deepEqual(w.extra, [], "the renewal does not reach the CLI");
    srv.state.requests.length = 0;
    assert.equal(text(await w.ask("tools/call", { name: "read", arguments: {} })), `read in ${fresh}`);
    assert.equal(srv.state.requests.length, 1, "the wrapper keeps the new session");

    // A marked tool: the card is decided once, the renewal behind it asks nobody again.
    srv.forget();
    srv.state.requests.length = 0;
    const cards = new Set();
    const card = () => { const p = [...pendingPermissions.values()].find((x) => x.chatId === chat.id); if (p) cards.add(p.requestId); return p; };
    running.add(chat.id);
    try {
      const open = w.ask("tools/call", { name: "post", arguments: {} });
      const c = await waitForTruthy(card, "the card of the marked tool");
      await json(`${base}/api/chats/${chat.id}/permission-decision`, { method: "POST", body: JSON.stringify({ requestId: c.requestId, behavior: "allow" }) });
      let outcome = null;
      open.then((r) => { outcome = r; });
      await waitForTruthy(() => outcome || (card()?.requestId ?? c.requestId) !== c.requestId, "the answer, or a second card");
      assert.match(text(outcome), /^post in sess-/, "a second card or no answer");
      assert.equal(cards.size, 1);
      assert.equal(srv.calls("post").length, 2, "refused with the old session, taken with the new one");
    } finally { running.delete(chat.id); }
  });
});

test("(2) nothing else is repeated: a 500, a 404 without a session, and a second 404", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w }) => {
    srv.state.answer = (_m, _req, res) => { res.writeHead(500); res.end("half done"); };
    assert.match((await w.ask("tools/call", { name: "read", arguments: {} })).error.message, /HTTP 500 — half done/);
    assert.equal(srv.calls("read").length, 1, "a call that may have had its effect goes out once");
    assert.equal(srv.state.requests.length, 1);

    srv.state.requests.length = 0;
    srv.state.answer = (_m, _req, res) => { res.writeHead(404); res.end("still nothing"); };
    assert.match((await w.ask("tools/call", { name: "read", arguments: {} })).error.message, /HTTP 404 — still nothing/);
    assert.equal(srv.calls("read").length, 2, "one repeat, not a loop");
  });
  // Without a session a 404 is a wrong address, not a lost session.
  const srv = await forgetfulServer();
  try {
    await withAgentsServer(async ({ base, ws, chat, root }) => {
      const s = await json(`${base}/api/workspaces/${ws.id}/mcp-servers`, { method: "POST", body: JSON.stringify({ name: "net", transport: "http", url: srv.url }) });
      const { servers } = writeMcpConfig(path.join(root, "net.json"), { chatId: chat.id, workspaceId: ws.id, extraServers: store.effectiveMcpServers(ws.id, null) });
      const r = await fetch(`${base}/api/chats/${chat.id}/mcp-airlock/${s.id}/rpc`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-cbase-airlock": servers.net.env.CBASE_AIRLOCK },
        body: JSON.stringify({ message: { jsonrpc: "2.0", id: 1, method: "ping" }, session: "", initialize: { jsonrpc: "2.0", id: 0, method: "initialize", params: INIT } }),
      });
      assert.match(JSON.parse((await r.text()).trim()).messages[0].error.message, /HTTP 404/);
      assert.deepEqual(srv.state.requests.map((x) => x.method), ["ping"]);
    });
  } finally { await srv.close(); }
});

test("(3) a server that does not answer ends at the airlock's own deadline with a sentence", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w }) => {
    srv.state.answer = () => { /* never */ };
    process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS = "200"; // read per call: only this one is short
    let r;
    try { r = await w.ask("tools/call", { name: "read", arguments: {} }); } finally { delete process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS; }
    assert.match(r.error.message, /MCP "net": no answer within \d+ s — given up/);
    assert.equal(srv.calls("read").length, 1, "a late call is not repeated");
  });
  const source = fs.readFileSync(new URL("../electron/server/toolchain/airlock-routes.js", import.meta.url), "utf8");
  const post = /async function post\([\s\S]*?\n}\n/.exec(source);
  assert.ok(post, "post() not found in airlock-routes.js");
  assert.match(post[0], /requestInProject\(def\.url/);
  assert.doesNotMatch(post[0], /[^a-zA-Z]fetch\(/, "fetch gives up after 300 s without headers");
  const { CALL_DEADLINE_MS } = await import("../electron/server/toolchain/airlock-routes.js");
  const { MCP_CALL_TIMEOUT_MS } = await import("../electron/server/toolchain/mcp-config.js");
  assert.ok(CALL_DEADLINE_MS() < MCP_CALL_TIMEOUT_MS && CALL_DEADLINE_MS() > 300_000, "below the provider's timeout, above the 300 s of fetch");
});

test("(4) a server that is gone: the error names the reason, in a run and when loading the tools", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w, base, server }) => {
    await srv.close();
    assert.match((await w.ask("tools/call", { name: "read", arguments: {} })).error.message, /MCP "net": .*ECONNREFUSED/);
    const r = await fetch(`${base}/api/mcp-servers/${server.id}/tools`, { method: "POST" });
    assert.match(await r.text(), /ECONNREFUSED/);
  });
  const refused = Object.assign(new AggregateError([new Error("connect ECONNREFUSED ::1:9"), new Error("connect ECONNREFUSED 127.0.0.1:9")], ""), { code: "ECONNREFUSED" });
  assert.match(connectionReason(refused), /::1:9; connect ECONNREFUSED 127\.0\.0\.1:9/, "a refused localhost has an empty message of its own");
  assert.equal(connectionReason(new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "ECONNRESET" }) })), "fetch failed (other side closed) [ECONNRESET]");
});
