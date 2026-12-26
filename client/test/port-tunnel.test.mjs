// A forwarded port of the desktop client from the local socket on (client/main.js bindForward): the real main.js against a fake Electron
// (shell-harness.mjs), real local sockets, a fake ticket and a fake WebSocket the test speaks for.
//   (1) the service closes after its answer (Connection: close) while the local program still reads: every byte arrives, then the end
//   (2) a tunnel that broke, or was refused with a reason, is no end of an answer: the local connection goes at once
//   (3) the local program resets its connection while the ticket is on its way: nothing happens to the client
//   (4) a port the system keeps for itself (below 1024 on macOS): the service is forwarded all the same, next to it
//   (5) near the last port nothing above it is tried
//   (6) the client moves to another server: no port leads there any more, and the choice of an instance is over; the same server, also
//       with another scheme, keeps both
//   (7) no tunnel outlives its local connection: not when the forward is stopped, not when the client moves to another server, and none is
//       opened for a connection that went while the ticket was on its way
//
// Sabotages, each seen red: destroy in place of `sock.end()` ⇒ (1); `end` for every close ⇒ (2); the first error listener dropped ⇒ (3), on macOS;
// EACCES treated like a taken port ⇒ (4); no look at 65535 ⇒ (5);
// `forgetForwards` dropped, or without the binds under way ⇒ (6), for every connect ⇒ (6); the tunnel not closed with its socket ⇒ (7),
// no look at the socket after the ticket ⇒ (7).
//
// Run:  node --test client/test/port-tunnel.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import nodeNet from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorld, loadMainProcess, untilWindow } from "./shell-harness.mjs";

const CLIENT_MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "main.js");
const GATEWAY = "http://gateway.test:7719";

async function client(t, { fakes = {}, settings = {} } = {}) {
  const world = buildWorld({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, ...fakes } });
  const file = path.join(world.paths.appData, "cbase Client", "client-settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ serverUrl: GATEWAY, forwards: [], ...settings }));
  await loadMainProcess(CLIENT_MAIN, world);
  const win = await untilWindow(world);
  const c = { world, win, settings: () => JSON.parse(fs.readFileSync(file, "utf8")), ipc: (channel, ...args) => world.calls(channel, win, ...args), tunnels: [], holdTicket: null };
  // The ticket: at once, or when the test lets it go.
  world.electron.net.request = () => {
    const h = {};
    const r = { on(ev, fn) { h[ev] = fn; return r; }, abort() {}, end() {
      Promise.resolve(c.holdTicket).then(() => { const a = new EventEmitter(); h.response(a); a.emit("data", '{"ticket":"T1"}'); a.emit("end"); });
    } };
    return r;
  };
  const real = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor() { this.bufferedAmount = 0; this.sent = []; c.tunnels.push(this); setImmediate(() => { this.onopen(); c.opened?.(this); }); }
    send(chunk) { this.sent.push(chunk); }
    close() { this.closed = true; }
  };
  c.open = () => new Promise((r) => { c.opened = r; });
  t.after(async () => {
    globalThis.WebSocket = real;
    for (const f of await c.ipc("cbase:ports:list")) await c.ipc("cbase:ports:stop", f.port, f.instance);
    world.cleanUp();
  });
  return c;
}
async function freePort() {
  const srv = nodeNet.createServer().listen(0, "127.0.0.1");
  await once(srv, "listening");
  const { port } = srv.address();
  srv.close();
  await once(srv, "close");
  return port;
}
/** A local program at the forwarded port, not reading yet, and its open tunnel. */
async function connected(c) {
  const { localPort } = await c.ipc("cbase:ports:forward", await freePort());
  const opened = c.open();
  const local = nodeNet.connect(localPort, "127.0.0.1");
  local.on("error", () => {});
  local.pause();
  return { local, tunnel: await opened };
}

test("(1) a slow reader gets the whole answer, also when the service closes right after it", async (t) => {
  const c = await client(t);
  const { local, tunnel } = await connected(c);
  const CHUNK = Buffer.alloc(64 * 1024, "x"), CHUNKS = 128; // 8 MiB: more than any socket buffer takes
  for (let i = 0; i < CHUNKS; i++) tunnel.onmessage({ data: CHUNK });
  tunnel.onclose({ code: 1005 }); // the backend's end of a tunnel whose service has closed (ws.close without a code)
  let size = 0;
  local.on("data", (d) => { size += d.length; }).resume();
  const ended = await new Promise((r) => { local.once("end", () => r(true)); local.once("close", () => r(false)); });
  assert.deepEqual([ended, size], [true, CHUNK.length * CHUNKS]);
});

test("(2) a tunnel that broke or was refused ends the local connection at once", async (t) => {
  const c = await client(t);
  for (const end of [(w) => w.onclose({ code: 1006 }), (w) => w.onclose({ code: 1011 }), (w) => w.onerror({})]) {
    const { local, tunnel } = await connected(c);
    for (let i = 0; i < 128; i++) tunnel.onmessage({ data: Buffer.alloc(64 * 1024) });
    let size = 0;
    end(tunnel);
    local.on("data", (d) => { size += d.length; }).resume();
    await once(local, "close");
    assert.ok(size < 128 * 64 * 1024, "a broken answer looks like a complete one");
    assert.equal(tunnel.closed, true);
  }
});

test("(3) a reset while the ticket is on its way is no error of the client", async (t) => {
  const c = await client(t);
  let go;
  c.holdTicket = new Promise((r) => { go = r; });
  const { localPort } = await c.ipc("cbase:ports:forward", await freePort());
  const connections = async (n) => { while ((await c.ipc("cbase:ports:list"))[0].connections !== n) await new Promise((r) => setImmediate(r)); };
  const local = nodeNet.connect(localPort, "127.0.0.1");
  local.on("error", () => {});
  await connections(1);
  local.write("GET / HTTP/1.1\r\n\r\n");
  local.resetAndDestroy();
  await once(local, "close");
  // Nobody reads from the connection before the ticket is there. macOS tells of the reset all the same, Linux only when it is read again.
  if (os.type() === "Darwin") await connections(0); // `process.platform` is the harness's
  go();
  await connections(0); // an uncaught error would have failed this test before
});

/** node:net with a system that refuses the ports below 1024 on 127.0.0.1, as macOS does. */
const strict = (asked) => ({ "node:net": { default: { ...nodeNet, createServer(handler) {
  const srv = nodeNet.createServer(handler), listen = srv.listen.bind(srv);
  srv.listen = (p, ...rest) => {
    asked.push(p);
    if (p > 0 && p < 1024) { setImmediate(() => srv.emit("error", Object.assign(new Error("listen EACCES"), { code: "EACCES" }))); return srv; }
    if (p > 65000) { setImmediate(() => srv.emit("error", Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" }))); return srv; }
    return listen(p, ...rest);
  };
  return srv;
} } } });

test("(4) a service on port 80 or 443 is forwarded next to it, where the system keeps the number for itself", async (t) => {
  const asked = [];
  const c = await client(t, { fakes: strict(asked) });
  for (const port of [80, 443]) {
    asked.length = 0;
    const r = await c.ipc("cbase:ports:forward", port);
    assert.equal(r.error, undefined);
    assert.deepEqual(asked.slice(0, 2), [port, port + 8000], "the own number first, then one that is easy to find");
    assert.ok(r.localPort >= 1024);
    assert.deepEqual((await c.ipc("cbase:ports:list")).filter((f) => f.port === port).map((f) => f.localPort), [r.localPort]);
    assert.equal(await new Promise((ok) => { const s = nodeNet.connect(r.localPort, "127.0.0.1", () => { s.destroy(); ok(true); }).on("error", () => ok(false)); }), true);
  }
});

test("(5) a taken port near the last one: no number above it is tried", async (t) => {
  const asked = [];
  const c = await client(t, { fakes: strict(asked) });
  assert.deepEqual(await c.ipc("cbase:ports:forward", 65530), { error: "no free local port found" });
  assert.equal(Math.max(...asked), 65535);
});

test("(6) another server: the forwards and the choice of the old one end — the same server keeps them", async (t) => {
  const port = await freePort(), other = await freePort();
  const c = await client(t);
  c.world.electron.net.fetch = async () => ({ ok: true, json: async () => ({ gateway: true }) });
  const connect = async (url) => {
    c.win.loadFile("/somewhere/connect.html");
    const loaded = new Promise((r) => { const load = c.win.loadURL; c.win.loadURL = (u) => { c.win.loadURL = load; c.win.loadURL(u); r(); }; });
    const page = { webContents: c.win.webContents, frame: { url: new URL("../connect.html", import.meta.url).href, parent: null } };
    c.win.webContents.mainFrame.url = page.frame.url;
    assert.equal((await c.world.calls("cbase:connect", page, url)).ok, true);
    await loaded;
  };
  const taken = (p) => new Promise((ok) => { const s = nodeNet.connect(p, "127.0.0.1", () => { s.destroy(); ok(true); }).on("error", () => ok(false)); });
  await c.ipc("cbase:ports:forward", port, port);
  await c.ipc("cbase:ports:select", "p-a/main", [other], { mode: "exclusive" });
  for (const same of [GATEWAY, `${GATEWAY}/`, GATEWAY.replace("http:", "https:")]) {
    await connect(same);
    assert.deepEqual([(await c.ipc("cbase:ports:list")).length, c.settings().forwards.length, c.settings().activeInstance], [2, 2, "p-a/main"], same);
  }
  await connect("http://second.test:7719");
  assert.deepEqual([c.settings().serverUrl, c.settings().forwards, c.settings().activeInstance, await taken(port), await taken(other)], ["http://second.test:7719", [], null, false, false]);
  assert.deepEqual([await c.ipc("cbase:ports:list"), await c.ipc("cbase:ports:active")], [[], null]);
  // One that is still being bound when the server changes.
  const bind = c.ipc("cbase:ports:forward", port, port);
  await connect("http://third.test:7719");
  assert.equal((await bind).localPort, port);
  assert.deepEqual([await c.ipc("cbase:ports:list"), await taken(port)], [[], false]);
});

test("(7) a tunnel ends with its local connection, however that one ends", async (t) => {
  const c = await client(t);
  const { local, tunnel } = await connected(c);
  const [forward] = await c.ipc("cbase:ports:list");
  local.resume();
  await c.ipc("cbase:ports:stop", forward.port, forward.instance);
  await once(local, "close");
  await new Promise((r) => setImmediate(r));
  assert.equal(tunnel.closed, true, "the service still has a connection nobody uses");
  // Gone before its ticket came: a tunnel opened now would have nobody who closes it.
  let go;
  c.holdTicket = new Promise((r) => { go = r; });
  const { localPort } = await c.ipc("cbase:ports:forward", await freePort());
  const connections = async (n) => { while ((await c.ipc("cbase:ports:list"))[0].connections !== n) await new Promise((r) => setImmediate(r)); };
  const early = nodeNet.connect(localPort, "127.0.0.1");
  early.on("error", () => {}).resume();
  await connections(1);
  await c.ipc("cbase:ports:stop", (await c.ipc("cbase:ports:list"))[0].port);
  await once(early, "close");
  const before = c.tunnels.length;
  go();
  await new Promise((r) => setImmediate(r));
  assert.equal(c.tunnels.length, before, "a tunnel without a local connection");
});
