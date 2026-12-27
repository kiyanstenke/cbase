// Who gets in, and how: TLS in front of the gateway, the origin of a request, the connections of a session. Against the REAL process
// (index.js as a child, gateway-harness.mjs) and an echo backend; the pure rules (outerShell.js) at the end.
//
//   (1) GW_SECURE=1 and a trusted `X-Forwarded-Proto: http`: GET/HEAD ⇒ 308 to the same address under https (never another host), any
//       other method and an upgrade ⇒ 403; public links included. `https` ⇒ the answer carries HSTS, proxied ones too. Without the
//       header (health check, deploy tool on the host) and without GW_SECURE nothing changes.
//   (2) A request of another page — Sec-Fetch-Site other than same-origin/none, or without it a foreign or "null" Origin — is 403 on
//       /gw/*, /api/* and every upgrade, and neither changes anything nor reaches the backend. The own page, the desktop client
//       (Sec-Fetch-Site: none; its tunnel sends neither header) and curl pass; public links, the web UI and GET /gw/admin (only a redirect) are not asked.
//   (3) Signing out closes the event stream and both kinds of tunnels (cookie, ticket) of THIS session; another session of the same
//       user keeps its own. A ticket ends with the session that fetched it.
//   (4) The cookie lives as long as the session, thirty days after the last use: a session of an earlier day gets it anew, once a day,
//       with what the clients ask while they are open. Never without a session, for one that ended, or on a proxied answer.
//
// COUNTER-TESTS (index.js): `overHttp` always false ⇒ (1) red; the HSTS line removed ⇒ (1) red; `fromElsewhere` always false ⇒ (2) red,
// only in upgrade() ⇒ (2) red; `connections.close` removed ⇒ (3) red; closeStreams(userId) in its place ⇒ (3) red (the other device);
// `renewCookie` dropped from /gw/info or from /gw/host, or cookieDue every time ⇒ (4) red.
//
// No clock: waits on answers, on requests at the echo backend and on closed connections.
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { prepareSetup } from "./gateway-harness.mjs";
import { forwardedProto, httpsAddress, requestUrl, sameOriginRequest, sessionConnections, tunnelTickets } from "./outerShell.js";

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
/** Waits for an event; the emergency brake (no deadline, it only acts when the event never comes) turns a hang into a red line. */
function withBrake(event, text) {
  let brake;
  return Promise.race([event, new Promise((_, no) => { brake = setTimeout(() => no(new Error(text)), RIPCORD_MS); })]).finally(() => clearTimeout(brake));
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
    assert.deepEqual(gw.echo.seen.filter((e) => (e.m !== "GET" || e.upgrade) && e.url !== "/api/login-gate/owned"), [], "no refused request reached the backend");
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

test("(2) a request of another page is refused before /gw, /api and every upgrade; the own page and the apps pass", async () => {
  const gw = await prepareSetup({ env: { GW_SECURE: "", GW_PUBLIC_ORIGIN: "" } });
  try {
    const { cookie } = signedIn(gw, "maintainer", "admin");
    await gw.start();
    const own = { Origin: `https://${PUBLIC}` };
    const foreign = [
      { "Sec-Fetch-Site": "same-site", Origin: "https://wiki.example.com" }, { "Sec-Fetch-Site": "same-site" }, { "Sec-Fetch-Site": "cross-site", Origin: "null" },
      { Origin: "https://wiki.example.com" }, { Origin: "null" }, { Origin: `https://${PUBLIC}:8443` },
    ];
    const count = () => gw.users.listUsers().length;
    const before = count();
    for (const [i, h] of foreign.entries()) {
      const name = JSON.stringify(h);
      assert.equal((await ask(gw, "POST", "/gw/admin/users", { ...h, cookie }, { username: `guest${i}`, password: "correct-123", role: "admin" })).status, 403, name);
      assert.equal((await ask(gw, "POST", "/api/probe", { ...h, cookie }, {})).status, 403, name);
      assert.equal((await ask(gw, "GET", "/api/probe", { ...h, cookie })).status, 403, name);
      const lines = Object.entries(h).map(([k, w]) => `${k}: ${w}\r\n`).join("");
      for (const path of ["/api/tunnel?port=7718", "/api/browsers/0a/stream", "/api/browsers/0a/devtools/page/1"]) {
        const up = await openRaw(gw, path, `${UPGRADE}Cookie: ${cookie}\r\n${lines}`);
        assert.equal(up.status, 403, `${path} ${name}`);
        up.v.end();
      }
      assert.equal((await ask(gw, "GET", "/", h)).status, 200, "the web UI is not asked");
      for (const session of [{}, { cookie }]) {
        const jump = await ask(gw, "GET", "/gw/admin", { ...h, ...session });
        assert.deepEqual([jump.status, jump.headers.location], [302, "/?settings=administration"], `a link to the administration ${name}`);
        assert.equal((await ask(gw, "POST", "/gw/admin", { ...h, ...session })).status, 403, "only its GET");
        assert.equal((await ask(gw, "GET", "/gw/admin/administration", { ...h, ...session })).status, 403, "and only this path");
      }
      assert.equal((await ask(gw, "GET", "/gw/public/abcdefghijklmnopqrstuvwxyz012345", h)).status, 404, "a public link answers itself");
    }
    assert.equal(count(), before, "no user was created");
    assert.deepEqual(gw.echo.seen.filter((e) => /probe|tunnel|browsers/.test(e.url)), [], "nothing reached the backend");

    // The own page (with and without Sec-Fetch-Site, behind a proxy that rewrites Host), the desktop client, the iOS app and curl.
    for (const h of [{ "Sec-Fetch-Site": "same-origin", ...own }, { "Sec-Fetch-Site": "same-origin", ...own, Host: "127.0.0.1:7719" }, own, { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "no-cors" }, {}]) {
      assert.equal((await ask(gw, "POST", "/api/probe", { ...h, cookie }, {})).status, 200, JSON.stringify(h));
      assert.equal((await ask(gw, "POST", "/gw/tunnel-ticket", { ...h, cookie })).status, 200, JSON.stringify(h));
    }
    for (const h of [`Origin: https://${PUBLIC}\r\n`, "Sec-Fetch-Mode: websocket\r\n"]) {
      const up = await openRaw(gw, "/api/tunnel?port=5432", `${UPGRADE}Cookie: ${cookie}\r\n${h}`);
      assert.equal(up.status, 101, h);
      up.v.end();
    }
    await gw.drain();
    assert.equal(gw.log().split("Refused a request from another origin").length - 1, 1, "reported once, with the way out");
    assert.match(gw.log(), /GW_PUBLIC_ORIGIN/);
  } finally { await gw.end(); }
});

test("(3) signing out closes this session's stream and tunnels, not those of the user's other device; its tickets end too", async () => {
  const gw = await prepareSetup();
  const open = [];
  try {
    const { u, cookie } = signedIn(gw, "maintainer");
    const other = `cbase_gw=${gw.users.createSession(u.id)}`;
    await gw.start();
    const ticket = async (c) => JSON.parse((await ask(gw, "POST", "/gw/tunnel-ticket", { cookie: c })).text).ticket;
    const connectionsOf = async (c) => {
      const list = [
        await openRaw(gw, "/api/events", `Cookie: ${c}\r\n`),
        await openRaw(gw, "/api/tunnel?port=5432", `${UPGRADE}Cookie: ${c}\r\n`),
        await openRaw(gw, `/api/tunnel?port=5432&ticket=${await ticket(c)}`, UPGRADE),
      ];
      open.push(...list);
      assert.deepEqual(list.map((x) => x.status), [200, 101, 101]);
      return list.map((x) => x.v);
    };
    const mine = await connectionsOf(cookie);
    const theirs = await connectionsOf(other);
    const unused = await ticket(cookie);

    assert.equal((await ask(gw, "POST", "/gw/logout", { cookie })).status, 200);
    await withBrake(Promise.all(mine.map((v) => v.whenClosed)), "the three connections of the ended session are still open");
    const late = await openRaw(gw, `/api/tunnel?port=5432&ticket=${unused}`, UPGRADE);
    assert.equal(late.status, 401, "a ticket of the ended session");
    late.v.end();
    // The other device: still open, and its session answers (a round trip behind the logout).
    assert.equal((await ask(gw, "GET", "/api/probe", { cookie: other })).status, 200);
    assert.deepEqual(theirs.map((v) => v.isClosed()), [false, false, false]);
  } finally {
    for (const x of open) x.v.end();
    await gw.end();
  }
});

test("(4) somebody who uses cbase every day stays signed in: the cookie is renewed once a day", async () => {
  const gw = await prepareSetup({ env: { GW_SECURE: "" } });
  try {
    const DAY = 24 * 3600_000, now = Date.now();
    const old = signedIn(gw, "ada"), other = signedIn(gw, "bob"), fresh = signedIn(gw, "cem"), over = signedIn(gw, "dan");
    const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 });
    const age = (s, created, seen) => db.prepare("UPDATE sessions SET created_at = ?, last_seen = ? WHERE user_id = ?").run(now - created, now - seen, s.u.id);
    age(old, 29 * DAY, DAY);
    age(other, 2 * DAY, 0);
    age(over, 40 * DAY, 31 * DAY);
    await gw.start();
    const given = async (s, at) => (await ask(gw, "GET", at, s ? { cookie: s.cookie } : {})).headers["set-cookie"] ?? null;
    assert.deepEqual([await given(old, "/api/chats"), await given(old, "/gw/me")], [null, null]);
    assert.deepEqual(await given(old, "/gw/info"), [`${old.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`]);
    assert.deepEqual([await given(old, "/gw/info"), await given(old, "/gw/host")], [null, null], "more than once a day");
    assert.equal((await given(other, "/gw/host"))?.length, 1, "an app that stays open asks only for this");
    assert.deepEqual([await given(fresh, "/gw/info"), await given(over, "/gw/info"), await given(null, "/gw/info"), await given({ cookie: "cbase_gw=made-up" }, "/gw/info")], [null, null, null, null]);
    // A day later once more.
    assert.equal(db.prepare("UPDATE sessions SET cookie_at = cookie_at - ? WHERE user_id = ?").run(DAY, old.u.id).changes, 1);
    db.close();
    assert.equal((await given(old, "/gw/info"))?.length, 1);
  } finally { await gw.end(); }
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
    assert.equal(sameOriginRequest({ headers: { host: "127.0.0.1:7719", origin: "https://cbase.example.com" } }), true);
    assert.equal(sameOriginRequest({ headers: { host: "127.0.0.1:7719", origin: "http://cbase.example.com" } }), false);
    assert.equal(sameOriginRequest({ headers: { host: "127.0.0.1:7719", origin: "http://127.0.0.1:7719" } }), true, "the direct address stays its own");
  } finally { if (before === undefined) delete process.env.GW_PUBLIC_ORIGIN; else process.env.GW_PUBLIC_ORIGIN = before; }
  assert.equal(sameOriginRequest({ headers: { host: "cbase.example.com:443", origin: "https://cbase.example.com" } }), true, "the default port");
  assert.equal(sameOriginRequest({ headers: { origin: "https://cbase.example.com" } }), false, "an Origin without a Host");
});

test("outerShell: sessionConnections forgets what closed and never remembers what is already closed", () => {
  const c = sessionConnections();
  const fake = () => { const f = { destroyed: false, on: [], once: (_e, fn) => f.on.push(fn), destroy: () => { f.destroyed = true; for (const fn of f.on.splice(0)) fn(); } }; return f; };
  const [a, b, d] = [fake(), fake(), fake()];
  c.add("s1", a); c.add("s1", b); c.add("s2", d);
  a.destroy();
  c.close("s1");
  assert.deepEqual([b.destroyed, d.destroyed, c.sessions], [true, false, 1]);
  c.add("s3", b);
  d.destroy();
  assert.equal(c.sessions, 0);
  c.close("unknown");
});

// Sabotage: `take` without the comparison with the clock => red.
test("outerShell: a tunnel ticket stands for its session once and for 30 s", () => {
  let now = 1_000;
  const t = tunnelTickets({ clock: () => now });
  const [a, b, c] = [t.issue("s1"), t.issue("s2"), t.issue("s3")];
  assert.match(a, /^[0-9a-f]{48}$/);
  now += 29_999;
  assert.equal(t.take(a), "s1");
  assert.equal(t.take(a), null, "used");
  now += 1;
  assert.equal(t.take(b), null, "expired");
  assert.equal(t.take(null), null);
  assert.equal(t.size, 1);
  t.sweep();
  assert.equal(t.size, 0, "the sweep drops what nobody asked for");
  assert.equal(t.take(c), null);
});
