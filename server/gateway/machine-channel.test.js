// The channel of a connected machine through the real gateway into the user's container: who gets one, into which container, what the container
// hears of it, and when it ends. The container here is an HTTP server of the test that names a user and takes an upgrade or refuses it; the way with
// the real service and the real backend is server/backend/test/machine-gateway-seam.test.js.
//
// Sabotages, each seen red: the status of the container passed on (`refusal: 502` struck); MACHINE_HEADER out of GATEWAY_ONLY; connectTo without
// the comparison of the name, or letting a missing name pass; the port kept from the first look; trackStream in place of closable; `cut` without
// revoke, and without the end of the sockets (hangs: the end is awaited); the entry in `channels` made only after the wait; the older channel left open (hangs); a list that was refused taken for one that was taken; a session that never
// wakes the container (hangs); index.js without `changed` at the lock (hangs).
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { afterChannel } from "../../machine/protocol.js";
import { withGateway } from "./machine-bench.mjs";
import { BACKEND_CHANNEL, MACHINE_HEADER } from "./machine-contract.js";
import { asker, openChannel, pairedMachine } from "./machine-device.mjs";

const WS = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n";

/** A container on a port of its own. `names`: the user it says it is (null = says nothing). `answer`: the head to an upgrade. */
async function container(gw, uid, { names = uid, answer = WS } = {}) {
  const c = { heads: [], sockets: [], asked: [], names, answer, gate: null, put: 200 }; // `put`: the status the list gets
  const srv = http.createServer(async (req, res) => {
    c.asked.push(`${req.method} ${req.url} ${req.headers[MACHINE_HEADER] ?? "-"}`);
    if (c.names) res.setHeader("x-cbase-user", c.names);
    req.resume();
    if (req.method === "PUT" && c.gate) await c.gate;
    if (req.url === "/api/events") { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(": x\n\n"); return; }
    res.writeHead(req.method === "PUT" ? c.put : 200, { "content-type": "application/json" });
    res.end("{}");
  });
  srv.on("upgrade", (req, socket, head) => {
    c.heads.push({ url: req.url, headers: req.headers });
    socket.on("error", () => {});
    socket.on("end", () => socket.end());
    if (c.answer.startsWith("HTTP/1.1 101")) { c.sockets.push(socket); if (head.length) socket.unshift(head); socket.write(c.answer); } else socket.end(c.answer);
  });
  c.port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  c.close = () => { for (const s of c.sockets) s.destroy(); srv.closeAllConnections(); srv.close(); };
  gw.container(`cbase-u-${uid}`, { port: c.port });
  return c;
}
const withMachine = (run, env) => withGateway(async (ctx) => {
  const c = await container(ctx.gw, ctx.gw.ada.id);
  try { await run({ ...ctx, c, uid: ctx.gw.ada.id, m: await pairedMachine(ctx.gw, ctx.as) }); } finally { c.close(); }
}, env);
const once = (socket, event) => new Promise((r) => socket.once(event, r));

test("the machine reaches its user's container: named by the gateway alone, without its token, and bytes go both ways", () => withMachine(async ({ gw, as, c, m }) => {
  const { token } = await m.session();
  const ch = await openChannel(gw, token, { [MACHINE_HEADER]: "forged00", cookie: "cbase_gw=x", "x-cbase-vault": "x" });
  assert.equal(ch.status, 101);
  const [{ url, headers }] = c.heads;
  assert.deepEqual([url, headers[MACHINE_HEADER], headers.authorization, headers.cookie, headers["x-cbase-vault"], headers["sec-websocket-version"]], [BACKEND_CHANNEL, m.id, undefined, undefined, undefined, "13"]);
  ch.socket.write("from the machine");
  assert.equal(String(await once(c.sockets[0], "data")), "from the machine");
  c.sockets[0].write("from the container");
  assert.equal(String(await once(ch.socket, "data")), "from the container");
  assert.equal((await as("GET", "/gw/machines")).json.machines[0].connected, true);
  // It does not count as use of the container: a machine that is merely connected must not keep it awake.
  assert.equal((await as("GET", "/gw/env")).json.activeStreams, 0);
  // On no other way does a client's word for a machine arrive.
  await as("GET", "/api/anything", undefined, { [MACHINE_HEADER]: "forged00" });
  assert.equal(c.asked.some((l) => l.startsWith("GET /api/anything -")), true);
  assert.equal(c.asked.some((l) => l.includes("forged00")), false);
  ch.socket.destroy();
  await once(c.sockets[0], "close");
}));

test("no token, an old one, another's: no channel; and whatever the container answers, the machine only hears 502", () => withMachine(async ({ gw, as, c, m }) => {
  const statusOf = async (token) => (await openChannel(gw, token)).status;
  assert.deepEqual([await statusOf(null), await statusOf("x".repeat(43))], [401, 401]);
  const first = (await m.session()).token, second = (await m.session()).token;
  assert.equal(await statusOf(first), 401, "one token per machine, the newest");
  assert.equal(c.heads.length, 0);
  for (const answer of ["HTTP/1.1 401 x\r\n\r\n", "HTTP/1.1 403 x\r\n\r\n", "HTTP/1.1 404 x\r\n\r\n", "HTTP/1.1 410 x\r\n\r\n", "HTTP/1.1 200 OK\r\n\r\n", "HTTP/1.1 500 x\r\n\r\n", "nonsense\r\n\r\n"]) {
    c.answer = answer;
    assert.equal(await statusOf(second), 502, answer);
  }
  assert.equal(c.heads.length, 7);
  assert.deepEqual(afterChannel(502).processes, "keep");
  // The path belongs to the machine: not to a session, and not under /api either.
  const cookie = `cbase_gw=${gw.users.createSession(gw.ada.id)}`;
  assert.equal((await openChannel(gw, null, { cookie })).status, 401);
  assert.equal((await asker(gw)("GET", "/gw/machine/channel")).status, 404);
  assert.equal((await as("GET", "/api/machines/channel")).status, 404);
}));

test("a container on another port after a deploy is found; the port of somebody else's, or of one that names nobody, gets not one frame", () => withMachine(async ({ gw, c, m, uid }) => {
  const { token } = await m.session();
  assert.equal((await openChannel(gw, token)).status, 101);
  const next = await container(gw, uid);
  try {
    c.close();
    const ch = await openChannel(gw, token);
    assert.deepEqual([ch.status, c.heads.length, next.heads.length], [101, 1, 1]);
    for (const names of ["another-user", null, `${uid}x`]) {
      next.names = names;
      assert.equal((await openChannel(gw, token)).status, 502, String(names));
    }
    assert.equal(next.heads.length, 1);
    next.names = uid;
    assert.equal((await openChannel(gw, token)).status, 101);
  } finally { next.close(); }
}));

test("the port changes hands between the look and the connection: the connection itself has to name the user", () => withMachine(async ({ gw, c, m }) => {
  const { token } = await m.session();
  // The answer to the list still names the right user, the one to the question on the channel's own connection does not.
  const user = c.names;
  Object.defineProperty(c, "names", { get: () => (c.asked.at(-1)?.startsWith("HEAD ") ? "another-user" : user) });
  assert.deepEqual([(await openChannel(gw, token)).status, c.heads.length], [502, 0]);
}));

test("a container that did not take the list gets no channel: it would go by permissions from before; one without the route gets it", () => withMachine(async ({ gw, c, m }) => {
  const { token } = await m.session();
  for (const [status, expected] of [[500, 502], [403, 502], [404, 101], [200, 101]]) {
    c.put = status;
    assert.equal((await openChannel(gw, token)).status, expected, String(status));
  }
  assert.equal(c.heads.length, 2);
}));

test("every change ends the channel and its token, and the next session says what holds now", () => withMachine(async ({ gw, as, admin, m, uid }) => {
  const rev = async () => (await as("GET", "/gw/machines")).json.machines[0].rev;
  for (const [what, change] of [
    ["a name", async () => as("PATCH", `/gw/machines/${m.id}`, { rev: await rev(), name: "Other" })],
    ["a permission", async () => as("PUT", `/gw/machines/${m.id}/grants`, { rev: await rev(), grants: [{ kind: "project", ref: "p", name: "P" }] })],
    ["the stop", () => as("POST", `/gw/machines/${m.id}/stop`, {})],
    ["a new password by an admin", () => admin("POST", `/gw/admin/users/${uid}/password`, { password: "placeholder-by-admin" })],
  ]) {
    assert.equal((await m.startAgain()).status, 200);
    const { token } = await m.session();
    const ch = await openChannel(gw, token);
    assert.equal(ch.status, 101, what);
    assert.equal((await change()).status, 200, what);
    await ch.closed;
    assert.equal((await openChannel(gw, token)).status, 401, `${what}: the token from before`);
  }
  assert.equal((await m.session()).state, "stopped");
}));

test("the stop it reports itself ends the channel too; a locked user's machine loses it, and the container hears of it at once", () => withMachine(async ({ gw, admin, c, m, uid }) => {
  let ch = await openChannel(gw, (await m.session()).token);
  await m.session({ stopId: "stop-1" });
  await ch.closed;
  assert.equal((await m.wish("start", { stopId: "stop-1" })).status, 200);
  const { token } = await m.session();
  ch = await openChannel(gw, token);
  // The channel waited until every list was out: the next one is the lock's own.
  const lists = () => c.asked.filter((l) => l.startsWith("PUT")).length, before = lists();
  await admin("PATCH", `/gw/admin/users/${uid}`, { locked: true });
  await gw.waitUntil(() => lists() > before);
  await ch.closed;
  assert.equal((await openChannel(gw, token)).status, 401);
  assert.equal((await m.session()).state, "stopped", "and ends what runs there");
}));

test("what is taken away while the channel is on its way counts: it does not come about", () => withMachine(async ({ gw, as, c, m }) => {
  const { token } = await m.session();
  let open;
  c.gate = new Promise((r) => { open = r; });
  const before = c.asked.filter((l) => l.startsWith("PUT")).length;
  const ch = openChannel(gw, token).catch(() => ({ status: 0 }));
  await gw.waitUntil(() => c.asked.filter((l) => l.startsWith("PUT")).length > before);
  await as("POST", `/gw/machines/${m.id}/stop`, {});
  open();
  assert.notEqual((await ch).status, 101);
  assert.equal(c.heads.length, 0);
}));

test("one channel per machine: a new one takes the place of one that has not noticed its end; another machine keeps its own", () => withMachine(async ({ gw, as, m }) => {
  const two = await pairedMachine(gw, as, { name: "Two" });
  const { token } = await m.session();
  const old = await openChannel(gw, token), others = await openChannel(gw, (await two.session()).token);
  const now = await openChannel(gw, token);
  await old.closed;
  assert.deepEqual([now.status, now.socket.destroyed, others.socket.destroyed], [101, false, false]);
  assert.deepEqual((await as("GET", "/gw/machines")).json.machines.map((x) => x.connected), [true, true]);
}));

test("a sleeping container: connecting does not wake it, something that runs on the machine does", () => withMachine(async ({ gw, m, uid }) => {
  gw.container(`cbase-u-${uid}`, { stopped: true });
  const starts = () => gw.calls().filter((l) => l === `start cbase-u-${uid}`).length;
  const quiet = await m.session();
  assert.deepEqual([quiet.state, quiet.ready, (await openChannel(gw, quiet.token)).status, starts()], ["ok", false, 502, 0]);
  assert.equal((await m.session({ live: 1 })).ready, false);
  assert.equal(await gw.waitUntil(() => starts() === 1), true);
  while (!(await m.session()).ready) assert.ok(gw.alive()); // the call is written down before it is carried out
  assert.equal(starts(), 1, "once is enough");
}));

test("a request of a page, or of a method that is none, gets no channel", () => withMachine(async ({ gw, m }) => {
  const { token } = await m.session();
  assert.equal((await openChannel(gw, token, { origin: "https://a.example.com" })).status, 403);
  assert.match(await gw.raw(`POST /gw/machine/channel HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nAuthorization: Bearer ${token}\r\n\r\n`), /^HTTP\/1\.1 400 /);
}));
