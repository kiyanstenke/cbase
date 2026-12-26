// Network paths of the backend into a project container - the part inspector - and the place a browser runs in. The ports, tunnels and
// probes are in projectbox-network-paths.test.js; the profiles' lock check is in browser-profiles.test.js.
//
// A Node inspector in the project container listens on ITS loopback and reports `ws://127.0.0.1:<p>/...`. B reaches it through the
// instance's IP (DNAT at eth0), with `Host: <IP>:<port>`; at the same port on 127.0.0.1 a service of B would sit. A browser has no network
// path at all: it opens no debugging port, B speaks to it through the `docker exec` that started it (browser-launch.js).
//
// THE INSTRUMENT. A fake DevTools server after the measured behaviour: a host that is no IP and not localhost gives 500; a WebSocket
// WITH an origin 403; it builds `webSocketDebuggerUrl` from the request's host. It listens on the second loopback address
// (fake-docker.mjs secondLoopback - the "instance's IP"), a DECOY of the same build on 127.0.0.1 at the SAME port: whoever
// forgets the host hits the decoy, and the test sees it in its log. (T0) shows that the instrument has the three properties.
// For the browser: fake-chromium.mjs, which speaks over the pipe.
//
// The promises, each with the way that breaks it:
//   (T2) The browser of a converted project (and of an agent in it) starts in the instance (docker exec) and is driven through it, without
//        an address: an instance without an IP has a browser too. Without an instance it starts in B, no exec.
//        Counter-test: `inProject(null, ...)` in browser-launch.js => red.
//   (T3) Inspector (debug.js): with an instance to the IP, without to 127.0.0.1, without IP no start.
//        Counter-test: debug.js without rewriting the reported address => red.
//   (T11) ensureUserBrowser reuses a session only where the browser is supposed to run: `proj:<id>` ran in B, afterwards the project has an
//        instance => a new browser there. Counter-test: `existing.place === placeOf(instance)` removed => red.
//
// Waiting is on events (the fakes' log, the end of a debug session), never on a duration. Connections are closed in the finally,
// `closeAllConnections` before `close`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket as WsClient, WebSocketServer } from "ws";

import { closeBrowser, ensureAgentBrowser, ensureUserBrowser, getBrowser, holdBrowser } from "../electron/server/browsers.js";
import { debugLaunch, debugStop, debugSubscribe } from "../electron/server/debug.js";
import { openEscalations, openCatchUpKills, setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { dockerKind, dockerProgram } from "../electron/server/projectbox/docker.js";
import { FAKE_CHROMIUM_PATH } from "./fake-chromium.mjs";
import { fakeDocker, hostPort, secondLoopback } from "./fake-docker.mjs";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForTruthy(what, fn) {
  for (;;) {
    const v = await fn();
    if (v) return v;
    await pause(25);
  }
}
const mkdtemp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `cbase-s14-${n}-`));

// ── the instrument ─────────────────────────────────────────────────────────────────────────────────────────────────
function hostAllowed(header) {
  const h = String(header || "");
  const name = h.startsWith("[") ? h.slice(1, h.indexOf("]")) : h.split(":")[0];
  return net.isIP(name) !== 0 || name === "localhost";
}
function fakeDevtools(name) {
  const requests = [];
  const socks = new Set();
  const log = (kind, req) => requests.push({ kind, url: req.url, host: req.headers.host || "", origin: req.headers.origin || "" });
  const server = http.createServer((req, res) => {
    log("http", req);
    if (!hostAllowed(req.headers.host)) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Host header is specified and is not an IP address or localhost.");
      return;
    }
    if (req.url === "/json/version") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ Browser: `Fake/${name}`, webSocketDebuggerUrl: `ws://${req.headers.host}/devtools/browser/${name}` }));
      return;
    }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    log("ws", req);
    if (req.headers.origin) { socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); return; }
    if (!hostAllowed(req.headers.host)) { socket.end("HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\n\r\n"); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      socks.add(ws);
      ws.on("close", () => socks.delete(ws));
      ws.on("message", (d) => {
        let m = null;
        try { m = JSON.parse(String(d)); } catch { /* echo */ }
        ws.send(m && m.id !== undefined && m.method ? JSON.stringify({ id: m.id, result: {} }) : String(d));
      });
    });
  });
  return {
    name, server, requests,
    kinds: () => requests.map((a) => `${a.kind} ${a.host}${a.origin ? ` origin=${a.origin}` : ""}`),
    async shutdown() {
      for (const ws of socks) { try { ws.terminate(); } catch {} }
      server.closeAllConnections?.();
      await new Promise((r) => server.close(() => r()));
    },
  };
}
const listen = (server, port, host) => new Promise((resolve, reject) => {
  const error = (e) => reject(e);
  server.once("error", error);
  server.listen(port, host, () => { server.off("error", error); resolve(); });
});
// Instance (second loopback) and decoy (127.0.0.1) at the SAME port.
async function paar(ip) {
  for (;;) {
    const inst = fakeDevtools("instance");
    await listen(inst.server, 0, ip);
    const P = inst.server.address().port;
    const decoy = fakeDevtools("decoy");
    try {
      await listen(decoy.server, P, "127.0.0.1");
      return { inst, decoy, P, shutdown: async () => { await inst.shutdown(); await decoy.shutdown(); } };
    } catch { await inst.shutdown(); }
  }
}
// A raw HTTP fetch with a free Host header (fetch sets it itself).
function raw(host, port, filePath, header) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host, port, path: filePath, headers: header, agent: false }, (res) => {
      let b = "";
      res.on("data", (d) => { b += d; });
      res.on("end", () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    r.on("error", reject);
    r.end();
  });
}
// A WebSocket attempt: resolves with `{ status, ws }` (101 = open), never with a deadline.
function wsAttempt(url, opts = {}) {
  return new Promise((resolve) => {
    const ws = new WsClient(url, { perMessageDeflate: false, ...opts });
    ws.once("open", () => resolve({ status: 101, ws }));
    ws.once("unexpected-response", (_req, res) => { resolve({ status: res.statusCode, ws: null }); try { ws.terminate(); } catch {} });
    ws.once("error", (e) => resolve({ status: 0, error: e.message, ws: null }));
  });
}

const IP = await secondLoopback();

// ── (T0) ───────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(T0) the instrument behaves like the measured Chromium - 500 for names, 403 with origin, URL from the host", async () => {
  const f = await paar(IP);
  try {
    const name = await raw(IP, f.P, "/json/version", { Host: `shop.cbase:${f.P}` });
    assert.equal(name.status, 500, "a name never works");
    const ipv = await raw(IP, f.P, "/json/version", { Host: hostPort(IP, f.P) });
    assert.equal(JSON.parse(ipv.body).webSocketDebuggerUrl, `ws://${hostPort(IP, f.P)}/devtools/browser/instance`, "built from the host");
    const withOrigin = await wsAttempt(`ws://${hostPort(IP, f.P)}/devtools/page/1`, { origin: "http://foreign.example" });
    assert.equal(withOrigin.status, 403, "a WebSocket with an origin is rejected");
    const without = await wsAttempt(`ws://${hostPort(IP, f.P)}/devtools/page/1`);
    assert.equal(without.status, 101);
    without.ws.close();
    assert.deepEqual(f.decoy.requests, [], "the decoy stayed untouched");
  } finally { await f.shutdown(); }
});

// ── start in the instance through the fake docker (T2, T3) ─────────────────────────────────────────────────────────
async function withInstance(fn) {
  const fd = await fakeDocker();
  const tmp = mkdtemp("start");
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  const name = `cbase-p-s14${crypto.randomBytes(4).toString("hex")}`;
  const names = ["CBASE_CONTAINER", "CBASE_DIND", "CBASE_DOCKER_BIN", "CBASE_CHROMIUM", "CBASE_IN_PROJECT_ESCALATION_MS"];
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin, CBASE_IN_PROJECT_ESCALATION_MS: "200" });
    // The container finds the fake programs through its PATH (the wrapper searches the command there).
    execFileSync(fd.bin, ["run", "-d", "--name", name, "-e", `PATH=${bin}:${process.env.PATH}`, "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
    setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(tmp, "processes"), container: (i) => i.containerId });
    const inst = { projectId: "ps14start", instance: "main", identifier: "ps14start/main", containerId: name, ip: IP };
    // The STARTS in the container (through the wrapper) - not the group kills on closing, which may trail behind.
    const execs = () => fd.calls({ daemon: "host" }).filter((a) => a.args[0] === "exec" && a.args.includes("/usr/sbin/cbase-wrapper"));
    return await fn({ fd, tmp, bin, inst, execs });
  } finally {
    await waitForTruthy("escalations and catch-up kills done", () => openEscalations() === 0 && openCatchUpKills() === 0);
    setInProjectSeam(null);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fd.cleanUp();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const script = (file, text) => { fs.writeFileSync(file, text); fs.chmodSync(file, 0o755); return file; };

// Where a browser runs says its gate: the stand-in answers with its profile.
const profileOf = async (id) => (await getBrowser(id).cdp.send("Browser.getVersion")).userAgent;

test("(T2) the browser of a converted project starts in the instance and is driven through docker exec, without any address; without an instance in B", async () => {
  await withInstance(async ({ tmp, inst, execs }) => {
    process.env.CBASE_CHROMIUM = FAKE_CHROMIUM_PATH;
    const profile = (n) => path.join(tmp, `profile-${n}`);
    const b = await ensureUserBrowser({ scopeKey: "proj:s14-inst", profileDir: profile("i"), label: "Shop", workspaceId: "ws", instance: { ...inst, ip: "" } });
    assert.equal(execs().length, 1, "started in the project container");
    assert.ok(execs()[0].args.includes("--remote-debugging-pipe") && !execs()[0].args.some((a) => a.startsWith("--remote-debugging-port")), "over the pipe");
    assert.equal(await profileOf(b.id), profile("i"));
    // The browser of an agent whose run is in the instance.
    fs.mkdirSync(profile("a"));
    const id = await ensureAgentBrowser({ profileDir: profile("a"), chatId: "c1", agentId: "a1", instance: inst, window: { w: 800, h: 600 } });
    assert.equal(execs().length, 2, "the agent's too");
    assert.equal(await profileOf(id), profile("a"));
    const ends = [getBrowser(b.id).end, getBrowser(id).end];
    closeBrowser(b.id);
    holdBrowser(id).release();
    await Promise.all(ends);

    const prior = execs().length;
    const bB = await ensureUserBrowser({ scopeKey: "proj:s14-b", profileDir: profile("b"), label: "B", workspaceId: "ws" });
    assert.equal(execs().length, prior, "without an instance no docker exec");
    assert.equal(await profileOf(bB.id), profile("b"));
    const end = getBrowser(bB.id).end;
    closeBrowser(bB.id);
    await end;
  });
});

test("(T3) the inspector of a converted project is connected at the instance's IP; without an instance at 127.0.0.1", async () => {
  const f = await paar(IP);
  try {
    await withInstance(async ({ tmp, bin, inst, execs }) => {
      // A node as it listens in the container (--inspect-brk=0): it reports ITS loopback and waits.
      script(path.join(bin, "node"), `#!/bin/sh\necho "Debugger listening on ws://127.0.0.1:${f.P}/s14-inspector" >&2\nexec sleep 3600\n`);
      fs.writeFileSync(path.join(tmp, "app.js"), "console.log(1)\n");
      const session = async (opts, fact) => {
        const events = [];
        const { id } = debugLaunch({ cwd: tmp, file: "app.js", breakpoints: [], ...opts });
        debugSubscribe(id, { write: (s) => { events.push(s); }, on: () => {} });
        try {
          await waitForTruthy("inspector connected or session ended", () =>
            [...f.inst.requests, ...f.decoy.requests].some((a) => a.kind === "ws" && a.url === "/s14-inspector" && !fact.seen.has(a))
            || events.some((e) => e.startsWith("event: terminated")));
        } finally { debugStop(id); }
        const fresh = [...f.inst.requests, ...f.decoy.requests].filter((a) => !fact.seen.has(a));
        for (const a of fresh) fact.seen.add(a);
        return { fresh, events };
      };
      const fact = { seen: new Set() };

      assert.throws(() => debugLaunch({ cwd: tmp, file: "app.js", instance: { ...inst, ip: "" } }), /without an IP/);
      assert.equal(execs().length, 0, "without an IP nothing starts");

      const including = await session({ instance: inst }, fact);
      assert.equal(execs().length, 1, "started in the project container");
      assert.deepEqual(f.inst.kinds(), [`ws ${hostPort(IP, f.P)}`], `at the instance's IP (${including.events.join(" | ")})`);
      assert.deepEqual(f.decoy.requests, []);

      // Without an instance: spawn in B (the same fake node through the test process's PATH), 127.0.0.1.
      const oldPath = process.env.PATH;
      let without;
      process.env.PATH = `${bin}:${oldPath}`;
      try { without = session({}, fact); } finally { process.env.PATH = oldPath; }
      await without;
      assert.equal(execs().length, 1, "without an instance no docker exec");
      assert.deepEqual(f.decoy.kinds(), [`ws 127.0.0.1:${f.P}`]);
    });
  } finally { await f.shutdown(); }
});

// ── (T11) ensureUserBrowser reuses a session only where the browser is supposed to run ──
// `proj:<id>` ran in B before the relocation; after it (instance row) ensure must not return the OLD session: the browser tab would keep
// showing B's browser, which does not reach the services of the project container.
test("(T11) proj:<id> ran in B, afterwards an instance - ensure restarts in the instance; a matching session is reused", async () => {
  await withInstance(async ({ tmp, inst, execs }) => {
    process.env.CBASE_CHROMIUM = FAKE_CHROMIUM_PATH;
    const target = (n, instance) => ({ scopeKey: "proj:s14-relocation", profileDir: path.join(tmp, `profile-${n}`), label: n, workspaceId: "ws", instance });
    const old = await ensureUserBrowser(target("x", null));
    // The same folder, so that only the place differs.
    const fresh = await ensureUserBrowser(target("x", inst));
    assert.notEqual(fresh.id, old.id, "ensure returned B's session after the relocation");
    assert.equal(getBrowser(old.id), null, "B's session is closed");
    assert.equal(execs().length, 1, "the new browser started in the project container");
    const again = await ensureUserBrowser(target("x", inst));
    assert.equal(again.id, fresh.id);
    assert.equal(execs().length, 1, "a matching session is reused");
    const end = getBrowser(fresh.id).end;
    closeBrowser(fresh.id);
    await end;
  });
});
