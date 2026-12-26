// The gateway is ONE process for all users, and it reads what a container and a signed-in user send. Against the REAL process (index.js
// as a child, gateway-harness.mjs): whatever stands in a head, the gateway answers or closes, and lives on for the next request. And an
// upgrade the container does not take must not leave a connection open on which a reverse proxy in front sends the next user's request.
//
// Sabotage: proxy.js PER_CONNECTION without `trailer` and requestHeaders/answer without their try => "a signed-in user" red (the
// gateway ends with ERR_HTTP_TRAILER_INVALID); answerHeaders over all headers and writeHead without its try => "a container" red the
// same way; answerStatus letting everything through => red ("099"); up.on("close") struck => red (the 101 to a normal request is never
// answered); a `reason` of any type in vault-grants.js openedRequest, `return account.changePassword` without await, a body that is no JSON without
// its status in readBody => "the password vault" resp. "a signed-in user" red; index.js with `socket.pipe(up)` before the 101 => "the next request" red; isDevtoolsPath struck in index.js => the 404
// test red.
//
// No clock: waits on answers and on the end of connections; the gateway's own end ends every wait (that is the red case).
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { prepareSetup } from "./gateway-harness.mjs";
import { fillReceiver } from "./vault-device.mjs";

const HEALTHY = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";

// A container that answers `/api/hostile` with `box.head` as it is, everything else healthily, and notes every byte it got.
async function hostile(gw) {
  const box = { head: "", got: "", port: 0 };
  const sockets = new Set();
  const srv = net.createServer((s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    s.on("error", () => {});
    s.on("data", (d) => {
      const text = d.toString("latin1");
      box.got += text;
      if (/^\S+ \/api\/(hostile|tunnel|browsers|login-gate)/.test(text)) s.write(Buffer.from(box.head, "latin1"));
      else if (/^[A-Z]+ \//.test(text)) s.end(HEALTHY);
    });
  });
  box.port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  box.close = () => { for (const s of sockets) s.destroy(); srv.close(); };
  fs.writeFileSync(path.join(gw.state, "port"), String(box.port));
  return box;
}

async function setup() {
  const gw = await prepareSetup();
  const u = gw.users.createUser({ username: "maintainer", password: "correct-123" });
  const cookie = `cbase_gw=${gw.users.createSession(u.id)}`;
  const box = await hostile(gw);
  await gw.start();
  const alive = async (what) => {
    const status = await fetch(`${gw.base}/gw/info`).then((r) => r.status, (e) => String(e));
    assert.deepEqual([status, gw.alive()], [200, true], `${what}: the gateway has ended\n${gw.log().slice(-1500)}`);
  };
  return { gw, cookie, box, alive, end: async () => { box.close(); await gw.end(); } };
}

test("no head a container answers with ends the gateway, and none leaves the client without an answer", async () => {
  const { gw, cookie, box, alive, end } = await setup();
  const ok = (line) => `HTTP/1.1 200 OK\r\n${line}\r\nContent-Length: 2\r\n\r\nok`;
  try {
    for (const [name, head, status] of [
      ["trailer", ok("Trailer: X-A"), 200], ["te and upgrade", ok("TE: trailers\r\nUpgrade: h2c"), 200], ["proxy lines", ok("Proxy-Authenticate: Basic\r\nProxy-Connection: x"), 200],
      ["a real trailer", "HTTP/1.1 200 OK\r\nTrailer: X-A\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\nX-A: 1\r\nSet-Cookie: a=1\r\n\r\n", 200],
      ["bytes above ASCII", ok("ETag: \xe4\xff"), 200], ["bytes above ASCII in a file name (Node refuses them)", ok("Content-Disposition: attachment; filename=\xe4\xff"), 502], ["an empty value", ok("ETag:"), 200], ["__proto__", ok("__proto__: x\r\nconstructor: y"), 200],
      ["099", "HTTP/1.1 099 x\r\nContent-Length: 2\r\n\r\nok", 502], ["000", "HTTP/1.1 000 x\r\nContent-Length: 0\r\n\r\n", 502], ["999", "HTTP/1.1 999 x\r\nContent-Length: 0\r\n\r\n", 502],
      ["a redirect", "HTTP/1.1 307 x\r\nLocation: /gw/logout\r\nContent-Length: 0\r\n\r\n", 502], ["a 101 nobody asked for", "HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n", 502],
      ["a 101 without a word", "HTTP/1.1 101 x\r\n\r\n", 502], ["four digits", "HTTP/1.1 2000 x\r\nContent-Length: 0\r\n\r\n", 502], ["no HTTP", "SSH-2.0-x\r\n\r\n", 502],
      ["a control character", ok("ETag: a\x01b"), null], ["a NUL", ok("ETag: a\0b"), null], ["a bare LF", ok("X-A: 1\nSet-Cookie: cbase_gw=x"), null], ["a bare CR", ok("X-A: 1\rSet-Cookie: cbase_gw=x"), null],
      ["a folded line", ok("ETag: a\r\n b"), null], ["two lengths", ok("Content-Length: 5"), null], ["a negative length", "HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n", 502],
      ["a length and chunks", ok("Transfer-Encoding: chunked"), null], ["a head without an end", `HTTP/1.1 200 OK\r\nX-A: ${"a".repeat(200_000)}`, 502], ["a refusal with a body and no type", "HTTP/1.1 401 x\r\nWWW-Authenticate: Basic\r\nContent-Length: 1\r\n\r\nx", 401],
    ]) {
      box.head = head;
      for (const [method, body] of [["GET", undefined], ["POST", "{}"]]) {
        const r = await fetch(`${gw.base}/api/hostile`, { method, body, headers: { cookie }, redirect: "manual" }).catch((e) => ({ status: 0, headers: new Headers(), error: e }));
        await alive(`${name}, ${method}`);
        if (status !== null) assert.equal(r.status, status, `${name}, ${method}`);
        for (const k of ["set-cookie", "location", "www-authenticate", "proxy-authenticate", "trailer", "upgrade"]) assert.equal(r.headers.get(k), null, `${name}: ${k}`);
        await r.body?.cancel();
      }
    }
  } finally { await end(); }
});

test("no answer to a question of the password vault ends the gateway, and each gets the person an answer", async () => {
  const { gw, cookie, box, alive, end } = await setup();
  const json = (body) => `HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(body, "latin1")}\r\n\r\n${body}`;
  const id = "request-000000000001";
  try {
    for (const [name, head] of [
      ["a 101 nobody asked for", "HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"], ["a 101 without a word", "HTTP/1.1 101 x\r\n\r\n"], ["no HTTP", "SSH-2.0-x\r\n\r\n"], ["099", "HTTP/1.1 099 x\r\nContent-Length: 0\r\n\r\n"],
      ["a redirect", "HTTP/1.1 307 x\r\nLocation: /gw/logout\r\nContent-Length: 0\r\n\r\n"], ["a trailer", "HTTP/1.1 200 OK\r\nTrailer: X-A\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\nX-A: 1\r\n\r\n"], ["a bare LF", "HTTP/1.1 200 OK\r\nX-A: 1\nX-B: 2\r\n\r\n"],
      ["too much", json("x".repeat(200_000))], ["no JSON", json("{")], ["null", json("null")], ["a number", json("1")], ["a list", json("[null]")], ["bytes above ASCII", json("\xff\xfe")], ["deep", json("[".repeat(50_000))],
      ["__proto__", json(`{"__proto__":{"requestId":"${id}"},"constructor":1}`)], ["objects for texts", json(`{"requestId":"${id}","purpose":{},"origin":{"toString":1},"topOrigin":[],"fields":[{}],"reason":{"toString":1},"publicKey":{}}`)],
      ["a reason that is no text", json(JSON.stringify({ requestId: id, purpose: "login", origin: "https://a.example.com", topOrigin: "https://a.example.com", fields: ["password"], publicKey: fillReceiver().publicKey, reason: { toString: 1 } }))],
      ["odd outcomes", json('{"outcomes":[null,1,"x",{"grantId":{},"status":"rejected","domains":[{}]}],"requestIds":[{}]}')],
    ]) {
      box.head = head;
      for (const route of ["open", "decline"]) {
        const r = await fetch(`${gw.base}/gw/vault/requests/${id}/${route}`, { method: "POST", body: "{}", headers: { cookie, "content-type": "application/json" } });
        const { code } = await r.json();
        // A decline asks for nothing but the status.
        if (r.status !== 200) assert.deepEqual([r.status, code], [502, "BACKEND"], `${name}, ${route}`); else assert.equal(route, "decline", name);
      }
      await alive(name);
    }
  } finally { await end(); }
});

test("no head a signed-in user sends ends the gateway; what only says how one connection is run does not reach the container", async () => {
  const { gw, cookie, box, alive, end } = await setup();
  try {
    box.head = HEALTHY;
    const chunked = "Transfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\nX-A: 1\r\n\r\n";
    for (const [name, method, lines] of [
      ["trailer", "GET", "Trailer: X-A\r\n\r\n"], ["trailer with a length", "POST", "Trailer: X-A\r\nContent-Length: 2\r\n\r\n{}"], ["a real trailer", "POST", `Trailer: X-A\r\n${chunked}`],
      ["te, upgrade, proxy lines", "GET", "TE: trailers, deflate\r\nUpgrade: h2c\r\nProxy-Authorization: Basic x\r\nProxy-Connection: close\r\n\r\n"],
      ["a tolerated odd encoding", "POST", "Transfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n"], ["expect", "POST", "Expect: 100-continue\r\nTrailer: X-A\r\nContent-Length: 2\r\n\r\n{}"], ["another expectation", "GET", "Expect: the-moon\r\n\r\n"],
      ["bytes above ASCII", "GET", "X-Name: \xe4\xff\r\n\r\n"], ["a control character", "GET", "X-Name: a\x01b\r\n\r\n"], ["a bare LF", "GET", "X-Name: a\nX-B: c\r\n\r\n"], ["__proto__", "GET", "__proto__: x\r\n\r\n"],
      ["connection names", "POST", "Connection: close, content-length, host\r\nContent-Length: 2\r\n\r\n{}"], ["a lot", "GET", `X-Name: ${"a".repeat(12_000)}\r\n\r\n`], ["TRACE", "TRACE", "\r\n"], ["CONNECT", "CONNECT", "\r\n"], ["QUERY", "QUERY", "\r\n"],
    ]) {
      box.got = "";
      const v = await gw.connect();
      v.write(Buffer.from(`${method} /api/hostile HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nAuthorization: Basic SECRET\r\nX-Cbase-Vault: SECRET\r\n${lines}`, "latin1"));
      await Promise.race([v.waitForTruthy(/^HTTP\/1\.1 \d{3}[\s\S]*\r\n\r\n/), v.whenClosed]);
      await alive(name);
      v.end();
      assert.doesNotMatch(box.got, /^(trailer|te|upgrade|proxy-[a-z]+|cookie|authorization|x-cbase-vault):/im, name);
    }
    // The header of the vault, whatever stands in it, and what else a route of the vault reads.
    for (const value of ["", "\xe4\xff", "a".repeat(12_000), "a\r\nX-Cbase-Vault: b"]) for (const [method, route] of [["PUT", "/gw/vault/entries/__proto__"], ["DELETE", "/gw/vault"], ["GET", "/gw/vault?since=-1e999&epoch=%00%ff"], ["GET", "/gw/vault/log?before=NaN&limit=-1"], ["GET", "/gw/vault/grants/%"], ["POST", "/gw/vault/requests/%00/open"], ["POST", "/gw/login/start"], ["POST", "/gw/account/password"]]) {
      for (const body of ["{}", "null", "[]", '{"__proto__":1}', "{"]) {
        const v = await gw.connect();
        v.write(Buffer.from(`${method} ${route} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nCookie: ${cookie}\r\nX-Cbase-Vault: ${value}\r\nX-Cbase-Client: ${value}\r\nContent-Length: ${body.length}\r\n\r\n${body}`, "latin1"));
        await v.whenClosed;
        assert.match(v.text(), /^HTTP\/1\.1 (200|4\d\d) /, `${method} ${route} ${body}`);
      }
    }
    await alive("the routes of the vault");
    // The same through the upgrade.
    for (const lines of ["Trailer: X-A\r\nTE: x\r\nProxy-Authorization: Basic x\r\n", "Content-Length: 5\r\n", "Transfer-Encoding: chunked\r\n", "X-Name: \xe4\r\n"]) {
      box.got = "";
      const v = await gw.connect();
      v.write(Buffer.from(`GET /api/tunnel?port=1 HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nAuthorization: Basic SECRET\r\nX-Cbase-Vault: SECRET\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${lines}\r\n`, "latin1"));
      await v.whenClosed;
      await alive(`upgrade, ${lines}`);
      assert.match(v.text(), /^HTTP\/1\.1 502 /);
      assert.match(box.got, /^GET \/api\/tunnel\?port=1 HTTP\/1\.1\r\n/m);
      assert.doesNotMatch(box.got, /^(trailer|te|proxy-[a-z]+|cookie|authorization|x-cbase-vault):/im);
    }
  } finally { await end(); }
});

test("an upgrade the container answers with anything but a 101 ends the connection: the next request on it, another user's, never reaches the container", async () => {
  const { gw, cookie, box, alive, end } = await setup();
  try {
    for (const path of ["/api/tunnel?port=5432", "/api/browsers/0-0/stream"]) {
      for (const [head, status] of [
        ["HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok", 502], ["HTTP/1.1 404 Not Found\r\nSet-Cookie: a=1\r\nContent-Length: 2\r\n\r\nno", 404],
        ["HTTP/1.1 101 x\r\nUpgrade: websocket\r\nX-A: 1\nSet-Cookie: cbase_gw=x\r\n\r\n", 502], ["HTTP/1.1 103 x\r\n\r\nHTTP/1.1 101 x\r\nUpgrade: websocket\r\nSet-Cookie: a=1\r\n\r\n", 502],
      ]) {
        box.head = head;
        box.got = "";
        const v = await gw.connect();
        v.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
        v.write("GET /gw/me HTTP/1.1\r\nHost: x\r\nCookie: cbase_gw=ANOTHER-USER\r\n\r\n");
        await v.whenClosed;
        assert.equal(v.text(), `HTTP/1.1 ${status} ${status === 404 ? "Not Found" : "Bad Gateway"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, head);
        assert.doesNotMatch(box.got, /ANOTHER-USER|gw\/me/, "the next request reached the container");
      }
    }
    await alive("after the refusals");
  } finally { await end(); }
});

test("the DevTools path is a 404, for a request and for an upgrade, however it is spelled — and nothing of it reaches the container", async () => {
  const { gw, cookie, box, alive, end } = await setup();
  try {
    box.head = HEALTHY;
    for (const p of ["/api/browsers/0-0/devtools/inspector.html?ws=x", "/api/browsers/0-0/devtools", "/api/x/../browsers/0-0/devtools/page/1", "/api/browsers/0-0/%2e/devtools/a.js", "//x/api/browsers/0-0/devtools/a"]) {
      const plain = await gw.raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nConnection: close\r\n\r\n`);
      const upgrade = await gw.raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
      for (const answer of [plain, upgrade]) assert.match(answer, /^HTTP\/1\.1 404 Not Found\r\n/, p);
    }
    assert.doesNotMatch(box.got, /devtools/);
    // What the gateway takes for the stream is the stream for the backend, too, which reads the raw path.
    await gw.raw(`GET /api/browsers/0-0/devtools/../stream?w=1 HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    assert.match(box.got, /GET \/api\/browsers\/0-0\/stream\?w=1 HTTP\/1\.1\r\n/);
    await alive("at the end");
  } finally { await end(); }
});
