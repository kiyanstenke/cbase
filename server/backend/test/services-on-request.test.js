// Services somebody starts, stops or removes on purpose.
//   (1) A start and a stop through cbase are no news for the monitor: no "Service back up", no "Service unreachable" — also not for another
//       row on the same port. What nobody asked for is still reported, both ways.
//   (2) A pass that probed before the stop does not overwrite what the stop has set.
//   (3) Removing a project or its workspace ends the services cbase started for it, without reporting a failed start; a process that only
//       carries the number of an old entry is left alone. The project goes at once, not only when its services have ended.
//   (4) The start command has one limit, on creating and on changing.
// COUNTER-TESTS (each shown red once):
//   services.js with `result` in stopService returning `r` only       => (1) red ("down")
//   … without `onRequest(true, …)` in startSimple                    => (1) red ("up")
//   … onRequest without `beside`                                     => (1) red (the second row)
//   … onRequest without the look at the rebuild marker               => (1) red
//   … runMonitorPass without the look at `touched`                   => (2) red
//   projectDelete resp. DELETE /api/workspaces without endRunsOfProject => (3) red, each its own case
//   endRunsOfProject deleting the entries only at the end            => (3) red (a failed start is reported)
//   projectDelete waiting for the services before the rows           => (3) red (the project is still in the list)
//   endRunsOfProject with `r.pid` instead of startGroupAlive         => (3) red (the foreign process is gone)
//   projects/routes.js POST with checkCommandSyntax alone            => (4) red
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/services-on-request.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { START_COMMAND_MAX } from "../electron/server/projects/routes.js";
import { checkNow, getMonitorEvents, setProcessStartSeam, setRebuildMarker, startMonitor, stopMonitor, stopService } from "../electron/server/services.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { freePort, json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";

const open = (port) => new Promise((done) => {
  const s = net.connect(port, "127.0.0.1", () => { s.destroy(); done(true); });
  s.on("error", () => done(false));
});

/** A project with a service on `port`; its process answers a TERM with `exitCode`. */
const world = (fn, { exitCode = 0 } = {}) => withServer(async ({ base, wsPath, projPath }) => {
  const ws = await makeWorkspace(base, "W", wsPath);
  const project = await makeProject(base, ws.id, projPath);
  const port = await freePort();
  fs.writeFileSync(path.join(projPath, "s.js"), `process.on("SIGTERM", () => process.exit(${exitCode}));
require("net").createServer((s) => s.end()).listen(${port}, "127.0.0.1");`);
  const send = (method, at, body) => json(`${base}${at}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const add = async (name) => (await send("POST", "/api/project-services", { projectId: project.id, name, port, startCommand: `exec "${process.execPath}" s.js` })).body.id;
  const id = await add("web");
  const act = async (what) => { const r = await send("POST", `/api/projects/${project.id}/services/${id}/${what}`, {}); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
  let pid = null;
  const start = async () => { ({ pid } = await act("start")); await waitForTruthy(() => open(port), "the service listens"); };
  const kill = () => { if (pid) try { process.kill(-pid, "SIGKILL"); } catch { /* gone already */ } };
  const events = () => getMonitorEvents().filter((e) => e.projectId === project.id).map((e) => `${e.kind} ${e.name ?? e.title}`);
  try { await fn({ base, ws, project, port, id, add, act, start, kill, events, send }); } finally { kill(); }
});

test("(1) start and stop on request are no outage and no recovery; the rest is reported", () => world(async ({ project, port, act, add, start, kill, events }) => {
  await add("beside");
  await checkNow();
  await start();
  await checkNow();
  assert.deepEqual(events(), [], "the first start");
  assert.equal((await act("stop")).stopped, true);
  await checkNow();
  await checkNow();
  assert.deepEqual(events(), [], "the stop");
  await start();
  await checkNow();
  kill();
  await waitForTruthy(async () => !(await open(port)), "the process is gone");
  await checkNow();
  await checkNow();
  assert.deepEqual(events().sort(), ["down beside", "down web"], "nobody asked for this");
  const someone = net.createServer((s) => s.end());
  await new Promise((done) => someone.listen(port, "127.0.0.1", done));
  try { await checkNow(); } finally { await new Promise((done) => someone.close(done)); }
  assert.deepEqual(events().sort(), ["down beside", "down web", "up beside", "up web"], "back without a start through cbase");
  // What a layout rebuild stops and does not bring back is an outage once it is over.
  setRebuildMarker(project.id, true);
  try { await start(); await act("stop"); } finally { setRebuildMarker(project.id, false); }
  await checkNow();
  await checkNow();
  assert.deepEqual(events().filter((e) => e.startsWith("down")).sort(), ["down beside", "down beside", "down web", "down web"]);
}));

test("(2) a probe from before the stop does not count any more", async () => {
  const up = net.createServer((s) => s.end());
  await new Promise((done) => up.listen(0, "127.0.0.1", done));
  let release;
  let wait = null;
  const target = { key: "project:77", name: "late", projectId: "p-late", projectName: "P", workspaceId: null, port: up.address().port, container: "", dir: "" };
  const events = () => getMonitorEvents().filter((e) => e.projectId === "p-late").map((e) => e.kind);
  startMonitor({ intervalMs: 2 ** 30, getTargets: async () => { await wait; return [target]; } });
  try {
    await checkNow();
    wait = new Promise((done) => { release = done; });
    const pass = checkNow(); // has begun, and will still find the port open
    assert.equal((await stopService({ projectId: "p-late", serviceId: 77, port: await freePort() })).stopped, true);
    release();
    await pass;
    assert.deepEqual(events(), []);
    wait = null;
    await checkNow();
    assert.deepEqual(events(), ["up"], "a later one does");
  } finally { stopMonitor(); await new Promise((done) => up.close(done)); }
});

for (const what of ["project", "workspace"]) {
  test(`(3) removing the ${what} ends its service`, () => world(async ({ ws, project, port, start, events, send }) => {
    await start();
    const r = await send("DELETE", what === "project" ? `/api/workspaces/${ws.id}/projects/${project.id}` : `/api/workspaces/${ws.id}`, what === "project" ? undefined : { name: ws.name });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await open(port), false, "the port is free again");
    assert.deepEqual(events(), [], "no failed start");
  }, { exitCode: 3 }));
}

test("(3) the project is gone before its service has ended", () => withServer(async ({ base, wsPath, projPath }) => {
  const ws = await makeWorkspace(base, "W", wsPath);
  const project = await makeProject(base, ws.id, projPath);
  const [ready, asked, go] = ["ready", "asked", "go"].map((f) => path.join(wsPath, f));
  // Ends only once `go` is there.
  fs.writeFileSync(path.join(projPath, "s.js"), `const fs = require("fs");
process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(asked)}, ""); setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) process.exit(0); }, 20); });
setInterval(() => {}, 1000);
fs.writeFileSync(${JSON.stringify(ready)}, "");`);
  const service = await json(`${base}/api/project-services`, { method: "POST", body: JSON.stringify({ projectId: project.id, name: "slow", startCommand: `exec "${process.execPath}" s.js` }) });
  const { body: { pid } } = await json(`${base}/api/projects/${project.id}/services/${service.body.id}/start`, { method: "POST", body: "{}" });
  try {
    await waitForTruthy(() => fs.existsSync(ready), "the service runs");
    const removed = json(`${base}/api/workspaces/${ws.id}/projects/${project.id}`, { method: "DELETE" });
    await waitForTruthy(() => fs.existsSync(asked), "the service was asked to end");
    const there = store.getProject(project.id);
    fs.writeFileSync(go, "");
    assert.equal((await removed).status, 200);
    assert.ok(!there, "the project still stood while its service was ending");
  } finally { try { process.kill(-pid, "SIGKILL"); } catch { /* gone already */ } }
}));

test("(3) a process that only has the number of an old entry is not touched", () => world(async ({ ws, project, port, start, send }) => {
  await start();
  setProcessStartSeam(() => "somebody else");
  try { assert.equal((await send("DELETE", `/api/workspaces/${ws.id}/projects/${project.id}`)).status, 200); } finally { setProcessStartSeam(null); }
  assert.equal(await open(port), true);
}));

test("(4) one limit for the start command, on creating and on changing", () => withServer(async ({ base, wsPath, projPath }) => {
  const ws = await makeWorkspace(base, "W", wsPath);
  const project = await makeProject(base, ws.id, projPath);
  const command = (n) => "A=".padEnd(n - 4, "x") + " run";
  const add = (startCommand) => json(`${base}/api/project-services`, { method: "POST", body: JSON.stringify({ projectId: project.id, name: "web", startCommand }) });
  const { status, body } = await add(command(START_COMMAND_MAX));
  assert.deepEqual([status, body.startCommand.length], [201, START_COMMAND_MAX]);
  const change = (startCommand) => json(`${base}/api/project-services/${body.id}`, { method: "PATCH", body: JSON.stringify({ startCommand }) });
  assert.equal((await change(command(START_COMMAND_MAX))).status, 200);
  for (const r of [await add(command(START_COMMAND_MAX + 1)), await change(command(START_COMMAND_MAX + 1))]) {
    assert.equal(r.status, 400);
    assert.match(r.body.error, new RegExp(String(START_COMMAND_MAX)));
  }
  // The number the agents read.
  const tools = fs.readFileSync(new URL("../electron/mcp/tools/services.js", import.meta.url), "utf8");
  assert.ok(tools.includes(`at most ${START_COMMAND_MAX} characters`) && tools.includes(`over ${START_COMMAND_MAX} characters`), "cbase_service_add and cbase_service_update name the limit");
}));
