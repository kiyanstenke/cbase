// The gateway proxy: what the container gets of the user, and what its answer may do on the gateway's origin (proxy.js "WHAT THE
// CONTAINER GETS").
//
// Requests: an agent can take the backend's port, and with the session cookie it would be the user at /gw/*. So no /api/* request
// carries a cookie, whatever its path, spelling or method — formerly only those below /api/browsers/<id>/devtools/ did without. The
// login at the gateway happens BEFORE proxyRequest (index.js sessionOf), the backend reads no cookie. The upgrades: index.test.js.
//
// Sabotage: PUBLIC_HOST_HEADER out of GATEWAY_ONLY, or set for every path => the test of the hosts red. GATEWAY_ONLY without "cookie", "authorization" or VAULT_HEADER => the first test red ("the session cookie reached the container"); `path: req.url` instead of backendPath => "the path the gateway has read" red.
//
// No clock: waits on the response; every connection is closed in the finally (closeAllConnections before close).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { PassThrough } from "node:stream";
import test from "node:test";
import {
  ANSWER_HEADERS, answerHeaders, answerStatus, isDevtoolsPath, isDocumentType, openConnections, proxyRequest, switchingHead, bridgeUpgrade, destroyWhenLeft,
} from "./proxy.js";
import * as inBackend from "../../server/backend/electron/server/runtime/response-header.js";
import { PUBLIC_HOST_HEADER } from "./vault-contract.js";
import { SANDBOX_CSP, servingHeader } from "../../server/backend/electron/server/runtime/serving.js";

const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
const to = (srv) => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); });

function retrieval(port, path, header, method = "GET") {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path, method, headers: header, agent: false }, (res) => {
      let b = "";
      res.on("data", (d) => { b += d; });
      res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    r.on("error", reject);
    r.end();
  });
}

test("no /api/* request carries a cookie, an Authorization or the proof of an open vault into the container — whatever the path, its spelling, the header's spelling or the method; the other headers pass on", async () => {
  const seen = [];
  const backend = http.createServer((req, res) => {
    seen.push({ raw: req.rawHeaders.join("\n"), accept: req.headers.accept ?? null, url: req.url });
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
  });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  try {
    for (const path of [
      "/api/projects", "/api/browsers", "/api/browsers/0f0f-1/stream", "/api/browsersx/devtools/a", "/api/events", "/api/codex-oauth/auth/callback?code=x",
      "/api/browsers/0f0f-1/devtools/inspector.html?ws=x", "/api/browsers/0f0f-1/devtools", "/api/projects/../browsers/0f0f-1/devtools/inspector.html",
      "/api/%70rojects", "/api//projects", "//x/api/projects",
    ]) {
      for (const [name, method] of [["Cookie", "GET"], ["cookie", "POST"], ["COOKIE", "HEAD"]]) {
        const r = await retrieval(gPort, path, { [name]: ["cbase_gw=SECRET", "other=1"], Authorization: "Basic SECRET", "X-Cbase-Vault": "SECRET", Accept: "text/html" }, method);
        assert.equal(r.status, 200, path);
        const g = seen.at(-1);
        assert.doesNotMatch(g.raw, /cookie|authorization|x-cbase-vault|SECRET|other=1/i, `${method} ${path}: the session cookie reached the container`);
        assert.equal(g.accept, "text/html", `${path}: the rest of the header passes on`);
      }
    }
  } finally {
    await to(gateway);
    await to(backend);
  }
});

test("the hosts the gateway is reached at go along with /api/logins/** and nowhere else, and never from the client", async () => {
  const seen = [];
  const backend = http.createServer((req, res) => { seen.push(req.headers[PUBLIC_HOST_HEADER] ?? null); res.end("ok"); });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  const asked = async (path, header = {}) => { assert.equal((await retrieval(gPort, path, { [PUBLIC_HOST_HEADER]: "evil.example.com", ...header })).status, 200, path); return seen.at(-1); };
  const before = process.env.GW_PUBLIC_ORIGIN;
  try {
    delete process.env.GW_PUBLIC_ORIGIN;
    assert.equal(await asked("/api/logins/imports", { Host: "Cbase.example.org:8443" }), "cbase.example.org");
    process.env.GW_PUBLIC_ORIGIN = "https://public.example.org";
    assert.equal(await asked("/api/logins", { Host: "cbase.example.org" }), "cbase.example.org,public.example.org");
    assert.equal(await asked("/api/logins", { Host: "public.example.org" }), "public.example.org");
    for (const path of ["/api/chats", "/api/loginsx", "/api/files?path=/api/logins/x"]) assert.equal(await asked(path), null, path);
  } finally {
    if (before === undefined) delete process.env.GW_PUBLIC_ORIGIN; else process.env.GW_PUBLIC_ORIGIN = before;
    await to(gateway);
    await to(backend);
  }
});

test("the path the gateway has read is the path the backend gets — no spelling is one thing here and another there; a query stays as it is", async () => {
  const seen = [];
  const backend = http.createServer((req, res) => { seen.push(req.url); res.end(); });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  try {
    for (const path of ["/api/browsers/0-0/devtools/../stream", "/api/a/%2e%2e/b", "//x/api/c?q=a/../b&n=%2F"]) assert.equal((await retrieval(gPort, path, {})).status, 200);
    assert.deepEqual(seen, ["/api/browsers/0-0/stream", "/api/b", "/api/c?q=a/../b&n=%2F"]);
  } finally {
    await to(gateway);
    await to(backend);
  }
});

// ── the ANSWER ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// An answer of the container arrives on the gateway's origin, next to /gw/*. The gateway passes on the headers the clients need and no
// other, no redirect, forbids sniffing, and gives everything a browser would open as a document an opaque origin without scripts — in
// addition to the policy the backend sends.
// Sabotage (proxy.js): answerHeaders over all of `headers` instead of ANSWER_HEADERS => "carries only the headers" red; answerStatus
// letting a 3xx through => "a redirect" red; a header struck from ANSWER_HEADERS => "every header the backend sets" red; the sandbox
// only when the backend sent no policy of its own => "a policy of the backend" red; isDocumentType without `!m ||` => "missing" red;
// without the 304 branch => the 304 test red.
const MALICIOUS = {
  "Set-Cookie": "cbase_session=FROM-CONTAINER; Path=/; HttpOnly", "Set-Cookie2": "x=1", "Clear-Site-Data": "\"cookies\"",
  Refresh: "0; url=https://foreign.example/", Link: "</b.js>; rel=preload", "Service-Worker-Allowed": "/",
  Location: "/gw/logout", "Content-Location": "/gw/me", "WWW-Authenticate": "Basic realm=\"your password\"", "Proxy-Authenticate": "Basic realm=\"x\"",
  "Strict-Transport-Security": "max-age=0", NEL: "{\"report_to\":\"g\",\"max_age\":31536000}", "Report-To": "{\"group\":\"g\"}", "Reporting-Endpoints": "g=\"https://foreign.example\"",
  "Alt-Svc": "h3=\":9\"", "Accept-CH": "Sec-CH-UA-Full-Version", "Critical-CH": "Sec-CH-UA", "Access-Control-Allow-Origin": "*", "X-Unknown-Tomorrow": "1",
};
// One turn of the event loop — an ordering, no deadline (PassThrough forwards within the same turn).
const round = () => new Promise((r) => setImmediate(r));

function retrievalWithHeader(port, path) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path, agent: false }, (res) => {
      let b = "";
      res.on("data", (d) => { b += d; });
      res.on("end", () => resolve({ status: res.statusCode, header: res.headers, body: b }));
    });
    r.on("error", reject);
    r.end();
  });
}

test("an /api/* answer carries only the headers the clients need, and nosniff; what the gateway has set itself stays", async () => {
  const useful = { "content-disposition": "attachment; filename=x", "cache-control": "no-store", etag: "\"e\"", "accept-ranges": "bytes", vary: "Accept-Encoding", allow: "GET" };
  const backend = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": 2, "X-Content-Type-Options": "sniff-it", ...useful, ...MALICIOUS });
    res.end("ok");
  });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => {
    res.setHeader("strict-transport-security", "max-age=31536000"); // index.js handle, behind TLS
    proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} });
  });
  const gPort = await listen(gateway);
  try {
    for (const path of ["/api/projects", "/api/events", "/api/browsers/0f0f-1/x"]) {
      const { status, header } = await retrievalWithHeader(gPort, path);
      assert.equal(status, 200);
      const { date, connection, ...rest } = header; // Node's own
      assert.ok(date && connection);
      assert.deepEqual(rest, { "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff", "content-type": "text/plain", "content-length": "2", ...useful }, path);
    }
  } finally {
    await to(gateway);
    await to(backend);
  }
});

test("a redirect of the container is a 502 without its target, whatever the method; 304 and every other answer keep their status", async () => {
  let status = 200;
  const backend = http.createServer((req, res) => { req.resume(); res.writeHead(status, { Location: "/gw/logout", "Content-Type": "text/plain" }); res.end(); });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  try {
    for (const method of ["GET", "POST", "DELETE"]) {
      for (status of [300, 301, 302, 303, 305, 307, 308, 399, 600, 999]) assert.equal((await retrieval(gPort, "/api/x", {}, method)).status, 502, `${method} ${status}`);
      for (status of [200, 201, 204, 206, 304, 400, 401, 404, 409, 413, 416, 500, 503]) assert.equal((await retrieval(gPort, "/api/x", {}, method)).status, status, method);
    }
    status = 307;
    assert.equal((await retrievalWithHeader(gPort, "/api/x")).header.location, undefined);
    assert.deepEqual([0, 99, 101, 199].map(answerStatus), [0, 0, 0, 0]);
  } finally {
    await to(gateway);
    await to(backend);
  }
});

// The list is an allowlist, so a header a new route sets would vanish without a word. This reads the backend's sources: every header
// name in a writeHead or setHeader, in the object literals named there, in the calls that hand one on (supplyFile, supplyBytes) and in
// the functions that build one (servingHeader …). A writeHead with something else is red as well: teach this test to read it.
test("every header the backend sets on an answer is one the gateway passes on, or is named here with its reason", () => {
  const NOT_PASSED = {
    connection: "how one connection is run ends at the gateway",
    "x-content-type-options": "the gateway sets it itself",
    "x-cbase-fenced": "only on answers to a project's network, which do not come through the gateway (projectbox/fence.js)",
    "x-cbase-user": "for the gateway alone, which asks itself whose container answered (`namesAnother`)",
  };
  // Answers that do not come through proxyRequest, or are built from another answer's headers — each looked at by hand.
  const NOT_READ = {
    "preview/rewrite-proxy.js": "a listener of its own for previews and public addresses, on another origin",
    "projectbox/fence.js": "hands on what a route has set (`filteredHeader`)",
  };
  const root = new URL("../../server/backend/electron/server/", import.meta.url);
  const passed = new Set(ANSWER_HEADERS);
  const seen = new Set();
  const foreign = [];
  // The text from an opening bracket to its closing one (strings and template literals with brackets do not occur in header literals).
  const bracketed = (text, from) => {
    let depth = 0;
    for (let i = from; i < text.length; i++) {
      if ("([{".includes(text[i])) depth++;
      else if (")]}".includes(text[i]) && --depth === 0) return text.slice(from, i + 1);
    }
    return "";
  };
  for (const file of fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".js") && !NOT_READ[f])) {
    const text = fs.readFileSync(new URL(file, root), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const parts = [];
    for (const m of text.matchAll(/\.setHeader\(\s*["'`]([^"'`]+)/g)) parts.push(`{"${m[1]}":`);
    for (const m of text.matchAll(/\.writeHead\(|\bsupply(?:File|Bytes)\((?=res, )/g)) {
      const call = bracketed(text, m.index + m[0].length - 1);
      parts.push(call);
      if (m[0] !== ".writeHead(") continue;
      for (const [, name] of call.matchAll(/(?:,\s*|\.\.\.\(?)((?!false\b)[a-z]\w*)\s*[,)}]/g)) {
        if (!new RegExp(`(?:const|let) ${name} = \\{`).test(text)) foreign.push(`${file}: writeHead takes \`${name}\`, which this test cannot read`);
        for (const d of text.matchAll(new RegExp(`(?:const|let) ${name} = (?=\\{)`, "g"))) parts.push(bracketed(text, d.index + d[0].length));
        for (const d of text.matchAll(new RegExp(`\\b${name}\\[("[^"]+")\\] =`, "g"))) parts.push(`{${d[1]}:`);
      }
    }
    for (const m of text.matchAll(/function (?:serving|download|disposition)Header\b[^{]*(?=\{)/g)) parts.push(bracketed(text, m.index + m[0].length));
    for (const part of parts) {
      // A quoted key, or a bare one spelled like a header (`ETag:`, `Vary:`).
      for (const m of part.matchAll(/(?<=[{,]\s*)(?:["']([A-Za-z][\w-]*)["']|([A-Z][A-Za-z]*))\s*:/g)) {
        const name = (m[1] ?? m[2]).toLowerCase();
        seen.add(name);
        if (!passed.has(name) && !NOT_PASSED[name]) foreign.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(foreign, []);
  // The reading itself: it has found everything on the list — a list entry nobody sets any more goes, too.
  assert.deepEqual([...passed, ...Object.keys(NOT_PASSED)].filter((k) => !seen.has(k)), []);
});

test("a document from the container gets an opaque origin without scripts, in addition to the backend's own policy; what the clients show and load stays as the backend sent it", async () => {
  // As the backend serves its foreign files (outputs, artifacts, attachments, context files: runtime/serving.js), and a hostile one.
  let answer = null;
  const backend = http.createServer((req, res) => {
    const [status, header, body] = answer;
    res.writeHead(status, header);
    res.end(body);
  });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  const ask = async (header, { path = "/api/x", status = 200, body = "body" } = {}) => {
    answer = [status, header, body];
    const r = await retrievalWithHeader(gPort, path);
    assert.deepEqual([r.status, r.body], [status, body]);
    return r.header;
  };
  const policies = (h) => (h["content-security-policy"] ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  try {
    for (const type of ["text/html", "TEXT/HTML; charset=utf-8", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "application/rss+xml", "text/xsl",
      "multipart/x-mixed-replace; boundary=b", "message/rfc822", "", "html", "*/*", "text/plain, text/html", "text/plain; x=y, text/html"]) {
      for (const own of [undefined, "default-src *", "sandbox allow-scripts allow-same-origin"]) {
        const header = await ask({ "Content-Type": type, ...(own ? { "Content-Security-Policy": own } : {}) });
        assert.deepEqual(policies(header), [...(own ? [own] : []), "sandbox"], `${type || "an empty type"} with a policy of the backend: ${own}`);
      }
    }
    assert.deepEqual(policies(await ask({})), ["sandbox"], "a missing type");
    // The backend's own files: its sandbox stays, the gateway's loosens and tightens nothing about it (both without scripts).
    for (const type of ["text/html; charset=utf-8", "image/svg+xml; charset=utf-8", "application/xml"]) {
      const header = await ask({ "Content-Type": type, ...servingHeader(type) });
      assert.deepEqual(policies(header), [SANDBOX_CSP, "sandbox"], type);
    }
    // No document: nothing added. Chromium refuses its PDF viewer in a sandbox, so a policy here would empty the preview.
    for (const type of ["application/pdf", "application/json; charset=utf-8", "text/plain; charset=utf-8", "text/event-stream", "image/png", "video/mp4", "audio/mpeg", "application/zip",
      "application/octet-stream", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]) {
      const header = await ask({ "Content-Type": type, "Content-Disposition": "inline; filename=x", ETag: "e", "Accept-Ranges": "bytes" });
      assert.deepEqual([policies(header), header["content-type"], header["content-disposition"], header.etag], [[], type, "inline; filename=x", "e"], type);
    }
    const part = await ask({ "Content-Type": "video/mp4", "Content-Range": "bytes 0-3/9", "Content-Length": 4 }, { status: 206 });
    assert.deepEqual([part["content-range"], part["content-length"]], ["bytes 0-3/9", "4"]);
  } finally {
    await to(gateway);
    await to(backend);
  }
});

// Sabotage: the request built outside the try (proxy.js proxyRequest) => red (an uncaught ERR_INVALID_CHAR); the catch without `refuse`
// => red (no answer, and the connection stays counted).
test("a request Node refuses to pass on is a 400, and nothing of it stays counted", async () => {
  const gateway = http.createServer((req, res) => {
    req.headers["x-bad"] = "a\nb"; // Node's parser lets no such value in today
    proxyRequest(req, res, { port: 1, userId: "u-bad", onActivity: () => {} });
  });
  const gPort = await listen(gateway);
  try {
    for (const method of ["GET", "POST"]) assert.equal((await retrieval(gPort, "/api/x", {}, method)).status, 400);
    assert.equal(openConnections("u-bad"), 0);
  } finally { await to(gateway); }
});

test("the DevTools path, by its normalised name (index.js answers 404)", () => {
  for (const [path, is] of [
    ["/api/browsers/0f0f-1/devtools", true], ["/api/browsers/0f0f-1/devtools/inspector.html", true], ["/api/browsers/x/devtools/page/1", true],
    ["/api/browsersx/devtools/a", false], ["/api/browsers/a/devtoolsx", false], ["/api/browsers/a/stream", false], ["/x/api/browsers/a/devtools", false],
  ]) assert.equal(isDevtoolsPath(path), is, path);
});

test("a 304 changes neither type nor policy of the answer the browser has stored", () => {
  const header = answerHeaders({ "content-type": "text/html", "content-security-policy": "default-src *", etag: "e", "set-cookie": ["a=1"] }, { status: 304 });
  assert.deepEqual(header, { etag: "e", "x-content-type-options": "nosniff" });
  assert.equal(isDocumentType(undefined), true);
});

// ── an UPGRADE ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Sabotage (proxy.js): switchingHead that also splits at a bare LF or drops a line it cannot read instead of refusing => "strictly" red;
// without the check of `upgrade` => red; bridgeUpgrade with `socket.pipe(up)` from the start => "nothing of the client" red; without
// the cap => "over the cap" red; without the clock => "in time" red; the switchingHead of one side changed alone => "the same" red.
const HEAD = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade";
const NO_SWITCH = {
  "another status": "HTTP/1.1 200 OK\r\nUpgrade: websocket", "a refusal": "HTTP/1.1 404 Not Found", "HTTP/1.0": "HTTP/1.0 101 x\r\nUpgrade: websocket",
  "an early hint first": "HTTP/1.1 103 Early Hints\r\nLink: <x>", "a blank line first": `\r\n${HEAD}`, "no upgrade": "HTTP/1.1 101 x\r\nConnection: Upgrade",
  "another protocol": "HTTP/1.1 101 x\r\nUpgrade: h2c", "a bare LF": `${HEAD}\r\nX-A: 1\nSet-Cookie: cbase_gw=a`, "a bare CR": `${HEAD}\r\nX-A: 1\rSet-Cookie: cbase_gw=a`,
  "a bare LF in an allowed line": `${HEAD}\r\nSec-WebSocket-Accept: a\nSet-Cookie: b`, "a NUL": `${HEAD}\r\nX-A: \0`, "a folded line": `${HEAD}\r\nX-A: 1\r\n Set-Cookie: b`,
  "a blank before the colon": `${HEAD}\r\nX-A : 1`, "no colon": `${HEAD}\r\nX-A`, "an empty name": `${HEAD}\r\n: 1`, "a line twice": `${HEAD}\r\nSec-WebSocket-Accept: a\r\nSec-WebSocket-Accept: b`,
  "a LF in the status line": `HTTP/1.1 101 x\nSet-Cookie: a\r\nUpgrade: websocket`, "nothing": "",
};
test("an upgrade's head is read strictly and written anew: only a WebSocket's 101, only its own lines — gateway and backend the same", () => {
  assert.equal(switchingHead.toString(), inBackend.switchingHead.toString(), "the two copies differ");
  for (const [name, head] of Object.entries(NO_SWITCH)) assert.equal(switchingHead(head), null, name);
  const malicious = Object.entries(MALICIOUS).map(([k, v]) => `${k}: ${v}`).join("\r\n");
  assert.equal(switchingHead(`HTTP/1.1 101 Any\r\nUPGRADE:WebSocket\r\nconnection: keep-alive, upgrade\r\n${malicious}\r\nsec-websocket-accept: abc= \r\nSec-WebSocket-Protocol: p\r\nSec-WebSocket-Extensions: e; x=1`),
    `${HEAD}\r\nSec-WebSocket-Accept: abc=\r\nSec-WebSocket-Protocol: p\r\nSec-WebSocket-Extensions: e; x=1\r\n\r\n`);
});

// Two connected sockets: `[ours, theirs]`, with what arrives at the far end as `theirs.text` and its close as `theirs.whenClosed`. Ours is
// the accepted one towards the client and the connecting one towards the container, as in the gateway.
async function socketPair(server, port, { toContainer = false } = {}) {
  const accepting = new Promise((r) => server.once("connection", r));
  const connecting = net.connect(port, "127.0.0.1");
  const [ours, theirs] = toContainer ? [connecting, await accepting] : [await accepting, connecting];
  ours.on("error", () => ours.destroy());
  for (const one of [ours, theirs]) server.on("done", () => one.destroy());
  theirs.on("error", () => {});
  theirs.on("end", () => theirs.end());
  theirs.text = "";
  const waiting = [];
  theirs.on("data", (d) => { theirs.text += d.toString("latin1"); for (const w of [...waiting]) if (theirs.text.includes(w.part)) { waiting.splice(waiting.indexOf(w), 1); w.r(); } });
  theirs.gets = (part) => (theirs.text.includes(part) ? Promise.resolve() : new Promise((r) => waiting.push({ part, r })));
  theirs.whenClosed = new Promise((r) => theirs.on("close", r));
  return [ours, theirs];
}

for (const [where, bridge] of [["gateway", bridgeUpgrade], ["backend", inBackend.bridgeUpgrade]]) {
  test(`${where}: nothing of the client reaches the container before its 101; then both ways are open; anything but a 101 ends both with an answer of our own`, async () => {
    const server = net.createServer({ allowHalfOpen: true }).setMaxListeners(0); // as an http server's sockets
    const port = await listen(server);
    try {
      const [socket, client] = await socketPair(server, port);
      const [up, container] = await socketPair(server, port, { toContainer: true });
      client.write("EARLY-1 ");
      bridge(up, socket, { head: Buffer.from("HEAD ") });
      container.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nSet-Coo");
      container.write("kie: cbase_gw=FROM-CONTAINER\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: abc\r\n");
      while (up.bytesRead < 130) await round();
      assert.equal(client.text + container.text, "", "something went through before the head ended");
      container.write("\r\nFRAME-1");
      await client.gets("FRAME-1");
      assert.equal(client.text, `${HEAD}\r\nSec-WebSocket-Accept: abc\r\n\r\nFRAME-1`);
      client.write("LATE");
      await container.gets("LATE");
      assert.equal(container.text, "HEAD EARLY-1 LATE", "in the order the client sent it");
      container.write("FRAME-2 Set-Cookie: stays, this is a frame\r\n\r\n");
      await client.gets("this is a frame\r\n\r\n");
      container.destroy();
      await client.whenClosed;
      assert.ok(client.text.endsWith("this is a frame\r\n\r\n"), "an HTTP answer in the middle of the frames");

      for (const [name, head] of [...Object.entries(NO_SWITCH), ["over the cap", `${HEAD}\r\nX-A: ${"a".repeat(20_000)}`]]) {
        const [s, c] = await socketPair(server, port);
        const [u, k] = await socketPair(server, port, { toContainer: true });
        c.write("GET /gw/me HTTP/1.1\r\nCookie: cbase_gw=OTHER\r\n\r\n"); // what a proxy in front would send next on this connection
        bridge(u, s);
        k.write(Buffer.from(`${head}\r\n\r\nBODY`, "latin1"));
        await Promise.all([c.whenClosed, k.whenClosed]);
        assert.match(c.text, /^HTTP\/1\.1 (502 Bad Gateway|404 Not Found)\r\nConnection: close\r\nContent-Length: 0\r\n\r\n$/, name);
        assert.equal(k.text, "", `${name}: the container got what came after the upgrade`);
      }
      // A container that never says anything, one that hangs up, and a client that leaves.
      const [s1, c1] = await socketPair(server, port);
      const [u1, k1] = await socketPair(server, port, { toContainer: true });
      bridge(u1, s1, { deadlineMs: 1 });
      await Promise.all([c1.whenClosed, k1.whenClosed]);
      assert.match(c1.text, /^HTTP\/1\.1 50[24] /, "in time");
      const [s2, c2] = await socketPair(server, port);
      const [u2, k2] = await socketPair(server, port, { toContainer: true });
      bridge(u2, s2);
      k2.destroy();
      await c2.whenClosed;
      assert.match(c2.text, /^HTTP\/1\.1 502 /);
    } finally { server.emit("done"); await to(server); }
  });
}

// ── a response the backend breaks off ─────────────────────────────────────────────────────────────────────────────────────────
// `ur.pipe(res)` ends the client only at a complete end: a backend that broke off midway (crash, container swap, failed archive)
// left the client on an open connection forever, a reset ended the response as if it were whole.
// Sabotage: proxy.js without endAsBackend => every "broken" row and the event-stream row "still open"; with the former `res.end()`
// in up.on("error") => "reset, chunked" ends "whole"; `ur.complete` ignored => the response to the slow client is cut off.
// No clock: "still open" is said once the backend's side is closed AND further requests have gone through the same gateway.
function outcome(port, path, { method = "GET", body = null } = {}) {
  let received;
  const begun = new Promise((r) => { received = r; });
  const end = new Promise((resolve) => {
    const r = http.request({ host: "127.0.0.1", port, path, method, agent: false }, (res) => {
      let b = "";
      res.on("data", (d) => { b += d; received(); });
      res.on("error", () => {});
      res.on("close", () => resolve({ how: res.complete ? "whole" : "broken", body: b, status: res.statusCode }));
    });
    r.on("error", (e) => { received(); resolve({ how: `error ${e.code}` }); });
    if (body) r.write(body); else r.end();
  });
  return { begun, end };
}

test("a response the backend breaks off ends the client's connection as broken; an event stream ends cleanly, a complete response stays whole", async () => {
  const kinds = {
    "/chunked": { "content-type": "application/zip" },
    "/length": { "content-type": "application/zip", "content-length": "1000" },
    "/events": { "content-type": "text/event-stream; charset=utf-8" },
  };
  let held = null;
  let uploadSocket = null;
  let clientReads;
  const clientReady = new Promise((r) => { clientReads = r; });
  const backend = http.createServer((req, res) => {
    if (req.url === "/ping") return res.end("ok");
    if (req.url === "/slow-client") return res.end("all of it");
    if (req.url === "/early") { uploadSocket = req.socket; res.writeHead(413, { "content-type": "text/plain", "content-length": "9" }); return res.end("too large"); }
    res.writeHead(200, kinds[req.url]);
    res.write("data: 1\n\n");
    held = res;
  });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => {
    // A client that takes nothing yet: what the gateway sends waits in its own socket.
    if (req.url === "/slow-client") {
      for (const k of ["_write", "_writev"]) {
        const real = req.socket[k];
        req.socket[k] = (...a) => { clientReady.then(() => real.apply(req.socket, a)); };
      }
    }
    proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} });
  });
  const gPort = await listen(gateway);
  const verdict = async (o) => {
    let r = null;
    o.end.then((x) => { r = x; });
    for (let i = 0; i < 30 && !r; i++) await retrieval(gPort, "/ping", {});
    return r ?? { how: "still open" };
  };
  const ways = {
    closed: (res) => res.socket.destroy(),
    reset: (res) => res.socket.resetAndDestroy(),
    ended: (res) => res.end(),
  };
  try {
    for (const [path, way, how] of [
      ["/chunked", "closed", "broken"], ["/length", "closed", "broken"], ["/chunked", "reset", "broken"], ["/length", "reset", "broken"],
      ["/chunked", "ended", "whole"], ["/events", "closed", "whole"], ["/events", "reset", "whole"], ["/events", "ended", "whole"],
    ]) {
      const o = outcome(gPort, path);
      await o.begun;
      const closed = new Promise((r) => held.once("close", r));
      ways[way](held);
      await closed;
      const r = await verdict(o);
      assert.deepEqual([r.how, r.body], [how, "data: 1\n\n"], `${path} ${way}`);
    }
    // The backend is long done while the response still waits for a slow client: nothing is cut off.
    const late = outcome(gPort, "/slow-client");
    assert.equal((await verdict(late)).how, "still open");
    clientReads();
    const all = await late.end;
    assert.deepEqual([all.how, all.body], ["whole", "all of it"]);
    // The backend answers before the upload is through and breaks the connection off: the answer is whole. Only once the answer is
    // there — a reset that overtakes it takes it along on Linux, and no proxy could save it.
    const upload = outcome(gPort, "/early", { method: "POST", body: Buffer.alloc(256 * 1024) });
    await upload.begun;
    uploadSocket.resetAndDestroy();
    const early = await upload.end;
    assert.deepEqual([early.how, early.status, early.body], ["whole", 413, "too large"]);
  } finally {
    await to(gateway);
    await to(backend);
  }
});

// Sabotage: `req.headers` passed on as it is => the backend sees "close"; `ur.headers` given back as it is => the client that asked for
// "close" reads "keep-alive".
test("how a connection is run ends at the gateway: a client's `close` never reaches the backend, the backend's `keep-alive` never the client", async () => {
  const seen = [];
  const backend = http.createServer((req, res) => {
    seen.push(req.headers.connection);
    res.writeHead(200, { "content-type": "text/plain", connection: "keep-alive", "keep-alive": "timeout=77" });
    res.end("ok");
  });
  const bPort = await listen(backend);
  const gateway = http.createServer((req, res) => proxyRequest(req, res, { port: bPort, userId: "u1", onActivity: () => {} }));
  const gPort = await listen(gateway);
  const ask = (connection) => new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: gPort, path: "/api/x", headers: { connection }, agent: false }, (res) => { res.resume(); res.on("end", () => resolve(res.headers)); });
    r.on("error", reject);
    r.end();
  });
  try {
    const closing = await ask("close");
    assert.deepEqual([closing.connection, closing["keep-alive"]], ["close", undefined]);
    const staying = await ask("keep-alive");
    assert.equal(staying.connection, "keep-alive");
    assert.notEqual(staying["keep-alive"], "timeout=77");
    assert.deepEqual(seen, ["keep-alive", "keep-alive"]);
  } finally {
    await to(gateway);
    await to(backend);
  }
});

test("destroyWhenLeft — a client that leaves during the wait is noticed; what one that stays has already sent is still there for the pipe", async () => {
  const server = net.createServer({ allowHalfOpen: true, pauseOnConnect: true });
  const port = await listen(server);
  const pair = async () => {
    const accepted = new Promise((r) => server.once("connection", r));
    const client = net.connect(port, "127.0.0.1");
    return [client, await accepted];
  };
  const [leaver, one] = await pair();
  destroyWhenLeft(one);
  const closed = new Promise((r) => one.once("close", r));
  leaver.destroy();
  await closed;

  const [stayer, two] = await pair();
  const lookEnds = destroyWhenLeft(two);
  const arrived = new Promise((r) => two.once("readable", r));
  stayer.write("early frame;");
  await arrived;
  assert.equal(two.destroyed, false);
  lookEnds();
  const out = new PassThrough();
  two.pipe(out);
  stayer.end("late frame");
  let text = "";
  for await (const d of out) text += d;
  assert.equal(text, "early frame;late frame");
  two.destroy();
  await to(server);
});
