// Whose events the gateway hears: host ports are handed out anew at every start of a container, and the port that was A's may be B's a
// moment later (a restart of the docker daemon, a deploy). push.js with a lookup of its own, then the real gateway.
//   (1) the stream breaks off, another user's container listens on the old port: the next connection goes to where A's container is now,
//       and nothing of B is delivered or booked as A's
//   (2) a container that names another user is no source: neither its events nor its notices to catch up; one without a name is (older image)
//   (3) without a running container the observer looks for a while, then it is gone — and it is gone at once when it was called off
//   (4) the real gateway: a deploy gives the container a new port, nobody opens cbase — the stream stands again
//   (5) the real gateway: a container that starts later than the gateway, and a user who is unlocked, are listened to by the tick alone
//
// Sabotages, each seen red: the reconnect with the old port ⇒ (1), (4); namesAnother not asked in watchBackend ⇒ (2), not asked in
// fetchFromBackend ⇒ (2); the look at `watchers` after the lookup dropped ⇒ (3); no `subscribe` in the tick ⇒ (5).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { prepareSetup, startEchoBackend } from "./gateway-harness.mjs";
import { fetchJsonFromBackend } from "./proxy.js";
import * as push from "./push.js";
import * as users from "./users.js";

/** A backend that names `user` (null = says nothing) and writes `event` on its stream. */
async function container(user, event, { port = 0, notices = [] } = {}) {
  const open = new Set(), waiting = [];
  const c = { streams: 0, caughtUp: 0 };
  const srv = http.createServer((req, res) => {
    const named = user ? { "x-cbase-user": user } : {};
    if (req.url.startsWith("/api/services/events")) { c.caughtUp++; res.writeHead(200, { "content-type": "application/json", ...named }); res.end(JSON.stringify({ events: notices, seq: notices.at(-1)?.id ?? 0 })); return; }
    c.streams++;
    open.add(res);
    res.on("close", () => open.delete(res));
    res.writeHead(200, { "content-type": "text/event-stream", ...named });
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    for (const w of waiting.splice(0)) w();
  });
  c.port = await new Promise((r) => srv.listen(port, "127.0.0.1", () => r(srv.address().port)));
  c.stream = (n) => (c.streams >= n ? Promise.resolve() : new Promise((r) => waiting.push(r)).then(() => c.stream(n)));
  c.gone = () => new Promise((r) => { srv.closeAllConnections(); srv.close(() => r()); });
  return c;
}

async function withPush(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-watcher-"));
  const heard = [];
  process.env.GW_PUSH_GAP_MS = "5";
  process.env.GW_PUSH_SHORT_MS = "1";
  users.initUsers(dir);
  const uid = users.createUser({ username: "ada", password: "12345678" }).id;
  push.setBackendListener({ event: (u, e) => heard.push([u, e.text ?? e.type]) });
  try { await fn({ uid, heard }); } finally {
    push.unwatchBackend(uid);
    push.setBackendListener(null);
    push.setPortLookup(null);
    delete process.env.GW_PUSH_GAP_MS;
    delete process.env.GW_PUSH_SHORT_MS;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
/** Until `check()`; the emergency brake (no deadline) makes a red line of what never comes. */
async function until(check, what) {
  for (const since = Date.now(); !check();) {
    assert.ok(Date.now() - since < RIPCORD_MS, `never came: ${what}`);
    await new Promise((r) => setImmediate(r));
  }
}
const notice = (id) => ({ type: "notice", notice: { id, title: "of somebody", push: false } });

test("(1) the port is looked up again before each connection — another user's container on the old one is not heard", async () => {
  await withPush(async ({ uid, heard }) => {
    const first = await container(null, { type: "x", text: "ada before" });
    const { port } = first;
    let now = port;
    push.setPortLookup(async (u) => (u === uid ? now : null));
    push.watchBackend(uid, port);
    await until(() => heard.length === 1, "the first event");
    // The daemon starts anew: Bob's container gets Ada's port, Ada's another one.
    const ada = await container(null, { type: "x", text: "ada after" });
    now = ada.port;
    await first.gone();
    const bob = await container(null, notice(900), { port });
    try {
      await until(() => ada.streams === 1 || bob.streams === 1, "a connection after the break");
      assert.deepEqual([ada.streams, bob.streams], [1, 0], "Ada's observer listens to Bob's container");
      await until(() => heard.length === 2, "the event after the break");
      assert.deepEqual(heard, [[uid, "ada before"], [uid, "ada after"]]);
      assert.equal(push.pushObserver(uid).port, ada.port);
      assert.notEqual(users.getPushCursor(uid), 900, "Bob's notice moved Ada's cursor");
    } finally { await ada.gone(); await bob.gone(); }
  });
});

test("(2) a container that names another user is dropped, before a single event of it counts; without a name it is heard", async () => {
  await withPush(async ({ uid, heard }) => {
    users.setPushCursor(uid, 1);
    const bob = await container("bob", notice(900), { notices: [{ id: 901, title: "bell" }] });
    const old = await container(null, { type: "x", text: "older image" });
    const own = await container(uid, { type: "x", text: "own" });
    try {
      push.watchBackend(uid, bob.port);
      await until(() => bob.streams >= 2 || heard.length > 0, "the next look after the refusal");
      assert.deepEqual([heard, bob.caughtUp, users.getPushCursor(uid)], [[], 0, 1]);
      assert.equal(push.pushObserver(uid).lastViolation, "foreign-container");
      for (const c of [old, own]) push.watchBackend(uid, c.port), await until(() => heard.length === (c === old ? 1 : 2), "an event");
      assert.deepEqual(heard.map((h) => h[1]), ["older image", "own"]);
      const ask = (c, user) => fetchJsonFromBackend(c.port, "/api/services/events", { user });
      assert.deepEqual(await ask(bob, uid), { error: "foreign" });
      assert.deepEqual([(await ask(own, uid)).error, (await ask(old, uid)).error, (await ask(bob, undefined)).error], [undefined, undefined, undefined]);
    } finally { await bob.gone(); await old.gone(); await own.gone(); }
  });
});

test("(3) without a running container the observer ends after a while; called off during the lookup, it does not come back", async () => {
  await withPush(async ({ uid }) => {
    process.env.GW_PUSH_GAP_MS = "1";
    let looks = 0;
    push.setPortLookup(async () => { looks++; return null; });
    const a = await container(null, { type: "x" });
    push.watchBackend(uid, a.port);
    await a.stream(1);
    await a.gone();
    await until(() => push.pushObserver(uid) === null, "the end of the observer");
    assert.equal(looks, push.MISSES_MAX + 1);

    const b = await container(null, { type: "x" });
    const c = await container(null, { type: "x" });
    try {
      let answer;
      const asked = new Promise((r) => push.setPortLookup(() => { r(); return new Promise((ok) => { answer = ok; }); }));
      push.watchBackend(uid, b.port);
      await b.stream(1);
      await b.gone();
      await asked;
      push.unwatchBackend(uid);
      answer(c.port);
      await new Promise((r) => setImmediate(r));
      assert.equal(push.pushObserver(uid), null, "an observer that was called off connects again");
    } finally { await c.gone(); }
  });
});

const stream = (e) => e.url === "/api/events";

test("(4) the real gateway: the container gets a new port, nobody asks for anything — its events are heard again", async () => {
  const gw = await prepareSetup({ env: { GW_PUSH_GAP_MS: "5", GW_TICK_MS: "600000" } });
  const next = await startEchoBackend();
  try {
    const { id } = users.createUser({ username: "ada", password: "12345678" });
    gw.listed([`cbase-u-${id}`]);
    await gw.start();
    await gw.echo.waitForTruthy(stream);
    gw.container(`cbase-u-${id}`, { port: next.port });
    const before = gw.echo.seen.filter(stream).length;
    gw.echo.dropStreams();
    await until(() => next.seen.some(stream) || gw.echo.seen.filter(stream).length > before || !gw.alive(), "a new stream");
    assert.deepEqual([next.seen.filter(stream).length, gw.echo.seen.filter(stream).length - before], [1, 0], "the gateway knocks at the old port");
  } finally { await next.close(); await gw.end(); }
});

test("(5) the real gateway: what runs and is not listened to is subscribed by the tick", async () => {
  const gw = await prepareSetup({ env: { GW_TICK_MS: "100" } });
  const [late, locked] = [await startEchoBackend(), await startEchoBackend()];
  try {
    users.createUser({ username: "root", password: "12345678", role: "admin" });
    const a = users.createUser({ username: "ada", password: "12345678" }).id, b = users.createUser({ username: "bob", password: "12345678" }).id;
    users.lockUser(b);
    const admin = users.createSession(users.listUsers().find((u) => u.role === "admin").id);
    gw.container(`cbase-u-${a}`, { port: late.port });
    gw.container(`cbase-u-${b}`, { port: locked.port });
    await gw.start(); // docker lists nothing yet
    gw.listed([`cbase-u-${a}`, `cbase-u-${b}`]);
    await until(() => late.seen.some(stream) || !gw.alive(), "the stream of a container that started late");
    // The tick subscribes both in one go, and asks both for their next scheduled job after it.
    const asked = locked.seen.length;
    await until(() => locked.seen.length > asked || !gw.alive(), "the next tick");
    assert.equal(locked.seen.some(stream), false, "a locked user's container is listened to");
    const r = await fetch(`${gw.base}/gw/admin/users/${b}`, { method: "PATCH", headers: { cookie: `cbase_gw=${admin}`, "content-type": "application/json" }, body: '{"locked":false}' });
    assert.equal(r.status, 200, await r.text());
    await until(() => locked.seen.some(stream) || !gw.alive(), "the stream after the unlock");
    assert.ok(gw.alive(), gw.log());
  } finally { await late.close(); await locked.close(); await gw.end(); }
});
