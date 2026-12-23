// Who gets in, and how: TLS in front of the gateway. Against the REAL process
// (index.js as a child, gateway-harness.mjs) and an echo backend; the pure rules (outerShell.js) at the end.
//
//   (1) GW_SECURE=1 and a trusted `X-Forwarded-Proto: http`: GET/HEAD ⇒ 308 to the same address under https (never another host), any
//       other method and an upgrade ⇒ 403; public links included. `https` ⇒ the answer carries HSTS, proxied ones too. Without the
//       header (health check, deploy tool on the host) and without GW_SECURE nothing changes.
//
// COUNTER-TESTS (index.js): `overHttp` always false ⇒ (1) red; the HSTS line removed ⇒ (1) red.
//
// No clock: waits on answers, on requests at the echo backend and on closed connections.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { prepareSetup } from "./gateway-harness.mjs";
import { forwardedProto, httpsAddress, requestUrl } from "./outerShell.js";

const PUBLIC = "cbase.example.com";
const UPGRADE = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n";

/** A request with exactly these headers (fetch would set Host and Sec-Fetch-* itself). */
const ask = (gw, method, path, headers = {}, body) => new Promise((ok, no) => {
  const r = http.request({ host: "127.0.0.1", port: gw.port, method, path, headers: { Host: PUBLIC, Connection: "close", ...headers } }, (res) => {
    let text = "";
    res.on("data", (d) => { text += d; });
    res.on("end", () => ok({ status: res.statusCode, headers: res.headers, text }));
  });
  r.on("error", no);
  r.end(body === undefined ? undefined : JSON.stringify(body));
});
/** An open raw connection with this request head; its status once the answer is there (null: closed without one). */
async function openRaw(gw, path, headers) {
  const v = await gw.connect();
  v.write(`GET ${path} HTTP/1.1\r\nHost: ${PUBLIC}\r\n${headers}\r\n`);
  const text = await v.waitForTruthy(/\r\n\r\n/);
  return { v, status: Number(/^HTTP\/1\.1 (\d{3})/.exec(text || "")?.[1] || 0) };
}
const signedIn = (gw, name, role = "user") => {
  const u = gw.users.createUser({ username: name, password: "correct-123", role });
  return { u, cookie: `cbase_gw=${gw.users.createSession(u.id)}` };
};

test("(1) behind TLS: http is redirected or refused, https carries HSTS, a caller without the header is left alone", async () => {
  const gw = await prepareSetup({ env: { GW_SECURE: "1", GW_PUBLIC_ORIGIN: "" } });
  try {
    const { cookie } = signedIn(gw, "maintainer");
    await gw.start();
    const over = (proto) => ({ "X-Forwarded-Proto": proto });
    for (const method of ["GET", "HEAD"]) {
      for (const path of ["/", "/workspaces/?ws=1&chat=2", "/gw/info", "/s/abcdefghijklmnopqrstuvwxyz012345", "/api/health"]) {
        const r = await ask(gw, method, path, over("http"));
        assert.deepEqual([r.status, r.headers.location, r.headers["cache-control"]], [308, `https://${PUBLIC}${path}`, "no-store"], `${method} ${path}`);
        assert.equal(r.headers["strict-transport-security"], undefined, "HSTS over http means nothing");
      }
    }
    assert.equal((await ask(gw, "GET", "//other.example.org/x", over("http"))).headers.location, `https://${PUBLIC}/x`, "never to another host");
    for (const [method, path] of [["POST", "/gw/login"], ["POST", "/api/chats"], ["PUT", "/gw/push/devices/current"], ["DELETE", "/api/chats/1"]]) {
      const r = await ask(gw, method, path, { ...over("http"), cookie });
      assert.deepEqual([r.status, r.headers.location], [403, undefined], `${method} ${path}`);
    }
    const up = await openRaw(gw, "/api/tunnel?port=5432", `${UPGRADE}Cookie: ${cookie}\r\nX-Forwarded-Proto: http\r\n`);
    assert.equal(up.status, 403);
    up.v.end();

    for (const path of ["/", "/gw/info", "/api/chats", "/gw/public/abcdefghijklmnopqrstuvwxyz012345"]) {
      const r = await ask(gw, "GET", path, { ...over("https"), cookie });
      assert.equal(r.headers["strict-transport-security"], "max-age=31536000", path);
    }
    const local = await ask(gw, "GET", "/gw/info");
    assert.deepEqual([local.status, local.headers["strict-transport-security"]], [200, undefined], "a caller on the host");
    assert.equal((await ask(gw, "POST", "/gw/login", {}, { username: "maintainer", password: "correct-123" })).status, 200);
    assert.deepEqual(gw.echo.seen.filter((e) => e.m !== "GET" || e.upgrade), [], "no refused request reached the backend");
  } finally { await gw.end(); }

  const plain = await prepareSetup({ env: { GW_SECURE: "" } });
  try {
    await plain.start();
    for (const proto of ["http", "https"]) {
      const r = await ask(plain, "GET", "/gw/info", { "X-Forwarded-Proto": proto });
      assert.deepEqual([r.status, r.headers["strict-transport-security"]], [200, undefined], `without GW_SECURE, ${proto}`);
    }
  } finally { await plain.end(); }
});

test("outerShell: X-Forwarded-Proto counts only from a trusted hop; the https address keeps to the own host; GW_PUBLIC_ORIGIN", () => {
  const from = (remoteAddress, headers) => ({ socket: { remoteAddress }, headers });
  assert.equal(forwardedProto(from("127.0.0.1", { "x-forwarded-proto": "HTTP, https" })), "http");
  assert.equal(forwardedProto(from("::1", { "x-forwarded-proto": "https" })), "https");
  assert.equal(forwardedProto(from("127.0.0.1", { "x-forwarded-proto": "ws" })), "");
  assert.equal(forwardedProto(from("127.0.0.1", {})), "");
  assert.equal(forwardedProto(from("172.17.0.4", { "x-forwarded-proto": "http" })), "", "a container on the bridge cannot claim it");

  const to = (host, target) => httpsAddress({ headers: { host } }, requestUrl(target));
  assert.equal(to("cbase.example.com:80", "/a?b=1"), "https://cbase.example.com/a?b=1");
  assert.equal(to("[2001:db8::1]:80", "/"), "https://[2001:db8::1]/");
  assert.equal(to("cbase.example.com", "http://other.example.org/x"), "https://cbase.example.com/x");
  for (const host of [undefined, "", "a@b", "a/b", "a b"]) assert.equal(to(host, "/"), null, String(host));

  const before = process.env.GW_PUBLIC_ORIGIN;
  process.env.GW_PUBLIC_ORIGIN = "https://cbase.example.com";
  try {
    assert.equal(to("127.0.0.1:7719", "/a"), "https://cbase.example.com/a");
  } finally { if (before === undefined) delete process.env.GW_PUBLIC_ORIGIN; else process.env.GW_PUBLIC_ORIGIN = before; }
});
