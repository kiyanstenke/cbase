// Saving states what it started from: a workflow (`base` = its `updatedAt`) and the standing permissions (`base` = the list that was
// read). Whoever saves on an older state gets 409 `CHANGED` with the stored one and nothing is written; without `base` (older clients)
// a save goes through as before. The file editor has the same contract (files-base.test.js).
//   (1) workflow, workspace and project route: the second of two editors is refused, name, graph and switch stay; with the state of the
//       409 it goes through; every save moves `updatedAt`, also two within one millisecond; two saves at the same time: one passes
//   (2) standing permissions: a rule added meanwhile ("Always allow" on a card) survives a change made on the older list
//   (3) agent hooks: the same for a hook added in another window; more than fit are refused instead of cut off
// Counter-tests, each red: the comparison in saveWorkflow dropped => (1) · `updatedAt` without the step past the stored one => (1) ·
// a route without `saveError` (no `current`) => (1) · the comparison in settings/routes.js dropped => (2), (3) ·
// the count check dropped => (3).
//
// Run:  node --test server/backend/test/save-base.test.js
import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { startServer } from "../electron/server/server.js";

let root, server, base, ws;
const call = async (method, url, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() };
};
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-save-base-"));
  fs.mkdirSync(path.join(root, "workspace", "app"), { recursive: true });
  server = await startServer({ port: 0, dataRoot: path.join(root, "data-root"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
  base = `http://127.0.0.1:${server.address().port}`;
  ws = (await call("POST", "/api/workspaces", { name: "Saves", path: path.join(root, "workspace") })).body;
});
after(async () => {
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); } catch { /* says nothing about the product */ }
});

const step = (id, text) => ({ id, type: "instruction", title: id, text, x: 0, y: 0 });

async function twoEditors(list) {
  const created = (await call("POST", list, { name: "Release" })).body;
  const url = `${list}/${created.id}`;
  const phone = (await call("GET", url)).body, web = (await call("GET", url)).body;
  assert.equal(phone.updatedAt, web.updatedAt);

  const first = await call("PUT", url, { base: web.updatedAt, name: "Release two", graph: { nodes: [step("a", "from the web"), step("b", "new")], edges: [] } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.updatedAt > web.updatedAt, "the save moves the state");

  const late = await call("PUT", url, { base: phone.updatedAt, name: phone.name, graph: phone.graph, active: false });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, "CHANGED");
  assert.ok(late.body.error, "with a reason to show");
  assert.deepEqual([late.body.current.name, late.body.current.graph.nodes.map((n) => n.text)], ["Release two", ["from the web", "new"]], "the 409 brings the stored one");
  assert.deepEqual((await call("GET", url)).body, first.body, "nothing was written");

  const mine = await call("PUT", url, { base: late.body.current.updatedAt, name: phone.name, graph: phone.graph });
  assert.equal(mine.status, 200, "deliberately on the state just seen");
  assert.equal((await call("PUT", url, { description: "older client" })).status, 200, "without base as before");
  assert.equal((await call("PUT", url, { base: "yesterday" })).status, 400);

  // A blank name is refused as a whole; a save that names none keeps the stored one.
  const before = (await call("GET", url)).body;
  for (const name of ["", "   "]) {
    const blank = await call("PUT", url, { base: before.updatedAt, name, description: "with a blank name" });
    assert.equal(blank.status, 400);
    assert.match(blank.body.error, /Name/, "with the reason");
  }
  assert.deepEqual((await call("GET", url)).body, before, "nothing of it was written");

  // Quick saves in a row: every one names a state of its own.
  let at = (await call("GET", url)).body.updatedAt;
  for (let i = 0; i < 20; i++) {
    const r = await call("PUT", url, { base: at, description: `no ${i}` });
    assert.equal(r.status, 200);
    assert.ok(r.body.updatedAt > at);
    at = r.body.updatedAt;
  }
  const race = await Promise.all(["one", "two", "three"].map((d) => call("PUT", url, { base: at, description: d })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409], "of three at the same time one passes");
}

test("(1) a workflow saved elsewhere is not overwritten — workspace route", () => twoEditors(`/api/workspaces/${ws.id}/workflows`));

test("(1) a workflow saved elsewhere is not overwritten — project route", async () => {
  const project = (await call("POST", `/api/workspaces/${ws.id}/projects`, { name: "app", path: path.join(root, "workspace", "app") })).body;
  assert.ok(project.id, JSON.stringify(project));
  await twoEditors(`/api/projects/${project.id}/workflows`);
});

test("two saves within the same millisecond differ", async () => {
  const list = `/api/workspaces/${ws.id}/workflows`;
  const created = (await call("POST", list, { name: "Clock" })).body;
  const now = Date.now;
  Date.now = () => created.updatedAt; // the clock stands still
  try {
    const r = await call("PUT", `${list}/${created.id}`, { base: created.updatedAt, description: "x" });
    assert.equal(r.body.updatedAt, created.updatedAt + 1);
  } finally { Date.now = now; }
});

test("(2) a standing permission added meanwhile survives a change made on the older list", async () => {
  const url = "/api/permission-rules";
  await call("PUT", url, { rules: ["WebFetch"] });
  const read = (await call("GET", url)).body.rules;
  await call("PUT", url, { rules: [...read, "Bash(git status:*)"] }); // meanwhile
  const late = await call("PUT", url, { base: read, rules: [...read, "Read(src/**)"] });
  assert.equal(late.status, 409);
  assert.deepEqual([late.body.code, late.body.rules], ["CHANGED", ["WebFetch", "Bash(git status:*)"]]);
  assert.deepEqual((await call("GET", url)).body.rules, ["WebFetch", "Bash(git status:*)"]);
  const again = await call("PUT", url, { base: late.body.rules, rules: [...late.body.rules, "Read(src/**)"] });
  assert.deepEqual([again.status, again.body.rules], [200, ["WebFetch", "Bash(git status:*)", "Read(src/**)"]]);
  assert.equal((await call("PUT", url, { base: "WebFetch", rules: [] })).status, 400);
});

test("(3) an agent hook added in another window survives a save made on the older list; too many are refused", async () => {
  const url = "/api/agent-hooks";
  const hook = (command, matcher = "*") => ({ event: "PreToolUse", matcher, command });
  await call("PUT", url, { hooks: [hook("echo a")] });
  const read = (await call("GET", url)).body.hooks;
  assert.equal((await call("PUT", url, { base: read, hooks: [...read, hook("echo desktop")] })).status, 200); // the other window
  const late = await call("PUT", url, { base: read, hooks: [...read, hook("echo phone")] });
  assert.deepEqual([late.status, late.body.code, late.body.hooks.map((h) => h.command)], [409, "CHANGED", ["echo a", "echo desktop"]]);
  assert.ok(late.body.error, "with a reason to show");
  assert.deepEqual((await call("GET", url)).body.hooks, late.body.hooks, "nothing was written");
  // The order of the fields is the client's business.
  const base = late.body.hooks.map(({ event, matcher, command }) => ({ command, matcher, event }));
  assert.equal((await call("PUT", url, { base, hooks: [...base, hook("echo phone")] })).status, 200);
  assert.equal((await call("PUT", url, { hooks: [hook("echo older client")] })).status, 200, "without base as before");
  assert.equal((await call("PUT", url, { base: "echo", hooks: [] })).status, 400);
  const many = (n) => Array.from({ length: n }, (_, i) => hook(`echo ${i}`));
  assert.equal((await call("PUT", url, { hooks: many(50) })).body.hooks.length, 50);
  const over = await call("PUT", url, { hooks: many(51) });
  assert.equal(over.status, 400);
  assert.match(over.body.error, /50.*51/);
  assert.equal((await call("GET", url)).body.hooks.length, 50, "the stored ones stay");
});
