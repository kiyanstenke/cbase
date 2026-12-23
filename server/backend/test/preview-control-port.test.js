// A preview link reaches services, not the control port of a browser or debugger - decided by what the port answers, whoever started
// it (preview/inspector-ask.js, asked by preview/rewrite-proxy.js `admit`). The inspector is a real `node --inspect-brk`, standing at its
// first line; the requests go directly to the proxy, as ngrok sends them.
//
//   (1) A real inspector: every spelling of its list and its WebSocket with the KNOWN id are 403 - under the port path, by the Referer
//       and as the link's own port; an ordinary path still gets the port's own answer.
//   (2) One admitted request is one request at the service: a GET body arrives as a body, and after an upgrade the service did not
//       accept nothing more of the visitor arrives.
//   (3) An app with `/json` routes and WebSockets under ids of its own works. If it never says what it is, only its `/json` routes are
//       refused, after the bound; pages and WebSockets go on.
//   (4) No memory: a port that answered as an app and is then taken by an inspector is refused with the next request.
//   (5) What counts as a control port's answer (Node, Chromium, Bun as measured) and which request targets are asked about.
//
// COUNTER-TESTS (each sabotage shown red, then restored):
//   `admit` without the question => (1) red (200, the list); the question only for requests => (1) red (the WebSocket opens); no
//   Transfer-Encoding to the service => (2) red (two requests); the visitor's bytes passed on before the 101 => (2) red;
//   an upgrade refused on "unknown" => (3) red; the first answer of a port kept => (4) red.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import test from "node:test";

import { isControlPort, namesDiscovery } from "../electron/server/preview/inspector-ask.js";
import { startRewriteProxy } from "../electron/server/preview/rewrite-proxy.js";

const WebSocket = createRequire(import.meta.url)("ws");
const PUB = "abc.example.com";
const ID = "0f7c2a4e-1111-4222-8333-444455556666";
const WS_HEADERS = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" };

/** A real node standing at its first line with an open inspector: `{ port, id, end() }`. */
async function inspector(port = 0) {
  const child = spawn(process.execPath, [`--inspect-brk=127.0.0.1:${port}`, "-e", "0"], { stdio: ["ignore", "ignore", "pipe"] });
  const ended = new Promise((r) => child.once("exit", r));
  let text = "";
  const m = await new Promise((ok, no) => {
    child.stderr.on("data", (d) => { text += d; const hit = /ws:\/\/127\.0\.0\.1:(\d+)\/([0-9a-f-]{36})/.exec(text); if (hit) ok(hit); });
    child.once("exit", () => no(new Error(`no inspector: ${text}`)));
  });
  return { port: Number(m[1]), id: m[2], end: () => { child.kill("SIGKILL"); return ended; } };
}

async function listen(server) {
  const open = new Set();
  server.on("connection", (s) => { open.add(s); s.on("close", () => open.delete(s)); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, end: () => new Promise((r) => { server.close(() => r()); for (const s of open) s.destroy(); }) };
}

/** An app that echoes: `answers[path]` for a request (a function gets the response), 101 for every upgrade. */
function app(answers = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push({ url: req.url, body });
      const a = answers[req.url];
      if (typeof a === "function") a(res); else res.end(a ?? "page");
    });
  });
  server.on("upgrade", (req, s) => s.end(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Path: ${req.url}\r\n\r\n`));
  return listen(server).then((l) => ({ ...l, seen }));
}

/** Ask the proxy: `{ status, text, headers }` — for an accepted upgrade status 101. */
const ask = (proxy, path, { headers = {}, method = "GET", body } = {}) => new Promise((ok, no) => {
  const req = http.request({ host: "127.0.0.1", port: proxy.port, path, method, headers: { Host: PUB, ...headers }, agent: false }, (res) => {
    let text = "";
    res.on("data", (d) => { text += d; });
    res.on("end", () => ok({ status: res.statusCode, text, headers: res.headers }));
  });
  req.on("upgrade", (res, s) => { s.destroy(); ok({ status: 101, text: "", headers: res.headers }); });
  req.on("error", no);
  req.end(body);
});
const proxyTo = (port, more = {}) => startRewriteProxy({ target: `http://127.0.0.1:${port}`, refusal: () => "", ...more });

test("(1) a real inspector is no service: its list and its WebSocket are refused on every way", async () => {
  const front = await app();
  const node = await inspector();
  const link = await proxyTo(front.port);
  const own = await proxyTo(node.port);
  try {
    // The instrument: the id is right, without the proxy the WebSocket opens.
    const direct = new WebSocket(`ws://127.0.0.1:${node.port}/${node.id}`);
    await new Promise((ok, no) => { direct.on("open", ok); direct.on("error", no); });
    direct.terminate();

    const under = `/__cbase_port/${node.port}`;
    const ways = [["the port path", link, under, {}], ["the Referer", link, "", { Referer: `https://${PUB}${under}/` }], ["the own port", own, "", {}]];
    for (const [way, proxy, prefix, headers] of ways) {
      for (const p of ["/json", "/json/", "/json/list", "/JSON/List", "/json/list/", "/json/list?x=1", "/json/version", "/json/protocol", "/%6ason/list", "//json/list"]) {
        const r = await ask(proxy, prefix + p, { headers });
        assert.equal(r.status, 403, `${p} by ${way}: ${r.text}`);
        assert.equal(r.text, `Port ${node.port} belongs to a browser or debugger of the instance — it is not reachable through the link.`);
      }
      assert.equal((await ask(proxy, `${prefix}/json/list`, { headers, method: "POST" })).status, 403, `POST by ${way}`);
      for (const p of [`/${node.id}`, `/${node.id}?x=1`, "/anything"]) {
        assert.equal((await ask(proxy, prefix + p, { headers: { ...headers, ...WS_HEADERS } })).status, 403, `the WebSocket ${p} by ${way}`);
      }
      assert.equal((await ask(proxy, `${prefix}/page`, { headers })).status, 400, `an ordinary path is not asked about (${way})`);
    }
    assert.equal((await ask(link, "/")).text, "page", "the link itself goes on");
  } finally { await link.close(); await own.close(); await node.end(); await front.end(); }
});

test("(2) one admitted request is one request at the service", async () => {
  const second = "GET /json/list HTTP/1.1\r\nHost: localhost\r\n\r\n";
  const service = await app();
  const proxy = await proxyTo(service.port);
  // A service that refuses every upgrade and keeps its connection open; it records what arrives per connection.
  const arrived = [];
  const refusing = await listen(net.createServer((s) => {
    const c = { text: "", closed: null };
    c.closed = new Promise((r) => s.on("close", r));
    arrived.push(c);
    s.on("error", () => {});
    s.on("data", (d) => { c.text += d; if (c.text.includes("\r\n\r\n")) s.write("HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\nno"); });
  }));
  const other = await proxyTo(refusing.port);
  try {
    await ask(proxy, "/x", { headers: { "Transfer-Encoding": "chunked" }, body: second });
    assert.deepEqual(service.seen, [{ url: "/x", body: second }], "the body of a GET stays its body");

    const got = await new Promise((ok, no) => {
      let text = "";
      const s = net.connect(other.port, "127.0.0.1", () => s.write(`GET /x HTTP/1.1\r\nHost: ${PUB}\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n${second}`));
      s.on("data", (d) => { text += d; s.write(second); });
      s.on("error", no);
      s.on("close", () => ok(text));
    });
    assert.match(got, /^HTTP\/1\.1 404 Not Found\r\n[\s\S]*Connection: close\r\n\r\nno$/, "the service's answer, then the end");
    const upgrade = arrived.find((c) => c.text.startsWith("GET /x "));
    await upgrade.closed;
    assert.equal(upgrade.text.match(/ HTTP\/1\.1\r\n/g).length, 1, upgrade.text);
  } finally { await proxy.close(); await other.close(); await service.end(); await refusing.end(); }
});

test("(3) an app with /json routes and ids of its own works; one that never answers loses only its /json routes", async () => {
  const usual = await app({ "/json/version": "{\"version\":\"1.2\"}", "/json/items": "[1,2]" });
  const silent = await app({ "/json/version": () => {}, "/json/items": "[1,2]" });
  const a = await proxyTo(usual.port);
  const b = await proxyTo(silent.port, { askMs: { request: 40, upgrade: 40 } });
  try {
    assert.equal((await ask(a, "/json/version")).text, "{\"version\":\"1.2\"}");
    assert.equal((await ask(a, "/json/items")).text, "[1,2]");
    for (const proxy of [a, b]) {
      const r = await ask(proxy, `/${ID}`, { headers: WS_HEADERS });
      assert.deepEqual([r.status, r.headers["x-path"]], [101, `/${ID}`]);
      assert.equal((await ask(proxy, "/data.json?from=/json")).text, "page");
    }
    const r = await ask(b, "/json/items");
    assert.deepEqual([r.status, r.text], [403, "The target of this link cannot be checked right now."]);
  } finally { await a.close(); await b.close(); await usual.end(); await silent.end(); }
});

test("(4) a port that becomes an inspector is refused with the next request", async () => {
  const first = await app({ "/json/list": "[]" });
  const proxy = await proxyTo(first.port);
  let node = null;
  try {
    assert.equal((await ask(proxy, "/json/list")).text, "[]");
    assert.equal((await ask(proxy, `/${ID}`, { headers: WS_HEADERS })).status, 101);
    await first.end();
    assert.equal((await ask(proxy, "/json/list")).status, 502, "nobody listens: the usual answer");
    node = await inspector(first.port);
    assert.equal((await ask(proxy, "/json/list")).status, 403);
    assert.equal((await ask(proxy, `/${node.id}`, { headers: WS_HEADERS })).status, 403);
  } finally { await proxy.close(); await node?.end(); if (!node) await first.end().catch(() => {}); }
});

test("(5) what counts as a control port's answer, and which targets are asked about", async () => {
  const cases = [
    ["Node", "{ \"Browser\": \"node.js/v22.17.1\", \"Protocol-Version\": \"1.1\" }", true],
    ["Chromium", "{ \"Browser\": \"Chrome/1\", \"Protocol-Version\": \"1.3\", \"webSocketDebuggerUrl\": \"ws://localhost/devtools/browser/x\" }", true],
    ["Bun", "{\"Protocol-Version\":\"1.3\",\"Browser\":\"Bun\"}", true],
    ["an app's version", "{\"version\":\"1.2\"}", false],
    ["null", "null", false],
    ["a page", "<html>Protocol-Version</html>", false],
    ["more than an inspector says", `{"Protocol-Version":"1.3","x":"${"x".repeat(70_000)}"}`, false],
  ];
  for (const [name, answer, expected] of cases) {
    const service = await app({ "/json/version": answer });
    try { assert.equal(await isControlPort({ host: "127.0.0.1", port: service.port, ms: 5000 }), expected, name); } finally { await service.end(); }
  }
  // Something that is no HTTP at all.
  const raw = await listen(net.createServer((s) => { s.on("error", () => {}); s.end("220 ready\r\n"); }));
  try { assert.equal(await isControlPort({ host: "127.0.0.1", port: raw.port, ms: 5000 }), false); } finally { await raw.end(); }

  for (const t of ["/json", "/Json/list", "/json?x", "/json#x", "/jsonx", "//json", "/x/../json/list", "/%6a%73on", "/%256ason", "/%zz/%6ason", "/\\json", "json/list", "http://localhost:9229/json/list"]) {
    assert.equal(namesDiscovery(t), true, t);
  }
  for (const t of ["/", "/data.json", "/?next=/json", "/api/items", "/_next/static/x.js", "/package-json"]) assert.equal(namesDiscovery(t), false, t);
});
