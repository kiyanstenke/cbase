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
//       The list of the tools has the same deadline.
//   (4) A server that is gone: the error names the reason (ECONNREFUSED), in a run and when loading its tools.
//   (5) An abort by the user reaches the server: the open request to it is closed, and the CLI gets no answer.
//   (6) An answer that was under way while another call renewed the session does not bring the old session back.
//   (7) A server that answers as an event stream and leaves the stream open: the answer counts as soon as it has arrived, in a run and
//       when loading the tools; what comes before it in the stream reaches the CLI.
//
// COUNTER-TESTS (each shown red, then restored):
//   airlock-routes.js: the condition `r.res.status === 404` false => (1) red; `>= 400` instead of 404 => (2) red;
//     without `link.session &&` => (2) red; the verdict asked again before the repeat => (1) red;
//     without the clock => (3) red (the test ends at its own time limit); `fetch(def.url` instead of requestInProject => (3) red;
//   mcp/airlock.js: `initialize` not sent => (1) red;
//   target.js: connectionReason returning e.message => (4) red;
//   airlock-routes.js: `signal` only from `late` (without the stream's) => (5) red; rpcList with the stream's signal alone => (3) red;
//   mcp/airlock.js: without `r.session !== sent` => (6) red;
//   mcp-client.js: `untilAnswer` never true => (7) red (at the deadline of the call); the beginning of the next event dropped => (7) red.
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
      if (state.answer && (m.method === "tools/call" || state.answerAll)) return state.answer(m, req, res);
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
    tell: (method, params) => write({ method, params }),
    lastId: () => seq,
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
    // The list of the tools, against a call that starts later with a longer deadline: without one of its own the call would end first.
    srv.state.answerAll = true;
    const ended = [];
    const under = async (ms, method, params) => {
      process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS = String(ms);
      const sent = new Promise((arrived) => { srv.state.answer = arrived; });
      const p = w.ask(method, params).then((x) => { ended.push(method); return x; });
      await sent;
      delete process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS;
      return { p };
    };
    const list = await under(200, "tools/list", {});
    const call = await under(5_000, "tools/call", { name: "read", arguments: {} });
    await Promise.race([list.p, call.p]);
    assert.deepEqual(ended, ["tools/list"]);
    assert.match((await list.p).error.message, /MCP "net": no answer within \d+ s — given up/);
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

test("(5) an abort by the user closes the open request to the server, and the CLI gets no answer", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w }) => {
    const answered = [];
    const closed = [];
    const hold = (name) => new Promise((arrived) => {
      srv.state.answer = (_m, _req, res) => arrived({ closed: new Promise((r) => res.once("close", () => { closed.push(name); r(); })), res });
      w.ask("tools/call", { name: "read", arguments: {} }).then(() => answered.push(name));
    });
    // Two open calls, the later one with the longer deadline is aborted: by the deadlines alone the earlier one would end first.
    process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS = "20000";
    let earlier;
    try { earlier = await hold("earlier"); } finally { delete process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS; }
    const later = await hold("later");
    w.tell("notifications/cancelled", { requestId: w.lastId() });
    await Promise.race([earlier.closed, later.closed]);
    assert.deepEqual(closed, ["later"], "the abort did not reach the server");
    earlier.res.writeHead(500);
    earlier.res.end();
    srv.state.answer = null;
    assert.match(text(await w.ask("tools/call", { name: "read", arguments: {} })), /^read in sess-/, "the wrapper goes on");
    assert.equal(answered.includes("later"), false);
  });
});

test("(6) an answer under way during a renewal does not bring the old session back", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w }) => {
    let release;
    const held = new Promise((arrived) => {
      srv.state.answer = (m, req, res) => {
        release = () => { res.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": req.headers["mcp-session-id"] }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "late" }] } })); };
        arrived();
      };
    });
    const late = w.ask("tools/call", { name: "read", arguments: {} });
    await held;
    srv.state.answer = null;
    srv.forget();
    const renewed = text(await w.ask("tools/call", { name: "read", arguments: {} }));
    release();
    assert.equal(text(await late), "late");
    srv.state.requests.length = 0;
    assert.equal(text(await w.ask("tools/call", { name: "read", arguments: {} })), renewed);
    assert.deepEqual(srv.state.requests.map((r) => r.method), ["tools/call"], "the old session came back and was renewed once more");
  });
});

test("(7) an answer in an event stream that stays open arrives, in a run and when loading the tools", { timeout: 60_000 }, async () => {
  await withWrapper(async ({ srv, w, base, server }) => {
    const streams = [];
    srv.state.answerAll = true;
    srv.state.answer = (m, _req, res) => {
      const event = (o) => `event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...o })}\r\n\r\n`;
      const result = m.method === "tools/list" ? { tools: [{ name: "read", inputSchema: { type: "object" } }] }
        : m.method === "tools/call" ? { content: [{ type: "text", text: "Déjà vu\n\nfrom the stream" }] } : { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "s", version: "1" } };
      const bytes = Buffer.from(event({ method: "notifications/progress", params: { progress: 1 } }) + event({ id: m.id, result }));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      streams.push(new Promise((r) => res.once("close", r)));
      // In pieces, cut inside the last event, a letter of two bytes and the blank line at its end; the stream is never ended.
      const cut = [bytes.length - 40, Math.max(bytes.indexOf(0xc3) + 1, bytes.length - 30), bytes.length - 1].sort((a, b) => a - b);
      let from = 0;
      const next = () => { const to = cut.shift() ?? bytes.length; res.write(bytes.subarray(from, to), () => { from = to; if (to < bytes.length) setImmediate(next); }); };
      next();
    };
    process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS = "10000"; // what a stream read to its end would run into
    let r;
    try { r = await w.ask("tools/call", { name: "read", arguments: {} }); } finally { delete process.env.CBASE_AIRLOCK_CALL_DEADLINE_MS; }
    assert.equal(text(r), "Déjà vu\n\nfrom the stream");
    assert.deepEqual(w.extra.map((m) => m.method), ["notifications/progress"], "what stood before the answer");
    const loaded = await json(`${base}/api/mcp-servers/${server.id}/tools`, { method: "POST" });
    assert.ok(JSON.stringify(loaded).includes("read"), JSON.stringify(loaded));
    await Promise.all(streams); // every stream was let go
  });
});
