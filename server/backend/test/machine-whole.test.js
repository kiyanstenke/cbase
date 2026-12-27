// The seams of the connected machines with the real parts on both sides: `cbase-machine`, the gateway, the server (machine-whole-bench.mjs). What one
// part promises the other is held in their own tests; here only that the parts mean the same by it.
//
// SABOTAGE (each seen red; what waits for something that never comes hangs, the gate ends the suite and names it):
//   gateway/machine-contract.js   BACKEND_KNOWN named otherwise → "from its pairing …" (nothing is ever allowed in the server)
//   machines/routes.js            `halted` not called → "the emergency stop …" (the turns run on in the server for ever)
//   machines/routes.js            `removed` passed over → "the emergency stop …"
//   machine/gateway.js            `stopId` out of `start` → "the emergency stop …" (it never starts again)
//   server.js                     the copies not told of the turn that was adopted → "a turn in a copy …" (it stays "still out there")
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { git, newRepo, write } from "./machine-code-bench.mjs";
import { withAll } from "./machine-whole-bench.mjs";

const PROVIDERS = ["claude", "codex"];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A chat per CLI, each in a folder of its own on the machine; the workspace is allowed there. → { claude, codex } of { chat, folder } */
async function chatsThere(a) {
  const some = {};
  for (const provider of PROVIDERS) {
    const folder = path.join(a.m.home, "work", provider);
    fs.mkdirSync(folder, { recursive: true });
    some[provider] = { chat: await a.chat(provider), folder };
  }
  const { chat, folder } = some.claude;
  const refused = await a.there(chat, folder);
  assert.deepEqual([refused.status, refused.json.code], [409, "MACHINE_NOT_ALLOWED"], "connected is not allowed");
  await a.allow({ kind: "workspace", ref: a.ctx.ws.id, name: "Agent-E2E" });
  await waitForTruthy(async () => (await a.inServer(`?chatId=${chat.id}`))?.allowed === "yes", "the server knows that it is allowed");
  for (const x of Object.values(some)) assert.equal((await a.there(x.chat, x.folder)).status, 200);
  return some;
}

test("a machine from its pairing to a turn that outlives the container: both CLIs, files and git", () => withAll(async (a) => {
  const some = await chatsThere(a);
  const seen = await waitForTruthy(async () => { const x = await a.inServer(); return x.checks.cli?.claude.signedIn !== undefined && x; }, "what it measured");
  assert.deepEqual([seen.name, seen.connected, seen.checks.cli.claude.account, seen.checks.cli.codex.account], ["Laptop", true, "person@example.com", "ChatGPT"]);
  assert.equal((await a.as("PUT", "/api/machines/known", { machines: [] })).status, 404, "only the gateway itself says that");

  let n = 0;
  for (const { chat, folder } of Object.values(some)) {
    await a.send(chat, "Build it");
    await a.reached(++n);
    a.open(n);
    await a.said(chat, `part ${n}.2`);
    const order = a.orders()[n - 1];
    assert.deepEqual([order.cwd, order.resume], [folder, ""]);
    assert.ok(order.text.includes("Build it"));
    assert.deepEqual(Object.entries(order.env).filter(([k, v]) => /^CBASE_(TOKEN|AIRLOCK|USER_ID)/.test(k) || v.includes(a.ctx.dataRoot)), [], "nothing of the server goes along");

    const code = a.code(chat);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: folder });
    assert.equal((await code("POST", "/files/create", { path: "notes.txt", type: "file" })).status, 201);
    assert.equal((await code("PUT", "/files/write", { path: "notes.txt", content: "one\n" })).status, 200);
    assert.equal(fs.readFileSync(path.join(folder, "notes.txt"), "utf8"), "one\n");
    assert.equal((await code("GET", "/files/read?path=notes.txt")).content, "one\n");
    assert.deepEqual((await code("GET", "/git")).repos[0].changes.map((c) => c.path), ["notes.txt"]);
    assert.equal((await code("POST", "/git/stage", { repo: "", files: ["notes.txt"] })).status, 200);
    assert.equal((await code("POST", "/git/commit", { repo: "", message: "from cbase" })).status, 200);
    assert.equal(execFileSync("git", ["log", "--format=%s"], { cwd: folder, encoding: "utf8" }).trim(), "from cbase");
  }
  await a.over();

  // The second turn of both, and their container is replaced in the middle of it.
  for (const { chat } of Object.values(some)) { await a.send(chat, "And then?"); await a.reached(++n); }
  const before = a.orders();
  await a.redeploy();
  for (const o of before.slice(-2)) assert.ok(alive(o.pid), "it goes on there");
  a.open(3); a.open(4);
  await a.said(some.claude.chat, "part 3.2");
  await a.said(some.codex.chat, "part 4.2");
  await a.over();
  assert.equal(a.orders().length, 4, "nothing is done twice");
  assert.deepEqual(before.slice(-2).map((o) => o.resume), ["session-one", "thread-one"]);
  for (const [i, { chat }] of Object.values(some).entries()) {
    const said = (await a.log(chat)).filter((x) => x.role === "assistant").map((x) => x.text);
    assert.deepEqual(said, [`part ${i + 1}.1`, `part ${i + 1}.2`, `part ${i + 3}.1`, `part ${i + 3}.2`]);
  }
}));

test("a turn in a copy of the project outlives the container, and its work comes when it ends, though nobody asks", () => withAll(async (a) => {
  const folder = path.join(a.ctx.root, "shop");
  newRepo(folder, { "a.txt": "one\n" });
  const project = await a.ctx.projectWithoutInstance({ name: "Shop", path: folder });
  await a.allow({ kind: "project", ref: project.id, name: "Shop" });
  const copies = async () => (await a.as("GET", "/api/machines/copies")).json.copies;
  const all = [];
  for (const provider of PROVIDERS) {
    const chat = await a.chat(provider);
    await a.as("PATCH", `/api/chats/${chat.id}`, { projectId: project.id });
    await waitForTruthy(async () => (await a.inServer(`?chatId=${chat.id}`))?.allowed === "yes", "the server knows that it is allowed");
    assert.equal((await a.as("POST", `/api/chats/${chat.id}/place`, { place: a.machineId })).json.state, "building");
    const copy = await waitForTruthy(async () => (await copies()).find((c) => c.chats.some((x) => x.id === chat.id)), "the chat works in its copy");
    await a.send(chat, "Build it");
    await a.reached(all.push(copy));
    write(copy.root, `${provider}.txt`, "made there\n");
  }
  await a.redeploy();
  assert.ok((await copies()).every((c) => c.dirty), "the new server knows that something is still out there");
  a.open(1); a.open(2);
  for (const { id } of all) {
    const row = await waitForTruthy(async () => (await copies()).find((c) => c.id === id && !c.dirty), "fetched");
    assert.deepEqual(row.branches.filter((x) => x.open).length, 1);
  }
  assert.equal(git(folder, "for-each-ref", "--format=%(refname)", "refs/heads/machine-open").split("\n").length, 2);
  await a.over();
}));

test("the emergency stop ends everything on both sides, holds, and ends only at the machine; removed, it is nobody's", () => withAll(async (a) => {
  const some = await chatsThere(a);
  let n = 0;
  for (const { chat } of Object.values(some)) { await a.send(chat, "Build it"); await a.reached(++n); }
  const pids = a.orders().map((o) => o.pid);
  assert.ok(pids.every(alive));
  assert.equal((await a.as("POST", `/gw/machines/${a.machineId}/stop`, {})).status, 200);
  await waitForTruthy(() => !pids.some(alive), "the processes on the machine");
  await a.over();
  assert.ok((await a.until((x) => x.stopId, "the machine names its stop")).stopId);
  for (const { chat } of Object.values(some)) assert.ok((await a.log(chat)).some((x) => x.role === "hint" && x.text.includes("Laptop")), "the chat says why");

  // It holds: also for a container that starts anew, and for whoever asks.
  await a.redeploy();
  const { chat, folder } = some.claude;
  await waitForTruthy(async () => (await a.inServer())?.stopped, "the new container knows of it");
  const refused = await a.there(chat, path.dirname(folder));
  assert.deepEqual([refused.status, refused.json.code], [409, "MACHINE_STOPPED"]);
  assert.equal(a.orders().length, 2);

  assert.equal((await a.m.ask({ do: "start" })).started, true);
  await a.until((x) => x.state === "ok" && x.connected, "started again");
  await waitForTruthy(async () => (await a.inServer())?.connected, "and connected");
  await a.send(chat, "Go on");
  await a.reached(3);
  a.open(3);
  await a.said(chat, "part 3.2");
  await a.over();

  assert.equal((await a.as("DELETE", `/gw/machines/${a.machineId}`, {})).status, 200);
  assert.equal(await a.m.over, 4, "the service has nobody to serve any more");
  assert.equal(a.m.state().id, null);
  await waitForTruthy(async () => !(await a.inServer()), "the server has forgotten it");
  assert.equal((await a.as("GET", `/api/chats/${chat.id}`)).json.instance ?? null, null, "the chat works on the server again");
}));
